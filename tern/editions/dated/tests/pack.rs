//! Agent packs: inspecting is passive, access is granted only explicitly,
//! the owner's removals survive updates, executables are never installed,
//! and an edition without the pack's strategy refuses instead of falling back.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use tern::config::Config;
use tern::{Builder, packs};
use tern_model::Provider;
use tern_model::offline::Reader;

fn pack_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../packs/rehearsal-keeper")
}

fn build(home: &Path, dated: bool) -> tern::Assistant {
    // Reload what is saved in this home, as a restart would.
    let b = if home.join("config.toml").exists() {
        Builder::new(home).unwrap()
    } else {
        Builder::with_config(home, Config::default())
    };
    let b = b.provider(Arc::new(Reader::default()) as Arc<dyn Provider>);
    let b = if dated { tern_dated::customize(b) } else { b };
    b.build().unwrap()
}

#[test]
fn inspect_is_passive_and_apply_grants_only_what_is_passed() {
    let home = tempfile::tempdir().unwrap();
    let a = build(home.path(), true);
    let p = packs::load(&pack_dir()).unwrap();
    let before = std::fs::read_to_string(home.path().join("config.toml")).ok();
    let rv = packs::review(&a, &pack_dir(), &p);
    assert!(rv.missing.is_empty(), "{:?}", rv.missing);
    assert!(
        rv.changes
            .iter()
            .any(|c| c.contains("context strategy: standard -> dated"))
    );
    assert_eq!(rv.requested, vec!["messaging".to_string()]);
    assert_eq!(
        rv.executables,
        vec!["skills/venue-check/sync.sh".to_string()]
    );
    assert_eq!(
        std::fs::read_to_string(home.path().join("config.toml")).ok(),
        before,
        "inspecting changed config"
    );

    // Applying without --grant leaves messaging off.
    let cfg = packs::apply(&a, &pack_dir(), &p, &[]).unwrap();
    assert_eq!(cfg.assistant.context, "dated");
    assert_eq!(cfg.assistant.name, "Wren");
    assert!(!cfg.features.messaging);
    assert!(cfg.features.skills.contains(&"venue-check".to_string()));
    assert!(home.path().join("skills/venue-check/SKILL.md").exists());
    assert!(
        !home.path().join("skills/venue-check/sync.sh").exists(),
        "executable was installed"
    );
    assert!(!home.path().join("PACK_SCRIPT_RAN").exists());
    // A grant the pack did not ask for is refused.
    assert!(packs::apply(&a, &pack_dir(), &p, &["code_mode".into()]).is_err());
    let cfg = packs::apply(&a, &pack_dir(), &p, &["messaging".into()]).unwrap();
    assert!(cfg.features.messaging);
}

#[test]
fn owner_removal_survives_reapplying_an_update() {
    let home = tempfile::tempdir().unwrap();
    let p = packs::load(&pack_dir()).unwrap();
    {
        let a = build(home.path(), true);
        packs::apply(&a, &pack_dir(), &p, &[]).unwrap();
    }
    let mut a = build(home.path(), true);
    assert!(a.cfg.features.skills.contains(&"venue-check".to_string()));
    packs::remove_skill(&mut a, "venue-check").unwrap();
    let a = build(home.path(), true);
    let rv = packs::review(&a, &pack_dir(), &p);
    assert_eq!(rv.skipped_by_owner, vec!["venue-check".to_string()]);
    let cfg = packs::apply(&a, &pack_dir(), &p, &[]).unwrap();
    assert!(
        !cfg.features.skills.contains(&"venue-check".to_string()),
        "update re-added a removed skill"
    );
}

#[test]
fn standard_edition_refuses_a_pack_needing_another_strategy() {
    let home = tempfile::tempdir().unwrap();
    let a = build(home.path(), false);
    let p = packs::load(&pack_dir()).unwrap();
    let rv = packs::review(&a, &pack_dir(), &p);
    assert!(
        rv.missing
            .iter()
            .any(|m| m.contains("\"dated\" is not in this edition")),
        "{:?}",
        rv.missing
    );
    assert!(
        rv.missing
            .iter()
            .any(|m| m.contains("requires executable tern-dated")),
        "{:?}",
        rv.missing
    );
    assert!(packs::apply(&a, &pack_dir(), &p, &[]).is_err());
    assert_eq!(a.cfg.assistant.context, "standard");
}
