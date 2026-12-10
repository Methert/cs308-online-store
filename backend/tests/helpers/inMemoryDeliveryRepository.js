// Fake delivery repository that keeps orders and their shipments in arrays.
// It behaves like src/repositories/delivery.repository.js so the tests need no database.
const { deriveOrderStatus } = require('../../src/repositories/delivery.repository');

function createInMemoryDeliveryRepository() {
  // Each order: { id, userId, customerName, status, deliveryAddress, totalPrice, createdAt, items,
  //               shipments }
  // Each item: { id, productId, productName, quantity, unitPrice, distributor, shipmentId }
  // Each shipment: { id, orderId, distributor: { id, name }, status, updatedAt }
  const orders = [];
  let nextShipmentId = 1;

  const shipmentsOf = (order) => order.shipments ?? [];
  const allShipments = () => orders.flatMap((order) => shipmentsOf(order));
  const orderOf = (shipment) => orders.find((o) => o.id === shipment.orderId);

  // Status of one card: its shipment's, or the order's for a card with no shipment.
  function itemStatus(order, item) {
    const shipment = shipmentsOf(order).find((s) => s.id === item.shipmentId);
    return shipment ? shipment.status : order.status;
  }

  // Same rows as the real list: one row per order item, no cancelled orders or shipments.
  function deliveryRows() {
    const rows = [];
    for (const order of orders) {
      if (order.status === 'cancelled') continue;
      for (const item of order.items) {
        const status = itemStatus(order, item);
        if (status === 'cancelled') continue;
        const shipment = shipmentsOf(order).find((s) => s.id === item.shipmentId);
        rows.push({
          deliveryId: item.id,
          orderId: order.id,
          customerId: order.userId,
          customerName: order.customerName,
          productId: item.productId,
          productName: item.productName,
          quantity: item.quantity,
          totalPrice: item.quantity * item.unitPrice,
          deliveryAddress: order.deliveryAddress,
          status,
          completed: status === 'delivered',
          orderedAt: order.createdAt,
          shipmentId: shipment ? shipment.id : null,
          distributor: shipment ? shipment.distributor.name : (item.distributor ?? null),
        });
      }
    }
    rows.sort((a, b) => a.orderedAt - b.orderedAt || a.deliveryId - b.deliveryId);
    return rows;
  }

  function shipmentView(shipment) {
    const order = orderOf(shipment);
    const items = order.items
      .filter((item) => item.shipmentId === shipment.id)
      .map((item) => ({
        deliveryId: item.id,
        productId: item.productId,
        productName: item.productName,
        quantity: item.quantity,
        totalPrice: Math.round(item.quantity * item.unitPrice * 100) / 100,
      }));
    return {
      shipmentId: shipment.id,
      orderId: order.id,
      customerId: order.userId,
      customerName: order.customerName,
      distributor: shipment.distributor,
      status: shipment.status,
      completed: shipment.status === 'delivered',
      deliveryAddress: order.deliveryAddress,
      orderedAt: order.createdAt,
      updatedAt: shipment.updatedAt,
      totalPrice: Math.round(items.reduce((sum, item) => sum + item.totalPrice, 0) * 100) / 100,
      items,
    };
  }

  return {
    orders,

    // Test helper: adds an order with its items.
    // withShipments: true splits it into one shipment per item "distributor" (default
    // "Distributor A"), each with the order's status, like the real order code will.
    addOrder({
      status = 'processing',
      items = [{ quantity: 1, unitPrice: 10 }],
      withShipments = false,
      ...rest
    } = {}) {
      const id = orders.length + 1;
      const order = {
        id,
        userId: 1,
        customerName: 'Ash Ketchum',
        status,
        deliveryAddress: 'Pallet Town, Route 1',
        totalPrice: items.reduce((sum, i) => sum + i.quantity * i.unitPrice, 0),
        createdAt: new Date(Date.UTC(2026, 10, id)),
        updatedAt: new Date(Date.UTC(2026, 10, id)),
        ...rest,
        items: items.map((item, index) => ({
          id: id * 100 + index,
          productId: index + 1,
          productName: `Card ${index + 1}`,
          ...item,
        })),
        shipments: [],
      };
      if (withShipments) {
        const names = [...new Set(order.items.map((item) => item.distributor ?? 'Distributor A'))];
        for (const name of names) {
          const shipment = {
            id: nextShipmentId++,
            orderId: id,
            distributor: { id: names.indexOf(name) + 1, name },
            status,
            updatedAt: order.updatedAt,
          };
          order.shipments.push(shipment);
          for (const item of order.items) {
            if ((item.distributor ?? 'Distributor A') === name) item.shipmentId = shipment.id;
          }
        }
      }
      orders.push(order);
      return order;
    },

    async list({ status = null, skip, take }) {
      const rows = deliveryRows().filter((row) => status === null || row.status === status);
      return { items: rows.slice(skip, skip + take), total: rows.length };
    },

    async listShipments({ status = null, skip, take }) {
      const found = allShipments()
        .filter((s) => orderOf(s).status !== 'cancelled')
        .filter((s) => (status === null ? s.status !== 'cancelled' : s.status === status))
        .sort((a, b) => orderOf(a).createdAt - orderOf(b).createdAt || a.id - b.id);
      return { items: found.slice(skip, skip + take).map(shipmentView), total: found.length };
    },

    async getShipment(id) {
      const shipment = allShipments().find((s) => s.id === id);
      return shipment ? shipmentView(shipment) : null;
    },

    async findShipment(id) {
      const shipment = allShipments().find((s) => s.id === id);
      if (!shipment) return null;
      return {
        id: shipment.id,
        orderId: shipment.orderId,
        status: shipment.status,
        order: { status: orderOf(shipment).status },
      };
    },

    async changeShipmentStatus(id, fromStatus, toStatus) {
      const shipment = allShipments().find((s) => s.id === id);
      if (!shipment) return 'conflict';
      const order = orderOf(shipment);
      if (order.status === 'cancelled') return 'cancelled';
      if (shipment.status !== fromStatus) return 'conflict';
      shipment.status = toStatus;
      shipment.updatedAt = new Date();
      order.status = deriveOrderStatus(
        shipmentsOf(order).map((s) => s.status),
        order.status,
      );
      return 'changed';
    },

    async findOrder(id) {
      const order = orders.find((o) => o.id === id);
      if (!order) return null;
      return {
        id: order.id,
        userId: order.userId,
        status: order.status,
        shipments: shipmentsOf(order).map((s) => ({ status: s.status })),
      };
    },

    async changeStatus(id, fromStatus, toStatus) {
      const order = orders.find((o) => o.id === id);
      if (!order || order.status !== fromStatus) return 'conflict';
      const live = shipmentsOf(order).filter((s) => s.status !== 'cancelled');
      if (live.some((s) => s.status !== fromStatus)) return 'partly_shipped';
      for (const shipment of live) {
        shipment.status = toStatus;
        shipment.updatedAt = new Date();
      }
      order.status = toStatus;
      order.updatedAt = new Date();
      return 'changed';
    },

    async getOrder(id) {
      const order = orders.find((o) => o.id === id);
      if (!order) return null;
      const { items, customerName, shipments, ...rest } = order;
      return rest;
    },
  };
}

module.exports = { createInMemoryDeliveryRepository };
