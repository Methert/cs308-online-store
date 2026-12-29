// The sales manager sets the prices (Sprint 6, requirement 11):
//   PATCH /api/products/:id/price   { "price": 129.9 }
// The price is the one before the discount; a discount on the card stays and applies to it.
// What customers pay after a price change is tested end to end in pricingFlow.test.js.
const request = require('supertest');
const { createTestApp } = require('./helpers/testApp');
const { seedCatalog } = require('./helpers/inMemoryCatalogRepositories');
const { ROLES } = require('../src/constants/roles');

async function setup() {
  const ctx = createTestApp();
  const seeded = await seedCatalog(ctx.catalog);
  return { ...ctx, seeded, sales: ctx.bearerFor(ROLES.SALES_MANAGER) };
}

function setPrice(app, auth, productId, body) {
  const req = request(app).patch(`/api/products/${productId}/price`);
  return (auth ? req.set('Authorization', auth) : req).send(body);
}

describe('PATCH /api/products/:id/price', () => {
  test('the sales manager sets a new price; the shop shows it at once', async () => {
    const { app, sales, seeded } = await setup();

    const res = await setPrice(app, sales, seeded.pikachu.id, { price: 25 });
    const shop = await request(app).get(`/api/products/${seeded.pikachu.id}`);

    expect(res.status).toBe(200);
    expect(res.body.data.previousPrice).toBe(22.5);
    expect(res.body.data.product).toMatchObject({
      id: seeded.pikachu.id,
      price: 25,
      discountPercent: 0,
      discountedPrice: 25,
    });
    expect(shop.body.data.product).toMatchObject({ price: 25, discountedPrice: 25 });
  });

  test('a discount on the card stays and applies to the new price', async () => {
    const { app, sales, seeded } = await setup();
    await request(app)
      .patch(`/api/products/${seeded.pikachu.id}/discount`)
      .set('Authorization', sales)
      .send({ discountPercent: 20 });

    const res = await setPrice(app, sales, seeded.pikachu.id, { price: 40 });

    expect(res.body.data.product).toMatchObject({
      price: 40,
      discountPercent: 20,
      discountedPrice: 32,
    });
  });

  test('the answer is the manager view: it also has the cost', async () => {
    const { app, sales, seeded } = await setup();

    const res = await setPrice(app, sales, seeded.pikachu.id, { price: 30 });

    expect(res.body.data.product).toHaveProperty('cost');
    expect(res.body.data.product).toHaveProperty('isActive', true);
  });

  test('only the price changes, nothing else of the card', async () => {
    const { app, sales, seeded, catalog } = await setup();
    const before = await catalog.productRepository.findById(seeded.pikachu.id);

    await setPrice(app, sales, seeded.pikachu.id, { price: 30 });
    const after = await catalog.productRepository.findById(seeded.pikachu.id);

    const { price: _a, updatedAt: _b, ...restBefore } = before;
    const { price: _c, updatedAt: _d, ...restAfter } = after;
    expect(restAfter).toEqual(restBefore);
  });

  test('cents are kept to the cent', async () => {
    const { app, sales, seeded } = await setup();

    const res = await setPrice(app, sales, seeded.pikachu.id, { price: 19.99 });

    expect(res.body.data.product.price).toBe(19.99);
  });

  test('a removed card cannot be repriced (409)', async () => {
    const { app, sales, seeded } = await setup();

    const res = await setPrice(app, sales, seeded.removed.id, { price: 10 });

    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'A removed product cannot be repriced' });
  });

  test('an unknown card gives 404, a wrong id 400', async () => {
    const { app, sales } = await setup();

    expect((await setPrice(app, sales, 9999, { price: 10 })).status).toBe(404);
    expect((await setPrice(app, sales, 'abc', { price: 10 })).status).toBe(400);
  });

  test.each([
    [{}, 'price is required and must be a number'],
    [{ price: '25' }, 'price is required and must be a number'],
    [{ price: null }, 'price is required and must be a number'],
    [{ price: 0 }, 'price must be more than 0'],
    [{ price: -5 }, 'price must be more than 0'],
    [{ price: 10.555 }, 'price can have at most 2 decimals'],
    [{ price: 100000000 }, 'price is too large'],
    [{ price: 10, discountPercent: 5 }, 'Unknown field: discountPercent'],
  ])('%j gives 400: %s', async (body, message) => {
    const { app, sales, seeded } = await setup();

    const res = await setPrice(app, sales, seeded.pikachu.id, body);

    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain(message);
  });

  test('a refused price leaves the card as it was', async () => {
    const { app, sales, seeded } = await setup();

    await setPrice(app, sales, seeded.pikachu.id, { price: 0 });
    const shop = await request(app).get(`/api/products/${seeded.pikachu.id}`);

    expect(shop.body.data.product.price).toBe(22.5);
  });

  test.each([
    ['no token', null, 401],
    ['a customer', ROLES.CUSTOMER, 403],
    ['the product manager', ROLES.PRODUCT_MANAGER, 403],
    ['a support agent', ROLES.SUPPORT_AGENT, 403],
  ])('%s cannot set a price', async (_who, role, status) => {
    const { app, seeded, bearerFor } = await setup();

    const res = await setPrice(app, role && bearerFor(role), seeded.pikachu.id, { price: 1 });
    const shop = await request(app).get(`/api/products/${seeded.pikachu.id}`);

    expect(res.status).toBe(status);
    expect(shop.body.data.product.price).toBe(22.5);
  });
});
