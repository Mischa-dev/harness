//! `tern-turn`: the standard turn, in three separately usable parts.
//!
//! * [`tools`]: expose a local function as a tool and dispatch validated calls.
//!   Usable without a model.
//! * [`context`]: decide what the model sees. Usable on saved material without
//!   a model. The default [`context::Standard`] is one implementation of
//!   [`context::ContextStrategy`], not a required base.
//! * [`driver`]: the loop. [`driver::Standard`] is the obvious ask/run/continue
//!   loop; any [`driver::Driver`] can replace it. Authorization, cancellation
//!   and spending stay with the [`driver::Host`] the caller supplies.
//!
//! Depends only on `tern-model`. No provider, UI, database or script runtime.

pub mod context;
pub mod driver;
pub mod tools;

pub use tern_model as model;
