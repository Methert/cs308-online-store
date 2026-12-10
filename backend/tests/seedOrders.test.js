// Tests for the demo orders the seed adds (prisma/seed-orders.js).
const { buildDemoOrders, invoiceNumber } = require('../prisma/seed-orders');

const products = [
  { id: 11, price: '4.00' },
  { id: 12, price: '2.50' },
  { id: 13, price: '60.00' },
  { id: 14, price: '1.00' },
  { id: 15, price: '9.99' },
];
const now = new Date('2026-11-27T12:00:00Z');

test('one demo order for each step: two delivered, one in transit, one processing', () => {
  const orders = buildDemoOrders(products, now);
  expect(orders.map((order) => [order.key, order.status])).toEqual([
    ['SEED-1', 'delivered'],
    ['SEED-2', 'delivered'],
    ['SEED-3', 'in_transit'],
    ['SEED-4', 'processing'],
  ]);
});

test('one delivered order is inside the 30-day return window and one is outside', () => {
  const [recent, old] = buildDemoOrders(products, now);
  const days = (order) => (now - order.createdAt) / (24 * 60 * 60 * 1000);
  expect(days(recent)).toBeLessThan(30);
  expect(days(old)).toBeGreaterThan(30);
});

test('the total is the sum of the lines at the price paid', () => {
  const [first] = buildDemoOrders(products, now);
  expect(first.items).toEqual([
    { productId: 11, quantity: 1, unitPrice: 4 },
    { productId: 12, quantity: 2, unitPrice: 2.5 },
  ]);
  expect(first.totalPrice).toBe(9);
});

test('needs five products in stock', () => {
  expect(() => buildDemoOrders(products.slice(0, 4), now)).toThrow('at least 5 products');
});

test('invoice numbers use the same format as the invoice service', () => {
  expect(invoiceNumber(new Date('2026-11-17T09:00:00Z'), 42)).toBe('INV-20261117-000042');
});

describe('seedDemoOrders writes invoice PDFs', () => {
  const { seedDemoOrders } = require('../prisma/seed-orders');
  const customer = { id: 1, name: 'Demo Customer', homeAddress: 'Tuzla, Istanbul' };

  // A fake database where SEED-1 and SEED-2 already exist: SEED-1 with a PDF on disk, SEED-2
  // without one. SEED-3 and SEED-4 are created by the seed.
  function fakeDb() {
    const invoices = new Map([
      ['SEED-1', { id: 1, invoiceNumber: 'INV-1', pdfPath: '/invoices/INV-1.pdf' }],
      ['SEED-2', { id: 2, invoiceNumber: 'INV-2', pdfPath: null }],
    ]);
    const created = [];
    const prisma = {
      product: { findMany: jest.fn(async () => products) },
      payment: {
        findFirst: jest.fn(async ({ where, include }) => {
          const key = where.bankReference;
          if (!invoices.has(key)) return null;
          return include
            ? { order: { id: key, items: [], invoice: invoices.get(key) } }
            : { bankReference: key };
        }),
      },
      invoice: { update: jest.fn(async () => ({})) },
      $transaction: jest.fn(async (fn) =>
        fn({
          order: {
            create: jest.fn(async ({ data }) => {
              const key = data.payment.create.bankReference;
              created.push(key);
              invoices.set(key, {
                id: 10 + created.length,
                invoiceNumber: `INV-${key}`,
                pdfPath: null,
              });
              return { id: 10 + created.length };
            }),
          },
          invoice: { create: jest.fn() },
          // No order items here, so no shipments are made (shipments have their own tests).
          orderItem: { findMany: jest.fn(async () => []) },
        }),
      ),
    };
    return { prisma, created };
  }

  test('creates missing orders and writes a PDF for every invoice that has none', async () => {
    const fs = require('fs');
    jest.spyOn(fs, 'existsSync').mockImplementation((file) => String(file).endsWith('INV-1.pdf'));
    const { prisma, created } = fakeDb();
    const writeInvoicePdf = jest.fn(async (order, number) => ({
      pdfPath: `/invoices/${number}.pdf`,
    }));

    const result = await seedDemoOrders(prisma, { customer, now, writeInvoicePdf });

    expect(created).toEqual(['SEED-3', 'SEED-4']);
    expect(writeInvoicePdf.mock.calls.map(([, number]) => number)).toEqual([
      'INV-2',
      'INV-SEED-3',
      'INV-SEED-4',
    ]);
    expect(prisma.invoice.update).toHaveBeenCalledWith({
      where: { id: 2 },
      data: { pdfPath: '/invoices/INV-2.pdf' },
    });
    expect(result).toEqual({ created: 2, pdfs: 3, total: 4 });
    fs.existsSync.mockRestore();
  });
});
