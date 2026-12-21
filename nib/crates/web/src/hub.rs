//! What the open pages share: conversations in progress and what may be done.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex, MutexGuard, PoisonError},
    time::{Duration, Instant},
};

use nib::{
    Assistant, Chat, History, Outcome, Report,
    outbox::{Action, Attempt},
    store::{Result, say, split_ref, unique},
};
use serde_json::{Value, json};
use tokio_util::{sync::CancellationToken, task::TaskTracker};

use crate::{live::Live, pages::Pages};

/// Answers that are finished stay readable for a page that is just reloading.
const FINISHED: usize = 16;
/// A temporary chat nobody uses is dropped from memory after this long.
const IDLE: Duration = Duration::from_secs(3600);

pub struct Hub {
    pub assistant: Arc<Assistant>,
    pub space: i64,
    pub stop: CancellationToken,
    pub pages: Arc<Pages>,
    lives: Mutex<Vec<Arc<Live>>>,
    temporary: Mutex<HashMap<String, (Instant, Arc<Chat>)>>,
    tasks: TaskTracker,
}

pub fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Hub {
    pub fn open(assistant: Arc<Assistant>, stop: CancellationToken) -> Result<Arc<Self>> {
        let pages = Arc::new(Pages::default());
        crate::pages::serving(&assistant.store.home, &pages);
        Ok(Arc::new(Self {
            space: assistant.store.space("me")?,
            assistant,
            stop,
            pages,
            lives: Mutex::default(),
            temporary: Mutex::default(),
            tasks: TaskTracker::new(),
        }))
    }

    /// Small regular work. Returns when it is time to close.
    pub async fn watch(&self) {
        let mut told = 0;
        while !self.stop.is_cancelled() && self.assistant.config().is_ok_and(|c| c.feature("web")) {
            let busy = |chat: &str| self.running(chat).is_some();
            lock(&self.temporary).retain(|id, (used, _)| used.elapsed() < IDLE || busy(id));
            // Nothing is sent to a page in the background, but its title can say that something waits.
            let due = if self.pages.is_empty() || self.pages.is_seen() { 0 } else { self.due().unwrap_or(0) };
            if due != told {
                self.pages.tell(&json!({ "type": "due", "count": due }));
                told = due;
            }
            tokio::select! { () = self.stop.cancelled() => {}, () = tokio::time::sleep(Duration::from_secs(1)) => {} }
        }
    }

    fn due(&self) -> Result<usize> {
        let (store, now) = (&self.assistant.store, self.assistant.store.now());
        let all = store.reminders(self.space, false)?;
        Ok(all.iter().filter(|r| r.via == "web" && r.state == "waiting" && r.due <= now).count())
    }

    /// Stop what is running and give it a moment to be saved.
    pub async fn finish(&self) {
        self.stop.cancel();
        self.tasks.close();
        let _ = tokio::time::timeout(Duration::from_secs(5), self.tasks.wait()).await;
    }

    // Conversations. A page names one by its number, or by `t...` when it is temporary.

    /// The answer being written in a conversation, if there is one.
    pub fn running(&self, chat: &str) -> Option<Arc<Live>> {
        lock(&self.lives).iter().find(|l| l.chat == chat && !l.is_done()).cloned()
    }

    pub fn live(&self, id: &str) -> Option<Arc<Live>> {
        lock(&self.lives).iter().find(|l| l.id == id).cloned()
    }

    pub fn chat(&self, id: &str) -> Result<Arc<Chat>> {
        if id.starts_with('t') {
            let mut all = lock(&self.temporary);
            let Some((used, chat)) = all.get_mut(id) else { return say("that temporary chat is gone") };
            *used = Instant::now();
            return Ok(chat.clone());
        }
        let number = id.parse().map_err(|_| format!("there is no conversation {id}"))?;
        if self.assistant.store.conversation_space(number)? != self.space {
            return say(format!("there is no conversation {id}"));
        }
        // Reminders asked for here arrive here.
        let (via, recipient) = ("web".into(), "you".into());
        Ok(Arc::new(Chat { space: self.space, shared: false, via, recipient, history: History::Saved(number) }))
    }

    pub fn new_chat(&self, temporary: bool) -> Result<String> {
        if !temporary {
            return Ok(self.assistant.store.new_conversation(self.space)?.to_string());
        }
        let id = format!("t{}", unique());
        lock(&self.temporary).insert(id.clone(), (Instant::now(), Arc::new(Chat::temporary(self.space))));
        Ok(id)
    }

    pub fn end_temporary(&self, id: &str) {
        if let Some(live) = self.running(id) {
            live.stop.cancel();
        }
        lock(&self.temporary).remove(id);
        lock(&self.lives).retain(|l| l.chat != id);
    }

    /// Start answering. The answer goes on whether or not anyone watches.
    pub fn say(self: &Arc<Self>, id: &str, text: &str) -> Result<Arc<Live>> {
        let (chat, config) = (self.chat(id)?, self.assistant.config()?);
        let live = Live::new(id.into(), text.into(), self.stop.child_token(), config.local.limits.seconds_per_turn);
        {
            let mut lives = lock(&self.lives);
            if lives.iter().any(|l| l.chat == id && !l.is_done()) {
                return say("still answering here, stop that first");
            }
            let done = lives.iter().filter(|l| l.is_done()).count();
            if done > FINISHED
                && let Some(oldest) = lives.iter().position(|l| l.is_done())
            {
                lives.remove(oldest);
            }
            lives.push(live.clone());
        }
        let (hub, text, now) = (self.clone(), text.to_string(), live.clone());
        let turn = tokio::spawn(async move {
            let destinations = hub.assistant.destinations(&config);
            hub.assistant.turn(&chat, &text, now.clone(), now.stop.clone(), destinations).await
        });
        let (hub, now) = (self.clone(), live.clone());
        self.tasks.spawn(async move {
            now.end(&match turn.await {
                Ok(Ok(outcome)) => hub.result(&outcome),
                Ok(Err(e)) => json!({ "type": "error", "text": e.to_string() }),
                Err(_) => json!({ "type": "error", "text": "the answer broke off because of a fault in nib" }),
            });
        });
        Ok(live)
    }

    fn result(&self, outcome: &Outcome) -> Value {
        let r = &outcome.report;
        json!({ "type": "result", "text": outcome.text, "ended": r.ended, "why": r.why, "trace": self.trace(r) })
    }

    /// What an answer used and cost, with the text of the saved material.
    pub fn trace(&self, r: &Report) -> Value {
        let store = &self.assistant.store;
        let texts = |refs: &[String]| -> Vec<Value> {
            let text = |reference: &str| match split_ref(reference) {
                Some(('n', id)) => store.note(self.space, id).map(|n| n.text),
                Some((_, id)) => store.message_text(self.space, id),
                None => Ok(String::new()),
            };
            refs.iter().take(40).map(|r| json!({ "id": r, "text": text(r).unwrap_or_default() })).collect()
        };
        let (input, output, estimated) = r.tokens();
        let model = self.assistant.config().ok().and_then(|c| c.local.model);
        let calls = r.calls.iter().map(|c| json!({ "tool": c.tool, "script": c.script, "state": c.state, "ms": c.ms }));
        json!({
            "ended": r.ended, "why": r.why,
            "model": r.destination.as_ref().map(|d| &d.model),
            "host": r.destination.as_ref().map(|d| &d.host),
            "used": texts(&r.used), "used_count": r.used.len(),
            "omitted": texts(&r.omitted), "omitted_count": r.omitted.len(),
            "calls": calls.collect::<Vec<_>>(),
            "requests": r.requests.len(), "input": input, "output": output, "estimated": estimated,
            "dollars": model.and_then(|m| r.dollars(&m)),
            "total_ms": r.total_ms, "first_text_ms": r.first_text_ms,
            "model_ms": r.requests.iter().map(|q| q.ms).sum::<u64>(),
        })
    }

    /// The report behind a saved message. The transcript does not name the
    /// turn, but the store can say whether a message is older than one.
    pub fn report_of(&self, message: i64) -> Result<Report> {
        let store = &self.assistant.store;
        let none = || format!("nothing is recorded about m{message}");
        store.message_text(self.space, message).map_err(|_| none())?;
        let reference = format!("m{message}");
        let (mut low, mut high) = (1, store.report(None)?.ok_or_else(none)?.0 + 1);
        while low < high {
            let middle = low + (high - low) / 2;
            if store.known_before(self.space, &reference, middle).map_err(|_| none())? {
                high = middle;
            } else {
                low = middle + 1;
            }
        }
        let (_, _, report) = store.report(Some(low - 1))?.ok_or_else(none)?;
        Ok(serde_json::from_str(&report).map_err(|_| none())?)
    }

    // Messages that wait for a decision

    /// Send exactly what was shown, or don't. `shown` is what the page had on
    /// screen, so a message that changed since then is refused.
    pub async fn decide(self: &Arc<Self>, shown: Action, yes: bool) -> Result<String> {
        let id = shown.id;
        let asking = lock(&self.lives).iter().find_map(|l| l.asking_about(id).map(|question| (l.clone(), question)));
        if let Some((live, question)) = asking {
            // An answer in progress waits for exactly this.
            return if live.answer(&question, yes) { Ok(String::new()) } else { say("that was already decided") };
        }
        let store = &self.assistant.store;
        let now = store.action(id)?;
        if now.space != self.space || !matches!(now.state.as_str(), "waiting" | "approved") {
            return say(format!("action {id} no longer waits for a decision"));
        }
        if !yes {
            store.decline(id)?;
            return Ok("Declined. It will not be sent.".into());
        }
        let config = self.assistant.config()?;
        if now.state == "waiting" {
            // The turn that proposed it is over, so it goes out on this approval alone.
            store.detach(id)?;
            store.approve(&shown, config.local.limits.approval_seconds, "owner, on the page")?;
        }
        // Once begun it is finished and recorded, even if the page goes away.
        let hub = self.clone();
        let attempt = self
            .tasks
            .spawn(async move { hub.assistant.destinations(&config).attempt(&hub.assistant.store, id).await });
        let attempt = attempt.await.map_err(|e| e.to_string())??;
        Ok(match attempt {
            Attempt::Delivered(_) => "Sent.".into(),
            other => {
                let text = other.to_string();
                let mut letters = text.chars();
                format!("{}{}.", letters.next().unwrap_or(' ').to_uppercase(), letters.as_str())
            }
        })
    }
}
