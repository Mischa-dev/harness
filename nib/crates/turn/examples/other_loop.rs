//! A different way to decide what happens next. It answers a check from a tool
//! alone and asks a model only when something needs words. The default loop is
//! never involved: `cargo run -p nib-turn --example other_loop`

use async_trait::async_trait;
use nib_model::{Message, Request, Script, Stop, ToolCall};
use nib_turn::{Driver, Effect, Halt, Host, Output, Plain, Tools, function};
use serde_json::{Value, json};

struct QuietUnlessNeeded;

#[async_trait]
impl Driver for QuietUnlessNeeded {
    async fn run(&self, host: &dyn Host, out: &mut Vec<Message>) -> Result<Stop, Halt> {
        // Act first, then decide whether a model has anything to add.
        let check = ToolCall { id: "check".into(), name: "inbox".into(), arguments: json!({}) };
        let text = match host.call(&check).await {
            Ok(inbox) if inbox.complete && inbox.data == json!([]) => "Nothing new.".to_string(),
            Ok(inbox) => {
                let request = Request {
                    system: "Say what is new in one line.".into(),
                    messages: vec![Message::user(inbox.for_model())],
                    ..Request::default()
                };
                let response = host.infer(request).await?;
                out.push(Message::assistant(response.text));
                return Ok(response.end.stop);
            }
            Err(problem) => format!("The inbox could not be read: {problem}"),
        };
        host.say(&text).await;
        out.push(Message::assistant(text));
        Ok(Stop::Finished)
    }
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    for (day, inbox) in [("quiet", json!([])), ("busy", json!(["Invoice from the piano tuner"]))] {
        let model = Script::new([Script::text("The piano tuner sent an invoice.")]);
        let mut tools = Tools::default();
        let read =
            function("inbox", "New messages.", Effect::Read, &[], move |_: Value| Ok(Output::data(inbox.clone())));
        tools.add(read).expect("one tool");
        let host = Plain {
            provider: &model,
            tools: &tools,
            request: Request::default(),
            on_text: Box::new(|text| println!("  {text}")),
        };
        println!("{day} day:");
        let mut transcript = vec![];
        QuietUnlessNeeded.run(&host, &mut transcript).await.expect("nothing stops it");
        println!("  {} model requests", model.requests().len());
    }
}
