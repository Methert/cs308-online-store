// Sprint 6 flows through the real routes (Berat's tasks):
//   1. the sales manager changes a price: new orders pay it, older orders keep what they paid
//   2. My orders (GET /api/orders) shows each card's return requests and their status
//   3. a card bought at a discount can be rated and commented like any other card
//
// Checkout, returns, reviews and the price/discount endpoints all run as in the shop, over a small
// fake database (helpers/fakeShopPrisma.js).
const request = require('supertest');
const { createApp } = require('../src/app');
const { buildTestConfig, silentLogger } = require('./helpers/testApp');
const { createInMemoryUserRepository } = require('./helpers/inMemoryUserRepository');
const { createFakeShopPrisma } = require('./helpers/fakeShopPrisma');
const { createTokenService } = require('../src/utils/tokenService');
const { ROLES } = require('../src/constants/roles');

// No emails and no PDF files in these tests.
jest.mock('../src/services/return.service', () => ({
  createReturnService: () => ({
    notifyCustomer: jest.fn().mockResolvedValue(undefined),
    notifySalesManagers: jest.fn().mockResolvedValue(undefined),
  }),
}));
jest.mock('../src/services/invoice.service', () => ({
  createInvoiceService: () => ({ generateAndSend: jest.fn().mockResolvedValue({}) }),
}));

const CUSTOMER_ID = 1;
const OTHER_CUSTOMER_ID = 2;
const CARD = 5;

function setup({ price = 100, discountPercent = 0, stockQuantity = 10 } = {}) {
  const prisma = createFakeShopPrisma();
  prisma.addUser({ id: CUSTOMER_ID, name: 'Ash', email: 'ash@pokeshop.test' });
  prisma.addUser({ id: OTHER_CUSTOMER_ID, name: 'Misty', email: 'misty@pokeshop.test' });
  prisma.addProduct({ id: CARD, name: 'Charizard', price, discountPercent, stockQuantity });

  const config = buildTestConfig();
  const app = createApp({
    config,
    userRepository: createInMemoryUserRepository(),
    checkDatabase: async () => {},
    prisma,
    discountNotifier: { notify: async ({ users }) => ({ emailsSent: users.length }) },
    logger: silentLogger,
  });
  const tokens = createTokenService(config.jwt);
  const as = (id, role) => `Bearer ${tokens.sign({ id, role })}`;
  return {
    app,
    prisma,
    customer: as(CUSTOMER_ID, ROLES.CUSTOMER),
    otherCustomer: as(OTHER_CUSTOMER_ID, ROLES.CUSTOMER),
    salesManager: as(99, ROLES.SALES_MANAGER),
  };
}

async function buy({ app, prisma, customer }, quantity, userId = CUSTOMER_ID) {
  prisma.putInCart(userId, CARD, quantity);
  const res = await request(app)
    .post('/api/orders')
    .set('Authorization', customer)
    .send({
      deliveryAddress: 'Pallet Town, Route 1',
      paymentInfo: { cardHolder: 'Ash Ketchum', cardNumber: '4111 1111 1111 1111' },
    });
  expect(res.status).toBe(201);
  return res.body.data;
}

async function buyAndDeliver(ctx, quantity) {
  const order = await buy(ctx, quantity);
  ctx.prisma.deliver(order.id);
  return order;
}

const setPrice = ({ app, salesManager }, price) =>
  request(app)
    .patch(`/api/products/${CARD}/price`)
    .set('Authorization', salesManager)
    .send({ price });

const setDiscount = ({ app, salesManager }, discountPercent) =>
  request(app)
    .patch(`/api/products/${CARD}/discount`)
    .set('Authorization', salesManager)
    .send({ discountPercent });

const myOrders = ({ app, customer }) =>
  request(app).get('/api/orders').set('Authorization', customer);

const askReturn = ({ app, customer }, orderId, body = {}) =>
  request(app).post(`/api/orders/${orderId}/return`).set('Authorization', customer).send(body);

const decide = ({ app, salesManager }, returnId, action) =>
  request(app)
    .patch(`/api/returns/${returnId}`)
    .set('Authorization', salesManager)
    .send({ action });

const review = ({ app, customer }, body) =>
  request(app).post('/api/reviews').set('Authorization', customer).send(body);

// --- 1. The sales manager's price -----------------------------------------------------------

describe('the price the sales manager sets is what new orders pay', () => {
  test('checkout charges the new price, with the discount on it', async () => {
    const ctx = setup({ price: 100, discountPercent: 20 });

    const changed = await setPrice(ctx, 150);
    const order = await buy(ctx, 2);

    expect(changed.status).toBe(200);
    expect(order.items[0].unitPrice).toBe(120); // 150 with 20% off
    expect(order.totalPrice).toBe(240);
  });

  test('an older order keeps the price it was bought for, also for its refund', async () => {
    const ctx = setup({ price: 100 });
    const oldOrder = await buyAndDeliver(ctx, 1);

    await setPrice(ctx, 300);
    const ask = await askReturn(ctx, oldOrder.id);
    const [mine] = (await myOrders(ctx)).body.data.orders;

    expect(Number(mine.items[0].unitPrice)).toBe(100);
    expect(Number(ask.body.data.returnRequests[0].refundAmount)).toBe(100); // not 300
  });

  test('a lower price is charged too, and nobody is emailed for it', async () => {
    const ctx = setup({ price: 100 });

    const res = await setPrice(ctx, 60);
    const order = await buy(ctx, 1);

    expect(res.body.data).not.toHaveProperty('notification');
    expect(order.items[0].unitPrice).toBe(60);
  });
});

// --- 2. Return requests in My orders --------------------------------------------------------

describe('My orders shows the return requests of every card', () => {
  test('a card nobody asked to return has an empty list', async () => {
    const ctx = setup();
    await buyAndDeliver(ctx, 2);

    const [order] = (await myOrders(ctx)).body.data.orders;

    expect(order.items[0].returnRequests).toEqual([]);
  });

  test('an asked return shows as requested, with its quantity and refund', async () => {
    const ctx = setup({ price: 100, discountPercent: 20 });
    const bought = await buyAndDeliver(ctx, 2);
    await askReturn(ctx, bought.id, {
      items: [{ orderItemId: bought.items[0].id, quantity: 1 }],
      reason: 'Bent corner',
    });

    const [order] = (await myOrders(ctx)).body.data.orders;

    expect(order.items[0].returnRequests).toEqual([
      {
        id: expect.any(Number),
        quantity: 1,
        status: 'requested',
        refundAmount: 80,
        reason: 'Bent corner',
        createdAt: expect.any(String),
        reviewedAt: null,
      },
    ]);
  });

  test("the sales manager's decision shows up with its time", async () => {
    const ctx = setup();
    const bought = await buyAndDeliver(ctx, 2);
    const line = bought.items[0].id;
    const first = await askReturn(ctx, bought.id, { items: [{ orderItemId: line, quantity: 1 }] });
    await decide(ctx, first.body.data.returnRequests[0].id, 'approve');
    const second = await askReturn(ctx, bought.id, { items: [{ orderItemId: line, quantity: 1 }] });
    await decide(ctx, second.body.data.returnRequests[0].id, 'reject');

    const [order] = (await myOrders(ctx)).body.data.orders;
    const requests = order.items[0].returnRequests;

    expect(requests.map((r) => r.status)).toEqual(['approved', 'rejected']);
    for (const r of requests) expect(Number.isNaN(Date.parse(r.reviewedAt))).toBe(false);
  });

  test('the list is enough to know how many cards can still be returned', async () => {
    const ctx = setup();
    const bought = await buyAndDeliver(ctx, 3);
    const line = bought.items[0].id;
    await askReturn(ctx, bought.id, { items: [{ orderItemId: line, quantity: 2 }] });

    const [order] = (await myOrders(ctx)).body.data.orders;
    const item = order.items[0];
    const taken = item.returnRequests
      .filter((r) => r.status !== 'rejected')
      .reduce((sum, r) => sum + r.quantity, 0);

    expect(item.quantity - taken).toBe(1);
    // and the shop agrees: one more card can be returned, a second one cannot
    const one = await askReturn(ctx, bought.id, { items: [{ orderItemId: line, quantity: 1 }] });
    const more = await askReturn(ctx, bought.id, { items: [{ orderItemId: line, quantity: 1 }] });
    expect(one.status).toBe(202);
    expect(more.status).toBe(409);
  });

  test('a single order (GET /api/orders/:id) has the same field', async () => {
    const ctx = setup();
    const bought = await buyAndDeliver(ctx, 1);
    await askReturn(ctx, bought.id);

    const res = await request(ctx.app)
      .get(`/api/orders/${bought.id}`)
      .set('Authorization', ctx.customer);

    expect(res.body.data.items[0].returnRequests).toHaveLength(1);
    expect(res.body.data.items[0].returnRequests[0].status).toBe('requested');
  });

  test("another customer's return requests never show up", async () => {
    const ctx = setup();
    const bought = await buyAndDeliver(ctx, 1);
    await askReturn(ctx, bought.id);

    const theirs = await myOrders({ ...ctx, customer: ctx.otherCustomer });

    expect(theirs.body.data.orders).toEqual([]);
  });
});

// --- 3. Reviewing a card bought at a discount -----------------------------------------------

describe('a card bought at a discount can be reviewed', () => {
  async function boughtAtDiscount() {
    const ctx = setup({ price: 100 });
    await setDiscount(ctx, 25); // the sales manager's discount, through the API
    const order = await buyAndDeliver(ctx, 1);
    expect(order.items[0].unitPrice).toBe(75); // really bought at the discount
    return { ctx, order, line: order.items[0].id };
  }

  test('the customer rates and comments it once it is delivered', async () => {
    const { ctx, line } = await boughtAtDiscount();

    const res = await review(ctx, { orderItemId: line, rating: 5, comment: 'Great deal!' });

    expect(res.status).toBe(201);
    expect(res.body.data.review ?? res.body.data).toMatchObject({
      orderItemId: line,
      productId: CARD,
      rating: 5,
      comment: 'Great deal!',
      commentStatus: 'pending', // waits for the product manager like every comment
    });
  });

  test('the rating counts for the card at once', async () => {
    const { ctx, line } = await boughtAtDiscount();
    await review(ctx, { orderItemId: line, rating: 4 });

    const res = await request(ctx.app).get(`/api/reviews/product/${CARD}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ ratingCount: 1, averageRating: 4 });
  });

  test('a later price or discount change does not matter', async () => {
    const { ctx, line } = await boughtAtDiscount();
    await setDiscount(ctx, 0);
    await setPrice(ctx, 250);

    const res = await review(ctx, { orderItemId: line, rating: 5 });

    expect(res.status).toBe(201);
  });

  test('My orders shows the review on the discounted card', async () => {
    const { ctx, line } = await boughtAtDiscount();
    await review(ctx, { orderItemId: line, rating: 3 });

    const [order] = (await myOrders(ctx)).body.data.orders;

    expect(order.items[0].review).toMatchObject({ rating: 3 });
  });

  test('the same rules as any card: once only, and only after delivery', async () => {
    const { ctx, line } = await boughtAtDiscount();
    await review(ctx, { orderItemId: line, rating: 5 });
    const again = await review(ctx, { orderItemId: line, rating: 1 });

    const notDelivered = await buy(ctx, 1); // also at 25% off, still processing
    const early = await review(ctx, { orderItemId: notDelivered.items[0].id, rating: 5 });

    expect(again.status).toBe(409);
    expect(early.status).toBe(403);
  });

  test('another customer cannot review it', async () => {
    const { ctx, line } = await boughtAtDiscount();

    const res = await review(
      { ...ctx, customer: ctx.otherCustomer },
      { orderItemId: line, rating: 1 },
    );

    expect(res.status).toBe(403);
  });
});
