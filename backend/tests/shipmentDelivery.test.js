// Delivery list and status update per shipment (Sprint 4 Review):
//   GET /api/shipments, PATCH /api/shipments/:id/status, shipment fields in GET /api/deliveries,
//   and PATCH /api/orders/:id/status on an order that is split into shipments.
const request = require('supertest');
const { createTestApp } = require('./helpers/testApp');
const { deriveOrderStatus } = require('../src/repositories/delivery.repository');
const { ROLES } = require('../src/constants/roles');

function setup() {
  const ctx = createTestApp();
  const pm = ctx.bearerFor(ROLES.PRODUCT_MANAGER);
  return { ...ctx, pm };
}

// An order with two cards from two distributors, so two shipments (ids 1 and 2).
function twoDistributorOrder(deliveries, status = 'processing') {
  return deliveries.addOrder({
    status,
    withShipments: true,
    items: [
      { quantity: 1, unitPrice: 20, distributor: 'Kadikoy Collectibles' },
      { quantity: 2, unitPrice: 5, distributor: 'Anatolia TCG Supply' },
    ],
  });
}

function moveShipment(app, auth, id, status) {
  return request(app)
    .patch(`/api/shipments/${id}/status`)
    .set('Authorization', auth)
    .send({ status });
}

describe('deriveOrderStatus', () => {
  test.each([
    [['processing', 'processing'], 'processing'],
    [['in_transit', 'processing'], 'in_transit'],
    [['delivered', 'processing'], 'in_transit'],
    [['delivered', 'in_transit'], 'in_transit'],
    [['delivered', 'delivered'], 'delivered'],
    [['delivered', 'cancelled'], 'delivered'],
  ])('shipments %p make the order %s', (statuses, expected) => {
    expect(deriveOrderStatus(statuses, 'processing')).toBe(expected);
  });

  test('with no shipments (or only cancelled ones) the order keeps its status', () => {
    expect(deriveOrderStatus([], 'in_transit')).toBe('in_transit');
    expect(deriveOrderStatus(['cancelled'], 'processing')).toBe('processing');
  });
});

describe('GET /api/shipments', () => {
  test('lists one row per shipment with its cards and distributor', async () => {
    const { app, pm, deliveries } = setup();
    twoDistributorOrder(deliveries);

    const res = await request(app).get('/api/shipments').set('Authorization', pm);

    expect(res.status).toBe(200);
    expect(res.body.data.shipments).toEqual([
      {
        shipmentId: 1,
        orderId: 1,
        customerId: 1,
        customerName: 'Ash Ketchum',
        distributor: { id: 1, name: 'Kadikoy Collectibles' },
        status: 'processing',
        completed: false,
        deliveryAddress: 'Pallet Town, Route 1',
        orderedAt: expect.any(String),
        updatedAt: expect.any(String),
        totalPrice: 20,
        items: [
          { deliveryId: 100, productId: 1, productName: 'Card 1', quantity: 1, totalPrice: 20 },
        ],
      },
      expect.objectContaining({
        shipmentId: 2,
        distributor: { id: 2, name: 'Anatolia TCG Supply' },
        totalPrice: 10,
      }),
    ]);
    expect(res.body.data.pagination).toEqual({ page: 1, limit: 20, total: 2, totalPages: 1 });
  });

  test('filters by shipment status and leaves cancelled orders out', async () => {
    const { app, pm, deliveries } = setup();
    twoDistributorOrder(deliveries);
    deliveries.addOrder({ status: 'cancelled', withShipments: true });
    await moveShipment(app, pm, 1, 'in_transit');

    const inTransit = await request(app)
      .get('/api/shipments?status=in_transit')
      .set('Authorization', pm);
    const all = await request(app).get('/api/shipments').set('Authorization', pm);

    expect(inTransit.body.data.shipments.map((s) => s.shipmentId)).toEqual([1]);
    expect(all.body.data.pagination.total).toBe(2);
  });

  test('rejects an unknown status filter', async () => {
    const { app, pm } = setup();

    const res = await request(app).get('/api/shipments?status=lost').set('Authorization', pm);

    expect(res.status).toBe(400);
  });
});

describe('GET /api/deliveries with shipments', () => {
  test('each row says its shipment, distributor and the shipment status', async () => {
    const { app, pm, deliveries } = setup();
    twoDistributorOrder(deliveries);
    await moveShipment(app, pm, 2, 'in_transit');

    const res = await request(app).get('/api/deliveries').set('Authorization', pm);

    expect(
      res.body.data.deliveries.map((d) => [d.shipmentId, d.distributor, d.status, d.completed]),
    ).toEqual([
      [1, 'Kadikoy Collectibles', 'processing', false],
      [2, 'Anatolia TCG Supply', 'in_transit', false],
    ]);
  });
});

describe('PATCH /api/shipments/:id/status', () => {
  test('moves one shipment; the other stays and the order becomes in_transit', async () => {
    const { app, pm, deliveries } = setup();
    const order = twoDistributorOrder(deliveries);

    const res = await moveShipment(app, pm, 1, 'in_transit');

    expect(res.status).toBe(200);
    expect(res.body.data.shipment).toMatchObject({ shipmentId: 1, status: 'in_transit' });
    expect(order.shipments[1].status).toBe('processing');
    expect(order.status).toBe('in_transit');
  });

  test('the order is delivered only when every shipment is delivered', async () => {
    const { app, pm, deliveries } = setup();
    const order = twoDistributorOrder(deliveries);

    await moveShipment(app, pm, 1, 'in_transit');
    await moveShipment(app, pm, 1, 'delivered');
    expect(order.status).toBe('in_transit');
    await moveShipment(app, pm, 2, 'in_transit');
    await moveShipment(app, pm, 2, 'delivered');

    expect(order.status).toBe('delivered');
  });

  test('a shipment cannot skip a step or go back', async () => {
    const { app, pm, deliveries } = setup();
    twoDistributorOrder(deliveries);

    const skip = await moveShipment(app, pm, 1, 'delivered');
    await moveShipment(app, pm, 1, 'in_transit');
    const again = await moveShipment(app, pm, 1, 'in_transit');

    expect(skip.status).toBe(409);
    expect(skip.body.error).toBe('A shipment in "processing" can only move to "in_transit"');
    expect(again.status).toBe(409);
    expect(again.body.error).toBe('The shipment is already in_transit');
  });

  test('a delivered shipment cannot change any more', async () => {
    const { app, pm, deliveries } = setup();
    twoDistributorOrder(deliveries, 'delivered');

    const res = await moveShipment(app, pm, 1, 'in_transit');

    expect(res.status).toBe(409);
    expect(res.body.error).toBe('The shipment is already delivered');
  });

  test('a shipment of a cancelled order cannot be shipped', async () => {
    const { app, pm, deliveries } = setup();
    const order = twoDistributorOrder(deliveries);
    order.status = 'cancelled';

    const res = await moveShipment(app, pm, 1, 'in_transit');

    expect(res.status).toBe(409);
    expect(res.body.error).toBe('The order of this shipment was cancelled');
  });

  test('if the customer cancels between our read and our update, answers 409', async () => {
    const { app, pm, deliveries } = setup();
    const order = twoDistributorOrder(deliveries);
    const realChange = deliveries.changeShipmentStatus;
    deliveries.changeShipmentStatus = async (...args) => {
      order.status = 'cancelled';
      return realChange(...args);
    };

    const res = await moveShipment(app, pm, 1, 'in_transit');

    expect(res.status).toBe(409);
    expect(order.shipments[0].status).toBe('processing');
  });

  test('404 for an unknown shipment, 400 for a bad id or status', async () => {
    const { app, pm } = setup();

    expect((await moveShipment(app, pm, 99, 'in_transit')).status).toBe(404);
    expect((await moveShipment(app, pm, 'abc', 'in_transit')).body).toEqual({
      error: 'Shipment id must be a positive whole number',
    });
    expect((await moveShipment(app, pm, 1, 'cancelled')).status).toBe(400);
  });
});

describe('PATCH /api/orders/:id/status on an order with shipments', () => {
  test('moves every shipment of the order together', async () => {
    const { app, pm, deliveries } = setup();
    const order = twoDistributorOrder(deliveries);

    const res = await request(app)
      .patch('/api/orders/1/status')
      .set('Authorization', pm)
      .send({ status: 'in_transit' });

    expect(res.status).toBe(200);
    expect(order.shipments.map((s) => s.status)).toEqual(['in_transit', 'in_transit']);
  });

  test('a partly shipped order must be moved per shipment (409)', async () => {
    const { app, pm, deliveries } = setup();
    twoDistributorOrder(deliveries);
    await moveShipment(app, pm, 1, 'in_transit');

    const res = await request(app)
      .patch('/api/orders/1/status')
      .set('Authorization', pm)
      .send({ status: 'delivered' });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/partly shipped/);
  });
});
