// Search by name or description, sort by price or popularity (requirement 7):
//   GET /api/products?q=...&sort=price_asc|price_desc|popularity|name_asc|newest
const request = require('supertest');
const { createTestApp } = require('./helpers/testApp');
const { seedCatalog } = require('./helpers/inMemoryCatalogRepositories');

async function setup() {
  const ctx = createTestApp();
  const seeded = await seedCatalog(ctx.catalog);
  return { ...ctx, seeded };
}

const names = (res) => res.body.data.products.map((p) => p.name);

describe('search (?q=)', () => {
  test('finds products by name', async () => {
    const { app } = await setup();

    const res = await request(app).get('/api/products?q=pikachu');

    expect(res.status).toBe(200);
    expect(names(res)).toEqual(['Pikachu']);
  });

  test('finds products by description too', async () => {
    const { app } = await setup();

    // "Charizard" is in Blastoise's description, not in its name.
    const res = await request(app).get('/api/products?q=charizard');

    expect(names(res)).toEqual(['Blastoise', 'Charizard', 'Charizard ex']);
  });

  test('a word that is only in a description is found', async () => {
    const { app } = await setup();

    const res = await request(app).get('/api/products?q=lizard');

    expect(names(res)).toEqual(['Charmander']);
  });

  // Sprint 4 Review: the shop's "Include descriptions" box, e.g. searching "Base Set".
  test('finds the cards of a set by the set name ("Base Set")', async () => {
    const { app } = await setup();

    // None of these cards has "Base Set" in its name or its description text.
    const res = await request(app).get(`/api/products?q=${encodeURIComponent('base set')}`);

    expect(names(res)).toEqual(['Blastoise', 'Charizard']);
  });

  test('descriptions=false searches card names only', async () => {
    const { app } = await setup();

    const setName = await request(app).get('/api/products?q=base%20set&descriptions=false');
    const descriptionWord = await request(app).get('/api/products?q=lizard&descriptions=false');
    const cardName = await request(app).get('/api/products?q=pikachu&descriptions=false');

    expect(names(setName)).toEqual([]);
    expect(names(descriptionWord)).toEqual([]);
    expect(names(cardName)).toEqual(['Pikachu']);
  });

  test('descriptions=true is the default', async () => {
    const { app } = await setup();

    const res = await request(app).get('/api/products?q=lizard&descriptions=true');

    expect(names(res)).toEqual(['Charmander']);
  });

  test('descriptions must be true or false', async () => {
    const { app } = await setup();

    const res = await request(app).get('/api/products?q=pika&descriptions=yes');

    expect(res.status).toBe(400);
    expect(res.body.details).toEqual([
      { field: 'descriptions', message: 'descriptions must be true or false' },
    ]);
  });

  test('ignores letter case', async () => {
    const { app } = await setup();

    const res = await request(app).get('/api/products?q=PiKaChU');

    expect(names(res)).toEqual(['Pikachu']);
  });

  test('ignores spaces around the search text', async () => {
    const { app } = await setup();

    const res = await request(app).get(`/api/products?q=${encodeURIComponent('  pikachu  ')}`);

    expect(names(res)).toEqual(['Pikachu']);
  });

  test('finds part of a word', async () => {
    const { app } = await setup();

    const res = await request(app).get('/api/products?q=chu');

    expect(names(res)).toEqual(['Pikachu']);
  });

  test('keeps sold-out cards in the results (requirement 7)', async () => {
    const { app } = await setup();

    const res = await request(app).get('/api/products?q=charmander');

    expect(res.body.data.products).toEqual([
      expect.objectContaining({ name: 'Charmander', stockQuantity: 0, inStock: false }),
    ]);
  });

  test('does not find removed products', async () => {
    const { app } = await setup();

    const res = await request(app).get('/api/products?q=removed');

    expect(res.body.data.products).toEqual([]);
  });

  test('no match gives an empty list, not an error', async () => {
    const { app } = await setup();

    const res = await request(app).get('/api/products?q=mewtwo');

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      products: [],
      pagination: { page: 1, limit: 20, total: 0, totalPages: 0 },
    });
  });

  test('an empty q lists everything', async () => {
    const { app } = await setup();

    const res = await request(app).get('/api/products?q=');

    expect(res.body.data.pagination.total).toBe(5);
  });

  test('the total counts every match, not only the current page', async () => {
    const { app } = await setup();

    const res = await request(app).get('/api/products?q=charizard&limit=1');

    expect(res.body.data.products).toHaveLength(1);
    expect(res.body.data.pagination).toEqual({ page: 1, limit: 1, total: 3, totalPages: 3 });
  });

  test('rejects search text longer than 100 characters', async () => {
    const { app } = await setup();

    const res = await request(app).get(`/api/products?q=${'a'.repeat(101)}`);

    expect(res.status).toBe(400);
    expect(res.body.details[0].field).toBe('q');
  });

  test('rejects the q parameter given twice', async () => {
    const { app } = await setup();

    const res = await request(app).get('/api/products?q=pika&q=char');

    expect(res.status).toBe(400);
  });
});

describe('sort (?sort=)', () => {
  test('price_asc puts the cheapest first; equal prices keep a fixed order', async () => {
    const { app, seeded } = await setup();

    const res = await request(app).get('/api/products?sort=price_asc');

    const prices = res.body.data.products.map((p) => p.price);
    expect(prices).toEqual([22.5, 22.5, 36.9, 129.9, 450]);
    // Pikachu and Blastoise cost the same: the older product (lower id) comes first.
    expect(res.body.data.products[0].id).toBe(seeded.pikachu.id);
  });

  test('price_desc puts the most expensive first', async () => {
    const { app } = await setup();

    const res = await request(app).get('/api/products?sort=price_desc');

    expect(res.body.data.products.map((p) => p.price)).toEqual([450, 129.9, 36.9, 22.5, 22.5]);
  });

  // Issue #51: sorting by price must use the price the customer pays.
  test('a discounted card moves to its real place in the price order', async () => {
    const { app, seeded, bearerFor } = await setup();
    // The 450.00 Base Set Charizard at 90% off costs 45.00.
    await request(app)
      .patch(`/api/products/${seeded.baseCharizard.id}/discount`)
      .set('Authorization', bearerFor('sales_manager'))
      .send({ discountPercent: 90 });

    const asc = await request(app).get('/api/products?sort=price_asc');
    const desc = await request(app).get('/api/products?sort=price_desc');

    expect(asc.body.data.products.map((p) => p.discountedPrice)).toEqual([
      22.5, 22.5, 36.9, 45, 129.9,
    ]);
    expect(desc.body.data.products.map((p) => p.discountedPrice)).toEqual([
      129.9, 45, 36.9, 22.5, 22.5,
    ]);
  });

  test('price sort with a discount still splits into pages without gaps', async () => {
    const { app, seeded, bearerFor } = await setup();
    await request(app)
      .patch(`/api/products/${seeded.baseCharizard.id}/discount`)
      .set('Authorization', bearerFor('sales_manager'))
      .send({ discountPercent: 90 });

    const page1 = await request(app).get('/api/products?sort=price_asc&limit=2&page=1');
    const page2 = await request(app).get('/api/products?sort=price_asc&limit=2&page=2');
    const page3 = await request(app).get('/api/products?sort=price_asc&limit=2&page=3');

    const ids = [page1, page2, page3].flatMap((res) => res.body.data.products.map((p) => p.id));
    expect(new Set(ids).size).toBe(5);
    expect(page2.body.data.products.map((p) => p.discountedPrice)).toEqual([36.9, 45]);
    expect(page1.body.data.pagination.total).toBe(5);
  });

  test('popularity puts the best sellers first and shows the copies sold', async () => {
    const { app, catalog, seeded } = await setup();
    catalog.sales.set(seeded.pikachu.id, 12);
    catalog.sales.set(seeded.charmander.id, 30);
    catalog.sales.set(seeded.blastoise.id, 1);

    const res = await request(app).get('/api/products?sort=popularity');

    expect(res.body.data.products.map((p) => [p.name, p.soldCount])).toEqual([
      ['Charmander', 30],
      ['Pikachu', 12],
      ['Blastoise', 1],
      ['Charizard ex', 0],
      ['Charizard', 0],
    ]);
  });

  test('popularity works together with search and pages', async () => {
    const { app, catalog, seeded } = await setup();
    catalog.sales.set(seeded.baseCharizard.id, 4);
    catalog.sales.set(seeded.charizardEx.id, 9);

    const res = await request(app).get('/api/products?q=charizard&sort=popularity&limit=2');

    expect(names(res)).toEqual(['Charizard ex', 'Charizard']);
    expect(res.body.data.pagination.total).toBe(3);
  });

  test('price sort works together with a category filter', async () => {
    const { app, seeded } = await setup();

    const res = await request(app).get(
      `/api/products?categoryId=${seeded.sv151.id}&sort=price_desc`,
    );

    expect(names(res)).toEqual(['Charizard ex', 'Charmander', 'Pikachu']);
  });

  test('newest puts the most recently added product first', async () => {
    const { app } = await setup();

    const res = await request(app).get('/api/products?sort=newest');

    expect(names(res)).toEqual(['Blastoise', 'Charizard', 'Charmander', 'Pikachu', 'Charizard ex']);
  });

  test('sorted pages follow each other without gaps', async () => {
    const { app } = await setup();

    const page1 = await request(app).get('/api/products?sort=price_desc&limit=3&page=1');
    const page2 = await request(app).get('/api/products?sort=price_desc&limit=3&page=2');

    expect([...names(page1), ...names(page2)]).toEqual([
      'Charizard',
      'Charizard ex',
      'Charmander',
      'Pikachu',
      'Blastoise',
    ]);
  });

  test('rejects an unknown sort option and lists the allowed ones', async () => {
    const { app } = await setup();

    const res = await request(app).get('/api/products?sort=cheapest');

    expect(res.status).toBe(400);
    expect(res.body.details).toEqual([
      {
        field: 'sort',
        message: 'Sort must be one of: name_asc, price_asc, price_desc, popularity, newest',
      },
    ]);
  });
});
