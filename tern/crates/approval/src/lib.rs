//! One-use approvals racing Stop.
//!
//! [`decide`] is the production decision. It is a pure function so that the
//! same code is (a) called inside the SQLite transaction that serializes real
//! contenders (`tern::store::Store::contend_grant`) and (b) checked with Kani
//! over every ordering of up to four events (see `proofs` at the bottom).

/// What a grant authorizes: exactly one action, to one recipient, with one payload.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Binding {
    /// Hash of the operation name.
    pub action: u64,
    /// Hash of the destination (chat id, address).
    pub recipient: u64,
    /// Hash of the exact content.
    pub payload: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GrantStatus {
    Open,
    Consumed,
    /// Stop won before any acceptance; the grant can never be used.
    Stopped,
    Revoked,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Grant {
    pub status: GrantStatus,
    pub binding: Binding,
    /// Unix seconds; acceptance at or after this instant is refused.
    pub expires_at: i64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Contender {
    /// Someone tries to perform `binding` at time `now`.
    Accept { binding: Binding, now: i64 },
    /// The user pressed Stop on the run that owns the grant.
    Stop,
    /// The owner withdrew the grant.
    Revoke,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    AlreadyUsed,
    Stopped,
    Revoked,
    Expired,
    Mismatch,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Decision {
    Allow,
    Refuse(Refusal),
    /// A Stop or Revoke that was recorded (no action is performed).
    Recorded,
}

/// The production decision. Returns the grant's next state and the verdict.
pub fn decide(g: Grant, c: Contender) -> (Grant, Decision) {
    match c {
        Contender::Stop => match g.status {
            // Stop wins only if it arrives first. Accepted work stays accepted.
            GrantStatus::Open => (
                Grant {
                    status: GrantStatus::Stopped,
                    ..g
                },
                Decision::Recorded,
            ),
            _ => (g, Decision::Recorded),
        },
        Contender::Revoke => match g.status {
            GrantStatus::Open => (
                Grant {
                    status: GrantStatus::Revoked,
                    ..g
                },
                Decision::Recorded,
            ),
            _ => (g, Decision::Recorded),
        },
        Contender::Accept { binding, now } => match g.status {
            GrantStatus::Consumed => (g, Decision::Refuse(Refusal::AlreadyUsed)),
            GrantStatus::Stopped => (g, Decision::Refuse(Refusal::Stopped)),
            GrantStatus::Revoked => (g, Decision::Refuse(Refusal::Revoked)),
            GrantStatus::Open if now >= g.expires_at => (g, Decision::Refuse(Refusal::Expired)),
            GrantStatus::Open if binding != g.binding => (g, Decision::Refuse(Refusal::Mismatch)),
            GrantStatus::Open => (
                Grant {
                    status: GrantStatus::Consumed,
                    ..g
                },
                Decision::Allow,
            ),
        },
    }
}

/// A deliberately broken variant (checks expiry and binding but forgets that a
/// grant is one-use). Kept so the proof harness can show it catches this bug.
#[cfg(any(kani, test))]
pub fn decide_broken(g: Grant, c: Contender) -> (Grant, Decision) {
    match (g.status, c) {
        (GrantStatus::Consumed, Contender::Accept { binding, now })
            if binding == g.binding && now < g.expires_at =>
        {
            (g, Decision::Allow)
        }
        _ => decide(g, c),
    }
}

/// Stable 64-bit FNV-1a hash for bindings (not a security boundary: the full
/// values are also stored and compared by the host).
pub fn h(s: &str) -> u64 {
    let mut x: u64 = 0xcbf29ce484222325;
    for b in s.as_bytes() {
        x ^= *b as u64;
        x = x.wrapping_mul(0x100000001b3);
    }
    x
}

#[cfg(test)]
mod tests {
    use super::*;

    fn g() -> Grant {
        Grant {
            status: GrantStatus::Open,
            binding: Binding {
                action: 1,
                recipient: 2,
                payload: 3,
            },
            expires_at: 100,
        }
    }
    fn ok(now: i64) -> Contender {
        Contender::Accept {
            binding: g().binding,
            now,
        }
    }

    #[test]
    fn uncontested_acceptance_proceeds_once() {
        let (g1, d) = decide(g(), ok(5));
        assert_eq!(d, Decision::Allow);
        assert_eq!(decide(g1, ok(6)).1, Decision::Refuse(Refusal::AlreadyUsed));
    }

    #[test]
    fn stop_first_means_zero() {
        let (g1, _) = decide(g(), Contender::Stop);
        assert_eq!(decide(g1, ok(5)).1, Decision::Refuse(Refusal::Stopped));
    }

    #[test]
    fn accept_first_survives_stop() {
        let (g1, d) = decide(g(), ok(5));
        assert_eq!(d, Decision::Allow);
        let (g2, _) = decide(g1, Contender::Stop);
        assert_eq!(g2.status, GrantStatus::Consumed);
    }

    #[test]
    fn changed_recipient_and_expiry_refused() {
        let mut b = g().binding;
        b.recipient = 9;
        assert_eq!(
            decide(g(), Contender::Accept { binding: b, now: 5 }).1,
            Decision::Refuse(Refusal::Mismatch)
        );
        assert_eq!(decide(g(), ok(100)).1, Decision::Refuse(Refusal::Expired));
    }

    #[test]
    fn the_broken_variant_double_spends() {
        let (g1, _) = decide_broken(g(), ok(5));
        assert_eq!(decide_broken(g1, ok(6)).1, Decision::Allow);
    }
}

/// Kani proofs. Run with `cargo kani -p tern-approval --harness <name>` (see PROOFS.md).
#[cfg(kani)]
mod proofs {
    use super::*;

    fn any_binding() -> Binding {
        Binding {
            action: kani::any::<u8>() as u64,
            recipient: kani::any::<u8>() as u64,
            payload: kani::any::<u8>() as u64,
        }
    }

    fn any_contender() -> Contender {
        match kani::any::<u8>() % 3 {
            0 => Contender::Accept {
                binding: any_binding(),
                now: kani::any::<i8>() as i64,
            },
            1 => Contender::Stop,
            _ => Contender::Revoke,
        }
    }

    /// For every sequence of up to 4 contenders against a fresh open grant:
    /// at most one Allow; any Allow matched the binding before expiry; if Stop
    /// came before every acceptance attempt that could succeed, zero Allows;
    /// once Allowed, the grant stays consumed.
    fn check(decide_fn: fn(Grant, Contender) -> (Grant, Decision)) {
        let bound = any_binding();
        let expires_at = kani::any::<i8>() as i64;
        let mut g = Grant {
            status: GrantStatus::Open,
            binding: bound,
            expires_at,
        };
        let mut allows = 0u8;
        let mut stopped_before_allow = false;
        let n: u8 = kani::any();
        kani::assume(n <= 4);
        let mut i = 0;
        while i < n {
            let c = any_contender();
            let (g2, d) = decide_fn(g, c);
            if d == Decision::Allow {
                allows += 1;
                assert!(
                    !stopped_before_allow,
                    "an acceptance after Stop was allowed"
                );
                if let Contender::Accept { binding, now } = c {
                    assert!(binding == bound && now < expires_at);
                } else {
                    panic!("only an Accept can be allowed");
                }
            }
            if c == Contender::Stop && allows == 0 {
                stopped_before_allow = true;
            }
            if allows > 0 {
                assert!(g2.status == GrantStatus::Consumed);
            }
            g = g2;
            i += 1;
        }
        assert!(allows <= 1, "a one-use grant was used twice");
    }

    #[kani::proof]
    #[kani::unwind(6)]
    fn one_use_grant_vs_stop() {
        check(decide);
    }

    /// Liveness for the uncontested case: a valid acceptance is allowed.
    #[kani::proof]
    fn valid_uncontested_acceptance_proceeds() {
        let bound = any_binding();
        let expires_at = kani::any::<i8>() as i64;
        let now = kani::any::<i8>() as i64;
        kani::assume(now < expires_at);
        let g = Grant {
            status: GrantStatus::Open,
            binding: bound,
            expires_at,
        };
        let (_, d) = decide(
            g,
            Contender::Accept {
                binding: bound,
                now,
            },
        );
        assert!(d == Decision::Allow);
    }

    /// Expected to FAIL: shows the harness catches a double spend.
    #[kani::proof]
    #[kani::unwind(6)]
    fn broken_variant_is_caught() {
        check(decide_broken);
    }
}
