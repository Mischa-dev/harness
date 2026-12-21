//! An optional page on this computer: talking, notes, reminders and approvals.
//!
//! [`Web`] is an ordinary [`Part`]. While `nib up` runs it serves one page on
//! 127.0.0.1 and nowhere else. Switched off, it opens no port and does nothing.

mod api;
mod door;
mod hub;
mod live;
mod pages;

use std::{path::Path, sync::Arc};

use async_trait::async_trait;
use nib::{Assistant, Config, Part, outbox::Destination};
use tokio::net::TcpListener;
use tokio_util::sync::CancellationToken;

const PORT: u16 = 7171;

pub struct Web;

#[async_trait]
impl Part for Web {
    fn name(&self) -> &str {
        "web"
    }
    fn about(&self) -> &str {
        "gives you a page on this computer for talking, notes, reminders and approvals"
    }

    /// Only while someone is looking at a page. Otherwise a reminder waits.
    fn destination(&self, config: &Config) -> Option<Arc<dyn Destination>> {
        pages::looking(&config.home).map(|pages| pages as Arc<dyn Destination>)
    }

    async fn command(&self, assistant: &Arc<Assistant>, arguments: &[String]) -> Result<(), String> {
        let config = assistant.config()?;
        match arguments.iter().map(String::as_str).collect::<Vec<_>>().as_slice() {
            [] => {}
            ["new"] => door::new_token(&config.home)?,
            _ => return Err("use `nib web`, or `nib web new` to replace the address".into()),
        }
        println!("{}", address(&config)?);
        println!("Whoever has this address can use nib as you, on this computer. `nib web new` replaces it.");
        if !config.feature("web") {
            println!("The page is off. `nib on web` switches it on.");
        }
        if !is_up(&config.home) {
            println!("It opens while `nib up` is running.");
        }
        Ok(())
    }

    async fn run(&self, assistant: Arc<Assistant>, stop: CancellationToken) -> Result<(), String> {
        let port = port(&assistant.config()?)?;
        let listener = TcpListener::bind(("127.0.0.1", port)).await.map_err(|e| {
            format!("cannot open port {port} on this computer ({e}). Choose another under [extra.web] in local.toml")
        })?;
        // The token stays out of this line, because it often ends up in a log.
        println!("The page is ready. `nib web` prints its address.");
        serve(assistant, listener, stop).await
    }
}

/// The link that opens the page and lets its holder in.
pub fn address(config: &Config) -> Result<String, String> {
    Ok(format!("http://127.0.0.1:{}/#token={}", port(config)?, door::token(&config.home)?))
}

/// Serve the page on a listener until `stop` fires or the feature is switched
/// off. For embedding and tests. Refuses anything but a loopback address.
pub async fn serve(assistant: Arc<Assistant>, listener: TcpListener, stop: CancellationToken) -> Result<(), String> {
    let place = listener.local_addr().map_err(|e| e.to_string())?;
    if !place.ip().is_loopback() {
        return Err(format!("{place} can be reached from other computers, so the page will not open there"));
    }
    door::token(&assistant.store.home)?;
    let hub = hub::Hub::open(assistant, stop.child_token())?;
    let app = api::routes(hub.clone(), place.port());
    let ended = hub.stop.clone().cancelled_owned();
    let mut serving = tokio::spawn(async move { axum::serve(listener, app).with_graceful_shutdown(ended).await });
    hub.watch().await;
    hub.finish().await;
    // A connection that will not close must not keep nib from ending.
    if tokio::time::timeout(std::time::Duration::from_secs(2), &mut serving).await.is_err() {
        serving.abort();
    }
    Ok(())
}

fn port(config: &Config) -> Result<u16, String> {
    let set = config.local.extra.get("web").and_then(|web| web.get("port"));
    let Some(set) = set else { return Ok(PORT) };
    let port = set.as_integer().and_then(|n| u16::try_from(n).ok()).filter(|n| *n > 0);
    port.ok_or_else(|| format!("{set} is not a port. Use a number from 1 to 65535 under [extra.web] in local.toml"))
}

fn is_up(home: &Path) -> bool {
    std::fs::File::open(home.join("up.lock")).is_ok_and(|f| f.try_lock().is_err())
}
