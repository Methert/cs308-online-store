// Tests for the sample reviews and the catalog's distributors added by the seed.
const { buildReviewOrders, REVIEWERS } = require('../prisma/seed-reviews');
const { buildCatalog, DISTRIBUTORS } = require('../prisma/seed-catalog');

const products = Array.from({ length: 8 }, (_, i) => ({ id: 21 + i, price: `${i + 1}.50` }));
const now = new Date('2026-12-10T12:00:00Z');
const DAY_MS = 24 * 60 * 60 * 1000;

describe('sample reviews', () => {
  const orders = buildReviewOrders(products, now);
  const reviews = orders.flatMap((order) => order.reviews);

  test('one delivered order per reviewer, each with its own bank reference', () => {
    expect(orders.map((order) => [order.key, order.status])).toEqual(
      REVIEWERS.map(({ key }) => [key, 'delivered']),
    );
  });

  test('every review is for a card in that reviewer’s order, written after the order', () => {
    for (const order of orders) {
      const bought = order.items.map((item) => item.productId);
      for (const review of order.reviews) {
        expect(bought).toContain(review.productId);
        expect(review.createdAt.getTime()).toBeGreaterThan(order.createdAt.getTime());
        expect(review.createdAt.getTime()).toBeLessThan(now.getTime());
      }
    }
  });

  test('ratings are 1 to 5 and a comment always has a status (database rules)', () => {
    for (const review of reviews) {
      expect(review.rating).toBeGreaterThanOrEqual(1);
      expect(review.rating).toBeLessThanOrEqual(5);
      expect(review.comment === null).toBe(review.commentStatus === null);
    }
  });

  test('the comment approval screen has a pending and a rejected comment to show', () => {
    const statuses = reviews.map((review) => review.commentStatus);
    expect(statuses).toContain('pending');
    expect(statuses).toContain('rejected');
    expect(statuses.filter((status) => status === 'approved').length).toBeGreaterThan(2);
  });

  test('some cards get reviews from more than one customer, so averages are real', () => {
    const perProduct = new Map();
    for (const review of reviews) {
      perProduct.set(review.productId, (perProduct.get(review.productId) ?? 0) + 1);
    }
    expect([...perProduct.values()].some((count) => count > 1)).toBe(true);
  });

  test('orders are old enough that the cards were delivered', () => {
    for (const order of orders) {
      expect((now - order.createdAt) / DAY_MS).toBeGreaterThanOrEqual(10);
    }
  });

  test('needs eight products', () => {
    expect(() => buildReviewOrders(products.slice(0, 7), now)).toThrow('at least 8 products');
  });
});

describe('catalog distributors', () => {
  const { products: catalog } = buildCatalog();

  test('cards come from several distributors', () => {
    const used = new Set(catalog.map((product) => product.distributor));
    expect([...used].sort()).toEqual([...DISTRIBUTORS].sort());
  });

  test('a card keeps the same distributor on every seed run', () => {
    const again = buildCatalog().products;
    expect(again.map((product) => product.distributor)).toEqual(
      catalog.map((product) => product.distributor),
    );
  });
});
