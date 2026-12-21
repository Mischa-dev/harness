//! A tool on its own, called by an application and by the default loop with a
//! prepared response. No assistant: `cargo run -p nib-turn --example calculator`

use nib_model::{Message, Request, Script};
use nib_turn::{Driver, Effect, Loop, Output, Plain, ToolError, Tools, function};
use serde::Deserialize;
use serde_json::json;

#[derive(Deserialize)]
struct Tip {
    bill: f64,
    percent: f64,
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), ToolError> {
    let number = json!({ "type": "number", "minimum": 0 });
    let tip = function(
        "tip",
        "The tip on a bill.",
        Effect::Pure,
        &[("bill", number.clone()), ("percent", number)],
        |t: Tip| Ok(Output::data(json!((t.bill * t.percent).round() / 100.0))),
    );
    let mut tools = Tools::default();
    tools.add(tip).map_err(ToolError::Failed)?;

    // Straight from an application.
    println!("{}", tools.call("tip", json!({ "bill": 48.5, "percent": 20 })).await?.data);
    println!("{}", tools.call("tip", json!({ "bill": "lots" })).await.unwrap_err());

    // The same tool, proposed by a model. Here the model is a prepared script.
    let model = Script::new([Script::call("1", "tip", json!({ "bill": 48.5, "percent": 20 })), Script::text("$9.70")]);
    let host = Plain {
        provider: &model,
        tools: &tools,
        request: Request { messages: vec![Message::user("20% on 48.50?")], ..Request::default() },
        on_text: Box::new(|text| println!("{text}")),
    };
    let mut transcript = vec![];
    let _ = Loop::default().run(&host, &mut transcript).await;
    Ok(())
}
