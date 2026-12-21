//! Decisions that authorize consequential work.
//!
//! These are the functions the running assistant calls. They do no I/O and
//! hold no state. The caller loads the state, decides, and writes the new
//! state back **inside one database transaction**. The proofs in `proofs.rs`
//! cover these functions. Whether transactions really serialize is a separate
//! claim with its own tests in the `nib` crate.
#![no_std]

#[cfg(kani)]
mod proofs;

/// The source these decisions were built from, and the record of what was
/// proved about it. A record for other source proves nothing here.
pub const SOURCE: [&str; 2] = [include_str!("lib.rs"), include_str!("proofs.rs")];
pub const EVIDENCE: &str = include_str!("../evidence.json");

/// The exact action an approval covers. Changing any part changes the action.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Terms<'a> {
    /// Which of the owner's accounts it acts as.
    pub account: &'a [u8],
    pub recipient: &'a [u8],
    /// What kind of action it is.
    pub kind: &'a [u8],
    pub content: &'a [u8],
}

/// A one-use approval. Everything except its state is fixed when it is given.
#[derive(Clone, Copy, Debug)]
pub struct Grant<'a> {
    pub terms: Terms<'a>,
    /// The first instant at which it no longer counts.
    pub expires_at: i64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GrantState {
    Open,
    Spent,
    Revoked,
}

/// The mutable part. Stored in the database and loaded for each decision.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct State {
    /// The owner stopped the run this action belongs to.
    pub stopped: bool,
    pub grant: GrantState,
}

#[derive(Clone, Copy, Debug)]
pub enum Event<'a> {
    /// Someone is about to perform the action, now.
    Attempt {
        terms: Terms<'a>,
        now: i64,
    },
    Stop,
    Revoke,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Verdict {
    /// Perform it, once, after the new state is durable.
    Accept,
    Refuse(Refusal),
    /// A stop or revocation was recorded.
    Noted,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    Stopped,
    Spent,
    Revoked,
    Expired,
    /// The action is not the one that was approved.
    Changed,
}

/// Decide one event against one approval.
pub fn decide(grant: &Grant<'_>, state: State, event: Event<'_>) -> (State, Verdict) {
    match event {
        Event::Stop => (State { stopped: true, ..state }, Verdict::Noted),
        Event::Revoke => {
            let grant = if state.grant == GrantState::Open { GrantState::Revoked } else { state.grant };
            (State { grant, ..state }, Verdict::Noted)
        }
        Event::Attempt { terms, now } => {
            let refusal = if state.stopped {
                Refusal::Stopped
            } else if state.grant == GrantState::Spent {
                Refusal::Spent
            } else if state.grant == GrantState::Revoked {
                Refusal::Revoked
            } else if now >= grant.expires_at {
                Refusal::Expired
            } else if terms != grant.terms {
                Refusal::Changed
            } else {
                return (State { grant: GrantState::Spent, ..state }, Verdict::Accept);
            };
            (state, Verdict::Refuse(refusal))
        }
    }
}

impl State {
    /// The stored form. Unknown codes load as the most restrictive state.
    pub fn to_row(self) -> (i64, i64) {
        let grant = match self.grant {
            GrantState::Open => 0,
            GrantState::Spent => 1,
            GrantState::Revoked => 2,
        };
        (i64::from(self.stopped), grant)
    }
    pub fn from_row(stopped: i64, grant: i64) -> Self {
        let grant = match grant {
            0 => GrantState::Open,
            2 => GrantState::Revoked,
            _ => GrantState::Spent,
        };
        Self { stopped: stopped != 0, grant }
    }
}

/// Reserve part of a shared allowance before spending it. Returns the new
/// reserved total, or `None` if it does not fit. All values share one unit.
pub fn reserve(limit: u64, spent: u64, reserved: u64, ask: u64) -> Option<u64> {
    let reserved = reserved.checked_add(ask)?;
    if spent.checked_add(reserved)? <= limit { Some(reserved) } else { None }
}

/// What the owner allows for one tool.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Access {
    pub direct: Permit,
    /// Calls from a generated script are a separate grant.
    pub script: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Permit {
    Off,
    /// Ask the owner about each call.
    Ask,
    On,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Via {
    Direct,
    Script,
}

/// Whether one call may proceed, needs the owner, or is refused.
/// `acts` means the tool reaches outside the assistant or cannot be undone.
pub fn may_call(access: Access, via: Via, acts: bool, stopped: bool) -> Permit {
    if stopped {
        return Permit::Off;
    }
    match via {
        Via::Direct => access.direct,
        // A script cannot act on the world and cannot ask the owner anything.
        Via::Script if access.script && access.direct == Permit::On && !acts => Permit::On,
        Via::Script => Permit::Off,
    }
}

/// The first way in which `new` allows something `old` did not, if any.
/// Checks every combination `may_call` can distinguish.
pub fn widened(old: Access, new: Access) -> Option<(Via, bool)> {
    let mut i = 0;
    while i < 4 {
        let via = if i & 1 == 0 { Via::Direct } else { Via::Script };
        let acts = i & 2 != 0;
        if may_call(new, via, acts, false) > may_call(old, via, acts, false) {
            return Some((via, acts));
        }
        i += 1;
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    const TERMS: Terms<'_> = Terms { account: b"me", recipient: b"ana", kind: b"message", content: b"hi" };
    const GRANT: Grant<'_> = Grant { terms: TERMS, expires_at: 100 };
    const FRESH: State = State { stopped: false, grant: GrantState::Open };

    fn attempt(state: State, terms: Terms<'_>, now: i64) -> (State, Verdict) {
        decide(&GRANT, state, Event::Attempt { terms, now })
    }

    #[test]
    fn an_uncontested_attempt_is_accepted_once() {
        let (state, verdict) = attempt(FRESH, TERMS, 99);
        assert_eq!(verdict, Verdict::Accept);
        assert_eq!(attempt(state, TERMS, 99).1, Verdict::Refuse(Refusal::Spent));
    }

    #[test]
    fn stop_expiry_and_changes_refuse() {
        let (stopped, _) = decide(&GRANT, FRESH, Event::Stop);
        assert_eq!(attempt(stopped, TERMS, 1).1, Verdict::Refuse(Refusal::Stopped));
        assert_eq!(attempt(FRESH, TERMS, 100).1, Verdict::Refuse(Refusal::Expired));
        let other = Terms { recipient: b"bo", ..TERMS };
        assert_eq!(attempt(FRESH, other, 1).1, Verdict::Refuse(Refusal::Changed));
    }

    #[test]
    fn scripts_never_act() {
        let all = Access { direct: Permit::On, script: true };
        assert_eq!(may_call(all, Via::Script, true, false), Permit::Off);
        assert_eq!(may_call(all, Via::Script, false, false), Permit::On);
        assert!(widened(Access { direct: Permit::On, script: false }, all).is_some());
    }
}
