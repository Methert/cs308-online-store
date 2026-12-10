// Tests for splitting an order into one shipment per distributor (src/db/shipments.js).
const { createShipmentsForOrder } = require('../src/db/shipments');

// A fake transaction client: order items with their product's distributor, and a log of what
// the helper wrote.
function fakeTx(items) {
  let nextId = 100;
  const shipments = [];
  const assigned = [];
  const tx = {
    orderItem: {
      findMany: jest.fn(async () =>
        items.map(([id, distributorId]) => ({ id, product: { distributorId } })),
      ),
      updateMany: jest.fn(async ({ where, data }) => {
        assigned.push([data.shipmentId, where.id.in]);
        return { count: where.id.in.length };
      }),
    },
    shipment: {
      create: jest.fn(async ({ data }) => {
        const shipment = { id: (nextId += 1), ...data };
        shipments.push(shipment);
        return shipment;
      }),
    },
  };
  return { tx, shipments, assigned };
}

test('one shipment per distributor, and every item goes in its distributor’s shipment', async () => {
  const { tx, shipments, assigned } = fakeTx([
    [1, 7],
    [2, 3],
    [3, 7],
  ]);

  const result = await createShipmentsForOrder(tx, 42);

  expect(shipments.map((s) => [s.orderId, s.distributorId, s.status])).toEqual([
    [42, 3, 'processing'],
    [42, 7, 'processing'],
  ]);
  expect(assigned).toEqual([
    [101, [2]],
    [102, [1, 3]],
  ]);
  expect(result).toEqual(shipments);
  expect(tx.orderItem.findMany).toHaveBeenCalledWith(
    expect.objectContaining({ where: { orderId: 42 } }),
  );
});

test('a single distributor gives a single shipment', async () => {
  const { tx, shipments } = fakeTx([
    [1, 5],
    [2, 5],
  ]);
  await createShipmentsForOrder(tx, 1);
  expect(shipments).toHaveLength(1);
});

test('seeded orders can set the status and the date of their shipments', async () => {
  const { tx, shipments } = fakeTx([[1, 5]]);
  const createdAt = new Date('2026-11-01T10:00:00Z');
  await createShipmentsForOrder(tx, 1, { status: 'delivered', createdAt });
  expect(shipments[0]).toMatchObject({ status: 'delivered', createdAt });
});

test('an order without items gets no shipments', async () => {
  const { tx } = fakeTx([]);
  expect(await createShipmentsForOrder(tx, 1)).toEqual([]);
  expect(tx.shipment.create).not.toHaveBeenCalled();
});
