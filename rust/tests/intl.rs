#![cfg(feature = "intl")]
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::arithmetic_side_effects
)]

// Resolution through `IcuIntl`, configured explicitly, as an application
// configures it. What each request formats to is the parity test's; this is
// what a message resolves to around it.

use std::fmt;
use std::panic::AssertUnwindSafe;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use curly_message_parser::{
    Api, Context, IcuIntl, Input, Intl, Level, MAX_NESTING, MAX_REENTRY, ModifierError,
    ModifierInput, Object, Parser, ReentryLimit, Report, Request, UNEXPRESSIBLE, Value,
};

fn recording() -> (Parser, Arc<Mutex<Vec<&'static str>>>) {
    let reports: Arc<Mutex<Vec<&'static str>>> = Arc::default();
    let sink = Arc::clone(&reports);
    let parser = Parser::builder()
        .intl(IcuIntl::new())
        .on_report(move |report: &Report| sink.lock().unwrap().push(report.code.as_str()))
        .build();

    (parser, reports)
}

#[test]
fn the_formatting_modifiers_format_in_the_callers_locale() {
    let (parser, reports) = recording();
    let payload = Object::new()
        .with("n", 1234.5678)
        .with("price", 2.5)
        .with("when", "2024-03-05T10:00:00Z")
        .with("delta", -86_400_000);
    let props = Object::new().with("currency", Object::new().with("currency", "EUR"));
    let context = Context::new().payload(&payload).props(&props);

    assert_eq!(
        parser.resolve(
            "{{n:number}} | {{price:currency}} | {{when:date}} | {{delta:ago}}",
            &context.locale("en")
        ),
        "1,234.57 | \u{20ac}2.50 | 3/5/2024 | yesterday"
    );
    assert_eq!(
        parser.resolve("{{n:number}} | {{delta:ago}}", &context.locale("cs")),
        "1\u{a0}234,57 | v\u{10d}era"
    );
    assert!(reports.lock().unwrap().is_empty());
}

// `number` with no props of its own reads its options once for every
// resolution; with props of its own, even empty ones or ones naming what it
// sets itself, it reads them each time, and formats alike where they say the
// same.
#[test]
fn a_number_formats_alike_with_and_without_props_saying_nothing_new() {
    let (parser, reports) = recording();
    let payload = Object::new().with("n", 1234.5678);
    let context = Context::new().payload(&payload).locale("en");
    let props = [
        Object::new(),
        Object::new().with("number", Object::new()),
        Object::new().with("number", Object::new().with("maximumFractionDigits", 2)),
        Object::new().with("plural", Object::new().with("maximumFractionDigits", 0)),
    ];

    for _ in 0..2 {
        assert_eq!(parser.resolve("{{n:number}}", &context), "1,234.57");

        for props in &props {
            assert_eq!(
                parser.resolve("{{n:number}}", &context.props(props)),
                "1,234.57",
                "{props:?}"
            );
        }
    }

    let three = Object::new().with("number", Object::new().with("minimumFractionDigits", 3));

    assert_eq!(
        parser.resolve("{{n:number}}", &context.props(&three)),
        "1,234.568"
    );
    assert_eq!(parser.resolve("{{n:number}}", &context), "1,234.57");
    assert!(reports.lock().unwrap().is_empty());
}

// `IcuIntl` keeps the formatters it built last on each thread, of every kind.
// Each request here is resolved twice in a row on one thread, among requests
// that differ from it in one thing a formatter is built from, past as many as
// are kept and with a tag longer than is kept, and once on a thread of its
// own, where nothing is kept yet.
#[test]
fn a_request_formats_alike_whatever_the_thread_formatted_before() {
    let date = |options: Object| Object::new().with("date", options);
    let number = |options: Object| Object::new().with("number", options);
    let short = || {
        Object::new()
            .with("dateStyle", "medium")
            .with("timeStyle", "short")
    };
    let zoned = || {
        Object::new()
            .with("dateStyle", "medium")
            .with("timeStyle", "long")
    };
    let currency = |options: Object| Object::new().with("currency", options);
    let euro = || Object::new().with("currency", "EUR");
    let percent = || Object::new().with("style", "percent");
    let ago = |options: Object| Object::new().with("ago", options);
    let long_tag = format!("en-x{}", "-abcdefgh".repeat(120));
    let mut requests: Vec<(String, &str, Object)> = vec![
        ("en".into(), "{{n:number}}", Object::new()),
        ("de".into(), "{{n:number}}", Object::new()),
        (
            "en".into(),
            "{{n:number}}",
            number(Object::new().with("useGrouping", false)),
        ),
        (
            "en".into(),
            "{{n:number}}",
            number(Object::new().with("numberingSystem", "arab")),
        ),
        (
            "en".into(),
            "{{n:number}}",
            number(Object::new().with("style", "percent")),
        ),
        (
            "en".into(),
            "{{n:number}}",
            number(Object::new().with("style", "unit").with("unit", "meter")),
        ),
        (long_tag.clone(), "{{n:number}}", Object::new()),
        (
            "en".into(),
            "{{c:plural; one:one; two:two; few:few; other:other}}",
            Object::new(),
        ),
        (
            "en".into(),
            "{{c:ordinal; one:one; two:two; few:few; other:other}}",
            Object::new(),
        ),
        (
            "cy".into(),
            "{{c:plural; one:one; two:two; few:few; other:other}}",
            Object::new(),
        ),
        ("en".into(), "{{when:date}}", Object::new()),
        ("en".into(), "{{when:date}}", date(short())),
        (
            "en".into(),
            "{{when:date}}",
            date(short().with("timeZone", "Asia/Tokyo")),
        ),
        (
            "en".into(),
            "{{when:date}}",
            date(short().with("timeZone", "America/New_York")),
        ),
        (
            "en".into(),
            "{{when:date}}",
            date(short().with("timeZone", "+05:30")),
        ),
        (
            "en".into(),
            "{{when:date}}",
            date(short().with("calendar", "japanese")),
        ),
        (
            "en".into(),
            "{{when:date}}",
            date(short().with("numberingSystem", "arab")),
        ),
        (
            "en".into(),
            "{{when:date}}",
            date(Object::new().with("dateStyle", "full")),
        ),
        (
            "en".into(),
            "{{when:date}}",
            date(Object::new().with("timeStyle", "full")),
        ),
        (long_tag, "{{when:date}}", date(short())),
        (
            "en".into(),
            "{{when:date}}",
            date(zoned().with("timeZone", "Asia/Tokyo")),
        ),
        (
            "en".into(),
            "{{when:date}}",
            date(zoned().with("timeZone", "America/New_York")),
        ),
        (
            "en".into(),
            "{{when:date}}",
            date(zoned().with("timeZone", "+05:30")),
        ),
        ("en".into(), "{{when:date}}", date(zoned())),
        (
            "en".into(),
            "{{when:date}}",
            date(zoned().with("timeStyle", "full")),
        ),
        (
            "en".into(),
            "{{when:date}}",
            date(
                zoned()
                    .with("timeStyle", "full")
                    .with("calendar", "japanese"),
            ),
        ),
        ("en".into(), "{{n:currency}}", currency(euro())),
        ("de".into(), "{{n:currency}}", currency(euro())),
        (
            "en".into(),
            "{{n:currency}}",
            currency(Object::new().with("currency", "USD")),
        ),
        (
            "en".into(),
            "{{n:currency}}",
            currency(euro().with("currencyDisplay", "code")),
        ),
        (
            "en".into(),
            "{{n:currency}}",
            currency(euro().with("currencyDisplay", "name")),
        ),
        (
            "en".into(),
            "{{m:currency}}",
            currency(euro().with("currencySign", "accounting")),
        ),
        ("en".into(), "{{m:currency}}", currency(euro())),
        (
            "en".into(),
            "{{n:currency}}",
            currency(euro().with("numberingSystem", "arab")),
        ),
        (
            "en".into(),
            "{{n:number}}",
            number(percent().with("signDisplay", "always")),
        ),
        (
            "en".into(),
            "{{n:number}}",
            number(percent().with("useGrouping", false)),
        ),
        ("de".into(), "{{n:number}}", number(percent())),
        ("en".into(), "{{days:ago}}", Object::new()),
        ("en".into(), "{{hours:ago}}", Object::new()),
        ("de".into(), "{{days:ago}}", Object::new()),
        (
            "en".into(),
            "{{days:ago}}",
            ago(Object::new().with("style", "short")),
        ),
        (
            "en".into(),
            "{{days:ago}}",
            ago(Object::new().with("style", "narrow")),
        ),
        (
            "en".into(),
            "{{yesterday:ago}}",
            ago(Object::new().with("numeric", "always")),
        ),
        ("en".into(), "{{yesterday:ago}}", Object::new()),
        (
            "en".into(),
            "{{days:ago}}",
            ago(Object::new().with("numberingSystem", "arab")),
        ),
    ];

    for tag in [
        "fr", "es", "it", "pt", "nl", "sv", "da", "fi", "pl", "cs", "ru", "ja", "zh", "ko", "ar",
        "hi", "tr",
    ] {
        requests.push((tag.into(), "{{n:number}} {{when:date}}", Object::new()));
    }

    let payload = Object::new()
        .with("n", 1234.5678)
        .with("m", -1234.5678)
        .with("c", 2)
        .with("when", "2024-03-05T22:45:00Z")
        .with("days", -259_200_000)
        .with("hours", -7_200_000)
        .with("yesterday", -86_400_000);
    let resolve = |(tag, message, props): &(String, &str, Object)| {
        let (parser, reports) = recording();
        let context = Context::new().payload(&payload).locale(tag).props(props);
        let text = parser.resolve(*message, &context);

        assert!(
            reports.lock().unwrap().is_empty(),
            "{tag} {message} {props:?}"
        );
        text
    };
    let afresh: Vec<String> = requests
        .iter()
        .map(|request| std::thread::scope(|scope| scope.spawn(|| resolve(request)).join().unwrap()))
        .collect();

    for _ in 0..2 {
        for (request, afresh) in requests.iter().zip(&afresh) {
            assert_eq!(resolve(request), *afresh, "{request:?}");
            assert_eq!(resolve(request), *afresh, "{request:?}");
        }
    }

    assert_eq!(afresh[0], "1,234.57");
    assert_eq!(afresh[1], "1.234,57");
    assert_eq!(afresh[2], "1234.57");
    assert_eq!(afresh[6], afresh[0]);
    assert_eq!(afresh[7], "other");
    assert_eq!(afresh[8], "two");
    assert_eq!(afresh[9], "two");
    assert_eq!(afresh[11], "Mar 5, 2024, 10:45\u{202f}PM");
    assert_eq!(afresh[12], "Mar 6, 2024, 7:45\u{202f}AM");
    assert_eq!(afresh[13], "Mar 5, 2024, 5:45\u{202f}PM");
    assert_eq!(afresh[14], "Mar 6, 2024, 4:15\u{202f}AM");
    assert_eq!(afresh[19], afresh[11]);
    assert_eq!(afresh[20], "Mar 6, 2024, 7:45:00\u{202f}AM GMT+9");
    assert_eq!(afresh[21], "Mar 5, 2024, 5:45:00\u{202f}PM EST");
    assert_eq!(afresh[22], "Mar 6, 2024, 4:15:00\u{202f}AM GMT+5:30");
    assert_eq!(afresh[23], "Mar 5, 2024, 10:45:00\u{202f}PM UTC");
    assert_eq!(afresh[26], "\u{20ac}1,234.57");
    assert_eq!(afresh[31], "(\u{20ac}1,234.57)");
    assert_eq!(afresh[32], "-\u{20ac}1,234.57");
    assert_eq!(afresh[34], "+123,456.78%");
    assert_eq!(afresh[35], "123456.78%");
    assert_eq!(afresh[37], "3 days ago");
    assert_eq!(afresh[38], "2 hours ago");
    assert_eq!(afresh[42], "1 day ago");
    assert_eq!(afresh[43], "yesterday");
}

#[test]
fn the_facility_keeps_nothing_of_its_own() {
    fn plain<
        T: Copy
            + Default
            + fmt::Debug
            + Send
            + Sync
            + Unpin
            + std::panic::UnwindSafe
            + std::panic::RefUnwindSafe,
    >() {
    }

    plain::<IcuIntl>();
    assert_eq!(size_of::<IcuIntl>(), 0);
}

#[test]
fn a_date_without_a_zone_is_in_utc() {
    let (parser, _) = recording();
    let payload = Object::new().with("when", Value::from(1_709_632_800_000.0));
    let props = Object::new().with("date", Object::new().with("timeStyle", "long"));
    let prague = Object::new().with(
        "date",
        Object::new()
            .with("timeStyle", "long")
            .with("timeZone", "Europe/Prague"),
    );
    let context = Context::new().payload(&payload).locale("en");

    assert_eq!(
        parser.resolve("{{when:date}}", &context.props(&props)),
        "10:00:00\u{202f}AM UTC"
    );
    assert_eq!(
        parser.resolve("{{when:date}}", &context.props(&prague)),
        "11:00:00\u{202f}AM GMT+1"
    );
}

// A parser reads the options its defaults give `date` as it is built: a date
// those alone configure formats, and reports, as one given the same options
// through the context's props, and a layer over them is read as before.
#[test]
fn a_dates_options_from_the_parsers_defaults_read_as_from_any_layer() {
    let payload = Object::new().with("when", Value::from(1_709_632_800_000.0));
    let options = [
        Object::new().with("dateStyle", "short"),
        Object::new()
            .with("dateStyle", "medium")
            .with("timeStyle", "short")
            .with("timeZone", "+05:30"),
        Object::new()
            .with("timeStyle", "long")
            .with("timeZone", "Europe/Prague")
            .with("calendar", "buddhist")
            .with("hourCycle", Value::Undefined),
        Object::new().with("dateStyle", "huge"),
        Object::new().with("timeZone", "Mars/Olympus"),
        Object::new().with("dateStyle", Object::new()),
    ];
    let over = Object::new().with("timeStyle", "short");

    for options in options {
        let reports: Arc<Mutex<Vec<&'static str>>> = Arc::default();
        let sink = Arc::clone(&reports);
        let defaulted = Parser::builder()
            .intl(IcuIntl::new())
            .modifier_defaults(Object::new().with("date", options.clone()))
            .on_report(move |report: &Report| sink.lock().unwrap().push(report.code.as_str()))
            .build();
        let (parser, expected) = recording();
        let context = Context::new().payload(&payload).locale("en");
        let props = Object::new().with("date", options.clone());
        let layered = Object::new().with("date", over.clone());
        let both = Object::new().with(
            "date",
            options
                .iter()
                .chain(over.iter())
                .map(|(key, value)| (key, value.clone()))
                .collect::<Object>(),
        );

        for _ in 0..2 {
            assert_eq!(
                defaulted.resolve("{{when:date}}", &context),
                parser.resolve("{{when:date}}", &context.props(&props)),
                "{options:?}"
            );
            assert_eq!(
                defaulted.resolve("{{when:date}}", &context.props(&layered)),
                parser.resolve("{{when:date}}", &context.props(&both)),
                "{options:?}"
            );
        }

        assert_eq!(*reports.lock().unwrap(), *expected.lock().unwrap());
    }
}

// A parser reads the options its defaults give `number`, `currency` and
// `plural` as it is built: a placeholder those alone configure formats, and
// reports, as one given the same options through the context's props, refused
// or not, and props a context or a wrapper lays over them, `number`'s under a
// plural among them, are read as before.
#[test]
fn the_options_of_the_parsers_defaults_read_as_from_any_layer() {
    let payload = Object::new().with("n", 1).with("x", 1234.5678).with(
        "w",
        Object::new().with("value", 1).with(
            "props",
            Object::new().with("number", Object::new().with("maximumFractionDigits", 0)),
        ),
    );
    let message = "{{n:number}} {{x:number}} {{n:currency}} {{x:currency}} \
                   {{n:plural; one:one; other:other}} {{x:plural; one:one; other:other}} \
                   {{w:number}} {{w:plural; one:one; other:other}}";
    let defaults = [
        Object::new().with("number", Object::new().with("minimumFractionDigits", 1)),
        Object::new()
            .with(
                "number",
                Object::new()
                    .with("style", "percent")
                    .with("maximumFractionDigits", "1")
                    .with("useGrouping", false)
                    .with("signDisplay", Value::Undefined),
            )
            .with("currency", Object::new().with("currency", "usd")),
        Object::new().with(
            "currency",
            Object::new()
                .with("currency", "EUR")
                .with("currencyDisplay", "name")
                .with("style", "decimal"),
        ),
        Object::new()
            .with("number", Object::new().with("maximumFractionDigits", 0))
            .with(
                "plural",
                Object::new()
                    .with("type", "ordinal")
                    .with("minimumFractionDigits", 2),
            ),
        Object::new().with("plural", Object::new().with("roundingMode", "floor")),
        Object::new().with("number", Object::new().with("style", "huge")),
        Object::new().with("currency", Object::new()),
        Object::new().with("plural", Object::new().with("maximumFractionDigits", -1)),
        Object::new().with(
            "number",
            Object::new().with("minimumFractionDigits", Object::new()),
        ),
        Object::new().with("number", Value::from(2)),
    ];
    let over = [
        Object::new(),
        Object::new().with("number", Object::new().with("minimumFractionDigits", 3)),
        Object::new().with("number", Object::new()),
        Object::new().with("currency", Object::new().with("currency", "CZK")),
        Object::new().with("plural", Object::new().with("minimumFractionDigits", 1)),
    ];

    for defaults in defaults {
        let reports: Arc<Mutex<Vec<&'static str>>> = Arc::default();
        let sink = Arc::clone(&reports);
        let defaulted = Parser::builder()
            .intl(IcuIntl::new())
            .modifier_defaults(defaults.clone())
            .on_report(move |report: &Report| sink.lock().unwrap().push(report.code.as_str()))
            .build();
        let (parser, expected) = recording();
        let context = Context::new().payload(&payload).locale("en");

        for _ in 0..2 {
            // The defaults alone read as the same options the context's props
            // hold.
            assert_eq!(
                defaulted.resolve(message, &context),
                parser.resolve(message, &context.props(&defaults)),
                "{defaults:?}"
            );

            // A layer over the defaults reads as the same layer over the
            // context's props, which a wrapper's own props are.
            for over in &over {
                let message = "{{o:number}} {{o:currency}} {{o:plural; one:one; other:other}}";
                let bare = Object::new().with("o", 1);
                let wrapper = Object::new().with(
                    "o",
                    Object::new().with("value", 1).with("props", over.clone()),
                );
                let layered =
                    || parser.resolve(message, &context.payload(&wrapper).props(&defaults));

                assert_eq!(
                    defaulted.resolve(message, &context.payload(&bare).props(over)),
                    layered(),
                    "{defaults:?} {over:?}"
                );
                assert_eq!(
                    defaulted.resolve(message, &context.payload(&wrapper)),
                    layered(),
                    "{defaults:?} {over:?}"
                );
            }
        }

        assert_eq!(*reports.lock().unwrap(), *expected.lock().unwrap());
    }
}

// A host's value in the parser's defaults is read for each placeholder, as
// one the context's props hold: the parser reads nothing of it as it is
// built.
#[test]
fn a_host_value_in_the_parsers_defaults_is_read_for_each_placeholder() {
    let message = "{{n:number}} {{n:currency}} {{n:plural; one:one; other:other}}";
    let payload = Object::new().with("n", 1);
    let context = Context::new().payload(&payload).locale("en");
    let calls = |through_defaults: bool| {
        let count = Arc::new(AtomicUsize::new(0));
        let digits = Value::host(Counted(Arc::clone(&count)));
        let defaults = Object::new()
            .with(
                "number",
                Object::new().with("minimumFractionDigits", digits.clone()),
            )
            .with(
                "currency",
                Object::new()
                    .with("currency", "EUR")
                    .with("currencyDisplay", digits),
            );
        let builder = Parser::builder().intl(IcuIntl::new());
        let (parser, props) = if through_defaults {
            (builder.modifier_defaults(defaults).build(), Object::new())
        } else {
            (builder.build(), defaults)
        };
        let resolved = [
            parser.resolve(message, &context.props(&props)),
            parser.resolve(message, &context.props(&props)),
        ];

        (resolved, count.load(Ordering::Relaxed))
    };
    let (resolved, count) = calls(true);

    assert_eq!((resolved.clone(), count), calls(false));
    assert!(count >= 4, "{count}");
    assert_eq!(resolved[0], resolved[1]);
}

// A host value that counts how often it is asked to describe itself.
struct Counted(Arc<AtomicUsize>);

impl fmt::Display for Counted {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.0.fetch_add(1, Ordering::Relaxed);
        formatter.write_str("1")
    }
}

// Czech `1` is `one` and `1.0` is `many`: a count and the word agreeing
// with it are decided on the digits `number` shows.
#[test]
fn plural_selects_on_the_digits_number_shows() {
    let (parser, _) = recording();
    let payload = Object::new().with("n", 1).with("almost", 1.999);
    let shown = Object::new().with("number", Object::new().with("minimumFractionDigits", 1));
    let context = Context::new().payload(&payload).locale("cs");
    let message =
        "{{n:number}} {{n:plural; one:soubor; few:soubory; many:souboru; other:soubor\u{16f}}}";

    assert_eq!(parser.resolve(message, &context), "1 soubor");
    assert_eq!(
        parser.resolve(message, &context.props(&shown)),
        "1,0 souboru"
    );
    assert_eq!(
        parser.resolve(
            "{{almost:number}} {{almost:plural; one:a; few:b; many:c; other:d}}",
            &context
        ),
        "2 b"
    );
}

#[test]
fn ordinal_selects_a_position() {
    let (parser, _) = recording();
    let message = "{{n:ordinal; one:st; two:nd; few:rd; other:th}}";
    let context = Context::new().locale("en");
    let suffixes: Vec<String> = [1, 2, 3, 4, 11, 12, 13, 21, 22, 101]
        .into_iter()
        .map(|n| parser.resolve(message, &context.payload(&Object::new().with("n", n))))
        .collect();

    assert_eq!(
        suffixes,
        ["st", "nd", "rd", "th", "th", "th", "th", "st", "nd", "st"]
    );
}

#[test]
fn a_deprecated_tag_reads_as_the_tag_that_replaced_it() {
    let (parser, reports) = recording();
    let plural = "{{n:plural; zero:zero; one:one; two:two; few:few; many:many; other:other}}";
    let select = |n: i32, locale: &str| {
        parser.resolve(
            plural,
            &Context::new()
                .payload(&Object::new().with("n", n))
                .locale(locale),
        )
    };
    let payload = Object::new()
        .with("when", "2024-03-05T10:00:00Z")
        .with("delta", -86_400_000);
    let format = |locale: &str| {
        parser.resolve(
            "{{when:date}} | {{delta:ago}}",
            &Context::new().payload(&payload).locale(locale),
        )
    };

    assert_eq!([select(1, "he"), select(2, "he")], ["one", "two"]);
    assert_eq!([select(1, "iw"), select(2, "iw")], ["one", "two"]);
    assert_eq!(select(0, "fil"), "one");
    assert_eq!(select(0, "tl"), "one");
    assert_eq!(format("iw"), format("he"));
    assert_eq!(format("iw-IL"), format("he-IL"));
    assert_eq!(format("en-GB"), "05/03/2024 | yesterday");
    assert!(reports.lock().unwrap().is_empty());
}

#[test]
fn a_request_the_facility_refuses_takes_the_chain() {
    let (parser, reports) = recording();
    let payload = Object::new().with("n", 1);
    let props = Object::new()
        .with("date", Object::new().with("timeZone", "Mars/Olympus"))
        .with(
            "number",
            Object::new()
                .with("minimumFractionDigits", 3)
                .with("maximumFractionDigits", 1),
        )
        .with("currency", Object::new());
    let context = Context::new().payload(&payload).props(&props);

    assert_eq!(
        parser.resolve(
            "{{n:date; default:a}}{{n:number; default:b}}{{n:currency; default:c}}",
            &context.locale("en")
        ),
        "abc"
    );
    assert_eq!(
        parser.resolve("{{n:plural; one:x; default:d}}", &context.locale("en_US")),
        "d"
    );
    assert_eq!(
        std::mem::take(&mut *reports.lock().unwrap()),
        vec!["failed-modifier"; 4]
    );
}

// A request with a tag that is no locale and a number that is not finite is
// refused for its tag, in every style, as Node refuses it.
#[test]
fn a_request_is_refused_for_its_tag_before_its_number() {
    for style in ["decimal", "percent", "currency"] {
        let options = Object::new().with("style", style).with("currency", "EUR");
        let refusal = |number: f64| {
            IcuIntl::new()
                .format(
                    "not a tag",
                    &Request::new(Api::NumberFormat, &options, Input::Number(number)),
                )
                .unwrap_err()
                .to_string()
        };

        assert_eq!(refusal(f64::NAN), refusal(1.0), "{style}");
    }
}

// Section 11.2: a property the facility cannot express formats with what it
// does express, rather than taking the chain.
#[test]
fn an_unexpressible_property_formats_with_what_is_expressed() {
    let (parser, reports) = recording();
    let payload = Object::new().with("v", 2).with("n", 1234);
    let props = Object::new()
        .with(
            "currency",
            Object::new()
                .with("currency", "USD")
                .with("maximumFractionDigits", 0),
        )
        .with("number", Object::new().with("notation", "compact"));
    let context = Context::new().payload(&payload).props(&props).locale("en");

    assert_eq!(
        parser.resolve("{{v:currency}} {{n:number}}", &context),
        "$2.00 1,234"
    );
    assert!(reports.lock().unwrap().is_empty());

    let declared = |api: Api, property: &str| {
        UNEXPRESSIBLE
            .iter()
            .any(|entry| entry.api == api && entry.property == property)
    };

    assert!(declared(Api::NumberFormat, "notation"));
    assert!(declared(Api::NumberFormat, "maximumFractionDigits"));
    assert!(!declared(Api::NumberFormat, "signDisplay"));
    assert!(!declared(Api::DateTimeFormat, "timeStyle"));
}

#[test]
fn a_parser_built_without_the_supplier_knows_none_of_the_six() {
    let reports: Arc<Mutex<Vec<&'static str>>> = Arc::default();
    let sink = Arc::clone(&reports);
    let parser = Parser::builder()
        .on_report(move |report: &Report| sink.lock().unwrap().push(report.code.as_str()))
        .build();
    let payload = Object::new().with("v", 1);

    assert_eq!(
        parser.resolve(
            "{{v:number; default:D}}",
            &Context::new().payload(&payload).locale("en")
        ),
        "D"
    );
    assert_eq!(*reports.lock().unwrap(), ["unknown-modifier"]);
    assert_eq!(parser.levels(), [Level::Core, Level::Extensions]);
    assert_eq!(
        Parser::builder().intl(IcuIntl::new()).build().levels(),
        [Level::Core, Level::Intl, Level::Extensions]
    );
}

// A property whose value describes itself by resolving the message that reads
// it again, over the same payload and props: a resolution reaching itself
// through the facility reading a request's options. Where it `catches` the
// refusal, it counts it and describes itself all the same.
struct Again {
    resolution: Arc<Mutex<Option<(Parser, Object, Object)>>>,
    message: String,
    text: &'static str,
    catches: bool,
    refused: Arc<Mutex<usize>>,
}

impl fmt::Display for Again {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let (parser, payload, props) = self.resolution.lock().unwrap().clone().unwrap();
        let again = || {
            parser.resolve(
                self.message.as_str(),
                &Context::new().payload(&payload).props(&props).locale("en"),
            )
        };

        if self.catches {
            if let Err(refusal) = std::panic::catch_unwind(AssertUnwindSafe(again)) {
                assert_eq!(refusal.downcast_ref(), Some(&ReentryLimit));
                *self.refused.lock().unwrap() += 1;
            }
        } else {
            again();
        }

        formatter.write_str(self.text)
    }
}

// The worst cases of section 13 for the thread's stack with the format's own
// facility, one per modifier whose request reads a property through
// `Display`: `MAX_REENTRY` resolutions in progress, each waiting on its
// request's property as deep into options as a placeholder resolves, on the
// stack the README says a thread needs, in a debug build too. Where the
// innermost property lets its refusal pass, it has no text, and the request
// holding it is refused; where it catches it, the innermost request formats
// at the deepest. The date's zone is one jiff reads no rules for: a zone name
// the process has not used yet is `intl_stack.rs`'s, on a thread of its size.
#[test]
fn a_property_reaching_itself_stops_at_the_reentry_limit() {
    let cases: [(
        &'static str,
        &'static str,
        &'static str,
        &'static str,
        &'static str,
    ); 6] = [
        (
            "{{n:date}}",
            "date",
            "timeZone",
            "UTC",
            "Thursday, January 1, 1970 at 12:00:00\u{202f}AM Coordinated Universal Time",
        ),
        ("{{n:number}}", "number", "style", "decimal", "0"),
        ("{{n:currency}}", "currency", "currency", "USD", "$0.00"),
        (
            "{{n:plural; other:x}}",
            "plural",
            "minimumIntegerDigits",
            "1",
            "x",
        ),
        (
            "{{n:ordinal; other:x}}",
            "ordinal",
            "localeMatcher",
            "lookup",
            "x",
        ),
        ("{{n:ago}}", "ago", "style", "long", "now"),
    ];

    for ((innermost, name, property, text, formatted), catches) in cases
        .into_iter()
        .flat_map(|case| [(case, false), (case, true)])
    {
        std::thread::Builder::new()
            .stack_size(512 * 1024)
            .spawn(move || {
                let reports: Arc<Mutex<Vec<&'static str>>> = Arc::default();
                let sink = Arc::clone(&reports);
                let calls: Arc<Mutex<usize>> = Arc::default();
                let counted = Arc::clone(&calls);
                let parser = Parser::builder()
                    .intl(IcuIntl::new())
                    .on_report(move |report: &Report| {
                        sink.lock().unwrap().push(report.code.as_str());
                    })
                    .modifier("deeper", move |input: &ModifierInput<'_>| {
                        *counted.lock().unwrap() += 1;

                        Ok::<_, ModifierError>(Some(Value::from(
                            input.option_value(0).unwrap_or_default(),
                        )))
                    })
                    .build();
                let message = (1..MAX_NESTING).fold(innermost.to_owned(), |inner, _| {
                    format!("{{{{v:deeper; a:{inner}}}}}")
                });
                let resolution: Arc<Mutex<Option<(Parser, Object, Object)>>> = Arc::default();
                let refused: Arc<Mutex<usize>> = Arc::default();
                let again = Value::host(Again {
                    resolution: Arc::clone(&resolution),
                    message: message.clone(),
                    text,
                    catches,
                    refused: Arc::clone(&refused),
                });
                let mut layer = Object::new().with(property, again);

                if name == "date" {
                    layer = layer.with("dateStyle", "full").with("timeStyle", "full");
                }

                let payload = Object::new().with("v", "a").with("n", 0);
                let props = Object::new().with(name, layer);

                *resolution.lock().unwrap() =
                    Some((parser.clone(), payload.clone(), props.clone()));

                assert_eq!(
                    parser.resolve(
                        message.as_str(),
                        &Context::new().payload(&payload).props(&props).locale("en")
                    ),
                    formatted
                );
                let expected: &[&str] = if catches { &[] } else { &["failed-modifier"] };

                assert_eq!(*reports.lock().unwrap(), expected);
                assert_eq!(*refused.lock().unwrap(), usize::from(catches));
                assert_eq!(*calls.lock().unwrap(), MAX_REENTRY * (MAX_NESTING - 1));

                *resolution.lock().unwrap() = None;
            })
            .unwrap()
            .join()
            .unwrap();
    }
}
