// Endpoints under /api/returns  (sales_manager only)
//   GET   /api/returns      -> list all return requests, newest first
//   PATCH /api/returns/:id  -> approve or reject  { action: 'approve' | 'reject' }
//
// On approve: status → approved, stock is restored (req. 16).
// On reject:  status → rejected, stock unchanged.
// Either way the customer is emailed with the decision (req. 13).
const express = require('express');
const { AppError }           = require('../utils/AppError');
const { ROLES }              = require('../constants/roles');
const { createReturnService } = require('../services/return.service');

function createReturnsRouter({ prisma, authenticate, requireRole }) {
  const router = express.Router();
  router.use(authenticate, requireRole(ROLES.SALES_MANAGER));

  const returnService = prisma ? createReturnService({ prisma }) : null;

  // GET /api/returns
  // unit_price: the price paid per card after the discount, so the screen can show that
  // refund_amount = unit_price × quantity (req. 16). reviewed_at: when it was decided (null while
  // still requested).
  router.get('/', async (req, res) => {
    const rows = await prisma.$queryRaw`
      SELECT rr.id, rr.order_item_id, rr.user_id, rr.quantity,
             rr.refund_amount, rr.status, rr.reason, rr.created_at, rr.reviewed_at,
             oi.product_id, oi.order_id, oi.unit_price,
             u.name  AS customer_name,
             u.email AS customer_email
      FROM   return_requests rr
      JOIN   order_items     oi ON oi.id = rr.order_item_id
      JOIN   users           u  ON u.id  = rr.user_id
      ORDER  BY rr.created_at DESC
    `;
    res.json({ data: { returns: rows } });
  });

  // PATCH /api/returns/:id  { action: 'approve' | 'reject' }
  router.patch('/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new AppError(400, 'Invalid return request ID');

    const { action } = req.body ?? {};
    if (action !== 'approve' && action !== 'reject')
      throw new AppError(400, '"action" must be "approve" or "reject"');

    const newStatus = action === 'approve' ? 'approved' : 'rejected';

    const rows = await prisma.$queryRaw`
      SELECT rr.id, rr.quantity, rr.refund_amount, rr.status,
             oi.product_id, oi.order_id,
             u.email AS customer_email,
             u.name  AS customer_name
      FROM   return_requests rr
      JOIN   order_items     oi ON oi.id = rr.order_item_id
      JOIN   users           u  ON u.id  = rr.user_id
      WHERE  rr.id = ${id}
    `;

    if (!rows.length) throw new AppError(404, 'Return request not found');
    const rr = rows[0];
    if (rr.status !== 'requested') throw new AppError(409, 'Return request is already resolved');

    await prisma.$transaction(async (tx) => {
      const affected = await tx.$executeRaw`
        UPDATE return_requests
        SET    status      = ${newStatus}::return_status,
               -- A decided request records who decided and when (database rule
               -- return_requests_review_check, issue #54).
               reviewed_by = ${req.user.id},
               reviewed_at = NOW()
        WHERE  id     = ${id}
        AND    status = 'requested'::return_status
      `;
      if (affected === 0) throw new AppError(409, 'Return request was already resolved');

      if (action === 'approve') {
        await tx.$executeRaw`
          UPDATE products
          SET    stock_quantity = stock_quantity + ${Number(rr.quantity)}
          WHERE  id = ${Number(rr.product_id)}
        `;
      }
    });

    if (returnService) {
      returnService.notifyCustomer({
        customerEmail: rr.customer_email,
        customerName:  rr.customer_name,
        orderId:       rr.order_id,
        refundAmount:  Number(rr.refund_amount),
        action,
      }).catch((err) =>
        console.error(`Return customer notification failed for request ${id}:`, err.message),
      );
    }

    res.json({ data: { id, action, status: newStatus } });
  });

  return router;
}

module.exports = { createReturnsRouter };
