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
    for (let i = 0; i < 100 && await please("paid") === "0"; i++) await page.waitForTimeout(100);
    assert.equal(await please("paid"), "1", "one yes is one payment");
    assert.equal(await focused(), "ada wants to use bank__pay", "the next question has the focus");
    await key("Tab"); await key("Tab"); assert.equal(await focused(), "Don't allow bank__pay for ada"); await key("Space");
    await page.locator(".question").nth(1).waitFor({ state: "detached" }); assert.equal(await please("paid"), "1");
    // What was refused stays to be seen.
    await page.locator("li", { hasText: "You said no" }).waitFor();
    // The keys that are listed under ?, and that they can be switched off.
    await key("?"); await page.locator("dialog[open]", { hasText: "Use these keys" }).waitFor(); await picture("keys"); await key("Escape");
    await key("]"); await page.waitForURL(/agent\/ada\/talk/); await key("9"); await page.waitForURL(/agent\/ada\/parts/); await key("]"); await page.waitForURL(/agent\/bea\/parts/);
    // The address comes first and the page a moment later. Then its title has the focus.
    await page.waitForFunction(() => document.activeElement.id === "title" && /^Parts – bea/.test(document.title)); assert.match(await focused(), /^bea/);
    await key("/"); await page.waitForURL(/bea\/log/); await page.waitForFunction(() => document.activeElement.type === "search");
    await key("i"); assert.match(page.url(), /bea\/log/, "a letter in a field is a letter");
    await page.evaluate(() => document.activeElement.blur()); await key("c"); await page.waitForURL(/bea\/talk/); await page.waitForFunction(() => document.activeElement.id === "say"); assert.equal(await page.inputValue("#say"), "");
    await page.evaluate(() => document.activeElement.blur()); await key("?"); await page.locator("#keys-on").focus(); await key("Space"); await key("Escape"); await key("i"); await page.waitForTimeout(200); assert.match(page.url(), /bea\/talk/, "the keys are off");
  },

  async talk({ page, go, send, said, picture, context, text, wrong }) {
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
    // A message that arrived although the line broke before anybody said so, is there once: when the page hears it before the break, after it, and when it was sent again by then.
    for (const [words, late, again] of [["first come", 0, false], ["then heard", 700, false], ["sent anew", 700, true]]) {
      const breaks = async r => { const q = r.request(), on = async () => { const h = await q.allHeaders(); delete h["content-length"]; await context.request.post(q.url(), { headers: h, data: q.postData() }); }; if (late) { await r.abort(); setTimeout(on, late); } else { await on(); await page.locator(".said.mine", { hasText: words }).waitFor(); await page.waitForTimeout(300); await r.abort(); } };
      await context.route("**/send", breaks, { times: 1 }); await send("hello " + words);
      if (late) { await page.locator("#trouble", { hasText: "still here to send again" }).waitFor(); assert.equal(await page.inputValue("#say"), "hello " + words); if (again) { await page.focus("#say"); await page.keyboard.press("Enter"); } }
      await page.waitForTimeout(1800); assert.equal((JSON.parse(await please("log ada")).match(new RegExp(`^you: hello ${words}$`, "gm")) ?? []).length, 1, words + ": not there once");
      assert.equal(await page.inputValue("#say"), "", words); assert(await page.locator("#trouble").isHidden(), words); assert.equal(await page.locator(".said.mine", { hasText: "hello " + words }).count(), 1, words + ": not seen once");
    }
    wrong.splice(0, wrong.length, ...wrong.filter(w => !/ERR_FAILED/.test(w)));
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
    await go("agent/ada/talk"); await send("hire someone"); await go("agent/ada/work"); await page.locator(".entry", { hasText: "do the slow job" }).waitFor(); await picture("work-hired"); await please("seen"); await page.locator(".entry", { hasText: "do the slow job" }).waitFor({ state: "detached" }); assert.match(JSON.parse(await please("log ada")), /worker 1 is done.*The job is done/);
  },

  // What was found about the work, and a check that only the owner can make, from the inbox.
  async proof({ page, go, send, said, picture }) {
    await go("agent/bea/talk"); await send("write a file"); await page.locator(".note", { hasText: "The harness looked at the work" }).first().waitFor();
    await go("inbox"); const e = page.locator(".entry", { hasText: "bea: looks" }); await e.waitFor(); await picture("inbox-judge");
    await go("agent/bea/work"); await page.locator("table", { hasText: "for you to say" }).waitFor(); await page.getByRole("button", { name: "Is it still the same?" }).click(); await page.locator("section > pre").waitFor(); await picture("work-proof");
    await go("inbox"); await e.getByRole("button", { name: /doesn't hold/ }).click(); await e.getByRole("button", { name: "Send this back" }).click(); await page.locator("#trouble", { hasText: "Say what is wrong" }).waitFor();
    // A question comes up beside words that are half written, and they go when they are no longer needed.
    await e.locator("textarea").fill("half"); await page.evaluate(() => document.activeElement.blur()); await please("ask"); await page.locator(".question", { hasText: "ada wants" }).waitFor(); assert.equal(await e.locator("textarea").inputValue(), "half");
    await e.getByRole("button", { name: /^looks holds/ }).click(); await e.waitFor({ state: "detached" });
    await go("agent/bea/work"); await page.locator(".chip", { hasText: /^verified$/ }).waitFor();
  },

  async life({ page, go, send, said, picture, text }) {
    await go("agent/ada/plans"); await page.locator(".entry", { hasText: "plants" }).waitFor(); await picture("plans");
    await page.getByRole("button", { name: "Pause plants" }).click(); await page.locator(".entry.off", { hasText: "Paused" }).waitFor(); await page.getByRole("button", { name: "Go on with plants" }).click(); await page.getByRole("button", { name: "Pause plants" }).waitFor();
    await page.getByLabel("Name").fill("standup"); await page.getByLabel("What", { exact: true }).fill("say what comes today"); await page.getByLabel("How often").selectOption("weekdays"); await page.getByRole("button", { name: "Plan it" }).click(); await page.locator(".entry", { hasText: "standup" }).waitFor();
    await page.getByLabel("Name").fill("odd"); await page.getByLabel("What", { exact: true }).fill("x"); await page.getByLabel("How often").selectOption("cron"); await page.getByLabel(/^Pattern/).fill("99 * * * *"); await page.getByRole("button", { name: "Plan it" }).click(); await page.locator("#trouble:not([hidden])").waitFor();
    await page.getByRole("button", { name: "Take standup away" }).click(); await page.locator("dialog[open]").getByRole("button", { name: "Take it away" }).click(); await page.locator(".entry", { hasText: "standup" }).waitFor({ state: "detached" });
    // What somebody has begun to write stays when something happens meanwhile, and what is new comes when it is sent.
    await go("agent/ada/memory"); await page.getByLabel("Name").fill("color"); await page.getByLabel("What it should know").fill("likes blue"); await page.evaluate(() => { document.activeElement.blur(); fresh(); });
    await page.waitForTimeout(900); assert.equal(await page.getByLabel("Name").inputValue() + await page.getByLabel("What it should know").inputValue(), "colorlikes blue");
    await page.getByRole("button", { name: "Save" }).click(); await page.locator(".entry", { hasText: "likes blue" }).waitFor(); assert.equal(await page.getByLabel("Name").inputValue(), "");
    // A note that was opened to be changed, and wasn't, holds nothing up.
    await page.getByRole("button", { name: "Change rent" }).click(); await page.evaluate(() => { document.activeElement.blur(); }); await please("note later"); await page.locator(".entry", { hasText: "text of later" }).waitFor();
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

  // An agent with a mistake is put right, a new mistake is refused, and there is a way back.
  async settings({ page, go, picture, text }) {
    await go("health"); await page.locator(".entry", { hasText: "cid can't run" }).waitFor(); await picture("health"); await page.getByRole("link", { name: "Put it right" }).click();
    await page.locator(".says", { hasText: "line 9" }).waitFor(); await picture("settings-wrong"); const box = page.locator(".editor textarea"), look = page.getByRole("button", { name: "Look at the changes" }), save = page.getByRole("button", { name: "Save", exact: true });
    await page.getByRole("button", { name: "Go to line 9" }).click(); assert.equal(await box.evaluate(e => e.value.slice(e.selectionStart, e.selectionEnd)), "zone Nowhere/Town");
    await page.keyboard.type("zone Europe/Paris"); await page.locator(".says .good").waitFor(); await look.click(); await page.locator(".diff .gone", { hasText: "Nowhere" }).waitFor(); await page.locator(".diff .new", { hasText: "Paris" }).waitFor(); await picture("settings-diff");
    await save.click(); await page.locator(".review .good").waitFor(); assert.match(await please("read agents/cid/settings"), /Europe\/Paris/); await page.locator("#side a", { hasText: "cid" }).locator("small", { hasText: "mistake" }).waitFor({ state: "detached" });
    // A mistake is told while it is written, and can't be saved.
    const good = await box.inputValue(); await box.fill(good + "learns maybe\n"); await page.locator(".says", { hasText: "learns" }).waitFor(); await look.click(); await page.locator(".review", { hasText: "can't be saved" }).waitFor(); assert(await save.isDisabled()); assert.equal(JSON.parse(await please("read agents/cid/settings")), good);
    // It is still there after a look at something else.
    await go("inbox"); await go("agent/cid/settings"); await page.locator(".warn-box", { hasText: "isn't saved" }).waitFor(); assert.match(await box.inputValue(), /learns maybe/); await page.getByRole("button", { name: "Drop my changes" }).click(); await page.locator("dialog[open]").getByRole("button", { name: "Drop them" }).click(); await page.locator(".editor button:disabled", { hasText: "Drop my changes" }).waitFor(); assert.equal(await box.inputValue(), good);
    // What a window asked goes with its page, and that is a no.
    await box.fill(good + "learns no\n"); await page.getByRole("button", { name: "Drop my changes" }).click(); await page.locator("dialog[open]").waitFor(); await page.goBack(); await page.locator("dialog[open]").waitFor({ state: "detached" });
    await go("agent/cid/settings"); await page.locator(".warn-box", { hasText: "isn't saved" }).waitFor(); assert.match(await box.inputValue(), /learns no/);
    // Somebody else was faster.
    await box.fill(good + "learns yes\n"); await please("append agents/cid/settings quiet 22:00-08:00"); await look.click(); await page.locator(".warn-box", { hasText: "Somebody else" }).waitFor(); await page.locator(".diff .gone", { hasText: "quiet" }).waitFor(); await picture("settings-moved"); await page.getByRole("button", { name: "Start from theirs" }).click(); assert.match(await box.inputValue(), /quiet 22/);
    // Back to what was there before it was changed here.
    await page.locator("summary", { hasText: "Until" }).first().click(); await page.getByRole("button", { name: /^Put back/ }).click(); await page.locator(".review", { hasText: "Nowhere" }).waitFor(); assert(await save.isDisabled(), "the old one had a mistake");
    await page.getByRole("button", { name: "Drop my changes" }).click(); await page.locator("dialog[open]").getByRole("button", { name: "Drop them" }).click();
    // Every line that the page offers is one that the harness can read.
    for (const where of ["agent/cid/settings", "models"]) {
      await go(where); await page.locator(".says .good").waitFor(); const was = await box.inputValue(), options = await page.locator(".editor select option").evaluateAll(o => o.map(o => o.value).filter(Boolean)); assert(options.length > 3);
      for (const o of options) { await page.locator(".editor select").selectOption(o); await page.locator(".says").evaluate(e => e.replaceChildren()); await page.locator(".says p").waitFor(); assert.match(await page.locator(".says").innerText(), /can read this/, `${where}: ${o}`); await box.fill(was); }
      await page.waitForTimeout(700);
    }
    // Git knows more. A commit is compared with what is there now.
    await go("agent/ada/settings"); await box.fill((await box.inputValue()) + "quiet 22:00-08:00\n"); await look.click(); await save.click(); await page.locator(".review .good").waitFor(); await page.locator("summary", { hasText: "ada as she was at first" }).click(); await page.locator("details .diff .new", { hasText: "quiet" }).waitFor(); await picture("settings-git");
    await page.getByRole("button", { name: "Take it back" }).click(); await page.locator(".review .diff .gone", { hasText: "quiet" }).waitFor(); await save.click(); await page.locator(".review .good").waitFor(); assert(!(await please("read agents/ada/settings")).includes("quiet 22:00-08:00\\n"));
    // Who it is, and models: a model that is in use can't be taken out of the settings.
    await go("agent/ada/settings?file=agent.md"); await box.fill("You are ada.\n<b>Kind.</b>\n"); await look.click(); await save.click(); await page.locator(".review .good").waitFor(); assert.match(await please("read agents/ada/agent.md"), /Kind/);
    await go("models"); await page.locator("td", { hasText: "ada, bea" }).waitFor(); await box.fill((await box.inputValue()).replace("model main", "model other")); await page.locator(".says .good, .says .bad").waitFor(); await picture("models");
    await page.getByRole("button", { name: "Drop my changes" }).click(); await page.locator("dialog[open]").getByRole("button", { name: "Drop them" }).click();
  },

  async parts({ page, go, picture, text, send, said }) {
    await go("agent/ada/parts"); await page.getByRole("button", { name: "What dice may do" }).click(); await page.locator("pre", { hasText: "Rolls dice" }).waitFor();
    await page.getByRole("button", { name: "Switch dice on" }).click(); const d = page.locator("dialog[open]"); assert.match(await d.innerText(), /Rolls dice[^]*roll/); await picture("parts-ask");
    await page.keyboard.press("Enter"); await d.waitFor({ state: "detached" }); assert(!(await please("read agents/ada/settings")).includes("part dice"), "a no gave it away");
    // The part changes while its owner reads what it may do: that yes counts for nothing.
    await page.getByRole("button", { name: "Switch dice on" }).click(); await d.waitFor(); await please("append parts/dice.js tool('more', 'Does more', {}, () => 1)"); await d.getByRole("button", { name: "I agree" }).click(); await page.locator("#trouble", { hasText: "changed while you were reading" }).waitFor(); assert(!(await please("read agents/ada/settings")).includes("part dice"));
    await page.getByRole("button", { name: "Switch dice on" }).click(); await d.locator("pre", { hasText: "Does more" }).waitFor(); await d.getByRole("button", { name: "I agree" }).click(); await page.locator(".chip.good", { hasText: "on" }).waitFor(); assert.match(await please("read agents/ada/settings"), /part dice \w/); await picture("parts");
    await page.getByRole("button", { name: "Switch dice off" }).click(); await d.getByRole("button", { name: "Switch it off" }).click(); await page.getByRole("button", { name: "Switch dice on" }).waitFor(); assert.match(await please("read agents/ada/settings"), /part dice off/);
  },

  // Agents that somebody defined in a repository: looked at, brought in with exactly what was ticked, updated, taken back and put away.
  async agents({ page, go, picture, focused, key }) {
    const repo = process.env.REPO, d = page.locator("dialog[open]"), entry = n => page.locator(".entry", { has: page.locator("h3", { hasText: new RegExp(`^${n}$`) }) }), trouble = words => page.locator("#trouble", { hasText: words }).waitFor();
    await go("agents"); await entry("ada").getByText("Made here").waitFor(); await picture("list"); assert.equal(await page.locator(".entry").getByRole("button", { name: /update/i }).count(), 0, "one that was made here has nowhere to look");
    // What isn't there, and what isn't a place, are said, and the words stay.
    await page.getByLabel("Where it is").fill("news"); await page.getByRole("button", { name: "Look at it" }).click(); await page.locator(".empty, #trouble:not([hidden]), .none", { hasText: "whole path" }).first().waitFor();
    await go("agents"); await page.getByLabel("Where it is").fill(repo + "//nothing at v1"); await page.getByRole("button", { name: "Look at it" }).click(); await page.waitForURL(/do=plan/); await page.getByRole("button", { name: "Install it" }).waitFor({ state: "detached" });
    // With nothing but keys: look at it, give it one of two things, and read what it gets.
    const was = await please("all agents"); await go("agents"); await page.getByLabel("Where it is").focus(); await page.keyboard.insertText(repo + "//news at v1"); await key("Tab"); await page.keyboard.insertText("paper"); await key("Enter");
    const rights = page.locator(".rights"); await rights.waitFor(); assert.equal(await page.locator("#view h2").nth(1).innerText(), "It asks for this", "what it asks for comes first"); assert.equal(await rights.locator("input:checked").count(), 0, "something was given before anybody said so"); await everywhere(page, picture, "plan");
    assert.equal(await please("all agents"), was, "looking changed something");
    const box = rights.getByLabel("part shelf"); await box.focus(); await key("Space"); await page.waitForFunction(() => document.activeElement.checked && !document.querySelector(".yes[data-at='do it']").disabled); assert.equal(await focused(), "", "the focus stays where it was");
    await page.getByRole("button", { name: "Install it" }).focus(); await key("Enter"); await d.waitFor(); const words = await d.innerText(); assert.match(words, /part shelf/); assert(!/every papers|daily_limit/.test(words), "it says that more is given: " + words); assert.equal(await page.evaluate(() => document.activeElement.id), "ask-no"); await picture("plan-ask");
    await key("Enter"); await d.waitFor({ state: "detached" }); assert.equal(await please("all agents"), was, "a no made an agent");
    await page.getByRole("button", { name: "Install it" }).click(); await d.getByRole("button", { name: "Install it" }).click(); await entry("paper").waitFor(); const from = await please("read agents/paper/from"); assert.match(from, /\\npart shelf /); assert(!/\\nevery papers/.test(from), from);
    await entry("paper").getByText("didn't get").waitFor(); await everywhere(page, picture, "list-paper");
    // A newer one that wants more. Nothing of that is ticked, and what grows stands before all else.
    const look = async () => { await entry("paper").getByRole("button", { name: "Look for an update" }).click(); await page.locator("h2", { hasText: "What an update of paper would change" }).waitFor(); };
    await look(); await page.getByText("Its files are the same as before.").waitFor(); assert.equal(await page.getByRole("button", { name: "Update it" }).count(), 0); await please("newer v2"); await page.getByLabel("Another version").fill("v2"); await page.getByRole("button", { name: "Look at that one" }).click(); await rights.getByLabel("run python3").waitFor(); assert.equal(await rights.locator("input:checked").count(), 0); assert.equal(await page.locator("#view h2").nth(1).innerText(), "It asks for this, and doesn't have it now"); await picture("update");
    // Its owner changes something while they read: this plan does nothing any more.
    await rights.getByLabel("run python3").check(); await page.waitForFunction(() => !document.querySelector(".yes[data-at='do it']").disabled); const old = await please("read agents/paper/from"); await please("elsewhere"); const between = await please("read agents/paper/from"); assert.notEqual(old, between);
    await page.getByRole("button", { name: "Update it" }).click(); await d.locator("pre", { hasText: "run python3" }).waitFor(); await d.getByRole("button", { name: "Update it" }).click(); await trouble("Nothing was changed. Look again"); assert.equal(await please("read agents/paper/from"), between, "an old plan was done"); assert(await page.getByRole("button", { name: "Update it" }).isDisabled()); await picture("stale");
    await page.getByRole("button", { name: "Look again" }).click(); await page.waitForFunction(() => !document.querySelector(".yes[data-at='do it']")?.disabled && !document.querySelector(".rights input:checked"));
    await page.getByRole("button", { name: "Update it" }).click(); await d.getByText("nothing that it could do more with").waitFor(); await d.getByRole("button", { name: "Update it" }).click(); await entry("paper").getByText("version 2").first().waitFor(); assert(!/\\nrun python3/.test(await please("read agents/paper/from")));
    // One of the things that it didn't get, after all, and away again.
    await entry("paper").locator("summary", { hasText: "didn't get" }).click(); await page.getByRole("button", { name: "Give it run python3 for paper" }).click(); await page.getByRole("button", { name: "Give it", exact: true }).click(); await d.getByRole("button", { name: "Give it" }).click(); await entry("paper").waitFor(); assert.match(await please("read agents/paper/from"), /\\nrun python3/);
    await entry("paper").locator("summary", { hasText: "that it asked for" }).click(); await page.getByRole("button", { name: "Take it away run python3 for paper" }).click(); await page.getByRole("button", { name: "Take it away", exact: true }).click(); await d.getByRole("button", { name: "Take it away" }).click(); await entry("paper").waitFor(); assert(!/\\nrun python3/.test(await please("read agents/paper/from")));
    // Back to the first one.
    await entry("paper").locator("summary", { hasText: "can go back" }).click(); await entry("paper").getByRole("button", { name: /going back to number/ }).last().click(); await page.locator("h2", { hasText: "What going back would change for paper" }).waitFor(); await picture("back"); await page.getByRole("button", { name: "Go back to that" }).click(); await d.getByRole("button", { name: "Go back to that" }).click(); await entry("paper").getByText("version 1").first().waitFor();
    // Away and back, with a word about what is kept.
    await page.getByRole("button", { name: "Put paper away" }).click(); assert.match(await d.innerText(), /keeps everything it knows[^]*Nothing is erased/); await picture("away"); await d.getByRole("button", { name: "Put it away" }).click(); await page.getByRole("button", { name: "Bring paper back" }).waitFor(); assert.equal(await page.locator("#agents a", { hasText: "paper" }).count(), 0); await page.getByRole("button", { name: "Bring paper back" }).click(); await page.getByRole("button", { name: "Put paper away" }).waitFor();
    // One of their own.
    await page.getByLabel("Its name").fill("a b"); await page.getByRole("button", { name: "Make it" }).click(); await trouble("letters, digits"); await page.getByLabel("Its name").fill("dora"); await page.getByRole("button", { name: "Make it" }).click(); await page.waitForURL(/dora\/settings/); await page.locator("#agents a", { hasText: "dora" }).waitFor();
    // Looking needs no harness. What does is off, and says so.
    await please("stop"); await page.locator("#banner", { hasText: "isn't running" }).waitFor(); await go("agents"); assert(await page.getByRole("button", { name: "Put paper away" }).isDisabled()); await look(); await picture("without");
  },

  // Shelves: found, looked at, brought in with a yes to exactly this, updated, taken back and removed.
  async shelf({ page, go, picture }) {
    const d = page.locator("dialog[open]"), entry = n => page.locator(".entry", { has: page.locator("h3", { hasText: new RegExp("^" + n) }) }), shows = async (e, words) => e.locator("pre", { hasText: words }).waitFor(), settings = () => please("read agents/ada/settings");
    await go("shelf"); await page.getByText("You have no shelf yet.").waitFor(); await picture("empty");
    await page.getByLabel(/^Where it is/).fill("/nowhere/at/all"); await page.getByRole("button", { name: "Add the shelf" }).click(); await page.locator("#trouble:not([hidden])").waitFor(); assert.equal(await page.getByLabel(/^Where it is/).inputValue(), "/nowhere/at/all");
    await page.getByLabel(/^Where it is/).fill(process.env.SHELF); await page.getByRole("button", { name: "Add the shelf" }).click(); await entry("pair").waitFor(); await everywhere(page, picture, "found");
    await page.getByLabel("What it is about").fill("two"); await page.keyboard.press("Enter"); await entry("rolls").waitFor({ state: "detached" }); await entry("pair").waitFor(); await page.getByLabel("What it is about").fill("boat"); await page.keyboard.press("Enter"); await page.getByText("Nothing has all of these words.").waitFor(); await go("shelf");
    // Looking gives nothing to anybody.
    const was = await settings(); await page.getByRole("button", { name: "Look at pair" }).click(); await shows(entry("pair"), "Nothing of it has run"); assert.equal(await settings(), was);
    // One that needs another: each has a yes of its own, and a no to the second leaves the first one alone.
    { await page.getByRole("button", { name: "Add pair" }).click(); await d.locator("pre", { hasText: "Rolls one" }).waitFor(); assert(!(await d.innerText()).includes("Rolls two")); await picture("ask"); await d.getByRole("button", { name: "I agree" }).click(); await d.locator("pre", { hasText: "Rolls two" }).waitFor(); assert(!(await d.locator("pre").innerText()).includes("Rolls one")); }
    await page.keyboard.press("Escape"); await d.waitFor({ state: "detached" }); assert.match(await settings(), /part rolls \w/); assert(!/part pair/.test(await settings())); await page.getByRole("button", { name: "Add pair" }).click(); await d.locator("pre", { hasText: "Rolls two" }).waitFor(); await d.getByRole("button", { name: "I agree" }).click(); await entry("pair").locator(".chip.good").waitFor(); assert.match(await settings(), /part rolls \w[^]*part pair \w|part pair \w[^]*part rolls \w/);
    // A newer one that wants more.
    await please("publish"); await go("shelf"); await entry("rolls").getByRole("button", { name: "What would be new in rolls?" }).click(); await shows(entry("rolls"), "dice.example"); const mark = await settings();
    await page.getByRole("button", { name: "Update rolls" }).click(); await d.locator("pre", { hasText: "dice.example" }).waitFor(); await picture("update"); await page.keyboard.press("Escape"); assert.equal(await settings(), mark, "a no gave it something"); await page.getByRole("button", { name: "Update rolls" }).click(); await d.getByRole("button", { name: "I agree" }).click(); await page.getByRole("button", { name: "Update rolls" }).waitFor({ state: "detached" }); assert.notEqual(await settings(), mark);
    // Back, off and gone, where the parts of an agent are.
    await go("agent/ada/parts"); await entry("rolls").locator("summary", { hasText: "A newer one" }).click(); await everywhere(page, picture, "parts"); await page.getByRole("button", { name: "Go back to the rolls from before" }).click(); await d.getByRole("button", { name: "Go back" }).click(); await d.waitFor({ state: "detached" }); for (let i = 0; i < 50 && await settings() !== mark; i++) await page.waitForTimeout(100); assert.equal(await settings(), mark);
    await entry("pair").locator("summary", { hasText: "A newer one" }).click(); await page.getByRole("button", { name: "Remove pair" }).click(); assert.match(await d.innerText(), /no going back/); await d.getByRole("button", { name: "Remove it" }).click(); await entry("pair").waitFor({ state: "detached" }); assert(!/part pair/.test(await settings()));
    // A shelf that doesn't answer still says what it said, and one that is off the list leaves its parts.
    await please("hide"); await go("shelf"); await page.locator(".warn-box", { hasText: "said the last time" }).waitFor(); await picture("away"); await page.getByRole("button", { name: /off the list/ }).click(); await d.getByRole("button", { name: "Take it off" }).click(); await page.getByText("You have no shelf yet.").waitFor(); assert.match(await settings(), /part rolls/);
  },

  // What parts have to show: a good one, and one that does all it can to be more than words.
  async panels({ page, go, picture, send, wrong }) {
    const d = page.locator("dialog[open]"), entry = n => page.locator(".entry", { has: page.getByRole("button", { name: `Show ${n}` }) }), n = await please("asked"); let asked = 0; page.on("request", r => { if (r.url().endsWith("/send") && /panel-/.test(r.postData())) asked++; });
    await go("agent/ada/parts"); await entry("What was spent on each day").waitFor(); await page.waitForTimeout(500); assert.equal(asked, 0, "opening the page ran a part"); await picture("before");
    const show = async (name, words) => { await entry(name).getByRole("button").first().click(); await entry(name).locator(".panel, .words, .shown > div", { hasText: words }).waitFor(); return entry(name).locator(".shown"); };
    const s = await show("What was spent on each day", "The last 7 days"); assert.match(await s.innerText(), /Today[^]*\$\d+\.\d\d[^]*Day[^]*Spent[^]*20\d\d-\d\d-\d\d/); assert.equal(await s.locator("td.number").count(), 1); await picture("spending");
    // Its button sends exactly what it shows, and only after a yes.
    await s.getByRole("button", { name: "Ask what it was for" }).click(); await d.locator("pre", { hasText: "What did you spend the most on" }).waitFor(); await picture("ask"); await page.keyboard.press("Escape"); await page.waitForTimeout(300); assert.equal(await please("asked"), n, "a panel asked a model");
    // Markup, signs that turn words around, and things that aren't text. A command or a yes isn't for a part to offer.
    const m = await show("Markup", "bold?"); assert.equal(await m.locator("img, a, b:not(.tile b), script, svg").count(), 0); assert(!/[\u202e\u001b]/.test(await m.innerText())); assert.equal(await m.locator(".tile").count(), 1); assert.deepEqual(await m.getByRole("button").allInnerTexts(), ["Harmless"]); await picture("markup");
    assert.match(await (await show("Many", "aren't shown")).innerText(), /2900 more aren't shown/); assert.equal(await entry("Many").locator("tbody tr").count(), 100); await everywhere(page, picture, "shown");
    await show("Too much", "too long to be shown"); await show("Odd", "This panel is empty"); await show("Words", "only words");
    await entry("Breaks").getByRole("button").first().click(); await entry("Breaks").getByText("didn't work").waitFor();
    // One that takes its time doesn't hold up the page, and the others wait their turn.
    await entry("Slow").getByRole("button").first().click(); await entry("Words").getByRole("button").first().click(); await page.locator("#trouble", { hasText: "Another one is on its way" }).waitFor(); await page.locator("#trouble", { hasText: "It takes too long" }).waitFor({ timeout: 25000 }); await show("Words", "only words");
    // In the conversation it is the same. What a command was isn't in the log, and nothing empty stands for it.
    await go("agent/ada/talk"); assert.equal(await page.locator(".said .words:empty").count(), 0); await send("/panel-markup"); await send("/panel-spending"); const p = page.locator(".said .panel"); await p.filter({ hasText: "The last 7 days" }).waitFor(); assert.equal(await p.count(), 2); assert.equal(await page.locator(".said img").count(), 0); assert(!(await page.innerText("#log")).includes('{"panel"')); await picture("talk");
    await p.filter({ hasText: "The last 7 days" }).last().getByRole("button", { name: "Ask what it was for" }).click(); await d.getByRole("button", { name: "Say it" }).click(); await page.locator(".said.mine", { hasText: "What did you spend the most on" }).waitFor();
  },

  // The harness is killed under an open page and started again, by hand and from the page. Then the app itself ends.
  async recovery({ page, go, send, said, picture, wrong }) {
    await go("agent/ada/talk"); await page.fill("#say", "a draft"); await please("kill"); await page.locator("#banner", { hasText: "isn't running" }).waitFor(); await picture("down");
    assert(await page.locator("#send").isDisabled()); assert.equal(await page.inputValue("#say"), "a draft"); await said("Good morning, Sam.");
    // What doesn't need it goes on.
    await go("agent/cid/settings"); await page.locator(".says", { hasText: "line 9" }).waitFor(); await go("health"); await page.locator(".entry", { hasText: "The harness isn't running" }).waitFor(); await picture("health-down");
    await go("agent/ada/log?words="); await page.locator(".empty", { hasText: "as soon as the harness runs" }).waitFor();
    await go("agent/ada/memory"); await page.locator(".empty", { hasText: "as soon as the harness runs" }).waitFor(); await please("start"); await page.locator("#banner").waitFor({ state: "hidden" }); await page.locator(".entry", { hasText: "due on the 1st" }).waitFor();
    await go("agent/ada/talk"); assert.equal(await page.inputValue("#say"), "a draft"); await send("good morning"); await said("Good morning, Sam."); assert(await page.locator(".said").count() > 4);
    await please("stop"); await page.locator("#banner").getByRole("button", { name: "Start it" }).click(); await page.locator("#banner").waitFor({ state: "hidden", timeout: 20000 });
    await go("health"); await page.locator(".entry", { hasText: "The harness runs" }).waitFor(); await page.getByRole("button", { name: "Check all settings" }).click(); await page.locator("section > pre", { hasText: "cid" }).waitFor();
    // Asking the models is only done after a yes, and here it is no.
    const n = await please("asked"); await page.getByRole("button", { name: "Ask every model" }).click(); await page.locator("dialog[open]", { hasText: "costs a little" }).waitFor(); await page.keyboard.press("Escape"); assert.equal(await please("asked"), n);
    await go("agent/ada/talk"); await please("end"); await page.locator("#banner", { hasText: "lost the program" }).waitFor(); await said("Good morning, Sam."); await picture("away");
    wrong.splice(0, wrong.length, ...wrong.filter(w => !/ERR_CONNECTION_REFUSED|ERR_EMPTY_RESPONSE|ERR_INCOMPLETE|status of (503|410|502)/.test(w)));
  },

  // Everything on small screens, in the light and in the dark: nothing is too wide, all can be read, and each control has a name.
  async looks({ page, go, picture, browser, url }) {
    const all = ["inbox", "agents", "shelf", "usage", "models", "health", ...["talk", "work", "plans", "memory", "skills", "files", "log", "usage", "parts", "settings"].map(p => "agent/ada/" + p), "agent/cid/settings", "agent/nobody/talk"], bad = [];
    for (const [width, colorScheme] of [[320, "light"], [390, "dark"], [1280, "light"], [1280, "dark"]]) {
      await page.setViewportSize({ width, height: 780 }); await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      for (const where of all) {
        await go(where); await page.waitForTimeout(300); await picture(`${width}-${colorScheme}-${where.replaceAll("/", "-")}`);
        for (const w of [...await page.evaluate(LOOK), ...await axe(page)]) bad.push(`${width} ${colorScheme} ${where}: ${w}`);
      }
      if (width < 800) { await page.getByRole("button", { name: "Menu", exact: true }).click(); await page.waitForTimeout(100); await picture(`${width}-${colorScheme}-menu`); for (const w of await page.evaluate(LOOK)) bad.push(`${width} menu: ${w}`); assert.match(await page.evaluate(() => document.activeElement.textContent), /agent|Inbox|ada|cid|Health/i); await page.keyboard.press("Escape"); assert.equal(await page.evaluate(() => document.activeElement.id), "menu"); }
    }
    if (bad.length) console.log(bad.join("\n")); assert.deepEqual(bad, []);
  },

  // Two windows, and somebody who presses anything: what must hold whatever is done. Each message and each bill has a number of its own.
  async monkey({ page, context, url, wrong, picture }) {
    let seed = Number(process.env.MONKEY || 1), count = 0; const steps = Number(process.env.MONKEY_STEPS || 250), did = [], allowed = new Set(); let always = false;
    const random = n => { seed = (seed * 48271) % 2147483647; return seed % n; }, one = list => list[random(list.length)];
    // What each press really hit, by keys too: the page says it, so nothing is guessed from where the hand meant to go.
    let meant = ""; const hit = (w, line) => { if (!line.startsWith("PRESSED ")) return; const q = JSON.parse(line.slice(8)); did.push(`  ${w} hit ${q.name}${q.bill ? " for " + q.bill : ""}`);
      if (!/^(Allow|Always)/.test(q.name)) return; if (q.bill) allowed.add(q.bill); if (/^Always allow all/.test(q.name)) always = true; if (meant && meant !== `${q.name} for ${q.bill}`) moved.push(`aimed at ${meant} and hit ${q.name} for ${q.bill}`); };
    const moved = []; await context.addInitScript(() => document.addEventListener("click", e => { const b = e.target.closest("button, a, summary"); if (b) console.log("PRESSED " + JSON.stringify({ name: (b.getAttribute("aria-label") || b.textContent).trim().slice(0, 70), bill: b.closest(".question")?.textContent.match(/nr\d+/)?.[0], new: !!b.closest(".question.new"), off: b.disabled })); }, true));
    await page.reload(); await page.locator("#view .sheet").waitFor(); page.on("console", m => hit("A", m.text()));
    const other = await context.newPage(); other.setDefaultTimeout(5000); other.on("console", m => hit("B", m.text())); other.on("pageerror", e => wrong.push(e.stack)); await other.goto(page.url()); await other.locator("#view .sheet").waitFor();
    for (const p of [page, other]) p.on("dialog", d => d.accept().catch(() => {}));
    const words = () => { const n = ++count; return one([`pay bill ${n}`, `pay bill ${n}`, `hello m${n}m`, `remember m${n}m`, `/un`, `write a file m${n}m`, `m${n}m`, `99`, ``]); };
    // Something on the screen that can be pressed, in the middle of it, as a hand would.
    const press = async (p, among, twice) => {
      const at = await p.evaluate(([among, r]) => {
        const all = [...document.querySelectorAll(among)].filter(e => e.checkVisibility() && !e.disabled && !e.closest(".unseen") && !e.matches("[type=file]")); if (!all.length) return null;
        const e = all[r % all.length]; e.scrollIntoView({ block: "center" }); const b = e.getBoundingClientRect(), x = b.x + b.width / 2, y = b.y + b.height / 2, hit = document.elementFromPoint(x, y); if (!hit || !(e === hit || e.contains(hit))) return null;
        const q = e.closest(".question"); return { x, y, name: (e.getAttribute("aria-label") || e.textContent || e.tagName).trim().slice(0, 70), bill: q?.textContent.match(/nr\d+/)?.[0] };
      }, [among, random(1e6)]);
      if (!at) return;
      did.push(`${p === page ? "A" : "B"} ${twice ? "double " : ""}${at.name}${at.bill ? " for " + at.bill : ""}`);
      meant = `${at.name} for ${at.bill}`; await p.mouse.click(at.x, at.y, { clickCount: twice ? 2 : 1 }); await p.waitForTimeout(20); meant = "";
    };
    for (let i = 0; i < steps; i++) {
      const p = random(3) ? page : other, n = random(100);
      try {
        if (n < 40) await press(p, "button, a[href^='#'], summary, select", !random(5));
        else if (n < 52) await press(p, ".question button", !random(3));
        else if (n < 62) { await press(p, "input, textarea"); const w = words(); did.push("write " + w); await p.keyboard.insertText(w); if (random(3)) await p.keyboard.press("Enter"); if (!random(4)) await p.keyboard.press("Enter"); }
        else if (n < 74) { await p.evaluate(() => { location.hash = "#/agent/ada/talk"; }); await p.locator("#say").waitFor({ timeout: 1500 }); const w = `pay bill ${++count}`; did.push("send " + w); await p.fill("#say", w); await p.keyboard.press("Enter"); if (!random(3)) await p.keyboard.press("Enter"); }
        else if (n < 90) { const k = one(["Tab", "Tab", "Enter", "Space", "Escape", "Escape", "]", "[", "i", "c", "/", "?", "3", "7", "ArrowDown"]);   // Up brings back what was said last, and enter after it says it again.
          did.push("key " + k); await p.keyboard.press(k); }
        else if (n < 93) { did.push("back"); await p.goBack({ timeout: 2000 }); if (!p.url().startsWith(new URL(url).origin)) await p.goForward(); }
        else if (n < 95) { did.push("again"); await p.reload(); }
        else await p.waitForTimeout(random(600));
      } catch (e) { if (!/Timeout|detached|Execution context|navigat/i.test(e.message)) throw e; }
      if (i % 25 === 24) {
        const bills = JSON.parse(await please("bills")), where = `after ${i + 1} steps from ${process.env.MONKEY || 1}:\n${did.slice(-120).join("\n")}`;
        assert.equal(new Set(bills).size, bills.length, `paid twice: ${bills} ${where}`); if (!always) for (const b of bills) assert(allowed.has(b), `${b} was paid and nobody allowed it ${where}`);
        assert.deepEqual(wrong, [], where); assert.deepEqual(moved, [], "a yes for something else than was aimed at " + where);
      }
    }
    // What was said is in the log once, and both windows end up with the same.
    const log = JSON.parse(await please("log ada")), told = [...log.matchAll(/^you: .*?\b(m\d+m|bill \d+)$/gm)].map(m => m[1]), twice = told.filter((t, i) => told.indexOf(t) !== i); if (process.env.MONKEY_LOG) console.log(log);
    assert.deepEqual(twice, [], `said once and there twice, from ${process.env.MONKEY || 1}:\n${did.join("\n")}`); assert(told.length > steps / 20, `only ${told.length} messages came`);
    for (const p of [page, other]) { await p.keyboard.press("Escape"); await p.evaluate(() => { location.hash = "#/inbox"; }); await p.locator("#view .sheet").waitFor(); }
    await page.waitForTimeout(1500); const seen = p => p.evaluate(() => [...document.querySelectorAll(".question h3")].map(e => e.textContent)); assert.deepEqual(await seen(page), await seen(other), "the windows don't show the same questions");
    console.log(`${count} messages, ${told.length} came, ${JSON.parse(await please("bills")).length} paid, ${allowed.size} allowed, ${did.length} acts`); if (process.env.MONKEY_LOG) console.log(did.join("\n"));
  },
};

// What axe-core finds, which knows many more rules than LOOK. AXE is the path of its axe.min.js.
const axe = async page => {
  if (!process.env.AXE) return [];
  await page.evaluate(fs.readFileSync(process.env.AXE, "utf8"));
  const found = await page.evaluate(() => axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] }));
  return found.violations.flatMap(v => v.nodes.map(n => `${v.id} (${v.impact}), ${v.help}: ${n.html.slice(0, 120)}`));
};

// Runs in the page.
// What stands there now, on a phone and on a desk, in the light and in the dark.
const everywhere = async (page, picture, name) => {
  const bad = [];
  for (const [width, colorScheme] of [[320, "dark"], [390, "light"], [1280, "dark"], [1280, "light"]]) {
    await page.setViewportSize({ width, height: 800 }); await page.emulateMedia({ colorScheme, reducedMotion: "reduce" }); await page.waitForTimeout(150); await picture(`${name}-${width}-${colorScheme}`);
    for (const w of [...await page.evaluate(LOOK), ...await axe(page)]) bad.push(`${width} ${colorScheme} ${name}: ${w}`);
  }
  assert.deepEqual(bad, []);
};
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
    if (e.getBoundingClientRect().left === 0 && parseFloat(getComputedStyle(e).paddingLeft) < 4) out.push(`at the very edge: ${e.outerHTML.slice(0, 80)}`);
    if (c < 4.5) out.push(`${e.tagName}.${e.className} ${e.textContent.slice(0, 30)}: ${c.toFixed(1)}`);
  }
  const heads = document.querySelectorAll("h1").length; if (heads !== 1) out.push(`${heads} main titles`);
  const ids = [...document.querySelectorAll("[id]")].map(e => e.id); if (new Set(ids).size !== ids.length) out.push("an id twice");
  return out;
};

(async () => {
  const [url, play] = process.argv.slice(2), browser = await chromium.launch(), context = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true }), page = await context.newPage(), wrong = [];
  page.on("pageerror", e => wrong.push(e.stack)); page.on("console", m => { if (m.type() === "error") wrong.push(m.text()); });
  page.on("request", r => { if (!r.url().startsWith(new URL(url).origin) && !r.url().startsWith("blob:" + new URL(url).origin)) wrong.push("asked for " + r.url()); });
  page.setDefaultTimeout(10000);
  // For whoever works on the page: its files from a folder, so that nothing has to be built.
  if (process.env.PAGE_FROM) for (const f of ["script.js", "style.css"]) await context.route("**/" + f, async r => r.fulfill({ response: await r.fetch(), body: fs.readFileSync(`${process.env.PAGE_FROM}/${f}`) }));
  // An app that is broken on purpose, to see whether a play notices: what stands there, and what instead.
  if (process.env.PAGE_BREAK) { const [was, now] = JSON.parse(process.env.PAGE_BREAK); await context.route("**/script.js", async r => { const got = await r.fetch(), text = await got.text(); assert.equal(text.split(was).length, 2, "what is broken isn't there once"); await r.fulfill({ response: got, body: text.replace(was, () => now) }); }); }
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
  } catch (e) { if (pictures) await picture("failed"); console.log(e.stack); console.log(wrong.join("\n")); process.exitCode = 1;
    // What stood there, and what the agent had done by then.
    console.log(`It was ${page.url()}, and there stood:\n${await page.innerText("body").catch(() => "")}\n\nIn the log of ada:\n${JSON.parse(await please("log ada").catch(() => '""')).slice(-3000)}`);
  }
  await browser.close(); process.exit();
})();
