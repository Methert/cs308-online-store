// Customer invoice API tests (GitHub #75, Requirement 4):
//   GET /api/orders/:id/invoice      – customer's own invoice detail
//   GET /api/orders/:id/invoice/pdf  – customer's own invoice PDF
//
// A customer may only see the invoice for their own order. Any other order returns 404.
const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const { createTestApp } = require('./helpers/testApp');
const { ROLES } = require('../src/constants/roles');
const { createDataCrypto } = require('../src/utils/dataCrypto');

let invoiceDir;
beforeAll(() => {
  invoiceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cust-invoices-'));
});
afterAll(() => {
  fs.rmSync(invoiceDir, { recursive: true, force: true });
});

function setup() {
  const ctx = createTestApp({ invoiceDir });
  // id=1 is the default user id used by bearerFor
  const customer = ctx.bearerFor(ROLES.CUSTOMER, 1);
  const other    = ctx.bearerFor(ROLES.CUSTOMER, 2);
  return { ...ctx, customer, other };
}

// ---------- GET /api/orders/:id/invoice ----------------------------------------

describe('GET /api/orders/:id/invoice – auth', () => {
  test('returns 401 when no token is sent', async () => {
    const { app } = setup();
    const res = await request(app).get('/api/orders/101/invoice');
    expect(res.status).toBe(401);
  });
});

describe('GET /api/orders/:id/invoice – ownership', () => {
  test('returns 404 when the invoice belongs to a different customer', async () => {
    const { app, invoices, other } = setup();
    // invoice with orderId 101 belongs to user id 1 (default)
    invoices.addInvoice({});

    const res = await request(app)
      .get('/api/orders/101/invoice')
      .set('Authorization', other); // user id 2

    expect(res.status).toBe(404);
  });

  test('returns 404 when no invoice exists for the order', async () => {
    const { app, customer } = setup();

    const res = await request(app)
      .get('/api/orders/999/invoice')
      .set('Authorization', customer);

    expect(res.status).toBe(404);
  });

  test('returns 400 for a non-numeric order id', async () => {
    const { app, customer } = setup();

    const res = await request(app)
      .get('/api/orders/abc/invoice')
      .set('Authorization', customer);

    expect(res.status).toBe(400);
  });
});

describe('GET /api/orders/:id/invoice – success', () => {
  test("returns 200 with the invoice detail for the customer's own order", async () => {
    const { app, invoices, customer } = setup();
    const invoice = invoices.addInvoice({ totalPrice: 75 });

    const res = await request(app)
      .get(`/api/orders/${invoice.orderId}/invoice`)
      .set('Authorization', customer);

    expect(res.status).toBe(200);
    expect(res.body.data.invoice).toMatchObject({
      orderId:    invoice.orderId,
      totalPrice: 75,
      customer:   expect.objectContaining({ id: 1 }),
    });
  });

  test('invoice detail includes the ordered items with line totals', async () => {
    const { app, invoices, customer } = setup();
    const invoice = invoices.addInvoice({
      totalPrice: 50,
      items: [
        { id: 1, productId: 7, quantity: 2, unitPrice: 25, product: { name: 'Pikachu', model: '173/165' } },
      ],
    });

    const res = await request(app)
      .get(`/api/orders/${invoice.orderId}/invoice`)
      .set('Authorization', customer);

    expect(res.status).toBe(200);
    expect(res.body.data.invoice.items).toEqual([
      { productId: 7, name: 'Pikachu', model: '173/165', quantity: 2, unitPrice: 25, lineTotal: 50 },
    ]);
  });

  test('a sales manager cannot use this route (uses the /api/invoices routes instead)', async () => {
    const { app, invoices, bearerFor } = setup();
    const invoice = invoices.addInvoice({});
    const smToken = bearerFor(ROLES.SALES_MANAGER, 99);

    // The route is accessible to any authenticated user; the ownership check just filters by userId.
    // A sales manager (id 99) would get 404 because the invoice belongs to user 1.
    const res = await request(app)
      .get(`/api/orders/${invoice.orderId}/invoice`)
      .set('Authorization', smToken);

    expect(res.status).toBe(404);
  });
});

// ---------- GET /api/orders/:id/invoice/pdf ------------------------------------

describe('GET /api/orders/:id/invoice/pdf – auth', () => {
  test('returns 401 when no token is sent', async () => {
    const { app } = setup();
    const res = await request(app).get('/api/orders/101/invoice/pdf');
    expect(res.status).toBe(401);
  });
});

describe('GET /api/orders/:id/invoice/pdf – ownership and errors', () => {
  test('returns 404 when the PDF belongs to a different customer', async () => {
    const { app, invoices, other } = setup();
    const invoice = invoices.addInvoice({});
    fs.writeFileSync(path.join(invoiceDir, 'INV-TEST-000001.pdf'), '%PDF-1.4 test');

    const res = await request(app)
      .get(`/api/orders/${invoice.orderId}/invoice/pdf`)
      .set('Authorization', other);

    expect(res.status).toBe(404);
  });

  test('returns 404 when the PDF is not ready yet (pdfPath is null)', async () => {
    const { app, invoices, customer } = setup();
    const invoice = invoices.addInvoice({ pdfPath: null });

    const res = await request(app)
      .get(`/api/orders/${invoice.orderId}/invoice/pdf`)
      .set('Authorization', customer);

    expect(res.status).toBe(404);
    expect(res.body.error).toBe('The PDF of this invoice is not ready yet');
  });

  test('returns 404 when the PDF file is missing from disk', async () => {
    const { app, invoices, customer } = setup();
    const invoice = invoices.addInvoice({ pdfPath: '/invoices/missing-file.pdf' });

    const res = await request(app)
      .get(`/api/orders/${invoice.orderId}/invoice/pdf`)
      .set('Authorization', customer);

    expect(res.status).toBe(404);
  });
});

describe('GET /api/orders/:id/invoice/pdf – success', () => {
  test('sends the PDF inline (view in browser) by default', async () => {
    const { app, invoices, customer } = setup();
    const invoice = invoices.addInvoice({});
    fs.writeFileSync(path.join(invoiceDir, 'INV-TEST-000001.pdf'), '%PDF-1.4 test');

    const res = await request(app)
      .get(`/api/orders/${invoice.orderId}/invoice/pdf`)
      .set('Authorization', customer);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toBe('inline; filename="INV-TEST-000001.pdf"');
  });

  test('?download=1 sends the PDF as an attachment to save', async () => {
    const { app, invoices, customer } = setup();
    const invoice = invoices.addInvoice({});
    fs.writeFileSync(path.join(invoiceDir, 'INV-TEST-000001.pdf'), '%PDF-1.4 test');

    const res = await request(app)
      .get(`/api/orders/${invoice.orderId}/invoice/pdf?download=1`)
      .set('Authorization', customer);

    expect(res.headers['content-disposition']).toBe('attachment; filename="INV-TEST-000001.pdf"');
  });

  test('decrypts the PDF when the file is stored encrypted on disk (req. 17)', async () => {
    const testKey = Buffer.from('a'.repeat(32)).toString('base64'); // 32-byte test key
    const crypto = createDataCrypto(testKey);
    const plainPdf = Buffer.from('%PDF-1.4 encrypted-test');

    const prev = process.env.DATA_ENCRYPTION_KEY;
    process.env.DATA_ENCRYPTION_KEY = testKey;
    const ctx = createTestApp({ invoiceDir });
    process.env.DATA_ENCRYPTION_KEY = prev;

    const token = ctx.bearerFor(ROLES.CUSTOMER, 1);
    const invoice = ctx.invoices.addInvoice({});
    fs.writeFileSync(path.join(invoiceDir, 'INV-TEST-000001.pdf'), crypto.encryptFile(plainPdf));

    const res = await request(ctx.app)
      .get(`/api/orders/${invoice.orderId}/invoice/pdf`)
      .set('Authorization', token);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(Buffer.from(res.body).toString()).toBe(plainPdf.toString());
  });
});
