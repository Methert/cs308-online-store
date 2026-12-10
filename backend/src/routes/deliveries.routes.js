// Product manager endpoints for shipping orders (requirements 3 and 12). An order is split into
// shipments, one per distributor, and each shipment moves on its own.
//
//   GET   /api/deliveries                 delivery list, one row per ordered card, with its
//                                         shipment and distributor
//                                         ?status=processing|in_transit|delivered&page=&limit=
//   GET   /api/shipments                  one row per shipment, with its cards (same query)
//   PATCH /api/shipments/:id/status       move one shipment forward: { "status": "in_transit" }
//                                         or { "status": "delivered" }
//   PATCH /api/orders/:id/status          move a whole order (all its shipments) forward
//
// All need a product_manager token. The order status route lives here (and not in Kerem's
// orders.routes.js) because it belongs to the product manager's delivery work.
const express = require('express');
const { validateBody } = require('../middleware/validateBody');
const { validateQuery } = require('../middleware/validateQuery');
const { parseId } = require('../validators/common');
const {
  deliveryListQuerySchema,
  updateOrderStatusSchema,
} = require('../validators/delivery.schemas');

function createDeliveryRouter({ deliveryService, authenticate, requireRole, ROLES }) {
  const router = express.Router();

  router.get(
    '/',
    authenticate,
    requireRole(ROLES.PRODUCT_MANAGER),
    validateQuery(deliveryListQuerySchema),
    async (req, res) => {
      const result = await deliveryService.listDeliveries(req.validatedQuery);
      res.status(200).json({ data: result });
    },
  );

  return router;
}

// Mounted on /api/shipments.
function createShipmentRouter({ deliveryService, authenticate, requireRole, ROLES }) {
  const router = express.Router();
  router.use(authenticate, requireRole(ROLES.PRODUCT_MANAGER));

  router.get('/', validateQuery(deliveryListQuerySchema), async (req, res) => {
    const result = await deliveryService.listShipments(req.validatedQuery);
    res.status(200).json({ data: result });
  });

  router.patch('/:id/status', validateBody(updateOrderStatusSchema), async (req, res) => {
    const shipmentId = parseId(req.params.id, 'Shipment id');
    const shipment = await deliveryService.updateShipmentStatus(shipmentId, req.body.status);
    res.status(200).json({ data: { shipment } });
  });

  return router;
}

// Mounted on /api/orders next to Kerem's order router. It only answers PATCH /:id/status;
// every other /api/orders request passes through to orders.routes.js.
function createOrderStatusRouter({ deliveryService, authenticate, requireRole, ROLES }) {
  const router = express.Router();

  router.patch(
    '/:id/status',
    authenticate,
    requireRole(ROLES.PRODUCT_MANAGER),
    validateBody(updateOrderStatusSchema),
    async (req, res) => {
      const orderId = parseId(req.params.id, 'Order id');
      const order = await deliveryService.updateOrderStatus(orderId, req.body.status);
      res.status(200).json({ data: { order } });
    },
  );

  return router;
}

module.exports = { createDeliveryRouter, createShipmentRouter, createOrderStatusRouter };
