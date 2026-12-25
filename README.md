# CS 308 Online Store

Team project for CS 308 Software Engineering (Sabancı University, Fall 2026–2027): an online store web application built with Scrum.

## Team

| Member | GitHub | Scrum role | Area |
| --- | --- | --- | --- |
| Ahmet Ertekin | [@Methert](https://github.com/Methert) | Scrum Master, Product Owner | Team lead, database |
| Yavuz Baskurt | [@YavuzBaskurt](https://github.com/YavuzBaskurt) | Developer | Frontend |
| Emir Keskin | [@emirkeskin7](https://github.com/emirkeskin7) | Developer | Frontend |
| Berat Kumru | [@beratkumru](https://github.com/beratkumru) | Developer | Backend |
| Kerem Mescioglu | [@keremmescioglu-prog](https://github.com/keremmescioglu-prog) | Developer | Backend |
| Can Altay | [@canaltay24](https://github.com/canaltay24) | Developer | Fullstack |

Every member writes the backlog items for their own area; the Product Owner sets the final priority.

## Features

| Role | What they can do |
| --- | --- |
| Guest | Browse, search and sort cards, fill a bag, chat with support |
| Customer | Everything a guest can do, plus order with a simulated payment, get a PDF invoice, follow or cancel orders, request returns, rate and comment on delivered cards, keep a wish list |
| Product manager | Manage products, stock and categories, move shipments to delivered, approve or reject comments |
| Sales manager | Set discounts, list invoices by date, approve or reject returns, see revenue and profit in a chart |
| Support agent | See waiting chats live, claim a chat, reply and close it |

The full checklist is in [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md).

## Architecture

```text
Browser (React app)
   |
   |  /api and /images
   v
Vite dev server    127.0.0.1:8765
   |
   |  proxy
   v
Express API        localhost:3000  ---->  SMTP server (optional, emails)
   |
   |  Prisma
   v
PostgreSQL         local or Supabase
```

### How the frontend talks to the backend

1. The React app sends its requests to `/api/...` on its own address. The shared request code is in `frontend/src/state/api.js`.
2. In development, Vite forwards `/api` and `/images` to the API on port 3000 (`frontend/vite.config.js`).
3. Signing in returns a token (JWT). The app sends it with every protected request as `Authorization: Bearer <token>`. A guest's bag is found with an `x-guest-token` header instead.
4. The API checks the token, the role and the input, then reads or writes the database through Prisma.
5. A successful answer is `{ "data": ... }`, an error is `{ "error": "..." }`.

Only the backend connects to the database. The support queue updates live with server-sent events.

## Tech stack

| Part | Technology |
| --- | --- |
| Frontend | React 19, React Router 8, Vite 8 |
| Backend | Node.js, Express 5, Prisma 7 |
| Database | PostgreSQL on Supabase, or a local copy for development |
| Tests | Vitest (frontend), Jest (backend), GitHub Actions |

## Getting started

You need Git and **Node.js 22.18 or newer** (24 LTS recommended). You do not need to install PostgreSQL.

Run every command from the root folder of the repository.

### 1. Download and install

```bash
git clone https://github.com/Methert/cs308-online-store.git
cd cs308-online-store
git switch dev
npm --prefix backend ci
npm --prefix frontend ci
```

### 2. Start the database (terminal 1)

```bash
npm --prefix backend run db:local
```

Keep this terminal open. The first start can take a while.

### 3. Start the API (terminal 2)

```bash
npm --prefix backend run setup
npm --prefix backend run db:migrate
npm --prefix backend run db:seed
npm --prefix backend run dev
```

`setup` creates `backend/.env`, `db:migrate` creates the tables and `db:seed` adds the demo data. Open <http://localhost:3000/api/health> to check that the API and the database are up.

### 4. Start the frontend (terminal 3)

```bash
npm run dev:frontend
```

Open <http://127.0.0.1:8765>.

### Next time

Only `db:local`, `dev` and `dev:frontend` are needed. After a `git pull`, run the two `ci` commands, `setup` and `db:migrate` again.

### Demo accounts

| Role | Email | Password |
| --- | --- | --- |
| Customer | `customer@pokeshop.test` | `Customer123` |
| Product manager | `pm@pokeshop.test` | `Manager123` |
| Sales manager | `sales@pokeshop.test` | `Manager123` |
| Support agent | `support@pokeshop.test` | `Support123` |

Signing up always creates a customer. Pay with the test card `4242 4242 4242 4242`; the other test cards are in [docs/PROGRESS_DEMO.md](docs/PROGRESS_DEMO.md#test-cards-mock-bank).

### Using the shared Supabase database

Follow [Option B in the backend guide](backend/README.md#option-b-supabase-shared-database). Everyone shares this database, and `db:seed` resets the demo data for the whole team, so ask before you run it.

## Configuration

The backend reads `backend/.env`. Never commit this file. All settings are explained in [backend/.env.example](backend/.env.example).

| Setting | Purpose |
| --- | --- |
| `DATABASE_URL`, `DIRECT_URL` | Database address for the app and for migrations |
| `PORT` | Port of the API, 3000 by default |
| `JWT_SECRET` | Signs the sign-in tokens |
| `CARD_HMAC_SECRET` | Signs stored card numbers |
| `DATA_ENCRYPTION_KEY` | Encrypts tax IDs, addresses, invoices and chat files |
| `CLIENT_ORIGIN` | Frontend addresses that may call the API directly |
| `SMTP_*` | Email server. When empty, no emails are sent |

The frontend works without any settings. If the API runs somewhere else, set `VITE_API_PROXY_TARGET` for development or `VITE_API_URL` for a production build.

## API overview

| Path | Purpose | Used by |
| --- | --- | --- |
| `/api/auth` | Sign up, sign in, profile | Everyone |
| `/api/products`, `/api/categories` | Catalog, stock and discounts | Everyone reads, managers change |
| `/api/cart` | Bag | Guests and customers |
| `/api/orders` | Place, follow, cancel and return | Customers |
| `/api/reviews` | Ratings, comments and their approval | Customers, product manager |
| `/api/wishlist` | Wish list | Customers |
| `/api/shipments`, `/api/deliveries` | Delivery list and status | Product manager |
| `/api/invoices` | Invoices and PDFs | Managers, customers for their own |
| `/api/returns`, `/api/revenue` | Return decisions, revenue and profit | Sales manager |
| `/api/support` | Chat, files and the agent queue | Guests, customers, support agent |

Request and response examples are in the [backend guide](backend/README.md).

## Tests

```bash
npm test                 # everything
npm run test:backend     # API
npm run test:db          # database rules
npm run test:frontend    # React app
npm run build:frontend   # production build
```

The tests do not need a running database. GitHub Actions runs `npm test` on every pull request into `dev` and `main`.

## Project structure

```text
backend/
  prisma/         database schema, migrations and demo data
  src/routes/     URLs, role and input checks
  src/services/   business rules
  src/repositories/  database queries
  tests/          backend tests
frontend/
  src/pages/      one file per page
  src/components/ shared parts of the pages
  src/state/      API requests, session, bag
docs/             requirements and demo scripts
.github/          CI and issue templates
```

## Troubleshooting

| Problem | Solution |
| --- | --- |
| The shop opens but shows an error instead of cards | The API is not running. Check <http://localhost:3000/api/health> |
| `Port 8765 is already in use` | Stop the other frontend that is still running |
| The API stops with `CARD_HMAC_SECRET is required` | Run `npm --prefix backend run setup` again |
| The Supabase connection fails with an SSL error | Set `DATABASE_SSL=true` in `backend/.env` |

## Documentation

- [Backend guide](backend/README.md): setup options, API reference, security
- [Frontend guide](frontend/README.md): how the pages work, manual test steps
- [Requirements](docs/REQUIREMENTS.md): feature checklist and schedule
- [Final Demo script](docs/FINAL_DEMO.md)
- [Contribution rules](CONTRIBUTING.md): branches, commits, pull requests, bug reports. Read them before your first commit.
