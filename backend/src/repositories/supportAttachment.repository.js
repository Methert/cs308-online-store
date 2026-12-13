// Database part of the support chat attachments (requirement 13). The chat itself (conversations
// and text messages) is Can's support.repository.js; this file only adds messages with a file.

function createSupportAttachmentRepository(prisma) {
  return {
    // The message and its attachment row are created in one statement, so there is never a
    // message that should have a file but has none.
    createMessageWithAttachment({
      conversationId,
      senderType,
      senderId = null,
      body = null,
      attachment,
    }) {
      return prisma.supportMessage.create({
        data: {
          conversationId,
          senderType,
          senderId,
          body,
          attachments: {
            create: {
              fileName: attachment.fileName,
              mimeType: attachment.mimeType,
              sizeBytes: attachment.sizeBytes,
              storagePath: attachment.storagePath,
            },
          },
        },
        include: { attachments: true },
      });
    },

    // One attachment and the conversation it belongs to (to check who may download it).
    findAttachment(id) {
      return prisma.supportAttachment.findUnique({
        where: { id },
        include: { message: { select: { conversationId: true } } },
      });
    },
  };
}

module.exports = { createSupportAttachmentRepository };
