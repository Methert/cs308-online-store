import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test } from 'vitest';
import { loadCatalog } from '../state/catalog.js';
import { api, customer, failure, success } from '../test/api-fixture.js';
import { readyBag, renderShop } from '../test/render-shop.jsx';

test('guests get a sign-in prompt on private pages and card wish list controls', async () => {
  const user = userEvent.setup();
  renderShop();
  await readyBag(0);
  expect(screen.getByRole('link', { name: 'Sign in to save Pikachu to your wish list' }).getAttribute('href')).toBe('/sign-in');
  await user.click(screen.getByRole('link', { name: 'Wish list' }));
  expect(screen.getByRole('heading', { name: 'Sign in to see your wish list' })).toBeTruthy();
  expect(api.calls.some(call => call.path === '/api/wishlist')).toBe(false);
});

test('the same saved card appears in details and the wish list and can be removed after reload', async () => {
  const user = userEvent.setup();
  api.signIn();
  const shop = renderShop();
  await user.click(await screen.findByRole('button', { name: 'Save to wish list: Pikachu' }));
  await screen.findByRole('button', { name: 'Remove from wish list: Pikachu' });
  expect(api.calls.find(call => call.method === 'POST' && call.path === '/api/wishlist').body).toEqual({ productId: 173 });
  await user.click(screen.getByRole('link', { name: 'Wish list' }));
  await user.click(screen.getByRole('link', { name: 'View Pikachu details' }));
  await screen.findByRole('heading', { name: 'Pikachu', level: 1 });
  const detail = within(screen.getByRole('region', { name: 'Pikachu' }));
  expect(await detail.findByRole('button', { name: 'Remove from wish list: Pikachu' })).toBeTruthy();
  await user.click(detail.getByRole('link', { name: 'Back to wish list' }));
  expect(screen.getByRole('heading', { name: 'Pikachu' })).toBeTruthy();
  shop.unmount();
  renderShop('/wishlist');
  await user.click(await screen.findByRole('button', { name: 'Remove from wish list: Pikachu' }));
  expect(await screen.findByRole('heading', { name: 'Your wish list is empty' })).toBeTruthy();
  expect(api.calls.some(call => call.method === 'DELETE' && call.path === '/api/wishlist/173')).toBe(true);
});

test('failed wish list writes stay visible and leave the confirmed membership alone', async () => {
  const user = userEvent.setup();
  api.signIn();
  api.overrides.set('POST /api/wishlist', failure('Product not found', 404));
  renderShop();
  await user.click(await screen.findByRole('button', { name: 'Save to wish list: Pikachu' }));
  expect(await screen.findByText('Product not found')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Save to wish list: Pikachu' }).disabled).toBe(false);
  expect(screen.queryByRole('button', { name: 'Remove from wish list: Pikachu' })).toBeNull();
});

test('the profile shows saved fields and sends only changes, updating the account name', async () => {
  const user = userEvent.setup();
  api.signIn({ ...customer, taxId: '01234567890', homeAddress: '12 Sample Street' });
  renderShop();
  await user.click(await screen.findByRole('link', { name: 'Signed in as Demo Customer' }));
  expect(screen.getByRole('heading', { name: 'My profile' })).toBeTruthy();
  expect(screen.getByLabelText('Tax ID').value).toBe('01234567890');
  expect(screen.getByLabelText('Email address').value).toBe(customer.email);
  expect(screen.getByLabelText('Home address').value).toBe('12 Sample Street');
  expect(screen.getByRole('button', { name: 'Save profile' }).disabled).toBe(true);
  await user.clear(screen.getByLabelText('Name'));
  await user.type(screen.getByLabelText('Name'), 'Updated Customer');
  await user.click(screen.getByRole('button', { name: 'Save profile' }));
  expect(await screen.findByText('Your profile was saved.')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Signed in as Updated Customer' })).toBeTruthy();
  expect(api.calls.find(call => call.path === '/api/auth/me' && call.method === 'PATCH').body).toEqual({ name: 'Updated Customer' });
});

test('rejected profile updates preserve the typed value and existing account name', async () => {
  const user = userEvent.setup();
  api.signIn();
  api.overrides.set('PATCH /api/auth/me', failure('Validation failed', 400, [{ field: 'name', message: 'Name rejected' }]));
  renderShop('/profile');
  const input = await screen.findByLabelText('Name');
  await user.type(input, ' Jr');
  await user.click(screen.getByRole('button', { name: 'Save profile' }));
  expect(await screen.findByText('Name rejected')).toBeTruthy();
  expect(input.value).toBe('Demo Customer Jr');
  expect(screen.getByRole('link', { name: 'Signed in as Demo Customer' })).toBeTruthy();
});

test('eligible returns submit chosen order lines and use the price paid', async () => {
  const user = userEvent.setup();
  api.signIn();
  api.orders[0].createdAt = new Date(Date.now() - 60_000).toISOString();
  api.orders[0].items[1].unitPrice = '9.95';
  api.overrides.set('POST /api/orders/1001/return', success({ message: 'Return request received.' }, 201));
  renderShop('/orders');
  await user.click(await screen.findByRole('button', { name: 'Request a return' }));
  const submit = screen.getByRole('button', { name: 'Submit return request' });
  expect(submit.disabled).toBe(true);
  await user.selectOptions(screen.getByLabelText('Mew ex quantity'), '1');
  expect(screen.getByText('$9.95')).toBeTruthy();
  await user.type(screen.getByLabelText('Reason (optional)'), 'Wrong variant');
  await user.click(submit);
  expect(await screen.findByText('Return request received.')).toBeTruthy();
  expect(api.calls.find(call => call.path === '/api/orders/1001/return').body).toEqual({
    items: [{ orderItemId: 502, quantity: 1 }], reason: 'Wrong variant',
  });
  await user.click(screen.getByRole('button', { name: 'Request a return' }));
  expect(within(screen.getByLabelText('Mew ex quantity')).queryByRole('option', { name: '2' })).toBeNull();
});

test('expired delivered orders and orders in transit have no return form', async () => {
  api.signIn();
  api.orders[0].createdAt = new Date(Date.now() - 31 * 24 * 60 * 60_000).toISOString();
  renderShop('/orders');
  expect(await screen.findByText('The 30-day return window has closed.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Request a return' })).toBeNull();
});

test('return limits rejected by the server are shown without clearing the selection', async () => {
  const user = userEvent.setup();
  api.signIn();
  api.orders[0].createdAt = new Date(Date.now() - 60_000).toISOString();
  api.overrides.set('POST /api/orders/1001/return', failure('Only 1 of order item 502 can still be returned', 409));
  renderShop('/orders');
  await user.click(await screen.findByRole('button', { name: 'Request a return' }));
  const quantity = screen.getByLabelText('Mew ex quantity');
  await user.selectOptions(quantity, '2');
  await user.click(screen.getByRole('button', { name: 'Submit return request' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Only 1 of order item 502 can still be returned');
  expect(quantity.value).toBe('2');
});

test('discounted detail and bag prices match the unit rounding and checkout subtotal', async () => {
  const user = userEvent.setup();
  api.signIn();
  const pikachu = api.products.find(card => card.id === 173);
  Object.assign(pikachu, { price: 19.99, discountPercent: 50, discountedPrice: 10 });
  const { discountedPrice, ...bagProduct } = pikachu;
  api.overrides.set('GET /api/cart', success({ items: [{ productId: pikachu.id, quantity: 2, product: bagProduct }] }));
  renderShop();
  await act(() => loadCatalog());
  const card = screen.getByRole('heading', { name: 'Pikachu' }).closest('article');
  expect(within(card).getByText('$10.00')).toBeTruthy();
  expect(within(card).getByText('$19.99').tagName).toBe('DEL');
  await user.click(within(card).getByRole('link', { name: 'View Pikachu details' }));
  await screen.findByRole('heading', { name: 'Pikachu', level: 1 });
  const detail = within(screen.getByRole('region', { name: 'Pikachu' }));
  expect(await detail.findByText('$10.00')).toBeTruthy();
  await user.click(await readyBag(2));
  const bag = within(screen.getByRole('dialog', { name: 'Your bag' }));
  expect(bag.getByText('$10.00 each')).toBeTruthy();
  expect(bag.getByText('$39.98').tagName).toBe('DEL');
  expect(bag.getAllByText('$20.00')).toHaveLength(2);
  await user.click(bag.getByRole('link', { name: 'Go to checkout' }));
  expect(await screen.findByRole('button', { name: 'Pay $20.00' })).toBeTruthy();
});

test('the card page and bag show the product distributor even when the cart response omits it', async () => {
  const user = userEvent.setup();
  const pikachu = api.products.find(card => card.id === 173);
  pikachu.distributor = 'Anatolia TCG Supply';
  const { distributor, ...bagProduct } = pikachu;
  api.overrides.set('GET /api/cart', success({ items: [{ productId: pikachu.id, quantity: 1, product: bagProduct }] }));
  renderShop('/cards/pikachu/SV03.5-173-NM');
  await act(() => loadCatalog());
  expect(await screen.findByText(distributor)).toBeTruthy();
  await user.click(await readyBag(1));
  const bag = within(screen.getByRole('dialog', { name: 'Your bag' }));
  expect(bag.getByText(`Distributor: ${distributor}`)).toBeTruthy();
});
