use harness_part::{object, Part};

fn main() {
    // What it is for. What it needs beyond its own code goes into part.needs(...). The owner sees both before it counts.
    let mut part = Part::new("Says hello");

    // A tool the model can use. Write "string", "number", "integer", "boolean", "object" or "string[]", and then what it
    // is. A `?` after the name makes it optional.
    part.tool("greet", "Greets someone by name", object! { "who": "string who to greet", "loud?": "boolean" }, |input, _host| {
        let who = input["who"].text();
        Ok(if input["loud"].as_bool() == Some(true) { format!("HELLO {}!", who.to_uppercase()) } else { format!("Hello {who}.") }.into())
    });

    // A command for the owner, that needs no model: /greet Bo
    part.command("greet", "Says hello", |who, _host| Ok(format!("Hello {}.", if who.is_empty() { "you" } else { who }).into()));

    // More: part.every("weekdays 08:00", "name", |host| ...), part.on("call", ...), part.turn(...).
    // They are in docs/parts.md.
    part.serve()
}
