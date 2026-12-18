// Builds the Express app: security settings, JSON parsing, routes and error handling.
// It does NOT start the server (server.js does). Because of this split, tests can run the app
// without opening a real port and without a real database.
const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');

const { createTokenService } = require('./utils/tokenService');
const { createAuthMiddleware } = require('./middleware/authenticate');
const { requireRole } = require('./middleware/requireRole');
const { notFound, createErrorHandler } = require('./middleware/errorHandler');
const { createAuthService } = require('./services/auth.service');
const { createAuthRouter } = require('./routes/auth.routes');
const { createHealthRouter } = require('./routes/health.routes');
const { createCartRouter } = require('./routes/cart.routes');
const { createOrderRouter } = require('./routes/orders.routes');
const { createRevenueRouter } = require('./routes/revenue.routes');
const { createReturnsRouter } = require('./routes/returns.routes');
const { createProductRouter } = require('./routes/products.routes');
const { createCategoryRouter } = require('./routes/categories.routes');
const { createProductService } = require('./services/product.service');
const { createCategoryService } = require('./services/category.service');
const { createProductRepository } = require('./repositories/product.repository');
const { createCategoryRepository } = require('./repositories/category.repository');
const { createReviewRouter } = require('./routes/reviews.routes');
const { createReviewService } = require('./services/review.service');
const { createReviewRepository } = require('./repositories/review.repository');
const { createDeliveryRepository } = require('./repositories/delivery.repository');
const { createDeliveryService } = require('./services/delivery.service');
const {
  createDeliveryRouter,
  createShipmentRouter,
  createOrderStatusRouter,
} = require('./routes/deliveries.routes');
const { createWishlistRepository } = require('./repositories/wishlist.repository');
const { createWishlistService } = require('./services/wishlist.service');
const { createWishlistRouter } = require('./routes/wishlist.routes');
const { createDiscountService } = require('./services/discount.service');
const { createDiscountNotifier } = require('./services/discountNotifier');
const { createInvoiceRepository } = require('./repositories/invoice.repository');
const { createInvoiceListService } = require('./services/invoiceList.service');
const { createInvoiceRouter } = require('./routes/invoices.routes');
const { createSupportHub } = require('./services/supportHub');
const { createSupportRepository } = require('./repositories/support.repository');
const { createSupportService } = require('./services/support.service');
const { createSupportRouter } = require('./routes/support.routes');
const {
  createSupportAttachmentRepository,
} = require('./repositories/supportAttachment.repository');
const { createSupportAttachmentService } = require('./services/supportAttachment.service');
const { createSupportAttachmentRouter } = require('./routes/supportAttachments.routes');
const { ROLES } = require('./constants/roles');

/**
 * @param {object} options
 * @param {object} options.config          result of loadConfig()
 * @param {object} options.userRepository  createUserRepository(prisma), or a fake one in tests
 * @param {Function} options.checkDatabase function that runs "SELECT 1" on the database
 * @param {object} [options.prisma]        client for the other modules (cart, orders, ...)
 * @param {object} [options.productRepository]   default: built from prisma; tests pass a fake
 * @param {object} [options.categoryRepository]  default: built from prisma; tests pass a fake
 * @param {object} [options.deliveryRepository]  default: built from prisma; tests pass a fake
 * @param {object} [options.wishlistRepository]  default: built from prisma; tests pass a fake
 * @param {object} [options.invoiceRepository]   default: built from prisma; tests pass a fake
 * @param {object} [options.discountNotifier]    emails wish-list users; tests pass a fake
 * @param {string} [options.invoiceDir]          folder of the invoice PDFs; tests pass a temp one
 * @param {object} [options.supportAttachmentRepository]  default: built from prisma; tests pass a fake
 * @param {string} [options.attachmentDir]       folder of the chat files; tests pass a temp one
 * @param {object} [options.logger]
 */
function createApp({
  config,
  userRepository,
  checkDatabase,
  prisma = null,
  productRepository = prisma ? createProductRepository(prisma) : null,
  categoryRepository = prisma ? createCategoryRepository(prisma) : null,
  reviewRepository = prisma ? createReviewRepository(prisma) : null,
  deliveryRepository = prisma ? createDeliveryRepository(prisma) : null,
  wishlistRepository = prisma ? createWishlistRepository(prisma) : null,
  invoiceRepository = prisma ? createInvoiceRepository(prisma) : null,
  supportRepository = prisma ? createSupportRepository(prisma) : null,
  supportHub = createSupportHub(),
  supportAttachmentRepository = prisma ? createSupportAttachmentRepository(prisma) : null,
  discountNotifier,
  invoiceDir,
  attachmentDir,
  logger = console,
}) {
  const app = express();

  // --- General settings ------------------------------------------------------
  app.use(helmet()); // security headers (also hides X-Powered-By)
  app.use(cors({ origin: config.clientOrigins })); // only our frontend may call the API
  app.use(express.json({ limit: '100kb' })); // turns the JSON body into req.body
  // Without a JSON body (or with another Content-Type) Express leaves req.body undefined, and
  // code like "const { quantity } = req.body" would crash with a 500. With an empty object the
  // validation answers with a normal 400 instead.
  app.use((req, res, next) => {
    if (req.body === undefined) req.body = {};
    next();
  });

  // --- Shared parts ----------------------------------------------------------
  const tokenService = createTokenService(config.jwt);
  const { authenticate, optionalAuthenticate } = createAuthMiddleware(tokenService);
  const authService = createAuthService({
    userRepository,
    tokenService,
    saltRounds: config.bcryptRounds,
  });
  const productService = createProductService({ productRepository, categoryRepository });
  const supportService = createSupportService({ supportRepository, supportHub });
  const supportAttachmentService = createSupportAttachmentService({
    supportService,
    supportAttachmentRepository,
    supportHub,
    ...(attachmentDir ? { attachmentDir } : {}),
  });
  const reviewService = createReviewService({ reviewRepository });
  const categoryService = createCategoryService({ categoryRepository });
  const deliveryService = createDeliveryService({ deliveryRepository });
  const wishlistService = createWishlistService({ wishlistRepository, productRepository });
  const discountService = createDiscountService({
    productRepository,
    wishlistRepository,
    discountNotifier: discountNotifier ?? createDiscountNotifier({ logger }),
  });
  const invoiceListService = createInvoiceListService({
    invoiceRepository,
    ...(invoiceDir ? { invoiceDir } : {}),
  });

  // Shared dependencies handed to the routers of the other team members.
  // See "Adding a module" in the README.
  const deps = { prisma, authenticate, optionalAuthenticate, requireRole, ROLES };

  // --- Routes ----------------------------------------------------------------
  // Card pictures (public/images), for example /images/cards/sv03.5/199.webp.
  // helmet only lets the API's own origin load files; the React app runs on another port, so this
  // route allows cross-origin loading.
  app.use(
    '/images',
    (req, res, next) => {
      res.set('Cross-Origin-Resource-Policy', 'cross-origin');
      next();
    },
    express.static(path.join(__dirname, '..', 'public', 'images'), { maxAge: '7d' }),
  );
  app.use('/api/health', createHealthRouter({ checkDatabase }));
  app.use(
    '/api/auth',
    createAuthRouter({ authService, authenticate, rateLimitPerWindow: config.authRateLimit }),
  );
  app.use('/api/cart', createCartRouter(deps));
  // The product manager's status route must come before Kerem's order router (see the file).
  app.use('/api/orders', createOrderStatusRouter({ ...deps, deliveryService }));
  app.use('/api/orders', createOrderRouter({ ...deps, config, invoiceListService }));
  app.use('/api/revenue', createRevenueRouter(deps));
  app.use('/api/returns', createReturnsRouter(deps));
  app.use('/api/deliveries', createDeliveryRouter({ ...deps, deliveryService }));
  app.use('/api/shipments', createShipmentRouter({ ...deps, deliveryService }));
  app.use('/api/products', createProductRouter({ ...deps, productService, discountService }));
  app.use('/api/wishlist', createWishlistRouter({ ...deps, wishlistService }));
  app.use('/api/invoices', createInvoiceRouter({ ...deps, invoiceListService }));
  app.use('/api/categories', createCategoryRouter({ ...deps, productService, categoryService }));
  app.use('/api/reviews', createReviewRouter({ ...deps, reviewService }));
  // Chat files first; every other /api/support URL goes on to Can's chat router.
  app.use('/api/support', createSupportAttachmentRouter({ ...deps, supportAttachmentService }));
  app.use('/api/support', createSupportRouter({ ...deps, supportService, supportHub }));

  // --- Last: unknown URLs and the error handler ------------------------------
  app.use(notFound);
  app.use(createErrorHandler({ logger }));

  return app;
}

module.exports = { createApp };
