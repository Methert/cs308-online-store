// Rules for the wish list requests.
const { z } = require('zod');
const { MAX_DB_INT } = require('./common');

// POST /api/wishlist   { "productId": 5 }
const addWishListItemSchema = z.object({
  productId: z
    .number({
      error: (issue) =>
        issue.input === undefined ? 'productId is required' : 'productId must be a number',
    })
    .int('productId must be a positive whole number')
    .min(1, 'productId must be a positive whole number')
    .max(MAX_DB_INT, 'productId is too large'),
});

module.exports = { addWishListItemSchema };
