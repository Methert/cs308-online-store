// The delivery address of an order is stored encrypted (requirement 17), and everybody who may
// see the order still gets it in plain text: the customer, the product manager, whoever opens the
// invoice, and the support agent.
const crypto = require('crypto');
const request = require('supertest');
const { createApp } = require('../src/app');
const { buildTestConfig, silentLogger } = require('./helpers/testApp');
const { createInMemoryUserRepository } = require('./helpers/inMemoryUserRepository');
const { createFakeShopPrisma } = require('./helpers/fakeShopPrisma');
const { createTokenService } = require('../src/utils/tokenService');
const { createDeliveryRepository } = require('../src/repositories/delivery.repository');
const { createInvoiceRepository } = require('../src/repositories/invoice.repository');
const { createSupportRepository } = require('../src/repositories/support.repository');
const { createDemoOrder, ensureInvoicePdf } = require('../prisma/seed-orders');
const {
  encryptOrderAddress,
  decryptOrderAddress,
  decryptOrder,
  encryptUserData,
  isEncryptedText,
} = require('../src/utils/dataCrypto');
const { ROLES } = require('../src/constants/roles');

const mockGenerateAndSend = jest.fn().mockResolvedValue({});
jest.mock('../src/services/invoice.service', () => ({
  createInvoiceService: () => ({ generateAndSend: mockGenerateAndSend }),
}));

const ADDRESS = 'Pallet Town, Route 1';
const CUSTOMER_ID = 1;

let savedKey;
beforeEach(() => {
  savedKey = process.env.DATA_ENCRYPTION_KEY;
  process.env.DATA_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
  mockGenerateAndSend.mockClear();
});
afterEach(() => {
  if (savedKey === undefined) delete process.env.DATA_ENCRYPTION_KEY;
  else process.env.DATA_ENCRYPTION_KEY = savedKey;
});

describe('orders API', () => {
  async function placeOrder() {
    const prisma = createFakeShopPrisma();
    prisma.addUser({ id: CUSTOMER_ID, name: 'Ash', email: 'ash@pokeshop.test' });
    prisma.addProduct({ id: 5, name: 'Charizard', price: 100, stockQuantity: 5 });
    prisma.putInCart(CUSTOMER_ID, 5, 1);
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
    const placed = await request(app)
      .post('/api/orders')
      .set('Authorization', customer)
      .send({
        deliveryAddress: ADDRESS,
        paymentInfo: { cardHolder: 'Ash Ketchum', cardNumber: '4111 1111 1111 1111' },
      });
    expect(placed.status).toBe(201);
    return { app, prisma, customer, placed: placed.body.data };
  }

  test('checkout stores the address unreadable and answers in plain text', async () => {
    const { prisma, placed } = await placeOrder();

    const stored = prisma.db.orders[0].deliveryAddress;
    expect(isEncryptedText(stored)).toBe(true);
    expect(stored).not.toContain('Pallet');
    expect(placed.deliveryAddress).toBe(ADDRESS);
  });

  test('the invoice of a new order gets the plain address', async () => {
    await placeOrder();

    expect(mockGenerateAndSend).toHaveBeenCalledWith(
      expect.objectContaining({ deliveryAddress: ADDRESS }),
    );
  });

  test('my orders and one order show the plain address', async () => {
    const { app, customer, placed } = await placeOrder();

    const list = await request(app).get('/api/orders').set('Authorization', customer);
    const one = await request(app).get(`/api/orders/${placed.id}`).set('Authorization', customer);

    expect(list.body.data.orders.map((order) => order.deliveryAddress)).toEqual([ADDRESS]);
    expect(one.body.data.deliveryAddress).toBe(ADDRESS);
  });

  test('cancelling answers with the plain address and keeps it encrypted', async () => {
    const { app, prisma, customer, placed } = await placeOrder();

    const res = await request(app)
      .put(`/api/orders/${placed.id}/cancel`)
      .set('Authorization', customer);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'cancelled', deliveryAddress: ADDRESS });
    expect(isEncryptedText(prisma.db.orders[0].deliveryAddress)).toBe(true);
  });
});

describe('delivery list, invoices and support', () => {
  test('the product manager sees the plain address in every list', async () => {
    const stored = encryptOrderAddress(ADDRESS);
    const shipment = {
      id: 1,
      orderId: 5,
      status: 'processing',
      distributor: { id: 1, name: 'Kanto Cards' },
      order: { userId: 1, deliveryAddress: stored, user: { name: 'Ash' } },
      items: [],
    };
    const queryRaw = jest
      .fn()
      .mockResolvedValueOnce([{ deliveryId: 1, totalPrice: '10', deliveryAddress: stored }])
      .mockResolvedValueOnce([{ total: 1 }]);
    const repo = createDeliveryRepository({
      $queryRaw: queryRaw,
      shipment: {
        findMany: async () => [shipment],
        findUnique: async () => shipment,
        count: async () => 1,
      },
      order: { findUnique: async () => ({ id: 5, deliveryAddress: stored }) },
    });

    expect((await repo.list({ skip: 0, take: 10 })).items[0].deliveryAddress).toBe(ADDRESS);
    expect((await repo.listShipments({ skip: 0, take: 10 })).items[0].deliveryAddress).toBe(
      ADDRESS,
    );
    expect((await repo.getShipment(1)).deliveryAddress).toBe(ADDRESS);
    expect((await repo.getOrder(5)).deliveryAddress).toBe(ADDRESS);
  });

  test("an invoice shows the plain address and tax ID, also through the customer's order", async () => {
    const { taxId } = encryptUserData({ taxId: '12345678901' });
    const invoice = {
      id: 1,
      order: {
        id: 5,
        deliveryAddress: encryptOrderAddress(ADDRESS),
        user: { id: 1, name: 'Ash', taxId },
      },
    };
    const repo = createInvoiceRepository({
      invoice: { findUnique: async () => invoice, findMany: async () => [invoice] },
    });

    for (const found of [
      await repo.findById(1),
      await repo.findByOrderId(5),
      (await repo.listForCustomer(1))[0],
    ]) {
      expect(found.order.deliveryAddress).toBe(ADDRESS);
      expect(found.order.user.taxId).toBe('12345678901');
    }
  });

  test('an order without an invoice still gives null', async () => {
    const repo = createInvoiceRepository({ invoice: { findUnique: async () => null } });
    expect(await repo.findByOrderId(5)).toBeNull();
  });

  test('the support agent sees the plain address of the orders', async () => {
    const context = await createSupportRepository({
      user: { findUnique: async () => ({ id: 1, name: 'Ash', homeAddress: null }) },
      cart: { findUnique: async () => null },
      order: { findMany: async () => [{ id: 5, deliveryAddress: encryptOrderAddress(ADDRESS) }] },
      wishListItem: { findMany: async () => [] },
    }).getCustomerContext(1);

    expect(context.orders).toEqual([{ id: 5, deliveryAddress: ADDRESS }]);
  });
});

describe('demo orders of the seed', () => {
  test('are stored encrypted, and their invoice PDF gets the plain address', async () => {
    let saved;
    const tx = {
      order: {
        create: async ({ data }) => {
          saved = { id: 5, ...data };
          return saved;
        },
      },
      orderItem: { findMany: async () => [], updateMany: async () => ({}) },
      invoice: { create: async () => ({}) },
    };
    await createDemoOrder(
      { $transaction: (work) => work(tx) },
      { id: 1, name: 'Ash', homeAddress: ADDRESS },
      { key: 'SEED-1', status: 'processing', createdAt: new Date(), totalPrice: 10, items: [] },
    );
    expect(isEncryptedText(saved.deliveryAddress)).toBe(true);

    const writeInvoicePdf = jest.fn(async () => ({ pdfPath: '/invoices/INV-1.pdf' }));
    await ensureInvoicePdf(
      {
        payment: {
          findFirst: async () => ({
            order: { ...saved, invoice: { id: 1, invoiceNumber: 'INV-1', pdfPath: null } },
          }),
        },
        invoice: { update: async () => ({}) },
      },
      'SEED-1',
      writeInvoicePdf,
    );
    expect(writeInvoicePdf.mock.calls[0][0].deliveryAddress).toBe(ADDRESS);
  });
});

describe('order address helpers', () => {
  test('orders placed before encryption are still read', () => {
    expect(decryptOrderAddress('Kadikoy, Istanbul')).toBe('Kadikoy, Istanbul');
  });

  test("a customer's encrypted home address copied into an order does not decrypt", () => {
    const { homeAddress } = encryptUserData({ homeAddress: ADDRESS });
    expect(decryptOrderAddress(homeAddress)).toBeNull();
  });

  test('an order read without its address, or no order, is left as it is', () => {
    expect(decryptOrder({ id: 5, status: 'processing' })).toEqual({ id: 5, status: 'processing' });
    expect(decryptOrder(null)).toBeNull();
  });
});
