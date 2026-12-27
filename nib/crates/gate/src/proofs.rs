//! Kani harnesses over the functions the assistant runs.
//!
//! Bounds: every text is up to `LEN` arbitrary bytes. Sequences are up
//! to `STEPS` arbitrary events in arbitrary order. Clock values are any `i64`
//! and may go backwards. A restart is a round trip through the stored form
//! after every event. Assumption: events on one approval are applied one at a
//! time to the latest state. A SQLite test exercises that assumption.

use super::*;

const LEN: usize = 2;
const STEPS: usize = 4;

struct Texts([[u8; LEN]; 4], [usize; 4]);

impl Texts {
    fn any() -> Self {
        let bytes: [[u8; LEN]; 4] = kani::any();
        let lens: [usize; 4] = kani::any();
        let mut i = 0;
        while i < 4 {
            kani::assume(lens[i] <= LEN);
            i += 1;
        }
        Self(bytes, lens)
    }
    fn part(&self, i: usize) -> &[u8] {
        &self.0[i][..self.1[i]]
    }
    fn terms(&self) -> Terms<'_> {
        Terms { account: self.part(0), recipient: self.part(1), kind: self.part(2), content: self.part(3) }
    }
}

fn any_state() -> State {
    let grant = match kani::any::<u8>() % 3 {
        0 => GrantState::Open,
        1 => GrantState::Spent,
        _ => GrantState::Revoked,
    };
    State { stopped: kani::any(), grant }
}

/// Over any ordering of attempts, stops, revocations and restarts:
/// at most one acceptance, none after a stop or revocation that came first,
/// none once expired, and none for terms that differ from the approval.
#[kani::proof]
#[kani::unwind(6)]
fn one_approval_is_accepted_at_most_once() {
    let (approved, other) = (Texts::any(), Texts::any());
    let grant = Grant { terms: approved.terms(), expires_at: kani::any() };
    let mut state = State { stopped: false, grant: GrantState::Open };
    let (mut accepted, mut withdrawn) = (0, false);
    let mut i = 0;
    while i < STEPS {
        let event = match kani::any::<u8>() % 4 {
            0 => Event::Stop,
            1 => Event::Revoke,
            2 => Event::Attempt { terms: approved.terms(), now: kani::any() },
            _ => Event::Attempt { terms: other.terms(), now: kani::any() },
        };
        let (next, verdict) = decide(&grant, state, event);
        if verdict == Verdict::Accept {
            accepted += 1;
            assert!(!withdrawn);
            match event {
                Event::Attempt { terms, now } => {
                    assert!(now < grant.expires_at);
                    assert!(terms == grant.terms);
                }
                _ => panic!("only an attempt can be accepted"),
            }
        }
        if !matches!(event, Event::Attempt { .. }) {
            withdrawn = true;
        }
        // The process may restart here. Only the stored row survives.
        let (stopped, code) = next.to_row();
        state = State::from_row(stopped, code);
        assert!(state == next);
        i += 1;
    }
    assert!(accepted <= 1);
    kani::cover!(accepted == 1, "some ordering accepts");
    kani::cover!(accepted == 0 && withdrawn, "some ordering is withdrawn first");
}

/// Refusing everything would satisfy the property above. This one says a
/// valid, uncontested request goes ahead.
#[kani::proof]
#[kani::unwind(6)]
fn a_valid_uncontested_request_proceeds() {
    let texts = Texts::any();
    let grant = Grant { terms: texts.terms(), expires_at: kani::any() };
    let now: i64 = kani::any();
    kani::assume(now < grant.expires_at);
    let fresh = State { stopped: false, grant: GrantState::Open };
    let (after, verdict) = decide(&grant, fresh, Event::Attempt { terms: texts.terms(), now });
    assert!(verdict == Verdict::Accept);
    assert!(after.grant == GrantState::Spent);
}

/// A refusal never changes the state, whatever the state was.
#[kani::proof]
#[kani::unwind(6)]
fn a_refusal_changes_nothing() {
    let (a, b) = (Texts::any(), Texts::any());
    let grant = Grant { terms: a.terms(), expires_at: kani::any() };
    let state = any_state();
    let (after, verdict) = decide(&grant, state, Event::Attempt { terms: b.terms(), now: kani::any() });
    if verdict != Verdict::Accept {
        assert!(after == state);
    }
}

/// No row in the database can load as an open approval except the one code
/// that means open.
#[kani::proof]
fn unknown_rows_are_never_open() {
    let (stopped, code): (i64, i64) = (kani::any(), kani::any());
    let state = State::from_row(stopped, code);
    assert!((state.grant == GrantState::Open) == (code == 0));
    assert!(state.stopped == (stopped != 0));
}

/// Reservations never exceed the limit, for all values, and fit when they can.
#[kani::proof]
fn reservations_stay_within_the_limit() {
    let (limit, spent, reserved, ask): (u64, u64, u64, u64) = kani::any();
    match reserve(limit, spent, reserved, ask) {
        Some(total) => {
            assert!(total as u128 == reserved as u128 + ask as u128);
            assert!(spent as u128 + total as u128 <= limit as u128);
        }
        None => assert!(spent as u128 + reserved as u128 + ask as u128 > limit as u128),
    }
}

fn any_access() -> Access {
    let direct = match kani::any::<u8>() % 3 {
        0 => Permit::Off,
        1 => Permit::Ask,
        _ => Permit::On,
    };
    Access { direct, script: kani::any() }
}

/// Scripts never act or exceed the direct grant, a stopped run calls nothing,
/// and `widened` misses no newly allowed call.
#[kani::proof]
#[kani::unwind(5)]
fn tool_access_is_contained() {
    let (old, new) = (any_access(), any_access());
    let (acts, stopped): (bool, bool) = (kani::any(), kani::any());
    assert!(may_call(old, Via::Script, true, stopped) == Permit::Off);
    assert!(may_call(old, Via::Script, acts, stopped) <= may_call(old, Via::Direct, acts, stopped));
    let via = if kani::any() { Via::Direct } else { Via::Script };
    assert!(may_call(old, via, acts, true) == Permit::Off);
    if widened(old, new).is_none() {
        assert!(may_call(new, via, acts, stopped) <= may_call(old, via, acts, stopped));
    }
}
