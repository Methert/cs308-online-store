// Demo orders for the demo customer, one for every step a demo needs:
//   SEED-1  delivered 10 days ago  -> can be reviewed and returned (requirements 5, 16)
//   SEED-2  delivered 45 days ago  -> can be reviewed, the 30-day return window has passed
//   SEED-3  in transit             -> shows on the delivery list as not completed (requirement 12)
//   SEED-4  processing             -> can still be cancelled (requirement 14)
// Each order has a payment, an invoice and one shipment per distributor like a real one. The seed does not lower stock: these
// orders stand for sales made before the demo.
// Running the seed again skips orders that already exist (found by their payment's bank reference).
// Every demo invoice gets a PDF in public/invoices, made like a real one. That folder is not in git,
// so on a new machine the seed writes the missing PDFs again for orders that already exist.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { writeInvoicePdf: defaultWriteInvoicePdf } = require('../src/services/invoice.service');
const { createShipmentsForOrder } = require('../src/db/shipments');
const { encryptOrderAddress, decryptOrder } = require('../src/utils/dataCrypto');

const INVOICE_DIR = path.join(__dirname, '..', 'public', 'invoices');

const DAY_MS = 24 * 60 * 60 * 1000;

const PLAN = [
  {
    key: 'SEED-1',
    status: 'delivered',
    daysAgo: 10,
    lines: [
      [0, 1],
      [1, 2],
    ],
  },
  { key: 'SEED-2', status: 'delivered', daysAgo: 45, lines: [[2, 1]] },
  { key: 'SEED-3', status: 'in_transit', daysAgo: 3, lines: [[3, 1]] },
  { key: 'SEED-4', status: 'processing', daysAgo: 1, lines: [[4, 1]] },
];

// The same invoice number format as src/services/invoice.service.js.
function invoiceNumber(date, orderId) {
  const day = date.toISOString().slice(0, 10).replace(/-/g, '');
  return `INV-${day}-${String(orderId).padStart(6, '0')}`;
}

// products: at least 5 { id, price } rows. Returns plain order descriptions (no database).
function buildDemoOrders(products, now = new Date()) {
  if (products.length < 5) throw new Error('The demo orders need at least 5 products in stock');
  return PLAN.map(({ key, status, daysAgo, lines }) => {
    const items = lines.map(([index, quantity]) => ({
      productId: products[index].id,
      quantity,
      unitPrice: Number(products[index].price),
    }));
    const totalPrice = items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
    return {
      key,
      status,
      createdAt: new Date(now.getTime() - daysAgo * DAY_MS),
      totalPrice: Math.round(totalPrice * 100) / 100,
      items,
    };
  });
}

// True when the invoice has no PDF yet, or its file is missing on this machine.
function needsPdf(invoice) {
  return !invoice.pdfPath || !fs.existsSync(path.join(INVOICE_DIR, path.basename(invoice.pdfPath)));
}

async function seedDemoOrders(
  prisma,
  { customer, now = new Date(), writeInvoicePdf = defaultWriteInvoicePdf },
) {
  const products = await prisma.product.findMany({
    where: { isActive: true, stockQuantity: { gt: 0 } },
    orderBy: { serialNumber: 'asc' },
    take: 5,
    select: { id: true, price: true },
  });
  let created = 0;
  let pdfs = 0;
  for (const order of buildDemoOrders(products, now)) {
    const exists = await prisma.payment.findFirst({ where: { bankReference: order.key } });
    if (!exists) {
      await createDemoOrder(prisma, customer, order);
      created += 1;
    }

    if (await ensureInvoicePdf(prisma, order.key, writeInvoicePdf)) pdfs += 1;
  }
  return { created, pdfs, total: PLAN.length };
}

// Writes the PDF of a seeded order's invoice when it has none on this machine.
// Returns true when a PDF was written.
async function ensureInvoicePdf(prisma, key, writeInvoicePdf = defaultWriteInvoicePdf) {
  const payment = await prisma.payment.findFirst({
    where: { bankReference: key },
    include: { order: { include: { invoice: true, items: { include: { product: true } } } } },
  });
  const invoice = payment.order.invoice;
  if (!invoice || !needsPdf(invoice)) return false;
  const { pdfPath } = await writeInvoicePdf(decryptOrder(payment.order), invoice.invoiceNumber);
  await prisma.invoice.update({ where: { id: invoice.id }, data: { pdfPath } });
  return true;
}

// Creates one paid order with its items, one shipment per distributor (with the order's status),
// a payment and an invoice, all in one transaction.
async function createDemoOrder(prisma, customer, order) {
  await prisma.$transaction(async (tx) => {
    const saved = await tx.order.create({
      data: {
        userId: customer.id,
        status: order.status,
        totalPrice: order.totalPrice,
        // Stored encrypted, like the API does (requirement 17).
        deliveryAddress: encryptOrderAddress(customer.homeAddress),
        createdAt: order.createdAt,
        items: { create: order.items },
        payment: {
          create: {
            amount: order.totalPrice,
            cardHolder: customer.name,
            cardLast4: '4242',
            // Placeholder: seeded orders were never paid with a real card number.
            cardHash: crypto.createHash('sha256').update(order.key).digest('hex'),
            bankReference: order.key,
            createdAt: order.createdAt,
          },
        },
      },
    });
    await createShipmentsForOrder(tx, saved.id, {
      status: order.status,
      createdAt: order.createdAt,
    });
    await tx.invoice.create({
      data: {
        orderId: saved.id,
        invoiceNumber: invoiceNumber(order.createdAt, saved.id),
        totalPrice: order.totalPrice,
        createdAt: order.createdAt,
      },
    });
  });
}

module.exports = {
  buildDemoOrders,
  seedDemoOrders,
  createDemoOrder,
  ensureInvoicePdf,
  invoiceNumber,
};
