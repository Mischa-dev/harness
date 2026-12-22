//! The usual assistant with MCP tools added. The tests drive it as a person would.

fn main() -> std::process::ExitCode {
    nib::cli::main(nib::Edition::standard().part(nib_mcp::Mcp::new()))
}
