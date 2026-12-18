// Fake invoice repository that keeps invoices in an array.
// It behaves like src/repositories/invoice.repository.js without a database.
function createInMemoryInvoiceRepository() {
  const invoices = [];

  return {
    invoices,

    // Test helper: adds an invoice for an order made on the given day.
    addInvoice({ createdAt, totalPrice = 50, pdfPath, emailedAt = null, items, customer } = {}) {
      const id = invoices.length + 1;
      const invoice = {
        id,
        orderId: 100 + id,
        invoiceNumber: `INV-TEST-${String(id).padStart(6, '0')}`,
        totalPrice,
        pdfPath:
          pdfPath === undefined ? `/invoices/INV-TEST-${String(id).padStart(6, '0')}.pdf` : pdfPath,
        emailedAt,
        createdAt: createdAt ?? new Date(),
        order: {
          id: 100 + id,
          status: 'processing',
          deliveryAddress: 'Pallet Town, Route 1',
          createdAt: createdAt ?? new Date(),
          user: customer ?? {
            id: 1,
            name: 'Ash Ketchum',
            email: 'ash@pokeshop.test',
            taxId: '12345678901',
          },
          items: items ?? [
            {
              id: 1,
              productId: 7,
              quantity: 2,
              unitPrice: 25,
              product: { name: 'Pikachu', model: '173/165' },
            },
          ],
        },
      };
      invoices.push(invoice);
      return invoice;
    },

    async list({ from, to, skip, take }) {
      const inRange = invoices
        .filter((i) => i.createdAt >= from && i.createdAt < to)
        .sort((a, b) => b.createdAt - a.createdAt || b.id - a.id);
      return {
        items: inRange.slice(skip, skip + take),
        total: inRange.length,
        totalAmount: inRange.reduce((sum, i) => sum + Number(i.totalPrice), 0),
      };
    },

    async listForCustomer(userId) {
      return invoices
        .filter((i) => i.order.user.id === userId)
        .sort((a, b) => b.createdAt - a.createdAt || b.id - a.id);
    },

    async findById(id) {
      return invoices.find((i) => i.id === id) ?? null;
    },

    async findByOrderId(orderId) {
      return invoices.find((i) => i.orderId === orderId) ?? null;
    },
  };
}

module.exports = { createInMemoryInvoiceRepository };
