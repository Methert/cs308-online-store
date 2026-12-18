// Load tests for concurrent order placement and payment (Requirement 18).
//
// Verifies that when many customers checkout at the same time:
//   – no order is lost (every 201 response corresponds to a real order in the database)
//   – stock never goes below zero (the conditional UPDATE prevents overselling)
//   – every successful order gets its shipments (one per distributor)
//
// All Prisma calls are mocked so the tests run without a real database.
// Real database concurrency is covered by: npm run test:concurrency
const request = require('supertest');
const { createApp }                     = require('../src/app');
const { buildTestConfig, silentLogger } = require('./helpers/testApp');
const { createInMemoryUserRepository }  = require('./helpers/inMemoryUserRepository');
const { createTokenService }            = require('../src/utils/tokenService');

var mockGenerateAndSend;
jest.mock('../src/services/invoice.service', () => ({
  createInvoiceService: () => {
    mockGenerateAndSend = jest.fn().mockResolvedValue({});
    return { generateAndSend: mockGenerateAndSend };
  },
}));

// ---------- helpers ----------------------------------------------------------

const ORDER_BODY = {
  deliveryAddress: 'Tuzla, Istanbul',
  paymentInfo: { cardHolder: 'Test Buyer', cardNumber: '4242 4242 4242 4242' },
};

// Builds a fake Prisma where the conditional stock decrement respects a real stock counter.
// initialStock: number of cards in stock. Each successful decrement reduces it by 1.
// When stock reaches 0, $executeRaw returns 0 (simulating a failed UPDATE … WHERE stock >= qty).
function buildConcurrentPrisma(initialStock = 1) {
  let stock = initialStock;
  let orderIdSeq = 0;
  const createdShipments = [];

  const fake = {
    cart: {
      findUnique: jest.fn((args) =>
        Promise.resolve({
          id: (args.where.userId ?? 1) * 100,
          items: [
            {
              product: {
                id: 1,
                name: 'Charizard Base',
                price: '50.00',
                discountPercent: null,
                stockQuantity: stock,
              },
              quantity: 1,
            },
          ],
        }),
      ),
    },
    cartItem: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
    order: {
      create: jest.fn((args) => {
        const id = ++orderIdSeq;
        return Promise.resolve({
          id,
          userId:          args.data.userId,
          status:          'processing',
          totalPrice:      '50.00',
          deliveryAddress: args.data.deliveryAddress,
          createdAt:       new Date().toISOString(),
          items: [
            {
              id:        id * 100,
              productId: 1,
              quantity:  1,
              unitPrice: '50.00',
              product:   { id: 1, name: 'Charizard Base', imageUrl: null },
            },
          ],
        });
      }),
      findMany:   jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null),
    },
    orderItem: {
      findMany: jest.fn((args) => {
        // Called by createShipmentsForOrder after the order is created.
        // Return one item with a distributor so a shipment is created.
        const orderId = args?.where?.orderId ?? 1;
        return Promise.resolve([{ id: orderId * 100, product: { distributorId: 1 } }]);
      }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    payment: { create: jest.fn().mockResolvedValue({ id: 1 }) },
    invoice: {
      create: jest.fn().mockResolvedValue({ id: 1 }),
      update: jest.fn().mockResolvedValue({ id: 1 }),
      findUnique: jest.fn().mockResolvedValue(null),
    },
    shipment: {
      create: jest.fn((args) => {
        const shipment = { id: createdShipments.length + 1, ...args.data };
        createdShipments.push(shipment);
        return Promise.resolve(shipment);
      }),
    },
    user:   { findUnique: jest.fn().mockResolvedValue(null) },
    $queryRaw:   jest.fn().mockResolvedValue([]),
    // The core concurrency invariant: decrement only when stock > 0.
    $executeRaw: jest.fn(() => {
      if (stock > 0) {
        stock -= 1;
        return Promise.resolve(1); // UPDATE touched 1 row → success
      }
      return Promise.resolve(0);   // UPDATE touched 0 rows → out of stock
    }),
    $transaction: jest.fn(),
  };
  fake.$transaction.mockImplementation(async (cb) => cb(fake));

  return { fake, createdShipments, getStock: () => stock };
}

function createLoadTestApp(fakePrisma) {
  const config         = buildTestConfig();
  const userRepository = createInMemoryUserRepository();
  const app = createApp({
    config,
    userRepository,
    checkDatabase: async () => {},
    prisma:        fakePrisma,
    logger:        silentLogger,
  });
  const tokenService = createTokenService(config.jwt);
  return { app, tokenService };
}

function buyerToken(tokenService, id) {
  return `Bearer ${tokenService.sign({ id, role: 'customer' })}`;
}

// ---------- concurrent order tests ------------------------------------------

describe('concurrent checkout – stock = 1, buyers = 5', () => {
  test('exactly one buyer wins (201), the rest are turned away (409)', async () => {
    const { fake, getStock } = buildConcurrentPrisma(1);
    const { app, tokenService } = createLoadTestApp(fake);

    const responses = await Promise.all(
      [1, 2, 3, 4, 5].map((id) =>
        request(app)
          .post('/api/orders')
          .set('Authorization', buyerToken(tokenService, id))
          .send(ORDER_BODY),
      ),
    );

    const statuses = responses.map((r) => r.status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(statuses.filter((s) => s === 409)).toHaveLength(4);
    expect(getStock()).toBe(0);
  });

  test('stock never drops below zero', async () => {
    const { fake, getStock } = buildConcurrentPrisma(1);
    const { app, tokenService } = createLoadTestApp(fake);

    await Promise.all(
      [1, 2, 3].map((id) =>
        request(app)
          .post('/api/orders')
          .set('Authorization', buyerToken(tokenService, id))
          .send(ORDER_BODY),
      ),
    );

    expect(getStock()).toBeGreaterThanOrEqual(0);
  });

  test('the winning order gets a shipment (one per distributor)', async () => {
    const { fake, createdShipments } = buildConcurrentPrisma(1);
    const { app, tokenService } = createLoadTestApp(fake);

    const responses = await Promise.all(
      [1, 2, 3].map((id) =>
        request(app)
          .post('/api/orders')
          .set('Authorization', buyerToken(tokenService, id))
          .send(ORDER_BODY),
      ),
    );

    // Let the fire-and-forget invoice tasks settle.
    await new Promise((resolve) => setImmediate(resolve));

    const winners = responses.filter((r) => r.status === 201);
    expect(winners).toHaveLength(1);
    // One shipment created for the one distributor in the winning order.
    expect(createdShipments).toHaveLength(1);
    expect(fake.shipment.create).toHaveBeenCalledTimes(1);
  });

  test('the 409 response mentions stock', async () => {
    const { fake } = buildConcurrentPrisma(1);
    const { app, tokenService } = createLoadTestApp(fake);

    const responses = await Promise.all(
      [1, 2].map((id) =>
        request(app)
          .post('/api/orders')
          .set('Authorization', buyerToken(tokenService, id))
          .send(ORDER_BODY),
      ),
    );

    const failed = responses.find((r) => r.status === 409);
    expect(failed.body.error).toMatch(/stock/i);
  });
});

describe('concurrent checkout – stock = 3, buyers = 3 (all win)', () => {
  test('all buyers succeed when stock covers every order', async () => {
    const { fake, getStock } = buildConcurrentPrisma(3);
    const { app, tokenService } = createLoadTestApp(fake);

    const responses = await Promise.all(
      [1, 2, 3].map((id) =>
        request(app)
          .post('/api/orders')
          .set('Authorization', buyerToken(tokenService, id))
          .send(ORDER_BODY),
      ),
    );

    const statuses = responses.map((r) => r.status);
    expect(statuses.every((s) => s === 201)).toBe(true);
    expect(getStock()).toBe(0);
  });

  test('every winning order gets its own shipment', async () => {
    const { fake, createdShipments } = buildConcurrentPrisma(3);
    const { app, tokenService } = createLoadTestApp(fake);

    const responses = await Promise.all(
      [1, 2, 3].map((id) =>
        request(app)
          .post('/api/orders')
          .set('Authorization', buyerToken(tokenService, id))
          .send(ORDER_BODY),
      ),
    );

    await new Promise((resolve) => setImmediate(resolve));

    expect(responses.every((r) => r.status === 201)).toBe(true);
    // Three orders, each with one distributor → three shipments.
    expect(createdShipments).toHaveLength(3);
  });
});

describe('concurrent checkout – stock = 2, buyers = 5 (2 win, 3 lose)', () => {
  test('exactly two buyers win and three are rejected', async () => {
    const { fake, getStock } = buildConcurrentPrisma(2);
    const { app, tokenService } = createLoadTestApp(fake);

    const responses = await Promise.all(
      [1, 2, 3, 4, 5].map((id) =>
        request(app)
          .post('/api/orders')
          .set('Authorization', buyerToken(tokenService, id))
          .send(ORDER_BODY),
      ),
    );

    const statuses = responses.map((r) => r.status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(2);
    expect(statuses.filter((s) => s === 409)).toHaveLength(3);
    expect(getStock()).toBe(0);
  });
});

describe('payment – mock bank integration', () => {
  test('a declined card does not consume stock', async () => {
    const { fake, getStock } = buildConcurrentPrisma(5);
    const { app, tokenService } = createLoadTestApp(fake);

    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', buyerToken(tokenService, 1))
      .send({
        deliveryAddress: 'Tuzla, Istanbul',
        paymentInfo: { cardHolder: 'Bad Card', cardNumber: '4000 0000 0000 0002' },
      });

    expect(res.status).toBe(402);
    expect(getStock()).toBe(5); // stock untouched because decline is checked before the transaction
  });

  test('insufficient funds card does not consume stock', async () => {
    const { fake, getStock } = buildConcurrentPrisma(5);
    const { app, tokenService } = createLoadTestApp(fake);

    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', buyerToken(tokenService, 1))
      .send({
        deliveryAddress: 'Tuzla, Istanbul',
        paymentInfo: { cardHolder: 'Poor Buyer', cardNumber: '4000 0000 0000 9995' },
      });

    expect(res.status).toBe(402);
    expect(getStock()).toBe(5);
  });
});
