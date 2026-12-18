import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { api, customer, deferred, failure, guestId, success } from './test/api-fixture.js';
import { readyBag, renderShop } from './test/render-shop.jsx';
import { AUTH_KEY, GUEST_KEY } from './state/storage.js';
import { loadCatalog, resetCatalog } from './state/catalog.js';
import { expect, test, vi } from 'vitest';
import { request } from './state/api.js';

async function fillLogin(user, password = 'Customer123') {
  await user.type(await screen.findByLabelText('Email address'), customer.email);
  await user.type(screen.getByLabelText('Password', { exact: true }), password);
}

test('single-letter search uses names and descriptions require opting in', async () => {
  const user = userEvent.setup();
  renderShop();
  await readyBag(0);
  const search = screen.getByRole('searchbox', { name: 'Search cards' });
  await user.type(search, ' k ');
  expect(screen.getAllByRole('heading', { level: 3 }).map(node => node.textContent)).toEqual(['Pikachu']);
  await user.clear(search);
  await user.type(search, 'rocky landscape');
  expect(screen.getByRole('heading', { name: 'No cards found' })).toBeTruthy();
  await user.click(screen.getByRole('checkbox', { name: 'Include descriptions' }));
  expect(screen.getByRole('button', { name: 'Sold out: Charmander' }).disabled).toBe(true);
});

test('rarity and price sorting still work with API products', async () => {
  const user = userEvent.setup();
  renderShop();
  await readyBag(0);
  await user.click(screen.getByRole('button', { name: 'Special illustration rare', exact: true }));
  await user.selectOptions(screen.getByRole('combobox', { name: 'Sort cards' }), 'low');
  expect(screen.getAllByRole('heading', { level: 3 }).map(node => node.textContent)).toEqual(['Venusaur ex', 'Blastoise ex', 'Charizard ex']);
});

test('shop price sorting uses the price the customer pays in both directions', async () => {
  const user = userEvent.setup();
  const base = api.products[0];
  api.products = [
    { ...base, id: 901, serialNumber: 'REGULAR-NM', name: 'Regular card', price: 10, discountedPrice: 10 },
    { ...base, id: 902, serialNumber: 'SALE-NM', name: 'Sale card', price: 50, discountPercent: 90, discountedPrice: 5 },
  ];
  renderShop();
  await act(() => loadCatalog());
  const sort = screen.getByRole('combobox', { name: 'Sort cards' });
  const names = () => screen.getAllByRole('heading', { level: 3 }).map(node => node.textContent);
  await user.selectOptions(sort, 'low');
  expect(names()).toEqual(['Sale card', 'Regular card']);
  await user.selectOptions(sort, 'high');
  expect(names()).toEqual(['Regular card', 'Sale card']);
});

test('sign-in submits to auth API, displays the returned name, and restores the server bag after refresh', async () => {
  const user = userEvent.setup();
  api.guestCarts.set(guestId, [{ id: 173, quantity: 2 }]);
  api.accountCarts.set(99, [{ id: 170, quantity: 1 }]);
  const app = renderShop('/sign-in');
  await readyBag(2);
  await fillLogin(user);
  await user.click(screen.getByRole('button', { name: 'Sign in', exact: true }));
  expect(await screen.findByLabelText('Signed in as Demo Customer')).toBeTruthy();
  await readyBag(3);
  expect(api.calls.find(call => call.path === '/api/auth/login').body).toEqual({ email: customer.email, password: 'Customer123' });
  app.unmount();
  renderShop();
  await readyBag(3);
  await user.click(screen.getByRole('button', { name: 'Bag 3' }));
  expect(within(screen.getByRole('dialog', { name: 'Your bag' })).getByText('$79.90')).toBeTruthy();
});

test('wrong login credentials display the server error and retain the guest bag', async () => {
  const user = userEvent.setup();
  api.guestCarts.set(guestId, [{ id: 173, quantity: 1 }]);
  renderShop('/sign-in');
  await readyBag(1);
  await fillLogin(user, 'wrong');
  await user.click(screen.getByRole('button', { name: 'Sign in', exact: true }));
  expect((await screen.findByRole('alert')).textContent).toBe('Invalid email or password');
  expect(sessionStorage.getItem(AUTH_KEY)).toBeNull();
  expect(localStorage.getItem(GUEST_KEY)).toBe(guestId);
});

test('sign-up sends required tax ID and address, validates confirmation and then asks the customer to sign in', async () => {
  const user = userEvent.setup();
  renderShop('/sign-up');
  await readyBag(0);
  await user.type(screen.getByLabelText('Display name'), '<b>Yavuz</b>');
  await user.type(screen.getByLabelText('Email address'), 'yavuz@example.test');
  await user.type(screen.getByLabelText('Password', { exact: true }), 'School123');
  await user.type(screen.getByLabelText('Confirm password'), 'Different123');
  await user.type(screen.getByLabelText('Tax ID'), '12345678901');
  await user.type(screen.getByLabelText('Home address'), '12 Sample Street');
  await user.click(screen.getByRole('button', { name: 'Create account' }));
  expect(screen.getByText('Your passwords do not match.')).toBeTruthy();
  expect(api.calls.some(call => call.path === '/api/auth/register')).toBe(false);
  await user.click(screen.getByRole('button', { name: 'Show', exact: true }));
  expect(screen.getByLabelText('Confirm password').type).toBe('text');
  await user.clear(screen.getByLabelText('Confirm password'));
  await user.type(screen.getByLabelText('Confirm password'), 'School123');
  await user.click(screen.getByRole('button', { name: 'Create account' }));
  expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeTruthy();
  expect(screen.getByText('Your account was created. Sign in to continue.').getAttribute('role')).toBe('status');
  expect(screen.getByLabelText('Email address').value).toBe('yavuz@example.test');
  expect(screen.getByLabelText('Password', { exact: true }).value).toBe('');
  expect(screen.queryByLabelText('Signed in as <b>Yavuz</b>')).toBeNull();
  expect(screen.getByRole('link', { name: 'Sign in' })).toBeTruthy();
  expect(sessionStorage.getItem(AUTH_KEY)).toBeNull();
  expect(api.calls.find(call => call.path === '/api/auth/register').body).toEqual({
    name: '<b>Yavuz</b>', email: 'yavuz@example.test', password: 'School123', taxId: '12345678901', homeAddress: '12 Sample Street',
  });
});

test('signing in after registration restores checkout and keeps the guest bag', async () => {
  const user = userEvent.setup();
  const email = 'new-customer@example.test';
  api.overrides.set('POST /api/auth/login', ({ body }) => {
    const registered = api.users.get('token:100');
    return registered && body.email === registered.email && body.password === 'Customer123'
      ? success({ user: registered, token: 'token:100' }) : failure('Invalid email or password', 401);
  });
  api.guestCarts.set(guestId, [{ id: 173, quantity: 1 }]);
  renderShop('/checkout');
  await readyBag(1);
  await user.click(screen.getByRole('link', { name: 'Sign up' }));
  await screen.findByRole('heading', { level: 1, name: 'Create an account' });
  for (const [label, value] of [['Display name', 'New Customer'], ['Email address', email], ['Password', 'Customer123'], ['Confirm password', 'Customer123'], ['Tax ID', '12345678901'], ['Home address', '12 Sample Street']]) {
    await user.type(screen.getByLabelText(label, { exact: true }), value);
  }
  await user.click(screen.getByRole('button', { name: 'Create account' }));
  await screen.findByRole('heading', { level: 1, name: 'Sign in' });
  expect(screen.getByLabelText('Email address').value).toBe(email);
  expect(sessionStorage.getItem(AUTH_KEY)).toBeNull();
  expect(api.calls.some(call => call.path === '/api/cart/merge')).toBe(false);
  expect(localStorage.getItem(GUEST_KEY)).toBe(guestId);
  await user.type(screen.getByLabelText('Password', { exact: true }), 'Customer123');
  await user.click(screen.getByRole('button', { name: 'Sign in', exact: true }));
  expect(await screen.findByLabelText('Signed in as New Customer')).toBeTruthy();
  expect(await screen.findByRole('heading', { name: 'Checkout' })).toBeTruthy();
  const summary = within(await screen.findByRole('complementary', { name: 'Order summary' }));
  expect(summary.getByText('Pikachu', { exact: false })).toBeTruthy();
  expect(summary.getByRole('button', { name: /^Pay / }).disabled).toBe(false);
  expect(api.calls.filter(call => call.path === '/api/cart/merge')).toHaveLength(1);
});

test('server validation errors appear beside their sign-up fields', async () => {
  const user = userEvent.setup();
  api.overrides.set('POST /api/auth/register', failure('Validation failed', 400, [{ field: 'taxId', message: 'Tax ID was rejected' }]));
  renderShop('/sign-up');
  await readyBag(0);
  for (const [label, value] of [['Display name', 'Yavuz'], ['Email address', 'new@example.test'], ['Password', 'School123'], ['Confirm password', 'School123'], ['Tax ID', '12345678901'], ['Home address', '12 Sample Street']]) {
    await user.type(screen.getByLabelText(label, { exact: true }), value);
  }
  await user.click(screen.getByRole('button', { name: 'Create account' }));
  expect(await screen.findByText('Tax ID was rejected')).toBeTruthy();
  expect(screen.getByLabelText('Tax ID').getAttribute('aria-invalid')).toBe('true');
});

test('pending auth disables repeat submission and recovers after a network error', async () => {
  const user = userEvent.setup();
  const held = deferred();
  api.overrides.set('POST /api/auth/login', () => held.promise);
  renderShop('/sign-in');
  await readyBag(0);
  await fillLogin(user);
  await user.click(screen.getByRole('button', { name: 'Sign in', exact: true }));
  expect(screen.getByRole('button', { name: 'Signing in...' }).disabled).toBe(true);
  expect(api.calls.filter(call => call.path === '/api/auth/login')).toHaveLength(1);
  await act(async () => { held.reject(new TypeError('Offline')); });
  expect((await screen.findByRole('alert')).textContent).toContain('could not be reached');
  expect(screen.getByRole('button', { name: 'Sign in', exact: true }).disabled).toBe(false);
});

test('bag loading and errors do not show a misleading empty state and can be retried', async () => {
  const user = userEvent.setup();
  const held = deferred();
  api.overrides.set('GET /api/cart', () => held.promise);
  renderShop();
  await user.click(screen.getByRole('button', { name: 'Bag ...' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Your bag' }));
  expect(dialog.getByText('Loading your bag...')).toBeTruthy();
  expect(dialog.queryByText('Your bag is empty')).toBeNull();
  await act(async () => { held.resolve(failure('Server unavailable', 503)); });
  expect(await dialog.findByRole('alert')).toBeTruthy();
  expect(dialog.queryByText('Your bag is empty')).toBeNull();
  api.overrides.delete('GET /api/cart');
  await user.click(dialog.getByRole('button', { name: 'Reload bag' }));
  expect(await dialog.findByText('Your bag is empty')).toBeTruthy();
});

test('failed additions show an error without claiming success', async () => {
  const user = userEvent.setup();
  api.overrides.set('POST /api/cart/items', failure('Not enough stock', 409));
  renderShop();
  await readyBag(0);
  await user.click(screen.getByRole('button', { name: 'Add to bag: Pikachu' }));
  expect((await screen.findByRole('alert')).textContent).toContain('Not enough stock');
  expect(screen.queryByText('Card added to your bag.')).toBeNull();
  await readyBag(0);
});

test('merged stock conflicts stay visible and checkout is withheld until the customer fixes them', async () => {
  const user = userEvent.setup();
  api.signIn();
  api.accountCarts.set(99, [{ id: 173, quantity: 9 }]);
  renderShop();
  await readyBag(9);
  await user.click(screen.getByRole('button', { name: 'Bag 9' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Your bag' }));
  expect(dialog.getByText('Only 7 available. Reduce this quantity before checkout.')).toBeTruthy();
  expect(dialog.queryByRole('link', { name: 'Go to checkout' })).toBeNull();
  await user.click(dialog.getByRole('button', { name: 'Reduce to 7' }));
  await readyBag(7);
  expect(dialog.getByRole('link', { name: 'Go to checkout' })).toBeTruthy();
  await user.click(dialog.getByRole('button', { name: 'Remove Pikachu' }));
  expect(await dialog.findByText('Your bag is empty')).toBeTruthy();
});

test('failed merge provides an explicit retry while keeping sign-in successful', async () => {
  const user = userEvent.setup();
  api.overrides.set('POST /api/cart/merge', failure('Unavailable', 503));
  renderShop('/sign-in');
  await readyBag(0);
  await fillLogin(user);
  await user.click(screen.getByRole('button', { name: 'Sign in', exact: true }));
  expect(await screen.findByLabelText('Signed in as Demo Customer')).toBeTruthy();
  expect(await screen.findByRole('button', { name: 'Retry combining bags' })).toBeTruthy();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Retry combining bags' }).disabled).toBe(false));
  api.overrides.delete('POST /api/cart/merge');
  await user.click(screen.getByRole('button', { name: 'Retry combining bags' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Retry combining bags' })).toBeNull());
});

test('missing card detail shows availability feedback rather than stale product actions', async () => {
  const user = userEvent.setup();
  api.overrides.set('GET /api/products/173', failure('Product not found', 404));
  renderShop();
  await readyBag(0);
  const link = screen.getByRole('link', { name: 'View Pikachu details' });
  expect(link.getAttribute('href')).toBe('/cards/pikachu/SV03.5-173-NM');
  await user.click(link);
  expect(await screen.findByText('This card is no longer available.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Add to bag: Pikachu' })).toBeNull();
});

test('a card URL opens its own page without going through the catalog', async () => {
  const user = userEvent.setup();
  resetCatalog();
  renderShop('/cards/pikachu/SV03.5-173-NM');
  expect(await screen.findByRole('heading', { name: 'Pikachu', level: 1 })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'Shop singles' })).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(api.calls.some(call => call.path === '/api/products/173')).toBe(true);
  const description = within(screen.getByRole('region', { name: 'Description' }));
  expect(description.getByRole('heading', { level: 2, name: 'Description' })).toBeTruthy();
  expect(description.getByText(api.products.find(product => product.id === 173).description)).toBeTruthy();
  expect(screen.getByText('Card ID').nextElementSibling.textContent).toBe('173');
  await user.click(screen.getByRole('link', { name: 'Back to shop' }));
  expect(screen.getByRole('heading', { name: 'Shop singles' })).toBeTruthy();
});

test('the shop and card page add the selected quantity and account for copies already in the bag', async () => {
  const user = userEvent.setup();
  renderShop();
  await readyBag(0);
  const quantity = () => screen.getByRole('combobox', { name: 'Quantity to add: Pikachu' });
  const add = () => screen.getByRole('button', { name: 'Add to bag: Pikachu' });
  await user.selectOptions(quantity(), '3');
  await user.click(add());
  await readyBag(3);
  expect(api.calls.find(call => call.method === 'POST' && call.path === '/api/cart/items').body)
    .toEqual({ productId: 173, quantity: 3 });

  await user.click(screen.getByRole('link', { name: 'View Pikachu details' }));
  await screen.findByRole('heading', { level: 1, name: 'Pikachu' });
  expect(within(quantity()).getAllByRole('option').map(option => option.value)).toEqual(['1', '2', '3', '4']);
  await user.selectOptions(quantity(), '2');
  await user.click(add());
  await readyBag(5);
  expect(api.calls.find(call => call.method === 'PUT' && call.path === '/api/cart/items/173').body)
    .toEqual({ quantity: 5 });
  expect(quantity().value).toBe('1');
});

test('quantity choices respect the bag limit even when more stock is available', async () => {
  const user = userEvent.setup();
  api.products.find(product => product.id === 173).stockQuantity = 150;
  api.guestCarts.set(guestId, [{ id: 173, quantity: 98 }]);
  await act(() => loadCatalog());
  renderShop();
  await readyBag(98);
  const quantity = screen.getByRole('combobox', { name: 'Quantity to add: Pikachu' });
  expect(within(quantity).getAllByRole('option').map(option => option.value)).toEqual(['1']);
  await user.click(screen.getByRole('button', { name: 'Add to bag: Pikachu' }));
  await readyBag(99);
  expect(screen.getByRole('button', { name: 'Bag limit reached: Pikachu' }).disabled).toBe(true);
  expect(screen.queryByRole('combobox', { name: 'Quantity to add: Pikachu' })).toBeNull();
});

test('two editions with the same name have distinct links that resolve the matching listing', async () => {
  const user = userEvent.setup();
  const pikachu = api.products.find(product => product.id === 173);
  api.products.push({
    ...pikachu, id: 900, serialNumber: 'SV03.5/173-EX', condition: 'excellent', stockQuantity: 1,
  });
  await act(() => loadCatalog());
  renderShop();
  const links = screen.getAllByRole('link', { name: 'View Pikachu details' });
  expect(links.map(link => link.getAttribute('href'))).toEqual([
    '/cards/pikachu/SV03.5-173-NM', '/cards/pikachu/SV03.5~2F173-EX',
  ]);
  await user.click(links[1]);
  expect(await screen.findByText('SV03.5/173-EX')).toBeTruthy();
  expect(api.calls.some(call => call.path === '/api/products/900')).toBe(true);
});

test('request sends FormData directly without Content-Type: application/json', async () => {
  const fetchImpl = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ data: { ok: true } }),
  });

  const formData = new FormData();
  formData.append('file', new Blob(['hello'], { type: 'text/plain' }), 'hello.txt');

  const result = await request('/support/conversations/1/attachments', {
    method: 'POST',
    body: formData,
    token: 'test-token',
    fetchImpl,
  });

  expect(result).toEqual({ ok: true });
  expect(fetchImpl).toHaveBeenCalledTimes(1);

  const [, init] = fetchImpl.mock.calls[0];
  expect(init.body).toBe(formData);
  expect(init.headers['Content-Type']).toBeUndefined();
  expect(init.headers.Authorization).toBe('Bearer test-token');
});