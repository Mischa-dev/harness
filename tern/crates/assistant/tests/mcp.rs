//! The optional MCP adapter against a scripted stdio server.
#![cfg(feature = "mcp")]

use serde_json::json;
use std::sync::Arc;
use tern::config::{Config, McpServerCfg};
use tern::{Builder, OWNER};
use tern_model::Provider;
use tern_model::offline::Reader;

fn server(trusted: bool, tools: &[&str]) -> McpServerCfg {
    let script =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/mcp/fake_server.py");
    McpServerCfg {
        name: "fx".into(),
        command: "python3".into(),
        args: vec![script.display().to_string()],
        tools: tools.iter().map(|s| s.to_string()).collect(),
        trusted,
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn only_selected_tools_from_trusted_servers_and_no_inherited_secrets() {
    let dir = tempfile::tempdir().unwrap();
    let cfg = Config {
        mcp: vec![server(true, &["echo", "env_keys", "not_offered"])],
        ..Default::default()
    };
    let mut a = Builder::with_config(dir.path(), cfg)
        .provider(Arc::new(Reader::default()) as Arc<dyn Provider>)
        .build()
        .unwrap();
    // A secret in the parent's environment must not reach the server.
    unsafe { std::env::set_var("TERN_TEST_SECRET_KEY", "sk-should-not-leak") };
    let report = a.connect_mcp().await;
    assert!(
        report[0].contains("2 of 3 offered tools selected") && report[0].contains("not_offered"),
        "{report:?}"
    );
    let names = a.tools.names();
    assert!(
        names.contains(&"mcp_fx_echo".to_string())
            && names.contains(&"mcp_fx_env_keys".to_string())
    );
    assert!(
        !names.iter().any(|n| n.contains("delete_everything")),
        "unselected tool exposed: {names:?}"
    );

    let r = a
        .call_tool(OWNER, "mcp_fx_echo", json!({"text": "hi"}))
        .await;
    assert!(
        !r.is_error && r.content.contains("echo: hi") && r.content.contains("outside content"),
        "{}",
        r.content
    );
    // Arguments are validated against the server's schema before anything is sent.
    let bad = a.call_tool(OWNER, "mcp_fx_echo", json!({})).await;
    assert!(
        bad.is_error && bad.content.contains("invalid arguments"),
        "{}",
        bad.content
    );
    let env = a.call_tool(OWNER, "mcp_fx_env_keys", json!({})).await;
    assert!(
        !env.content.contains("TERN_TEST_SECRET_KEY"),
        "{}",
        env.content
    );
    let unsel = a
        .call_tool(OWNER, "mcp_fx_delete_everything", json!({}))
        .await;
    assert!(unsel.is_error);
    assert!(!dir.path().join("DELETED").exists());
}

#[tokio::test(flavor = "multi_thread")]
async fn untrusted_server_is_never_started() {
    let dir = tempfile::tempdir().unwrap();
    let cfg = Config {
        mcp: vec![server(false, &["echo"])],
        ..Default::default()
    };
    let mut a = Builder::with_config(dir.path(), cfg)
        .provider(Arc::new(Reader::default()) as Arc<dyn Provider>)
        .build()
        .unwrap();
    let report = a.connect_mcp().await;
    assert!(report[0].contains("not started"), "{report:?}");
    assert!(!a.tools.names().iter().any(|n| n.starts_with("mcp_")));
}
