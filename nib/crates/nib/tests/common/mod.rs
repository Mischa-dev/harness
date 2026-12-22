#![allow(dead_code)]
use std::{
    path::Path,
    sync::{
        Arc, Mutex,
        atomic::{AtomicI64, Ordering},
    },
};

use async_trait::async_trait;
use nib::{
    Answer, Assistant, Chat, Client, Config, Edition, Outcome, Question, Show,
    outbox::{Delivery, Destination, Destinations},
    when::Clock,
};
use nib_model::Script;
use tempfile::TempDir;
use tokio_util::sync::CancellationToken;

/// A clock the test moves by hand.
pub struct Hand(pub AtomicI64);

impl Clock for Hand {
    fn unix(&self) -> i64 {
        self.0.load(Ordering::SeqCst)
    }
}

pub struct World {
    pub home: TempDir,
    pub clock: Arc<Hand>,
}

impl World {
    /// Starts at a local time in New York.
    pub fn at(local: &str) -> Self {
        let home = tempfile::tempdir().unwrap();
        std::fs::write(
            home.path().join("local.toml"),
            "zone = \"America/New_York\"\n[model]\nprotocol = \"offline\"\n",
        )
        .unwrap();
        let world = Self { home, clock: Arc::new(Hand(AtomicI64::new(0))) };
        world.go(local);
        world
    }
    pub fn go(&self, local: &str) {
        let zone = nib::when::zone("America/New_York").unwrap();
        self.clock.0.store(nib::when::at_local(local, &zone).unwrap(), Ordering::SeqCst);
    }
    pub fn pass(&self, seconds: i64) {
        self.clock.0.fetch_add(seconds, Ordering::SeqCst);
    }
    pub fn path(&self) -> &Path {
        self.home.path()
    }
    /// Open the same data again, as a restarted program would.
    pub fn open(&self, edition: Edition) -> Arc<Assistant> {
        Assistant::open(self.path(), edition, self.clock.clone()).unwrap()
    }
    pub fn offline(&self) -> Arc<Assistant> {
        self.open(Edition::standard())
    }
    pub fn scripted(&self, script: &Arc<Script>) -> Arc<Assistant> {
        self.open(Edition::standard().provider(script.clone()))
    }
    pub fn configure(&self, change: impl FnOnce(&mut Config)) {
        let mut config = Config::load(self.path()).unwrap();
        change(&mut config);
        config.save_local().unwrap();
    }
}

pub async fn say(assistant: &Assistant, chat: &Chat, text: &str) -> Outcome {
    let quiet = Arc::new(nib::Quiet);
    assistant.turn(chat, text, quiet, CancellationToken::new(), Destinations::default()).await.unwrap()
}

pub fn chat(assistant: &Assistant) -> Chat {
    Chat::private(1, assistant.store.new_conversation(1).unwrap())
}

/// A person who gives one fixed answer and remembers what was asked.
pub struct Person {
    pub answer: Answer,
    pub asked: Mutex<Vec<Question>>,
    pub shown: Mutex<String>,
}

impl Person {
    pub fn who_says(answer: Answer) -> Arc<Self> {
        Arc::new(Self { answer, asked: Mutex::default(), shown: Mutex::default() })
    }
}

#[async_trait]
impl Client for Person {
    fn show(&self, what: Show<'_>) {
        if let Show::Text(text) = what {
            self.shown.lock().unwrap().push_str(text);
        }
    }
    async fn decide(&self, question: &Question) -> Answer {
        self.asked.lock().unwrap().push(question.clone());
        self.answer
    }
}

/// A destination that answers as told and keeps what arrived.
pub struct Mailbox {
    pub name: String,
    pub next: Mutex<Vec<Delivery>>,
    pub arrived: Mutex<Vec<(String, String, String)>>,
}

impl Mailbox {
    pub fn new(name: &str) -> Arc<Self> {
        Arc::new(Self { name: name.into(), next: Mutex::default(), arrived: Mutex::default() })
    }
    pub fn count(&self) -> usize {
        self.arrived.lock().unwrap().len()
    }
}

#[async_trait]
impl Destination for Mailbox {
    fn name(&self) -> &str {
        &self.name
    }
    async fn deliver(&self, key: &str, recipient: &str, text: &str) -> Delivery {
        tokio::task::yield_now().await;
        if let Some(next) = self.next.lock().unwrap().pop() {
            return next;
        }
        self.arrived.lock().unwrap().push((key.into(), recipient.into(), text.into()));
        Delivery::Delivered("ok".into())
    }
}
