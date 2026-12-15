// The ONLY place that talks to the users table.
// Services use this object instead of the database directly. That way tests can pass a fake
// in-memory repository instead of a real database
// (see tests/helpers/inMemoryUserRepository.js).
//
// Tax ID and home address are encrypted here on the way in and decrypted on the way out
// (requirement 17, utils/dataCrypto.js), so the services only ever see plain text.
const { AppError } = require('../utils/AppError');
const { encryptUserData, decryptUser } = require('../utils/dataCrypto');

// Prisma error code for "a unique field already exists"
const UNIQUE_CONSTRAINT_FAILED = 'P2002';

function createUserRepository(prisma) {
  return {
    async findByEmail(email) {
      return decryptUser(await prisma.user.findUnique({ where: { email } }));
    },

    async findById(id) {
      return decryptUser(await prisma.user.findUnique({ where: { id } }));
    },

    async create(data) {
      try {
        return decryptUser(await prisma.user.create({ data: encryptUserData(data) }));
      } catch (err) {
        // If two people register with the same email at the same moment, the check in the
        // service can pass for both; the UNIQUE constraint in the database stops the second
        // one here (concurrency).
        if (err && err.code === UNIQUE_CONSTRAINT_FAILED) {
          throw new AppError(409, 'Email is already registered');
        }
        throw err;
      }
    },

    // Profile update. The UNIQUE index on email also covers two users taking the same new
    // email at the same moment.
    async update(id, data) {
      try {
        return decryptUser(
          await prisma.user.update({ where: { id }, data: encryptUserData(data) }),
        );
      } catch (err) {
        if (err && err.code === UNIQUE_CONSTRAINT_FAILED) {
          throw new AppError(409, 'Email is already registered');
        }
        if (err && err.code === 'P2025') {
          throw new AppError(401, 'User no longer exists');
        }
        throw err;
      }
    },
  };
}

module.exports = { createUserRepository };
