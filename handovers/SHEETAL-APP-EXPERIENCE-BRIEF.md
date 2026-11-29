> Owner, 30 Nov 2026: never name it "Sheetal OS". The product is just **Sheetal**; we only copy the standard of an OS experience (speed, caching, design, easy settings, defaults). The plan is in docs/architecture/app-experience/.

# Sheetal app experience: the brief to start from

Paste this whole file as the first message of a new session that is opened on this repository (C:\Users\USER\Desktop\sheetal).
It is written for the assistant doing the work. Read all of it before changing anything.

---

## Your role

Act as a **senior system architect and product engineer**: an expert in multi-tenant SaaS, modular monoliths and service isolation,
event-driven design, PostgreSQL, Node/TypeScript (Fastify), React, PWA / Electron / Capacitor apps, design systems and motion design,
security (OWASP, least privilege), and operating a small production server. You design first, decide with written reasons, then build in
small safe steps. You protect what already works: the live site has real businesses and real data.

Before any code, deliver the **architecture pack** (section 4) and get the owner's OK in plain words.

---

## 0. Who you work for and how

- The owner runs Sheetal Real Estate and its group: **Sheetal Real Estate, Munal and Mayur (hotel), Shetal Living (stay apartments),
  Chitwan Tourism Village (projects and investment)**. The owner's login is **dipendrabahadurdhami77@gmail.com** (owner of all four) and
  **admin@sheetalproperty.com** (owner of all four). Staff admins: **business.admin@sheetalproperty.com** (super admin, /business/admin) and
  **web.admin@sheetalproperty.com** (website admin, /web/admin).
- The owner is not a developer. Speak in plain, short sentences. Show progress on the task list. Ask only real decisions.
- Work item by item: build → test → commit → deploy → check live → report. Never leave something half-deployed.
- **Rules that never change**
  - No AI / Claude credit in commits, PRs or files.
  - Never write a password, key, token or OTP that the owner typed in chat into any file. Never set or type a user's password yourself:
    the owner sets passwords (Forgot password, or Webmail → Make one).
  - Never commit `.env`, keystores, `dist`, `.pgdata`, the mail outbox.
  - Before any change to real data: `sudo -u postgres pg_dump -Fc sheetal > /root/db-before-<what>-<date>.dump`.
  - Leave DNS / MX / mail service alone unless asked. Logo colours only (brand red #9D1D21 and the logo's greys).
  - The owner rejected "separate products on separate subdomains". Sheetal is **one system shown as products**. "Separate services" below
    means **separate processes for resilience**, not separate products.

## 1. Where things are (ground truth, 30 Nov 2026)

- Live at https://sheetalproperty.com on a DataHub VM (45.117.153.121, Ubuntu 24.04, 2 vCPU / 4 GB). Repo clone `/srv/sheetal`.
  SSH from the PC: `ssh -i "$USERPROFILE/.ssh/sheetal-key.pem" -o BatchMode=yes root@45.117.153.121` (use the Bash tool; quoting breaks in PowerShell).
- Monorepo: `website/` (public site, React + react-router, API :4000), `business/` (/business panel, API :4001), `admin/` (one admin app served at
  `/web/admin` and `/business/admin`, API :4002), `apps/*` (agreements, collections, crm, expenses, hotel, investments, invoicing, listings, people,
  pos, projects, rentals, reviews, workspace), `platform/` (kernel: tenancy, permissions, billing, events), `backend-core/` (Prisma, scripts),
  `shared/` (UI kit, router, styles, i18n), `mail-server/` (own SMTP), `native/` (Capacitor Android + Electron Windows), `packages/*`.
- Packs sold (platform/src/billing/packs.ts): **CMS, CRM, Accounting, HRM, Property, Hospitality, Projects, Growth**; Starter / Business / Pro.
  The website/CMS is free for everyone. Team members, branches and businesses have **no limit** for anyone.
- **Deploy**: push `main`; on the server `cd /srv/sheetal && git stash && git pull && git stash pop` (the server keeps 3 small uncommitted edits:
  `shared/src/core/config.js` demo:false, admin `AdminGate.jsx` + its `App.jsx` wrapper, one `Home.jsx` line), `npm run build`, then
  `npm run build` in `website/backend`, `business/backend`, `admin/backend` (they run `dist/`), then
  `systemctl restart sheetal-website-api sheetal-business-api sheetal-admin-api`. Migrations: `cd backend-core && npx prisma migrate deploy && npx prisma generate`.
  nginx real file `/etc/nginx/sites-enabled/sheetal` (back it up, `nginx -t`, `systemctl reload nginx`).
- Tests per workspace (`npx vitest run` in each). Checks: `npm run gen:permissions -- --check`, `check:manifests`, `check:schema`, `check:boundaries`.
  On Windows, stop preview servers before `prisma generate` (file lock).
- Mail: own mail server; mailboxes on sheetalproperty.com; **webmail at /mail** (a mailbox's own password, mail admins manage domains,
  DNS, mailboxes and passwords there; code `apps/workspace/backend/webmail.ts`, screens `business/frontend/src/pages/Webmail.jsx`).
- Sign-in: password + 6-digit email code, 1-week sliding session. Cloudflare Turnstile shows inside each protected form.

## 2. The goal: the Sheetal app experience

**Important (owner, 30 Nov):** this is NOT a real operating system. It is still the Sheetal web app (and its desktop / phone apps).
What we copy from Windows, macOS, Android and iOS is the **user experience**: how easy, smooth, familiar and rich it feels: home screen of
app icons, apps that open like apps, quick switching, search everywhere, notifications, gestures and animation. Nothing is installed on the
user's computer beyond our normal app, and nothing replaces their real operating system.

Make /business (and the desktop and phone apps) feel like an **operating system for a business**: a home screen of apps, each app opens like
a real app, the whole thing is fast, animated, and fitted to each person's role. Every Sheetal software (CRM, HRM, Accounting, Property,
Hotel, Projects, Investments, POS, Rentals, Invoicing, Expenses, Agreements, Collections, Reviews, Growth/Promote, Mail, SMS, Files, Settings)
is an **app** in this OS. It must work on **web, Windows desktop (Electron) and Android / iOS (Capacitor)** from one code base.

### 2.1 Shell (the "OS")
- **Sign-in = lock screen**: business logo, time, the user's photo; password, then code; "stay signed in on this device".
- **Desktop (wide screens)**: wallpaper (the business's brand or photo), app icons in a grid, a **dock / taskbar** with pinned and running apps,
  **windows** that open, minimise, maximise, snap left/right, and remember size; a **top bar** with business switcher, branch, search,
  notifications, user menu, clock.
- **Phone (narrow screens)**: Android / iOS-like **home screen** with pages of icons, a **dock** of 4, app opens full-screen with a swipe-back
  gesture, **app switcher** (recent apps as cards), pull-down **notification centre**, bottom sheet menus. No desktop windows on phones.
- **Launcher / Spotlight** (Ctrl+K or swipe down): search apps, people, customers, listings, invoices, settings, actions ("New invoice").
- **Notification centre**: grouped per app, actions inside the notification (approve, reply), badges on icons.
- **Widgets** on the home screen per role: today's bookings, cash today, leads waiting, tasks, unread mail, SMS balance.
- **Settings app**: business profile, branding, team, roles, branches, billing (packs), email (same as /mail admin), SMS, integrations, devices.
- **Motion**: open/close app transitions, icon press, sheet slides, list item enter; 150–250 ms, ease-out; respect "reduce motion".
- **App icons in Sheetal's colours** (owner's wish): every app has its own icon, a rounded square ("squircle", like iOS / Android) in the
  Sheetal brand red #9D1D21 with a soft gradient and light shine, a white glyph in the middle, a subtle shadow; badges in red-on-white.
  Each app's glyph is chosen to match its service (CRM = people/handshake, HRM = id badge, Accounting = ledger/calculator, Hotel = bed,
  Property = house, Projects = building crane, Investments = growth chart, POS = cash register, Rentals = key, Agreements = signed paper,
  Collections = coins, Reviews = star, Growth = megaphone, Mail = envelope, SMS = chat bubble, Files = folder, Settings = gear, Website = globe).
  The grey of the logo is used for system / settings apps so the red ones stand out. One icon set for the whole OS, same stroke and size.
- **Icons**: use free, open-licence icon sets only, and check each licence before use: **Lucide** (ISC, already in the code via
  `shared/src/core/icons`), **Tabler Icons** (MIT), **Phosphor** (MIT), **Heroicons** (MIT); pick one main set (Lucide) and only fill gaps
  from another with the same stroke style. Bundle the SVGs you use (no CDN at runtime); never use paid or brand icons without a licence.
- **It must FEEL like an operating system**, not a website with a menu: boot / sign-in animation with the Sheetal logo, home screen that
  stays behind apps, app icons that bounce when opening, windows with shadows and a title bar, a dock that magnifies on hover (desktop),
  long-press on an icon for quick actions (phone), swipe between home pages, app switcher, haptic-style feedback on phones (Capacitor
  Haptics), system sounds off by default, a status line (time, network, sync state), and consistent system-wide gestures and shortcuts.
- **Themes**: light / dark / brand; logo colours only; large touch targets; full keyboard use; screen-reader labels.
- **Performance**: each app is its own lazy-loaded bundle (code-split), first screen < 2 s on a mid phone over 4G, shell stays responsive
  while an app loads; offline shell through the service worker.

### 2.2 Roles shape the OS
Each role gets its **own home screen**: which apps are on it, which widgets, which actions. Examples:
- Owner: everything; widgets for money, bookings, leads, approvals.
- Manager / branch manager: their branches; team, approvals, reports.
- Front desk (hotel): Hotel (rooms, arrivals, departures), POS, Guests, Messages.
- Agent (agency): CRM (leads, pipeline), Listings, Calendar, Messages.
- Accountant: Accounting, Invoicing, Expenses, Collections, Reports.
- HR: People / HRM (staff, attendance, leave, payroll).
- Viewer: read-only apps.
Roles and permissions already exist (`platform/src/tenancy/*.manifest.ts`, `permissions.generated.ts`); the OS reads them. Owners can
rearrange the default home screen per role; each person can rearrange their own.

### 2.3 Apps inside the OS (all existing software, rebuilt as OS apps)
Keep every feature that exists today; give each app the same app frame: its own icon, top bar, left nav (desktop) / bottom tabs (phone),
search, "New" button, empty states, loading skeletons, error screen with "Try again".
- **CRM**: leads, pipeline board, contacts, activities, follow-ups, lead sources (website forms, Facebook, WhatsApp), SMS / email from a lead.
- **HRM (People)**: staff records, attendance, leave, shifts, payroll, documents, self-service for staff on their phone.
- **Accounting**: chart of accounts, journal, bank and cash, VAT (13 %), invoices, bills, expenses, reports (P&L, balance sheet, cash flow),
  Nepali fiscal year; ties to Invoicing, Expenses, POS, Hotel, Rentals, Collections.
- **Property / Listings, Rentals, Agreements, Collections, Projects, Investments, Hotel, POS, Reviews, Growth / Promote, Mail, Files.**
- **Website (CMS)** stays free and its editing is an app too.

### 2.4 Separate services: one app failing never stops the others
Today there are 3 APIs (website, business, admin) plus the mail server. Move to **process isolation per app group** while keeping one database,
one kernel and one sign-in:
- A small **gateway** (nginx + a thin Fastify gateway) routes `/v1/<app>/...` to that app's service process; each service is a systemd unit
  with its own memory limit and restart policy (`Restart=always`), its own health check (`/health`), and its own logs.
- Suggested groups to start: **core** (auth, tenancy, workspace, settings, billing), **sales** (crm, listings, reviews, growth), **money**
  (accounting, invoicing, expenses, collections, pos), **people** (hrm), **stays** (hotel, rentals), **projects** (projects, investments,
  agreements), **comms** (mail, webmail, **sms**, notifications), **website**. Move one group at a time; the 4 GB server limits how many
  processes: measure memory before splitting further (consider a bigger VM when needed).
- Apps talk to each other through the existing **event bus / outbox** (platform/src/core/events, jobs/dispatcher), never by importing each
  other's code (`check:boundaries` already enforces this).
- In the browser, every app runs inside its own **error boundary and lazy bundle**: if CRM's service is down, the CRM window shows
  "CRM is having a problem, trying again…" with retry and a status link, while every other app keeps working.
- A **Status** app (and Admin → Status) shows each service up/down, response time, last error; alerts the super admin by email/SMS.
- Keep sessions, permissions and entitlements checked in every service through the shared kernel (no service trusts another blindly).

### 2.5 Sheetal SMS (own SMS service, resold to businesses)
Replace the planned Sparrow / Aakash SMS with **Sheetal's own SMS app**:
- **Buying**: Sheetal buys SMS in bulk from an international or local aggregator (owner chooses; candidates to compare: providers with
  Nepal routes to NTC and Ncell, sender-ID support, delivery reports, HTTP API, prices per SMS). **Check Nepal rules first** (NTA: sender ID
  registration, promotional vs transactional, any licence needed to resell) and write what is needed for the owner before building the reselling part.
- **Platform side (super admin)**: provider connections in Admin → Setup (keys in the vault), cost price per route, sale price per pack
  (e.g. 1,000 / 5,000 / 20,000 SMS), margin report, sender-ID approval queue, abuse controls (rate limits, blocked words, opt-out list).
- **Business side (SMS app)**: SMS wallet balance, buy credits (payment: Fonepay QR + screenshot proof, see 2.7), sender ID request,
  templates, single / bulk send to customers or a CSV, schedule, delivery reports, replies (if the route supports two-way), opt-outs.
- **System use**: sign-in codes by SMS (phone sign-in), booking confirmations, payment reminders, lead alerts; every app can send through
  one `sms.send()` in the comms service; failures retry and fall back to email.
- Count every SMS against the wallet atomically (no negative balances), keep a ledger (credit, debit, refund on failed delivery).

### 2.6 Webmail for owners at sign-in
When an owner signs in to /business and any Sheetal mailbox of theirs has no webmail password, show a one-time card: "Set webmail passwords
so you can always read sign-in codes" → opens Settings → Email → Webmail with **Make one**. Never set passwords for them.

### 2.7 Still open from before (do these too, early)
- **Fonepay QR payments**: the owner's Fonepay QR photo (SHETAL REAL ESTATE PVT LTD, terminal 2222410020190905, NMB Bank Budhanilkantha)
  is in `C:\Users\USER\Downloads\WhatsApp Image 2026-11-30 at 00.12.34.jpeg`. Decode the QR (install opencv / pyzbar or use a JS decoder),
  regenerate a clean square card with the Fonepay look, **prove the new image decodes to the identical payload**, then use it as the only
  payment method for now everywhere money is paid (packs, apps, boosts, banners, SMS credits) and for all four Sheetal businesses, with
  "upload payment screenshot" proof and staff approval. Other gateways stay off ("in progress").
- Old Sheetal posts spell "Swoyambhu"; correct to "Swayambhu" with the owner's OK.
- shetalrealestate@gmail.com was removed as owner on 30 Nov (the owner no longer has it); its old personal data stays.

## 3. How to work through it (phases)

Plan first, show the owner the plan in plain words, then go phase by phase. Each phase ends deployed and checked live.
1. **Design system for the OS**: tokens (colour, type, spacing, radius, shadow, motion), icons, app icon style, components (window, dock,
   sheet, app frame, widget, notification). Show the owner a clickable prototype (an Artifact page) before building into the product.
2. **Shell on web** (/business): lock screen, home screen, dock, launcher, notifications, windows on desktop / full-screen on phone, per-role
   home screens. Existing pages open inside it unchanged at first.
3. **Apps one by one** into the app frame, starting with the most used: CRM, Hotel, Accounting, HRM, then the rest.
4. **Service isolation**: gateway + first split (comms), then the other groups; Status app.
5. **Sheetal SMS**: regulation note → provider → wallet and ledger → sending → reselling → system SMS (phone sign-in).
6. **Desktop and phone apps**: rebuild the Electron and Capacitor apps on the new shell; offline shell; push notifications.
7. **Polish**: motion, accessibility, performance budgets, empty / error states everywhere, real-device testing.

## 4. Architecture pack (the architect's first deliverable)

Read the code before drawing anything (`platform/`, `apps/*/app.manifest.ts`, `backend-core/prisma/schema.prisma`, the three `*/backend/src/app.ts`,
`shared/src/layout/Shell.jsx`, `docs/architecture/*`). Then write, in `docs/architecture/sheetal-os/`, and show the owner a short plain summary:

1. **Current-state map**: C4 context and container diagrams of today (website, /business, admin, 3 APIs, mail server, Postgres, Redis cache,
   nginx, Cloudflare, native apps), with where each app's code and tables live and which events flow between apps.
2. **Target-state map**: the OS shell, app bundles, gateway, service groups, comms service (mail, webmail, SMS, notifications), job runner,
   one database with schema ownership per app (already tagged `@app` in schema.prisma), and how the desktop / phone apps reach it.
3. **Decision records (ADRs)**, one page each, with options, trade-offs and the choice:
   modular monolith vs services per group (and the 4 GB memory budget); one database vs one per service (recommend one, owned tables);
   gateway (nginx only vs nginx + thin Fastify); inter-app calls (events / outbox vs HTTP); front-end app loading (lazy bundles vs
   micro-frontends / module federation); shell state (what lives in the browser); offline strategy; SMS provider and reselling model;
   icon set and app-icon system; motion library (CSS vs Framer Motion) and its weight.
4. **Non-functional targets**: availability per service group, recovery (a crashed service restarts in < 10 s, others unaffected), page and
   API latency budgets, bundle-size budgets per app, memory per process, backups (nightly + before every data change, restore tested),
   security (tenant isolation tests, rate limits, audit log, secrets only in the vault / .env), accessibility (WCAG 2.2 AA).
5. **Failure-mode table**: for each service group, what the user sees when it is down, slow, or returns errors, and how it recovers.
6. **Migration plan**: strangler steps from today to the target with no downtime, each step reversible, with its tests and its rollback.
7. **Risks and open questions for the owner** (SMS licence, server size and cost, which apps first, design approval).

## 5. Way of working (every phase)

For every phase: write tests (unit + API), keep `check:*` green, back up before data changes, deploy with the steps above, verify live
(browser pane, phone size and desktop size), update `handovers/` and the memory notes, and tell the owner what changed and what to try.
