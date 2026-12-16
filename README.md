# T&C Imported Goods — Product landing page + admin backend

A responsive product storefront with customer order-enquiry booking and a protected admin dashboard. This is an enquiry/booking workflow, not a payment checkout.

## Features
- Public landing page with product catalogue, product detail summaries and responsive layout.
- Order enquiry modal collects customer name, email, phone, quantity, location and notes.
- Orders are stored in SQLite and appear in the admin dashboard.
- Admin login, product create/edit/delete, visibility controls and order status updates.
- Password hashing, signed expiring admin sessions, basic security headers and API rate limits.

## Run locally
1. Install Node.js 20 or newer.
2. Copy `.env.example` to `.env`.
3. Set `JWT_SECRET` to a long random secret (at least 32 characters), and set a strong `ADMIN_PASSWORD` (at least 12 characters).
4. Install dependencies: `npm install`
5. Start: `npm start`
6. Open `http://localhost:3000`. Admin: `http://localhost:3000/admin`.

The first run creates `store.db` and the admin account using `ADMIN_EMAIL` and `ADMIN_PASSWORD`. The example products are inserted only when the catalogue is empty. Change `STORE_NAME`, `STORE_TAGLINE`, and `CURRENCY` in `.env` to suit your brand. Prices are shown in the configured currency; the starter defaults to NGN.

## Deploy notes
Deploy as a Node.js web service on a host that supports persistent disk storage. Set the environment variables from `.env.example` in the host dashboard. Mount persistent storage for `store.db` (or update the database path for your host). Use HTTPS. Back up the SQLite database regularly. For a multi-admin or high-volume production store, consider managed PostgreSQL, object storage for product images, audit logs, and transactional email notifications.

## Important
- Replace the sample brand copy and demo products before launch.
- Product image fields currently accept image URLs; upload storage is not included.
- The booking form intentionally does not take payments. Staff contact customers to confirm availability, pricing and fulfilment.
- This starter does not automatically email admins; new enquiries are available immediately in the dashboard.


## Storefront customisation
The storefront copy is written for home appliances and kitchen utensils. The main navigation stays at the top while visitors scroll. Update products, prices, descriptions and product image URLs from the admin dashboard.


## Preview deployment (GitHub + Render)

This project is a Node.js/Express application. GitHub stores the source code; deploy it as a Render **Web Service** (not GitHub Pages).

- Build command: `npm install`
- Start command: `npm start`
- Set `ADMIN_EMAIL`, `ADMIN_PASSWORD` (at least 12 characters), `JWT_SECRET` (random string at least 32 characters), `STORE_NAME`, and `CURRENCY` in the host's environment settings. Never commit `.env` or `store.db`.
- This starter currently uses a local SQLite database (`store.db`). Free ephemeral hosting can lose that database on redeploy/restart. For a real client launch, move the database to persistent storage or a managed database before collecting live orders.
# tc-imported-goods.
