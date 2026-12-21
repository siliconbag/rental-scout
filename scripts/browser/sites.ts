import type { Page } from "playwright";
import { createHash } from "node:crypto";
import { marketplace } from "../../integrations/marketplace.ts";
export const sites = {
  zalo: "https://chat.zalo.me/",
  messenger: "https://www.facebook.com/messages/",
  marketplace: "https://www.facebook.com/marketplace/",
};
export type Site = keyof typeof sites;
export type Channel = Exclude<Site, "marketplace">;
export function allowed(site: Site, href: string) {
  const u = new URL(href);
  if (u.protocol !== "https:" || u.port || u.username || u.password)
    return false;
  const fb = ["www.facebook.com", "facebook.com"].includes(u.hostname);
  if (site === "zalo") return u.hostname === "chat.zalo.me";
  if (site === "marketplace")
    return fb && u.pathname.startsWith("/marketplace/");
  return (
    ((fb && u.pathname.startsWith("/messages/")) ||
      ["www.messenger.com", "messenger.com"].includes(u.hostname)) &&
    /\/t\/[\w.-]+\/?$/.test(u.pathname)
  );
}
export class Hold extends Error {}
const digest = (parts: unknown) =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);
export const threadKey = (channel: Channel, id: string) =>
  "web:" + digest([channel, id]);
export async function chat(page: Page, channel: Channel, limit = 12) {
  if (!allowed(channel, page.url())) throw new Hold("login");
  const data = await page.evaluate(
    ({ channel, limit }) => {
      const shown = (e: Element) =>
        !!e.getClientRects().length &&
        getComputedStyle(e).visibility !== "hidden";
      const all = (root: ParentNode, sel: string) =>
        Array.from(root.querySelectorAll<HTMLElement>(sel)).filter(shown);
      const clean = (s?: string | null) => s?.trim().replace(/\s+/g, " ") || "";
      const text = (e: HTMLElement) => e.innerText.trim();
      const z = channel === "zalo";
      if (
        all(
          document,
          "input[type=password], [role=alertdialog], [role=dialog][aria-modal=true]",
        ).length ||
        (z &&
          /Bạn đang mở Zalo trên một Tab khác|Nhấn kích hoạt để sử dụng trên Tab này/.test(
            document.body.innerText,
          ))
      )
        return;
      const selected = z
        ? all(document, ".conv-item.selected").map((x) =>
            x.closest<HTMLElement>("[anim-data-id]"),
          )
        : all(
            document,
            '[role="log"],[role="main"] [role="grid"][aria-label]',
          ).filter((x) => !x.closest('[role="navigation"]'));
      if (selected.length !== 1 || !selected[0]) return;
      const root = selected[0];
      const id = z
        ? root.getAttribute("anim-data-id")
        : location.pathname.match(/\/t\/([\w.-]+)\/?$/)?.[1];
      const name = clean(
        z
          ? root.querySelector(".conv-item-title__name")?.textContent
          : root
              .getAttribute("aria-label")
              ?.replace(
                /^(?:Messages (?:with|in)|Chat with|Tin nhắn với|Сообщения с|Чат с)\s*/i,
                "",
              ),
      );
      if (
        !id ||
        !name ||
        name.length > 200 ||
        /^(Messages|Chats|Messenger|Tin nhắn|Сообщения)$/i.test(name)
      )
        return;
      const editor = z
        ? "#richInput"
        : '[role="textbox"][contenteditable="true"]';
      const controls = all(document, editor);
      if (controls.length !== 1) return;
      const input = controls[0];
      const nodes = z
        ? all(document, '[id^="bb_msg_id_"]')
        : all(root, '[role="row"]');
      if (!nodes.length) return;
      const turns = nodes.slice(-limit).map((e) => {
        const qid = e.querySelector("[data-qid]")?.getAttribute("data-qid");
        const key = qid?.match(/@\d+_(\d+)_([^_]+)$/);
        const label = clean(
          e.getAttribute("aria-label") ||
            e.querySelector("[aria-label]")?.getAttribute("aria-label"),
        );
        const body = text(
          e.querySelector<HTMLElement>(
            z ? ".text-message, .text-message__text" : '[dir="auto"]',
          ) || e,
        );
        const stamp = e.querySelector("time")?.getAttribute("datetime") || "";
        let direction: "in" | "out" | "?" = "?";
        if (z && key?.[2] === id) direction = key[1] === "0" ? "out" : "in";
        if (!z) {
          const sender = (label + " " + text(e).split("\n")[0]).toLowerCase();
          const own =
            /^(?:(?:[^,]{1,30}, )?(?:you sent|you:|bạn đã gửi|bạn:|вы отправили|вы:))|^(?:you|bạn|вы)$/i;
          if (own.test(label) || own.test(text(e).split("\n")[0]))
            direction = "out";
          else if (
            sender.includes(name.toLowerCase()) &&
            (label.toLowerCase().includes(name.toLowerCase()) ||
              clean(text(e).split("\n")[0]) === name)
          )
            direction = "in";
        }
        return {
          direction,
          body,
          stamp,
          id: z ? e.id : e.getAttribute("data-message-id") || "",
          wrong: !!(z && key && key[2] !== id),
        };
      });
      const win = window as Window & { scoutTouched?: boolean };
      return {
        url: location.href,
        name,
        id,
        editor,
        turns,
        draft: text(input),
        focused: !!win.scoutTouched,
      };
    },
    { channel, limit },
  );
  if (
    !data ||
    !allowed(channel, data.url) ||
    data.url !== page.url() ||
    data.turns.some((x) => x.wrong)
  )
    throw new Hold("layout");
  const thread = threadKey(channel, data.id);
  const turns = data.turns.map((t) => ({
    externalId:
      "ui-" + digest([thread, t.id || [t.direction, t.stamp, t.body]]),
    direction: t.direction,
    body: t.body,
  }));
  const last = turns.at(-1)!;
  if (
    !last.body ||
    last.body.length > 8000 ||
    new Set(turns.map((t) => t.externalId)).size !== turns.length
  )
    throw new Hold("ambiguous");
  return {
    channel,
    thread,
    agent: data.name,
    turns,
    head: last.externalId,
    draft: data.draft,
    focused: data.focused,
    editor: data.editor,
  };
}
export type View = Awaited<ReturnType<typeof chat>>;
export function compare(before: View, after: View, expectedDraft = "") {
  if (
    before.thread !== after.thread ||
    before.agent !== after.agent ||
    before.channel !== after.channel
  )
    throw new Hold("changed");
  if (after.focused || after.draft !== expectedDraft) throw new Hold("busy");
  const i = after.turns.findIndex((x) => x.externalId === before.head);
  const previous = before.turns.at(-1)!;
  if (
    i < 0 ||
    after.turns[i].body !== previous.body ||
    previous.direction !== after.turns[i].direction
  )
    throw new Hold("changed");
  return after.turns.slice(i + 1);
}
// No browser storage or private network API access. Read visible result cards only.
export async function market(page: Page) {
  if (!allowed("marketplace", page.url())) throw new Hold("login");
  const data = await page.evaluate(() => ({
    url: location.href,
    rows: Array.from(
      document.querySelectorAll<HTMLAnchorElement>(
        'a[href*="/marketplace/item/"]',
      ),
    )
      .filter(
        (x) =>
          x.getClientRects().length &&
          !x.closest("[role=log],[role=navigation]"),
      )
      .slice(0, 50)
      .map((x) => ({
        url: x.href,
        description: x.innerText.trim().slice(0, 1000),
        title: (
          x.querySelector("img")?.alt ||
          x.innerText.trim().split("\n").slice(1).join(" ") ||
          x.innerText
        )
          .trim()
          .slice(0, 200),
        photo: x.querySelector("img")?.currentSrc,
      })),
  }));
  if (!allowed("marketplace", data.url) || data.url !== page.url())
    throw new Hold("changed");
  const items = new Map<string, ReturnType<typeof marketplace>>();
  for (const x of data.rows) {
    if (!x.title) continue;
    try {
      const a = marketplace({
        ...x,
        photos: x.photo?.startsWith("https://") ? [x.photo] : [],
      });
      items.set(a.externalId, a);
    } catch {
      continue;
    }
  }
  if (!items.size) throw new Hold("layout");
  return Array.from(items.values());
}
