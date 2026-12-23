// Creates the demo accounts and the demo card catalog:  npm run db:seed
// Registration only creates customers, so the manager and support accounts come from here.
// Running it again is safe (upsert): it does not break an existing account, it resets its
// password.
// npm run db:seed -- --fresh-demo also replaces the demo orders and chats with new ones, for the day
// before a demo (see prisma/seed-final-demo.js).
// WARNING: These passwords are for development and demos only.
require('dotenv').config();

const bcrypt = require('bcryptjs');
const { createPrismaClient } = require('../src/db/prisma');
const { seedCatalog } = require('./seed-catalog');
const { seedDemoOrders } = require('./seed-orders');
const { seedSampleReviews } = require('./seed-reviews');
const { seedFinalDemo, retireDemoData } = require('./seed-final-demo');
// Tax ID and home address are stored encrypted, like the API does (requirement 17).
const { encryptUserData, decryptUser } = require('../src/utils/dataCrypto');

const DEMO_USERS = [
  {
    name: 'Demo Customer',
    email: 'customer@pokeshop.test',
    role: 'customer',
    password: 'Customer123',
    taxId: '12345678901',
    homeAddress: 'Orta Mahalle, Universite Cd. No:27, Tuzla, Istanbul',
  },
  {
    name: 'Product Manager',
    email: 'pm@pokeshop.test',
    role: 'product_manager',
    password: 'Manager123',
  },
  {
    name: 'Sales Manager',
    email: 'sales@pokeshop.test',
    role: 'sales_manager',
    password: 'Manager123',
  },
  {
    name: 'Support Agent',
    email: 'support@pokeshop.test',
    role: 'support_agent',
    password: 'Support123',
  },
];

async function main() {
  const rounds = Number(process.env.BCRYPT_ROUNDS) || 10;
  const prisma = await createPrismaClient({
    databaseUrl: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_SSL === 'true',
  });

  try {
    for (const { password, ...user } of DEMO_USERS) {
      const passwordHash = await bcrypt.hash(password, rounds);
      const stored = encryptUserData({ ...user, passwordHash });
      await prisma.user.upsert({
        where: { email: user.email },
        update: stored,
        create: stored,
      });
      console.log(`  ✓ ${user.role.padEnd(16)} ${user.email} / ${password}`);
    }

    const catalog = await seedCatalog(prisma);
    console.log(
      `  ✓ catalog          ${catalog.categories} card sets, ${catalog.distributors} distributors, ${catalog.products} products`,
    );

    // Decrypted: demo orders are delivered to the customer's home address.
    const customer = decryptUser(
      await prisma.user.findUnique({ where: { email: DEMO_USERS[0].email } }),
    );
    if (process.argv.includes('--fresh-demo')) {
      const old = await retireDemoData(prisma, { customer });
      console.log(`  ✓ old demo data    ${old.orders} orders put aside, ${old.chats} chats closed`);
    }
    const orders = await seedDemoOrders(prisma, { customer });
    console.log(
      `  ✓ demo orders      ${orders.created} added, ${orders.total - orders.created} already there, ${orders.pdfs} invoice PDFs written`,
    );

    const moderator = await prisma.user.findUnique({ where: { email: DEMO_USERS[1].email } });
    const sample = await seedSampleReviews(prisma, { moderator });
    console.log(
      `  ✓ sample reviews   ${sample.reviews} reviews on ${sample.created} new orders, ${sample.total - sample.created} reviewer orders already there`,
    );
    const agent = await prisma.user.findUnique({ where: { email: DEMO_USERS[3].email } });
    const finalDemo = await seedFinalDemo(prisma, { customer, agent });
    const added = Object.keys(finalDemo).filter((name) => finalDemo[name]);
    console.log(
      `  ✓ final demo       split order, pending return, waiting chat, claimed chat with a photo (${added.length ? `added: ${added.join(', ')}` : 'already there'})`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main()
  .then(() => console.log('Seed completed.'))
  .catch((err) => {
    console.error('Seed failed:', err.message);
    process.exitCode = 1;
  });
