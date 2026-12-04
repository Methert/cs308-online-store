import { API_URL, ApiError } from './api.js';
import { isWholeNumber, toCents } from './inventory.js';
import { fromServerProduct } from './products-api.js';
import { readToken } from './storage.js';

// Everything the sales manager pages (Req. 11 and 16) send to the API or read from it.
//
// Discounts and invoices use the endpoints in backend/README.md ("Discount API", "Invoice list API").
//
// Return requests and revenue have no endpoint on dev yet. The pages expect these ones;
// if the real API is different, only this file has to change:
//   GET   /api/returns?status=requested&page=1
//         -> { returns: [{ id, status, quantity, refundAmount, reason, createdAt, orderId,
//                          customer: { id, name, email }, product: { id, name } }], pagination }
//   PATCH /api/returns/:id   { "status": "approved" }  or  { "status": "rejected" }
//         -> { returnRequest: { ...the same fields, with the new status } }
//         approving puts the cards back in stock and refunds the price that was paid (Req. 16)
//   GET   /api/revenue?from=2026-11-01&to=2026-11-30   (both days included, like /api/invoices)
//         -> { days: [{ date: "2026-11-03", revenue: 45, cost: 22.5 }] }
//         one row per day (one row per sold card also works); cost can be null (Req. 11)

// the database allows 0 to 90 percent, so a card is never free
export const MAX_DISCOUNT = 90;

// same values as the return_status enum in the database
export const returnStatusLabels = {
  requested: 'Requested',
  approved: 'Approved',
  rejected: 'Rejected',
};

export function isDiscount(value) {
  return isWholeNumber(value) && Number(value) <= MAX_DISCOUNT;
}

// a Date as "2026-11-03", the format of <input type="date"> and of the API
export function toDateInput(date) {
  const pad = number => String(number).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// the last `days` days, today included
export function lastDays(days, today = new Date()) {
  const from = new Date(today);
  from.setDate(from.getDate() - (days - 1));
  return { from: toDateInput(from), to: toDateInput(today) };
}

// "2026-11-03" -> "Nov 3" (read as a local day, so the time zone cannot move it to Nov 2)
export function shortDay(date) {
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(new Date(`${date}T00:00:00`));
}

// --- discounts -------------------------------------------------------------

// a product with the discount fields, prices in cents like on the manage page
export function fromServerSaleProduct(product) {
  return {
    ...fromServerProduct(product),
    discountPercent: product.discountPercent ?? 0,
    // what the customer pays, the server rounds it the same way as at checkout
    salePrice: toCents(product.discountedPrice ?? product.price),
  };
}

// every product that is on sale (100 per page is the API limit)
export async function loadSaleProducts(authorizedRequest, signal) {
  const products = [];
  for (let page = 1, totalPages = 1; page <= totalPages; page++) {
    const data = await authorizedRequest(`/products/manage?status=active&limit=100&page=${page}`, { signal });
    products.push(...data.products);
    totalPages = data.pagination?.totalPages ?? 1;
  }
  return products.map(fromServerSaleProduct);
}

// notification: how many customers have the card on their wish list and how many emails went out
export async function saveDiscount(authorizedRequest, productId, discountPercent) {
  const data = await authorizedRequest(`/products/${productId}/discount`, { method: 'PATCH', body: { discountPercent } });
  return { product: fromServerSaleProduct(data.product), notification: data.notification };
}

// --- invoices --------------------------------------------------------------

export function fromServerInvoice(invoice) {
  return {
    id: invoice.id,
    number: invoice.invoiceNumber,
    orderId: invoice.orderId,
    orderStatus: invoice.orderStatus,
    customerName: invoice.customer?.name ?? 'Unknown customer',
    customerEmail: invoice.customer?.email ?? '',
    total: toCents(invoice.totalPrice),
    createdAt: invoice.createdAt,
    // null while the PDF is still being made
    pdfUrl: invoice.pdfUrl,
  };
}

// one page of the invoices between two days (both days included)
// count and totalAmount are for the whole range, not only this page
export async function loadInvoices(authorizedRequest, { from, to, page }, signal) {
  const data = await authorizedRequest(`/invoices?from=${from}&to=${to}&page=${page}`, { signal });
  return {
    invoices: data.invoices.map(fromServerInvoice),
    count: data.summary.count,
    totalAmount: toCents(data.summary.totalAmount),
    totalPages: data.pagination.totalPages,
  };
}

// The PDF needs the Authorization header, so a normal link cannot open it.
// It is downloaded with fetch and given to the browser as a blob URL (see backend/README.md).
export async function fetchInvoicePdf(pdfUrl) {
  let response;
  try {
    response = await fetch(`${API_URL}${pdfUrl}`, { headers: { Authorization: `Bearer ${readToken()}` } });
  } catch {
    throw new ApiError('The shop could not be reached. Check your connection and try again.');
  }
  if (!response.ok) {
    // errors come as JSON like every other API answer
    const payload = await response.json().catch(() => null);
    throw new ApiError(payload?.error || 'The invoice PDF could not be loaded.', response.status);
  }
  return URL.createObjectURL(await response.blob());
}

// --- return requests (endpoint expected, see the top of this file) ---------

export function fromServerReturn(row) {
  return {
    id: row.id,
    status: row.status,
    quantity: row.quantity,
    // the price the customer really paid, after any discount (Req. 16)
    refund: toCents(row.refundAmount),
    reason: row.reason ?? '',
    requestedAt: row.createdAt,
    orderId: row.orderId,
    customerId: row.customer?.id,
    customerName: row.customer?.name ?? '',
    productId: row.product?.id,
    productName: row.product?.name ?? '',
  };
}

export async function loadReturns(authorizedRequest, { status, page }, signal) {
  const query = status === 'all' ? `?page=${page}` : `?status=${status}&page=${page}`;
  const data = await authorizedRequest(`/returns${query}`, { signal });
  return { returns: data.returns.map(fromServerReturn), totalPages: data.pagination.totalPages };
}

// decision is "approved" or "rejected", the server sends the changed request back
export async function reviewReturn(authorizedRequest, id, decision) {
  const data = await authorizedRequest(`/returns/${id}`, { method: 'PATCH', body: { status: decision } });
  return data.returnRequest.status;
}

// --- revenue (endpoint expected, see the top of this file) -----------------

// rows in dollars -> one entry per day in cents, oldest day first
// profit = revenue - cost, a negative profit is a loss
export function dailyTotals(rows) {
  const days = new Map();
  for (const row of rows) {
    const date = row.date.slice(0, 10);
    const revenue = toCents(row.revenue);
    // no cost was entered for the card: it is half of the sale price (Req. 11)
    const cost = row.cost == null ? Math.round(revenue / 2) : toCents(row.cost);
    const day = days.get(date) ?? { date, revenue: 0, cost: 0 };
    day.revenue += revenue;
    day.cost += cost;
    days.set(date, day);
  }
  return [...days.values()]
    .map(day => ({ ...day, profit: day.revenue - day.cost }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function sumTotals(days) {
  return days.reduce((sum, day) => ({
    revenue: sum.revenue + day.revenue,
    cost: sum.cost + day.cost,
    profit: sum.profit + day.profit,
  }), { revenue: 0, cost: 0, profit: 0 });
}

export async function loadRevenue(authorizedRequest, { from, to }, signal) {
  const data = await authorizedRequest(`/revenue?from=${from}&to=${to}`, { signal });
  return dailyTotals(data.days);
}
