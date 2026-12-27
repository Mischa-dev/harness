//! Text and values that came from a server, made safe to show and keep.

use std::{collections::BTreeMap, io, io::Write};

use serde_json::Value;
use sha2::{Digest, Sha256};

/// Drop control characters, and invisible ones that reorder or hide text.
pub fn clean(text: &str) -> String {
    let hidden = |c: char| {
        matches!(c, '\u{200b}' | '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2069}'
            | '\u{feff}' | '\u{e0000}'..='\u{e007f}')
    };
    text.chars().filter(|&c| matches!(c, '\n' | '\t') || !(c.is_control() || hidden(c))).collect()
}

/// Cleans what one server says. It also takes out the secrets that server was
/// given, because error messages like to repeat them.
#[derive(Default)]
pub struct Cleaner(pub Vec<String>);

impl Cleaner {
    pub fn text(&self, text: &str) -> String {
        // Replacing a very short value would only damage ordinary text.
        let secrets = self.0.iter().filter(|s| s.len() >= 6);
        secrets.fold(clean(text), |text, secret| text.replace(secret.as_str(), "[secret]"))
    }
    pub fn value(&self, value: Value) -> Value {
        match value {
            Value::String(s) => self.text(&s).into(),
            Value::Array(items) => items.into_iter().map(|v| self.value(v)).collect(),
            Value::Object(map) => map.into_iter().map(|(k, v)| (self.text(&k), self.value(v))).collect(),
            other => other,
        }
    }
}

/// At most `max` bytes, and a note when something was cut.
pub fn clip(text: &str, max: usize) -> String {
    if text.len() <= max {
        return text.into();
    }
    let end = (0..=max).rev().find(|&i| text.is_char_boundary(i)).unwrap_or(0);
    format!("{}\n[cut: {end} of {} bytes shown]", &text[..end], text.len())
}

/// A hash that does not depend on the order of object keys.
pub fn hash(value: &Value) -> String {
    let mut hasher = Sha256::new();
    canonical(value, &mut hasher);
    hex(hasher)
}

fn canonical(value: &Value, out: &mut Sha256) {
    match value {
        Value::Object(map) => {
            out.update("{");
            for (key, item) in map.iter().collect::<BTreeMap<_, _>>() {
                out.update(Value::String(key.clone()).to_string());
                out.update(":");
                canonical(item, out);
                out.update(",");
            }
            out.update("}");
        }
        Value::Array(items) => {
            out.update("[");
            for item in items {
                canonical(item, out);
                out.update(",");
            }
            out.update("]");
        }
        other => out.update(other.to_string()),
    }
}

pub fn hex(hasher: Sha256) -> String {
    hasher.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

/// Lets a file be copied into a hash.
pub struct Hashing<'a>(pub &'a mut Sha256);

impl Write for Hashing<'_> {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0.update(bytes);
        Ok(bytes.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn server_text_loses_control_characters_and_secrets() {
        let cleaner = Cleaner(vec!["hunter22".into(), "a".into()]);
        assert_eq!(cleaner.text("a\u{1b}[31mred\u{202e}\r\nkey hunter22"), "a[31mred\nkey [secret]");
        assert_eq!(cleaner.value(json!({ "k\u{7}": ["\u{0}x", 1] })), json!({ "k": ["x", 1] }));
    }

    #[test]
    fn a_cut_says_so_and_never_splits_a_character() {
        assert_eq!(clip("héllo", 2), "h\n[cut: 1 of 6 bytes shown]");
        assert_eq!(clip("short", 5), "short");
    }

    #[test]
    fn a_hash_ignores_key_order_and_nothing_else() {
        let read = |s: &str| hash(&serde_json::from_str(s).unwrap());
        assert_eq!(read(r#"{"a":1,"b":[1,2]}"#), read(r#"{"b":[1,2],"a":1}"#));
        assert_ne!(read(r#"{"a":1,"b":[1,2]}"#), read(r#"{"a":1,"b":[2,1]}"#));
        assert_ne!(read(r#"["1"]"#), read("[1]"));
    }
}
