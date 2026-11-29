# 4. Non-functional targets

| Area | Target |
|---|---|
| Availability | core 99.9 %, every other group 99.5 % per month; one group down never stops another |
| Recovery | a crashed service is back in < 10 s (`Restart=always`, `RestartSec=2`); others unaffected (tested by killing it) |
| API latency | p95 < 300 ms reads, < 600 ms writes at the gateway; gateway adds < 10 ms |
| Page speed | first screen < 2 s on a mid phone on 4G (shell cached: < 1 s); app opens < 500 ms when its bundle is cached |
| Bundle budgets (gzipped) | shell ≤ 150 KB; each app ≤ 200 KB; checked in CI (`check:bundles`) |
| Memory | each group `MemoryMax=256M`; total used < 2.5 GB; alert when free < 1 GB |
| Backups | nightly + `pg_dump` before every data change; restore tested each phase |
| Security | tenant-isolation tests per app; rate limits at nginx and per user; audit log for every write; secrets only in vault / `.env`; every service checks session + permission + entitlement itself |
| Accessibility | WCAG 2.2 AA: keyboard for everything, screen-reader labels, 44 px touch targets, contrast checked by `contrast.js`, reduced motion |

# 5. Failure modes

What the user sees, and how it heals. "Window" = the app's window (desktop) or screen (phone).

| Group down / slow / erroring | User sees | Recovery |
|---|---|---|
| **core** (sign-in, tenancy, settings, billing) | Lock screen says "Can't reach Sheetal, trying again…"; already-open apps keep working until the session check is needed | systemd restart < 10 s; shell retries with backoff; nginx fallback route if gateway is the cause |
| **sales** (CRM, listings, reviews, growth) | Only those windows show "CRM is having a problem, trying again…" + Try again + Status link; icons get a small warning dot | restart; events for CRM wait in the outbox and arrive when it is back |
| **money** (accounting, invoicing, expenses, collections, POS) | Same per window; POS shows "Sales can't be saved right now" and blocks checkout (no silent loss) | restart; POS offline queue later (ADR-07) |
| **people** (HRM) | HRM window only | restart |
| **stays** (hotel, rentals) | Hotel / Rentals windows only; website booking form says "Try again in a minute" | restart; enquiries already written to the outbox are kept |
| **projects** | Projects, Investments, Agreements windows only | restart |
| **comms** (mail, webmail, SMS, notifications) | Notification centre shows "Notifications delayed"; sign-in codes: mail server is separate, so email codes still go | messages wait in the outbox and send when back; SMS falls back to email after 2 failed tries |
| **job runner** | Nothing visible at first; reminders and events late | restart; Status app shows queue age; alert if older than 5 min |
| **slow** (any) | Skeletons, then after 8 s "Still working…" with Cancel | gateway timeout 15 s → same as down |
| **errors** (any) | Error screen with a short message + request id + Try again; other apps unaffected (error boundary) | logged with request id; Status app shows last error |
| **PostgreSQL** | Every app shows "Sheetal is having a problem" (shared risk, see risks) | systemd restart; restore from backup if needed |

The **Status app** (and Admin → Status) lists each group: up/down, p95 time, last error, outbox queue age; emails / SMSes the super
admin on change.

# 6. Migration plan (strangler, no downtime, each step reversible)

| # | Step | Test | Roll back |
|---|---|---|---|
| 1 | Design tokens, `AppIcon`, clickable prototype as an Artifact page; owner approves | owner review | nothing deployed |
| 2 | Code-split `/business`: each page `lazy()` + per-app error boundary; no visual change | bundle check, e2e smoke, live check | revert commit |
| 3 | New app shell behind a switch (`newShell=on` per user): lock screen, home, dock, launcher, notifications; existing pages open inside windows unchanged | unit + e2e desktop and phone size | switch off |
| 4 | Per-role home screens + `HomeLayout` table (migration only adds a table) | permission tests per role | switch off; table unused |
| 5 | Shell on for everyone; old sidebar kept one release as "Classic view" | live check on phone + desktop | Classic view |
| 6 | Apps into the app frame one by one: CRM, Hotel, Accounting, HRM, then the rest | app tests + live check per app | revert that app |
| 7 | Gateway in front of the business API (routes everything to it: no change) | gateway tests, latency diff | nginx back to business API (backup file) |
| 8 | Job runner out of the business API (dispatcher + timers) | outbox tests; queue age | `JOBS=on` back in business API |
| 9 | First split: **comms** group (`SHEETAL_APPS=comms`), gateway routes `/v1/mail`, `/v1/notifications` there | kill test: stop comms, others fine | gateway route back to business API |
| 10 | Other groups one at a time, measuring memory after each | kill test per group | route back |
| 11 | Sheetal SMS (regulation note → provider → wallet/ledger → sending → reselling → phone sign-in) | ledger tests (no negative balance, refunds) | feature switch |
| 12 | Electron + Capacitor rebuilt on the bundled shell; push notifications | real-device test | previous app versions stay installable |

Fonepay QR payments (2.7 in the brief) and the webmail-password card (2.6) are small and go **first**, before step 2.

# 7. Risks and open questions for the owner

1. **SMS licence.** Reselling SMS credits in Nepal may need NTA approval or must go through a licensed aggregator's reseller
   scheme. I will write the rule note first; you decide before we sell SMS to businesses.
2. **SMS provider.** Which aggregator to buy from (local vs international): I will compare 3–4 on price per SMS, NTC + Ncell
   routes, sender ID, delivery reports. You choose.
3. **Server size.** All groups fit in 4 GB with ~1.5 GB spare. If it gets tight, an 8 GB VM costs more per month; your call when
   we get there (I will show the numbers).
4. **Accounting app is new.** Today there is Invoicing, Expenses and Collections but no ledger (chart of accounts, journal,
   VAT 13 %, Nepali fiscal year, P&L, balance sheet). It is a real build, not a move. Confirm it is in scope now.
5. **One database is a shared risk.** If PostgreSQL stops, every app stops. Mitigation: monitoring + tested restore; a standby
   replica would need a second server (later).
6. **Which apps first** into the new frame: proposed CRM, Hotel, Accounting, HRM. Change the order if you like.
7. **Design approval.** You see and click the prototype (lock screen, home, dock, a window, phone home, app switcher) before
   anything is built into the real panel.
8. **Classic view.** Keep the old sidebar view as a fallback for one release? Proposed yes.
