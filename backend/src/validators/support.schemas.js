const { z } = require('zod');
const { AppError } = require('../utils/AppError');

const startConversationSchema = z.object({
  guestToken: z.string().trim().min(6).max(128).optional(),
  guestName: z.string().trim().min(1).max(80).optional(),
  message: z.string().trim().min(1).max(2000).optional(),
});

const sendMessageSchema = z.object({
  guestToken: z.string().trim().min(6).max(128).optional(),
  body: z.string().trim().min(1).max(2000),
});

function parseId(raw, label = 'Id') {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) {
    throw new AppError(400, `${label} must be a positive integer`);
  }
  return id;
}

module.exports = {
  startConversationSchema,
  sendMessageSchema,
  parseId,
};