import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test } from 'vitest';
import { api, customer, success } from '../test/api-fixture.js';
import { readyBag, renderShop } from '../test/render-shop.jsx';

const productManager = { ...customer, id: 7, name: 'Demo Manager', email: 'pm@pokeshop.test', role: 'product_manager' };
const salesManager = { ...customer, id: 8, name: 'Sales Manager', email: 'sales@pokeshop.test', role: 'sales_manager' };
const supportAgent = { ...customer, id: 9, name: 'Support Agent', email: 'support@pokeshop.test', role: 'support_agent' };

// the links of the staff bar as [text, address]
function staffLinks() {
  const nav = screen.getByRole('navigation', { name: 'Staff pages' });
  return within(nav).getAllByRole('link').map(link => [link.textContent, link.getAttribute('href')]);
}

test('a guest does not get the staff bar', async () => {
  renderShop('/');
  await readyBag(0);
  expect(screen.queryByRole('navigation', { name: 'Staff pages' })).toBeNull();
});

test('a customer does not get the staff bar', async () => {
  api.signIn(customer);
  renderShop('/');
  await screen.findByLabelText('Signed in as Demo Customer');
  expect(screen.queryByRole('navigation', { name: 'Staff pages' })).toBeNull();
});

test('a product manager gets the product manager pages', async () => {
  api.signIn(productManager);
  renderShop('/');
  await screen.findByRole('navigation', { name: 'Staff pages' });
  expect(staffLinks()).toEqual([['Manage products', '/manage'], ['Delivery list', '/deliveries']]);
});

test('a sales manager gets the sales pages and the open page is marked', async () => {
  const user = userEvent.setup();
  api.signIn(salesManager);
  api.overrides.set('GET /api/revenue', success({ days: [] }));
  renderShop('/');
  await screen.findByRole('navigation', { name: 'Staff pages' });
  expect(staffLinks()).toEqual([['Discounts & invoices', '/sales'], ['Return requests', '/returns'], ['Revenue', '/revenue']]);
  expect(screen.getByRole('link', { name: 'Revenue' }).getAttribute('aria-current')).toBeNull();
  await user.click(screen.getByRole('link', { name: 'Revenue' }));
  expect(await screen.findByRole('heading', { name: 'Revenue and profit' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Revenue' }).getAttribute('aria-current')).toBe('page');
});

test('a support agent gets the support queue', async () => {
  api.signIn(supportAgent);
  renderShop('/');
  await screen.findByRole('navigation', { name: 'Staff pages' });
  expect(staffLinks()).toEqual([['Support queue', '/support']]);
});

// every staff page with the role it belongs to and the request that loads it
const staffPages = [
  { path: '/manage', role: 'Product manager', owner: productManager, request: '/api/products/manage' },
  { path: '/deliveries', role: 'Product manager', owner: productManager, request: '/api/shipments' },
  { path: '/sales', role: 'Sales manager', owner: salesManager, request: '/api/products/manage' },
  { path: '/returns', role: 'Sales manager', owner: salesManager, request: '/api/returns' },
  { path: '/revenue', role: 'Sales manager', owner: salesManager, request: '/api/revenue' },
  { path: '/support', role: 'Support agent', owner: supportAgent, request: '/api/support/agent/queue' },
];

test.each(staffPages)('$path only opens for its own role', async ({ path, role, owner, request }) => {
  // null is a guest
  const others = [null, customer, productManager, salesManager, supportAgent].filter(account => account !== owner);
  for (const account of others) {
    if (account) api.signIn(account);
    const { unmount } = renderShop(path);
    expect(await screen.findByRole('heading', { name: `${role} access required` })).toBeTruthy();
    // only a guest is asked to sign in
    expect(within(screen.getByRole('main')).queryAllByRole('link', { name: 'Sign in' })).toHaveLength(account ? 0 : 1);
    unmount();
  }
  expect(api.calls.some(call => call.path === request)).toBe(false);
});

test('a guest who opens a staff page signs in and comes back to it', async () => {
  const user = userEvent.setup();
  api.users.set('token:8', salesManager);
  api.overrides.set('POST /api/auth/login', success({ user: salesManager, token: 'token:8' }));
  api.overrides.set('GET /api/returns', success({ returns: [] }));
  renderShop('/returns');
  await screen.findByRole('heading', { name: 'Sales manager access required' });
  await user.click(within(screen.getByRole('main')).getByRole('link', { name: 'Sign in' }));
  await user.type(await screen.findByLabelText('Email address'), 'sales@pokeshop.test');
  await user.type(screen.getByLabelText('Password', { exact: true }), 'Manager123');
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(await screen.findByRole('heading', { name: 'Return requests' })).toBeTruthy();
});

test.each([productManager, salesManager, supportAgent])('every link in the staff bar of the $role opens a page with the same top', async account => {
  const user = userEvent.setup();
  api.signIn(account);
  renderShop('/');
  await screen.findByRole('navigation', { name: 'Staff pages' });
  for (const [name, path] of staffLinks()) {
    await user.click(within(screen.getByRole('navigation', { name: 'Staff pages' })).getByRole('link', { name }));
    const main = within(screen.getByRole('main'));
    expect(main.getByRole('heading', { level: 1 }).textContent).not.toContain('access required');
    expect(main.getByRole('link', { name: '← Back to shop' }).getAttribute('href')).toBe('/');
    expect(staffPages.find(page => page.path === path).owner).toBe(account);
  }
});
