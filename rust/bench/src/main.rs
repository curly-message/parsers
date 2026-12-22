//! Measures the rows of the benchmark that `bench/rows.mjs` lists, so that the
//! family's harness, which runs on Node, measures the parser's release build:
//!
//! ```text
//! curly-message-bench list          one JSON object per row: {"name": ..., "kind": ...}
//! curly-message-bench count <row>   the row's count
//! curly-message-bench serve <row>   sets the row up and writes a line; then, for
//!                                   each byte read, runs one batch of the row and
//!                                   writes a line, until its input closes
//! ```
//!
//! A time row runs a batch of a fixed number of iterations, the same on both
//! sides of a comparison and named in the row, so the round trip over the pipe
//! is a constant both sides pay and a small fraction of what is measured.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::arithmetic_side_effects
)]
// Counting allocations takes a global allocator, and installing one takes an
// unsafe impl.
#![allow(unsafe_code)]

use std::alloc::{GlobalAlloc, Layout, System};
use std::fmt;
use std::hint::black_box;
use std::io::{self, Read, Write};
use std::process::ExitCode;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use curly_message_parser::{Context, IcuIntl, ModifierInput, Object, Parser, Value, cst};

struct Counting;

static ALLOCATIONS: AtomicUsize = AtomicUsize::new(0);

// SAFETY: every call is forwarded to the system allocator unchanged; the count
// is an atomic, which allocates nothing.
unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        ALLOCATIONS.fetch_add(1, Ordering::Relaxed);
        // SAFETY: the caller's contract is passed on as it is.
        unsafe { System.alloc(layout) }
    }

    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        // SAFETY: the caller's contract is passed on as it is.
        unsafe { System.dealloc(ptr, layout) }
    }

    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        ALLOCATIONS.fetch_add(1, Ordering::Relaxed);
        // SAFETY: the caller's contract is passed on as it is.
        unsafe { System.realloc(ptr, layout, new_size) }
    }
}

#[global_allocator]
static GLOBAL: Counting = Counting;

// Messages as a catalogue holds them: interpolation, a selection, a plural, a
// placeholder an option value writes, and a formatted number and date.
const MESSAGES: [&str; 5] = [
    "Hello, {{name}}!",
    "{{name}} has {{count:number}} new {{count:plural; one:message; other:messages}}.",
    "{{gender; male:He; female:She; default:They}} replied to {{thread}}.",
    "{{count:plural; one:{{count}} file; few:{{count}} files; other:{{count}} files}} in {{folder; :the root; default:{{folder}}}}.",
    "Total: {{amount:number}}, due {{due:date}}.",
];

// 2026-01-31T00:00:00Z.
const DUE: i64 = 1_769_817_600_000;

fn catalogue_payload() -> Object {
    Object::new()
        .with("name", "Ada")
        .with("count", 3)
        .with("gender", "female")
        .with("thread", "Plans")
        .with("folder", "docs")
        .with("amount", 1234.5)
        .with("due", DUE)
}

fn intl_parser() -> Parser {
    Parser::builder().intl(IcuIntl::new()).build()
}

fn nested(depth: usize) -> String {
    format!("{}x{}", "{{v; a:".repeat(depth), "}}".repeat(depth))
}

// Numbers as a payload most often holds them: integers and short decimals.
const NUMBERS: &str = "{{a}} {{b}} {{c}} {{d}}";

fn numbers() -> Object {
    Object::new()
        .with("a", 0.5)
        .with("b", 15.0)
        .with("c", 1.0)
        .with("d", 2.75)
}

// A message as a catalogue most often holds one: text alone, or one value.
const PLAIN: &str = "Your changes have been saved.";
const BARE: &str = "{{name}}";

// A number formatted with digits props ask for, and one date format read by
// several placeholders.
const NUMBER: &str = "{{amount:number}}";
const DATES: &str = "{{a:date}} - {{b:date}}, due {{due:date}}";

// One placeholder of each kind a catalogue repeats, over `single()`.
const EQ: &str = "{{gender:eq; male:He; female:She; other:They; none:-; unknown:?; default:They}}";
const PLURAL: &str = "{{count:plural; one:file; other:files}}";
const DATE: &str = "{{due:date}}";
const CURRENCY: &str = "{{amount:currency}}";
const PERCENT: &str = "{{ratio:number}}";
const AGO: &str = "{{delta:ago}}";

fn single() -> Object {
    Object::new()
        .with("gender", "Unknown")
        .with("count", 3)
        .with("due", DUE)
        .with("amount", 1234.5)
        .with("ratio", 0.25)
        .with("delta", -259_200_000)
}

fn dates() -> Object {
    Object::new()
        .with("a", DUE - 86_400_000)
        .with("b", DUE)
        .with("due", DUE + 86_400_000)
}

// One iteration of a time row: resolving `message` over `payload` and
// `props`, in `en`, through `IcuIntl`.
fn formatting(message: &'static str, payload: Object, props: Object) -> Box<dyn FnMut()> {
    let parser = intl_parser();

    Box::new(move || {
        black_box(parser.resolve(
            message,
            &Context::new().payload(&payload).props(&props).locale("en"),
        ));
    })
}

// One iteration of a time row: resolving `message` over `payload` in `en`,
// through `IcuIntl`, with the modifier defaults a parser is built with
// configuring `number`, `currency` and `plural`.
fn defaulted(message: &'static str, payload: Object) -> Box<dyn FnMut()> {
    let parser = Parser::builder()
        .intl(IcuIntl::new())
        .modifier_defaults(
            Object::new()
                .with("number", Object::new().with("minimumFractionDigits", 2))
                .with("currency", Object::new().with("currency", "EUR")),
        )
        .build();

    resolving(parser, message.to_owned(), payload)
}

fn flat(count: usize) -> String {
    (0..count)
        .map(|index| format!("{{{{p{index}}}}}"))
        .collect::<Vec<_>>()
        .join(" ")
}

// One iteration of a time row: resolving `message` over `payload`, in `en`.
fn resolving(parser: Parser, message: String, payload: Object) -> Box<dyn FnMut()> {
    Box::new(move || {
        black_box(parser.resolve(
            message.as_str(),
            &Context::new().payload(&payload).locale("en"),
        ));
    })
}

// A selection as a catalogue writes one, and a line of several values.
const SELECT: &str = "{{gender; male:He; female:She; default:They}} replied.";

fn ten() -> Object {
    (0..10)
        .map(|index| (format!("p{index}"), format!("v{index}")))
        .collect()
}

// One iteration of a time row: resolving each of `messages` over the
// catalogue's payload, in `en`, each with a suffix no earlier iteration
// wrote, so that every text is new to the parser. The suffix is eight
// letters written in place, which costs both sides of a comparison the same
// few nanoseconds.
fn fresh(parser: Parser, messages: &'static [&'static str]) -> Box<dyn FnMut()> {
    let payload = catalogue_payload();
    let mut texts: Vec<String> = messages.iter().map(|&message| message.to_owned()).collect();
    let mut index = 0_u32;

    Box::new(move || {
        for (text, message) in texts.iter_mut().zip(messages) {
            text.truncate(message.len());
            text.extend((0..8).map(|digit| char::from(b'a' + (index >> (4 * digit) & 15) as u8)));
            index += 1;

            black_box(parser.resolve(
                text.as_str(),
                &Context::new().payload(&payload).locale("en"),
            ));
        }
    })
}

// One iteration of a time row: four threads sharing one parser, each
// resolving `message` 10 000 times.
fn shared(message: &'static str) -> Box<dyn FnMut()> {
    let parser = Parser::new();
    let payload = catalogue_payload();

    Box::new(move || {
        std::thread::scope(|scope| {
            for _ in 0..4 {
                scope.spawn(|| {
                    for _ in 0..10_000 {
                        black_box(parser.resolve(message, &Context::new().payload(&payload)));
                    }
                });
            }
        });
    })
}

fn describing(message: String) -> Box<dyn FnMut()> {
    Box::new(move || {
        black_box(cst(&message));
    })
}

// The allocations `run` makes, run once beforehand so that what is set up on
// first use is not counted.
fn allocations(mut run: impl FnMut()) -> f64 {
    run();

    let before = ALLOCATIONS.load(Ordering::Relaxed);

    run();

    (ALLOCATIONS.load(Ordering::Relaxed) - before) as f64
}

// A host value that counts how often it is asked to describe itself.
struct Counted(Arc<AtomicUsize>);

impl fmt::Display for Counted {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.0.fetch_add(1, Ordering::Relaxed);
        formatter.write_str("h")
    }
}

// Where the stack stands in the frame of the code that calls this.
#[inline(never)]
fn stack_mark() -> usize {
    let local = 0_u8;

    std::ptr::from_ref(black_box(&local)).addr()
}

// An option of an Intl modifier's request that describes itself by
// resolving the message that reads it again, `levels` deep, and leaves a
// mark of the stack at each.
struct Requested {
    marks: Arc<Mutex<Vec<usize>>>,
    levels: usize,
    resolution: Arc<Mutex<Option<(Parser, Object)>>>,
}

impl fmt::Display for Requested {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let level = {
            let mut marks = self.marks.lock().unwrap();

            marks.push(stack_mark());
            marks.len()
        };

        if level < self.levels {
            let (parser, props) = self.resolution.lock().unwrap().clone().unwrap();
            let payload = Object::new().with("n", 0);

            black_box(parser.resolve(
                "{{n:number}}",
                &Context::new().payload(&payload).props(&props).locale("en"),
            ));
        }

        formatter.write_str("decimal")
    }
}

// The bytes of stack each level takes, from the marks a modifier left at
// each, outermost first.
fn per_level(marks: &[usize]) -> f64 {
    ((marks[0] - marks[marks.len() - 1]) / (marks.len() - 1)) as f64
}

enum Measure {
    Count(fn() -> f64),
    // Sets the row up and returns one iteration, run `batch` times a batch.
    Time {
        batch: usize,
        setup: fn() -> Box<dyn FnMut()>,
    },
}

struct Row {
    name: &'static str,
    measure: Measure,
}

impl Row {
    fn kind(&self) -> &'static str {
        match self.measure {
            Measure::Count(_) => "count",
            Measure::Time { .. } => "time",
        }
    }

    fn title(&self) -> String {
        match self.measure {
            Measure::Count(_) => self.name.to_owned(),
            Measure::Time { batch, .. } => format!("{}, {}", self.name, times(batch)),
        }
    }
}

fn times(count: usize) -> String {
    if count == 1 {
        return "once".to_owned();
    }

    let digits = count.to_string();
    let mut text = String::new();

    for (index, digit) in digits.chars().enumerate() {
        if index > 0 && (digits.len() - index).is_multiple_of(3) {
            text.push(' ');
        }

        text.push(digit);
    }

    text + " times"
}

const ROWS: &[Row] = &[
    Row {
        name: "allocations: resolving five catalogue messages",
        measure: Measure::Count(|| {
            let parser = intl_parser();
            let payload = catalogue_payload();

            allocations(|| {
                for message in MESSAGES {
                    black_box(
                        parser.resolve(message, &Context::new().payload(&payload).locale("en")),
                    );
                }
            })
        }),
    },
    Row {
        name: "allocations: resolving five catalogue messages a parser keeps",
        measure: Measure::Count(|| {
            let parser = intl_parser();
            let payload = catalogue_payload();
            let resolve = || {
                for message in MESSAGES {
                    black_box(
                        parser.resolve(message, &Context::new().payload(&payload).locale("en")),
                    );
                }
            };

            // Enough resolutions that a parser which keeps messages keeps
            // each of these, whichever it reads for a record and however
            // far apart.
            for _ in 0..1_024 {
                resolve();
            }

            allocations(resolve)
        }),
    },
    Row {
        name: "allocations: resolving nested 10 000 levels",
        measure: Measure::Count(|| {
            let parser = Parser::new();
            let payload = Object::new().with("v", "a");
            let message = nested(10_000);

            allocations(|| {
                black_box(parser.resolve(message.as_str(), &Context::new().payload(&payload)));
            })
        }),
    },
    Row {
        name: "allocations: resolving four numbers written as text",
        measure: Measure::Count(|| {
            let parser = Parser::new();
            let payload = numbers();

            allocations(|| {
                black_box(parser.resolve(NUMBERS, &Context::new().payload(&payload)));
            })
        }),
    },
    Row {
        name: "allocations: the selections of five catalogue messages",
        measure: Measure::Count(|| {
            let parser = Parser::new();

            allocations(|| {
                for message in MESSAGES {
                    black_box(parser.selectors(message));
                }
            })
        }),
    },
    Row {
        name: "allocations: resolving a message with no placeholder",
        measure: Measure::Count(|| {
            let parser = Parser::new();

            allocations(|| {
                black_box(parser.resolve(PLAIN, &Context::new()));
            })
        }),
    },
    Row {
        name: "allocations: cst of five catalogue messages",
        measure: Measure::Count(|| {
            allocations(|| {
                for message in MESSAGES {
                    black_box(cst(message));
                }
            })
        }),
    },
    Row {
        name: "allocations: a payload of 100 owned strings",
        measure: Measure::Count(|| {
            let keys: Vec<String> = (0..100).map(|index| format!("p{index}")).collect();

            allocations(|| {
                black_box(
                    keys.iter()
                        .map(|key| (key.as_str(), key.clone()))
                        .collect::<Object>(),
                );
            })
        }),
    },
    Row {
        name: "allocations: 100 placeholders a modifier answers with an owned string",
        measure: Measure::Count(|| {
            let parser = Parser::builder()
                .modifier("echo", |input: &curly_message_parser::ModifierInput<'_>| {
                    Ok(Some(Value::from(input.value().to_owned())))
                })
                .build();
            let payload = Object::new().with("v", "a");
            let message = "{{v:echo}}".repeat(100);

            allocations(|| {
                black_box(parser.resolve(message.as_str(), &Context::new().payload(&payload)));
            })
        }),
    },
    Row {
        name: "Display calls: one value read by 1 000 placeholders",
        measure: Measure::Count(|| {
            let calls = Arc::new(AtomicUsize::new(0));
            let payload = Object::new().with("h", Value::host(Counted(Arc::clone(&calls))));
            let message = "{{h}}".repeat(1_000);

            black_box(Parser::new().resolve(message.as_str(), &Context::new().payload(&payload)));

            calls.load(Ordering::Relaxed) as f64
        }),
    },
    Row {
        name: "Display calls: one prop read by 100 placeholders",
        measure: Measure::Count(|| {
            let calls = Arc::new(AtomicUsize::new(0));
            let payload = Object::new().with("v", 1);
            let props = Object::new().with(
                "currency",
                Object::new()
                    .with("currency", "USD")
                    .with("ratio", Value::host(Counted(Arc::clone(&calls)))),
            );
            let message = "{{v:currency}}".repeat(100);

            black_box(intl_parser().resolve(
                message.as_str(),
                &Context::new().payload(&payload).props(&props).locale("en"),
            ));

            calls.load(Ordering::Relaxed) as f64
        }),
    },
    Row {
        name: "stack bytes: per level of a modifier reading an option",
        measure: Measure::Count(|| {
            let marks: Arc<Mutex<Vec<usize>>> = Arc::default();
            let mark = Arc::clone(&marks);
            let parser = Parser::builder()
                .intl(IcuIntl::new())
                .modifier("deeper", move |input: &ModifierInput<'_>| {
                    mark.lock().unwrap().push(stack_mark());

                    Ok(input.option_value(0).map(Value::from))
                })
                .build();
            let message = (1..8).fold("{{v:deeper; a:x}}".to_owned(), |inner, _| {
                format!("{{{{v:deeper; a:{inner}}}}}")
            });
            let payload = Object::new().with("v", "a");

            black_box(parser.resolve(
                message.as_str(),
                &Context::new().payload(&payload).locale("en"),
            ));

            per_level(&marks.lock().unwrap())
        }),
    },
    Row {
        name: "stack bytes: per resolution an option of an Intl request starts",
        measure: Measure::Count(|| {
            let marks: Arc<Mutex<Vec<usize>>> = Arc::default();
            let resolution: Arc<Mutex<Option<(Parser, Object)>>> = Arc::default();
            let style = Value::host(Requested {
                marks: Arc::clone(&marks),
                levels: 6,
                resolution: Arc::clone(&resolution),
            });
            let parser = intl_parser();
            let props = Object::new().with("number", Object::new().with("style", style));
            let payload = Object::new().with("n", 0);

            *resolution.lock().unwrap() = Some((parser.clone(), props.clone()));
            black_box(parser.resolve(
                "{{n:number}}",
                &Context::new().payload(&payload).props(&props).locale("en"),
            ));
            *resolution.lock().unwrap() = None;

            per_level(&marks.lock().unwrap())
        }),
    },
    Row {
        name: "stack bytes: per resolution a modifier starts",
        measure: Measure::Count(|| {
            let marks: Arc<Mutex<Vec<usize>>> = Arc::default();
            let mark = Arc::clone(&marks);
            let slot: Arc<Mutex<Option<Parser>>> = Arc::default();
            let again = Arc::clone(&slot);
            let parser = Parser::builder()
                .intl(IcuIntl::new())
                .modifier("down", move |input: &ModifierInput<'_>| {
                    mark.lock().unwrap().push(stack_mark());

                    let levels: usize = input.value().parse().unwrap();

                    if levels == 1 {
                        return Ok(Some(Value::from("leaf")));
                    }

                    let parser = again.lock().unwrap().clone().unwrap();
                    let payload = Object::new().with("v", (levels - 1).to_string());

                    Ok(Some(Value::from(parser.resolve(
                        "{{v:down}}",
                        &Context::new().payload(&payload).locale("en"),
                    ))))
                })
                .build();
            let payload = Object::new().with("v", "6");

            *slot.lock().unwrap() = Some(parser.clone());
            black_box(parser.resolve("{{v:down}}", &Context::new().payload(&payload).locale("en")));
            *slot.lock().unwrap() = None;

            per_level(&marks.lock().unwrap())
        }),
    },
    Row {
        name: "resolve: five catalogue messages",
        measure: Measure::Time {
            batch: 1_000,
            setup: || {
                let parser = intl_parser();
                let payload = catalogue_payload();

                Box::new(move || {
                    for message in MESSAGES {
                        black_box(
                            parser.resolve(message, &Context::new().payload(&payload).locale("en")),
                        );
                    }
                })
            },
        },
    },
    Row {
        name: "resolve: four numbers written as text",
        measure: Measure::Time {
            batch: 10_000,
            setup: || resolving(Parser::new(), NUMBERS.to_owned(), numbers()),
        },
    },
    Row {
        name: "resolve: a message with no placeholder",
        measure: Measure::Time {
            batch: 100_000,
            setup: || resolving(Parser::new(), PLAIN.to_owned(), Object::new()),
        },
    },
    Row {
        name: "resolve: a bare placeholder",
        measure: Measure::Time {
            batch: 100_000,
            setup: || resolving(Parser::new(), BARE.to_owned(), catalogue_payload()),
        },
    },
    Row {
        name: "resolve: a bare placeholder, each text new to the parser",
        measure: Measure::Time {
            batch: 100_000,
            setup: || fresh(Parser::new(), &[BARE]),
        },
    },
    Row {
        name: "resolve: five catalogue messages, each text new to the parser",
        measure: Measure::Time {
            batch: 1_000,
            setup: || fresh(intl_parser(), &MESSAGES),
        },
    },
    Row {
        name: "resolve: a selection among three options",
        measure: Measure::Time {
            batch: 100_000,
            setup: || resolving(Parser::new(), SELECT.to_owned(), catalogue_payload()),
        },
    },
    Row {
        name: "resolve: a selection among three options, each text new to the parser",
        measure: Measure::Time {
            batch: 100_000,
            setup: || fresh(Parser::new(), &[SELECT]),
        },
    },
    Row {
        name: "resolve: 10 placeholders",
        measure: Measure::Time {
            batch: 10_000,
            setup: || resolving(Parser::new(), flat(10), ten()),
        },
    },
    Row {
        name: "resolve: a bare placeholder 10 000 times on each of four threads sharing a parser",
        measure: Measure::Time {
            batch: 10,
            setup: || shared(BARE),
        },
    },
    Row {
        name: "resolve: a selection 10 000 times on each of four threads sharing a parser",
        measure: Measure::Time {
            batch: 10,
            setup: || shared(SELECT),
        },
    },
    Row {
        name: "resolve: a number through Intl, digits from props",
        measure: Measure::Time {
            batch: 10_000,
            setup: || {
                formatting(
                    NUMBER,
                    catalogue_payload(),
                    Object::new().with("number", Object::new().with("minimumFractionDigits", 2)),
                )
            },
        },
    },
    Row {
        name: "resolve: a number through Intl with modifier defaults",
        measure: Measure::Time {
            batch: 10_000,
            setup: || defaulted(NUMBER, catalogue_payload()),
        },
    },
    Row {
        name: "resolve: a plural with modifier defaults",
        measure: Measure::Time {
            batch: 10_000,
            setup: || defaulted(PLURAL, single()),
        },
    },
    Row {
        name: "resolve: a currency with modifier defaults",
        measure: Measure::Time {
            batch: 1_000,
            setup: || defaulted(CURRENCY, single()),
        },
    },
    Row {
        name: "resolve: one date format read by three placeholders",
        measure: Measure::Time {
            batch: 10_000,
            setup: || {
                formatting(
                    DATES,
                    dates(),
                    Object::new().with("date", Object::new().with("dateStyle", "medium")),
                )
            },
        },
    },
    Row {
        name: "resolve: eq over five options",
        measure: Measure::Time {
            batch: 100_000,
            setup: || resolving(Parser::new(), EQ.to_owned(), single()),
        },
    },
    Row {
        name: "resolve: a plural without props",
        measure: Measure::Time {
            batch: 10_000,
            setup: || formatting(PLURAL, single(), Object::new()),
        },
    },
    Row {
        name: "resolve: a date without props",
        measure: Measure::Time {
            batch: 10_000,
            setup: || formatting(DATE, single(), Object::new()),
        },
    },
    Row {
        name: "resolve: a date showing its zone",
        measure: Measure::Time {
            batch: 1_000,
            setup: || {
                formatting(
                    DATE,
                    single(),
                    Object::new().with(
                        "date",
                        Object::new()
                            .with("dateStyle", "medium")
                            .with("timeStyle", "long")
                            .with("timeZone", "Europe/Prague"),
                    ),
                )
            },
        },
    },
    Row {
        name: "resolve: a currency",
        measure: Measure::Time {
            batch: 1_000,
            setup: || {
                formatting(
                    CURRENCY,
                    single(),
                    Object::new().with("currency", Object::new().with("currency", "EUR")),
                )
            },
        },
    },
    Row {
        name: "resolve: a percent",
        measure: Measure::Time {
            batch: 1_000,
            setup: || {
                formatting(
                    PERCENT,
                    single(),
                    Object::new().with("number", Object::new().with("style", "percent")),
                )
            },
        },
    },
    Row {
        name: "resolve: a relative time",
        measure: Measure::Time {
            batch: 1_000,
            setup: || formatting(AGO, single(), Object::new()),
        },
    },
    Row {
        name: "resolve: 5 000 placeholders",
        measure: Measure::Time {
            batch: 10,
            setup: || resolving(Parser::new(), flat(5_000), Object::new()),
        },
    },
    Row {
        name: "resolve: nested 10 000 levels",
        measure: Measure::Time {
            batch: 10,
            setup: || resolving(Parser::new(), nested(10_000), Object::new().with("v", "a")),
        },
    },
    Row {
        name: "resolve: a placeholder of 10 000 blanks",
        measure: Measure::Time {
            batch: 100,
            setup: || {
                resolving(
                    Parser::new(),
                    format!("{{{{{}}}}}", " ".repeat(10_000)),
                    Object::new(),
                )
            },
        },
    },
    Row {
        name: "resolve: a key with 10 000 blanks inside",
        measure: Measure::Time {
            batch: 100,
            setup: || {
                resolving(
                    Parser::new(),
                    format!("{{{{a{}b}}}}", " ".repeat(10_000)),
                    Object::new(),
                )
            },
        },
    },
    Row {
        name: "resolve: 1 000 placeholders that never close",
        measure: Measure::Time {
            batch: 10,
            setup: || resolving(Parser::new(), "{{a; c:".repeat(1_000), Object::new()),
        },
    },
    Row {
        name: "resolve: 5 000 options",
        measure: Measure::Time {
            batch: 10,
            setup: || {
                resolving(
                    Parser::new(),
                    format!("{{{{a{}}}}}", "; a".repeat(5_000)),
                    Object::new().with("a", "a"),
                )
            },
        },
    },
    Row {
        name: "resolve: an option key of 50 000 characters",
        measure: Measure::Time {
            batch: 100,
            setup: || {
                resolving(
                    Parser::new(),
                    format!("{{{{a; {}:v}}}}", "x".repeat(50_000)),
                    Object::new().with("a", "a"),
                )
            },
        },
    },
    Row {
        name: "resolve: wrapper props of 5 000 entries",
        measure: Measure::Time {
            batch: 1_000,
            setup: || {
                let parser = Parser::builder()
                    .modifier("test", |input: &curly_message_parser::ModifierInput<'_>| {
                        Ok(Some(Value::from(input.value())))
                    })
                    .build();
                let entries: Object = (0..5_000)
                    .map(|index| (format!("p{index}"), index))
                    .collect();
                let payload = Object::new().with(
                    "v",
                    Object::new()
                        .with("value", "a")
                        .with("props", Object::new().with("test", entries)),
                );
                let props = Object::new().with("test", Object::new().with("q", 1));

                Box::new(move || {
                    black_box(parser.resolve(
                        "{{v:test}}",
                        &Context::new().payload(&payload).props(&props).locale("en"),
                    ));
                })
            },
        },
    },
    Row {
        name: "resolve: an object of 2 000 short strings, serialized",
        measure: Measure::Time {
            batch: 100,
            setup: || {
                let object: Object = (0..2_000)
                    .map(|index| (format!("key{index}"), format!("value \"{index}\"\n")))
                    .collect();

                resolving(
                    Parser::new(),
                    "{{o}}".to_owned(),
                    Object::new().with("o", object),
                )
            },
        },
    },
    Row {
        name: "resolve: 100 000 nested inline defaults past the nesting limit",
        measure: Measure::Time {
            batch: 1,
            setup: || {
                resolving(
                    Parser::new(),
                    format!(
                        "{}x{}",
                        "{{a; default:".repeat(100_000),
                        "}}".repeat(100_000)
                    ),
                    Object::new(),
                )
            },
        },
    },
    Row {
        name: "resolve: 250 placeholders, a custom modifier reading its own option two levels deep",
        measure: Measure::Time {
            batch: 100,
            setup: || {
                let parser = Parser::builder()
                    .modifier("own", |input: &curly_message_parser::ModifierInput<'_>| {
                        Ok(input.option_value(0).map(Value::from))
                    })
                    .build();

                resolving(
                    parser,
                    "{{v:own; o:{{v:own; o:{{v}}}}}}".repeat(250),
                    Object::new().with("v", "a"),
                )
            },
        },
    },
    Row {
        name: "selectors: five catalogue messages",
        measure: Measure::Time {
            batch: 1_000,
            setup: || {
                let parser = Parser::new();

                Box::new(move || {
                    for message in MESSAGES {
                        black_box(parser.selectors(message));
                    }
                })
            },
        },
    },
    Row {
        name: "cst: five catalogue messages",
        measure: Measure::Time {
            batch: 1_000,
            setup: || {
                Box::new(|| {
                    for message in MESSAGES {
                        black_box(cst(message));
                    }
                })
            },
        },
    },
    Row {
        name: "cst: 5 000 placeholders",
        measure: Measure::Time {
            batch: 10,
            setup: || describing(flat(5_000)),
        },
    },
    Row {
        name: "cst: nested 250 levels",
        measure: Measure::Time {
            batch: 100,
            setup: || describing(nested(250)),
        },
    },
];

fn serve(batch: usize, setup: fn() -> Box<dyn FnMut()>) -> io::Result<()> {
    let mut op = setup();
    let mut input = io::stdin().lock();
    let mut output = io::stdout().lock();
    let mut byte = [0u8];

    output.write_all(b"\n")?;
    output.flush()?;

    while input.read(&mut byte)? == 1 {
        for _ in 0..batch {
            op();
        }

        output.write_all(b"\n")?;
        output.flush()?;
    }

    Ok(())
}

fn run(args: &[String]) -> Result<(), String> {
    let mut output = io::stdout().lock();

    match args {
        [command] if command == "list" => {
            for row in ROWS {
                // Row names hold no character JSON escapes.
                writeln!(
                    output,
                    "{{\"name\":\"{}\",\"kind\":\"{}\"}}",
                    row.title(),
                    row.kind()
                )
                .map_err(|error| error.to_string())?;
            }

            Ok(())
        }
        [command, name] if command == "count" || command == "serve" => {
            let row = ROWS
                .iter()
                .find(|row| row.title() == *name)
                .ok_or_else(|| format!("no row is named {name:?}"))?;

            match (command.as_str(), &row.measure) {
                ("count", Measure::Count(count)) => {
                    writeln!(output, "{}", count()).map_err(|error| error.to_string())
                }
                ("serve", Measure::Time { batch, setup }) => {
                    drop(output);
                    serve(*batch, *setup).map_err(|error| error.to_string())
                }
                _ => Err(format!("the row {name:?} is no {command} row")),
            }
        }
        _ => Err("usage: curly-message-bench list | count <row> | serve <row>".to_owned()),
    }
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();

    match run(&args) {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            let _ = writeln!(io::stderr(), "curly-message-bench: {error}");
            ExitCode::FAILURE
        }
    }
}
