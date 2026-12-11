// Return and review eligibility by shipment status (Sprint 4 Review): a card can be reviewed or
// returned once ITS shipment is delivered, even if another shipment of the order is on the way.
// Cards of orders placed before shipments existed have none, and use the order's status.
const request = require('supertest');
const { createApp } = require('../src/app');
const { createReviewService } = require('../src/services/review.service');
const { createInMemoryUserRepository } = require('./helpers/inMemoryUserRepository');
const { buildTestConfig, silentLogger } = require('./helpers/testApp');
const { createTokenService } = require('../src/utils/tokenService');

// The order code would email the sales managers; not here.
jest.mock('../src/services/invoice.service', () => ({
  createInvoiceService: () => ({ generateAndSend: jest.fn().mockResolvedValue({}) }),
}));

describe('review eligibility', () => {
  function reviewFor({ orderStatus, shipmentStatus }) {
    const reviewRepository = {
      findOrderItemForReview: jest.fn().mockResolvedValue({
        id: 11,
        productId: 7,
        order: { userId: 1, status: orderStatus },
        shipment: shipmentStatus === undefined ? null : { status: shipmentStatus },
        review: null,
      }),
      create: jest.fn(async (data) => ({ id: 1, ...data })),
    };
    const service = createReviewService({ reviewRepository });
    return () => service.submitReview(1, { orderItemId: 11, rating: 5, comment: 'Nice' });
  }

  test("allowed when the card's shipment is delivered, while the order is still in transit", async () => {
    const submit = reviewFor({ orderStatus: 'in_transit', shipmentStatus: 'delivered' });

    await expect(submit()).resolves.toMatchObject({ rating: 5, commentStatus: 'pending' });
  });

  test("refused while the card's shipment is still on the way", async () => {
    const submit = reviewFor({ orderStatus: 'in_transit', shipmentStatus: 'in_transit' });

    await expect(submit()).rejects.toMatchObject({ statusCode: 403 });
  });

  test("a card with no shipment (older order) uses the order's status", async () => {
    await expect(reviewFor({ orderStatus: 'delivered' })()).resolves.toBeDefined();
    await expect(reviewFor({ orderStatus: 'in_transit' })()).rejects.toMatchObject({
      statusCode: 403,
    });
  });
});

describe('return eligibility (POST /api/orders/:id/return)', () => {
  // An order from 5 days ago with two cards from two distributors:
  //   line 11 (2 × 100.00) in a delivered shipment, line 12 (1 × 50.00) in one still on the way.
  function partlyDeliveredOrder({ line12Shipment = { status: 'in_transit' } } = {}) {
    const fake = {
      order: {
        findUnique: jest.fn().mockResolvedValue({
          id: 7,
          userId: 1,
          status: 'in_transit',
          createdAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString(),
          shipments: [{ status: 'delivered' }, line12Shipment ?? { status: 'in_transit' }],
        }),
      },
      orderItem: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 11,
            productId: 1,
            quantity: 2,
            unitPrice: '100.00',
            returnRequests: [],
            shipment: { status: 'delivered' },
          },
          {
            id: 12,
            productId: 2,
            quantity: 1,
            unitPrice: '50.00',
            returnRequests: [],
            shipment: line12Shipment,
          },
        ]),
      },
      returnRequest: {
        create: jest.fn(async ({ data }) => ({ id: 100, status: 'requested', ...data })),
      },
      user: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn().mockResolvedValue(null),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
      $transaction: jest.fn(),
    };
    fake.$transaction.mockImplementation(async (cb) => cb(fake));
    const config = buildTestConfig();
    const app = createApp({
      config,
      userRepository: createInMemoryUserRepository(),
      checkDatabase: async () => {},
      prisma: fake,
      logger: silentLogger,
    });
    const token = createTokenService(config.jwt).sign({ id: 1, role: 'customer' });
    const send = (body) =>
      request(app).post('/api/orders/7/return').set('Authorization', `Bearer ${token}`).send(body);
    return { fake, send };
  }

  test('without items, only the cards of delivered shipments are requested', async () => {
    const { fake, send } = partlyDeliveredOrder();

    const res = await send({ reason: 'Wrong card' });

    expect(res.status).toBe(202);
    expect(fake.returnRequest.create.mock.calls.map(([{ data }]) => data.orderItemId)).toEqual([
      11,
    ]);
  });

  test('asking for a card whose shipment has not arrived gives 409', async () => {
    const { fake, send } = partlyDeliveredOrder();

    const res = await send({ items: [{ orderItemId: 12, quantity: 1 }] });

    expect(res.status).toBe(409);
    expect(res.body.error).toBe('Order item 12 has not been delivered yet');
    expect(fake.returnRequest.create).not.toHaveBeenCalled();
  });

  test('a card from the delivered shipment can be chosen', async () => {
    const { fake, send } = partlyDeliveredOrder();

    const res = await send({ items: [{ orderItemId: 11, quantity: 1 }] });

    expect(res.status).toBe(202);
    expect(fake.returnRequest.create.mock.calls[0][0].data).toMatchObject({
      orderItemId: 11,
      quantity: 1,
      refundAmount: 100,
    });
  });

  test('nothing delivered yet gives 409', async () => {
    const { fake, send } = partlyDeliveredOrder();
    fake.order.findUnique.mockResolvedValue({
      id: 7,
      userId: 1,
      status: 'in_transit',
      createdAt: new Date().toISOString(),
      shipments: [{ status: 'in_transit' }, { status: 'processing' }],
    });

    const res = await send({});

    expect(res.status).toBe(409);
    expect(res.body.error).toBe('Only delivered orders can be returned');
  });
});
