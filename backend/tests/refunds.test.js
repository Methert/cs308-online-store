// Refund = the discounted price actually paid (Sprint 5 Review, requirement 16).
//
// The whole flow runs through the real routes: checkout -> delivered -> the sales manager changes
// the discount and the price -> the customer asks for a return -> the sales manager approves it.
//   - the refund is the unit price stored on the order item (after the discount at that time),
//     never today's price
//   - an approved return puts the cards back in stock exactly once, also when two approvals
//     arrive at the same time
const request = require('supertest');
const { createApp } = require('../src/app');
const { buildTestConfig, silentLogger } = require('./helpers/testApp');
const { createInMemoryUserRepository } = require('./helpers/inMemoryUserRepository');
const { createFakeShopPrisma } = require('./helpers/fakeShopPrisma');
const { createTokenService } = require('../src/utils/tokenService');
const { discountedPrice } = require('../src/utils/pricing');
const { ROLES } = require('../src/constants/roles');

// No emails and no PDF files in these tests; the mail calls are remembered instead.
var mockNotifyCustomer;
jest.mock('../src/services/return.service', () => ({
  createReturnService: () => {
    mockNotifyCustomer = jest.fn().mockResolvedValue(undefined);
    return {
      notifyCustomer: mockNotifyCustomer,
      notifySalesManagers: jest.fn().mockResolvedValue(),
    };
  },
}));
jest.mock('../src/services/invoice.service', () => ({
  createInvoiceService: () => ({ generateAndSend: jest.fn().mockResolvedValue({}) }),
}));

const CUSTOMER_ID = 1;
const SALES_MANAGER_ID = 99;
const CARD = 5; // product id

function setup({ price = 100, discountPercent = 20, stockQuantity = 5 } = {}) {
  const prisma = createFakeShopPrisma();
  prisma.addUser({ id: CUSTOMER_ID, name: 'Ash', email: 'ash@pokeshop.test' });
  prisma.addProduct({ id: CARD, name: 'Charizard', price, discountPercent, stockQuantity });

  const config = buildTestConfig();
  const app = createApp({
    config,
    userRepository: createInMemoryUserRepository(),
    checkDatabase: async () => {},
    prisma,
    logger: silentLogger,
  });
  const tokens = createTokenService(config.jwt);
  const customer = `Bearer ${tokens.sign({ id: CUSTOMER_ID, role: ROLES.CUSTOMER })}`;
  const salesManager = `Bearer ${tokens.sign({ id: SALES_MANAGER_ID, role: ROLES.SALES_MANAGER })}`;
  return { app, prisma, customer, salesManager };
}

// The customer buys `quantity` copies, and the order is delivered.
async function buyAndDeliver({ app, prisma, customer }, quantity) {
  prisma.putInCart(CUSTOMER_ID, CARD, quantity);
  const res = await request(app)
    .post('/api/orders')
    .set('Authorization', customer)
    .send({
      deliveryAddress: 'Pallet Town, Route 1',
      paymentInfo: { cardHolder: 'Ash Ketchum', cardNumber: '4111 1111 1111 1111' },
    });
  expect(res.status).toBe(201);
  prisma.deliver(res.body.data.id);
  return res.body.data;
}

// The sales manager changes the card after the order (new price and a bigger discount).
function changeTheCardToday(prisma, { price, discountPercent }) {
  Object.assign(prisma.db.products.get(CARD), { price, discountPercent });
}

function askReturn({ app, customer }, orderId, body = {}) {
  return request(app)
    .post(`/api/orders/${orderId}/return`)
    .set('Authorization', customer)
    .send(body);
}

function decide({ app, salesManager }, returnId, action) {
  return request(app)
    .patch(`/api/returns/${returnId}`)
    .set('Authorization', salesManager)
    .send({ action });
}

const stockOf = (prisma) => prisma.db.products.get(CARD).stockQuantity;

describe('the refund is the price the customer paid', () => {
  test('checkout stores the discounted unit price on the order item', async () => {
    const ctx = setup({ price: 100, discountPercent: 20 });

    const order = await buyAndDeliver(ctx, 2);

    expect(order.items[0].unitPrice).toBe(80);
    expect(order.totalPrice).toBe(160);
  });

  test('a discount that changed after the order does not change the refund', async () => {
    const ctx = setup({ price: 100, discountPercent: 20 });
    const order = await buyAndDeliver(ctx, 2);
    // Today the card costs 120 with 50% off = 60. The customer paid 80 each.
    changeTheCardToday(ctx.prisma, { price: 120, discountPercent: 50 });

    const res = await askReturn(ctx, order.id);

    expect(res.status).toBe(202);
    expect(Number(res.body.data.returnRequests[0].refundAmount)).toBe(160); // 2 x 80
    expect(discountedPrice(120, 50) * 2).toBe(120); // what "today's price" would have given
  });

  test('a removed discount does not make the refund bigger either', async () => {
    const ctx = setup({ price: 100, discountPercent: 20 });
    const order = await buyAndDeliver(ctx, 1);
    changeTheCardToday(ctx.prisma, { price: 100, discountPercent: 0 });

    const res = await askReturn(ctx, order.id);

    expect(Number(res.body.data.returnRequests[0].refundAmount)).toBe(80); // not 100
  });

  test('prices with cents are refunded to the cent', async () => {
    // 19.99 with 15% off = 16.99 (16.9915 rounded), 3 cards = 50.97
    const ctx = setup({ price: 19.99, discountPercent: 15 });
    const order = await buyAndDeliver(ctx, 3);
    changeTheCardToday(ctx.prisma, { price: 25, discountPercent: 0 });

    const res = await askReturn(ctx, order.id);

    expect(order.items[0].unitPrice).toBe(16.99);
    expect(Number(res.body.data.returnRequests[0].refundAmount)).toBe(50.97);
  });

  test('returning the cards one by one never refunds more than was paid', async () => {
    const ctx = setup({ price: 100, discountPercent: 20 });
    const order = await buyAndDeliver(ctx, 2);
    changeTheCardToday(ctx.prisma, { price: 150, discountPercent: 0 });
    const line = order.items[0].id;

    const first = await askReturn(ctx, order.id, { items: [{ orderItemId: line, quantity: 1 }] });
    const second = await askReturn(ctx, order.id, { items: [{ orderItemId: line, quantity: 1 }] });
    const third = await askReturn(ctx, order.id, { items: [{ orderItemId: line, quantity: 1 }] });

    expect(Number(first.body.data.returnRequests[0].refundAmount)).toBe(80);
    expect(Number(second.body.data.returnRequests[0].refundAmount)).toBe(80);
    expect(third.status).toBe(409);
    const refunded = ctx.prisma.db.returnRequests.reduce((sum, r) => sum + r.refundAmount, 0);
    expect(refunded).toBe(order.totalPrice);
  });

  test('the approval email tells the customer the amount they paid', async () => {
    const ctx = setup({ price: 100, discountPercent: 20 });
    const order = await buyAndDeliver(ctx, 2);
    changeTheCardToday(ctx.prisma, { price: 120, discountPercent: 50 });
    const ask = await askReturn(ctx, order.id);

    await decide(ctx, ask.body.data.returnRequests[0].id, 'approve');

    expect(mockNotifyCustomer).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'approve', refundAmount: 160, orderId: order.id }),
    );
  });
});

describe("the sales manager's returns list (issue #90)", () => {
  const listReturns = ({ app, salesManager }) =>
    request(app).get('/api/returns').set('Authorization', salesManager);

  test("shows the price paid per card next to the refund, not today's price", async () => {
    const ctx = setup({ price: 100, discountPercent: 20 });
    const order = await buyAndDeliver(ctx, 2);
    changeTheCardToday(ctx.prisma, { price: 120, discountPercent: 50 });
    await askReturn(ctx, order.id);

    const res = await listReturns(ctx);

    expect(res.status).toBe(200);
    const [row] = res.body.data.returns;
    expect(row).toMatchObject({
      quantity: 2,
      unit_price: '80.00', // paid 100 with 20% off
      refund_amount: '160.00', // = unit_price x quantity
      status: 'requested',
      reviewed_at: null, // not decided yet
    });
    expect(Number(row.unit_price) * row.quantity).toBe(Number(row.refund_amount));
  });

  test('shows when the request was decided', async () => {
    const ctx = setup();
    const order = await buyAndDeliver(ctx, 1);
    const ask = await askReturn(ctx, order.id);
    const before = Date.now();

    await decide(ctx, ask.body.data.returnRequests[0].id, 'approve');
    const [row] = (await listReturns(ctx)).body.data.returns;

    expect(row.status).toBe('approved');
    expect(new Date(row.reviewed_at).getTime()).toBeGreaterThanOrEqual(before);
  });
});

describe('the stock comes back exactly once', () => {
  test('approving puts the returned cards back in stock', async () => {
    const ctx = setup({ stockQuantity: 5 });
    const order = await buyAndDeliver(ctx, 2);
    expect(stockOf(ctx.prisma)).toBe(3);
    const ask = await askReturn(ctx, order.id);

    const res = await decide(ctx, ask.body.data.returnRequests[0].id, 'approve');

    expect(res.status).toBe(200);
    expect(stockOf(ctx.prisma)).toBe(5);
  });

  test('approving the same request again gives 409 and does not add stock', async () => {
    const ctx = setup({ stockQuantity: 5 });
    const order = await buyAndDeliver(ctx, 2);
    const ask = await askReturn(ctx, order.id);
    const id = ask.body.data.returnRequests[0].id;
    await decide(ctx, id, 'approve');

    const again = await decide(ctx, id, 'approve');

    expect(again.status).toBe(409);
    expect(stockOf(ctx.prisma)).toBe(5);
  });

  test('two approvals at the same moment: one wins, the stock comes back once', async () => {
    const ctx = setup({ stockQuantity: 5 });
    const order = await buyAndDeliver(ctx, 2);
    const ask = await askReturn(ctx, order.id);
    const id = ask.body.data.returnRequests[0].id;

    const answers = await Promise.all([
      decide(ctx, id, 'approve'),
      decide(ctx, id, 'approve'),
      decide(ctx, id, 'approve'),
    ]);

    expect(answers.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect(stockOf(ctx.prisma)).toBe(5);
  });

  test('a rejected request does not add stock and cannot be approved later', async () => {
    const ctx = setup({ stockQuantity: 5 });
    const order = await buyAndDeliver(ctx, 2);
    const ask = await askReturn(ctx, order.id);
    const id = ask.body.data.returnRequests[0].id;

    await decide(ctx, id, 'reject');
    const approveLater = await decide(ctx, id, 'approve');

    expect(approveLater.status).toBe(409);
    expect(stockOf(ctx.prisma)).toBe(3);
  });

  test('a card that is being returned cannot be asked for twice', async () => {
    const ctx = setup({ stockQuantity: 5 });
    const order = await buyAndDeliver(ctx, 2);
    await askReturn(ctx, order.id);

    const again = await askReturn(ctx, order.id);

    expect(again.status).toBe(409);
    expect(ctx.prisma.db.returnRequests).toHaveLength(1);
  });
});
