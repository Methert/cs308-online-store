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

### Open items (15 December 2026)

Ticked rows have their pages, API and database rules on `dev`; 17 and 18 are ticked with the pull request from `ahmet/database/feature/sprint-5-db`. The rest:

- **6:** judged at the demo. Mobile layout and the last UI polish are in the Sprint 5 Review backlog (Yavuz).
- **13:** the chat itself works for guests and signed-in customers (widget on every page, queue, claiming, customer context and file upload in the API, files checked by their bytes, 25 MB, private storage with database rules). Missing in the site: sending and opening files in the widget (Can) and the support agent page with the queue, claiming and the customer's orders (Emir).
- **4:** invoice emails are sent through SMTP (tested with Mailtrap on 10 December); an email that fails is not retried yet (Kerem).
- **14:** customers can see and download their invoices through `GET /api/invoices/mine`; the button in My orders is not there yet (Yavuz).
- **17:** passwords use bcrypt, card numbers are kept only as the last four digits and an HMAC, and customer tax IDs, home addresses and invoice PDFs are encrypted at rest (AES-256-GCM, `DATA_ENCRYPTION_KEY`). Every team member needs the same key in `backend/.env`, and `npm run db:encrypt -- --apply` must run once on the dev database.
- **18:** the last-card race (`npm run test:concurrency`) and a load test with customers, product manager and sales manager at once (`npm run test:load`) pass on PostgreSQL. The load test found a deadlock between parallel orders, now fixed; results are in `backend/README.md`.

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
