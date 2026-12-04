import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { api, customer, failure, success } from '../test/api-fixture.js';
import { renderShop } from '../test/render-shop.jsx';

const salesManager = { ...customer, id: 8, name: 'Sales Manager', email: 'sales@pokeshop.test', role: 'sales_manager' };

// return requests the way the page expects GET /api/returns to send them (see state/sales-api.js)
function fakeReturns() {
  const buyer = { id: 99, name: 'Demo Customer', email: 'customer@pokeshop.test' };
  const returns = [
    { id: 12, status: 'requested', quantity: 1, refundAmount: 28.9, reason: 'The card arrived bent', createdAt: '2026-12-01T10:00:00Z',
      orderId: 1001, customer: buyer, product: { id: 166, name: 'Bulbasaur' } },
    { id: 13, status: 'requested', quantity: 2, refundAmount: 39.8, reason: null, createdAt: '2026-12-02T08:30:00Z',
      orderId: 1001, customer: buyer, product: { id: 193, name: 'Mew ex' } },
    { id: 9, status: 'approved', quantity: 1, refundAmount: 22.5, reason: 'Wrong card', createdAt: '2026-11-20T12:00:00Z',
      orderId: 1002, customer: buyer, product: { id: 173, name: 'Pikachu' } },
  ];
  api.overrides.set('GET /api/returns', ({ url }) => {
    const query = new URL(url, 'http://shop.test').searchParams;
    const status = query.get('status');
    const rows = status ? returns.filter(row => row.status === status) : returns;
    return success({ returns: rows, pagination: { page: Number(query.get('page')), limit: 20, total: rows.length, totalPages: 1 } });
  });
  return returns;
}

// the number of every return request in the table
function returnNumbers() {
  return screen.getAllByRole('rowheader').map(cell => cell.textContent);
}

test('a customer cannot open the return requests', async () => {
  api.signIn(customer);
  renderShop('/returns');
  expect(await screen.findByRole('heading', { name: 'Sales manager access required' })).toBeTruthy();
  expect(api.calls.some(call => call.path === '/api/returns')).toBe(false);
});

test('the waiting return requests come first and can be filtered', async () => {
  const user = userEvent.setup();
  api.signIn(salesManager);
  fakeReturns();
  renderShop('/returns');
  await screen.findAllByRole('rowheader');
  expect(returnNumbers()).toEqual(['#12', '#13']);
  const call = api.calls.find(call => call.path === '/api/returns');
  expect(call.url).toContain('status=requested');
  expect(call.options.headers.Authorization).toBe('Bearer token:8');
  const [, first, second] = screen.getAllByRole('row');
  expect(within(first).getByText('$28.90')).toBeTruthy();
  expect(within(first).getByText('The card arrived bent')).toBeTruthy();
  expect(within(first).getByText('ID 99')).toBeTruthy();
  expect(within(first).getByText('ID 166')).toBeTruthy();
  expect(within(second).getByText('No reason given')).toBeTruthy();

  await user.click(screen.getByRole('button', { name: 'All' }));
  await waitFor(() => expect(returnNumbers()).toEqual(['#12', '#13', '#9']));
  expect(api.calls.filter(call => call.path === '/api/returns').at(-1).url).not.toContain('status=');
  // a decided request has no buttons
  expect(within(screen.getAllByRole('row')[3]).queryByRole('button')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Rejected' }));
  expect(await screen.findByRole('heading', { name: 'No rejected returns' })).toBeTruthy();
});

test('approving a return refunds the customer and loads the shop stock again', async () => {
  const user = userEvent.setup();
  api.signIn(salesManager);
  fakeReturns();
  api.overrides.set('PATCH /api/returns/12', ({ body }) => success({ returnRequest: { id: 12, status: body.status } }));
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  renderShop('/returns');
  await user.click(await screen.findByRole('button', { name: 'Approve refund: return #12, Bulbasaur' }));
  expect(await screen.findByText('Return #12 was approved. $28.90 goes back to Demo Customer.')).toBeTruthy();
  expect(confirm.mock.calls[0][0]).toContain('Demo Customer gets $28.90 back');
  const call = api.calls.find(call => call.method === 'PATCH');
  expect(call.path).toBe('/api/returns/12');
  expect(call.body).toEqual({ status: 'approved' });
  const row = screen.getAllByRole('row')[1];
  expect(within(row).getByText('Approved')).toBeTruthy();
  expect(within(row).queryByRole('button')).toBeNull();
  // the card is back in stock, so the shop loads its products again
  expect(api.calls.slice(api.calls.indexOf(call)).some(later => later.path === '/api/products')).toBe(true);
});

test('a return is only rejected after the manager confirms it', async () => {
  const user = userEvent.setup();
  api.signIn(salesManager);
  fakeReturns();
  api.overrides.set('PATCH /api/returns/13', ({ body }) => success({ returnRequest: { id: 13, status: body.status } }));
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  renderShop('/returns');
  const reject = await screen.findByRole('button', { name: 'Reject: return #13, Mew ex' });
  await user.click(reject);
  expect(api.calls.some(call => call.method === 'PATCH')).toBe(false);

  confirm.mockReturnValue(true);
  await user.click(reject);
  expect(await screen.findByText('Return #13 was rejected.')).toBeTruthy();
  expect(api.calls.find(call => call.method === 'PATCH').body).toEqual({ status: 'rejected' });
  expect(within(screen.getAllByRole('row')[2]).getByText('Rejected')).toBeTruthy();
});

test('a return that was already decided shows the reason and loads the list again', async () => {
  const user = userEvent.setup();
  api.signIn(salesManager);
  const returns = fakeReturns();
  api.overrides.set('PATCH /api/returns/12', () => {
    // it was approved in another tab a moment ago
    returns[0].status = 'approved';
    return failure('This return request was already decided', 409);
  });
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  renderShop('/returns');
  await user.click(await screen.findByRole('button', { name: 'Reject: return #12, Bulbasaur' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Return #12: This return request was already decided');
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
  await waitFor(() => expect(returnNumbers()).toEqual(['#12', '#13']));
});
