// A small fake of the Prisma client, just big enough for the order -> return -> refund flow in
// Kerem's orders.routes.js and returns.routes.js (Sprint 5 Review refund tests).
//
// It keeps real state (products, orders, order items, shipments, return requests), so a test
// can check what really happened to the stock and the refund, not only which SQL was sent.
// The raw SQL of those routes is recognised by a few key words.

// Like the DECIMAL(10, 2) columns: a money value is stored with 2 decimals.
const money = (value) => Math.round(Number(value) * 100) / 100;

function createFakeShopPrisma() {
  const db = {
    users: new Map(),
    products: new Map(),
    carts: new Map(), // userId -> [{ productId, quantity }]
    orders: [],
    orderItems: [],
    shipments: [],
    payments: [],
    returnRequests: [],
  };
  let nextId = 1;
  const newId = () => nextId++;

  const sqlOf = (strings) => strings.join('?').replace(/\s+/g, ' ').trim();
  // A real database answers a little later. Without this wait, one request would finish before
  // the next one even starts, and "at the same time" could never be tested.
  const roundTrip = () => new Promise((resolve) => setTimeout(resolve, 5));

  const fake = {
    db,

    // --- test helpers ----------------------------------------------------------
    addUser(user) {
      db.users.set(user.id, user);
    },
    addProduct(product) {
      db.products.set(product.id, { discountPercent: 0, distributorId: 1, ...product });
    },
    putInCart(userId, productId, quantity) {
      db.carts.set(userId, [...(db.carts.get(userId) ?? []), { productId, quantity }]);
    },
    // The product manager delivers every shipment of the order.
    deliver(orderId) {
      db.orders.find((o) => o.id === orderId).status = 'delivered';
      for (const s of db.shipments.filter((s) => s.orderId === orderId)) s.status = 'delivered';
    },

    // --- what the routes use -----------------------------------------------------
    async $transaction(work) {
      return work(fake);
    },

    async $executeRaw(strings, ...values) {
      const sql = sqlOf(strings);
      await roundTrip();
      if (sql.includes('stock_quantity = stock_quantity -')) {
        const [quantity, productId, needed] = values;
        const product = db.products.get(productId);
        if (!product || product.stockQuantity < needed) return 0;
        product.stockQuantity -= quantity;
        return 1;
      }
      if (sql.includes('stock_quantity = stock_quantity +')) {
        const [quantity, productId] = values;
        db.products.get(productId).stockQuantity += quantity;
        return 1;
      }
      if (sql.startsWith('UPDATE orders') && sql.includes("'cancelled'")) {
        const [id, userId] = values;
        const order = db.orders.find((o) => o.id === id && o.userId === userId);
        if (order?.status !== 'processing') return 0;
        order.status = 'cancelled';
        return 1;
      }
      if (sql.startsWith('UPDATE return_requests')) {
        const [status, reviewedBy, id] = values;
        // Like the database: the "only while still requested" condition counts only when the
        // SQL really has it.
        const onlyRequested = /AND status = 'requested'/.test(sql);
        const row = db.returnRequests.find(
          (r) => r.id === id && (!onlyRequested || r.status === 'requested'),
        );
        if (!row) return 0;
        Object.assign(row, { status, reviewedBy, reviewedAt: new Date() });
        return 1;
      }
      throw new Error(`fakeShopPrisma does not know this SQL: ${sql}`);
    },

    async $queryRaw(strings, ...values) {
      const sql = sqlOf(strings);
      await roundTrip();
      if (sql.includes('FOR UPDATE')) return [];
      if (sql.includes('FROM return_requests rr') && sql.includes('WHERE rr.id')) {
        const row = db.returnRequests.find((r) => r.id === values[0]);
        if (!row) return [];
        const item = db.orderItems.find((i) => i.id === row.orderItemId);
        const user = db.users.get(row.userId);
        return [
          {
            id: row.id,
            quantity: row.quantity,
            refund_amount: row.refundAmount.toFixed(2), // pg sends DECIMAL as text
            status: row.status,
            product_id: item.productId,
            order_id: item.orderId,
            customer_email: user.email,
            customer_name: user.name,
          },
        ];
      }
      // The sales manager's list (GET /api/returns). Like the database, a row only has the
      // columns the SELECT asks for, so a test notices a column the route forgot.
      if (sql.includes('FROM return_requests rr') && sql.includes('ORDER BY rr.created_at DESC')) {
        return [...db.returnRequests].reverse().map((row) => {
          const item = db.orderItems.find((i) => i.id === row.orderItemId);
          const user = db.users.get(row.userId);
          const columns = {
            'rr.id': ['id', row.id],
            'rr.order_item_id': ['order_item_id', row.orderItemId],
            'rr.user_id': ['user_id', row.userId],
            'rr.quantity': ['quantity', row.quantity],
            'rr.refund_amount': ['refund_amount', row.refundAmount.toFixed(2)],
            'rr.status': ['status', row.status],
            'rr.reason': ['reason', row.reason ?? null],
            'rr.created_at': ['created_at', row.createdAt],
            'rr.reviewed_at': ['reviewed_at', row.reviewedAt],
            'oi.product_id': ['product_id', item.productId],
            'oi.order_id': ['order_id', item.orderId],
            'oi.unit_price': ['unit_price', item.unitPrice.toFixed(2)],
            'AS customer_name': ['customer_name', user.name],
            'AS customer_email': ['customer_email', user.email],
          };
          const selected = Object.entries(columns).filter(([source]) =>
            new RegExp(`${source.replace('.', '\\.')}\\b`).test(sql),
          );
          return Object.fromEntries(selected.map(([, pair]) => pair));
        });
      }
      throw new Error(`fakeShopPrisma does not know this SQL: ${sql}`);
    },

    cart: {
      async findUnique({ where }) {
        const lines = db.carts.get(where.userId);
        if (!lines) return null;
        return {
          id: where.userId,
          items: lines.map((line) => ({
            ...line,
            product: { ...db.products.get(line.productId) },
          })),
        };
      },
    },
    cartItem: {
      async deleteMany({ where }) {
        db.carts.set(where.cartId, []);
      },
    },
    payment: {
      async create({ data }) {
        db.payments.push(data);
        return data;
      },
    },
    order: {
      async create({ data }) {
        const order = {
          id: newId(),
          userId: data.userId,
          status: data.status,
          totalPrice: money(data.totalPrice),
          deliveryAddress: data.deliveryAddress,
          createdAt: new Date(),
        };
        db.orders.push(order);
        const items = data.items.create.map((line) => {
          const item = {
            id: newId(),
            orderId: order.id,
            productId: line.productId,
            quantity: line.quantity,
            unitPrice: money(line.unitPrice),
            shipmentId: null,
          };
          db.orderItems.push(item);
          return item;
        });
        return { ...order, items };
      },
      async findMany({ where }) {
        return db.orders
          .filter((o) => o.userId === where.userId)
          .map((o) => ({ ...o, items: db.orderItems.filter((i) => i.orderId === o.id) }));
      },
      async findUnique({ where }) {
        const order = db.orders.find((o) => o.id === where.id);
        if (!order) return null;
        return { ...order, shipments: db.shipments.filter((s) => s.orderId === order.id) };
      },
    },
    shipment: {
      async create({ data }) {
        const shipment = { id: newId(), ...data };
        db.shipments.push(shipment);
        return shipment;
      },
    },
    orderItem: {
      // Used by createShipmentsForOrder and by the return request.
      async findMany({ where }) {
        return db.orderItems
          .filter((i) => i.orderId === where.orderId)
          .map((i) => ({
            ...i,
            product: { distributorId: db.products.get(i.productId).distributorId },
            shipment: db.shipments.find((s) => s.id === i.shipmentId) ?? null,
            returnRequests: db.returnRequests.filter(
              (r) => r.orderItemId === i.id && ['requested', 'approved'].includes(r.status),
            ),
          }));
      },
      async updateMany({ where, data }) {
        for (const item of db.orderItems.filter((i) => where.id.in.includes(i.id))) {
          Object.assign(item, data);
        }
      },
    },
    returnRequest: {
      async create({ data }) {
        const row = {
          id: newId(),
          status: 'requested',
          reviewedBy: null,
          reviewedAt: null,
          createdAt: new Date(),
          ...data,
          refundAmount: money(data.refundAmount),
        };
        db.returnRequests.push(row);
        return row;
      },
    },
    user: {
      async findUnique({ where }) {
        return db.users.get(where.id) ?? null;
      },
      async findMany() {
        return [];
      },
    },
  };
  return fake;
}

module.exports = { createFakeShopPrisma };
