// Database queries for the delivery list, shipments and order status (requirements 3 and 12).
//
// An order is split into shipments: one per distributor whose cards are in the order (Ahmet's
// migration 20261210120000_distributors_shipments). Each shipment has its own status, so part of
// an order can be delivered while the rest is still on the way.
//
// Orders placed before the order code creates shipments have items with no shipment
// (order_items.shipment_id is NULL). For those, the order's own status is used, so they keep
// working exactly as before.
//
// The ${...} values in $queryRaw are sent as parameters, never pasted into the SQL, so this is
// safe from SQL injection.

const { decryptOrder, decryptOrderAddress } = require('../utils/dataCrypto');

const STEP = { processing: 0, in_transit: 1, delivered: 2 };

/**
 * The order's status, worked out from its shipments:
 *   every shipment delivered                  -> delivered
 *   at least one shipment on the way or there -> in_transit (the order has left the shop)
 *   nothing shipped yet                       -> processing
 * Cancelled shipments are left out. With no other shipment, the order keeps its status.
 */
function deriveOrderStatus(shipmentStatuses, currentOrderStatus) {
  const live = shipmentStatuses.filter((status) => status !== 'cancelled');
  if (live.length === 0) return currentOrderStatus;
  if (live.every((status) => status === 'delivered')) return 'delivered';
  if (live.some((status) => STEP[status] >= STEP.in_transit)) return 'in_transit';
  return 'processing';
}

function toDelivery(row) {
  return {
    deliveryId: row.deliveryId,
    orderId: row.orderId,
    customerId: row.customerId,
    customerName: row.customerName,
    productId: row.productId,
    productName: row.productName,
    quantity: row.quantity,
    // DECIMAL comes back as a Decimal object; the API sends plain numbers like the products API.
    totalPrice: Number(row.totalPrice),
    // Stored encrypted (requirement 17); the product manager needs it to send the cards.
    deliveryAddress: decryptOrderAddress(row.deliveryAddress),
    status: row.status,
    completed: row.completed,
    orderedAt: row.orderedAt,
    // The shipment that carries this card (null for an order placed before shipments).
    shipmentId: row.shipmentId ?? null,
    distributor: row.distributorName ?? null,
  };
}

function toShipment(shipment) {
  const items = shipment.items.map((item) => ({
    deliveryId: item.id,
    productId: item.productId,
    productName: item.product?.name ?? null,
    quantity: item.quantity,
    totalPrice: Math.round(Number(item.unitPrice) * item.quantity * 100) / 100,
  }));
  return {
    shipmentId: shipment.id,
    orderId: shipment.orderId,
    customerId: shipment.order.userId,
    customerName: shipment.order.user?.name ?? null,
    distributor: { id: shipment.distributor.id, name: shipment.distributor.name },
    status: shipment.status,
    completed: shipment.status === 'delivered',
    deliveryAddress: decryptOrderAddress(shipment.order.deliveryAddress),
    orderedAt: shipment.order.createdAt,
    updatedAt: shipment.updatedAt,
    totalPrice: Math.round(items.reduce((sum, item) => sum + item.totalPrice, 0) * 100) / 100,
    items,
  };
}

const SHIPMENT_INCLUDE = {
  order: {
    select: {
      userId: true,
      deliveryAddress: true,
      createdAt: true,
      user: { select: { name: true } },
    },
  },
  distributor: { select: { id: true, name: true } },
  items: {
    select: {
      id: true,
      productId: true,
      quantity: true,
      unitPrice: true,
      product: { select: { name: true } },
    },
    orderBy: { id: 'asc' },
  },
};

function createDeliveryRepository(prisma) {
  // Locks the order row until the transaction ends, so a customer's cancel (which updates the
  // same row) waits for us, and we see its latest status (requirement 18).
  async function lockOrder(tx, orderId) {
    const rows = await tx.$queryRaw`
      SELECT id, status::text AS "status" FROM orders WHERE id = ${orderId} FOR UPDATE
    `;
    return rows[0] ?? null;
  }

  // Sets the order's status from its shipments (see deriveOrderStatus).
  async function syncOrderStatus(tx, order) {
    const shipments = await tx.shipment.findMany({
      where: { orderId: order.id },
      select: { status: true },
    });
    const derived = deriveOrderStatus(
      shipments.map((shipment) => shipment.status),
      order.status,
    );
    if (derived !== order.status) {
      await tx.order.update({ where: { id: order.id }, data: { status: derived } });
    }
    return derived;
  }

  return {
    // One row per ordered card, as requirement 12 lists the fields. status and completed are
    // the card's shipment's; cancelled orders and cancelled shipments are left out.
    // Oldest orders first, because they should be shipped first.
    async list({ status = null, skip, take }) {
      const rows = await prisma.$queryRaw`
        SELECT oi.id                                    AS "deliveryId",
               o.id                                     AS "orderId",
               o.user_id                                AS "customerId",
               u.name                                   AS "customerName",
               oi.product_id                            AS "productId",
               p.name                                   AS "productName",
               oi.quantity                              AS "quantity",
               oi.quantity * oi.unit_price              AS "totalPrice",
               o.delivery_address                       AS "deliveryAddress",
               COALESCE(s.status, o.status)::text       AS "status",
               COALESCE(s.status, o.status) = 'delivered' AS "completed",
               o.created_at                             AS "orderedAt",
               s.id                                     AS "shipmentId",
               d.name                                   AS "distributorName"
        FROM   order_items oi
        JOIN   orders o        ON o.id = oi.order_id
        JOIN   users u         ON u.id = o.user_id
        JOIN   products p      ON p.id = oi.product_id
        LEFT   JOIN shipments s    ON s.id = oi.shipment_id
        LEFT   JOIN distributors d ON d.id = COALESCE(s.distributor_id, p.distributor_id)
        WHERE  o.status <> 'cancelled'
        AND    COALESCE(s.status, o.status) <> 'cancelled'
        AND    (${status}::text IS NULL OR COALESCE(s.status, o.status)::text = ${status}::text)
        ORDER  BY o.created_at ASC, oi.id ASC
        LIMIT  ${take} OFFSET ${skip}
      `;

      const countRows = await prisma.$queryRaw`
        SELECT COUNT(*)::int AS "total"
        FROM   order_items oi
        JOIN   orders o          ON o.id = oi.order_id
        LEFT   JOIN shipments s  ON s.id = oi.shipment_id
        WHERE  o.status <> 'cancelled'
        AND    COALESCE(s.status, o.status) <> 'cancelled'
        AND    (${status}::text IS NULL OR COALESCE(s.status, o.status)::text = ${status}::text)
      `;

      return { items: rows.map(toDelivery), total: countRows[0].total };
    },

    // One row per shipment, with its cards. Oldest orders first.
    async listShipments({ status = null, skip, take }) {
      const where = {
        status: status ?? { not: 'cancelled' },
        order: { status: { not: 'cancelled' } },
      };
      // One query after the other: the pg driver warns about two queries at once on one client.
      const shipments = await prisma.shipment.findMany({
        where,
        include: SHIPMENT_INCLUDE,
        orderBy: [{ order: { createdAt: 'asc' } }, { id: 'asc' }],
        skip,
        take,
      });
      const total = await prisma.shipment.count({ where });
      return { items: shipments.map(toShipment), total };
    },

    async getShipment(id) {
      const shipment = await prisma.shipment.findUnique({
        where: { id },
        include: SHIPMENT_INCLUDE,
      });
      return shipment ? toShipment(shipment) : null;
    },

    findShipment(id) {
      return prisma.shipment.findUnique({
        where: { id },
        select: { id: true, orderId: true, status: true, order: { select: { status: true } } },
      });
    },

    // Moves one shipment from fromStatus to toStatus and then sets the order's status from its
    // shipments, all in one transaction with the order row locked.
    // Returns 'changed', 'cancelled' (the order was cancelled meanwhile) or 'conflict' (the
    // shipment is no longer in fromStatus).
    async changeShipmentStatus(id, fromStatus, toStatus) {
      return prisma.$transaction(async (tx) => {
        const shipment = await tx.shipment.findUnique({
          where: { id },
          select: { orderId: true },
        });
        if (!shipment) return 'conflict';
        const order = await lockOrder(tx, shipment.orderId);
        if (!order || order.status === 'cancelled') return 'cancelled';

        const result = await tx.shipment.updateMany({
          where: { id, status: fromStatus },
          data: { status: toStatus },
        });
        if (result.count !== 1) return 'conflict';

        await syncOrderStatus(tx, order);
        return 'changed';
      });
    },

    findOrder(id) {
      return prisma.order.findUnique({
        where: { id },
        select: {
          id: true,
          userId: true,
          status: true,
          shipments: { select: { status: true } },
        },
      });
    },

    // Moves a whole order forward: the order and every shipment still in fromStatus, in one
    // transaction with the order row locked, so a customer's cancel at the same moment cannot
    // also win (requirement 18).
    // Returns 'changed', 'conflict' (the order is no longer in fromStatus) or 'partly_shipped'
    // (its shipments are at different steps: move them one by one instead).
    async changeStatus(id, fromStatus, toStatus) {
      return prisma.$transaction(async (tx) => {
        const order = await lockOrder(tx, id);
        if (!order || order.status !== fromStatus) return 'conflict';

        const shipments = await tx.shipment.findMany({
          where: { orderId: id, status: { not: 'cancelled' } },
          select: { status: true },
        });
        if (shipments.some((shipment) => shipment.status !== fromStatus)) {
          return 'partly_shipped';
        }

        await tx.shipment.updateMany({
          where: { orderId: id, status: fromStatus },
          data: { status: toStatus },
        });
        await tx.order.update({ where: { id }, data: { status: toStatus } });
        return 'changed';
      });
    },

    async getOrder(id) {
      const order = await prisma.order.findUnique({
        where: { id },
        select: {
          id: true,
          userId: true,
          status: true,
          totalPrice: true,
          deliveryAddress: true,
          createdAt: true,
          updatedAt: true,
        },
      });
      return decryptOrder(order);
    },
  };
}

module.exports = { createDeliveryRepository, deriveOrderStatus };
