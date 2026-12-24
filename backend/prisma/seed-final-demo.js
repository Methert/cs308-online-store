// Data for the Final Demo (docs/FINAL_DEMO.md), on top of the demo orders in seed-orders.js:
//   SEED-5  an order split over two distributors: one shipment on the way, one still in the shop
//           (requirements 3 and 12; "My orders" shows each card's shipment)
//   SEED-6  a delivered order with a return the sales manager has not decided yet (requirement 16)
//   a guest chat waiting in the support queue (requirement 13)
//   a chat the support agent has claimed, with a photo the customer sent (requirement 13)
// Running it again changes nothing that already exists: orders are found by their payment's bank
// reference, chats by their first message.
//
// The demo orders get older and get used while testing (after 30 days nothing can be returned any
// more). retireDemoData puts them aside so the seed makes a new set:  npm run db:seed -- --fresh-demo
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { createDemoOrder, ensureInvoicePdf } = require('./seed-orders');
const { ATTACHMENT_DIR } = require('../src/services/supportAttachment.service');

const DAY_MS = 24 * 60 * 60 * 1000;

// SEED-1 to SEED-4 come from seed-orders.js, SEED-5 and SEED-6 from this file.
const DEMO_ORDER_KEYS = ['SEED-1', 'SEED-2', 'SEED-3', 'SEED-4', 'SEED-5', 'SEED-6'];

const WAITING_CHAT = {
  guestName: 'Misty',
  // A fixed token, so the seed finds the chat again. Only this demo guest uses it.
  guestToken: 'seed-final-demo-guest-0001',
  first: 'Hi! Do you ship to Izmir, and how long does it take?',
};

const CLAIMED_CHAT = {
  first: 'My Charizard arrived with a bent corner. I attached a photo.',
  fileName: 'bent-corner.png',
  agentReply:
    'Sorry about that! I can see your order. You can request a return from My orders and we will refund the price you paid.',
};

// A small PNG (an orange card shape with a darker corner), made here so no image is needed in git.
function demoPng(width = 120, height = 168) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc32 = (buffer) => {
    let c = 0xffffffff;
    for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // RGB
  const rows = [];
  for (let y = 0; y < height; y += 1) {
    const row = [0];
    for (let x = 0; x < width; x += 1) {
      const border = x < 6 || y < 6 || x >= width - 6 || y >= height - 6;
      const corner = x > width - 30 && y < 30 && x - (width - 30) > y;
      if (corner) row.push(90, 60, 40);
      else if (border) row.push(240, 200, 60);
      else row.push(235, 110, 40);
    }
    rows.push(Buffer.from(row));
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// Two cards in stock from two different distributors, and one more card.
async function pickCards(prisma) {
  const products = await prisma.product.findMany({
    where: { isActive: true, stockQuantity: { gt: 0 } },
    orderBy: { serialNumber: 'asc' },
    select: { id: true, price: true, distributorId: true },
  });
  const first = products[0];
  const second = products.find((product) => product.distributorId !== first?.distributorId);
  const third = products.find((product) => product !== first && product !== second);
  if (!first || !second || !third) {
    throw new Error('The Final Demo needs cards in stock from at least two distributors');
  }
  return { first, second, third };
}

function orderOf(key, status, daysAgo, lines, now) {
  const items = lines.map(([product, quantity]) => ({
    productId: product.id,
    quantity,
    unitPrice: Number(product.price),
  }));
  const total = items.reduce(
    (sum, item) => sum + Math.round(item.unitPrice * 100) * item.quantity,
    0,
  );
  return {
    key,
    status,
    createdAt: new Date(now.getTime() - daysAgo * DAY_MS),
    totalPrice: total / 100,
    items,
  };
}

async function findSeedOrder(prisma, key) {
  const payment = await prisma.payment.findFirst({
    where: { bankReference: key },
    include: { order: { include: { items: true, shipments: true } } },
  });
  return payment?.order ?? null;
}

async function seedSplitOrder(prisma, customer, cards, now) {
  let created = false;
  if (!(await findSeedOrder(prisma, 'SEED-5'))) {
    await createDemoOrder(
      prisma,
      customer,
      orderOf(
        'SEED-5',
        'processing',
        2,
        [
          [cards.first, 1],
          [cards.second, 1],
        ],
        now,
      ),
    );
    created = true;
    // The first distributor has sent its card, the second has not: the order is on its way.
    const order = await findSeedOrder(prisma, 'SEED-5');
    const [sent] = [...order.shipments].sort((a, b) => a.distributorId - b.distributorId);
    await prisma.$transaction([
      prisma.shipment.update({ where: { id: sent.id }, data: { status: 'in_transit' } }),
      prisma.order.update({ where: { id: order.id }, data: { status: 'in_transit' } }),
    ]);
  }
  return created;
}

async function seedPendingReturn(prisma, customer, cards, now) {
  let created = false;
  if (!(await findSeedOrder(prisma, 'SEED-6'))) {
    await createDemoOrder(
      prisma,
      customer,
      orderOf('SEED-6', 'delivered', 6, [[cards.third, 1]], now),
    );
    created = true;
  }
  const order = await findSeedOrder(prisma, 'SEED-6');
  const item = order.items[0];
  const exists = await prisma.returnRequest.findFirst({ where: { orderItemId: item.id } });
  if (!exists) {
    await prisma.returnRequest.create({
      data: {
        orderItemId: item.id,
        userId: customer.id,
        quantity: item.quantity,
        reason: 'The card is a different edition than in the photos.',
        refundAmount: Number(item.unitPrice) * item.quantity,
        createdAt: new Date(now.getTime() - 1 * DAY_MS),
      },
    });
  }
  return created;
}

async function seedWaitingChat(prisma, now) {
  const exists = await prisma.supportConversation.findFirst({
    where: { guestToken: WAITING_CHAT.guestToken },
  });
  if (exists) return false;
  const startedAt = new Date(now.getTime() - 5 * 60 * 1000);
  await prisma.supportConversation.create({
    data: {
      guestToken: WAITING_CHAT.guestToken,
      guestName: WAITING_CHAT.guestName,
      status: 'waiting',
      createdAt: startedAt,
      messages: {
        create: { senderType: 'customer', body: WAITING_CHAT.first, createdAt: startedAt },
      },
    },
  });
  return true;
}

async function seedClaimedChat(prisma, { customer, agent, now, attachmentDir }) {
  // A closed demo chat cannot be shown any more, so it does not count.
  const exists = await prisma.supportMessage.findFirst({
    where: {
      body: CLAIMED_CHAT.first,
      senderId: customer.id,
      conversation: { status: { not: 'closed' } },
    },
  });
  if (exists) return false;

  const png = demoPng();
  const storedName = `${crypto.randomUUID()}.png`;
  fs.mkdirSync(attachmentDir, { recursive: true });
  fs.writeFileSync(path.join(attachmentDir, storedName), png, { flag: 'wx' });

  const at = (minutesAgo) => new Date(now.getTime() - minutesAgo * 60 * 1000);
  try {
    await prisma.supportConversation.create({
      data: {
        customerId: customer.id,
        status: 'active',
        agentId: agent.id,
        claimedAt: at(20),
        createdAt: at(25),
        messages: {
          create: [
            {
              senderType: 'customer',
              senderId: customer.id,
              body: CLAIMED_CHAT.first,
              createdAt: at(25),
              attachments: {
                create: {
                  fileName: CLAIMED_CHAT.fileName,
                  mimeType: 'image/png',
                  sizeBytes: png.length,
                  storagePath: storedName,
                },
              },
            },
            {
              senderType: 'agent',
              senderId: agent.id,
              body: CLAIMED_CHAT.agentReply,
              createdAt: at(18),
            },
          ],
        },
      },
    });
  } catch (err) {
    fs.rmSync(path.join(attachmentDir, storedName), { force: true });
    throw err;
  }
  return true;
}

// Puts the demo orders and chats of an earlier seed aside, so the next steps create new ones with
// today's dates. Nothing is deleted: the orders stay in the order history under another bank
// reference, and the demo customer's and Misty's open chats are closed.
async function retireDemoData(prisma, { customer, now = new Date() }) {
  return prisma.$transaction(async (tx) => {
    const payments = await tx.payment.findMany({
      where: { bankReference: { in: DEMO_ORDER_KEYS } },
      select: { id: true, orderId: true, bankReference: true },
    });
    for (const payment of payments) {
      await tx.payment.update({
        where: { id: payment.id },
        data: { bankReference: `${payment.bankReference}-old-${payment.orderId}` },
      });
    }

    const guestChats = await tx.supportConversation.findMany({
      where: { guestToken: WAITING_CHAT.guestToken },
      select: { id: true },
    });
    for (const chat of guestChats) {
      await tx.supportConversation.update({
        where: { id: chat.id },
        data: { guestToken: `${WAITING_CHAT.guestToken}-old-${chat.id}` },
      });
    }
    // A customer has one open chat at a time, so any other open one makes room too.
    const closed = await tx.supportConversation.updateMany({
      where: {
        status: { not: 'closed' },
        OR: [{ customerId: customer.id }, { id: { in: guestChats.map((chat) => chat.id) } }],
      },
      data: { status: 'closed', closedAt: now },
    });
    return { orders: payments.length, chats: closed.count };
  });
}

/**
 * @param {object} prisma
 * @param {object} options
 * @param {{ id: number, name: string, homeAddress: string }} options.customer  plain (decrypted)
 * @param {{ id: number }} options.agent  the support agent
 */
async function seedFinalDemo(
  prisma,
  { customer, agent, now = new Date(), writeInvoicePdf, attachmentDir = ATTACHMENT_DIR },
) {
  const cards = await pickCards(prisma);
  const result = {
    splitOrder: await seedSplitOrder(prisma, customer, cards, now),
    pendingReturn: await seedPendingReturn(prisma, customer, cards, now),
    waitingChat: await seedWaitingChat(prisma, now),
    claimedChat: await seedClaimedChat(prisma, { customer, agent, now, attachmentDir }),
  };
  for (const key of ['SEED-5', 'SEED-6']) await ensureInvoicePdf(prisma, key, writeInvoicePdf);
  return result;
}

module.exports = { seedFinalDemo, retireDemoData, demoPng, WAITING_CHAT, CLAIMED_CHAT };
