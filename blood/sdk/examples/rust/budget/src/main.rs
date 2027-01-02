//! A loop of its own that thinks with little: it plans once, and then gives each step only the plan and what the last step
//! brought, in place of the whole conversation. And it watches one tool.
//!
//! A turn may wait for days, and the harness may stop meanwhile. Then this function starts again from its beginning and gets
//! the same answers as before, up to where it was.
use harness_part::{fail, list, object, Host, Part, Result, Value};

fn turn(turn: &Value, host: &Host) -> Result {
    let asked = turn["text"].text();
    let plan = host.ask(object! {
        "messages": list![format!("{asked}\n\nWrite a plan of at most five steps, one on each line. If it takes no work, write only: ANSWER")],
        "max_output": 500,
    })?["text"].text();
    if plan.trim() == "ANSWER" { return Ok(host.ask(asked)?["text"].clone()) }

    let steps: Vec<&str> = plan.lines().filter(|l| !l.trim().is_empty()).take(5).collect();
    let mut so_far = String::new();
    for (i, step) in steps.iter().enumerate() {
        let start = format!("The task: {asked}\n\nThe plan:\n{plan}\n\nWhat came of the steps before:\n{so_far}\nNow do only step {}: {step}\nThen say in two sentences what came of it.", i + 1);
        so_far += &format!("{}. {}\n", i + 1, work(host, start)?);
    }
    Ok(host.ask(format!("The task: {asked}\n\nWhat came of it:\n{so_far}\nTell the owner, briefly."))?["text"].clone())
}

/// One step with tools. It forgets its results when it is over.
fn work(host: &Host, start: String) -> Result<String> {
    let mut talk = vec![Value::from(start)];
    for _ in 0..12 {
        let reply = host.ask(object! { "messages": talk.clone(), "tools": true, "max_output": 4000 })?;
        if reply["calls"].items().is_empty() { return Ok(reply["text"].text()) }
        let results = host.run(&reply["calls"])?;
        talk.push(reply);
        talk.push(results);
    }
    fail!("a step took more than 12 rounds")
}

fn main() {
    let mut part = Part::new("Thinks with less: a plan first, and a short memory for each step");
    part.needs(object! { "model": true, "tools": list!["*"] });
    part.turn(turn);
    // Long results are most of what a step costs.
    part.on("result", |result, _host| {
        let text = result["text"].text();
        if text.chars().count() <= 8_000 { return Ok(Value::Null) }
        let (start, end): (String, String) = (text.chars().take(6_000).collect(), text.chars().skip(text.chars().count() - 1_500).collect());
        Ok(format!("{start}\n\n[left out here]\n\n{end}").into())
    });
    part.serve()
}
