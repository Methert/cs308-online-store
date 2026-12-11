import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test } from 'vitest';
import { api, customer } from '../test/api-fixture.js';
import { readyBag, renderShop } from '../test/render-shop.jsx';

const salesManager = { ...customer, id: 8, name: 'Sales Manager', email: 'sales@pokeshop.test', role: 'sales_manager' };

function headerLinks() {
  return within(screen.getByRole('navigation', { name: 'Account and bag' }));
}

test('a customer opens My orders from the header and the footer has no such link', async () => {
  const user = userEvent.setup();
  api.signIn(customer);
  renderShop('/');
  await screen.findByLabelText('Signed in as Demo Customer');
  expect(within(screen.getByRole('contentinfo')).queryByRole('link', { name: 'My orders' })).toBeNull();
  await user.click(headerLinks().getByRole('link', { name: 'My orders' }));
  expect(await screen.findByRole('heading', { name: 'My orders', level: 1 })).toBeTruthy();
  expect(await screen.findByRole('article', { name: 'Order #1002' })).toBeTruthy();
});

test('a guest also gets the link and is asked to sign in', async () => {
  const user = userEvent.setup();
  renderShop('/');
  await readyBag(0);
  await user.click(headerLinks().getByRole('link', { name: 'My orders' }));
  expect(await screen.findByRole('heading', { name: 'Sign in to see your orders' })).toBeTruthy();
});

test('staff accounts do not get the My orders link', async () => {
  api.signIn(salesManager);
  renderShop('/');
  await screen.findByLabelText('Signed in as Sales Manager');
  expect(headerLinks().queryByRole('link', { name: 'My orders' })).toBeNull();
});
