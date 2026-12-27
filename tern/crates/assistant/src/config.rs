//! Settings, clock and data locations.

use jiff::{Timestamp, Zoned, tz::TimeZone};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::time::Instant;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct Config {
    pub model: ModelCfg,
    pub assistant: AssistantCfg,
    pub features: Features,
    pub telegram: TelegramCfg,
    pub mcp: Vec<McpServerCfg>,
    pub sources: Sources,
}

/// Local data sources (read-only tools). Empty means not installed.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Sources {
    /// A calendar file (JSON; see fixtures/calendar-week.json).
    pub calendar: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct ModelCfg {
    /// offline | anthropic | openai | ollama
    pub provider: String,
    pub model: String,
    /// Empty: the provider's default endpoint.
    pub endpoint: String,
    /// Name of the environment variable holding the key. The key itself is never written here.
    pub api_key_env: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct AssistantCfg {
    pub name: String,
    /// One sentence of purpose, added to the instructions if set.
    pub purpose: String,
    /// Context strategy by name.
    pub context: String,
    /// Loop by name.
    pub driver: String,
    /// IANA zone; empty means the system zone.
    pub timezone: String,
    /// Hard ceiling on estimated context size, in tokens.
    pub max_context_tokens: usize,
    pub max_rounds: usize,
    /// What happens to a reminder found long after its time: "deliver_late" or "skip".
    pub missed_reminders: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct Features {
    pub reminders: bool,
    pub code_mode: bool,
    /// Selected skills, by directory name under `skills/`.
    pub skills: Vec<String>,
    /// Allow sending to recipients other than the owner (always asks first).
    pub messaging: bool,
    /// Operations a Code Mode script may call. A separate grant from direct calls.
    pub code_ops: Vec<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct TelegramCfg {
    pub enabled: bool,
    pub token_env: String,
    /// Override for tests or self-hosted Bot API servers.
    pub api_url: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct McpServerCfg {
    pub name: String,
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    /// Tools the owner selected; nothing else is exposed.
    #[serde(default)]
    pub tools: Vec<String>,
    /// The owner explicitly trusted this server to launch.
    #[serde(default)]
    pub trusted: bool,
}

impl Default for ModelCfg {
    fn default() -> Self {
        ModelCfg {
            provider: "offline".into(),
            model: "reader".into(),
            endpoint: String::new(),
            api_key_env: String::new(),
        }
    }
}

impl Default for Features {
    fn default() -> Self {
        Features {
            reminders: true,
            code_mode: false,
            skills: vec![],
            messaging: false,
            code_ops: [
                "calendar_list",
                "rehearsals_list",
                "calendar_conflicts",
                "note_search",
                "reminder_list",
            ]
            .map(String::from)
            .to_vec(),
        }
    }
}

impl Default for AssistantCfg {
    fn default() -> Self {
        AssistantCfg {
            name: "Tern".into(),
            purpose: String::new(),
            context: "standard".into(),
            driver: "standard".into(),
            timezone: String::new(),
            max_context_tokens: 100_000,
            max_rounds: 8,
            missed_reminders: "deliver_late".into(),
        }
    }
}

impl Default for Config {
    fn default() -> Self {
        Config {
            model: ModelCfg::default(),
            assistant: AssistantCfg::default(),
            features: Features::default(),
            telegram: TelegramCfg {
                token_env: "TELEGRAM_BOT_TOKEN".into(),
                ..Default::default()
            },
            mcp: vec![],
            sources: Sources::default(),
        }
    }
}

impl Config {
    pub fn load(home: &Path) -> Result<Config, String> {
        let p = home.join("config.toml");
        match std::fs::read_to_string(&p) {
            Ok(s) => toml::from_str(&s).map_err(|e| format!("{}: {e}", p.display())),
            Err(_) => Ok(Config::default()),
        }
    }
    pub fn save(&self, home: &Path) -> Result<(), String> {
        std::fs::create_dir_all(home).map_err(|e| e.to_string())?;
        let s = toml::to_string_pretty(self).map_err(|e| e.to_string())?;
        std::fs::write(home.join("config.toml"), s).map_err(|e| e.to_string())
    }
    pub fn tz(&self) -> TimeZone {
        if self.assistant.timezone.is_empty() {
            TimeZone::system()
        } else {
            TimeZone::get(&self.assistant.timezone).unwrap_or(TimeZone::UTC)
        }
    }
}

/// Where data lives: `$TERN_HOME`, else `$XDG_DATA_HOME/tern`, else `~/.local/share/tern`.
pub fn home() -> PathBuf {
    if let Ok(h) = std::env::var("TERN_HOME") {
        return PathBuf::from(h);
    }
    if let Ok(x) = std::env::var("XDG_DATA_HOME") {
        return PathBuf::from(x).join("tern");
    }
    let h = std::env::var("HOME").unwrap_or_else(|_| ".".into());
    PathBuf::from(h).join(".local/share/tern")
}

/// All time goes through a clock so demos and tests can pin "now".
pub trait Clock: Send + Sync {
    fn now(&self) -> Timestamp;
}

pub struct SystemClock;
impl Clock for SystemClock {
    fn now(&self) -> Timestamp {
        Timestamp::now()
    }
}

/// Starts at a fixed instant and advances with real time.
pub struct OffsetClock {
    base: Timestamp,
    started: Instant,
}

impl OffsetClock {
    pub fn new(base: Timestamp) -> Self {
        OffsetClock {
            base,
            started: Instant::now(),
        }
    }
}

impl Clock for OffsetClock {
    fn now(&self) -> Timestamp {
        let d = jiff::SignedDuration::try_from(self.started.elapsed()).unwrap_or_default();
        self.base.checked_add(d).unwrap_or(self.base)
    }
}

/// `TERN_NOW` (RFC 3339 or a zoned datetime like `2031-04-03T18:00[America/New_York]`) pins the clock.
pub fn clock_from_env() -> Box<dyn Clock> {
    if let Ok(s) = std::env::var("TERN_NOW") {
        if let Ok(z) = s.parse::<Zoned>() {
            return Box::new(OffsetClock::new(z.timestamp()));
        }
        if let Ok(t) = s.parse::<Timestamp>() {
            return Box::new(OffsetClock::new(t));
        }
        eprintln!("TERN_NOW={s} is not a timestamp; using the system clock");
    }
    Box::new(SystemClock)
}

pub fn local_date(ts: Timestamp, tz: &TimeZone) -> String {
    ts.to_zoned(tz.clone()).date().to_string()
}

pub fn weekday_name(ts: Timestamp, tz: &TimeZone) -> String {
    let w = ts.to_zoned(tz.clone()).weekday();
    format!("{w:?}")
}
