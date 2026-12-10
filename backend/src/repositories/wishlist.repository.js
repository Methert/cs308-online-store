// The ONLY place that talks to the wish_list_items table (requirements 11 and 14).
// A card is on a user's list at most once: the table's key is (user_id, product_id).

// The product is returned with its card set, like everywhere else in the shop.
const WITH_PRODUCT = {
  product: {
    include: {
      category: { select: { id: true, name: true, setCode: true, series: true } },
      distributor: { select: { name: true } },
    },
  },
};

function createWishlistRepository(prisma) {
  function find(userId, productId) {
    return prisma.wishListItem.findUnique({
      where: { userId_productId: { userId, productId } },
      include: WITH_PRODUCT,
    });
  }

  return {
    // Newest first. Removed products are left out: they cannot be bought any more.
    list(userId) {
      return prisma.wishListItem.findMany({
        where: { userId, product: { isActive: true } },
        include: WITH_PRODUCT,
        orderBy: [{ createdAt: 'desc' }, { productId: 'asc' }],
      });
    },

    find,

    // Returns { item, created }. Adding a card that is already on the list is not an error:
    // if two clicks arrive at the same moment, the second one finds the row the first one made.
    async add(userId, productId) {
      try {
        await prisma.wishListItem.create({ data: { userId, productId } });
        return { item: await find(userId, productId), created: true };
      } catch (err) {
        if (err && err.code === 'P2002') {
          return { item: await find(userId, productId), created: false };
        }
        throw err;
      }
    },

    // deleteMany does not fail when the card was not on the list.
    async remove(userId, productId) {
      const result = await prisma.wishListItem.deleteMany({ where: { userId, productId } });
      return result.count > 0;
    },

    // Who should hear about a discount on this card (requirement 11).
    async usersWishing(productId) {
      const rows = await prisma.wishListItem.findMany({
        where: { productId },
        select: { user: { select: { id: true, name: true, email: true } } },
      });
      return rows.map((row) => row.user);
    },
  };
}

module.exports = { createWishlistRepository };
