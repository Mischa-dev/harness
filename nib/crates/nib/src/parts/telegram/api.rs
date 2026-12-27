//! The wire to Telegram: a client that never repeats a request on its own,
//! and errors in words that cannot carry the bot token.
//!
//! The token is part of every URL, and network errors print their URL. So no
//! error is ever shown as it came.

use std::time::Duration;

use reqwest::{Client, Url};
use serde_json::{Value, json};
use teloxide_core::{
    ApiError, Bot, RequestError,
    payloads::{EditMessageTextSetters, SendMessageSetters},
    requests::Requester,
    types::{ChatId, InlineKeyboardMarkup, LinkPreviewOptions, Message, MessageId, ReplyParameters},
};

use crate::{
    config::{Config, secret},
    outbox::Delivery,
};

/// Telegram's limit for one message, in UTF-16 units.
const LONGEST: usize = 4096;

/// The bot this installation speaks through.
#[derive(Clone)]
pub(super) struct Account {
    token: String,
    api: Url,
}

impl Account {
    pub fn load(config: &Config) -> Result<Self, String> {
        let token = secret(&config.home, "TELEGRAM_BOT_TOKEN")
            .ok_or("Telegram needs a bot token. Get one from @BotFather and run `nib key TELEGRAM_BOT_TOKEN`")?;
        let set = config.local.extra.get("telegram").and_then(|t| t.get("api")).and_then(|v| v.as_str());
        let api = set.unwrap_or(teloxide_core::net::TELEGRAM_API_URL).trim_end_matches('/');
        let api = Url::parse(api).ok().filter(|u| !u.cannot_be_a_base()).ok_or("extra.telegram.api is not a URL")?;
        Ok(Self { token, api })
    }

    fn client(&self, seconds: u64) -> Result<Client, String> {
        Client::builder()
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(seconds))
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .build()
            .map_err(|e| network(&e))
    }

    pub fn bot(&self, seconds: u64) -> Result<Bot, String> {
        Ok(Bot::with_client(self.token.clone(), self.client(seconds)?).set_api_url(self.api.clone()))
    }

    /// Hand over an approved message, once. A long one goes in parts, and is
    /// uncertain as a whole if only some of them arrived.
    pub async fn deliver(&self, recipient: &str, text: &str) -> Delivery {
        // A new client each time, so an old idle connection cannot cause doubt.
        let client = match self.client(20) {
            Ok(client) => client,
            Err(why) => return Delivery::NotSent(why),
        };
        let parts = split(text);
        let mut receipts = vec![];
        for part in &parts {
            match self.deliver_part(&client, recipient, part).await {
                Delivery::Delivered(id) => receipts.push(id),
                Delivery::NotSent(why) | Delivery::Unknown(why) if !receipts.is_empty() => {
                    return Delivery::Unknown(format!(
                        "only {} of {} parts surely arrived: {why}",
                        receipts.len(),
                        parts.len()
                    ));
                }
                other => return other,
            }
        }
        if receipts.is_empty() {
            return Delivery::NotSent("there is no text to send".into());
        }
        Delivery::Delivered(format!("telegram message {}", receipts.join(", ")))
    }

    /// teloxide hides the HTTP status, which is what tells a refusal from a
    /// failure in the middle. So this one call is made directly.
    async fn deliver_part(&self, client: &Client, recipient: &str, text: &str) -> Delivery {
        let mut url = self.api.clone();
        if let Ok(mut path) = url.path_segments_mut() {
            path.push(&format!("bot{}", self.token)).push("sendMessage");
        }
        let chat = recipient.parse::<i64>().map_or_else(|_| json!(recipient), |id| json!(id));
        let body = json!({ "chat_id": chat, "text": text, "link_preview_options": { "is_disabled": true } });
        let answer = match client.post(url).json(&body).send().await {
            Ok(answer) => answer,
            // Nothing was written before there was a connection.
            Err(e) if e.is_connect() || e.is_builder() => return Delivery::NotSent(network(&e)),
            Err(e) => return Delivery::Unknown(network(&e)),
        };
        let status = answer.status();
        let body: Option<Value> = answer.text().await.ok().and_then(|t| serde_json::from_str(&t).ok());
        match body {
            Some(body) if status.is_success() && body["ok"] == true => {
                Delivery::Delivered(body["result"]["message_id"].to_string())
            }
            Some(body) if status.is_client_error() && body["ok"] == false => {
                let why = body["description"].as_str().unwrap_or("no reason given");
                Delivery::NotSent(format!("Telegram refused it ({why})"))
            }
            _ => Delivery::Unknown(format!(
                "Telegram answered with status {} and did not say whether it has the message",
                status.as_u16()
            )),
        }
    }
}

fn network(e: &reqwest::Error) -> String {
    let what = if e.is_connect() {
        "could not connect to Telegram"
    } else if e.is_timeout() {
        "Telegram did not answer in time"
    } else {
        "the connection to Telegram broke"
    };
    what.into()
}

pub(super) fn describe(e: &RequestError) -> String {
    match e {
        RequestError::Network(e) => network(e),
        RequestError::Api(ApiError::Unknown(why)) => format!("Telegram said: {why}"),
        RequestError::Api(why) => format!("Telegram said: {why}"),
        RequestError::RetryAfter(wait) => format!("Telegram asked to wait {} seconds", wait.seconds()),
        RequestError::MigrateToChatId(_) => "this group got a new id when Telegram upgraded it, link it again".into(),
        // The raw answer can hold private messages.
        RequestError::InvalidJson { .. } => "Telegram's answer could not be read".into(),
        RequestError::Io(_) => "a local file could not be read".into(),
    }
}

/// Send one message to a conversation. Tries again only when Telegram
/// certainly does not have it.
pub(super) async fn send(
    bot: &Bot,
    chat: ChatId,
    text: &str,
    reply: Option<MessageId>,
    buttons: Option<InlineKeyboardMarkup>,
) -> Result<Message, RequestError> {
    insist(
        || {
            let mut message = bot.send_message(chat, text).link_preview_options(no_preview());
            if let Some(id) = reply {
                message = message.reply_parameters(ReplyParameters::new(id).allow_sending_without_reply());
            }
            if let Some(buttons) = &buttons {
                message = message.reply_markup(buttons.clone());
            }
            message.into_future()
        },
        reqwest::Error::is_connect,
    )
    .await
}

/// Replace the text of a message, which also removes its buttons. Repeating
/// this is harmless.
pub(super) async fn edit(bot: &Bot, chat: ChatId, id: MessageId, text: &str) -> Result<(), RequestError> {
    let edit = || bot.edit_message_text(chat, id, text).link_preview_options(no_preview()).into_future();
    match insist(edit, |_| true).await {
        Ok(_) | Err(RequestError::Api(ApiError::MessageNotModified)) => Ok(()),
        Err(e) => Err(e),
    }
}

async fn insist<T, F: Future<Output = Result<T, RequestError>>>(
    ask: impl Fn() -> F,
    harmless: fn(&reqwest::Error) -> bool,
) -> Result<T, RequestError> {
    let mut tries = 0;
    loop {
        let e = match ask().await {
            Ok(done) => return Ok(done),
            Err(e) => e,
        };
        let wait = match &e {
            RequestError::RetryAfter(wait) => wait.duration(),
            RequestError::Network(e) if harmless(e) => Duration::from_secs(1 << tries),
            _ => return Err(e),
        };
        tries += 1;
        if tries > 4 || wait > Duration::from_secs(60) {
            return Err(e);
        }
        tokio::time::sleep(wait).await;
    }
}

/// A preview would make Telegram visit links the model wrote.
pub(super) fn no_preview() -> LinkPreviewOptions {
    LinkPreviewOptions {
        is_disabled: true,
        url: None,
        prefer_small_media: false,
        prefer_large_media: false,
        show_above_text: false,
    }
}

/// Cut text into messages Telegram accepts, at a line or a word if it can.
pub(super) fn split(text: &str) -> Vec<&str> {
    let (mut parts, mut rest) = (vec![], text);
    while !rest.is_empty() {
        let (mut size, mut end) = (0, rest.len());
        for (at, c) in rest.char_indices() {
            size += c.len_utf16();
            if size > LONGEST {
                // A break near the start would waste most of the message.
                let near = |i: &usize| *i > at / 2;
                end = rest[..at].rfind('\n').filter(near).or(rest[..at].rfind(' ').filter(near)).map_or(at, |i| i + 1);
                break;
            }
        }
        // Telegram refuses blank messages.
        if !rest[..end].trim().is_empty() {
            parts.push(&rest[..end]);
        }
        rest = &rest[end..];
    }
    parts
}

#[cfg(test)]
mod tests {
    use super::split;

    #[test]
    fn long_text_is_cut_without_losing_any() {
        let text = "one two three\n".repeat(900) + &"🎻".repeat(5000);
        let parts = split(&text);
        assert_eq!(parts.concat(), text);
        assert!(parts.iter().all(|p| p.encode_utf16().count() <= 4096));
        assert!(split(" \n ").is_empty());
    }
}
