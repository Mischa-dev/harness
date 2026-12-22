use std::{sync::Arc, time::Duration};

use async_trait::async_trait;
use nib::{Assistant, Config, Desk, Part, Show};
use nib_model::ToolSpec;
use nib_turn::{Effect, Output, Tool, ToolError, ToolResult, tool::check};
use rmcp::{
    ServiceError,
    model::{CallToolRequestParams, CallToolResult, ContentBlock},
};
use serde_json::Value;

use crate::{
    review::{Chosen, chosen},
    server::Pool,
    settings::Reach,
    text::{Cleaner, clip},
};

const MOST_DATA: usize = 256 * 1024;
const MOST_VIEW: usize = 16 * 1024;
const MOST_ERROR: usize = 2000;

/// Tools the owner chose from MCP servers. Its feature name is `mcp`.
pub struct Mcp {
    pool: Arc<Pool>,
    limit: Duration,
}

impl Default for Mcp {
    fn default() -> Self {
        Self::new()
    }
}

impl Mcp {
    pub fn new() -> Self {
        Self::with_limits(Duration::from_secs(60), Duration::from_secs(300))
    }
    /// How long one call may take, and how long an unused server keeps running.
    pub fn with_limits(call: Duration, idle: Duration) -> Self {
        Self { pool: Arc::new(Pool::new(idle)), limit: call }
    }
}

#[async_trait]
impl Part for Mcp {
    fn name(&self) -> &str {
        "mcp"
    }
    fn about(&self) -> &str {
        "uses tools you chose from local MCP servers, which run as you"
    }
    fn tools(&self, desk: &Arc<Desk>) -> Vec<Arc<dyn Tool>> {
        let (ready, problems) = chosen(&desk.config);
        for problem in problems {
            desk.client.show(Show::Notice(&problem));
        }
        let tool = |chosen| Remote { chosen, config: desk.config.clone(), pool: self.pool.clone(), limit: self.limit };
        ready.into_iter().map(|c| Arc::new(tool(c)) as Arc<dyn Tool>).collect()
    }
    async fn command(&self, assistant: &Arc<Assistant>, arguments: &[String]) -> Result<(), String> {
        crate::command::run(assistant, arguments).await
    }
}

struct Remote {
    chosen: Chosen,
    config: Arc<Config>,
    pool: Arc<Pool>,
    limit: Duration,
}

#[async_trait]
impl Tool for Remote {
    fn spec(&self) -> ToolSpec {
        let tool = &self.chosen.tool;
        ToolSpec {
            name: self.chosen.name.clone(),
            description: tool.description.clone(),
            parameters: tool.schema.clone(),
        }
    }
    fn effect(&self) -> Effect {
        self.chosen.effect.into()
    }

    async fn call(&self, arguments: Value) -> ToolResult {
        let Chosen { tool, server, entry, .. } = &self.chosen;
        check(&tool.schema, &arguments).map_err(ToolError::Arguments)?;
        let Value::Object(arguments) = arguments else {
            return Err(ToolError::Arguments("the arguments should be an object".into()));
        };
        let live = self.pool.get(&self.config, server, entry).await.map_err(|e| ToolError::Failed(e.to_string()))?;
        if live.tools.get(&tool.name) != Some(&tool.hash) {
            return Err(ToolError::Failed(format!(
                "{} from {server} has changed, so it was not called. The owner has to review it again",
                tool.name
            )));
        }

        let request = CallToolRequestParams::new(tool.name.clone()).with_arguments(arguments);
        // The SDK tells the server to cancel when this future is dropped, by
        // our timeout or by the assistant.
        let answer = tokio::time::timeout(self.limit, live.service.peer().call_tool(request)).await;
        live.touch();
        match answer {
            Ok(Ok(result)) => self.read(&live.cleaner, result),
            Ok(Err(ServiceError::McpError(e))) => Err(self.said(&live.cleaner, &e.message)),
            Ok(Err(e)) => {
                Err(self.lost(&format!("no usable answer came back ({})", live.cleaner.text(&e.to_string()))))
            }
            Err(_) => Err(self.lost(&format!("it did not answer within {:?}", self.limit))),
        }
    }
}

impl Remote {
    /// The server says the call failed.
    fn said(&self, cleaner: &Cleaner, text: &str) -> ToolError {
        ToolError::Failed(format!("the {} server said: {}", self.chosen.server, clip(&cleaner.text(text), MOST_ERROR)))
    }

    /// The call was sent and we do not know how it went.
    fn lost(&self, why: &str) -> ToolError {
        let why = format!("{}: {why}", self.chosen.server);
        match self.chosen.effect {
            Reach::Read => ToolError::Failed(why),
            Reach::Act => ToolError::Uncertain(why),
        }
    }

    fn read(&self, cleaner: &Cleaner, result: CallToolResult) -> ToolResult {
        let mut whole = true;
        let mut parts = vec![];
        for block in result.content {
            if !matches!(block, ContentBlock::Text(_)) {
                whole = false;
            }
            parts.push(match block {
                ContentBlock::Text(t) => cleaner.text(&t.text),
                ContentBlock::Image(i) => cleaner.text(&format!("[an image ({}) nib cannot read]", i.mime_type)),
                ContentBlock::Audio(a) => cleaner.text(&format!("[a sound ({}) nib cannot read]", a.mime_type)),
                ContentBlock::Resource(_) => "[an attached resource nib cannot read]".into(),
                ContentBlock::ResourceLink(r) => cleaner.text(&format!("[a link nib did not open: {}]", r.uri)),
                _ => "[something nib cannot read]".into(),
            });
        }
        let text = parts.join("\n");
        let structured = result.structured_content.map(|v| cleaner.value(v));
        if result.is_error == Some(true) {
            let text = if text.is_empty() { structured.map_or("nothing more".into(), |v| v.to_string()) } else { text };
            return Err(self.said(cleaner, &text));
        }

        if let Some(schema) = &self.chosen.tool.output {
            let value = structured.as_ref().ok_or_else(|| self.lost("it answered without the promised data"))?;
            check(schema, value).map_err(|e| self.lost(&format!("its answer has the wrong shape ({e})")))?;
        }
        let data = match structured {
            Some(value) => {
                let size = value.to_string().len();
                if size > MOST_DATA {
                    return Err(self.lost(&format!("its answer is {size} bytes, above the limit of {MOST_DATA}")));
                }
                value
            }
            None => {
                whole &= text.len() <= MOST_DATA;
                clip(&text, MOST_DATA).into()
            }
        };
        let view = if text.is_empty() { data.to_string() } else { text };
        let output = Output::data(data).view(clip(&view, MOST_VIEW));
        Ok(if whole { output } else { output.partial() })
    }
}
