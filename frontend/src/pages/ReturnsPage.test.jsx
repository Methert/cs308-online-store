import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { formatDate } from '../state/orders.js';
import { api, customer, failure, success } from '../test/api-fixture.js';
import { renderShop } from '../test/render-shop.jsx';

const salesManager = { ...customer, id: 8, name: 'Sales Manager', email: 'sales@pokeshop.test', role: 'sales_manager' };

// return requests the way GET /api/returns sends them: database column names, newest first
function fakeReturns() {
  const buyer = { user_id: 99, customer_name: 'Demo Customer', customer_email: 'customer@pokeshop.test' };
  const returns = [
    { id: 13, order_item_id: 502, quantity: 2, unit_price: '19.90', refund_amount: '39.80', status: 'requested', reason: null,
      created_at: '2026-12-02T08:30:00.000Z', reviewed_at: null, product_id: 193, order_id: 1001, ...buyer },
    { id: 12, order_item_id: 501, quantity: 1, unit_price: '28.90', refund_amount: '28.90', status: 'requested', reason: 'The card arrived bent',
      created_at: '2026-12-01T10:00:00.000Z', reviewed_at: null, product_id: 166, order_id: 1001, ...buyer },
    // product 999 was taken off sale, so it is not one of the shop's cards
    // it was bought with 20% off (22.50 -> 18.00), so the refund is 18.00 and not 22.50
    { id: 9, order_item_id: 498, quantity: 1, unit_price: '18.00', refund_amount: '18.00', status: 'approved', reason: 'Wrong card',
      created_at: '2026-11-20T12:00:00.000Z', reviewed_at: '2026-11-22T12:00:00.000Z', product_id: 999, order_id: 1002, ...buyer },
  ];
  api.overrides.set('GET /api/returns', () => success({ returns }));
  return returns;
}

// the number of every return request in the table
function returnNumbers() {
  return screen.getAllByRole('rowheader').map(cell => cell.textContent);
}

function returnCalls() {
  return api.calls.filter(call => call.path === '/api/returns');
}

test('a customer cannot open the return requests', async () => {
  api.signIn(customer);
  renderShop('/returns');
  expect(await screen.findByRole('heading', { name: 'Sales manager access required' })).toBeTruthy();
  expect(returnCalls()).toHaveLength(0);
});

test('the waiting return requests are shown first and the filters need no new request', async () => {
  const user = userEvent.setup();
  api.signIn(salesManager);
  fakeReturns();
  renderShop('/returns');
  await screen.findAllByRole('rowheader');
  expect(returnNumbers()).toEqual(['#13', '#12']);
  expect(returnCalls()[0].options.headers.Authorization).toBe('Bearer token:8');
  const [, first, second] = screen.getAllByRole('row');
  // the API sends the product ID, the name comes from the shop's cards
  expect(within(first).getByText('Mew ex')).toBeTruthy();
  expect(within(first).getByText('$39.80')).toBeTruthy();
  expect(within(first).getByText('No reason given')).toBeTruthy();
  expect(within(second).getByText('Bulbasaur')).toBeTruthy();
  expect(within(second).getByText('The card arrived bent')).toBeTruthy();
  expect(within(second).getByText('ID 99')).toBeTruthy();
  expect(within(second).getByText('ID 166')).toBeTruthy();

  const loads = returnCalls().length;
  await user.click(screen.getByRole('button', { name: 'All' }));
  expect(returnNumbers()).toEqual(['#13', '#12', '#9']);
  expect(returnCalls()).toHaveLength(loads);
  // a decided request has no buttons, and a card that is not in the shop any more is shown with its ID
  const decided = screen.getAllByRole('row')[3];
  expect(within(decided).queryByRole('button')).toBeNull();
  expect(within(decided).getByText('Card #999')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Rejected' }));
  expect(screen.getByRole('heading', { name: 'No rejected returns' })).toBeTruthy();
});

test('each return shows the price paid per card, the refund and the decision', async () => {
  const user = userEvent.setup();
  api.signIn(salesManager);
  const returns = fakeReturns();
  renderShop('/returns');
  await screen.findAllByRole('rowheader');
  // the refund is the quantity times the price the customer paid per card (Req. 16)
  const waiting = screen.getAllByRole('row')[1];
  expect(within(waiting).getByText('$19.90')).toBeTruthy();
  expect(within(waiting).getByText('$39.80')).toBeTruthy();
  expect(within(waiting).getByText('2 × $19.90')).toBeTruthy();
  expect(within(waiting).getByText('Requested')).toBeTruthy();
  // nobody decided it yet, so it has no date
  expect(within(waiting).queryByText(/^on /)).toBeNull();

  await user.click(screen.getByRole('button', { name: 'All' }));
  const decided = screen.getAllByRole('row')[3];
  // bought with a discount: the price paid and the refund are the same amount
  expect(within(decided).getAllByText('$18.00')).toHaveLength(2);
  expect(within(decided).getByText('1 × $18.00')).toBeTruthy();
  expect(within(decided).getByText('Approved')).toBeTruthy();
  expect(within(decided).getByText(`on ${formatDate(returns[2].reviewed_at)}`)).toBeTruthy();
});

test('approving a return refunds the customer and loads the shop stock again', async () => {
  const user = userEvent.setup();
  api.signIn(salesManager);
  fakeReturns();
  api.overrides.set('PATCH /api/returns/12', ({ body }) => success({ id: 12, action: body.action, status: 'approved' }));
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  renderShop('/returns');
  await user.click(await screen.findByRole('button', { name: 'Approve refund: return #12, Bulbasaur' }));
  expect(await screen.findByText('Return #12 was approved. $28.90 goes back to Demo Customer.')).toBeTruthy();
  expect(confirm.mock.calls[0][0]).toContain('Demo Customer gets $28.90 back and 1 × Bulbasaur goes back into stock');
  const call = api.calls.find(call => call.method === 'PATCH');
  expect(call.path).toBe('/api/returns/12');
  expect(call.body).toEqual({ action: 'approve' });
  // it does not wait any more, so it moves to the approved requests
  expect(returnNumbers()).toEqual(['#13']);
  await user.click(screen.getByRole('button', { name: 'Approved' }));
  expect(returnNumbers()).toEqual(['#12', '#9']);
  const row = screen.getAllByRole('row')[1];
  expect(within(row).getByText('Approved')).toBeTruthy();
  // the date of the decision is today
  expect(within(row).getByText(`on ${formatDate(new Date().toISOString())}`)).toBeTruthy();
  expect(within(row).queryByRole('button')).toBeNull();
  // the card is back in stock, so the shop loads its products again
  expect(api.calls.slice(api.calls.indexOf(call)).some(later => later.path === '/api/products')).toBe(true);
});

test('a return is only rejected after the manager confirms it', async () => {
  const user = userEvent.setup();
  api.signIn(salesManager);
  fakeReturns();
  api.overrides.set('PATCH /api/returns/13', ({ body }) => success({ id: 13, action: body.action, status: 'rejected' }));
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  renderShop('/returns');
  const reject = await screen.findByRole('button', { name: 'Reject: return #13, Mew ex' });
  await user.click(reject);
  expect(api.calls.some(call => call.method === 'PATCH')).toBe(false);

  confirm.mockReturnValue(true);
  await user.click(reject);
  expect(await screen.findByText('Return #13 was rejected.')).toBeTruthy();
  expect(api.calls.find(call => call.method === 'PATCH').body).toEqual({ action: 'reject' });
  await user.click(screen.getByRole('button', { name: 'Rejected' }));
  expect(returnNumbers()).toEqual(['#13']);
});

test('a return that was already decided shows the reason and loads the list again', async () => {
  const user = userEvent.setup();
  api.signIn(salesManager);
  const returns = fakeReturns();
  api.overrides.set('PATCH /api/returns/12', () => {
    // it was approved in another tab a moment ago
    returns[1].status = 'approved';
    return failure('Return request is already resolved', 409);
  });
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  renderShop('/returns');
  await user.click(await screen.findByRole('button', { name: 'Reject: return #12, Bulbasaur' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Return #12: Return request is already resolved');
  await waitFor(() => expect(returnNumbers()).toEqual(['#13']));
});

test('return requests that could not be loaded can be loaded again', async () => {
  const user = userEvent.setup();
  api.signIn(salesManager);
  api.overrides.set('GET /api/returns', failure('The database is not reachable', 503));
  renderShop('/returns');
  expect((await screen.findByRole('alert')).textContent).toContain('Return requests could not be loaded. The database is not reachable');
  fakeReturns();
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(returnNumbers()).toEqual(['#13', '#12']));
});
