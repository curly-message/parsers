#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::arithmetic_side_effects
)]

// A parser keeps what it read of the messages it resolves often, and a
// resolution that reads a message from what was kept answers as one that
// scans and parses it: the same text and the same reports, for messages
// written by hand and at random, on one thread and on several. What is kept
// costs is `allocations.rs`'s to count.

use std::sync::{Arc, Mutex, Weak};

use curly_message_parser::{Context, ModifierError, ModifierInput, Object, Parser, Value};

// Enough resolutions of each message of a few dozen for a parser to keep
// most of them.
const ROUNDS: usize = 64;

const WRITTEN: [&str; 12] = [
    "no placeholder",
    "{{x}}",
    "{{gender; male:He; female:She; default:They}} replied.",
    "{{n:eq; 1:one; 2:two; default:{{n}} of them}}",
    "{{n:gte; 10:many {{x}}; default:few}} and {{n:lt; 2:one; default:{{missing; default:more}}}}",
    "{{a\\:b}} {{x; a\\;b:c; d\\:e:f}} \\{{x}}",
    "{{x:x; first:{{xx; default:{{x}}}}; default:{{n}}}}",
    "{{x:\u{e9}; {{x}} again}}",
    "{{x:unregistered; a:b}} {{x:xx}}",
    "{{x {{x}} }} {{ }} {{x; ; :a; default:b; default:c}}",
    "{{x:default; a:b}}\u{2028}{{",
    "{{{{x}}}}",
];

const ALPHABET: [&str; 21] = [
    "{",
    "}",
    ";",
    ":",
    "\\",
    " ",
    "x",
    "\u{e9}",
    "\u{2028}",
    "{{",
    "}}",
    "{{x",
    "{{xx",
    ":x",
    ":xx",
    ":xxx",
    ":\u{e9}",
    ":default",
    "; x:",
    "; default:",
    "default",
];

struct Xorshift(u64);

impl Xorshift {
    fn below(&mut self, bound: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % bound as u64) as usize
    }

    fn message(&mut self) -> String {
        (0..self.below(40))
            .map(|_| ALPHABET[self.below(ALPHABET.len())])
            .collect()
    }
}

fn payloads() -> Vec<Object> {
    let wrapper = Object::new()
        .with("value", "x")
        .with("default", "\u{e9}")
        .with("props", Object::new().with("x", Object::new().with("x", 1)));

    vec![
        Object::new(),
        Object::new()
            .with("x", "x")
            .with("default", "d")
            .with("gender", "female")
            .with("n", 2),
        Object::new()
            .with("x", 1.5)
            .with("\u{e9}", -0.0)
            .with("xx", u64::MAX)
            .with("n", 12)
            .with("a:b", "colon"),
        Object::new().with("x", wrapper.clone()).with("xx", wrapper),
        Object::new()
            .with("x", vec![Value::Undefined, Value::Null])
            .with("xx", "{{x}}"),
    ]
}

type Reports = Arc<Mutex<Vec<String>>>;

// A parser whose modifiers read their options and their default, fail, and
// resolve again through the parser that called them.
fn parser(reports: &Reports) -> Arc<Parser> {
    let sink = Arc::clone(reports);

    Arc::new_cyclic(|own: &Weak<Parser>| {
        let own = own.clone();

        Parser::builder()
            .on_report(move |report| sink.lock().unwrap().push(format!("{report:?}")))
            .modifier("x", |input: &ModifierInput<'_>| {
                let first = input.option_value(0).unwrap_or_default();
                let keys: Vec<&str> = (0..4).filter_map(|at| input.option_key(at)).collect();

                Ok(Some(Value::from(format!(
                    "{}{first}{}{keys:?}",
                    input.value(),
                    input.default()
                ))))
            })
            .modifier("xx", |_: &ModifierInput<'_>| {
                Err(ModifierError::new("fails"))
            })
            .modifier("\u{e9}", move |input: &ModifierInput<'_>| {
                let message = input.option_value(0).unwrap_or(input.value()).to_owned();
                let payload = Object::new().with("x", message.as_str());
                let parser = own.upgrade().unwrap();

                Ok(Some(Value::from(parser.resolve(
                    message.as_str(),
                    &Context::new().payload(&payload),
                ))))
            })
            .modifier("default", |input: &ModifierInput<'_>| {
                Ok(Some(Value::from(input.props().to_object())))
            })
            .build()
    })
}

// What a resolution answers and reports.
fn answer(
    parser: &Parser,
    reports: &Reports,
    message: &str,
    payload: &Object,
) -> (String, Vec<String>) {
    let props = Object::new().with("x", Object::new().with("y", 2));
    let context = Context::new()
        .payload(payload)
        .props(&props)
        .locale("en")
        .id("kept");
    let output = parser.resolve(message, &context);

    (output, std::mem::take(&mut reports.lock().unwrap()))
}

// What a parser that has kept nothing answers: one resolves its first
// messages without keeping any.
fn scanned(message: &str, payload: &Object) -> (String, Vec<String>) {
    let reports = Reports::default();

    answer(&parser(&reports), &reports, message, payload)
}

fn assert_kept_as_scanned(messages: &[(String, usize)], payloads: &[Object]) {
    let expected: Vec<_> = messages
        .iter()
        .map(|(message, payload)| scanned(message, &payloads[*payload]))
        .collect();
    let reports = Reports::default();
    let parser = parser(&reports);

    for round in 0..ROUNDS {
        for ((message, payload), expected) in messages.iter().zip(&expected) {
            assert_eq!(
                answer(&parser, &reports, message, &payloads[*payload]),
                *expected,
                "{message:?} in round {round}"
            );
        }
    }
}

// The messages written by hand over each payload, with two a parser does not
// keep: one whose record would be past the bound, one too long to look up.
fn written(payloads: &[Object]) -> Vec<(String, usize)> {
    WRITTEN
        .iter()
        .map(|&message| message.to_owned())
        .chain(["{{x}}".repeat(1_500), "{{x}} and ".repeat(1_000)])
        .flat_map(|message| (0..payloads.len()).map(move |payload| (message.clone(), payload)))
        .collect()
}

#[test]
fn a_message_resolved_again_answers_and_reports_the_same() {
    let payloads = payloads();

    assert_kept_as_scanned(&written(&payloads), &payloads);
}

#[test]
fn messages_written_at_random_answer_and_report_the_same_resolved_again() {
    let payloads = payloads();
    let mut random = Xorshift(0x9e37_79b9_7f4a_7c15);

    // A parser for every hundred messages, so that each keeps most of its
    // own and none spends its budget.
    for _ in 0..30 {
        let messages: Vec<_> = (0..100)
            .map(|_| (random.message(), random.below(payloads.len())))
            .collect();

        assert_kept_as_scanned(&messages, &payloads);
    }
}

#[test]
fn threads_sharing_a_parser_answer_the_same() {
    let payloads = payloads();
    let mut random = Xorshift(0x2545_f491_4f6c_dd1d);
    let mut messages = written(&payloads);

    messages.extend((0..200).map(|_| (random.message(), random.below(payloads.len()))));

    let expected: Vec<String> = messages
        .iter()
        .map(|(message, payload)| scanned(message, &payloads[*payload]).0)
        .collect();
    let reports = Reports::default();
    let parser = parser(&reports);

    std::thread::scope(|scope| {
        for thread in 0..8 {
            let (parser, messages, expected, payloads) = (&parser, &messages, &expected, &payloads);

            scope.spawn(move || {
                let props = Object::new().with("x", Object::new().with("y", 2));

                for round in 0..ROUNDS {
                    // Each thread meets the messages in an order of its own.
                    for step in 0..messages.len() {
                        let at = (step + 37 * thread + round) % messages.len();
                        let (message, payload) = &messages[at];
                        let context = Context::new()
                            .payload(&payloads[*payload])
                            .props(&props)
                            .locale("en")
                            .id("kept");

                        assert_eq!(parser.resolve(message.as_str(), &context), expected[at]);
                    }
                }
            });
        }
    });
}

#[test]
fn a_parser_is_shared_and_sent_across_threads() {
    fn shared<T: Send + Sync>() {}

    shared::<Parser>();
}
