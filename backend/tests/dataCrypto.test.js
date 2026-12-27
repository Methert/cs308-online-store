// Encryption of personal data at rest (requirement 17): tax IDs, home addresses and invoice PDFs.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const request = require('supertest');
const {
  createDataCrypto,
  encryptUserData,
  decryptUser,
  encryptOrderAddress,
  decryptOrderAddress,
  isEncryptedText,
  isEncryptedFile,
} = require('../src/utils/dataCrypto');
const { createUserRepository } = require('../src/repositories/user.repository');
const { createInvoiceRepository } = require('../src/repositories/invoice.repository');
const { encryptExistingData } = require('../scripts/encrypt-existing-data');
const { loadConfig } = require('../src/config/env');
const { createTestApp } = require('./helpers/testApp');
const { ROLES } = require('../src/constants/roles');

const KEY = crypto.randomBytes(32).toString('base64');
const OTHER_KEY = crypto.randomBytes(32).toString('base64');
const PDF = Buffer.from('%PDF-1.4 invoice for Ash, tax ID 12345678901');

let savedKey;
beforeEach(() => {
  savedKey = process.env.DATA_ENCRYPTION_KEY;
  process.env.DATA_ENCRYPTION_KEY = KEY;
});
afterEach(() => {
  if (savedKey === undefined) delete process.env.DATA_ENCRYPTION_KEY;
  else process.env.DATA_ENCRYPTION_KEY = savedKey;
});

describe('dataCrypto text values', () => {
  const dc = createDataCrypto(KEY);

  test('a value is stored unreadable and reads back the same', () => {
    const stored = dc.encryptText('12345678901', 'users.tax_id');
    expect(isEncryptedText(stored)).toBe(true);
    expect(stored).not.toContain('12345678901');
    expect(dc.decryptText(stored, 'users.tax_id')).toBe('12345678901');
  });

  test('the same value gives a different ciphertext each time (random IV)', () => {
    const a = dc.encryptText('Tuzla, Istanbul', 'users.home_address');
    const b = dc.encryptText('Tuzla, Istanbul', 'users.home_address');
    expect(a).not.toBe(b);
  });

  test('a value copied to another column does not decrypt', () => {
    const taxId = dc.encryptText('12345678901', 'users.tax_id');
    expect(dc.decryptText(taxId, 'users.home_address')).toBeNull();
  });

  test('a changed value, or the wrong key, reads as null and never as the ciphertext', () => {
    const stored = dc.encryptText('12345678901', 'users.tax_id');
    const parts = stored.split(':');
    const data = Buffer.from(parts[4], 'base64');
    data[0] ^= 1;
    parts[4] = data.toString('base64');
    expect(dc.decryptText(parts.join(':'), 'users.tax_id')).toBeNull();
    expect(createDataCrypto(OTHER_KEY).decryptText(stored, 'users.tax_id')).toBeNull();
    expect(createDataCrypto('').decryptText(stored, 'users.tax_id')).toBeNull();
  });

  test('plain values written before encryption are still read', () => {
    expect(dc.decryptText('Kadikoy, Istanbul', 'users.home_address')).toBe('Kadikoy, Istanbul');
  });

  test('null stays null and an encrypted value is not encrypted twice', () => {
    expect(dc.encryptText(null, 'users.tax_id')).toBeNull();
    const once = dc.encryptText('x', 'users.tax_id');
    expect(dc.encryptText(once, 'users.tax_id')).toBe(once);
  });

  test('without a key nothing is encrypted (local development)', () => {
    const off = createDataCrypto('');
    expect(off.enabled).toBe(false);
    expect(off.encryptText('12345678901', 'users.tax_id')).toBe('12345678901');
  });

  test('a key that is not 32 bytes is refused', () => {
    expect(() => createDataCrypto('c2hvcnQ=')).toThrow(/32 random bytes/);
  });
});

describe('dataCrypto files', () => {
  const dc = createDataCrypto(KEY);

  test('an invoice PDF is stored unreadable and reads back the same', () => {
    const stored = dc.encryptFile(PDF);
    expect(isEncryptedFile(stored)).toBe(true);
    expect(stored.includes(Buffer.from('%PDF'))).toBe(false);
    expect(stored.includes(Buffer.from('12345678901'))).toBe(false);
    expect(dc.decryptFile(stored).equals(PDF)).toBe(true);
  });

  test('a plain PDF is served as it is; an encrypted one with the wrong key throws', () => {
    expect(dc.decryptFile(PDF).equals(PDF)).toBe(true);
    const stored = dc.encryptFile(PDF);
    expect(() => createDataCrypto(OTHER_KEY).decryptFile(stored)).toThrow();
    expect(() => createDataCrypto('').decryptFile(stored)).toThrow(/DATA_ENCRYPTION_KEY/);
  });
});

// A fake prisma.user that keeps exactly what the repository writes, like the real table would.
function fakeUserTable() {
  const rows = new Map();
  let nextId = 1;
  return {
    rows,
    user: {
      async findUnique({ where }) {
        if (where.id !== undefined) return rows.get(where.id) ?? null;
        return [...rows.values()].find((row) => row.email === where.email) ?? null;
      },
      async create({ data }) {
        const row = { id: nextId++, ...data };
        rows.set(row.id, row);
        return row;
      },
      async update({ where, data }) {
        // Like Prisma: a field set to undefined is left as it is.
        const changes = Object.fromEntries(
          Object.entries(data).filter(([, value]) => value !== undefined),
        );
        const row = { ...rows.get(where.id), ...changes };
        rows.set(where.id, row);
        return row;
      },
      async findMany() {
        return [...rows.values()];
      },
    },
  };
}

describe('users table: tax ID and home address (requirement 17)', () => {
  const customer = {
    name: 'Ash',
    email: 'ash@pallet.test',
    passwordHash: 'hash',
    role: 'customer',
    taxId: '12345678901',
    homeAddress: 'Route 1, Pallet Town',
  };

  test('the columns in the database cannot be read, the API gets plain text', async () => {
    const db = fakeUserTable();
    const repo = createUserRepository(db);

    const created = await repo.create(customer);
    const row = db.rows.get(created.id);

    expect(isEncryptedText(row.taxId)).toBe(true);
    expect(isEncryptedText(row.homeAddress)).toBe(true);
    expect(JSON.stringify(row)).not.toContain('12345678901');
    expect(JSON.stringify(row)).not.toContain('Pallet Town');
    expect(row.email).toBe('ash@pallet.test'); // only these two columns are encrypted

    expect(created).toMatchObject({ taxId: '12345678901', homeAddress: 'Route 1, Pallet Town' });
    expect(await repo.findById(created.id)).toMatchObject({ taxId: '12345678901' });
    expect(await repo.findByEmail('ash@pallet.test')).toMatchObject({
      homeAddress: 'Route 1, Pallet Town',
    });
  });

  test('a profile update stores the new address encrypted too', async () => {
    const db = fakeUserTable();
    const repo = createUserRepository(db);
    const { id } = await repo.create(customer);

    const updated = await repo.update(id, { homeAddress: 'Cerulean City' });

    expect(updated.homeAddress).toBe('Cerulean City');
    expect(isEncryptedText(db.rows.get(id).homeAddress)).toBe(true);
    expect(db.rows.get(id).homeAddress).not.toContain('Cerulean');
  });

  test('registering and reading the profile through the API returns plain text', async () => {
    const db = fakeUserTable();
    const { app } = createTestApp({ userRepository: createUserRepository(db) });

    const res = await request(app).post('/api/auth/register').send({
      name: 'Ash',
      email: 'ash@pallet.test',
      password: 'Pikachu123',
      taxId: '12345678901',
      homeAddress: 'Route 1, Pallet Town',
    });

    expect(res.status).toBe(201);
    expect(res.body.data.user).toMatchObject({
      taxId: '12345678901',
      homeAddress: 'Route 1, Pallet Town',
    });
    const me = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${res.body.data.token}`);
    expect(me.body.data.user.taxId).toBe('12345678901');
    expect(JSON.stringify([...db.rows.values()])).not.toContain('12345678901');
  });

  test('encryptUserData and decryptUser leave other fields alone', () => {
    const stored = encryptUserData({ name: 'Ash', taxId: '1' });
    expect(stored.name).toBe('Ash');
    expect(decryptUser(stored)).toEqual({ name: 'Ash', taxId: '1' });
    expect(decryptUser({ id: 1, name: 'Ash' })).toEqual({ id: 1, name: 'Ash' });
  });
});

describe('invoices: the tax ID is shown in plain text to whoever may see the invoice', () => {
  test('the invoice repository decrypts the customer of each invoice', async () => {
    const stored = encryptUserData({ taxId: '12345678901' });
    const invoice = {
      id: 1,
      order: { id: 5, user: { id: 7, name: 'Ash', email: 'a@b.test', taxId: stored.taxId } },
    };
    const prisma = {
      invoice: { findUnique: async () => invoice, findMany: async () => [invoice] },
    };
    const repo = createInvoiceRepository(prisma);

    expect((await repo.findById(1)).order.user.taxId).toBe('12345678901');
    expect((await repo.listForCustomer(7))[0].order.user.taxId).toBe('12345678901');
  });
});

describe('invoice PDFs on disk (requirement 17)', () => {
  let invoiceDir;
  beforeEach(() => {
    invoiceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'enc-invoices-'));
  });
  afterEach(() => fs.rmSync(invoiceDir, { recursive: true, force: true }));

  test('an encrypted PDF is sent to a manager as the plain PDF', async () => {
    const { app, invoices, bearerFor } = createTestApp({ invoiceDir });
    const invoice = invoices.addInvoice({ createdAt: new Date('2026-12-01T12:00:00Z') });
    const file = path.join(invoiceDir, 'INV-TEST-000001.pdf');
    fs.writeFileSync(file, createDataCrypto(KEY).encryptFile(PDF));

    const res = await request(app)
      .get(`/api/invoices/${invoice.id}/pdf`)
      .set('Authorization', bearerFor(ROLES.SALES_MANAGER))
      .buffer(true)
      .parse((r, done) => {
        const chunks = [];
        r.on('data', (c) => chunks.push(c));
        r.on('end', () => done(null, Buffer.concat(chunks)));
      });

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.body.equals(PDF)).toBe(true);
    expect(fs.readFileSync(file).includes(Buffer.from('%PDF'))).toBe(false);
  });

  test('a PDF encrypted with another key is not sent', async () => {
    const { app, invoices, bearerFor } = createTestApp({ invoiceDir });
    const invoice = invoices.addInvoice({ createdAt: new Date('2026-12-01T12:00:00Z') });
    fs.writeFileSync(
      path.join(invoiceDir, 'INV-TEST-000001.pdf'),
      createDataCrypto(OTHER_KEY).encryptFile(PDF),
    );

    const res = await request(app)
      .get(`/api/invoices/${invoice.id}/pdf`)
      .set('Authorization', bearerFor(ROLES.SALES_MANAGER));

    expect(res.status).toBe(500);
    expect(res.body.error).toBe('The PDF of this invoice could not be opened');
  });

  test('a new invoice PDF is written encrypted', async () => {
    const { writeInvoicePdf } = require('../src/services/invoice.service');
    const dc = createDataCrypto(KEY);
    const written = [];
    const spy = jest
      .spyOn(fs, 'writeFileSync')
      .mockImplementation((file, data) => written.push({ file, data }));
    jest.spyOn(fs, 'mkdirSync').mockImplementation(() => undefined);
    try {
      const order = {
        id: 1,
        createdAt: new Date('2026-12-01T12:00:00Z'),
        deliveryAddress: 'Pallet Town',
        totalPrice: 10,
        items: [{ quantity: 1, unitPrice: 10, product: { name: 'Pikachu' } }],
      };
      const { pdfBuffer } = await writeInvoicePdf(order, 'INV-TEST-000009', { dataCrypto: dc });

      expect(pdfBuffer.subarray(0, 4).toString()).toBe('%PDF'); // the email gets the plain PDF
      expect(written).toHaveLength(1);
      expect(isEncryptedFile(written[0].data)).toBe(true);
      expect(dc.decryptFile(written[0].data).equals(pdfBuffer)).toBe(true);
    } finally {
      spy.mockRestore();
      jest.restoreAllMocks();
    }
  });
});

describe('npm run db:encrypt (data stored before encryption)', () => {
  let invoiceDir;
  beforeEach(() => {
    invoiceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'enc-existing-'));
  });
  afterEach(() => fs.rmSync(invoiceDir, { recursive: true, force: true }));

  const ORDERED_AT = new Date('2026-12-01T12:00:00Z');

  function oldData() {
    const db = fakeUserTable();
    const orders = [
      { id: 1, deliveryAddress: 'Tuzla', updatedAt: ORDERED_AT },
      { id: 2, deliveryAddress: encryptOrderAddress('Kadikoy'), updatedAt: ORDERED_AT },
    ];
    db.orders = orders;
    db.order = {
      findMany: async () => orders.map((order) => ({ ...order })),
      update: async ({ where, data }) =>
        Object.assign(
          orders.find((order) => order.id === where.id),
          { updatedAt: new Date() }, // like @updatedAt in the schema
          data,
        ),
    };
    db.rows.set(1, { id: 1, taxId: '12345678901', homeAddress: 'Tuzla' });
    db.rows.set(2, { id: 2, taxId: null, homeAddress: 'Kadikoy' });
    db.rows.set(3, encryptUserData({ id: 3, taxId: '98765432109', homeAddress: null }));
    fs.writeFileSync(path.join(invoiceDir, 'INV-1.pdf'), PDF);
    fs.writeFileSync(path.join(invoiceDir, 'INV-2.pdf'), createDataCrypto(KEY).encryptFile(PDF));
    return db;
  }

  test('without --apply it only counts', async () => {
    const db = oldData();
    const dataCrypto = createDataCrypto(KEY);

    const result = await encryptExistingData(db, { apply: false, invoiceDir, dataCrypto });

    expect(result).toEqual({ users: 2, orders: 1, pdfs: 1 });
    expect(db.orders[0].deliveryAddress).toBe('Tuzla');
    expect(db.rows.get(1).taxId).toBe('12345678901');
  });

  test('--apply encrypts the plain values and files and skips the encrypted ones', async () => {
    const db = oldData();
    const dataCrypto = createDataCrypto(KEY);
    const before3 = db.rows.get(3).taxId;
    const beforeOrder2 = db.orders[1].deliveryAddress;

    await encryptExistingData(db, { apply: true, invoiceDir, dataCrypto });

    expect(isEncryptedText(db.rows.get(1).taxId)).toBe(true);
    expect(isEncryptedText(db.rows.get(1).homeAddress)).toBe(true);
    expect(db.rows.get(2).taxId).toBeNull();
    expect(decryptUser(db.rows.get(2)).homeAddress).toBe('Kadikoy');
    expect(db.rows.get(3).taxId).toBe(before3);
    expect(isEncryptedText(db.orders[0].deliveryAddress)).toBe(true);
    expect(decryptOrderAddress(db.orders[0].deliveryAddress)).toBe('Tuzla');
    expect(db.orders[0].updatedAt).toEqual(ORDERED_AT);
    expect(db.orders[1].deliveryAddress).toBe(beforeOrder2);
    for (const name of ['INV-1.pdf', 'INV-2.pdf']) {
      const stored = fs.readFileSync(path.join(invoiceDir, name));
      expect(dataCrypto.decryptFile(stored).equals(PDF)).toBe(true);
    }
    const again = await encryptExistingData(db, { apply: false, invoiceDir, dataCrypto });
    expect(again).toEqual({ users: 0, orders: 0, pdfs: 0 });
  });
});

describe('DATA_ENCRYPTION_KEY setting', () => {
  const base = {
    DATABASE_URL: 'postgresql://localhost/db',
    JWT_SECRET: 'x'.repeat(32),
    CARD_HMAC_SECRET: 'y'.repeat(32),
  };

  test('is optional in development and required in production', () => {
    expect(loadConfig({ ...base }).dataEncryption).toBe(false);
    expect(() => loadConfig({ ...base, NODE_ENV: 'production' })).toThrow(/DATA_ENCRYPTION_KEY/);
    expect(loadConfig({ ...base, NODE_ENV: 'production', DATA_ENCRYPTION_KEY: KEY })).toMatchObject(
      { dataEncryption: true },
    );
  });

  test('a key of the wrong length stops the server at startup', () => {
    expect(() => loadConfig({ ...base, DATA_ENCRYPTION_KEY: 'too-short' })).toThrow(
      /32 random bytes/,
    );
  });
});
