// Load test with several roles at the same time (requirement 18):
//   LOAD_DATABASE_URL=postgres://...localhost.../db npm run test:load
//
// While many customers fill their bags and place orders, the product manager moves shipments
// forward and the sales manager keeps changing discounts on the same cards, all through the real
// API and a real PostgreSQL. Afterwards it checks that the data is still consistent:
//   - no request failed with a server error (5xx)
//   - stock never went below 0, and every card's stock = start stock - copies sold
//   - every order's total = the sum of its lines, and every line was charged the card's price
//     under one of the discounts the sales manager really set
//   - every ordered card is in the shipment of its own distributor, one shipment per distributor
//   - every order's status matches its shipments
// and prints how long the requests took per role (median, 95th percentile, slowest).
//
// Like test:concurrency it needs a throwaway local PostgreSQL with all migrations applied
// (see "Load test" in backend/README.md), leaves its test data behind, refuses any non-local host
// and never reads DATABASE_URL. Email is switched off for the run.
require('dotenv').config();

for (const name of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS']) delete process.env[name];

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { createApp } = require('../src/app');
const { loadConfig } = require('../src/config/env');
const { createPrismaClient } = require('../src/db/prisma');
const { createUserRepository } = require('../src/repositories/user.repository');
const { deriveOrderStatus } = require('../src/repositories/delivery.repository');
const { createTokenService } = require('../src/utils/tokenService');
const { discountedPrice } = require('../src/utils/pricing');
const { INVOICE_DIR } = require('../src/services/invoiceList.service');

const CUSTOMERS = Number(process.env.LOAD_CUSTOMERS) || 25;
const ORDERS_PER_CUSTOMER = Number(process.env.LOAD_ORDERS_PER_CUSTOMER) || 3;
const CARDS = 8; // half from each of two distributors
const START_STOCK = Number(process.env.LOAD_START_STOCK) || 30;
const DISCOUNTS = [0, 10, 25, 50];
// Orders of this run get ids from here, so their invoice PDF names (INV-<date>-<order id>) can
// never be the same as those of a real order on this machine.
const FIRST_ORDER_ID = 900000;

function localUrl(url) {
  try {
    return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

const pick = (list) => list[crypto.randomInt(list.length)];

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

async function main() {
  const databaseUrl = process.env.LOAD_DATABASE_URL;
  if (!databaseUrl) throw new Error('Set LOAD_DATABASE_URL to a throwaway local database.');
  if (!localUrl(databaseUrl)) {
    throw new Error('LOAD_DATABASE_URL must point at localhost; this test leaves data behind.');
  }

  const config = loadConfig({
    ...process.env,
    NODE_ENV: 'test',
    DATABASE_URL: databaseUrl,
    JWT_SECRET: process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex'),
    CARD_HMAC_SECRET: process.env.CARD_HMAC_SECRET || crypto.randomBytes(32).toString('hex'),
  });
  const prisma = await createPrismaClient({ databaseUrl });
  const serverLog = []; // server errors, one line each, printed in the report
  const app = createApp({
    config,
    prisma,
    userRepository: createUserRepository(prisma),
    checkDatabase: () => prisma.$queryRaw`SELECT 1`,
    discountNotifier: { notify: async () => ({ emailsSent: 0 }) },
    logger: {
      info() {},
      warn() {},
      error: (...args) =>
        serverLog.push(
          args
            .map((a) =>
              String(a?.message ?? a)
                .split('\n')
                .filter(Boolean)
                .pop(),
            )
            .join(' '),
        ),
    },
  });
  const tokens = createTokenService(config.jwt);
  const run = crypto.randomBytes(4).toString('hex');
  const invoicesBefore = new Set(fs.existsSync(INVOICE_DIR) ? fs.readdirSync(INVOICE_DIR) : []);

  // The invoice is made after the response; its log lines are not part of this test.
  const consoleError = console.error;
  console.error = () => {};

  const timings = []; // { role, action, status, ms }
  async function call(role, action, req) {
    const started = process.hrtime.bigint();
    const res = await req;
    timings.push({
      role,
      action,
      status: res.status,
      ms: Number(process.hrtime.bigint() - started) / 1e6,
    });
    return res;
  }

  let problems = [];
  try {
    // --- Test data ----------------------------------------------------------------------------
    await prisma.$executeRawUnsafe(
      `SELECT setval('orders_id_seq', GREATEST(${FIRST_ORDER_ID}, (SELECT COALESCE(MAX(id), 0) + 1 FROM orders)), false)`,
    );
    const category = await prisma.category.create({ data: { name: `Load ${run}` } });
    const distributors = [];
    for (const name of [`Load seller A ${run}`, `Load seller B ${run}`]) {
      distributors.push(await prisma.distributor.create({ data: { name } }));
    }
    const cards = [];
    for (let i = 0; i < CARDS; i += 1) {
      cards.push(
        await prisma.product.create({
          data: {
            categoryId: category.id,
            distributorId: distributors[i % 2].id,
            name: `Load card ${i + 1}`,
            model: `${i + 1}/${CARDS}`,
            serialNumber: `LOAD-${run}-${i + 1}`,
            rarity: 'Rare',
            description: 'Load test',
            stockQuantity: START_STOCK,
            price: 10 + i * 7.35,
            warrantyStatus: 'none',
          },
        }),
      );
    }
    const makeUser = (role, i) =>
      prisma.user.create({
        data: {
          name: `${role} ${i}`,
          email: `${role}${i}-${run}@load.test`,
          passwordHash: 'x',
          role,
        },
      });
    const customers = [];
    for (let i = 0; i < CUSTOMERS; i += 1) customers.push(await makeUser('customer', i));
    const pm = await makeUser('product_manager', 0);
    const sales = await makeUser('sales_manager', 0);
    const bearer = (user) => `Bearer ${tokens.sign({ id: user.id, role: user.role })}`;

    // --- The run --------------------------------------------------------------------------------
    let customersDone = false;
    const discountsUsed = new Map(cards.map((card) => [card.id, new Set([0])]));

    async function customer(user) {
      const auth = bearer(user);
      for (let n = 0; n < ORDERS_PER_CUSTOMER; n += 1) {
        await call('customer', 'browse', request(app).get('/api/products?limit=20'));
        const lines = 1 + crypto.randomInt(3);
        for (let l = 0; l < lines; l += 1) {
          await call(
            'customer',
            'add to bag',
            request(app)
              .post('/api/cart/items')
              .set('Authorization', auth)
              .send({ productId: pick(cards).id, quantity: 1 + crypto.randomInt(2) }),
          );
        }
        const res = await call(
          'customer',
          'place order',
          request(app)
            .post('/api/orders')
            .set('Authorization', auth)
            .send({
              deliveryAddress: 'Tuzla, Istanbul',
              paymentInfo: { cardHolder: user.name, cardNumber: '4242424242424242' },
            }),
        );
        if (res.status === 409) {
          // A card ran out while it was in the bag: empty the bag and go on.
          const bag = await call(
            'customer',
            'view bag',
            request(app).get('/api/cart').set('Authorization', auth),
          );
          for (const item of bag.body?.data?.cart?.items ?? bag.body?.data?.items ?? []) {
            await call(
              'customer',
              'update bag',
              request(app)
                .put(`/api/cart/items/${item.productId}`)
                .set('Authorization', auth)
                .send({ quantity: 0 }),
            );
          }
        }
      }
    }

    async function productManager() {
      const auth = bearer(pm);
      while (!customersDone) {
        for (const [from, to] of [
          ['in_transit', 'delivered'],
          ['processing', 'in_transit'],
        ]) {
          const list = await call(
            'product manager',
            'list shipments',
            request(app).get(`/api/shipments?status=${from}&limit=20`).set('Authorization', auth),
          );
          for (const shipment of list.body?.data?.shipments ?? []) {
            await call(
              'product manager',
              'move shipment',
              request(app)
                .patch(`/api/shipments/${shipment.shipmentId}/status`)
                .set('Authorization', auth)
                .send({ status: to }),
            );
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    }

    async function salesManager() {
      const auth = bearer(sales);
      while (!customersDone) {
        const card = pick(cards);
        const percent = pick(DISCOUNTS);
        // Recorded before the request: an order may already see it while the request runs.
        discountsUsed.get(card.id).add(percent);
        await call(
          'sales manager',
          'set discount',
          request(app)
            .patch(`/api/products/${card.id}/discount`)
            .set('Authorization', auth)
            .send({ discountPercent: percent }),
        );
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    }

    console.log(
      `Load test: ${CUSTOMERS} customers x ${ORDERS_PER_CUSTOMER} orders, 1 product manager, 1 sales manager, ${CARDS} cards x ${START_STOCK} copies`,
    );
    const started = Date.now();
    const staff = [productManager(), salesManager()];
    await Promise.all(customers.map(customer));
    customersDone = true;
    await Promise.all(staff);
    const seconds = (Date.now() - started) / 1000;

    // --- Checks ---------------------------------------------------------------------------------
    const cardIds = cards.map((card) => card.id);
    const products = await prisma.product.findMany({ where: { id: { in: cardIds } } });
    const items = await prisma.orderItem.findMany({
      where: { productId: { in: cardIds } },
      include: { shipment: true, order: { include: { shipments: true, items: true } } },
    });

    const serverErrors = timings.filter((t) => t.status >= 500);
    if (serverErrors.length) problems.push(`${serverErrors.length} requests answered 5xx`);

    for (const product of products) {
      const sold = items
        .filter((item) => item.productId === product.id)
        .reduce((sum, item) => sum + item.quantity, 0);
      if (product.stockQuantity < 0)
        problems.push(`${product.name}: stock ${product.stockQuantity}`);
      if (product.stockQuantity !== START_STOCK - sold) {
        problems.push(
          `${product.name}: stock ${product.stockQuantity}, expected ${START_STOCK - sold}`,
        );
      }
    }

    const byId = new Map(products.map((product) => [product.id, product]));
    const orders = new Map(items.map((item) => [item.orderId, item.order]));
    for (const item of items) {
      const product = byId.get(item.productId);
      const allowed = [...discountsUsed.get(item.productId)].map((d) =>
        discountedPrice(product.price, d),
      );
      if (!allowed.includes(Number(item.unitPrice))) {
        problems.push(`order ${item.orderId}: ${product.name} charged ${item.unitPrice}`);
      }
      if (!item.shipment || item.shipment.distributorId !== product.distributorId) {
        problems.push(
          `order ${item.orderId}: ${product.name} is not in its distributor's shipment`,
        );
      }
    }
    for (const order of orders.values()) {
      const cents = order.items.reduce(
        (sum, item) => sum + Math.round(Number(item.unitPrice) * 100) * item.quantity,
        0,
      );
      if (cents !== Math.round(Number(order.totalPrice) * 100)) {
        problems.push(
          `order ${order.id}: total ${order.totalPrice}, lines add up to ${cents / 100}`,
        );
      }
      const perDistributor = new Set(order.shipments.map((s) => s.distributorId));
      if (perDistributor.size !== order.shipments.length) {
        problems.push(`order ${order.id}: two shipments for one distributor`);
      }
      const expected = deriveOrderStatus(
        order.shipments.map((s) => s.status),
        order.status,
      );
      if (expected !== order.status) {
        problems.push(`order ${order.id}: status ${order.status}, shipments say ${expected}`);
      }
    }

    // --- Report ---------------------------------------------------------------------------------
    const groups = new Map();
    for (const t of timings) {
      const key = `${t.role} | ${t.action}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(t);
    }
    console.log(
      `\n${timings.length} requests in ${seconds.toFixed(1)} s (${(timings.length / seconds).toFixed(0)} per second)\n`,
    );
    console.log('| Role | Action | Requests | Answers | Median ms | 95% ms | Slowest ms |');
    console.log('| --- | --- | ---: | --- | ---: | ---: | ---: |');
    for (const [key, list] of groups) {
      const [role, action] = key.split(' | ');
      const ms = list.map((t) => t.ms).sort((a, b) => a - b);
      const answers = [...new Set(list.map((t) => t.status))]
        .sort()
        .map((status) => `${status} x${list.filter((t) => t.status === status).length}`)
        .join(', ');
      console.log(
        `| ${role} | ${action} | ${list.length} | ${answers} | ${percentile(ms, 50).toFixed(0)} | ${percentile(ms, 95).toFixed(0)} | ${ms.at(-1).toFixed(0)} |`,
      );
    }
    const statuses = {};
    for (const order of orders.values()) statuses[order.status] = (statuses[order.status] ?? 0) + 1;
    console.log(`\nOrders placed: ${orders.size} (${JSON.stringify(statuses)})`);
    console.log(
      `Copies sold: ${items.reduce((sum, item) => sum + item.quantity, 0)} of ${CARDS * START_STOCK}`,
    );
  } finally {
    await new Promise((resolve) => setTimeout(resolve, 1500)); // background invoices
    console.error = consoleError;
    // The invoice PDFs of this run's orders are test files: remove them.
    if (fs.existsSync(INVOICE_DIR)) {
      for (const name of fs.readdirSync(INVOICE_DIR)) {
        if (!invoicesBefore.has(name) && /-9\d{5}\.pdf$/.test(name)) {
          fs.rmSync(path.join(INVOICE_DIR, name), { force: true });
        }
      }
    }
    await prisma.$disconnect();
  }

  if (problems.length) {
    console.error(`\nFAIL: ${problems.length} problems`);
    for (const problem of problems.slice(0, 20)) console.error(`  - ${problem}`);
    process.exitCode = 1;
  } else {
    console.log('\nPASS: stock, prices, shipments and order statuses are consistent.');
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
