// Sample reviews, so card pages show ratings and comments in a demo (requirement 5).
// A review needs a delivered purchase, so each sample reviewer gets one delivered order (with a
// payment, an invoice and shipments, like the demo customer's orders) and reviews its cards.
// Most comments are approved; one waits for the product manager and one was rejected, so the
// comment approval screen has something to show.
// The reviewer accounts get a random password nobody knows: they only exist to own the reviews.
// Running the seed again skips orders that already exist (found by their payment's bank reference).
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { createDemoOrder, ensureInvoicePdf } = require('./seed-orders');
const { encryptUserData, decryptUser } = require('../src/utils/dataCrypto');

const DAY_MS = 24 * 60 * 60 * 1000;

const REVIEWERS = [
  { key: 'SEED-R1', name: 'Elif Yilmaz', email: 'elif.reviewer@pokeshop.test', daysAgo: 40 },
  { key: 'SEED-R2', name: 'Mert Kaya', email: 'mert.reviewer@pokeshop.test', daysAgo: 25 },
  { key: 'SEED-R3', name: 'Zeynep Aydin', email: 'zeynep.reviewer@pokeshop.test', daysAgo: 15 },
];

// Per reviewer: [product index, quantity, rating, comment or null, comment status].
const REVIEW_LINES = {
  'SEED-R1': [
    [0, 1, 5, 'Arrived in a sleeve and a top loader. Condition exactly as described.', 'approved'],
    [2, 1, 4, 'Nice copy. Light whitening on the back edge, as the listing said.', 'approved'],
    [5, 1, 5, null, null],
  ],
  'SEED-R2': [
    [0, 1, 4, 'Quick delivery and the card looks great.', 'approved'],
    [3, 1, 3, 'The card is fine, but shipping took a week.', 'approved'],
    [6, 1, 5, 'Great price for a vintage card.', 'pending'],
  ],
  'SEED-R3': [
    [1, 2, 5, 'Bought two for my deck, both in perfect shape.', 'approved'],
    [4, 1, 2, 'Corner damage that was not in the listing.', 'rejected'],
    [7, 1, 4, null, null],
  ],
};

const PRODUCTS_NEEDED = 8;

// products: at least 8 { id, price } rows. Returns plain order descriptions (no database).
function buildReviewOrders(products, now = new Date()) {
  if (products.length < PRODUCTS_NEEDED) {
    throw new Error(`The sample reviews need at least ${PRODUCTS_NEEDED} products`);
  }
  return REVIEWERS.map(({ key, daysAgo }) => {
    const lines = REVIEW_LINES[key];
    const items = lines.map(([index, quantity]) => ({
      productId: products[index].id,
      quantity,
      unitPrice: Number(products[index].price),
    }));
    const totalPrice = items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
    const createdAt = new Date(now.getTime() - daysAgo * DAY_MS);
    return {
      key,
      status: 'delivered',
      createdAt,
      totalPrice: Math.round(totalPrice * 100) / 100,
      items,
      // Reviews are written a few days after the order, once the cards arrived.
      reviews: lines.map(([index, , rating, comment, commentStatus]) => ({
        productId: products[index].id,
        rating,
        comment,
        commentStatus,
        createdAt: new Date(createdAt.getTime() + 5 * DAY_MS),
      })),
    };
  });
}

async function upsertReviewer(prisma, { name, email }) {
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) return decryptUser(existing);
  const passwordHash = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 10);
  const created = await prisma.user.create({
    // The address is stored encrypted, like the API does (requirement 17).
    data: encryptUserData({
      name,
      email,
      role: 'customer',
      passwordHash,
      homeAddress: 'Kadikoy, Istanbul',
    }),
  });
  return decryptUser(created);
}

/**
 * @param {object} prisma
 * @param {object} options
 * @param {{ id: number }} options.moderator  the product manager who decided on the comments
 * @returns {Promise<{ created: number, reviews: number, total: number }>}
 */
async function seedSampleReviews(prisma, { moderator, now = new Date(), writeInvoicePdf } = {}) {
  const products = await prisma.product.findMany({
    where: { isActive: true },
    orderBy: { serialNumber: 'asc' },
    take: PRODUCTS_NEEDED,
    select: { id: true, price: true },
  });
  const orders = buildReviewOrders(products, now);

  let created = 0;
  let reviews = 0;
  for (const [i, order] of orders.entries()) {
    const reviewer = await upsertReviewer(prisma, REVIEWERS[i]);
    const exists = await prisma.payment.findFirst({ where: { bankReference: order.key } });
    if (!exists) {
      await createDemoOrder(prisma, reviewer, order);
      created += 1;

      const payment = await prisma.payment.findFirst({
        where: { bankReference: order.key },
        select: { orderId: true },
      });
      const items = await prisma.orderItem.findMany({
        where: { orderId: payment.orderId },
        select: { id: true, productId: true },
      });
      for (const review of order.reviews) {
        const item = items.find((row) => row.productId === review.productId);
        const decided = review.commentStatus === 'approved' || review.commentStatus === 'rejected';
        await prisma.review.create({
          data: {
            ...review,
            orderItemId: item.id,
            userId: reviewer.id,
            moderatedBy: decided ? moderator.id : null,
          },
        });
        reviews += 1;
      }
    }
    await ensureInvoicePdf(prisma, order.key, writeInvoicePdf);
  }
  return { created, reviews, total: orders.length };
}

module.exports = { buildReviewOrders, seedSampleReviews, REVIEWERS };
