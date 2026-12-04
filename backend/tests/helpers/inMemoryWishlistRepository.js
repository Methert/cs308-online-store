// Fake wish list repository that keeps the rows in an array.
// It reads the products of the fake catalog, so it behaves like the real one
// (src/repositories/wishlist.repository.js) without a database.
function createInMemoryWishlistRepository({ catalog, users = [] }) {
  // { userId, productId, createdAt }
  const rows = [];

  async function withProduct(row) {
    return { ...row, product: await catalog.productRepository.findById(row.productId) };
  }

  async function find(userId, productId) {
    const row = rows.find((r) => r.userId === userId && r.productId === productId);
    return row ? withProduct(row) : null;
  }

  return {
    rows,
    users, // test helper: [{ id, name, email }] used by usersWishing

    async list(userId) {
      const mine = rows
        .filter((r) => r.userId === userId)
        .sort((a, b) => b.createdAt - a.createdAt || a.productId - b.productId);
      const result = [];
      for (const row of mine) {
        const item = await withProduct(row);
        if (item.product && item.product.isActive) result.push(item);
      }
      return result;
    },

    find,

    async add(userId, productId) {
      const existing = await find(userId, productId);
      if (existing) return { item: existing, created: false };
      rows.push({ userId, productId, createdAt: new Date(Date.now() + rows.length) });
      return { item: await find(userId, productId), created: true };
    },

    async remove(userId, productId) {
      const index = rows.findIndex((r) => r.userId === userId && r.productId === productId);
      if (index === -1) return false;
      rows.splice(index, 1);
      return true;
    },

    async usersWishing(productId) {
      return rows
        .filter((r) => r.productId === productId)
        .map(
          (r) =>
            users.find((u) => u.id === r.userId) ?? {
              id: r.userId,
              name: 'User',
              email: `user${r.userId}@pokeshop.test`,
            },
        );
    },
  };
}

module.exports = { createInMemoryWishlistRepository };
