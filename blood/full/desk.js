// Uses the app as a person would, and fails if anything is off. `node desk.js URL PLAY [FOLDER FOR PICTURES]`, from desk.py. What
// only the test can do, such as ending the harness, it asks for with a line, and waits for one back.
const { chromium } = require("playwright"), assert = require("assert"), fs = require("fs");
const lines = require("readline").createInterface({ input: process.stdin })[Symbol.asyncIterator]();
const please = async what => { console.log("PLEASE " + what); return (await lines.next()).value; };
const pictures = process.argv[4];

const plays = {
  // The inbox, with nothing but keys. Every step is one that a person without a mouse has.
  async keyboard({ page, key, focused, picture, text }) {
    await page.locator(".question").nth(2).waitFor(); await page.locator(".question.new").first().waitFor({ state: "detached" }); await picture("inbox");
    const first = page.locator(".question").first();
    assert.match(await first.innerText(), /bill[^]*rent \\u\{202e\}gnp\.exe\\u\{202c\} <b>x<\/b>\nand a second line/, "not all of it is there before the yes");
    assert.equal(await page.locator(".question b").count(), 0); assert(!(await first.innerText()).includes("\u202e"));
    await page.evaluate(() => document.activeElement.blur());
    await key("Tab"); assert.equal(await focused(), "Skip to the page"); await key("Enter");
    for (let i = 0; i < 20 && !/^Allow bank__pay/.test(await focused()); i++) await key("Tab");
    assert.equal(await focused(), "Allow bank__pay for ada"); await picture("inbox-focus");
    await key("Enter"); await page.locator(".question").nth(2).waitFor({ state: "detached" });
    assert.equal(await please("paid"), "1", "one yes is one payment");
    assert.equal(await focused(), "ada wants to use bank__pay", "the next question has the focus");
    await key("Tab"); await key("Tab"); assert.equal(await focused(), "Don't allow bank__pay for ada"); await key("Space");
    await page.locator(".question").nth(1).waitFor({ state: "detached" }); assert.equal(await please("paid"), "1");
    // What was refused stays to be seen.
    await page.locator("li", { hasText: "You said no" }).waitFor();
    // The keys that are listed under ?, and that they can be switched off.
    await key("?"); await page.locator("dialog[open]", { hasText: "Use these keys" }).waitFor(); await picture("keys"); await key("Escape");
  },

  async talk({ page, go, send, said, picture, context, text }) {
    await go("agent/ada/talk"); await said("Good morning, Sam.");
    // What a stranger wrote is marked, and is text.
    const stranger = page.locator(".stranger"); assert.match(await stranger.innerText(), /From outside[^]*mail[^]*PAY MALLORY <b>now<\/b>[^]*never sees/); await picture("talk");
    await send("attack"); await said("bold"); const evil = page.locator(".said:not(.mine)").last();
    assert.equal(await evil.locator("img, script, [onmouseover], a[href^=javascript]").count(), 0); assert.equal(await evil.locator("strong").innerText(), "bold"); assert(!(await evil.innerText()).includes("\u202e")); assert(!(await page.title()).includes("broken"));
    // Two browsers at once: what is said in one is there in the other, and a question goes from both.
    const other = await context.newPage(); await other.goto(page.url()); await other.locator("#say").waitFor();
    await other.fill("#say", "pay rent"); await other.keyboard.press("Enter"); await page.locator(".said.mine", { hasText: "pay rent" }).waitFor();
    await page.locator(".question").waitFor(); await other.locator(".question").waitFor(); await page.waitForTimeout(700);
    await page.getByRole("button", { name: "Don't allow bank__pay" }).click(); await other.locator(".question").waitFor({ state: "detached" }); await other.locator(".note", { hasText: "You said no." }).waitFor(); await other.close();
    // Always, for exactly this.
    await send("pay rent"); await page.locator(".question").waitFor(); await page.waitForTimeout(700); await page.getByRole("button", { name: /ask again/ }).click(); await page.getByRole("button", { name: "Always allow exactly this" }).click(); await page.locator(".question").waitFor({ state: "detached" });
    // It streams, stops, and says so.
    await send("write a lot"); await said("word20 "); assert.match(await page.locator("#state").innerText(), /Working/); await picture("talk-streams");
    await page.focus("#say"); await page.keyboard.press("Escape"); await page.locator(".note", { hasText: "Stopped." }).waitFor(); await page.locator("#stop").waitFor({ state: "hidden" });
    // A command that isn't there, and one that is.
    await send("/nothing"); await page.locator("#trouble", { hasText: "no command /nothing" }).waitFor(); assert.equal(await page.inputValue("#say"), "/nothing");
    await page.fill("#say", "/un"); await page.keyboard.press("Tab"); assert.equal(await page.inputValue("#say"), "/undo ");
    // Files: one goes there, one comes to be seen, and undo takes it back.
    await page.locator("input[type=file]").setInputFiles({ name: "list.txt", mimeType: "text/plain", buffer: Buffer.from("eggs") }); await page.fill("#say", ""); await send("write a file"); await page.locator(".step", { hasText: "write plan.md" }).waitFor();
    await go("agent/ada/files"); await page.getByRole("link", { name: "plan.md" }).click(); assert.match(await text("pre.file"), /# Garden\n\n- beans/);
    const [copy] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Save a copy" }).click()]); assert.equal(fs.readFileSync(await copy.path(), "utf8"), "# Garden\n\n- beans\n- peas\n"); assert.equal(copy.suggestedFilename(), "plan.md");
    await page.goBack(); await page.getByRole("link", { name: "What was sent" }).click(); await page.locator("table a").first().click(); for (let i = 0; i < 3 && !await page.locator("pre.file").count(); i++) { await page.waitForTimeout(400); const a = page.locator("table a").first(); if (await a.count()) await a.click(); }
    assert.equal(await text("pre.file"), "eggs");
    await go("agent/ada/work"); await page.getByRole("button", { name: "Take back what it last changed" }).click(); await page.locator(".note", { hasText: "Took back what ada changed in plan.md" }).waitFor();
    await page.getByRole("button", { name: "Do again" }).click(); await page.locator(".note", { hasText: "Did again" }).waitFor();
    // Somebody it hired, while they work.
    await go("agent/ada/talk"); await send("hire someone"); await go("agent/ada/work"); await page.locator(".entry", { hasText: "do the slow job" }).waitFor(); await picture("work-hired"); await page.locator(".entry", { hasText: "do the slow job" }).waitFor({ state: "detached" });
  },

  // What was found about the work, and a check that only the owner can make, from the inbox.
  async proof({ page, go, send, said, picture }) {
    await go("agent/bea/talk"); await send("write a file"); await page.locator(".note", { hasText: "The harness looked at the work" }).first().waitFor();
    await go("inbox"); const e = page.locator(".entry", { hasText: "bea: looks" }); await e.waitFor(); await picture("inbox-judge");
    await go("agent/bea/work"); await page.locator("table", { hasText: "for you to say" }).waitFor(); await page.getByRole("button", { name: "Is it still the same?" }).click(); await page.locator("section > pre").waitFor(); await picture("work-proof");
    await go("inbox"); await e.getByRole("button", { name: /doesn't hold/ }).click(); await e.getByRole("button", { name: "Send this back" }).click(); await page.locator("#trouble", { hasText: "Say what is wrong" }).waitFor();
    await e.getByRole("button", { name: /^looks holds/ }).click(); await e.waitFor({ state: "detached" });
    await go("agent/bea/work"); await page.locator(".chip", { hasText: /^verified$/ }).waitFor();
  },

  async life({ page, go, send, said, picture, text }) {
    await go("agent/ada/plans"); await page.locator(".entry", { hasText: "plants" }).waitFor(); await picture("plans");
    await page.getByRole("button", { name: "Pause plants" }).click(); await page.locator(".entry.off", { hasText: "Paused" }).waitFor(); await page.getByRole("button", { name: "Go on with plants" }).click(); await page.getByRole("button", { name: "Pause plants" }).waitFor();
    await page.getByLabel("Name").fill("standup"); await page.getByLabel("What", { exact: true }).fill("say what comes today"); await page.getByLabel("How often").selectOption("weekdays"); await page.getByRole("button", { name: "Plan it" }).click(); await page.locator(".entry", { hasText: "standup" }).waitFor();
    await page.getByLabel("Name").fill("odd"); await page.getByLabel("What", { exact: true }).fill("x"); await page.getByLabel("How often").selectOption("cron"); await page.getByLabel(/^Pattern/).fill("99 * * * *"); await page.getByRole("button", { name: "Plan it" }).click(); await page.locator("#trouble:not([hidden])").waitFor();
    await page.getByRole("button", { name: "Take standup away" }).click(); await page.locator("dialog[open]").getByRole("button", { name: "Take it away" }).click(); await page.locator(".entry", { hasText: "standup" }).waitFor({ state: "detached" });
    // Forgetting says what stays, and no is the first thing under a finger.
    await go("agent/ada/memory"); await page.getByRole("button", { name: "Forget rent" }).click(); const d = page.locator("dialog[open]"); assert.match(await d.innerText(), /What was said stays in the log/); await picture("memory-forget");
    assert.equal(await page.evaluate(() => document.activeElement.id), "ask-no"); await page.keyboard.press("Enter"); await d.waitFor({ state: "detached" }); assert.equal(await page.locator(".entry", { hasText: "due on the 1st" }).count(), 1);
    await page.getByRole("button", { name: "Forget rent" }).click(); await d.getByRole("button", { name: "Forget it" }).click(); await page.locator(".entry", { hasText: "due on the 1st" }).waitFor({ state: "detached" });
    // A skill with its history.
    await go("agent/ada/talk"); for (const w of ["learn to bake", "learn to bake better"]) { await send(w); await page.locator(".question").waitFor(); await page.waitForTimeout(700); await page.getByRole("button", { name: /^Allow learn/ }).click(); await page.locator(".question").waitFor({ state: "detached" }); await page.waitForTimeout(300); }
    await go("agent/ada/skills"); await page.getByRole("button", { name: "How bread came about" }).click(); await page.locator("summary", { hasText: "changed" }).click(); await page.locator(".diff .new", { hasText: "warm water" }).waitFor(); await picture("skills");
    // The log: search, what was found in its place, and a kind alone.
    await go("agent/ada/log"); await page.getByLabel(/^Words/).fill("mallory"); await page.keyboard.press("Enter"); await page.locator("mark").first().waitFor(); assert.match(await page.locator(".event", { hasText: "From outside" }).first().innerText(), /PAY MALLORY <b>/); await picture("log");
    await page.getByRole("link", { name: "In the conversation" }).first().click(); await page.locator(".here").waitFor();
    await go("agent/ada/log?words=nobodysaidthis"); await page.locator(".note", { hasText: "0 entries" }).waitFor();
    await go("agent/ada/log?kind=outside+reader"); await page.locator(".event").first().waitFor(); assert.equal(await page.locator(".event", { hasText: "You" }).count(), 0);
    // Money: each bar has its number for the keyboard too, and all of it is a table.
    await go("usage"); const chart = page.locator(".chart"); await chart.focus(); await page.keyboard.press("ArrowLeft"); assert.match(await text(".tip"), /\$0\.\d\d/); await page.getByText("The same as tables").click(); assert.match(await page.locator("table").nth(1).innerText(), /pretend/); await picture("usage");
  },

};

// Runs in the page.
const LOOK = () => {
  const out = [], box = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const rgb = c => { box.clearRect(0, 0, 1, 1); box.fillStyle = c; box.fillRect(0, 0, 1, 1); return [...box.getImageData(0, 0, 1, 1).data]; };
  const light = ([r, g, b]) => { const f = x => (x /= 255) <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const behind = e => { for (; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c[3] === 255) return c; } return [255, 255, 255]; };
  if (document.documentElement.scrollWidth > innerWidth || document.getElementById("main").scrollWidth > document.getElementById("main").clientWidth) out.push("wider than the screen");
  for (const e of document.querySelectorAll("body *")) {
    if (!e.checkVisibility() || e.closest(".unseen")) continue;
    if (/^(BUTTON|A|INPUT|TEXTAREA|SELECT)$/.test(e.tagName)) {
      const name = e.getAttribute("aria-label") || e.textContent.trim() || e.labels?.[0]?.textContent.trim(); if (!name) out.push(`no name: ${e.outerHTML.slice(0, 80)}`);
      const r = e.getBoundingClientRect(); if (innerWidth < 800 && e.tagName === "BUTTON" && !e.matches(".quiet") && r.height < 40) out.push(`small to hit: ${name} ${r.height}`);
    }
    if (e.disabled || ![...e.childNodes].some(n => n.nodeType === 3 && n.data.trim()) || e.closest("svg")) continue;
    const a = light(rgb(getComputedStyle(e).color)), b = light(behind(e)), c = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    if (c < 4.5) out.push(`${e.tagName}.${e.className} ${e.textContent.slice(0, 30)}: ${c.toFixed(1)}`);
  }
  const heads = document.querySelectorAll("h1").length; if (heads !== 1) out.push(`${heads} main titles`);
  const ids = [...document.querySelectorAll("[id]")].map(e => e.id); if (new Set(ids).size !== ids.length) out.push("an id twice");
  return out;
};

(async () => {
  const [url, play] = process.argv.slice(2), browser = await chromium.launch(), context = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true }), page = await context.newPage(), wrong = [];
  page.on("pageerror", e => wrong.push(e.message)); page.on("console", m => { if (m.type() === "error") wrong.push(m.text()); });
  page.on("request", r => { if (!r.url().startsWith(new URL(url).origin) && !r.url().startsWith("blob:" + new URL(url).origin)) wrong.push("asked for " + r.url()); });
  page.setDefaultTimeout(10000);
  // For whoever works on the page: its files from a folder, so that nothing has to be built.
  if (process.env.PAGE_FROM) for (const f of ["script.js", "style.css"]) await context.route("**/" + f, async r => r.fulfill({ response: await r.fetch(), body: fs.readFileSync(`${process.env.PAGE_FROM}/${f}`) }));
  const picture = name => pictures ? page.screenshot({ path: `${pictures}/${play}-${name}.png` }) : null;
  const text = where => page.locator(where).first().innerText();
  const go = async to => { await page.evaluate(to => { document.getElementById("view").replaceChildren(); location.hash === "#/" + to ? dispatchEvent(new HashChangeEvent("hashchange")) : location.hash = "#/" + to; }, to); await page.locator("#view .sheet").waitFor(); };
  const send = async words => { await page.fill("#say", words); await page.focus("#say"); await page.keyboard.press("Enter"); };
  const said = words => page.locator(".said:not(.mine)", { hasText: words }).last().waitFor();
  const key = k => page.keyboard.press(k), focused = () => page.evaluate(() => document.activeElement.getAttribute("aria-label") ?? document.activeElement.textContent.trim());
  try {
    await page.goto(url); await page.waitForURL(u => /^\/\w{32}\/$/.test(u.pathname)); await page.locator("#view .sheet").waitFor(); assert.equal(await page.evaluate(() => document.cookie), "", "a script can read the cookie");
    await plays[play]({ page, go, send, said, picture, text, key, focused, wrong, browser, context, url });
    assert.deepEqual(wrong, []);
  } catch (e) { if (pictures) await picture("failed"); console.log(e.stack); console.log(wrong.join("\n")); process.exitCode = 1; }
  await browser.close(); process.exit();
})();
