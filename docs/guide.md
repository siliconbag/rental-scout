# Operator guide

[Русский](guide.ru.md) · [Start](../README.md) · [Integrations](integrations.md) · [Browser and MCP](browser.md)

## First search

Start Compose with the empty default profile. Run all commands from the project root. Use one project per household and currency. The named volume inside Docker is separate from the host directory of the same name.

```sh
mkdir -p .local
cp config/danang.json .local/city.json
docker compose exec -T web sh -c 'cat > .local/city.json' < .local/city.json
```

Edit the private host copy first and repeat the last command whenever it changes. In `.env` set `SCOUT_CONFIG=.local/city.json` and a unique `SCOUT_PASSWORD`. Recreate both processes. To use a built-in profile unchanged, simply set `SCOUT_CONFIG=config/danang.json` instead. No source is enabled initially.

```sh
docker compose up -d --force-recreate --wait
docker compose exec web npm run scout -- health
docker compose exec web npm run scout -- run
docker compose logs --tail 15 worker
```

For a repeatable file feed add `{"type":"file","id":"agency","enabled":true,"path":"feed.json"}` to `sources` in the private copy. Use `examples/listings.json` with the default USD profile only. Replace the input with your own JSON array in the target currency. Never put private data in examples. For a first file import run the following with that default profile and the file source configured.

```sh
docker compose exec -T web sh -c 'cat > .local/inbox/feed.tmp && mv .local/inbox/feed.tmp .local/inbox/feed.json' < examples/listings.json
docker compose exec web npm run scout -- run
docker compose exec web npm run scout -- run
```

The second pass should add zero cards. For a one-time import you can skip source setup and use `docker compose exec -T web node scripts/scout.ts import - agency < examples/listings.json`. Inspect the Activity tab and check the original currency, rental period, agent and date. Never mix test and real threads.

## Profile reference

| Fields | Behavior |
| --- | --- |
| city, country, currency, timezone | Local name, country code, three uppercase currency letters and IANA zone. All prices are integer monthly amounts in major units. No exchange conversion. |
| language, agentLanguage | Household output and correspondence language. The UI switches to Russian with `ru`, otherwise English. Translate UI labels in `app/page.tsx` and `app/map.tsx` for another locale. |
| household, bedrooms, bathrooms, budget | Adults and children inform drafts. Known counts below the minima, wrong currency, excessive effective price, rented status and non-residential tags exclude an offer. An unknown stays unresolved. |
| areas, excludedAreas, preferred, avoid | Prefer area names and normalized tags. Hard geographic exclusions use text inclusion in area or street. Check spelling and aliases locally. |
| requirements, newDays, priceAlertPercent | Checklist keys, rolling new window (5 days), price drop threshold (5%). A feed update resets verification. A drop creates a local event. |
| origin, travelMode, visitMinutes, bufferMinutes | Optional private [latitude,longitude], DRIVE, TWO_WHEELER, WALK or BICYCLE, visit length and travel margin. Start at first selected pin if no origin. |
| channels, sources, blockedAgents | Enable only reviewed transports and stable IDs. Block by exact normalized counterpart label. |
| places, mapTiles, calendars, mediaHosts | Nearby types, public tile opt-in, calendar IDs in priority order, exact HTTPS hostnames for server media fetch. |
| autoVision, autoDraft, mode, intervalMinutes | Explicit opt-ins, search/paused/closed and pause after each cycle (5 to 43200 minutes). One worker per volume. |

For another country copy `config/lisbon.json`. Change currency and timezone before importing. Replace area names, tags, renter terms, room definitions and source IDs. Check local payment periods and eligibility. Test with a synthetic listing above budget and another missing a bathroom count. Expect one exclusion and one open question. Review the language output with a speaker before enabling sending.

## Daily workflow

1. Review New, Archive and Compare. Mark a pair same or distinct after comparing interior details. Identity links preserve broker-specific offers. Use separate cards for adjoining units. Record a visit only after actual attendance.
2. Check pin precision, status, bedrooms, bathrooms and evidence. Record a short source and date per checklist item. Leave unknown fields blank. A reply offering a possible future change is insufficient. Comments are shared within the household. Vote again after viewing.
3. In Inbox associate unassigned messages with the right card. Open the card and draft a question, terms, visit or thanks. Check the exact thread, agent, language, unit and local time. In Queue approve or cancel. A draft by itself does nothing externally.
4. For manual messaging, leave sending disabled. Copy the approved text into the verified conversation. Record its actual provider message ID immediately after delivery, before importing new messages. If history already changed, reconcile with the provider manually. Do not repeat a message because a receipt is missing.
5. Select cards with exact pins. Enter a departure timestamp with UTC offset. Check conflicts including travel. The offline estimate uses straight lines at 18 km/h (4 walking). Google routing uses the selected mode. Do not book based on estimates alone. Import the agent's reply and confirm the agreed slot explicitly before writing a calendar event.
6. After signing, set `mode` to `closed` and `intervalMinutes` to `4320`. Disable feeds and writes you no longer need. Reply only to people asking whether the search continues. For an immediate stop use `docker compose stop worker web`. Changing mode cannot retract a request already sent.

## Diagnostics and backup

Use `docker compose ps`, health and Activity. A healthy web process does not certify credentials. For a failed source check its URL, response shape, rate limits and invalid count. A crashed cycle lease expires after 30 minutes. If a media host was blocked, allow only a trusted domain and retry inspection manually. If a write is uncertain, check provider history before any further action.

Stop both services before copying the entire volume including SQLite side files, inbox and media. For example, use `docker compose cp web:/srv/scout/.local/. .local/backup/` into an empty private directory. Store credentials separately. Restore only to an empty isolated project, with external writes disabled and owner-only permissions. Verify counts and pending actions before reconnecting.
