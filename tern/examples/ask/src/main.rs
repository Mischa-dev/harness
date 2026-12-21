//! One streamed answer. No assistant, session, history, storage, tools, loop or
//! background work: just a request, a provider and a cancel token.
//!
//!   tern-ask --offline "hello"
//!   tern-ask --provider anthropic --model claude-sonnet-4-5 --key-env ANTHROPIC_API_KEY "question"
//!   tern-ask --provider openai --endpoint http://localhost:8080/v1/ --model local "question"

use std::io::Write;
use tern_model::{Cancel, Event, Finish, Provider, Request};

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let mut args: Vec<String> = std::env::args().skip(1).collect();
    let mut opt = |k: &str| {
        args.iter().position(|a| a == k).map(|i| {
            let v = args.get(i + 1).cloned().unwrap_or_default();
            args.drain(i..=(i + 1).min(args.len() - 1));
            v
        })
    };
    let provider = opt("--provider");
    let model = opt("--model").unwrap_or_default();
    let endpoint = opt("--endpoint");
    let key_env = opt("--key-env");
    let offline = args.iter().any(|a| a == "--offline");
    let question: String = args
        .iter()
        .filter(|a| !a.starts_with("--"))
        .cloned()
        .collect::<Vec<_>>()
        .join(" ");
    let p: Box<dyn Provider> = if offline || provider.is_none() {
        Box::new(tern_model::offline::Reader::new())
    } else {
        let api = tern_genai::Api::parse(provider.as_deref().unwrap())
            .expect("provider: anthropic|openai|ollama");
        let ep = endpoint.unwrap_or_else(|| api.default_endpoint().into());
        let key = key_env.and_then(|k| std::env::var(k).ok());
        Box::new(tern_genai::GenaiProvider::new(api, &ep, &model, key).expect("provider"))
    };
    let cancel = Cancel::new();
    let mut sink = |e: Event| {
        if let Event::TextDelta { text } = e {
            print!("{text}");
            let _ = std::io::stdout().flush();
        }
    };
    let out = p.stream(&Request::ask(question), &cancel, &mut sink).await;
    println!();
    if let Finish::Failed { error } = out.finish {
        eprintln!("{:?}: {}", error.kind, error.message);
        std::process::exit(1);
    }
}
