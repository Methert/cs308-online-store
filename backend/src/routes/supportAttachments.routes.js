// File uploads in the support chat (requirement 13). Mounted on /api/support next to Can's chat
// router; it only answers the two URLs below, every other /api/support request passes through.
//
//   POST /api/support/conversations/:id/attachments   send a file (multipart/form-data)
//        form fields: file (required), message (optional text shown with the file)
//   GET  /api/support/attachments/:id                  open the file (?download=1 saves it)
//
// Signed-in users send their token (Authorization: Bearer ...). Guests send the token of their
// chat in the "x-guest-token" header (or ?guestToken=), the same one the text messages use.
const express = require('express');
const multer = require('multer');
const { z } = require('zod');
const { AppError } = require('../utils/AppError');
const { parseId } = require('../validators/common');
const { MAX_ATTACHMENT_BYTES } = require('../services/supportAttachment.service');

// Room for the form's other parts (field names, the optional message, boundaries).
const MAX_REQUEST_BYTES = MAX_ATTACHMENT_BYTES + 64 * 1024;

const captionSchema = z
  .string({ error: 'message must be text' })
  .trim()
  .max(2000, 'message must be at most 2000 characters')
  .optional()
  .transform((value) => (value ? value : null));

// The file is kept in memory (at most 25 MB) until its type is checked, so a refused file never
// touches the disk.
const upload = multer({
  storage: multer.memoryStorage(),
  defParamCharset: 'utf8', // file names like "sipariş.pdf" keep their letters
  limits: { fileSize: MAX_ATTACHMENT_BYTES, files: 1, fields: 5, fieldSize: 10 * 1024 },
}).single('file');

const MULTER_MESSAGES = {
  LIMIT_FILE_COUNT: 'Send one file at a time',
  LIMIT_UNEXPECTED_FILE: 'Send the file in the form field "file", one file at a time',
  LIMIT_FIELD_COUNT: 'Too many form fields',
  LIMIT_FIELD_VALUE: 'A form field is too long',
  LIMIT_FIELD_KEY: 'A form field name is too long',
  LIMIT_PART_COUNT: 'Too many form parts',
};

// Runs multer and turns its errors into the API's normal { error } answers.
function readUploadedFile(req, res, next) {
  upload(req, res, (err) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return next(new AppError(413, 'The file is too large; the limit is 25 MB'));
      }
      return next(new AppError(400, MULTER_MESSAGES[err.code] ?? 'The upload could not be read'));
    }
    // A broken multipart body (for example the upload stopped half way).
    return next(new AppError(400, 'The upload could not be read'));
  });
}

function createSupportAttachmentRouter({ supportAttachmentService, optionalAuthenticate }) {
  const router = express.Router();

  // Like Can's chat routes, but only the header and the query string: the form body is read
  // after the access check.
  function readGuestToken(req) {
    return req.get('x-guest-token') || req.query.guestToken || null;
  }

  router.post(
    '/conversations/:id/attachments',
    optionalAuthenticate,
    async (req, res, next) => {
      // Check everything that does not need the file first, so a wrong request is answered
      // before up to 25 MB are read.
      req.conversationId = parseId(req.params.id, 'Conversation id');
      if (!req.is('multipart/form-data')) {
        throw new AppError(400, 'Send the file as multipart/form-data in the form field "file"');
      }
      if (Number(req.get('content-length')) > MAX_REQUEST_BYTES) {
        throw new AppError(413, 'The file is too large; the limit is 25 MB');
      }
      await supportAttachmentService.checkCanSend({
        conversationId: req.conversationId,
        user: req.user ?? null,
        guestToken: readGuestToken(req),
      });
      next();
    },
    readUploadedFile,
    async (req, res) => {
      const parsed = captionSchema.safeParse(req.body?.message);
      if (!parsed.success) {
        throw new AppError(400, parsed.error.issues[0].message);
      }
      const message = await supportAttachmentService.sendAttachment({
        conversationId: req.conversationId,
        user: req.user ?? null,
        guestToken: readGuestToken(req),
        file: req.file,
        caption: parsed.data,
      });
      res.status(201).json({ data: { message } });
    },
  );

  router.get('/attachments/:id', optionalAuthenticate, async (req, res) => {
    const attachmentId = parseId(req.params.id, 'Attachment id');
    const { filePath, fileName, mimeType } = await supportAttachmentService.getAttachmentFile({
      attachmentId,
      user: req.user ?? null,
      guestToken: readGuestToken(req),
    });
    // Private chat files: browsers and proxies must not keep a copy.
    res.set('Cache-Control', 'private, no-store');
    if (req.query.download === '1') {
      res.download(filePath, fileName);
      return;
    }
    res.type(mimeType);
    res.set('Content-Disposition', 'inline');
    res.sendFile(filePath);
  });

  return router;
}

module.exports = { createSupportAttachmentRouter };
