// Runs in every page, in a world of its own: the page's scripts can't see it or change it. It says what a person would see
// there, gives a number to each thing that can be used, and makes sure that a click lands on the thing that was meant.
globalThis.__h = (() => {
  const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "HEAD", "CANVAS", "VIDEO", "AUDIO", "OBJECT", "EMBED", "DATALIST"]);
  const INLINE = new Set(["A", "ABBR", "B", "BDI", "CITE", "CODE", "DATA", "EM", "FONT", "I", "KBD", "LABEL", "MARK", "Q", "S", "SMALL", "SPAN", "STRONG", "SUB", "SUP", "TIME", "U", "VAR"]);
  const PRESSED = "button, summary, area[href], input[type=submit], input[type=button], input[type=reset], input[type=image], [role=button], [role=tab], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option], [role=gridcell][tabindex], [role=treeitem], [onclick]";
  const BOX = "input[type=checkbox], input[type=radio], [role=checkbox], [role=radio], [role=switch]";
  const FIELD = "input:not([type=submit]):not([type=button]):not([type=reset]):not([type=image]):not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable=''], [contenteditable=true], [role=textbox], [role=searchbox], [role=combobox]:not(button)";
  const LINK = "a[href], [role=link]";
  const USED = [PRESSED, BOX, FIELD, LINK].join(", ");
  const MOST = { nodes: 60_000, letters: 200_000, things: 1_500 };
  const plain = (t) => String(t ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]+/g, " ").replace(/\s+/g, " ").trim();
  const short = (t, most = 120) => { const p = plain(t); return p.length > most ? p.slice(0, most) + "…" : p; };
  const numbers = new WeakMap(), things = new Map(), looked = new Map();

  // What is there for a program and not for a person: no size, no colour of its own, pushed off the page, or cut away.
  const rgba = (c) => { const m = /rgba?\(([^)]+)\)/.exec(c); if (!m) return null; const p = m[1].split(/[ ,/]+/).map(Number); return [p[0], p[1], p[2], p[3] ?? 1]; };
  const behind = (e) => { for (let x = e; x; x = x.parentElement || x.getRootNode().host) { const s = getComputedStyle(x); if (s.backgroundImage !== "none") return null; const c = rgba(s.backgroundColor); if (!c) return null; if (c[3] > 0.5) return c; } return [255, 255, 255, 1]; };
  const blends = (e) => { const s = getComputedStyle(e), c = rgba(s.color); if (parseFloat(s.fontSize) < 3) return true; if (!c) return false; if (c[3] < 0.08) return true; const b = behind(e); return !!b && Math.abs(c[0] - b[0]) + Math.abs(c[1] - b[1]) + Math.abs(c[2] - b[2]) < 24; };
  const away = (r) => r.right + scrollX < 1 || r.bottom + scrollY < 1 || r.width < 2 && r.height < 2;
  const shown = (e) => e.checkVisibility ? e.checkVisibility({ visibilityProperty: true, opacityProperty: true, contentVisibilityAuto: false }) : !!e.getClientRects().length;
  const clipped = (e) => { const s = getComputedStyle(e); return s.clipPath.startsWith("inset(50%") || s.clipPath.startsWith("inset(100%") || /^rect\((0|1)px,? (0|1)px,? (0|1)px,? (0|1)px\)$/.test(s.clip) || s.overflow !== "visible" && s.display !== "inline" && (e.clientHeight < 2 || e.clientWidth < 2); };
  // A box or a round one is often made invisible, and its label is drawn instead.
  const there = (e) => { if (shown(e) && !away(e.getBoundingClientRect())) return true; return e.matches(BOX) && [...(e.labels || [])].some((l) => shown(l) && !away(l.getBoundingClientRect())); };

  const ids = (id, e) => plain((id || "").split(/\s+/).map((i) => (i && e.getRootNode().getElementById?.(i)?.textContent) || "").join(" "));
  const name = (e) => short(e.computedName) || short(e.getAttribute("aria-label")) || short(ids(e.getAttribute("aria-labelledby"), e)) || short(e.labels?.[0]?.textContent)
    || (/^(submit|button|reset)$/.test(e.type) && short(e.value)) || (!e.matches(FIELD) && short(e.innerText || e.textContent))
    || short(e.getAttribute("placeholder")) || short(e.getAttribute("title")) || short(e.querySelector?.("img[alt]")?.alt) || short(e.getAttribute("name")) || short(e.id);
  const kind = (e) => e.matches(FIELD) ? (e.type === "file" ? "file" : e.tagName === "SELECT" ? "choice" : "field") : e.matches(BOX) ? "box" : e.matches(LINK) && !e.matches("[role=button]") ? "link" : "button";
  const open = (e) => !(e.disabled || e.getAttribute("aria-disabled") === "true" || e.closest("fieldset[disabled]"));
  // The page may not have to be told what a person has to keep to themselves.
  const secret = (e) => e.type === "password" || /(^|[\s-])(cc-(number|csc|exp|exp-month|exp-year)|current-password|new-password|one-time-code)($|\s)/.test(e.autocomplete || e.getAttribute("autocomplete") || "");
  const value = (e) => secret(e) ? (e.value ? "***" : "") : e.type === "file" ? [...e.files].map((f) => f.name).join(", ") : e.tagName === "SELECT" ? [...e.selectedOptions].map((o) => plain(o.textContent)).join(", ") : plain(e.value ?? e.innerText);
  const on = (e) => e.checked === true || e.getAttribute("aria-checked") === "true";
  const wrong = (e) => e.getAttribute("aria-invalid") === "true" || (() => { try { return e.matches(":user-invalid"); } catch { return false; } })();
  const lead = (e) => { const a = e.closest?.("a[href], area[href]"); if (!a) return ""; try { const u = new URL(a.href); return u.protocol + "//" + u.host + u.pathname; } catch { return a.getAttribute("href"); } };
  // What an address asks for is told as well, but not the long pieces, which may be a key to somebody's account.
  const asks = (e) => { try { const q = [...new URL(e.closest("a[href], area[href]").href).searchParams]; return q.length ? "?" + q.map(([k, v]) => k + "=" + (v.length > 24 ? "…" : v)).join("&") : ""; } catch { return ""; } };
  const form = (e) => { const f = e.form; return f ? (e.getAttribute("formaction") || f.getAttribute("action") || "") + " " + (e.getAttribute("formmethod") || f.getAttribute("method") || "") : ""; };
  /** What makes this thing the one that was looked at. What is typed into it isn't part of that. */
  const print = (e) => [kind(e), name(e), lead(e), form(e), e.type || "", e.getAttribute("onclick") || ""].join("\u0001");

  let next = 1;
  const number = (e) => { let n = numbers.get(e); if (!n) { n = next++; numbers.set(e, n); things.set(n, new WeakRef(e)); } return n; };
  const get = (n) => { const e = things.get(n)?.deref(); return e && e.isConnected ? e : null; };

  const say = (e) => {
    const n = number(e), k = kind(e), state = [];
    looked.set(n, print(e));
    if (!open(e)) state.push("can't be used"); if (e.required || e.getAttribute("aria-required") === "true") state.push("needed"); if (wrong(e)) state.push("marked as wrong" + (e.validationMessage ? ": " + short(e.validationMessage) : ids(e.getAttribute("aria-errormessage"), e) ? ": " + short(ids(e.getAttribute("aria-errormessage"), e)) : ""));
    if (secret(e)) state.push("only for the owner"); if (e.getAttribute("aria-expanded") === "true") state.push("open"); if (e.getAttribute("aria-selected") === "true" || e.getAttribute("aria-pressed") === "true" || e.getAttribute("aria-current") && e.getAttribute("aria-current") !== "false") state.push("chosen");
    const what = k === "field" || k === "file" ? `: ${short(value(e), 300) || "empty"}${/^(date|time|datetime-local|month|week|number|range|color)$/.test(e.type) ? ` (a ${e.type}${e.min ? ` from ${short(e.min)}` : ""}${e.max ? ` to ${short(e.max)}` : ""})` : ""}`
      : k === "choice" ? `: ${short(value(e)) || "nothing"} of ${[...e.options].slice(0, 60).map((o) => short(o.textContent, 60) + (o.disabled ? " (can't be chosen)" : "")).join(" / ")}${e.options.length > 60 ? ` and ${e.options.length - 60} more` : ""}`
      : k === "box" ? (on(e) ? ": on" : ": off") : k === "link" ? ` to ${short(lead(e).replace(location.origin, "") + asks(e), 90) || "?"}` : "";
    return ` [${n} ${k} "${name(e)}"${what}${state.length ? ` (${state.join(", ")})` : ""}] `;
  };

  const read = (start) => {
    next = Math.max(next, start);
    let out = "", nodes = 0, count = 0, hidden = 0, full = false; frames = [];
    const line = () => { if (out && !out.endsWith("\n")) out += "\n"; };
    const put = (t) => { out += out === "" || /\s$/.test(out) ? t.replace(/^\s+/, "") : t; };
    const go = (n, covered) => {
      if (full || (full = ++nodes > MOST.nodes || out.length > MOST.letters || count > MOST.things)) return;
      if (n.nodeType === 3) { const t = plain(n.data); if (!t) { if (n.data) put(" "); return; } if (covered || blends(n.parentElement || n.getRootNode().host || document.body)) { hidden++; return; } return put((/^\s/.test(n.data) ? " " : "") + t + (/\s$/.test(n.data) ? " " : "")); }
      if (n.nodeType !== 1 || SKIP.has(n.tagName.toUpperCase())) return;
      const e = n, tag = e.tagName;
      if (tag === "BR") return line();
      const style = getComputedStyle(e), bare = style.display === "contents";
      if (!bare && !there(e)) {
        // What has no size of its own can still have something in it that a person sees.
        if (shown(e) && e.childElementCount && !clipped(e) && style.overflow === "visible") { for (const c of (e.shadowRoot || e).childNodes) go(c, covered); return; }
        if (plain(e.textContent)) hidden++; return;
      }
      if (!bare && clipped(e)) { if (plain(e.textContent)) hidden++; return; }
      if (e.getAttribute("aria-hidden") === "true" && !e.matches(USED) && !plain(e.innerText)) return;
      if (tag === "IFRAME" || tag === "FRAME") { line(); out += `\u0002${frames.length}\u0003\n`; frames.push(e); return; }
      if (e.matches(FIELD) || e.matches(BOX)) { count++; return put(say(e)); }
      if (e.matches(PRESSED) || e.matches(LINK)) {
        const block = tag !== "A" && !e.matches("button, [role=button], input"), deep = e.querySelector(USED);
        if (!deep || !block) { count++; put(say(e)); if (e.tagName === "SUMMARY") line(); return; }
        count++; put(say(e)); line();
      }
      // The words of a label are the name of its field, which stands there already.
      if (tag === "LABEL" && e.control && there(e.control) && plain([...e.childNodes].map((c) => c.nodeType === 3 || c.nodeType === 1 && !c.matches(USED) && !c.querySelector(USED) ? c.textContent : "").join("")) === name(e.control)) { if (e.contains(e.control)) go(e.control, covered); return; }
      if (tag === "IMG") { const a = short(e.alt); return a ? put(` (picture: ${a}) `) : undefined; }
      const block = !INLINE.has(tag) && !/^(inline|contents)/.test(style.display), cell = tag === "TD" || tag === "TH";
      if (block && !cell) line();
      if (/^H[1-6]$/.test(tag)) out += "#".repeat(+tag[1]) + " ";
      if (tag === "LI") out += "- ";
      if (/^(alert|alertdialog|dialog|status)$/.test(e.getAttribute("role")) || tag === "DIALOG") { line(); out += `(${e.getAttribute("role") === "alert" ? "a warning" : e.getAttribute("role") === "status" ? "news" : "a window in the page"}) `; }
      for (const c of (e.shadowRoot || e).childNodes) go(c, covered);
      if (cell) put(" | ");
      if (block && !cell) line();
    };
    // A page can have one of these over everything else, and then only that can be used.
    const over = [...document.querySelectorAll("dialog:modal")].pop();
    if (over) go(over, false); else if (document.body) go(document.body, false);
    return { title: short(document.title, 200), address: location.href, text: out.replace(/[ \t]+\n/g, "\n").replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim(), next, hidden, full, frames: frames.length };
  };

  /** The frames within this one, in the order in which `read` met them. */
  let frames = [];
  const frame = (i) => frames[i];

  const all = (root, what, out = []) => { for (const e of root.querySelectorAll("*")) { if (e.matches(what)) out.push(e); if (e.shadowRoot) all(e.shadowRoot, what, out); if (out.length > 5_000) break; } return out; };
  const WHAT = { click: USED, fill: FIELD, choose: "select, " + BOX, tick: BOX, attach: "input[type=file]", scroll: USED };
  /** The things that these words fit, for this kind of step. The numbers say which, and not a word of the page. */
  const fits = (verb, words, start) => {
    next = Math.max(next, start);
    const w = plain(words).toLowerCase(), over = [...document.querySelectorAll("dialog:modal")].pop();
    const named = all(over || document, WHAT[verb]).filter((e) => verb === "attach" || there(e) && !clipped(e)).map((e) => [e, name(e).toLowerCase()]).filter(([, n]) => n);
    for (const how of [(n) => n === w, (n) => n.replace(/[\s*:.()]+$/, "") === w.replace(/[\s*:.()]+$/, ""), (n) => n.startsWith(w), (n) => n.includes(w)]) {
      let hit = named.filter(([, n]) => how(n)).map(([e]) => e);
      // A button with a link in it is one thing.
      hit = hit.filter((e) => !hit.some((o) => o !== e && o.contains(e)));
      if (hit.length) return { numbers: hit.slice(0, 12).map(number), many: hit.length, next };
    }
    return { numbers: [], many: 0, next };
  };

  let meant = null, missed = 0;
  // Registered before any script of the page runs. If something slid under the pointer, the page never hears of the click.
  for (const what of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "auxclick", "dblclick"]) addEventListener(what, (e) => {
    if (!meant || !e.isTrusted) return;
    const at = e.composedPath()[0];
    // Enter in a field makes a click on the button of its form, and a label one on its box.
    if (what === "click" && e.detail === 0) return;
    if (!meant.some((m) => m === at || m.contains(at) || at.getRootNode().host && m.contains(at.getRootNode().host))) { missed++; e.stopImmediatePropagation(); e.preventDefault(); }
  }, true);

  const known = (n, must) => {
    const e = get(n);
    if (!e) return { no: "gone" };
    if (must && looked.has(n) && looked.get(n) !== print(e)) return { no: "changed" };
    if (!there(e) && e.type !== "file") return { no: "hidden" };
    if (!open(e)) return { no: "off" };
    return { e };
  };

  return {
    read, frame, fits,
    /** Where to click for number `n`. */
    aim(n, must) {
      const k = known(n, must); if (k.no) return k;
      const e = k.e; e.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      const also = shown(e) && !away(e.getBoundingClientRect()) ? [e] : [...(e.labels || [])].filter(shown), rects = also.flatMap((a) => [...a.getClientRects()].map((r) => [a, r])).filter(([, r]) => r.width > 0 && r.height > 0);
      for (const [a, r] of rects) for (const [fx, fy] of [[0.5, 0.5], [0.2, 0.5], [0.8, 0.5], [0.5, 0.2], [0.5, 0.8]]) {
        const x = r.x + r.width * fx, y = r.y + r.height * fy; let top = a.getRootNode().elementFromPoint?.(x, y);
        if (top && (a === top || a.contains(top) || (top.shadowRoot && top.contains(a)))) { meant = [a, e, ...(e.labels || [])]; missed = 0; return { x, y, kind: kind(e), name: name(e), on: on(e), other: a !== e || top.tagName === "IFRAME" }; }
      }
      return { no: "covered" };
    },
    /** After the click: whether something else would have got it. */
    done() { const m = missed; meant = null; missed = 0; return m; },
    focus(n, must) {
      const k = known(n, must); if (k.no) return k;
      const e = k.e; if (secret(e)) return { no: "secret" }; if (!e.matches(FIELD) || e.tagName === "SELECT" || e.type === "file") return { no: "nofield" }; if (e.readOnly) return { no: "off" };
      e.scrollIntoView({ block: "center", behavior: "instant" }); e.focus();
      if (/^(date|time|datetime-local|month|week|range|color)$/.test(e.type)) return { set: true, name: name(e) };
      if (e.select) e.select(); else { const s = getSelection(); s.selectAllChildren(e); }
      return { set: false, name: name(e), had: (e.value ?? e.innerText) !== "" };
    },
    /** The browser's own pickers take no typing, so their value is put there, as a click in the picker does. */
    set(n, v) {
      const e = get(n); if (!e) return { no: "gone" };
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(e, v);
      if (e.value !== v) return { no: "value", kind: e.type };
      for (const t of ["input", "change"]) e.dispatchEvent(new Event(t, { bubbles: true, composed: true }));
      return {};
    },
    holds(n) { const e = get(n); return e ? e.value ?? e.innerText.replace(/\n$/, "") : null; },
    choose(n, words, must) {
      const k = known(n, must); if (k.no) return k;
      const e = k.e, w = plain(words).toLowerCase(); if (e.tagName !== "SELECT") return { no: "nochoice" };
      const o = [...e.options].filter((o) => !o.disabled), hit = [(o) => plain(o.textContent).toLowerCase() === w || o.value.toLowerCase() === w, (o) => plain(o.textContent).toLowerCase().includes(w)].map((f) => o.filter(f)).find((h) => h.length) || [];
      if (hit.length !== 1) return { no: hit.length ? "many" : "none", many: hit.length };
      e.focus(); e.value = hit[0].value; hit[0].selected = true;
      for (const t of ["input", "change"]) e.dispatchEvent(new Event(t, { bubbles: true, composed: true }));
      return { name: name(e), value: hit[0].value, text: plain(hit[0].textContent) };
    },
    element: get, name: (n) => { const e = get(n); return e ? name(e) : ""; }, isfile: (n) => get(n)?.type === "file", on: (n) => { const e = get(n); return !!e && on(e); },
    wrong: (start) => { next = Math.max(next, start); return { numbers: all(document, FIELD + ", " + BOX).filter((e) => there(e) && wrong(e)).slice(0, 20).map(number), next }; },
    has: (text) => plain(document.body?.innerText).toLowerCase().includes(plain(text).toLowerCase()),
    ready: () => document.readyState,
  };
})();
