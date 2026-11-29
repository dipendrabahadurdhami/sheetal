# 2. Target state: the new Sheetal experience

It is just **Sheetal**: the same web app (and its Windows and phone apps), never named or sold as an "OS". It borrows the ease of a good phone or computer:
home screen of app icons, apps that open like apps, search everywhere, notifications, gestures, motion. One system, shown as
products; "services" below means separate processes for resilience, not separate products or subdomains.

## 2.1 Containers (C4 level 2)

```mermaid
flowchart TB
  subgraph Client["One front-end code base: web /business, Windows (Electron), Android/iOS (Capacitor)"]
    SHELL[App shell<br/>lock screen, home, dock, windows / full-screen,<br/>launcher, notification centre, widgets<br/>~150 KB gz, offline via service worker]
    SHELL -->|lazy load, own error boundary| A1[CRM bundle]
    SHELL --> A2[Hotel bundle]
    SHELL --> A3[Accounting bundle]
    SHELL --> AN[... one bundle per app]
  end
  Client --> CF[Cloudflare] --> NG[nginx<br/>static, TLS, rate limits]
  NG -->|/v1/*| GW[thin gateway (Fastify)<br/>routes /v1/&lt;app&gt;/ to its group,<br/>health, timeouts, 'service down' reply]
  GW --> CORE[core<br/>auth, tenancy, workspace,<br/>settings, billing, payments]
  GW --> SALES[sales<br/>crm, listings, reviews, growth]
  GW --> MONEY[money<br/>accounting, invoicing, expenses,<br/>collections, pos]
  GW --> PEOPLE[people<br/>hrm]
  GW --> STAYS[stays<br/>hotel, rentals]
  GW --> PROJ[projects<br/>projects, investments, agreements]
  GW --> COMMS[comms<br/>mail, webmail, SMS,<br/>notifications, push]
  NG --> WEBAPI[website API<br/>public site, CMS]
  NG --> ADMIN[admin API]
  JOBS[job runner<br/>outbox dispatcher, timers] 
  CORE & SALES & MONEY & PEOPLE & STAYS & PROJ & COMMS & WEBAPI & ADMIN & JOBS --> PG[(PostgreSQL: one database,<br/>tables owned per app via @app)]
  CORE & SALES & MONEY & PEOPLE & STAYS & PROJ & COMMS & JOBS --> RD[(Redis: cache, sessions lookups)]
  COMMS --> SMTP[mail server] 
  COMMS --> SMSP[SMS aggregator]
  COMMS --> PUSH[FCM / APNs push]
```

Every service group is the **same Node program** started with a list of apps (`SHEETAL_APPS=crm,listings,reviews,growth`),
each in its own systemd unit with `MemoryMax`, `Restart=always`, `/health`, its own log. The kernel (`platform/`) is linked into
each one, so sign-in, permissions and entitlements are checked in every service; no service trusts another.

## 2.2 How apps talk

- **App → app:** events through the outbox (`EventBus.publish` in the write transaction, dispatcher delivers). Never HTTP calls
  between groups, never importing another app's code (`check:boundaries`).
- **Reads of another app's data** stay as today (declared `dependencies.reads`), read-only.
- **Any app → comms:** `comms.send({ channel: "sms" | "email" | "push", ... })` writes an outbox message; the comms service
  sends, retries, falls back SMS → email.

## 2.3 The browser side

| Piece | What it does |
|---|---|
| `shared/src/shell/` | shell: lock screen, home grid, dock / taskbar, window manager (desktop), full-screen stack + swipe back (phone), app switcher, launcher (Ctrl+K / swipe down), notification centre, widgets host, status line |
| `shared/src/shell/apps.registry.js` | generated from manifests: id, name, icon glyph, colour (red / grey), bundle loader `() => import(...)`, quick actions, widgets, required permission |
| App frame | one component every app uses: icon, title bar, left nav / bottom tabs, search, "New", skeletons, empty and error states |
| Shell state (browser) | open windows and their size/position, home layout, theme, recent apps, last search: per user per device in IndexedDB; home layout also saved on the server (`HomeLayout` table, owner default per role + personal) |
| Offline | service worker caches the shell and the app bundles; data stays online (a clear "offline" state, no offline writes in phase 1) |

## 2.4 Roles shape the home screen

Home screen = apps the person is allowed (from `permissions.generated.ts` + entitlements) ∩ the role's default layout ∩ their own
changes. Owners edit the default layout per role in Settings → Home screens.

## 2.5 Desktop and phone apps

Electron and Capacitor load the **same built shell** (bundled inside the app, not just the live URL), so the shell opens offline
and fast; data comes from `https://sheetalproperty.com/v1`. Capacitor adds Haptics, Push, Camera (payment screenshots).

## 2.6 Memory budget (4 GB VM)

| Process | Today | Target |
|---|---|---|
| website API, admin API, mail server | 3 × ~150 MB | same |
| business API | ~170 MB | replaced by 7 groups × ~120–150 MB (`MemoryMax=256M` each) ≈ 1 GB |
| gateway + job runner | — | ~80 + ~120 MB |
| PostgreSQL + Redis + nginx | ~400 MB | ~500 MB |
| **Total** | **~1.0 GB used** | **~2.3 GB used**, ~1.5 GB left for cache and spikes |

It fits, but with little room. We measure after each split; if free memory drops below 1 GB we move to an 8 GB VM (see risks).

## 2.7 First-run setup and defaults

- **Sign-up asks the minimum:** name, email or phone, password, business name and type. Nothing else blocks getting in.
- **After sign-in, a short guided setup** (each step can be skipped and finished later from a "Finish setting up" card on the home screen):
  profile photo, business logo (brand colour taken from it), address and branch, team invites, payments (Fonepay QR), email (mailbox + webmail
  password), apps to start with.
- **Defaults that work on day one:** business type picks the starting apps, roles, home screens, invoice numbering, VAT 13 %, Nepali fiscal
  year, working hours, reminders, templates. Nothing has to be configured before the first booking, lead or invoice.
- **Settings like a phone's Settings app:** one search box, grouped sections, plain words, each switch saying what it does, changes saved
  at once with Undo, advanced options folded away.

## 2.8 Speed and caching (every screen)

- Shell and each app's bundle cached by the service worker; repeat opens < 1 s.
- Data shown at once from the last copy (memory / IndexedDB), refreshed in the background (stale-while-revalidate); lists paged and virtualised.
- Prefetch an app's bundle when its icon is hovered or the home screen is idle; images resized and lazy-loaded.
- Server: Redis cache for read-heavy lookups (business, roles, entitlements, catalog); ETags on lists; every list query indexed.
- Budgets checked in CI and on the live site (see 4. Non-functional targets).
