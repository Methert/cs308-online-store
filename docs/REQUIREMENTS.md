# Requirements and grading

A working summary of the course project document. The document on SUCourse+ is the authority if anything here differs.

## Feature checklist

Weight is the feature's share of the demo presentation grade. Progress Demo features are marked; all features are expected at the Final Demo.

| Done | # | Requirement | Weight | Progress Demo |
| --- | --- | --- | --- | --- |
| [x] | 1 | Products shown in categories; users add them to a cart and purchase | | Yes |
| [x] | 2 | Store theme chosen by the team | | |
| [x] | 3 | Limited stock shown on product selection; stock decreases on purchase; order goes to delivery; order history shows processing, in-transit, delivered | 8% | Yes |
| [x] | 4 | Browse and add to cart without login; login required to order, cart retained after login; mock bank confirmation; invoice on screen and emailed as PDF | 8% | Yes |
| [x] | 5 | Comments and ratings only on delivered purchases; ratings publish directly, comments need product manager approval | 8% | Yes |
| [ ] | 6 | Attractive, easy-to-use, professional interface | 8% | |
| [x] | 7 | Search by name or description; sort by price or popularity; out-of-stock items stay searchable but cannot be added to the cart | 8% | Yes |
| [x] | 8 | Browse and purchase through the website; admin interface for managerial tasks | 8% | |
| [x] | 9 | Product fields: ID, name, model, serial number, description, stock quantity, price, warranty status, distributor information | | Yes |
| [x] | 10 | Four roles: customer, sales manager, product manager, support agent | | |
| [x] | 11 | Sales manager: set prices and discounts, notify wish-list users of discounts, view/print/save invoices by date range, revenue and profit/loss chart (cost defaults to 50% of sale price) | 8% | |
| [x] | 12 | Product manager: manage products, categories and stock; delivery list (delivery ID, customer ID, product ID, quantity, total price, address, completed flag); update order status; approve or reject comments | 8% | |
| [ ] | 13 | Real-time support chat from any page for guests and logged-in users; file attachments (PDF, image, video); agent queue with claiming; agents see customer context when logged in | 13% | |
| [x] | 14 | Customer actions: view, search, comment, rate, wish list, order, cancel (only while processing), return (only when delivered); customer fields: ID, name, tax ID, email, home address, password; profile page | 8% | |
| [x] | 15 | Credit card entry at purchase; verification and limits are out of scope | 2% | |
| [x] | 16 | Selective returns within 30 days of purchase after delivery; sales manager approves after receiving the product; stock restored; customer notified; refund equals the discounted price actually paid | 8% | |
| [x] | 17 | Security: roles kept separate; passwords, credit card data, invoices and user accounts hashed in storage | 2% | |
| [x] | 18 | Stable operation and concurrent use by multiple users and roles | 3% | |

### Open items (24 December 2026)

Ticked rows have their pages, API and database rules on `dev`. What is left, with its owner:

- **4:** an invoice email that fails is not retried yet (Kerem). `GET /api/orders/:id/invoice/pdf` sends the encrypted file instead of a readable PDF (Kerem); `GET /api/invoices/:id/pdf` works. Customers download their invoices from My orders (#89).
- **6:** judged at the demo. The polish pass and the mobile layout are merged (#89); a walk-through of every customer page is left (Yavuz).
- **8:** the staff pages share one navigation and the same tables, filters and buttons, and each page only opens for its own role. The chat panel on the support page has its styles (#105). The staff walk-through is done; small bugs from it are left, for example the delivery list skips shipments when a filter has more than one page, and **Print list** prints only one page (Emir).
- **13:** guests and signed-in customers chat from any page and send files (#94); the agent has a live queue, claiming, replies and closing (#92, #95). Still open:
  - the agent sees signed-in customers as guests, because the page reads the wrong fields of the context answer, and the orders, bag and wish list are not listed (Can). The API sends all of them (#100);
  - the agent cannot open or send files (Can). The chat history now has the file addresses (#100);
  - signed-in customers cannot open files in the widget, because the request has no sign-in token (Yavuz);
  - the end-to-end test with a guest, a customer and an agent (Can).
- **16:** the returns screen shows the price paid per card (#100). Still open: when one sales manager's email fails, the others are not notified (#56, Kerem).
- **17:** passwords use bcrypt, card numbers are kept only as the last four digits and an HMAC, and customer tax IDs, home addresses, delivery addresses of orders, invoice PDFs and chat files are encrypted at rest (AES-256-GCM, `DATA_ENCRYPTION_KEY`). Checked on the dev database on 23 December: no plain tax ID or address is left. Orders from before the delivery address was encrypted (27 December) need `npm run db:encrypt -- --apply` once (Ahmet).
- **18:** the last-card race (`npm run test:concurrency`) and a load test with customers, product manager and sales manager at once (`npm run test:load`) pass on PostgreSQL; results are in `backend/README.md`.

The Final Demo run-through is in [FINAL_DEMO.md](FINAL_DEMO.md).

If the team uses Django, the admin interface must be custom. Using Django's built-in admin may earn no points for that feature.

## Schedule

Scrum meetings take place in the Friday lab (16:40–19:30, online). A new release is expected every two weeks.

| Week | Event |
| --- | --- |
| 4 | Sprint 1 Planning, Sprint 1 starts |
| 5 | Sprint 2 Planning |
| 6 | Sprint 1 Review & Retrospective, Sprint 2 starts |
| 7 | Sprint 3 Planning |
| 8 | Sprint 2 Review & Retrospective, Sprint 3 starts |
| 9 | Sprint 4 Planning |
| 10 | Sprint 3 Review & Retrospective, Sprint 4 starts |
| 11 | **Progress Demo** |
| 12 | Sprint 5 Planning |
| 13 | Sprint 4 Review & Retrospective, Sprint 5 starts |
| 14 | Sprint 5 Review & Retrospective |
| TBA | **Final Demo** |

Attendance at lab and Scrum meetings is compulsory.

## Grading

The project is 40% of the course grade, and a project score of at least 50 is required to pass. The Progress Demo counts for 40% of the project and the Final Demo for 60%. Grades are individual.

Each demo is graded as follows:

| Part | Share |
| --- | --- |
| Demo presentation (feature weights above) | 50% |
| Scrum meeting attendance and participation (0–2 per meeting) | 30% |
| Development activity | 20% |

Development activity is graded per demo:

| Minimum per demo | Share of development activity |
| --- | --- |
| 5 commits per member | 20% |
| 25 new unit test cases | 20% |
| 5 new bug reports | 20% |
| 30 sprint backlog items | 40% |

Quality and steady timing matter: padding the numbers or doing the work the night before a demo lowers the grade.
