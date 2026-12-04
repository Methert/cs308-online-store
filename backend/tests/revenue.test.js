// Unit tests for GET /api/revenue (sales_manager only)
const request = require('supertest');
const { createApp }                    = require('../src/app');
const { buildTestConfig, silentLogger, insertUser } = require('./helpers/testApp');
const { createInMemoryUserRepository } = require('./helpers/inMemoryUserRepository');
const { createTokenService }           = require('../src/utils/tokenService');
const { ROLES }                        = require('../src/constants/roles');

// ---------- helpers ----------------------------------------------------------

function buildFakePrisma(orders = []) {
  return {
    order: { findMany: jest.fn().mockResolvedValue(orders) },
  };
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

const smToken = (tokenService) =>
  `Bearer ${tokenService.sign({ id: 99, role: ROLES.SALES_MANAGER })}`;

const customerToken = (tokenService) =>
  `Bearer ${tokenService.sign({ id: 1, role: ROLES.CUSTOMER })}`;

// ---------- auth / role guard -----------------------------------------------

describe('GET /api/revenue – auth and role', () => {
  test('returns 401 when no token is sent', async () => {
    const { app } = createTestAppWithPrisma(buildFakePrisma());

    const res = await request(app).get('/api/revenue?from=2024-01-01&to=2024-01-31');

    expect(res.status).toBe(401);
  });

  test('returns 403 when a customer calls the endpoint', async () => {
    const { app, tokenService } = createTestAppWithPrisma(buildFakePrisma());

    const res = await request(app)
      .get('/api/revenue?from=2024-01-01&to=2024-01-31')
      .set('Authorization', customerToken(tokenService));

    expect(res.status).toBe(403);
  });
});

// ---------- input validation -------------------------------------------------

describe('GET /api/revenue – input validation', () => {
  test('returns 400 when "from" is missing', async () => {
    const { app, tokenService } = createTestAppWithPrisma(buildFakePrisma());

    const res = await request(app)
      .get('/api/revenue?to=2024-01-31')
      .set('Authorization', smToken(tokenService));

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/from/i);
  });

  test('returns 400 when "to" is missing', async () => {
    const { app, tokenService } = createTestAppWithPrisma(buildFakePrisma());

    const res = await request(app)
      .get('/api/revenue?from=2024-01-01')
      .set('Authorization', smToken(tokenService));

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/to/i);
  });

  test('returns 400 for an invalid date format', async () => {
    const { app, tokenService } = createTestAppWithPrisma(buildFakePrisma());

    const res = await request(app)
      .get('/api/revenue?from=not-a-date&to=2024-01-31')
      .set('Authorization', smToken(tokenService));

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/invalid date/i);
  });

  test('returns 400 when "from" is after "to"', async () => {
    const { app, tokenService } = createTestAppWithPrisma(buildFakePrisma());

    const res = await request(app)
      .get('/api/revenue?from=2024-02-01&to=2024-01-01')
      .set('Authorization', smToken(tokenService));

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/from.*after|after.*to/i);
  });
});

// ---------- revenue calculation ----------------------------------------------

describe('GET /api/revenue – calculation', () => {
  test('returns zeros when there are no orders in the period', async () => {
    const { app, tokenService } = createTestAppWithPrisma(buildFakePrisma([]));

    const res = await request(app)
      .get('/api/revenue?from=2024-01-01&to=2024-01-31')
      .set('Authorization', smToken(tokenService));

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      revenue:    0,
      cost:       0,
      profit:     0,
      orderCount: 0,
      itemsSold:  0,
    });
  });

  test('calculates revenue, cost, and profit correctly', async () => {
    const orders = [
      {
        id: 1,
        status: 'delivered',
        items: [
          { unitPrice: 100, quantity: 2, product: { cost: 60, price: 100 } },
          { unitPrice:  50, quantity: 1, product: { cost: 20, price:  50 } },
        ],
      },
    ];
    // revenue = 100*2 + 50*1 = 250
    // cost    = 60*2 + 20*1  = 140
    // profit  = 110

    const { app, tokenService } = createTestAppWithPrisma(buildFakePrisma(orders));

    const res = await request(app)
      .get('/api/revenue?from=2024-01-01&to=2024-01-31')
      .set('Authorization', smToken(tokenService));

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      revenue:    250,
      cost:       140,
      profit:     110,
      orderCount: 1,
      itemsSold:  3,
    });
  });

  test('falls back to half of unitPrice when product cost is null', async () => {
    const orders = [
      {
        id: 2,
        status: 'delivered',
        items: [
          { unitPrice: 80, quantity: 1, product: { cost: null, price: 80 } },
        ],
      },
    ];
    // revenue = 80, cost = 40 (half of unitPrice), profit = 40

    const { app, tokenService } = createTestAppWithPrisma(buildFakePrisma(orders));

    const res = await request(app)
      .get('/api/revenue?from=2024-01-01&to=2024-01-31')
      .set('Authorization', smToken(tokenService));

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ revenue: 80, cost: 40, profit: 40 });
  });

  test('prisma query excludes cancelled orders', async () => {
    const fake = buildFakePrisma([]);
    const { app, tokenService } = createTestAppWithPrisma(fake);

    await request(app)
      .get('/api/revenue?from=2024-01-01&to=2024-01-31')
      .set('Authorization', smToken(tokenService));

    const whereArg = fake.order.findMany.mock.calls[0][0].where;
    expect(whereArg.status).toEqual({ not: 'cancelled' });
  });

  test('response includes the requested period', async () => {
    const { app, tokenService } = createTestAppWithPrisma(buildFakePrisma([]));

    const res = await request(app)
      .get('/api/revenue?from=2024-03-01&to=2024-03-31')
      .set('Authorization', smToken(tokenService));

    expect(res.body.data.period).toEqual({ from: '2024-03-01', to: '2024-03-31' });
  });
});
