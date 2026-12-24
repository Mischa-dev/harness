//! Counts words, which models are bad at.
use harness_part::{object, Part};

fn main() {
    let mut part = Part::new("Counts words and letters");
    part.tool("count_words", "Counts the words and letters of a text", object! { "text": "string" }, |input, _host| {
        let text = input["text"].text();
        Ok(object! { "words": text.split_whitespace().count(), "letters": text.chars().filter(|c| c.is_alphabetic()).count() })
    })
    .reads();
    part.serve()
}
