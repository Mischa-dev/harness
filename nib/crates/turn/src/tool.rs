//! Tools. One function is enough. Nothing here needs a model or an assistant.

use std::{collections::BTreeMap, sync::Arc};

use async_trait::async_trait;
use nib_model::ToolSpec;
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::Value;

/// What calling a tool can do. The tool's author declares it. The host decides
/// what to allow and may treat the claim as untrue.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Effect {
    /// Computes from its arguments. Reads and changes nothing.
    Pure,
    /// Reads the owner's data.
    Read,
    /// Changes the assistant's own records, and can be undone there.
    Keep,
    /// Reaches something outside the assistant, or cannot be undone.
    Act,
}

/// A structured result, plus an optional shorter view for the model.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Output {
    /// What a script or an application consumes.
    pub data: Value,
    /// What the model reads. Defaults to `data` as JSON.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub view: Option<String>,
    /// False when the tool could not read everything it was asked for.
    pub complete: bool,
}

impl Output {
    pub fn data(data: Value) -> Self {
        Self { data, view: None, complete: true }
    }
    pub fn view(mut self, view: impl Into<String>) -> Self {
        self.view = Some(view.into());
        self
    }
    pub fn partial(mut self) -> Self {
        self.complete = false;
        self
    }
    /// The text for the model. An incomplete result always says so.
    pub fn for_model(&self) -> String {
        let text = self.view.clone().unwrap_or_else(|| match &self.data {
            Value::String(s) => s.clone(),
            other => other.to_string(),
        });
        if self.complete { text } else { format!("INCOMPLETE RESULT, some data could not be read. {text}") }
    }
}

/// Why a call produced no result.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "why", content = "message", rename_all = "snake_case")]
pub enum ToolError {
    /// No such tool in this run.
    Unknown(String),
    /// The arguments did not match the tool's schema.
    Arguments(String),
    /// The host refused it.
    Denied(String),
    /// The run was stopped.
    Stopped,
    /// The tool tried and failed. Nothing happened.
    Failed(String),
    /// The tool may or may not have taken effect. Do not repeat it blindly.
    Uncertain(String),
}

impl std::fmt::Display for ToolError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Unknown(name) => write!(f, "there is no tool called {name}"),
            Self::Arguments(why) => write!(f, "the arguments were rejected: {why}"),
            Self::Denied(why) => write!(f, "not allowed: {why}"),
            Self::Stopped => write!(f, "stopped before it ran"),
            Self::Failed(why) => write!(f, "failed: {why}"),
            Self::Uncertain(why) => write!(f, "the outcome is unknown, it may have taken effect: {why}"),
        }
    }
}

impl std::error::Error for ToolError {}

pub type ToolResult = Result<Output, ToolError>;

#[async_trait]
pub trait Tool: Send + Sync {
    fn spec(&self) -> ToolSpec;
    fn effect(&self) -> Effect;
    /// The shape of `Output::data` as a TypeScript type, for scripts.
    fn returns(&self) -> Option<String> {
        None
    }
    /// Arguments have already been checked against the schema.
    async fn call(&self, arguments: Value) -> ToolResult;
}

/// Turn a plain function into a tool. `parameters` lists the argument
/// properties. A name that starts with `?` is optional.
pub fn function<A, F>(
    name: &str,
    description: &str,
    effect: Effect,
    parameters: &[(&str, Value)],
    f: F,
) -> Arc<dyn Tool>
where
    A: DeserializeOwned,
    F: Fn(A) -> ToolResult + Send + Sync + 'static,
{
    struct Function<F> {
        spec: ToolSpec,
        effect: Effect,
        f: F,
    }
    #[async_trait]
    impl<F: Fn(Value) -> ToolResult + Send + Sync> Tool for Function<F> {
        fn spec(&self) -> ToolSpec {
            self.spec.clone()
        }
        fn effect(&self) -> Effect {
            self.effect
        }
        async fn call(&self, arguments: Value) -> ToolResult {
            (self.f)(arguments)
        }
    }
    let spec = ToolSpec { name: name.into(), description: description.into(), parameters: object(parameters) };
    Arc::new(Function {
        spec,
        effect,
        f: move |value| f(serde_json::from_value(value).map_err(|e| ToolError::Arguments(e.to_string()))?),
    })
}

/// A JSON Schema object from `(name, schema)` pairs. `?name` is optional.
pub fn object(parameters: &[(&str, Value)]) -> Value {
    let required: Vec<&str> = parameters.iter().map(|(n, _)| *n).filter(|n| !n.starts_with('?')).collect();
    let properties: serde_json::Map<String, Value> =
        parameters.iter().map(|(n, s)| (n.trim_start_matches('?').to_string(), s.clone())).collect();
    serde_json::json!({
        "type": "object", "properties": properties, "required": required, "additionalProperties": false
    })
}

/// Tools by name.
#[derive(Clone, Default)]
pub struct Tools(BTreeMap<String, Arc<dyn Tool>>);

impl Tools {
    pub fn new(tools: impl IntoIterator<Item = Arc<dyn Tool>>) -> Self {
        Self(tools.into_iter().map(|t| (t.spec().name, t)).collect())
    }
    /// Refuses a second tool with the same name instead of replacing it.
    pub fn add(&mut self, tool: Arc<dyn Tool>) -> Result<(), String> {
        let name = tool.spec().name;
        if self.0.contains_key(&name) {
            return Err(format!("two tools are called {name}"));
        }
        self.0.insert(name, tool);
        Ok(())
    }
    pub fn get(&self, name: &str) -> Option<&Arc<dyn Tool>> {
        self.0.get(name)
    }
    pub fn iter(&self) -> impl Iterator<Item = &Arc<dyn Tool>> {
        self.0.values()
    }
    pub fn retain(&mut self, mut keep: impl FnMut(&str, &dyn Tool) -> bool) {
        self.0.retain(|name, tool| keep(name, tool.as_ref()));
    }
    pub fn specs(&self) -> Vec<ToolSpec> {
        self.0.values().map(|t| t.spec()).collect()
    }
    /// Look up, validate and call. For applications that run their own tools.
    pub async fn call(&self, name: &str, arguments: Value) -> ToolResult {
        let tool = self.get(name).ok_or_else(|| ToolError::Unknown(name.into()))?;
        check(&tool.spec().parameters, &arguments).map_err(ToolError::Arguments)?;
        tool.call(arguments).await
    }
}

/// Check a value against the part of JSON Schema that tool arguments use:
/// types, enums, constants, required and unknown properties, array items,
/// numeric and length bounds, and `anyOf`. Anything else is an error, because
/// skipping a constraint silently would let through what the author forbade.
pub fn check(schema: &Value, value: &Value) -> Result<(), String> {
    at(schema, value, "")
}

/// Whether [`check`] understands every keyword in a schema.
pub fn supported(schema: &Value) -> Result<(), String> {
    const KNOWN: &[&str] = &[
        "type",
        "properties",
        "required",
        "additionalProperties",
        "items",
        "enum",
        "const",
        "anyOf",
        "minimum",
        "maximum",
        "minLength",
        "maxLength",
        "minItems",
        "maxItems",
    ];
    // Words that describe and do not constrain.
    const NOTES: &[&str] = &["title", "description", "default", "examples", "format", "$schema", "$comment"];
    let map = match schema {
        Value::Bool(_) => return Ok(()),
        Value::Object(map) => map,
        _ => return Err("a schema must be an object".into()),
    };
    for (key, sub) in map {
        if !KNOWN.contains(&key.as_str()) && !NOTES.contains(&key.as_str()) {
            return Err(format!("unsupported schema keyword {key}"));
        }
        match key.as_str() {
            "properties" => sub.as_object().into_iter().flat_map(|m| m.values()).try_for_each(supported)?,
            "items" => supported(sub)?,
            "additionalProperties" => supported(sub)?,
            "anyOf" => sub.as_array().into_iter().flatten().try_for_each(supported)?,
            _ => {}
        }
    }
    Ok(())
}

fn at(schema: &Value, value: &Value, path: &str) -> Result<(), String> {
    let here = || if path.is_empty() { "the arguments".to_string() } else { path.to_string() };
    let schema = match schema {
        Value::Bool(true) => return Ok(()),
        Value::Bool(false) => return Err(format!("{} is not allowed", here())),
        Value::Object(map) => map,
        _ => return Err("the tool has an invalid schema".into()),
    };
    if let Some(types) = schema.get("type") {
        let names: Vec<&str> = match types {
            Value::String(s) => vec![s],
            Value::Array(a) => a.iter().filter_map(Value::as_str).collect(),
            _ => return Err("the tool has an invalid schema type".into()),
        };
        if !names.iter().any(|name| is_type(name, value)) {
            return Err(format!("{} should be {}", here(), names.join(" or ")));
        }
    }
    if let Some(allowed) = schema.get("enum").and_then(Value::as_array)
        && !allowed.contains(value)
    {
        let list = allowed.iter().map(Value::to_string).collect::<Vec<_>>().join(", ");
        return Err(format!("{} should be one of {list}", here()));
    }
    if let Some(constant) = schema.get("const")
        && constant != value
    {
        return Err(format!("{} should be {constant}", here()));
    }
    if let Some(options) = schema.get("anyOf").and_then(Value::as_array)
        && !options.iter().any(|o| at(o, value, path).is_ok())
    {
        return Err(format!("{} matches none of the allowed forms", here()));
    }
    let bound = |key: &str| schema.get(key).and_then(Value::as_f64);
    let within = |n: f64, low: &str, high: &str, what: &str| {
        if bound(low).is_some_and(|b| n < b) {
            return Err(format!("{} {what} is below {}", here(), schema[low]));
        }
        if bound(high).is_some_and(|b| n > b) {
            return Err(format!("{} {what} is above {}", here(), schema[high]));
        }
        Ok(())
    };
    match value {
        Value::Number(n) => within(n.as_f64().unwrap_or(f64::NAN), "minimum", "maximum", "value")?,
        Value::String(s) => within(s.chars().count() as f64, "minLength", "maxLength", "length")?,
        Value::Array(items) => {
            within(items.len() as f64, "minItems", "maxItems", "length")?;
            if let Some(each) = schema.get("items") {
                for (i, item) in items.iter().enumerate() {
                    at(each, item, &format!("{path}[{i}]"))?;
                }
            }
        }
        Value::Object(map) => {
            let join = |key: &str| if path.is_empty() { key.to_string() } else { format!("{path}.{key}") };
            for name in schema.get("required").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str)
            {
                if !map.contains_key(name) {
                    return Err(format!("{} is missing", join(name)));
                }
            }
            let properties = schema.get("properties").and_then(Value::as_object);
            for (key, item) in map {
                match properties.and_then(|p| p.get(key)) {
                    Some(sub) => at(sub, item, &join(key))?,
                    None => match schema.get("additionalProperties") {
                        None => {}
                        Some(Value::Bool(false)) => return Err(format!("{} is not a known argument", join(key))),
                        Some(sub) => at(sub, item, &join(key))?,
                    },
                }
            }
        }
        _ => {}
    }
    Ok(())
}

fn is_type(name: &str, value: &Value) -> bool {
    match name {
        "object" => value.is_object(),
        "array" => value.is_array(),
        "string" => value.is_string(),
        "boolean" => value.is_boolean(),
        "null" => value.is_null(),
        "number" => value.is_number(),
        "integer" => {
            value.as_i64().is_some() || value.as_u64().is_some() || value.as_f64().is_some_and(|f| f.fract() == 0.0)
        }
        _ => false,
    }
}
