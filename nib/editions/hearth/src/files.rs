//! Folders you choose: read, search, edit with approval, and run checks you
//! wrote down.
//!
//! ```toml
//! [extra.files]
//! folders = ["/home/ana/projects/songbook"]
//! [extra.files.checks]
//! test = ["cargo", "test"]
//! ```
//!
//! The model picks a check by name. It never writes a command.

use std::{
    collections::BTreeMap,
    path::{Component, Path, PathBuf},
    process::Stdio,
    sync::Arc,
    time::Duration,
};

use nib::{
    Config, Desk, Part,
    parts::{desk_tool, spec},
};
use nib_turn::{Effect, Output, Tool, ToolError, ToolResult};
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::io::AsyncReadExt;

pub struct Files;

#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Settings {
    folders: Vec<PathBuf>,
    /// Name to program and arguments. Run in the first folder.
    checks: BTreeMap<String, Vec<String>>,
}

const FILE_BYTES: u64 = 1 << 20;
const VIEW_BYTES: usize = 24_000;
const SKIPPED: [&str; 3] = ["target", "node_modules", "dist"];

fn settings(config: &Config) -> Result<Settings, String> {
    match config.local.extra.get("files") {
        Some(set) => set.clone().try_into().map_err(|e| format!("[extra.files] in local.toml: {e}")),
        None => Ok(Settings::default()),
    }
}

/// Names that usually hold credentials or tool internals. Not shown, read or
/// changed, even inside a chosen folder.
fn private(name: &str) -> bool {
    name.starts_with('.')
        || name.ends_with(".pem")
        || name.ends_with(".key")
        || name.starts_with("id_")
        || name == "secrets.toml"
}

/// Turn what the model wrote into a real path inside a chosen folder. Links
/// are followed first, so a link cannot lead out. Returns the folder too.
fn inside(folders: &[PathBuf], path: &str) -> Result<(PathBuf, PathBuf), String> {
    let asked = Path::new(path.trim());
    if asked.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err("a path cannot contain ..".into());
    }
    let mut found = vec![];
    for folder in folders {
        let Ok(root) = folder.canonicalize() else { continue };
        // An absolute path replaces the folder here and is checked below.
        let full = root.join(asked);
        // The file itself may be new, but its folder must exist.
        let real = match full.canonicalize() {
            Ok(real) => real,
            Err(_) if full.symlink_metadata().is_err() => {
                let (Some(parent), Some(name)) = (full.parent().and_then(|p| p.canonicalize().ok()), full.file_name())
                else {
                    continue;
                };
                parent.join(name)
            }
            Err(_) => continue,
        };
        let Ok(within) = real.strip_prefix(&root) else { continue };
        if within.components().any(|c| private(&c.as_os_str().to_string_lossy())) {
            return Err(format!("{path} is hidden or may hold credentials, so it stays closed"));
        }
        // One folder can be inside another.
        if found.iter().all(|(other, _)| *other != real) {
            found.push((real, root));
        }
    }
    // With several folders, a file that is there wins over one that could be.
    if found.len() > 1 && found.iter().any(|(real, _)| real.exists()) {
        found.retain(|(real, _)| real.exists());
    }
    match found.len() {
        0 => Err(format!("{path} is not in a folder you chose")),
        1 => Ok(found.remove(0)),
        _ => Err(format!("{path} could be in more than one of the chosen folders. Use its full path")),
    }
}

/// How a file is named to the model: by its full path when there are several
/// folders, so that the same name cannot mean two files.
fn named(set: &Settings, path: &Path, shown: &str) -> String {
    if set.folders.len() > 1 { path.to_string_lossy().into_owned() } else { shown.into() }
}

fn walk(root: &Path, at: &Path, visit: &mut dyn FnMut(&Path, &str) -> bool) -> bool {
    let mut entries: Vec<_> = std::fs::read_dir(at).into_iter().flatten().flatten().collect();
    entries.sort_by_key(std::fs::DirEntry::file_name);
    for entry in entries {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Ok(kind) = entry.file_type() else { continue };
        if private(&name) || kind.is_symlink() || kind.is_dir() && SKIPPED.contains(&name.as_str()) {
            continue;
        }
        let path = entry.path();
        let shown = path.strip_prefix(root).unwrap_or(&path).to_string_lossy().into_owned();
        if !(if kind.is_dir() { walk(root, &path, visit) } else { visit(&path, &shown) }) {
            return false;
        }
    }
    true
}

fn read_text(path: &Path) -> Result<String, String> {
    let size = path.metadata().map_err(|e| e.to_string())?.len();
    if size > FILE_BYTES {
        return Err(format!("it is {size} bytes, and this reads up to {FILE_BYTES}"));
    }
    String::from_utf8(std::fs::read(path).map_err(|e| e.to_string())?).map_err(|_| "it is not a text file".into())
}

fn list(set: &Settings, a: &Value) -> Result<Output, String> {
    let starts = match a["folder"].as_str().filter(|f| !f.is_empty()) {
        Some(folder) => {
            let found = inside(&set.folders, folder)?;
            if !found.0.is_dir() {
                return Err(format!("there is no folder {folder}"));
            }
            vec![found]
        }
        None => set.folders.iter().filter_map(|f| f.canonicalize().ok()).map(|f| (f.clone(), f)).collect(),
    };
    let (mut all, mut whole) = (vec![], true);
    for (at, root) in starts {
        whole &= walk(&root, &at, &mut |path, shown| {
            all.push(named(set, path, shown));
            all.len() < 500
        });
    }
    let out = Output::data(json!(all)).view(all.join("\n"));
    Ok(if whole { out } else { out.partial() })
}

fn read(set: &Settings, a: &Value) -> Result<Output, String> {
    let (path, _) = inside(&set.folders, a["path"].as_str().unwrap_or(""))?;
    let text = read_text(&path)?;
    let from = a["from_line"].as_u64().unwrap_or(1).max(1) as usize;
    let mut shown = String::new();
    for (i, line) in text.lines().enumerate().skip(from - 1) {
        if shown.len() + line.len() > VIEW_BYTES {
            shown += &format!("(continues at line {})", i + 1);
            break;
        }
        shown += &format!("{:>5}  {line}\n", i + 1);
    }
    Ok(Output::data(json!({ "text": text })).view(shown))
}

fn search(set: &Settings, a: &Value) -> Result<Output, String> {
    let wanted = a["text"].as_str().unwrap_or("").to_lowercase();
    if wanted.trim().is_empty() {
        return Err("search for what?".into());
    }
    let (mut hits, mut whole, mut skipped) = (vec![], true, 0);
    for root in set.folders.iter().filter_map(|f| f.canonicalize().ok()) {
        whole &= walk(&root, &root, &mut |path, shown| {
            let text = read_text(path).unwrap_or_else(|_| {
                skipped += 1;
                String::new()
            });
            for (i, line) in text.lines().enumerate() {
                if line.to_lowercase().contains(&wanted) {
                    let text: String = line.trim().chars().take(200).collect();
                    hits.push(json!({ "path": named(set, path, shown), "line": i + 1, "text": text }));
                }
            }
            hits.len() < 100
        });
    }
    let line =
        |h: &Value| format!("{}:{} {}", h["path"].as_str().unwrap_or(""), h["line"], h["text"].as_str().unwrap_or(""));
    let mut view =
        if hits.is_empty() { "Nothing found.".into() } else { hits.iter().map(line).collect::<Vec<_>>().join("\n") };
    if skipped > 0 {
        view += &format!("\n({skipped} files were not searched, because they are large, not text or unreadable)");
    }
    let out = Output::data(json!(hits)).view(view);
    Ok(if whole { out } else { out.partial() })
}

fn edit(set: &Settings, a: &Value) -> Result<Output, String> {
    let (path, _) = inside(&set.folders, a["path"].as_str().unwrap_or(""))?;
    let (old, new) = (a["old"].as_str().unwrap_or(""), a["new"].as_str().unwrap_or(""));
    let text = if old.is_empty() {
        if path.exists() {
            return Err("that file exists. Say which text to replace".into());
        }
        new.to_string()
    } else {
        let text = read_text(&path)?;
        match text.matches(old).count() {
            1 => text.replacen(old, new, 1),
            0 => return Err("the text to replace is not in that file".into()),
            n => return Err(format!("the text to replace is there {n} times. Include more of what is around it")),
        }
    };
    let mode = path.metadata().map(|m| m.permissions()).ok();
    nib::config::replace(&path, &text).map_err(|e| e.to_string())?;
    if let Some(mode) = mode {
        std::fs::set_permissions(&path, mode).map_err(|e| e.to_string())?;
    }
    Ok(Output::data(json!({ "bytes": text.len() })).view("Changed."))
}

/// Everything a check started, ended together.
struct Group(Option<u32>);

impl Drop for Group {
    fn drop(&mut self) {
        #[cfg(unix)]
        if let Some(id) = self.0.and_then(|id| i32::try_from(id).ok()) {
            let _ = nix::sys::signal::killpg(nix::unistd::Pid::from_raw(id), nix::sys::signal::Signal::SIGKILL);
        }
    }
}

/// Read to the end so that the program never waits, and keep the last part.
async fn tail(from: Option<impl tokio::io::AsyncRead + Unpin>) -> Vec<u8> {
    const KEEP: usize = 64 << 10;
    let (mut all, mut buffer) = (vec![], [0; 8192]);
    let Some(mut from) = from else { return all };
    while let Ok(n @ 1..) = from.read(&mut buffer).await {
        all.extend_from_slice(&buffer[..n]);
        if all.len() > 2 * KEEP {
            all.drain(..all.len() - KEEP);
        }
    }
    all
}

async fn check(desk: &Desk, set: &Settings, a: &Value) -> ToolResult {
    let failed = |why: String| ToolError::Failed(why);
    let name = a["name"].as_str().unwrap_or("");
    let command = set.checks.get(name).and_then(|c| c.split_first());
    let (program, arguments) = command.ok_or_else(|| failed(format!("there is no check called {name:?}")))?;
    let folder = set.folders.first().ok_or_else(|| failed("no folder is chosen".into()))?;
    let mut run = tokio::process::Command::new(program);
    run.args(arguments)
        .current_dir(folder)
        .env_clear()
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    // Keys in nib's environment are none of its business.
    for keep in ["PATH", "HOME", "LANG", "TMPDIR", "SystemRoot"] {
        std::env::var_os(keep).map(|value| run.env(keep, value));
    }
    #[cfg(unix)]
    run.process_group(0);
    let mut child = run.spawn().map_err(|e| failed(format!("{program} did not start: {e}")))?;
    let group = Group(child.id());
    let (stdout, stderr) = (child.stdout.take(), child.stderr.take());
    let finished = async {
        let (out, err) = tokio::join!(tail(stdout), tail(stderr));
        child.wait().await.map(|status| (status, out, err))
    };
    let (status, out, err) = tokio::select! {
        done = finished => done.map_err(|e| failed(e.to_string()))?,
        () = desk.stop.cancelled() => return Err(ToolError::Uncertain("you stopped it while it was running".into())),
        () = tokio::time::sleep(Duration::from_secs(110)) => return Err(ToolError::Uncertain("it took longer than 110 seconds and was ended".into())),
    };
    drop(group);
    let text = format!("{}{}", String::from_utf8_lossy(&out), String::from_utf8_lossy(&err));
    let skip = text.chars().count().saturating_sub(8_000);
    let tail: String = text.chars().skip(skip).collect();
    let verdict = if status.success() { "passed".to_string() } else { format!("failed ({status})") };
    Ok(Output::data(json!({ "passed": status.success(), "output": tail })).view(format!("{name} {verdict}\n{tail}")))
}

impl Part for Files {
    fn name(&self) -> &str {
        "files"
    }
    fn about(&self) -> &str {
        "reads folders you list in local.toml, and edits them or runs your checks when you approve"
    }
    fn tools(&self, desk: &Arc<Desk>) -> Vec<Arc<dyn Tool>> {
        let path = || ("path", json!({ "type": "string" }));
        let set = match settings(&desk.config) {
            Ok(set) => Arc::new(set),
            Err(why) => {
                desk.client.show(nib::Show::Notice(&why));
                return vec![];
            }
        };
        if set.folders.is_empty() {
            return vec![];
        }
        type Work = fn(&Settings, &Value) -> Result<Output, String>;
        let tool = |spec, effect, work: Work| {
            let set = set.clone();
            desk_tool(desk, spec, effect, move |_, a| {
                let set = set.clone();
                async move { work(&set, &a).map_err(ToolError::Failed) }
            })
        };
        let mut all = vec![
            tool(
                spec(
                    "list_files",
                    "Files in the person's chosen folders.",
                    &[("?folder", json!({ "type": "string" }))],
                ),
                Effect::Read,
                list,
            ),
            tool(
                spec("read_file", "Read a text file.", &[path(), ("?from_line", json!({ "type": "integer" }))]),
                Effect::Read,
                read,
            ),
            tool(
                spec("search_files", "Find lines that contain some text.", &[("text", json!({ "type": "string" }))]),
                Effect::Read,
                search,
            ),
            tool(
                spec(
                    "edit_file",
                    "Replace one exact piece of text in a file. With an empty `old`, create the file.",
                    &[path(), ("old", json!({ "type": "string" })), ("new", json!({ "type": "string" }))],
                ),
                Effect::Act,
                edit,
            ),
        ];
        if !set.checks.is_empty() {
            let names: Vec<&String> = set.checks.keys().collect();
            let run = spec("run_check", "Run a command the person wrote down.", &[("name", json!({ "enum": names }))]);
            let set = set.clone();
            all.push(desk_tool(desk, run, Effect::Act, move |desk, a| {
                let set = set.clone();
                async move { check(&desk, &set, &a).await }
            }));
        }
        all
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[cfg(unix)]
    fn nothing_outside_the_chosen_folder_opens() {
        let (root, outside) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        std::fs::write(outside.path().join("diary.txt"), "private").unwrap();
        std::fs::create_dir(root.path().join("src")).unwrap();
        std::fs::write(root.path().join("src/song.txt"), "la la\nla").unwrap();
        std::fs::write(root.path().join(".env"), "KEY=1").unwrap();
        std::os::unix::fs::symlink(outside.path(), root.path().join("way-out")).unwrap();
        std::os::unix::fs::symlink(outside.path().join("new.txt"), root.path().join("dangling")).unwrap();
        let set = Settings { folders: vec![root.path().into()], ..Settings::default() };
        let open = |path: &str| read(&set, &json!({ "path": path }));
        assert!(open("src/song.txt").is_ok());
        assert!(open(root.path().join("src/song.txt").to_str().unwrap()).is_ok());
        let diary = outside.path().join("diary.txt");
        for path in ["../diary.txt", "src/../../x", "way-out/diary.txt", ".env", "/etc/passwd", diary.to_str().unwrap()]
        {
            assert!(open(path).is_err(), "{path} opened");
        }
        for path in ["way-out/new.txt", "dangling", "../new.txt", ".git/hooks/pre-commit", "/tmp/new.txt"] {
            assert!(edit(&set, &json!({ "path": path, "old": "", "new": "x" })).is_err(), "{path} was written");
        }
        assert!(!outside.path().join("new.txt").exists());
        assert_eq!(list(&set, &json!({})).unwrap().data, json!(["src/song.txt"]));

        let song = |old: &str| edit(&set, &json!({ "path": "src/song.txt", "old": old, "new": "do" }));
        assert!(song("la").is_err(), "it is not clear which one");
        assert!(song("la\nla").is_ok());
        assert_eq!(std::fs::read_to_string(root.path().join("src/song.txt")).unwrap(), "la do");
    }

    #[test]
    fn two_folders_with_the_same_file_name_stay_apart() {
        let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        std::fs::write(a.path().join("notes.md"), "ours").unwrap();
        std::fs::write(b.path().join("notes.md"), "theirs, wanted").unwrap();
        std::fs::write(b.path().join("only-b.md"), "one").unwrap();
        std::fs::write(b.path().join("photo.jpg"), [0xff, 0xd8, 0xff]).unwrap();
        let set = Settings { folders: vec![a.path().into(), b.path().into()], ..Settings::default() };
        let found = search(&set, &json!({ "text": "wanted" })).unwrap();
        assert!(found.view.unwrap().contains("1 files were not searched"));
        let path = found.data[0]["path"].as_str().unwrap().to_string();
        edit(&set, &json!({ "path": path, "old": "wanted", "new": "done" })).unwrap();
        assert_eq!(std::fs::read_to_string(b.path().join("notes.md")).unwrap(), "theirs, done");
        assert_eq!(std::fs::read_to_string(a.path().join("notes.md")).unwrap(), "ours");
        assert!(edit(&set, &json!({ "path": "notes.md", "old": "ours", "new": "x" })).is_err(), "which one?");
        assert!(edit(&set, &json!({ "path": "new.md", "old": "", "new": "x" })).is_err(), "where?");
        assert!(read(&set, &json!({ "path": "only-b.md" })).is_ok());
        assert!(list(&set, &json!({ "folder": "nowhere" })).is_err());
    }

    #[tokio::test]
    #[cfg(unix)]
    async fn a_talkative_program_is_read_to_the_end() {
        let mut run = tokio::process::Command::new("seq");
        let mut child = run.args(["1", "600000"]).stdout(Stdio::piped()).spawn().unwrap();
        let text = tail(child.stdout.take()).await;
        assert!(text.len() < 200_000 && text.ends_with(b"600000\n"));
        assert!(child.wait().await.unwrap().success());
    }
}
