# Sheetal OS: architecture pack

Status: **proposed**, 30 Nov 2026. Waiting for the owner's OK before any code.

Sheetal OS is the Sheetal web app (and its Windows and phone apps) made to feel like an operating system: home screen of apps,
apps that open like apps, search everywhere, notifications, gestures, motion, and a home screen fitted to each person's role.
It is not a real operating system and installs nothing beyond our normal app.

| File | What is in it |
|---|---|
| [01-current-state.md](01-current-state.md) | Today: context and container diagrams, where each app's code and tables live, events, memory measured live |
| [02-target-state.md](02-target-state.md) | Target: OS shell, lazy app bundles, gateway, 7 service groups, comms, job runner, one database, memory budget |
| [03-decisions.md](03-decisions.md) | ADR-01 … ADR-10: groups vs services, one database, gateway, events, lazy bundles, shell state, offline, SMS, icons, motion |
| [04-targets-failures-migration-risks.md](04-targets-failures-migration-risks.md) | Targets (speed, uptime, size, security, accessibility), failure-mode table, 12-step migration with roll back, risks and open questions |

## In one paragraph

Keep one code base and one database. On the screen, build an OS shell (lock screen, home, dock, windows on wide screens,
full-screen apps with swipe-back on phones, Ctrl+K launcher, notification centre, widgets) and split `/business` into one lazy
bundle per app, each with its own error screen, so one broken app never blanks the rest. On the server, put a thin gateway in
front and run the apps in 7 groups (core, sales, money, people, stays, projects, comms), each its own process that restarts by
itself in seconds. Apps talk only through the existing outbox events. Fonepay QR payments and the webmail-password card go first;
Sheetal SMS starts with a rules note for the owner before any reselling is built.
