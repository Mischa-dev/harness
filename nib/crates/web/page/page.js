// The whole page. Text from people and models only ever becomes text nodes.

const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/** Build an element. Functions become listeners, everything else an attribute. */
function el(tag, set = {}, ...inside) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(set)) {
    if (typeof value === "function") node.addEventListener(name, value);
    else if (value === true) node.setAttribute(name, "");
    else if (value !== false && value != null) node.setAttribute(name, value);
  }
  node.append(...inside.flat(Infinity).filter((x) => x != null && x !== false));
  return node;
}
const button = (label, click, kind = "quiet") => el("button", { type: "button", class: kind, click }, label);
const announce = (text) => {
  $("status").textContent = text;
};

// Getting in

const KEY = "nib-token";
{
  const given = location.hash.match(/^#token=([0-9a-f]{64})$/);
  if (given) {
    localStorage.setItem(KEY, given[1]);
    // Keep the token out of the address bar and the history.
    history.replaceState(null, "", "/");
  }
}

function shut(reason) {
  $("app").hidden = true;
  $("gate").hidden = false;
  $("reason").textContent = reason;
}

async function call(path, body, signal) {
  const headers = { Authorization: `Bearer ${localStorage.getItem(KEY) ?? ""}` };
  if (body) headers["Content-Type"] = "application/json";
  const answer = await fetch(path, {
    method: body ? "POST" : "GET",
    headers,
    body: body && JSON.stringify(body),
    signal,
  });
  if (answer.status === 401) shut("Run “nib web” in a terminal and open the address it prints.");
  if (!answer.ok) throw Object.assign(new Error(await answer.text()), { status: answer.status });
  return answer;
}
const get = async (path) => (await call(path)).json();
const post = async (path, body) => (await call(path, body)).json();

/** Read JSON lines as they come. */
async function* lines(path, signal) {
  const reader = (await call(path, null, signal)).body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    const parts = (rest + value).split("\n");
    rest = parts.pop();
    for (const part of parts) if (part) yield JSON.parse(part);
  }
}

// A small, safe part of Markdown

const INLINE =
  /`([^`\n]+)`|\*\*(.+?)\*\*|\*(?!\s)([^*\n]+?)\*|(?<!\w)_([^_\n]+)_(?!\w)|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>"')\]]+)/g;

function link(label, address) {
  let url;
  try {
    url = new URL(address);
  } catch {
    return [label];
  }
  const a = el("a", { href: url.href, target: "_blank", rel: "noopener noreferrer" }, label);
  // A label can claim anything, so say where the link really goes.
  return label.includes(url.host) ? [a] : [a, el("span", { class: "host" }, ` (${url.host})`)];
}

function inline(text) {
  const out = [];
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    out.push(text.slice(at, m.index));
    at = m.index + m[0].length;
    if (m[1]) out.push(el("code", {}, m[1]));
    else if (m[2]) out.push(el("strong", {}, inline(m[2])));
    else if (m[3] || m[4]) out.push(el("em", {}, inline(m[3] || m[4])));
    else if (m[5]) out.push(...link(m[5], m[6]));
    else out.push(...link(m[7], m[7]));
  }
  out.push(text.slice(at));
  return out.filter((x) => x !== "");
}

const ITEM = /^(\s*)(?:[-*•]|(\d+)[.)])\s+(.*)$/;
const KINDS = [
  ["heading", /^#{1,6}\s+/],
  ["rule", /^\s*([-*_])(\s*\1){2,}\s*$/],
  ["list", ITEM],
  ["quote", /^>\s?/],
  ["table", /^\s*\|/],
];
const kindOf = (line) => KINDS.find(([, test]) => test.test(line))?.[0] ?? "text";

/** Whether a line goes on with a list: the same kind of marker, or further in. */
function sameList(first, line) {
  const [a, b] = [first.match(ITEM), line.match(ITEM)];
  return !a || !b || b[1].length > a[1].length || !a[2] === !b[2];
}

/** Split text into blocks. Each keeps its source, so unchanged ones are not drawn again. */
function blocks(text) {
  const out = [];
  let open = null;
  let fence = false;
  for (const line of text.split("\n")) {
    if (/^\s*```/.test(line)) {
      if (!fence) out.push((open = { kind: "code", lines: [] }));
      else open = null;
      fence = !fence;
      continue;
    }
    if (fence) {
      open.lines.push(line);
      continue;
    }
    if (!line.trim()) {
      open = null;
      continue;
    }
    let kind = kindOf(line);
    if (open?.kind === "list" && kind === "text" && /^\s/.test(line)) kind = "list";
    if (open?.kind !== kind || kind === "heading" || kind === "rule" || !sameList(open.lines[0], line))
      out.push((open = { kind, lines: [] }));
    open.lines.push(line);
  }
  // Items with empty lines between them are still one list.
  return out.reduce((all, b) => {
    const last = all.at(-1);
    if (b.kind === "list" && last?.kind === "list" && sameList(last.lines[0], b.lines[0])) last.lines.push(...b.lines);
    else all.push(b);
    return all;
  }, []);
}

function draw({ kind, lines }) {
  const text = lines.join("\n");
  switch (kind) {
    case "code":
      return el("pre", { tabindex: 0 }, el("code", {}, text));
    case "table":
      return el("pre", { tabindex: 0 }, text);
    case "heading":
      return el("h3", {}, inline(text.replace(/^#+\s+/, "")));
    case "rule":
      return el("hr");
    case "quote":
      return el("blockquote", {}, inline(text.replace(/^>\s?/gm, "")));
    case "list": {
      // One level of nesting is enough for an answer.
      const listFor = (m) => (m[2] ? el("ol", { start: m[2] }) : el("ul"));
      const first = lines[0].match(ITEM);
      const items = [];
      for (const line of lines) {
        const m = line.match(ITEM);
        if (m) items.push({ m, text: m[3] });
        else items.at(-1).text += `\n${line.trim()}`;
      }
      const list = listFor(first);
      let inner = null;
      for (const { m, text } of items) {
        const deep = m[1].length > first[1].length;
        if (!deep) inner = null;
        else if (!inner) list.lastChild.append((inner = listFor(m)));
        (inner ?? list).append(el("li", {}, inline(text)));
      }
      return list;
    }
    default:
      return el("p", {}, inline(text));
  }
}

function render(box, text) {
  const now = blocks(text);
  now.forEach((block, i) => {
    const source = `${block.kind}\n${block.lines.join("\n")}`;
    const old = box.children[i];
    if (old?.source === source) return;
    const node = draw(block);
    node.source = source;
    if (old) old.replaceWith(node);
    else box.append(node);
  });
  while (box.children.length > now.length) box.lastChild.remove();
}

/** Text shown for approval. Characters that hide or reorder text are made visible. */
function exact(text) {
  const hidden =
    /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff\u{e0000}-\u{e007f}]/gu;
  const out = [];
  let at = 0;
  for (const m of text.matchAll(hidden)) {
    out.push(
      text.slice(at, m.index),
      el("mark", {}, `U+${m[0].codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}`),
    );
    at = m.index + m[0].length;
  }
  return [...out, text.slice(at)];
}

// Where the person is. Every visit gets its own signal, so old work cannot draw on a new screen.

let visit = new AbortController();
let chat = null; // the open conversation, or null for one that has not begun
let temporary = false;
let live = null; // the answer being written here
let home = {};

const log = $("log");
const scroll = $("scroll");
const text = $("text");

function showStop(running) {
  $("send").hidden = running;
  $("stop").hidden = !running;
}

/** Change the log, and stay at the end if the person was reading there. */
function keepUp(change) {
  const near = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 80;
  change();
  if (near) scroll.scrollTop = scroll.scrollHeight;
}

const seconds = (ms) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

function trace(load) {
  const place = el("div");
  const fill = async () => {
    if (place.hasChildNodes()) return;
    try {
      const t = await load();
      const saved = (all, count) => [
        ...all.map((s) => el("div", {}, el("span", { class: "ref" }, s.id), s.text || "(erased)")),
        count > all.length && el("div", {}, `and ${count - all.length} more`),
      ];
      const rows = [
        ["Answered by", t.model ? `${t.model}, ${t.host}` : "nothing was sent"],
        ["Used", t.used.length ? saved(t.used, t.used_count) : "nothing you saved"],
        t.omitted.length && ["Left out", saved(t.omitted, t.omitted_count)],
        t.calls.length && [
          "Did",
          t.calls.map((c) =>
            el("div", {}, `${c.tool}: ${c.state}, ${seconds(c.ms)}${c.script ? ", from a program" : ""}`),
          ),
        ],
        [
          "Tokens",
          `${t.input} in, ${t.output} out${t.estimated ? " (estimated)" : ""}, ` +
            `${t.requests} request${t.requests === 1 ? "" : "s"}`,
        ],
        t.dollars != null && ["Cost", `about $${t.dollars.toFixed(4)}`],
        ["Time", `${seconds(t.total_ms)}, of it ${seconds(t.model_ms)} waiting for the model`],
      ];
      place.replaceChildren(
        el(
          "dl",
          {},
          rows.filter(Boolean).map(([name, what]) => [el("dt", {}, name), el("dd", {}, what)]),
        ),
      );
    } catch (e) {
      place.replaceChildren(e.message);
    }
  };
  return el("details", { class: "trace", toggle: (e) => e.target.open && fill() }, el("summary", {}, "Details"), place);
}

const ENDED = {
  stopped: () => "Stopped. What arrived is saved.",
  incomplete: (why) => `The answer is incomplete: ${why}.`,
  limited: (why) => `Stopped at your limit: ${why}.`,
};

/** One answer on the screen, whether it is being written or was saved. */
function answer() {
  const node = el("article", { class: "answer" });
  const now = el("p", { class: "now" });
  let words = null;
  let source = "";
  let drawing = 0;
  let since = 0;
  let ticking = 0;
  const cards = new Map();
  const drawNow = () => {
    drawing = 0;
    if (words) keepUp(() => render(words, source));
  };
  const add = (part) =>
    keepUp(() => {
      node.append(part);
      if (now.isConnected) node.append(now);
    });
  const busy = (label) => {
    clearInterval(ticking);
    since = Date.now();
    const tick = () => {
      now.textContent = label + (Date.now() - since > 1500 ? `, ${Math.round((Date.now() - since) / 1000)} s` : "");
    };
    tick();
    ticking = setInterval(tick, 1000);
    keepUp(() => node.append(now));
  };
  const rest = () => {
    clearInterval(ticking);
    now.remove();
  };
  return {
    node,
    busy,
    say(more) {
      if (!words) {
        source = "";
        words = el("div", { class: "words" });
        rest();
        add(words);
      }
      source += more;
      // A tab in the background gets no frames, so text is only drawn when it can be seen.
      drawing ||= requestAnimationFrame(drawNow);
    },
    step(...inside) {
      drawNow();
      words = null;
      add(el("p", { class: "step" }, inside));
    },
    ask(card, id) {
      rest();
      drawNow();
      words = null;
      cards.set(id, card);
      add(card);
    },
    answered(id, how) {
      const said = {
        yes: "You approved this.",
        no: "You declined this.",
        later: "Not decided. It waits under Approvals.",
      }[how];
      cards
        .get(id)
        ?.querySelector(".buttons")
        .replaceChildren(el("p", { class: "meta" }, said));
      cards.get(id)?.classList.add("settled");
      cards.delete(id);
    },
    end({ ended, why, note, load }) {
      rest();
      drawNow();
      for (const id of [...cards.keys()]) this.answered(id, "no");
      const last = note ?? (ended === "done" ? null : (ENDED[ended]?.(why) ?? `No answer: ${why ?? ended}.`));
      if (last) add(el("p", { class: "after warn" }, last.replace("..", ".")));
      if (load) add(trace(load));
      return last;
    },
  };
}

function card(title, detail, buttons, level = "h3") {
  return el(
    "div",
    { class: "ask", role: "group", "aria-label": title },
    el(level, {}, exact(title)),
    el("div", { class: "exact" }, exact(detail)),
    el("div", { class: "buttons" }, buttons),
  );
}

/** Follow an answer until it ends. Reading it again from the start is always safe. */
async function follow(id, signal) {
  live = id;
  showStop(true);
  const shown = answer();
  // Screen readers get the finished answer once, not every word.
  shown.node.setAttribute("aria-busy", "true");
  keepUp(() => log.append(shown.node));
  shown.busy("Working");
  announce("Answering");
  let ended = false;
  try {
    for await (const line of lines(`/api/live?id=${id}`, signal)) {
      switch (line.type) {
        case "waiting":
          shown.busy("Waiting for the model");
          break;
        case "thinking":
          shown.busy("Thinking");
          break;
        case "text":
          shown.say(line.text);
          break;
        case "call":
          if (!line.script) shown.step(el("b", {}, line.tool), " ", exact(line.about));
          shown.busy(line.script ? `A program is using ${line.tool}` : `Using ${line.tool}`);
          break;
        case "call_done":
          if (!line.ok || line.note) shown.step(el("span", { class: "warn" }, `${line.tool}: ${line.note}`));
          break;
        case "notice":
          shown.step(el("span", { class: "warn" }, line.text));
          break;
        case "question": {
          const send = line.action != null;
          const settle = (yes) => async (e) => {
            const all = e.target.parentNode.children;
            for (const b of all) b.disabled = true;
            try {
              await post("/api/answer", { live: id, question: line.id, yes });
            } catch (error) {
              announce(error.message);
            }
          };
          shown.ask(
            card(line.title, line.detail, [
              button(send ? "Send" : "Allow", settle(true), "do main"),
              button(send ? "Don’t send" : "Don’t allow", settle(false), "do"),
            ]),
            line.id,
          );
          announce(`Your decision is needed. ${line.title}`);
          break;
        }
        case "answered":
          shown.answered(line.id, line.answer);
          break;
        case "result": {
          ended = true;
          const note = shown.end({ ...line, load: async () => line.trace });
          announce(note ?? "Done");
          break;
        }
        case "error":
          ended = true;
          shown.end({ note: `${line.text}.` });
          announce(line.text);
          break;
      }
    }
  } catch (e) {
    if (signal.aborted) return;
  }
  if (signal.aborted) return;
  shown.node.removeAttribute("aria-busy");
  live = null;
  showStop(false);
  // The connection broke. The answer goes on without us, so open it again.
  if (!ended) {
    await wait(1000);
    if (!signal.aborted) return route();
  }
  refresh();
}

const you = (m) =>
  el("p", { class: "you" }, m.state === "forgotten" ? el("span", { class: "erased" }, "Erased") : m.text);

function hello() {
  const examples = home.examples?.length
    ? home.examples
    : [
        "Remember that choir rehearses Thursdays at North Hall at seven",
        "Remind me tomorrow at 9 to call the dentist",
        "What do you remember about choir?",
      ];
  const fill = (words) => () => {
    text.value = words;
    text.focus();
    grow();
  };
  if (temporary)
    return el("div", { class: "hello" }, el("h2", {}, "Temporary chat"), el("p", {}, home.temporary ?? ""));
  return el(
    "div",
    { class: "hello" },
    el("h2", {}, home.problem ? "One thing first" : "What should I know, do or find?"),
    home.problem
      ? el("p", {}, `${home.problem}.`)
      : el(
          "ul",
          {},
          examples.slice(0, 4).map((e) => el("li", {}, button(e, fill(e), ""))),
        ),
  );
}

async function openTalk(id, signal) {
  chat = id;
  temporary = temporary || !!id?.startsWith("t");
  $("talk").classList.toggle("temporary", temporary);
  live = null;
  showStop(false);
  if (!id) {
    log.replaceChildren(hello());
    return;
  }
  // An old transcript is not news, so it is not read out.
  log.setAttribute("aria-live", "off");
  const saved = await get(`/api/chat?id=${encodeURIComponent(id)}`);
  if (signal.aborted) return;
  const all = saved.messages;
  if (saved.live && !all.at(-1)?.you) all.push({ you: true, text: saved.live.question });
  const nodes = [];
  all.forEach((m, i) => {
    if (m.you) {
      nodes.push(you(m));
      const cut = all[i + 1] ? all[i + 1].you : !saved.live;
      if (cut && m.state !== "forgotten")
        nodes.push(el("p", { class: "after warn" }, "No answer was saved. Ask again if you still want one."));
      return;
    }
    const shown = answer();
    if (m.state === "forgotten") {
      shown.node.append(el("p", { class: "erased" }, "Erased"));
      nodes.push(shown.node);
      return;
    }
    if (m.text) shown.say(m.text);
    shown.end({
      ended: m.state === "interrupted" ? "stopped" : "done",
      note: m.state === "interrupted" ? "This answer was cut off." : null,
      load: m.id && (() => get(`/api/trace?message=${m.id}`)),
    });
    nodes.push(shown.node);
  });
  log.replaceChildren(...nodes);
  scroll.scrollTop = scroll.scrollHeight;
  requestAnimationFrame(() => log.setAttribute("aria-live", "polite"));
  if (saved.live) follow(saved.live.id, signal);
}

async function send() {
  const words = text.value.trim();
  if (!words || live) return;
  const { signal } = visit;
  live = "starting";
  text.value = "";
  grow();
  if (!chat) log.replaceChildren();
  const mine = you({ text: words });
  log.append(mine);
  scroll.scrollTop = scroll.scrollHeight;
  try {
    const begun = await post("/api/say", { chat, temporary, text: words });
    if (!chat) {
      chat = begun.chat;
      history.replaceState(null, "", `#${chat}`);
    }
    refresh();
    await follow(begun.live, signal);
  } catch (e) {
    live = null;
    // Give the words back, so nothing typed is lost.
    mine.remove();
    text.value = words;
    grow();
    log.append(el("p", { class: "after warn" }, `Not sent. ${e.message}.`));
  }
}

const stop = () => {
  if (live && live !== "starting") post("/api/stop", { id: live }).catch((e) => announce(e.message));
};

function grow() {
  text.style.height = "auto";
  text.style.height = `${text.scrollHeight}px`;
}

// Panels

const panel = $("panel");

/** Run one change, then show the list again with what happened. */
function acting(show) {
  return (work) => async (e) => {
    e?.preventDefault?.();
    let note;
    try {
      note = await work(e);
    } catch (error) {
      note = el("p", { class: "warn" }, `${error.message}.`.replace("..", "."));
    }
    await show(note);
    // The control that was used is gone, so put the keyboard somewhere sensible.
    ((e?.type === "submit" && panel.querySelector(".add .input")) || panel.querySelector(".top"))?.focus();
    refresh();
  };
}

function panelOf(title, about, note, ...rest) {
  const heading = el("h2", { class: "top", tabindex: -1 }, title);
  const said = note && el("div", { class: "say", role: "status" }, note);
  panel.replaceChildren(...[heading, el("p", { class: "about" }, about), said, ...rest].filter(Boolean));
  if (said) panel.scrollTop = 0;
}

/** Ask once more in place, for what cannot be undone. */
function twice(row, question, label, act) {
  const before = row.querySelector(".buttons");
  const back = () => {
    ask.replaceWith(before);
    before.querySelector("button")?.focus();
  };
  const ask = el("div", { class: "buttons" }, el("span", {}, question), button(label, act), button("Keep it", back));
  before.replaceWith(ask);
  ask.querySelector("button").focus();
}

/** Swap a row's text for a field. */
function edit(row, value, label, save, one) {
  const field = one
    ? el("input", { class: "input", "aria-label": label })
    : el("textarea", { class: "input", rows: 3, "aria-label": label });
  field.value = value;
  if (one) field.placeholder = "tomorrow at 9";
  const form = el(
    "form",
    { submit: save(() => field.value) },
    field,
    el(
      "div",
      { class: "buttons" },
      el("button", { class: "quiet" }, "Save"),
      button("Leave as it is", () => form.replaceWith(...kept)),
    ),
  );
  field.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      form.requestSubmit();
    }
    if (e.key === "Escape") form.replaceWith(...kept);
  });
  const kept = [...row.childNodes];
  row.replaceChildren(form);
  field.focus();
}

async function showNotes(note) {
  const { signal } = visit;
  const all = await get("/api/notes");
  if (signal.aborted) return;
  const act = acting(showNotes);
  const field = el("input", {
    class: "input",
    name: "text",
    "aria-label": "New note",
    placeholder: "Something to remember",
    maxlength: 2000,
    autocomplete: "off",
  });
  const day = (name, label) => el("label", {}, label, el("input", { class: "input", type: "date", name }));
  const add = el(
    "form",
    {
      class: "add",
      submit: act(async (e) => {
        const f = new FormData(e.target);
        await post("/api/notes", { do: "add", text: f.get("text"), from: f.get("from"), until: f.get("until") });
        return el("p", {}, "Saved.");
      }),
    },
    el("div", { class: "line" }, field, el("button", { class: "do main" }, "Save")),
    el("details", {}, el("summary", {}, "Only for certain days"), day("from", "From"), day("until", "until")),
  );
  const rows = all.map((n) => {
    const days =
      n.days && (n.days[0] === n.days[1] ? `Only for ${n.days[0]}. ` : `Only from ${n.days[0]} to ${n.days[1]}. `);
    const source =
      n.source == null
        ? "Added by you directly."
        : n.said
          ? `You said: “${n.said}”`
          : "The message it came from was erased.";
    const row = el(
      "li",
      { class: "row" },
      el("p", { class: "body" }, n.text),
      el("p", { class: "meta" }, days, `Saved ${n.day}. ${source}`),
    );
    const forget = act(async () => forgot(await post("/api/notes", { do: "forget", reference: `n${n.id}` })));
    row.append(
      el(
        "div",
        { class: "buttons" },
        button("Edit", () =>
          edit(row, n.text, "Note", (value) =>
            act(async () => {
              await post("/api/notes", { do: "edit", id: n.id, text: value() });
              return el("p", {}, "Changed. The old wording is no longer used.");
            }),
          ),
        ),
        button("Forget", () => twice(row, "Forget this for good?", "Forget it", forget)),
      ),
    );
    return row;
  });
  const forgot = (gone) => [
    el("p", {}, `Forgot “${gone.what}”.`),
    gone.summaries_dropped > 0 && el("p", {}, `Summaries made from it were dropped: ${gone.summaries_dropped}.`),
    gone.transcript != null &&
      el("p", {}, "The message it came from is still in the transcript, but will not be used again."),
    gone.transcript != null &&
      button(
        "Erase that message and its answer too",
        act(async () => {
          await post("/api/notes", { do: "forget", reference: `m${gone.transcript}` });
          return el("p", {}, "Erased from the transcript as well.");
        }),
      ),
    el("p", { class: "fine" }, "Backups you made, and anything already sent to a model provider, are out of reach."),
  ];
  panelOf(
    "Notes",
    "What nib remembers, and where each note came from.",
    note,
    add,
    all.length
      ? el("ul", {}, rows)
      : el("p", {}, "Nothing yet. Add a note here, or say “Remember that …” in a conversation."),
  );
}

async function showReminders(note) {
  const { signal } = visit;
  const all = await get("/api/reminders");
  if (signal.aborted) return;
  const act = acting(showReminders);
  const change = (id, verb, more) =>
    act(async () => {
      const r = await post("/api/reminders", { do: verb, id, ...more?.() });
      return el(
        "p",
        {},
        {
          cancel: `Cancelled “${r.text}”.`,
          pause: "Paused. It will not arrive until you resume it.",
          here: "It will arrive on this page.",
        }[verb] ?? `Set for ${r.when}.`,
      );
    });
  const places = { web: "on this page", terminal: "in the terminal" };
  const states = {
    paused: "Paused",
    sending: "Arriving now",
    unsure: "It may have arrived, nib cannot tell",
    failed: "It could not be delivered",
    missed: "Missed",
  };
  const rows = all.map((r) => {
    const place = places[r.via] ?? `on ${r.via}`;
    const facts = [
      r.repeat && `Repeats ${r.repeat}`,
      `Arrives ${place}`,
      states[r.state],
      r.overdue && "Overdue",
      r.note,
    ].filter(Boolean);
    const row = el(
      "li",
      { class: "row" },
      el("p", { class: "when" }, r.when),
      el("p", { class: "body" }, r.text),
      el("p", { class: "meta" }, `${facts.join(". ")}.`),
    );
    row.append(
      el(
        "div",
        { class: "buttons" },
        r.state !== "sending" &&
          button("Move", () =>
            edit(row, "", `New time for ${r.text}`, (value) => change(r.id, "move", () => ({ at: value() })), true),
          ),
        r.state === "waiting" && button("Pause", change(r.id, "pause")),
        ["paused", "failed", "missed"].includes(r.state) && button("Resume", change(r.id, "resume")),
        r.via !== "web" && r.state !== "sending" && button("Bring it here", change(r.id, "here")),
        r.state !== "sending" &&
          button("Cancel", () => twice(row, "Cancel this reminder?", "Cancel it", change(r.id, "cancel"))),
      ),
    );
    return row;
  });
  panelOf(
    "Reminders",
    "Those for this page arrive while it is open and in front of you. A missed one comes late and says so.",
    note,
    all.length
      ? el("ul", {}, rows)
      : el("p", {}, "None. Say “Remind me tomorrow at 9 to call the dentist” in a conversation."),
  );
}

async function showApprovals(note) {
  const { signal } = visit;
  const all = await get("/api/actions");
  if (signal.aborted) return;
  const act = acting(showApprovals);
  const rows = all.map(({ shown, when }) => {
    const change = (verb) =>
      act(async () => {
        const { note } = await post("/api/actions", { do: verb, shown });
        return el("p", {}, note || (verb === "send" ? "Approved." : "Declined."));
      });
    const to = `${shown.recipient} via ${shown.via}`;
    const more = shown.note && el("p", { class: "meta" }, `${shown.note}.`);
    if (shown.state === "unresolved") {
      const box = card(`This may or may not have reached ${to}`, shown.content, [
        button("It arrived", change("arrived"), "do"),
        button("It did not arrive", change("lost"), "do"),
      ]);
      box.append(
        el("p", { class: "meta after" }, `${when}. Check there first. nib will not send it again on its own.`),
      );
      return box;
    }
    if (shown.state === "accepted") return card(`Being sent to ${to}`, shown.content, []);
    const box = card(`Send this to ${to}?`, shown.content, [
      button("Send", change("send"), "do main"),
      button("Don’t send", change("decline"), "do"),
    ]);
    if (more) box.append(more);
    return box;
  });
  panelOf(
    "Approvals",
    "Messages nib wrote for someone else. Each goes out once, exactly as shown, and only if you say so.",
    note,
    all.length ? el("div", {}, rows) : el("p", {}, "Nothing is waiting for you."),
  );
}

async function showFeatures(note) {
  const { signal } = visit;
  const all = await get("/api/features");
  if (signal.aborted) return;
  const act = acting(showFeatures);
  const rows = all.map((f) => {
    const flip = act(async () => {
      const { paused } = await post("/api/features", { name: f.name, on: !f.on });
      if (f.on)
        return [
          el("p", {}, `${f.name} is off. What it saved is still here.`),
          paused > 0 && el("p", {}, `Reminders that were going there are paused: ${paused}.`),
        ];
      return el(
        "p",
        {},
        `${f.name} is on from the next message. ` +
          "If it also works in the background, that begins when “nib up” starts again.",
      );
    });
    const toggle = el(
      "button",
      { type: "button", class: "switch", role: "switch", "aria-checked": String(f.on), "aria-label": f.name },
      el("span", {}, f.on ? "On" : "Off"),
    );
    const row = el(
      "li",
      { class: "row feature" },
      el(
        "div",
        {},
        el("h3", {}, f.name),
        el("p", { class: "meta" }, `It ${f.about}.`),
        el("div", { class: "buttons", hidden: true }, el("button")),
      ),
      toggle,
    );
    toggle.addEventListener("click", (e) => {
      if (f.name !== "web" || !f.on) return flip(e);
      twice(row, "This closes the page. “nib on web” brings it back.", "Close it", flip);
    });
    row.title = f.why;
    return row;
  });
  panelOf(
    "Features",
    "What this assistant can do. A feature that is off adds nothing to a request and does no work.",
    note,
    el("ul", {}, rows),
  );
}

const PANELS = { notes: showNotes, reminders: showReminders, approvals: showApprovals, features: showFeatures };

// Moving around

/** Mark the open place in the menu, and name it at the top on a phone. */
function current() {
  const at = `#${location.hash.slice(1) || "new"}`;
  let open = null;
  for (const a of document.querySelectorAll("#side a")) {
    const here =
      a.getAttribute("href") === at || (temporary && at.startsWith("#t") && a.getAttribute("href") === "#temporary");
    if (here) {
      a.setAttribute("aria-current", "page");
      open = a;
    } else a.removeAttribute("aria-current");
  }
  $("where").textContent = (open?.querySelector(".title") ?? open)?.firstChild.textContent ?? "";
}

async function refresh() {
  try {
    const [now, past] = await Promise.all([get("/api/home"), get("/api/conversations")]);
    home = now;
    $("name").textContent = now.name;
    text.placeholder = `Write to ${now.name}`;
    $("model").textContent = now.to
      ? `${now.to.model}, ${now.to.local ? "stays on this computer" : `sent to ${now.to.host}`}`
      : "No model yet";
    $("waiting").hidden = !now.waiting;
    $("waiting").textContent = now.waiting;
    const rows = past.map((c) =>
      el(
        "li",
        {},
        el(
          "a",
          { href: `#${c.id}` },
          el("span", { class: "title" }, c.title || "Untitled"),
          el("span", { class: "meta" }, c.when),
        ),
      ),
    );
    $("past").replaceChildren(
      rows.length ? el("ul", {}, rows) : el("p", { class: "meta" }, "Conversations appear here."),
    );
    current();
  } catch {
    /* The connection loop below says so. */
  }
}

function menu(open) {
  document.body.classList.toggle("menu", open);
  $("shade").hidden = !open;
  $("main").inert = open;
  $("menu").setAttribute("aria-expanded", String(open));
  if (open) document.querySelector("#side a").focus();
}

async function route() {
  visit.abort();
  visit = new AbortController();
  const { signal } = visit;
  const place = location.hash.slice(1);
  if (chat?.startsWith("t") && place !== chat && !PANELS[place]) post("/api/leave", { id: chat }).catch(() => {});
  menu(false);
  const show = PANELS[place];
  $("talk").hidden = !!show;
  panel.hidden = !show;
  current();
  try {
    if (show) {
      panel.replaceChildren();
      await show();
      panel.querySelector(".top")?.focus();
      return;
    }
    temporary = place === "temporary";
    await openTalk(/^(\d+|t[0-9a-f]+)$/.test(place) ? place : null, signal);
    // On a phone this would cover half the page with a keyboard.
    if (matchMedia("(pointer: fine)").matches) text.focus();
  } catch (e) {
    if (signal.aborted) return;
    const target = show ? panel : log;
    target.replaceChildren(el("p", { class: "warn" }, `${e.message}.`));
    if (!show) chat = null;
  }
}

// Reminders, and whether nib is there

let page = null;
let title = 0;
const here = () => document.visibilityState === "visible";
const mark = () => {
  document.title = title ? `(${title}) nib` : "nib";
};

async function arrive(key) {
  // The server only counts it as delivered after the last of these steps.
  const { text } = await post("/api/take", { id: key });
  const box = el(
    "div",
    {},
    el("p", {}, text),
    button(
      "Done",
      () => {
        box.remove();
      },
      "do",
    ),
  );
  $("arrived").append(box);
  await post("/api/shown", { id: key });
  if (!$("panel").hidden && location.hash === "#reminders") showReminders();
}

async function listen() {
  let lost = false;
  while ($("gate").hidden) {
    try {
      for await (const line of lines(`/api/events?seen=${here()}`)) {
        if (line.type === "hello") {
          page = line.page;
          if (lost) {
            lost = false;
            announce("Connected again");
            $("lost")?.remove();
            refresh();
            if (!live) route();
          }
        } else if (line.type === "offer") arrive(line.key).catch(() => {});
        else if (line.type === "due") {
          title = line.count;
          mark();
        }
      }
    } catch {
      /* Tried again below. */
    }
    page = null;
    if (!$("gate").hidden) return;
    if (!lost) {
      lost = true;
      $("arrived").prepend(
        el(
          "div",
          { id: "lost" },
          el("p", {}, "This page has lost nib. It comes back when “nib up” runs with web switched on."),
        ),
      );
    }
    await wait(2000);
  }
}

document.addEventListener("visibilitychange", () => {
  if (here()) {
    title = 0;
    mark();
    refresh();
  }
  if (page) post("/api/seen", { page, seen: here() }).catch(() => {});
});
$("write").addEventListener("submit", (e) => {
  e.preventDefault();
  send();
});
$("stop").addEventListener("click", () => {
  stop();
  text.focus();
});
$("menu").addEventListener("click", () => menu(true));
$("shade").addEventListener("click", () => {
  menu(false);
  $("menu").focus();
});
$("side").addEventListener("click", (e) => {
  // The same link again still means "start over".
  const a = e.target.closest("a");
  if (a && a.getAttribute("href") === location.hash) route();
});
text.addEventListener("input", grow);
text.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    send();
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || e.isComposing) return;
  if (document.body.classList.contains("menu")) {
    menu(false);
    $("menu").focus();
  } else if (!$("talk").hidden) stop();
});
addEventListener("hashchange", route);

if (localStorage.getItem(KEY)) {
  $("app").hidden = false;
  await refresh();
  if ($("gate").hidden) {
    route();
    listen();
  }
} else {
  shut("Run “nib web” in a terminal and open the address it prints.");
}
