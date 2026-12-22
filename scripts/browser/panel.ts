import type { Page } from "playwright";
import type { Controller } from "./controller.ts";
import { Hold } from "./sites.ts";
import { z } from "zod/v4";

const channel = z.enum(["zalo", "messenger"]);
const request = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("open"),
    site: z.enum(["zalo", "messenger", "marketplace"]),
  }),
  z.object({ op: z.literal("status") }),
  z.object({ op: z.literal("check"), ch: channel }),
  z.object({
    op: z.literal("watch"),
    ch: channel,
    minutes: z.number().int().min(1).max(43200),
    include: z.array(z.string().trim().min(1).max(200)),
    exclude: z.array(z.string().trim().min(1).max(200)),
    discover: z.boolean(),
    autoReply: z.boolean().default(false),
    composeAI: z.boolean().default(false),
    agentReplies: z.boolean().default(false),
    ai: z.boolean(),
    mcp: z.boolean(),
  }),
  z.object({ op: z.literal("stop"), ch: channel.optional() }),
  z.object({ op: z.literal("preview"), ch: channel }),
  z.object({
    op: z.literal("handoff"),
    ch: channel,
    card: z.string(),
    ai: z.boolean(),
    history: z.boolean(),
    manual: z.string(),
    mcp: z.boolean(),
    newTitle: z.string().max(200),
  }),
  z.object({
    op: z.literal("deliver"),
    ch: channel,
    id: z.string(),
    body: z.string(),
  }),
  z.object({ op: z.literal("scan") }),
  z.object({ op: z.literal("import"), ids: z.array(z.string()).max(50) }),
]);

export async function panel(
  page: Page,
  controller: Controller,
  catalog: string,
  language: string,
) {
  const origin = "http://rental-scout.invalid/";
  await page.route("**/*", (r) =>
    r.request().url() === origin
      ? r.fulfill({ contentType: "text/html; charset=utf-8", body: html })
      : r.abort(),
  );
  await page.exposeBinding("scout", async ({ frame }, raw) => {
    if (frame !== page.mainFrame() || frame.url() !== origin)
      return { error: "policy" };
    try {
      const r = request.parse(raw);
      switch (r.op) {
        case "status":
          return await controller.summary();
        case "open":
          return await controller.open(r.site);
        case "stop":
          return r.ch ? controller.stop(r.ch) : controller.stopAll();
        case "preview":
          return await controller.preview(r.ch);
        case "watch":
          return await controller.watch(r.ch, r);
        case "check":
          if (!controller.watches.has(r.ch)) throw new Hold("expired");
          void controller.tick(r.ch, true);
          return;
        case "handoff":
          return await controller.handoff(
            r.ch,
            r.card,
            r.ai,
            r.history,
            r.manual,
            r.mcp,
            r.newTitle,
          );
        case "deliver":
          return await controller.deliver(r.ch, r.id, r.body);
        case "scan":
          return await controller.scan();
        case "import":
          return await controller.importMarket(r.ids);
      }
    } catch (e) {
      return { error: e instanceof Hold ? e.message : "review" };
    }
  });
  await page.goto(origin);
  await page.evaluate(render, { catalog, language });
  await page.bringToFront();
}

const html = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Rental Scout · Browser</title>
<style>
*{box-sizing:border-box}body{background:#f1f4ee;color:#17352e;font:16px/1.5 system-ui;margin:auto;padding:clamp(18px,4vw,52px);max-width:1040px}
header,.row{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
header{position:sticky;top:0;background:#f1f4ee;padding:12px 0;z-index:1}
header strong{font-size:20px}h1{font-size:clamp(26px,4vw,39px);line-height:1.08;letter-spacing:-1px;margin:26px 0 8px}h2{font-size:19px;margin:0}
p{margin:8px 0 16px;white-space:pre-wrap;overflow-wrap:anywhere}small{color:#4c665f}
section,article{padding:22px;background:white;border-radius:18px;border:1px solid #dce5df;margin:14px 0}
section.live{border:2px solid #168465;background:#effff6}
button,select{font:inherit;border:1px solid #c7d6cf;border-radius:10px;padding:9px 14px;background:white;color:inherit;cursor:pointer;max-width:100%}
button:hover{box-shadow:0 0 0 2px #338a7138}button:disabled{opacity:.45;cursor:wait}
.primary{background:#135d4c;color:white;border-color:#135d4c}
.stop{color:#a03f28;border-color:#e9b9aa;background:#fff8ef}
label{display:block;padding:8px 0;overflow-wrap:anywhere}input{accent-color:#135d4c}
#notice{color:#9e3921;font-weight:600}pre{white-space:pre-wrap;max-height:240px;overflow:auto;background:#eef3f0;padding:12px;border-radius:9px;overflow-wrap:anywhere;font:inherit}
article:empty{display:none}a{color:inherit}button+button{margin-left:5px}
</style>
<header><strong>⌂ Rental Scout</strong><div id="tools"></div></header><main></main><p id="notice" role="status"></p><article></article>`;

type Summary = Awaited<ReturnType<Controller["summary"]>>;
function render({ catalog, language }: { catalog: string; language: string }) {
  const call = (window as unknown as { scout: (r: object) => Promise<any> })
    .scout;
  let ru = language === "ru";
  const t = (en: string, r: string) => (ru ? r : en);
  const box = document.querySelector("article")!,
    main = document.querySelector("main")!,
    notice = document.getElementById("notice")!,
    tools = document.getElementById("tools")!;
  function add<K extends keyof HTMLElementTagNameMap>(
    parent: HTMLElement,
    tag: K,
    label = "",
    style = "",
  ) {
    const node = document.createElement(tag);
    node.textContent = label;
    node.className = style;
    parent.append(node);
    return node;
  }
  function button(
    parent: HTMLElement,
    label: string,
    act: () => Promise<unknown>,
    style = "",
  ) {
    const b = add(parent, "button", label, style);
    b.onclick = async () => {
      b.disabled = true;
      notice.textContent = "";
      try {
        await act();
      } catch (e) {
        notice.textContent = explain(e instanceof Error ? e.message : "review");
      } finally {
        b.disabled = false;
      }
    };
    return b;
  }
  function explain(key: string) {
    const text: Record<string, string> = {
      layout: t(
        "Check login, activation, one open conversation and the last message. Unrecognized layout. No sending.",
        "Проверьте вход и активацию. Откройте один диалог и прокрутите вниз. Интерфейс не распознан, отправка остановлена.",
      ),
      login: t(
        "Open the correct service and sign in first.",
        "Сначала откройте сервис и войдите в аккаунт.",
      ),
      policy: t(
        "Check search mode and enabled channels.",
        "Проверьте режим поиска и разрешенные каналы.",
      ),
      changed: t(
        "The conversation changed. Review again.",
        "Диалог изменился. Проверьте его заново.",
      ),
      ambiguous: t(
        "Message identity or direction unclear. Check manually.",
        "Не удалось различить сообщения или определить отправителя. Проверьте вручную.",
      ),
      busy: t(
        "User input, active chat or draft. Control returned.",
        "Активный чат, ввод пользователя или черновик. Управление возвращено.",
      ),
      uncertain: t(
        "Check Queue and delivery manually. Do not retry.",
        "Проверьте очередь и доставку вручную. Не повторяйте отправку.",
      ),
      review: t(
        "Check the catalog, conversation and permissions manually.",
        "Проверьте каталог, переписку и разрешения вручную.",
      ),
      expired: t(
        "Access ended. Review the chat to reconnect.",
        "Доступ завершен. Для подключения проверьте чат.",
      ),
      sync: t("Importing…", "Импорт…"),
      sent: t("Outgoing message seen", "Исходящее сообщение видно в чате"),
      watch: t("Watching", "Наблюдение"),
      translated: t("Translated", "Переведено"),
      draft: t("Draft in Queue", "Черновик в очереди"),
      stopped: t("You have control", "Управление у вас"),
    };
    return text[key] || text.review;
  }
  async function ask(r: object) {
    const x = await call(r);
    if (x?.error) throw Error(x.error);
    return x;
  }
  function check(parent: HTMLElement, text: string) {
    const label = add(parent, "label"),
      input = add(label, "input");
    input.type = "checkbox";
    label.append(" " + text);
    return input;
  }
  let revision = 0;
  async function stop(ch?: string) {
    revision++;
    box.replaceChildren();
    await ask({ op: "stop", ch });
    await refresh();
  }
  async function preview(ch: string, s: Summary) {
    const ticket = ++revision;
    box.replaceChildren();
    const v: Awaited<ReturnType<Controller["preview"]>> = await ask({
      op: "preview",
      ch,
    });
    if (ticket !== revision) return;
    add(box, "h2", ch + " · " + v.agent);
    add(
      box,
      "p",
      t(
        "Only grant a one-to-one rental conversation. Check the sender and the latest text.",
        "Передавайте только личный диалог об аренде. Проверьте имя и последнюю реплику.",
      ),
    );
    const labels = { in: "←", out: "→", "?": "?" };
    const show = add(
      box,
      "pre",
      v.turns.map((x) => labels[x.direction] + " " + x.body).join("\n"),
    );
    show.scrollTop = show.scrollHeight;
    const select = add(box, "select");
    add(select, "option", t("Choose a property", "Выберите дом")).value = "";
    for (const c of s.cards)
      add(
        select,
        "option",
        (c.archived ? "[×] " : c.viewed ? "[✓] " : "") +
          c.title +
          " · " +
          c.id.slice(-6),
      ).value = c.id;
    const newTitle = add(box, "input");
    newTitle.placeholder = t(
      "Or type a title to create a new listing",
      "Или дайте название новому дому",
    );
    newTitle.maxLength = 200;
    newTitle.style.cssText =
      "font:inherit;padding:10px;width:100%;margin:10px 0;border:1px solid #c7d6cf;border-radius:9px";
    newTitle.hidden = s.mode !== "search";
    select.onchange = () => {
      newTitle.hidden = !!select.value || s.mode !== "search";
    };
    const mcp = s.mcpEnabled
      ? check(
          box,
          t(
            "Let the connected MCP agent read these turns and draft replies",
            "Разрешить подключенному MCP-агенту читать эти реплики и готовить ответы",
          ),
        )
      : null;
    const manual = add(box, "select");
    manual.hidden = v.turns.at(-1)?.direction !== "?";
    add(
      manual,
      "option",
      t("Who sent the last turn?", "Кто написал последним?"),
    ).value = "";
    add(manual, "option", v.agent).value = "in";
    add(manual, "option", t("Me", "Я")).value = "out";
    const history = check(
      box,
      t(
        "Include all previewed turns about this home (default: last only)",
        "Включить все показанные сообщения об этом доме (по умолчанию только последнее)",
      ),
    );
    history.disabled = v.turns.some((x) => x.direction === "?");
    const ai = check(
      box,
      s.ai
        ? t(
            "Use configured AI for translation and drafts",
            "Использовать подключенный ИИ для перевода и черновиков",
          )
        : t(
            "AI is not configured. Local sync only.",
            "ИИ не подключен. Только локальная синхронизация.",
          ),
    );
    ai.disabled = !s.ai;
    add(
      box,
      "p",
      t(
        "New turns in this chat will be linked to this property. Stop before discussing a different home.",
        "Новые сообщения получат привязку к этому дому. Перед обсуждением другого дома верните управление.",
      ),
    );
    button(
      box,
      t("Hand over this chat", "Передать этот чат"),
      async () => {
        if (
          (!select.value && !newTitle.value.trim()) ||
          (!manual.hidden && !manual.value)
        )
          throw Error("review");
        await ask({
          op: "handoff",
          ch,
          card: select.value,
          ai: ai.checked,
          history: history.checked,
          manual: manual.value,
          mcp: mcp?.checked || false,
          newTitle: newTitle.value.trim(),
        });
        box.replaceChildren();
        await refresh();
      },
      "primary",
    );
    button(box, t("Cancel", "Отмена"), () => stop(ch));
    box.scrollIntoView({ block: "end" });
  }
  async function setup(ch: string, s: Summary) {
    revision++;
    box.replaceChildren();
    add(box, "h2", ch + " · " + t("Rental inbox", "Чаты по аренде"));
    add(
      box,
      "p",
      t(
        "The agent opens known rental threads and checks the inbox for new ones until you stop it or close the panel. Opening chats may mark them as read. Text goes to the local catalog without assigning a property.",
        "Агент открывает известные чаты по аренде и ищет новые до остановки или закрытия панели. Сайт может отметить сообщения прочитанными. Текст сохраняется локально без привязки к дому.",
      ),
    );
    const minutes = add(
      add(box, "label", t("Minutes between scans ", "Минут между проверками ")),
      "input",
    );
    minutes.type = "number";
    minutes.min = "1";
    minutes.max = "43200";
    minutes.value = "5";
    const discover = check(
      box,
      t(
        "Find new chats by catalog contact names or rental terms in titles and previews (may include unrelated chats)",
        "Искать новые чаты по именам из каталога или словам об аренде в названиях и последних репликах (возможны ложные совпадения)",
      ),
    );
    discover.checked = true;
    function names(label: string) {
      const el = add(add(box, "label", label), "textarea");
      el.style.cssText =
        "display:block;width:100%;font:inherit;padding:6px;border-radius:8px";
      el.rows = 2;
      return () =>
        el.value
          .split("\n")
          .map((v) => v.trim())
          .filter(Boolean);
    }
    const include = names(
      t(
        "Also include these names, one per line",
        "Также включить по имени, по одному в строке",
      ),
    );
    const exclude = names(
      t(
        "Always skip these names, one per line",
        "Всегда пропускать эти имена, по одному в строке",
      ),
    );
    const auto = check(
      box,
      t(
        "Send routine replies automatically in search mode",
        "Отвечать самостоятельно на обычные сообщения в режиме поиска",
      ),
    );
    auto.disabled = s.mode !== "search";
    add(
      box,
      "small",
      t(
        "After the first scan, reply in threads linked to one eligible property or explicitly included above by exact name. Use unique names only. Replies can share bedroom and bathroom requirements and ask about availability, photos, condition and location. Viewing requests and rental terms pause the chat in Queue.",
        "После первого обхода агент отвечает в чатах с одной подходящей карточкой или с точным именем из списка включений выше. Указывайте только уникальные имена. Агент может назвать минимум спален и санузлов, спросить о наличии, фото, состоянии и расположении. Просмотры и условия аренды попадут в «Очередь». До вашего решения чат будет на паузе.",
      ),
    );
    const writer = add(
      add(box, "label", t("Who replies? ", "Кто отвечает? ")),
      "select",
    );
    if (s.mcpEnabled)
      add(
        writer,
        "option",
        t("Connected agent via MCP", "Подключенный агент через MCP"),
      ).value = "agent";
    if (s.ai)
      add(
        writer,
        "option",
        t("Configured AI model", "Настроенная модель ИИ"),
      ).value = "compose";
    add(writer, "option", t("Offline phrases", "Локальные фразы")).value =
      "local";
    const description = add(box, "p");
    const ai =
      s.ai &&
      check(
        box,
        t(
          "Translate latest incoming text using the configured model",
          "Переводить последнюю входящую реплику через подключенную модель",
        ),
      );
    const mcp =
      s.mcpEnabled &&
      check(
        box,
        t(
          "Share the latest 12 visible turns of each matching chat with the MCP agent",
          "Открыть MCP-агенту до 12 последних видимых сообщений каждого подходящего диалога",
        ),
      );
    function updateMode() {
      writer.disabled = !auto.checked;
      if (mcp)
        mcp.parentElement!.hidden = auto.checked && writer.value === "agent";
      description.textContent = !auto.checked
        ? t(
            "Read only. Routine replies are off.",
            "Только чтение. Автоответы выключены.",
          )
        : writer.value === "agent"
          ? t(
              "The connected agent can read 12 recent turns per matching chat and send its own replies. No separate model needed.",
              "Подключенный агент сможет читать 12 последних реплик каждого подходящего чата и отправлять свои ответы. Отдельная модель не нужна.",
            )
          : writer.value === "compose"
            ? t(
                "The model receives new messages, up to 12 prior turns and selected housing facts. A second call checks the wording.",
                "Модель получает новые сообщения, до 12 предыдущих реплик и отдельные параметры жилья. Второй вызов проверяет текст.",
              )
            : t(
                "Local phrases only. For free writing, connect an MCP agent or set SCOUT_AI_URL and SCOUT_MODEL.",
                "Только локальные фразы. Для свободных ответов подключите агента через MCP или задайте SCOUT_AI_URL и SCOUT_MODEL.",
              );
    }
    auto.onchange = writer.onchange = updateMode;
    updateMode();
    button(
      box,
      t("Start monitoring", "Начать наблюдение"),
      async () => {
        if (!minutes.value || !minutes.reportValidity()) return;
        await ask({
          op: "watch",
          ch,
          minutes: Number(minutes.value),
          include: include(),
          exclude: exclude(),
          discover: discover.checked,
          autoReply: auto.checked,
          composeAI: auto.checked && writer.value === "compose",
          agentReplies: auto.checked && writer.value === "agent",
          ai: ai && ai.checked,
          mcp:
            (auto.checked && writer.value === "agent") || (mcp && mcp.checked),
        });
        box.replaceChildren();
        await refresh();
      },
      "primary",
    );
    button(box, t("Cancel", "Отмена"), () => stop(ch));
    box.scrollIntoView({ block: "start" });
  }
  async function scan() {
    const ticket = ++revision;
    box.replaceChildren();
    const rows: Awaited<ReturnType<Controller["scan"]>> = await ask({
      op: "scan",
    });
    if (ticket !== revision) return;
    add(
      box,
      "h2",
      t("Select the rentals to import", "Выберите объявления для импорта"),
    );
    add(
      box,
      "p",
      t(
        "Price stays in the description until monthly terms are verified.",
        "Цена остается в описании до проверки месячной ставки.",
      ),
    );
    const choices = rows.map((x) => ({
      id: x.id,
      input: check(box, x.title + " · " + x.description),
    }));
    button(
      box,
      t("Import selected", "Импортировать выбранные"),
      async () => {
        const result = await ask({
          op: "import",
          ids: choices.filter((x) => x.input.checked).map((x) => x.id),
        });
        box.replaceChildren();
        add(
          box,
          "p",
          t("Added / updated", "Добавлено / обновлено") +
            " · " +
            result.added +
            " / " +
            result.changed,
        );
        await refresh();
      },
      "primary",
    );
    box.scrollIntoView({ block: "start" });
  }
  let serial = 0;
  async function refresh() {
    const seq = ++serial,
      s: Summary = await ask({ op: "status" });
    if (seq !== serial) return;
    tools.replaceChildren();
    main.replaceChildren();
    button(tools, ru ? "EN" : "RU", async () => {
      ru = !ru;
      box.replaceChildren();
      await refresh();
    });
    button(
      tools,
      t("Take back all", "Вернуть все управление"),
      () => stop(),
      "stop",
    );
    add(main, "h1", t("Browser handoff", "Управление браузером"));
    add(
      main,
      "p",
      t(
        "Sign in yourself and return here. Monitor rental chats or review a specific conversation. Closing this tab ends access.",
        "Войдите сами и вернитесь сюда. Включите наблюдение за чатами по аренде или выберите отдельный диалог. Закрытие панели завершает доступ.",
      ),
    );
    add(
      main,
      "small",
      t("Catalog in your regular browser", "Каталог в вашем обычном браузере") +
        " · " +
        catalog +
        " · " +
        s.mode,
    );
    for (const x of s.sessions) {
      const section = add(main, "section", "", x.name || x.watch ? "live" : ""),
        row = add(section, "div", "", "row"),
        ch = x.channel;
      add(row, "h2", ch === "zalo" ? "Zalo" : "Facebook Messenger");
      if (x.watch) {
        const w = x.watch;
        button(
          row,
          t("Stop monitoring", "Остановить наблюдение"),
          () => stop(ch),
          "stop",
        );
        const when = (n: number) => new Date(n).toLocaleString();
        add(
          section,
          "p",
          (w.busy
            ? t("Checking…", "Проверяю…")
            : t("Next check ", "Следующая проверка ") + when(w.next)) +
            (w.mcp ? " · MCP" : ""),
        );
        add(
          section,
          "p",
          t("Chats checked ", "Проверено чатов ") +
            w.checked +
            t(" · New messages ", " · Новых сообщений ") +
            w.received +
            t(" · Review manually ", " · Проверить вручную ") +
            w.review,
        );
        add(
          section,
          "small",
          t("Interval in minutes ", "Интервал в минутах ") +
            w.minutes +
            (w.last
              ? t(" · Last scan ", " · Последний обход ") + when(w.last)
              : ""),
        );
        if (w.autoReply)
          add(
            section,
            "p",
            t(
              "Automatic replies enabled · Sent this session ",
              "Автоответы включены · Отправлено за сеанс ",
            ) +
              w.sent +
              (w.agentReplies
                ? t(" · Connected agent", " · Подключенный агент")
                : w.composeAI
                  ? t(" · AI writing", " · Ответы с ИИ")
                  : t(" · Offline phrases", " · Локальные фразы")) +
              t(" · Sent to Queue ", " · Передано в очередь ") +
              w.decisions,
          );
        if (w.issues.length) add(section, "p", w.issues.join(" · "));
        if (!w.busy)
          button(section, t("Check now", "Проверить сейчас"), async () => {
            await ask({ op: "check", ch });
            await refresh();
          });
      } else if (x.name) {
        button(
          row,
          t("Take back", "Вернуть управление"),
          () => stop(ch),
          "stop",
        );
        add(
          section,
          "p",
          x.name +
            (x.mcp ? " · MCP" : "") +
            " · " +
            s.cards.find((c) => c.id === x.card)?.title +
            " · " +
            explain(x.note || "watch"),
        );
        add(
          section,
          "small",
          t(
            "Checks every 30 seconds until stopped",
            "Проверка каждые 30 секунд до остановки",
          ),
        );
        const a = x.pending;
        if (a) {
          add(section, "pre", a.body);
          button(
            section,
            t("Send approved text", "Отправить согласованный текст"),
            async () => {
              if (
                confirm(
                  t("Send now to ", "Отправить сейчас получателю ") +
                    a.agent +
                    "?\n\n" +
                    a.body,
                )
              ) {
                await ask({ op: "deliver", ch, id: a.id, body: a.body });
                await refresh();
              }
            },
            "primary",
          );
        }
      } else {
        const buttons = add(row, "div");
        button(buttons, t("Open tab", "Открыть вкладку"), () =>
          ask({ op: "open", site: ch }),
        );
        button(buttons, t("Review chat", "Проверить чат"), () =>
          preview(ch, s),
        );
        button(
          buttons,
          t("Monitor rentals", "Следить за арендой"),
          () => setup(ch, s),
          "primary",
        );
        add(
          section,
          "small",
          s.channels.includes(ch)
            ? explain(x.note || "stopped")
            : explain("policy"),
        );
      }
    }
    const m = add(main, "section"),
      row = add(m, "div", "", "row");
    add(row, "h2", "Facebook Marketplace");
    const b = add(row, "div");
    button(b, t("Open tab", "Открыть вкладку"), () =>
      ask({ op: "open", site: "marketplace" }),
    );
    button(b, t("Review listings", "Проверить выдачу"), scan, "primary");
    add(
      m,
      "small",
      t(
        "Set your search filters there, then import selected results.",
        "Настройте фильтры на сайте, затем импортируйте выбранные результаты.",
      ),
    );
  }
  async function retry() {
    try {
      await refresh();
    } catch {
      notice.textContent = explain("review");
    }
  }
  void retry();
  setInterval(retry, 5000);
}
