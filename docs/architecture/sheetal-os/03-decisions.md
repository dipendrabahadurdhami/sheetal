# 3. Decision records

Each record: the question, the options, the trade-offs, the choice. Status of all: **proposed**, waiting for the owner's OK.

---

## ADR-01. Modular monolith or services per group

**Options.** (a) Keep one business API. (b) One process per app (14+). (c) One process per **group** of apps, same code base.

| | (a) one API | (b) per app | (c) per group |
|---|---|---|---|
| One app crashing stops others | yes | no | only its group |
| Memory on a 4 GB VM | ~170 MB | 14 × ~130 MB ≈ 1.8 GB, too much | 7 × ~140 MB ≈ 1 GB, fits |
| Deploy / ops work | low | high | medium |

**Choice: (c).** Groups: core, sales, money, people, stays, projects, comms (+ website and admin APIs as today). Same program,
started with `SHEETAL_APPS=...`, so moving an app between groups is a config change, not a code change.

---

## ADR-02. One database or one per service

**Options.** (a) One PostgreSQL database, tables owned per app. (b) A database (or schema) per service.

(b) gives hard walls but needs copies of shared data (businesses, users, branches), distributed transactions and more memory.
(a) keeps one backup, one restore, simple joins for reports, and ownership is already tagged (`/// @app`) and checked.

**Choice: (a)**, plus a rule enforced by a new check: an app writes only its own tables; reads of others only if declared.
Connection pools are capped per process (5 each) so 10 processes stay under PostgreSQL's 100 connections.

---

## ADR-03. Gateway: nginx only, or nginx + thin Fastify

**nginx only:** fastest, no new process; but "CRM is down" comes back as a bare 502 and routing rules live in a server file.
**nginx + thin gateway:** one small Node process (~80 MB) routes `/v1/<app>/` from the generated app registry, applies a timeout
per group, and answers `503 { code: "app_unavailable", app: "crm", retryAfter }` that the shell understands.

**Choice: nginx + thin gateway**, with nginx keeping TLS, static files, rate limits and the upload size limit. If the gateway
itself fails, nginx falls back to the core group directly (an `error_page` route), so sign-in keeps working.

---

## ADR-04. Calls between apps: events (outbox) or HTTP

HTTP between services couples their uptime: if money is down, a hotel checkout that calls it fails. Events written in the same
transaction never get lost and are delivered when the other side comes back.

**Choice: events through the existing outbox** for all writes across apps; declared read-only table reads for queries. No
service-to-service HTTP. The dispatcher moves into its own job-runner process.

---

## ADR-05. Front-end app loading: lazy bundles or micro-frontends

**Module federation / micro-frontends:** each app built and deployed apart; heavy tooling, version clashes of React, slow first load.
**Lazy bundles (Vite code splitting):** `React.lazy(() => import("apps/crm/frontend"))`, one build, one React, each app its own file.

**Choice: lazy bundles** inside one build, each app wrapped in its own error boundary + "service down" screen. Same isolation the
user sees, a fraction of the complexity. Budget per app bundle: ≤ 200 KB gzipped; shell ≤ 150 KB gzipped.

---

## ADR-06. Shell state: what lives in the browser

| State | Where |
|---|---|
| Session token | httpOnly cookie as today (never in localStorage) |
| Open windows, size, position, recent apps, theme | IndexedDB, per user per device; safe to lose |
| Home-screen layout | server (`HomeLayout`: business + role default, user override), cached in IndexedDB |
| App data | server only; in-memory cache per app (no offline copy in phase 1) |

**Choice:** as in the table. Nothing private is stored in the browser except what is already there.

---

## ADR-07. Offline

**Options.** (a) No offline. (b) Offline shell only. (c) Full offline with sync.

(c) needs conflict handling for money, stock and bookings: risky. (b) means the app opens instantly and says "You are offline"
clearly, and reads what was last opened.

**Choice: (b)** now; (c) later only for POS sales (queued and sent when back online), as its own decision.

---

## ADR-08. SMS provider and reselling model

**Options.** (a) Local aggregator with NTC + Ncell routes (e.g. Sparrow SMS, Aakash SMS) — known sender-ID process, NPR billing.
(b) International aggregator (e.g. Twilio, Infobip, Vonage) — good APIs, higher price per SMS to Nepal, sender ID often replaced.
(c) Become a licensed bulk-SMS provider — needs NTA approval, out of reach now.

**Choice (proposed):** start with **one local aggregator** as Sheetal's upstream, behind a provider interface so a second one can be
added for failover. Sheetal buys in bulk and sells credits to businesses through a **wallet + ledger** (credit, debit, refund on
failed delivery, never negative). **Before building the reselling part**, write the regulation note (NTA rules on sender IDs,
promotional vs transactional, whether reselling credits needs a licence) and get the owner's decision. Sending for Sheetal's own
system messages (sign-in codes, booking confirmations) can start first.

---

## ADR-09. Icon set and app-icon system

**Choice:** **Lucide** (ISC licence, already in `shared/src/core/icons.jsx`) as the only glyph set; gaps filled from **Tabler**
(MIT, same 2 px stroke) only if Lucide has nothing. SVGs are bundled, no CDN. App icon = one `AppIcon` component: rounded square
(squircle path), brand red #9D1D21 gradient with a soft top shine and subtle shadow, white glyph at 55 % size; system apps
(Settings, Files, Status) use the logo grey so the red ones stand out. Badge = white pill with red number.

Glyphs: CRM `handshake`, HRM `id-card`, Accounting `calculator`, Hotel `bed-double`, Property `house`, Projects `construction`,
Investments `trending-up`, POS `receipt` (cash-register from Tabler if wanted), Rentals `key-round`, Agreements `file-signature`,
Collections `coins`, Reviews `star`, Growth `megaphone`, Mail `mail`, SMS `message-square`, Files `folder`, Settings `settings`,
Website `globe`, Invoicing `file-text`, Expenses `wallet`, Status `activity`.

---

## ADR-10. Motion: CSS or Framer Motion

**Framer Motion:** easy gestures and layout animation, ~35–45 KB gzipped. **CSS + Web Animations API + a small gesture helper:**
0–5 KB, fast on mid phones, a bit more code for drag gestures (swipe back, swipe between home pages, pull-down).

**Choice: CSS transitions + Web Animations API**, with tokens `--motion-fast 150ms`, `--motion-base 200ms`, `--motion-slow 250ms`,
ease-out; one ~3 KB pointer-gesture helper of our own. All motion turned off under `prefers-reduced-motion` and a Settings switch.
If a gesture proves too hard, revisit with Framer Motion's smaller `m` + `LazyMotion` build for that one component.
