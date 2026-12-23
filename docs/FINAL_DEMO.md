# Final Demo script

**When:** to be announced. **Database:** the Supabase dev project (`cs308-dev`), as in the Progress Demo.

Every requirement is shown at the Final Demo. Grades are individual, so everyone presents what they built. Each block lists who talks, which requirement it proves and the clicks. Target length: about 20 minutes, then questions. Requirement 13 (support chat) has the largest weight (13%), so it gets the most time.

## Before the demo (day before, Ahmet)

1. After the last pull request is merged, on the demo laptop: `git pull` on `dev`, `npm install` in `backend` and `frontend`.
2. `backend/.env` must have the team's `DATA_ENCRYPTION_KEY` (the same key as everyone else; never in git) and the Mailtrap SMTP settings.
3. **Tell the team first, then reset the dev database** in `backend`: `npm run db:migrate`, `npm run db:seed -- --fresh-demo`, then `npm run db:encrypt` (it must say 0 users and 0 PDFs left; otherwise run `npm run db:encrypt -- --apply`).
   - The seed puts every card's price and stock back, ends every discount and brings back removed cards. It throws away the changes teammates made while testing, so nobody tests on dev after this.
   - It also resets the demo accounts. `--fresh-demo` replaces the demo orders and chats below with new ones dated from today: the older ones are past the 30-day return window or were used while testing. Nothing is deleted; the old orders stay in the history and the old chats are closed.
   - Run it on the demo laptop: invoice PDFs and chat photos are files on that computer, not in the database.
4. Start both servers: `npm --prefix backend run dev` and `npm --prefix frontend run dev`; open http://127.0.0.1:8765.
5. Three browser windows: a normal one for the customer, a private one for staff and a second private one for the guest chat.
6. Open the Mailtrap inbox in a tab (invoice, return decision and discount emails arrive there).
7. Go through the run-through once. Note anything that fails here and decide who fixes it.

### Demo accounts

The same four accounts as in [PROGRESS_DEMO.md](PROGRESS_DEMO.md#demo-accounts-from-the-seed) (customer, product manager, sales manager, support agent). Test cards for the mock bank are listed there too.

### Demo data from the seed

The demo customer has:

| Order | State | Used in |
| --- | --- | --- |
| delivered 10 days ago | can be reviewed and returned | 5, 16 |
| delivered 45 days ago | return window over | 16 |
| in transit | on the delivery list | 3, 12 |
| processing | can be cancelled | 14 |
| placed 2 days ago, two distributors | one shipment in transit, one still processing | 3, 12 |
| delivered 6 days ago | has a return waiting for the sales manager | 16 |

Support chat:

- a guest called Misty waiting in the queue ("Do you ship to Izmir?");
- a chat the support agent has claimed with the demo customer, with a photo of a bent card corner.

Order numbers depend on the database, so the script refers to orders by state. Older orders from testing are further down the list.

## Run-through

| # | Who | Requirement | Time |
| --- | --- | --- | --- |
| 1 | Ahmet | 2 theme, 10 roles, stack, database | 1.5 min |
| 2 | Yavuz | 1 categories, 7 search and sort, 9 product fields, 6 interface | 2 min |
| 3 | Yavuz, Emir | 4 guest bag, checkout, mock bank, invoice email; 15 card entry | 2.5 min |
| 4 | Emir, Berat | 3 stock and order history; 12 delivery list and shipments | 2 min |
| 5 | Can | 5 ratings, comments, comment approval | 1.5 min |
| 6 | Yavuz, Kerem | 14 profile, wish list, cancel; my invoices | 1.5 min |
| 7 | Emir, Berat | 11 discounts and wish-list email, invoice list, revenue chart | 2 min |
| 8 | Kerem, Emir | 16 selective return, approval, refund at the price paid | 2 min |
| 9 | Can, Emir, Berat | 13 support chat: guest, queue, claiming, files, customer context | 3 min |
| 10 | Ahmet, Kerem | 17 security, 18 load and concurrency tests | 2 min |

### 1. Store and team (Ahmet): requirements 2, 10

- Second-hand Pokémon card shop: each product is one card in one condition; its set is the category, its number in the set is the model.
- Stack: React (Vite), Node.js and Express, PostgreSQL on Supabase with Prisma. Four roles: customer, product manager, sales manager, support agent; each staff page checks the role on the server.
- The database enforces its own rules: stock never below zero, one review per purchase, discounts 0-90%, one shipment per distributor, row level security on every table.

### 2. Browsing (Yavuz): requirements 1, 6, 7, 9

- Shop page without signing in: cards with pictures, set, number and condition.
- Search `charizard`, then search a word from a description; sort by price and by popularity.
- A sold-out card is still in the results but cannot be added.
- Open a card: ID, name, model, serial number, description, stock, price, warranty, distributor.

### 3. Buying (Yavuz, Emir): requirements 4, 15

- As a guest, add two cards to the bag, then sign in as the customer: the bag is kept.
- Checkout with the declined test card (error), then the approved one.
- The invoice is shown on screen; show the email with the PDF in Mailtrap.

### 4. Orders and delivery (Emir, Berat): requirements 3, 12

- The bought card's stock went down by one.
- My orders: processing, in transit and delivered orders. The order with two distributors shows each card's own shipment and distributor.
- Product manager (staff window): the delivery list with delivery ID, customer ID, product ID, quantity, total, address and completed flag. Move one shipment to in transit; the customer's order follows.

### 5. Reviews (Can): requirement 5

- On the order delivered 10 days ago, rate a card: the rating is shown at once.
- Add a comment to it later: it waits for approval. Product manager approves it; it appears on the card page.

### 6. Customer account (Yavuz, Kerem): requirement 14

- Profile page: name, email, tax ID, home address.
- Wish list: add a card (used again in block 7).
- Cancel the processing order; the stock comes back.
- My orders: the invoice number is on the order; download its PDF.

### 7. Sales manager (Emir, Berat): requirement 11

- Set a 20% discount on the wish-listed card: the shop shows the new price and the customer gets an email (Mailtrap).
- Invoice list for a date range: view, print, save as PDF.
- Revenue and profit/loss chart for a date range (cost is 50% of the sale price unless set).

### 8. Returns (Kerem, Emir): requirement 16

- Customer: on the order delivered 10 days ago, return one of the two cards (selective). The order delivered 45 days ago cannot be returned.
- Sales manager: the seeded return and the new one are waiting. Approve one: stock comes back, the customer gets an email, and the refund is the price actually paid (discount included).

### 9. Support chat (Can, Emir, Berat): requirement 13

- Guest window: open the chat from any page, write a message, attach a PDF or picture.
- Support agent: the queue shows Misty and the new guest chat, oldest first. Claim one; another agent would now get "claimed by another agent".
- Open the claimed chat with the demo customer: the photo of the bent corner opens, and the customer's profile, bag and orders are shown next to the chat.
- Reply in real time; the customer window shows it at once.

### 10. Security and stability (Ahmet, Kerem): requirements 17, 18

- Passwords are bcrypt hashes; card numbers are kept as the last four digits and an HMAC.
- Tax IDs, home addresses and invoice PDFs are encrypted at rest: show a `users` row in Supabase (`enc:v1:...`) next to the profile page showing the same address in plain text.
- Role separation: every staff route is tested with every role (`tests/roleSeparation.test.js`).
- `npm run test:concurrency`: five customers buy the last copy at once; exactly one wins.
- `npm run test:load`: customers order while the product manager moves shipments and the sales manager changes discounts; stock, prices and statuses stay consistent. It found a deadlock between parallel orders, which was fixed (`backend/README.md`, "Load test").
- CI runs the backend, frontend and database tests on every pull request.

## Not ready yet (23 December)

The blocks above assume these are merged. Remove a line when its fix is on `dev`:

- Block 3: retrying an invoice email that failed (Kerem).
- Block 4: the shipment status and distributor in My orders (Ahmet, pull request open).
- Block 8: the price paid per card on the returns screen (#90, Berat); one failed email stops the other sales managers' emails (#56, Kerem).
- Block 9, support chat:
  - the agent sees the customer's profile, bag and orders; today a signed-in customer is shown as a guest (Can), and the wish list is missing (Berat);
  - the agent opens and sends files (Can, after #96 from Berat);
  - a signed-in customer opens files in the widget (Yavuz);
  - styles for the agent's chat panel (Emir).
