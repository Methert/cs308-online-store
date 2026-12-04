// Endpoints under /api/revenue  (sales_manager only)
//   GET /api/revenue?from=YYYY-MM-DD&to=YYYY-MM-DD
//     -> total revenue, cost, profit/loss and order count for the period.
//
// Revenue  = sum of (unitPrice × quantity) for every item in non-cancelled orders.
// Cost     = sum of (product.cost × quantity); if cost is NULL, half of unitPrice is used
//            (requirement 11: "if cost is empty, use half of the price in profit calculations").
// Profit   = Revenue - Cost  (negative means a loss).
const express = require('express');
const { AppError } = require('../utils/AppError');
const { ROLES } = require('../constants/roles');

function createRevenueRouter({ prisma, authenticate, requireRole }) {
  const router = express.Router();
  router.use(authenticate, requireRole(ROLES.SALES_MANAGER));

  // GET /api/revenue?from=YYYY-MM-DD&to=YYYY-MM-DD
  router.get('/', async (req, res) => {
    const { from, to } = req.query;
    if (!from || !to)
      throw new AppError(400, 'Query params "from" and "to" (YYYY-MM-DD) are required');

    const fromDate = new Date(from);
    const toDate   = new Date(to);
    if (isNaN(fromDate.getTime()) || isNaN(toDate.getTime()))
      throw new AppError(400, 'Invalid date format; use YYYY-MM-DD');
    if (fromDate > toDate)
      throw new AppError(400, '"from" must not be after "to"');

    // Include the full last day (up to 23:59:59.999 UTC).
    toDate.setUTCHours(23, 59, 59, 999);

    const orders = await prisma.order.findMany({
      where: {
        status:    { not: 'cancelled' },
        createdAt: { gte: fromDate, lte: toDate },
      },
      include: {
        items: {
          include: {
            product: { select: { cost: true, price: true } },
          },
        },
      },
    });

    let revenue   = 0;
    let totalCost = 0;
    let itemsSold = 0;

    for (const order of orders) {
      for (const item of order.items) {
        const lineRevenue = Number(item.unitPrice) * item.quantity;
        const unitCost    = item.product.cost != null
          ? Number(item.product.cost)
          : Number(item.unitPrice) / 2;

        revenue   += lineRevenue;
        totalCost += unitCost * item.quantity;
        itemsSold += item.quantity;
      }
    }

    res.json({
      data: {
        period:     { from, to },
        revenue:    round2(revenue),
        cost:       round2(totalCost),
        profit:     round2(revenue - totalCost),
        orderCount: orders.length,
        itemsSold,
      },
    });
  });

  return router;
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

module.exports = { createRevenueRouter };
