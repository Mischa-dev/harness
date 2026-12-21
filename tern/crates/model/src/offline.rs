//! Deterministic offline routes. No account, no network, same answer every time.
//!
//! * [`Scripted`] replays a fixed list of outcomes. For tests.
//! * [`Reader`] is a tiny rule-following "model" for demos and offline use. It
//!   does not understand language. It reads the evidence the caller put in the
//!   request and repeats the first relevant line, so whatever it answers is a
//!   direct view of what the context selection supplied.

use crate::*;
use std::collections::VecDeque;
use std::time::Duration;

/// A pacing hook so streamed text arrives over time without tying this crate to a runtime.
pub type Pacer = Arc<dyn Fn(Duration) -> BoxFuture<'static, ()> + Send + Sync>;

/// Replays canned outcomes in order; text is streamed word by word.
pub struct Scripted {
    queue: Mutex<VecDeque<Outcome>>,
    seen: Mutex<Vec<Request>>,
}

impl Scripted {
    pub fn new(outcomes: impl IntoIterator<Item = Outcome>) -> Self {
        Scripted {
            queue: Mutex::new(outcomes.into_iter().collect()),
            seen: Mutex::new(vec![]),
        }
    }
    pub fn text(t: &str) -> Outcome {
        Outcome {
            finish: Finish::Stop,
            text: t.into(),
            usage: None,
            continuation: None,
        }
    }
    pub fn call(id: &str, name: &str, args: Value) -> Outcome {
        Outcome {
            finish: Finish::ToolCalls {
                calls: vec![ToolCall {
                    id: id.into(),
                    name: name.into(),
                    arguments: args,
                }],
            },
            text: String::new(),
            usage: None,
            continuation: None,
        }
    }
    /// Every request this provider received, in order.
    pub fn requests(&self) -> Vec<Request> {
        self.seen.lock().unwrap().clone()
    }
}

impl Provider for Scripted {
    fn destination(&self) -> Destination {
        Destination {
            provider: "scripted".into(),
            endpoint: "local".into(),
            model: "scripted".into(),
            local: true,
            hosted_tools: vec![],
            retention: "Nothing leaves this process.".into(),
        }
    }
    fn stream<'a>(
        &'a self,
        req: &'a Request,
        cancel: &'a Cancel,
        sink: &'a mut (dyn FnMut(Event) + Send),
    ) -> BoxFuture<'a, Outcome> {
        Box::pin(async move {
            self.seen.lock().unwrap().push(req.clone());
            let next = self.queue.lock().unwrap().pop_front();
            let Some(mut out) = next else {
                return Outcome::failed(ErrorKind::Other, "scripted provider exhausted");
            };
            let mut sent = String::new();
            for w in out.text.split_inclusive(' ') {
                if cancel.is_cancelled() {
                    out.finish = Finish::Cancelled;
                    out.text = sent;
                    return out;
                }
                sent.push_str(w);
                sink(Event::TextDelta { text: w.into() });
            }
            if let Finish::ToolCalls { calls } = &out.finish {
                for c in calls {
                    sink(Event::ToolCallStarted {
                        id: c.id.clone(),
                        name: c.name.clone(),
                    });
                }
            }
            out
        })
    }
}

/// The deterministic offline model. See the module docs for exactly what it does.
pub struct Reader {
    pacer: Option<(Pacer, Duration)>,
}

impl Default for Reader {
    fn default() -> Self {
        Self::new()
    }
}

const STOP: &[&str] = &[
    "a", "an", "the", "i", "am", "is", "are", "was", "were", "do", "does", "did", "my", "me", "to",
    "of", "in", "on", "at", "for", "and", "or", "what", "where", "when", "who", "how", "which",
    "you", "your", "it", "this", "that", "be", "we", "our", "about", "with", "tonight", "today",
    "going", "go", "have", "has", "any", "there", "can", "tell",
];

fn words(s: &str) -> Vec<String> {
    s.split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .map(|w| w.to_lowercase())
        .filter(|w| !STOP.contains(&w.as_str()))
        .collect()
}

impl Reader {
    pub fn new() -> Self {
        Reader { pacer: None }
    }
    /// Stream one word per `step` using the caller's timer.
    pub fn paced(pacer: Pacer, step: Duration) -> Self {
        Reader {
            pacer: Some((pacer, step)),
        }
    }

    /// The whole policy, as a pure function of the request.
    pub fn respond(req: &Request) -> Outcome {
        let done = |t: String| Outcome {
            finish: Finish::Stop,
            text: t,
            usage: None,
            continuation: None,
        };
        let Some(last) = req.messages.last() else {
            return done("(offline) Nothing to answer.".into());
        };
        // After tool results: report them plainly.
        let results: Vec<_> = last
            .parts
            .iter()
            .filter_map(|p| match p {
                Part::ToolResult {
                    content, is_error, ..
                } => Some((content.clone(), *is_error)),
                _ => None,
            })
            .collect();
        if !results.is_empty() {
            let mut t = String::new();
            for (c, err) in results {
                if !t.is_empty() {
                    t.push('\n');
                }
                t.push_str(if err {
                    "That did not work: "
                } else {
                    "Result: "
                });
                t.push_str(&c);
            }
            return done(t);
        }
        let q = last.text();
        let ql = q.trim().to_lowercase();
        // Explicit offline tool convention: `call <name> <json>`.
        if let Some(rest) = q.trim().strip_prefix("call ") {
            let (name, args) = rest.split_once(' ').unwrap_or((rest, "{}"));
            if req.tools.iter().any(|t| t.name == name) {
                return match serde_json::from_str::<Value>(args) {
                    Ok(a) => Outcome {
                        finish: Finish::ToolCalls {
                            calls: vec![ToolCall {
                                id: "offline-1".into(),
                                name: name.into(),
                                arguments: a,
                            }],
                        },
                        text: String::new(),
                        usage: None,
                        continuation: None,
                    },
                    Err(e) => done(format!("(offline) Those arguments are not JSON: {e}")),
                };
            }
            return done(format!("(offline) No tool named {name} is available here."));
        }
        if ["hi", "hello", "hey", "hi!", "hello!"].contains(&ql.as_str()) {
            return done("Hello.".into());
        }
        // Evidence lines are "- " bullets in the system text, in the caller's order.
        let evidence: Vec<&str> = req
            .system
            .as_deref()
            .unwrap_or("")
            .lines()
            .filter_map(|l| l.trim_start().strip_prefix("- "))
            .collect();
        let qw = words(&q);
        let is_question = ql.ends_with('?')
            || ["where", "when", "what", "who", "which", "how"]
                .iter()
                .any(|w| ql.starts_with(w));
        if is_question {
            // First line sharing a content word wins. A where/when question with
            // no content words ("where am I going tonight?") takes the first
            // line, which trusts the caller's ordering.
            let hit = evidence
                .iter()
                .find(|l| {
                    let lw = words(l);
                    qw.iter().any(|w| lw.contains(w))
                })
                .or(
                    if qw.is_empty() && (ql.starts_with("where") || ql.starts_with("when")) {
                        evidence.first()
                    } else {
                        None
                    },
                );
            return match hit {
                Some(l) => done(format!("From what I was given: {}", strip_ref(l))),
                None => done("I don't have anything about that.".into()),
            };
        }
        done(format!("(offline) Noted: {}", q.trim()))
    }
}

/// Drop a leading "[ref] " marker from an evidence line.
fn strip_ref(l: &str) -> &str {
    if l.starts_with('[')
        && let Some(i) = l.find("] ")
    {
        return &l[i + 2..];
    }
    l
}

impl Provider for Reader {
    fn destination(&self) -> Destination {
        Destination {
            provider: "offline".into(),
            endpoint: "local".into(),
            model: "reader".into(),
            local: true,
            hosted_tools: vec![],
            retention: "Nothing leaves this process.".into(),
        }
    }
    fn stream<'a>(
        &'a self,
        req: &'a Request,
        cancel: &'a Cancel,
        sink: &'a mut (dyn FnMut(Event) + Send),
    ) -> BoxFuture<'a, Outcome> {
        Box::pin(async move {
            let mut out = Reader::respond(req);
            let full = std::mem::take(&mut out.text);
            for w in full.split_inclusive(' ') {
                if let Some((p, step)) = &self.pacer {
                    // Wait for either the pacer or a cancel.
                    let tick = p(*step);
                    let c = cancel.cancelled();
                    race(tick, c).await;
                }
                if cancel.is_cancelled() {
                    out.finish = Finish::Cancelled;
                    return out;
                }
                out.text.push_str(w);
                sink(Event::TextDelta { text: w.into() });
            }
            if let Finish::ToolCalls { calls } = &out.finish {
                for c in calls {
                    sink(Event::ToolCallStarted {
                        id: c.id.clone(),
                        name: c.name.clone(),
                    });
                }
            }
            let est = (req.estimated_tokens() as u32, (out.text.len() / 4) as u32);
            out.usage = Some(Usage {
                input_tokens: Some(est.0),
                output_tokens: Some(est.1),
            });
            out
        })
    }
}

/// Resolve when either future resolves.
async fn race<A: Future<Output = ()>, B: Future<Output = ()>>(a: A, b: B) {
    let mut a = std::pin::pin!(a);
    let mut b = std::pin::pin!(b);
    std::future::poll_fn(|cx| {
        if a.as_mut().poll(cx).is_ready() || b.as_mut().poll(cx).is_ready() {
            Poll::Ready(())
        } else {
            Poll::Pending
        }
    })
    .await
}
