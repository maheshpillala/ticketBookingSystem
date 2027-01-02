# Showtime · Online ticket booking

[Try the live cinema demo](https://showtime-mahesh.netlify.app)

Showtime is a responsive React cinema app. Browse five fictional movies in Mumbai, Hyderabad or Bengaluru, filter by language, save a watchlist and choose a show. All times use Indian Standard Time. Prices are in rupees.

## Two-minute walkthrough

1. Choose **Book tickets**, a date and a showtime. No account is required.
2. Pick regular, premium or VIP seats and select **Continue**. The server holds up to ten seats for five minutes or until the show starts.
3. Open the same show in a private window to see the unavailable seats. The hosted seat map refreshes every eight seconds. A competing request is checked on the server even between refreshes.
4. Click **Confirm booking** to simulate payment. Open **My tickets** to see the reservation, cancel it or resume a pending checkout.
5. To try an account, sign up with synthetic test details before booking. Guest access lasts for the current session. Signing out discards the local session and a guest cannot sign back in. A watchlist stays in the current browser.

No tickets are valid for admission. No real payments, refunds or email delivery take place. Never enter card or banking details. Use test identities and unique throwaway passwords only.

## Architecture

The [React client](client/src/main.jsx) uses same-origin HTTP endpoints in both environments. The [film catalog, selection checks and booking transitions](server/src/domain/cinema.js) are shared. Each environment has its own data.

| | Hosted demo | Docker stack |
|---|---|---|
| HTTP service | [Netlify Function](netlify/functions/api.mjs) and [demo API](server/demo/api.js) | [Express API](server/src/app.js) behind NGINX |
| Accounts | scrypt hashes and random 12-hour sessions | bcrypt and JWT |
| Seat contention | Netlify Blobs strong reads and conditional writes with ETags | Redis locks, versioned PostgreSQL updates and transactions |
| Updates | Polling while the seat map is visible | Socket.IO with Redis adapter and a polling fallback |
| Expiry | Checked on each ledger read and write | BullMQ worker sweeps expired bookings every minute |
| Scope | Customer booking demo | Customer API, administration, reports and simulated notification jobs |

The site uses a single reservation document for atomic multi-seat writes at demo traffic levels. Records more than seven days past showtime are dropped on the next write. The site store persists between deploys. Demo accounts and session records persist until removed, even after access expires. Use a transactional database and an explicit retention policy for a public commercial service. The production URL is a manual CLI deployment.

## Local development with Node.js 24

Run the following in the repository root to serve the lightweight API with ephemeral in-memory storage.

```sh
npm ci
npm ci --prefix client
npm run dev
```

In another terminal run `npm run dev --prefix client` and open the Vite URL. Restarting the memory server clears all test data. Sign out and create a new session after a restart.

## Full local stack

1. Install Docker Compose. Run `npm ci && npm run build` to generate the SPA in `client/dist`.
2. For a fresh checkout, copy `server/.env.example` to `server/.env`. Choose different random URL-safe values for `DB_PASSWORD`, `JWT_SECRET` and `JWT_REFRESH_SECRET`. Do not commit them. Compose uses the database password to build its connection string.
3. Start the seven containers, populate the cinema schedule and verify health.

```sh
docker compose --env-file server/.env up -d --build --wait
docker compose --env-file server/.env exec -T express-app-1 npm run seed
curl http://localhost/health/ready
```

Visit [localhost](http://localhost). Rerun the seed command to extend the next three days of shows. It preserves bookings and does not create any default admin credentials. Use a fresh Compose project for an isolated demo. Stop the stack with `docker compose --env-file server/.env down`. The application uses ports 80, 5432 and 6379. Run `npm run build` again after editing the client.

## Tests and deployment

```sh
npm test
BOOKING_TEST_URL=http://localhost npm test
```

The first command uses isolated memory. The second exercises a seeded test API and creates synthetic accounts and a cancelled reservation. It skips the in-memory clock manipulation. Tests cover competing users, duplicate seats, retrying a payment, account separation, cancellation, expiry and schedule rollover.

To publish with the Netlify CLI, link the intended project, run `npm ci && npm run build`, then `netlify deploy --no-build` for a preview. Verify it before running `netlify deploy --prod --no-build`. [netlify.toml](netlify.toml) defines the static output, function directory and response headers. Netlify supplies site storage access to the function. No database password belongs in the browser bundle.

The [original roadmap](docs/original-roadmap.md) and [design notes](docs/hld/README.md) describe earlier plans and design exercises. See the [current Docker services](docker-compose.yml) and [PostgreSQL booking implementation](server/src/services/bookingService.js) for the implemented architecture.
