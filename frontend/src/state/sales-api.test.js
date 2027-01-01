import { expect, test, vi } from 'vitest';
import { api, failure } from '../test/api-fixture.js';
import {
  daysBetween, fetchInvoicePdf, fromServerInvoice, fromServerReturn, fromServerSaleProduct, isDiscount, isPrice, lastDays, loadAllInvoices,
  loadRevenue, sumTotals, toDateInput,
} from './sales-api.js';
import { AUTH_KEY } from './storage.js';

test('revenue is asked one day at a time and kept in cents', async () => {
  // the totals GET /api/revenue sends for each day (the backend already counts half of the price when a card has no cost)
  const totals = { '2026-11-30': { revenue: 45, cost: 20 }, '2026-12-01': { revenue: 10.5, cost: 15 } };
  const authorizedRequest = vi.fn(async path => {
    const day = new URLSearchParams(path.split('?')[1]).get('from');
    return { revenue: totals[day]?.revenue ?? 0, cost: totals[day]?.cost ?? 0 };
  });
  const days = await loadRevenue(authorizedRequest, { from: '2026-11-30', to: '2026-12-02' });
  expect(authorizedRequest.mock.calls.map(call => call[0])).toEqual([
    '/revenue?from=2026-11-30&to=2026-11-30',
    '/revenue?from=2026-12-01&to=2026-12-01',
    '/revenue?from=2026-12-02&to=2026-12-02',
  ]);
  expect(days).toEqual([
    { date: '2026-11-30', revenue: 4500, cost: 2000, profit: 2500 },
    // more cost than revenue is a loss
    { date: '2026-12-01', revenue: 1050, cost: 1500, profit: -450 },
    { date: '2026-12-02', revenue: 0, cost: 0, profit: 0 },
  ]);
  expect(sumTotals(days)).toEqual({ revenue: 5550, cost: 3500, profit: 2050 });
  expect(sumTotals([])).toEqual({ revenue: 0, cost: 0, profit: 0 });
});

test('the default date range is the last 30 days with today included', () => {
  expect(toDateInput(new Date(2026, 0, 5))).toBe('2026-01-05');
  expect(lastDays(30, new Date(2026, 11, 4))).toEqual({ from: '2026-11-05', to: '2026-12-04' });
  expect(lastDays(1, new Date(2026, 11, 4))).toEqual({ from: '2026-12-04', to: '2026-12-04' });
  expect(daysBetween('2026-11-29', '2026-12-02')).toEqual(['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02']);
  expect(daysBetween('2028-02-28', '2028-03-01')).toEqual(['2028-02-28', '2028-02-29', '2028-03-01']);
  expect(daysBetween(lastDays(30).from, lastDays(30).to)).toHaveLength(30);
});

test('a discount is a whole percent from 0 to 90', () => {
  for (const value of ['0', '20', '90', 45]) expect(isDiscount(value)).toBe(true);
  for (const value of ['91', '-5', '2.5', '', 'ten']) expect(isDiscount(value)).toBe(false);
});

test('a price is more than $0 and has at most 2 decimals', () => {
  for (const value of ['0.01', '19.99', '22.5', '30', '1234.56', 45]) expect(isPrice(value)).toBe(true);
  for (const value of ['0', '0.00', '0.001', '-5', '19.999', '', 'ten']) expect(isPrice(value)).toBe(false);
});

test('a product keeps its discount and the price the customer pays in cents', () => {
  const product = { ...api.products[0], serialNumber: 'PC-151-1', price: 22.5, discountPercent: 20, discountedPrice: 18, isActive: true };
  expect(fromServerSaleProduct(product)).toMatchObject({ id: product.id, serial: 'PC-151-1', price: 2250, discountPercent: 20, salePrice: 1800 });
  // an answer without the discount fields means there is no discount
  expect(fromServerSaleProduct({ ...api.products[0], price: 12.9 })).toMatchObject({ discountPercent: 0, salePrice: 1290 });
});

test('an invoice from the invoice list gets short names and cents', () => {
  expect(fromServerInvoice({
    id: 37, invoiceNumber: 'INV-20261203-000087', orderId: 87, orderStatus: 'processing',
    customer: { id: 99, name: 'Demo Customer', email: 'customer@pokeshop.test', taxId: '12345678901' },
    totalPrice: 36, emailed: false, emailedAt: null, createdAt: '2026-12-03T09:12:00.000Z', pdfUrl: null,
  })).toEqual({
    id: 37, number: 'INV-20261203-000087', orderId: 87, orderStatus: 'processing', customerName: 'Demo Customer',
    customerEmail: 'customer@pokeshop.test', total: 3600, createdAt: '2026-12-03T09:12:00.000Z', pdfUrl: null,
  });
});

test('the invoices of every page come back as one list', async () => {
  // 250 invoices, the API sends at most 100 of them per page
  const authorizedRequest = vi.fn(async path => {
    const query = new URLSearchParams(path.split('?')[1]);
    const first = (Number(query.get('page')) - 1) * 100 + 1;
    const invoices = [];
    for (let id = first; id <= Math.min(first + 99, 250); id++) invoices.push({ id, invoiceNumber: `INV-${id}`, totalPrice: 10 });
    return { invoices, summary: { count: 250, totalAmount: 2500 }, pagination: { totalPages: 3 } };
  });
  const list = await loadAllInvoices(authorizedRequest, { from: '2026-11-01', to: '2026-11-30' });
  expect(authorizedRequest.mock.calls.map(call => call[0])).toEqual([
    '/invoices?from=2026-11-01&to=2026-11-30&page=1&limit=100',
    '/invoices?from=2026-11-01&to=2026-11-30&page=2&limit=100',
    '/invoices?from=2026-11-01&to=2026-11-30&page=3&limit=100',
  ]);
  expect(list.invoices.map(invoice => invoice.id)).toEqual(Array.from({ length: 250 }, (_, index) => index + 1));
  expect(list).toMatchObject({ count: 250, totalAmount: 250000 });
});

test('a return request gets short names, the price paid per card and the refund in cents', () => {
  // GET /api/returns sends the column names of the database, and DECIMAL columns as text
  expect(fromServerReturn({
    id: 12, order_item_id: 501, user_id: 99, quantity: 2, unit_price: '19.90', refund_amount: '39.80', status: 'requested',
    reason: null, created_at: '2026-12-01T10:00:00.000Z', reviewed_at: null, product_id: 193, order_id: 1001,
    customer_name: 'Demo Customer', customer_email: 'customer@pokeshop.test',
  })).toEqual({
    id: 12, status: 'requested', quantity: 2, paidPrice: 1990, refund: 3980, reason: '', requestedAt: '2026-12-01T10:00:00.000Z',
    decidedAt: null, orderId: 1001, customerId: 99, customerName: 'Demo Customer', productId: 193,
  });
});

test('the invoice PDF is downloaded with the sign-in token and given back as a blob URL', async () => {
  sessionStorage.setItem(AUTH_KEY, 'token:8');
  URL.createObjectURL = vi.fn(() => 'blob:invoice-37');
  const pdf = new Blob(['%PDF-1.4'], { type: 'application/pdf' });
  api.overrides.set('GET /api/invoices/37/pdf', { ok: true, status: 200, blob: async () => pdf });
  expect(await fetchInvoicePdf('/api/invoices/37/pdf')).toBe('blob:invoice-37');
  expect(api.calls[0].options.headers.Authorization).toBe('Bearer token:8');
  expect(URL.createObjectURL).toHaveBeenCalledWith(pdf);
});

test('a missing invoice PDF gives the message of the server', async () => {
  api.overrides.set('GET /api/invoices/38/pdf', failure('The PDF of this invoice was not found on the server', 404));
  await expect(fetchInvoicePdf('/api/invoices/38/pdf'))
    .rejects.toMatchObject({ message: 'The PDF of this invoice was not found on the server', status: 404 });
});
