# Adapters and permissions

[Русский](integrations.ru.md) · [Operator guide](guide.md) · [Schemas](../lib/model.ts) · [Browser and MCP](browser.md)

## Listing sources

Use only authorized data. Pick a stable source `id` and a stable `externalId` per offer. IDs are strings. Supply a JSON array, up to 5000 rows per batch. Each row requires externalId and title. Preserve source URL, monthly rate, current household rate if different, contact and observation evidence. Use null for unknown amounts or counts. Only supply fields in the strict schema.

```json
{
  "externalId":"demo-a", "title":"Example garden",
  "price":1950, "currency":"USD", "residentPrice":2050,
  "beds":3, "baths":2, "area":"Example North",
  "point":[0.01,0.02], "precision":"district",
  "photos":["room.jpg"], "videos":["tour.mp4"],
  "tags":["garden"], "status":"unknown",
  "deposit":1, "advance":3, "months":12
}
```

Use `available`, `rented` or `unknown`. Precision can be `exact`, `street`, `district` or `meeting`. Coordinates are latitude first. Advance and deposit are separate month counts. Use a clean immutable filename or HTTPS URL per asset. The importer rejects malformed records in a direct batch. Scheduled sources count invalid normalized rows separately. Absence from a feed does not imply rented.

| Type | Configuration and use |
| --- | --- |
| file | `path` is a filename in `.local/inbox`. Replace the complete array atomically. |
| json | `url` on a trusted HTTPS host serving the same array. Optional `fields` selects and renames every retained key, e.g. `{"externalId":"code","title":"headline","price":"rent"}`. |
| jsonld | `url` of a static page with schema.org JSON-LD, a unique identifier or URL per listing and verified monthly offers. No scripts are executed. |
| nhatot | Enable the VN entry in [danang.json](../config/danang.json). Review region, categories, pages and ward codes locally. The adapter queries public Chợ Tốt listing pages for rentals, 50 per request, per ward plus regional coverage. It checks Vietnamese rate qualifiers, tags and visible contacts. Stop on blocking or schema changes. Treat room counts and eligibility as claims. |
| marketplace | Enable the second VN entry. Supply approved data in the shape of [marketplace.json](../examples/marketplace.json). The item URL supplies identity, only `monthly` supplies the monthly rate. Omit `path` to call the gateway with `{source}` and receive raw Marketplace items. |
| bridge | Call an authorized provider for normalized offers using the protocol below. |

To add a provider, register an async function in [sources.ts](../integrations/sources.ts) returning objects matching `listing`. Declare any additional configuration in the strict source schema. Implement local paging limits and timeouts, preserve original evidence and normalize units before scoring. Add tests for changed prices, unknown periods, malformed records and missing contacts. Published fields and descriptions may yield contact candidates. Review identity manually. The adapters do not reveal hidden numbers.

## Zalo, Messenger and other channels

The VN profile enables file polling for both channels. Use these synthetic inputs in an isolated VN instance with the Marketplace adapter enabled.

```sh
docker compose exec -T web sh -c 'cat > .local/inbox/zalo.json' < examples/zalo.json
docker compose exec -T web sh -c 'cat > .local/inbox/messenger.json' < examples/messenger.json
docker compose exec -T web sh -c 'cat > .local/inbox/marketplace.json' < examples/marketplace.json
docker compose exec web npm run scout -- run
```

The channel files can contain normalized arrays as in [messages.json](../examples/messages.json) or a single one-to-one conversation in the sample format. These are import contracts. Transform provider exports to match them. Include both directions and absolute timestamps with an offset. A normalized message may include `card` (internal ID from the catalog) and, for a linked inbound message, `"media":{"photos":["room.jpg"],"videos":["tour.mp4"]}`. First place the assets in `.local/media` in the volume, e.g. `docker compose exec -T web sh -c 'cat > .local/media/room.jpg' < .local/room.jpg`. For unassigned text use Inbox to link one message at a time. Keep thread IDs stable and distinct across accounts. The cursor detects changed files and the database deduplicates by channel, thread and external ID. Keep batches to 500 messages. New channels can use normalized arrays or extend [channels.ts](../integrations/channels.ts).

## Live gateway

A gateway is an operator-supplied service with permission to access the selected inbox. No universal session for personal accounts is bundled. For an interactive session use the local browser mode. Configure `SCOUT_BRIDGE_URL` and `SCOUT_BRIDGE_TOKEN` in the private environment. This switches **all** enabled inboxes from files to the gateway. Use HTTPS or isolated local networking, JSON POST and Bearer authentication. A container's localhost is the container itself.

| POST | Request | Response |
| --- | --- | --- |
| /listings | `{source,city,country,currency}` | `{items:[listing]}` |
| /inbox | `{channel,cursor}` | `{cursor,messages:[message]}` |
| /preflight | `{channel,thread,agent}` | `{agent,head,draft:false,active:false,alreadyAnswered:false}` |
| /send | `{channel,thread,agent,expectedHead,body,idempotencyKey}` | `{receipt}` |

On the first poll cursor is null. Return a nonempty next cursor even when empty. Send both directions oldest first. The head is the last provider message ID or an empty string for an empty thread. Resolve recipient identity, unsent drafts, active human use and prior replies from the live session. Fail closed if unknown. At send, atomically recheck head and eligibility and persist exactly one delivery per idempotency key. Return the stable outbound message ID as receipt. Reject conflicts. Never expose an interactive browser or reusable cookies. Test with a sandbox recipient first. Enable `SCOUT_SEND=true` only once those guarantees work. Only approved actions are eligible for one hour. If delivery times out, reconcile in Queue with the real receipt. Never resend blindly.

## AI and media

Set `SCOUT_AI_URL` to a compatible base including any version prefix, `SCOUT_MODEL` to its model name and optionally `SCOUT_AI_KEY`. The adapter appends `/chat/completions`. Use a trusted local or remote model accepting text and image_url data URLs for vision. Incoming text is translated during polling when a model is configured. `autoDraft` allows suggestions in search mode. `autoVision` sends image samples. Each option may incur costs. Review data sharing first. A gateway or model is never given direct SQLite access by the app.

Without vision, Sharp computes image fingerprints locally. The worker attempts ten new media cards per cycle. Inspect up to 12 photos and two clips per card. FFmpeg samples up to eight early frames per clip every five seconds. Use a recent MP4 or WebM, below 64 MB, and small photos. Only trusted hostnames in `mediaHosts` can be fetched by the server. The browser can still request external gallery URLs. Store local copies for privacy. Retry failed inspections explicitly. A sample cannot establish total room count.

## Google and replacements

1. Use a dedicated project. Enable only needed APIs. For Places and Routes use a restricted server key in `GOOGLE_MAPS_KEY`. Configure nearby place types. The card queries up to 12 nearby places within 1 km. Google Maps links require no key. `mapTiles` enables OpenStreetMap tiles subject to the tile provider's policy.
2. For Calendar or Sheets register an OAuth client. Authorize the intended account with the minimum required scopes for availability, event editing or spreadsheets. Supply a short-lived `GOOGLE_ACCESS_TOKEN` or `GOOGLE_REFRESH_TOKEN` with `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` obtained through your approved OAuth client. Refresh takes priority. The app does not host a consent callback. Recreate services after editing the environment.
3. Put the destination calendar first in `calendars`. FreeBusy checks all listed calendars. Live visit requests require this check. To create a private event after a reply and manual confirmation, enable `SCOUT_CALENDAR_WRITE=true`. No guests are invited. Resolve uncertain event status in Google before retrying.
4. For a manual export create a dedicated blank tab named `RentalScout`, set `GOOGLE_SHEET_ID` and `SCOUT_SHEETS_WRITE=true`. The last command below overwrites columns A to J for the current rows, including archived offers. It does not delete older trailing rows. Do not store other work there.
5. To replace Google implement the functions in [google.ts](../integrations/google.ts). Keep the units meters/minutes, UTC offsets, explicit write gates, stable event IDs and errors for unreadable calendars. Test using fake HTTP responses.

```sh
echo '{"op":"run"}' | docker compose exec -T web node scripts/scout.ts command -
docker compose exec web node scripts/scout.ts health
docker compose exec web node scripts/scout.ts sheets
```

Owner CLI commands also include `list`, `receive FILE`, `import FILE SOURCE`, `demo` and `watch`. The list output contains private records. `GET /api/scout` returns a role-scoped snapshot. Use `POST /api/scout` with JSON, `X-Scout: 1` and configured Basic credentials for the same [command objects](../lib/api.ts). Never give a model this owner interface.
