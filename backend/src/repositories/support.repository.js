const { decryptUser, decryptOrder } = require('../utils/dataCrypto');
const { createWishlistRepository } = require('./wishlist.repository');
const { toWishListItem } = require('../services/wishlist.service');

function createSupportRepository(prisma) {
  const wishlistRepository = createWishlistRepository(prisma);

  const conversationInclude = {
    customer: { select: { id: true, name: true, email: true } },
    agent: { select: { id: true, name: true } },
    messages: {
      include: { attachments: true },
      orderBy: { createdAt: 'asc' },
    },
  };

  return {
    createConversation({ customerId = null, guestToken = null, guestName = null }) {
      return prisma.supportConversation.create({
        data: { customerId, guestToken, guestName, status: 'waiting' },
        include: conversationInclude,
      });
    },

    findConversationById(id) {
      return prisma.supportConversation.findUnique({
        where: { id },
        include: conversationInclude,
      });
    },

    findOpenForCustomer(customerId) {
      return prisma.supportConversation.findFirst({
        where: { customerId, status: { in: ['waiting', 'active'] } },
        include: conversationInclude,
        orderBy: { createdAt: 'desc' },
      });
    },

    findOpenForGuest(guestToken) {
      return prisma.supportConversation.findFirst({
        where: { guestToken, status: { in: ['waiting', 'active'] } },
        include: conversationInclude,
        orderBy: { createdAt: 'desc' },
      });
    },

    listWaitingQueue() {
      return prisma.supportConversation.findMany({
        where: { status: 'waiting' },
        include: {
          customer: { select: { id: true, name: true, email: true } },
          messages: { orderBy: { createdAt: 'desc' }, take: 1 },
        },
        orderBy: { createdAt: 'asc' },
      });
    },

    listAgentActive(agentId) {
      return prisma.supportConversation.findMany({
        where: { agentId, status: 'active' },
        include: {
          customer: { select: { id: true, name: true, email: true } },
          messages: { orderBy: { createdAt: 'desc' }, take: 1 },
        },
        orderBy: { updatedAt: 'desc' },
      });
    },

    async claimConversation(id, agentId) {
      const updated = await prisma.supportConversation.updateMany({
        where: { id, status: 'waiting', agentId: null },
        data: { status: 'active', agentId, claimedAt: new Date() },
      });
      if (updated.count === 0) return null;
      return this.findConversationById(id);
    },

   async closeConversation(id) {
      const now = new Date();
      await prisma.supportConversation.updateMany({
        where: { id, claimedAt: null },
        data: { status: 'closed', claimedAt: now, closedAt: now },
      });
      await prisma.supportConversation.updateMany({
        where: { id, claimedAt: { not: null }, closedAt: null },
        data: { status: 'closed', closedAt: now },
      });
      return this.findConversationById(id);
    },

    createMessage({ conversationId, senderType, senderId = null, body }) {
      return prisma.supportMessage.create({
        data: { conversationId, senderType, senderId, body },
        include: { attachments: true },
      });
    },

    async getCustomerContext(customerId) {
      const [storedProfile, cart, orders, wishlist] = await Promise.all([
        prisma.user.findUnique({
          where: { id: customerId },
          select: { id: true, name: true, email: true, homeAddress: true },
        }),
        prisma.cart.findUnique({
          where: { userId: customerId },
          include: {
            items: {
              include: { product: { select: { id: true, name: true, price: true } } },
            },
          },
        }),
        prisma.order.findMany({
          where: { userId: customerId },
          include: {
            items: {
              include: { product: { select: { id: true, name: true } } },
            },
          },
          orderBy: { createdAt: 'desc' },
          take: 10,
        }),
        // The customer's wish list, the same query as GET /api/wishlist.
        wishlistRepository.list(customerId),
      ]);

      return {
        // Addresses are stored encrypted (requirement 17); the agent sees them in plain text.
        profile: decryptUser(storedProfile),
        cart: cart?.items ?? [],
        orders: orders.map((order) => decryptOrder(order)),
        // Exactly what the customer sees on their wish list page (newest first, removed cards
        // left out, the cost never included).
        wishlist: wishlist.map(toWishListItem),
      };
    },
  };
}

module.exports = { createSupportRepository };