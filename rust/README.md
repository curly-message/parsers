# curly-message-parser

[![crates.io](https://img.shields.io/crates/v/curly-message-parser)](https://crates.io/crates/curly-message-parser)
[![tests](https://github.com/curly-message/parsers/actions/workflows/tests-rust.yml/badge.svg?branch=main)](https://github.com/curly-message/parsers/actions/workflows/tests-rust.yml)

The Rust implementation of the
[Curly Message Format](https://github.com/curly-message/spec).

```rust
use curly_message_parser::{Context, Object, Parser};

let parser = Parser::new();
let greeting = "Hello, {{name; default:Guest;}}!";
let payload = Object::new().with("name", "Alice");

assert_eq!(parser.resolve(greeting, &Context::new().payload(&payload)), "Hello, Alice!");
assert_eq!(parser.resolve(greeting, &Context::new()), "Hello, Guest!");
```

The parser claims the Core level of the format, the syntax, the resolution
and the comparisons `eq`, `ne`, `lt`, `lte`, `gt` and `gte`, and the
Extensions level: the modifiers a host registers. It claims the Intl level
too where it is handed a facility to format with (see [Intl](#intl)). A
placeholder naming a modifier nobody registered resolves to its fallback chain
and reports `unknown-modifier`; it is never run as a comparison instead.

## Install

```sh
cargo add curly-message-parser
```

The crate needs Rust 1.88 or newer, and has no dependencies without the
`intl` feature (see [Intl](#intl)). Each change is tested on Rust 1.88 and on
the current stable release, on Linux and Windows with and without `intl`, and
again from the `.crate` a release ships; what is on `main`, and each release
before it is published, also on macOS on the current stable release with
`intl`. A prerelease, such as
`1.1.0-next.0`, is picked only by a requirement that names a prerelease of
its version, `curly-message-parser = "1.1.0-next.0"`.

## Resolving a message

`Parser::resolve` takes a message and a `Context` holding what the
resolution reads besides it: the payload, the props and the locale handed to
modifiers, and the id the caller knows the message by. Each is optional. A message is text, or a [`Value`] that
converts to text before anything reads it; an absent message, or one no
conversion describes, resolves to the empty string.

Resolution falls back rather than failing. A placeholder the payload holds
no value for takes its fallback chain: the wrapper's `default`, then the
payload's own `default` entry, then the `default` the placeholder writes
inline, then the empty string. The one resolution that fails is one asked
for while `MAX_REENTRY` are in progress on its thread: it is refused, and
`resolve` unwinds with [`ReentryLimit`] into the code that asked, unless the
thread already unwinds (see [Limits](#limits)). A `Parser` is cheap to clone
and may be shared across threads.

A comparison reads the value and the option keys as text: `eq` and `ne`
compare them ignoring case, lowered by `str::to_lowercase`, so by the Unicode
version of the standard library the crate is compiled with
(`char::UNICODE_VERSION`: Unicode 16 on Rust 1.88, newer on later toolchains),
and `lt`, `lte`, `gt` and `gte` read both as
numbers the way ECMAScript reads text as a number, so ` 12 ` and `0x10` are
numbers and `12px` and `inf` are not. A comparison that selects nothing takes
the fallback chain. One that declares no options was asked to select from
nothing, and reports `missing-options`.

## Modifiers

A modifier is a function of what a placeholder hands it, registered under the
name placeholders spell it with:

```rust
use curly_message_parser::{Context, ModifierError, ModifierInput, Object, Parser, Value};

let parser = Parser::builder()
    .modifier("initial", |input: &ModifierInput<'_>| {
        match input.value().chars().next() {
            Some(first) => Ok(Some(Value::from(first.to_string()))),
            None => Err(ModifierError::new("nothing to take an initial of")),
        }
    })
    .build();
let payload = Object::new().with("name", "Ada").with("empty", "");
let context = Context::new().payload(&payload);

assert_eq!(parser.resolve("{{name:initial}}.", &context), "A.");
assert_eq!(parser.resolve("{{empty:initial; default:?}}", &context), "?");
```

A modifier is called only for a value the payload holds, and is handed it as
text, with:

* the options in the order the placeholder writes them, a key written twice
  kept twice and the inline default none of them. An option's value is
  message text, rendered when the modifier first asks for it and not again;
  one it never asks for is never rendered.
* the default: the placeholder's fallback chain, walked when the modifier
  first asks for it. A link it never asks for is never read, and never
  reported.
* the props composed under its own name (section 11.2): those the parser was
  built with by `modifier_defaults`, then the context's, then the wrapper's,
  each overriding the properties it names. `Undefined` names nothing, and
  `Null` is a property like any other. They are a [`Props`], read where the
  layers hold them and never copied, so composing them costs a placeholder
  nothing, whatever they hold (see [Limits](#limits)); `to_object` makes an
  object of them.
* the locale, as the caller wrote it.

Every accessor borrows the input alone, so a modifier may hold any number of
their answers at once.

The input lives no longer than the call, but a modifier may lend it for the
length of the call, through a scoped thread-local say, to host code the
parser calls meanwhile: another modifier, a value's `Display`, a report
handler. The parser tells the reads made through it apart by the **current
modifier**: the one whose call is the innermost call of a modifier on the
thread that has not returned, one of the format's own or a host's alike. The
call of one of the format's own lasts from the test of its value, through
the conversion of its props and the call of its [`Intl`] facility, to the end
of what it selected rendering, the option or the fallback chain; the chain a
placeholder takes where its modifier failed renders after the call, as it does
for a host's. A modifier stays
current through whatever host code runs beneath its call, a value's
`Display`, a report handler, a resolution it starts, until that code calls
another modifier, and is current again once that one returns.

While a modifier is current, its reads of its own options and default are the
walk's, whatever code beneath the call makes them, as long as none of that
placeholder's options or default is being rendered when it is made: the
nesting limit alone bounds them. Any other read that renders an option or
walks a default counts as one more resolution in progress on the thread while
it does, toward `MAX_REENTRY` (see [Limits](#limits)), and gives its place
back when it returns. An option's value and a default are produced at most
once per resolution, so a read of text already produced holds no place and
answers that text.

A counted read made with `MAX_REENTRY` in progress is refused, and so,
whatever the count and whoever reads, the current modifier reading its own
placeholder included, is a read of an option or a default made from inside
its own rendering. A refused read answers the empty string, records nothing,
so a later read that is not refused renders the text, and fails nothing and
reports nothing: the code that made it carries on with the empty string, and
what a modifier then answers is taken as any answer is.

`Ok(Some(value))` is the answer, and converts to text as a payload value
does, a structure included. `Ok(None)`, or `Undefined`, is no answer: the
placeholder takes its fallback chain and nothing is reported. `Err(_)` and a
panic are failures: the placeholder takes its fallback chain and reports
`failed-modifier`. A modifier registered under a name the format defines,
`eq` included, replaces the comparison: it is called with whatever options
the placeholder declares, none included.

## Intl

The formatting modifiers `number`, `currency`, `date` and `ago`, and the
plural selections `plural` and `ordinal` (sections 11.2 and 11.5), delegate
to a facility the parser is built with: an [`Intl`], handed a request in the
vocabulary of ECMA-402, the facility, the options it is constructed with and
the input. The crate's own is `IcuIntl`, over [ICU4X](https://github.com/unicode-org/icu4x),
behind the `intl` feature:

```sh
cargo add curly-message-parser --features intl
```

```rust
# #[cfg(feature = "intl")]
# {
use curly_message_parser::{Context, IcuIntl, Object, Parser};

let parser = Parser::builder().intl(IcuIntl::new()).build();
let payload = Object::new().with("n", 1234.5678).with("files", 3);
let context = Context::new().payload(&payload).locale("en");

assert_eq!(parser.resolve("{{n:number}}", &context), "1,234.57");
assert_eq!(
    parser.resolve("{{files:plural; one:# file; other:# files}}", &context),
    "# files"
);
# }
```

The feature configures nothing. A parser claims the Intl level only where
its builder is handed a facility, so one crate enabling `intl` never changes
what another crate's parser resolves: without `.intl(..)`, each of the six
names is a modifier nobody registered. A host may hand a facility of its own,
with or without the feature, and a modifier a host registers under one of the
names still replaces the format's. A facility that refuses a request, or
panics, is a modifier that could not answer: the placeholder takes its
fallback chain and reports `failed-modifier`. With no locale, or an empty
one, a formatting modifier renders the empty string and reports
`missing-locale`.

`IcuIntl` judges a request as ECMA-402 does, and reads the options as
ECMA-402 reads them, coercions included: a property ECMA-402 raises a
`RangeError` or a `TypeError` for is a refusal, a `currency` style naming no
well-formed `currency` among them. So is a locale ECMA-402 reads as no
structurally valid language tag (`en_US`, `i-klingon`, `en-fonipa-fonipa`).
Before any data is read, a locale is canonicalized by the alias data ICU4X
carries, so a tag CLDR lists as an alias reads as the tag it names (`iw` as
`he`).
A well-formed locale ICU4X holds no data for (`zz`) formats with the data its
locale fallback finds, the root locale's at last, as ECMA-402 falls back to a
locale it holds. `IcuIntl` reads a property as
ECMAScript's ToNumber and ToString would, except that an array or an object
reads as no number and as no text, where ECMAScript would read the text its
`toString` gives. A facility a host hands judges its own requests: the parser
hands it each one with the locale as the caller wrote it.

* **Locale data** is ICU4X 2.4's (CLDR 49), compiled into the binary: no
  file to ship, and the linker drops what is not used. It adds about 7 MB to
  a stripped release binary (x86_64 Linux: 0.5 MB without the feature,
  7.6 MB with every modifier used), most of it time zones and their names.
  ICU4X 2.4 is a locked dependency: with `intl`, an application's graph must
  hold ICU4X 2.4.x. What ICU4X has to say about data it lacks goes to the
  [`log`](https://docs.rs/log) facade, which the application routes. The
  locale data and rules of the Intl level are ICU4X's, and so are its
  aliases and its locale fallback: a tag whose alias names a locale ICU4X
  holds no data for reads the data that locale falls back to. Where ICU4X's
  data, aliases or fallback differ from another host's,
  `IcuIntl` answers as ICU4X does, and its output differs by locale data
  alone (section 11.2).
* **Formatters are kept.** Each thread keeps the formatters `IcuIntl` built
  last, of numbers, percents, currencies, plural rules, dates and relative
  times, at most 16 of them, built for at most 1 KiB of locale tags,
  numbering systems and calendars between them, and lets go of the one used
  longest ago first; a request whose tag, numbering system and calendar come
  to more than 1 KiB together keeps nothing. A request for what one of them
  was built for formats with it, and reads no locale data, so ICU4X logs
  nothing for it again.
* **Dates** are read as a timestamp first, as section 11.2 orders it, and
  otherwise by this grammar: `YYYY[-MM[-DD]]`, or `+YYYYYY[-MM[-DD]]` or
  `-YYYYYY[-MM[-DD]]`; then optionally `T`, `t` or one space and
  `HH:mm[:ss[.fraction]]`; then, after at most one space, `Z`, `z`, `UTC`,
  or an offset of `+` or `-` and `HH:mm`, `HHmm` or `HH:mm:ss`; then any
  number of bracketed annotations, read and ignored. That reads RFC 3339 but
  for a leap second (`23:59:60`), which Node's `Date.parse` does not read
  either, jiff's `Timestamp` and `Zoned`, chrono's `DateTime` and
  `NaiveDateTime` and the `time` crate's `OffsetDateTime` as their `Display`
  writes them. What names no offset is in UTC, and a day past the month's
  last rolls into the next (`2024-02-30` is March 1), as `Date.parse` rolls
  it. Text the grammar does not read, a phrase such as `next monday` among
  it, is no date: the placeholder takes its fallback chain and reports
  `failed-modifier`.
* **Time zones.** A request naming no `timeZone` formats in UTC: there is no
  host zone to read, and reading the system's would make a message's text
  depend on the machine it is resolved on. `UTC`, `Etc/UTC`, `Etc/GMT` and
  `GMT` are UTC; `+` or `-` and `HH`, `HHmm` or `HH:mm` is a fixed offset;
  and an IANA name is read from
  [jiff](https://github.com/BurntSushi/jiff)'s bundled time zone database at
  the instant formatted. Past the last instant jiff represents (year 9999),
  the offset is the one at the instant whole 400-year Gregorian cycles
  earlier, on which a zone's yearly rule repeats; before the first, it is
  the one there.
* **What `IcuIntl` cannot express** is listed in `UNEXPRESSIBLE`. A request
  naming such a property formats with what is expressed, as section 11.2 has
  it, and never takes the chain on its account:

  | Request | Properties | When |
  | --- | --- | --- |
  | `NumberFormat` | `notation`, `compactDisplay`, `unit`, `unitDisplay`, `localeMatcher` | always |
  | `NumberFormat` | `minimumIntegerDigits`, `minimumFractionDigits`, `maximumFractionDigits`, `minimumSignificantDigits`, `maximumSignificantDigits`, `roundingIncrement`, `roundingMode`, `roundingPriority`, `trailingZeroDisplay`, `useGrouping` | `style` is `currency`: ICU4X formats an amount with the currency's own digits and the locale's grouping |
  | `DateTimeFormat` | `weekday`, `era`, `year`, `month`, `day`, `dayPeriod`, `hour`, `minute`, `second`, `fractionalSecondDigits`, `timeZoneName`, `hour12`, `hourCycle`, `formatMatcher`, `localeMatcher` | always |
  | `RelativeTimeFormat` | `localeMatcher` | always |
  | `PluralRules` | `localeMatcher` | always |

* **Text that differs from Node's.** Where both express a request, the text
  is CLDR's through ICU4X's patterns, and a test holds it to Node 22's
  answers. No list of the differences is complete: the locale data of ICU4X
  and of the ICU4C that Node carries differ in patterns, symbols and plural
  rules from locale to locale, past what a list can follow. Among them:
  * a time writes CLDR's narrow no-break space before its day period
    (`10:00\u{202f}AM`), where V8 writes a space;
  * with no style, ICU4X pads day and month outside English: `05.03.2024`
    (de), `05. 03. 2024` (cs), `2024/03/05` (ja), `05-03-2024` (nl),
    `05.03.2024` (pl), where Node writes `5.3.2024`, `5. 3. 2024`,
    `2024/3/5`, `5-3-2024`, `5.03.2024`;
  * before year 1, ICU4X shows the era (`1/1/2 BC`), which Node omits;
  * with `dateStyle: "short"`, a year outside 1950 to 2049 is written in full
    (`6/15/2050`, `15.06.2050` in de), where Node writes two digits
    (`6/15/50`, `15.06.50`);
  * Czech `timeStyle: "full"` has no comma before the zone name;
  * a locale ICU4X holds no data for formats with the root locale's
    (`1970-01-01` at `zz`), where Node formats with its default locale's
    (`1/1/1970`);
  * English digits of the `arab` numbering system keep the Latin grouping
    separator;
  * a `timeZone` of offset zero (`+00:00`) is named `GMT+0`, where Node
    writes `GMT`;
  * ICU4X reckons the `islamic` calendar otherwise than Node, a day off it on
    some dates (5 March 2024 is the 24th of Shaban 1445 AH, where Node writes
    the 25th);
  * past year 9999, a time zone the locale names keeps its name (`EST`),
    where Node writes its offset (`GMT-5`).

The ICU4X crates are licensed under
[Unicode-3.0](https://www.unicode.org/license.txt), and jiff and its time
zone database under MIT or the Unlicense; enabling `intl` brings their terms
into the binary.

## Reports

What a resolution could not resolve leaves through the handler a parser is
built with, and nowhere else:

```rust
use std::sync::{Arc, Mutex};

use curly_message_parser::{Code, Context, Parser};

let codes = Arc::new(Mutex::new(Vec::new()));
let sink = Arc::clone(&codes);
let parser = Parser::builder()
    .on_report(move |report| sink.lock().unwrap().push(report.code))
    .build();

assert_eq!(parser.resolve("{{count:sum; default:none}}", &Context::new()), "none");
assert_eq!(*codes.lock().unwrap(), [Code::UnknownModifier]);
```

A report carries its code, the origin the code declares, the id of the
resolution, the limit it reached where it reached one, and the placeholder
that reported as the message spells it: never a payload value. That text is
cut to `MAX_REPORTED_LENGTH` bytes on a character boundary and escaped as the
contents of a JSON string, every line terminator included, so a message
cannot forge a line wherever a report is written. Reports are emitted in walk
order. A handler that panics is contained, and the resolution carries on.

Containment catches a panic as it unwinds, a modifier's, a facility's or a
`Display`'s as much as a handler's, so it needs the default
`panic = "unwind"`; under `panic = "abort"` a panic ends the process wherever
it happens, and so does the refusal of a resolution past `MAX_REENTRY`
(below). The process's panic hook still runs for a contained panic, and
prints what it prints for any other; that refusal runs none.

## Limits

| Constant | Value | Bounds |
| --- | --- | --- |
| `MAX_OUTPUT_LENGTH` | 100 000 | bytes of UTF-8 of placeholder results the output carries; the message's own text is not counted and always renders |
| `MAX_READ_LENGTH` | 100 000 | bytes of UTF-8 of value text a resolution reads |
| `MAX_CONVERSION_NODES` | 100 000 | nodes one conversion of a value visits |
| `MAX_SERIALIZED_LENGTH` | 10 000 000 | bytes of UTF-8 one serialization of a value writes |
| `MAX_NESTING` | 8 | levels a placeholder may nest and still resolve |
| `MAX_REENTRY` | 8 | resolutions in progress at once on one thread, and the reads of a lent input's options and default that are not the walk's |

The text limits count bytes of UTF-8, the unit a `str` measures its length
in, which section 13 lets a host count in: a character outside ASCII counts
two to four, where `js/` counts it one or two code units of UTF-16.
`MAX_SERIALIZED_LENGTH` is far above the 100 000 section 13 asks the
conversion limit to permit, and below the most a string holds in V8,
536 870 888 code units of UTF-16, which bounds a serialization in `js/`: a
value whose text lies between the two converts there and is
`unserializable-value` here.

A placeholder nested past `MAX_NESTING` takes its fallback chain and reports
`nesting-limit`. The walk keeps what it nests on a stack of its own, so a
message nested any depth resolves without a call per level, and so does a
value nested any depth convert. What does reach the thread's stack is host
code the parser calls: a modifier, and the option or default it asks for,
each rendered by a call of its own and so at most `MAX_NESTING` deep; the
[`Intl`] facility a parser formats with; a resolution a modifier, the
facility, a report handler or a value's `Display` starts from inside another;
and an option or default that host code reads through an input a modifier
lent it, where the read is not the walk's (see [Modifiers](#modifiers)).

A thread that runs out of stack aborts the process, which nothing can
contain, so `MAX_REENTRY` is the bound that stands in for the host's own
limit on a resolution reaching itself (section 13). It counts the
resolutions in progress on one thread, across every parser, and the reads of
a lent input's options and default that are not the walk's while each renders
its text, and nothing of the walk of one, so a resolution is never cut short
within its nesting by the ones around it. A counted read past the bound is
refused differently from a resolution: it answers the empty string, unwinds
nothing and fails nothing (see [Modifiers](#modifiers)). A resolution asked for while `MAX_REENTRY` are in
progress on its thread is refused before anything is read: `resolve` unwinds
with [`ReentryLimit`] into the host code that asked, without running the
panic hook. That code may catch it, as it may any panic. A `Parser` holds
host code and is not `RefUnwindSafe`, so a closure that borrows one goes to
`catch_unwind` wrapped in `AssertUnwindSafe`:

```rust
use std::panic::{self, AssertUnwindSafe};

use curly_message_parser::{Context, Parser, ReentryLimit};

let parser = Parser::builder().build();
let context = Context::new();

let text = match panic::catch_unwind(AssertUnwindSafe(|| parser.resolve("{{name}}", &context))) {
    Ok(text) => text,
    Err(refusal) if refusal.is::<ReentryLimit>() => String::new(),
    Err(other) => panic::resume_unwind(other),
};
assert_eq!(text, "");
```

One it lets pass is
contained as a panic of host code is: a modifier's or a facility's
placeholder takes its fallback chain and reports `failed-modifier`, a value's
`Display` describes nothing, and a handler's report goes undelivered. One
asked for while the thread already unwinds, by a `Drop` that resolves, is
refused without unwinding, since an unwind leaving a `Drop` there would
abort the process: `resolve` answers the empty string to its caller, and the
host code the parser called that asked for it counts as failed all the same,
as one that lets the refusal pass does. A resolution asked for where none is
in progress on its thread is never refused, the one a host hands to a thread
of its own included, so a chain that goes on from thread to thread is the
host's to bound.

What the crate keeps for this bound is the operating-system thread's, and
that is where it falls short of section 13 for a host that runs stackful
fibers or coroutines: section 13 counts the resolutions on each thread of
execution, whatever runs on a call stack of its own, while fibers that
share an OS thread share its count, the crate's mark of a refusal made
while the thread unwinds, and whether the thread unwinds at all, which
`std::thread::panicking` answers for the OS thread. A resolution asked for
on a fiber where none is in progress is refused there while `MAX_REENTRY`
are in progress on the other fibers of its OS thread, suspended part way,
and so is a counted read. They share which modifier is current too, so where
their modifier calls interleave, a modifier's read of its own placeholder can
be counted, and another read can be taken for the walk's.
While a fiber is suspended in a `Drop` that runs as it unwinds, a refusal
on any fiber of its OS thread answers the empty string rather than
unwinding, and a refusal made there can fail a host call in progress on
another fiber in place of the one that asked, which keeps its answer. A
fiber suspended in the middle of a resolution holds a value on its stack
that is not `Send`, so whatever sends it to another OS thread, a host's
`unsafe impl Send` or a coroutine library's own, claims a `Send` the stack
does not have, and the fiber takes nothing of the count with it: the
resolution stays counted on the thread it started on, while none of it runs
there, and uncounted on any other it runs on, and as it finishes it lowers by
one the count of the thread it finishes on, where that count is above zero,
whatever that thread holds. A thread's count can so stand above or below the
number of resolutions in progress on it.

Tests start resolutions inside one another along each of these ways until
one is refused, and the worst cases hold `MAX_REENTRY` resolutions at once,
each as deep into its options as a placeholder resolves, on a thread of
512 KiB, in a debug build, among them one for each request of the facility
whose options a resolution waits on. On x86-64 Linux with Rust 1.97 the
deepest, each resolution waiting on a date request's `timeZone` in a zone
jiff reads no rules for, such as `UTC`, and the innermost formatting the
date, takes about 370 KiB there (about 355 KiB with Rust 1.88); in a release
build the deepest takes about 130 KiB. A thread that formats dates in named
zones through `IcuIntl` may need more: jiff reads a zone's rules the first
time the process formats in a name of it, on whichever thread does so,
and keeps them under that name. Each such first use costs a debug build
about 230 KiB of stack on its own, whatever zones the process used before,
and an alias is a name of its own: `US/Eastern` is read again after
`America/New_York`. The worst case there, each resolution waiting on a date
request's `timeZone` whose `Display` starts the next, and the innermost
formatting in a zone name the process has not used yet, runs on a thread of
1 MiB, the size a thread that may be the first of its process to format in a
zone name needs. On x86-64 Linux with Rust 1.97 it takes about 600 KiB in a
debug build (about 580 KiB with Rust 1.88), and about 120 KiB in a release
build.

No limit counts the work done on what a modifier is handed before it
answers (section 13). In this crate it grows as follows:

* Removing the padding around an option's value or an inline default reads
  the padding alone, from either end, each time the walk reads the
  placeholder: it grows with the padding, and an option holding nested
  placeholders is not read again at each level.
* An option key is read as a number by StringToNumber, which grows with the
  key. `plural` and `ordinal` read each key once for the placeholder, before
  any category is asked for; `lt`, `lte`, `gt` and `gte` read each key once
  and sort the keys that are numbers, so they grow with the keys' length,
  and with their count by `n log n`.
* Props are composed by reference, at most six layers for a placeholder,
  whatever the layers hold. A property a formatting modifier converts
  itself, `minimumFractionDigits` for `number` and `plural` and `ratio` for
  `currency`, is converted once per resolution from the parser's and the
  context's layers, and once per placeholder where a wrapper adds props of
  its own. `IcuIntl` converts each property it reads as a number at each
  request it is handed: `minimumFractionDigits` written as text is converted
  again at every `number`, `currency` and `plural` placeholder, since
  `plural` reads `number`'s digits. Converting text grows with its length.
  Props the parser's own `modifier_defaults` alone lend are the exception:
  where those hold text, numbers, booleans and nothing under every name the
  modifier reads, a parser with an Intl facility reads the options of
  `number`, `currency`, `plural` and `date` from them once, as it is built,
  and a placeholder no context or wrapper configures takes that reading.

## What a parser keeps

A `Parser` keeps a record of the messages it resolves often: where each
placeholder of a message closes and what each declares, its key, its
modifier, its options and its inline default, which the message's text
settles alone. A later resolution of the same text reads them from the
record instead of scanning and parsing the text again. Neither a payload,
nor what an option renders to, nor a result is kept, so a message resolves
to the same text, with the same reports, with a record as without.

* The records of one parser are counted as holding 1 MiB at most
  (1 048 576 bytes), each allocation counted a quarter above its size, or
  32 bytes above where that is more, and the table that finds them and
  the marks of the messages sighted, 64 KiB, counted with them.
  `Hello, {{name}}!` is counted 300 bytes.
* One record is counted as holding 4 KiB at most, which `{{name}}` written
  28 times passes, and so does `{{gender; male:He; female:She}}` written 15
  times. Such a message is read afresh each time it resolves, and the parser
  marks it, by the hash of its text and for a table entry, so that it is not
  read for a record twice. A message longer than 8 KiB is not looked up at
  all, and neither is one that holds no `{{`.
* Nothing kept is let go while the parser, or a clone of it, which shares
  its records, is reachable. Once the megabyte is spent the parser keeps
  nothing more, and a message it holds no record of resolves as before. A
  program that resolves a catalogue makes one `Parser` and keeps it; one
  that would hold no memory between resolutions makes a `Parser` for each.
* One lookup in 16 a thread makes, at gaps it draws at random, is a sight
  of its message. A parser keeps nothing of its first 16 sights and hashes
  nothing before them, so one made for a few resolutions pays for no
  record. After them a sight marks its message, in one of 32 768 places its
  hash names and by 10 more bits of that hash, and a message sighted where
  its own mark stands is read for a record and kept: a message is kept in
  proportion to how often it is resolved, whatever the order messages
  arrive in, and one resolved once is not read for a record, but where it
  shares its place and those bits with another, about one sight in 30 000
  of a stream of new messages. The marks are forgotten every 2 048 sights,
  so a message is kept once it is sighted twice within some 32 000 lookups
  of the parser with no other sighted at its place between the two.
* A message the parser holds no record of costs a lookup a hash of its
  text and a read of its place among the marks. It is looked for in the
  table only where a message that is kept shares that place, and then in
  the levels of the table the place names.
* A thread counts the lookups that find no record and takes 8 from the
  count for each that finds one. At 64 it looks up only the messages it
  sights, one in 16, until one of them is found: a thread goes on looking
  every message up for as long as one in nine is found, and a stream of
  messages each new to the parser costs each resolution a counter of the
  thread's and, one time in 16, the hash. The count and the gaps are the
  thread's across the parsers it resolves with, so a thread that leaves a
  parser it found nothing in, or a new one, passes over fewer than 32
  lookups in the next before it looks a message up there.
* A lookup takes no lock and writes to nothing the parser's threads share:
  a record is written once and read as it stands, and what paces the
  lookups is each thread's own. A sight, until the megabyte is spent, takes
  the one lock of the parser where it is free, and where it is taken keeps
  nothing of its message and does not wait; under it, it writes its mark,
  bits of a word the threads read, or the record and the bit that names
  its level, and the sight that finds the megabyte spent writes one flag.
  After that a sight reads the flag and writes nothing.
* A text is found by a hash keyed at random for each parser, in 16 slots
  of each of at most five levels of the table, so no set of messages makes
  a lookup long. The hash is a short one, a multiplication for every 8
  bytes: texts made to share it share those 16 slots, and all they cost is
  that some of them are not kept.

Beside what a parser keeps, each thread keeps at most one stack for a walk
to render options and defaults on, empty. A walk that renders one takes
that stack, or allocates its own where the thread holds none, and at its
end gives back the stack it rendered on where that has room for 8 levels at
most, and lets it go otherwise.

## Values

A payload is an [`Object`]: its own entries, in the order they were first
inserted. Every key is a name and nothing else, `__proto__` included.

```rust
use curly_message_parser::{Object, Value};

let payload = Object::new()
    .with("name", "Ada")
    .with("count", 3)
    .with("nickname", None::<&str>);

assert_eq!(payload.get("name").and_then(Value::as_str), Some("Ada"));
assert!(payload.get("nickname").is_some_and(Value::is_undefined));
assert!(payload.get("__proto__").is_none());
```

| Value | Holds |
| --- | --- |
| `Undefined` | nothing: an entry nobody passed; `None` converts to it |
| `Null` | the null value |
| `Bool` | a boolean |
| `Number` | a double |
| `Integer`, `Unsigned` | an integer of up to 64 bits |
| `String` | text |
| `Array`, `Object` | the plain shapes |
| `Host` | a value of the application's own type, read by its `Display` |

An instant is passed as `Value::Number` of its milliseconds since the epoch,
or as `Value::host` of a date crate's type.

A value converts to text as section 4 of the format has it: `Null`, `Bool`
and the numbers as ECMAScript writes them (`1e+21`, `0.5`), an `Integer` or
`Unsigned` in all its digits, an `Array` or `Object` as JSON with its members
in insertion order, and a `Host` value through its `Display`. An `Undefined`
member is left out of an object and written as `null` in an array, as is a
number that is not finite. A `Display` that fails or panics describes nothing,
and neither does a container whose serialization visits more than
`MAX_CONVERSION_NODES` nodes, nor a `Display` or a serialization that would
write more than `MAX_SERIALIZED_LENGTH` bytes: the placeholder takes its
fallback chain and reports `unserializable-value`. What would pass the bound
is refused there, never written first.
The second bound is what a container naming one large child many times meets,
which visits few nodes. A value
is converted once per resolution however many placeholders read it.

The crate exports the conversions it reads numbers with, so a tool can read
a message as the parser does: `string_conversion`, the text a number
converts to (section 4: `1e+21`); `numeric_conversion`, what `lt`, `lte`,
`gt` and `gte` read the value and each key as (sections 4 and 11.1: blank
text is 0, `1e999` an infinity, `NaN` no number); and `modifier_input`, what
a formatting modifier formats and `plural` and `ordinal` select for
(sections 11.2 and 11.5: blank text and an infinity are no number).

A payload entry holding only `value`, `default` and `props` is a wrapper: it
configures the value it holds rather than being one (section 4.1). A caller
whose payload holds entries it did not write turns that off with
`Parser::builder().recognize_wrappers(false)`.

A value nested a million levels deep is dropped without a call per level.

## The tree

`cst` describes a message as it is written: where its placeholders are, what
each is made of and where every escape sequence falls, as the format's
[concrete syntax tree](https://github.com/curly-message/spec/blob/main/CST.md)
spells it.

```rust
use curly_message_parser::{NodeKind, cst};

let message = "Hi {{name; default:you}}";
let tree = cst(message);
let placeholder = tree.root().children().nth(1).unwrap();

assert_eq!(placeholder.kind(), NodeKind::Placeholder);
assert_eq!(&message[placeholder.span()], "{{name; default:you}}");
```

Spans are in bytes of UTF-8, the unit a `str` is indexed by, so a span slices
the message it came from and never falls inside a character. A message nested
any depth is described, and its tree dropped, without a call per level; the
scan reads a message in time linear in its length. The tree and the resolution
share that scan, so the placeholders the tree describes are the ones a
resolution resolves.

## The selections

`Parser::selectors` lists the selections a message makes, for a tool that
checks a catalogue: a Czech `plural` that writes no `few`, say.

```rust
use curly_message_parser::{Parser, SelectorKind};

let selectors = Parser::new()
    .selectors("{{n:plural; one:{{g; f:her; m:his;}} file; other:files;}}");
let [files, whose] = selectors.as_slice() else {
    panic!("two selections");
};

assert_eq!(files.param(), "n");
assert_eq!(files.kind(), SelectorKind::Plural);
assert!(files.branches().eq(["one", "other"]));
assert_eq!(files.when().len(), 0);

assert_eq!(whose.param(), "g");
assert_eq!(whose.kind(), SelectorKind::Select);
assert!(whose.branches().eq(["f", "m"]));
assert!(whose.when().eq([("n", "one")]));
```

They come in the order the message writes them, an enclosing one before those
it holds:

* `param` is the payload key it selects by, and `kind` is `Plural`, `Ordinal`
  or `Select`, the last for `eq`, named or implied by options with no
  modifier.
* `branches` are the option keys as the message writes them, each text once,
  a key that can never select included: `One` under `plural`, or `1.0` after
  `1`. `default` is no branch.
* `when` is the selections it stands under, outermost first, each as its key
  and the branch.

A selection is left out only where no payload and no locale makes this parser
perform it: it names no key, a modifier registered on the parser answers to
its name, it nests deeper than `MAX_NESTING`, or it stands in an option
nothing reads, such as one of a formatting modifier, or the second of two keys
the selection takes for one. `ne`, `lt`, `lte`, `gt` and `gte` are not listed,
and what their options hold is. `plural` and `ordinal` are read by their
names, so the answer is the same without `intl`.

No host code is called, nothing is reported, and any message is read in time
linear in its length. The enclosing keys are shared between the entries, not
copied into each.

## Conformance

The specification is normative: where this implementation and the
specification disagree, this implementation is wrong. The specification's
conformance set holds it to that. The set's release 4.3.0 is vendored in the
repository, as the archive attached to that release, checked against its
digest before it is read, and
`cargo test -p curly-message-parser` runs its cases through the adapter of
section 14.3 (`tests/conformance/adapter.rs`), one test per case that runs on
each reading below, the cases the table counts as left out aside:

| Level | Cases | Without `intl` | With `intl` |
| --- | --- | --- | --- |
| Core | 484, 16 of them built from the limits | 484 passed | 484 passed |
| Extensions | 70, 8 of them built from the bound on counted reads | 59 passed, 11 left out | 59 passed, 11 left out |
| Intl | 222 | left out: the parser claims no Intl level | 218 passed, 4 left out |
| The tree of `CST.md` | 44 | 44 passed | 44 passed |

The adapter states what the runner builds and leaves out by. It states a
stand-in for the host's `undefined`, `Value::Undefined`, and a bound of
`MAX_REENTRY - 1` on counted reads: the resolution a case asks for is the
first in progress. It states that the bound counts a resolution asked for
inside another, `resolutions`, since `MAX_REENTRY` counts the resolutions in
progress on the thread as it counts the reads, so the two cases built around
a resolution a modifier asks for stand at the bound by resolutions one inside
another. It states that a modifier cannot keep an input past its call, since
a `ModifierInput` lives only for the call it is lent to, so the six cases
that read a kept input after its modifier returned are left out:
`limits-extensions/kept-default-read-again` and five of those built from the
bound. So are the six whose inputs hold a `refusing` tag, a value whose
entries raise where they are read, which the runner's plain data cannot
hold: five at the Extensions level and `plural/refusing-props-report-once`
at the Intl level. The adapter states what `IcuIntl` cannot express, its
`UNEXPRESSIBLE`, so the three cases whose request names `hourCycle`,
`hour12` or a component such as `hour` are left out:
`intl/date-hour-cycle-in-a-style`, `intl/date-hour12-in-components` and
`intl/date-hour-cycle-in-components`.

No defect of the catalogue is an implementation in which a modifier the
format defines is not current, so a test holds the runner to failing one:
`limits-extensions/reentry-over-limit-beneath-a-defined-modifier` answers
`<z>` for it where the case expects `<empty>`.

A case that states a formatting request rather than its text is read two
ways with `intl`, and passes on both. On the first, the parser exposes the
requests it made and each is compared with the one the case states: the
facility, the properties and the input. On the second, the output is held to
the text Node 22.23.5 (ICU 78.3, CLDR 48.0) made of the case's request,
recorded in `conformance/set/golden-4.3.0.json` by `conformance/golden.mjs`.
Of the set's requests that `IcuIntl` can express, one is spelled otherwise
by ICU4X than by V8: in
`intl/date-layers-compose`, CLDR writes a narrow no-break space before `AM`,
which V8 writes as a space. That case is measured on its request on both
readings, and a test holds that list to exactly the requests whose text
differs among those of every case but the ones left out for a property the
adapter cannot express.

The runner is audited too. Each of the 34 defects of the set's catalogue,
wrapped around the adapter, must be caught: the run ends as the catalogue
expects of it, with a case failed or left out, the run in error, or reports
said to have gone unchecked. With `intl`, 33 are, on both readings. One
reaches no case: the one that states `resolutions` where the adapter does
not, since this adapter states it. Without `intl`, 30 are: the three
that concern formatting requests (an extra request, a property declared
unexpressible, a value of one declared unexpressible where another property
holds a given value) reach no case either.

## Benchmark

The benchmark measures the release build. From `rust/`, `sh bench/prepare.sh`
builds it into `bench/dist/`, and `node bench/harness.mjs` measures the rows
of `bench/rows.mjs` on it; `--compare <dir>` sets each row beside the same row
of the crate checked out and prepared at `<dir>`. The harness is the family's,
the same file in every package, and runs on Node; the rows read the build
through `curly-message-bench`, a program of this workspace that runs a row's
workload a fixed number of times per request, named in the row. The programs
the size rows weigh are built at the default release profile;
`curly-message-bench`, which every count but the crates' and every time is
read off, is built at one codegen unit, so that what it reads does not move
with how rustc splits the crate.

* **Sizes:** the `.crate` a release ships, and a stripped program resolving
  one message, without `intl` and with every Intl modifier and `timeStyle`
  used.
* **Counts**, which a change must not grow: the allocations of resolving and
  describing catalogue messages, of listing their selections, and of
  resolving them once the parser keeps them, the `Display` calls of a value
  many placeholders read, the bytes of stack a level of nesting, a resolution
  a modifier starts and one an option of an Intl request starts take, and
  the crates in the parser's dependency tree,
  without features (the parser alone) and with `intl`. No public type
  computes over what a caller passes, so nothing costs a consumer's compiler
  more as their code grows; the dependency tree is what the crate adds to
  their build.
* **Times**, per batch, of the workloads every implementation of the family
  is measured on: catalogue messages, thousands of placeholders and options,
  long blanks and keys, deep nesting.

## License

[MIT](LICENSE)

[`Intl`]: https://docs.rs/curly-message-parser/latest/curly_message_parser/trait.Intl.html
[`Value`]: https://docs.rs/curly-message-parser/latest/curly_message_parser/enum.Value.html
[`Object`]: https://docs.rs/curly-message-parser/latest/curly_message_parser/struct.Object.html
[`Props`]: https://docs.rs/curly-message-parser/latest/curly_message_parser/struct.Props.html
[`ReentryLimit`]: https://docs.rs/curly-message-parser/latest/curly_message_parser/struct.ReentryLimit.html
