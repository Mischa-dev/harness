// Uses the page of `harness web` as its owner would: page.js ADDRESS [FOLDER FOR PICTURES]
const { chromium } = require("playwright");
const assert = require("assert");

(async () => {
  const [address, pictures] = process.argv.slice(2);
  const browser = await chromium.launch();
  const picture = async (page, name) => { if (pictures) await page.screenshot({ path: `${pictures}/${name}.png` }); };
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 720 }, deviceScaleFactor: 2 });
    const wrong = [];
    page.on("pageerror", e => wrong.push(e.message));
    page.on("console", m => { if (m.type() === "error") wrong.push(m.text()); });
    await page.goto(address);
    assert(!page.url().includes("#"), "the word stays in the address bar");
    const say = async text => { await page.fill("textarea", text); await page.keyboard.press("Enter"); };
    const life = page.locator("#life");

    await say("hello");
    await life.getByText("Hello, Sam.").waitFor();
    await say("pay the rent please");
    await life.getByRole("button", { name: "Yes" }).waitFor();
    await picture(page, "question");
    await life.getByRole("button", { name: "Yes" }).click();
    await life.getByText("Rent is paid.").waitFor();
    assert.equal(await life.getByRole("button").count(), 0, "it still asks");
    assert.equal(await life.locator("img").count(), 0, "what an agent wrote became HTML");
    assert.equal(await life.getByText("hello", { exact: true }).count(), 1, "a message is there twice");

    await page.locator("#knows summary").click();
    await page.locator("#knows").getByText("rent: due on the 1st").waitFor();
    await page.locator("#knows").getByText("water the plants").waitFor();
    await picture(page, "knows");
    await page.locator("#knows summary").click();

    await page.reload();
    await life.getByText("Rent is paid.").waitFor();
    await picture(page, "after");
    await page.emulateMedia({ colorScheme: "dark" });
    await page.setViewportSize({ width: 390, height: 780 });
    await picture(page, "phone");
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "it is wider than a phone");
    assert.deepEqual(wrong, []);

    const stranger = await browser.newPage();
    await stranger.goto(address.split("#")[0]);
    await stranger.getByText("Open the address that").waitFor();
    assert.equal(await stranger.locator("nav button").count(), 0);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
