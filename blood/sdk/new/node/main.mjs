// @ts-check
import { part, tool, command, serve } from "./harness-part.mjs";

// What it is for, and what it needs beyond its own code. The owner sees this before it counts.
part({ about: "Says hello" });

// A tool the model can use. Write "string", "number", "integer", "boolean", "object" or "string[]", and then what it
// is. A `?` after the name makes it optional.
tool("greet", "Greets someone by name", { who: "string who to greet", "loud?": "boolean" },
  ({ who, loud }) => loud ? `HELLO ${who.toUpperCase()}!` : `Hello ${who}.`);

// A command for the owner, that needs no model: /greet Bo
command("greet", "Says hello", who => `Hello ${who || "you"}.`);

// More: every("weekdays 08:00", "name", host => "..."), on("call", c => ...), loop((turn, host) => ...).
// They are in docs/parts.md. A newer Node runs main.ts as it is: then say so in part.json.
serve();
