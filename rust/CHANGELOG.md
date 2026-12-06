# Changelog

### 1.1.0 (Unreleased)

* **A parser has room for a catalogue of 10 000 messages.** What a parser
  keeps of the messages it resolves often is bounded at 4 MiB, up from
  1 MiB, and the bound now counts the table that finds the records and the
  marks with them: the 10 000 typical messages the implementations of the
  format share are counted 3 429 210 bytes, where 1 MiB held about 1 700 of
  them. A record is the message's text and one run of numbers, in place of
  a list for each placeholder, and is counted about half what it was. The
  table holds a text by a count, at most 16 to a slot, in place of a run of
  16 slots, so how many messages it has room for no longer turns on their
  hashes. What a message resolves to and what it reports do
  not change. The README's *What a parser keeps* states the bounds.

## 1.0.2

* **A parser keeps a record of the messages it resolves often.** Where
  each placeholder of a message closes and what it declares are kept, within
  1 MiB for a parser and 4 KiB for a message, and a later resolution of the
  same text reads them instead of scanning and parsing it again: a bare
  placeholder resolves in about a quarter less time, a selection among
  three options in about 40% less, `eq` over five options in about 60%
  less. Nothing kept is let go while the parser or a clone of it is
  reachable; a resolution takes no lock to read a record, a message is
  read for a record only once it was sighted twice, and a thread that finds
  few of its messages kept looks up one in 16 of them. What a message resolves to does not change. The
  README's *What a parser keeps* states the bounds.
* **A level of a resolution in progress stands less on the stack where a
  host's modifier holds it.** The request of an Intl modifier and its
  answer left the frame every level of a walk stands: 1 456 bytes a level
  of a modifier reading an option, from 2 640, in the benchmark's build. A
  level an Intl facility holds in progress, by resolving from inside a
  request, which the benchmark counts as the stack of a resolution an
  option of an Intl request starts, stands 4 736 bytes in that build, from
  5 088, with the reading of a parser's own defaults below.
* **`IcuIntl` formats the double the string conversion writes.** Where two
  shortest digit strings read back as a double, `IcuIntl` took the upper
  one, as Rust's `{:e}` writes it, while the string conversion takes the
  even one, as ECMAScript's `Number::toString` does: 1658206780088562.2
  formatted to one or three fraction digits as `1,658,206,780,088,562.3`
  where `{{n}}` wrote `1658206780088562.2` and Node formats `.2`. Both now
  read a double's digits through one choice, the even one at a tie.
* **`IcuIntl` keeps every kind of formatter it builds.** The formatters of
  percents, currencies and relative times, and date formatters showing a
  zone, are kept on each thread beside the others, within the same bounds,
  each found by every option it is built from. Resolving one of them again
  takes a third to a half less time than it did. What a message resolves
  to does not change.
* **A date reads less where it can.** A `date` no layer configures skips
  the reading of its options, and a date's zone is looked up only where
  its offset needs it and parsed only where the field set shows it: about
  30% less time for a date without props.
* **`IcuIntl` reads a number of a few places without writing it out.** An
  integer, or a decimal of at most three places, becomes the decimal ICU4X
  formats straight from its scaled integer, where every number was written
  as its shortest digits and parsed back: about 15% less work for `number`,
  a currency or a percent. The decimal is the same, to the digit and the
  place.
* **`eq` and `ne` compare without allocating.** A key and a value in ASCII
  are compared ignoring ASCII case where both were lowered into new
  strings; text outside ASCII is lowered as before, so the Kelvin sign
  still selects `k`. About a quarter less work for `eq` over five options,
  and some 15% less for a selection among three.
* **A bare `plural` reads its options once.** The options `plural` sets
  itself, where no layer names a property, are read once for the process,
  as `number`'s are: with the reading of its number above, about a quarter
  less work for a plural.
* **A parser reads the Intl options of its own defaults once.** Where
  `modifier_defaults` configures `number`, `currency`, `plural` or `date`
  with text, numbers and booleans, a parser with an Intl facility reads the
  options of each as it is built, and a placeholder of that modifier no
  context or wrapper configures takes that reading: about a third fewer
  instructions for such a number, plural or currency, and about 30% less
  work for a date. What is read and reported does not change, a refusal
  included, and defaults holding an array, an object or a host value are
  read for each placeholder as before.
* **A walk allocates no stack of its own.** A span the walk renders no
  option or default in allocates no frames, and one that does renders them
  on the stack the last walk on its thread gave back, which each thread
  keeps empty, with room for 8 levels at most: about 10% less work for a
  bare placeholder and 16% less for a selection among three options. A
  level of a resolution in progress stands 32 bytes more on the stack,
  1 488 bytes a level of a modifier reading an option in the benchmark's
  build, from 1 456.
* **The scan passes over the bytes it does not act on.** Reading a message,
  whether the parser keeps a record of it or not, the scan passes over a
  run of bytes in one loop where it took a step per byte or per character:
  inside a placeholder every byte but a brace, a backslash, a colon, a
  semicolon and the first byte of a line terminator, and outside one every
  byte but a brace and a backslash. About 5% fewer instructions for a bare
  placeholder and for five catalogue messages each new to the parser, 9%
  for a selection among three options new to it, 30% for an option key of
  50 000 characters. What a message resolves
  to and its tree do not change.
* **Padding in ASCII is read off its bytes.** Trimming a key, a modifier
  name, an option key or a value reads a character of ASCII off its byte,
  where it decoded each character and compared it with each of the 25 of
  the whitespace class: about 3% fewer instructions again for five catalogue
  messages each new to the parser, 5% for a selection among three options
  new to it, and a third for a placeholder of 10 000 blanks. What a span
  trims to does not change.

## 1.0.1

* **`IcuIntl` keeps the formatters it built last.** Each thread keeps the
  decimal formatters, plural rules and date formatters without a zone that
  `IcuIntl` built last, at most 16 of them, built for at most 1 KiB of
  locale tags, numbering systems and calendars between them, and a request
  for what one of them was built for formats with it and reads no locale
  data. A date formatter showing a zone, and a percent or currency
  formatter, is built at each request as before. What a message resolves
  to does not change.
* **The suite runs the conformance set 4.3.0**, vendored with its digest,
  and the text reading holds its requests to Node's answers recorded in
  `conformance/set/golden-4.3.0.json`. The set pins that a number is a
  double (section 4 of the specification) in the numeric comparisons, the
  number key of `plural` and the number a formatting modifier is handed.
  What a message resolves to does not change.

## 1.0.0

* **First release.** Implements `curly-message-3`: Core and Extensions, and
  Intl with the `intl` feature, through ICU4X.
* **Locale data is ICU4X's.** `IcuIntl` canonicalizes a locale by the alias
  data ICU4X carries before it reads any data, so an alias reads as the tag
  it names, and one that names a locale without data reads the data that
  locale falls back to. The locale data, aliases, rules and fallback of the
  Intl level are ICU4X's: where they differ from another host's, `IcuIntl`
  answers as ICU4X does.
* **ICU4X 2.4.** With `intl`, the crate builds on ICU4X 2.4 and
  `icu_experimental` 0.7, and so on CLDR 49's locale data, where
  `1.0.0-next.0` built on ICU4X 2.3: an application's graph holds ICU4X
  2.4.x beside it.
* **The number conversions are public.** `string_conversion` (section 4),
  `numeric_conversion` (sections 4 and 11.1) and `modifier_input`
  (sections 11.2 and 11.5) read and write a number as the parser does.
* **`Value::Date` is gone.** An instant is `Value::Number` of its
  milliseconds since the epoch, which `date` formats, or `Value::host` of a
  date crate's type, whose `Display` text `date` reads.
* **The enums a later revision can extend are `non_exhaustive`:** `Code`,
  `Api`, `Unit`, `Input`, `Level`, `Value` and `NodeKind`, so a match on
  one outside the crate takes a wildcard arm, and a new variant is not a
  breaking change.
* **`MAX_SERIALIZED_LENGTH` counts bytes, 10 000 000 of them.** One
  serialization of a value, and a value's `Display`, writes at most
  10 000 000 bytes of UTF-8, the unit every other text limit of the crate
  counts in, where `1.0.0-next.0` let it write 536 870 888 code units of
  UTF-16, the most a string holds in V8. A value whose text is longer now
  describes nothing: its placeholder takes the fallback chain and reports
  `unserializable-value`.
* **A report's origin is read off the report.** `Code::origin` is no longer
  public: a host reads `Report::origin`, as the JavaScript and Python parsers
  expose it.
