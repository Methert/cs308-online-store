// File uploads in the support chat (Sprint 5 Review, requirement 13):
//   POST /api/support/conversations/:id/attachments   (multipart/form-data: file, message)
//   GET  /api/support/attachments/:id
const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const { createTestApp } = require('./helpers/testApp');
const { SAMPLES } = require('./helpers/sampleFiles');
const { ROLES } = require('../src/constants/roles');

// Every test gets an empty folder, so it can count the files that were written.
function setup() {
  const attachmentDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs308-attachments-'));
  return createTestApp({ attachmentDir });
}

function filesIn(dir) {
  return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
}

// A guest chat; returns its id and the guest's token.
async function startGuestChat(app) {
  const res = await request(app)
    .post('/api/support/conversations')
    .send({ guestName: 'Misty', message: 'My card arrived bent' });
  return { id: res.body.data.conversation.id, guestToken: res.body.data.guestToken };
}

// A signed-in customer's chat.
async function startCustomerChat(app, bearerFor, customerId = 5) {
  const res = await request(app)
    .post('/api/support/conversations')
    .set('Authorization', bearerFor(ROLES.CUSTOMER, customerId))
    .send({ message: 'Here is my receipt' });
  return res.body.data.conversation.id;
}

function upload(app, conversationId) {
  return request(app).post(`/api/support/conversations/${conversationId}/attachments`);
}

// supertest keeps a binary download as a Buffer only when asked to.
function readBinary(res, callback) {
  const chunks = [];
  res.on('data', (chunk) => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
}

describe('sending a file', () => {
  test('a guest sends a picture with a message and gets it back on the message', async () => {
    const { app, attachmentDir } = setup();
    const chat = await startGuestChat(app);

    const res = await upload(app, chat.id)
      .set('x-guest-token', chat.guestToken)
      .field('message', 'This is the bent corner')
      .attach('file', SAMPLES.png, { filename: 'corner.png', contentType: 'image/png' });

    expect(res.status).toBe(201);
    const { message } = res.body.data;
    expect(message).toMatchObject({
      conversationId: chat.id,
      senderType: 'customer',
      senderId: null,
      body: 'This is the bent corner',
    });
    expect(message.attachments).toEqual([
      {
        id: expect.any(Number),
        fileName: 'corner.png',
        mimeType: 'image/png',
        sizeBytes: SAMPLES.png.length,
        url: `/api/support/attachments/${message.attachments[0].id}`,
        createdAt: expect.any(String),
      },
    ]);
    // The disk path is never shown to the browser.
    expect(JSON.stringify(res.body)).not.toContain('storagePath');
    // The file is on the disk under a random name, not the customer's name.
    const stored = filesIn(attachmentDir);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatch(/^[0-9a-f-]{36}\.png$/);
    expect(fs.readFileSync(path.join(attachmentDir, stored[0]))).toEqual(SAMPLES.png);
  });

  test('the file shows up in the conversation history', async () => {
    const { app } = setup();
    const chat = await startGuestChat(app);
    await upload(app, chat.id)
      .set('x-guest-token', chat.guestToken)
      .attach('file', SAMPLES.pdf, 'receipt.pdf');

    const history = await request(app)
      .get(`/api/support/conversations/${chat.id}`)
      .set('x-guest-token', chat.guestToken);

    const messages = history.body.data.conversation.messages;
    expect(messages).toHaveLength(2);
    expect(messages[1].body).toBeNull(); // a file without text
    expect(messages[1].attachments[0]).toMatchObject({
      fileName: 'receipt.pdf',
      mimeType: 'application/pdf',
    });
  });

  test('a signed-in customer sends a PDF in their own chat', async () => {
    const { app, bearerFor } = setup();
    const id = await startCustomerChat(app, bearerFor, 5);

    const res = await upload(app, id)
      .set('Authorization', bearerFor(ROLES.CUSTOMER, 5))
      .attach('file', SAMPLES.pdf, 'receipt.pdf');

    expect(res.status).toBe(201);
    expect(res.body.data.message).toMatchObject({ senderType: 'customer', senderId: 5 });
  });

  test('the support agent who claimed the chat sends a video', async () => {
    const { app, bearerFor } = setup();
    const id = await startCustomerChat(app, bearerFor, 5);
    await request(app)
      .patch(`/api/support/agent/conversations/${id}/claim`)
      .set('Authorization', bearerFor(ROLES.SUPPORT_AGENT, 20));

    const res = await upload(app, id)
      .set('Authorization', bearerFor(ROLES.SUPPORT_AGENT, 20))
      .attach('file', SAMPLES.mp4, 'how-to-pack.mp4');

    expect(res.status).toBe(201);
    expect(res.body.data.message).toMatchObject({ senderType: 'agent', senderId: 20 });
    expect(res.body.data.message.attachments[0].mimeType).toBe('video/mp4');
  });

  test('the type comes from the bytes, not from the name the browser sent', async () => {
    const { app } = setup();
    const chat = await startGuestChat(app);

    const res = await upload(app, chat.id)
      .set('x-guest-token', chat.guestToken)
      .attach('file', SAMPLES.jpeg, { filename: 'scan.pdf', contentType: 'application/pdf' });

    expect(res.status).toBe(201);
    expect(res.body.data.message.attachments[0].mimeType).toBe('image/jpeg');
  });

  test('a Turkish file name keeps its letters', async () => {
    const { app } = setup();
    const chat = await startGuestChat(app);

    const res = await upload(app, chat.id)
      .set('x-guest-token', chat.guestToken)
      .attach('file', SAMPLES.pdf, 'sipariş fişi.pdf');

    expect(res.body.data.message.attachments[0].fileName).toBe('sipariş fişi.pdf');
  });
});

describe('files that are refused', () => {
  test('a program renamed to .png gives 415 and nothing is saved', async () => {
    const { app, attachmentDir, supportAttachments } = setup();
    const chat = await startGuestChat(app);

    const res = await upload(app, chat.id)
      .set('x-guest-token', chat.guestToken)
      .attach('file', SAMPLES.exe, { filename: 'photo.png', contentType: 'image/png' });

    expect(res.status).toBe(415);
    expect(res.body).toEqual({
      error: 'Only PDF, JPEG/PNG/GIF/WebP images and MP4/WebM/MOV videos can be sent',
    });
    expect(filesIn(attachmentDir)).toEqual([]);
    expect(supportAttachments.attachments).toEqual([]);
  });

  test('a text file gives 415', async () => {
    const { app } = setup();
    const chat = await startGuestChat(app);

    const res = await upload(app, chat.id)
      .set('x-guest-token', chat.guestToken)
      .attach('file', Buffer.from('just some notes'), 'notes.txt');

    expect(res.status).toBe(415);
  });

  test('a file over 25 MB gives 413 and nothing is saved', async () => {
    const { app, attachmentDir } = setup();
    const chat = await startGuestChat(app);
    const big = Buffer.alloc(25 * 1024 * 1024 + 1);
    SAMPLES.png.copy(big);

    const res = await upload(app, chat.id)
      .set('x-guest-token', chat.guestToken)
      .attach('file', big, 'huge.png');

    expect(res.status).toBe(413);
    expect(res.body).toEqual({ error: 'The file is too large; the limit is 25 MB' });
    expect(filesIn(attachmentDir)).toEqual([]);
  });

  test('a file of exactly 25 MB is still accepted', async () => {
    const { app } = setup();
    const chat = await startGuestChat(app);
    const max = Buffer.alloc(25 * 1024 * 1024);
    SAMPLES.png.copy(max);

    const res = await upload(app, chat.id)
      .set('x-guest-token', chat.guestToken)
      .attach('file', max, 'max.png');

    expect(res.status).toBe(201);
    expect(res.body.data.message.attachments[0].sizeBytes).toBe(25 * 1024 * 1024);
  });

  test('an empty file gives 400', async () => {
    const { app } = setup();
    const chat = await startGuestChat(app);

    const res = await upload(app, chat.id)
      .set('x-guest-token', chat.guestToken)
      .attach('file', Buffer.alloc(0), 'empty.png');

    expect(res.status).toBe(400);
  });
});

describe('only the people of the chat may send', () => {
  test("another customer's chat gives 403 and nothing is saved", async () => {
    const { app, bearerFor, attachmentDir } = setup();
    const id = await startCustomerChat(app, bearerFor, 5);

    const res = await upload(app, id)
      .set('Authorization', bearerFor(ROLES.CUSTOMER, 9))
      .attach('file', SAMPLES.png, 'photo.png');

    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'You do not have access to this support conversation' });
    expect(filesIn(attachmentDir)).toEqual([]);
  });

  test("a guest with another chat's token gives 403", async () => {
    const { app } = setup();
    const mine = await startGuestChat(app);
    const other = await startGuestChat(app);

    const res = await upload(app, mine.id)
      .set('x-guest-token', other.guestToken)
      .attach('file', SAMPLES.png, 'photo.png');

    expect(res.status).toBe(403);
  });

  test('no token at all gives 403', async () => {
    const { app } = setup();
    const chat = await startGuestChat(app);

    const res = await upload(app, chat.id).attach('file', SAMPLES.png, 'photo.png');

    expect(res.status).toBe(403);
  });

  test('a support agent who did not claim the chat gives 403', async () => {
    const { app, bearerFor } = setup();
    const id = await startCustomerChat(app, bearerFor, 5);
    await request(app)
      .patch(`/api/support/agent/conversations/${id}/claim`)
      .set('Authorization', bearerFor(ROLES.SUPPORT_AGENT, 20));

    const res = await upload(app, id)
      .set('Authorization', bearerFor(ROLES.SUPPORT_AGENT, 21))
      .attach('file', SAMPLES.png, 'photo.png');

    expect(res.status).toBe(403);
    expect(res.body.error).toBe('This conversation is claimed by another support agent');
  });

  test('a closed chat gives 409', async () => {
    const { app } = setup();
    const chat = await startGuestChat(app);
    await request(app)
      .patch(`/api/support/conversations/${chat.id}/close`)
      .set('x-guest-token', chat.guestToken);

    const res = await upload(app, chat.id)
      .set('x-guest-token', chat.guestToken)
      .attach('file', SAMPLES.png, 'photo.png');

    expect(res.status).toBe(409);
  });

  test('a chat that does not exist gives 404', async () => {
    const { app, bearerFor } = setup();

    const res = await upload(app, 999)
      .set('Authorization', bearerFor(ROLES.CUSTOMER, 5))
      .attach('file', SAMPLES.png, 'photo.png');

    expect(res.status).toBe(404);
  });
});

describe('wrong requests', () => {
  test.each([['abc'], ['0'], ['-1']])('conversation id %s gives 400', async (id) => {
    const { app } = setup();

    const res = await upload(app, id).attach('file', SAMPLES.png, 'photo.png');

    expect(res.status).toBe(400);
  });

  test('JSON instead of a form gives 400', async () => {
    const { app } = setup();
    const chat = await startGuestChat(app);

    const res = await upload(app, chat.id)
      .set('x-guest-token', chat.guestToken)
      .send({ file: 'aGVsbG8=' });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Send the file as multipart/form-data in the form field "file"');
  });

  test('a form without a file gives 400', async () => {
    const { app } = setup();
    const chat = await startGuestChat(app);

    const res = await upload(app, chat.id)
      .set('x-guest-token', chat.guestToken)
      .field('message', 'only text');

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Choose a file to send (form field "file")');
  });

  test('two files at once give 400', async () => {
    const { app } = setup();
    const chat = await startGuestChat(app);

    const res = await upload(app, chat.id)
      .set('x-guest-token', chat.guestToken)
      .attach('file', SAMPLES.png, 'a.png')
      .attach('file', SAMPLES.png, 'b.png');

    expect(res.status).toBe(400);
  });

  test('a file in another form field gives 400', async () => {
    const { app } = setup();
    const chat = await startGuestChat(app);

    const res = await upload(app, chat.id)
      .set('x-guest-token', chat.guestToken)
      .attach('picture', SAMPLES.png, 'a.png');

    expect(res.status).toBe(400);
  });

  test('a message over 2000 characters gives 400', async () => {
    const { app } = setup();
    const chat = await startGuestChat(app);

    const res = await upload(app, chat.id)
      .set('x-guest-token', chat.guestToken)
      .field('message', 'x'.repeat(2001))
      .attach('file', SAMPLES.png, 'a.png');

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('message must be at most 2000 characters');
  });

  test('when the database fails, the file is removed from the disk again', async () => {
    const { app, attachmentDir, supportAttachments } = setup();
    const chat = await startGuestChat(app);
    supportAttachments.state.failNextSave = true;

    const res = await upload(app, chat.id)
      .set('x-guest-token', chat.guestToken)
      .attach('file', SAMPLES.png, 'a.png');

    expect(res.status).toBe(500);
    expect(filesIn(attachmentDir)).toEqual([]);
  });
});

describe('opening a file', () => {
  async function chatWithFile() {
    const ctx = setup();
    const chat = await startGuestChat(ctx.app);
    const res = await upload(ctx.app, chat.id)
      .set('x-guest-token', chat.guestToken)
      .attach('file', SAMPLES.png, 'corner.png');
    return { ...ctx, chat, attachment: res.body.data.message.attachments[0] };
  }

  test('the guest of the chat opens it in the browser', async () => {
    const { app, chat, attachment } = await chatWithFile();

    const res = await request(app)
      .get(attachment.url)
      .set('x-guest-token', chat.guestToken)
      .buffer(true)
      .parse(readBinary);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['content-disposition']).toBe('inline');
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body).toEqual(SAMPLES.png);
  });

  test('?download=1 saves it under its own name', async () => {
    const { app, chat, attachment } = await chatWithFile();

    const res = await request(app)
      .get(`${attachment.url}?download=1&guestToken=${chat.guestToken}`)
      .buffer(true)
      .parse(readBinary);

    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toBe('attachment; filename=corner.png');
  });

  test('a download keeps a Turkish file name (UTF-8 header)', async () => {
    const { app } = setup();
    const chat = await startGuestChat(app);
    const sent = await upload(app, chat.id)
      .set('x-guest-token', chat.guestToken)
      .attach('file', SAMPLES.pdf, 'sipariş.pdf');

    const res = await request(app)
      .get(`${sent.body.data.message.attachments[0].url}?download=1`)
      .set('x-guest-token', chat.guestToken)
      .buffer(true)
      .parse(readBinary);

    expect(res.headers['content-disposition']).toContain("filename*=UTF-8''sipari%C5%9F.pdf");
  });

  test('the support agent can open it', async () => {
    const { app, bearerFor, attachment } = await chatWithFile();

    const res = await request(app)
      .get(attachment.url)
      .set('Authorization', bearerFor(ROLES.SUPPORT_AGENT, 20))
      .buffer(true)
      .parse(readBinary);

    expect(res.status).toBe(200);
  });

  test('someone outside the chat gets 403', async () => {
    const { app, bearerFor, attachment } = await chatWithFile();

    const asCustomer = await request(app)
      .get(attachment.url)
      .set('Authorization', bearerFor(ROLES.CUSTOMER, 9));
    const asStranger = await request(app).get(attachment.url).set('x-guest-token', 'someone-else');

    expect(asCustomer.status).toBe(403);
    expect(asStranger.status).toBe(403);
  });

  test('an unknown attachment gives 404, a wrong id 400', async () => {
    const { app, chat } = await chatWithFile();

    const missing = await request(app)
      .get('/api/support/attachments/999')
      .set('x-guest-token', chat.guestToken);
    const wrong = await request(app).get('/api/support/attachments/abc');

    expect(missing.status).toBe(404);
    expect(wrong.status).toBe(400);
  });

  test('a file missing from the disk gives 404, not 500', async () => {
    const { app, chat, attachment, attachmentDir } = await chatWithFile();
    for (const name of filesIn(attachmentDir)) fs.rmSync(path.join(attachmentDir, name));

    const res = await request(app).get(attachment.url).set('x-guest-token', chat.guestToken);

    expect(res.status).toBe(404);
  });
});

describe('videos are sent in parts (Range), so they can be played and skipped', () => {
  async function chatWithVideo() {
    const ctx = setup();
    const chat = await startGuestChat(ctx.app);
    const res = await upload(ctx.app, chat.id)
      .set('x-guest-token', chat.guestToken)
      .attach('file', SAMPLES.mp4, 'unboxing.mp4');
    return { ...ctx, chat, attachment: res.body.data.message.attachments[0] };
  }

  test('one asked part gives 206 with only those bytes', async () => {
    const { app, chat, attachment } = await chatWithVideo();

    const res = await request(app)
      .get(attachment.url)
      .set('x-guest-token', chat.guestToken)
      .set('Range', 'bytes=4-11')
      .buffer(true)
      .parse(readBinary);

    expect(res.status).toBe(206);
    expect(res.headers['content-range']).toBe(`bytes 4-11/${SAMPLES.mp4.length}`);
    expect(res.headers['accept-ranges']).toBe('bytes');
    expect(res.headers['content-type']).toBe('video/mp4');
    expect(res.body).toEqual(SAMPLES.mp4.subarray(4, 12));
  });

  test('"from here to the end" gives the rest of the file', async () => {
    const { app, chat, attachment } = await chatWithVideo();

    const res = await request(app)
      .get(attachment.url)
      .set('x-guest-token', chat.guestToken)
      .set('Range', 'bytes=8-')
      .buffer(true)
      .parse(readBinary);

    expect(res.status).toBe(206);
    expect(res.body).toEqual(SAMPLES.mp4.subarray(8));
  });

  test('a part after the end of the file gives 416', async () => {
    const { app, chat, attachment } = await chatWithVideo();

    const res = await request(app)
      .get(attachment.url)
      .set('x-guest-token', chat.guestToken)
      .set('Range', `bytes=${SAMPLES.mp4.length + 10}-`);

    expect(res.status).toBe(416);
    expect(res.headers['content-range']).toBe(`bytes */${SAMPLES.mp4.length}`);
  });

  test('a Range from someone outside the chat still gives 403', async () => {
    const { app, attachment } = await chatWithVideo();

    const res = await request(app)
      .get(attachment.url)
      .set('x-guest-token', 'someone-else')
      .set('Range', 'bytes=0-3');

    expect(res.status).toBe(403);
  });
});

describe('files are stored encrypted (requirement 17)', () => {
  const KEY = Buffer.alloc(32, 7).toString('base64');
  const OTHER_KEY = Buffer.alloc(32, 9).toString('base64');
  let savedKey;

  beforeAll(() => {
    savedKey = process.env.DATA_ENCRYPTION_KEY;
    process.env.DATA_ENCRYPTION_KEY = KEY;
  });
  afterAll(() => {
    if (savedKey === undefined) delete process.env.DATA_ENCRYPTION_KEY;
    else process.env.DATA_ENCRYPTION_KEY = savedKey;
  });

  async function chatWithFile(file = SAMPLES.pdf, name = 'receipt.pdf') {
    const ctx = setup();
    const chat = await startGuestChat(ctx.app);
    const res = await upload(ctx.app, chat.id)
      .set('x-guest-token', chat.guestToken)
      .attach('file', file, name);
    const [stored] = filesIn(ctx.attachmentDir);
    return {
      ...ctx,
      chat,
      sent: res,
      attachment: res.body.data.message.attachments[0],
      storedPath: path.join(ctx.attachmentDir, stored),
    };
  }

  function open(app, chat, attachment) {
    return request(app)
      .get(attachment.url)
      .set('x-guest-token', chat.guestToken)
      .buffer(true)
      .parse(readBinary);
  }

  test('the file on the disk cannot be read without the key', async () => {
    const { sent, storedPath } = await chatWithFile();

    expect(sent.status).toBe(201);
    const onDisk = fs.readFileSync(storedPath);
    expect(onDisk.subarray(0, 8).toString('ascii')).toBe('PEKOENC1');
    expect(onDisk.includes(SAMPLES.pdf.subarray(0, 5))).toBe(false); // no "%PDF-" inside
    // The size shown to the users is the real file's size, not the encrypted one's.
    expect(sent.body.data.message.attachments[0].sizeBytes).toBe(SAMPLES.pdf.length);
  });

  test('the people of the chat get the plain file back', async () => {
    const { app, chat, attachment } = await chatWithFile(SAMPLES.png, 'corner.png');

    const res = await open(app, chat, attachment);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.body).toEqual(SAMPLES.png);
  });

  test('a download and a part of a video are decrypted too', async () => {
    const { app, chat, attachment } = await chatWithFile(SAMPLES.mp4, 'unboxing.mp4');

    const whole = await request(app)
      .get(`${attachment.url}?download=1`)
      .set('x-guest-token', chat.guestToken)
      .buffer(true)
      .parse(readBinary);
    const part = await request(app)
      .get(attachment.url)
      .set('x-guest-token', chat.guestToken)
      .set('Range', 'bytes=0-7')
      .buffer(true)
      .parse(readBinary);

    expect(whole.body).toEqual(SAMPLES.mp4);
    expect(whole.headers['content-disposition']).toBe('attachment; filename=unboxing.mp4');
    expect(part.status).toBe(206);
    expect(part.body).toEqual(SAMPLES.mp4.subarray(0, 8));
  });

  test('a file saved before encryption (plain on the disk) still opens', async () => {
    const { app, chat, attachment, storedPath } = await chatWithFile();
    fs.writeFileSync(storedPath, SAMPLES.pdf);

    const res = await open(app, chat, attachment);

    expect(res.status).toBe(200);
    expect(res.body).toEqual(SAMPLES.pdf);
  });

  test('a file encrypted with another key gives 500 and never broken bytes', async () => {
    const { app, chat, attachment, storedPath } = await chatWithFile();
    const { createDataCrypto } = require('../src/utils/dataCrypto');
    fs.writeFileSync(storedPath, createDataCrypto(OTHER_KEY).encryptFile(SAMPLES.pdf));

    const res = await request(app).get(attachment.url).set('x-guest-token', chat.guestToken);

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'The file of this attachment could not be opened' });
  });
});

describe('the other chat routes still work', () => {
  test('text messages are not affected by the file router', async () => {
    const { app } = setup();
    const chat = await startGuestChat(app);

    const res = await request(app)
      .post(`/api/support/conversations/${chat.id}/messages`)
      .set('x-guest-token', chat.guestToken)
      .send({ body: 'Thanks!' });

    expect(res.status).toBe(201);
  });
});
