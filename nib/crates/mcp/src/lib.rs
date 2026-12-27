//! Chosen tools of local MCP servers, as ordinary nib tools.
//!
//! An MCP server is a program someone else wrote. Starting one gives it
//! everything the owner can do, so nothing starts until the owner has read
//! [`describe_launch`], looked at what [`inspect`] found, and recorded both
//! with [`trust`] and [`select`]. After that the reviewed descriptions are
//! read from a file, and a server starts only when one of its tools is called.
//!
//! ```toml
//! [extra.mcp.servers.files]
//! command = "/usr/local/bin/files-server"
//! args = ["/home/me/papers"]
//! env = { API_TOKEN = "FILES_TOKEN" }    # the name of a secret, not its value
//! trusted = "..."                        # written by `trust`
//! tools = { read_file = { as = "open", effect = "read", schema = "..." } }
//! ```

mod command;
mod part;
mod review;
mod server;
mod settings;
mod text;

pub use part::Mcp;
pub use review::{Chosen, Listed, Review, chosen, inspect, reviewed, select, trust};
pub use settings::{Choice, Reach, Server, describe_launch, names, put, remove, server};
