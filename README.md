# Rental Scout

[Русский](README.ru.md) · [Operator guide](docs/guide.md) · [Agent handbook](docs/agents.md) · [Security](SECURITY.md)

A local workspace for a household comparing long-term rentals. Collect offers, keep broker conversations attached to the right home and plan a route together. Start with an empty SQLite database. No account, AI subscription or API key is needed to explore the catalog.

## Start in a fresh clone

Install Docker with Compose v2.24+ and Git. While the repository is private, clone with an authorized account.

```sh
git clone https://github.com/siliconbag/rental-scout.git
cd rental-scout
cp .env.example .env
docker compose up --build -d --wait
curl -fsS 'http://127.0.0.1:3000/api/scout?health=1'
```

Open [localhost:3000](http://localhost:3000). The first page is empty. For a disposable trial, load the optional demo in the UI or run the following.

```sh
docker compose exec web npm run scout -- demo
```

Refresh the catalog. Five offers are active and one is over budget. Two offers share an illustration. Review that pair, add a comment and vote. These are synthetic examples, including the pins. Demo data persists in the project volume. Use a separate Compose project for real data. Stop with `docker compose down` and restart with `docker compose up -d --wait`.

**Local access**. A blank password gives every local visitor owner access. Set `SCOUT_PASSWORD` before using real data. Keep the loopback binding. Read [the permissions guide](SECURITY.md) before connecting external services.

## What runs

| Area | Included | Optional connection |
| --- | --- | --- |
| Discovery | JSON files and feeds, static JSON-LD, published contact extraction, price timeline and drops | Nhà Tốt/Chợ Tốt adapter, Facebook Marketplace via browser, files or gateway |
| Review | Hard exclusions, reserve for missing facts, recent arrivals, duplicate pairs, media gallery, comments and separate photo/visit votes | Vision analysis on sampled frames, map tiles, Google Places |
| Conversations | Thread history, property links, incoming media references, draft approval, delivery reconciliation | Zalo and Messenger via browser, files or gateway, translation and suggested replies |
| Trips | Exact-pin route estimates, buffers and local conflicts | Google Routes, Calendar FreeBusy, confirmed private events |
| Operations | Web UI in English/Russian, periodic worker, history, JSON CLI and restricted agent tools | Google Sheets export, compatible AI endpoint |

## Sign in with a browser

Use Zalo, Facebook Messenger and Marketplace without a gateway. Start the catalog, then run these commands on your desktop with Node 24.

```sh
npm ci
npm run browser:install
npm run browser
```

**Already using an AI agent?** Connect it [via MCP](docs/browser.md#external-mcp-agent) instead of starting a standalone browser. Enable routine replies and choose **Connected agent via MCP**. Schedule the [inbox instructions](agents/browser-agent.md) in your client. Your agent writes in context without a separate Rental Scout model key.

Sign in on the site, return to the panel, choose **Monitor rentals**, review exclusions and click **Start monitoring**. By default the agent checks known rental chats and discovers new ones five minutes after each scan. Keep the browser open. **Take back all** stops monitoring. In search mode you can enable **Send routine replies automatically**. Viewing requests and rental terms go to Queue for your decision. See [browser and MCP setup](docs/browser.md).

## Set up a search

1. Pick a [fictional city](config/default.json), [Da Nang](config/danang.json) or [Lisbon](config/lisbon.json) as a starting point. Set the location, household, price units, hard requirements and languages in a private copy.
2. Follow the [operator guide](docs/guide.md) to install the profile, enable a feed and inspect a single cycle. Verify the rental period and published contact before using the data.
3. Connect one service at a time. [Adapter contracts](docs/integrations.md) cover files, gateway, AI and Google. [Role prompts](agents/) and the [decision guide](docs/agents.md) explain how to move the workflow into another agent runtime.
4. Set `mode` to `paused` to stop the next cycle or `closed` to keep only inbox checks and individually reviewed thank-you replies. For a three-day interval use `4320` minutes.

## Development

Node 24, npm, FFmpeg and Git are sufficient without Docker. In one terminal run `npm ci` and `npm run dev`. In another run `npm run scout -- watch`. Local state lives under `.local/`. Keep production and test volumes separate.

```sh
npm run check
npm test
npm run build
npm run privacy
```

Tests use temporary databases, generated media and simulated service responses. The privacy check reads the Git index. See [architecture](docs/architecture.md), [contributing](CONTRIBUTING.md) and [security](SECURITY.md). This is a private preview. The owner will select a license before public distribution.
