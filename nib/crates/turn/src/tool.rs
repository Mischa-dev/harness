//! Tools. One function is enough. Nothing here needs a model or an assistant.

use std::{cell::Cell, collections::BTreeMap, sync::Arc};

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
    /// Whether running it makes calls of its own. A host keeps such a tool out
    /// of reach of scripts, so that nothing nests without a limit.
    fn starts_calls(&self) -> bool {
        false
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
    pub fn iter(&self) -> impl Iterator<Item = (&str, &Arc<dyn Tool>)> {
        self.0.iter().map(|(name, tool)| (name.as_str(), tool))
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
/// numeric and length bounds, `anyOf`, `allOf` and references to the schema's
/// own definitions. Ask [`supported`] first about a schema you did not write,
/// because a keyword this does not know is not checked.
pub fn check(schema: &Value, value: &Value) -> Result<(), String> {
    Checker { root: schema, steps: Cell::new(1_000_000) }.at(schema, value, "", 0)
}

/// Whether [`check`] understands every keyword in a schema.
pub fn supported(schema: &Value) -> Result<(), String> {
    known(schema, schema)
}

fn known(root: &Value, schema: &Value) -> Result<(), String> {
    const KNOWN: &[&str] = &["type", "required", "enum", "const"];
    const BOUNDS: &[&str] = &[
        "minimum",
        "maximum",
        "exclusiveMinimum",
        "exclusiveMaximum",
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
        match key.as_str() {
            "properties" | "$defs" | "definitions" => {
                sub.as_object().into_iter().flat_map(|m| m.values()).try_for_each(|s| known(root, s))?;
            }
            "items" | "additionalProperties" => known(root, sub)?,
            "anyOf" | "allOf" => sub.as_array().into_iter().flatten().try_for_each(|s| known(root, s))?,
            "$ref" => drop(refer(root, sub)?),
            // An older draft wrote true or false here, which means something else.
            bound if BOUNDS.contains(&bound) && !sub.is_number() => return Err(format!("{bound} must be a number")),
            other if [KNOWN, BOUNDS, NOTES].iter().any(|list| list.contains(&other)) => {}
            other => return Err(format!("unsupported schema keyword {other}")),
        }
    }
    Ok(())
}

/// The definition a `$ref` names. Only whole definitions at the top of the same
/// schema, because those are the ones [`supported`] has looked at.
fn refer<'a>(root: &'a Value, reference: &Value) -> Result<&'a Value, String> {
    let find = |text: &str| {
        if text == "#" {
            return Some(root);
        }
        let (list, name) = text.strip_prefix("#/")?.split_once('/')?;
        let plain = matches!(list, "$defs" | "definitions") && !name.contains(['/', '~', '%']);
        if plain { root.get(list)?.get(name) } else { None }
    };
    reference.as_str().and_then(find).ok_or_else(|| format!("unsupported schema reference {reference}"))
}

struct Checker<'a> {
    root: &'a Value,
    /// References can loop, or branch without end. Both the depth and the total
    /// work are limited, and running out counts as a mismatch.
    steps: Cell<u32>,
}

impl Checker<'_> {
    fn at(&self, schema: &Value, value: &Value, path: &str, depth: usize) -> Result<(), String> {
        let here = || if path.is_empty() { "the arguments".to_string() } else { path.to_string() };
        self.steps.set(self.steps.get().saturating_sub(1));
        if depth > 128 || self.steps.get() == 0 {
            return Err(format!("{} is too large or too deeply nested to check", here()));
        }
        let at = |schema: &Value, value: &Value, path: &str| self.at(schema, value, path, depth + 1);
        let schema = match schema {
            Value::Bool(true) => return Ok(()),
            Value::Bool(false) => return Err(format!("{} is not allowed", here())),
            Value::Object(map) => map,
            _ => return Err("the tool has an invalid schema".into()),
        };
        if let Some(reference) = schema.get("$ref") {
            at(refer(self.root, reference)?, value, path)?;
        }
        for each in schema.get("allOf").and_then(Value::as_array).into_iter().flatten() {
            at(each, value, path)?;
        }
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
            Value::Number(n) => {
                let n = n.as_f64().unwrap_or(f64::NAN);
                within(n, "minimum", "maximum", "value")?;
                if bound("exclusiveMinimum").is_some_and(|b| n <= b) {
                    return Err(format!("{} should be above {}", here(), schema["exclusiveMinimum"]));
                }
                if bound("exclusiveMaximum").is_some_and(|b| n >= b) {
                    return Err(format!("{} should be below {}", here(), schema["exclusiveMaximum"]));
                }
            }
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
                for name in
                    schema.get("required").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str)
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

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn exclusive_bounds_leave_out_the_bound() {
        let schema = json!({ "type": "number", "exclusiveMinimum": 0, "exclusiveMaximum": 10 });
        assert!(supported(&schema).is_ok());
        assert!(check(&schema, &json!(0.5)).is_ok());
        assert_eq!(check(&schema, &json!(0)).unwrap_err(), "the arguments should be above 0");
        assert_eq!(check(&schema, &json!(10)).unwrap_err(), "the arguments should be below 10");
        assert!(supported(&json!({ "minimum": 0, "exclusiveMinimum": true })).is_err());
    }

    #[test]
    fn references_and_all_of_are_followed() {
        // The shape pydantic writes for a nested model with a default.
        let schema = json!({
            "$defs": { "Place": { "type": "object", "properties": { "city": { "type": "string" } }, "required": ["city"] } },
            "type": "object",
            "properties": {
                "to": { "$ref": "#/$defs/Place", "description": "where" },
                "from": { "allOf": [{ "$ref": "#/$defs/Place" }], "default": {} },
                "via": { "anyOf": [{ "$ref": "#/$defs/Place" }, { "type": "null" }] }
            }
        });
        assert!(supported(&schema).is_ok());
        assert!(check(&schema, &json!({ "to": { "city": "Oslo" }, "via": null })).is_ok());
        assert_eq!(check(&schema, &json!({ "to": {} })).unwrap_err(), "to.city is missing");
        assert_eq!(check(&schema, &json!({ "from": { "city": 1 } })).unwrap_err(), "from.city should be string");
        assert!(check(&schema, &json!({ "via": {} })).is_err());
    }

    #[test]
    fn what_cannot_be_checked_is_refused() {
        for bad in ["#/$defs/Gone", "#/properties/a", "#/$defs/A/properties", "other.json", "https://x.example/a"] {
            let schema = json!({ "$defs": { "A": { "properties": {} } }, "properties": { "a": { "$ref": bad } } });
            assert!(supported(&schema).is_err(), "{bad}");
            assert!(check(&schema, &json!({ "a": 1 })).is_err(), "{bad}");
        }
        assert!(supported(&json!({ "$defs": { "A": { "pattern": "^a" } } })).is_err());
        assert!(supported(&json!({ "oneOf": [] })).is_err());
    }

    #[test]
    fn a_recursive_schema_ends() {
        let tree = json!({
            "$defs": { "Node": { "type": "object", "properties": {
                "name": { "type": "string" }, "children": { "type": "array", "items": { "$ref": "#/$defs/Node" } }
            }}},
            "$ref": "#/$defs/Node"
        });
        assert!(supported(&tree).is_ok());
        assert!(check(&tree, &json!({ "children": [{ "name": "a", "children": [{ "name": "b" }] }] })).is_ok());
        assert!(check(&tree, &json!({ "children": [{ "children": [{ "name": 1 }] }] })).is_err());

        // These never reach a smaller value. The second also doubles each time.
        let circle = json!({ "$defs": { "A": { "$ref": "#/$defs/A" } }, "$ref": "#/$defs/A" });
        assert!(check(&circle, &json!(1)).is_err());
        let double = json!({ "anyOf": [{ "$ref": "#" }, { "$ref": "#" }] });
        assert!(check(&double, &json!(1)).is_err());
    }
}
