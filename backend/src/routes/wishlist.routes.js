// Endpoints under /api/wishlist (requirement 14). Only customers have a wish list.
//   GET    /api/wishlist                  my wish list, newest first
//   POST   /api/wishlist                  { "productId": 5 } -> 201 (added) or 200 (already there)
//   DELETE /api/wishlist/:productId       remove a card -> 204
const express = require('express');
const { validateBody } = require('../middleware/validateBody');
const { parseId } = require('../validators/common');
const { addWishListItemSchema } = require('../validators/wishlist.schemas');

function createWishlistRouter({ wishlistService, authenticate, requireRole, ROLES }) {
  const router = express.Router();
  router.use(authenticate, requireRole(ROLES.CUSTOMER));

  router.get('/', async (req, res) => {
    const items = await wishlistService.listItems(req.user.id);
    res.status(200).json({ data: { items } });
  });

  router.post('/', validateBody(addWishListItemSchema), async (req, res) => {
    const { item, created } = await wishlistService.addItem(req.user.id, req.body.productId);
    res.status(created ? 201 : 200).json({ data: { item } });
  });

  router.delete('/:productId', async (req, res) => {
    const productId = parseId(req.params.productId, 'Product id');
    await wishlistService.removeItem(req.user.id, productId);
    res.status(204).end();
  });

  return router;
}

module.exports = { createWishlistRouter };
