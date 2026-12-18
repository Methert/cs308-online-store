import { screen, within } from '@testing-library/react';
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
