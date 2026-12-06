//! The family's typical messages, which the program that measures the rows and
//! the one that weighs a parser both read.

use std::hint::black_box;

use curly_message_parser::{Context, Object, Parser};

// 2026-01-31T00:00:00Z.
pub(crate) const DUE: i64 = 1_769_817_600_000;

// The typical messages a parser has room for, the family's: the suite's copy
// of the set, which it holds to its digest, a text on a line of its own
// there, with no escape.
pub(crate) fn typical() -> Vec<String> {
    let set = include_str!("../../tests/kept.json");
    let (_, after) = set.split_once("\"typical\": [").unwrap();
    let (texts, _) = after.split_once(']').unwrap();
    let texts: Vec<&str> = texts
        .lines()
        .map(|line| line.trim().trim_end_matches(',').trim_matches('"'))
        .filter(|text| !text.is_empty())
        .collect();

    (0..10_000)
        .map(|index| texts[index % texts.len()].replace('@', &index.to_string()))
        .collect()
}

pub(crate) fn typical_payload() -> Object {
    Object::new()
        .with("name", "Ada")
        .with("user", "Ada")
        .with("other", "Grace")
        .with("count", 3)
        .with("state", "live")
        .with("amount", 1234.5)
        .with("when", DUE)
        .with("city", "Paris")
        .with("n", 2)
        .with("place", "docs")
}

// Has `parser` keep each of `messages`: a parser keeps a message resolved
// often enough in a row, whatever the thread draws, within 31 resolutions
// for each of the 16 sights it keeps nothing of and of the three a message
// may take.
pub(crate) fn keep(parser: &Parser, messages: &[String], payload: &Object) {
    let context = Context::new().payload(payload).locale("en");

    for (index, message) in messages.iter().enumerate() {
        let resolutions = if index == 0 { 19 * 31 } else { 3 * 31 + 3 };

        for _ in 0..resolutions {
            black_box(parser.resolve(message.as_str(), &context));
        }
    }
}
