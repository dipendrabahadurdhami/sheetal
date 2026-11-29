# Sheetal: the new app experience (architecture pack)

Status: **approved by the owner**, 30 Nov 2026.

The product is just **Sheetal**. We never call it or sell it as an "OS". What we take from Windows, macOS, Android and iOS is the
standard of the experience: every screen fast, cached and smooth; apps that open like apps; easy settings with good defaults; a
well-engineered, well-designed product. Each service (CRM, Hotel, Accounting, HRM…) has its own clear screens, shown the desktop
way on a computer and the phone way on a phone.

| File | What is in it |
|---|---|
| [01-current-state.md](01-current-state.md) | Today: context and container diagrams, where each app's code and tables live, events, memory measured live |
| [02-target-state.md](02-target-state.md) | Target: app shell, lazy app bundles, gateway, 7 service groups, comms, job runner, one database, memory budget, first-run setup and defaults, speed and caching |
| [03-decisions.md](03-decisions.md) | ADR-01 … ADR-10: groups vs services, one database, gateway, events, lazy bundles, shell state, offline, SMS, icons, motion |
| [04-targets-failures-migration-risks.md](04-targets-failures-migration-risks.md) | Targets (speed, uptime, size, security, accessibility), failure-mode table, 12-step migration with roll back, risks and open questions |

## In one paragraph

Keep one code base and one database. On the screen, build an app shell (sign-in screen, home screen of app icons, dock, windows on
wide screens, full-screen apps with swipe-back on phones, Ctrl+K search, notification centre, widgets) and split `/business` into
one lazy bundle per app, each with its own error screen, so one broken app never blanks the rest. Ask only what is needed to sign
up; everything else comes in a short guided setup after sign-in, with sensible defaults so the business works from the first
minute. On the server, put a thin gateway in front and run the apps in 7 groups, each its own process that restarts by itself in
seconds. Apps talk only through the existing outbox events.
