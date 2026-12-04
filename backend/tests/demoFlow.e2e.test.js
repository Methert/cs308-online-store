// End-to-End Demo Flow Test (SCRUM-84):
// Register -> Search card -> Checkout -> Deliver -> Rate & Comment -> PM Approve -> Public View
const request = require('supertest');
const { createApp } = require('../src/app');
const { createTokenService } = require('../src/utils/tokenService');
const { buildTestConfig, silentLogger, validRegistration } = require('./helpers/testApp');
const { createInMemoryUserRepository } = require('./helpers/inMemoryUserRepository');
const { createInMemoryCatalog } = require('./helpers/inMemoryCatalogRepositories');
const { createInMemoryReviewRepository } = require('./helpers/inMemoryReviewRepository');
const { createInMemoryDeliveryRepository } = require('./helpers/inMemoryDeliveryRepository');

var mockGenerateAndSend;

jest.mock('../src/services/invoice.service', () => ({
  createInvoiceService: () => {
    mockGenerateAndSend = jest.fn().mockResolvedValue({ id: 1, invoiceNumber: 'INV-DEMO-0001' });
    return { generateAndSend: mockGenerateAndSend };
  },
}));

function buildDemoEnvironment() {
  const config = buildTestConfig();
  const userRepository = createInMemoryUserRepository();
  const catalog = createInMemoryCatalog();
  const reviewRepository = createInMemoryReviewRepository();
  const deliveries = createInMemoryDeliveryRepository();

  let orderStatus = 'processing';
  const orderItem = { id: 101, productId: 173, order: { userId: 1, status: orderStatus } };
  reviewRepository.orderItems.push(orderItem);

  const fakePrisma = {
    cart: {
      findUnique: jest.fn().mockResolvedValue({
        id: 10,
        items: [{ product: { id: 173, name: 'Pikachu', price: '22.50', stockQuantity: 3 }, quantity: 1 }],
      }),
    },
    cartItem: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
    order: {
      create: jest.fn().mockResolvedValue({
        id: 1,
        userId: 1,
        status: 'processing',
        totalPrice: '22.50',
        deliveryAddress: 'Pallet Town, Route 1',
        createdAt: new Date().toISOString(),
        items: [{ productId: 173, quantity: 1, unitPrice: '22.50', product: { id: 173, name: 'Pikachu', imageUrl: null } }],
      }),
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null),
    },
    orderItem: { findMany: jest.fn().mockResolvedValue([]) },
    payment: { create: jest.fn().mockResolvedValue({ id: 1 }) },
    invoice: { create: jest.fn().mockResolvedValue({ id: 1 }), update: jest.fn().mockResolvedValue({ id: 1 }) },
    user: { findUnique: jest.fn().mockResolvedValue({ id: 1, email: 'ash@pokeshop.test', name: 'Ash Ketchum' }) },
    $executeRaw: jest.fn().mockResolvedValue(1),
    $queryRaw: jest.fn().mockResolvedValue([]),
    $transaction: jest.fn(),
  };
  fakePrisma.$transaction.mockImplementation(async (cb) => cb(fakePrisma));

  const app = createApp({
    config,
    userRepository,
    productRepository: catalog.productRepository,
    categoryRepository: catalog.categoryRepository,
    reviewRepository,
    deliveryRepository: deliveries,
    prisma: fakePrisma,
    checkDatabase: async () => {},
    logger: silentLogger,
  });

  const tokenService = createTokenService(config.jwt);
  const pmAuth = `Bearer ${tokenService.sign({ id: 99, role: 'product_manager' })}`;

  return { app, catalog, deliveries, orderItem, pmAuth, fakePrisma };
}

describe('Progress Demo End-to-End Flow (SCRUM-84)', () => {
  test('customer buys a card, waits for delivery, rates and comments, and PM approves', async () => {
    const { app, catalog, deliveries, orderItem, pmAuth, fakePrisma } = buildDemoEnvironment();

    // Seed category and card in catalog
    const category = await catalog.categoryRepository.create({
      name: '151',
      setCode: 'sv03.5',
      series: 'Scarlet & Violet',
    });
    await catalog.productRepository.create({
      id: 173,
      categoryId: category.id,
      name: 'Pikachu',
      model: '173/165',
      serialNumber: 'PC-151-173',
      rarity: 'Illustration Rare',
      condition: 'near_mint',
      description: 'Electric mouse card.',
      stockQuantity: 3,
      price: '22.50',
      warrantyStatus: '30-day authenticity guarantee',
      distributor: 'Pokemon Co.',
      isActive: true,
    });

    // 1. Customer registers and logs in
    const regRes = await request(app).post('/api/auth/register').send(validRegistration());
    expect(regRes.status).toBe(201);
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'ash@pokeshop.test', password: validRegistration().password });
    expect(loginRes.status).toBe(200);
    const customerAuth = `Bearer ${loginRes.body.data.token}`;

    // 2. Customer searches for Pikachu
    const searchRes = await request(app).get('/api/products?q=Pikachu');
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.data.products.some((p) => p.name === 'Pikachu')).toBe(true);

    // 3. Customer places order (stock updated + invoice generated)
    const orderRes = await request(app)
      .post('/api/orders')
      .set('Authorization', customerAuth)
      .send({
        deliveryAddress: 'Pallet Town, Route 1',
        paymentInfo: { cardHolder: 'Ash Ketchum', cardNumber: '4111 1111 1111 1111', expiry: '12/28', cvv: '123' },
      });
    expect(orderRes.status).toBe(201);
    expect(fakePrisma.$executeRaw).toHaveBeenCalled();
    expect(mockGenerateAndSend).toHaveBeenCalled();

    // 4. Before delivery, review is blocked (403)
    const earlyReview = await request(app)
      .post('/api/reviews')
      .set('Authorization', customerAuth)
      .send({ orderItemId: 101, rating: 5, comment: 'Trying early' });
    expect(earlyReview.status).toBe(403);

    // 5. Product Manager ships and delivers the order
    deliveries.addOrder({ id: 1, status: 'processing', items: [{ productId: 173, quantity: 1, unitPrice: 22.5 }] });
    const shipRes = await request(app)
      .patch('/api/orders/1/status')
      .set('Authorization', pmAuth)
      .send({ status: 'in_transit' });
    expect(shipRes.status).toBe(200);

    const deliverRes = await request(app)
      .patch('/api/orders/1/status')
      .set('Authorization', pmAuth)
      .send({ status: 'delivered' });
    expect(deliverRes.status).toBe(200);
    orderItem.order.status = 'delivered';

    // 6. Customer submits rating + comment (rating immediate, comment pending)
    const reviewRes = await request(app)
      .post('/api/reviews')
      .set('Authorization', customerAuth)
      .send({ orderItemId: 101, rating: 5, comment: 'Mint Pikachu arrived safely!' });
    expect(reviewRes.status).toBe(201);
    expect(reviewRes.body.data.review.commentStatus).toBe('pending');

    const beforeApproval = await request(app).get('/api/reviews/product/173');
    expect(beforeApproval.body.data.ratingCount).toBe(1);
    expect(beforeApproval.body.data.averageRating).toBe(5);
    expect(beforeApproval.body.data.comments).toEqual([]);

    // 7. Product Manager sees pending comment and approves it
    const pendingRes = await request(app)
      .get('/api/reviews/moderation/pending')
      .set('Authorization', pmAuth);
    expect(pendingRes.status).toBe(200);
    expect(pendingRes.body.data.reviews).toHaveLength(1);

    const reviewId = reviewRes.body.data.review.id;
    const approveRes = await request(app)
      .patch(`/api/reviews/${reviewId}/moderate`)
      .set('Authorization', pmAuth)
      .send({ decision: 'approved' });
    expect(approveRes.status).toBe(200);

    // 8. Public endpoint now shows both the rating and the approved comment
    const afterApproval = await request(app).get('/api/reviews/product/173');
    expect(afterApproval.body.data.ratingCount).toBe(1);
    expect(afterApproval.body.data.averageRating).toBe(5);
    expect(afterApproval.body.data.comments).toHaveLength(1);
    expect(afterApproval.body.data.comments[0].comment).toBe('Mint Pikachu arrived safely!');
  });
});