// Role separation (requirements 10 and 17): every route that belongs to some roles only is tried
// with every role.
//   - no token           -> 401
//   - a role not allowed -> 403
//   - an allowed role    -> gets past the role check (any answer except 401/403)
//
// When you add a new route for some roles only, add it to MANAGER_ROUTES below.
const http = require('http');
const request = require('supertest');
const { createTestApp, TEST_SECRET } = require('./helpers/testApp');
const { createTokenService } = require('../src/utils/tokenService');
const { ROLES, ALL_ROLES } = require('../src/constants/roles');

const PM = ROLES.PRODUCT_MANAGER;
const SM = ROLES.SALES_MANAGER;
const AGENT = ROLES.SUPPORT_AGENT;
const CUSTOMER = ROLES.CUSTOMER;

// [method, url, roles that may use it]
const MANAGER_ROUTES = [
  // Products and stock (Sprint 4)
  ['get', '/api/products/manage', [PM, SM]],
  ['get', '/api/products/manage/1', [PM, SM]],
  ['post', '/api/products', [PM]],
  ['patch', '/api/products/1', [PM]],
  ['delete', '/api/products/1', [PM]],
  ['patch', '/api/products/1/stock', [PM]],
  // Categories (Sprint 4)
  ['post', '/api/categories', [PM]],
  ['patch', '/api/categories/1', [PM]],
  ['delete', '/api/categories/1', [PM]],
  // Deliveries and order status (Sprint 5)
  ['get', '/api/deliveries', [PM]],
  ['patch', '/api/orders/1/status', [PM]],
  // Review moderation (Can's routes, added to these tests in Sprint 6)
  ['get', '/api/reviews/moderation/pending', [PM]],
  ['patch', '/api/reviews/1/moderate', [PM]],
  // Discounts and invoices (Sprint 6). Since Sprint 5 Review a customer may open an invoice too
  // (only their own; another customer's answers 404, see invoices.customer.test.js).
  ['patch', '/api/products/1/discount', [SM]],
  // The sales manager sets the prices (Sprint 6, requirement 11).
  ['patch', '/api/products/1/price', [SM]],
  ['get', '/api/invoices?from=2026-12-01&to=2026-12-31', [SM, PM]],
  ['get', '/api/invoices/1', [SM, PM, CUSTOMER]],
  ['get', '/api/invoices/1/pdf', [SM, PM, CUSTOMER]],
  ['get', '/api/invoices/mine', [CUSTOMER]],
  // Shipments (Sprint 4 Review)
  ['get', '/api/shipments', [PM]],
  ['patch', '/api/shipments/1/status', [PM]],
  // Returns and revenue (Kerem's routes, added to these tests in Sprint 5 Review)
  ['get', '/api/returns', [SM]],
  ['patch', '/api/returns/1', [SM]],
  ['get', '/api/revenue?from=2026-12-01&to=2026-12-31', [SM]],
  // Support agent queue (Can's routes, added in Sprint 5 Review). The live queue stream is
  // tested separately below because it never ends.
  ['get', '/api/support/agent/queue', [AGENT]],
  ['patch', '/api/support/agent/conversations/1/claim', [AGENT]],
  ['get', '/api/support/agent/conversations/1/context', [AGENT]],
  // Customer-only routes: managers and agents get 403 here too.
  ['get', '/api/wishlist', [CUSTOMER]],
  ['post', '/api/wishlist', [CUSTOMER]],
  ['delete', '/api/wishlist/1', [CUSTOMER]],
  ['post', '/api/reviews', [CUSTOMER]],
];

// Every (route, role) pair, so each one shows up as its own test line.
const CASES = [];
for (const [method, url, allowed] of MANAGER_ROUTES) {
  for (const role of ALL_ROLES) {
    CASES.push([method.toUpperCase(), url, role, allowed.includes(role)]);
  }
}

function send(app, method, url, auth) {
  const req = request(app)[method.toLowerCase()](url);
  if (auth) req.set('Authorization', auth);
  return req.send({});
}

describe('role-only routes need a login', () => {
  test.each(MANAGER_ROUTES)('%s %s without a token gives 401', async (method, url) => {
    const { app } = createTestApp();

    const res = await send(app, method, url, null);

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'Authentication required' });
  });
});

describe('role-only routes check the role', () => {
  test.each(CASES)('%s %s as %s (allowed: %s)', async (method, url, role, allowed) => {
    const { app, bearerFor } = createTestApp();

    const res = await send(app, method, url, bearerFor(role));

    if (allowed) {
      expect([401, 403]).not.toContain(res.status);
    } else {
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: 'You do not have permission to perform this action' });
    }
  });
});

// GET /api/support/agent/stream stays open (Server-Sent Events), so it is opened on a real port
// and closed as soon as the first answer arrives.
describe('the live queue stream is for support agents only', () => {
  function openStream(app, auth) {
    return new Promise((resolve, reject) => {
      const server = app.listen(0, () => {
        const req = http.get(
          {
            port: server.address().port,
            path: '/api/support/agent/stream',
            headers: auth ? { Authorization: auth } : {},
          },
          (res) => {
            const answer = { status: res.statusCode, type: res.headers['content-type'] };
            req.destroy();
            server.close();
            resolve(answer);
          },
        );
        req.on('error', (err) => {
          server.close();
          reject(err);
        });
      });
    });
  }

  test('without a token it gives 401', async () => {
    const { app } = createTestApp();

    expect((await openStream(app, null)).status).toBe(401);
  });

  test.each(ALL_ROLES.filter((role) => role !== AGENT))('a %s gets 403', async (role) => {
    const { app, bearerFor } = createTestApp();

    expect((await openStream(app, bearerFor(role))).status).toBe(403);
  });

  test('a support agent gets the event stream', async () => {
    const { app, bearerFor } = createTestApp();

    const answer = await openStream(app, bearerFor(AGENT));

    expect(answer.status).toBe(200);
    expect(answer.type).toContain('text/event-stream');
  });
});

describe('tokens that cannot be trusted', () => {
  test('a token signed with another secret gives 401', async () => {
    const { app } = createTestApp();
    const other = createTestApp({ config: { jwt: { secret: 'x'.repeat(40), expiresIn: '1h' } } });

    const res = await send(app, 'get', '/api/deliveries', other.bearerFor(PM));

    expect(res.status).toBe(401);
  });

  test('an expired token gives 401 with a clear message', async () => {
    const { app } = createTestApp();
    // Same secret as the app, but the token expired one second ago.
    const token = createTokenService({ secret: TEST_SECRET, expiresIn: '-1s' }).sign({
      id: 1,
      role: PM,
    });

    const res = await send(app, 'get', '/api/deliveries', `Bearer ${token}`);

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'Session expired, please log in again' });
  });

  test('a customer token with the role changed by hand gives 401', async () => {
    const { app, bearerFor } = createTestApp();
    const [header, payload, signature] = bearerFor(ROLES.CUSTOMER).slice(7).split('.');
    const fakePayload = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url')), role: PM }),
    ).toString('base64url');

    const res = await send(
      app,
      'patch',
      '/api/orders/1/status',
      `Bearer ${header}.${fakePayload}.${signature}`,
    );

    expect(res.status).toBe(401);
  });

  test('a role written in the request body is ignored', async () => {
    const { app, bearerFor } = createTestApp();

    const res = await request(app)
      .post('/api/products')
      .set('Authorization', bearerFor(ROLES.CUSTOMER))
      .send({ role: PM });

    expect(res.status).toBe(403);
  });
});

describe('the role check comes before anything else', () => {
  test('a customer with an invalid body gets 403, not 400', async () => {
    const { app, bearerFor } = createTestApp();

    const res = await request(app)
      .patch('/api/orders/abc/status')
      .set('Authorization', bearerFor(ROLES.CUSTOMER))
      .send({ status: 'nonsense' });

    expect(res.status).toBe(403);
  });

  test('a customer cannot learn whether an order exists (403 for a missing one too)', async () => {
    const { app, bearerFor } = createTestApp();

    const res = await request(app)
      .patch('/api/orders/999/status')
      .set('Authorization', bearerFor(ROLES.CUSTOMER))
      .send({ status: 'in_transit' });

    expect(res.status).toBe(403);
  });
});

describe('shop pages stay open to everyone', () => {
  test.each(['/api/products', '/api/categories', '/api/products/1', '/api/categories/1/products'])(
    'GET %s works without a token',
    async (url) => {
      const { app } = createTestApp();

      const res = await request(app).get(url);

      expect([401, 403]).not.toContain(res.status);
    },
  );
});
