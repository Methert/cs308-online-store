// Files in the support chat (requirement 13): a customer, a guest or the support agent sends a
// PDF, an image or a video in a conversation, and both sides can open it later.
//
// Who may send or open a file is decided exactly like for text messages, by Can's
// supportService.getConversation (the conversation's customer, the guest with the right token,
// or a support agent). The file itself is kept on the server's disk (ATTACHMENT_DIR), outside
// public/, so nobody can open it without passing these checks.
//
// Customers send receipts, invoices and photos here, so the file on disk is encrypted like the
// invoice PDFs (requirement 17, utils/dataCrypto.js, key DATA_ENCRYPTION_KEY). Files saved before
// encryption, or without a key in local development, are plain and are still read as they are.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { AppError } = require('../utils/AppError');
const { ROLES } = require('../constants/roles');
const { detectFileType } = require('../utils/fileType');
const { getDataCrypto } = require('../utils/dataCrypto');

// 25 MB, the same limit as the database rule support_attachments_size_bytes_check.
const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
const ATTACHMENT_DIR = path.join(__dirname, '..', '..', 'storage', 'support-attachments');
const ALLOWED_TYPES_TEXT = 'PDF, JPEG/PNG/GIF/WebP images and MP4/WebM/MOV videos';

// What the frontend gets for a file: no disk path, but the URL to open it with.
function toAttachmentView(attachment) {
  return {
    id: attachment.id,
    fileName: attachment.fileName,
    mimeType: attachment.mimeType,
    sizeBytes: attachment.sizeBytes,
    url: `/api/support/attachments/${attachment.id}`,
    createdAt: attachment.createdAt,
  };
}

// A message with its files as toAttachmentView. A message read without its files (the queue's
// last-message preview) is left as it is.
function toMessageView(message) {
  if (!message || !Array.isArray(message.attachments)) return message;
  return { ...message, attachments: message.attachments.map(toAttachmentView) };
}

// A conversation as the API sends it (issue #96): every message's files get their url and lose
// the disk path, like the upload answer. The guest's secret token is left out too: the guest
// gets it once, next to the conversation, when the chat starts.
function toConversationView(conversation) {
  if (!conversation) return conversation;
  const { guestToken: _secret, ...view } = conversation;
  if (Array.isArray(view.messages)) view.messages = view.messages.map(toMessageView);
  return view;
}

// "../../secret.txt" -> "secret.txt"; control characters and quotes are removed so the name is
// safe to show and to put in a download header. Both / and \ count as folder separators, so a
// Windows path is cut the same way on every server. The removed characters include every
// character the database rule support_attachments_file_name_check refuses ([:cntrl:], also
// U+0080-U+009F and the line/paragraph separators), so a strange name never becomes a 500.
function cleanFileName(originalName, extension) {
  const name = String(originalName ?? '')
    .split(/[\\/]/)
    .pop()
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029"\\/<>:|?*]/g, '')
    .trim()
    .slice(0, 200);
  return name || `attachment${extension}`;
}

function createSupportAttachmentService({
  supportService,
  supportAttachmentRepository,
  supportHub,
  attachmentDir = ATTACHMENT_DIR,
  dataCrypto = getDataCrypto(),
}) {
  // Throws 404 / 403 / 409 when this user may not send a file in this conversation.
  // Called before the upload is read (so a stranger cannot make the server read 25 MB) and again
  // just before saving (the chat may have been closed in the meantime).
  async function checkCanSend({ conversationId, user, guestToken }) {
    const { conversation } = await supportService.getConversation({
      conversationId,
      user,
      guestToken,
    });
    if (conversation.status === 'closed') {
      throw new AppError(409, 'This conversation is closed');
    }
    const isAgent = user?.role === ROLES.SUPPORT_AGENT;
    if (isAgent && conversation.agentId && conversation.agentId !== user.id) {
      throw new AppError(403, 'This conversation is claimed by another support agent');
    }
    return { conversation, senderType: isAgent ? 'agent' : 'customer' };
  }

  async function sendAttachment({ conversationId, user, guestToken, file, caption }) {
    if (!file) {
      throw new AppError(400, 'Choose a file to send (form field "file")');
    }
    if (file.size === 0) {
      throw new AppError(400, 'The file is empty');
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      throw new AppError(413, 'The file is too large; the limit is 25 MB');
    }
    // The real type comes from the file's bytes, not from its name or the browser's word.
    const type = detectFileType(file.buffer);
    if (!type) {
      throw new AppError(415, `Only ${ALLOWED_TYPES_TEXT} can be sent`);
    }

    const { senderType } = await checkCanSend({ conversationId, user, guestToken });

    // A random name on disk, so two files called "photo.jpg" never overwrite each other and the
    // customer's file name never becomes part of a path.
    const storedName = `${crypto.randomUUID()}${type.extension}`;
    const filePath = path.join(attachmentDir, storedName);
    await fs.promises.mkdir(attachmentDir, { recursive: true });
    await fs.promises.writeFile(filePath, dataCrypto.encryptFile(file.buffer), { flag: 'wx' });

    let message;
    try {
      message = await supportAttachmentRepository.createMessageWithAttachment({
        conversationId,
        senderType,
        senderId: user?.id ?? null,
        body: caption ?? null,
        attachment: {
          fileName: cleanFileName(file.originalname, type.extension),
          mimeType: type.mimeType,
          sizeBytes: file.size,
          storagePath: storedName,
        },
      });
    } catch (err) {
      // No row points to the file, so do not leave it on the disk.
      await fs.promises.rm(filePath, { force: true });
      throw err;
    }

    const view = toMessageView(message);
    // The other side sees the file at once, like a text message (live chat).
    supportHub.publishConversationEvent(conversationId, 'message', view);
    supportHub.publishQueueEvent('queue_updated', { conversationId });
    return view;
  }

  // The file of one attachment, for the people of its conversation only. content is always the
  // plain file, whether it is stored encrypted or not.
  async function getAttachmentFile({ attachmentId, user, guestToken }) {
    const attachment = await supportAttachmentRepository.findAttachment(attachmentId);
    if (!attachment) {
      throw new AppError(404, 'Attachment not found');
    }
    await supportService.getConversation({
      conversationId: attachment.message.conversationId,
      user,
      guestToken,
    });

    // Only the file name from the database is used, so the path cannot leave attachmentDir.
    const filePath = path.join(attachmentDir, path.basename(attachment.storagePath));
    let stored;
    try {
      stored = await fs.promises.readFile(filePath);
    } catch (err) {
      if (err.code === 'ENOENT') {
        throw new AppError(404, 'The file of this attachment was not found on the server');
      }
      throw err;
    }
    let content;
    try {
      content = dataCrypto.decryptFile(stored);
    } catch {
      // Encrypted with another key, or no key set: never send a broken file.
      throw new AppError(500, 'The file of this attachment could not be opened');
    }
    return { content, fileName: attachment.fileName, mimeType: attachment.mimeType };
  }

  return { checkCanSend, sendAttachment, getAttachmentFile };
}

module.exports = {
  createSupportAttachmentService,
  toAttachmentView,
  toMessageView,
  toConversationView,
  cleanFileName,
  MAX_ATTACHMENT_BYTES,
  ATTACHMENT_DIR,
};
