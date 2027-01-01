import { API_URL, ApiError } from './api.js';
import { isWholeNumber, toCents } from './inventory.js';
import { fromServerProduct } from './products-api.js';
import { readToken } from './storage.js';

// Everything the sales manager pages (Req. 11 and 16) send to the API or read from it.
// The endpoints are in backend/README.md and backend/src/routes:
//   prices            PATCH /api/products/:id/price     { "price": 25 }  (the price before the discount)
//   discounts         PATCH /api/products/:id/discount  { "discountPercent": 20 }
//   invoice list      GET   /api/invoices?from=&to=&page=&limit=  and GET /api/invoices/:id/pdf
//   return requests   GET   /api/returns  (every request, newest first, with the price paid per card)
//                     PATCH /api/returns/:id  { "action": "approve" }  or  { "action": "reject" }
//   revenue           GET   /api/revenue?from=&to=  (the totals of the range)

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

// more than $0 with at most 2 decimals, "19.999" would be rounded to 20.00
export function isPrice(value) {
  const cents = toCents(value);
  return cents > 0 && cents / 100 === Number(value);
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

// every day from `from` to `to`, both included, as "2026-11-03"
export function daysBetween(from, to) {
  const days = [];
  const day = new Date(`${from}T00:00:00`);
  while (toDateInput(day) <= to) {
    days.push(toDateInput(day));
    day.setDate(day.getDate() + 1);
  }
  return days;
}

// "2026-11-03" -> "Nov 3" (read as a local day, so the time zone cannot move it to Nov 2)
export function shortDay(date) {
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(new Date(`${date}T00:00:00`));
}

// --- prices and discounts --------------------------------------------------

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

// The price before the discount, a discount stays on the card and is taken from the new price.
// previousPrice is the price before this change. Orders that were already placed keep their price.
export async function savePrice(authorizedRequest, productId, price) {
  const data = await authorizedRequest(`/products/${productId}/price`, { method: 'PATCH', body: { price } });
  return { product: fromServerSaleProduct(data.product), previousPrice: toCents(data.previousPrice) };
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
export async function loadInvoices(authorizedRequest, { from, to, page, limit = 20 }, signal) {
  const data = await authorizedRequest(`/invoices?from=${from}&to=${to}&page=${page}&limit=${limit}`, { signal });
  return {
    invoices: data.invoices.map(fromServerInvoice),
    count: data.summary.count,
    totalAmount: toCents(data.summary.totalAmount),
    totalPages: data.pagination.totalPages,
  };
}

// the invoices of every page in one list, to print them (100 per page is the API limit)
export async function loadAllInvoices(authorizedRequest, range, signal) {
  const list = await loadInvoices(authorizedRequest, { ...range, page: 1, limit: 100 }, signal);
  for (let page = 2; page <= list.totalPages; page++) {
    const next = await loadInvoices(authorizedRequest, { ...range, page, limit: 100 }, signal);
    list.invoices.push(...next.invoices);
  }
  return list;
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

// --- return requests --------------------------------------------------------

// GET /api/returns sends the database column names (refund_amount, ...) and no card name,
// the page takes the card name from the shop's catalog
export function fromServerReturn(row) {
  return {
    id: row.id,
    status: row.status,
    quantity: row.quantity,
    // the price of one card the customer paid, after the discount of the order day (order_items.unit_price)
    paidPrice: toCents(row.unit_price),
    // quantity × the price paid, the backend saves it when the customer asks for the return (Req. 16)
    refund: toCents(row.refund_amount),
    reason: row.reason ?? '',
    requestedAt: row.created_at,
    // when the sales manager approved or rejected it, null while it is waiting
    decidedAt: row.reviewed_at ?? null,
    orderId: row.order_id,
    customerId: row.user_id,
    customerName: row.customer_name,
    productId: row.product_id,
  };
}

// every return request, newest first (the page filters them by status itself)
export async function loadReturns(authorizedRequest, signal) {
  const data = await authorizedRequest('/returns', { signal });
  return data.returns.map(fromServerReturn);
}

// action is "approve" or "reject", the answer has the new status ("approved" or "rejected")
// approving puts the cards back in stock, the customer gets an email either way
export async function reviewReturn(authorizedRequest, id, action) {
  const data = await authorizedRequest(`/returns/${id}`, { method: 'PATCH', body: { action } });
  return data.status;
}

// --- revenue -----------------------------------------------------------------

// every day is one request, so a range can be at most this long
export const MAX_REVENUE_DAYS = 92;

// rows in dollars -> the same days in cents, profit = revenue - cost (negative is a loss)
export function dailyTotals(rows) {
  return rows.map(row => {
    const revenue = toCents(row.revenue);
    const cost = toCents(row.cost);
    return { date: row.date, revenue, cost, profit: revenue - cost };
  });
}

export function sumTotals(days) {
  return days.reduce((sum, day) => ({
    revenue: sum.revenue + day.revenue,
    cost: sum.cost + day.cost,
    profit: sum.profit + day.profit,
  }), { revenue: 0, cost: 0, profit: 0 });
}

// GET /api/revenue gives the totals of a range: { revenue, cost, profit, orderCount, itemsSold }.
// The chart needs every day, so each day is asked on its own (from and to are that day).
// The backend leaves out cancelled orders and counts half of the price when a card has no cost (Req. 11).
export async function loadRevenue(authorizedRequest, { from, to }, signal) {
  const days = daysBetween(from, to);
  const answers = await Promise.all(days.map(day => authorizedRequest(`/revenue?from=${day}&to=${day}`, { signal })));
  return dailyTotals(answers.map((data, index) => ({ date: days[index], revenue: data.revenue, cost: data.cost })));
}
