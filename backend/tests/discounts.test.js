// Discount API for sales managers with wish-list notifications (requirement 11):
//   PATCH /api/products/:id/discount   { "discountPercent": 20 }
// plus the discounted price in the shop and at checkout.
const request = require('supertest');
const { createTestApp, buildTestConfig, silentLogger } = require('./helpers/testApp');
const { seedCatalog } = require('./helpers/inMemoryCatalogRepositories');
const { createInMemoryUserRepository } = require('./helpers/inMemoryUserRepository');
const { createApp } = require('../src/app');
const { createTokenService } = require('../src/utils/tokenService');
const { discountedPrice } = require('../src/utils/pricing');
const { createDiscountNotifier, buildMessage } = require('../src/services/discountNotifier');
const { ROLES } = require('../src/constants/roles');

// Checkout must not create real PDFs or emails in these tests.
jest.mock('../src/services/invoice.service', () => ({
  createInvoiceService: () => ({ generateAndSend: jest.fn().mockResolvedValue({}) }),
}));

async function setup() {
  const ctx = createTestApp();
  const seeded = await seedCatalog(ctx.catalog);
  const sales = ctx.bearerFor(ROLES.SALES_MANAGER);
  return { ...ctx, seeded, sales };
}

function setDiscount(app, auth, productId, body) {
  return request(app)
    .patch(`/api/products/${productId}/discount`)
    .set('Authorization', auth)
    .send(body);
}

describe('discountedPrice', () => {
  test.each([
    [100, 0, 100],
    [100, 25, 75],
    [129.9, 10, 116.91],
    [19.99, 15, 16.99],
    ['45.00', 33, 30.15],
    [0.05, 50, 0.03],
  ])('%p with %p%% off is %p', (price, percent, expected) => {
    expect(discountedPrice(price, percent)).toBe(expected);
  });

  test('no discount given means the full price', () => {
    expect(discountedPrice(22.5)).toBe(22.5);
    expect(discountedPrice(22.5, undefined)).toBe(22.5);
  });
});

describe('PATCH /api/products/:id/discount', () => {
  test('a sales manager sets a discount; the shop shows the new price', async () => {
    const { app, sales, seeded } = await setup();

    const res = await setDiscount(app, sales, seeded.charizardEx.id, { discountPercent: 20 });
    const shop = await request(app).get(`/api/products/${seeded.charizardEx.id}`);

    expect(res.status).toBe(200);
    expect(res.body.data.product).toMatchObject({
      price: 129.9,
      discountPercent: 20,
      discountedPrice: 103.92,
      cost: 60,
    });
    expect(shop.body.data.product).toMatchObject({ discountPercent: 20, discountedPrice: 103.92 });
  });

  test('0 removes the discount', async () => {
    const { app, sales, seeded } = await setup();
    await setDiscount(app, sales, seeded.pikachu.id, { discountPercent: 30 });

    const res = await setDiscount(app, sales, seeded.pikachu.id, { discountPercent: 0 });

    expect(res.body.data.product).toMatchObject({ discountPercent: 0, discountedPrice: 22.5 });
  });

  test('everyone with the card on their wish list is notified', async () => {
    const { app, sales, seeded, wishlist, notifiedMails } = await setup();
    await wishlist.add(1, seeded.pikachu.id);
    await wishlist.add(2, seeded.pikachu.id);
    await wishlist.add(3, seeded.blastoise.id); // another card: not notified

    const res = await setDiscount(app, sales, seeded.pikachu.id, { discountPercent: 20 });

    expect(res.body.data.notification).toEqual({ usersNotified: 2, emailsSent: 2 });
    expect(notifiedMails.map((m) => m.to)).toEqual(['user1@pokeshop.test', 'user2@pokeshop.test']);
    expect(notifiedMails[0]).toMatchObject({ discountPercent: 20, newPrice: 18 });
  });

  test('nobody is notified when nobody wants the card', async () => {
    const { app, sales, seeded } = await setup();

    const res = await setDiscount(app, sales, seeded.pikachu.id, { discountPercent: 20 });

    expect(res.body.data.notification).toEqual({ usersNotified: 0, emailsSent: 0 });
  });

  test('only a bigger discount notifies again; the same or a smaller one does not', async () => {
    const { app, sales, seeded, wishlist, notifiedMails } = await setup();
    await wishlist.add(1, seeded.pikachu.id);

    await setDiscount(app, sales, seeded.pikachu.id, { discountPercent: 20 });
    const same = await setDiscount(app, sales, seeded.pikachu.id, { discountPercent: 20 });
    const smaller = await setDiscount(app, sales, seeded.pikachu.id, { discountPercent: 10 });
    const bigger = await setDiscount(app, sales, seeded.pikachu.id, { discountPercent: 30 });

    expect(same.body.data.notification.usersNotified).toBe(0);
    expect(smaller.body.data.notification.usersNotified).toBe(0);
    expect(bigger.body.data.notification.usersNotified).toBe(1);
    expect(notifiedMails).toHaveLength(2);
  });

  test('a product that does not exist gives 404', async () => {
    const { app, sales } = await setup();

    const res = await setDiscount(app, sales, 999, { discountPercent: 10 });

    expect(res.status).toBe(404);
  });

  test('a removed product cannot be discounted (409)', async () => {
    const { app, sales, seeded } = await setup();

    const res = await setDiscount(app, sales, seeded.removed.id, { discountPercent: 10 });

    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'A removed product cannot be discounted' });
  });

  test.each([
    [{}, 'discountPercent'],
    [{ discountPercent: -5 }, 'discountPercent'],
    [{ discountPercent: 91 }, 'discountPercent'],
    [{ discountPercent: 12.5 }, 'discountPercent'],
    [{ discountPercent: '10' }, 'discountPercent'],
  ])('rejects %p with 400', async (body, field) => {
    const { app, sales, seeded } = await setup();

    const res = await setDiscount(app, sales, seeded.pikachu.id, body);

    expect(res.status).toBe(400);
    expect(res.body.details[0].field).toBe(field);
  });

  test('rejects unknown fields such as price', async () => {
    const { app, sales, seeded } = await setup();

    const res = await setDiscount(app, sales, seeded.pikachu.id, {
      discountPercent: 10,
      price: 1,
    });

    expect(res.status).toBe(400);
    expect(res.body.details[0].message).toBe('Unknown field: price');
  });

  test('90% is the largest discount allowed', async () => {
    const { app, sales, seeded } = await setup();

    const res = await setDiscount(app, sales, seeded.pikachu.id, { discountPercent: 90 });

    expect(res.status).toBe(200);
    expect(res.body.data.product.discountedPrice).toBe(2.25);
  });

  test('the product manager cannot set discounts, also not through PATCH /api/products/:id', async () => {
    const { app, seeded, bearerFor } = await setup();
    const pm = bearerFor(ROLES.PRODUCT_MANAGER);

    const viaDiscount = await setDiscount(app, pm, seeded.pikachu.id, { discountPercent: 10 });
    const viaUpdate = await request(app)
      .patch(`/api/products/${seeded.pikachu.id}`)
      .set('Authorization', pm)
      .send({ discountPercent: 10 });

    expect(viaDiscount.status).toBe(403);
    expect(viaUpdate.status).toBe(400);
  });
});

describe('discount emails (discountNotifier)', () => {
  const product = { id: 7, name: 'Pikachu', model: '173/165', price: 22.5 };
  const users = [
    { id: 1, name: 'Ash', email: 'ash@pokeshop.test' },
    { id: 2, name: 'Misty', email: 'misty@pokeshop.test' },
  ];

  test('the email tells the old and the new price', () => {
    const mail = buildMessage({ user: users[0], product, discountPercent: 20, newPrice: 18 });

    expect(mail.to).toBe('ash@pokeshop.test');
    expect(mail.subject).toBe('Pikachu is now 20% off');
    expect(mail.text).toContain('Dear Ash,');
    expect(mail.text).toContain('Old price: $22.50');
    expect(mail.text).toContain('New price: $18.00 (20% off)');
  });

  test('sends one email per user with the SMTP settings', async () => {
    const sent = [];
    const createTransport = jest.fn(() => ({ sendMail: async (mail) => sent.push(mail) }));
    const notifier = createDiscountNotifier({
      env: { SMTP_HOST: 'smtp.test', SMTP_PORT: '465', SMTP_FROM: 'shop@pokeshop.test' },
      createTransport,
    });

    const result = await notifier.notify({ users, product, discountPercent: 20, newPrice: 18 });

    expect(result).toEqual({ emailsSent: 2 });
    expect(createTransport).toHaveBeenCalledWith(
      expect.objectContaining({ host: 'smtp.test', port: 465, secure: true }),
    );
    expect(sent.map((m) => [m.from, m.to])).toEqual([
      ['shop@pokeshop.test', 'ash@pokeshop.test'],
      ['shop@pokeshop.test', 'misty@pokeshop.test'],
    ]);
  });

  test('without SMTP_HOST no email is sent (and nothing crashes)', async () => {
    const createTransport = jest.fn();
    const notifier = createDiscountNotifier({ env: {}, createTransport });

    const result = await notifier.notify({ users, product, discountPercent: 20, newPrice: 18 });

    expect(result).toEqual({ emailsSent: 0 });
    expect(createTransport).not.toHaveBeenCalled();
  });

  test('one failed email does not stop the others, and the failure is logged', async () => {
    const logger = { error: jest.fn() };
    const notifier = createDiscountNotifier({
      env: { SMTP_HOST: 'smtp.test' },
      createTransport: () => ({
        sendMail: async (mail) => {
          if (mail.to === 'ash@pokeshop.test') throw new Error('mailbox full');
        },
      }),
      logger,
    });

    const result = await notifier.notify({ users, product, discountPercent: 20, newPrice: 18 });

    expect(result).toEqual({ emailsSent: 1 });
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('1 of 2'));
  });
});

describe('checkout charges the discounted price (POST /api/orders)', () => {
  // The order route talks to Prisma directly, so these tests give it a fake Prisma.
  function buildApp(cartItems) {
    const fake = {
      cart: { findUnique: jest.fn().mockResolvedValue({ id: 10, items: cartItems }) },
      cartItem: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
      order: { create: jest.fn().mockResolvedValue({ id: 7, items: [] }) },
      orderItem: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      shipment: { create: jest.fn().mockResolvedValue({ id: 1 }) },
      payment: { create: jest.fn().mockResolvedValue({ id: 1 }) },
      $executeRaw: jest.fn().mockResolvedValue(1),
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
    const token = createTokenService(config.jwt).sign({ id: 1, role: ROLES.CUSTOMER });
    return { app, fake, auth: `Bearer ${token}` };
  }

  const ORDER_BODY = {
    deliveryAddress: 'Pallet Town, Route 1',
    paymentInfo: { cardHolder: 'Ash Ketchum', cardNumber: '4111 1111 1111 1111' },
  };

  test('each card is stored with its discounted unit price and the total uses it', async () => {
    const { app, fake, auth } = buildApp([
      {
        product: { id: 1, name: 'Pikachu', price: '22.50', discountPercent: 20, stockQuantity: 5 },
        quantity: 2,
      },
      {
        product: { id: 2, name: 'Mew', price: '19.99', discountPercent: 0, stockQuantity: 5 },
        quantity: 1,
      },
    ]);

    const res = await request(app).post('/api/orders').set('Authorization', auth).send(ORDER_BODY);

    expect(res.status).toBe(201);
    const { data } = fake.order.create.mock.calls[0][0];
    expect(data.items.create.map((item) => item.unitPrice)).toEqual([18, 19.99]);
    expect(data.totalPrice).toBe(55.99); // 2 × 18 + 19.99
    expect(fake.payment.create.mock.calls[0][0].data.amount).toBe(55.99);
  });

  test('a card without a discount is charged its full price', async () => {
    const { app, fake, auth } = buildApp([
      { product: { id: 1, name: 'Pikachu', price: '22.50', stockQuantity: 5 }, quantity: 3 },
    ]);

    await request(app).post('/api/orders').set('Authorization', auth).send(ORDER_BODY);

    expect(fake.order.create.mock.calls[0][0].data.totalPrice).toBe(67.5);
  });
});
