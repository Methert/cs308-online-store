import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test } from 'vitest';
import { formatDate } from '../state/orders.js';
import { daysBetween, lastDays, shortDay } from '../state/sales-api.js';
import { api, customer, failure, success } from '../test/api-fixture.js';
import { renderShop } from '../test/render-shop.jsx';

const salesManager = { ...customer, id: 8, name: 'Sales Manager', email: 'sales@pokeshop.test', role: 'sales_manager' };

// GET /api/revenue sends the totals of the asked days, the page asks for one day at a time.
// sales has the days with orders, like { '2026-11-03': { revenue: 45, cost: 20 } }, the other days sold nothing.
function fakeRevenue(sales) {
  api.overrides.set('GET /api/revenue', ({ url }) => {
    const query = new URL(url, 'http://shop.test').searchParams;
    const day = sales[query.get('from')] ?? { revenue: 0, cost: 0 };
    return success({
      period: { from: query.get('from'), to: query.get('to') },
      revenue: day.revenue,
      cost: day.cost,
      profit: Math.round((day.revenue - day.cost) * 100) / 100,
      orderCount: day.revenue > 0 ? 1 : 0,
      itemsSold: day.revenue > 0 ? 1 : 0,
    });
  });
}

// the days the page shows when it opens (the last 30 days)
function firstDays() {
  const range = lastDays(30);
  return daysBetween(range.from, range.to);
}

// the number under a summary box label
function statValue(label) {
  return screen.getByText(label, { selector: '.stat p' }).nextSibling.textContent;
}

// the cells of the "Days with sales" table, one array per day
function dailyRows() {
  return screen.getAllByRole('rowheader').map(cell => [...cell.closest('tr').children].map(child => child.textContent));
}

function revenueCalls() {
  return api.calls.filter(call => call.path === '/api/revenue');
}

// the day that one revenue request asked for
function askedDay(call) {
  const query = new URL(call.url, 'http://shop.test').searchParams;
  // from and to are the same day
  expect(query.get('to')).toBe(query.get('from'));
  return query.get('from');
}

test('a customer cannot open the revenue page', async () => {
  api.signIn(customer);
  renderShop('/revenue');
  expect(await screen.findByRole('heading', { name: 'Sales manager access required' })).toBeTruthy();
  expect(revenueCalls()).toHaveLength(0);
});

test('the last 30 days are loaded one day at a time, added up and drawn', async () => {
  api.signIn(salesManager);
  const days = firstDays();
  fakeRevenue({ [days[0]]: { revenue: 55, cost: 25 }, [days[2]]: { revenue: 30, cost: 12 } });
  renderShop('/revenue');
  await screen.findByRole('img', { name: /Revenue and profit for each day/ });
  expect(new Set(revenueCalls().map(askedDay))).toEqual(new Set(days));
  expect(revenueCalls().every(call => call.options.headers.Authorization === 'Bearer token:8')).toBe(true);

  expect(statValue('Revenue')).toBe('$85.00');
  expect(statValue('Cost')).toBe('$37.00');
  expect(statValue('Profit')).toBe('$48.00');
  expect(statValue('Profit margin')).toBe('56%');
  // the table only has the days with sales, the chart has a place for every day
  expect(dailyRows()).toEqual([
    [formatDate(`${days[0]}T00:00:00`), '$55.00', '$25.00', '$30.00'],
    [formatDate(`${days[2]}T00:00:00`), '$30.00', '$12.00', '$18.00'],
  ]);
  const chartDays = document.querySelectorAll('.chart-day');
  expect(chartDays).toHaveLength(30);
  expect(chartDays[0].querySelector('title').textContent).toBe(`${shortDay(days[0])}: revenue $55.00, cost $25.00, profit $30.00`);
  expect(chartDays[1].querySelector('title').textContent).toBe(`${shortDay(days[1])}: revenue $0.00, cost $0.00, profit $0.00`);
});

test('a loss is named a loss and its bar goes below the zero line', async () => {
  api.signIn(salesManager);
  const days = firstDays();
  fakeRevenue({ [days[0]]: { revenue: 20, cost: 35 } });
  renderShop('/revenue');
  await screen.findByRole('img', { name: /Revenue and profit for each day/ });
  expect(screen.queryByText('Profit', { selector: '.stat p' })).toBeNull();
  expect(statValue('Loss')).toBe('$15.00');
  expect(screen.getByText('Loss', { selector: '.stat p' }).nextSibling.className).toBe('loss');
  expect(dailyRows()).toEqual([[formatDate(`${days[0]}T00:00:00`), '$20.00', '$35.00', '-$15.00']]);
  expect(document.querySelector('.chart-day title').textContent).toBe(`${shortDay(days[0])}: revenue $20.00, cost $35.00, loss $15.00`);

  // a bar path starts on the zero line ("M x,zeroY") and its first line goes to the value end ("V y")
  const ends = bar => document.querySelector(bar).getAttribute('d').match(/^M[\d.]+,([\d.]+) V([\d.]+)/).slice(1).map(Number);
  const [revenueZero, revenueEnd] = ends('.bar-revenue');
  const [profitZero, profitEnd] = ends('.bar-profit');
  expect(revenueEnd).toBeLessThan(revenueZero);
  expect(profitEnd).toBeGreaterThan(profitZero);
});

test('other days load their revenue, a wrong or too long range is not sent', async () => {
  const user = userEvent.setup();
  api.signIn(salesManager);
  fakeRevenue({});
  renderShop('/revenue');
  expect(await screen.findByRole('heading', { name: 'No sales in these days' })).toBeTruthy();

  fakeRevenue({ '2026-10-12': { revenue: 19.9, cost: 9.95 } });
  const from = screen.getByLabelText('From');
  const to = screen.getByLabelText('To');
  await user.clear(from);
  await user.type(from, '2026-10-01');
  await user.clear(to);
  await user.type(to, '2026-10-31');
  await user.click(screen.getByRole('button', { name: 'Show revenue' }));
  await screen.findByRole('img', { name: /Revenue and profit for each day/ });
  expect(revenueCalls().slice(-31).map(askedDay).sort()).toEqual(daysBetween('2026-10-01', '2026-10-31'));
  expect(statValue('Revenue')).toBe('$19.90');

  const sent = revenueCalls().length;
  // every day is one request, so the range has a limit
  await user.clear(from);
  await user.type(from, '2026-01-01');
  await user.click(screen.getByRole('button', { name: 'Show revenue' }));
  expect(screen.getByRole('alert').textContent).toBe('Choose at most 92 days.');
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
  fakeRevenue({ [firstDays()[0]]: { revenue: 45, cost: 20 } });
  await user.click(within(error).getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(statValue('Revenue')).toBe('$45.00'));
});
