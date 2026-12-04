// Endpoints under /api/invoices: the managers' invoice list (requirements 11 and 12).
// Sales managers and product managers may use them.
//   GET /api/invoices?from=2026-12-01&to=2026-12-31   invoices of a date range (both days included)
//                                                     &page=&limit=  + count and total amount
//   GET /api/invoices/:id                             one invoice with its cards
//   GET /api/invoices/:id/pdf                         the PDF, to print or save (?download=1)
const express = require('express');
const { validateQuery } = require('../middleware/validateQuery');
const { parseId } = require('../validators/common');
const { invoiceListQuerySchema } = require('../validators/invoice.schemas');

function createInvoiceRouter({ invoiceListService, authenticate, requireRole, ROLES }) {
  const router = express.Router();
  router.use(authenticate, requireRole(ROLES.SALES_MANAGER, ROLES.PRODUCT_MANAGER));
  const invoiceId = (req) => parseId(req.params.id, 'Invoice id');

  router.get('/', validateQuery(invoiceListQuerySchema), async (req, res) => {
    const result = await invoiceListService.listInvoices(req.validatedQuery);
    res.status(200).json({ data: result });
  });

  router.get('/:id', async (req, res) => {
    const invoice = await invoiceListService.getInvoice(invoiceId(req));
    res.status(200).json({ data: { invoice } });
  });

  router.get('/:id/pdf', async (req, res) => {
    const { filePath, fileName } = await invoiceListService.getPdfFile(invoiceId(req));
    // "inline" opens it in the browser (to print); "attachment" saves it as a file.
    const disposition = req.query.download === '1' ? 'attachment' : 'inline';
    res.set('Content-Disposition', `${disposition}; filename="${fileName}"`);
    res.type('application/pdf');
    res.sendFile(filePath);
  });

  return router;
}

module.exports = { createInvoiceRouter };
