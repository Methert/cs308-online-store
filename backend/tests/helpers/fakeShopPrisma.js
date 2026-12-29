// A small fake of the Prisma client, just big enough for the order -> return -> refund flow in
// Kerem's orders.routes.js and returns.routes.js (Sprint 5 Review refund tests), and since
// Sprint 6 for the sales manager's price and discount, My orders with return requests and the
// review of a card bought at a discount (pricingFlow.test.js).
//
// It keeps real state (products, orders, order items, shipments, return requests, reviews), so
// a test can check what really happened to the stock and the refund, not only which SQL was sent.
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
    reviews: [],
  };
  let nextId = 1;
  const newId = () => nextId++;

  const sqlOf = (strings) => strings.join('?').replace(/\s+/g, ' ').trim();
  // A real database answers a little later. Without this wait, one request would finish before
  // the next one even starts, and "at the same time" could never be tested.
  const roundTrip = () => new Promise((resolve) => setTimeout(resolve, 5));

  // An order with its cards, like the orders routes' ORDER_INCLUDE. Like Prisma, a card's return
  // requests are only there when the include asks for them, with only the selected fields.
  function withItems(order, include) {
    const wanted = include?.items?.include?.returnRequests;
    const items = db.orderItems
      .filter((i) => i.orderId === order.id)
      .map((i) => {
        const item = {
          ...i,
          shipment: db.shipments.find((s) => s.id === i.shipmentId) ?? null,
          review: db.reviews.find((r) => r.orderItemId === i.id) ?? null,
        };
        if (!wanted) return item;
        const fields = Object.keys(wanted.select ?? {});
        item.returnRequests = db.returnRequests
          .filter((r) => r.orderItemId === i.id)
          .map((r) => Object.fromEntries(fields.map((field) => [field, r[field] ?? null])));
        return item;
      });
    return { ...order, items };
  }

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
      // My orders (GET /api/orders), newest first.
      async findMany({ where, include }) {
        return db.orders
          .filter((o) => o.userId === where.userId)
          .reverse()
          .map((o) => withItems(o, include));
      },
      // One order: GET /api/orders/:id (with its items) or the return check (with shipments).
      async findUnique({ where, include }) {
        const order = db.orders.find((o) => o.id === where.id);
        if (!order) return null;
        if (include?.items) return withItems(order, include);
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
      // Used by the review: one line with its order, shipment and review.
      async findUnique({ where }) {
        const item = db.orderItems.find((i) => i.id === where.id);
        if (!item) return null;
        const order = db.orders.find((o) => o.id === item.orderId);
        const shipment = db.shipments.find((s) => s.id === item.shipmentId);
        const review = db.reviews.find((r) => r.orderItemId === item.id);
        return {
          ...item,
          order: { userId: order.userId, status: order.status },
          shipment: shipment ? { status: shipment.status } : null,
          review: review ? { id: review.id } : null,
        };
      },
      // Copies sold per card (popularity), used when a product is read.
      async groupBy({ where }) {
        const ids = where.productId.in;
        return ids.map((productId) => ({
          productId,
          _sum: {
            quantity: db.orderItems
              .filter((i) => i.productId === productId)
              .filter((i) => db.orders.find((o) => o.id === i.orderId).status !== 'cancelled')
              .reduce((sum, i) => sum + i.quantity, 0),
          },
        }));
      },
    },
    // The product repository's reads and writes (the sales manager's price and discount).
    product: {
      async findUnique({ where }) {
        const product = db.products.get(where.id);
        if (!product) return null;
        return {
          isActive: true,
          category: null,
          distributor: { name: 'Kanto Cards' },
          ...product,
        };
      },
      async update({ where, data }) {
        const product = db.products.get(where.id);
        if (!product) throw Object.assign(new Error('not found'), { code: 'P2025' });
        Object.assign(product, data);
        return product;
      },
    },
    review: {
      async create({ data }) {
        const review = { id: newId(), createdAt: new Date(), moderatedBy: null, ...data };
        db.reviews.push(review);
        return review;
      },
      async findMany({ where }) {
        return db.reviews
          .filter((r) => r.productId === where.productId)
          .map((r) => ({ ...r, user: db.users.get(r.userId) ?? null }));
      },
    },
    // Nobody has the card on a wish list in these tests.
    wishListItem: {
      async findMany() {
        return [];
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
