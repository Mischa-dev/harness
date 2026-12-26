use harness_part::{fail, list, object, Part, Value};

fn main() {
    let mut part = Part::new("The same");
    part.needs(object! { "tools": list!["look"], "model": true });
    part.section("Always this.");
    eprintln!("this is for the log\nand this too");
    let inputs = object! { "who": "string who it is", "loud?": "boolean", "size": list!["s", "m"], "all?": "string[]" };
    part.tool("all", "Uses everything", inputs, |input, host| {
        host.call("look", object! { "path": "x" })?;
        host.run(&list![object! { "id": "1", "name": "look", "args": object! { "path": "y" } }])?;
        host.fetch("https://a.example.com/", object! { "method": "POST", "headers": object! { "x-a": "1" }, "body": object! { "b": list![1, 2.5, (), "é\n"] }, "secret": "k" })?;
        host.ask("what?")?;
        host.ask(object! { "messages": list!["a"], "tools": true })?;
        host.get("k")?;
        host.set("k", object! { "a": 1 })?;
        host.remove("k")?;
        host.keys()?;
        host.fetch("https://a.example.com/", object! { "method": "POST", "secret": "k", "data": "aGk=", "seconds": 300, "costs": 0.5, "mark": "m" })?;
        host.paid(0.25)?;
        host.give("aGk=")?;
        host.beside("attached:ab12")?;
        host.random()?;
        host.say("hi")?;
        host.wake("up")?;
        host.recall("words")?;
        host.look("due", 5)?;
        host.sleep(2)?;
        host.start("dig", &["a"])?;
        host.wait(7)?;
        host.ask(object! { "messages": list!["a"], "tools": list!["look", object! { "name": "own", "description": "Mine", "inputs": object! { "x": "string" } }], "model": "deep" })?;
        host.wait_any(&[7, 8])?;
        host.news()?;
        host.fetch_all(&["https://a.example.com/".into(), object! { "url": "https://b.example.com/", "headers": object! { "x-a": "1" } }])?;
        Ok(object! { "config": host.config.clone(), "who": input["who"].clone() })
    })
    .reads()
    .ask(|input, _| Ok(if input["who"] == "Bo".into() { "sure?".into() } else { Value::Null }));
    part.tool("catch", "", object! {}, |_, host| match host.call("look", Value::Null) {
        Err(e) if !e.stop => Ok(format!("it said: {}", e.message).into()),
        other => other,
    });
    part.tool("broken", "", object! {}, |input, _| Ok(input["none"].as_str().unwrap().into()));
    part.command("wait", "Waits", |_, host| {
        host.sleep(1)?;
        Ok("awake".into())
    });
    part.every("60", "tick", |host| Ok(format!("it is {}", host.now()?).into()));
    part.on("call", |c, _| Ok(if c["name"] == "write".into() { object! { "refuse": "no" } } else { Value::Null }));
    part.on("call", |c, _| Ok(if c["name"] == "buy".into() { object! { "ask": "b?" } } else { Value::Null }));
    part.on("result", |r, _| Ok(format!("{}1", r["text"].text()).into()));
    part.on("result", |r, _| Ok(if r["name"] == "both".into() { format!("{}2", r["text"].text()).into() } else { Value::Null }));
    part.on("arrive", |m, _| Ok(if m["text"].text().contains("now") { object! { "urgent": true } } else { Value::Null }));
    part.on("arrive", |m, _| Ok(if m["text"].text().contains("SALE") { object! { "drop": true } } else { Value::Null }));
    part.on("turn", |_, _| Ok("a".into()));
    part.on("turn", |t, _| Ok(if t["text"].text().is_empty() { Value::Null } else { "b".into() }));
    part.recall(|about, _| Ok(format!("all about {}", about["text"].text()).into()));
    part.turn(|t, _| if t["text"].is_null() { fail!("no text") } else { Ok(t["text"].text().to_uppercase().into()) });
    part.serve()
}
