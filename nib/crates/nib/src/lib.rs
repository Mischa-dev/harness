//! A personal assistant, as a library an edition can compose.
//!
//! [`Edition`] holds the replaceable parts. [`Assistant`] runs turns with
//! them. [`cli::main`] is the whole command line over any edition.

pub mod assistant;
pub mod cli;
pub mod config;
pub mod evidence;
pub mod offline;
pub mod outbox;
pub mod pack;
pub mod part;
pub mod parts;
pub mod reminders;
pub mod setup;
pub mod store;
pub mod term;
pub mod when;

pub use assistant::{Assistant, Chat, History, Outcome, Report};
pub use config::Config;
pub use part::{Answer, Client, Desk, Edition, Part, Question, Quiet, Show};
pub use store::Store;
