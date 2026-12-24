// Unit tests for the return-approval API (GET /api/returns, PATCH /api/returns/:id).
//
// All Prisma calls and email sending are mocked — no database or SMTP needed.
const request = require('supertest');
const { createApp }                    = require('../src/app');
const { buildTestConfig, silentLogger } = require('./helpers/testApp');
const { createInMemoryUserRepository } = require('./helpers/inMemoryUserRepository');
const { createTokenService }           = require('../src/utils/tokenService');
const { ROLES }                        = require('../src/constants/roles');

// ---------- service mocks ----------------------------------------------------

var mockNotifyCustomer;
var mockNotifySalesManagers;

jest.mock('../src/services/return.service', () => ({
  createReturnService: () => {
    mockNotifyCustomer      = jest.fn().mockResolvedValue(undefined);
    mockNotifySalesManagers = jest.fn().mockResolvedValue(undefined);
    return { notifyCustomer: mockNotifyCustomer, notifySalesManagers: mockNotifySalesManagers };
  },
}));

// invoice.service is imported by orders.routes; mock it so PDFKit is never required.
jest.mock('../src/services/invoice.service', () => ({
  createInvoiceService: () => ({ generateAndSend: jest.fn().mockResolvedValue({}) }),
}));

// ---------- helpers ----------------------------------------------------------

function buildFakePrisma({ queryRawRows = [] } = {}) {
  const fake = {
    $queryRaw:    jest.fn().mockResolvedValue(queryRawRows),
    $executeRaw:  jest.fn().mockResolvedValue(1),
    $transaction: jest.fn(),
    // orders.routes also needs these stubs at app-creation time
    cart:      { findUnique: jest.fn() },
    cartItem:  { deleteMany: jest.fn() },
    order:     { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]), create: jest.fn() },
    orderItem: { findMany: jest.fn().mockResolvedValue([]) },
    payment:   { create: jest.fn() },
    invoice:   { create: jest.fn(), update: jest.fn() },
    user:      { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
  };
  fake.$transaction.mockImplementation(async (cb) => cb(fake));
  return fake;
}

function createTestAppWithPrisma(fakePrisma) {
  const config         = buildTestConfig();
  const userRepository = createInMemoryUserRepository();
  const app = createApp({
    config,
    userRepository,
    checkDatabase: async () => {},
    prisma: fakePrisma,
    logger: silentLogger,
  });
  const tokenService = createTokenService(config.jwt);
  return { app, tokenService };
}

const smToken  = (ts) => `Bearer ${ts.sign({ id: 99, role: ROLES.SALES_MANAGER })}`;
const cusToken = (ts) => `Bearer ${ts.sign({ id: 1,  role: ROLES.CUSTOMER })}`;

const PENDING_ROW = {
  id:             1,
  quantity:       2,
  refund_amount:  '100.00',
  status:         'requested',
  product_id:     5,
  order_id:       7,
  customer_email: 'alice@test.com',
  customer_name:  'Alice',
};

// ---------- GET /api/returns -------------------------------------------------

describe('GET /api/returns – auth and role', () => {
  test('returns 401 when no token is sent', async () => {
    const { app } = createTestAppWithPrisma(buildFakePrisma());
    const res = await request(app).get('/api/returns');
    expect(res.status).toBe(401);
  });

  test('returns 403 when a customer calls the endpoint', async () => {
    const { app, tokenService } = createTestAppWithPrisma(buildFakePrisma());
    const res = await request(app)
      .get('/api/returns')
      .set('Authorization', cusToken(tokenService));
    expect(res.status).toBe(403);
  });
});

describe('GET /api/returns – listing', () => {
  test('returns an empty list when there are no return requests', async () => {
    const { app, tokenService } = createTestAppWithPrisma(buildFakePrisma());
    const res = await request(app)
      .get('/api/returns')
      .set('Authorization', smToken(tokenService));
    expect(res.status).toBe(200);
    expect(res.body.data.returns).toEqual([]);
  });

  test('returns rows returned by the database query', async () => {
    const fake = buildFakePrisma({ queryRawRows: [PENDING_ROW] });
    const { app, tokenService } = createTestAppWithPrisma(fake);
    const res = await request(app)
      .get('/api/returns')
      .set('Authorization', smToken(tokenService));
    expect(res.status).toBe(200);
    expect(res.body.data.returns).toHaveLength(1);
    expect(res.body.data.returns[0].id).toBe(1);
  });

  test('asks for the price paid per card and the decision time (issue #90)', async () => {
    const fake = buildFakePrisma();
    const { app, tokenService } = createTestAppWithPrisma(fake);
    await request(app)
      .get('/api/returns')
      .set('Authorization', smToken(tokenService));
    const [strings] = fake.$queryRaw.mock.calls[0];
    const sql = strings.join('?').toLowerCase();
    expect(sql).toContain('oi.unit_price');
    expect(sql).toContain('rr.reviewed_at');
  });

  test('sends both fields to the sales manager', async () => {
    const decided = {
      ...PENDING_ROW,
      status:      'approved',
      unit_price:  '50.00',
      reviewed_at: new Date('2026-12-20T10:00:00.000Z'),
    };
    const fake = buildFakePrisma({ queryRawRows: [decided] });
    const { app, tokenService } = createTestAppWithPrisma(fake);
    const res = await request(app)
      .get('/api/returns')
      .set('Authorization', smToken(tokenService));
    expect(res.body.data.returns[0]).toMatchObject({
      refund_amount: '100.00',
      quantity:      2,
      unit_price:    '50.00',
      reviewed_at:   '2026-12-20T10:00:00.000Z',
    });
  });
});

// ---------- PATCH /api/returns/:id – validation ------------------------------

describe('PATCH /api/returns/:id – auth, role and input validation', () => {
  test('returns 401 when no token is sent', async () => {
    const { app } = createTestAppWithPrisma(buildFakePrisma());
    const res = await request(app).patch('/api/returns/1').send({ action: 'approve' });
    expect(res.status).toBe(401);
  });

  test('returns 403 when a customer calls the endpoint', async () => {
    const { app, tokenService } = createTestAppWithPrisma(buildFakePrisma());
    const res = await request(app)
      .patch('/api/returns/1')
      .set('Authorization', cusToken(tokenService))
      .send({ action: 'approve' });
    expect(res.status).toBe(403);
  });

  test('returns 400 for an invalid return request ID', async () => {
    const { app, tokenService } = createTestAppWithPrisma(buildFakePrisma());
    const res = await request(app)
      .patch('/api/returns/abc')
      .set('Authorization', smToken(tokenService))
      .send({ action: 'approve' });
    expect(res.status).toBe(400);
  });

  test('returns 400 when action is missing', async () => {
    const fake = buildFakePrisma({ queryRawRows: [PENDING_ROW] });
    const { app, tokenService } = createTestAppWithPrisma(fake);
    const res = await request(app)
      .patch('/api/returns/1')
      .set('Authorization', smToken(tokenService))
      .send({});
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/action/);
  });

  test('returns 400 when action is an invalid value', async () => {
    const fake = buildFakePrisma({ queryRawRows: [PENDING_ROW] });
    const { app, tokenService } = createTestAppWithPrisma(fake);
    const res = await request(app)
      .patch('/api/returns/1')
      .set('Authorization', smToken(tokenService))
      .send({ action: 'delete' });
    expect(res.status).toBe(400);
  });

  test('returns 404 when return request does not exist', async () => {
    const fake = buildFakePrisma({ queryRawRows: [] });
    const { app, tokenService } = createTestAppWithPrisma(fake);
    const res = await request(app)
      .patch('/api/returns/999')
      .set('Authorization', smToken(tokenService))
      .send({ action: 'approve' });
    expect(res.status).toBe(404);
  });

  test('returns 409 when the request is already resolved', async () => {
    const fake = buildFakePrisma({ queryRawRows: [{ ...PENDING_ROW, status: 'approved' }] });
    const { app, tokenService } = createTestAppWithPrisma(fake);
    const res = await request(app)
      .patch('/api/returns/1')
      .set('Authorization', smToken(tokenService))
      .send({ action: 'approve' });
    expect(res.status).toBe(409);
  });
});

// ---------- PATCH /api/returns/:id – approve ---------------------------------

describe('PATCH /api/returns/:id – approve', () => {
  test('returns 200 with status approved', async () => {
    const fake = buildFakePrisma({ queryRawRows: [PENDING_ROW] });
    const { app, tokenService } = createTestAppWithPrisma(fake);
    const res = await request(app)
      .patch('/api/returns/1')
      .set('Authorization', smToken(tokenService))
      .send({ action: 'approve' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ id: 1, action: 'approve', status: 'approved' });
  });

  test('updates the status in the database', async () => {
    const fake = buildFakePrisma({ queryRawRows: [PENDING_ROW] });
    const { app, tokenService } = createTestAppWithPrisma(fake);
    await request(app)
      .patch('/api/returns/1')
      .set('Authorization', smToken(tokenService))
      .send({ action: 'approve' });
    // First $executeRaw call must update return_requests status
    const [strings] = fake.$executeRaw.mock.calls[0];
    expect(strings.join('').toLowerCase()).toContain('update return_requests');
    // The new status is passed as a parameter (not in the SQL string), so verify via call args
    const params = fake.$executeRaw.mock.calls[0].slice(1);
    expect(params).toContain('approved');
  });

  test('records which sales manager decided and when (issue #54)', async () => {
    const fake = buildFakePrisma({ queryRawRows: [PENDING_ROW] });
    const { app, tokenService } = createTestAppWithPrisma(fake);
    await request(app)
      .patch('/api/returns/1')
      .set('Authorization', smToken(tokenService))
      .send({ action: 'reject' });
    const [strings, ...params] = fake.$executeRaw.mock.calls[0];
    const sql = strings.join('?').toLowerCase().replace(/ +/g, ' ');
    expect(sql).toContain('reviewed_by = ?');
    expect(sql).toContain('reviewed_at = now()');
    expect(params).toContain(99); // the sales manager's id from smToken
  });

  test('restores stock when approved', async () => {
    const fake = buildFakePrisma({ queryRawRows: [PENDING_ROW] });
    const { app, tokenService } = createTestAppWithPrisma(fake);
    await request(app)
      .patch('/api/returns/1')
      .set('Authorization', smToken(tokenService))
      .send({ action: 'approve' });
    // Second $executeRaw call must update products stock
    expect(fake.$executeRaw).toHaveBeenCalledTimes(2);
    const [stockStrings] = fake.$executeRaw.mock.calls[1];
    expect(stockStrings.join('').toLowerCase()).toContain('update products');
  });

  test('emails the customer with action approve', async () => {
    const fake = buildFakePrisma({ queryRawRows: [PENDING_ROW] });
    const { app, tokenService } = createTestAppWithPrisma(fake);
    await request(app)
      .patch('/api/returns/1')
      .set('Authorization', smToken(tokenService))
      .send({ action: 'approve' });
    expect(mockNotifyCustomer).toHaveBeenCalledWith(
      expect.objectContaining({
        customerEmail: 'alice@test.com',
        orderId:       7,
        action:        'approve',
      }),
    );
  });
});

// ---------- PATCH /api/returns/:id – reject ----------------------------------

describe('PATCH /api/returns/:id – reject', () => {
  test('returns 200 with status rejected', async () => {
    const fake = buildFakePrisma({ queryRawRows: [PENDING_ROW] });
    const { app, tokenService } = createTestAppWithPrisma(fake);
    const res = await request(app)
      .patch('/api/returns/1')
      .set('Authorization', smToken(tokenService))
      .send({ action: 'reject' });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('rejected');
  });

  test('does NOT restore stock when rejected', async () => {
    const fake = buildFakePrisma({ queryRawRows: [PENDING_ROW] });
    const { app, tokenService } = createTestAppWithPrisma(fake);
    await request(app)
      .patch('/api/returns/1')
      .set('Authorization', smToken(tokenService))
      .send({ action: 'reject' });
    // Only one $executeRaw call: status update. No stock UPDATE.
    expect(fake.$executeRaw).toHaveBeenCalledTimes(1);
  });

  test('emails the customer with action reject', async () => {
    const fake = buildFakePrisma({ queryRawRows: [PENDING_ROW] });
    const { app, tokenService } = createTestAppWithPrisma(fake);
    await request(app)
      .patch('/api/returns/1')
      .set('Authorization', smToken(tokenService))
      .send({ action: 'reject' });
    expect(mockNotifyCustomer).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'reject', orderId: 7 }),
    );
  });
});
