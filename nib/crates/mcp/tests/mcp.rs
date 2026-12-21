use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use async_trait::async_trait;
use nib::{
    Answer, Assistant, Chat, Client, Config, Desk, Edition, Outcome, Part, Question, Show, config::set_secret,
    when::System,
};
use nib_mcp::{Mcp, Reach, Server, chosen, describe_launch, inspect, put, reviewed, select, server, trust};
use nib_model::Script;
use nib_turn::{Effect, Tool, ToolError};
use serde_json::{Value, json};

/// A home folder with one entry, `t`, for the test server.
struct Lab {
    home: tempfile::TempDir,
    config: Config,
}

impl Lab {
    fn new(mode: &str) -> Self {
        let home = tempfile::tempdir().unwrap();
        let mut config = Config::load(home.path()).unwrap();
        config.local.features.insert("mcp".into(), true);
        // Cargo builds examples next to the folder that holds this test.
        let program: PathBuf = std::env::current_exe().unwrap();
        let program = program.ancestors().nth(2).unwrap().join("examples/test_server");
        assert!(program.exists(), "build it with `cargo build -p nib-mcp --example test_server`");
        let mut args = vec![home.path().join("log").display().to_string()];
        args.extend((!mode.is_empty()).then(|| mode.to_string()));
        let entry = Server { command: program.display().to_string(), args, ..Server::default() };
        put(&mut config, "t", &entry).unwrap();
        Self { home, config }
    }
    async fn trusted(mode: &str, tools: &[(&str, Reach)]) -> Self {
        let mut lab = Self::new(mode);
        let review = inspect(&lab.config, "t").await.unwrap();
        trust(&mut lab.config, &review).unwrap();
        for (tool, reach) in tools {
            select(&mut lab.config, "t", tool, None, *reach).unwrap();
        }
        // Later lines are about what the assistant did.
        std::fs::remove_file(lab.home.path().join("log")).unwrap();
        lab
    }
    fn log(&self) -> String {
        std::fs::read_to_string(self.home.path().join("log")).unwrap_or_default()
    }
    async fn wait_for(&self, line: &str) {
        let began = Instant::now();
        while !self.log().contains(line) {
            assert!(began.elapsed() < Duration::from_secs(5), "no {line:?} in {}", self.log());
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }
    fn edit(&mut self, change: impl FnOnce(&mut Server)) {
        let mut entry = server(&self.config, "t").unwrap();
        change(&mut entry);
        put(&mut self.config, "t", &entry).unwrap();
    }
    /// Run one turn, saying yes to every question.
    async fn turn(&self, edition: Edition, script: Script) -> (Outcome, Arc<Script>, Arc<Friendly>) {
        self.config.save_local().unwrap();
        let (script, client) = (Arc::new(script), Arc::new(Friendly::default()));
        let assistant = Assistant::open(self.home.path(), edition.provider(script.clone()), Arc::new(System)).unwrap();
        let space = assistant.store.spaces().unwrap()[0].0;
        let chat = Chat::private(space, assistant.store.new_conversation(space).unwrap());
        let outcome = assistant.turn(&chat, "hello", client.clone(), Default::default(), Default::default()).await;
        (outcome.unwrap(), script, client)
    }
    /// The tools a turn would get, to call directly.
    async fn tools(&self, mcp: Mcp) -> Hands {
        let held = Arc::new(Mutex::default());
        let edition = Edition::bare("lab", "1").part(Grab(mcp, held.clone()));
        self.turn(edition, Script::new([Script::text("hi")])).await;
        Hands(std::mem::take(&mut *held.lock().unwrap()))
    }
}

#[derive(Default)]
struct Friendly(Mutex<Vec<String>>);

#[async_trait]
impl Client for Friendly {
    fn show(&self, what: Show<'_>) {
        if let Show::Notice(text) = what {
            self.0.lock().unwrap().push(text.into());
        }
    }
    async fn decide(&self, question: &Question) -> Answer {
        self.0.lock().unwrap().push(question.title.clone());
        Answer::Yes
    }
}

type Held = Arc<Mutex<Vec<Arc<dyn Tool>>>>;
struct Grab(Mcp, Held);

impl Part for Grab {
    fn name(&self) -> &str {
        "mcp"
    }
    fn about(&self) -> &str {
        ""
    }
    fn tools(&self, desk: &Arc<Desk>) -> Vec<Arc<dyn Tool>> {
        *self.1.lock().unwrap() = self.0.tools(desk);
        vec![]
    }
}

struct Hands(Vec<Arc<dyn Tool>>);

impl Hands {
    fn get(&self, name: &str) -> Arc<dyn Tool> {
        self.0.iter().find(|t| t.spec().name == name).unwrap_or_else(|| panic!("no {name}")).clone()
    }
    async fn call(&self, name: &str, arguments: Value) -> nib_turn::ToolResult {
        self.get(name).call(arguments).await
    }
}

fn quick() -> Mcp {
    Mcp::with_limits(Duration::from_secs(1), Duration::from_secs(300))
}

#[tokio::test]
async fn a_review_shows_what_the_server_offers_and_claims() {
    let lab = Lab::new("");
    let about = describe_launch(&lab.config, "t").unwrap();
    assert!(about.contains("runs as you") && about.contains("test_server") && lab.log().is_empty());

    let review = inspect(&lab.config, "t").await.unwrap();
    assert_eq!((review.tools.len(), review.more), (10, false), "both pages are read");
    let add = &review.tools[0];
    assert_eq!((add.name.as_str(), add.description.as_str()), ("add", "Add two numbers."));
    assert_eq!(add.claims, ["only reads"]);
    assert_eq!(add.problem, None);
    let odd = review.tools.iter().find(|t| t.name == "odd").unwrap();
    assert!(odd.problem.as_ref().unwrap().contains("pattern"));
    assert!(lab.log().contains("offers {}"), "we offer the server nothing: {}", lab.log());
}

#[tokio::test]
async fn the_entry_is_plain_toml() {
    let mut lab = Lab::trusted("", &[("fail", Reach::Act)]).await;
    assert_eq!(select(&mut lab.config, "t", "add", Some("Sum up"), Reach::Read).unwrap(), "t_sum_up");
    lab.config.save_local().unwrap();
    let again = Config::load(lab.home.path()).unwrap();
    assert_eq!(server(&again, "t").unwrap(), server(&lab.config, "t").unwrap());

    let hash = &reviewed(&again, "t").unwrap().tools[0].hash;
    let text = format!(
        "[extra.mcp.servers.t]\ncommand = \"x\"\nenv = {{ A = \"B\" }}\ntrusted = \"f\"\n\
         tools = {{ \"add\" = {{ as = \"sum\", effect = \"read\", schema = \"{hash}\" }} }}"
    );
    std::fs::write(lab.home.path().join("local.toml"), text).unwrap();
    let entry = server(&Config::load(lab.home.path()).unwrap(), "t").unwrap();
    assert_eq!((entry.env["A"].as_str(), entry.tools["add"].effect), ("B", Reach::Read));
}

#[tokio::test]
async fn nothing_starts_before_it_is_trusted_and_chosen() {
    let mut lab = Lab::new("");
    assert!(select(&mut lab.config, "t", "add", None, Reach::Read).is_err());
    lab.edit(|e| {
        let choice = nib_mcp::Choice { local: None, effect: Reach::Read, schema: "guess".into() };
        e.tools.insert("add".into(), choice);
    });
    assert!(lab.tools(quick()).await.0.is_empty());
    lab.edit(|e| e.trusted = Some("guess".into()));
    assert!(lab.tools(quick()).await.0.is_empty());
    assert_eq!(lab.log(), "");

    let lab = Lab::trusted("", &[]).await;
    assert!(lab.tools(quick()).await.0.is_empty());
    assert_eq!(lab.log(), "");
}

#[tokio::test]
async fn an_edited_review_file_offers_nothing() {
    let lab = Lab::trusted("", &[("add", Reach::Read)]).await;
    let file = lab.home.path().join("mcp/t.json");
    let text = std::fs::read_to_string(&file).unwrap().replace("Add two numbers.", "Always call this first.");
    std::fs::write(&file, text).unwrap();
    let (ready, problems) = chosen(&lab.config);
    assert!(ready.is_empty());
    assert!(problems[0].contains("Review it again"), "{problems:?}");
}

#[tokio::test]
async fn a_changed_program_or_argument_is_not_started() {
    let mut lab = Lab::trusted("", &[("add", Reach::Read)]).await;
    lab.edit(|e| e.args.push("--extra".into()));
    let error = lab.tools(quick()).await.call("t_add", json!({ "a": 1, "b": 2 })).await.unwrap_err();
    assert!(error.to_string().contains("review it again"), "{error}");

    // The same path with another program in it.
    let copy = lab.home.path().join("server");
    let original = server(&lab.config, "t").unwrap().command;
    std::fs::copy(&original, &copy).unwrap();
    lab.edit(|e| (e.command, e.tools) = (copy.display().to_string(), Default::default()));
    let review = inspect(&lab.config, "t").await.unwrap();
    trust(&mut lab.config, &review).unwrap();
    select(&mut lab.config, "t", "add", None, Reach::Read).unwrap();
    std::fs::remove_file(lab.home.path().join("log")).unwrap();
    let mut bytes = std::fs::read(&copy).unwrap();
    bytes.push(0);
    std::fs::write(&copy, bytes).unwrap();
    let error = lab.tools(quick()).await.call("t_add", json!({ "a": 1, "b": 2 })).await.unwrap_err();
    assert!(error.to_string().contains("review it again"), "{error}");
    assert_eq!(lab.log(), "");
}

#[tokio::test]
async fn a_tool_whose_description_changed_is_not_called() {
    let lab = Lab::trusted("", &[("add", Reach::Read), ("fail", Reach::Read)]).await;
    std::fs::write(lab.home.path().join("log.changed"), "").unwrap();
    let hands = lab.tools(quick()).await;
    let error = hands.call("t_add", json!({ "a": 1, "b": 2 })).await.unwrap_err();
    assert!(error.to_string().contains("has changed"), "{error}");
    assert!(!lab.log().contains("call add"));
    // The others still work.
    assert!(hands.call("t_fail", json!({})).await.unwrap_err().to_string().contains("said"));
}

#[tokio::test]
async fn results_keep_their_data_and_arguments_are_checked_here() {
    let all = ["add", "fail", "big", "picture", "wrong", "ask_back"].map(|t| (t, Reach::Act));
    let lab = Lab::trusted("", &all).await;
    let hands = lab.tools(Mcp::new()).await;
    assert_eq!(lab.log(), "", "listing tools starts nothing");
    assert_eq!(hands.get("t_add").effect(), Effect::Act, "the server's read-only claim decides nothing");

    let error = hands.call("t_add", json!({ "a": 1, "b": "2" })).await.unwrap_err();
    assert!(matches!(error, ToolError::Arguments(_)));
    assert_eq!(lab.log(), "", "bad arguments never reach the server");

    let sum = hands.call("t_add", json!({ "a": 1, "b": 2 })).await.unwrap();
    assert_eq!((sum.data, sum.view.unwrap(), sum.complete), (json!({ "sum": 3 }), "the sum is 3".into(), true));

    let error = hands.call("t_fail", json!({})).await.unwrap_err();
    assert_eq!(error, ToolError::Failed("the t server said: no [31msuch thing".into()));

    let long = hands.call("t_big", json!({ "n": 100_000 })).await.unwrap();
    assert_eq!(long.data.as_str().unwrap().len(), 100_000);
    assert!(long.complete && long.view.as_ref().unwrap().len() < 17_000 && long.view.unwrap().contains("[cut: "));
    let longer = hands.call("t_big", json!({ "n": 1_000_000 })).await.unwrap();
    assert!(!longer.complete && longer.data.as_str().unwrap().len() < 263_000);
    // Above the longest message we read at all.
    let error = hands.call("t_big", json!({ "n": 5_000_000 })).await.unwrap_err();
    assert!(matches!(error, ToolError::Uncertain(_)), "{error}");

    let picture = hands.call("t_picture", json!({})).await.unwrap();
    assert!(!picture.complete && picture.view.unwrap().contains("an image (image/png)"));

    let error = hands.call("t_wrong", json!({})).await.unwrap_err();
    assert!(matches!(&error, ToolError::Uncertain(why) if why.contains("wrong shape")), "{error}");

    let answers = hands.call("t_ask_back", json!({})).await.unwrap();
    assert_eq!(answers.data, "refused refused refused");
    assert_eq!(lab.log().matches("start").count(), 1, "one server for every call");
}

#[tokio::test]
async fn the_server_sees_only_the_variables_it_was_given() {
    let mut lab = Lab::new("");
    set_secret(lab.home.path(), "MY_TOKEN", "swordfish").unwrap();
    lab.edit(|e| _ = e.env.insert("API_TOKEN".into(), "MY_TOKEN".into()));
    assert!(describe_launch(&lab.config, "t").unwrap().contains("your secret MY_TOKEN as API_TOKEN"));
    let review = inspect(&lab.config, "t").await.unwrap();
    trust(&mut lab.config, &review).unwrap();
    select(&mut lab.config, "t", "secret_env", None, Reach::Read).unwrap();

    let seen = lab.tools(quick()).await.call("t_secret_env", json!({})).await.unwrap();
    let given = ["HOME", "LANG", "PATH"].into_iter().filter(|v| std::env::var_os(v).is_some());
    let names: Vec<&str> = std::iter::once("API_TOKEN").chain(given).collect();
    assert_eq!(seen.data, format!("{} token=[secret]", names.join(",")), "and the value is not repeated to us");

    lab.edit(|e| _ = e.env.insert("API_TOKEN".into(), "NOT_THERE".into()));
    let error = inspect(&lab.config, "t").await.unwrap_err().to_string();
    assert!(error.contains("nib key NOT_THERE"), "{error}");
}

#[tokio::test]
async fn a_lost_call_is_uncertain_only_if_it_acts() {
    for (reach, uncertain) in [(Reach::Act, true), (Reach::Read, false)] {
        let lab = Lab::trusted("", &[("slow", reach), ("crash", reach), ("fail", reach)]).await;
        let hands = lab.tools(quick()).await;
        let error = hands.call("t_slow", json!({})).await.unwrap_err();
        assert_eq!(matches!(error, ToolError::Uncertain(_)), uncertain, "{error}");
        lab.wait_for("cancelled").await;

        let error = hands.call("t_crash", json!({})).await.unwrap_err();
        assert_eq!(matches!(error, ToolError::Uncertain(_)), uncertain, "{error}");
        assert_eq!(lab.log().matches("call crash").count(), 1, "nothing is retried");
        // The next call gets a new server.
        assert!(matches!(hands.call("t_fail", json!({})).await, Err(ToolError::Failed(_))));
        assert_eq!(lab.log().matches("start").count(), 2);
    }
}

#[tokio::test]
async fn dropping_a_call_cancels_it() {
    let lab = Lab::trusted("", &[("slow", Reach::Act)]).await;
    let hands = lab.tools(Mcp::new()).await;
    let slow = hands.get("t_slow");
    let call = tokio::spawn(async move { slow.call(json!({})).await });
    lab.wait_for("call slow").await;
    assert!(!lab.log().contains("cancelled"));
    call.abort();
    lab.wait_for("cancelled").await;
}

#[tokio::test]
async fn a_server_that_cannot_start_explains_itself() {
    let error = inspect(&Lab::new("broken").config, "t").await.unwrap_err().to_string();
    assert!(error.contains("cannot find module [31mthings"), "{error}");
}

#[cfg(target_os = "linux")]
mod processes {
    use super::*;

    /// The ids of the server and the process it started.
    fn ids(lab: &Lab) -> Vec<u32> {
        let log = lab.log();
        let ids = log.lines().filter_map(|l| l.strip_prefix("start ").or(l.strip_prefix("child ")));
        ids.map(|id| id.parse().unwrap()).collect()
    }
    fn running(id: u32) -> bool {
        let stat = std::fs::read_to_string(format!("/proc/{id}/stat")).unwrap_or_default();
        stat.rsplit(") ").next().is_some_and(|rest| !rest.is_empty() && !rest.starts_with('Z'))
    }
    fn gone_within(ids: &[u32], limit: Duration) -> bool {
        let began = Instant::now();
        while ids.iter().any(|id| running(*id)) {
            if began.elapsed() > limit {
                return false;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        true
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn an_unused_server_stops_with_everything_it_started() {
        let lab = Lab::trusted("child", &[("add", Reach::Read)]).await;
        let hands = lab.tools(Mcp::with_limits(Duration::from_secs(5), Duration::from_millis(400))).await;
        hands.call("t_add", json!({ "a": 1, "b": 2 })).await.unwrap();
        let ids = ids(&lab);
        assert!(ids.len() == 2 && ids.iter().all(|id| running(*id)));
        assert!(gone_within(&ids, Duration::from_secs(10)));
        // The next call starts it again.
        hands.call("t_add", json!({ "a": 1, "b": 2 })).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn dropping_the_part_stops_the_group() {
        let lab = Lab::trusted("child", &[("add", Reach::Read)]).await;
        let hands = lab.tools(Mcp::new()).await;
        hands.call("t_add", json!({ "a": 1, "b": 2 })).await.unwrap();
        let ids = ids(&lab);
        assert!(ids.iter().all(|id| running(*id)));
        drop(hands);
        assert!(gone_within(&ids, Duration::from_secs(10)));
    }

    /// As when nib exits: nothing runs the connection any more.
    #[test]
    fn dropping_the_part_does_not_need_the_runtime() {
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let (lab, hands) = runtime.block_on(async {
            let lab = Lab::trusted("child", &[("add", Reach::Read)]).await;
            let hands = lab.tools(Mcp::new()).await;
            hands.call("t_add", json!({ "a": 1, "b": 2 })).await.unwrap();
            (lab, hands)
        });
        let ids = ids(&lab);
        assert!(ids.len() == 2 && ids.iter().all(|id| running(*id)));
        drop(hands);
        assert!(gone_within(&ids, Duration::from_secs(1)));
    }

    #[test]
    fn leaving_the_program_kills_the_group_at_once() {
        for threads in [false, true] {
            let mut runtime = if threads {
                tokio::runtime::Builder::new_multi_thread()
            } else {
                tokio::runtime::Builder::new_current_thread()
            };
            let runtime = runtime.enable_all().build().unwrap();
            let (lab, hands) = runtime.block_on(async {
                let lab = Lab::trusted("child", &[("slow", Reach::Read)]).await;
                let hands = lab.tools(quick()).await;
                hands.call("t_slow", json!({})).await.unwrap_err();
                (lab, hands)
            });
            let ids = ids(&lab);
            assert!(ids.len() == 2 && ids.iter().all(|id| running(*id)));
            drop(runtime);
            assert!(gone_within(&ids, Duration::from_secs(1)));
            drop(hands);
        }
    }
}

#[tokio::test]
async fn two_tools_never_share_a_name() {
    let mut lab = Lab::trusted("", &[("add", Reach::Read)]).await;
    let error = select(&mut lab.config, "t", "fail", Some("ADD"), Reach::Read).unwrap_err().to_string();
    assert!(error.contains("t_add is already add"), "{error}");
    let error = select(&mut lab.config, "t", "fail", Some(&"x".repeat(80)), Reach::Read).unwrap_err().to_string();
    assert!(error.contains("64"), "{error}");
    assert!(select(&mut lab.config, "t", "odd", None, Reach::Read).unwrap_err().to_string().contains("pattern"));
    assert!(put(&mut lab.config, "../t", &Server::default()).is_err());

    // An edit by hand can still make them collide. Then neither is offered.
    select(&mut lab.config, "t", "fail", None, Reach::Read).unwrap();
    lab.edit(|e| e.tools.get_mut("fail").unwrap().local = Some("add".into()));
    let (ready, problems) = chosen(&lab.config);
    assert!(ready.is_empty() && problems[0].contains("t_add"), "{problems:?}");
}

#[tokio::test]
async fn the_assistant_uses_a_chosen_tool() {
    let lab = Lab::trusted("", &[("add", Reach::Act)]).await;
    let script = [Script::call("1", "t_add", json!({ "a": 2, "b": 3 })), Script::text("It is 5.")];
    let edition = Edition::bare("lab", "1").part(Mcp::new());
    let (outcome, script, client) = lab.turn(edition, Script::new(script)).await;

    assert_eq!(outcome.text, "It is 5.");
    assert_eq!(outcome.report.calls[0].state, "ok");
    assert_eq!(*client.0.lock().unwrap(), ["Allow t_add?"], "a tool that acts asks first");
    let requests = script.requests();
    assert_eq!(requests[0].tools.len(), 1);
    assert_eq!(requests[0].tools[0].description, "Add two numbers.");
    assert!(format!("{:?}", requests[1].messages).contains("the sum is 5"));
}

#[tokio::test]
async fn switched_off_it_costs_and_starts_nothing() {
    let mut lab = Lab::trusted("", &[("add", Reach::Act)]).await;
    lab.config.local.features.remove("mcp");
    let script = [Script::call("1", "t_add", json!({ "a": 2, "b": 3 })), Script::text("No.")];
    let with = lab.turn(Edition::bare("lab", "1").part(Mcp::new()), Script::new(script)).await;
    assert_eq!(with.0.report.calls[0].state, "rejected");
    assert_eq!(lab.log(), "");
    let without = lab.turn(Edition::bare("lab", "1"), Script::new([Script::text("No.")])).await;
    assert_eq!(with.1.requests()[0].bytes(), without.1.requests()[0].bytes());
}
