const crypto = require('crypto');
const { AppError } = require('../utils/AppError');
const { ROLES } = require('../constants/roles');
// Every conversation and message leaves the service in the API's shape: files with their url,
// without the disk path or the guest's token (issue #96).
const { toConversationView, toMessageView } = require('./supportAttachment.service');

function createSupportService({ supportRepository, supportHub }) {
  function assertParticipantAccess(conversation, { user, guestToken }) {
    if (user?.role === ROLES.SUPPORT_AGENT) {
      return { actorRole: 'agent' };
    }
    if (user && conversation.customerId === user.id) {
      return { actorRole: 'customer' };
    }
    if (!user && guestToken && conversation.guestToken && conversation.guestToken === guestToken) {
      return { actorRole: 'guest' };
    }
    throw new AppError(403, 'You do not have access to this support conversation');
  }

  return {
    async startOrResume({ user, guestToken, guestName, initialMessage }) {
      let conversation = null;
      let resolvedGuestToken = guestToken ?? null;

      if (user) {
        conversation = await supportRepository.findOpenForCustomer(user.id);
        if (!conversation) {
          conversation = await supportRepository.createConversation({ customerId: user.id });
          supportHub.publishQueueEvent('queue_added', { conversationId: conversation.id });
        }
      } else {
        if (!resolvedGuestToken) {
          resolvedGuestToken = crypto.randomUUID();
        } else {
          conversation = await supportRepository.findOpenForGuest(resolvedGuestToken);
        }
        if (!conversation) {
          conversation = await supportRepository.createConversation({
            guestToken: resolvedGuestToken,
            guestName: guestName ?? 'Guest',
          });
          supportHub.publishQueueEvent('queue_added', { conversationId: conversation.id });
        }
      }

      if (initialMessage) {
        const msg = await supportRepository.createMessage({
          conversationId: conversation.id,
          senderType: 'customer',
          senderId: user?.id ?? null,
          body: initialMessage,
        });
        conversation = await supportRepository.findConversationById(conversation.id);
        supportHub.publishConversationEvent(conversation.id, 'message', toMessageView(msg));
        supportHub.publishQueueEvent('queue_updated', { conversationId: conversation.id });
      }

      return { conversation: toConversationView(conversation), guestToken: resolvedGuestToken };
    },

    async getConversation({ conversationId, user, guestToken }) {
      const conversation = await supportRepository.findConversationById(conversationId);
      if (!conversation) {
        throw new AppError(404, 'Support conversation not found');
      }
      assertParticipantAccess(conversation, { user, guestToken });

      const customerContext =
        conversation.customerId && user?.role === ROLES.SUPPORT_AGENT
          ? await supportRepository.getCustomerContext(conversation.customerId)
          : null;

      return { conversation: toConversationView(conversation), customerContext };
    },

    async listAgentQueue({ agentId }) {
      const [waiting, active] = await Promise.all([
        supportRepository.listWaitingQueue(),
        supportRepository.listAgentActive(agentId),
      ]);
      return { waiting: waiting.map(toConversationView), active: active.map(toConversationView) };
    },

    async claimConversation({ conversationId, agentId }) {
      const existing = await supportRepository.findConversationById(conversationId);
      if (!existing) {
        throw new AppError(404, 'Support conversation not found');
      }
      if (existing.status !== 'waiting') {
        throw new AppError(409, 'Conversation has already been claimed or closed');
      }

      const claimed = await supportRepository.claimConversation(conversationId, agentId);
      if (!claimed) {
        throw new AppError(409, 'Conversation has already been claimed by another agent');
      }

      supportHub.publishConversationEvent(conversationId, 'claimed', {
        conversationId,
        agentId,
        status: claimed.status,
      });
      supportHub.publishQueueEvent('queue_claimed', { conversationId, agentId });

      const customerContext = claimed.customerId
        ? await supportRepository.getCustomerContext(claimed.customerId)
        : null;

      return { conversation: toConversationView(claimed), customerContext };
    },

    async getCustomerContext({ conversationId }) {
      const conversation = await supportRepository.findConversationById(conversationId);
      if (!conversation) {
        throw new AppError(404, 'Support conversation not found');
      }
      if (!conversation.customerId) {
        return { customerContext: null };
      }
      const customerContext = await supportRepository.getCustomerContext(conversation.customerId);
      return { customerContext };
    },

    async sendMessage({ conversationId, user, guestToken, body }) {
      const conversation = await supportRepository.findConversationById(conversationId);
      if (!conversation) {
        throw new AppError(404, 'Support conversation not found');
      }
      if (conversation.status === 'closed') {
        throw new AppError(409, 'This conversation is closed');
      }

      const { actorRole } = assertParticipantAccess(conversation, { user, guestToken });
      if (actorRole === 'agent') {
        if (!conversation.agentId) {
          throw new AppError(409, 'Claim this conversation before replying');
        }
        if (conversation.agentId !== user.id) {
          throw new AppError(403, 'This conversation is claimed by another support agent');
        }
      }

      const senderType = actorRole === 'agent' ? 'agent' : 'customer';
      const message = toMessageView(
        await supportRepository.createMessage({
          conversationId,
          senderType,
          senderId: user?.id ?? null,
          body,
        }),
      );

      supportHub.publishConversationEvent(conversationId, 'message', message);
      supportHub.publishQueueEvent('queue_updated', { conversationId });

      return message;
    },

    async closeConversation({ conversationId, user, guestToken }) {
      const conversation = await supportRepository.findConversationById(conversationId);
      if (!conversation) {
        throw new AppError(404, 'Support conversation not found');
      }
      const { actorRole } = assertParticipantAccess(conversation, { user, guestToken });
      if (actorRole === 'agent' && conversation.agentId && conversation.agentId !== user.id) {
        throw new AppError(403, 'This conversation is claimed by another support agent');
      }

      const closed = await supportRepository.closeConversation(conversationId);
      supportHub.publishConversationEvent(conversationId, 'closed', { conversationId });
      supportHub.publishQueueEvent('queue_closed', { conversationId });
      return toConversationView(closed);
    },
  };
}

module.exports = { createSupportService };