// Wish list API: GET /api/wishlist, POST /api/wishlist, DELETE /api/wishlist/:productId
const request = require('supertest');
const { createTestApp } = require('./helpers/testApp');
const { seedCatalog } = require('./helpers/inMemoryCatalogRepositories');
const { ROLES } = require('../src/constants/roles');

async function setup() {
  const ctx = createTestApp();
  const seeded = await seedCatalog(ctx.catalog);
  const customer = ctx.bearerFor(ROLES.CUSTOMER, 1);
  return { ...ctx, seeded, customer };
}

function add(app, auth, productId) {
  return request(app).post('/api/wishlist').set('Authorization', auth).send({ productId });
}

describe('POST /api/wishlist', () => {
  test('adds a card (201) and returns it with the product', async () => {
    const { app, customer, seeded } = await setup();

    const res = await add(app, customer, seeded.pikachu.id);

    expect(res.status).toBe(201);
    expect(res.body.data.item).toMatchObject({
      productId: seeded.pikachu.id,
      addedAt: expect.any(String),
      product: { id: seeded.pikachu.id, name: 'Pikachu', price: 22.5, discountedPrice: 22.5 },
    });
    expect(res.body.data.item.product).not.toHaveProperty('cost');
  });

  test('adding the same card again is not an error (200) and keeps one row', async () => {
    const { app, customer, seeded, wishlist } = await setup();

    await add(app, customer, seeded.pikachu.id);
    const res = await add(app, customer, seeded.pikachu.id);

    expect(res.status).toBe(200);
    expect(wishlist.rows).toHaveLength(1);
  });

  test('a sold-out card can be added (to hear about it later)', async () => {
    const { app, customer, seeded } = await setup();

    const res = await add(app, customer, seeded.charmander.id);

    expect(res.status).toBe(201);
    expect(res.body.data.item.product.inStock).toBe(false);
  });

  test('a card that does not exist or was removed gives 404', async () => {
    const { app, customer, seeded } = await setup();

    const missing = await add(app, customer, 999);
    const removed = await add(app, customer, seeded.removed.id);

    expect(missing.status).toBe(404);
    expect(removed.status).toBe(404);
    expect(removed.body).toEqual({ error: 'Product not found' });
  });

  test.each([
    [undefined, 'productId is required'],
    ['5', 'productId must be a number'],
    [1.5, 'productId must be a positive whole number'],
    [0, 'productId must be a positive whole number'],
    [2147483648, 'productId is too large'],
  ])('productId %p gives 400 (%s)', async (productId, message) => {
    const { app, customer } = await setup();

    const res = await add(app, customer, productId);

    expect(res.status).toBe(400);
    expect(res.body.details).toEqual([{ field: 'productId', message }]);
  });
});

describe('GET /api/wishlist', () => {
  test('lists my cards, newest first', async () => {
    const { app, customer, seeded } = await setup();
    await add(app, customer, seeded.pikachu.id);
    await add(app, customer, seeded.blastoise.id);

    const res = await request(app).get('/api/wishlist').set('Authorization', customer);

    expect(res.status).toBe(200);
    expect(res.body.data.items.map((i) => i.product.name)).toEqual(['Blastoise', 'Pikachu']);
  });

  test("shows only my own cards, not another customer's", async () => {
    const { app, customer, seeded, bearerFor } = await setup();
    await add(app, customer, seeded.pikachu.id);
    await add(app, bearerFor(ROLES.CUSTOMER, 2), seeded.blastoise.id);

    const res = await request(app).get('/api/wishlist').set('Authorization', customer);

    expect(res.body.data.items.map((i) => i.productId)).toEqual([seeded.pikachu.id]);
  });

  test('a card removed from the shop later disappears from the list', async () => {
    const { app, customer, seeded, catalog } = await setup();
    await add(app, customer, seeded.pikachu.id);
    await catalog.productRepository.deactivate(seeded.pikachu.id);

    const res = await request(app).get('/api/wishlist').set('Authorization', customer);

    expect(res.body.data.items).toEqual([]);
  });

  test('shows the current discount of each card', async () => {
    const { app, customer, seeded, catalog } = await setup();
    await add(app, customer, seeded.pikachu.id);
    await catalog.productRepository.setDiscount(seeded.pikachu.id, 20);

    const res = await request(app).get('/api/wishlist').set('Authorization', customer);

    expect(res.body.data.items[0].product).toMatchObject({
      price: 22.5,
      discountPercent: 20,
      discountedPrice: 18,
    });
  });

  test('an empty list is fine', async () => {
    const { app, customer } = await setup();

    const res = await request(app).get('/api/wishlist').set('Authorization', customer);

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ items: [] });
  });
});

describe('DELETE /api/wishlist/:productId', () => {
  test('removes the card (204)', async () => {
    const { app, customer, seeded, wishlist } = await setup();
    await add(app, customer, seeded.pikachu.id);

    const res = await request(app)
      .delete(`/api/wishlist/${seeded.pikachu.id}`)
      .set('Authorization', customer);

    expect(res.status).toBe(204);
    expect(wishlist.rows).toHaveLength(0);
  });

  test('removing a card that is not on the list is not an error', async () => {
    const { app, customer } = await setup();

    const res = await request(app).delete('/api/wishlist/5').set('Authorization', customer);

    expect(res.status).toBe(204);
  });

  test("does not remove another customer's card", async () => {
    const { app, customer, seeded, bearerFor, wishlist } = await setup();
    await add(app, bearerFor(ROLES.CUSTOMER, 2), seeded.pikachu.id);

    await request(app).delete(`/api/wishlist/${seeded.pikachu.id}`).set('Authorization', customer);

    expect(wishlist.rows).toHaveLength(1);
  });

  test.each(['abc', '0', '2147483648'])('gives 400 for the id "%s"', async (id) => {
    const { app, customer } = await setup();

    const res = await request(app).delete(`/api/wishlist/${id}`).set('Authorization', customer);

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Product id must be a positive whole number' });
  });
});

describe('only customers have a wish list', () => {
  test.each([
    ['get', '/api/wishlist'],
    ['post', '/api/wishlist'],
    ['delete', '/api/wishlist/1'],
  ])('%s %s without a token gives 401', async (method, url) => {
    const { app } = await setup();

    const res = await request(app)[method](url).send({ productId: 1 });

    expect(res.status).toBe(401);
  });

  test.each([ROLES.PRODUCT_MANAGER, ROLES.SALES_MANAGER, ROLES.SUPPORT_AGENT])(
    'a %s gets 403',
    async (role) => {
      const { app, bearerFor } = await setup();

      const res = await request(app).get('/api/wishlist').set('Authorization', bearerFor(role));

      expect(res.status).toBe(403);
    },
  );
});
