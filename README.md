# Aegis OS

[Alan Woodyard](https://alanwoodyard.com)

Public page: [site/index.html](site/index.html)

Social card: [site/og-image.png](site/og-image.png), 1200 by 630. `og:image` and `twitter:image` use `https://aegis-os-site.pages.dev/og-image.png`. `aegis-os.space` does not resolve, so the card stays on that Pages host. Rebuild the page with `npm run build:site`.

Repository: [https://github.com/Aegis-V4V/aegis-os](https://github.com/Aegis-V4V/aegis-os)

## Architecture

Aegis OS scores Podcasting 2.0 feeds, records Podping notices, and runs a Value4Value playout queue. The pieces below are the files already in this repository.

### Podcasting 2.0

`apps/aegis-os` is the harvest and score package. `scout.py` and `spider.js` collect feeds. `server.js` and `api.js` serve the scorecard. `src/validator_v4v.js` reads podcast XML with `fast-xml-parser`. The Express server already exposes `GET /health`, `GET /api/search`, `GET /api/scan`, and the value routes for invoice, deposit, boost, PayPal, and Strike.

### Podping

`src/ingest/podping-dedupe.ts` writes each Podping notice into the spider sqlite file. Inserts use `node:sqlite` with `ON CONFLICT` so a repeated transaction id is ignored. `tests/podping_dedupe.test.ts` checks that behavior with an in-memory `DatabaseSync`.

### Value4Value

`apps/aegis-os/server.js` talks to Hive through `@hiveio/dhive`. Boost, deposit, invoice, PayPal, and Strike routes are the value edge on that same server. Payment credentials stay in the deployment environment. They are not stored in this repository.

### Aether playout

`src/sync/aether-sync.ts` computes the wall-clock playhead for a station. `src/station/horai-scheduler.ts` stores the room timetable. `src/station/agora-room.ts` holds the listening room. Those modules persist through `src/db/spider-db.ts`, which re-exports the sqlite helpers in `apps/discord-bot/src/db/spider-db.ts`.

## What is in the tree

- `apps/aegis-os`: Node server, Python scout and brain API, Vite frontend. Python dependencies are `flask`, `requests`, and `duckdb` in `apps/aegis-os/pyproject.toml`.
- `apps/discord-bot`: Discord bot for listening rooms, Podcast Index, and boosts.
- `site/`: public page for this repository. `site/site.json` records the owner and repository links. `site/og-image.png` is the 1200 by 630 social card.
- `web/portal`: Pod Assay at `podassay.space`. It stays parked and separate from the Aegis page.
- `ops/aegis-brain-api.service` and `ops/aegis-scout.service`: unit files for the brain API and the scout. This repository does not install them.

## Tests

From the repository root:

```
node --test
```

That runs `tests/aether_sync.test.ts` and `tests/podping_dedupe.test.ts`.

The app package has a separate script:

```
npm test --workspace aegis-os
```

## Deploy and DNS still outside this repository

This change does not deploy. Do the following on the host and at the DNS provider.

1. Check out the reviewed commit on the operator host at `/home/aewoodyard/repos/aegis-console`.
2. Create `/home/aewoodyard/repos/aegis-console/.venv` and install the dependencies declared in `apps/aegis-os/pyproject.toml`. This repository has no Python lockfile, so that install is not reproducible from git alone.
3. Copy `ops/aegis-brain-api.service`, `ops/aegis-scout.service`, and `apps/discord-bot/ops/aegis-pod-bot.service` into `/etc/systemd/system/`. Run `systemctl daemon-reload`, then start each unit on its own and check its journal.
4. Publish the files in `site/` as the document root. The social card tags use `https://aegis-os-site.pages.dev/og-image.png` while `aegis-os.space` does not resolve. This repository does not contain a DNS zone for that name.
5. Leave `podassay.space` parked. The registrar is Hover and the DNS authority is Cloudflare. The records are in `web/portal/docs/dns.md`. Do not point that name at the Aegis page.
