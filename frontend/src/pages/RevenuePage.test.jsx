import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test } from 'vitest';
import { lastDays } from '../state/sales-api.js';
import { api, customer, failure, success } from '../test/api-fixture.js';
import { renderShop } from '../test/render-shop.jsx';

const salesManager = { ...customer, id: 8, name: 'Sales Manager', email: 'sales@pokeshop.test', role: 'sales_manager' };

// the page expects GET /api/revenue to send rows like these (see state/sales-api.js)
function fakeRevenue(days) {
  api.overrides.set('GET /api/revenue', success({ days }));
}

// the number under a summary box label
function statValue(label) {
  return screen.getByText(label, { selector: '.stat p' }).nextSibling.textContent;
}

// the cells of the "Daily figures" table, one array per day
function dailyRows() {
  return screen.getAllByRole('rowheader').map(cell => [...cell.closest('tr').children].map(child => child.textContent));
}

function revenueCalls() {
  return api.calls.filter(call => call.path === '/api/revenue');
}

test('a customer cannot open the revenue page', async () => {
  api.signIn(customer);
  renderShop('/revenue');
  expect(await screen.findByRole('heading', { name: 'Sales manager access required' })).toBeTruthy();
  expect(revenueCalls()).toHaveLength(0);
});

test('revenue, cost and profit of the last 30 days are added up and drawn per day', async () => {
  api.signIn(salesManager);
  fakeRevenue([
    { date: '2026-11-05', revenue: 30, cost: 12 },
    { date: '2026-11-03', revenue: 45, cost: 20 },
    // no cost entered for this card: half of the price
    { date: '2026-11-03', revenue: 10, cost: null },
  ]);
  renderShop('/revenue');
  await screen.findByRole('img', { name: /Revenue and profit for each day/ });
  const range = lastDays(30);
  expect(revenueCalls()[0].url).toContain(`from=${range.from}&to=${range.to}`);
  expect(revenueCalls()[0].options.headers.Authorization).toBe('Bearer token:8');

  expect(statValue('Revenue')).toBe('$85.00');
  expect(statValue('Cost')).toBe('$37.00');
  expect(statValue('Profit')).toBe('$48.00');
  expect(statValue('Profit margin')).toBe('56%');
  expect(dailyRows()).toEqual([
    ['Nov 3, 2026', '$55.00', '$25.00', '$30.00'],
    ['Nov 5, 2026', '$30.00', '$12.00', '$18.00'],
  ]);
  const days = document.querySelectorAll('.chart-day');
  expect(days).toHaveLength(2);
  expect(days[0].querySelector('title').textContent).toBe('Nov 3: revenue $55.00, cost $25.00, profit $30.00');
});

test('a loss is named a loss and its bar goes below the zero line', async () => {
  api.signIn(salesManager);
  fakeRevenue([{ date: '2026-11-10', revenue: 20, cost: 35 }]);
  renderShop('/revenue');
  await screen.findByRole('img', { name: /Revenue and profit for each day/ });
  expect(screen.queryByText('Profit', { selector: '.stat p' })).toBeNull();
  expect(statValue('Loss')).toBe('$15.00');
  expect(screen.getByText('Loss', { selector: '.stat p' }).nextSibling.className).toBe('loss');
  expect(dailyRows()).toEqual([['Nov 10, 2026', '$20.00', '$35.00', '-$15.00']]);
  expect(document.querySelector('.chart-day title').textContent).toBe('Nov 10: revenue $20.00, cost $35.00, loss $15.00');

  // a bar path starts on the zero line ("M x,zeroY") and its first line goes to the value end ("V y")
  const ends = bar => document.querySelector(bar).getAttribute('d').match(/^M[\d.]+,([\d.]+) V([\d.]+)/).slice(1).map(Number);
  const [revenueZero, revenueEnd] = ends('.bar-revenue');
  const [profitZero, profitEnd] = ends('.bar-profit');
  expect(revenueEnd).toBeLessThan(revenueZero);
  expect(profitEnd).toBeGreaterThan(profitZero);
});

test('other days load their revenue, a wrong range is not sent', async () => {
  const user = userEvent.setup();
  api.signIn(salesManager);
  fakeRevenue([]);
  renderShop('/revenue');
  expect(await screen.findByRole('heading', { name: 'No sales in these days' })).toBeTruthy();

  fakeRevenue([{ date: '2026-10-12', revenue: 19.9, cost: 9.95 }]);
  const from = screen.getByLabelText('From');
  const to = screen.getByLabelText('To');
  await user.clear(from);
  await user.type(from, '2026-10-01');
  await user.clear(to);
  await user.type(to, '2026-10-31');
  await user.click(screen.getByRole('button', { name: 'Show revenue' }));
  await screen.findByRole('img', { name: /Revenue and profit for each day/ });
  expect(revenueCalls().at(-1).url).toContain('from=2026-10-01&to=2026-10-31');
  expect(statValue('Revenue')).toBe('$19.90');

  const sent = revenueCalls().length;
  await user.clear(to);
  await user.click(screen.getByRole('button', { name: 'Show revenue' }));
  expect(screen.getByRole('alert').textContent).toBe('Choose both days.');
  expect(revenueCalls()).toHaveLength(sent);
});

test('revenue that could not be loaded can be loaded again', async () => {
  const user = userEvent.setup();
  api.signIn(salesManager);
  api.overrides.set('GET /api/revenue', failure('The database is not reachable', 503));
  renderShop('/revenue');
  const error = await screen.findByRole('alert');
  expect(error.textContent).toContain('Revenue could not be loaded. The database is not reachable');
  fakeRevenue([{ date: '2026-11-03', revenue: 45, cost: 20 }]);
  await user.click(within(error).getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(statValue('Revenue')).toBe('$45.00'));
});
