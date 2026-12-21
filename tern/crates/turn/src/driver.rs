//! The loop. [`Standard`] asks the model, runs each complete proposed call
//! through the host, feeds results back, and continues or finishes within a
//! round limit. A replacement [`Driver`] may plan differently, never call the
//! model, or skip reasoning entirely. Either way the [`Host`] keeps
//! authorization, cancellation, streaming and spending.

use crate::context::ContextPlan;
use serde::{Deserialize, Serialize};
use tern_model::{BoxFuture, Finish, Message, Outcome, Part, Request, Role, ToolCall, ToolSpec};

/// A completed call's result as seen by a driver.
#[derive(Clone, Debug, PartialEq)]
pub struct CallResult {
    pub content: String,
    pub is_error: bool,
}

/// Services the managed assistant supplies to any driver.
pub trait Host: Send {
    /// Send one request. The host streams it, enforces Stop and budgets.
    fn model(&mut self, req: Request) -> BoxFuture<'_, Outcome>;
    /// Authorize and run one complete call. The host decides; the driver cannot.
    fn call(&mut self, call: ToolCall) -> BoxFuture<'_, CallResult>;
    /// True once Stop has won. A driver must start no new work after this.
    fn stopped(&self) -> bool;
    /// Show a short status line to the user ("checking your notes").
    fn status(&mut self, _text: &str) {}
}

/// What a driver starts from.
#[derive(Clone, Debug)]
pub struct Start {
    pub plan: ContextPlan,
    pub tools: Vec<ToolSpec>,
    pub max_rounds: usize,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum Status {
    Finished,
    /// Stop won. Partial text, if any, is marked as interrupted.
    Stopped,
    /// Output was cut at the token limit.
    Truncated,
    /// The round limit ended the turn.
    LimitReached,
    Failed {
        reason: String,
    },
}

/// What a driver hands back: messages to append to history and a status.
#[derive(Clone, Debug)]
pub struct End {
    pub messages: Vec<Message>,
    pub status: Status,
    pub model_calls: usize,
    pub tool_calls: usize,
}

impl End {
    pub fn final_text(&self) -> String {
        self.messages
            .iter()
            .rev()
            .find(|m| m.role == Role::Assistant)
            .map(|m| m.text())
            .unwrap_or_default()
    }
}

pub trait Driver: Send + Sync {
    fn name(&self) -> &str;
    fn run<'a>(&'a self, start: Start, host: &'a mut dyn Host) -> BoxFuture<'a, End>;
}

/// The obvious loop.
#[derive(Clone, Copy, Debug, Default)]
pub struct Standard;

impl Driver for Standard {
    fn name(&self) -> &str {
        "standard"
    }
    fn run<'a>(&'a self, start: Start, host: &'a mut dyn Host) -> BoxFuture<'a, End> {
        Box::pin(async move {
            let mut new: Vec<Message> = vec![];
            let end = |new: Vec<Message>, status, m, t| End {
                messages: new,
                status,
                model_calls: m,
                tool_calls: t,
            };
            let (mut mc, mut tc) = (0, 0);
            for _round in 0..start.max_rounds.max(1) {
                if host.stopped() {
                    return end(new, Status::Stopped, mc, tc);
                }
                let mut messages = start.plan.messages.clone();
                messages.extend(new.iter().cloned());
                let req = Request {
                    system: Some(start.plan.system.clone()),
                    messages,
                    tools: start.tools.clone(),
                    ..Default::default()
                };
                mc += 1;
                let out = host.model(req).await;
                match out.finish {
                    Finish::Stop => {
                        new.push(Message::assistant(out.text));
                        return end(new, Status::Finished, mc, tc);
                    }
                    Finish::Length => {
                        new.push(Message::assistant(out.text));
                        return end(new, Status::Truncated, mc, tc);
                    }
                    Finish::Cancelled => {
                        if !out.text.is_empty() {
                            new.push(Message::assistant(format!("{} [interrupted]", out.text)));
                        }
                        return end(new, Status::Stopped, mc, tc);
                    }
                    Finish::Incomplete { detail } => {
                        if !out.text.is_empty() {
                            new.push(Message::assistant(format!("{} [interrupted]", out.text)));
                        }
                        return end(
                            new,
                            Status::Failed {
                                reason: format!("the response was cut off: {detail}"),
                            },
                            mc,
                            tc,
                        );
                    }
                    Finish::Failed { error } => {
                        return end(
                            new,
                            Status::Failed {
                                reason: error.message,
                            },
                            mc,
                            tc,
                        );
                    }
                    Finish::ToolCalls { calls } => {
                        let mut parts = vec![];
                        if !out.text.is_empty() {
                            parts.push(Part::Text { text: out.text });
                        }
                        parts.extend(calls.iter().cloned().map(Part::ToolCall));
                        new.push(Message {
                            role: Role::Assistant,
                            parts,
                        });
                        let mut results = vec![];
                        for c in calls {
                            // Every proposed call gets a result, so call/result pairs stay intact.
                            let r = if host.stopped() {
                                CallResult {
                                    content: "not run: stopped".into(),
                                    is_error: true,
                                }
                            } else {
                                tc += 1;
                                host.call(c.clone()).await
                            };
                            results.push(Part::ToolResult {
                                call_id: c.id,
                                content: r.content,
                                is_error: r.is_error,
                            });
                        }
                        new.push(Message {
                            role: Role::User,
                            parts: results,
                        });
                    }
                }
            }
            end(new, Status::LimitReached, mc, tc)
        })
    }
}
