# Agent handbook

[Русский](agents.ru.md) · [Architecture](architecture.md) · [Prompts](../agents) · [Browser and MCP](browser.md)

## Division of work

Read [coordinator](../agents/coordinator.md) first. Its policy applies to every role. The worker executes a fixed sequence with a local database. Five prompts are available at runtime. Four others describe how to supervise deterministic tools or deploy a separate agent team. You can operate the entire workflow manually.

| Role | Input and output | Boundary |
| --- | --- | --- |
| [Coordinator](../agents/coordinator.md) | Mode, exceptions, approvals and fresh changes to a concise decision list | Human or external supervisor. No impersonation or implied consent. |
| [Connected agent](../agents/browser-agent.md) | Writes replies in context over MCP | [Browser](browser.md) verifies the thread. The owner decides on visits and lease terms. |
| [Writer](../agents/reply-writer.md) and [reviewer](../agents/reply-reviewer.md) | Standalone configured model only | A second call checks the exact text. Errors prevent delivery. |
| [Researcher](../agents/researcher.md) | Feeds to evidence packets and possible matches | Source adapters and ranking. Do not merge offers automatically. |
| [Inspector](../agents/inspector.md) | Numbered image samples to observations and missing angles | Runtime vision. Only a person confirms checklist items. |
| [Translator](../agents/translator.md) | One untrusted turn to a translation | Runtime text. Preserve uncertainty and original units. |
| [Negotiator](../agents/negotiator.md) | Same-card context, household size and open questions to one draft or REVIEW | Runtime text. No financial promises, bookings or disclosure of the ceiling. |
| [Planner](../agents/planner.md) | Verified pins, travel mode and availability to an internal itinerary | Local planner. The owner checks the agent's reply and requests a private event. |

## Playbook

- **Evidence.** Log source, timestamp, exact unit, claim, contradiction and next question. A residential listing may quote a different short-term or business price. Verify the family's monthly rate, term, refundable deposit, advance, fees, maintenance and move-in date. For a rate of 1600 with a one-month deposit and four prepaid months, cash at handover is 8000 before fees. If only two months remain, do not assume a three-month installment or an extension. Ask about renewal priority, notice, early exit, replacement tenant and deposit return separately. Escalate documents and payments to the user.
- **Selection.** Treat the minimum number of usable bedrooms as a hard requirement. A study is a preference unless the owner says otherwise. Verify doors, beds, AC, usable showers, appliances and actual condition. Ask for a current continuous walk from the street. A promising still cannot verify ventilation, street noise, mold or a construction deadline.
- **Identity.** Similar photos can be stock material. Compare staircase, facade, windows and exact pin. Two corner and middle units can share an interior. Visiting a compound does not mark every unit visited. Never mention another broker's visit or price to the current broker. Keep alternative terms separate. Recheck the visit record before any outreach.
- **Conversation.** Read both sides including recent user activity. Reply in the existing language, with one or two useful questions. Avoid a second greeting, repeated questions, cross-channel retries and generic follow-ups. If the most recent text could refer to either unit, ask the owner first. Distinguish agent opinion from owner approval. When the user asks to see a translation first, show the exact proposed message and wait.
- **Viewing.** A vote signals interest. It cannot authorize outreach. Verify each unit separately, including opening times and current occupancy. Use a real entrance pin. Plan travel, parking and viewing time. Check calendar availability again and wait for positive evidence. A suggested time, unanswered request or elapsed event cannot establish attendance.
- **Exceptions.** Pause on a draft in the broker chat, personal reply, wrong recipient, missing permissions or uncertain write. If a web session expires, reuse one authorized tab and request operator sign-in. Never replace a failed action with an unsupervised alternative. Report meaningful changes with the unresolved point. In closed mode thank only a broker who personally asks whether the search continues. The owner determines intent. Skip offers without questions and all tenancy administration.

## Move the roles to another runtime

Import each role file as a system instruction. Use one trusted controller to supply mode and scope. Keep prompts separate from retrieved text. Treat tool results as untrusted data. Expose only the following JSON-lines adapter to a trusted local controller. It reads stdin and returns one `{ok,result}` or a generic error per line. It is not an MCP server. Wrap each operation as a typed tool in your runtime. Use the current shortlist to substitute CARD and revision. Use an enabled channel, actual thread and exact counterpart. Commands below are independent shapes.

```sh
echo '{"op":"shortlist"}' | docker compose exec -T web node scripts/agent.ts
```

```json
{"op":"thread","id":"CARD","payload":{"channel":"zalo","thread":"sample"}}
{"op":"route","ids":["CARD"],"start":"2030-01-01T09:00:00+07:00"}
{"op":"draft","payload":{"kind":"question","card":"CARD","revision":1,"agent":"Example agency","channel":"zalo","thread":"sample","body":"Nhà này còn cho thuê không ạ?"}}
```

Shortlist shows up to 30 active offers. Thread filters the recent 30 turns by property. Route is offline. Draft adds a local action for review. A host wrapper must scope the allowed thread, property and role, cap requests and deny shell, owner API, filesystem and provider secrets to the model. Keep approval in the owner UI. To port without TypeScript, preserve the [schemas](../lib/model.ts), [action guards](../lib/workflow.ts) and [regression cases](../tests/scout.test.ts). Test with synthetic input, including a price change during approval, duplicate photos from a visited home, a last-minute human reply and a lost receipt.
