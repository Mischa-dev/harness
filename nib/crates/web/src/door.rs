//! Who gets in.
//!
//! The token travels in the part of the link after `#`, which browsers never
//! send, and then in a header. It is not a cookie, because a browser gives the
//! cookies of 127.0.0.1 to every other server on this computer, whatever its
//! port. A header also means no other site can make a request count.

use std::path::Path;

use axum::{
    extract::{Request, State},
    http::{HeaderMap, HeaderName, HeaderValue, Method, StatusCode, header},
    middleware::Next,
    response::{IntoResponse, Response},
};
use nib::{config::replace, store::owner_only};
use subtle::ConstantTimeEq;

use crate::{api::OPEN, hub::Hub};

const FILE: &str = "web-token";

/// This installation's token, made the first time it is needed. It is a file
/// of its own so that `nib backup` does not copy it.
pub fn token(home: &Path) -> Result<String, String> {
    if let Some(token) = read(home) {
        return Ok(token);
    }
    new_token(home)?;
    read(home).ok_or_else(|| "could not read back the token for the page".into())
}

pub fn new_token(home: &Path) -> Result<(), String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| format!("this computer gave no random numbers: {e}"))?;
    let text: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    let path = home.join(FILE);
    replace(&path, &text)?;
    owner_only(&path);
    Ok(())
}

/// A damaged or emptied file is no token at all, never one that is easy to guess.
fn read(home: &Path) -> Option<String> {
    let text = std::fs::read_to_string(home.join(FILE)).ok()?;
    let text = text.trim();
    (text.len() == 64 && text.bytes().all(|b| b.is_ascii_hexdigit())).then(|| text.to_string())
}

/// Read every time, so that `nib web new` shuts out the old address at once.
fn has_token(home: &Path, headers: &HeaderMap) -> bool {
    let given = one(headers, &header::AUTHORIZATION).and_then(|v| v.strip_prefix("Bearer "));
    let (Some(given), Some(token)) = (given, read(home)) else { return false };
    given.as_bytes().ct_eq(token.as_bytes()).into()
}

/// A header that appears exactly once.
fn one<'a>(headers: &'a HeaderMap, name: &HeaderName) -> Option<&'a str> {
    let mut all = headers.get_all(name).iter();
    let first = all.next()?;
    all.next().is_none().then(|| first.to_str().ok()).flatten()
}

#[derive(Clone)]
pub struct Door {
    pub hub: std::sync::Arc<Hub>,
    pub port: u16,
}

impl Door {
    fn refuse(&self, request: &Request) -> Option<(StatusCode, &'static str)> {
        let headers = request.headers();
        // A site that points its own name at 127.0.0.1 still sends that name.
        let names = [format!("127.0.0.1:{}", self.port), format!("localhost:{}", self.port)];
        let Some(host) = one(headers, &header::HOST).filter(|h| names.iter().any(|n| n == h)) else {
            return Some((StatusCode::FORBIDDEN, "open this page at the address `nib web` prints"));
        };
        let reads = matches!(*request.method(), Method::GET | Method::HEAD);
        let own = one(headers, &header::ORIGIN).is_some_and(|o| o.strip_prefix("http://") == Some(host));
        if !own && (!reads || headers.contains_key(header::ORIGIN)) {
            return Some((StatusCode::FORBIDDEN, "this request came from another page"));
        }
        // Everything needs the token unless it is listed, so a new route starts closed.
        if !(reads && OPEN.contains(&request.uri().path())) && !has_token(&self.hub.assistant.store.home, headers) {
            return Some((StatusCode::UNAUTHORIZED, "open the page with the address `nib web` prints"));
        }
        None
    }
}

pub async fn guard(State(door): State<Door>, request: Request, next: Next) -> Response {
    let mut response = match door.refuse(&request) {
        Some(refusal) => refusal.into_response(),
        None => next.run(request).await,
    };
    let headers = response.headers_mut();
    for (name, value) in [
        (header::CONTENT_SECURITY_POLICY, POLICY),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        (header::REFERRER_POLICY, "no-referrer"),
        (header::CACHE_CONTROL, "no-store"),
        (header::X_FRAME_OPTIONS, "DENY"),
        (HeaderName::from_static("cross-origin-opener-policy"), "same-origin"),
        (HeaderName::from_static("cross-origin-resource-policy"), "same-origin"),
    ] {
        headers.insert(name, HeaderValue::from_static(value));
    }
    response
}

/// Only the page's own files, no inline script or style, no images from
/// anywhere else, and no way to turn text into markup.
const POLICY: &str = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; \
                      base-uri 'none'; form-action 'none'; frame-ancestors 'none'; \
                      require-trusted-types-for 'script'; trusted-types 'none'";
