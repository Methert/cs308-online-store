// Rules for the invoice list: GET /api/invoices?from=2026-12-01&to=2026-12-31&page=1&limit=20
const { z } = require('zod');
const { pageField } = require('./common');

function isRealDate(value) {
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

function dayField(label) {
  return z
    .string({ error: `${label} is required (YYYY-MM-DD)` })
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, { error: `${label} must be in YYYY-MM-DD form`, abort: true })
    .refine(isRealDate, { error: `${label} is not a real date` });
}

const invoiceListQuerySchema = z
  .object({
    from: dayField('from'),
    to: dayField('to'),
    page: pageField('page', 100000, 1),
    limit: pageField('limit', 100, 20),
  })
  // "YYYY-MM-DD" texts compare in date order.
  .refine((query) => query.from <= query.to, {
    error: 'from must be on or before to',
    path: ['to'],
  });

module.exports = { invoiceListQuerySchema };
