# 1. Current state (30 Nov 2026)

Measured on the live server and read from the code on `main` (0f09378).

## 1.1 Context (C4 level 1)

```mermaid
flowchart LR
  visitor([Visitor / customer]) -->|browse, enquire, book| SYS
  owner([Business owner and staff]) -->|run the business| SYS
  staff([Sheetal staff: super admin, website admin]) -->|run the platform| SYS
  SYS[Sheetal system<br/>sheetalproperty.com]
  SYS -->|DNS, Turnstile, proxy| CF[Cloudflare]
  SYS -->|mail in/out| MAILNET[Other mail servers]
  SYS -->|sign-in| GOOGLE[Google sign-in]
  SYS -->|leads, posts| META[Meta: Facebook, WhatsApp, Instagram]
  SYS -->|AI features| AI[AI providers]
```

## 1.2 Containers (C4 level 2)

One VM: DataHub, 2 vCPU, 3.9 GB RAM (2.9 GB free), 2 GB swap, Ubuntu 24.04.

```mermaid
flowchart TB
  subgraph Clients
    WEB[Browser: public site<br/>website/frontend]
    BIZ[Browser: /business<br/>business/frontend<br/>one 1.35 MB JS bundle]
    ADM[Browser: /web/admin, /business/admin<br/>admin/frontend]
    AND[Android apps (Capacitor)<br/>Business, Property]
    WIN[Windows app (Electron)<br/>loads the live site]
  end
  CF[Cloudflare] --> NG[nginx<br/>static files + /api proxy]
  Clients --> CF
  NG --> WAPI[website API :4000<br/>~150 MB]
  NG --> BAPI[business API :4001<br/>~170 MB<br/>all 14 apps + jobs + event dispatcher]
  NG --> AAPI[admin API :4002<br/>~150 MB]
  NG --> MAIL[mail server<br/>own SMTP, ~150 MB]
  WAPI & BAPI & AAPI --> PG[(PostgreSQL 16<br/>one database 'sheetal'<br/>114 models)]
  WAPI & BAPI & AAPI --> RD[(Redis cache)]
  MAIL --> PG
```

## 1.3 Where each app's code and tables live

All app backends are **libraries** (`apps/<id>/backend`) mounted into one of the three API processes. Every app's tables carry
`/// @app <id>` in `backend-core/prisma/schema.prisma`; `check:schema` enforces it.

| App | Code | Tables (count) | Runs inside |
|---|---|---|---|
| platform (kernel) | `platform/src` (auth, tenancy, billing, events, jobs, notify, approvals, settings, vault) | 41 | all three APIs |
| workspace (team, settings, mail, webmail, forms, growth) | `apps/workspace` | 27 | business API |
| hotel | `apps/hotel` | 9 | business API |
| rentals | `apps/rentals` | 7 | business API |
| pos (and stock) | `apps/pos` | 6 | business API |
| listings | `apps/listings` | 5 | business API (+ website reads) |
| invoicing | `apps/invoicing` | 4 | business API |
| people (HRM) | `apps/people` | 3 | business API |
| crm, expenses, agreements, projects, investments | `apps/<id>` | 2 each | business API |
| reviews, collections | `apps/<id>` | 1 each | business API |
| website / CMS, posting, promote, banners, public API | `website/backend/src/modules` | (platform + listings tables) | website API |
| super admin, pricing, payouts, email health | `admin/backend/src/modules` | (platform tables) | admin API |

## 1.4 Events between apps

The kernel has an **outbox**: `EventBus.publish()` writes an event row in the same transaction as the change; the dispatcher
(`platform/src/jobs/dispatcher.ts`, runs inside the business API) delivers it at least once, with retries and a dead-letter list
in Admin → System status. Apps declare `events.publishes` / `events.consumes` in their manifest. Today many events are published
(e.g. `crm.lead.received`, `crm.lead.stage_changed`) but only **one** consumer exists (reviews). Most cross-app work is still done
by reading another app's tables (allowed by `dependencies.reads`) or inside the business API by direct calls through the kernel.

## 1.5 Front end

- `shared/src/layout/Shell.jsx` (200 lines): sidebar + top bar, workspace switcher, branch picker, Ctrl+K command palette.
- Icons: Lucide through `shared/src/core/icons.jsx`. Theme tokens in `shared/src/core/theme.js` / `palette.js`.
- `/business` is **one bundle (1.35 MB JS, 0.4 MB CSS)**, no code splitting (`lazy(` is used 0 times). A crash in one page's code
  can take the whole panel down, and phones download every app up front.

## 1.6 What already helps us

- Manifests, generated permissions and roles per business type: the app shell can read "which apps, which actions" for each person.
- Outbox + dispatcher: the right way for split services to talk.
- `check:boundaries` stops apps importing each other.
- systemd units per API with health in Admin → System status; nightly backups with a tested restore.

## 1.7 What is missing for the new Sheetal experience

- No app isolation in the browser (one bundle, one error boundary) or on the server (one business API runs 14 apps).
- No home screen, windows, dock, widgets, app frame, notification centre with actions.
- No SMS service; no Fonepay QR flow with proof upload as the only payment method.
- Native apps are thin wrappers of the website, no offline shell, no push.
