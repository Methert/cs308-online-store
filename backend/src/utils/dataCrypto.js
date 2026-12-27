// Encryption of personal data at rest (requirement 17).
//
// What is encrypted:
//   - users.tax_id, users.home_address and orders.delivery_address: stored as
//     "enc:v1:<iv>:<tag>:<ciphertext>" (base64)
//   - invoice PDFs on disk (public/invoices): stored as "PEKOENC1" + iv + tag + ciphertext
// Passwords are bcrypt hashes and card numbers are HMACs already; those cannot be read back.
//
// AES-256-GCM with a random 12-byte IV per value. GCM also checks that nobody changed the stored
// value. The field name is used as "additional data", so a tax ID cannot be copied into the
// address column and still decrypt.
//
// The key is DATA_ENCRYPTION_KEY in .env: 32 random bytes in base64, never in git. Everyone who
// uses the same database needs the same key. Without a key:
//   - new values are stored as plain text (local development only; production refuses to start);
//   - encrypted values read back as null and encrypted PDFs cannot be opened.
// Plain text values (rows written before encryption) are read as they are, so old data keeps
// working until `npm run db:encrypt` encrypts it.
const crypto = require('crypto');

const TEXT_PREFIX = 'enc:v1:';
const FILE_MAGIC = Buffer.from('PEKOENC1', 'ascii');
const IV_BYTES = 12;
const TAG_BYTES = 16;

function parseKey(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const key = Buffer.from(String(raw).trim(), 'base64');
  if (key.length !== 32) {
    throw new Error('DATA_ENCRYPTION_KEY must be 32 random bytes in base64 (44 characters)');
  }
  return key;
}

function isEncryptedText(value) {
  return typeof value === 'string' && value.startsWith(TEXT_PREFIX);
}

function isEncryptedFile(buffer) {
  return (
    Buffer.isBuffer(buffer) &&
    buffer.length >= FILE_MAGIC.length + IV_BYTES + TAG_BYTES &&
    buffer.subarray(0, FILE_MAGIC.length).equals(FILE_MAGIC)
  );
}

function createDataCrypto(rawKey) {
  const key = parseKey(rawKey);

  function encryptText(value, field) {
    if (value === undefined || value === null) return value;
    if (!key || isEncryptedText(value)) return value;
    const iv = crypto.randomBytes(IV_BYTES);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(field, 'utf8'));
    const encrypted = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
    const parts = [iv, cipher.getAuthTag(), encrypted].map((part) => part.toString('base64'));
    return `${TEXT_PREFIX}${parts.join(':')}`;
  }

  // Never returns the ciphertext: a value that cannot be decrypted (no key, wrong key, changed
  // data) reads as null.
  function decryptText(value, field) {
    if (value === undefined || value === null) return null;
    if (!isEncryptedText(value)) return value;
    if (!key) return null;
    try {
      const [iv, tag, data] = value
        .slice(TEXT_PREFIX.length)
        .split(':')
        .map((part) => Buffer.from(part, 'base64'));
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAAD(Buffer.from(field, 'utf8'));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
    } catch {
      return null;
    }
  }

  function encryptFile(buffer) {
    if (!key || isEncryptedFile(buffer)) return buffer;
    const iv = crypto.randomBytes(IV_BYTES);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(FILE_MAGIC);
    const encrypted = Buffer.concat([cipher.update(buffer), cipher.final()]);
    return Buffer.concat([FILE_MAGIC, iv, cipher.getAuthTag(), encrypted]);
  }

  // Throws when an encrypted file cannot be opened, so a broken PDF is never sent.
  function decryptFile(buffer) {
    if (!isEncryptedFile(buffer)) return buffer;
    if (!key) throw new Error('This file is encrypted and DATA_ENCRYPTION_KEY is not set');
    const start = FILE_MAGIC.length;
    const iv = buffer.subarray(start, start + IV_BYTES);
    const tag = buffer.subarray(start + IV_BYTES, start + IV_BYTES + TAG_BYTES);
    const data = buffer.subarray(start + IV_BYTES + TAG_BYTES);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(FILE_MAGIC);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]);
  }

  return { enabled: Boolean(key), encryptText, decryptText, encryptFile, decryptFile };
}

// One shared instance for the key in process.env, made again only if the key changes (tests).
let cached = null;
function getDataCrypto(env = process.env) {
  const raw = env.DATA_ENCRYPTION_KEY ?? '';
  if (!cached || cached.raw !== raw) cached = { raw, crypto: createDataCrypto(raw) };
  return cached.crypto;
}

// The encrypted columns of the users table, as Prisma field names.
const USER_FIELDS = { taxId: 'users.tax_id', homeAddress: 'users.home_address' };

// Encrypts taxId and homeAddress in data written to the users table; other fields are kept.
function encryptUserData(data, dataCrypto = getDataCrypto()) {
  if (!data) return data;
  const result = { ...data };
  for (const [name, field] of Object.entries(USER_FIELDS)) {
    if (result[name] !== undefined) result[name] = dataCrypto.encryptText(result[name], field);
  }
  return result;
}

// Decrypts taxId and homeAddress of a user read from the database (only the fields it has).
function decryptUser(user, dataCrypto = getDataCrypto()) {
  if (!user) return user;
  const result = { ...user };
  for (const [name, field] of Object.entries(USER_FIELDS)) {
    if (name in result) result[name] = dataCrypto.decryptText(result[name], field);
  }
  return result;
}

// The delivery address of an order is the customer's address too, so it is encrypted the same way.
const ORDER_ADDRESS_FIELD = 'orders.delivery_address';

function encryptOrderAddress(address, dataCrypto = getDataCrypto()) {
  return dataCrypto.encryptText(address, ORDER_ADDRESS_FIELD);
}

function decryptOrderAddress(address, dataCrypto = getDataCrypto()) {
  return dataCrypto.decryptText(address, ORDER_ADDRESS_FIELD);
}

// Decrypts the delivery address of an order read from the database (only if it was selected).
function decryptOrder(order, dataCrypto = getDataCrypto()) {
  if (!order || !('deliveryAddress' in order)) return order;
  return { ...order, deliveryAddress: decryptOrderAddress(order.deliveryAddress, dataCrypto) };
}

module.exports = {
  createDataCrypto,
  getDataCrypto,
  encryptUserData,
  decryptUser,
  encryptOrderAddress,
  decryptOrderAddress,
  decryptOrder,
  isEncryptedText,
  isEncryptedFile,
  parseKey,
  USER_FIELDS,
};
