import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test } from 'vitest';
import { api, customer, deferred, failure, success } from '../test/api-fixture.js';
import { renderShop } from '../test/render-shop.jsx';

const manager = { ...customer, id: 7, name: 'Demo Manager', email: 'pm@pokeshop.test', role: 'product_manager' };
const address = 'Demo Customer, 12 Sample Street, Istanbul 34710';
const kadikoy = { id: 1, name: 'Kadikoy Collectibles' };
const moda = { id: 2, name: 'Moda Card House' };

// rows like GET /api/shipments sends them: one row per distributor of an order, oldest order first.
// Order 1004 has cards of two distributors, so it has two shipments.
function fakeShipments({ totalPages = 1 } = {}) {
  const shipments = [
    { shipmentId: 2, orderId: 1002, customerId: 99, customerName: 'Demo Customer', distributor: kadikoy, status: 'in_transit', completed: false,
      deliveryAddress: address, orderedAt: '2026-11-09T09:05:00Z', totalPrice: 22.5,
      items: [{ deliveryId: 3, productId: 173, productName: 'Pikachu', quantity: 1, totalPrice: 22.5 }] },
    { shipmentId: 4, orderId: 1004, customerId: 99, customerName: 'Demo Customer', distributor: kadikoy, status: 'processing', completed: false,
      deliveryAddress: address, orderedAt: '2026-11-20T10:00:00Z', totalPrice: 45,
      items: [{ deliveryId: 5, productId: 173, productName: 'Pikachu', quantity: 2, totalPrice: 45 }] },
    { shipmentId: 5, orderId: 1004, customerId: 99, customerName: 'Demo Customer', distributor: moda, status: 'processing', completed: false,
      deliveryAddress: address, orderedAt: '2026-11-20T10:00:00Z', totalPrice: 79.8,
      items: [
        { deliveryId: 6, productId: 193, productName: 'Mew ex', quantity: 1, totalPrice: 19.9 },
        { deliveryId: 7, productId: 198, productName: 'Venusaur ex', quantity: 1, totalPrice: 59.9 },
      ] },
  ];
  api.overrides.set('GET /api/shipments', ({ url }) => {
    const query = new URL(url, 'http://shop.test').searchParams;
    const status = query.get('status');
    const rows = status ? shipments.filter(row => row.status === status) : shipments;
    return success({ shipments: rows, pagination: { page: Number(query.get('page')), limit: 20, total: rows.length, totalPages } });
  });
  return shipments;
}

// the server saves the new status and answers with the whole shipment
function answerWith(shipment) {
  return ({ body }) => {
    Object.assign(shipment, { status: body.status, completed: body.status === 'delivered' });
    return success({ shipment: { ...shipment } });
  };
}

// a longer list: shipments 1 to `count` are all processing and the API sends 20 of them per page
function fakeLongList(count) {
  const shipments = [];
  for (let id = 1; id <= count; id++) {
    const shipment = { shipmentId: id, orderId: 2000 + id, customerId: 99, customerName: 'Demo Customer', distributor: kadikoy, status: 'processing',
      completed: false, deliveryAddress: address, orderedAt: '2026-11-20T10:00:00Z', totalPrice: 22.5,
      items: [{ deliveryId: 3000 + id, productId: 173, productName: 'Pikachu', quantity: 1, totalPrice: 22.5 }] };
    shipments.push(shipment);
    api.overrides.set(`PATCH /api/shipments/${id}/status`, answerWith(shipment));
  }
  api.overrides.set('GET /api/shipments', ({ url }) => {
    const query = new URL(url, 'http://shop.test').searchParams;
    const page = Number(query.get('page'));
    const rows = query.get('status') ? shipments.filter(row => row.status === query.get('status')) : shipments;
    return success({
      shipments: rows.slice((page - 1) * 20, page * 20),
      pagination: { page, limit: 20, total: rows.length, totalPages: Math.ceil(rows.length / 20) },
    });
  });
  return shipments;
}

// the shipment IDs on the screen
function shipmentIds() {
  return screen.getAllByRole('rowheader').map(cell => Number(cell.textContent));
}

// every number from `first` to `last`
function numbers(first, last) {
  return Array.from({ length: last - first + 1 }, (_, index) => first + index);
}

// opens the delivery list with the filter "Processing" and waits for its rows
async function openProcessing(user) {
  renderShop('/deliveries');
  await user.click(await screen.findByRole('button', { name: 'Processing' }));
  await screen.findAllByRole('rowheader');
}

function markButton(id) {
  return screen.getByRole('button', { name: `Mark in transit: shipment #${id}, order #${2000 + id}, Kadikoy Collectibles` });
}

// the order number of every row, it is the cell after the shipment ID (the order date is under it)
function orderCells() {
  return screen.getAllByRole('rowheader').map(cell => cell.nextSibling.textContent.match(/#\d+/)[0]);
}

test('a customer cannot open the delivery list', async () => {
  api.signIn(customer);
  renderShop('/deliveries');
  expect(await screen.findByRole('heading', { name: 'Product manager access required' })).toBeTruthy();
  expect(api.calls.some(call => call.path === '/api/shipments')).toBe(false);
});

test('the delivery list shows every shipment with its cards and filters by status', async () => {
  const user = userEvent.setup();
  api.signIn(manager);
  fakeShipments();
  renderShop('/deliveries');
  await screen.findAllByRole('rowheader');
  expect(orderCells()).toEqual(['#1002', '#1004', '#1004']);
  const first = screen.getAllByRole('row')[1];
  // the fields requirement 12 asks for, the delivery ID and product ID are under each card
  expect(within(first).getByRole('rowheader').textContent).toBe('2');
  expect(within(first).getByText('Nov 9, 2026')).toBeTruthy();
  expect(within(first).getByText('ID 99')).toBeTruthy();
  expect(within(first).getByText('Kadikoy Collectibles')).toBeTruthy();
  expect(within(first).getByText('Pikachu × 1')).toBeTruthy();
  expect(within(first).getByText('Product ID 173 · Delivery ID 3')).toBeTruthy();
  expect(within(first).getByText('In transit')).toBeTruthy();
  expect(within(first).getByText('$22.50')).toBeTruthy();
  expect(within(first).getByText(address)).toBeTruthy();
  expect(within(first).getByText('No')).toBeTruthy();
  // one shipment can carry more than one card
  const third = screen.getAllByRole('row')[3];
  expect(within(third).getAllByRole('listitem').map(item => item.firstChild.textContent)).toEqual(['Mew ex', 'Venusaur ex']);
  expect(within(third).getByText('Moda Card House')).toBeTruthy();
  expect(within(third).getByText('$79.80')).toBeTruthy();
  expect(api.calls.find(call => call.path === '/api/shipments').options.headers.Authorization).toBe('Bearer token:7');

  await user.click(screen.getByRole('button', { name: 'Processing' }));
  await waitFor(() => expect(orderCells()).toEqual(['#1004', '#1004']));
  expect(api.calls.filter(call => call.path === '/api/shipments').at(-1).url).toContain('status=processing');
  await user.click(screen.getByRole('button', { name: 'Delivered' }));
  expect(await screen.findByRole('heading', { name: 'No shipments are delivered' })).toBeTruthy();
});

test('marking a shipment in transit does not move the other shipment of the same order', async () => {
  const user = userEvent.setup();
  api.signIn(manager);
  const shipments = fakeShipments();
  api.overrides.set('PATCH /api/shipments/4/status', answerWith(shipments[1]));
  renderShop('/deliveries');
  await user.click(await screen.findByRole('button', { name: 'Mark in transit: shipment #4, order #1004, Kadikoy Collectibles' }));
  expect(await screen.findByText('Shipment #4 (order #1004) is now in transit.')).toBeTruthy();
  const call = api.calls.find(call => call.method === 'PATCH');
  expect(call.path).toBe('/api/shipments/4/status');
  expect(call.body).toEqual({ status: 'in_transit' });
  const [, , second, third] = screen.getAllByRole('row');
  expect(within(second).getByText('In transit')).toBeTruthy();
  expect(within(second).getByRole('button', { name: 'Mark delivered: shipment #4, order #1004, Kadikoy Collectibles' })).toBeTruthy();
  // the cards of the other distributor are still waiting
  expect(within(third).getByText('Processing')).toBeTruthy();
  expect(within(third).getByRole('button', { name: 'Mark in transit: shipment #5, order #1004, Moda Card House' })).toBeTruthy();
});

test('a delivered shipment has no next step', async () => {
  const user = userEvent.setup();
  api.signIn(manager);
  const shipments = fakeShipments();
  api.overrides.set('PATCH /api/shipments/2/status', answerWith(shipments[0]));
  renderShop('/deliveries');
  await user.click(await screen.findByRole('button', { name: 'Mark delivered: shipment #2, order #1002, Kadikoy Collectibles' }));
  expect(await screen.findByText('Shipment #2 (order #1002) is now delivered.')).toBeTruthy();
  const row = screen.getAllByRole('row')[1];
  expect(within(row).getByText('Delivered')).toBeTruthy();
  expect(within(row).getByText('Yes')).toBeTruthy();
  expect(within(row).queryByRole('button')).toBeNull();
});

test('a refused status change shows the reason and loads the list again', async () => {
  const user = userEvent.setup();
  api.signIn(manager);
  const shipments = fakeShipments();
  api.overrides.set('PATCH /api/shipments/5/status', () => {
    // the customer cancelled the order a moment ago, so both of its shipments leave the list
    shipments.splice(1, 2);
    return failure('The order of this shipment was cancelled', 409);
  });
  renderShop('/deliveries');
  await user.click(await screen.findByRole('button', { name: 'Mark in transit: shipment #5, order #1004, Moda Card House' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Shipment #5: The order of this shipment was cancelled');
  await waitFor(() => expect(orderCells()).toEqual(['#1002']));
});

test('a long delivery list has pages', async () => {
  const user = userEvent.setup();
  api.signIn(manager);
  fakeShipments({ totalPages: 2 });
  renderShop('/deliveries');
  expect(await screen.findByText('Page 1 of 2')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Previous' }).disabled).toBe(true);
  await user.click(screen.getByRole('button', { name: 'Next' }));
  expect(await screen.findByText('Page 2 of 2')).toBeTruthy();
  expect(api.calls.filter(call => call.path === '/api/shipments').at(-1).url).toContain('page=2');
  expect(screen.getByRole('button', { name: 'Next' }).disabled).toBe(true);
});

test('a shipment that leaves the filter does not make the next page skip another one', async () => {
  const user = userEvent.setup();
  api.signIn(manager);
  fakeLongList(41);
  await openProcessing(user);
  expect(shipmentIds()).toEqual(numbers(1, 20));
  await user.click(markButton(1));
  expect(await screen.findByText('Shipment #1 (order #2001) is now in transit.')).toBeTruthy();
  // shipment 1 is not processing any more, so the first one of page 2 moves up to this page
  await waitFor(() => expect(shipmentIds()).toEqual(numbers(2, 21)));
  await user.click(screen.getByRole('button', { name: 'Next' }));
  await screen.findByText('Page 2 of 2');
  expect(shipmentIds()).toEqual(numbers(22, 41));
});

test('the page before is shown when the last shipment of the last page leaves the filter', async () => {
  const user = userEvent.setup();
  api.signIn(manager);
  fakeLongList(21);
  await openProcessing(user);
  await user.click(screen.getByRole('button', { name: 'Next' }));
  await screen.findByText('Page 2 of 2');
  expect(shipmentIds()).toEqual([21]);
  await user.click(markButton(21));
  expect(await screen.findByText('Shipment #21 (order #2021) is now in transit.')).toBeTruthy();
  await waitFor(() => expect(shipmentIds()).toEqual(numbers(1, 20)));
  // 20 shipments fit on one page
  expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
});

test('the pages and the other buttons wait until the moved shipment is saved', async () => {
  const user = userEvent.setup();
  api.signIn(manager);
  const shipments = fakeLongList(41);
  const saved = deferred();
  api.overrides.set('PATCH /api/shipments/1/status', context => saved.promise.then(() => answerWith(shipments[0])(context)));
  await openProcessing(user);
  const loads = () => api.calls.filter(call => call.path === '/api/shipments').length;
  const before = loads();
  await user.click(markButton(1));
  // opening page 2 now would skip the shipment that is about to move up from it
  expect(screen.getByRole('button', { name: 'Next' }).disabled).toBe(true);
  expect(markButton(2).disabled).toBe(true);
  expect(loads()).toBe(before);

  // the rows stay on the screen while the page is loaded again
  const loaded = deferred();
  const list = api.overrides.get('GET /api/shipments');
  api.overrides.set('GET /api/shipments', context => loaded.promise.then(() => list(context)));
  saved.resolve();
  expect(await screen.findByText('Shipment #1 (order #2001) is now in transit.')).toBeTruthy();
  await waitFor(() => expect(loads()).toBe(before + 1));
  expect(shipmentIds()).toEqual(numbers(1, 20));
  expect(screen.getByRole('button', { name: 'Next' }).disabled).toBe(true);
  loaded.resolve();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Next' }).disabled).toBe(false));
  expect(shipmentIds()).toEqual(numbers(2, 21));
  expect(markButton(2).disabled).toBe(false);
});

test('a status change that could not be saved leaves the list as it is', async () => {
  const user = userEvent.setup();
  api.signIn(manager);
  fakeLongList(21);
  api.overrides.set('PATCH /api/shipments/1/status', failure('The shop is temporarily unavailable', 503));
  await openProcessing(user);
  await user.click(markButton(1));
  expect((await screen.findByRole('alert')).textContent).toBe('Shipment #1: The shop is temporarily unavailable');
  expect(shipmentIds()).toEqual(numbers(1, 20));
  // it can be tried again
  expect(markButton(1).disabled).toBe(false);
  expect(screen.getByRole('button', { name: 'Next' }).disabled).toBe(false);
});
