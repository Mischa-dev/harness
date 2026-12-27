//! One answer while it is being written.
//!
//! The answer belongs to nib and not to the page that asked. A page reads the
//! log of it from the start, so a reload or a second tab sees all of it, and
//! closing every tab changes nothing. Only Stop ends it.

use std::{
    collections::HashMap,
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
    },
    time::Duration,
};

use async_trait::async_trait;
use axum::body::Body;
use nib::{Answer, Client, Question, Show, store::unique, term::brief};
use serde_json::{Value, json};
use tokio::{
    sync::{oneshot, watch},
    time::{Instant, sleep},
};
use tokio_util::sync::CancellationToken;

use crate::hub::lock;

/// How long a question waits when no page is open to show it.
const ALONE: Duration = Duration::from_secs(30);

pub struct Live {
    pub id: String,
    /// The conversation it belongs to, as pages name it.
    pub chat: String,
    pub question: String,
    pub stop: CancellationToken,
    /// Questions still open by then wait in the list of actions instead.
    patience: Instant,
    log: Mutex<Log>,
    grew: watch::Sender<()>,
    readers: AtomicUsize,
}

#[derive(Default)]
struct Log {
    lines: Vec<String>,
    thinking: bool,
    done: bool,
    asked: HashMap<String, (Option<i64>, oneshot::Sender<bool>)>,
}

impl Live {
    pub fn new(chat: String, question: String, stop: CancellationToken, seconds: u64) -> Arc<Self> {
        Arc::new(Self {
            id: unique(),
            chat,
            question,
            stop,
            patience: Instant::now() + Duration::from_secs(seconds.saturating_sub(15).max(5)),
            log: Mutex::default(),
            grew: watch::Sender::new(()),
            readers: AtomicUsize::new(0),
        })
    }

    pub fn is_done(&self) -> bool {
        lock(&self.log).done
    }

    fn push(&self, line: &Value) {
        let mut log = lock(&self.log);
        log.thinking = line["type"] == "thinking";
        log.lines.push(format!("{line}\n"));
        drop(log);
        self.grew.send_replace(());
    }

    pub fn end(&self, last: &Value) {
        let mut log = lock(&self.log);
        log.lines.push(format!("{last}\n"));
        log.done = true;
        log.asked.clear();
        drop(log);
        self.grew.send_replace(());
    }

    /// Settle an open question. False when it is not open any more.
    pub fn answer(&self, question: &str, yes: bool) -> bool {
        let open = lock(&self.log).asked.remove(question);
        open.is_some_and(|(_, answer)| answer.send(yes).is_ok())
    }

    /// The open question about a recorded action, if this answer is asking it.
    pub fn asking_about(&self, action: i64) -> Option<String> {
        let log = lock(&self.log);
        log.asked.iter().find(|(_, (a, open))| *a == Some(action) && !open.is_closed()).map(|(id, _)| id.clone())
    }

    /// Everything so far and then everything new, as JSON lines.
    pub fn read(self: &Arc<Self>) -> Body {
        struct Reader {
            live: Arc<Live>,
            grew: watch::Receiver<()>,
            at: usize,
        }
        impl Drop for Reader {
            fn drop(&mut self) {
                self.live.readers.fetch_sub(1, Ordering::Relaxed);
            }
        }
        self.readers.fetch_add(1, Ordering::Relaxed);
        let reader = Reader { live: self.clone(), grew: self.grew.subscribe(), at: 0 };
        Body::from_stream(futures::stream::unfold(reader, |mut r| async move {
            loop {
                r.grew.borrow_and_update();
                let (new, done) = {
                    let log = lock(&r.live.log);
                    (log.lines[r.at..].concat(), log.done)
                };
                if !new.is_empty() {
                    r.at += new.matches('\n').count();
                    return Some((Ok::<_, std::convert::Infallible>(new), r));
                }
                if done {
                    return None;
                }
                tokio::select! {
                    _ = r.grew.changed() => {}
                    // An empty line shows whether anyone is still there.
                    () = sleep(Duration::from_secs(5)) => return Some((Ok("\n".into()), r)),
                }
            }
        }))
    }

    /// Returns when waiting longer for a person makes no sense.
    async fn nobody(&self) {
        let mut seen = Instant::now();
        while seen.elapsed() < ALONE && Instant::now() < self.patience {
            if self.readers.load(Ordering::Relaxed) > 0 {
                seen = Instant::now();
            }
            sleep(Duration::from_millis(500)).await;
        }
    }
}

#[async_trait]
impl Client for Live {
    fn show(&self, what: Show<'_>) {
        self.push(&match what {
            Show::Waiting => json!({ "type": "waiting" }),
            Show::Text(text) => json!({ "type": "text", "text": text }),
            // The reasoning itself is not shown, so it never leaves here.
            Show::Thinking(_) if lock(&self.log).thinking => return,
            Show::Thinking(_) => json!({ "type": "thinking" }),
            Show::Call { tool, arguments, script } => {
                json!({ "type": "call", "tool": tool, "about": brief(arguments), "script": script })
            }
            Show::CallDone { tool, ok, note, ms, script } => {
                json!({ "type": "call_done", "tool": tool, "ok": ok, "note": note, "ms": ms, "script": script })
            }
            Show::Notice(text) => json!({ "type": "notice", "text": text }),
        });
    }

    async fn decide(&self, question: &Question) -> Answer {
        let (id, (send, receive)) = (unique(), oneshot::channel());
        lock(&self.log).asked.insert(id.clone(), (question.action, send));
        self.push(&json!({
            "type": "question", "id": id, "title": question.title, "detail": question.detail, "action": question.action,
        }));
        let answer = tokio::select! {
            () = self.stop.cancelled() => Answer::No,
            answer = receive => match answer {
                Ok(true) => Answer::Yes,
                Ok(false) => Answer::No,
                Err(_) => Answer::Later,
            },
            () = self.nobody() => Answer::Later,
        };
        lock(&self.log).asked.remove(&id);
        let said = format!("{answer:?}").to_lowercase();
        self.push(&json!({ "type": "answered", "id": id, "answer": said }));
        answer
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn question() -> Question {
        Question { title: "Send this?".into(), detail: "I am late".into(), action: Some(1) }
    }

    #[tokio::test(start_paused = true)]
    async fn a_question_nobody_sees_waits_for_later() {
        let live = Live::new("1".into(), "Tell Ana".into(), CancellationToken::new(), 600);
        let began = Instant::now();
        assert_eq!(live.decide(&question()).await, Answer::Later);
        assert!(began.elapsed() >= ALONE && began.elapsed() < ALONE * 2);
        assert_eq!(live.asking_about(1), None);
    }

    #[tokio::test(start_paused = true)]
    async fn a_question_on_an_open_page_waits_until_the_answer_would_be_cut_off() {
        let live = Live::new("1".into(), "Tell Ana".into(), CancellationToken::new(), 600);
        let _open = live.read();
        let began = Instant::now();
        assert_eq!(live.decide(&question()).await, Answer::Later);
        assert!(began.elapsed() > Duration::from_secs(500) && began.elapsed() < Duration::from_secs(600));
    }
}
