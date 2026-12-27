//! An ordinary agent turn in three separate pieces.
//!
//! - [`tool`]: describe, validate and call a function. No model needed.
//! - [`context`]: choose what a model sees. No model needed unless it summarizes.
//! - [`driver`]: decide what happens next. The default is a short loop.
//!
//! There is no provider, store, client or script runtime in here.

pub mod context;
pub mod driver;
pub mod tool;

pub use context::{Brief, Context, Derived, Kind, Material, Now, Passage, Selection, Standard};
pub use driver::{Driver, Halt, Host, Loop, Plain};
pub use tool::{Effect, Output, Tool, ToolError, ToolResult, Tools, function};
