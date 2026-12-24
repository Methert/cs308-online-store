function createInMemorySupportRepository() {
  let nextConvId = 1;
  let nextMsgId = 1;
  const conversations = [];
  const messages = [];
  const contexts = new Map();

  function hydrate(conv) {
    return {
      ...conv,
      customer: conv.customerId ? { id: conv.customerId, name: `Customer ${conv.customerId}`, email: `c${conv.customerId}@pokeshop.test` } : null,
      agent: conv.agentId ? { id: conv.agentId, name: `Agent ${conv.agentId}` } : null,
      messages: messages.filter((m) => m.conversationId === conv.id),
    };
  }

  return {
    conversations,
    messages,
    contexts,

    async createConversation({ customerId = null, guestToken = null, guestName = null }) {
      const now = new Date();
      const conv = {
        id: nextConvId++,
        customerId,
        guestToken,
        guestName,
        status: 'waiting',
        agentId: null,
        claimedAt: null,
        closedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      conversations.push(conv);
      return hydrate(conv);
    },

    async findConversationById(id) {
      const conv = conversations.find((c) => c.id === id);
      return conv ? hydrate(conv) : null;
    },

    async findOpenForCustomer(customerId) {
      const conv = conversations.find(
        (c) => c.customerId === customerId && (c.status === 'waiting' || c.status === 'active'),
      );
      return conv ? hydrate(conv) : null;
    },

    async findOpenForGuest(guestToken) {
      const conv = conversations.find(
        (c) => c.guestToken === guestToken && (c.status === 'waiting' || c.status === 'active'),
      );
      return conv ? hydrate(conv) : null;
    },

    async listWaitingQueue() {
      return conversations.filter((c) => c.status === 'waiting').map(hydrate);
    },

    async listAgentActive(agentId) {
      return conversations.filter((c) => c.agentId === agentId && c.status === 'active').map(hydrate);
    },

    async claimConversation(id, agentId) {
      const conv = conversations.find((c) => c.id === id && c.status === 'waiting' && c.agentId === null);
      if (!conv) return null;
      conv.status = 'active';
      conv.agentId = agentId;
      conv.claimedAt = new Date();
      conv.updatedAt = new Date();
      return hydrate(conv);
    },

    async closeConversation(id) {
      const conv = conversations.find((c) => c.id === id);
      if (!conv) return null;
      conv.status = 'closed';
      conv.closedAt = new Date();
      conv.updatedAt = new Date();
      return hydrate(conv);
    },

    async createMessage({ conversationId, senderType, senderId = null, body }) {
      const msg = {
        id: nextMsgId++,
        conversationId,
        senderType,
        senderId,
        body,
        attachments: [],
        createdAt: new Date(),
      };
      messages.push(msg);
      return msg;
    },

    async getCustomerContext(customerId) {
      return (
        contexts.get(customerId) ?? {
          profile: { id: customerId, name: `Customer ${customerId}`, email: `c${customerId}@pokeshop.test`, homeAddress: 'Pallet Town' },
          cart: [],
          orders: [],
          wishlist: [],
        }
      );
    },
  };
}

module.exports = { createInMemorySupportRepository };