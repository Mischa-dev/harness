//! What has been established about the running configuration, and how.

use std::sync::Arc;

use nib_turn::Effect;
use serde::Deserialize;
use sha2::{Digest, Sha256};

use crate::{assistant::Assistant, config::Config};

#[derive(Deserialize)]
struct Record {
    source_sha256: String,
    tool: String,
    text_bytes: u64,
    events: u64,
    verified: Vec<String>,
}

/// The record, if it is about exactly the source this program was built from.
fn matching(source: &[&str], record: &str) -> Option<Record> {
    let record: Record = serde_json::from_str(record).ok()?;
    let mut hash = Sha256::new();
    source.iter().for_each(|s| hash.update(s));
    let hash: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
    (hash == record.source_sha256).then_some(record)
}

pub fn describe(assistant: &Arc<Assistant>, config: &Config) -> String {
    let mut out = String::new();
    match matching(&nib_gate::SOURCE, nib_gate::EVIDENCE) {
        Some(r) => {
            let has = |name: &str| if r.verified.iter().any(|v| v == name) { "proved " } else { "UNPROVED" };
            out += &format!(
                "Checked by {} on the source of the decision code in this program:\n\
                 {}  One approval is accepted at most once, never after a stop, withdrawal or expiry that came first, \
                 and only for the exact recipient, account and text shown to you. Checked for every order of up to {} \
                 events, with texts up to {} bytes.\n\
                 {}  A valid approval that nothing interferes with does go through.\n\
                 {}  A damaged approval record never counts as an open approval.\n\
                 {}  Spending reservations cannot pass the daily limit. For all values.\n\
                 {}  A program in Code Mode cannot act on the world or call more than you granted.\n",
                r.tool,
                has("one_approval_is_accepted_at_most_once"),
                r.events,
                r.text_bytes,
                has("a_valid_uncontested_request_proceeds"),
                has("unknown_rows_are_never_open"),
                has("reservations_stay_within_the_limit"),
                has("tool_access_is_contained"),
            );
        }
        None => {
            out += "UNPROVED  The decision code in this program is not the code that was checked. It may be fine, but no \
                    proof covers it. Run scripts/prove.sh.\n";
        }
    }
    out += "\nTested, not proved: that the database applies those decisions one at a time, that a crash leaves an \
            uncertain message uncertain and does not send it twice, and that a stop reaches a running tool.\n\
            Assumed: SQLite, the operating system, the clock, the disk, and the services messages are sent to.\n\
            Not established: that the model tells the truth, or that it understood you.\n";

    let mut gaps = vec![];
    let space = assistant.store.space("me").unwrap_or(1);
    for (part, spec, effect) in assistant.tool_list(config, space).unwrap_or_default() {
        if effect == Effect::Act {
            gaps.push(format!(
                "{} (from {part}) acts outside nib by itself. nib controls whether it is called, not what it does or whether it does it once.",
                spec.name
            ));
        }
    }
    let known = crate::parts::standard();
    for part in assistant.edition.parts.iter().filter(|p| config.feature(p.name())) {
        if !known.iter().any(|k| k.name() == part.name()) {
            gaps.push(format!("{} is not part of the official edition. It runs with your full permissions, and nothing above covers what it does.", part.name()));
        }
    }
    if gaps.is_empty() {
        out += "\nYour configuration adds nothing outside those limits.";
    } else {
        out += "\nIn your configuration this is not covered:";
        gaps.iter().for_each(|g| out += &format!("\n  - {g}"));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_shipped_record_is_about_the_shipped_source() {
        assert!(matching(&nib_gate::SOURCE, nib_gate::EVIDENCE).is_some(), "run scripts/prove.sh");
    }

    #[test]
    fn a_record_for_other_source_proves_nothing() {
        let changed = nib_gate::SOURCE[0].replace("now >= grant.expires_at", "now > grant.expires_at");
        assert!(matching(&[&changed, nib_gate::SOURCE[1]], nib_gate::EVIDENCE).is_none());
    }
}
