"use client";
import { useState, useEffect, useRef } from "react";
import type { Snapshot } from "../lib/api";
import MapView from "./map";
type Row = Snapshot["cards"][number];
const media = (name: string) =>
  name.startsWith("https:")
    ? name
    : "/api/media?file=" + encodeURIComponent(name);
const maps = (l: Row) =>
  "https://www.google.com/maps/search/?api=1&query=" +
  encodeURIComponent(l.point?.join(",") || l.street || l.title);
const value = (l: Row) => l.residentPrice ?? l.price;
export default function Workspace() {
  const [data, set] = useState<Snapshot>(),
    [view, select] = useState("Explore"),
    [query, search] = useState(""),
    [id, choose] = useState(""),
    [notice, say] = useState(""),
    [busy, wait] = useState(false),
    [selection, pick] = useState<string[]>([]),
    [lang, switchLang] = useState(""),
    [sort, order] = useState("rank"),
    [plan, setPlan] = useState(""),
    [thread, setThread] = useState(""),
    [body, write] = useState("");
  const modal = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!notice || notice.startsWith("Error")) return;
    const timer = setTimeout(() => say(""), 3500);
    return () => clearTimeout(timer);
  }, [notice]);
  async function refresh() {
    try {
      const r = await fetch("/api/scout", { cache: "no-store" });
      if (!r.ok) throw Error();
      set(await r.json());
    } catch {
      say("Cannot load workspace. Check credentials and configuration.");
    }
  }
  useEffect(() => {
    refresh();
    choose(new URLSearchParams(location.search).get("id") || "");
    const timer = setInterval(() => {
      if (!document.hidden) refresh();
    }, 60000);
    return () => clearInterval(timer);
  }, []);
  const l = data?.cards.find((x) => x.id === id);
  useEffect(() => {
    if (l) modal.current?.showModal();
    else modal.current?.close();
  }, [!!l]);
  function open(value: string) {
    say("");
    modal.current?.scrollTo(0, 0);
    choose(value);
    history.replaceState(null, "", value ? "?id=" + value : location.pathname);
  }
  const ru = (lang || data?.config.language) === "ru",
    t = (en: string, r: string) => (ru ? r : en);
  async function send(op: string, params: object = {}) {
    if (busy) return;
    wait(true);
    say("");
    try {
      const res = await fetch("/api/scout", {
        method: "POST",
        headers: { "content-type": "application/json", "x-scout": "1" },
        body: JSON.stringify({ op, ...params }),
      });
      const j = await res.json();
      if (!res.ok) throw Error(j.error);
      if (op === "plan")
        setPlan(
          j.result.route
            .map(
              (r: {
                id: string;
                start: string;
                end: string;
                minutes: number;
                estimate: boolean;
                conflict: boolean;
              }) =>
                (data?.cards.find((l) => l.id === r.id)?.title || "") +
                " · " +
                date(r.start) +
                " / " +
                r.minutes +
                " min " +
                (r.estimate ? "≈" : "") +
                (r.conflict ? " ⚠ conflict" : ""),
            )
            .join("\n") +
            "\n" +
            (j.result.calendarChecked
              ? t("Calendar checked", "Календарь проверен")
              : t("Local estimates only", "Только локальный расчет")),
        );
      else if (op === "suggest")
        say(t("Review in Queue", "Проверьте в очереди"));
      else
        say(
          op === "run" || op === "import" || op === "inspect"
            ? JSON.stringify(j.result)
            : t("Saved", "Сохранено"),
        );
      await refresh();
      return true;
    } catch (e) {
      say(String(e));
      await refresh();
      return false;
    } finally {
      wait(false);
    }
  }
  function date(d: string) {
    return new Date(d).toLocaleString(ru ? "ru" : "en-GB", {
      timeZone: data?.config.timezone,
      dateStyle: "short",
      timeStyle: "short",
    });
  }
  function money(n?: number | null, currency = data?.config.currency) {
    return n == null
      ? "?"
      : new Intl.NumberFormat(ru ? "ru" : "en-GB", {
          style: "currency",
          currency: currency!,
          maximumFractionDigits: 0,
        }).format(n);
  }
  const status =
    notice || busy ? (
      <button className="notice" onClick={() => say("")}>
        {busy ? t("Working…", "Подождите…") : notice + " ×"}
      </button>
    ) : null;
  if (!data)
    return (
      <main>
        <h1>Rental Scout</h1>
        {status || "…"}
      </main>
    );
  const {
    config: c,
    user,
    cards,
    votes,
    prices,
    comments,
    actions,
    decisions,
    messages,
    events,
  } = data;
  const archive = (x: Row) => x.archived || x.reasons.length > 0;
  const active = cards.filter((x) => !archive(x) && !x.viewed);
  const recent = active
    .filter((x) => Date.now() - Date.parse(x.created) < c.newDays * 86400000)
    .sort((a, b) => b.created.localeCompare(a.created));
  const groups: Record<string, Row[]> = {
    Explore: active,
    New: recent,
    Compare: cards.filter((x) => x.matches.length),
    Visited: cards.filter((x) => x.viewed),
    Archive: cards.filter(archive),
    Map: active,
  };
  const labels: Record<string, string> = {
    Explore: "Подборка",
    New: "Новые",
    Compare: "Дубли",
    Visited: "Посмотрели",
    Archive: "Архив",
    Map: "Карта",
    Inbox: "Диалоги",
    Queue: "Очередь",
    Activity: "Журнал",
  };
  const items = (groups[view] || []).filter((x) =>
    [x.title, x.street, x.area, ...x.tags, x.contact]
      .join(" ")
      .toLowerCase()
      .includes(query.toLowerCase()),
  );
  if (view !== "New" && sort === "price")
    items.sort((a, b) => (value(a) ?? Infinity) - (value(b) ?? Infinity));
  const msg = messages.find(
    (m) => JSON.stringify([m.channel, m.thread]) === thread,
  );
  const logs = messages
    .filter((m) => m.channel === msg?.channel && m.thread === msg?.thread)
    .reverse();
  const patch = (patch: object) =>
    send("review", { id, revision: l?.revision, patch });
  return (
    <main lang={ru ? "ru" : "en"}>
      <header>
        <strong>
          <b>⌂</b> Rental Scout
        </strong>
        <div className="line">
          <small>
            {user.name} · {c.mode}
          </small>
          <button onClick={() => switchLang(ru ? "en" : "ru")}>
            {ru ? "EN" : "RU"}
          </button>
          <button onClick={refresh}>↻</button>
          {user.owner && (
            <button disabled={busy} className="cta" onClick={() => send("run")}>
              {t("Run cycle", "Запустить цикл")}
            </button>
          )}
        </div>
      </header>
      <section className="intro">
        <div>
          <small>
            {c.country} / {c.city} · {c.timezone}
          </small>
          <h1>{t("Find your next home", "Поиск жилья")}</h1>
          <p>
            {c.bedrooms}+ {t("bedrooms", "спальни")} · {c.bathrooms}+{" "}
            {t("bathrooms", "санузла")} · {t("up to", "до")} {money(c.budget)} /{" "}
            {t("month", "мес.")}
          </p>
        </div>
        <input
          type="search"
          placeholder={t("Search area, tag, street…", "Район, тег, улица…")}
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      </section>
      <nav>
        {[
          ...Object.keys(groups),
          ...(user.owner ? ["Inbox", "Queue", "Activity"] : []),
        ].map((k) => (
          <button key={k} data-on={view === k} onClick={() => select(k)}>
            {ru ? labels[k] : k}{" "}
            <small>
              {groups[k]?.length ??
                (k === "Queue"
                  ? decisions.length +
                    actions.filter((a) => a.state === "draft").length
                  : "")}
            </small>
          </button>
        ))}
      </nav>
      {!l && status}
      {!cards.length && (
        <section className="empty">
          <b>⌂</b>
          <h2>{t("A clean slate", "Каталог пока пуст")}</h2>
          <p>
            {t(
              "Import a JSON feed or try six illustrated examples.",
              "Импортируйте JSON или попробуйте шесть вымышленных примеров.",
            )}
          </p>
          {user.owner && (
            <button className="cta" onClick={() => send("demo")}>
              {t("Load demo", "Загрузить примеры")}
            </button>
          )}
        </section>
      )}
      {groups[view] && user.owner && (
        <details>
          <summary>
            {t("Import & route planner", "Импорт и маршрут")} ·{" "}
            {selection.length}
          </summary>
          <div className="stack">
            <form
              className="line"
              onSubmit={async (e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                try {
                  await send("import", {
                    source: f.get("source"),
                    items: JSON.parse(await (f.get("file") as File).text()),
                  });
                } catch {
                  say("Invalid JSON");
                }
              }}
            >
              <input name="source" required defaultValue="manual" />
              <input type="file" name="file" accept=".json" required />
              <button>{t("Import JSON", "Импорт JSON")}</button>
            </form>
            <p>
              {t(
                "Select cards with exact pins. Enter departure with UTC offset. Estimates do not reserve slots.",
                "Отметьте дома с точными метками. Укажите выезд со смещением UTC. Расчет не бронирует время.",
              )}
            </p>
            <form
              className="line"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                send("plan", {
                  ids: selection,
                  start: f.get("start"),
                  google: f.has("google"),
                  calendar: f.has("calendar"),
                });
              }}
            >
              <input
                required
                name="start"
                placeholder="2030-01-01T10:00:00+07:00"
              />
              <label>
                <input name="google" type="checkbox" /> Google Routes
              </label>
              <label>
                <input name="calendar" type="checkbox" /> Google Calendar
              </label>
              <button disabled={!selection.length}>
                {t("Plan route", "Рассчитать")}
              </button>
            </form>
            <p>{plan}</p>
            <button onClick={() => send("sheets")}>
              {t("Export to Google Sheets", "Выгрузить в Google Sheets")}
            </button>
          </div>
        </details>
      )}
      {view === "Map" ? (
        <MapView cards={items} open={open} tiles={c.mapTiles} ru={ru} />
      ) : groups[view] ? (
        <>
          {cards.length > 0 && (
            <div className="line between">
              <p>
                {items.length} {t("results", "объектов")}{" "}
                {view === "New"
                  ? " · " + c.newDays + " " + t("days", "дн.")
                  : ""}
              </p>
              {view !== "New" && (
                <select value={sort} onChange={(e) => order(e.target.value)}>
                  <option value="rank">
                    {t("Best match", "По предпочтениям")}
                  </option>
                  <option value="price">
                    {t("Lowest price", "Сначала дешевле")}
                  </option>
                </select>
              )}
            </div>
          )}
          <div className="grid">
            {items.map((x) => {
              const history = prices.filter((v) => v.card === x.id);
              return (
                <article key={x.id}>
                  <button className="card" onClick={() => open(x.id)}>
                    <div className="cover">
                      {x.photos[0] ? (
                        <img
                          alt={x.title}
                          loading="lazy"
                          src={media(x.photos[0])}
                        />
                      ) : (
                        <b>⌂</b>
                      )}
                      <span>
                        {x.reasons.join(" · ") ||
                          (x.viewed
                            ? t("Visited", "Посмотрели")
                            : x.matches.length
                              ? t("Compare", "Сверить")
                              : x.status)}
                      </span>
                    </div>
                    <section>
                      <small>
                        {x.area} · {x.source}
                      </small>
                      <h2>{x.title}</h2>
                      <p>
                        {x.beds ?? "?"} {t("beds", "спал.")} · {x.baths ?? "?"}{" "}
                        {t("baths", "сануз.")} · {x.score}{" "}
                        {t("points", "балл.")}
                      </p>
                      <strong>{money(value(x), x.currency)}</strong>{" "}
                      {history.length > 1 && (
                        <del>
                          {money(
                            history.at(-2)?.price,
                            history.at(-2)?.currency,
                          )}
                        </del>
                      )}
                      <div className="tags">
                        {x.tags.slice(0, 4).map((name, i) => (
                          <small key={i}>{name}</small>
                        ))}
                      </div>
                    </section>
                  </button>
                  {user.owner && (
                    <label className="pick">
                      <input
                        type="checkbox"
                        checked={selection.includes(x.id)}
                        onChange={() =>
                          pick(
                            selection.includes(x.id)
                              ? selection.filter((i) => i !== x.id)
                              : [...selection, x.id],
                          )
                        }
                      />
                      {t("Route", "Маршрут")}
                    </label>
                  )}
                </article>
              );
            })}
          </div>
        </>
      ) : null}
      {view === "Activity" &&
        events.map((x, i) => (
          <p key={i}>
            {date(x.at)} · {x.kind} · {x.ref} {x.detail}
          </p>
        ))}
      {view === "Inbox" && (
        <div className="stack">
          <details className="panel">
            <summary>
              {t(
                "Connect Zalo or Facebook in a browser",
                "Подключить Zalo или Facebook через браузер",
              )}
            </summary>
            <p>
              {t(
                "Run these commands in the project folder on your computer. The first two install the local browser tools.",
                "Выполните команды из папки проекта на компьютере. Первые две устанавливают инструменты браузера.",
              )}
            </p>
            <pre>{"npm ci\nnpm run browser:install\nnpm run browser"}</pre>
            <p>
              {t(
                "Sign in on the site yourself. Return to the control tab and select Monitor rentals. Choose the interval and exclusions. Use Take back all to stop.",
                "Войдите на сайте самостоятельно. В панели управления нажмите «Следить за арендой», задайте интервал и исключения. Чтобы остановить работу, нажмите «Вернуть все управление».",
              )}
            </p>
          </details>
          <select
            value={thread}
            onChange={(e) => {
              setThread(e.target.value);
              write("");
            }}
          >
            <option value="">
              {t("Choose conversation", "Выберите диалог")}
            </option>
            {Array.from(
              new Map(
                messages.map((m) => [
                  JSON.stringify([m.channel, m.thread]),
                  m.agent + " · " + m.channel + " · " + m.thread,
                ]),
              ),
            ).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          {logs.map((m) => (
            <article key={m.externalId} className="panel">
              <small>
                {m.direction} · {m.agent} · {date(m.at)}
              </small>
              <p>{m.body}</p>
              <p>{m.translation}</p>
              <div className="line">
                <button onClick={() => send("translate", m)}>
                  {t("Translate", "Перевести")}
                </button>
                {!m.card && (
                  <select
                    value=""
                    onChange={(e) => {
                      const id = e.target.value;
                      if (
                        id &&
                        confirm(
                          t(
                            "Link this message to the selected property?",
                            "Привязать сообщение к этому дому?",
                          ),
                        )
                      )
                        send("link", {
                          id,
                          channel: m.channel,
                          thread: m.thread,
                          externalId: m.externalId,
                        });
                    }}
                  >
                    <option value="">
                      {t("Assign property", "Указать дом")}
                    </option>
                    {cards.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.title} · {x.id}
                      </option>
                    ))}
                  </select>
                )}
                {m.card && (
                  <button onClick={() => open(m.card!)}>
                    {cards.find((x) => x.id === m.card)?.title}
                  </button>
                )}
              </div>
            </article>
          ))}
          {msg?.card && msg.direction === "in" && (
            <button onClick={() => send("suggest", msg)}>
              {t("Generate draft for review", "Подготовить черновик ответа")}
            </button>
          )}
          <details>
            <summary>{t("Import messages", "Импорт сообщений")}</summary>
            <textarea
              value={body}
              onChange={(e) => write(e.target.value)}
              placeholder="JSON"
            />
            <button
              onClick={() => {
                try {
                  send("receive", { items: JSON.parse(body) });
                } catch {
                  say("JSON?");
                }
              }}
            >
              {t("Import", "Импорт")}
            </button>
          </details>
        </div>
      )}
      {view === "Queue" && (
        <div className="stack">
          {decisions.map((d) => {
            const uncertain = d.phase === "sending";
            return (
              <article className="panel" key={d.id}>
                <small>
                  {date(d.at)} · {d.channel} · {d.agent}
                </small>
                <h2>
                  {uncertain
                    ? t(
                        "Check delivery before resuming",
                        "Проверьте доставку перед продолжением",
                      )
                    : d.kind === "visit"
                      ? t("Viewing request", "Согласовать просмотр")
                      : t("Rental terms", "Согласовать условия аренды")}
                </h2>
                <p>{d.incoming}</p>
                {d.translation && <p>{d.translation}</p>}
                {uncertain && <p>{d.body}</p>}
                <p>
                  {t(
                    "Automatic replies paused for this conversation.",
                    "Автоответы в этом чате приостановлены.",
                  )}
                </p>
                <div className="line">
                  <button
                    onClick={() => {
                      setThread(JSON.stringify([d.channel, d.thread]));
                      select("Inbox");
                    }}
                  >
                    {t("Open conversation", "Открыть диалог")}
                  </button>
                  <button
                    onClick={() => {
                      if (
                        confirm(
                          t(
                            "Handled this on the site? Resume on future messages without sending anything now?",
                            "Вопрос решен на сайте? Возобновить автоответы на будущие сообщения? Сейчас ничего не отправится.",
                          ),
                        )
                      )
                        send("resolveDecision", { id: d.id });
                    }}
                  >
                    {t("Mark handled", "Вопрос решен")}
                  </button>
                </div>
              </article>
            );
          })}
          {actions.length === 0 && !decisions.length && (
            <p>{t("No requests yet", "Заявок пока нет")}</p>
          )}
          {actions.map((a) => (
            <article key={a.id} className="panel">
              <small>
                {a.state} · {a.kind} · {a.payload.channel} / {a.payload.thread}{" "}
                · {a.payload.agent}
              </small>
              <h2>{cards.find((x) => x.id === a.card)?.title}</h2>
              <p>{a.payload.body}</p>
              {a.payload.slot && (
                <p>
                  {date(a.payload.slot.start)} · {c.timezone}
                </p>
              )}
              <div className="line">
                <button onClick={() => open(a.card)}>
                  {t("Review", "Карточка")}
                </button>
                {a.state === "draft" && (
                  <button
                    className="cta"
                    onClick={() => {
                      if (
                        confirm(
                          t(
                            "Authorize this exact message and time? The worker may send it.",
                            "Разрешить отправку этого текста и времени? При включенной отправке сообщение уйдет агенту.",
                          ),
                        )
                      )
                        send("approve", { id: a.id });
                    }}
                  >
                    {t("Approve", "Одобрить")}
                  </button>
                )}
                {["draft", "approved"].includes(a.state) && (
                  <button onClick={() => send("cancel", { id: a.id })}>
                    {t("Revoke", "Отозвать")}
                  </button>
                )}
                {a.state === "approved" &&
                  a.payload.thread.startsWith("web:") && (
                    <p>
                      {t(
                        "Finish in the browser handoff panel.",
                        "Завершите отправку в окне управления браузером.",
                      )}
                    </p>
                  )}
                {a.state === "approved" &&
                  !a.payload.thread.startsWith("web:") && (
                    <button onClick={() => send("dispatch", { id: a.id })}>
                      {t("Send via bridge", "Отправить через адаптер")}
                    </button>
                  )}
                {["sending", "uncertain", "approved"].includes(a.state) && (
                  <button
                    onClick={() => {
                      const receipt = prompt(
                        t(
                          "Only after verifying delivery. Enter message ID",
                          "Только после проверки доставки. Введите ID сообщения",
                        ),
                      );
                      if (receipt) send("receipt", { id: a.id, receipt });
                    }}
                  >
                    {t("Record receipt", "Записать доставку")}
                  </button>
                )}
                {a.state === "sent" && a.kind === "visit" && (
                  <button
                    onClick={() => {
                      if (
                        confirm(
                          t(
                            "The agent confirmed this slot. Create a private event?",
                            "Агент подтвердил это время. Создать личную встречу?",
                          ),
                        )
                      )
                        send("confirm", { id: a.id });
                    }}
                  >
                    + Google Calendar
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
      <dialog
        ref={modal}
        onCancel={() => open("")}
        onClick={(e) => {
          if (e.target === modal.current) open("");
        }}
      >
        {l && (
          <section className="stack" key={l.id}>
            <div className="line between sticky">
              <strong>{l.title}</strong>
              <button onClick={() => open("")}>
                {t("Close", "Закрыть")} ×
              </button>
            </div>
            {status}
            <div className="gallery">
              {l.photos.map((p, i) => (
                <img key={i} src={media(p)} alt={"#" + (i + 1)} />
              ))}
              {l.videos.map((v, i) => (
                <video key={i} src={media(v)} controls preload="metadata" />
              ))}
            </div>
            <small>
              {l.area} · {l.street} · {l.precision} · {l.id} / v{l.revision}
            </small>
            <div className="line">
              {l.url && (
                <a href={l.url} target="_blank" rel="noreferrer">
                  {t("Listing", "Объявление")}
                </a>
              )}
              <a href={maps(l)} target="_blank" rel="noreferrer">
                Google Maps ↗
              </a>
              {user.owner && l.contact}
            </div>
            <h2>
              {money(value(l), l.currency)} / {t("month", "мес.")}
            </h2>
            <p>
              {t("Deposit / advance (months)", "Залог / аванс (мес.)")} ·{" "}
              {l.deposit ?? "?"} / {l.advance ?? "?"} ·{" "}
              {t("Move-in", "При въезде")}{" "}
              {money(
                value(l) && l.deposit != null && l.advance != null
                  ? value(l)! * (l.deposit + l.advance)
                  : null,
                l.currency,
              )}
            </p>
            <small>
              {prices
                .filter((p) => p.card === id)
                .map((p) => date(p.at) + " · " + money(p.price, p.currency))
                .join(" → ")}
            </small>
            <p>{l.description}</p>
            {l.matches.map((m) => (
              <div className="line" key={m.id}>
                <button onClick={() => open(m.id)}>
                  {m.match} · {cards.find((i) => i.id === m.id)?.title}{" "}
                  {m.viewed ? "✓" : ""}
                </button>
                {user.owner &&
                  ["same", "distinct"].map((result) => (
                    <button
                      key={result}
                      onClick={() => send("pair", { id, other: m.id, result })}
                    >
                      {result === "same"
                        ? t("Same", "Один дом")
                        : t("Different", "Разные")}
                    </button>
                  ))}
              </div>
            ))}
            {l.analysis && <p>AI · {l.analysis}</p>}
            {l.location && <p>Google Maps · {l.location}</p>}
            {user.owner && (
              <div className="line">
                <button onClick={() => send("inspect", { id })}>
                  {t("Compare media", "Сверить фото")}
                </button>
                <button onClick={() => send("inspect", { id, vision: true })}>
                  {t("AI inspection", "AI-анализ")}
                </button>
                <button onClick={() => send("places", { id })}>
                  Google Places
                </button>
              </div>
            )}
            <h3>{t("Household feedback", "Мнения семьи")}</h3>
            {["photo", ...(l.viewed ? ["visited"] : [])].map((phase) => (
              <div key={phase} className="line">
                {phase === "photo" ? t("Photos", "Фото") : t("Visit", "Осмотр")}
                {[-1, 0, 1].map((choice) => {
                  const on = votes.some(
                    (v) =>
                      v.card === id &&
                      v.voter === user.name &&
                      v.phase === phase &&
                      v.choice === choice,
                  );
                  return (
                    <button
                      key={choice}
                      data-on={on}
                      onClick={() =>
                        send("vote", { id, phase, choice: on ? null : choice })
                      }
                    >
                      {
                        [
                          t("No", "Нет"),
                          t("Maybe", "Возможно"),
                          t("Yes", "Да"),
                        ][choice + 1]
                      }
                    </button>
                  );
                })}
              </div>
            ))}
            <small>
              {votes
                .filter((v) => v.card === id)
                .map((v) => [v.voter, v.phase, v.choice].join(" "))
                .join(" · ")}
            </small>
            {comments
              .filter((v) => v.card === id)
              .map((v, i) => (
                <p key={i}>
                  {v.author} · {v.body}
                </p>
              ))}
            <form
              className="line"
              onSubmit={async (e) => {
                e.preventDefault();
                const el = e.currentTarget;
                if (
                  await send("comment", {
                    id,
                    body: new FormData(el).get("body"),
                  })
                )
                  el.reset();
              }}
            >
              <input
                required
                name="body"
                placeholder={t("Private comment", "Для семьи")}
              />
              <button>+</button>
            </form>
            {user.owner && (
              <>
                <div className="line">
                  <button onClick={() => patch({ archived: !l.archived })}>
                    {l.archived
                      ? t("Restore", "Вернуть")
                      : t("Archive", "В архив")}
                  </button>
                  {!l.viewed && (
                    <button
                      onClick={() => {
                        if (
                          confirm(
                            t(
                              "Did you visit this property?",
                              "Вы уже осмотрели дом?",
                            ),
                          )
                        )
                          patch({ viewed: true });
                      }}
                    >
                      {t("Mark visited", "Уже смотрели")}
                    </button>
                  )}
                </div>
                <details>
                  <summary>
                    {t("Evidence", "Проверка")} · {l.missing.join(", ") || "✓"}
                  </summary>
                  <form
                    className="stack"
                    key={l.revision}
                    onSubmit={(e) => {
                      e.preventDefault();
                      const f = new FormData(e.currentTarget),
                        coords = String(f.get("coords"));
                      patch({
                        checks: Object.fromEntries(
                          c.requirements
                            .map((k) => [k, f.get("check-" + k)])
                            .filter((r) => String(r[1]).trim()),
                        ),
                        status: f.get("status"),
                        precision: f.get("precision"),
                        ...(coords
                          ? { point: coords.split(",").map(Number) }
                          : {}),
                      });
                    }}
                  >
                    <small>
                      {t(
                        "Only record verified facts with date and source. Leave unknown fields empty.",
                        "Только проверенные факты с датой и источником. Неизвестное оставьте пустым.",
                      )}
                    </small>
                    <select name="status" defaultValue={l.status}>
                      {["unknown", "available", "rented"].map((k) => (
                        <option key={k}>{k}</option>
                      ))}
                    </select>
                    <input
                      name="coords"
                      defaultValue={l.point?.join(",")}
                      placeholder="lat,lng"
                    />
                    <select name="precision" defaultValue={l.precision}>
                      {["district", "street", "meeting", "exact"].map((k) => (
                        <option key={k}>{k}</option>
                      ))}
                    </select>
                    {c.requirements.map((k) => (
                      <label key={k}>
                        {k}
                        <input
                          name={"check-" + k}
                          defaultValue={l.checks[k] || ""}
                        />
                      </label>
                    ))}
                    <button>{t("Save evidence", "Сохранить")}</button>
                  </form>
                </details>
                <details>
                  <summary>{t("Draft message", "Черновик агенту")}</summary>
                  <form
                    className="stack"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const fields = Object.fromEntries(
                        new FormData(e.currentTarget),
                      );
                      if (!fields.start) delete fields.start;
                      send("draft", {
                        payload: { ...fields, card: id, revision: l.revision },
                      });
                    }}
                  >
                    <select name="kind">
                      {["question", "terms", "visit", "thanks"].map((k) => (
                        <option key={k}>{k}</option>
                      ))}
                    </select>
                    <select
                      name="channel"
                      required
                      defaultValue={msg?.card === id ? msg.channel : undefined}
                    >
                      {c.channels.map((k) => (
                        <option key={k}>{k}</option>
                      ))}
                    </select>
                    <input
                      name="thread"
                      placeholder="Thread ID"
                      required
                      defaultValue={msg?.card === id ? msg.thread : ""}
                    />
                    <input
                      name="agent"
                      required
                      placeholder="Agent"
                      defaultValue={msg?.card === id ? msg.agent : l.contact}
                    />
                    <input
                      name="start"
                      placeholder="Visit · 2030-01-01T10:00:00+07:00"
                    />
                    <textarea
                      name="body"
                      required
                      placeholder={t("Exact text", "Точный текст")}
                    />
                    <button>{t("Add to queue", "В очередь")}</button>
                  </form>
                </details>
              </>
            )}
          </section>
        )}
      </dialog>
    </main>
  );
}
