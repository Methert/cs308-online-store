// Encrypts the personal data that was stored before encryption existed (requirement 17):
//   npm run db:encrypt            show what would change, change nothing
//   npm run db:encrypt -- --apply encrypt it
// - users.tax_id and users.home_address that are still plain text
// - orders.delivery_address that is still plain text
// - invoice PDFs in public/invoices that are still plain PDFs
// Values that are already encrypted are skipped, so running it again is safe.
// Needs DATA_ENCRYPTION_KEY in .env: the same key the API uses.
require('dotenv').config();

const fs = require('fs');
const path = require('path');
const { createPrismaClient } = require('../src/db/prisma');
const {
  getDataCrypto,
  encryptUserData,
  encryptOrderAddress,
  isEncryptedText,
  isEncryptedFile,
} = require('../src/utils/dataCrypto');
const { INVOICE_DIR } = require('../src/services/invoiceList.service');

// Users whose tax ID or home address is still plain text.
async function findPlainUsers(prisma) {
  const users = await prisma.user.findMany({
    where: { OR: [{ taxId: { not: null } }, { homeAddress: { not: null } }] },
    select: { id: true, taxId: true, homeAddress: true },
  });
  return users.filter(
    (user) =>
      (user.taxId !== null && !isEncryptedText(user.taxId)) ||
      (user.homeAddress !== null && !isEncryptedText(user.homeAddress)),
  );
}

// Orders whose delivery address is still plain text.
async function findPlainOrders(prisma) {
  const orders = await prisma.order.findMany({
    select: { id: true, deliveryAddress: true, updatedAt: true },
  });
  return orders.filter((order) => !isEncryptedText(order.deliveryAddress));
}

function findPlainPdfs(invoiceDir) {
  if (!fs.existsSync(invoiceDir)) return [];
  return fs
    .readdirSync(invoiceDir)
    .filter((name) => name.toLowerCase().endsWith('.pdf'))
    .map((name) => path.join(invoiceDir, name))
    .filter((file) => !isEncryptedFile(fs.readFileSync(file)));
}

async function encryptExistingData(prisma, { apply, invoiceDir = INVOICE_DIR, dataCrypto }) {
  const users = await findPlainUsers(prisma);
  const orders = await findPlainOrders(prisma);
  const pdfs = findPlainPdfs(invoiceDir);
  if (apply) {
    for (const user of users) {
      const data = encryptUserData(
        { taxId: user.taxId ?? undefined, homeAddress: user.homeAddress ?? undefined },
        dataCrypto,
      );
      await prisma.user.update({ where: { id: user.id }, data });
    }
    for (const order of orders) {
      await prisma.order.update({
        where: { id: order.id },
        data: {
          deliveryAddress: encryptOrderAddress(order.deliveryAddress, dataCrypto),
          // Kept: the order itself did not change.
          updatedAt: order.updatedAt,
        },
      });
    }
    for (const file of pdfs) {
      // Written to a temporary file first, so a crash never leaves half a PDF.
      const temp = `${file}.tmp`;
      fs.writeFileSync(temp, dataCrypto.encryptFile(fs.readFileSync(file)));
      fs.renameSync(temp, file);
    }
  }
  return { users: users.length, orders: orders.length, pdfs: pdfs.length };
}

async function main() {
  const apply = process.argv.includes('--apply');
  const dataCrypto = getDataCrypto();
  if (!dataCrypto.enabled) {
    throw new Error('DATA_ENCRYPTION_KEY is not set in .env');
  }
  const prisma = await createPrismaClient({
    databaseUrl: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_SSL === 'true',
  });
  try {
    const result = await encryptExistingData(prisma, { apply, dataCrypto });
    const verb = apply ? 'Encrypted' : 'Would encrypt';
    console.log(
      `${verb}: ${result.users} users, ${result.orders} orders, ${result.pdfs} invoice PDFs.`,
    );
    if (!apply && (result.users || result.orders || result.pdfs)) {
      console.log('Run again with --apply to do it.');
    }
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Encryption failed:', err.message);
    process.exitCode = 1;
  });
}

module.exports = { encryptExistingData };
