//! Which chats belong to whom, and what must survive a restart.

use rusqlite::{OptionalExtension, Row, params};
use serde::{Deserialize, Serialize};

use crate::{
    outbox::Action,
    store::{Result, Store, say},
};

/// No letters or digits that look alike.
const ALPHABET: &[u8] = b"ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE: usize = 8;
const CODE_SECONDS: i64 = 10 * 60;
const GUESSES: u32 = 5;
const PAIRING: &str = "telegram/pairing";

/// A chat that may talk to the assistant.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Link {
    pub chat: String,
    /// The Telegram user who paired it. Only they can approve anything.
    pub person: String,
    pub space: i64,
    pub title: String,
    pub conversation: Option<i64>,
    pub created: i64,
}

impl Link {
    /// Groups have negative ids. A private chat has its person's id.
    pub fn is_group(&self) -> bool {
        self.chat.starts_with('-')
    }
}

const LINK: &str = "SELECT chat, person, space, title, conversation, created FROM links WHERE via = 'telegram'";

fn read(r: &Row<'_>) -> rusqlite::Result<Link> {
    Ok(Link {
        chat: r.get(0)?,
        person: r.get(1)?,
        space: r.get(2)?,
        title: r.get(3)?,
        conversation: r.get(4)?,
        created: r.get(5)?,
    })
}

#[derive(Serialize, Deserialize)]
struct Pairing {
    code: String,
    space: i64,
    expires: i64,
    wrong: u32,
}

/// Letters nobody can guess, from the operating system.
pub(super) fn random(length: usize) -> Result<String> {
    let mut out = String::new();
    while out.len() < length {
        let mut byte = [0];
        getrandom::fill(&mut byte).map_err(|e| format!("no secure random numbers: {e}"))?;
        // Skip the few values that would favour some letters.
        if usize::from(byte[0]) < 256 / ALPHABET.len() * ALPHABET.len() {
            out.push(ALPHABET[usize::from(byte[0]) % ALPHABET.len()].into());
        }
    }
    Ok(out)
}

/// Make a code that pairs one private chat with a space. It works once, for
/// ten minutes, and replaces any earlier code.
pub fn begin_pairing(store: &Store, space: i64) -> Result<String> {
    if store.is_shared(space)? {
        return say("a private chat can only be paired with a private space");
    }
    let code = random(CODE)?;
    let pairing = Pairing { code: code.clone(), space, expires: store.now() + CODE_SECONDS, wrong: 0 };
    store.set_meta(PAIRING, &serde_json::to_string(&pairing).unwrap_or_default())?;
    Ok(code)
}

/// Every linked chat, oldest first.
pub fn links(store: &Store) -> Result<Vec<Link>> {
    let db = store.db();
    let mut q = db.prepare(&format!("{LINK} ORDER BY created, chat"))?;
    Ok(q.query_map([], read)?.collect::<Result<_, _>>()?)
}

/// Stop talking to a chat and pause the reminders that went there. Unlinking
/// a person's private chat also unlinks the groups they linked. Returns how
/// many reminders were paused.
pub fn unlink(store: &Store, chat: &str) -> Result<usize> {
    let gone: Vec<Link> = links(store)?.into_iter().filter(|l| l.chat == chat || l.person == chat).collect();
    if gone.is_empty() {
        return say(format!("there is no linked Telegram chat {chat}"));
    }
    let mut paused = 0;
    for link in gone {
        store.db().execute("DELETE FROM links WHERE via = 'telegram' AND chat = ?1", [&link.chat])?;
        paused += store.strand("telegram", Some(&link.chat), "its Telegram chat was unlinked")?;
    }
    Ok(paused)
}

/// Whether a message is shaped like a pairing code.
pub(super) fn looks_like_code(text: &str) -> bool {
    let text = tidy(text);
    text.len() == CODE && text.bytes().all(|b| ALPHABET.contains(&b))
}

fn tidy(code: &str) -> String {
    code.chars().filter(|c| !matches!(c, ' ' | '-')).collect::<String>().to_ascii_uppercase()
}

/// Check a code and link the chat. A wrong guess counts against the code.
pub(super) fn pair(store: &Store, said: &str, chat: &str, title: &str) -> Result<bool> {
    store.write(|tx| {
        let found: Option<String> =
            tx.query_row("SELECT value FROM meta WHERE key = ?1", [PAIRING], |r| r.get(0)).optional()?;
        let Some(mut pairing) = found.and_then(|t| serde_json::from_str::<Pairing>(&t).ok()) else {
            return Ok(false);
        };
        let live = store.now() < pairing.expires;
        let right = live && tidy(said) == pairing.code;
        pairing.wrong += 1;
        if right || !live || pairing.wrong >= GUESSES {
            tx.execute("DELETE FROM meta WHERE key = ?1", [PAIRING])?;
        } else {
            let pairing = serde_json::to_string(&pairing).unwrap_or_default();
            tx.execute("UPDATE meta SET value = ?2 WHERE key = ?1", [PAIRING, &pairing])?;
        }
        if right {
            // In a private chat the chat and the person have the same id.
            tx.execute(
                "INSERT OR REPLACE INTO links (via, chat, person, space, title, created)
                 VALUES ('telegram', ?1, ?1, ?2, ?3, ?4)",
                params![chat, pairing.space, title, store.now()],
            )?;
        }
        Ok(right)
    })
}

/// Give a group its own shared space.
pub(super) fn link_group(store: &Store, chat: &str, person: &str, title: &str) -> Result<()> {
    let space = store.make_space(&format!("telegram:{chat}"), true)?;
    store.db().execute(
        "INSERT OR REPLACE INTO links (via, chat, person, space, title, created) VALUES ('telegram', ?1, ?2, ?3, ?4, ?5)",
        params![chat, person, space, title, store.now()],
    )?;
    Ok(())
}

pub(super) fn link(store: &Store, chat: &str) -> Result<Option<Link>> {
    Ok(store.db().query_row(&format!("{LINK} AND chat = ?1"), [chat], read).optional()?)
}

pub(super) fn set_conversation(store: &Store, chat: &str, conversation: Option<i64>) -> Result<()> {
    store.db().execute(
        "UPDATE links SET conversation = ?2 WHERE via = 'telegram' AND chat = ?1",
        params![chat, conversation],
    )?;
    Ok(())
}

/// A message that was taken from Telegram and not answered yet. It holds no
/// text, because a temporary chat must leave none behind.
#[derive(Serialize, Deserialize)]
pub(super) struct Waiting {
    pub chat: i64,
    pub message: i32,
}

/// Note an update as seen and, in the same commit, as waiting for an answer.
/// False if it was seen before.
pub(super) fn receive(store: &Store, key: &str, waiting: Option<&Waiting>) -> Result<bool> {
    let waiting = waiting.map(|w| serde_json::to_string(w).unwrap_or_default());
    store.write(|tx| {
        let new = tx.execute("INSERT OR IGNORE INTO seen VALUES ('telegram', ?1, ?2)", params![key, store.now()])? == 1;
        if new && let Some(waiting) = waiting {
            tx.execute("INSERT OR REPLACE INTO meta VALUES (?1, ?2)", [&format!("telegram/waiting/{key}"), &waiting])?;
        }
        Ok(new)
    })
}

pub(super) fn answered(store: &Store, key: &str) -> Result<()> {
    drop_meta(store, &format!("telegram/waiting/{key}")).map(drop)
}

/// What an earlier run of this bot took and never finished.
pub(super) fn interrupted(store: &Store, bot: u64) -> Result<Vec<(String, Waiting)>> {
    let prefix = format!("telegram/waiting/{bot}/");
    let db = store.db();
    let mut q = db.prepare("SELECT key, value FROM meta WHERE substr(key, 1, length(?1)) = ?1 ORDER BY key")?;
    let rows = q.query_map([prefix], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
    let rows = rows.collect::<Result<Vec<_>, _>>()?;
    let read = |(key, value): (String, String)| {
        Some((key.strip_prefix("telegram/waiting/")?.to_string(), serde_json::from_str(&value).ok()?))
    };
    Ok(rows.into_iter().filter_map(read).collect())
}

/// Buttons under a proposed action: where they are and what they approve.
/// They keep working after a restart, for as long as the action waits.
#[derive(Serialize, Deserialize)]
pub(super) struct Buttons {
    pub chat: i64,
    pub message: i32,
    pub shown: Action,
}

pub(super) fn keep_buttons(store: &Store, nonce: &str, buttons: &Buttons) -> Result<()> {
    store.set_meta(&format!("telegram/buttons/{nonce}"), &serde_json::to_string(buttons).unwrap_or_default())
}

pub(super) fn buttons(store: &Store, nonce: &str) -> Result<Option<Buttons>> {
    Ok(store.meta(&format!("telegram/buttons/{nonce}"))?.and_then(|t| serde_json::from_str(&t).ok()))
}

/// True for the one caller that removed them.
pub(super) fn use_buttons(store: &Store, nonce: &str) -> Result<bool> {
    drop_meta(store, &format!("telegram/buttons/{nonce}"))
}

pub(super) fn drop_meta(store: &Store, key: &str) -> Result<bool> {
    Ok(store.db().execute("DELETE FROM meta WHERE key = ?1", [key])? == 1)
}

/// Drop what can no longer matter. Telegram redelivers for one day at most.
pub(super) fn tidy_up(store: &Store) -> Result<()> {
    let db = store.db();
    db.execute(
        "DELETE FROM seen WHERE via = 'telegram' AND at < ?1 AND key NOT LIKE 'stranger/%'",
        [store.now() - 7 * 86_400],
    )?;
    db.execute(
        "DELETE FROM meta WHERE key LIKE 'telegram/buttons/%' AND NOT EXISTS
         (SELECT 1 FROM actions WHERE id = json_extract(value, '$.shown.id') AND state = 'waiting')",
        [],
    )?;
    Ok(())
}
