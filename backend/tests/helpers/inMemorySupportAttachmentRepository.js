// Fake chat attachment repository. It behaves like
// src/repositories/supportAttachment.repository.js without a database, and puts its messages in
// the fake chat (inMemorySupportRepository.js) so GET /api/support/conversations/:id shows them.
function createInMemorySupportAttachmentRepository({ supportRepository }) {
  let nextId = 1;
  const attachments = [];
  const state = { failNextSave: false };

  return {
    attachments,
    state,

    async createMessageWithAttachment({
      conversationId,
      senderType,
      senderId = null,
      body = null,
      attachment,
    }) {
      // Test switch: act like the database refused the row.
      if (state.failNextSave) {
        state.failNextSave = false;
        throw new Error('database is down');
      }
      const message = await supportRepository.createMessage({
        conversationId,
        senderType,
        senderId,
        body,
      });
      const row = { id: nextId++, messageId: message.id, ...attachment, createdAt: new Date() };
      attachments.push(row);
      message.attachments.push(row);
      return message;
    },

    async findAttachment(id) {
      const row = attachments.find((a) => a.id === id);
      if (!row) return null;
      const message = supportRepository.messages.find((m) => m.id === row.messageId);
      return { ...row, message: { conversationId: message.conversationId } };
    },
  };
}

module.exports = { createInMemorySupportAttachmentRepository };
