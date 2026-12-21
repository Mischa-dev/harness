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

/// Tasks as `(number, list, text)`, in the order of the file.
fn parse(text: &str) -> Vec<(u32, usize, String)> {
    let (mut list, mut rows) = (0, vec![]);
    for line in text.lines() {
        if let Some(name) = line.strip_prefix("# ") {
            list = LISTS.iter().position(|l| name.trim().eq_ignore_ascii_case(l)).unwrap_or(list);
        } else if let Some(task) = line.trim().strip_prefix("- ") {
            let numbered = task.strip_prefix('#').and_then(|t| t.split_once(' '));
            let (number, text) = match numbered.and_then(|(n, t)| Some((n.parse().ok()?, t))) {
                Some((number, text)) => (number, text),
                None => (0, task),
            };
            rows.push((number, list, text.trim().to_string()));
        }
    }
    // A line someone added by hand gets the next free number.
    let mut next = rows.iter().map(|r| r.0).max().unwrap_or(0);
    for row in rows.iter_mut().filter(|r| r.0 == 0) {
        next += 1;
        row.0 = next;
    }
    rows
}

fn write(rows: &[(u32, usize, String)]) -> String {
    let mut out = String::new();
    for (i, name) in LISTS.iter().enumerate() {
        out += &format!("# {}{}\n\n", name[..1].to_uppercase(), &name[1..]);
        rows.iter().filter(|r| r.1 == i).for_each(|(n, _, text)| out += &format!("- #{n} {text}\n"));
        out.push('\n');
    }
    out
}

fn show(rows: &[(u32, usize, String)]) -> String {
    let line = |(n, list, text): &(u32, usize, String)| format!("#{n} ({}) {text}", LISTS[*list]);
    if rows.is_empty() { "The board is empty.".into() } else { rows.iter().map(line).collect::<Vec<_>>().join("\n") }
}

/// Read, change and write under a lock, so two conversations cannot lose each
/// other's changes.
fn change(home: &Path, a: &Value) -> Result<(Vec<(u32, usize, String)>, String), String> {
    let lock = std::fs::File::create(home.join("board.lock")).map_err(|e| e.to_string())?;
    lock.lock().map_err(|e| e.to_string())?;
    let path = home.join("board.md");
    let mut rows = parse(&std::fs::read_to_string(&path).unwrap_or_default());
    let text = a["text"].as_str().unwrap_or("").split_whitespace().collect::<Vec<_>>().join(" ");
    let find = |rows: &[(u32, usize, String)]| {
        let number = a["task"].as_u64().ok_or("say which task by its number")?;
        rows.iter().position(|r| u64::from(r.0) == number).ok_or(format!("there is no task #{number}"))
    };
    let said = match a["change"].as_str() {
        None => return Ok((rows.clone(), show(&rows))),
        Some("add") if text.is_empty() => return Err("a task needs some text".into()),
        Some("add") => {
            let number = rows.iter().map(|r| r.0).max().unwrap_or(0) + 1;
            rows.push((number, 0, text));
            show(&rows[rows.len() - 1..])
        }
        Some("move") => {
            let to =
                a["to"].as_str().and_then(|to| LISTS.iter().position(|l| *l == to)).ok_or("move it to which list?")?;
            let at = find(&rows)?;
            rows[at].1 = to;
            show(&rows[at..=at])
        }
        Some("remove") => {
            let row = rows.remove(find(&rows)?);
            format!("Removed #{} {}", row.0, row.2)
        }
        Some(other) => return Err(format!("the board cannot {other}")),
    };
    replace(&path, &write(&rows)).map_err(|e| e.to_string())?;
    Ok((rows, said))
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
    fn a_file_edited_by_hand_keeps_its_lines_and_numbers() {
        let rows = parse("# To do\n- #4 Buy strings\n- tune the piano\n# Doing\n- #2 Learn the alto part\n");
        assert_eq!(rows.iter().map(|r| (r.0, r.1)).collect::<Vec<_>>(), [(4, 0), (5, 0), (2, 1)]);
        assert_eq!(parse(&write(&rows)), rows);
    }
}
