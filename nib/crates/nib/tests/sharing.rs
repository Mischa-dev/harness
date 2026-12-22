//! Agents and skills that come from someone else.

mod common;
use std::{path::Path, sync::Arc};

use common::{World, chat, say};
use nib::{
    Edition,
    config::Config,
    pack,
    parts::{catalog, find_skills, suggestion},
};
use nib_model::Script;

fn write(path: &Path, text: &str) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, text).unwrap();
}

fn skill(folder: &Path, name: &str, about: &str) {
    write(
        &folder.join(name).join("SKILL.md"),
        &format!("---\nname: {name}\ndescription: {about}\n---\nDo the thing.\n"),
    );
}

fn agent(folder: &Path, version: &str, wants: &str, instructions: &str) {
    let text = format!(
        "name = \"Quill\"\nversion = \"{version}\"\ninstructions = \"{instructions}\"\nwants = [{wants}]\nskills = [\"proofread\"]\n"
    );
    write(&folder.join("agent.toml"), &text);
    skill(&folder.join("skills"), "proofread", "Check a text for mistakes");
}

fn load(world: &World) -> Config {
    Config::load(world.path()).unwrap()
}

/// What the owner removed stays removed when the author sends an update.
#[tokio::test]
async fn an_update_cannot_bring_back_what_was_removed() {
    let world = World::at("2031-04-01T12:00");
    let shared = tempfile::tempdir().unwrap();
    let edition = Edition::standard();
    agent(shared.path(), "1", "\"messages\", \"code\"", "Be terse.");
    let mut config = load(&world);
    // Looking changes nothing.
    pack::show(&edition, &config, &pack::open(shared.path()).unwrap());
    assert_eq!(load(&world).agent.name, "nib");
    pack::activate(&edition, &mut config, &pack::open(shared.path()).unwrap(), true).unwrap();
    assert!(config.feature("messages") && config.skill("proofread") && config.instructions() == "Be terse.");

    config.local.features.insert("messages".into(), false);
    config.local.skills.insert("proofread".into(), false);
    config.save_local().unwrap();
    agent(shared.path(), "2", "\"messages\", \"telegram\"", "Be terser.");
    pack::activate(&edition, &mut config, &pack::open(shared.path()).unwrap(), true).unwrap();
    let now = load(&world);
    assert_eq!((now.agent.version.as_str(), now.instructions()), ("2", "Be terser."));
    assert!(!now.feature("messages") && !now.skill("proofread"), "an update switched something back on");

    pack::undo(&mut config).unwrap();
    assert_eq!(load(&world).agent.version, "1");
    assert!(!load(&world).feature("messages"));
}

#[tokio::test]
async fn a_pack_asks_and_cannot_grant() {
    let world = World::at("2031-04-01T12:00");
    let shared = tempfile::tempdir().unwrap();
    let edition = Edition::standard();
    let refuse = |text: &str| {
        write(&shared.path().join("agent.toml"), text);
        let mut config = load(&world);
        let done = pack::open(shared.path()).and_then(|p| pack::activate(&edition, &mut config, &p, true).map(drop));
        assert!(done.is_err(), "accepted: {text}");
        assert_eq!(load(&world).agent.name, "nib", "{text}");
    };
    refuse("name = \"x\"\n[tools.send]\ndirect = \"on\"");
    refuse("name = \"x\"\n[model]\nprotocol = \"offline\"");
    refuse("name = \"x\"\ncontext = \"mystery\"");
    refuse("name = \"x\"\nneeds = [\"edition:other\"]");
    refuse("name = \"x\"\nskills = [\"../../etc\"]");
}

#[cfg(unix)]
#[test]
fn files_that_reach_outside_or_could_run_are_noticed() {
    let shared = tempfile::tempdir().unwrap();
    agent(shared.path(), "1", "", "Hi.");
    write(&shared.path().join("skills/proofread/scripts/run.sh"), "echo hi");
    assert_eq!(pack::open(shared.path()).unwrap().executables, ["skills/proofread/scripts/run.sh"]);
    std::os::unix::fs::symlink("/etc/passwd", shared.path().join("skills/proofread/notes.md")).unwrap();
    assert!(pack::open(shared.path()).is_err());
}

/// What is shared carries nothing personal.
#[tokio::test]
async fn an_exported_agent_leaves_the_owner_behind() {
    let world = World::at("2031-04-01T12:00");
    let nib = world.offline();
    say(&nib, &chat(&nib), "Remember that the spare key is under the blue pot").await;
    world.configure(|c| {
        c.local.instructions = Some("Be kind.".into());
        c.local
            .contacts
            .insert("ana".into(), nib::config::Contact { via: "mail".into(), address: "ana@example.com".into() });
    });
    nib::config::set_secret(world.path(), "SOME_KEY", "s3cr3t").unwrap();
    skill(&world.path().join("skills"), "proofread", "Check a text");
    world.configure(|c| {
        c.local.skills.insert("proofread".into(), true);
    });
    let out = tempfile::tempdir().unwrap();
    let to = out.path().join("mine");
    pack::export(&load(&world), &Edition::standard(), &to).unwrap();
    let mut all = String::new();
    for path in ["agent.toml", "skills/proofread/SKILL.md"] {
        all += &std::fs::read_to_string(to.join(path)).unwrap();
    }
    assert_eq!(std::fs::read_dir(&to).unwrap().count(), 2);
    assert!(all.contains("Be kind."));
    for private in ["blue pot", "ana@example.com", "s3cr3t", "New_York", "offline"] {
        assert!(!all.contains(private), "{private} was exported");
    }
}

/// In a catalog, installed, on and described in requests are four facts.
#[tokio::test]
async fn a_thousand_skills_cost_nothing_until_one_is_on() {
    let world = World::at("2031-04-01T12:00");
    let size = || async {
        let script = Arc::new(Script::new([Script::text("hi")]));
        let nib = world.scripted(&script);
        say(&nib, &chat(&nib), "hello").await;
        script.requests()[0].bytes()
    };
    let before = size().await;
    let shelf = tempfile::tempdir().unwrap();
    for i in 0..1000 {
        skill(shelf.path(), &format!("skill-{i}"), "Repair a wooden chair or table");
    }
    skill(shelf.path(), "plan-travel", "Plan a train journey with changes and tickets");
    world.configure(|c| c.local.catalogs.push(shelf.path().into()));
    assert_eq!(catalog(&load(&world)).len(), 1001);
    assert_eq!(size().await, before);

    let question = "Can you plan a train journey to Lisbon?";
    assert_eq!(suggestion(&load(&world), question).unwrap().name, "plan-travel");
    assert!(suggestion(&load(&world), "hello there, how are you?").is_none());
    // No, for good.
    world.configure(|c| c.local.dismissed.push("plan-travel".into()));
    assert!(suggestion(&load(&world), question).is_none());

    pack::install_skill(world.path(), &shelf.path().join("skill-1")).unwrap();
    assert_eq!(find_skills(world.path()).len(), 1);
    assert_eq!(size().await, before, "installed is not on");
    world.configure(|c| {
        c.local.skills.insert("skill-1".into(), true);
    });
    assert!(size().await > before);
    world.configure(|c| {
        c.local.skills.insert("skill-1".into(), false);
    });
    assert_eq!(size().await, before);
}
