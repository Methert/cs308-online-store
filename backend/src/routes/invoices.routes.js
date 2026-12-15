// Endpoints under /api/invoices.
// Managers' invoice list (requirements 11 and 12), sales managers and product managers:
//   GET /api/invoices?from=2026-12-01&to=2026-12-31   invoices of a date range (both days included)
//                                                     &page=&limit=  + count and total amount
// Customer's own invoices (Sprint 5 Review):
//   GET /api/invoices/mine                            the invoices of my orders, newest first
// Both (a customer only for an invoice of their own order, otherwise 404):
//   GET /api/invoices/:id                             one invoice with its cards
//   GET /api/invoices/:id/pdf                         the PDF, to print or save (?download=1)
const express = require('express');
const { validateQuery } = require('../middleware/validateQuery');
const { parseId } = require('../validators/common');
const { invoiceListQuerySchema } = require('../validators/invoice.schemas');

function createInvoiceRouter({ invoiceListService, authenticate, requireRole, ROLES }) {
  const router = express.Router();
  const managers = requireRole(ROLES.SALES_MANAGER, ROLES.PRODUCT_MANAGER);
  const managersOrCustomer = requireRole(
    ROLES.SALES_MANAGER,
    ROLES.PRODUCT_MANAGER,
    ROLES.CUSTOMER,
  );
  router.use(authenticate);
  const invoiceId = (req) => parseId(req.params.id, 'Invoice id');
  // A customer only gets their own invoices; managers get every invoice.
  const viewer = (req) => (req.user.role === ROLES.CUSTOMER ? { customerId: req.user.id } : {});

  router.get('/', managers, validateQuery(invoiceListQuerySchema), async (req, res) => {
    const result = await invoiceListService.listInvoices(req.validatedQuery);
    res.status(200).json({ data: result });
  });

  // Before "/:id", otherwise "mine" would be read as an invoice id.
  router.get('/mine', requireRole(ROLES.CUSTOMER), async (req, res) => {
    const result = await invoiceListService.listCustomerInvoices(req.user.id);
    res.status(200).json({ data: result });
  });

  router.get('/:id', managersOrCustomer, async (req, res) => {
    const invoice = await invoiceListService.getInvoice(invoiceId(req), viewer(req));
    res.status(200).json({ data: { invoice } });
  });

  router.get('/:id/pdf', managersOrCustomer, async (req, res) => {
    const { fileName, content } = await invoiceListService.getPdfFile(invoiceId(req), viewer(req));
    // "inline" opens it in the browser (to print); "attachment" saves it as a file.
    const disposition = req.query.download === '1' ? 'attachment' : 'inline';
    res.set('Content-Disposition', `${disposition}; filename="${fileName}"`);
    res.type('application/pdf');
    // The file is decrypted in memory (requirement 17), so it is sent as bytes, not with sendFile.
    res.send(content);
  });

  return router;
}

module.exports = { createInvoiceRouter };
