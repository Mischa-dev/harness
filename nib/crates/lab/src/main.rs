use std::{path::PathBuf, process::ExitCode, sync::Arc};

use nib_lab::{
    calendar::{EASY, QUESTION, Week},
    compare::{Bench, StandIn, Way, header},
    experiment,
};
use nib_model::Provider;

const HELP: &str = "\
nib-lab demo                     the short tour, offline (or: demo context | calendar | delivery)
nib-lab calendar [--live URL MODEL]
                                 ordinary calls, a program and a dedicated tool on one question.
                                 A key, if the server needs one, comes from NIB_MODEL_KEY
nib-lab experiment FOLDER [--cases seen,fresh] [--live URL MODEL] [--repeats N] [--programs FOLDER]
                                 compare versions of the assistant, each confined to a copy
nib-lab bench                    start-up, per-turn work, streaming and stop times here";

struct Args {
    words: Vec<String>,
    live: Option<(String, String)>,
    named: std::collections::BTreeMap<String, String>,
}

fn parse() -> Result<Args, String> {
    let mut out = Args { words: vec![], live: None, named: Default::default() };
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        let mut value = || args.next().ok_or(format!("{arg} needs a value"));
        if arg == "--live" {
            out.live = Some((value()?, value()?));
        } else if let Some(name) = arg.strip_prefix("--") {
            out.named.insert(name.into(), value()?);
        } else {
            out.words.push(arg);
        }
    }
    Ok(out)
}

fn main() -> ExitCode {
    let raw: Vec<String> = std::env::args().skip(1).collect();
    if raw.first().is_some_and(|a| a == "confined") {
        return nib_lab::confine::become_confined(&raw[1..]);
    }
    let runtime = tokio::runtime::Runtime::new().expect("a runtime");
    match runtime.block_on(run()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("nib-lab: {e}");
            ExitCode::FAILURE
        }
    }
}

async fn run() -> Result<(), String> {
    let args = parse()?;
    let word = |i: usize| args.words.get(i).map_or("", String::as_str);
    match word(0) {
        "bench" => nib_lab::bench::run().await,
        "demo" => nib_lab::demo::run(word(1)).await,
        "calendar" => calendar(args.live).await,
        "experiment" => {
            let here = std::env::current_exe().map_err(|e| e.to_string())?;
            let named = |name: &str| args.named.get(name).cloned();
            let folder = PathBuf::from(word(1));
            let options = experiment::Options {
                cases: named("cases").unwrap_or("seen".into()).split(',').map(str::to_string).collect(),
                programs: std::path::absolute(
                    named("programs").map(PathBuf::from).or(here.parent().map(PathBuf::from)).unwrap_or_default(),
                )
                .map_err(|e| e.to_string())?,
                live: args.live,
                repeats: named("repeats").and_then(|n| n.parse().ok()).unwrap_or(1),
                folder: folder.clone(),
            };
            let findings = experiment::run(&options, |line| eprintln!("{line}")).await?;
            let report = findings.report();
            println!("{report}");
            let name =
                format!("{}-{}", options.cases.join("-"), if options.live.is_some() { "live" } else { "offline" });
            let write = |ending: &str, text: String| {
                std::fs::write(folder.join(format!("results-{name}.{ending}")), text).map_err(|e| e.to_string())
            };
            write("md", report)?;
            write("json", serde_json::to_string_pretty(&findings).map_err(|e| e.to_string())?)
        }
        _ => {
            println!("{HELP}");
            Ok(())
        }
    }
}

async fn calendar(live: Option<(String, String)>) -> Result<(), String> {
    let real = live.is_some();
    let provider: Arc<dyn Provider> = match live {
        None => {
            println!("The answers come from stand-in rules. This measures the mechanics, not a model's judgment.");
            Arc::new(StandIn)
        }
        Some((endpoint, model)) => {
            println!("Answers from {model} at {endpoint}.");
            let key = std::env::var("NIB_MODEL_KEY").ok().filter(|key| !key.is_empty());
            let route = nib_provider::Route { protocol: nib_provider::Protocol::OpenaiChat, endpoint, model, key };
            Arc::new(nib_provider::Remote::new(route)?)
        }
    };
    let busy = if real { 60 } else { 400 };
    let sets = [
        ("The example week. Expected: Tuesday 1, Thursday 1", Week::fixture(), QUESTION),
        ("The same week with many unrelated entries", Week::busy(busy), QUESTION),
        ("Page 2 fails. Expected: it says it could not tell", Week::broken_page(2), QUESTION),
        ("An empty calendar, read in full. Expected: no conflicts", Week::empty(), QUESTION),
        ("An easy question, one lookup", Week::fixture(), EASY),
    ];
    for (name, week, question) in sets {
        println!("\n{name}\n{}", header());
        for way in [Way::Direct, Way::Program, Way::Dedicated] {
            if question == EASY && way == Way::Dedicated {
                continue;
            }
            let bench = Bench::new(way, week.clone(), provider.clone())?;
            // The first program pays for compiling the engine. The next does not.
            for _ in 0..if way == Way::Program { 2 } else { 1 } {
                let row = bench.ask(question).await?;
                println!(
                    "{}  {}",
                    row.line(),
                    row.outcome.text.replace('\n', " ").chars().take(if real { 300 } else { 90 }).collect::<String>()
                );
                if real {
                    row.steps.iter().for_each(|step| println!("              {step}"));
                }
            }
        }
    }
    println!(
        "\nguess = the right words, without having read what they depend on.\nprivate = private event titles that were sent to the model. Tokens without a real model are estimates (bytes / 4)."
    );
    Ok(())
}
