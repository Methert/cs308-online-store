// The managers' invoice list (requirements 11 and 12): view, print or save the invoices of a
// date range. Customers can see, print or save the invoices of their own orders.
// Creating invoices is Kerem's invoice.service.js; this file only reads them.
const path = require('path');
const fs = require('fs');
const { AppError } = require('../utils/AppError');
const { getDataCrypto } = require('../utils/dataCrypto');

// Where invoice.service.js writes the PDFs: public/invoices/INV-....pdf
const INVOICE_DIR = path.join(__dirname, '..', '..', 'public', 'invoices');

function toCustomer(user) {
  if (!user) return null;
  return { id: user.id, name: user.name, email: user.email, taxId: user.taxId ?? null };
}

function toInvoiceSummary(invoice) {
  return {
    id: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    orderId: invoice.orderId,
    orderStatus: invoice.order?.status ?? null,
    customer: toCustomer(invoice.order?.user),
    totalPrice: Number(invoice.totalPrice),
    emailed: invoice.emailedAt !== null && invoice.emailedAt !== undefined,
    emailedAt: invoice.emailedAt ?? null,
    createdAt: invoice.createdAt,
    pdfUrl: invoice.pdfPath ? `/api/invoices/${invoice.id}/pdf` : null,
  };
}

function toInvoiceDetail(invoice) {
  return {
    ...toInvoiceSummary(invoice),
    deliveryAddress: invoice.order?.deliveryAddress ?? null,
    orderedAt: invoice.order?.createdAt ?? null,
    items: (invoice.order?.items ?? []).map((item) => ({
      productId: item.productId,
      name: item.product?.name ?? null,
      model: item.product?.model ?? null,
      quantity: item.quantity,
      unitPrice: Number(item.unitPrice),
      lineTotal: Math.round(Number(item.unitPrice) * item.quantity * 100) / 100,
    })),
  };
}

// "2026-12-01" -> the first moment of that day (UTC).
function startOfDay(dateText) {
  return new Date(`${dateText}T00:00:00.000Z`);
}

function createInvoiceListService({
  invoiceRepository,
  invoiceDir = INVOICE_DIR,
  dataCrypto = getDataCrypto(),
}) {
  // customerId: set when a customer asks. Another customer's invoice answers 404, the same as a
  // missing one, so nobody can find out which invoice numbers exist.
  async function findOrThrow(id, { customerId } = {}) {
    const invoice = await invoiceRepository.findById(id);
    if (!invoice) throw new AppError(404, 'Invoice not found');
    if (customerId !== undefined && invoice.order?.user?.id !== customerId) {
      throw new AppError(404, 'Invoice not found');
    }
    return invoice;
  }

  return {
    // from and to are whole days, both included: from=2026-12-01&to=2026-12-01 is one day.
    async listInvoices({ from, to, page, limit }) {
      const fromDate = startOfDay(from);
      const toDate = startOfDay(to);
      toDate.setUTCDate(toDate.getUTCDate() + 1); // up to the end of the "to" day

      const { items, total, totalAmount } = await invoiceRepository.list({
        from: fromDate,
        to: toDate,
        skip: (page - 1) * limit,
        take: limit,
      });
      return {
        invoices: items.map(toInvoiceSummary),
        summary: { count: total, totalAmount: Math.round(totalAmount * 100) / 100 },
        pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      };
    },

    // The customer's own invoices ("My invoices"), newest first.
    async listCustomerInvoices(customerId) {
      const items = await invoiceRepository.listForCustomer(customerId);
      return { invoices: items.map(toInvoiceSummary) };
    },

    async getInvoice(id, { customerId } = {}) {
      return toInvoiceDetail(await findOrThrow(id, { customerId }));
    },

    // The invoice PDF, to send it to the browser for printing or saving. The file on disk may be
    // encrypted (requirement 17); content is always the plain PDF.
    // Only the file name from the database is used, so the path can never leave INVOICE_DIR.
    async getPdfFile(id, { customerId } = {}) {
      const invoice = await findOrThrow(id, { customerId });
      if (!invoice.pdfPath) {
        throw new AppError(404, 'The PDF of this invoice is not ready yet');
      }
      const fileName = path.basename(invoice.pdfPath);
      const filePath = path.join(invoiceDir, fileName);
      if (!fs.existsSync(filePath)) {
        throw new AppError(404, 'The PDF of this invoice was not found on the server');
      }
      let content;
      try {
        content = dataCrypto.decryptFile(fs.readFileSync(filePath));
      } catch {
        // Encrypted with another key, or no key set: never send a broken file.
        throw new AppError(500, 'The PDF of this invoice could not be opened');
      }
      return { filePath, fileName, content };
    },

    // Customer-facing: return the invoice detail for the customer's own order (req. 4).
    // Returns 404 when the invoice does not exist or belongs to a different user.
    async getInvoiceForCustomer(orderId, userId) {
      const invoice = await invoiceRepository.findByOrderId(orderId);
      if (!invoice || invoice.order?.user?.id !== userId) throw new AppError(404, 'Invoice not found');
      return toInvoiceDetail(invoice);
    },

    // Customer-facing: return the decrypted PDF for the customer's own order invoice (req. 4).
    async getPdfFileForCustomer(orderId, userId) {
      const invoice = await invoiceRepository.findByOrderId(orderId);
      if (!invoice || invoice.order?.user?.id !== userId) throw new AppError(404, 'Invoice not found');
      if (!invoice.pdfPath) throw new AppError(404, 'The PDF of this invoice is not ready yet');
      const fileName = path.basename(invoice.pdfPath);
      const filePath = path.join(invoiceDir, fileName);
      if (!fs.existsSync(filePath)) {
        throw new AppError(404, 'The PDF of this invoice was not found on the server');
      }
      let content;
      try {
        content = dataCrypto.decryptFile(fs.readFileSync(filePath));
      } catch {
        throw new AppError(500, 'The PDF of this invoice could not be opened');
      }
      return { fileName, content };
    },
  };
}

module.exports = { createInvoiceListService, toInvoiceSummary, INVOICE_DIR };
