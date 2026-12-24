// Business rules of the wish list (requirement 14): a customer keeps a list of cards and hears
// about it when the sales manager discounts one of them (requirement 11, discount.service.js).
const { AppError } = require('../utils/AppError');
const { toPublicProduct } = require('./product.service');

function toWishListItem(row) {
  return {
    productId: row.productId,
    addedAt: row.createdAt,
    product: toPublicProduct(row.product),
  };
}

function createWishlistService({ wishlistRepository, productRepository }) {
  return {
    async listItems(userId) {
      const rows = await wishlistRepository.list(userId);
      return rows.map(toWishListItem);
    },

    // Only cards that are on sale can be added. Adding twice is fine (created: false).
    async addItem(userId, productId) {
      const product = await productRepository.findById(productId);
      if (!product || !product.isActive) {
        throw new AppError(404, 'Product not found');
      }
      const { item, created } = await wishlistRepository.add(userId, productId);
      return { item: toWishListItem(item), created };
    },

    // Removing a card that is not on the list is not an error (like DELETE /api/cart/items).
    async removeItem(userId, productId) {
      await wishlistRepository.remove(userId, productId);
    },
  };
}

// toWishListItem is also used for the customer info the support agent sees (support.repository).
module.exports = { createWishlistService, toWishListItem };
