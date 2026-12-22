# Changelog

### 1.2.0 (Unreleased)

* **`Parser::selectors` answers the selections a message makes**: for each
  `plural`, `ordinal` and `eq`, named or implied, the parameter it selects by,
  its kind, the keys of its options, and the branches of other selections it
  stands under, as a list of `CurlyMessage\Selector`, with
  `CurlyMessage\SelectorKind` and `CurlyMessage\SelectorBranch`. Left
  out is a selection in a place the parser never reads, and one the host's
  own modifier answers. It needs no ext-intl, and what a message
  resolves to is unchanged.

## 1.1.0

* **What the process keeps of the messages it resolves often holds the
  10 000 typical messages of the family's set**
  ([`tests/Unit/Internal/kept.json`](https://github.com/curly-message/parsers/blob/php-v1.1.0/php/tests/Unit/Internal/kept.json)): its
  bound, 1 MiB in 1.0.2, which held about 220 of them, is 55 MiB, about a
  fifth more than those messages are counted as holding, 45.7 MiB, which
  PHP holds in about 24 MiB. A record is still counted at no less than PHP
  holds for it, and a process that resolves each message once still pays
  for none. On a thread-safe (ZTS) build the records, and their bound, are
  each thread's. The oldest record is let go of where the order of the
  records says, never by a walk of the table, so what letting one go costs
  no longer grows with the records let go before it.

## 1.0.2

* **`plural`, `number` and `currency` round by significant digits whatever
  was asked before them.** The formatter that shows the digits a selection
  reads, and that `number` and `currency` weigh one rounding against
  another by, is shared, and a request that rounded to an increment kept it
  for a later request of significant digits, in 1.0.0 and 1.0.1:
  `{{n:plural; one:a; many:b; other:c}}` of `1.0001` in `cs` with
  `maximumSignificantDigits: 3` selected `b` after a selection that rounded
  to an increment (`roundingIncrement: 5` over two fraction digits), and
  selects `a`; `{{n:number}}` of `0.04` in `en` with
  `roundingPriority: 'lessPrecision'` over `maximumSignificantDigits: 1`
  and `maximumFractionDigits: 1` wrote `0.04`, and writes `0`; and with
  `trailingZeroDisplay: 'stripIfInteger'` over three significant digits,
  `1.2` wrote `1.2`, and writes `1.20`, as each does in a fresh process.
* **A placeholder that resolves to the empty string is never refused at
  `MAX_TEXT_LENGTH`**, which an empty result carries no level past. One the
  read limit refused, in an option whose own text is past that length,
  reported `output-limit` as well as `read-limit`; it reports `read-limit`
  alone.
* **What ICU's data says of a locale is kept in a table that stays as large
  as it holds.** Each kind of it is kept for 64 locales, and the oldest
  making room for another doubled the kind's table, which held about 5.6 KB
  more once a process had used more than 64 locales.
* **A parser's `modifierDefaults` are composed once for the parser**, where
  each resolution composed them again for each modifier name it met: the
  props a placeholder is handed where nothing but the defaults configures
  its modifier are the same `Props` in every resolution, kept beside the
  parser for as long as it lives. Defaults of `stdClass`, or holding one or
  a reference under a name, may change after the parser is built and are
  composed for each resolution as before. What is kept is what the parser
  holds, composed; a parser gains no property.
* **An Intl modifier finds its formatter again without reading its props**
  where they are a parser's `modifierDefaults` alone, which are kept beside
  the parser: what each modifier asked for in a locale is recorded by the
  key its formatter is kept under, for 64 locales, the oldest making room,
  and nothing more is kept: about 1 KB for a modifier's first locale and
  about 200 bytes for each further one, beside the parser for as long as it
  lives, as the README's Memory section counts. A formatter the cache let
  go is built again.
* **`plural` keeps a formatter of its own for the digits it selects by**,
  where its properties settle them for every number, in place of telling
  the one formatter every request shares its digits on each selection.
  Sixteen are kept by their digits, the oldest making room, and the rules
  of every locale that settle the same share one.
* **A span of ASCII is trimmed without reading it a character at a time**:
  where the padding at its start is ASCII and its last character is ASCII
  and no blank, `strspn` finds where it begins and nothing is read of its
  end. A span that begins or ends past ASCII is read as before.
* **The key a kept Intl formatter is found under is spelled once**, by
  `serialize`, for each placeholder an Intl modifier formats, where two
  passes of `var_export` spelled it part by part. What is kept, and for how
  long, is unchanged.
* **A layer of props that holds nothing under a modifier's name is passed
  over** where the props are composed, before anything is read of it.
* **An Intl modifier builds no record of its request where nothing observes
  it**, which is every resolution outside the conformance adapter.
* **`plural` places a whole number by its digits alone** where the rounding
  its properties settle shows a whole number as it is, without asking the
  formatter what it shows.

* **What a message's text settles is kept between resolutions**: what its
  placeholders declare, and the walk of the message and of each option, its
  text between placeholders unescaped and where each placeholder opens and
  closes, with where each opening pair closes for a message whose walk is
  not kept whole; for the messages a process resolves often, shared by every
  parser in it. A message resolved again is neither scanned, parsed nor
  unescaped again, and one resolved again before any other is found by its
  text, unhashed: `{{v:eq; a:A; b:B; c:C}}` takes about 5.5 us where it took
  14, a line with a number and a plural 20 where it took 58. The records
  are counted as holding 1 MiB at most for the process and the oldest make
  room; a process that resolves each message once looks up one in 64 and
  pays for no more; a parser holds nothing more, and what a message
  resolves to and reports is unchanged. The README's *What is kept* says
  what is kept and when.

## 1.0.1

* **A number is a double** (SPEC.md section 4), as the other parsers of the
  family read it. `lt`, `gt`, `lte`, `gte` and the Intl modifiers read
  integer text as the double it rounds to, where 1.0.0 read it as a PHP
  integer, and these results change with that. An integer past 2^53 is the
  double nearest it: `{{v:lt; 9007199254740993:A; 9007199254740992:B}}`
  resolves to `A` over `0`, its two keys being one number that ties in
  source order, where it resolved to `B`; a value of `9007199254740993` is
  neither less nor greater than a key of `9007199254740992`; and
  `{{v:number}}` writes `9,007,199,254,740,992` for it, where it wrote
  `9,007,199,254,740,993`, and `ordinal` puts it in the category of
  `...992`, `two` at `en`, where it took `few`. A PHP integer in the payload
  is read the same way. `currency` multiplies doubles, so
  an amount of `123456789` at a ratio of `100000007` is
  `12,345,679,764,197,524`, where it was `...523`. And `-0` keeps its sign
  as `-0.0` does: `{{v:number}}` writes `-0` for it, where it wrote `0`,
  and `currency` a negative amount of zero.
  Keys that mix the two shapes past 2^53, which PHP's own comparison could
  put in no order, are ordered as the doubles they are.
* **The modifier registry is read once for each resolution, before the
  walk** (SPEC.md section 14.3). A host modifier, a value's `__toString` or
  any other host code that registers, replaces or removes an entry of a
  `stdClass` registry while a resolution is in progress no longer changes
  what a later placeholder of that resolution names: `{{a:add}}
  {{b:up; default:D}}` resolves to `A D` and reports `unknown-modifier` where
  `add` registers `up` as it runs, as the JavaScript and Python parsers
  resolve it, where it resolved to `A Y`. Nor does host code that assigns
  a variable the registry holds an entry by reference to
  (`'up' => &$up`). The next resolution reads the registry as it then is.
* **The suite runs the conformance set 4.3.0**, whose new cases pin that a
  number is a double (SPEC.md section 4) in the numeric comparisons, the
  number key of `plural` and the number a formatting modifier is handed,
  as this release reads it.

## 1.0.0

* **The first release of the PHP implementation.** `CurlyMessage\Parser`
  resolves messages of `curly-message-3` at the Core and Extensions levels on
  PHP 8.2 and newer with no extension beyond those PHP always carries, and at
  the Intl level where ext-intl is loaded. `Cst::parse` describes a message as
  CST.md specifies, in bytes of the PHP string. The package passes the
  specification's conformance set 4.2.0.
* **`date` reads text by PHP's own date parser alone** since 1.0.0-RC.0,
  which read ECMAScript's date time string format first. A date with no
  time, `2024-03-05` or `2024-03`, is midnight in PHP's default time zone
  rather than at UTC, and `2024-02-30` and `2024-03-05T24:00`, which PHP
  warns of, are no date: the placeholder takes its fallback chain and
  reports `failed-modifier`.
* **Nothing runs on a resolution's account once it returned** (SPEC.md
  section 11.3). An `Option::value()` or a `ModifierInput::default()` host code
  kept and calls later answers the text a call during the resolution
  rendered, and the empty string where none finished one, rendering,
  reporting and converting nothing; a rendering a fiber left suspended in the
  resolution and resumes then answers the empty string.
* **`Parser::MAX_REENTRY` counts resolutions, and the texts host code reads
  outside the call they were handed to** (SPEC.md section 13). An option or
  a fallback chain read by the call of the modifier it was handed to is part
  of the walk of its resolution and takes no place, so a resolution's own
  walk never meets the bound. One read
  from anywhere else, as by a modifier that kept it from another placeholder,
  renders at a level the nesting limit does not count, so it takes a place
  while it renders. Where there is none the read is refused: it answers the
  empty string and fails nothing, so what the modifier then answers is taken
  as any answer is. A text
  asked for while it is rendering is refused the same way, at once, and never
  rendered a second time. A refused read throws nothing: `ReentryLimit` is
  thrown by `resolve` alone.
* **`Parser::MAX_IN_PROGRESS` is gone** since 1.0.0-RC.0, which refused a
  resolution begun beneath another on its thread of execution while 512 so
  begun were in progress in the process. Fibers left suspended in such
  resolutions held those places, so 512 of them refused every nested
  `resolve` in the process, however shallow each fiber was. `MAX_REENTRY`,
  per thread of execution, a fiber being one, is the only re-entry bound, as
  section 13 asks. A recursion that resolves its levels by turns in a fiber
  of its own and beneath the one before on its stack, so that no fiber is
  deep, now reaches no bound the parser keeps, and PHP's memory limit ends
  it with a fatal error rather than `ReentryLimit`, as it does one that
  begins every level in a fiber of its own: the host bounds both.
* **A modifier's props are a read-only `CurlyMessage\Props`**, read as an
  array is and by `has`, `get` and `toArray`. A resolution composes the layers
  every placeholder shares once for each modifier name and hands every
  placeholder naming it the same properties, a wrapper's own laid over them
  without either being copied, so a wide layer is neither walked nor kept
  again for each placeholder or each wrapped key. A modifier that writes into
  its props fails as one that throws does. A shared layer host code changes
  while a resolution is in progress is read as it was when first composed.
* **`Parser`'s `onRequest` option, `FormatRequest` and `Facility` are no
  longer public** since 1.0.0-RC.0. Observing the requests the Intl
  modifiers make is a seam of the conformance adapter, not a promise to a
  host.
* **`Props::with()` is gone** since 1.0.0-RC.0, **and `new Props($layers)` is
  public**: it composes `$layers`, the uppermost first, as the parser
  composes a modifier's props. `Props::only()` stays, internal as it was,
  and reads the layers alone.
* **`ReportCode::origin()`, `ReportCode::limit()` and `ReportCode::message()`
  are no longer public** since 1.0.0-RC.0: a `Report` carries its `origin`,
  its `limit` and its `message`. `ReportCode::OutputLimit->limit()` answered
  `Parser::MAX_OUTPUT_LENGTH` where the report it named could carry
  `Parser::MAX_TEXT_LENGTH`.
