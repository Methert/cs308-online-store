# Backend

Node.js backend for the CS 308 online store. The database is Supabase (PostgreSQL), accessed through [Prisma](https://www.prisma.io) 7. The API uses Express 5.

Ready so far: project skeleton, database connection, authentication (`/api/auth/*`), role checks, cart and orders (`/api/cart`, `/api/orders`), products and categories (`/api/products`, `/api/categories`), deliveries and order status (`/api/deliveries`, `PATCH /api/orders/:id/status`), profile update (`PATCH /api/auth/me`), wish list (`/api/wishlist`), prices and discounts (`PATCH /api/products/:id/price`, `PATCH /api/products/:id/discount`), invoice list (`/api/invoices`), 550+ unit tests.

## Requirements

- **Node.js 22.18 or newer** (24 LTS recommended). Prisma 7 generates its client as TypeScript, and Node runs it with built-in type stripping, which needs 22.18+.

## Getting started

### Option A: local database, no Supabase needed (recommended for daily work)

Open two terminals in `backend/`.

**Terminal 1: database** (keep it open)

```bash
npm install
npm run db:local   # starts a PostgreSQL inside this project; first start takes a while
```

**Terminal 2: API**

```bash
npm run setup      # creates .env with random secrets and the local database address (run again after pulling: adds CARD_HMAC_SECRET if missing)
npm run db:migrate # creates the tables
npm run db:seed    # adds one demo account per role
npm run dev        # starts the API with auto-restart
```

Open <http://localhost:3000/api/health>. You should see `{ "data": { "status": "ok", "database": "up" } }`.

Next days you only need `npm run db:local` and `npm run dev`. After a `git pull` that adds migrations, run `npm run db:migrate` again.

Notes:

- Data lives in `backend/.local-db/` (ignored by git). To reset, stop the database and delete that folder.
- Every developer's local database is separate. Products or users you add are not visible to teammates.
- If the very first `prisma` command fails with `Command failed with UNKNOWN`, run it again. Windows sometimes blocks a freshly downloaded `.exe` once.

### Option B: Supabase (shared database)

1. Install dependencies and create the file: `npm install`, then `npm run setup`.
2. In `.env`, replace `DATABASE_URL` and `DIRECT_URL` with the two connection strings from Supabase: **Project Settings → Database → Connection string**. Ask Ahmet for the password; never commit `.env`.
3. Apply the migrations: `npm run db:migrate`. Then `npm run dev`.
4. If the app cannot connect and the error mentions SSL, add `DATABASE_SSL=true` to `.env`.

### Demo accounts (`npm run db:seed`)

| Role            | Email                    | Password      |
| --------------- | ------------------------ | ------------- |
| customer        | `customer@pokeshop.test` | `Customer123` |
| product_manager | `pm@pokeshop.test`       | `Manager123`  |
| sales_manager   | `sales@pokeshop.test`    | `Manager123`  |
| support_agent   | `support@pokeshop.test`  | `Support123`  |

Registration only creates **customers**. Staff accounts come from the seed script. Use these passwords for development only.

### Demo catalog (also `npm run db:seed`)

The seed also adds 3 card sets as categories (Base Set, 151, Crown Zenith) and 92 second-hand products: every card in near mint, valuable cards also in excellent condition, Base Set cards also as a played copy. 18 products are out of stock. Prices and stock are sample values; running the seed again sets them back instead of adding duplicates, ends every discount and brings back removed cards (the reset before a demo).

- The card facts (names, numbers, rarities) are in `prisma/data/card-snapshot.json`, and one picture per card (61 WebP files, about 5 MB) is in `public/images/cards/<set>/<number>.webp`. Both come from [TCGdex](https://tcgdex.dev), an open, maintained Pokémon TCG database (MIT licensed data). To change the sets, edit `scripts/build-card-snapshot.js` and run `node scripts/build-card-snapshot.js`; it downloads the pictures again and keeps only cards that have one.
- Every product has a picture. `products.image_url` is a path such as `/images/cards/sv03.5/199.webp`, served by this API, so the frontend shows it as `<API address> + imageUrl` (for example `http://localhost:3000/images/cards/sv03.5/199.webp`). Nothing is loaded from other sites.
- The pictures belong to The Pokémon Company. They are in this private repository for the course demo only; pages that show them should say the site is a student project not affiliated with Nintendo or The Pokémon Company.

### Demo orders (also `npm run db:seed`)

The demo customer gets four orders, each with a payment and an invoice, so every step can be shown without placing orders first:

| Bank reference | Status     | Placed      | Shows                                                    |
| -------------- | ---------- | ----------- | -------------------------------------------------------- |
| `SEED-1`       | delivered  | 10 days ago | reviews, and a return inside the 30-day window           |
| `SEED-2`       | delivered  | 45 days ago | reviews; a return is refused because 30 days have passed |
| `SEED-3`       | in_transit | 3 days ago  | an open row on the delivery list                         |
| `SEED-4`       | processing | 1 day ago   | cancelling an order                                      |

They use the first five in-stock cards by stock code and do not lower stock. Running the seed again skips orders that already exist. Each demo invoice gets its PDF in `public/invoices`, made like a real one; that folder is not in git, so on another machine the seed writes the missing PDFs again. The orders get older and are used up while testing, so before a demo run `npm run db:seed -- --fresh-demo`: it puts the old demo orders aside (they stay in the order history), closes the old demo chats and adds a new set dated from today. Every order also gets one shipment per distributor. The code is in `prisma/seed-orders.js`.

### Sample reviews (also `npm run db:seed`)

Three sample customers (`elif.reviewer@`, `mert.reviewer@` and `zeynep.reviewer@pokeshop.test`) each get one delivered order (`SEED-R1` to `SEED-R3`) and review its cards, so card pages show ratings and comments. Most comments are approved by the product manager; one is still pending and one was rejected, so the comment approval screen has something to show. Their passwords are random: nobody signs in with them. The code is in `prisma/seed-reviews.js`.

## Schema changes

The schema is in [prisma/schema.prisma](prisma/schema.prisma) and is owned by Ahmet. To request a change, open an issue.

- Never edit a migration that has already been applied; add a new one with `npm run db:migrate:dev -- --name <change>`.
- Rules Prisma cannot express, such as `CHECK` constraints and row level security, are written by hand at the end of the migration SQL.
- Every new table gets `ENABLE ROW LEVEL SECURITY` so Supabase's public API cannot reach it.
- Money columns use `Decimal`, never `Float`.
- For concurrent updates such as stock changes, use `prisma.$transaction` and a conditional update (for example `where: { id, stockQuantity: { gte: quantity } }`).

### Returns and wish list tables

- `return_requests`: one row per return request on an order line. Returns are selective, so a line can have several requests for part of its quantity. `refund_amount` is set when the request is made (quantity × `order_items.unit_price`, the price actually paid). `status` is `requested`, `approved` or `rejected`; a decided request must have `reviewed_at` (and normally `reviewed_by`, the sales manager). The API checks the 30-day window, that the order was delivered and that requests never add up to more than was bought; on approval it restores stock in the same transaction.
- `wish_list_items`: (user, product) pairs, at most once each. Used to notify users when the sales manager discounts a card.

### Discounts

- `products.discount_percent`: whole percent from 0 (no discount) to 90, set by the sales manager (requirement 11).
- The customer pays `round(price × (100 − discount_percent) / 100, 2)`. When an order is placed, store that discounted price in `order_items.unit_price`: refunds (requirement 16) and revenue use it.
- Telling wish-list users about a new discount is done by the discount API: `wish_list_items` has the users for each card. See "Discount API" below.

### Distributors and shipments

- `distributors`: the sellers whose cards the shop lists. `products.distributor_id` points at one. The API still reads and writes the distributor's **name** (`"distributor": "Anatolia TCG Supply"`); a new name creates its row. The seed spreads the catalog over three made-up distributors.
- `shipments`: the part of an order that one distributor sends, one per distributor in the order (unique `order_id` + `distributor_id`). Each has its own `status` (`processing`, `in_transit`, `delivered`, `cancelled`), so an order can be partly delivered.
- `order_items.shipment_id`: the shipment that carries the item. A trigger only allows a shipment of the same order and of the product's distributor.
- Placing an order: after the order items are created, call `createShipmentsForOrder(tx, orderId)` from `src/db/shipments.js` in the same transaction. Until the order code does this, new orders have items without a shipment (`shipment_id` is empty).
- Existing orders: the migration gave each one a shipment per distributor with the order's status.

### Support chat tables

- `support_conversations`: one chat with a signed-in customer (`customer_id`, so the agent can see their orders) or a guest (`guest_token` kept by the browser, optional `guest_name`). `status` is `waiting` (in the queue, no agent), `active` (claimed: `agent_id`, `claimed_at`) or `closed` (`closed_at`). The queue is the waiting chats, oldest first (indexed). The API should keep one open chat per customer or guest token.
- `support_messages`: `sender_type` is `customer` or `agent`; `sender_id` is empty for a guest. `body` may be empty when the message only carries a file.
- `support_attachments`: file name, type, size and storage path. Only PDF, JPEG/PNG/GIF/WebP images and MP4/WebM/QuickTime videos, up to 25 MB. The files themselves are in `backend/storage/support-attachments/` (not in git, not public); see [Support chat attachments API](#support-chat-attachments-api).
- The database only accepts a `storage_path` the server generated: a UUID with the extension of the stored type (`support_attachments_storage_path_check`, `support_attachments_storage_type_check`), one row per file (unique), so a row can never point to `../../.env` or to another chat's file. `file_name` is 1-255 characters without folders, quotes or control characters.
- Deleting a chat deletes its messages and files; deleting a customer deletes their chats.

### Concurrency check

`npm run test:concurrency` makes 5 customers order the last copy of a card at the same moment through the real `POST /api/orders`, 3 rounds. Exactly one may succeed, the rest must get 409, and stock must end at 0. It needs a throwaway PostgreSQL (it leaves test data behind and only accepts a localhost URL), for example with Docker:

```bash
docker run --rm -d --name cs308-pg -e POSTGRES_PASSWORD=postgres -p 55432:5432 postgres:17
DIRECT_URL=postgres://postgres:postgres@localhost:55432/postgres npm run db:migrate
CONCURRENCY_DATABASE_URL=postgres://postgres:postgres@localhost:55432/postgres npm run test:concurrency
docker stop cs308-pg
```

Do not use `npx prisma dev` for this: it runs every connection through one PGlite session, so parallel requests get mixed up.

### Load test (several roles at once)

`npm run test:load` (requirement 18; Ahmet and Kerem) runs the shop under load through the real API: 25 customers each fill their bag and place 3 orders, while at the same moment the product manager moves shipments to in transit and delivered and the sales manager keeps changing the discounts on the same 8 cards (two distributors, 30 copies each). Afterwards it checks that:

- no request failed with a server error (5xx);
- stock never went below 0 and every card's stock is its start stock minus the copies sold;
- every order total is the sum of its lines, and every line was charged the card's price under a discount the sales manager really set;
- every ordered card is in the shipment of its own distributor, one shipment per distributor;
- every order's status matches its shipments.

It prints a table of response times per role. It needs the same throwaway local PostgreSQL as the concurrency check, refuses any non-local host and switches email off:

```bash
LOAD_DATABASE_URL=postgres://postgres:postgres@localhost:55432/postgres npm run test:load
# bigger run: LOAD_CUSTOMERS=60 LOAD_ORDERS_PER_CUSTOMER=4 LOAD_START_STOCK=60
```

**Result on 15 Dec 2026** (laptop, local PostgreSQL 18, 60 customers x 4 orders, 8 cards x 60 copies): 1163 requests in 8.7 s, no server errors, all checks passed.

| Role            | Action         | Requests | Answers                    | Median ms | 95% ms | Slowest ms |
| --------------- | -------------- | -------: | -------------------------- | --------: | -----: | ---------: |
| customer        | browse         |      240 | 200 x240                   |       394 |    766 |        823 |
| customer        | add to bag     |      479 | 201 x415, 409 x64          |       332 |    551 |        709 |
| customer        | place order    |      240 | 201 x171, 400 x16, 409 x53 |       732 |   1192 |       1957 |
| customer        | view bag       |       53 | 200 x53                    |       318 |    385 |        440 |
| customer        | update bag     |       99 | 204 x99                    |       148 |    174 |        176 |
| product manager | list shipments |        2 | 200 x2                     |        11 |    862 |        862 |
| product manager | move shipment  |       40 | 200 x40                    |         8 |   1028 |       1348 |
| sales manager   | set discount   |       10 | 200 x10                    |       534 |   2016 |       2016 |

409 means a card sold out while it was in the bag (the customer then empties the bag); 400 is the next order with an empty bag. 471 of the 480 copies were sold and stock ended exactly at the right numbers.

**What it found:** the first runs sometimes answered 500 with PostgreSQL's `deadlock detected` (about 1 run in 7). Two orders with the same cards in a different bag order each locked one card and waited for the other's. `POST /api/orders` now takes the stock in card id order, so the locks are always taken in the same order; after that fix 7 runs in a row had no server errors.

## Scripts

| Script                     | What it does                                                            |
| -------------------------- | ----------------------------------------------------------------------- |
| `npm run dev`              | Starts the API with auto-restart                                        |
| `npm start`                | Starts the API                                                          |
| `npm test`                 | Runs all unit tests (no database needed)                                |
| `npm run test:coverage`    | Tests plus a coverage report                                            |
| `npm run test:db`          | Checks the database rules on an in-memory PostgreSQL (no setup)         |
| `npm run test:concurrency` | Last-card race through the real order API (needs a local PostgreSQL)    |
| `npm run test:load`        | Customers, product manager and sales manager at once (local PostgreSQL) |
| `npm run db:encrypt`       | Encrypts tax IDs, addresses and invoice PDFs stored as plain text       |
| `npm run setup`            | Creates `.env` if it does not exist                                     |
| `npm run db:local`         | Starts the local development database                                   |
| `npm run db:migrate`       | Applies pending migrations (`prisma migrate deploy`)                    |
| `npm run db:migrate:dev`   | Creates and applies a new migration on the dev database                 |
| `npm run db:generate`      | Generates the Prisma client into `generated/prisma` (also on install)   |
| `npm run db:seed`          | Creates or resets the demo accounts, catalog and orders                 |
| `npm run db:studio`        | Opens Prisma Studio to browse the data                                  |
| `npm run format`           | Formats the code with Prettier (run before committing)                  |

## Code layout

```
backend/
├─ prisma/            schema, migrations, seed.js
├─ scripts/           setup.js, dev-db.js
├─ src/
│  ├─ server.js       entry point: reads .env, connects to the database, starts the server
│  ├─ app.js          Express app: middleware and routes
│  ├─ config/         .env validation
│  ├─ constants/      role names
│  ├─ db/prisma.js    the single Prisma client
│  ├─ middleware/     authenticate, requireRole, validateBody, errorHandler
│  ├─ routes/         URLs; one module per file
│  ├─ services/       business rules (no HTTP code, easy to test)
│  ├─ repositories/   database queries
│  ├─ validators/     request rules (zod)
│  └─ utils/          AppError, tokenService, fileType
├─ storage/           files sent in the support chat (created on first upload, not in git)
├─ tests/             Jest + Supertest
└─ api-examples.http  requests you can run from VS Code (REST Client extension)
```

A request flows like this:

```
request → route → (authenticate → requireRole → validateBody) → service → repository → PostgreSQL
                                                         error → errorHandler → { "error": "..." }
```

Services never touch the database directly; they use a repository. Tests give the service an in-memory fake repository (`tests/helpers/inMemoryUserRepository.js`), so unit tests run without a database.

## API conventions (everyone follows these)

Success: `{ "data": ... }`. Failure: `{ "error": "short message" }`. Validation errors also list the fields:

```json
{
  "error": "Validation failed",
  "details": [{ "field": "email", "message": "Email is not valid" }]
}
```

| Status | Meaning                                               |
| ------ | ----------------------------------------------------- |
| 200    | OK                                                    |
| 201    | Created                                               |
| 400    | Invalid data                                          |
| 401    | Not logged in, or the token is invalid or expired     |
| 403    | Logged in but not allowed                             |
| 404    | Not found                                             |
| 409    | Conflict (email already registered, not enough stock) |
| 413    | Request body too large                                |
| 429    | Too many attempts                                     |
| 500    | Server error (details only in the server log)         |

URLs are lowercase and plural (`/api/products`). JSON fields are camelCase. Roles and order statuses use the database values: `product_manager`, `processing`, `in_transit`, `delivered`.

### How errors are kept consistent

- Check the body with `validateBody(schema)` and the query string with `validateQuery(schema)`; both answer `400 "Validation failed"` / `"Invalid query parameters"` with `details`.
- Check URL ids with `parseId(req.params.id, 'Order id')` from `validators/common.js`. `abc`, `1.5`, `0` and numbers too large for the database give `400 "<Label> must be a positive whole number"`.
- A request without a JSON body gets `req.body = {}` (set in `app.js`), so `const { x } = req.body` never crashes.
- The error handler is a safety net for input that a route forgot to check: a missing record (Prisma `P2025`) gives `404`, a number too large for its column gives `400`, a value of the wrong type gives `400` and a warning in the server log. Anything else is a real bug: `500`, details only in the log.

## Authentication API

All URLs start with `/api`. The frontend stores the `token` and sends `Authorization: Bearer <token>` on every request that needs a login. On any `401`, delete the token and send the user to the login page.

### `POST /api/auth/register` creates a customer account

```json
{
  "name": "Ash Ketchum",
  "email": "ash@pokeshop.test",
  "password": "Pikachu123",
  "taxId": "12345678901",
  "homeAddress": "Pallet Town, Route 1, No: 5"
}
```

- `name`: 2–100 characters
- `email`: valid address; lowercased and trimmed
- `password`: at least 8 characters, at least one letter and one digit, at most 72 bytes (bcrypt limit)
- `taxId`: 10 (tax number) or 11 (national ID) digits
- `homeAddress`: 5–500 characters

A `role` in the body is ignored; the account is always a `customer`. Response **201**: `{ "data": { "user": { id, name, email, role, taxId, homeAddress, createdAt }, "token": "..." } }`. Errors: `400`, `409` (email taken), `429`.

### `POST /api/auth/login`

Body: `{ "email": "...", "password": "..." }`. Response **200**: same shape as register. A wrong email and a wrong password give the **same** answer: `401 "Invalid email or password"`.

### `GET /api/auth/me`

Header `Authorization: Bearer <token>`. Response **200**: `{ "data": { "user": { ... } } }` for the profile page (name, email, home address).

### `PATCH /api/auth/me` updates the profile

Any of `name`, `email`, `taxId`, `homeAddress` (at least one), with the same rules as registering. Response **200**: `{ "data": { "user": { ... } } }`. The token keeps working.

```json
{ "name": "Ash K.", "homeAddress": "Pallet Town, Route 2, No: 7" }
```

- An email used by another account gives `409 "Email is already registered"`.
- `role` and `password` are ignored here; sending only those gives `400`.

There is no logout endpoint: tokens are not stored on the server, so the frontend just deletes the token.

## Products and categories API

Each category is a card set (Base Set, 151, Crown Zenith). Reading needs no login; changes need a `product_manager` token.

| Method and URL                     | Who                     | What                                              |
| ---------------------------------- | ----------------------- | ------------------------------------------------- |
| `GET /api/products`                | everyone                | List, search, filter and sort products on sale    |
| `GET /api/products/:id`            | everyone                | Product detail                                    |
| `GET /api/categories`              | everyone                | Card sets, newest first, with `productCount`      |
| `GET /api/categories/:id`          | everyone                | One card set                                      |
| `GET /api/categories/:id/products` | everyone                | Products of one set (same options as the list)    |
| `GET /api/products/manage`         | product / sales manager | List with `cost`, `isActive` and removed products |
| `GET /api/products/manage/:id`     | product / sales manager | Detail with `cost` and `isActive`                 |
| `POST /api/products`               | product manager         | Add a product                                     |
| `PATCH /api/products/:id`          | product manager         | Change product fields (not the stock)             |
| `DELETE /api/products/:id`         | product manager         | Take a product off sale                           |
| `PATCH /api/products/:id/stock`    | product manager         | Set the stock or add/remove copies                |
| `POST /api/categories`             | product manager         | Add a card set                                    |
| `PATCH /api/categories/:id`        | product manager         | Change a card set                                 |
| `DELETE /api/categories/:id`       | product manager         | Delete a card set that has no products (`204`)    |

### List options (`GET /api/products`)

| Parameter      | Values                                                                                                                      | Default    |
| -------------- | --------------------------------------------------------------------------------------------------------------------------- | ---------- |
| `q`            | Text searched in the name **or** the description, any letter case                                                           | none       |
| `descriptions` | `true`: `q` also searches descriptions and the card set's name; `false`: names only (the shop's "Include descriptions" box) | `true`     |
| `categoryId`   | A category id                                                                                                               | all        |
| `sort`         | `name_asc`, `price_asc`, `price_desc`, `popularity`, `newest`                                                               | `name_asc` |
| `page`         | 1, 2, ...                                                                                                                   | `1`        |
| `limit`        | 1–100 products per page                                                                                                     | `20`       |
| `status`       | Only on `/manage`: `active`, `inactive` or `all`                                                                            | `active`   |

Example: `GET /api/products?q=charizard&sort=price_asc&page=1&limit=20`. An invalid value gives `400 "Invalid query parameters"` with `details`.

- **Popularity** is the number of copies sold in orders that were not cancelled (`soldCount` on every product).
- **Sold-out products stay in the list and in search** (requirement 7). Use `inStock` to disable "Add to cart".
- `%` and `_` in `q` are searched as normal characters.
- With `descriptions=true` (the default), searching a set such as `Base Set` finds that set's cards, even when a card's description text doesn't mention the set.

Response:

```json
{
  "data": {
    "products": [
      {
        "id": 12,
        "name": "Charizard ex",
        "model": "199/165",
        "serialNumber": "SV03.5-199-NM",
        "description": "...",
        "rarity": "Special Illustration Rare",
        "condition": "near_mint",
        "price": 129.9,
        "stockQuantity": 3,
        "inStock": true,
        "warrantyStatus": "Authenticity guaranteed; condition as described",
        "distributor": "The Pokémon Company International",
        "imageUrl": "/images/cards/sv03.5/199.webp",
        "soldCount": 4,
        "category": { "id": 2, "name": "151", "setCode": "sv03.5", "series": "Scarlet & Violet" },
        "createdAt": "2026-11-20T13:34:03.688Z",
        "updatedAt": "2026-11-20T13:34:03.688Z"
      }
    ],
    "pagination": { "page": 1, "limit": 20, "total": 92, "totalPages": 5 }
  }
}
```

The detail endpoints answer `{ "data": { "product": { ... } } }`. Prices are numbers. `cost` and `isActive` are only in the `/manage` and product manager responses, never shown to customers. A removed product gives `404` on the public detail. An id that is not a positive whole number gives `400`.

### Product manager: adding and changing products

`POST /api/products`. Required fields: `categoryId`, `name`, `model`, `serialNumber`, `rarity`, `description`, `price`, `warrantyStatus`, `distributor`. Optional: `condition` (`mint`, `near_mint` (default), `excellent`, `good`, `played`, `poor`), `stockQuantity` (default 0), `cost` (empty means half of the price, requirement 11), `imageUrl` (`/images/...` or an `http(s)` address).

```json
{
  "categoryId": 2,
  "name": "Mew ex",
  "model": "193/165",
  "serialNumber": "SV03.5-193-NM",
  "rarity": "Ultra Rare",
  "description": "A full-art Mew ex.",
  "price": 19.9,
  "cost": 8,
  "stockQuantity": 5,
  "warrantyStatus": "Authenticity guaranteed; condition as described",
  "distributor": "The Pokémon Company International",
  "imageUrl": "/images/cards/sv03.5/193.webp"
}
```

Response **201** `{ "data": { "product": { ... } } }`. Errors: `400` (invalid field, unknown field, unknown category), `409` (serial number already used).

`PATCH /api/products/:id` takes any of the same fields (at least one), plus `isActive: true` to put a removed product back on sale. `cost: null` clears the cost. Stock is **not** accepted here.

`DELETE /api/products/:id` takes the product off sale: it disappears from the shop and from every cart, but the row stays because old orders and invoices point at it.

### Product manager: stock

`PATCH /api/products/:id/stock` with exactly one of:

- `{ "stockQuantity": 10 }` sets the stock to 10 (for example after counting).
- `{ "change": 5 }` adds 5 copies; `{ "change": -2 }` removes 2.

`change` is applied by the database in one statement (`stock_quantity = stock_quantity + change`), so it never overwrites a checkout happening at the same moment, and the stock can never go below 0. Removing more than there is gives `409 "Not enough stock: only 3 left, cannot remove 5"`.

### Product manager: categories

`POST /api/categories` with `name` (required), `description`, `setCode`, `series`, `releaseDate` (`YYYY-MM-DD`). `PATCH /api/categories/:id` takes the same fields (send `null` to clear one). A duplicate name or set code gives `409`. `DELETE` works only when no product uses the category, removed products included (`409` otherwise).

## Deliveries, shipments and order status API (product manager)

Requirements 3 and 12. Every endpoint here needs a `product_manager` token; everyone else gets `401` or `403`.

An order is split into **shipments**, one per distributor whose cards are in it (see "Distributors and shipments"). Each shipment moves on its own, so part of an order can be delivered while the rest is on the way. Orders placed before shipments existed have cards with no shipment; for those the order's own status is used, exactly as before.

| Method and URL                    | What                                                        |
| --------------------------------- | ----------------------------------------------------------- |
| `GET /api/deliveries`             | One row per ordered card, with its shipment and distributor |
| `GET /api/shipments`              | One row per shipment, with its cards                        |
| `PATCH /api/shipments/:id/status` | Move one shipment forward                                   |
| `PATCH /api/orders/:id/status`    | Move a whole order (all its shipments) forward              |

### `GET /api/deliveries`

The delivery list: one row per ordered card. `status` and `completed` are the card's shipment's. Cancelled orders and cancelled shipments are left out. Oldest orders come first, because they should be shipped first.

| Parameter | Values                                    | Default |
| --------- | ----------------------------------------- | ------- |
| `status`  | `processing`, `in_transit` or `delivered` | all     |
| `page`    | 1, 2, ...                                 | `1`     |
| `limit`   | 1–100                                     | `20`    |

```json
{
  "data": {
    "deliveries": [
      {
        "deliveryId": 14,
        "orderId": 7,
        "customerId": 3,
        "customerName": "Demo Customer",
        "productId": 12,
        "productName": "Charizard ex",
        "quantity": 2,
        "totalPrice": 259.8,
        "deliveryAddress": "Orta Mahalle, Tuzla, Istanbul",
        "status": "processing",
        "completed": false,
        "orderedAt": "2026-11-24T09:12:00.000Z",
        "shipmentId": 9,
        "distributor": "Kadikoy Collectibles"
      }
    ],
    "pagination": { "page": 1, "limit": 20, "total": 1, "totalPages": 1 }
  }
}
```

`completed` is `true` once the card's shipment is delivered. `shipmentId` and `distributor` are `null` for an order placed before shipments existed.

### `GET /api/shipments`

Same `status`, `page` and `limit` as above; one row per shipment:

```json
{
  "data": {
    "shipments": [
      {
        "shipmentId": 9,
        "orderId": 7,
        "customerId": 3,
        "customerName": "Demo Customer",
        "distributor": { "id": 2, "name": "Kadikoy Collectibles" },
        "status": "processing",
        "completed": false,
        "deliveryAddress": "Orta Mahalle, Tuzla, Istanbul",
        "orderedAt": "2026-11-24T09:12:00.000Z",
        "updatedAt": "2026-11-24T09:12:00.000Z",
        "totalPrice": 259.8,
        "items": [
          {
            "deliveryId": 14,
            "productId": 12,
            "productName": "Charizard ex",
            "quantity": 2,
            "totalPrice": 259.8
          }
        ]
      }
    ],
    "pagination": { "page": 1, "limit": 20, "total": 1, "totalPages": 1 }
  }
}
```

### `PATCH /api/shipments/:id/status`

Body: `{ "status": "in_transit" }` or `{ "status": "delivered" }`. Response **200** `{ "data": { "shipment": { ...as in the list } } }`. A shipment follows the same steps and answers as an order (table below, with "shipment" in the messages). A shipment of a cancelled order gives `409 The order of this shipment was cancelled`.

The order's status follows its shipments:

| Shipments                            | Order status |
| ------------------------------------ | ------------ |
| none shipped yet                     | `processing` |
| at least one on the way or delivered | `in_transit` |
| every one delivered                  | `delivered`  |

So the customer can no longer cancel once any part has left the shop, and "My orders" shows the order as delivered only when every card has arrived. The shipment and the order change in one transaction with the order row locked, so a customer's cancel at the same moment cannot also win.

### `PATCH /api/orders/:id/status`

Moves the order and all its shipments one step together (useful for an order with one distributor). An order whose shipments are at different steps gives `409 This order is partly shipped; update its shipments one by one`.

Body: `{ "status": "in_transit" }` or `{ "status": "delivered" }`. Response **200** `{ "data": { "order": { id, userId, status, totalPrice, deliveryAddress, createdAt, updatedAt } } }`.

An order only moves forward, one step at a time: `processing → in_transit → delivered`.

| Situation                                     | Answer                                                       |
| --------------------------------------------- | ------------------------------------------------------------ |
| Skipping a step (`processing` → `delivered`)  | `409 An order in "processing" can only move to "in_transit"` |
| Same status again                             | `409 The order is already in_transit`                        |
| Order already delivered                       | `409 The order is already delivered`                         |
| Order cancelled by the customer               | `409 A cancelled order cannot be shipped`                    |
| The customer cancels at the same moment       | Only one of the two wins; the other gets `409`               |
| `status` is `processing`, `cancelled` or else | `400` (cancelling is the customer's own action)              |
| Unknown order                                 | `404 Order not found`                                        |

The update runs with the order row locked, so a status change and a customer's cancel can never both succeed.

### Returns and reviews follow the shipments

A card can be **reviewed** (`POST /api/reviews`) and **returned** (`POST /api/orders/:id/return`) once its own shipment is delivered, even while another distributor's shipment of the same order is still on the way. A return without `items` asks for every delivered card; naming a card that has not arrived gives `409 Order item N has not been delivered yet`. Cards with no shipment use the order's status.

A card bought at a discount is reviewed exactly like any other card: the price paid plays no part, and a later price or discount change does not matter (tested in `tests/pricingFlow.test.js`).

### Return requests in My orders

`GET /api/orders` and `GET /api/orders/:id` give every card (`items[]`) its `returnRequests`, oldest first (`[]` when none):

```json
{
  "id": 501,
  "quantity": 2,
  "unitPrice": "80",
  "returnRequests": [
    {
      "id": 12,
      "quantity": 1,
      "status": "approved",
      "refundAmount": "80",
      "reason": "Bent corner",
      "createdAt": "2026-12-20T10:00:00.000Z",
      "reviewedAt": "2026-12-21T09:30:00.000Z"
    }
  ]
}
```

- `status` is `requested` (waiting for the sales manager), `approved` (refunded) or `rejected`; `reviewedAt` is when it was decided (`null` while `requested`).
- Cards that can still be returned: `quantity` minus the quantities of the `requested` and `approved` requests (a rejected request gives its cards back to the customer). The shop uses the same rule when the customer asks.
- `refundAmount` is text like the other money fields; use `Number(...)`.

### Refunds use the price actually paid

Requirement 16. The refund of a return request is `order_items.unit_price × quantity`: the price after the discount **at the time of the order**, stored at checkout. Changing the price or the discount later does not change any refund. Example: bought 2 cards at 100 with 20% off (paid 80 each); today the card is 120 with 50% off; the refund is still 2 × 80 = 160.

When the sales manager approves a return (`PATCH /api/returns/:id` with `{ "action": "approve" }`), the cards go back in stock **once**: the status change only happens while the request is still `requested`, inside the same transaction as the stock update. A second approval, or two approvals at the same moment, gives `409` and adds nothing. A rejected request never adds stock. Tested in `tests/refunds.test.js`.

The sales manager's list (`GET /api/returns`) sends, for each request, `unit_price` (the price paid per card after the discount) next to `quantity` and `refund_amount`, so the screen can show refund = `unit_price` × `quantity`, and `reviewed_at` (when it was approved or rejected; `null` while still `requested`). Like the other money columns, `unit_price` and `refund_amount` come as text (for example `"80"` or `"16.99"`); use `Number(...)` before calculating.

## Wish list API (customer)

Requirement 14. Only customers have a wish list; staff get `403`.

| Method and URL                    | What                                                      |
| --------------------------------- | --------------------------------------------------------- |
| `GET /api/wishlist`               | My cards, newest first (removed products are left out)    |
| `POST /api/wishlist`              | `{ "productId": 5 }`: `201` added, `200` if already there |
| `DELETE /api/wishlist/:productId` | Remove a card: `204` (also when it was not on the list)   |

```json
{
  "data": {
    "items": [
      {
        "productId": 5,
        "addedAt": "2026-12-04T10:00:00.000Z",
        "product": {
          "id": 5,
          "name": "Pikachu",
          "price": 22.5,
          "discountPercent": 20,
          "discountedPrice": 18,
          "...": "same fields as GET /api/products"
        }
      }
    ]
  }
}
```

A product that does not exist or was removed gives `404`. Sold-out cards can be added.

## Discount API (sales manager)

Requirement 11. `PATCH /api/products/:id/discount` with `{ "discountPercent": 20 }` (a whole number from 0 to 90; 0 removes the discount). Only `sales_manager`.

```json
{
  "data": {
    "product": {
      "id": 5,
      "price": 22.5,
      "discountPercent": 20,
      "discountedPrice": 18,
      "...": "..."
    },
    "notification": { "usersNotified": 2, "emailsSent": 2 }
  }
}
```

- Every product answer (`/api/products`, `/api/products/:id`, wish list, `/manage`) has `discountPercent` and `discountedPrice` (what the customer pays; equal to `price` without a discount). `GET /api/cart` items also have `product.discountPercent`.
- **Checkout charges `discountedPrice`.** It is stored as `order_items.unit_price`, so invoices and refunds use the price actually paid.
- When the discount goes **up**, every customer with the card on their wish list gets an email with the old and new price. The same or a lower value sends nothing. `usersNotified` is how many customers have it on their list; `emailsSent` is how many emails really went out (`0` when SMTP is not set up).
- Emails use the same settings as the invoice email: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`. Without `SMTP_HOST` nothing is sent. One failed email does not stop the others or the discount.
- A removed product gives `409`; an unknown one `404`. The product manager cannot set discounts.

### Prices (sales manager)

Requirement 11: the sales manager sets the prices. `PATCH /api/products/:id/price` with `{ "price": 25 }`: the price **before** the discount, more than 0, at most 2 decimals. Only `sales_manager` (the product manager, customers and support agents get `403`).

```json
{
  "data": {
    "product": {
      "id": 5,
      "price": 25,
      "discountPercent": 20,
      "discountedPrice": 20,
      "cost": 10,
      "...": "..."
    },
    "previousPrice": 22.5
  }
}
```

- A discount on the card stays and applies to the new price (25 with 20% off = 20).
- Only **new** orders pay the new price. Every order line keeps the price it was bought for (`order_items.unit_price`), so older invoices, revenue and refunds do not change.
- Nobody is emailed: wish-list emails are only for discounts.
- Errors: `400` (missing, `0`, negative, 3 decimals, text, unknown field), `404` unknown product, `409` removed product.
- The product manager still sends `price` when adding a card (`POST /api/products`). After that, the sales page changes it with this endpoint.

## Invoice API (managers and customers)

Requirements 11 and 12: managers view, print or save the invoices of a date range. Customers see the invoices of their own orders.

| Method and URL                                    | Who                       | What                                                |
| ------------------------------------------------- | ------------------------- | --------------------------------------------------- |
| `GET /api/invoices?from=2026-12-01&to=2026-12-31` | sales and product manager | Invoices of the range, newest first, with a summary |
| `GET /api/invoices/mine`                          | customer                  | My invoices, newest first                           |
| `GET /api/invoices/:id`                           | managers, customer (own)  | One invoice with its cards                          |
| `GET /api/invoices/:id/pdf`                       | managers, customer (own)  | The PDF to open and print; `?download=1` to save it |

A customer asking for another customer's invoice gets `404 Invoice not found`, the same as for an invoice that does not exist. Support agents get `403` everywhere here.

`from` and `to` are required, in `YYYY-MM-DD` form, and **both days are included** (UTC). `page` and `limit` (1–100, default 20) work as everywhere else.

```json
{
  "data": {
    "invoices": [
      {
        "id": 37,
        "invoiceNumber": "INV-20261203-000087",
        "orderId": 87,
        "orderStatus": "processing",
        "customer": {
          "id": 1,
          "name": "Demo Customer",
          "email": "customer@pokeshop.test",
          "taxId": "12345678901"
        },
        "totalPrice": 36,
        "emailed": false,
        "emailedAt": null,
        "createdAt": "2026-12-03T09:12:00.000Z",
        "pdfUrl": "/api/invoices/37/pdf"
      }
    ],
    "summary": { "count": 1, "totalAmount": 36 },
    "pagination": { "page": 1, "limit": 20, "total": 1, "totalPages": 1 }
  }
}
```

`summary` covers the whole range, not only the current page. The PDF needs the `Authorization` header, so the frontend downloads it with `fetch` and opens the blob. `pdfUrl` is `null` while the PDF is still being made; a missing file gives `404`.

### Customer: my invoices

`GET /api/invoices/mine` gives the same invoice fields as the managers' list, without paging (a customer has few invoices). Use `pdfUrl` to print or save one, for example on the "My orders" page next to each order (`orderId`). `GET /api/orders` and `GET /api/orders/:id` also name the invoice of an order: `invoice` is `{ id, invoiceNumber }`, or `null` when it is not made yet.

```json
{
  "data": {
    "invoices": [
      {
        "id": 37,
        "invoiceNumber": "INV-20261203-000087",
        "orderId": 87,
        "orderStatus": "delivered",
        "customer": {
          "id": 1,
          "name": "Demo Customer",
          "email": "customer@pokeshop.test",
          "taxId": "12345678901"
        },
        "totalPrice": 36,
        "emailed": true,
        "emailedAt": "2026-12-03T09:12:05.000Z",
        "createdAt": "2026-12-03T09:12:00.000Z",
        "pdfUrl": "/api/invoices/37/pdf"
      }
    ]
  }
}
```

## Support chat attachments API

Requirement 13: customers, guests and the support agent can send a PDF, an image or a video in the chat. The text chat itself (`/api/support/conversations...`, agent queue) is described in Can's routes; these two endpoints add files to it.

| Method and URL                                    | What                                                        |
| ------------------------------------------------- | ----------------------------------------------------------- |
| `POST /api/support/conversations/:id/attachments` | Send one file as a new chat message (`multipart/form-data`) |
| `GET /api/support/attachments/:id`                | Open the file; `?download=1` saves it under its own name    |

**Who may use them:** the same people as for the text messages of that chat: its signed-in customer (`Authorization: Bearer ...`), the guest with the chat's token (`x-guest-token` header, or `?guestToken=` for the download link) and support agents. When an agent has claimed the chat, other agents get `403`. Anyone else gets `403`, and a closed chat gives `409`. This is checked **before** the file is read.

**Form fields:** `file` (required, exactly one) and `message` (optional text shown with the file, at most 2000 characters).

```js
// Frontend example
const form = new FormData();
form.append('file', fileInput.files[0]);
form.append('message', 'This is the bent corner');
await fetch(`${API_URL}/api/support/conversations/${id}/attachments`, {
  method: 'POST',
  headers: token ? { Authorization: `Bearer ${token}` } : { 'x-guest-token': guestToken },
  body: form, // do not set Content-Type yourself; the browser adds the boundary
});
```

Answer `201`, the new message (it also goes out live on the chat's event stream as a `message` event):

```json
{
  "data": {
    "message": {
      "id": 12,
      "conversationId": 3,
      "senderType": "customer",
      "senderId": null,
      "body": "This is the bent corner",
      "createdAt": "2026-12-13T10:00:00.000Z",
      "attachments": [
        {
          "id": 4,
          "fileName": "corner.png",
          "mimeType": "image/png",
          "sizeBytes": 48211,
          "url": "/api/support/attachments/4",
          "createdAt": "2026-12-13T10:00:00.000Z"
        }
      ]
    }
  }
}
```

The chat history (`GET /api/support/conversations/:id`) lists the same files under each message's `attachments`, in the same shape with the `url` (issue #96). So do all other answers that contain a conversation: starting or resuming a chat (`POST /api/support/conversations`), closing it, the agent's queue and the agent's claim. Open a file with its `url`. That request needs the same token, so the frontend loads it with `fetch` and shows the blob (like the invoice PDF).

No answer contains the file's place on the disk (`storagePath`), and no conversation contains the guest's token: the guest gets `guestToken` once, next to the conversation, when the chat starts, and the support agent never sees it.

### What the support agent sees about the customer

`GET /api/support/agent/conversations/:id/context` (and the claim answer) sends the signed-in customer's info; a guest chat gives `null`:

| Field      | What                                                                                         |
| ---------- | -------------------------------------------------------------------------------------------- |
| `profile`  | `id`, `name`, `email`, `homeAddress` (decrypted)                                             |
| `cart`     | The bag: lines with `quantity` and `product` (`id`, `name`, `price`)                         |
| `orders`   | The last 10 orders, newest first, with their items                                           |
| `wishlist` | The wish list, exactly like `GET /api/wishlist`: `productId`, `addedAt`, `product` (no cost) |

**Checks on the server:**

| Problem                                                         | Answer                                                                       |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Not PDF, JPEG, PNG, GIF, WebP, MP4, WebM or MOV                 | `415 Only PDF, JPEG/PNG/GIF/WebP images and MP4/WebM/MOV videos can be sent` |
| Larger than 25 MB                                               | `413 The file is too large; the limit is 25 MB`                              |
| No file, an empty file, two files, or not `multipart/form-data` | `400`                                                                        |
| Not your chat                                                   | `403`                                                                        |
| Chat closed                                                     | `409`                                                                        |

- The type is read from the file's **first bytes**, not from its name or the browser's `Content-Type`: a program renamed to `photo.png` is refused, and a JPEG called `scan.pdf` is stored as `image/jpeg`.
- A refused file is never written to disk. An accepted one is saved under a random name in `backend/storage/support-attachments/` (outside `public/`, so it cannot be opened without these checks). The original name is only shown to people, cleaned of folders and special characters.
- The file on disk is **encrypted** with `DATA_ENCRYPTION_KEY` (AES-256-GCM, the same as invoice PDFs, requirement 17) and decrypted only for the people of the chat. Files saved before this, or without a key in local development, are plain and still open. A file encrypted with another key answers `500 The file of this attachment could not be opened`, never broken bytes.
- Videos can be played and skipped: the download answers `Range: bytes=...` with `206 Partial Content` (and `416` for a part after the end of the file).
- Downloads are sent with `Cache-Control: private, no-store`.

## Adding a module (cart, products, reviews, ...)

**1.** Create `src/routes/cart.routes.js`:

```js
const express = require('express');

function createCartRouter({ prisma, authenticate, optionalAuthenticate, requireRole, ROLES }) {
  const router = express.Router();

  // Guests may add to the cart (requirement 4), so login is optional here.
  // req.user is { id, role } when logged in and null for a guest.
  router.post('/items', optionalAuthenticate, async (req, res) => {
    res.status(201).json({ data: {} });
  });

  // Checkout needs a login.
  router.post('/checkout', authenticate, requireRole(ROLES.CUSTOMER), async (req, res) => {
    const userId = req.user.id;
    res.status(201).json({ data: {} });
  });

  return router;
}

module.exports = { createCartRouter };
```

**2.** Add one line to `src/app.js`, in the routes section: `app.use('/api/cart', createCartRouter(deps));`

Available helpers: `authenticate` (login required, sets `req.user`), `optionalAuthenticate` (guests allowed, `req.user = null`), `requireRole(...roles)` (always after `authenticate`), `validateBody(zodSchema)`, and `throw new AppError(409, 'Out of stock')`. Express 5 forwards errors from `async` routes automatically, so no `try/catch` is needed.

## Security notes (requirements 17 and 18)

| Measure                                                                                              | Where                                          |
| ---------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Passwords are hashed with bcrypt; the hash is never returned                                         | `services/auth.service.js`                     |
| Nobody can register as staff: the role in the request is ignored                                     | `validators/auth.schemas.js`                   |
| Unknown email and wrong password look the same (no account enumeration)                              | `auth.service.js` → `login`                    |
| 20 login/register attempts per IP per 15 minutes                                                     | `routes/auth.routes.js`                        |
| Tokens accept only `HS256`; tampered roles are rejected; the token holds only id and role            | `utils/tokenService.js`                        |
| Roles are checked on the server for every protected route                                            | `middleware/requireRole.js`                    |
| Parallel registrations with the same email: the database `UNIQUE` index stops the rest (409)         | `repositories/user.repository.js`              |
| Internal error details are never sent to the client                                                  | `middleware/errorHandler.js`                   |
| Only product managers change products, stock and categories; customers never see the cost            | `routes/products.routes.js`                    |
| Stock changes are atomic and cannot go below 0, even with parallel requests                          | `repositories/product.repository.js`           |
| Invalid or too large ids give 400 before reaching the database                                       | `validators/common.js`                         |
| Every manager, support agent and customer-only route is tested with every role (401 / 403 / allowed) | `tests/roleSeparation.test.js`                 |
| A customer only sees their own invoices (another customer's gives 404)                               | `services/invoiceList.service.js`              |
| Chat files: type checked from the file's bytes, 25 MB limit, stored outside `public/`                | `services/supportAttachment.service.js`        |
| A return is approved once; the stock comes back once (409 for a second approval)                     | `routes/returns.routes.js`                     |
| Order status only moves forward; a status change and a cancel cannot both win                        | `services/delivery.service.js`                 |
| Security headers (helmet) and CORS limited to our frontend                                           | `app.js`                                       |
| The server refuses to start with a missing or weak setting (`JWT_SECRET` < 32 chars)                 | `config/env.js`                                |
| Customer tax ID and home address are stored encrypted (AES-256-GCM); the API decrypts them           | `utils/dataCrypto.js`, `user.repository.js`    |
| The delivery address of an order is stored encrypted too                                             | `utils/dataCrypto.js`, `routes/orders.routes.js` |
| Invoice PDFs are stored encrypted on disk and decrypted only for the customer and managers           | `invoice.service.js`, `invoiceList.service.js` |
| Support chat files are stored encrypted on disk and decrypted only for the people of the chat        | `services/supportAttachment.service.js`        |
| Card numbers: only the last 4 digits and an HMAC are kept                                            | `routes/orders.routes.js`                      |
| Orders take card stock in card id order, so parallel orders cannot deadlock                          | `routes/orders.routes.js`                      |

### Encryption at rest (requirement 17)

Customer tax IDs (`users.tax_id`), home addresses (`users.home_address`), delivery addresses of orders (`orders.delivery_address`) and invoice PDFs (`public/invoices/`) are encrypted with AES-256-GCM, a new random IV per value. Anyone who reads the database or the invoice folder directly only sees `enc:v1:...` or unreadable bytes; the column name is bound to each value, so a tax ID copied into the address column does not decrypt.

- The key is `DATA_ENCRYPTION_KEY` in `.env` (32 random bytes, base64), never in git. `npm run setup` makes one for a new local `.env`. Everyone using the same database needs the **same** key: for the shared Supabase database ask Ahmet. A lost key means the encrypted data cannot be read again.
- `user.repository.js` encrypts on write and decrypts on read, so services and API answers are unchanged. The invoice list, the agent's customer view and `GET /api/invoices/:id/pdf` decrypt only after the usual role and owner checks.
- `orders.routes.js` encrypts the delivery address at checkout. Code that reads `orders.delivery_address` must pass the order through `decryptOrder` (or the value through `decryptOrderAddress`); the orders API, the delivery list, invoices and the agent's customer view already do. The SQL view `delivery_list` shows the encrypted value.
- Without a key (local development) new values are stored as plain text; production refuses to start without one. A value that cannot be decrypted reads as empty, never as the ciphertext, and a PDF that cannot be decrypted gives 500 instead of a broken file.
- After pulling this change, restart the API: an older version shows new orders' addresses as `enc:v1:...`.
- Rows and PDFs from before encryption are still read. `npm run db:encrypt` shows how many are still plain; `npm run db:encrypt -- --apply` encrypts them. It skips encrypted values, so it is safe to run again.
