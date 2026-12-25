# Restaurant QR Ordering System

**A QR code menu, table ordering, kitchen display and cashier billing app for one restaurant or café.** Guests scan the code on their table and order from their phone. Waiters, kitchen, drinks station and cashier see every change live. It is a progressive web app (PWA) built with React, TypeScript and Firebase, so there is nothing to download from an app store.

![Restaurant floor view with table status, open totals, bill requests and guest calls](docs/hall.webp)

[Features](#features) · [Screenshots](#screenshots) · [Quick start](#quick-start) · [Deploy](#deploy-to-firebase) · [How it works](#how-it-works) · [FAQ](#faq)

## Features

**Guests**
- Digital menu with photos, options, allergens and search, in English and Turkish
- Order from the table QR code or walk in and enter a table name, with no account to create
- Several phones on one table share one running bill
- Call a waiter, ask for water or napkins, or request the bill

**Waiters and hosts**
- Live floor plan by section: guests, time seated, open total and what needs attention
- Seat a party, let walk-ins in, take orders, move a table or change its waiter

**Kitchen and drinks**
- Kitchen display system (KDS) with a separate ticket list for each station
- Ticket timers that turn amber after 10 minutes and red after 20
- Mark a dish sold out and it stops being orderable at once

**Cashier and admin**
- One itemized bill per table, frozen before payment so it cannot change at the register
- Closed bills by day, register corrections, and a daily report
- Manage the menu, tables, printable QR codes, staff roles and stations

## Screenshots

| Guest menu | Kitchen display |
| --- | --- |
| ![QR code digital menu with dish photos, categories and prices](docs/menu.webp) | ![Kitchen display system with order tickets and colour-coded timers](docs/kitchen.webp) |

| Cashier | On phones |
| --- | --- |
| ![Restaurant cashier screen with open tables and an itemized bill](docs/cashier.webp) | ![Mobile table ordering, dish details and waiter table list on phones](docs/phones.webp) |

## Quick start

You need Node 24 and Java 25 (the Firestore emulator runs on Java). You do not need a Firebase account to try it.

```bash
git clone https://github.com/Musawer-Najmi/restaurant-qr-ordering-system.git
cd restaurant-qr-ordering-system
npm run setup
npm run emulators     # keep this open
```

In a second terminal:

```bash
npm run seed          # fills the local emulators with a sample menu, tables and staff
npm run dev           # then open http://localhost:5173
```

- **Guest:** open `/` or `/t/g04`.
- **Staff:** open `/staff`. Sign in as `admin`, `host`, `lead`, `waiter`, `waiter2`, `kitchen`, `drinks`, `cashier` or `cashier2`, each followed by `@venue.test`, with the password `rehearsal-only`. These accounts exist only in your local emulators.
- **Walk-in:** enter a table on the guest page and tap "Start ordering", then tap "Let in" on the host or waiter screen.

Run the acceptance tests with `npm test`. It starts its own emulators. If emulators are already open, use `node --test tests/journey.test.mjs`. Both reset the sample data.

## Deploy to Firebase

1. Create a Firebase project on the Blaze plan, which Cloud Functions requires, and set a budget alert. Alerts do not cap charges.
2. Create Firestore in `europe-west1`. The location cannot be changed later. To use another region, change `firebase.json` and `REGION` in `functions/src/shared.ts` first.
3. In Authentication, enable **Anonymous** and **Email/Password**.
4. Add a web app, copy `.env.example` to `.env.production` and fill it in.
5. Run `npx firebase-tools@16 login`, `npx firebase-tools@16 use --add`, then `npm run deploy`.
6. Create the first admin. Add a user under Authentication, copy its UID, then add the Firestore document `venues/main/members/{UID}` with `name` (string), `active` (boolean, true), `roles` (array: `admin`) and `stations` (empty array).
7. Sign in at `/staff`. Add stations, then menu items and publish, then tables, then staff. Print the QR codes last, because they contain the site address.

**App Check:** register the web app with reCAPTCHA Enterprise, set `VITE_APP_CHECK_KEY`, deploy, and confirm verified traffic. Then put `ENFORCE_APP_CHECK=true` in `functions/.env`, deploy again, and enforce it for Firestore in the console.

## How it works

Browsers can read what their role or visit allows, but they cannot write to the database. Every change goes through one Cloud Function that checks the role, runs a Firestore transaction and records an audit event. Each command carries an ID, so a retry after a lost connection cannot create a second order.

| Path | Contents |
| --- | --- |
| `functions/src` | Every business change. One callable, `command`, runs each operation in a transaction |
| `functions/src/shared.ts` | Types, limits and price rules used by both server and browser |
| `firestore.rules` | Read access by role and visit. All browser writes are denied |
| `src/guest.tsx`, `src/order.tsx` | Guest app and the cart it shares with waiters |
| `src/staff` | Floor, station, cashier and admin screens |
| `tests` | Acceptance tests that run against the Firebase emulators |

**Tech stack:** React 19, TypeScript, Vite, Firebase Hosting, Firebase Authentication, Cloud Firestore, Cloud Functions, service worker PWA.

## FAQ

**Does it take payments?**
No. Guests pay at the cashier. The cashier takes the amount on the restaurant's own register and copies its reference into the app. The app does not issue fiscal receipts.

**Can I change the language or currency?**
The guest texts are in `src/i18n.ts`. Prices are in Turkish lira and the time zone is Europe/Istanbul. Both are set in code: see `src/lib.ts` and `functions/src/shared.ts`.

**Can guests install it?**
Yes. Installing from the menu gives the guest app, and installing from `/staff` gives the staff app.

**Does it work for several restaurants?**
Not in one deployment. Each venue needs its own Firebase project.

**How do I change the dish photos?**
Put files in `public/photos` and enter `/photos/name.webp` on the item in the admin screen. Give a replacement a new file name, because phones keep the old one. The included photos are AI-generated samples, and the dishes, prices and allergens are examples. Replace and check all of them before serving guests.

## License

[MIT](LICENSE)
