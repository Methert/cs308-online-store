// Invoice list by date range for managers (requirements 11 and 12):
//   GET /api/invoices?from=&to=, GET /api/invoices/:id, GET /api/invoices/:id/pdf
const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const { createTestApp } = require('./helpers/testApp');
const { ROLES } = require('../src/constants/roles');

// A temporary folder that stands in for public/invoices.
let invoiceDir;
beforeAll(() => {
  invoiceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'invoices-'));
});
afterAll(() => {
  fs.rmSync(invoiceDir, { recursive: true, force: true });
});

function setup() {
  const ctx = createTestApp({ invoiceDir });
  const sales = ctx.bearerFor(ROLES.SALES_MANAGER);
  return { ...ctx, sales };
}

const day = (text, time = '12:00:00') => new Date(`${text}T${time}.000Z`);

function list(app, auth, query) {
  return request(app).get(`/api/invoices?${query}`).set('Authorization', auth);
}

describe('GET /api/invoices?from=&to=', () => {
  test('lists the invoices of the range, newest first, with a summary', async () => {
    const { app, sales, invoices } = setup();
    invoices.addInvoice({ createdAt: day('2026-11-30'), totalPrice: 10 }); // before
    invoices.addInvoice({ createdAt: day('2026-12-01'), totalPrice: 20.5 });
    invoices.addInvoice({ createdAt: day('2026-12-03'), totalPrice: 30.25 });
    invoices.addInvoice({ createdAt: day('2026-12-08'), totalPrice: 40 }); // after

    const res = await list(app, sales, 'from=2026-12-01&to=2026-12-07');

    expect(res.status).toBe(200);
    expect(res.body.data.invoices.map((i) => i.totalPrice)).toEqual([30.25, 20.5]);
    expect(res.body.data.summary).toEqual({ count: 2, totalAmount: 50.75 });
    expect(res.body.data.pagination).toEqual({ page: 1, limit: 20, total: 2, totalPages: 1 });
  });

  test('each invoice shows the customer, the total and where to get the PDF', async () => {
    const { app, sales, invoices } = setup();
    invoices.addInvoice({
      createdAt: day('2026-12-01'),
      totalPrice: 50,
      emailedAt: day('2026-12-01'),
    });

    const res = await list(app, sales, 'from=2026-12-01&to=2026-12-01');

    expect(res.body.data.invoices[0]).toEqual({
      id: 1,
      invoiceNumber: 'INV-TEST-000001',
      orderId: 101,
      orderStatus: 'processing',
      customer: { id: 1, name: 'Ash Ketchum', email: 'ash@pokeshop.test', taxId: '12345678901' },
      totalPrice: 50,
      emailed: true,
      emailedAt: expect.any(String),
      createdAt: expect.any(String),
      pdfUrl: '/api/invoices/1/pdf',
    });
  });

  test('both days are included: the first second of "from" and the last second of "to"', async () => {
    const { app, sales, invoices } = setup();
    invoices.addInvoice({ createdAt: day('2026-12-01', '00:00:00') });
    invoices.addInvoice({ createdAt: day('2026-12-02', '23:59:59') });
    invoices.addInvoice({ createdAt: day('2026-12-03', '00:00:00') }); // the day after "to"

    const res = await list(app, sales, 'from=2026-12-01&to=2026-12-02');

    expect(res.body.data.summary.count).toBe(2);
  });

  test('from and to can be the same day', async () => {
    const { app, sales, invoices } = setup();
    invoices.addInvoice({ createdAt: day('2026-12-01') });
    invoices.addInvoice({ createdAt: day('2026-12-02') });

    const res = await list(app, sales, 'from=2026-12-02&to=2026-12-02');

    expect(res.body.data.invoices.map((i) => i.id)).toEqual([2]);
  });

  test('a range with no invoices is an empty list', async () => {
    const { app, sales } = setup();

    const res = await list(app, sales, 'from=2020-01-01&to=2020-01-31');

    expect(res.body.data).toEqual({
      invoices: [],
      summary: { count: 0, totalAmount: 0 },
      pagination: { page: 1, limit: 20, total: 0, totalPages: 0 },
    });
  });

  test('pages: the summary counts the whole range, not just the page', async () => {
    const { app, sales, invoices } = setup();
    for (let i = 1; i <= 5; i++)
      invoices.addInvoice({ createdAt: day(`2026-12-0${i}`), totalPrice: 10 });

    const res = await list(app, sales, 'from=2026-12-01&to=2026-12-31&limit=2&page=3');

    expect(res.body.data.invoices).toHaveLength(1);
    expect(res.body.data.summary).toEqual({ count: 5, totalAmount: 50 });
    expect(res.body.data.pagination.totalPages).toBe(3);
  });

  test('an invoice whose PDF is not ready has no pdfUrl', async () => {
    const { app, sales, invoices } = setup();
    invoices.addInvoice({ createdAt: day('2026-12-01'), pdfPath: null });

    const res = await list(app, sales, 'from=2026-12-01&to=2026-12-01');

    expect(res.body.data.invoices[0]).toMatchObject({ pdfUrl: null, emailed: false });
  });

  test.each([
    ['', 'from'],
    ['from=2026-12-01', 'to'],
    ['from=1.12.2026&to=2026-12-31', 'from'],
    ['from=2026-02-30&to=2026-03-01', 'from'],
    ['from=2026-12-10&to=2026-12-01', 'to'],
    ['from=2026-12-01&to=2026-12-31&limit=500', 'limit'],
  ])('?%s gives 400 (field %s)', async (query, field) => {
    const { app, sales } = setup();

    const res = await list(app, sales, query);

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Invalid query parameters');
    expect(res.body.details.map((d) => d.field)).toContain(field);
  });
});

describe('GET /api/invoices/:id', () => {
  test('shows one invoice with its cards', async () => {
    const { app, sales, invoices } = setup();
    invoices.addInvoice({
      createdAt: day('2026-12-01'),
      totalPrice: 61.5,
      items: [
        {
          id: 1,
          productId: 7,
          quantity: 2,
          unitPrice: 18,
          product: { name: 'Pikachu', model: '173/165' },
        },
        {
          id: 2,
          productId: 9,
          quantity: 1,
          unitPrice: 25.5,
          product: { name: 'Mew', model: '151/165' },
        },
      ],
    });

    const res = await request(app).get('/api/invoices/1').set('Authorization', sales);

    expect(res.status).toBe(200);
    expect(res.body.data.invoice).toMatchObject({
      invoiceNumber: 'INV-TEST-000001',
      totalPrice: 61.5,
      deliveryAddress: 'Pallet Town, Route 1',
      items: [
        {
          productId: 7,
          name: 'Pikachu',
          model: '173/165',
          quantity: 2,
          unitPrice: 18,
          lineTotal: 36,
        },
        {
          productId: 9,
          name: 'Mew',
          model: '151/165',
          quantity: 1,
          unitPrice: 25.5,
          lineTotal: 25.5,
        },
      ],
    });
  });

  test('404 for an invoice that does not exist, 400 for a bad id', async () => {
    const { app, sales } = setup();

    expect((await request(app).get('/api/invoices/9').set('Authorization', sales)).status).toBe(
      404,
    );
    expect((await request(app).get('/api/invoices/x').set('Authorization', sales)).status).toBe(
      400,
    );
  });
});

describe('GET /api/invoices/:id/pdf', () => {
  test('sends the PDF to open in the browser (print)', async () => {
    const { app, sales, invoices } = setup();
    const invoice = invoices.addInvoice({ createdAt: day('2026-12-01') });
    fs.writeFileSync(path.join(invoiceDir, 'INV-TEST-000001.pdf'), '%PDF-1.4 test');

    const res = await request(app)
      .get(`/api/invoices/${invoice.id}/pdf`)
      .set('Authorization', sales);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toBe('inline; filename="INV-TEST-000001.pdf"');
  });

  test('?download=1 saves it as a file', async () => {
    const { app, sales, invoices } = setup();
    invoices.addInvoice({ createdAt: day('2026-12-01') });
    fs.writeFileSync(path.join(invoiceDir, 'INV-TEST-000001.pdf'), '%PDF-1.4 test');

    const res = await request(app)
      .get('/api/invoices/1/pdf?download=1')
      .set('Authorization', sales);

    expect(res.headers['content-disposition']).toBe('attachment; filename="INV-TEST-000001.pdf"');
  });

  test('404 when the PDF is not ready or the file is missing', async () => {
    const { app, sales, invoices } = setup();
    invoices.addInvoice({ createdAt: day('2026-12-01'), pdfPath: null });
    invoices.addInvoice({ createdAt: day('2026-12-01'), pdfPath: '/invoices/missing.pdf' });

    const notReady = await request(app).get('/api/invoices/1/pdf').set('Authorization', sales);
    const missing = await request(app).get('/api/invoices/2/pdf').set('Authorization', sales);

    expect(notReady.status).toBe(404);
    expect(notReady.body).toEqual({ error: 'The PDF of this invoice is not ready yet' });
    expect(missing.status).toBe(404);
  });

  test('a path in the database cannot reach files outside the invoice folder', async () => {
    const { app, sales, invoices } = setup();
    // A real file right next to (outside) the invoice folder.
    const outsideName = `${path.basename(invoiceDir)}-secret.pdf`;
    const outsideFile = path.join(path.dirname(invoiceDir), outsideName);
    fs.writeFileSync(outsideFile, 'secret');
    invoices.addInvoice({ createdAt: day('2026-12-01'), pdfPath: `/invoices/../${outsideName}` });

    try {
      const res = await request(app).get('/api/invoices/1/pdf').set('Authorization', sales);

      expect(res.status).toBe(404);
      expect(res.text).not.toContain('secret');
    } finally {
      fs.rmSync(outsideFile, { force: true });
    }
  });
});

describe('who may see invoices', () => {
  test.each([ROLES.SALES_MANAGER, ROLES.PRODUCT_MANAGER])('a %s may', async (role) => {
    const { app, bearerFor } = setup();

    const res = await list(app, bearerFor(role), 'from=2026-12-01&to=2026-12-31');

    expect(res.status).toBe(200);
  });

  test.each([ROLES.CUSTOMER, ROLES.SUPPORT_AGENT])('a %s may not (403)', async (role) => {
    const { app, bearerFor } = setup();

    const res = await list(app, bearerFor(role), 'from=2026-12-01&to=2026-12-31');

    expect(res.status).toBe(403);
  });

  test('no token gives 401', async () => {
    const { app } = setup();

    const res = await request(app).get('/api/invoices/1/pdf');

    expect(res.status).toBe(401);
  });
});
