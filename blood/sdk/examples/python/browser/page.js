// What runs in the page itself: it says what can be seen there, and finds what a step is about.
window.__look = (() => {
  const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "HEAD", "CANVAS", "VIDEO", "AUDIO", "OBJECT"]);
  const INLINE = new Set(["A", "ABBR", "B", "BDI", "CITE", "CODE", "DATA", "EM", "FONT", "I", "KBD", "LABEL", "MARK", "Q", "S", "SMALL", "SPAN", "STRONG", "SUB", "SUP", "TIME", "U", "VAR"]);
  const PRESSED = "a[href], button, summary, area[href], input[type=submit], input[type=button], input[type=reset], input[type=image], [role=button], [role=link], [role=tab], [role=menuitem], [role=option], [role=switch], [role=checkbox], [onclick]";
  const FIELDS = "input:not([type=submit]):not([type=button]):not([type=reset]):not([type=image]):not([type=hidden]), textarea, select, [contenteditable=''], [contenteditable=true], [role=textbox], [role=combobox]";
  const plain = (t) => (t || "").replace(/\s+/g, " ").trim();
  const seen = (e) => e.checkVisibility ? e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) : !!e.getClientRects().length;
  const words = (id, e) => plain((id || "").split(/\s+/).map((i) => e.getRootNode().getElementById?.(i)?.textContent || "").join(" "));
  const name = (e) => plain(e.getAttribute("aria-label")) || words(e.getAttribute("aria-labelledby"), e) || plain(e.labels && e.labels[0] && e.labels[0].textContent)
    || (/^(INPUT|BUTTON)$/.test(e.tagName) && /^(submit|button|reset)$/.test(e.type) && plain(e.value)) || (!e.matches(FIELDS) && plain(e.innerText || e.textContent))
    || plain(e.getAttribute("placeholder")) || plain(e.getAttribute("title")) || plain(e.querySelector?.("img[alt]")?.alt) || plain(e.getAttribute("name")) || plain(e.id);
  const inside = (root, what) => { const out = []; const go = (r) => { for (const e of r.querySelectorAll("*")) { if (e.matches(what)) out.push(e); if (e.shadowRoot) go(e.shadowRoot); const d = framed(e); if (d) go(d); } }; go(root); return out; };
  const framed = (e) => { if (e.tagName !== "IFRAME") return null; try { return e.contentDocument && e.contentDocument.body ? e.contentDocument : null; } catch { return null; } };
  const field = (e) => {
    const value = e.type === "password" ? (e.value ? "***" : "") : e.type === "checkbox" || e.type === "radio" ? (e.checked ? "on" : "off") : e.tagName === "SELECT" ? plain(e.selectedOptions[0]?.textContent) : plain(e.value ?? e.innerText);
    const choices = e.tagName === "SELECT" ? ` of ${[...e.options].slice(0, 40).map((o) => plain(o.textContent)).join(" / ")}` : "";
    return `[field "${name(e)}": ${value || "empty"}${choices}]`;
  };
  const read = () => {
    let out = "";
    const line = () => { if (out && !out.endsWith("\n")) out += "\n"; };
    const put = (t) => { out += out === "" || /\s$/.test(out) ? t.replace(/^\s+/, "") : t; };
    const go = (n) => {
      if (n.nodeType === 3) return put(n.data.replace(/\s+/g, " "));
      if (n.nodeType !== 1 || SKIP.has(n.tagName.toUpperCase())) return;
      const e = n, tag = e.tagName;
      if (tag === "BR") return line();
      if (!seen(e) && getComputedStyle(e).display !== "contents") return;
      if (e.matches(FIELDS)) return put(` ${field(e)} `);
      const pressed = tag !== "A" && e.matches(PRESSED);
      if (pressed && !e.querySelector(FIELDS)) return put(` [button "${name(e)}"] `);
      if (tag === "IMG") return e.alt && put(` (picture: ${plain(e.alt)}) `);
      const block = !INLINE.has(tag) && !/^inline/.test(getComputedStyle(e).display);
      const cell = tag === "TD" || tag === "TH";
      if (block && !cell) line();
      if (/^H[1-6]$/.test(tag)) out += "#".repeat(+tag[1]) + " ";
      if (tag === "LI") out += "- ";
      const link = tag === "A" && e.href && plain(e.innerText || e.getAttribute("aria-label"));
      if (link) put("[");
      for (const c of (e.shadowRoot || framed(e)?.body || e).childNodes) go(c);
      if (link) put(`](${e.getAttribute("href").startsWith("#") ? e.getAttribute("href") : e.href})`);
      if (cell) put(" | ");
      if (block && !cell) line();
    };
    if (document.body) go(document.body);
    return { title: document.title, address: location.href, text: out.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim() };
  };
  const best = (all, wanted) => {
    const w = plain(wanted).toLowerCase(), named = all.filter(seen).map((e) => [e, name(e).toLowerCase()]).filter(([, n]) => n);
    for (const fits of [(n) => n === w, (n) => n.startsWith(w), (n) => n.includes(w)]) { const hit = named.find(([, n]) => fits(n)); if (hit) return { e: hit[0] }; }
    return { others: [...new Set(named.map(([e]) => name(e)))].slice(0, 25) };
  };
  const place = (e) => {
    e.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2, top = e.getRootNode().elementFromPoint?.(x, y);
    // In a frame, or below something else, a click at a place would hit another thing.
    return e.ownerDocument === document && top && (e === top || e.contains(top) || top.contains(e)) ? { x, y } : null;
  };
  return {
    read,
    click(wanted) {
      const { e, others } = best([...inside(document, PRESSED), ...inside(document, "input[type=checkbox], input[type=radio], label")], wanted);
      if (!e) return { missing: others };
      if (e.target) e.target = "_self";
      const at = place(e);
      if (!at) e.click();
      return at || {};
    },
    into(wanted) {
      const { e, others } = best(inside(document, FIELDS), wanted);
      if (!e) return { missing: others };
      e.scrollIntoView({ block: "center" }); e.focus(); e.select?.();
      return {};
    },
    choose(wanted, what) {
      const { e, others } = best(inside(document, "select"), wanted);
      if (!e) return { missing: others };
      const w = plain(what).toLowerCase(), o = [...e.options].find((o) => plain(o.textContent).toLowerCase() === w) || [...e.options].find((o) => plain(o.textContent).toLowerCase().includes(w));
      if (!o) return { missing: [...e.options].map((o) => plain(o.textContent)).slice(0, 40) };
      e.value = o.value; e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true }));
      return {};
    },
    has: (text) => (document.body?.innerText || "").toLowerCase().includes(text.toLowerCase()),
  };
})();
// A new window would be one that nobody looks at.
window.open = (address) => { if (address) location.href = address; return null; };
