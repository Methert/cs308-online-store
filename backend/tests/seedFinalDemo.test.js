// Tests for renewing the demo data: npm run db:seed -- --fresh-demo (prisma/seed-final-demo.js).
const { retireDemoData, WAITING_CHAT } = require('../prisma/seed-final-demo');

const now = new Date('2026-12-31T12:00:00Z');
const customer = { id: 7 };

// A small stand-in for Prisma with only the calls retireDemoData makes.
function fakePrisma({ payments = [], chats = [] }) {
  const prisma = {
    payment: {
      findMany: async ({ where }) =>
        payments.filter((row) => where.bankReference.in.includes(row.bankReference)),
      update: async ({ where, data }) =>
        Object.assign(
          payments.find((row) => row.id === where.id),
          data,
        ),
    },
    supportConversation: {
      findMany: async ({ where }) => chats.filter((row) => row.guestToken === where.guestToken),
      update: async ({ where, data }) =>
        Object.assign(
          chats.find((row) => row.id === where.id),
          data,
        ),
      updateMany: async ({ where, data }) => {
        const [byCustomer, byId] = where.OR;
        const rows = chats.filter(
          (row) =>
            row.status !== where.status.not &&
            (row.customerId === byCustomer.customerId || byId.id.in.includes(row.id)),
        );
        rows.forEach((row) => Object.assign(row, data));
        return { count: rows.length };
      },
    },
  };
  prisma.$transaction = (work) => work(prisma);
  return prisma;
}

test('demo orders are put aside under another bank reference, real orders are not touched', async () => {
  const payments = [
    { id: 1, orderId: 11, bankReference: 'SEED-1' },
    { id: 2, orderId: 12, bankReference: 'SEED-6' },
    { id: 3, orderId: 13, bankReference: 'MOCK-123' },
  ];
  const result = await retireDemoData(fakePrisma({ payments }), { customer, now });
  expect(result.orders).toBe(2);
  expect(payments.map((row) => row.bankReference)).toEqual([
    'SEED-1-old-11',
    'SEED-6-old-12',
    'MOCK-123',
  ]);
});

test("Misty's chat and the demo customer's open chats are closed, other chats stay open", async () => {
  const chats = [
    { id: 1, customerId: null, guestToken: WAITING_CHAT.guestToken, status: 'active' },
    { id: 2, customerId: 7, guestToken: null, status: 'active' },
    { id: 3, customerId: 8, guestToken: null, status: 'waiting' },
    { id: 4, customerId: null, guestToken: 'another-guest', status: 'waiting' },
  ];
  const result = await retireDemoData(fakePrisma({ chats }), { customer, now });
  expect(result.chats).toBe(2);
  expect(chats.map((row) => row.status)).toEqual(['closed', 'closed', 'waiting', 'waiting']);
  expect(chats[0].closedAt).toBe(now);
  // The seed looks for this token, so a new Misty can wait in the queue.
  expect(chats[0].guestToken).toBe(`${WAITING_CHAT.guestToken}-old-1`);
});

test('a chat that was already closed keeps its closing time', async () => {
  const before = new Date('2026-12-20T09:00:00Z');
  const chats = [{ id: 2, customerId: 7, guestToken: null, status: 'closed', closedAt: before }];
  const result = await retireDemoData(fakePrisma({ chats }), { customer, now });
  expect(result.chats).toBe(0);
  expect(chats[0].closedAt).toBe(before);
});

test('on an empty database there is nothing to put aside', async () => {
  const result = await retireDemoData(fakePrisma({}), { customer, now });
  expect(result).toEqual({ orders: 0, chats: 0 });
});
