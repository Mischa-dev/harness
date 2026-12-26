// Uses the app once, with a clock. From desk.py, which says what each number is.
const { chromium } = require("playwright");
const lines = require("readline").createInterface({ input: process.stdin })[Symbol.asyncIterator]();
const please = async what => { console.log("PLEASE " + what); return (await lines.next()).value; };

(async () => {
  const browser = await chromium.launch(), page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage(), out = {};
  let asks = 0; page.on("request", () => asks++);
  await page.goto(process.argv[2]); await page.waitForURL(u => /^\/\w{32}\/$/.test(u.pathname)); await page.locator("#view .sheet").waitFor();
  // The page as somebody opens it who used it before: all of it from the program, nothing kept by the browser.
  const address = page.url().split("#")[0] + "#/agent/ada/talk"; await page.goto("about:blank");
  await page.addInitScript(() => {
    window.painted = () => new Promise(r => requestAnimationFrame(() => setTimeout(r)));   // The page allows no `eval`, so it is here.
    const look = () => { if (document.querySelectorAll("#log .said").length > 5 && document.getElementById("say")) requestAnimationFrame(() => setTimeout(() => { window.firstMs = performance.now(); })); else requestAnimationFrame(look); };
    requestAnimationFrame(look);
  });
  await page.goto(address); await page.waitForFunction(() => window.firstMs); out.first_ms = [await page.evaluate(() => window.firstMs)];

  // Times are taken inside of the page, so that nothing of what drives it is in them.
  await page.focus("#say");
  await page.evaluate(() => { window.keys = []; document.getElementById("say").addEventListener("keydown", async e => { const t = e.timeStamp; await window.painted(); window.keys.push(performance.now() - t); }, true); });
  await page.keyboard.type("When is the water due? I forgot, and the bill is not here.", { delay: 20 }); await page.waitForTimeout(100); out.key_ms = await page.evaluate(() => window.keys);

  out.sent_ms = [];
  for (let i = 0; i < 5; i++) {
    await page.fill("#say", `question ${i} of now`); await page.focus("#say");
    await page.evaluate(i => { window.sent = 0; let t = 0; document.getElementById("say").addEventListener("keydown", e => { t = e.timeStamp; }, { capture: true, once: true });
      const o = new MutationObserver(async () => { if (t && [...document.querySelectorAll("#log .said.mine")].slice(-3).some(e => e.textContent.includes(`question ${i} of now`))) { o.disconnect(); await window.painted(); window.sent = performance.now() - t; } }); o.observe(document.getElementById("log"), { childList: true, subtree: true }); }, i);
    await page.keyboard.press("Enter"); await page.waitForFunction(() => window.sent); out.sent_ms.push(await page.evaluate(() => window.sent)); await page.waitForTimeout(300);
  }

  // Up through the whole life, 60 things at a time, and then down again without a stop.
  out.earlier_ms = []; const button = page.getByRole("button", { name: "Show what was before" });
  for (let i = 0; i < 40 && await button.isVisible(); i++) out.earlier_ms.push(await button.evaluate(async b => {
    const log = document.getElementById("log"), was = log.childElementCount, t = performance.now(); b.click(); while (log.childElementCount === was && performance.now() - t < 5000) await new Promise(requestAnimationFrame); await window.painted(); return performance.now() - t; }));
  out.things = [await page.evaluate(() => document.getElementById("log").childElementCount)];
  out.frame_ms = await page.evaluate(() => new Promise(done => { const s = document.getElementById("scroll"), gaps = []; let last = 0; s.scrollTop = 0;
    const step = now => { if (last) gaps.push(now - last); last = now; s.scrollTop += 200; if (gaps.length < 300 && s.scrollTop + s.clientHeight < s.scrollHeight - 1) requestAnimationFrame(step); else done(gaps); }; requestAnimationFrame(step); }));
  out.key_long_ms = []; await page.evaluate(() => { window.keys = []; }); await page.focus("#say"); await page.keyboard.type("And now, with all of it above?", { delay: 20 }); await page.waitForTimeout(200); out.key_long_ms = await page.evaluate(() => window.keys);
  await page.fill("#say", "");

  out.again_ms = [];
  for (const [name, wait] of [["Work", ".sheet"], ["Conversation", "#say"], ["Files", ".sheet"], ["Conversation", "#say"], ["Log", ".sheet"]]) {
    const ms = await page.evaluate(async ([name, wait]) => { const a = [...document.querySelectorAll("#pages a, nav a")].find(a => a.textContent.trim() === name); if (!a) return -1;
      const t = performance.now(), hash = a.getAttribute("href"); a.click(); while (!(location.hash === hash && !document.querySelector("#view > .none") && document.querySelector("#view " + wait)) && performance.now() - t < 5000) await new Promise(requestAnimationFrame); await window.painted(); return performance.now() - t; }, [name, wait]);
    if (ms < 0) console.log("no page " + name); else out.again_ms.push(ms);
  }
  await page.waitForTimeout(1000); asks = 0; await please("rest"); out.page_idle_asks = [asks];
  console.log(JSON.stringify(out)); await browser.close(); process.exit();
})().catch(e => { console.log(e.stack); process.exit(1); });
