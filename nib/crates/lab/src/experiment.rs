//! Compare versions of the assistant on the same cases.
//!
//! Each run gets its own copy of the same starting data and its own confined
//! process. The runner keeps the answer key, watches what really reaches the
//! model, and grades afterwards. Nothing here can touch a live installation.

use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    process::Stdio,
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::{
    home::{Home, Result},
    recorder::{Recorder, words},
};

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Plan {
    name: String,
    question: String,
    version: Vec<Version>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Version {
    pub name: String,
    pub program: String,
    pub context: String,
    pub about: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Cases {
    case: Vec<Case>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Case {
    pub name: String,
    pub kind: String,
    pub now: String,
    pub ask: String,
    #[serde(default)]
    pub filler: usize,
    /// Save the unrelated notes after the others, and not among them.
    #[serde(default)]
    pub filler_after: bool,
    pub notes: Vec<Saved>,
    pub needs: Vec<String>,
    pub answer_any: Vec<String>,
    #[serde(default)]
    pub answer_none: Vec<String>,
    pub why: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Saved {
    pub on: String,
    pub text: String,
    pub from: Option<String>,
    pub until: Option<String>,
}

pub struct Options {
    pub folder: PathBuf,
    pub cases: Vec<String>,
    /// Where the programs being compared are.
    pub programs: PathBuf,
    /// Base address and model name of a real model.
    pub live: Option<(String, String)>,
    pub repeats: usize,
}

#[derive(Debug, Serialize)]
pub struct Trial {
    pub cases: String,
    pub case: String,
    pub kind: String,
    pub version: String,
    pub repeat: usize,
    /// Every needed note was in what the model was sent.
    pub reached: bool,
    /// The answer passed. `None` when no real model was asked.
    pub answered: Option<bool>,
    pub answer: String,
    /// done, or what went wrong.
    pub ended: String,
    pub requests: usize,
    /// Size of the first request.
    pub sent_bytes: usize,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub prepare_ms: f64,
    pub total_ms: u64,
}

#[derive(Debug, Serialize)]
pub struct Findings {
    pub name: String,
    pub question: String,
    pub model: String,
    pub confined: bool,
    pub versions: Vec<Version>,
    /// What exactly was compared.
    pub hashes: BTreeMap<String, String>,
    pub trials: Vec<Trial>,
}

fn hash(path: &Path) -> Result<String> {
    let bytes = std::fs::read(path).map_err(|e| format!("{}: {e}", path.display()))?;
    Ok(Sha256::digest(&bytes).iter().map(|b| format!("{b:02x}")).collect())
}

fn read<T: serde::de::DeserializeOwned>(path: &Path) -> Result<T> {
    let text = std::fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?;
    toml::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))
}

/// An invented note about nothing in particular. The same for every version.
fn filler(i: usize) -> String {
    let things = [
        "spare fuse",
        "bike pump",
        "blue suitcase",
        "paint for the fence",
        "tax folder",
        "sewing kit",
        "camping stove",
        "ladder",
    ];
    let places = [
        "in the cellar",
        "behind the pantry door",
        "on the top shelf",
        "under the stairs",
        "at the back of the wardrobe",
    ];
    let people = ["Ines", "Tomasz", "Leila", "Owen", "Sanna", "Rafael", "Mina"];
    format!(
        "{} said the {} is {}, box {}.",
        people[i % people.len()],
        things[(i * 5) % things.len()],
        places[(i * 3) % places.len()],
        100 + i
    )
}

/// The starting data for a case, before any version sees it.
fn seed(case: &Case) -> Result<Home> {
    let home = Home::at(&case.now)?;
    let day = |text: &str| text.parse::<jiff::civil::Date>().map_err(|e| format!("{}: {text}: {e}", case.name));
    let now = day(case.now.get(..10).unwrap_or(""))?;
    let last = case.notes.iter().map(|n| day(&n.on)).collect::<Result<Vec<_>>>()?.into_iter().max().unwrap_or(now);
    let mut all: Vec<(String, &Saved)> = case.notes.iter().map(|n| (format!("{}T09:00", n.on), n)).collect();
    let others: Vec<(String, Saved)> = (0..case.filler)
        .map(|i| {
            let on = if case.filler_after {
                let days = (now - last).get_days().max(1);
                last + jiff::Span::new().days(1 + i as i32 % days.max(2).saturating_sub(1))
            } else {
                now - jiff::Span::new().days(1 + (i % 60) as i32)
            };
            (
                format!("{on}T{:02}:{:02}", 10 + i % 8, i % 60),
                Saved { on: on.to_string(), text: filler(i), from: None, until: None },
            )
        })
        .collect();
    all.extend(others.iter().map(|(at, n)| (at.clone(), n)));
    all.sort_by(|a, b| a.0.cmp(&b.0));
    let assistant = home.open(nib::Edition::standard())?;
    for (at, note) in all {
        home.go(&at)?;
        let days = note.from.as_deref().zip(note.until.as_deref());
        assistant.store.add_note(1, &note.text, days, None, None)?;
    }
    home.go(&case.now)?;
    // Closing the last connection folds the journal into the one file.
    drop(assistant);
    Ok(home)
}

/// Each run starts from the same bytes and changes only its own.
fn copy(from: &Path) -> Result<tempfile::TempDir> {
    let to = tempfile::tempdir().map_err(|e| e.to_string())?;
    std::fs::copy(from.join("nib.db"), to.path().join("nib.db")).map_err(|e| e.to_string())?;
    Ok(to)
}

fn grade(case: &Case, answer: &str) -> bool {
    let text = answer.to_lowercase().replace('\u{2019}', "'");
    let has = |words: &String| text.contains(&words.to_lowercase());
    case.answer_any.iter().any(has) && !case.answer_none.iter().any(has)
}

async fn trial(
    o: &Options,
    set: &str,
    case: &Case,
    start: &Path,
    v: &Version,
    repeat: usize,
    confined: bool,
) -> Result<Trial> {
    let recorder = Recorder::start(o.live.as_ref().map(|l| l.0.clone())).await.map_err(|e| e.to_string())?;
    let home = copy(start)?;
    let model = o.live.as_ref().map_or("offline", |l| l.1.as_str());
    let settings = format!(
        "zone = \"America/New_York\"\ncontext = {:?}\n[model]\nprotocol = \"openai-chat\"\nendpoint = \"http://127.0.0.1:{}/v1/\"\nname = {model:?}\ntemperature = 0.0\nmax_output_tokens = 200\n",
        v.context, recorder.port
    );
    std::fs::write(home.path().join("local.toml"), settings).map_err(|e| e.to_string())?;
    let program = o.programs.join(&v.program).canonicalize().map_err(|e| format!("{}: {e}", v.program))?;
    let mut run = if confined {
        let mut c = tokio::process::Command::new(std::env::current_exe().map_err(|e| e.to_string())?);
        c.arg("confined").arg(home.path()).arg(recorder.port.to_string()).arg(&program);
        c
    } else {
        tokio::process::Command::new(&program)
    };
    // The candidate is told the question and nothing about how it is judged.
    run.args(["ask", "--json", "--new", &case.ask])
        .env_clear()
        .env("NIB_HOME", home.path())
        .env("NIB_NOW", &case.now)
        .env("HOME", home.path())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    let began = Instant::now();
    let limit = Duration::from_secs(if o.live.is_some() { 300 } else { 20 });
    let done = tokio::time::timeout(limit, run.output()).await;
    let total_ms = began.elapsed().as_millis() as u64;
    let sent = recorder.take();
    let (mut answer, mut ended, mut prepare_ms, mut tokens) = (String::new(), "timed out".to_string(), 0.0, (0, 0));
    if let Ok(done) = done {
        let done = done.map_err(|e| e.to_string())?;
        let out = String::from_utf8_lossy(&done.stdout);
        let result: Value = out
            .lines()
            .filter_map(|l| serde_json::from_str::<Value>(l).ok())
            .find(|l| l["type"] == "result")
            .unwrap_or_default();
        let r = &result["report"];
        answer = result["text"].as_str().unwrap_or("").to_string();
        ended = match r["ended"].as_str() {
            Some("done") => "done".into(),
            Some(other) => format!("{other}: {}", r["why"].as_str().unwrap_or("")),
            None => format!("crashed: {}", String::from_utf8_lossy(&done.stderr).lines().last().unwrap_or("")),
        };
        prepare_ms = r["prepare_us"].as_f64().unwrap_or(0.0) / 1000.0;
        for q in r["requests"].as_array().into_iter().flatten() {
            tokens.0 += q["input_tokens"].as_u64().unwrap_or(0);
            tokens.1 += q["output_tokens"].as_u64().unwrap_or(0);
        }
    }
    let first = sent.first().map(words).unwrap_or_default();
    Ok(Trial {
        cases: set.into(),
        case: case.name.clone(),
        kind: case.kind.clone(),
        version: v.name.clone(),
        repeat,
        reached: !sent.is_empty() && case.needs.iter().all(|n| first.contains(n.as_str())),
        answered: o.live.is_some().then(|| ended == "done" && grade(case, &answer)),
        answer,
        ended,
        requests: sent.len(),
        sent_bytes: sent.first().map_or(0, |r| r.to_string().len()),
        input_tokens: tokens.0,
        output_tokens: tokens.1,
        prepare_ms,
        total_ms,
    })
}

pub async fn run(o: &Options, mut progress: impl FnMut(&str)) -> Result<Findings> {
    let confined = match crate::confine::available() {
        Ok(()) => true,
        Err(why) if std::env::var_os("NIB_LAB_UNCONFINED").is_some() => {
            progress(&format!("NOT CONFINED: {why}. Running anyway because NIB_LAB_UNCONFINED is set."));
            false
        }
        Err(why) => {
            return Err(format!(
                "{why}. Nothing was run. Review the candidates by hand, or set NIB_LAB_UNCONFINED=1 for code you trust"
            ));
        }
    };
    let plan: Plan = read(&o.folder.join("experiment.toml"))?;
    let mut hashes = BTreeMap::new();
    for v in &plan.version {
        hashes.insert(v.program.clone(), hash(&o.programs.join(&v.program))?);
    }
    let mut trials = vec![];
    for set in &o.cases {
        let path = o.folder.join(format!("{set}.toml"));
        hashes.insert(format!("{set}.toml"), hash(&path)?);
        let cases: Cases = read(&path)?;
        for case in &cases.case {
            let start = seed(case)?;
            for repeat in 0..o.repeats.max(1) {
                for v in &plan.version {
                    let t = trial(o, set, case, start.path(), v, repeat, confined).await?;
                    progress(&format!(
                        "{set} / {} / {}: {}",
                        t.case,
                        t.version,
                        if t.reached { "reached the model" } else { "did not reach" }
                    ));
                    trials.push(t);
                }
            }
        }
    }
    let model = o
        .live
        .as_ref()
        .map_or("none (offline rules, so answers are not graded)".into(), |(at, m)| format!("{m} at {at}"));
    Ok(Findings { name: plan.name, question: plan.question, model, confined, versions: plan.version, hashes, trials })
}

fn median(mut values: Vec<f64>) -> f64 {
    values.sort_by(f64::total_cmp);
    values.get(values.len() / 2).copied().unwrap_or(0.0)
}

impl Findings {
    /// Each case, each version, then what it cost. Losses are listed by name.
    pub fn report(&self) -> String {
        let mut out = format!("# {}\n\n{}\n\n", self.name, self.question);
        out += &format!(
            "Model: {}. Candidates were {}.\n",
            self.model,
            if self.confined {
                "confined by the kernel to their own copy of the data and one local port"
            } else {
                "NOT confined"
            }
        );
        let mut sets: Vec<&str> = vec![];
        for t in &self.trials {
            if !sets.contains(&t.cases.as_str()) {
                sets.push(&t.cases);
            }
        }
        for v in &self.versions {
            out += &format!("- **{}**: {}\n", v.name, v.about);
        }
        for set in sets {
            let trials: Vec<&Trial> = self.trials.iter().filter(|t| t.cases == set).collect();
            let live = trials.iter().any(|t| t.answered.is_some());
            out += &format!(
                "\n## {set} cases\n\nEach cell says whether the needed notes reached the model{}.\n\n| Case | Kind |",
                if live { ", then whether the answer was right" } else { "" }
            );
            self.versions.iter().for_each(|v| out += &format!(" {} |", v.name));
            out += "\n|---|---|";
            self.versions.iter().for_each(|_| out += "---|");
            out.push('\n');
            let mut names: Vec<(&str, &str)> = vec![];
            for t in &trials {
                if !names.contains(&(&t.case, &t.kind)) {
                    names.push((&t.case, &t.kind));
                }
            }
            for (name, kind) in &names {
                out += &format!("| {name} | {kind} |");
                for v in &self.versions {
                    let these: Vec<_> = trials.iter().filter(|t| t.case == *name && t.version == v.name).collect();
                    let share = |yes: usize| match yes {
                        n if n == these.len() => "yes".to_string(),
                        0 => "**no**".into(),
                        n => format!("{n} of {}", these.len()),
                    };
                    out += &format!(" {}", share(these.iter().filter(|t| t.reached).count()));
                    if live {
                        out += &format!(", {}", share(these.iter().filter(|t| t.answered == Some(true)).count()));
                    }
                    let odd: Vec<&str> = these.iter().filter(|t| t.ended != "done").map(|t| t.ended.as_str()).collect();
                    if !odd.is_empty() {
                        out += &format!(" ({})", odd[0]);
                    }
                    out += " |";
                }
                out.push('\n');
            }
            out += "\n| Version | Reached | Right answers | Against current | First request | Input tokens | Local work |\n|---|---|---|---|---|---|---|\n";
            let current = &self.versions[0].name;
            for v in &self.versions {
                let mine: Vec<&&Trial> = trials.iter().filter(|t| t.version == v.name).collect();
                let of = |f: &dyn Fn(&Trial) -> f64| median(mine.iter().map(|t| f(t)).collect());
                let passed = |t: &Trial| t.answered.unwrap_or(t.reached);
                let base = |t: &Trial| {
                    trials
                        .iter()
                        .find(|b| b.version == *current && b.case == t.case && b.repeat == t.repeat)
                        .is_some_and(|b| passed(b))
                };
                let wins = mine.iter().filter(|t| passed(t) && !base(t)).count();
                let losses: Vec<&str> =
                    mine.iter().filter(|t| !passed(t) && base(t)).map(|t| t.case.as_str()).collect();
                let answers = if live {
                    format!("{} of {}", mine.iter().filter(|t| t.answered == Some(true)).count(), mine.len())
                } else {
                    "not graded".into()
                };
                let against = if v.name == *current {
                    "".into()
                } else {
                    format!(
                        "{wins} won, {} lost{}",
                        losses.len(),
                        if losses.is_empty() { String::new() } else { format!(" ({})", losses.join("; ")) }
                    )
                };
                out += &format!(
                    "| {} | {} of {} | {answers} | {against} | {:.1} KB | {:.0} | {:.1} ms |\n",
                    v.name,
                    mine.iter().filter(|t| t.reached).count(),
                    mine.len(),
                    of(&|t| t.sent_bytes as f64 / 1024.0),
                    of(&|t| t.input_tokens as f64),
                    of(&|t| t.prepare_ms),
                );
            }
        }
        out += "\nCosts are medians. Compared files, by SHA-256:\n\n";
        for (name, hash) in &self.hashes {
            out += &format!("- `{name}` {}\n", &hash[..16]);
        }
        out
    }
}
