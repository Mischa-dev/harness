//! An agent inside a Rust program, with one tool: `rustc embedded.rs -L ../../bin -l harness` and then `embedded FOLDER NAME WORDS...`
//!
//! FOLDER is a home made by `harness init`, with its broker running (`broker FOLDER/broker.settings`).
use std::panic::{catch_unwind, AssertUnwindSafe};

extern "C" {
    fn harness_live(folder: *const u8, folder_len: usize, name: *const u8, name_len: usize, line: *const u8, line_len: usize, tools: *const u8, tools_len: usize,
                    function: u64, context: u64, out: *mut u8, out_len: usize) -> i64;
}

type Tool<'a> = dyn FnMut(&str, &str, &str) -> Result<String, String> + 'a;

/// What the library calls. A panic mustn't leave it, as there is no Rust above.
unsafe extern "C" fn call(context: u64, name: *const u8, name_len: usize, arguments: *const u8, arguments_len: usize, key: *const u8, key_len: usize, out: *mut u8, room: usize) -> i64 {
    let text = |at: *const u8, len: usize| if len == 0 { String::new() } else { String::from_utf8_lossy(std::slice::from_raw_parts(at, len)).into_owned() };
    let tool = &mut *(context as *mut Box<Tool>);
    let did = catch_unwind(AssertUnwindSafe(|| tool(&text(name, name_len), &text(arguments, arguments_len), &text(key, key_len)))).unwrap_or(Err("the tool panicked".into()));
    let (good, said) = match did { Ok(said) => (true, said), Err(why) => (false, if why.is_empty() { "it failed".into() } else { why }) };
    let length = said.len().min(room);
    std::ptr::copy_nonoverlapping(said.as_ptr(), out, length);
    if good { length as i64 } else { -(length as i64) }
}

/// Lets it live until it rests, and gives what it did, a line of JSON for each thing.
fn live(folder: &str, name: &str, line: &str, tools: &str, tool: Box<Tool>) -> Result<String, String> {
    let (mut tool, mut out) = (tool, vec![0u8; 1 << 20]);
    let size = unsafe {
        harness_live(folder.as_ptr(), folder.len(), name.as_ptr(), name.len(), line.as_ptr(), line.len(), tools.as_ptr(), tools.len(),
                     call as *const () as u64, &mut tool as *mut Box<Tool> as u64, out.as_mut_ptr(), out.len())
    };
    out.truncate((size.unsigned_abs() as usize).min(out.len()));
    let did = String::from_utf8_lossy(&out).into_owned();
    if size > 0 { Ok(did) } else { Err(if size == 0 { "the library broke off".into() } else { did }) }
}

fn main() {
    let given: Vec<String> = std::env::args().collect();
    if given.len() < 4 { eprintln!("embedded FOLDER NAME WORDS..."); std::process::exit(2) }
    let words = given[3..].join(" ").replace('\\', "\\\\").replace('"', "\\\"").replace(|c: char| c < ' ', " ");
    let tools = r#"[{"name":"stock","description":"What is in the store room.","may":"read"}]"#;
    let mut looked = 0;
    let did = live(&given[1], &given[2], &format!(r#"{{"say":"{words}"}}"#), tools, Box::new(|name, _arguments, _key| {
        looked += 1;
        if name == "stock" { Ok("flour: 3 bags. yeast: none.".into()) } else { Err("there is no such tool".into()) }
    }));
    match did { Ok(did) => print!("{did}"), Err(why) => { eprintln!("{why}"); std::process::exit(1) } }
    eprintln!("it looked {looked} times");
}
