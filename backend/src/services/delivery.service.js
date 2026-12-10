// Rules for the delivery list and for moving orders and shipments forward (requirements 3 and 12).
//
// An order is split into shipments, one per distributor. A shipment, like an order, only moves
// forward, one step at a time:
//   processing -> in_transit -> delivered
// It can never go back, skip a step, or change after it is delivered or cancelled.
// Moving a shipment also updates its order's status (see deriveOrderStatus in
// delivery.repository.js), so "My orders" follows the shipments.
const { AppError } = require('../utils/AppError');

const NEXT_STATUS = {
  processing: 'in_transit',
  in_transit: 'delivered',
};

// Checks one step for an order or a shipment ("thing" is used in the messages).
function checkStep(current, newStatus, thing) {
  if (current === 'cancelled') {
    throw new AppError(409, `A cancelled ${thing} cannot be shipped`);
  }
  if (current === 'delivered') {
    throw new AppError(409, `The ${thing} is already delivered`);
  }
  if (current === newStatus) {
    throw new AppError(409, `The ${thing} is already ${newStatus}`);
  }
  if (NEXT_STATUS[current] !== newStatus) {
    const article = /^[aeiou]/.test(thing) ? 'An' : 'A';
    throw new AppError(
      409,
      `${article} ${thing} in "${current}" can only move to "${NEXT_STATUS[current]}"`,
    );
  }
}

const CHANGED_MEANWHILE = 'was changed at the same time, please refresh and try again';

function pagination({ page, limit, total }) {
  return { page, limit, total, totalPages: Math.ceil(total / limit) };
}

function createDeliveryService({ deliveryRepository }) {
  return {
    // One row per ordered card (requirement 12's fields), with its shipment and distributor.
    async listDeliveries({ status, page, limit }) {
      const { items, total } = await deliveryRepository.list({
        status: status ?? null,
        skip: (page - 1) * limit,
        take: limit,
      });
      return { deliveries: items, pagination: pagination({ page, limit, total }) };
    },

    // One row per shipment, with its cards.
    async listShipments({ status, page, limit }) {
      const { items, total } = await deliveryRepository.listShipments({
        status: status ?? null,
        skip: (page - 1) * limit,
        take: limit,
      });
      return { shipments: items, pagination: pagination({ page, limit, total }) };
    },

    async updateShipmentStatus(shipmentId, newStatus) {
      const shipment = await deliveryRepository.findShipment(shipmentId);
      if (!shipment) {
        throw new AppError(404, 'Shipment not found');
      }
      if (shipment.order.status === 'cancelled') {
        throw new AppError(409, 'The order of this shipment was cancelled');
      }
      checkStep(shipment.status, newStatus, 'shipment');

      // The customer may cancel, or someone else may move this shipment, between our read and
      // our update: the repository only updates if nothing changed (requirement 18).
      const result = await deliveryRepository.changeShipmentStatus(
        shipmentId,
        shipment.status,
        newStatus,
      );
      if (result === 'cancelled') {
        throw new AppError(409, 'The order of this shipment was cancelled');
      }
      if (result !== 'changed') {
        throw new AppError(409, `The shipment ${CHANGED_MEANWHILE}`);
      }
      return deliveryRepository.getShipment(shipmentId);
    },

    // Moves the whole order (and all its shipments) one step. Kept for screens that work per
    // order; an order whose shipments are at different steps must be moved per shipment.
    async updateOrderStatus(orderId, newStatus) {
      const order = await deliveryRepository.findOrder(orderId);
      if (!order) {
        throw new AppError(404, 'Order not found');
      }
      checkStep(order.status, newStatus, 'order');

      const result = await deliveryRepository.changeStatus(orderId, order.status, newStatus);
      if (result === 'partly_shipped') {
        throw new AppError(
          409,
          'This order is partly shipped; update its shipments one by one (PATCH /api/shipments/:id/status)',
        );
      }
      if (result !== 'changed') {
        throw new AppError(409, `The order ${CHANGED_MEANWHILE}`);
      }

      const updated = await deliveryRepository.getOrder(orderId);
      return { ...updated, totalPrice: Number(updated.totalPrice) };
    },
  };
}

module.exports = { createDeliveryService, NEXT_STATUS };
