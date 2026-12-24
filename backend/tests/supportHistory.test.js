// What the support chat sends back about files and customers (Sprint 6):
//   - issue #96: every answer that has a conversation gives each file its url and never the disk
//     path (storagePath), the same as the upload answer; the guest's secret token is not inside
//     a conversation either
//   - the customer info the support agent sees also has the customer's wish list
const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const { createTestApp } = require('./helpers/testApp');
const { SAMPLES } = require('./helpers/sampleFiles');
const { ROLES } = require('../src/constants/roles');
const { createSupportRepository } = require('../src/repositories/support.repository');

const AGENT = 20;
const CUSTOMER = 5;

function setup() {
  const attachmentDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs308-history-'));
  const ctx = createTestApp({ attachmentDir });
  return { ...ctx, agent: ctx.bearerFor(ROLES.SUPPORT_AGENT, AGENT) };
}

function readBinary(res, callback) {
  const chunks = [];
  res.on('data', (chunk) => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
}

// A file as the API shows it: the url to open it, no disk path.
function expectFileView(attachment, { fileName, mimeType, size }) {
  expect(attachment).toEqual({
    id: expect.any(Number),
    fileName,
    mimeType,
    sizeBytes: size,
    url: `/api/support/attachments/${attachment.id}`,
    createdAt: expect.anything(),
  });
}

// Nothing about the disk anywhere in an answer.
function expectNoDiskPath(body) {
  const text = JSON.stringify(body);
  expect(text).not.toContain('storagePath');
  expect(text).not.toMatch(
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|pdf)/,
  );
}

async function guestChatWithFile(ctx) {
  const start = await request(ctx.app)
    .post('/api/support/conversations')
    .send({ guestName: 'Misty', message: 'My card arrived bent' });
  const { id } = start.body.data.conversation;
  const { guestToken } = start.body.data;
  await request(ctx.app)
    .post(`/api/support/conversations/${id}/attachments`)
    .set('x-guest-token', guestToken)
    .attach('file', SAMPLES.png, 'corner.png');
  return { id, guestToken };
}

async function customerChatWithFile(ctx) {
  const customer = ctx.bearerFor(ROLES.CUSTOMER, CUSTOMER);
  const start = await request(ctx.app)
    .post('/api/support/conversations')
    .set('Authorization', customer)
    .send({ message: 'Here is my receipt' });
  const { id } = start.body.data.conversation;
  await request(ctx.app)
    .post(`/api/support/conversations/${id}/attachments`)
    .set('Authorization', customer)
    .attach('file', SAMPLES.pdf, 'receipt.pdf');
  return { id, customer };
}

describe('files in the chat history (issue #96)', () => {
  test('the history gives every file its url and hides the disk path', async () => {
    const ctx = setup();
    const chat = await guestChatWithFile(ctx);

    const res = await request(ctx.app)
      .get(`/api/support/conversations/${chat.id}`)
      .set('x-guest-token', chat.guestToken);

    expect(res.status).toBe(200);
    const [text, file] = res.body.data.conversation.messages;
    expect(text.attachments).toEqual([]);
    expectFileView(file.attachments[0], {
      fileName: 'corner.png',
      mimeType: 'image/png',
      size: SAMPLES.png.length,
    });
    expectNoDiskPath(res.body);
  });

  test('the url in the history opens the file', async () => {
    const ctx = setup();
    const chat = await guestChatWithFile(ctx);
    const history = await request(ctx.app)
      .get(`/api/support/conversations/${chat.id}`)
      .set('x-guest-token', chat.guestToken);
    const { url } = history.body.data.conversation.messages[1].attachments[0];

    const file = await request(ctx.app)
      .get(url)
      .set('x-guest-token', chat.guestToken)
      .buffer(true)
      .parse(readBinary);

    expect(file.status).toBe(200);
    expect(file.body).toEqual(SAMPLES.png);
  });

  test('the support agent sees the same in the queue, the claim answer and the history', async () => {
    const ctx = setup();
    const chat = await customerChatWithFile(ctx);

    const queue = await request(ctx.app)
      .get('/api/support/agent/queue')
      .set('Authorization', ctx.agent);
    const claim = await request(ctx.app)
      .patch(`/api/support/agent/conversations/${chat.id}/claim`)
      .set('Authorization', ctx.agent);
    const history = await request(ctx.app)
      .get(`/api/support/conversations/${chat.id}`)
      .set('Authorization', ctx.agent);

    for (const res of [queue, claim, history]) {
      expect(res.status).toBe(200);
      expectNoDiskPath(res.body);
    }
    expectFileView(claim.body.data.conversation.messages[1].attachments[0], {
      fileName: 'receipt.pdf',
      mimeType: 'application/pdf',
      size: SAMPLES.pdf.length,
    });
    expect(history.body.data.conversation.messages[1].attachments[0].url).toMatch(
      /^\/api\/support\/attachments\/\d+$/,
    );
  });

  test('a customer who comes back to an open chat gets the files with their url', async () => {
    const ctx = setup();
    const chat = await customerChatWithFile(ctx);

    const again = await request(ctx.app)
      .post('/api/support/conversations')
      .set('Authorization', chat.customer)
      .send({});

    expect(again.body.data.conversation.id).toBe(chat.id);
    expect(again.body.data.conversation.messages[1].attachments[0].url).toBeDefined();
    expectNoDiskPath(again.body);
  });

  test('closing the chat answers with the same shape', async () => {
    const ctx = setup();
    const chat = await guestChatWithFile(ctx);

    const closed = await request(ctx.app)
      .patch(`/api/support/conversations/${chat.id}/close`)
      .set('x-guest-token', chat.guestToken);
    const closedAgain = await request(ctx.app)
      .patch(`/api/support/conversations/${chat.id}/close`)
      .set('x-guest-token', chat.guestToken);

    for (const res of [closed, closedAgain]) {
      expect(res.status).toBe(200);
      expect(res.body.data.conversation.messages[1].attachments[0].url).toBeDefined();
      expectNoDiskPath(res.body);
    }
  });

  test('a text message still answers with an empty file list', async () => {
    const ctx = setup();
    const chat = await guestChatWithFile(ctx);

    const res = await request(ctx.app)
      .post(`/api/support/conversations/${chat.id}/messages`)
      .set('x-guest-token', chat.guestToken)
      .send({ body: 'Thanks!' });

    expect(res.status).toBe(201);
    expect(res.body.data.message).toMatchObject({ body: 'Thanks!', attachments: [] });
  });
});

describe("the guest's token stays with the guest", () => {
  test('the guest gets it once, next to the conversation, not inside it', async () => {
    const ctx = setup();

    const start = await request(ctx.app)
      .post('/api/support/conversations')
      .send({ guestName: 'Misty', message: 'Hello' });

    expect(start.body.data.guestToken).toEqual(expect.any(String));
    expect(start.body.data.conversation).not.toHaveProperty('guestToken');
    expect(start.body.data.conversation.guestName).toBe('Misty');
  });

  test('the support agent never sees it, so cannot write as the guest', async () => {
    const ctx = setup();
    const chat = await guestChatWithFile(ctx);

    const answers = [
      await request(ctx.app).get('/api/support/agent/queue').set('Authorization', ctx.agent),
      await request(ctx.app)
        .patch(`/api/support/agent/conversations/${chat.id}/claim`)
        .set('Authorization', ctx.agent),
      await request(ctx.app)
        .get(`/api/support/conversations/${chat.id}`)
        .set('Authorization', ctx.agent),
    ];

    for (const res of answers) {
      expect(res.status).toBe(200);
      expect(JSON.stringify(res.body)).not.toContain(chat.guestToken);
    }
  });

  test('the guest can still use the chat with the token they got', async () => {
    const ctx = setup();
    const chat = await guestChatWithFile(ctx);

    const res = await request(ctx.app)
      .post(`/api/support/conversations/${chat.id}/messages`)
      .set('x-guest-token', chat.guestToken)
      .send({ body: 'Still here' });

    expect(res.status).toBe(201);
  });
});

describe("the customer's wish list in the support agent's customer info", () => {
  test('the context endpoint sends a wishlist next to the profile, bag and orders', async () => {
    const ctx = setup();
    const chat = await customerChatWithFile(ctx);

    const res = await request(ctx.app)
      .get(`/api/support/agent/conversations/${chat.id}/context`)
      .set('Authorization', ctx.agent);

    expect(res.status).toBe(200);
    expect(Object.keys(res.body.data.customerContext).sort()).toEqual([
      'cart',
      'orders',
      'profile',
      'wishlist',
    ]);
  });

  // The real support.repository.js over a small fake Prisma client.
  function fakePrisma({ wishRows = [] } = {}) {
    const calls = {};
    const remember = (name, value) => async (args) => {
      calls[name] = args;
      return value;
    };
    return {
      calls,
      prisma: {
        user: {
          findUnique: remember('user', {
            id: CUSTOMER,
            name: 'Ash',
            email: 'ash@pokeshop.test',
            homeAddress: 'Pallet Town',
          }),
        },
        cart: { findUnique: remember('cart', null) },
        order: { findMany: remember('orders', []) },
        wishListItem: { findMany: remember('wishlist', wishRows) },
      },
    };
  }

  const CHARIZARD = {
    id: 7,
    name: 'Charizard',
    model: '4/102',
    serialNumber: 'PK-0007',
    description: 'Base Set holo',
    rarity: 'Holo Rare',
    condition: 'near_mint',
    price: '200.00', // Prisma sends DECIMAL as a Decimal; its text form is like this
    discountPercent: 25,
    cost: '120.00',
    stockQuantity: 0,
    warrantyStatus: 'Authenticity guaranteed',
    distributor: { name: 'Kanto Cards' },
    imageUrl: '/images/cards/base1/4.webp',
    isActive: true,
    category: { id: 1, name: 'Base Set', setCode: 'base1', series: 'Base' },
  };

  test("it is the customer's own list, like GET /api/wishlist, without the cost", async () => {
    const addedAt = new Date('2026-12-20T09:00:00.000Z');
    const { prisma, calls } = fakePrisma({
      wishRows: [{ userId: CUSTOMER, productId: 7, createdAt: addedAt, product: CHARIZARD }],
    });

    const context = await createSupportRepository(prisma).getCustomerContext(CUSTOMER);

    // Only this customer's cards that are still on sale, newest first.
    expect(calls.wishlist.where).toEqual({ userId: CUSTOMER, product: { isActive: true } });
    expect(calls.wishlist.orderBy[0]).toEqual({ createdAt: 'desc' });
    expect(context.wishlist).toEqual([
      {
        productId: 7,
        addedAt,
        product: expect.objectContaining({
          id: 7,
          name: 'Charizard',
          price: 200,
          discountPercent: 25,
          discountedPrice: 150,
          inStock: false,
          distributor: 'Kanto Cards',
          category: expect.objectContaining({ name: 'Base Set' }),
        }),
      },
    ]);
    expect(context.wishlist[0].product).not.toHaveProperty('cost');
  });

  test('an empty wish list is an empty array, and the other parts are unchanged', async () => {
    const { prisma } = fakePrisma();

    const context = await createSupportRepository(prisma).getCustomerContext(CUSTOMER);

    expect(context).toEqual({
      profile: {
        id: CUSTOMER,
        name: 'Ash',
        email: 'ash@pokeshop.test',
        homeAddress: 'Pallet Town',
      },
      cart: [],
      orders: [],
      wishlist: [],
    });
  });
});
