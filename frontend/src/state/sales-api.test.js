import { expect, test, vi } from 'vitest';
import { api, failure } from '../test/api-fixture.js';
import {
  dailyTotals, fetchInvoicePdf, fromServerInvoice, fromServerReturn, fromServerSaleProduct, isDiscount, lastDays, sumTotals, toDateInput,
} from './sales-api.js';
import { AUTH_KEY } from './storage.js';

test('revenue rows are added up per day in cents, a card without a cost costs half of its price', () => {
  const days = dailyTotals([
    { date: '2026-11-05', revenue: 30, cost: 40 },
    { date: '2026-11-03', revenue: 45, cost: 20 },
    { date: '2026-11-03T15:30:00.000Z', revenue: 10.5, cost: null },
  ]);
  expect(days).toEqual([
    { date: '2026-11-03', revenue: 5550, cost: 2525, profit: 3025 },
    // more cost than revenue is a loss
    { date: '2026-11-05', revenue: 3000, cost: 4000, profit: -1000 },
  ]);
  expect(sumTotals(days)).toEqual({ revenue: 8550, cost: 6525, profit: 2025 });
  expect(sumTotals([])).toEqual({ revenue: 0, cost: 0, profit: 0 });
});

test('the default date range is the last 30 days with today included', () => {
  expect(toDateInput(new Date(2026, 0, 5))).toBe('2026-01-05');
  expect(lastDays(30, new Date(2026, 11, 4))).toEqual({ from: '2026-11-05', to: '2026-12-04' });
  expect(lastDays(1, new Date(2026, 11, 4))).toEqual({ from: '2026-12-04', to: '2026-12-04' });
});

test('a discount is a whole percent from 0 to 90', () => {
  for (const value of ['0', '20', '90', 45]) expect(isDiscount(value)).toBe(true);
  for (const value of ['91', '-5', '2.5', '', 'ten']) expect(isDiscount(value)).toBe(false);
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

test('a return request keeps the refund the customer paid in cents', () => {
  // the database sends DECIMAL columns as text when they are not changed to numbers
  expect(fromServerReturn({
    id: 12, status: 'requested', quantity: 2, refundAmount: '39.80', reason: null, createdAt: '2026-12-01T10:00:00.000Z',
    orderId: 1001, customer: { id: 99, name: 'Demo Customer' }, product: { id: 193, name: 'Mew ex' },
  })).toEqual({
    id: 12, status: 'requested', quantity: 2, refund: 3980, reason: '', requestedAt: '2026-12-01T10:00:00.000Z',
    orderId: 1001, customerId: 99, customerName: 'Demo Customer', productId: 193, productName: 'Mew ex',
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
