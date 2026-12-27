//! Open pages as a place reminders can arrive.
//!
//! A reminder counts as delivered only when a page that someone has in front
//! of them says it put it on the screen. It goes in three steps: the page is
//! offered it, takes the text, and says it was shown. If nobody takes it, the
//! text never left and it is certain that nothing arrived. If it was taken
//! and never confirmed, the outcome is unknown and stays that way.

use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, Weak},
    time::Duration,
};

use async_trait::async_trait;
use axum::body::Body;
use nib::{
    outbox::{Delivery, Destination},
    store::unique,
};
use serde_json::{Value, json};
use tokio::{
    sync::{mpsc, oneshot},
    time::timeout,
};
use tokio_util::sync::CancellationToken;

use crate::hub::lock;

const PATIENCE: Duration = Duration::from_secs(5);

#[derive(Default)]
pub struct Pages {
    open: Mutex<HashMap<String, Page>>,
    offers: Mutex<HashMap<String, Offer>>,
}

struct Page {
    send: mpsc::UnboundedSender<String>,
    /// Whether it is in front of someone, as far as it last said.
    seen: bool,
}

struct Offer {
    text: String,
    taken: Option<oneshot::Sender<()>>,
    shown: Option<oneshot::Sender<()>>,
}

/// Parts are asked for a destination with nothing but the settings, so the
/// running server is found by the data it serves.
static SERVING: Mutex<Vec<(PathBuf, Weak<Pages>)>> = Mutex::new(vec![]);

pub fn serving(home: &Path, pages: &Arc<Pages>) {
    let mut all = lock(&SERVING);
    all.retain(|(_, pages)| pages.strong_count() > 0);
    all.push((home.to_path_buf(), Arc::downgrade(pages)));
}

/// The pages of this data, if someone is looking at one.
pub fn looking(home: &Path) -> Option<Arc<Pages>> {
    let all = lock(&SERVING);
    all.iter().filter(|(at, _)| at == home).filter_map(|(_, pages)| pages.upgrade()).find(|p| p.is_seen())
}

impl Pages {
    pub fn is_seen(&self) -> bool {
        lock(&self.open).values().any(|page| page.seen)
    }

    pub fn is_empty(&self) -> bool {
        lock(&self.open).is_empty()
    }

    pub fn tell(&self, line: &Value) {
        lock(&self.open).values().for_each(|page| drop(page.send.send(format!("{line}\n"))));
    }

    /// News for one page, as JSON lines, for as long as it stays connected.
    pub fn connect(self: &Arc<Self>, seen: bool, stop: CancellationToken) -> Body {
        struct Reader {
            pages: Arc<Pages>,
            id: String,
            news: mpsc::UnboundedReceiver<String>,
            stop: CancellationToken,
        }
        impl Drop for Reader {
            fn drop(&mut self) {
                lock(&self.pages.open).remove(&self.id);
            }
        }
        let (send, news) = mpsc::unbounded_channel();
        let id = unique();
        let _ = send.send(format!("{}\n", json!({ "type": "hello", "page": id })));
        lock(&self.open).insert(id.clone(), Page { send, seen });
        let reader = Reader { pages: self.clone(), id, news, stop };
        Body::from_stream(futures::stream::unfold(reader, |mut r| async move {
            let line = tokio::select! {
                () = r.stop.cancelled() => return None,
                line = r.news.recv() => line?,
                () = tokio::time::sleep(PATIENCE) => "\n".into(),
            };
            Some((Ok::<_, std::convert::Infallible>(line), r))
        }))
    }

    pub fn set_seen(&self, page: &str, seen: bool) {
        if let Some(page) = lock(&self.open).get_mut(page) {
            page.seen = seen;
        }
    }

    pub fn take(&self, key: &str) -> Option<String> {
        let mut offers = lock(&self.offers);
        let offer = offers.get_mut(key)?;
        offer.taken.take()?.send(()).ok()?;
        Some(offer.text.clone())
    }

    pub fn shown(&self, key: &str) -> bool {
        let shown = lock(&self.offers).get_mut(key).and_then(|offer| offer.shown.take());
        shown.is_some_and(|shown| shown.send(()).is_ok())
    }

    async fn offer(&self, key: &str, text: &str) -> Delivery {
        let ((taken, was_taken), (shown, was_shown)) = (oneshot::channel(), oneshot::channel());
        let offer = Offer { text: text.into(), taken: Some(taken), shown: Some(shown) };
        lock(&self.offers).insert(key.into(), offer);
        let line = format!("{}\n", json!({ "type": "offer", "key": key }));
        lock(&self.open).values().filter(|p| p.seen).for_each(|p| drop(p.send.send(line.clone())));
        let mut was_taken = was_taken;
        if timeout(PATIENCE, &mut was_taken).await.is_err() {
            // Withdraw it first. A page that took it a moment ago still counts.
            let withdrawn = lock(&self.offers).get_mut(key).is_some_and(|offer| offer.taken.take().is_some());
            if withdrawn {
                // A page that does not react is asleep. It says so itself when it wakes.
                lock(&self.open).values_mut().for_each(|page| page.seen = false);
                return Delivery::NotSent("no open page reacted".into());
            }
        }
        match timeout(PATIENCE, was_shown).await {
            Ok(Ok(())) => Delivery::Delivered("shown on the page".into()),
            _ => Delivery::Unknown("a page took it and did not say that it was shown".into()),
        }
    }
}

#[async_trait]
impl Destination for Pages {
    fn name(&self) -> &str {
        "web"
    }
    async fn deliver(&self, key: &str, _recipient: &str, text: &str) -> Delivery {
        if !self.is_seen() {
            return Delivery::NotSent("no page is open".into());
        }
        let delivery = self.offer(key, text).await;
        lock(&self.offers).remove(key);
        delivery
    }
}
