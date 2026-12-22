#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::arithmetic_side_effects
)]

use std::collections::HashMap;
use std::fmt;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use curly_message_conformance::{Value as Json, parse};
use curly_message_parser::{
    Context, MAX_NESTING, ModifierInput, Object, Parser, ParserBuilder, Selector, SelectorKind,
    Value,
};

// The cases every implementation runs, the same file in each.
const CASES: &str = include_str!("selectors.json");

struct Case {
    name: String,
    message: String,
    registered: Vec<String>,
    selectors: Vec<Listed>,
}

// A selection as a case states one.
#[derive(Debug, PartialEq)]
struct Listed {
    param: String,
    kind: String,
    branches: Vec<String>,
    when: Vec<(String, String)>,
}

fn text(json: &Json, name: &str) -> String {
    json.get(name).and_then(Json::as_str).unwrap().to_owned()
}

fn list<T>(json: &Json, name: &str, read: impl Fn(&Json) -> T) -> Vec<T> {
    match json.get(name) {
        Some(Json::Array(elements)) => elements.iter().map(read).collect(),
        other => panic!("{name} is no list: {other:?}"),
    }
}

fn string(json: &Json) -> String {
    json.as_str().unwrap().to_owned()
}

fn cases() -> Vec<Case> {
    let file = Json::object(vec![("cases".to_owned(), parse(CASES).unwrap())]);

    list(&file, "cases", |case| Case {
        name: text(case, "name"),
        message: text(case, "message"),
        registered: list(case, "registered", string),
        selectors: list(case, "selectors", |entry| Listed {
            param: text(entry, "param"),
            kind: text(entry, "kind"),
            branches: list(entry, "branches", string),
            when: list(entry, "when", |held| {
                (text(held, "param"), text(held, "branch"))
            }),
        }),
    })
}

fn listed(selector: &Selector) -> Listed {
    Listed {
        param: selector.param().to_owned(),
        kind: selector.kind().as_str().to_owned(),
        branches: selector.branches().map(str::to_owned).collect(),
        when: selector
            .when()
            .map(|(param, branch)| (param.to_owned(), branch.to_owned()))
            .collect(),
    }
}

// Every modifier registered here reads every option it is handed and the
// default.
fn registering<'n>(
    builder: ParserBuilder,
    names: impl IntoIterator<Item = &'n str>,
) -> ParserBuilder {
    names.into_iter().fold(builder, |builder, name| {
        builder.modifier(name, |input: &ModifierInput<'_>| {
            for at in 0..input.options() {
                input.option_value(at);
            }

            Ok(Some(Value::from(input.default())))
        })
    })
}

fn configured() -> ParserBuilder {
    #[cfg(feature = "intl")]
    return Parser::builder().intl(curly_message_parser::IcuIntl::new());
    #[cfg(not(feature = "intl"))]
    return Parser::builder();
}

// A payload's value that knows whether its text was asked for.
struct Watched {
    text: String,
    read: Arc<AtomicBool>,
}

impl fmt::Display for Watched {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.read.store(true, Ordering::Relaxed);
        formatter.write_str(&self.text)
    }
}

fn watched(text: &str) -> (Value, Arc<AtomicBool>) {
    let read = Arc::new(AtomicBool::new(false));
    let value = Value::host(Watched {
        text: text.to_owned(),
        read: read.clone(),
    });

    (value, read)
}

#[test]
fn every_shared_case_is_read_as_it_states() {
    let cases = cases();

    assert!(cases.len() > 50, "{}", cases.len());

    for case in cases {
        let names = || case.registered.iter().map(String::as_str);

        // With a facility configured and with none.
        for builder in [Parser::builder(), configured()] {
            let parser = registering(builder, names()).build();
            let selectors: Vec<Listed> =
                parser.selectors(&case.message).iter().map(listed).collect();

            assert_eq!(selectors, case.selectors, "{}: {}", case.name, case.message);
        }
    }
}

#[test]
fn what_is_reserved_in_another_language_is_a_name_like_any() {
    let selectors = Parser::new().selectors(
        "{{hasOwnProperty; valueOf:{{prototype:plural; one:a; __proto__:b}}}}{{x:valueOf; a:{{y; b:c}}}}",
    );

    assert_eq!(selectors.len(), 2);
    assert_eq!(selectors[1].param(), "prototype");
    assert_eq!(
        selectors[1].branches().collect::<Vec<_>>(),
        ["one", "__proto__"]
    );
    assert_eq!(
        selectors[1].when().collect::<Vec<_>>(),
        [("hasOwnProperty", "valueOf")]
    );
}

#[test]
fn a_key_is_the_number_this_parser_reads_it_as() {
    // Hexadecimal is a number here, so `16` after it never selects.
    let selectors = Parser::new()
        .selectors("{{n:plural; 0x10:{{a; x:1}}; 16:{{b; x:1}}; 1e1:{{c; x:1}}; 10:{{d; x:1}}}}");
    let params: Vec<&str> = selectors.iter().map(Selector::param).collect();

    assert_eq!(params, ["n", "a", "c"]);
}

#[test]
fn a_selector_is_a_value_threads_share() {
    fn shared<T: Send + Sync + Clone + fmt::Debug + Eq + 'static>() {}

    shared::<Selector>();
    shared::<SelectorKind>();

    let read = || Parser::new().selectors("{{n:plural; one:{{g; f:her; m:his}}; other:x}}");
    let selectors = read();

    assert_eq!(selectors.clone(), read());
    assert_ne!(selectors[0], selectors[1]);
    assert_eq!(selectors[1].branches().len(), 2);
    assert_eq!(selectors[1].branches().next_back(), Some("m"));
    assert_eq!(selectors[1].when().len(), 1);
}

#[test]
fn no_host_code_runs_and_nothing_is_reported() {
    let parser = Parser::builder()
        .on_report(|report| panic!("{report:?}"))
        .modifier(
            "pick",
            |_: &ModifierInput<'_>| -> Result<Option<Value>, _> { panic!("called") },
        )
        .build();
    let message = format!("{{{{v:pick; a:{{{{g:eq}}}}}}}}{}", "{{v; a:".repeat(20));
    let selectors = parser.selectors(&message);

    assert_eq!(selectors.len(), 1);
    assert_eq!(selectors[0].param(), "g");
}

struct Xorshift(u64);

impl Xorshift {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }

    fn below(&mut self, bound: usize) -> usize {
        (self.next() % bound as u64) as usize
    }

    fn pick<'t>(&mut self, from: &[&'t str]) -> &'t str {
        from[self.below(from.len())]
    }
}

const MODIFIERS: [&str; 14] = [
    "", "", "", "eq", "plural", "plural", "ordinal", "number", "ne", "lt", "gte", "pick", "nobody",
    "date",
];
const KEYS: [&str; 20] = [
    "one", "two", "few", "many", "other", "zero", "One", "0", "-0", "1", "1.0", "1.5", "2", "a",
    "A", "\u{212a}", "k", "default", "default", "",
];
const TEXTS: [&str; 12] = [
    "0", "1", "2", "1.5", "3", "6", "20", "a", "k", "one", "other", "",
];

// Writes a placeholder whose key no other has, so that a read of the key is
// one of this placeholder. `selects` takes the keys of what selects by a
// value, each with whether another placeholder holds it.
fn write(
    random: &mut Xorshift,
    message: &mut String,
    keys: &mut usize,
    depth: usize,
    selects: &mut Vec<(String, bool)>,
) {
    let key = format!("p{keys}");
    let modifier = random.pick(&MODIFIERS);
    let options = random.below(5);
    let mut declares = false;

    *keys += 1;
    message.push_str("{{");
    message.push_str(&key);

    if !modifier.is_empty() {
        message.push(':');
        message.push_str(modifier);
    }

    for _ in 0..options {
        let option = random.pick(&KEYS);

        declares |= !matches!(option, "" | "default");
        message.push_str("; ");
        message.push_str(option);
        message.push(':');

        for _ in 0..2 {
            if depth < MAX_NESTING && random.below(3) == 0 {
                write(random, message, keys, depth + 1, selects);
            }
        }
    }

    message.push_str("}}");

    if matches!(modifier, "eq" | "plural" | "ordinal") || modifier.is_empty() && declares {
        selects.push((key, depth > 1));
    }
}

#[test]
fn a_selection_a_resolution_makes_is_listed() {
    let parser = registering(configured(), ["pick"]).build();
    let mut random = Xorshift(0x9e37_79b9_7f4a_7c15);
    let mut nested = 0;

    for _ in 0..6_000 {
        let mut message = String::new();
        let mut keys = 0;
        let mut selects = Vec::new();

        write(&mut random, &mut message, &mut keys, 1, &mut selects);

        let selectors = parser.selectors(&message);

        for _ in 0..4 {
            let mut payload = Object::new();
            let mut reads = HashMap::new();

            for key in (0..keys).map(|key| format!("p{key}")) {
                if random.below(4) == 0 {
                    continue;
                }

                let (value, read) = watched(random.pick(&TEXTS));

                payload.insert(key.clone(), value);
                reads.insert(key, read);
            }

            let locale = random.pick(&["cy", "en", "ar", "lt"]);

            parser.resolve(&message, &Context::new().payload(&payload).locale(locale));

            for (key, held) in &selects {
                if reads
                    .get(key)
                    .is_some_and(|read| read.load(Ordering::Relaxed))
                {
                    nested += usize::from(*held);
                    assert!(
                        selectors.iter().any(|selector| selector.param() == key),
                        "{key} in {message}"
                    );
                }
            }
        }
    }

    assert!(nested > 2_000, "{nested}");
}

#[cfg(feature = "intl")]
mod reached {
    use curly_message_parser::{NodeKind, NodeRef, cst, modifier_input};

    use super::*;

    const LOCALES: [&str; 4] = ["cy", "ar", "lt", "lv"];

    fn category(kind: &str, number: usize, locale: &str) -> String {
        let message = format!(
            "{{{{n:{kind}; zero:zero; one:one; two:two; few:few; many:many; other:other}}}}"
        );
        let payload = Object::new().with("n", number);

        configured()
            .build()
            .resolve(&message, &Context::new().payload(&payload).locale(locale))
    }

    // A value for which a selection of the case takes `branch` in `locale`.
    fn selecting(enclosing: &Listed, branch: &str, locale: &str) -> Option<String> {
        if enclosing.kind == "select" || modifier_input(branch).is_some() {
            return Some(branch.to_owned());
        }

        (0..=130)
            .find(|&number| {
                category(&enclosing.kind, number, locale) == branch
                    && !enclosing
                        .branches
                        .iter()
                        .any(|key| modifier_input(key) == Some(number as f64))
            })
            .map(|number| number.to_string())
    }

    // The key of each placeholder a registered modifier answers for, or of
    // each a comparison this reader does not list does.
    fn keyed(message: &str, answers: impl Fn(&str) -> bool) -> Vec<String> {
        fn walk(node: NodeRef<'_>, answers: &dyn Fn(&str) -> bool, keys: &mut Vec<String>) {
            if node.kind() == NodeKind::Placeholder {
                let named = |kind| {
                    node.children()
                        .find(|child| child.kind() == kind)
                        .and_then(|child| child.name())
                };
                let options = node.children().any(|child| {
                    child.kind() == NodeKind::OptionKey && child.name() != Some("default")
                });
                let modifier = named(NodeKind::Modifier).filter(|name| !name.is_empty());

                if answers(modifier.unwrap_or(if options { "eq" } else { "" })) {
                    keys.extend(named(NodeKind::Key).map(str::to_owned));
                }
            }

            for child in node.children() {
                walk(child, answers, keys);
            }
        }

        let tree = cst(message);
        let mut keys = Vec::new();

        walk(tree.root(), &answers, &mut keys);

        keys
    }

    #[test]
    fn some_payload_makes_a_resolution_reach_every_selection_listed() {
        let mut reached = 0;

        for case in cases() {
            let hosted = |name: &str| case.registered.iter().any(|registered| registered == name);
            let ordered =
                |name: &str| matches!(name, "ne" | "lt" | "lte" | "gt" | "gte") && !hosted(name);

            if !keyed(&case.message, ordered).is_empty() {
                continue;
            }

            let parser =
                registering(configured(), case.registered.iter().map(String::as_str)).build();

            for (at, entry) in case.selectors.iter().enumerate() {
                let payload = |locale: &str| {
                    let mut texts: HashMap<String, String> = keyed(&case.message, hosted)
                        .into_iter()
                        .map(|key| (key, String::new()))
                        .collect();

                    for (depth, (param, branch)) in entry.when.iter().enumerate() {
                        let enclosing = case.selectors[..at]
                            .iter()
                            .rfind(|other| {
                                other.param == *param
                                    && other.when == entry.when[..depth]
                                    && other.branches.contains(branch)
                            })
                            .unwrap();

                        texts.insert(param.clone(), selecting(enclosing, branch, locale)?);
                    }

                    texts.entry(entry.param.clone()).or_default();

                    Some(texts)
                };
                let found = LOCALES.iter().any(|locale| {
                    payload(locale).is_some_and(|texts| {
                        let mut object = Object::new();
                        let mut flag = None;

                        for (key, text) in texts {
                            let (value, read) = watched(&text);

                            if key == entry.param {
                                flag = Some(read);
                            }

                            object.insert(key, value);
                        }

                        parser.resolve(
                            &case.message,
                            &Context::new().payload(&object).locale(locale),
                        );
                        flag.unwrap().load(Ordering::Relaxed)
                    })
                });

                assert!(found, "{}: {entry:?} in {}", case.name, case.message);
                reached += 1;
            }
        }

        assert!(reached > 50, "{reached}");
    }
}
