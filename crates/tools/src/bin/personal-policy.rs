//! Private line protocol with the personal assistant host. Only the host
//! supplies tool schemas, scope and grant class. The model supplies arguments.
use async_trait::async_trait;
use harness_core::FakeClock;
use harness_providers::{ToolCall, ToolSpec};
use harness_tools::{
    Effect, ExecOutcome, Policy, PolicyExecutor, Tool, ToolContext, ToolError, ToolOutput,
};
use serde::Deserialize;
use serde_json::Value;
use std::{
    io::{self, BufRead, Write},
    sync::Arc,
};

#[derive(Deserialize)]
struct Request {
    name: String,
    parameters: Value,
    args: Value,
    grant: String,
    now: i64,
}

struct Dispatch {
    spec: ToolSpec,
    grant: String,
}

#[async_trait]
impl Tool for Dispatch {
    fn spec(&self) -> ToolSpec {
        self.spec.clone()
    }
    fn effects(&self, args: &Value) -> Result<Vec<Effect>, ToolError> {
        let name = self.spec.name.as_str();
        let deny = || ToolError::InvalidArguments("unsupported dispatch".into());
        let mut effects = vec![Effect::Action { name: name.into() }];
        match (self.grant.as_str(), name) {
            ("project" | "private", "project_memory" | "tasks" | "task")
            | (
                "private",
                "responsibilities" | "job_result" | "delegate_task" | "find_tools" | "use_tool"
                | "web_search" | "history" | "recall" | "remember" | "delegate" | "schedule"
                | "propose_skill",
            )
            | ("read", "feed" | "mcp_read")
            | ("approved", "skill" | "schedule") => (),
            ("approved", "launch" | "mcp") | ("owner", "notify") => {
                effects.push(Effect::SendMessage {
                    conversation: name.into(),
                })
            }
            ("private", "files") => effects.push(Effect::ReadPath(".".into())),
            ("private", "read_file" | "write_file") => {
                let write = name == "write_file";
                let path = args[if write { "name" } else { "id" }]
                    .as_str()
                    .ok_or_else(deny)?;
                if path.is_empty() || path.contains(['/', '\\']) || matches!(path, "." | "..") {
                    return Err(deny());
                }
                effects.push(if write {
                    Effect::WritePath(path.into())
                } else {
                    Effect::ReadPath(path.into())
                });
            }
            _ => return Err(deny()),
        }
        Ok(effects)
    }
    // Dispatch the validated payload over the private pipe. The host binds
    // each response to the single pending callback for that request.
    async fn run(&self, args: &Value, _: &ToolContext<'_>) -> Result<ToolOutput, ToolError> {
        Ok(ToolOutput::text(args.to_string()))
    }
}

async fn dispatch(executor: &mut PolicyExecutor, clock: &FakeClock, line: &str) -> Option<String> {
    let req: Request = serde_json::from_str(line).ok()?;
    clock.set(
        time::OffsetDateTime::from_unix_timestamp_nanos(i128::from(req.now) * 1_000_000).ok()?,
    );
    if req.grant == "owner" && req.name == "resume" {
        executor.resume();
        return Some("{}".into());
    }
    let call = ToolCall {
        id: String::new(),
        name: req.name.clone(),
        arguments: req.args,
    };
    executor.register(Box::new(Dispatch {
        spec: ToolSpec {
            name: req.name,
            parameters: req.parameters,
            description: String::new(),
        },
        grant: req.grant,
    }));
    match executor.execute(&call).await {
        ExecOutcome::Ran(out) => Some(out.content),
        _ => None,
    }
}
#[tokio::main(flavor = "current_thread")]
async fn main() -> io::Result<()> {
    // Mirror the trusted host clock so replay and live operation share deadlines.
    let clock = Arc::new(FakeClock::at_default_start());
    let mut exec = PolicyExecutor::new(
        Policy::conservative(std::env::current_dir()?),
        clock.clone(),
    );
    for line in io::stdin().lock().lines() {
        let result = dispatch(&mut exec, &clock, &line?).await;
        writeln!(io::stdout(), "{}", result.as_deref().unwrap_or("null"))?;
    }
    Ok(())
}
