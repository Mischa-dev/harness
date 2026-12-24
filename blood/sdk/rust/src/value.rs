//! JSON, as far as a part needs it.

use std::fmt::{self, Display, Write};
use std::ops::Index;

/// Fields stay in their order. So the same code writes the same bytes each time, which a job that goes on after a wait needs.
#[derive(Debug, Clone, PartialEq, Default)]
pub enum Value {
    #[default]
    Null,
    Bool(bool),
    Number(f64),
    String(String),
    List(Vec<Value>),
    Object(Vec<(String, Value)>),
}

/// `object! { "who": "Bo", "times": 3 }`
#[macro_export]
macro_rules! object {
    ($($key:literal : $value:expr),* $(,)?) => { $crate::Value::Object(vec![$(($key.to_string(), $crate::Value::from($value))),*]) };
}

/// `list!["a", 1, true]`
#[macro_export]
macro_rules! list { ($($value:expr),* $(,)?) => { $crate::Value::List(vec![$($crate::Value::from($value)),*]) }; }

const NOTHING: Value = Value::Null;

/// `v["name"]` is `Null` if there is no such thing.
impl Index<&str> for Value {
    type Output = Value;
    fn index(&self, key: &str) -> &Value {
        if let Value::Object(all) = self { if let Some((_, v)) = all.iter().find(|(k, _)| k == key) { return v } }
        &NOTHING
    }
}

impl Index<usize> for Value {
    type Output = Value;
    fn index(&self, at: usize) -> &Value { self.items().get(at).unwrap_or(&NOTHING) }
}

impl Value {
    pub fn is_null(&self) -> bool { matches!(self, Value::Null) }
    pub fn as_bool(&self) -> Option<bool> { if let Value::Bool(b) = self { Some(*b) } else { None } }
    pub fn as_f64(&self) -> Option<f64> { if let Value::Number(n) = self { Some(*n) } else { None } }
    pub fn as_i64(&self) -> Option<i64> { self.as_f64().map(|n| n as i64) }
    pub fn as_str(&self) -> Option<&str> { if let Value::String(s) = self { Some(s) } else { None } }
    /// The things in a list, or none.
    pub fn items(&self) -> &[Value] { if let Value::List(all) = self { all } else { &[] } }
    /// A text as it is, nothing for `Null`, and everything else as JSON.
    pub fn text(&self) -> String { match self { Value::String(s) => s.clone(), Value::Null => String::new(), other => other.to_string() } }
    /// Sets a field of an object, at its old place if it has one.
    pub fn set(&mut self, key: &str, value: Value) {
        if !matches!(self, Value::Object(_)) { *self = Value::Object(Vec::new()) }
        if let Value::Object(all) = self {
            match all.iter_mut().find(|(k, _)| k == key) { Some(old) => old.1 = value, None => all.push((key.into(), value)) }
        }
    }
}

impl From<bool> for Value { fn from(b: bool) -> Value { Value::Bool(b) } }
impl From<&str> for Value { fn from(s: &str) -> Value { Value::String(s.into()) } }
impl From<String> for Value { fn from(s: String) -> Value { Value::String(s) } }
impl From<&String> for Value { fn from(s: &String) -> Value { Value::String(s.clone()) } }
impl From<&Value> for Value { fn from(v: &Value) -> Value { v.clone() } }
impl From<()> for Value { fn from(_: ()) -> Value { Value::Null } }
impl<T: Into<Value>> From<Vec<T>> for Value { fn from(all: Vec<T>) -> Value { Value::List(all.into_iter().map(Into::into).collect()) } }
impl<T: Into<Value>> From<Option<T>> for Value { fn from(v: Option<T>) -> Value { v.map_or(Value::Null, Into::into) } }
macro_rules! numbers { ($($t:ty)*) => { $(impl From<$t> for Value { fn from(n: $t) -> Value { Value::Number(n as f64) } })* } }
numbers! { i32 i64 u32 u64 usize f64 }

impl Display for Value {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            Value::Null => f.write_str("null"),
            Value::Bool(b) => write!(f, "{b}"),
            // JSON has no other numbers than these.
            Value::Number(n) if !n.is_finite() => f.write_str("null"),
            Value::Number(n) => write!(f, "{n}"),
            Value::String(s) => quoted(f, s),
            Value::List(all) => {
                f.write_char('[')?;
                for (i, v) in all.iter().enumerate() { if i > 0 { f.write_char(',')? } write!(f, "{v}")? }
                f.write_char(']')
            }
            Value::Object(all) => {
                f.write_char('{')?;
                for (i, (k, v)) in all.iter().enumerate() { if i > 0 { f.write_char(',')? } quoted(f, k)?; write!(f, ":{v}")? }
                f.write_char('}')
            }
        }
    }
}

fn quoted(f: &mut fmt::Formatter, s: &str) -> fmt::Result {
    f.write_char('"')?;
    for c in s.chars() {
        match c {
            '"' => f.write_str("\\\"")?,
            '\\' => f.write_str("\\\\")?,
            '\n' => f.write_str("\\n")?,
            c if c < ' ' || c == '\u{7f}' => write!(f, "\\u{:04x}", c as u32)?,
            c => f.write_char(c)?,
        }
    }
    f.write_char('"')
}

/// `text.parse::<Value>()`
impl std::str::FromStr for Value {
    type Err = std::io::Error;
    fn from_str(text: &str) -> std::result::Result<Value, std::io::Error> {
        let mut r = Reader { bytes: text.as_bytes(), at: 0 };
        let v = r.value(0);
        r.space();
        v.filter(|_| r.at == text.len()).ok_or_else(|| std::io::Error::new(std::io::ErrorKind::InvalidData, format!("this isn't JSON, at byte {}", r.at)))
    }
}

struct Reader<'a> { bytes: &'a [u8], at: usize }

impl Reader<'_> {
    fn next(&self) -> u8 { self.bytes.get(self.at).copied().unwrap_or(0) }
    fn space(&mut self) { while matches!(self.next(), b' ' | b'\n' | b'\r' | b'\t') { self.at += 1 } }
    fn take(&mut self, word: &str) -> bool { let there = self.bytes[self.at..].starts_with(word.as_bytes()); if there { self.at += word.len() } there }

    fn value(&mut self, depth: u32) -> Option<Value> {
        if depth > 200 { return None }
        self.space();
        match self.next() {
            b'n' => self.take("null").then_some(Value::Null),
            b't' => self.take("true").then_some(Value::Bool(true)),
            b'f' => self.take("false").then_some(Value::Bool(false)),
            b'"' => self.string().map(Value::String),
            b'[' => {
                self.at += 1;
                let mut all = Vec::new();
                self.space();
                if self.take("]") { return Some(Value::List(all)) }
                loop {
                    all.push(self.value(depth + 1)?);
                    self.space();
                    if self.take("]") { return Some(Value::List(all)) }
                    if !self.take(",") { return None }
                }
            }
            b'{' => {
                self.at += 1;
                let mut all = Value::Object(Vec::new());
                self.space();
                if self.take("}") { return Some(all) }
                loop {
                    self.space();
                    let key = self.string()?;
                    self.space();
                    if !self.take(":") { return None }
                    let value = self.value(depth + 1)?;
                    all.set(&key, value);
                    self.space();
                    if self.take("}") { return Some(all) }
                    if !self.take(",") { return None }
                }
            }
            b'-' | b'0'..=b'9' => {
                let start = self.at;
                while matches!(self.next(), b'-' | b'+' | b'.' | b'e' | b'E' | b'0'..=b'9') { self.at += 1 }
                std::str::from_utf8(&self.bytes[start..self.at]).ok()?.parse().ok().map(Value::Number)
            }
            _ => None,
        }
    }

    fn hex(&mut self) -> Option<u32> {
        let four = std::str::from_utf8(self.bytes.get(self.at..self.at + 4)?).ok()?;
        self.at += 4;
        u32::from_str_radix(four, 16).ok()
    }

    fn string(&mut self) -> Option<String> {
        if !self.take("\"") { return None }
        let mut out = String::new();
        loop {
            let start = self.at;
            while !matches!(self.next(), b'"' | b'\\' | 0..=31) { self.at += 1 }
            out.push_str(std::str::from_utf8(&self.bytes[start..self.at]).ok()?);
            if self.take("\"") { return Some(out) }
            if !self.take("\\") { return None }
            let c = self.next();
            self.at += 1;
            out.push(match c {
                b'"' | b'\\' | b'/' => c as char,
                b'n' => '\n', b't' => '\t', b'r' => '\r', b'b' => '\u{8}', b'f' => '\u{c}',
                b'u' => {
                    let mut code = self.hex()?;
                    // Two halves make one character. Half of one is no text.
                    if (0xd800..0xdc00).contains(&code) && self.take("\\u") {
                        let low = self.hex()?;
                        code = if (0xdc00..0xe000).contains(&low) { 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00) } else { 0xfffd };
                    }
                    char::from_u32(code).unwrap_or('\u{fffd}')
                }
                _ => return None,
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_is_read_is_written_the_same() {
        for text in [r#"{"b":1,"a":[true,null,"x\"\\\ny"],"c":{"d":-1.5}}"#, "[]", "{}", "1766534400000", r#""é𝄞""#] {
            assert_eq!(text.parse::<Value>().unwrap().to_string(), text);
        }
        assert_eq!(r#" [ "\ud834\udd1e" , "\ud834" , 1e3 ] "#.parse::<Value>().unwrap().to_string(), "[\"𝄞\",\"\u{fffd}\",1000]");
    }

    #[test]
    fn what_is_wrong_is_no_value() {
        for text in ["", "{", "[1,]", "{\"a\"}", "tru", "\"a", "1 2", "\"\\x\"", "-", "\"\\u12\""] { assert!(text.parse::<Value>().is_err(), "{text}") }
        assert!("[".repeat(100_000).parse::<Value>().is_err());
    }
}
