# Zalo and Facebook in a local browser

[Русский](browser.ru.md) · [Catalog setup](../README.md) · [Agent policies](agents.md)

## First session

Start the catalog in Compose. Install Node 24 on your desktop and run these commands in the project directory. The first two install dependencies and Chromium. On subsequent launches use only the last command. The browser runs on the host alongside the containerized catalog.

```sh
npm ci
npm run browser:install
npm run browser
```

Use matching `SCOUT_PORT` and owner `SCOUT_PASSWORD` in the host and container environment. Set a password before loading private data. The default and Da Nang profiles include `zalo` and `messenger` in `channels`. Check other profiles. Leave `SCOUT_BRIDGE_URL` blank and `SCOUT_SEND=false`. These two switches control the separate gateway. Avoid connecting the same chat twice via different transports.

1. Click **Open tab** for a service. Sign in yourself on the site, including QR, device checks or 2FA. Never share login details with the agent. The controller reuses one Zalo tab in its profile. If Zalo asks to reactivate a tab, check your other windows and handle activation yourself.
2. Open one personal rental conversation at its latest turn. Use a full Messenger conversation URL for Facebook. Avoid floating chats, empty threads and groups. Return to the control panel and click **Review chat**. The preview of up to 12 turns stays in the local panel.
3. Check the name, sender and message. Select a property or enter a title to create one. Only the latest turn is imported by default. Include all previewed turns only when they concern this home. If necessary specify the sender of the last message manually. Timestamps represent observation time.
4. For built-in AI, configure a [model](integrations.md) and opt into translation and drafts. New incoming text may be shared with the provider along with previously stored same-property context. To use your own agent see MCP below. Local sync works without either.
5. Click **Hand over for 1 hour**. Keep the browser open. One selected thread per service is checked every 30 seconds. Only new text is imported. Chat files and photos are not downloaded automatically. Release before discussing another property. A changed conversation, human activity, draft or unfamiliar interface stops the session at the next check.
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

Enable MCP sharing in the chat preview. Without this grant the client cannot read turns. Each tool accepts `channel` set to `zalo` or `messenger`.

| Tool | Effect |
| --- | --- |
| `rental_read` | Rechecks the tab and returns up to 12 delegated turns and their version. |
| `rental_draft` | Takes `version` and `body` and queues a proposed question for review if the version still matches and the last message is inbound. |
| `rental_release` | Returns this conversation to the owner. |

Example instruction

> Read the delegated Zalo conversation using rental_read. Translate the latest turn into English. If the broker has not confirmed the deposit, use rental_draft to propose one brief question in their language. Do not send anything. Release control if uncertain.

Use a trusted client. Its model may receive the shared messages. Keep shell access, desktop control, the owner API and browser profile away from the agent. The MCP tools expose no general navigation, code execution, cookies or send command.

## Facebook Marketplace

Open the tab from the panel. Choose the location, rental type, price and filters on the site. Return to the panel, click **Review listings** and select results to import. Up to 50 rendered item links are considered. Cards retain title, text, link and a cover URL where available. Verify monthly rates independently. Scroll the site and repeat for more results.

## Boundaries

Chromium keeps a local profile in `.local/private-browser` excluded from Git and Docker. Exclude it from shared backups. Closing the panel does not sign out of the sites. Revoke access, sign out manually and close the window to disconnect an account. Use a separate installation per household. Previously imported messages stay in the catalog.

Site layouts may change. Review manually when the adapter cannot establish identity. Browser sending is not atomic. An outgoing echo means the text appeared in the UI and does not prove delivery. Check the site and Queue before doing anything after an uncertain attempt. Never retry blindly. Use only permitted access. Run `npm run test:browser` against intercepted synthetic pages without signing in.
