// Every test builds its own clean app and an empty fake database (tests are independent).
const os = require('os');
const path = require('path');
const bcrypt = require('bcryptjs');
const { createApp } = require('../../src/app');
const { createTokenService } = require('../../src/utils/tokenService');
const { createInMemoryUserRepository } = require('./inMemoryUserRepository');
const { createInMemoryCatalog } = require('./inMemoryCatalogRepositories');
const { createInMemoryReviewRepository } = require('./inMemoryReviewRepository');
const { createInMemoryDeliveryRepository } = require('./inMemoryDeliveryRepository');
const { createInMemorySupportRepository } = require('./inMemorySupportRepository');
const { createInMemoryWishlistRepository } = require('./inMemoryWishlistRepository');
const { createInMemoryInvoiceRepository } = require('./inMemoryInvoiceRepository');
const {
  createInMemorySupportAttachmentRepository,
} = require('./inMemorySupportAttachmentRepository');

// Chat files written by the tests go to the system's temp folder, never into the project.
const TEST_ATTACHMENT_DIR = path.join(os.tmpdir(), 'cs308-test-support-attachments');

const TEST_SECRET = 'test-secret-that-is-definitely-longer-than-32-chars';

function buildTestConfig(overrides = {}) {
  return {
    env: 'test',
    port: 0,
    databaseUrl: 'postgresql://unused',
    jwt: { secret: TEST_SECRET, expiresIn: '1h' },
    cardHmacSecret: 'test-card-hmac-secret-that-is-at-least-32-chars',
    bcryptRounds: 4, // low to keep tests fast; use 10+ in real environments
    clientOrigins: ['http://localhost:5173'],
    authRateLimit: 1000,
    ...overrides,
  };
}

const silentLogger = { error() {}, warn() {}, info() {}, log() {} };

function createTestApp({
  config: configOverrides,
  checkDatabase,
  logger,
  invoiceDir,
  attachmentDir = TEST_ATTACHMENT_DIR,
  // A real user.repository.js over a fake table, to test what is stored (dataCrypto.test.js).
  userRepository: userRepositoryOverride,
} = {}) {
  const config = buildTestConfig(configOverrides);
  const userRepository = userRepositoryOverride ?? createInMemoryUserRepository();
  // Fake products and categories (tests/helpers/inMemoryCatalogRepositories.js).
  const catalog = createInMemoryCatalog();
  const reviewRepository = createInMemoryReviewRepository();
  // Fake orders for the delivery list and status update (inMemoryDeliveryRepository.js).
  const deliveries = createInMemoryDeliveryRepository();
  const supportRepository = createInMemorySupportRepository();
  // Fake chat files (Sprint 5 Review); the files themselves go to attachmentDir.
  const supportAttachments = createInMemorySupportAttachmentRepository({ supportRepository });
  // Fake wish lists and invoices (Sprint 6).
  const wishlist = createInMemoryWishlistRepository({ catalog });
  const invoices = createInMemoryInvoiceRepository();
  // Fake discount emails: remembers who would have been emailed instead of sending mail.
  const notifiedMails = [];
  const discountNotifier = {
    async notify({ users, product, discountPercent, newPrice }) {
      for (const user of users)
        notifiedMails.push({ to: user.email, product, discountPercent, newPrice });
      return { emailsSent: users.length };
    },
  };
  const app = createApp({
    config,
    userRepository,
    productRepository: catalog.productRepository,
    categoryRepository: catalog.categoryRepository,
    reviewRepository,
    deliveryRepository: deliveries,
    supportRepository,
    supportAttachmentRepository: supportAttachments,
    wishlistRepository: wishlist,
    invoiceRepository: invoices,
    discountNotifier,
    invoiceDir,
    attachmentDir,
    checkDatabase: checkDatabase ?? (async () => {}),
    logger: logger ?? silentLogger,
  });
  const tokenService = createTokenService(config.jwt);
  // "Authorization" header value for a user with this role, e.g. bearerFor('product_manager').
  const bearerFor = (role, id = 1) => `Bearer ${tokenService.sign({ id, role })}`;
  return {
    app,
    config,
    userRepository,
    tokenService,
    catalog,
    reviewRepository,
    deliveries,
    supportRepository,
    supportAttachments,
    attachmentDir,
    wishlist,
    invoices,
    notifiedMails,
    bearerFor,
  };
}

// Valid example data for the registration form. A test only writes the field it changes.
function validRegistration(overrides = {}) {
  return {
    name: 'Ash Ketchum',
    email: 'ash@pokeshop.test',
    password: 'Pikachu123',
    taxId: '12345678901',
    homeAddress: 'Pallet Town, Route 1, No: 5',
    ...overrides,
  };
}

// Adds a user with the wanted role (e.g. product_manager) directly to the fake database.
async function insertUser(
  userRepository,
  { role = 'customer', password = 'Password123', ...rest } = {},
) {
  return userRepository.create({
    name: 'Test User',
    email: `${role}-${userRepository.users.length + 1}@pokeshop.test`,
    passwordHash: await bcrypt.hash(password, 4),
    role,
    ...rest,
  });
}

module.exports = {
  TEST_SECRET,
  buildTestConfig,
  silentLogger,
  createTestApp,
  validRegistration,
  insertUser,
};
