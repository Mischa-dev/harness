//! Starting a server, talking to it, and making sure it goes away.

use std::{
    collections::BTreeMap,
    process::Stdio,
    sync::{Arc, Mutex, MutexGuard, PoisonError, Weak},
    time::Duration,
};

use nib::{
    Config, config,
    store::{Result, say},
};
use rmcp::{
    ClientHandler, ErrorData,
    model::{ClientCapabilities, ClientConfig, ErrorCode, Implementation, PaginatedRequestParams, ProtocolVersion},
    service::{
        ClientCacheConfig, RequestContext, RoleClient, RunningService, RxJsonRpcMessage, TxJsonRpcMessage, serve_client,
    },
    transport::{TokioChildProcess, Transport},
};
use tokio::{io::AsyncReadExt, process::Command, task::JoinHandle, time::Instant};

use crate::{
    review::Listed,
    settings::{INHERITED, Program, Server, folder, program},
    text::{Cleaner, clip},
};

/// To start, agree on a protocol and list the tools.
const CONNECT: Duration = Duration::from_secs(10);
const MOST_TOOLS: usize = 200;
const MOST_PAGES: usize = 20;
/// The longest single message we hold in memory.
const MOST_LINE: usize = 4 << 20;

pub type Service = RunningService<RoleClient, Refusing>;

/// Our side of the connection. It offers the server nothing. The SDK already
/// rejects sampling, questions for the user and unknown requests.
pub struct Refusing;

impl ClientHandler for Refusing {
    fn get_info(&self) -> ClientConfig {
        ClientConfig::new(ClientCapabilities::default(), Implementation::new("nib", env!("CARGO_PKG_VERSION")))
            .with_protocol_version(ProtocolVersion::LATEST_WITH_INITIALIZE)
    }
    #[expect(deprecated, reason = "servers can still ask")]
    async fn list_roots(
        &self,
        _: RequestContext<RoleClient>,
    ) -> std::result::Result<rmcp::model::ListRootsResult, ErrorData> {
        Err(ErrorData::new(ErrorCode::METHOD_NOT_FOUND, "nib does not share folders", None))
    }
}

/// The server and everything it started. The SDK stops them politely when a
/// connection is closed. Dropping one kills them at once instead, because nib
/// may be about to exit and nothing would finish the polite way.
#[derive(Clone, Default)]
pub struct Group(Arc<Mutex<Option<i32>>>);

impl Group {
    fn kill(&self) {
        let leader = lock(&self.0).take();
        #[cfg(unix)]
        if let Some(leader) = leader {
            let _ = nix::sys::signal::killpg(nix::unistd::Pid::from_raw(leader), nix::sys::signal::Signal::SIGKILL);
        }
        #[cfg(not(unix))]
        let _ = leader;
    }
}

struct Child {
    process: TokioChildProcess,
    group: Group,
}

impl Transport<RoleClient> for Child {
    type Error = std::io::Error;
    fn send(
        &mut self,
        item: TxJsonRpcMessage<RoleClient>,
    ) -> impl Future<Output = std::io::Result<()>> + Send + 'static {
        self.process.send(item)
    }
    fn receive(&mut self) -> impl Future<Output = Option<RxJsonRpcMessage<RoleClient>>> + Send {
        self.process.receive()
    }
    async fn close(&mut self) -> std::io::Result<()> {
        self.process.close().await?;
        // Nothing is left to kill, and the number may be used again.
        *lock(&self.group.0) = None;
        Ok(())
    }
}

impl Drop for Child {
    fn drop(&mut self) {
        self.group.kill();
    }
}

/// A server that answered, and what it offers.
pub struct Connected {
    pub service: Service,
    pub group: Group,
    pub cleaner: Cleaner,
    pub tools: Vec<Listed>,
    /// It listed more tools than we read.
    pub more: bool,
}

pub async fn fingerprinted(server: &Server) -> Result<Program> {
    let server = server.clone();
    tokio::task::spawn_blocking(move || program(&server)).await.map_err(|e| e.to_string())?
}

/// Start it, whether or not it is trusted. The callers decide that.
pub async fn connect(config: &Config, name: &str, server: &Server, program: &Program) -> Result<Connected> {
    let mut secrets = BTreeMap::new();
    for (variable, secret) in &server.env {
        let Some(value) = config::secret(&config.home, secret) else {
            return say(format!("{name} needs {secret}. Set it or run `nib key {secret}`"));
        };
        secrets.insert(variable, value);
    }
    let cleaner = Cleaner(secrets.values().cloned().collect());
    std::fs::create_dir_all(folder(config)).map_err(|e| format!("cannot create {}: {e}", folder(config).display()))?;

    let mut command = Command::new(&program.path);
    command.args(&server.args).current_dir(folder(config)).env_clear().kill_on_drop(true);
    command.envs(INHERITED.iter().filter_map(|v| Some((v, std::env::var_os(v)?)))).envs(&secrets);
    let (process, errors) = TokioChildProcess::builder(command)
        .stderr(Stdio::piped())
        .max_line_length(MOST_LINE)
        .spawn()
        .map_err(|e| format!("{name} did not start: {e}"))?;
    let errors = last_words(errors.expect("stderr is piped"));
    let group = Group(Arc::new(Mutex::new(process.id().and_then(|id| i32::try_from(id).ok()))));
    let child = Child { process, group: group.clone() };

    let talking = async {
        let service = serve_client(Refusing, child).await.map_err(|e| e.to_string())?;
        service.set_response_cache_config(ClientCacheConfig::disabled()).await;
        let (tools, more) = list(&service, &cleaner).await?;
        Ok::<_, String>((service, tools, more))
    };
    let why = match tokio::time::timeout(CONNECT, talking).await {
        Ok(Ok((service, tools, more))) => return Ok(Connected { service, group, cleaner, tools, more }),
        Ok(Err(why)) => why,
        Err(_) => format!("it was not ready within {} seconds", CONNECT.as_secs()),
    };
    // What it printed usually explains the failure better than we can.
    let printed = tokio::time::timeout(Duration::from_millis(500), errors).await;
    let printed = printed.ok().and_then(std::result::Result::ok).unwrap_or_default();
    let mut message = format!("{name} did not start properly: {}", clip(&cleaner.text(&why), 500));
    if !printed.trim().is_empty() {
        message += &format!("\nIt printed:\n{}", cleaner.text(printed.trim()));
    }
    say(message)
}

/// Keeps reading, so a chatty server never blocks, and returns the end of it.
fn last_words(mut errors: tokio::process::ChildStderr) -> JoinHandle<String> {
    tokio::spawn(async move {
        let (mut end, mut buffer) = (Vec::new(), [0; 4096]);
        while let Ok(read @ 1..) = errors.read(&mut buffer).await {
            end.extend_from_slice(&buffer[..read]);
            end.drain(..end.len().saturating_sub(2000));
        }
        String::from_utf8_lossy(&end).into_owned()
    })
}

async fn list(service: &Service, cleaner: &Cleaner) -> std::result::Result<(Vec<Listed>, bool), String> {
    let (mut tools, mut cursor): (Vec<Listed>, _) = (vec![], None);
    for _ in 0..MOST_PAGES {
        let page = PaginatedRequestParams::default().with_cursor(cursor);
        let page = service.list_tools(Some(page)).await.map_err(|e| format!("it did not list its tools: {e}"))?;
        for tool in page.tools {
            if tools.len() == MOST_TOOLS {
                return Ok((tools, true));
            }
            let tool = Listed::new(tool, cleaner);
            if tools.iter().any(|t| t.name == tool.name) {
                return Err(format!("it lists two tools called {}", tool.name));
            }
            tools.push(tool);
        }
        cursor = page.next_cursor;
        if cursor.is_none() {
            return Ok((tools, false));
        }
    }
    Ok((tools, true))
}

/// A started server that tools share.
pub struct Live {
    pub service: Service,
    pub cleaner: Cleaner,
    /// Hash by tool name, as the running server lists them.
    pub tools: BTreeMap<String, String>,
    entry: Server,
    used: Mutex<Instant>,
    group: Group,
}

impl Drop for Live {
    fn drop(&mut self) {
        self.group.kill();
    }
}

impl Live {
    pub fn touch(&self) {
        *lock(&self.used) = Instant::now();
    }
}

type Slot = tokio::sync::Mutex<Option<Arc<Live>>>;

/// Started servers by name. Dropping it stops them all.
pub struct Pool {
    pub idle: Duration,
    slots: Mutex<BTreeMap<String, Arc<Slot>>>,
}

impl Pool {
    pub fn new(idle: Duration) -> Self {
        Self { idle, slots: Mutex::default() }
    }

    /// The running server for this entry. Starts it only if it is still
    /// exactly what the owner reviewed.
    pub async fn get(&self, config: &Config, name: &str, server: &Server) -> Result<Arc<Live>> {
        let slot = lock(&self.slots).entry(name.into()).or_default().clone();
        let mut held = slot.lock().await;
        if let Some(live) = held.as_ref()
            && live.entry.starts_like(server)
            && !live.service.is_transport_closed()
        {
            live.touch();
            return Ok(live.clone());
        }
        *held = None;
        let program = fingerprinted(server).await?;
        if server.trusted.as_ref() != Some(&program.fingerprint) {
            return say(format!(
                "{name} was not started, because its program or settings are not the ones the owner reviewed. \
                 The owner has to review it again"
            ));
        }
        let Connected { service, group, cleaner, tools, .. } = connect(config, name, server, &program).await?;
        let tools = tools.into_iter().map(|t| (t.name, t.hash)).collect();
        let live =
            Arc::new(Live { service, group, cleaner, tools, entry: server.clone(), used: Mutex::new(Instant::now()) });
        *held = Some(live.clone());
        tokio::spawn(stop_when_idle(Arc::downgrade(&slot), Arc::downgrade(&live), self.idle));
        Ok(live)
    }
}

async fn stop_when_idle(slot: Weak<Slot>, live: Weak<Live>, idle: Duration) {
    let mut wait = idle;
    loop {
        tokio::time::sleep(wait).await;
        let Some(slot) = slot.upgrade() else { return };
        let mut held = slot.lock().await;
        let Some(ours) = held.as_ref().filter(|l| std::ptr::eq(Arc::as_ptr(l), live.as_ptr())) else { return };
        let left = idle.saturating_sub(lock(&ours.used).elapsed());
        // Calls in progress hold their own reference.
        if Arc::strong_count(ours) > 1 || !left.is_zero() {
            wait = if left.is_zero() { idle } else { left };
            continue;
        }
        let ours = held.take().and_then(Arc::into_inner);
        drop(held);
        if let Some(mut ours) = ours {
            let _ = ours.service.close().await;
        }
        return;
    }
}

pub fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}
