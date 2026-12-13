// A customer's own invoices (Sprint 5 Review):
//   GET /api/invoices/mine, GET /api/invoices/:id, GET /api/invoices/:id/pdf
// A customer only ever sees the invoices of their own orders; another customer's invoice answers
// 404 like a missing one.
const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const { createTestApp } = require('./helpers/testApp');
const { ROLES } = require('../src/constants/roles');

let invoiceDir;
beforeAll(() => {
  invoiceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'customer-invoices-'));
});
afterAll(() => {
  fs.rmSync(invoiceDir, { recursive: true, force: true });
});

const ASH = { id: 1, name: 'Ash Ketchum', email: 'ash@pokeshop.test', taxId: '12345678901' };
const MISTY = { id: 2, name: 'Misty', email: 'misty@pokeshop.test', taxId: null };
const day = (text) => new Date(`${text}T12:00:00.000Z`);

// Ash has invoices 1 and 3, Misty has invoice 2.
function setup() {
  const ctx = createTestApp({ invoiceDir });
  ctx.invoices.addInvoice({ createdAt: day('2026-12-01'), customer: ASH, totalPrice: 50 });
  ctx.invoices.addInvoice({ createdAt: day('2026-12-02'), customer: MISTY, totalPrice: 20 });
  ctx.invoices.addInvoice({ createdAt: day('2026-12-03'), customer: ASH, totalPrice: 80 });
  return {
    ...ctx,
    ash: ctx.bearerFor(ROLES.CUSTOMER, ASH.id),
    misty: ctx.bearerFor(ROLES.CUSTOMER, MISTY.id),
  };
}

describe('GET /api/invoices/mine', () => {
  test('a customer gets only their own invoices, newest first', async () => {
    const { app, ash } = setup();

    const res = await request(app).get('/api/invoices/mine').set('Authorization', ash);

    expect(res.status).toBe(200);
    expect(res.body.data.invoices.map((i) => i.id)).toEqual([3, 1]);
    expect(res.body.data.invoices[0]).toMatchObject({
      invoiceNumber: 'INV-TEST-000003',
      totalPrice: 80,
      pdfUrl: '/api/invoices/3/pdf',
      customer: ASH,
    });
  });

  test('a customer without orders gets an empty list', async () => {
    const { app, bearerFor } = setup();

    const res = await request(app)
      .get('/api/invoices/mine')
      .set('Authorization', bearerFor(ROLES.CUSTOMER, 77));

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ invoices: [] });
  });

  test.each([ROLES.SALES_MANAGER, ROLES.PRODUCT_MANAGER, ROLES.SUPPORT_AGENT])(
    'a %s gets 403 (managers use the date range list)',
    async (role) => {
      const { app, bearerFor } = setup();

      const res = await request(app)
        .get('/api/invoices/mine')
        .set('Authorization', bearerFor(role));

      expect(res.status).toBe(403);
    },
  );

  test('no token gives 401', async () => {
    const { app } = setup();

    const res = await request(app).get('/api/invoices/mine');

    expect(res.status).toBe(401);
  });
});

describe('GET /api/invoices/:id as a customer', () => {
  test('a customer opens their own invoice with its cards', async () => {
    const { app, ash } = setup();

    const res = await request(app).get('/api/invoices/1').set('Authorization', ash);

    expect(res.status).toBe(200);
    expect(res.body.data.invoice).toMatchObject({ id: 1, customer: ASH });
    expect(res.body.data.invoice.items).toHaveLength(1);
  });

  test("another customer's invoice gives 404, the same as a missing one", async () => {
    const { app, misty } = setup();

    const other = await request(app).get('/api/invoices/1').set('Authorization', misty);
    const missing = await request(app).get('/api/invoices/999').set('Authorization', misty);

    expect(other.status).toBe(404);
    expect(other.body).toEqual(missing.body);
  });

  test('managers still open every invoice', async () => {
    const { app, bearerFor } = setup();

    const res = await request(app)
      .get('/api/invoices/2')
      .set('Authorization', bearerFor(ROLES.SALES_MANAGER));

    expect(res.status).toBe(200);
  });

  test('a support agent gets 403', async () => {
    const { app, bearerFor } = setup();

    const res = await request(app)
      .get('/api/invoices/1')
      .set('Authorization', bearerFor(ROLES.SUPPORT_AGENT));

    expect(res.status).toBe(403);
  });
});

describe('GET /api/invoices/:id/pdf as a customer', () => {
  test('a customer downloads the PDF of their own invoice', async () => {
    const { app, ash } = setup();
    fs.writeFileSync(path.join(invoiceDir, 'INV-TEST-000001.pdf'), '%PDF-1.4 test');

    const res = await request(app).get('/api/invoices/1/pdf?download=1').set('Authorization', ash);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toBe('attachment; filename="INV-TEST-000001.pdf"');
  });

  test("another customer's PDF gives 404", async () => {
    const { app, misty } = setup();
    fs.writeFileSync(path.join(invoiceDir, 'INV-TEST-000001.pdf'), '%PDF-1.4 test');

    const res = await request(app).get('/api/invoices/1/pdf').set('Authorization', misty);

    expect(res.status).toBe(404);
  });
});
