//! Tools: a stable name, a description, typed arguments, and a bounded result.
//!
//! Who may *discover* or *call* a tool is not decided here. The caller filters
//! [`Toolbox::specs`] and checks each call before [`Toolbox::dispatch`].

use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::sync::Arc;
use tern_model::{BoxFuture, Cancel, ToolCall, ToolSpec};

/// Largest result a tool may return to the model, in bytes. Longer results are cut and flagged.
pub const MAX_RESULT_BYTES: usize = 16 * 1024;

/// What a tool knows about the call it is serving.
#[derive(Clone, Debug, Default)]
pub struct ToolCtx {
    /// The identity on whose behalf the call runs. Set by the host, never by the model.
    pub principal: String,
    /// Provenance the host attaches to anything this call creates (e.g. `msg:42`).
    pub origin: String,
    /// Where replies for this conversation are delivered (e.g. `inbox`, `telegram:42`).
    pub channel: String,
    pub cancel: Cancel,
}

/// The outcome of one call: a structured value, or an explicit failure.
pub type ToolResult = Result<Value, String>;

pub trait Tool: Send + Sync {
    fn spec(&self) -> ToolSpec;
    fn call<'a>(&'a self, ctx: &'a ToolCtx, args: Value) -> BoxFuture<'a, ToolResult>;
}

/// A tool from a plain function. One function is enough for a calculation.
pub struct FnTool<F> {
    spec: ToolSpec,
    f: F,
}

/// Build a tool whose arguments deserialize into `A`.
pub fn tool<A, F>(
    name: &str,
    description: &str,
    parameters: Value,
    f: F,
) -> FnTool<impl Fn(&ToolCtx, Value) -> ToolResult + Send + Sync>
where
    A: DeserializeOwned,
    F: Fn(&ToolCtx, A) -> ToolResult + Send + Sync,
{
    FnTool {
        spec: ToolSpec {
            name: name.into(),
            description: description.into(),
            parameters,
        },
        f: move |ctx: &ToolCtx, v: Value| {
            let a: A = serde_json::from_value(v).map_err(|e| format!("invalid arguments: {e}"))?;
            f(ctx, a)
        },
    }
}

impl<F: Fn(&ToolCtx, Value) -> ToolResult + Send + Sync> Tool for FnTool<F> {
    fn spec(&self) -> ToolSpec {
        self.spec.clone()
    }
    fn call<'a>(&'a self, ctx: &'a ToolCtx, args: Value) -> BoxFuture<'a, ToolResult> {
        let r = (self.f)(ctx, args);
        Box::pin(async move { r })
    }
}

/// What the model gets back for one call.
#[derive(Clone, Debug, PartialEq)]
pub struct Reply {
    pub call_id: String,
    pub content: String,
    pub is_error: bool,
    pub truncated: bool,
}

impl Reply {
    pub fn error(call_id: &str, msg: impl Into<String>) -> Self {
        Reply {
            call_id: call_id.into(),
            content: msg.into(),
            is_error: true,
            truncated: false,
        }
    }
}

/// A set of tools with argument validation. No policy: see module docs.
#[derive(Clone, Default)]
pub struct Toolbox {
    tools: BTreeMap<String, Arc<dyn Tool>>,
}

impl Toolbox {
    pub fn new() -> Self {
        Self::default()
    }
    pub fn add(&mut self, t: impl Tool + 'static) -> &mut Self {
        self.add_arc(Arc::new(t))
    }
    pub fn add_arc(&mut self, t: Arc<dyn Tool>) -> &mut Self {
        self.tools.insert(t.spec().name, t);
        self
    }
    pub fn remove(&mut self, name: &str) {
        self.tools.remove(name);
    }
    pub fn get(&self, name: &str) -> Option<&Arc<dyn Tool>> {
        self.tools.get(name)
    }
    pub fn names(&self) -> Vec<String> {
        self.tools.keys().cloned().collect()
    }
    /// Specs for the tools `visible` admits.
    pub fn specs(&self, visible: impl Fn(&str) -> bool) -> Vec<ToolSpec> {
        self.tools
            .values()
            .map(|t| t.spec())
            .filter(|s| visible(&s.name))
            .collect()
    }
    /// Validate and run one call. Unknown tools and invalid arguments never run.
    pub async fn dispatch(&self, ctx: &ToolCtx, call: &ToolCall) -> Reply {
        self.dispatch_within(ctx, call, MAX_RESULT_BYTES).await
    }
    /// [`dispatch`](Self::dispatch) with a different result ceiling, for callers
    /// whose results never reach the model directly (a Code Mode script).
    pub async fn dispatch_within(&self, ctx: &ToolCtx, call: &ToolCall, max_bytes: usize) -> Reply {
        let Some(t) = self.tools.get(&call.name) else {
            return Reply::error(&call.id, format!("no tool named {}", call.name));
        };
        if let Err(e) = validate(&t.spec().parameters, &call.arguments) {
            return Reply::error(&call.id, format!("invalid arguments: {e}"));
        }
        if ctx.cancel.is_cancelled() {
            return Reply::error(&call.id, "stopped before this call ran");
        }
        match t.call(ctx, call.arguments.clone()).await {
            Ok(v) => bounded(&call.id, render(&v), false, max_bytes),
            Err(e) => bounded(&call.id, e, true, max_bytes),
        }
    }
}

fn render(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

fn bounded(id: &str, mut s: String, is_error: bool, max: usize) -> Reply {
    let truncated = s.len() > max;
    if truncated {
        let mut cut = max;
        while !s.is_char_boundary(cut) {
            cut -= 1;
        }
        s.truncate(cut);
        s.push_str("\n[truncated]");
    }
    Reply {
        call_id: id.into(),
        content: s,
        is_error,
        truncated,
    }
}

/// Validate a value against the JSON Schema subset tools use:
/// `type`, `properties`, `required`, `enum`, `items`, `additionalProperties: false`,
/// `minimum`/`maximum`, `maxLength`.
pub fn validate(schema: &Value, v: &Value) -> Result<(), String> {
    validate_at(schema, v, "$")
}

fn validate_at(schema: &Value, v: &Value, path: &str) -> Result<(), String> {
    let Some(s) = schema.as_object() else {
        return Ok(());
    };
    if let Some(t) = s.get("type").and_then(Value::as_str) {
        let ok = match t {
            "object" => v.is_object(),
            "array" => v.is_array(),
            "string" => v.is_string(),
            "integer" => v.is_i64() || v.is_u64(),
            "number" => v.is_number(),
            "boolean" => v.is_boolean(),
            "null" => v.is_null(),
            _ => true,
        };
        if !ok {
            return Err(format!("{path} should be {t}"));
        }
    }
    if let Some(e) = s.get("enum").and_then(Value::as_array)
        && !e.contains(v)
    {
        return Err(format!("{path} must be one of {}", Value::Array(e.clone())));
    }
    if let (Some(n), Some(min)) = (v.as_f64(), s.get("minimum").and_then(Value::as_f64))
        && n < min
    {
        return Err(format!("{path} below minimum {min}"));
    }
    if let (Some(n), Some(max)) = (v.as_f64(), s.get("maximum").and_then(Value::as_f64))
        && n > max
    {
        return Err(format!("{path} above maximum {max}"));
    }
    if let (Some(st), Some(m)) = (v.as_str(), s.get("maxLength").and_then(Value::as_u64))
        && st.chars().count() as u64 > m
    {
        return Err(format!("{path} longer than {m}"));
    }
    if let Some(obj) = v.as_object() {
        let props = s.get("properties").and_then(Value::as_object);
        if let Some(req) = s.get("required").and_then(Value::as_array) {
            for r in req.iter().filter_map(Value::as_str) {
                if !obj.contains_key(r) {
                    return Err(format!("{path}.{r} is required"));
                }
            }
        }
        for (k, val) in obj {
            match props.and_then(|p| p.get(k)) {
                Some(ps) => validate_at(ps, val, &format!("{path}.{k}"))?,
                None if s.get("additionalProperties") == Some(&json!(false)) => {
                    return Err(format!("{path}.{k} is not allowed"));
                }
                None => {}
            }
        }
    }
    if let (Some(arr), Some(items)) = (v.as_array(), s.get("items")) {
        for (i, x) in arr.iter().enumerate() {
            validate_at(items, x, &format!("{path}[{i}]"))?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    #[derive(Deserialize)]
    struct Add {
        a: f64,
        b: f64,
    }

    fn adder() -> impl Tool {
        tool::<Add, _>(
            "add",
            "Add two numbers.",
            json!({"type":"object","properties":{"a":{"type":"number"},"b":{"type":"number"}},"required":["a","b"],"additionalProperties":false}),
            |_, a| Ok(json!(a.a + a.b)),
        )
    }

    fn block_on<F: std::future::Future>(f: F) -> F::Output {
        // Tools here are synchronous; a single poll completes them.
        let mut f = std::pin::pin!(f);
        let w = std::task::Waker::noop();
        match f.as_mut().poll(&mut std::task::Context::from_waker(w)) {
            std::task::Poll::Ready(v) => v,
            std::task::Poll::Pending => panic!("pending"),
        }
    }

    #[test]
    fn a_tool_runs_without_any_model() {
        let mut tb = Toolbox::new();
        tb.add(adder());
        let call = ToolCall {
            id: "1".into(),
            name: "add".into(),
            arguments: json!({"a":2,"b":3}),
        };
        let r = block_on(tb.dispatch(&ToolCtx::default(), &call));
        assert_eq!(r.content, "5.0");
        assert!(!r.is_error);
    }

    #[test]
    fn invalid_or_unknown_calls_never_run() {
        let mut tb = Toolbox::new();
        tb.add(adder());
        for (name, args) in [
            ("add", json!({"a":2})),
            ("add", json!({"a":2,"b":"x"})),
            ("add", json!({"a":1,"b":2,"c":3})),
            ("nope", json!({})),
        ] {
            let call = ToolCall {
                id: "1".into(),
                name: name.into(),
                arguments: args,
            };
            let r = block_on(tb.dispatch(&ToolCtx::default(), &call));
            assert!(r.is_error, "{r:?}");
        }
    }

    #[test]
    fn a_stopped_context_runs_nothing() {
        let mut tb = Toolbox::new();
        tb.add(adder());
        let ctx = ToolCtx::default();
        ctx.cancel.cancel();
        let call = ToolCall {
            id: "1".into(),
            name: "add".into(),
            arguments: json!({"a":2,"b":3}),
        };
        assert!(block_on(tb.dispatch(&ctx, &call)).is_error);
    }

    #[test]
    fn big_results_are_cut_and_flagged() {
        let r = bounded("x", "é".repeat(MAX_RESULT_BYTES), false, MAX_RESULT_BYTES);
        assert!(r.truncated && r.content.ends_with("[truncated]"));
    }
}
