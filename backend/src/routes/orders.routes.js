// Endpoints under /api/orders  (all require login)
//   POST /api/orders                   -> place order from cart (req. 3, 4)
//   GET  /api/orders                   -> list my orders with status (req. 3)
//   GET  /api/orders/:id               -> single order detail
//   GET  /api/orders/:id/invoice       -> customer's own invoice detail (req. 4)
//   GET  /api/orders/:id/invoice/pdf   -> customer's own invoice PDF (req. 4)
//   PUT  /api/orders/:id/cancel        -> cancel while still processing (req. 14)
//   POST /api/orders/:id/return        -> request return within 30 days of delivery (req. 16)
//
// Concurrency (req. 18): stock is decremented inside a serialisable transaction with a
// conditional UPDATE … WHERE stock_quantity >= required. If two requests race for the last
// card, the database rejects one of them atomically – no overselling.
//
// Cancel race fix: the status change is also a conditional UPDATE (WHERE status = 'processing').
// If two cancel requests race, only the first UPDATE touches a row; the second gets 0 rows and
// returns 409 without ever restoring stock.
const crypto  = require('crypto');
const express = require('express');
const { AppError }          = require('../utils/AppError');
const { ROLES }             = require('../constants/roles');
const { createInvoiceService } = require('../services/invoice.service');
const { createReturnService }  = require('../services/return.service');
const { createShipmentsForOrder } = require('../db/shipments');
// Shared validation, same as every other route (added by Berat for consistent API errors).
const { validateBody }      = require('../middleware/validateBody');
const { parseId }           = require('../validators/common');
const { placeOrderSchema, returnRequestSchema } = require('../validators/order.schemas');
// The sales manager's discount (added by Berat, Sprint 6): the customer pays the discounted price.
const { discountedPrice }   = require('../utils/pricing');
// The delivery address is encrypted in the database (req. 17); the customer sees plain text.
const { encryptOrderAddress, decryptOrder } = require('../utils/dataCrypto');

// Same test cards the frontend checkout page declines (req. 15).
const DECLINED_CARDS = {
  '4000000000000002': 'Your card was declined.',
  '4000000000009995': 'Insufficient funds.',
};

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

const ORDER_INCLUDE = {
  // null until the invoice is made. The PDF path stays on the server (issue 75).
  invoice: { select: { id: true, invoiceNumber: true } },
  items: {
    include: {
      product: { select: { id: true, name: true, imageUrl: true } },
      review: { select: { id: true, rating: true, commentStatus: true } },
      // Each card's own shipment, so My orders shows every seller's status (requirement 3).
      shipment: { select: { id: true, status: true, distributor: { select: { name: true } } } },
      // Each card's return requests, oldest first, so My orders can show "Return requested",
      // "Refunded" or "Return rejected" and how many cards can still be returned (req. 16).
      // Added by Berat (Sprint 6).
      returnRequests: {
        select: {
          id: true,
          quantity: true,
          status: true,
          refundAmount: true,
          reason: true,
          createdAt: true,
          reviewedAt: true,
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      },
    },
  },
};

// Same id rule as every other route: "abc", "1e3" and ids too large for the database give 400.
function parseOrderId(raw) {
  return parseId(raw, 'Order id');
}

function createOrderRouter({ prisma, authenticate, requireRole, config, invoiceListService }) {
  const router = express.Router();
  router.use(authenticate); // every order endpoint requires login

  const invoiceService = prisma ? createInvoiceService({ prisma }) : null;
  const returnService  = prisma ? createReturnService({ prisma })  : null;

  // POST /api/orders  – place order from the logged-in user's cart (mock payment)
  // placeOrderSchema checks deliveryAddress, paymentInfo.cardHolder and paymentInfo.cardNumber
  // (spaces already removed) before the code below runs.
  router.post('/', validateBody(placeOrderSchema), async (req, res) => {
    const { deliveryAddress, paymentInfo } = req.body;

    // Card fields for the Payment record (req. 17).
    const rawCard   = paymentInfo.cardNumber;
    const cardLast4 = rawCard.slice(-4);

    // Mock bank: same test cards as the frontend checkout page (req. 15).
    const declineMessage = DECLINED_CARDS[rawCard];
    if (declineMessage) throw new AppError(402, declineMessage);

    // HMAC with a secret key instead of a plain hash (req. 17).
    const cardHash = crypto.createHmac('sha256', config.cardHmacSecret).update(rawCard).digest('hex');

    const cart = await prisma.cart.findUnique({
      where: { userId: req.user.id },
      include: {
        items: {
          include: { product: { select: { id: true, name: true, price: true, discountPercent: true, stockQuantity: true } } },
        },
      },
    });

    if (!cart?.items.length) throw new AppError(400, 'Cart is empty');

    // Price per card after the sales manager's discount (req. 11).
    const unitPriceOf = (item) => discountedPrice(item.product.price, item.product.discountPercent);
    const totalPrice = Math.round(
      cart.items.reduce((sum, item) => sum + unitPriceOf(item) * item.quantity * 100, 0),
    ) / 100;

    const order = await prisma.$transaction(async (tx) => {
      // Atomic conditional decrement: WHERE stock_quantity >= needed.
      // If two concurrent orders race for the last card, the second UPDATE touches 0 rows and
      // throws, so only one order succeeds (req. 18).
      // Always in the same order (by card id): two orders with the same cards in a different bag
      // order would otherwise each lock one card and wait for the other's, and PostgreSQL would
      // kill one of them with "deadlock detected" (found by npm run test:load).
      const byCardId = [...cart.items].sort((a, b) => a.product.id - b.product.id);
      for (const item of byCardId) {
        const updated = await tx.$executeRaw`
          UPDATE products
          SET    stock_quantity = stock_quantity - ${item.quantity}
          WHERE  id             = ${item.product.id}
          AND    stock_quantity >= ${item.quantity}
        `;
        if (updated === 0) {
          throw new AppError(
            409,
            `"${item.product.name}" ran out of stock while your order was being placed`,
          );
        }
      }

      const newOrder = await tx.order.create({
        data: {
          userId:          req.user.id,
          status:          'processing',
          totalPrice,
          deliveryAddress: encryptOrderAddress(deliveryAddress),
          items: {
            create: cart.items.map((item) => ({
              productId: item.product.id,
              quantity:  item.quantity,
              unitPrice: unitPriceOf(item), // price paid after discount — never changed, used for refunds
            })),
          },
        },
        include: ORDER_INCLUDE,
      });

      // Store the payment record. The full card number is never kept, only the last four
      // digits and an HMAC (req. 17).
      await tx.payment.create({
        data: {
          orderId:       newOrder.id,
          amount:        totalPrice,
          cardHolder:    String(paymentInfo.cardHolder),
          cardLast4,
          cardHash,
          bankReference: `MOCK-${Date.now()}`,
        },
      });

      await createShipmentsForOrder(tx, newOrder.id);

      await tx.cartItem.deleteMany({ where: { cartId: cart.id } });

      // Plain again for the answer and the invoice.
      return decryptOrder(newOrder);
    });

    // Fire-and-forget: invoice generation and email do not delay the HTTP response.
    // A failure here is logged but does not undo the already-committed order.
    if (invoiceService) {
      invoiceService.generateAndSend(order).catch((err) => {
        console.error(`Invoice generation failed for order ${order.id}:`, err.message);
      });
    }

    res.status(201).json({ data: order });
  });

  // GET /api/orders  – order history (req. 3)
  router.get('/', async (req, res) => {
    const orders = await prisma.order.findMany({
      where:   { userId: req.user.id },
      include: ORDER_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
    res.json({ data: { orders: orders.map((order) => decryptOrder(order)) } });
  });

  // GET /api/orders/:id
  router.get('/:id', async (req, res) => {
    const id    = parseOrderId(req.params.id);
    const order = await prisma.order.findUnique({ where: { id }, include: ORDER_INCLUDE });
    if (!order || order.userId !== req.user.id) throw new AppError(404, 'Order not found');
    res.json({ data: decryptOrder(order) });
  });

  // GET /api/orders/:id/invoice  – customer's own invoice (req. 4)
  // Returns 404 when the invoice is not ready yet or the order belongs to someone else.
  router.get('/:id/invoice', async (req, res) => {
    const id = parseOrderId(req.params.id);
    const invoice = await invoiceListService.getInvoiceForCustomer(id, req.user.id);
    res.json({ data: { invoice } });
  });

  // GET /api/orders/:id/invoice/pdf  – download/view the customer's own invoice PDF (req. 4)
  router.get('/:id/invoice/pdf', async (req, res) => {
    const id = parseOrderId(req.params.id);
    const { fileName, content } = await invoiceListService.getPdfFileForCustomer(id, req.user.id);
    const disposition = req.query.download === '1' ? 'attachment' : 'inline';
    res.set('Content-Disposition', `${disposition}; filename="${fileName}"`);
    res.type('application/pdf');
    res.send(content);
  });

  // PUT /api/orders/:id/cancel  – only while status = processing (req. 14)
  //
  // Race condition fix: instead of reading the order first and then updating in a separate
  // statement, we use a single conditional UPDATE (WHERE status = 'processing') as the first
  // operation inside the transaction. If two cancel requests race, only the first UPDATE
  // touches a row (affected = 1) and proceeds to restore stock; the second gets affected = 0
  // and throws 409 without ever touching stock — no double-restore.
  router.put('/:id/cancel', async (req, res) => {
    const id = parseOrderId(req.params.id);

    const updated = await prisma.$transaction(async (tx) => {
      const affected = await tx.$executeRaw`
        UPDATE orders
        SET    status  = 'cancelled'
        WHERE  id      = ${id}
        AND    status  = 'processing'
        AND    user_id = ${req.user.id}
      `;

      if (affected === 0) {
        // Either not found, wrong owner, or status already changed — distinguish for the caller.
        const order = await tx.order.findUnique({ where: { id } });
        if (!order || order.userId !== req.user.id) throw new AppError(404, 'Order not found');
        throw new AppError(409, 'Only orders with status "processing" can be cancelled');
      }

      // Restore stock for every item in the order.
      const items = await tx.orderItem.findMany({ where: { orderId: id } });
      for (const item of items) {
        await tx.$executeRaw`
          UPDATE products
          SET    stock_quantity = stock_quantity + ${item.quantity}
          WHERE  id = ${item.productId}
        `;
      }

      return tx.order.findUnique({ where: { id } });
    });

    res.json({ data: decryptOrder(updated) });
  });

  // POST /api/orders/:id/return  – within 30 days of delivery (req. 16)
  // Creates one return_requests row per order item (quantity × unit price = refund amount).
  // The sales manager reviews each request and approves the refund separately.
  router.post('/:id/return', validateBody(returnRequestSchema), async (req, res) => {
    const id     = parseOrderId(req.params.id);
    const reason = req.body.reason || null;

    const order = await prisma.order.findUnique({
      where:   { id },
      include: { shipments: { select: { status: true } } },
    });
    if (!order || order.userId !== req.user.id) throw new AppError(404, 'Order not found');
    // Shipments (Sprint 4 Review, Berat): cards can be returned once THEIR shipment is
    // delivered, even if another distributor's shipment of the order is still on the way.
    const anyDelivered = order.status === 'delivered'
      || (order.shipments ?? []).some((shipment) => shipment.status === 'delivered');
    if (!anyDelivered) {
      throw new AppError(409, 'Only delivered orders can be returned');
    }
    if (Date.now() - new Date(order.createdAt).getTime() > THIRTY_DAYS_MS) {
      throw new AppError(409, 'Return window of 30 days has passed');
    }

    const requests = await prisma.$transaction(async (tx) => {
      // Lock this order's lines so two return requests for the same cards cannot both pass the
      // "not more than was bought" check below.
      await tx.$queryRaw`SELECT id FROM order_items WHERE order_id = ${id} FOR UPDATE`;
      const lines = await tx.orderItem.findMany({
        where:   { orderId: id },
        include: {
          returnRequests: { where: { status: { in: ['requested', 'approved'] } } },
          shipment:       { select: { status: true } },
        },
      });
      // How many cards of each line can still be returned, and whether the line has arrived
      // (its shipment's status; the order's for a line without a shipment).
      const returnable = new Map(
        lines.map((line) => [
          line.id,
          {
            line,
            left: line.quantity - line.returnRequests.reduce((sum, r) => sum + r.quantity, 0),
            delivered: (line.shipment?.status ?? order.status) === 'delivered',
          },
        ]),
      );

      // Selective return: the lines and quantities the customer chose, or everything left that
      // has been delivered.
      const wanted = req.body.items
        ?? [...returnable.values()]
          .filter(({ left, delivered }) => left > 0 && delivered)
          .map(({ line, left }) => ({ orderItemId: line.id, quantity: left }));
      if (wanted.length === 0) {
        throw new AppError(409, 'Every card on this order is already being returned');
      }

      const seen = new Set();
      for (const { orderItemId, quantity } of wanted) {
        const entry = returnable.get(orderItemId);
        if (!entry) throw new AppError(400, `Order item ${orderItemId} is not on this order`);
        if (!entry.delivered) throw new AppError(409, `Order item ${orderItemId} has not been delivered yet`);
        if (seen.has(orderItemId)) throw new AppError(400, `Order item ${orderItemId} is listed twice`);
        seen.add(orderItemId);
        if (quantity > entry.left) {
          throw new AppError(409, `Only ${entry.left} of order item ${orderItemId} can still be returned`);
        }
      }

      const created = [];
      for (const { orderItemId, quantity } of wanted) {
        created.push(
          await tx.returnRequest.create({
            data: {
              orderItemId,
              userId: req.user.id,
              quantity,
              reason,
              // The price actually paid, so later price changes or discounts do not matter.
              refundAmount: Number(returnable.get(orderItemId).line.unitPrice) * quantity,
            },
          }),
        );
      }
      return created;
    });

    // Fire-and-forget: notify all sales managers of the new return request (req. 13).
    if (returnService) {
      const totalRefund = requests.reduce((sum, r) => sum + Number(r.refundAmount ?? 0), 0);
      returnService.notifySalesManagers({
        orderId: id,
        userId:  req.user.id,
        totalRefund,
      }).catch((err) =>
        console.error(`Return SM notification failed for order ${id}:`, err.message),
      );
    }
    res.status(202).json({
      data: {
        message: 'Return request received. The sales manager will review it shortly.',
        returnRequests: requests,
      },
    });
  });

  return router;
}

module.exports = { createOrderRouter };
