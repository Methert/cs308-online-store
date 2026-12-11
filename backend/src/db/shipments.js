// Splits an order into shipments: one per distributor whose cards are in the order. Every order
// item is put in the shipment of its product's distributor. Call it inside the transaction that
// creates the order, after the order items exist:
//
//   await prisma.$transaction(async (tx) => {
//     const order = await tx.order.create({ data: { ..., items: { create: items } } });
//     await createShipmentsForOrder(tx, order.id);
//   });
//
// Returns the created shipments, ordered by distributor id.

/**
 * @param {object} tx  Prisma client or transaction client
 * @param {number} orderId
 * @param {object} [options]
 * @param {'processing'|'in_transit'|'delivered'|'cancelled'} [options.status]  default processing
 * @param {Date} [options.createdAt]  for seeded orders placed in the past
 */
async function createShipmentsForOrder(tx, orderId, { status = 'processing', createdAt } = {}) {
  const items = await tx.orderItem.findMany({
    where: { orderId },
    select: { id: true, product: { select: { distributorId: true } } },
  });

  const itemIdsByDistributor = new Map();
  for (const item of items) {
    const { distributorId } = item.product;
    if (!itemIdsByDistributor.has(distributorId)) itemIdsByDistributor.set(distributorId, []);
    itemIdsByDistributor.get(distributorId).push(item.id);
  }

  const shipments = [];
  const distributorIds = [...itemIdsByDistributor.keys()].sort((a, b) => a - b);
  for (const distributorId of distributorIds) {
    const shipment = await tx.shipment.create({
      data: { orderId, distributorId, status, ...(createdAt && { createdAt }) },
    });
    await tx.orderItem.updateMany({
      where: { id: { in: itemIdsByDistributor.get(distributorId) } },
      data: { shipmentId: shipment.id },
    });
    shipments.push(shipment);
  }
  return shipments;
}

module.exports = { createShipmentsForOrder };
