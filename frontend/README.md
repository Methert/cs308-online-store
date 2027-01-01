# Peko Cards frontend

React and Vite storefront. Run commands from the repository root:

```sh
npm --prefix frontend ci
npm run dev:frontend
```

Open <http://127.0.0.1:8765>. Start the existing backend using [its setup guide](../backend/README.md). The frontend requires the API and a seeded database for normal use. It shows request errors and retry buttons when the API is unavailable.

```sh
npm run test:frontend
npm run build:frontend
```

Vite forwards `/api` and `/images` to `http://127.0.0.1:3000`. To use a different local API, set `VITE_API_PROXY_TARGET` in the environment before starting Vite. For deployment, serve those paths on the same origin or set `VITE_API_URL` to the API origin at build time and allow the frontend origin in the backend's CORS configuration. See [.env.example](.env.example). No secret belongs in a `VITE_` variable.

## Sprint 5 integration

- **Accounts:** Sign in and sign up call `/api/auth/login` and `/api/auth/register`. Registration includes name, email, password, tax ID and home address, matching the current validator. The token is kept in sessionStorage and `/api/auth/me` verifies it after refresh. Passwords, tax IDs and addresses are not cached in browser storage. Sign-out clears the session. A 401 on a protected request expires the session; a temporary account-check outage offers a retry and retains the token.
- **Bag:** The server stores both guest and account bags. A UUID in localStorage identifies a guest via `x-guest-token`. Adds, quantity changes and removals wait for server confirmation and reload the server bag. Sign-in and registration call `/api/cart/merge`, then load the account bag. The guest token is cleared only after a successful merge; failure preserves it and offers a retry. Startup shares one merge promise, and browsers with Web Locks serialize merges for the same guest identity across tabs. Other tabs refresh the bag on change notifications or focus.
- **Merge quantities:** The current backend adds quantities from both bags. The frontend displays that result without capping or replacing it. If a quantity exceeds stock, the bag explains the conflict and withholds checkout until the customer reduces it. Bag mutations are limited to the API's 99-copy maximum. The backend remains responsible for stock validation and transaction concurrency.
- **Reviews:** Card details load `/api/products/:id` and `/api/reviews/product/:id`. Average ratings include submitted ratings; only approved comments are public. Logged-in customers load their delivered purchases from `/api/orders` and submit the actual `orderItemId` to `/api/reviews`. Comments remain hidden until approved. The current order response does not expose whether each item was reviewed already, so duplicate submissions are reported using the API's 409 response. A successful submission updates the public summary without inventing a locally approved comment.
- **Request states:** Catalog, card detail, accounts, bag, orders and reviews show distinct loading, error and empty states. Retry controls recover failed reads. Failed writes do not show success, silently clear items, or substitute sample products. Late responses for an older account or card are ignored.

Checkout now submits to the existing `/api/orders` endpoint and reads the resulting order history from the API. This keeps it consistent with the server bag: the frontend no longer clears the bag while saving a browser-only order. Payment is the backend's school-project simulation; use sample payment details only. Expiry and CVV are validated in the form but are not sent or stored. A connection loss during order submission tells the customer to check My orders before submitting again. After the bank approves the payment, the page shows the invoice: the same invoice number as the emailed PDF, the buyer (name, email and tax ID), the delivery address, every card with the unit price that was paid, and the total. **Print invoice** prints only the invoice.

My orders is linked in the header for customers and guests (a guest is asked to sign in). In My orders, a customer can cancel an order while it is still processing (`PUT /api/orders/:id/cancel`). The cards go back into stock on the server.

The product manager pages also use the API and are limited to product-manager accounts. `/manage` loads every product from `/api/products/manage`, including products taken off sale. It adds, edits, takes off sale or restores products and sets the stock through `/api/products`. The price is only entered for a new product. The edit form shows it but does not send it, because the sales manager changes it on `/sales`. The cost is optional; without one the revenue page counts half of the price. `/deliveries` shows one row per shipment from `/api/shipments`; an order has one shipment per distributor. A row has the customer ID, the distributor, the cards with their product ID, delivery ID and quantity, the total price, the address and the completed flag. Each shipment moves from processing to in transit to delivered on its own with `PATCH /api/shipments/:id/status`. Then the page loads its list again: with a status filter the shipment leaves the list and the ones after it move up one place, so **Next** would skip a shipment otherwise.

The sales manager pages are limited to sales-manager accounts. A staff bar under the header shows each staff role its own pages. `/sales` changes prices with `PATCH /api/products/:id/price` (more than $0, at most 2 decimals; a discount stays on the card), sets discounts with `PATCH /api/products/:id/discount` (a whole percent from 0 to 90; the table shows what the customer pays) and lists the invoices of a date range from `/api/invoices`. The invoice PDF needs the sign-in token, so it is downloaded with `fetch` and opened or saved as a blob; **Print list** loads the invoices of every page and prints them as one list. `/returns` loads every return request from `/api/returns`, filters them by status in the browser and approves or rejects one with `PATCH /api/returns/:id`; approving puts the cards back in stock. Each row shows the price the customer paid per card (`unit_price`, after the discount of the order day), the refund with how it is made (quantity × that price) and the decision with its date (`reviewed_at`). The API sends only the product ID of a return, so the card name comes from the shop catalog. `/revenue` shows revenue, cost and profit or loss with a chart. `/api/revenue` gives the totals of one range, so the page asks for every day separately and a range can be at most 92 days. All sales manager requests are in `src/state/sales-api.js`.

Old browser-only demo account and bag records are not sent to the API: their product IDs and account IDs are unrelated to the seeded server records. Server guest and account bags survive refreshes independently of that earlier demo data.

The support agent page is limited to support-agent accounts and linked as **Support queue** in the staff bar. `/support` lists the chats waiting in `/api/support/agent/queue` (oldest first) and the agent's own open chats. `/api/support/agent/stream` sends an event whenever the queue changes; it needs the sign-in token, which `EventSource` cannot send, so the page reads the stream with `fetch`, loads the queue again after every event and connects again 5 seconds after the stream stops. The API sends nothing while the queue does not change, and a stream behind the Vite proxy can die without closing, so after 30 seconds without an event the page also opens a new stream. **Claim** calls `PATCH /api/support/agent/conversations/:id/claim`; the chat then leaves the queue of every other agent, and an agent who was too late sees why. To try it, sign in with `support@pokeshop.test` / `Support123` and start a chat as a guest in another browser window: it shows up without refreshing.

## Local checks

After following the backend guide and running its seed:

1. Add a card as a guest and refresh. The quantity should remain.
2. Sign in with `customer@pokeshop.test` / `Customer123`. The display name becomes **Demo Customer**, and the guest bag is combined with the account bag.
3. Sign out. The account bag stays on the server and is not displayed to the guest. Add a guest card, then sign back in to check the merge into the existing account bag.
4. Open My orders. The seed includes delivered purchases that can be used to test ratings. Find one of those card variants in the shop and open its details. Submit a rating with an optional comment; the rating updates immediately and the comment waits for manager approval.
5. Create a customer using sample details, including a 10- or 11-digit sample tax ID. Refresh and verify the returned display name and bag.
6. Stop the API and refresh the shop. Check loading and error messages, then restart it and use the retry controls.
7. Place an order as the customer and check the invoice on the approved page (**Print invoice** shows only the invoice). Open **My orders** in the header and cancel the order while it is still processing.
8. Sign in with `pm@pokeshop.test` / `Manager123` and open **Manage products** in the staff bar. Add a product with a cost, change a stock quantity and take a product off sale. Open **Edit** on a product: the price is locked. Open **Delivery list** and move a shipment to in transit, then to delivered. An order with cards from two distributors has two shipments; moving one leaves the other where it is.
9. Sign in with `sales@pokeshop.test` / `Manager123` and open **Prices & invoices** in the staff bar. Change the price of a card, give it a discount and check what the customer pays. Place an order as the customer, then find its invoice under **Invoices** and open or download the PDF (the seeded invoices have no PDF file). With more than 20 invoices, **Print list** still shows all of them in the print window. As the customer, use **Request a return** in My orders on a delivered order from the last 30 days (the seed's `SEED-1`). Approve it under **Return requests**, check that the refund is the quantity times **Paid per card** (the discounted price if the card was bought with a discount) and that the stock went up. Open **Revenue** and choose days that include the orders.

Tests use HTTP fixtures in `src/test/api-fixture.js` that match the checked-in API response shapes. These fixtures are only imported by tests. The running app always calls the configured API.
