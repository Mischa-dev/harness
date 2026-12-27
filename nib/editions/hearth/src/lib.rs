//! Hearth: one opinion about what a personal assistant should be.
//!
//! It is the official assistant plus parts, each a file here or a crate of
//! its own. Take a line out of [`edition`] and that part is gone, along with
//! its tools, its text in requests and its background work.

mod board;
mod briefs;
mod files;
mod own_context;
mod research;

use std::path::Path;

pub use board::Board;
pub use briefs::Briefs;
pub use files::Files;
pub use own_context::OwnContext;
pub use research::Research;

pub fn edition(home: &Path) -> nib::Edition {
    let mut edition = nib::Edition::standard()
        .context("passages", nib_passages::Passages::default())
        .context("own", OwnContext::new(home))
        .part(Board)
        .part(Briefs)
        .part(Files)
        .part(Research)
        .part(nib_mcp::Mcp::new())
        .part(nib_web::Web);
    edition.name = "hearth".into();
    edition.version = env!("CARGO_PKG_VERSION").into();
    edition
}
