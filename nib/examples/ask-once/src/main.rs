//! Ask one question and stream the answer. Ctrl-C stops it.
//!
//! ask-once <openai-chat|openai-responses|anthropic|gemini|ollama> <endpoint> <model> <question> [KEY_VARIABLE]

use std::{io::Write, process::ExitCode};

use nib_model::{Event, Provider, Request, Stop};
use nib_provider::{Protocol, Remote, Route};

fn route() -> Result<(Route, String), String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let (wire, endpoint, model, question, variable) = match args.as_slice() {
        [wire, endpoint, model, question] => (wire, endpoint, model, question, None),
        [wire, endpoint, model, question, variable] => (wire, endpoint, model, question, Some(variable)),
        _ => return Err("usage: ask-once <protocol> <endpoint> <model> <question> [KEY_VARIABLE]".into()),
    };
    let protocol = match wire.as_str() {
        "openai-chat" => Protocol::OpenaiChat,
        "openai-responses" => Protocol::OpenaiResponses,
        "anthropic" => Protocol::Anthropic,
        "gemini" => Protocol::Gemini,
        "ollama" => Protocol::Ollama,
        other => return Err(format!("unknown protocol {other}")),
    };
    let key = variable.map(|name| std::env::var(name).map_err(|_| format!("{name} is not set"))).transpose()?;
    Ok((Route { protocol, endpoint: endpoint.clone(), model: model.clone(), key }, question.clone()))
}

async fn answer() -> Result<(), String> {
    let (route, question) = route()?;
    let mut stream = Remote::new(route)?.stream(Request::ask(question));
    while let Some(event) = nib_model::next(&mut stream).await {
        match event {
            Event::Text(text) => {
                print!("{text}");
                std::io::stdout().flush().map_err(|e| e.to_string())?;
            }
            Event::End(end) if end.stop == Stop::Finished => {
                println!();
                return Ok(());
            }
            Event::End(end) => return Err(format!("no complete answer: {:?}", end.stop)),
            Event::Thinking(_) | Event::Notice(_) => {}
        }
    }
    Err("the stream ended early".into())
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> ExitCode {
    // Losing the race drops the stream, which closes the connection.
    let result = tokio::select! {
        result = answer() => result,
        _ = tokio::signal::ctrl_c() => Err("stopped".into()),
    };
    result.map_or_else(
        |why| {
            eprintln!("{why}");
            ExitCode::FAILURE
        },
        |()| ExitCode::SUCCESS,
    )
}
