// Uses the page as a person would, and fails if anything is off. `node page.js URL [FOLDER FOR PICTURES]`
const { chromium } = require("playwright"), assert = require("assert");
// What axe-core finds. AXE is the path of its axe.min.js.
const axe = async page => {
  if (!process.env.AXE) return [];
  await page.evaluate(require("fs").readFileSync(process.env.AXE, "utf8"));
  const found = await page.evaluate(() => axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] }));
  return found.violations.flatMap(v => v.nodes.map(n => `${v.id} (${v.impact}), ${v.help}: ${n.html.slice(0, 120)}`));
};
(async () => {
  const [url, pictures] = process.argv.slice(2), browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1180, height: 780 } }), page = await context.newPage(), wrong = [];
  page.on("pageerror", e => wrong.push(e.message)); page.on("console", m => { if (m.type() === "error") wrong.push(m.text()); });
  page.on("request", r => { if (!r.url().startsWith(new URL(url).origin)) wrong.push("asked for " + r.url()); });
  page.setDefaultTimeout(8000);
  const picture = name => pictures ? page.screenshot({ path: `${pictures}/${name}.png` }) : null;
  const send = async words => { await page.fill("#say", words); await page.keyboard.press("Enter"); };
  const said = words => page.locator(".said:not(.mine)", { hasText: words }).last().waitFor();
  try {
    await page.goto(url); await page.waitForURL(u => u.pathname.endsWith("/"));
    assert.equal(await page.evaluate(() => document.cookie), "", "a script can read the cookie");
    await page.locator("#log .note", { hasText: "haven't talked" }).waitFor();
    await send("hello"); await said("Hello, Sam."); await picture("page-hello");
    // What it did is one line that opens.
    assert.match(await page.locator(".step summary").innerText(), /3 steps: remember, remind, look\s+1 failed/);
    await page.locator(".step summary").click(); assert.match(await page.locator(".step .one").last().innerText(), /nowhere/);
    // Text from a model stays text.
    await send("attack"); await said("bold");
    const evil = page.locator(".said:not(.mine)").last();
    assert.equal(await evil.locator("img, script, [onmouseover]").count(), 0); assert.equal(await evil.locator("a[href^=javascript]").count(), 0);
    assert.equal(await evil.locator("strong").innerText(), "bold"); assert(!(await evil.innerText()).includes("\u202e")); assert(!(await page.title()).includes("broken"));
    // A yes, with everything in sight that it is for.
    await send("rent please"); const question = page.locator(".question"); await question.waitFor();
    assert.match(await question.innerText(), /bank__pay[^]*bill[^]*rent \\u\{202e\}<b>x<\/b>/); await said("I need your yes"); await picture("page-question");
    assert.match(await page.locator("nav .waits").innerText(), /needs your yes/);
    await question.getByRole("button", { name: /ask again/ }).click(); await question.getByRole("button", { name: "Always allow all of bank__pay" }).waitFor(); await picture("page-always");
    await question.getByRole("button", { name: "Allow", exact: true }).click(); await said("Rent is paid."); assert.equal(await page.locator(".question").count(), 0);
    // A message that arrived although the line broke before anybody said so, is there once: also when it is sent again by then.
    for (const [words, again] of [["then heard", false], ["sent anew", true]]) {
      await context.route("**/send", async r => { const q = r.request(), h = await q.allHeaders(); delete h["content-length"]; await r.abort(); setTimeout(() => context.request.post(q.url(), { headers: h, data: q.postData() }), 700); }, { times: 1 });
      await send("hello " + words); await page.locator("#trouble", { hasText: "still here to send again" }).waitFor(); assert.equal(await page.inputValue("#say"), "hello " + words); if (again) await page.keyboard.press("Enter");
      await page.waitForTimeout(1800); assert.equal(await page.inputValue("#say"), "", words); assert(await page.locator("#trouble").isHidden(), words);
    }
    await page.reload(); await page.locator(".said.mine").first().waitFor(); await page.waitForTimeout(500); for (const words of ["then heard", "sent anew"]) assert.equal(await page.locator(".said.mine", { hasText: words }).count(), 1, words); wrong.splice(0, wrong.length, ...wrong.filter(w => !/ERR_FAILED/.test(w)));
    // It streams, and stops when told to.
    await send("write a lot"); await said("word20 "); assert(await page.locator("#stop").isVisible());
    assert.match(await page.locator("#state").innerText(), /Working/);
    await page.focus("#say"); await page.keyboard.press("Escape"); await page.locator(".note", { hasText: "Stopped." }).waitFor(); assert(!(await page.locator("#stop").isVisible()));
    // Files go along: from the button, pasted, and never too large.
    await page.locator("#pick").setInputFiles([{ name: "list.txt", mimeType: "text/plain", buffer: Buffer.from("eggs") }, { name: "wrong.txt", mimeType: "text/plain", buffer: Buffer.from("x") }]);
    await page.getByRole("button", { name: "Leave out wrong.txt" }).click(); assert.equal(await page.locator("#files li").count(), 1); await picture("page-files");
    await send("what is on it?"); await said("It says eggs."); assert(await page.locator("#files").isHidden());
    await page.evaluate(async () => {
      const c = new OffscreenCanvas(3000, 2000), g = c.getContext("2d"), d = g.createImageData(3000, 2000); for (let i = 0; i < d.data.length; i += 65536) crypto.getRandomValues(d.data.subarray(i, i + 65536)); g.putImageData(d, 0, 0);
      const t = new DataTransfer(); t.items.add(new File([await c.convertToBlob()], "noise.png", { type: "image/png" })); document.getElementById("say").dispatchEvent(new ClipboardEvent("paste", { clipboardData: t, bubbles: true, cancelable: true }));
    });
    await page.locator("#files li, #trouble:not([hidden])").first().waitFor(); assert.match(await page.locator("#now").innerText(), /noise\.jpg/);
    for (const b of await page.locator("#files button").all()) await b.click();
    await page.locator("#pick").setInputFiles({ name: "big.bin", mimeType: "application/zip", buffer: Buffer.alloc(12000000) }); await page.locator("#trouble", { hasText: "too large" }).waitFor();
    // The other views.
    await page.focus("#tab-talk"); await page.keyboard.press("ArrowRight"); await page.locator("#memory .entry", { hasText: "due on the 1st" }).waitFor();
    assert.match(await page.locator("#memory").innerText(), /water the plants/);
    // What somebody has begun to write stays when the page is told something new, wherever they look meanwhile.
    await page.getByLabel("Name").fill("color"); await page.getByLabel("Text", { exact: true }).fill("likes blue"); await page.evaluate(() => { document.activeElement.blur(); return wants("agent"); });
    await page.waitForTimeout(300); assert.equal(await page.getByLabel("Name").inputValue() + await page.getByLabel("Text", { exact: true }).inputValue(), "colorlikes blue"); await page.getByRole("button", { name: "Save" }).click();
    await page.locator("#memory .entry", { hasText: "likes blue" }).waitFor(); await picture("page-memory");
    const forget = page.getByRole("button", { name: "Forget rent" }); await forget.click(); await forget.click();
    await page.locator("#memory .entry", { hasText: "due on the 1st" }).waitFor({ state: "detached" });
    // What is half written for one agent isn't there for another.
    await page.getByLabel("Name").fill("half"); await page.getByLabel("Text", { exact: true }).fill("meant for ada"); await page.evaluate(() => { document.activeElement.blur(); go("bea"); });
    await page.locator("#memory .none", { hasText: "noted nothing" }).waitFor(); assert.equal(await page.getByLabel("Name").inputValue(), ""); await page.evaluate(() => go("ada")); await page.waitForTimeout(300);
    await page.click("#tab-usage"); await page.locator("#usage .total").waitFor(); assert.match(await page.locator("#usage").innerText(), /pretend[^]*In all/); await picture("page-usage");
    await page.click("#tab-parts"); await page.locator("#parts .none").waitFor();
    await page.click("#tab-search"); await page.fill("#words", "need rent"); await page.keyboard.press("Enter"); await page.locator("#found mark").first().waitFor(); await picture("page-search");
    await page.locator("#found .link").first().click(); await page.locator(".here").waitFor();
    await page.click("#down"); await page.locator(".here").waitFor({ state: "detached" });
    // Someone else is another conversation.
    await page.locator("nav button", { hasText: "bea" }).click(); await page.locator("#log .note", { hasText: "with bea" }).waitFor();
    await page.locator("nav button", { hasText: "ada" }).click(); await said("Rent is paid.");
    // On a phone nothing is wider than the screen, and in the dark everything can be read.
    await page.setViewportSize({ width: 360, height: 740 }); await page.emulateMedia({ colorScheme: "dark" }); await page.click("#tab-talk"); await picture("page-phone");
    for (const width of [360, 320]) for (const view of ["talk", "memory", "parts", "usage", "search"]) {
      await page.setViewportSize({ width, height: 640 }); await page.click("#tab-" + view); await page.waitForTimeout(100); assert.deepEqual(await axe(page), []); if (width === 320) await picture("page-320-" + view);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${view} is wider than ${width} px`);
    }
    // Every control has a name, and text stands out from what is behind it, in the light and in the dark.
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme });
      const bad = await page.evaluate(() => {
        const box = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
        const rgb = c => { box.clearRect(0, 0, 1, 1); box.fillStyle = c; box.fillRect(0, 0, 1, 1); return [...box.getImageData(0, 0, 1, 1).data]; };
        const light = ([r, g, b]) => { const f = x => (x /= 255) <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
        const behind = e => { for (; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c[3] === 255) return c; } return [255, 255, 255]; };
        const out = [];
        for (const main of document.querySelectorAll("[role=tabpanel]")) main.hidden = false;
        for (const e of document.querySelectorAll("body *")) {
          if (!e.offsetParent || e.disabled || ![...e.childNodes].some(n => n.nodeType === 3 && n.data.trim())) continue;
          const a = light(rgb(getComputedStyle(e).color)), b = light(behind(e)), c = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          if (c < 4.5) out.push(`${e.tagName}.${e.className} ${e.textContent.slice(0, 30)}: ${c.toFixed(1)}`);
        }
        for (const e of document.querySelectorAll("button, input, select, textarea")) if (!(e.innerText?.trim() || e.labels?.length || e.getAttribute("aria-label"))) out.push("no name: " + e.outerHTML.slice(0, 80));
        for (const main of document.querySelectorAll("[role=tabpanel]")) main.hidden = main.id !== "search";
        return out;
      });
      assert.deepEqual(bad, [], colorScheme);
    }
    // The address was for one browser.
    const other = await (await browser.newContext()).newPage(); assert.equal((await other.goto(url)).status(), 401);
    assert.deepEqual(wrong, []);
  } catch (e) { await picture("page-wrong"); console.log(e.message, wrong, await page.locator("body").innerText()); process.exitCode = 1; }
  await browser.close();
})();
