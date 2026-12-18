// Reads the invoices table for the managers' invoice list (requirements 11 and 12).
// The invoices themselves are created by Kerem's invoice.service.js after each order.

const WITH_ORDER = {
  order: {
    select: {
      id: true,
      status: true,
      deliveryAddress: true,
      user: { select: { id: true, name: true, email: true, taxId: true } },
    },
  },
};

// from: first moment to include; to: first moment NOT included (the day after the last day).
function createdBetween(from, to) {
  return { createdAt: { gte: from, lt: to } };
}

function createInvoiceRepository(prisma) {
  return {
    // One page of invoices, newest first, plus the number and the sum of ALL invoices in range.
    async list({ from, to, skip, take }) {
      const where = createdBetween(from, to);
      const [items, summary] = await prisma.$transaction([
        prisma.invoice.findMany({
          where,
          include: WITH_ORDER,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip,
          take,
        }),
        prisma.invoice.aggregate({ where, _count: { _all: true }, _sum: { totalPrice: true } }),
      ]);
      return {
        items,
        total: summary._count._all,
        totalAmount: Number(summary._sum.totalPrice ?? 0),
      };
    },

    // One invoice with the cards on the order (to view or print it).
    findById(id) {
      return prisma.invoice.findUnique({
        where: { id },
        include: {
          order: {
            select: {
              ...WITH_ORDER.order.select,
              createdAt: true,
              items: {
                select: {
                  id: true,
                  productId: true,
                  quantity: true,
                  unitPrice: true,
                  product: { select: { name: true, model: true } },
                },
                orderBy: { id: 'asc' },
              },
            },
          },
        },
      });
    },

    // One invoice looked up by its order (for the customer's own invoice view, req. 4).
    findByOrderId(orderId) {
      return prisma.invoice.findUnique({
        where: { orderId },
        include: {
          order: {
            select: {
              ...WITH_ORDER.order.select,
              createdAt: true,
              items: {
                select: {
                  id: true,
                  productId: true,
                  quantity: true,
                  unitPrice: true,
                  product: { select: { name: true, model: true } },
                },
                orderBy: { id: 'asc' },
              },
            },
          },
        },
      });
    },
  };
}

module.exports = { createInvoiceRepository };
