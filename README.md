# Pirchchat — A-Lin-Ein (အလင်းအိမ် — The Lighthouse)

A Burmese-language community platform with five surfaces:

1. **Rooms** — persistent IRC-style public chat rooms (old-school Pirchchat-style)
2. **Digest** — daily Burmese-language news digest
3. **Listening** — social listening trends from Burmese-language sources globally
4. **Atlas** — world map of where Burmese people are talking from
5. **Career Navigator** — TKCX-Youth quest scenarios, AI mentor, training atlas

Visual register: 16-bit / Chicago design language (Win95 / Mac System 7-9 era), flattened for 2026. Sharp edges. No shadows. No gradients. Limited palette. Burmese-script-first.

## Architecture

See `docs/PIRCHCHAT-PLATFORM.md` for the full surface breakdown, tech stack, and IP boundaries.

## Boundaries

See `AGENTS.md` §1. Short version:

1. Thai-side data and Burmese diaspora only. No Myanmar-state contracts.
2. No junta ministry partnerships without a written sanctions opinion.
3. Burmese-script-first UX. English is a secondary toggle.
4. Discovery, not diagnosis. No clinical framing.
5. Real-human escalation for crisis. Not model refusal.
6. No PII collection by default across all five surfaces.

## Runtime

Cloudflare Pages serves `web/` and the API routes in `functions/`. The separate
Worker in `chat-worker/` uses Durable Objects for chat and rate limits, D1 for
history and R2 for uploads. The public dashboard is at
[burma.nonarkara.org](https://burma.nonarkara.org/dashboard).

The Next.js scaffold in `src/` is outside the deployment path. Its dev, build and start commands
use the `scaffold:` prefix. The older IRC and Hetzner plans are historical.

## Docs

All project specs live in `docs/`:

- **`PIRCHCHAT-PLATFORM.md`** — five-surface architecture
- **`16BIT-AESTHETIC.md`** — Chicago-era house tokens and visual rules
- **`PIRCH-AESTHETIC.md`** — PIRCH98 DNA translated to 2026
- **`pirch-theme.css`** — drop-in CSS theme for The Lounge deployment
- **`PIRCH-SPIKE.md`** — The Lounge deploy plan
- **`SABAI-AUDIT.md`** — Sabai Job tech audit, three integration shapes
- **`COUNTER-PROPOSAL.md`** — reply to Si Thu Maung's TKCX-Youth proposal
- **`reference-pirch98.png`** — Wikipedia screenshot, CC-licensed

## Co-proposers

- **Si Thu Maung** — GovTech Youth Initiative (Burmese NLP, employer network, atlas data)
- **Dr. Non Arkaraprasertkul (Dr. Non Arkara)** — Axiom Decision Systems (quest design, mentor, advisory, IP)

## Local development on macOS

Use Node 22.15+ and Wrangler 4 on your PATH. The Cloudflare app runs without
installing the root scaffold dependencies.

```sh
npm run check             # regression tests and design baseline
npm run build             # bundle Pages Functions and dry-run the chat Worker
npm run test:integration  # start isolated services, test them and stop them
npm run dev               # keep both services running for development
```

Open [the local dashboard](http://127.0.0.1:18798/dashboard). Development
and integration tests can run at the same time. Each checks its own four
loopback ports before starting. The Studio already uses ports 8797 and 8798.

| Mode | Chat | Pages | Inspectors | Storage |
| --- | --- | --- | --- | --- |
| Development | 18797 | 18798 | 19297, 19298 | `.wrangler/local/state` |
| Integration | 28797 | 28798 | 29297, 29298 | Fresh temporary directory per run |

Development watches `web/` and updates a temporary copy as files change
or disappear. The local chat address and browser permissions apply only to
that copy. Stop development with Ctrl+C. Local data survives restarts.

Integration tests exercise the dashboard, all ten quests, WebSocket delivery,
history, room isolation and uploads. Build output is in `build/functions`
and `build/chat`. Static assets stay in `web/`. None of these commands deploys.
