# Zalo and Facebook in a local browser

[Русский](browser.ru.md) · [Catalog setup](../README.md) · [Agent policies](agents.md)

## First session

Start the catalog in Compose. Install Node 24 on your desktop and run these commands in the project directory. The first two install dependencies and Chromium. On subsequent launches use only the last command. The browser runs on the host alongside the containerized catalog.

```sh
npm ci
npm run browser:install
npm run browser
```

For [MCP](#external-mcp-agent) run only the first two commands. The client starts the browser.

Use matching `SCOUT_PORT` and owner `SCOUT_PASSWORD` in the host and container environment. Set a password before loading private data. The default and Da Nang profiles include `zalo` and `messenger` in `channels`. Check other profiles. Leave `SCOUT_BRIDGE_URL` blank and `SCOUT_SEND=false`. These two switches control the separate gateway. Avoid connecting the same chat twice via different transports.

Click **Open tab** for a service. Sign in yourself on the site, including QR, device checks or 2FA. Never share login details with the agent. The controller reuses one Zalo tab in its profile. If Zalo asks to reactivate a tab, check your other windows and handle activation yourself.

## Recurring inbox checks

1. Leave the conversation list open in Zalo or the full Messenger page. Select **Monitor rentals** in the panel for each service.
2. Set minutes between scans, for example `5` during a search or `4320` for three days. **Start monitoring** scans immediately. The interval starts after completion and the timer checks every 30 seconds. **Check now** requests an extra scan. Scans never overlap within a watch.
3. Include names and exclude personal contacts, one per line. Exclusions and `blockedAgents` win. Name matching ignores case, accents and punctuation. Identical names can affect multiple chats. For mixed accounts, disable discovery to limit checks to previous browser threads and explicitly included names.
4. Discovery matches multiword catalog contact names and rental clues in titles and previews in English, Vietnamese and Russian. See [watch.ts](../scripts/browser/watch.ts) to adapt these rules. The agent scrolls the inbox, skips recognized groups and opens matching threads one at a time. **This may mark messages as read.** Misclassification is possible. Hidden folders, unlabeled brokers and group chats may be missed or misidentified.
5. Inbox stores up to 12 recent visible text turns on discovery and new turns in both directions thereafter. The scan compares up to 500 rendered turns. A missing cursor falls back to the latest 12 and raises a warning. Check gaps and ambiguous senders manually. Timestamps indicate observation time. Assign messages to properties manually because a broker can discuss multiple homes.
6. Translation of the latest new incoming text and MCP access are separate opt-ins. Monitoring defaults to read-only. To reply manually, stop monitoring that service and open the intended conversation. Restart monitoring after your reply.

Access lasts until stopped, interrupted or the panel closes. Keep the computer awake and the catalog running. Returning to the service tab, human input, drafts, sign-in prompts, `paused` mode or loss of catalog connectivity can stop the scan. Restart monitoring after resolving the problem. Interval and name lists are session settings. Use `blockedAgents` in configuration for lasting exclusions. Use separate profiles and databases for different accounts.

## Routine replies

1. In `search` mode choose **Monitor rentals** and opt into **Send routine replies automatically** for each desired service. The grant lasts for that watch. The first observation of each chat in each session establishes a baseline without answering old messages.
2. Check recipients. The thread should have a message manually linked to exactly one eligible property. For a thread with no links, explicitly include the broker by exact display name. Use only unique names. Use a property link if names collide. Exclusions win. Discovery from rental keywords alone cannot authorize a reply.
3. If you have an agent, [connect it via MCP](#external-mcp-agent). Under **Who replies?** select **Connected agent via MCP**. It reads context and writes in the broker's language. For example, after a broker describes a separate study, it could ask whether the study has a window. It considers your criteria and phone replies. This needs no gateway, additional model key or second model call. Leave optional translation off to use only your own agent.
4. For standalone use, choose **Configured AI model**. The [provider](integrations.md) receives new messages, up to 12 prior turns and selected housing facts. One call [composes](../agents/reply-writer.md), another [reviews the exact text](../agents/reply-reviewer.md). Errors skip delivery. **Offline phrases** uses [fixed responses](../lib/routine.ts) in `agentLanguage` (en, ru, vi, pt) without AI. Modes never switch automatically.
5. Recognized viewing requests and lease discussions including price, deposit, duration and payments appear in the owner's **Queue**. This pauses automatic replies for that thread across restarts. **Open conversation**, check context and make your decision on the site or in focused mode. **Mark handled** clears that hold for future messages. It never sends, accepts or schedules anything.
6. **Stop monitoring** revokes the grant for that service. If delivery is uncertain, reconcile the site and Queue first. There is no automatic retry. The browser opt-in is independent of the gateway's `SCOUT_SEND` switch.

No routine response for multiple linked homes, visited or excluded listings or unresolved duplicates. Only offline phrases are limited to one use per intent per conversation. Missing history, a phone reply, a change before delivery or a live draft skips the response or stops the session. Both `paused` and `closed` disable routine replies.

## Focused review and sending

1. Stop monitoring on the chosen service first.
2. Open one personal rental conversation at its latest turn. Use a full Messenger conversation URL for Facebook. Avoid floating chats, empty threads and groups. Return to the control panel and click **Review chat**. The preview of up to 12 turns stays in the local panel.
3. Check the name, sender and message. Select a property or enter a title to create one. Only the latest turn is imported by default. Include all previewed turns only when they concern this home. If necessary specify the sender of the last message manually. Timestamps represent observation time.
4. For built-in AI, configure a [model](integrations.md) and opt into translation and drafts. New incoming text may be shared with the provider along with previously stored same-property context. To use your own agent see MCP below. Local sync works without either.
5. Click **Hand over this chat**. Keep the browser open. Focused mode checks this thread every 30 seconds until stopped. Only new text is imported. Chat files and photos are not downloaded automatically. Release before discussing another property. A changed conversation, human activity, draft or unfamiliar interface stops the session at the next check.
6. Refresh Inbox in the catalog in your regular browser. To write manually, open the linked card and draft from there. Verify the recipient, property, language and time in Queue. Once approved, **Send approved text** becomes available in the control panel. Review the final confirmation. MCP tools cannot click this button. Visit requests retain their calendar and evidence requirements.
7. Use **Take back all** to revoke access, or close the panel to end the session. This cannot recall an in-flight request. The next launch requires a new grant.

## External MCP agent

After installation, close any standalone session and register a local stdio server with your client. Replace the path with the absolute path in your checkout. Use an absolute Node executable path if needed. Connecting the client opens the window.

```json
{
  "mcpServers": {
    "rental-scout": {
      "command": "node",
      "args": ["/absolute/path/to/rental-scout/scripts/browser.mjs", "--mcp"]
    }
  }
}
```

Selecting the connected writer grants read and reply access. For reading and drafting alone, leave automatic replies off and enable MCP sharing in monitoring settings or the chat preview. Without this grant the client cannot read turns. Each tool accepts `channel` set to `zalo` or `messenger`.

| Tool | Effect |
| --- | --- |
| `rental_list` | Returns shared inbox threads from the last scan, versions, latest property link state and direction. Returns `checking` during a sweep. |
| `rental_read` | Pass `thread` from the list in monitoring mode. Returns up to 12 shared turns and their version from the last scan. Focused mode checks the tab directly. |
| `rental_reply` | Only for `canReply` threads. Use `rental_read` to get `housing` and a single-use `replyToken`. Supply the same `channel`, `thread` and `replyToken`. For `action=reply` provide `body` as one line up to 640 characters. Omit the body for `visit`, `terms` or `skip`. |
| `rental_draft` | Use the same `thread`, current `version` and `body` to propose a question for a linked incoming turn. |
| `rental_release` | Stops monitoring or releases the selected conversation on this channel. |

The browser polls independently. For recurring answers schedule the [agent task](../agents/browser-agent.md) in your client, for example every five minutes. Keep the client and session running between checks. Restarting resets the baseline. Your client may also prompt for tool consent. Grant only the required tools on this server.

The browser verifies the live conversation before sending. A `review` awaits the owner, `skipped` means no delivery. For `uncertain`, check the site manually and never retry. Use a trusted agent. Messages can contain private data. Keep shell access, the browser profile and owner API away from the agent. Interpretation can fail, particularly in additional languages.

## Facebook Marketplace

Open the tab from the panel. Choose the location, rental type, price and filters on the site. Return to the panel, click **Review listings** and select results to import. Up to 50 rendered item links are considered. Cards retain title, text, link and a cover URL where available. Verify monthly rates independently. Scroll the site and repeat for more results.

## Boundaries

Chromium keeps a local profile in `.local/private-browser` excluded from Git and Docker. Exclude it from shared backups. Closing the panel does not sign out of the sites. Revoke access, sign out manually and close the window to disconnect an account. Use a separate installation per household. Previously imported messages stay in the catalog.

Site layouts may change. Review manually when the adapter cannot establish identity. Browser sending is not atomic. An outgoing echo means the text appeared in the UI and does not prove delivery. Check the site and Queue before doing anything after an uncertain attempt. Never retry blindly. Use only permitted access. Run `npm run test:browser` against intercepted synthetic pages without signing in.
