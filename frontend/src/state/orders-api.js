const distributorName = distributor =>
  (typeof distributor === 'string' ? distributor : distributor?.name)?.trim() || null;

export function fromServerOrder(order) {
  const shipments = new Map((order.shipments ?? []).map(shipment => [shipment.id ?? shipment.shipmentId, shipment]));
  return {
    id: order.id, userId: order.userId, status: order.status,
    date: order.createdAt, address: order.deliveryAddress,
    total: Math.round(Number(order.totalPrice) * 100),
    items: order.items.map(item => {
      const shipmentId = item.shipmentId ?? item.shipment?.id ?? null;
      const shipment = item.shipment ?? shipments.get(shipmentId);
      return {
        id: item.id, productId: item.productId, name: item.product?.name ?? 'Card',
        price: Math.round(Number(item.unitPrice) * 100), quantity: item.quantity,
        reviewed: Boolean(item.review),
        shipmentId, shipmentStatus: shipment?.status ?? null,
        shipmentDistributor: distributorName(shipment?.distributor),
        productDistributor: distributorName(item.product?.distributor),
      };
    }),
  };
}

export function groupOrderItems(order, catalogById) {
  const groups = new Map();
  for (const item of order.items) {
    const currentDistributor = item.productDistributor ?? catalogById.get(item.productId)?.distributor;
    const key = item.shipmentId == null
      ? `unassigned:${currentDistributor ?? ''}`
      : `shipment:${item.shipmentId}`;

    if (!groups.has(key)) {
      groups.set(key, { key, shipmentId: item.shipmentId, status: null, distributor: null, currentDistributors: new Set(), items: [] });
    }
    const group = groups.get(key);
    group.status ??= item.shipmentStatus;
    group.distributor ??= item.shipmentDistributor;
    if (currentDistributor) group.currentDistributors.add(currentDistributor);
    group.items.push(item);
  }
  return [...groups.values()].map(({ currentDistributors, ...group }) => ({
    ...group,
    currentDistributor: currentDistributors.size === 1 ? [...currentDistributors][0] : null,
  }));
}

export function eligiblePurchases(orders, productId, excluded = []) {
  return orders.filter(order => order.status === 'delivered').flatMap(order =>
    order.items.filter(item => item.productId === productId && !item.review && !item.reviewed && !excluded.includes(item.id))
      .map(item => ({ orderItemId: item.id, orderId: order.id, date: order.createdAt })),
  );
}

// Purchases of this card that have a rating but no comment yet (#76): the customer can still add
// a comment to them. An empty commentStatus means the review has no comment.
export function commentablePurchases(orders, productId, excluded = []) {
  return orders.flatMap(order =>
    order.items.filter(item => item.productId === productId && item.review?.id && item.review.commentStatus == null
      && !excluded.includes(item.review.id))
      .map(item => ({ reviewId: item.review.id, orderItemId: item.id, orderId: order.id, rating: item.review.rating ?? null })),
  );
}
