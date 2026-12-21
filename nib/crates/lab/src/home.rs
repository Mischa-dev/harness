//! A throwaway installation, and a provider that keeps what was really sent.

use std::{
    path::Path,
    sync::{Arc, Mutex},
};

use nib::{
    Assistant, Config, Edition,
    when::{self, Clock},
};
use nib_model::{Destination, EventStream, Provider, Request};

/// A clock that stands still at a chosen local time.
pub struct Still(pub std::sync::atomic::AtomicI64);

impl Clock for Still {
    fn unix(&self) -> i64 {
        self.0.load(std::sync::atomic::Ordering::SeqCst)
    }
}

pub struct Home {
    pub dir: tempfile::TempDir,
    pub clock: Arc<Still>,
}

pub type Result<T> = std::result::Result<T, String>;

impl Home {
    /// A fresh offline installation in New York at a local time.
    pub fn at(local: &str) -> Result<Self> {
        let dir = tempfile::tempdir().map_err(|e| e.to_string())?;
        let home = Self { dir, clock: Arc::new(Still(0.into())) };
        home.configure(|c| {
            c.local.zone = Some("America/New_York".into());
            c.local.model = Some(nib::config::Model::offline());
        })?;
        home.go(local)?;
        Ok(home)
    }
    pub fn path(&self) -> &Path {
        self.dir.path()
    }
    pub fn go(&self, local: &str) -> Result<()> {
        let zone = when::zone("America/New_York")?;
        self.clock.0.store(when::at_local(local, &zone)?, std::sync::atomic::Ordering::SeqCst);
        Ok(())
    }
    pub fn configure(&self, change: impl FnOnce(&mut Config)) -> Result<()> {
        let mut config = Config::load(self.path())?;
        change(&mut config);
        Ok(config.save_local()?)
    }
    pub fn open(&self, edition: Edition) -> Result<Arc<Assistant>> {
        Ok(Assistant::open(self.path(), edition, self.clock.clone())?)
    }
}

/// Passes requests on unchanged and keeps a copy of each.
pub struct Recording {
    pub inner: Arc<dyn Provider>,
    pub sent: Mutex<Vec<Request>>,
}

impl Recording {
    pub fn new(inner: Arc<dyn Provider>) -> Arc<Self> {
        Arc::new(Self { inner, sent: Mutex::default() })
    }
    pub fn take(&self) -> Vec<Request> {
        std::mem::take(&mut *self.sent.lock().unwrap_or_else(std::sync::PoisonError::into_inner))
    }
}

impl Provider for Recording {
    fn destination(&self) -> Destination {
        self.inner.destination()
    }
    fn stream(&self, request: Request) -> EventStream {
        self.sent.lock().unwrap_or_else(std::sync::PoisonError::into_inner).push(request.clone());
        self.inner.stream(request)
    }
}
