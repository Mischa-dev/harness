//! Telegram client. Inert until enabled: no credential is read and no
//! connection is opened unless `telegram.enabled` is set and `tern serve` runs.
//!
//! * Pairing: `tern telegram pair` prints a one-time code; sending `/pair CODE`
//!   to the bot links that Telegram account to the owner identity.
//! * A paired private chat continues as the owner (shared notes, its own
//!   conversation). A group chat is a separate identity with no access to the
//!   owner's notes. Unpaired senders get a refusal and nothing else.
//! * Redelivered updates (same update_id) are processed once.
//! * Chat text is never an approval. Protected actions are refused here and
//!   must be approved from the terminal.

use crate::outbox::Channel;
use crate::{Assistant, OWNER, Ui};
use serde_json::Value;
use std::sync::Arc;
use teloxide_core::Bot;
use teloxide_core::payloads::GetUpdatesSetters;
use teloxide_core::requests::Requester;
use teloxide_core::types::{ChatId, ChatKind, UpdateKind};
use tern_model::{BoxFuture, Cancel};

pub fn bot(a: &Assistant) -> Result<Bot, String> {
    let env = if a.cfg.telegram.token_env.is_empty() {
        "TELEGRAM_BOT_TOKEN"
    } else {
        &a.cfg.telegram.token_env
    };
    let token = std::env::var(env).map_err(|_| format!("Telegram is enabled but ${env} is not set. Create a bot with @BotFather and export its token."))?;
    let mut b = Bot::new(token);
    if !a.cfg.telegram.api_url.is_empty() {
        b = b.set_api_url(
            a.cfg
                .telegram
                .api_url
                .parse()
                .map_err(|e| format!("telegram.api_url: {e}"))?,
        );
    }
    Ok(b)
}

pub struct TelegramChannel {
    pub bot: Bot,
}

impl Channel for TelegramChannel {
    fn name(&self) -> &str {
        "telegram"
    }
    fn send<'a>(
        &'a self,
        target: &'a str,
        text: &'a str,
        _key: &'a str,
    ) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            let chat: i64 = target
                .parse()
                .map_err(|_| format!("bad telegram chat {target}"))?;
            match self.bot.send_message(ChatId(chat), text).await {
                Ok(_) => Ok(()),
                // A network failure after the request left may still have delivered.
                Err(teloxide_core::RequestError::Network(e)) => {
                    Err(format!("unknown: network error after sending: {e}"))
                }
                Err(e) => Err(e.to_string()),
            }
        })
    }
    fn lookup(&self, _key: &str) -> Option<bool> {
        None // The Bot API cannot say whether an earlier send arrived.
    }
}

fn random_code() -> String {
    let mut b = [0u8; 4];
    if let Ok(mut f) = std::fs::File::open("/dev/urandom") {
        use std::io::Read;
        let _ = f.read_exact(&mut b);
    }
    format!("{:06}", u32::from_le_bytes(b) % 1_000_000)
}

pub async fn cli(a: &Assistant, args: &[String]) -> Result<(), String> {
    match args.first().map(String::as_str).unwrap_or("status") {
        "pair" => {
            let code = random_code();
            a.store
                .lock()
                .unwrap()
                .create_pairing(&code, "telegram", OWNER, a.now_secs() + 600)?;
            println!("Send this to your bot within 10 minutes:\n\n  /pair {code}\n");
            if !a.cfg.telegram.enabled {
                println!("Telegram is off. Turn it on with `tern setup` and run `tern serve`.");
            } else {
                println!("Make sure `tern serve` is running.");
            }
            Ok(())
        }
        "unpair" => {
            let s = a.store.lock().unwrap();
            let n = s.unlink_channel("telegram")?;
            let mut paused = 0;
            for r in s.reminders(None)? {
                if r.channel == "telegram" && r.status == "scheduled" {
                    s.set_reminder_status(
                        &r.identity,
                        r.id,
                        &["scheduled"],
                        "paused",
                        "Telegram was unpaired; not moved elsewhere",
                    )?;
                    paused += 1;
                }
            }
            println!(
                "Unpaired {n} Telegram account(s). {paused} reminder(s) for Telegram paused (not moved elsewhere)."
            );
            Ok(())
        }
        _ => {
            println!(
                "telegram: {}",
                if a.cfg.telegram.enabled {
                    "enabled"
                } else {
                    "disabled (no connection, no credential read)"
                }
            );
            for (ext, id) in a.store.lock().unwrap().links("telegram")? {
                println!("  paired: telegram user {ext} -> {id}");
            }
            Ok(())
        }
    }
}

/// Start long polling. Returns the task handle.
pub async fn start(a: Arc<Assistant>) -> Result<Option<tokio::task::JoinHandle<()>>, String> {
    let bot = bot(&a)?;
    a.channels
        .add(Arc::new(TelegramChannel { bot: bot.clone() }));
    let h = tokio::spawn(async move {
        let mut offset: i32 = 0;
        loop {
            let res = bot.get_updates().offset(offset).timeout(20).await;
            let updates = match res {
                Ok(u) => u,
                Err(e) => {
                    eprintln!("telegram: {e}; retrying in 5s");
                    tokio::time::sleep(std::time::Duration::from_secs(5)).await;
                    continue;
                }
            };
            for u in updates {
                offset = offset.max(u.id.0 as i32 + 1);
                let fresh = a
                    .store
                    .lock()
                    .unwrap()
                    .first_sighting("telegram", &u.id.0.to_string(), a.now_secs())
                    .unwrap_or(false);
                if !fresh {
                    continue;
                }
                if let UpdateKind::Message(m) = u.kind {
                    let Some(text) = m.text().map(str::to_string) else {
                        continue;
                    };
                    let Some(from) = m.from.as_ref().map(|u| u.id.0.to_string()) else {
                        continue;
                    };
                    let chat = m.chat.id.0;
                    let private = matches!(m.chat.kind, ChatKind::Private(_));
                    let reply = handle(&a, chat, private, &from, &text).await;
                    if let Some(r) = reply
                        && let Err(e) = bot.send_message(ChatId(chat), r).await
                    {
                        eprintln!("telegram: reply failed: {e}");
                    }
                }
            }
        }
    });
    Ok(Some(h))
}

struct TgUi {
    text: String,
}

impl Ui for TgUi {
    fn text(&mut self, t: &str) {
        self.text.push_str(t);
    }
    fn notice(&mut self, _t: &str) {}
    fn tool_started(&mut self, _n: &str, _a: &Value) {}
    fn tool_finished(&mut self, _n: &str, _ok: bool, _s: &str) {}
    fn approve(&mut self, _what: &str) -> BoxFuture<'_, bool> {
        // Chat text is not a trusted approval channel.
        self.text
            .push_str("\n(That needs your approval in the terminal; it was not done.)");
        Box::pin(async { false })
    }
}

/// Handle one message. Public so tests can drive it without a network.
pub async fn handle(
    a: &Assistant,
    chat: i64,
    private: bool,
    from: &str,
    text: &str,
) -> Option<String> {
    if let Some(code) = text.trim().strip_prefix("/pair ") {
        if !private {
            return Some("Pair in a private chat with the bot.".into());
        }
        return Some(
            match a.store.lock().unwrap().redeem_pairing(
                code.trim(),
                "telegram",
                from,
                a.now_secs(),
            ) {
                Ok(Some(_)) => {
                    "Paired. You can talk to me here; reminders you set here arrive here.".into()
                }
                _ => "That code is not valid or has expired.".into(),
            },
        );
    }
    let linked = a.store.lock().unwrap().link("telegram", from);
    let identity = if private {
        match linked {
            Some(i) => i,
            None => return Some("This assistant is private. Its owner can pair this account with `tern telegram pair`.".into()),
        }
    } else {
        // A shared room is its own identity: no access to anyone's private notes.
        linked.as_ref()?;
        format!("room:telegram:{chat}")
    };
    // One conversation per Telegram chat.
    let key = format!("telegram.conversation.{chat}.{identity}");
    let conv = {
        let s = a.store.lock().unwrap();
        match s.setting(&key).and_then(|v| v.parse::<i64>().ok()) {
            Some(c) => c,
            None => {
                let c = s.new_conversation(&identity, a.now_secs()).ok()?;
                let _ = s.set_setting(&key, &c.to_string());
                c
            }
        }
    };
    let mut session = a.resume(&identity, conv).ok()?;
    session.channel = format!("telegram:{chat}");
    let mut ui = TgUi {
        text: String::new(),
    };
    let r = a.turn(&mut session, text, &mut ui, Cancel::new()).await;
    let mut out = ui.text;
    if let tern_turn::driver::Status::Failed { reason } = r.status {
        out.push_str(&format!("\n[{reason}]"));
    }
    if out.trim().is_empty() {
        None
    } else {
        Some(out)
    }
}
