// The sales manager's prices and discounts (requirement 11: "sales managers set the prices and
// discounts").
//
// Discount:
//   - sets products.discount_percent (0 = no discount, at most 90)
//   - the shop then shows discountedPrice and checkout charges it (orders.routes.js)
//   - customers who have the card on their wish list are told about it
//
// Customers are only told when the discount goes UP (a new or bigger discount). Lowering or
// removing a discount, or saving the same value again, does not send anything.
//
// Price:
//   - sets products.price, the price before the discount; a discount stays and applies to the
//     new price
//   - only new orders pay it: every order line keeps the price it was bought for
//     (order_items.unit_price), so invoices, revenue and refunds of older orders do not change
//   - nobody is emailed: wish-list emails are for discounts (requirement 11)
const { AppError } = require('../utils/AppError');
const { discountedPrice } = require('../utils/pricing');
const { toManagedProduct } = require('./product.service');

function createDiscountService({ productRepository, wishlistRepository, discountNotifier }) {
  return {
    async setDiscount(productId, discountPercent) {
      const product = await productRepository.findById(productId);
      if (!product) {
        throw new AppError(404, 'Product not found');
      }
      if (!product.isActive) {
        throw new AppError(409, 'A removed product cannot be discounted');
      }

      const oldPercent = product.discountPercent ?? 0;
      const updated = await productRepository.setDiscount(productId, discountPercent);
      if (!updated) {
        throw new AppError(404, 'Product not found');
      }

      let usersNotified = 0;
      let emailsSent = 0;
      if (discountPercent > oldPercent) {
        const users = await wishlistRepository.usersWishing(productId);
        usersNotified = users.length;
        const result = await discountNotifier.notify({
          users,
          product: updated,
          discountPercent,
          newPrice: discountedPrice(updated.price, discountPercent),
        });
        emailsSent = result.emailsSent;
      }

      return {
        product: toManagedProduct(updated),
        notification: { usersNotified, emailsSent },
      };
    },

    // previousPrice lets the sales page say "price changed from X to Y".
    async setPrice(productId, price) {
      const product = await productRepository.findById(productId);
      if (!product) {
        throw new AppError(404, 'Product not found');
      }
      if (!product.isActive) {
        throw new AppError(409, 'A removed product cannot be repriced');
      }

      const updated = await productRepository.update(productId, { price });
      if (!updated) {
        throw new AppError(404, 'Product not found');
      }

      return {
        product: toManagedProduct(updated),
        previousPrice: toManagedProduct(product).price,
      };
    },
  };
}

module.exports = { createDiscountService };
