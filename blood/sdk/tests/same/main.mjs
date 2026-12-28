import { part, tool, command, every, on, section, recall, loop, serve, Failed } from "./harness-part.mjs";

part({ about: "The same", needs: { tools: ["look"], model: true } });
section("Always this.");
console.log("this is for the log");
process.stdout.write("and this too\n");

tool("all", "Uses everything", { who: "string who it is", "loud?": "boolean", size: ["s", "m"], "all?": "string[]" }, async (input, host) => {
  host.call("look", { path: "x" }); host.run([{ id: "1", name: "look", args: { path: "y" } }]);
  host.fetch("https://a.example.com/", { method: "POST", headers: { "x-a": "1" }, body: { b: [1, 2.5, null, "é\n"] }, secret: "k" });
  await new Promise(done => setTimeout(done, 1));
  host.ask("what?"); host.ask({ messages: ["a"], tools: true }); host.get("k"); host.set("k", { a: 1 }); host.remove("k"); host.keys();
  host.fetch("https://a.example.com/", { method: "POST", secret: "k", data: "aGk=", seconds: 300, costs: 0.5, mark: "m" }); host.paid(0.25); host.give("aGk="); host.beside("attached:ab12"); host.random(); host.say("hi"); host.wake("up"); host.recall("words"); host.look("due", 5); host.sleep(2); host.start("dig", { changes: ["a"] }); host.wait(7);
  host.ask({ messages: ["a"], tools: ["look", { name: "own", description: "Mine", inputs: { x: "string" } }], model: "deep" }); host.waitAny([7, 8]); host.news();
  host.fetchAll(["https://a.example.com/", { url: "https://b.example.com/", headers: { "x-a": "1" } }]);
  return { config: host.config, who: input.who };
}, { reads: true, ask: ({ who }) => who === "Bo" ? "sure?" : null });
tool("catch", "", {}, (_, host) => { try { host.call("look") } catch (e) { if (e instanceof Failed) return `it said: ${e.message}`; throw e } });
tool("broken", "", {}, input => input.none.of);
command("wait", "Waits", (_, host) => { host.sleep(1); return "awake" });
every(60, "tick", host => `it is ${host.now()}`);
on("call", c => c.name === "write" ? { refuse: "no" } : null);
on("call", c => c.name === "buy" ? { ask: "b?" } : null);
on("result", r => r.text + "1");
on("result", r => r.name === "both" ? r.text + "2" : null);
on("arrive", m => m.text.includes("now") ? { urgent: true } : null);
on("arrive", m => m.text.includes("SALE") ? { drop: true } : null);
on("turn", () => "a");
on("turn", t => t.text ? "b" : null);
recall(({ text }) => `all about ${text}`);
loop(t => t.text.toUpperCase());
serve();
