//! A task board in one Markdown file that you can also edit yourself.

use std::{path::Path, sync::Arc};

use async_trait::async_trait;
use nib::{
    Assistant, Desk, Part,
    config::replace,
    parts::{desk_tool, spec},
};
use nib_turn::{Effect, Output, Tool, ToolError};
use serde_json::{Value, json};

pub struct Board;

const LISTS: [&str; 3] = ["to do", "doing", "done"];

const EMPTY: &str = "# To do\n\n# Doing\n\n# Done\n";

type Task = (u32, usize, String);

/// One line of the file. Anything that is not a heading or a task of one of
/// the three lists is kept exactly where it was.
enum Line {
    List(usize),
    Task(Task),
    Other(String),
}

fn parse(text: &str) -> Vec<Line> {
    let (mut list, mut lines) = (Some(0), vec![]);
    for line in text.lines() {
        let task = line.strip_prefix("- ").or_else(|| line.strip_prefix("* "));
        lines.push(if line.starts_with('#') {
            let name = line.trim_start_matches('#').trim();
            list = LISTS.iter().position(|l| name.eq_ignore_ascii_case(l));
            list.filter(|_| line.starts_with("# ")).map_or(Line::Other(line.into()), Line::List)
        } else if let (Some(list), Some(task)) = (list, task) {
            let numbered = task.strip_prefix('#').and_then(|t| t.split_once(' '));
            let (number, text) = match numbered.and_then(|(n, t)| Some((n.parse().ok()?, t))) {
                Some((number, text)) => (number, text),
                None => (0, task),
            };
            Line::Task((number, list, text.trim().to_string()))
        } else {
            Line::Other(line.into())
        });
    }
    // A line someone added by hand gets the next free number.
    let mut next = tasks(&lines).iter().map(|r| r.0).max().unwrap_or(0);
    for line in &mut lines {
        if let Line::Task((number @ 0, ..)) = line {
            next += 1;
            *number = next;
        }
    }
    lines
}

fn tasks(lines: &[Line]) -> Vec<Task> {
    lines.iter().filter_map(|l| if let Line::Task(t) = l { Some(t.clone()) } else { None }).collect()
}

fn write(lines: &[Line]) -> String {
    lines
        .iter()
        .map(|line| match line {
            Line::List(i) => format!("# {}{}\n", LISTS[*i][..1].to_uppercase(), &LISTS[*i][1..]),
            Line::Task((n, _, text)) => format!("- #{n} {text}\n"),
            Line::Other(text) => format!("{text}\n"),
        })
        .collect()
}

/// Put a task at the end of its list.
fn place(lines: &mut Vec<Line>, task: Task) {
    let list = task.1;
    let last = lines.iter().rposition(|l| matches!(l, Line::Task(t) if t.1 == list));
    let heading = lines.iter().position(|l| matches!(l, Line::List(i) if *i == list));
    match (last, heading) {
        (Some(at), _) => lines.insert(at + 1, Line::Task(task)),
        (None, Some(at)) => {
            // Markdown wants a blank line under a heading.
            let blank = matches!(lines.get(at + 1), Some(Line::Other(t)) if t.trim().is_empty());
            if !blank {
                lines.insert(at + 1, Line::Other(String::new()));
            }
            lines.insert(at + 2, Line::Task(task));
            if !matches!(lines.get(at + 3), None | Some(Line::Other(_))) {
                lines.insert(at + 3, Line::Other(String::new()));
            }
        }
        (None, None) => {
            lines.extend([Line::Other(String::new()), Line::List(list), Line::Other(String::new()), Line::Task(task)])
        }
    }
}

fn show(rows: &[Task]) -> String {
    let line = |(n, list, text): &Task| format!("#{n} ({}) {text}", LISTS[*list]);
    if rows.is_empty() { "The board is empty.".into() } else { rows.iter().map(line).collect::<Vec<_>>().join("\n") }
}

/// Read, change and write under a lock, so two conversations cannot lose each
/// other's changes.
fn change(home: &Path, a: &Value) -> Result<(Vec<Task>, String), String> {
    let lock = std::fs::File::create(home.join("board.lock")).map_err(|e| e.to_string())?;
    lock.lock().map_err(|e| e.to_string())?;
    let path = home.join("board.md");
    let mut lines = match std::fs::read_to_string(&path) {
        Ok(text) if !text.trim().is_empty() => parse(&text),
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
            return Err(format!("board.md could not be read, so nothing was changed: {e}"));
        }
        _ => parse(EMPTY),
    };
    let rows = tasks(&lines);
    let text = a["text"].as_str().unwrap_or("").split_whitespace().collect::<Vec<_>>().join(" ");
    let mut take = || {
        let number = a["task"].as_u64().ok_or("say which task by its number")?;
        let at = lines.iter().position(|l| matches!(l, Line::Task(t) if u64::from(t.0) == number));
        match at.map(|at| lines.remove(at)) {
            Some(Line::Task(task)) => Ok(task),
            _ => Err(format!("there is no task #{number}")),
        }
    };
    let said = match a["change"].as_str() {
        None => return Ok((rows.clone(), show(&rows))),
        Some("add") if text.is_empty() => return Err("a task needs some text".into()),
        Some("add") => {
            let task = (rows.iter().map(|r| r.0).max().unwrap_or(0) + 1, 0, text);
            place(&mut lines, task.clone());
            show(&[task])
        }
        Some("move") => {
            let to =
                a["to"].as_str().and_then(|to| LISTS.iter().position(|l| *l == to)).ok_or("move it to which list?")?;
            let mut task = take()?;
            task.1 = to;
            place(&mut lines, task.clone());
            show(&[task])
        }
        Some("remove") => {
            let task = take()?;
            format!("Removed #{} {}", task.0, task.2)
        }
        Some(other) => return Err(format!("the board cannot {other}")),
    };
    replace(&path, &write(&lines)).map_err(|e| e.to_string())?;
    Ok((tasks(&lines), said))
}

#[async_trait]
impl Part for Board {
    fn name(&self) -> &str {
        "board"
    }
    fn about(&self) -> &str {
        "keeps a task board in board.md, which you can edit too"
    }
    fn tools(&self, desk: &Arc<Desk>) -> Vec<Arc<dyn Tool>> {
        let board = spec(
            "board",
            "Show the person's task board, or change it.",
            &[
                ("?change", json!({ "enum": ["add", "move", "remove"] })),
                ("?text", json!({ "type": "string" })),
                ("?task", json!({ "type": "integer" })),
                ("?to", json!({ "enum": LISTS })),
            ],
        );
        vec![desk_tool(desk, board, Effect::Keep, |desk, a| async move {
            let (rows, said) = change(&desk.config.home, &a).map_err(ToolError::Failed)?;
            Ok(Output::data(json!(rows)).view(said))
        })]
    }
    async fn command(&self, assistant: &Arc<Assistant>, arguments: &[String]) -> Result<(), String> {
        let word = |i: usize| arguments.get(i).map_or("", String::as_str);
        let number = || word(1).trim_start_matches('#').parse::<u64>().map_err(|_| "say which task by its number");
        let a = match word(0) {
            "" => json!({}),
            "add" => json!({ "change": "add", "text": arguments[1..].join(" ") }),
            "remove" => json!({ "change": "remove", "task": number()? }),
            "move" => json!({ "change": "move", "task": number()?, "to": arguments[2..].join(" ") }),
            _ => return Err("use `board`, `board add TEXT`, `board move N doing` or `board remove N`".into()),
        };
        println!("{}", change(&assistant.store.home, &a)?.1);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_edited_by_hand_keeps_everything_in_it() {
        let home = tempfile::tempdir().unwrap();
        let path = home.path().join("board.md");
        let text = "Remember the *big* picture.\n\n# To do\n- #4 Buy strings\n  medium gauge\n* tune the piano\n1. a list of my own\n# Doing\n- #2 Learn the alto part\n\n# Someday\n- Learn the cello\n";
        std::fs::write(&path, text).unwrap();
        let (rows, _) = change(home.path(), &json!({ "change": "add", "text": "milk" })).unwrap();
        assert_eq!(rows.iter().map(|r| (r.0, r.1)).collect::<Vec<_>>(), [(4, 0), (5, 0), (6, 0), (2, 1)]);
        change(home.path(), &json!({ "change": "move", "task": 4, "to": "done" })).unwrap();
        let now = std::fs::read_to_string(&path).unwrap();
        for kept in [
            "*big*",
            "  medium gauge",
            "- #5 tune the piano",
            "1. a list of my own",
            "# Someday\n- Learn the cello",
            "# Done\n\n- #4 Buy strings",
        ] {
            assert!(now.contains(kept), "{kept} is gone: {now}");
        }
        // A file it cannot read is not an empty one.
        std::fs::write(&path, b"- caf\xe9\n").unwrap();
        assert!(change(home.path(), &json!({ "change": "add", "text": "milk" })).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"- caf\xe9\n");
    }
}
