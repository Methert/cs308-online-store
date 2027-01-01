import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { lastDays } from '../state/sales-api.js';
import { api, customer, deferred, failure, success } from '../test/api-fixture.js';
import { renderShop } from '../test/render-shop.jsx';

const salesManager = { ...customer, id: 8, name: 'Sales Manager', email: 'sales@pokeshop.test', role: 'sales_manager' };
const productManager = { ...customer, id: 7, name: 'Demo Manager', email: 'pm@pokeshop.test', role: 'product_manager' };

// /api/products/manage with the discount fields the backend sends since Sprint 6
function fakeSaleProducts() {
  const products = api.products.map(product => ({
    ...product, serialNumber: `PC-151-${product.id}`, warrantyStatus: '30-day authenticity guarantee',
    distributor: 'The Pokémon Company International', category: { id: 3, name: '151' }, cost: null, isActive: true,
    discountPercent: 0, discountedPrice: product.price,
  }));
  api.overrides.set('GET /api/products/manage', success({ products, pagination: { page: 1, limit: 100, total: products.length, totalPages: 1 } }));
  return products;
}

// two invoices like GET /api/invoices sends them, the second one has no PDF yet
function fakeInvoices({ totalPages = 1 } = {}) {
  const invoices = [
    { id: 37, invoiceNumber: 'INV-20261203-000087', orderId: 87, orderStatus: 'processing',
      customer: { id: 99, name: 'Demo Customer', email: 'customer@pokeshop.test', taxId: '12345678901' },
      totalPrice: 36, emailed: false, emailedAt: null, createdAt: '2026-12-03T09:12:00.000Z', pdfUrl: '/api/invoices/37/pdf' },
    { id: 31, invoiceNumber: 'INV-20261120-000081', orderId: 81, orderStatus: 'delivered',
      customer: { id: 99, name: 'Demo Customer', email: 'customer@pokeshop.test', taxId: '12345678901' },
      totalPrice: 68.7, emailed: true, emailedAt: '2026-11-20T14:21:00.000Z', createdAt: '2026-11-20T14:20:00.000Z', pdfUrl: null },
  ];
  api.overrides.set('GET /api/invoices', ({ url }) => {
    const page = Number(new URL(url, 'http://shop.test').searchParams.get('page'));
    return success({ invoices, summary: { count: 2, totalAmount: 104.7 }, pagination: { page, limit: 20, total: 2, totalPages } });
  });
}

// `count` invoices of $10, split into pages like the API does it
function fakeLongInvoiceList(count) {
  const invoices = [];
  for (let id = count; id >= 1; id--) {
    invoices.push({ id, invoiceNumber: `INV-${id}`, orderId: 100 + id, orderStatus: 'processing', customer: { id: 99, name: 'Demo Customer', email: 'customer@pokeshop.test' },
      totalPrice: 10, createdAt: '2026-12-03T09:12:00.000Z', pdfUrl: null });
  }
  api.overrides.set('GET /api/invoices', ({ url }) => {
    const query = new URL(url, 'http://shop.test').searchParams;
    const page = Number(query.get('page'));
    const limit = Number(query.get('limit'));
    return success({
      invoices: invoices.slice((page - 1) * limit, page * limit),
      summary: { count, totalAmount: count * 10 },
      pagination: { page, limit, total: count, totalPages: Math.ceil(count / limit) },
    });
  });
}

// the invoice numbers on the screen
function invoiceNumbers() {
  return screen.getAllByRole('rowheader').map(cell => cell.textContent);
}

async function openInvoices(user) {
  api.signIn(salesManager);
  fakeSaleProducts();
  renderShop('/sales');
  await user.click(await screen.findByRole('button', { name: 'Invoices' }));
}

function invoiceCalls() {
  return api.calls.filter(call => call.path === '/api/invoices');
}

test('only a sales manager can open the sales page', async () => {
  api.signIn(productManager);
  renderShop('/sales');
  expect(await screen.findByRole('heading', { name: 'Sales manager access required' })).toBeTruthy();
  expect(api.calls.some(call => call.path === '/api/products/manage')).toBe(false);
});

test('a new discount is saved and shows what the customer pays now', async () => {
  const user = userEvent.setup();
  api.signIn(salesManager);
  const products = fakeSaleProducts();
  api.overrides.set('PATCH /api/products/173/discount', ({ body }) => success({
    product: { ...products.find(product => product.id === 173), discountPercent: body.discountPercent, discountedPrice: 18 },
    notification: { usersNotified: 2, emailsSent: 0 },
  }));
  renderShop('/sales');
  const row = (await screen.findByRole('rowheader', { name: 'Pikachu' })).closest('tr');
  // no discount yet: the customer pays the price
  expect(within(row).getByRole('spinbutton', { name: 'Price for Pikachu in dollars' }).value).toBe('22.50');
  expect(within(row).getByText('$22.50')).toBeTruthy();
  expect(api.calls.find(call => call.path === '/api/products/manage').url).toContain('status=active');

  const input = within(row).getByRole('spinbutton', { name: 'Discount for Pikachu in percent' });
  await user.clear(input);
  await user.type(input, '20');
  await user.click(within(row).getByRole('button', { name: 'Save discount for Pikachu' }));
  expect(await screen.findByText('Pikachu now has 20% off, customers pay $18.00. 2 wish-list customers told, 0 emails sent.')).toBeTruthy();
  const call = api.calls.find(call => call.method === 'PATCH');
  expect(call.path).toBe('/api/products/173/discount');
  expect(call.body).toEqual({ discountPercent: 20 });
  expect(call.options.headers.Authorization).toBe('Bearer token:8');
  expect(within(row).getByText('$18.00')).toBeTruthy();
  expect(screen.getByText('1 of 8 cards on discount')).toBeTruthy();
});

test('a discount that is not a whole number from 0 to 90 is not sent', async () => {
  const user = userEvent.setup();
  api.signIn(salesManager);
  fakeSaleProducts();
  renderShop('/sales');
  const row = (await screen.findByRole('rowheader', { name: 'Pikachu' })).closest('tr');
  const input = within(row).getByRole('spinbutton', { name: 'Discount for Pikachu in percent' });
  for (const value of ['95', '12.5']) {
    await user.clear(input);
    await user.type(input, value);
    await user.click(within(row).getByRole('button', { name: 'Save discount for Pikachu' }));
    expect(screen.getByRole('alert').textContent).toBe('Pikachu: The discount must be a whole number from 0 to 90.');
  }
  expect(api.calls.some(call => call.method === 'PATCH')).toBe(false);
});

test('a card that was taken off sale in the meantime leaves the discount list', async () => {
  const user = userEvent.setup();
  api.signIn(salesManager);
  const products = fakeSaleProducts();
  api.overrides.set('PATCH /api/products/173/discount', () => {
    // the product manager removed it a moment ago
    products.splice(products.findIndex(product => product.id === 173), 1);
    return failure('A removed product cannot be discounted', 409);
  });
  renderShop('/sales');
  const row = (await screen.findByRole('rowheader', { name: 'Pikachu' })).closest('tr');
  await user.type(within(row).getByRole('spinbutton', { name: 'Discount for Pikachu in percent' }), '5');
  await user.click(within(row).getByRole('button', { name: 'Save discount for Pikachu' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Pikachu: A removed product cannot be discounted');
  await waitFor(() => expect(screen.getAllByRole('rowheader')).toHaveLength(7));
  expect(screen.queryByRole('rowheader', { name: 'Pikachu' })).toBeNull();
});

test('a new price is saved and the discount of the card stays', async () => {
  const user = userEvent.setup();
  api.signIn(salesManager);
  const products = fakeSaleProducts();
  const pikachu = products.find(product => product.id === 173);
  Object.assign(pikachu, { discountPercent: 20, discountedPrice: 18 });
  api.overrides.set('PATCH /api/products/173/price', ({ body }) => success({
    product: { ...pikachu, price: body.price, discountedPrice: 24 }, previousPrice: 22.5,
  }));
  renderShop('/sales');
  const row = (await screen.findByRole('rowheader', { name: 'Pikachu' })).closest('tr');
  const shopLoads = () => api.calls.filter(call => call.path === '/api/products').length;
  const before = shopLoads();
  // a discount that is typed but not saved yet
  const discount = within(row).getByRole('spinbutton', { name: 'Discount for Pikachu in percent' });
  await user.clear(discount);
  await user.type(discount, '35');

  const price = within(row).getByRole('spinbutton', { name: 'Price for Pikachu in dollars' });
  await user.clear(price);
  await user.type(price, '30');
  await user.click(within(row).getByRole('button', { name: 'Save price for Pikachu' }));
  expect(await screen.findByText('Pikachu now costs $30.00 instead of $22.50. With 20% off customers pay $24.00.')).toBeTruthy();
  const call = api.calls.find(call => call.method === 'PATCH');
  expect(call.path).toBe('/api/products/173/price');
  expect(call.body).toEqual({ price: 30 });
  expect(call.options.headers.Authorization).toBe('Bearer token:8');
  expect(price.value).toBe('30.00');
  expect(within(row).getByText('$24.00')).toBeTruthy();
  // the other input keeps its text, and the shop loads the new price
  expect(discount.value).toBe('35');
  expect(shopLoads()).toBe(before + 1);
});

test('saving the same price says that nothing changed', async () => {
  const user = userEvent.setup();
  api.signIn(salesManager);
  const products = fakeSaleProducts();
  api.overrides.set('PATCH /api/products/173/price', success({ product: products.find(product => product.id === 173), previousPrice: 22.5 }));
  renderShop('/sales');
  await user.click(await screen.findByRole('button', { name: 'Save price for Pikachu' }));
  expect(await screen.findByText('Pikachu: The price was not changed.')).toBeTruthy();
});

test('a price that is not more than $0 or has too many decimals is not sent', async () => {
  const user = userEvent.setup();
  api.signIn(salesManager);
  fakeSaleProducts();
  renderShop('/sales');
  const row = (await screen.findByRole('rowheader', { name: 'Pikachu' })).closest('tr');
  const input = within(row).getByRole('spinbutton', { name: 'Price for Pikachu in dollars' });
  for (const value of ['0', '-5', '19.999', '{Backspace}']) {
    await user.clear(input);
    await user.type(input, value);
    await user.click(within(row).getByRole('button', { name: 'Save price for Pikachu' }));
    expect(screen.getByRole('alert').textContent).toBe('Pikachu: The price must be more than $0 with at most 2 decimals.');
  }
  expect(api.calls.some(call => call.method === 'PATCH')).toBe(false);
});

test('the reason is shown when the server does not accept a price', async () => {
  const user = userEvent.setup();
  api.signIn(salesManager);
  const products = fakeSaleProducts();
  api.overrides.set('PATCH /api/products/173/price', failure('Validation failed', 400, [{ field: 'price', message: 'price is too large' }]));
  renderShop('/sales');
  const row = (await screen.findByRole('rowheader', { name: 'Pikachu' })).closest('tr');
  const input = within(row).getByRole('spinbutton', { name: 'Price for Pikachu in dollars' });
  await user.clear(input);
  await user.type(input, '100000000');
  await user.click(within(row).getByRole('button', { name: 'Save price for Pikachu' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Pikachu: price is too large');
  expect(input.value).toBe('100000000');

  // the product manager took the card off sale a moment ago, so it leaves the list
  api.overrides.set('PATCH /api/products/173/price', () => {
    products.splice(products.findIndex(product => product.id === 173), 1);
    return failure('A removed product cannot be repriced', 409);
  });
  await user.click(within(row).getByRole('button', { name: 'Save price for Pikachu' }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Pikachu: A removed product cannot be repriced'));
  await waitFor(() => expect(screen.getAllByRole('rowheader')).toHaveLength(7));
  expect(screen.queryByRole('rowheader', { name: 'Pikachu' })).toBeNull();
});

test('the invoices of the last 30 days are listed with their total and can be printed', async () => {
  const user = userEvent.setup();
  fakeInvoices();
  const print = vi.spyOn(window, 'print').mockImplementation(() => {});
  await openInvoices(user);
  const first = (await screen.findByRole('rowheader', { name: 'INV-20261203-000087' })).closest('tr');
  const range = lastDays(30);
  expect(invoiceCalls()[0].url).toContain(`from=${range.from}&to=${range.to}&page=1`);
  expect(invoiceCalls()[0].options.headers.Authorization).toBe('Bearer token:8');
  expect(screen.getByText(/^2 invoices from .+, \$104\.70 in total$/)).toBeTruthy();
  expect(within(first).getByText('#87')).toBeTruthy();
  expect(within(first).getByText('Processing')).toBeTruthy();
  expect(within(first).getByText('customer@pokeshop.test')).toBeTruthy();
  expect(within(first).getByText('$36.00')).toBeTruthy();
  expect(within(first).getByRole('button', { name: 'Open the PDF of INV-20261203-000087' })).toBeTruthy();
  const second = screen.getByRole('rowheader', { name: 'INV-20261120-000081' }).closest('tr');
  expect(within(second).getByText('Not ready yet')).toBeTruthy();
  expect(within(second).queryByRole('button')).toBeNull();

  await user.click(screen.getByRole('button', { name: 'Print list' }));
  expect(print).toHaveBeenCalledTimes(1);
});

test('other days load their invoices, a wrong range is not sent', async () => {
  const user = userEvent.setup();
  fakeInvoices();
  await openInvoices(user);
  await screen.findByRole('rowheader', { name: 'INV-20261203-000087' });
  const from = screen.getByLabelText('From');
  const to = screen.getByLabelText('To');
  await user.clear(from);
  await user.type(from, '2026-10-01');
  await user.clear(to);
  await user.type(to, '2026-10-31');
  await user.click(screen.getByRole('button', { name: 'Show invoices' }));
  await waitFor(() => expect(invoiceCalls().at(-1).url).toContain('from=2026-10-01&to=2026-10-31&page=1'));
  await screen.findByRole('rowheader', { name: 'INV-20261203-000087' });

  const sent = invoiceCalls().length;
  await user.clear(from);
  await user.type(from, '2026-11-15');
  await user.click(screen.getByRole('button', { name: 'Show invoices' }));
  expect(screen.getByRole('alert').textContent).toBe('The first day must be on or before the last day.');
  expect(invoiceCalls()).toHaveLength(sent);
});

test('a long invoice list has pages', async () => {
  const user = userEvent.setup();
  fakeInvoices({ totalPages: 3 });
  await openInvoices(user);
  expect(await screen.findByText('Page 1 of 3')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Previous' }).disabled).toBe(true);
  await user.click(screen.getByRole('button', { name: 'Next' }));
  expect(await screen.findByText('Page 2 of 3')).toBeTruthy();
  expect(invoiceCalls().at(-1).url).toContain('page=2');
});

test('"Print list" prints the invoices of every page, not only the open one', async () => {
  const user = userEvent.setup();
  fakeLongInvoiceList(45);
  // what is on the page when the print window opens, "afterprint" comes when that window is closed
  let onPaper = [];
  const print = vi.spyOn(window, 'print').mockImplementation(() => {
    onPaper = invoiceNumbers();
    window.dispatchEvent(new Event('afterprint'));
  });
  await openInvoices(user);
  await user.click(await screen.findByRole('button', { name: 'Next' }));
  await screen.findByText('Page 2 of 3');
  await screen.findByRole('rowheader', { name: 'INV-25' });

  await user.click(screen.getByRole('button', { name: 'Print list' }));
  await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
  expect(onPaper).toHaveLength(45);
  expect([onPaper[0], onPaper[44]]).toEqual(['INV-45', 'INV-1']);
  // after printing the open page is back
  await waitFor(() => expect(invoiceNumbers()).toHaveLength(20));
  expect(invoiceNumbers()[0]).toBe('INV-25');
  expect(screen.getByText('Page 2 of 3')).toBeTruthy();
  expect(screen.getByText(/^45 invoices from .+, \$450\.00 in total$/)).toBeTruthy();
});

test('nothing is printed when the other pages cannot be loaded', async () => {
  const user = userEvent.setup();
  fakeLongInvoiceList(45);
  const print = vi.spyOn(window, 'print').mockImplementation(() => {});
  await openInvoices(user);
  await screen.findByText('Page 1 of 3');
  api.overrides.set('GET /api/invoices', failure('The shop is temporarily unavailable', 503));
  await user.click(screen.getByRole('button', { name: 'Print list' }));
  expect((await screen.findByRole('alert')).textContent).toBe('The list could not be printed. The shop is temporarily unavailable');
  expect(print).not.toHaveBeenCalled();
  // the open page stays and it can be tried again
  expect(invoiceNumbers()).toHaveLength(20);
  expect(screen.getByRole('button', { name: 'Print list' }).disabled).toBe(false);
});

test('the list of the old days is not printed when other days are chosen in the meantime', async () => {
  const user = userEvent.setup();
  fakeLongInvoiceList(45);
  const print = vi.spyOn(window, 'print').mockImplementation(() => {});
  await openInvoices(user);
  await screen.findByText('Page 1 of 3');
  const answer = deferred();
  const list = api.overrides.get('GET /api/invoices');
  api.overrides.set('GET /api/invoices', context => (context.url.includes('limit=100') ? answer.promise.then(() => list(context)) : list(context)));
  await user.click(screen.getByRole('button', { name: 'Print list' }));
  expect(screen.getByRole('button', { name: 'Preparing...' }).disabled).toBe(true);

  await user.click(screen.getByRole('button', { name: 'Show invoices' }));
  expect((await screen.findByRole('button', { name: 'Print list' })).disabled).toBe(false);
  answer.resolve();
  // enough time for the old answer to arrive
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(print).not.toHaveBeenCalled();
  expect(invoiceNumbers()).toHaveLength(20);
});

test('the invoice PDF is fetched with the token, then opened or saved', async () => {
  const user = userEvent.setup();
  fakeInvoices();
  URL.createObjectURL = vi.fn(() => 'blob:invoice-37');
  URL.revokeObjectURL = vi.fn();
  const open = vi.spyOn(window, 'open').mockReturnValue({});
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  api.overrides.set('GET /api/invoices/37/pdf', { ok: true, status: 200, blob: async () => new Blob(['%PDF-1.4'], { type: 'application/pdf' }) });
  await openInvoices(user);

  await user.click(await screen.findByRole('button', { name: 'Open the PDF of INV-20261203-000087' }));
  await waitFor(() => expect(open).toHaveBeenCalledWith('blob:invoice-37', '_blank'));
  expect(api.calls.find(call => call.path === '/api/invoices/37/pdf').options.headers.Authorization).toBe('Bearer token:8');

  await user.click(screen.getByRole('button', { name: 'Download INV-20261203-000087' }));
  await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
  expect(click.mock.contexts[0].download).toBe('INV-20261203-000087.pdf');
  expect(click.mock.contexts[0].href).toBe('blob:invoice-37');
  expect(screen.queryByRole('alert')).toBeNull();
});

test('a blocked tab or a missing PDF is explained', async () => {
  const user = userEvent.setup();
  fakeInvoices();
  URL.createObjectURL = vi.fn(() => 'blob:invoice-37');
  URL.revokeObjectURL = vi.fn();
  // a pop-up blocker makes window.open return null
  vi.spyOn(window, 'open').mockReturnValue(null);
  api.overrides.set('GET /api/invoices/37/pdf', { ok: true, status: 200, blob: async () => new Blob(['%PDF-1.4']) });
  await openInvoices(user);
  const openButton = await screen.findByRole('button', { name: 'Open the PDF of INV-20261203-000087' });
  await user.click(openButton);
  expect((await screen.findByRole('alert')).textContent).toBe('INV-20261203-000087: The browser blocked the new tab. Use Download instead.');

  api.overrides.set('GET /api/invoices/37/pdf', failure('The PDF of this invoice was not found on the server', 404));
  await user.click(openButton);
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('INV-20261203-000087: The PDF of this invoice was not found on the server'));
});
