//! The features of the official edition. Each is a [`Part`] like any other.

mod code;
mod history;
mod messages;
mod notes;
mod reminders;
mod skills;
#[cfg(feature = "telegram")]
pub mod telegram;

pub use code::{Code, CodeResult, Helper, ScriptLimits, run_script};
pub use history::History;
pub use messages::{Messages, deliver_approved};
pub use notes::Notes;
pub use reminders::Reminders;
pub use skills::{Skill, Skills, catalog, find_skills, read_skill, suggestion};

use std::sync::Arc;

use async_trait::async_trait;
use nib_model::ToolSpec;
use nib_turn::{Effect, Tool, ToolResult};
use serde_json::Value;

use crate::part::{Desk, Part};

pub fn standard() -> Vec<Arc<dyn Part>> {
    vec![
        Arc::new(Notes),
        Arc::new(History),
        Arc::new(Reminders),
        Arc::new(Messages),
        Arc::new(Skills),
        Arc::new(Code),
        #[cfg(feature = "telegram")]
        Arc::new(telegram::Telegram),
    ]
}

/// A tool whose work needs the desk. `run` gets the desk and the arguments.
pub fn desk_tool<F, Fut>(desk: &Arc<Desk>, spec: ToolSpec, effect: Effect, run: F) -> Arc<dyn Tool>
where
    F: Fn(Arc<Desk>, Value) -> Fut + Send + Sync + 'static,
    Fut: Future<Output = ToolResult> + Send + 'static,
{
    struct DeskTool<F> {
        desk: Arc<Desk>,
        spec: ToolSpec,
        effect: Effect,
        run: F,
    }
    #[async_trait]
    impl<F, Fut> Tool for DeskTool<F>
    where
        F: Fn(Arc<Desk>, Value) -> Fut + Send + Sync,
        Fut: Future<Output = ToolResult> + Send,
    {
        fn spec(&self) -> ToolSpec {
            self.spec.clone()
        }
        fn effect(&self) -> Effect {
            self.effect
        }
        async fn call(&self, arguments: Value) -> ToolResult {
            (self.run)(self.desk.clone(), arguments).await
        }
    }
    Arc::new(DeskTool { desk: desk.clone(), spec, effect, run })
}

pub fn spec(name: &str, description: &str, parameters: &[(&str, Value)]) -> ToolSpec {
    ToolSpec { name: name.into(), description: description.into(), parameters: nib_turn::tool::object(parameters) }
}

fn text<'a>(arguments: &'a Value, key: &str) -> &'a str {
    arguments[key].as_str().unwrap_or("").trim()
}
