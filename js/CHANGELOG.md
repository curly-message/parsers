# Changelog

### 4.2.3 (Unreleased)

* **Comparing a value with the options of one placeholder no longer costs work
  that can grow with the square of how many options it lists.** What a message
  resolves to, and reports, is unchanged, but for one placeholder listing more
  than about sixteen million distinct options: on V8 it failed and reported,
  and it now selects its option. A message that names very many payload keys
  can still cost that much on Bun
  ([spec#218](https://github.com/curly-message/spec/issues/218)).

* **The types no longer say that `createExtractor` and
  `createSelectorExtractor` throw a `RangeError`** past about sixteen million
  names, values or option keys. Neither has since 4.2.1, but the comments
  still said so.

## 4.2.2

* **`onReport` and `onSuspectValue` accept an explicit `undefined` in the
  types**, as the parser always read it: the same as leaving the option out.
  A project that compiles with `exactOptionalPropertyTypes` could pass `null`
  or omit the option, but not a value typed `OnReport | null | undefined`.
  Nothing changes at runtime.

## 4.2.1

* **Looking up a modifier a message names no longer lets a single message
  cause work that can grow with the square of how many modifiers it lists.**
  This holds for resolving a message and for `createExtractor`. What a message
  resolves to, and reports, is unchanged.

* **`createExtractor` groups a message's parameters without work that can grow
  with the square of how many distinct keys it names, or how many values it
  lists for one.** The parameters and values it returns are unchanged, in the
  same order.

* **`createExtractor` reads a message of any size the host can hold.** It
  could throw a `RangeError` on a single message naming more than about
  sixteen million distinct parameters, or that many values for one of them; it
  no longer does. (The documentation had claimed the same limit for
  `createSelectorExtractor`, which in fact never had it; both notes are now
  corrected.)

## 4.2.0

* **`createSelectorExtractor` lists the selections a message makes**, for a
  build-time tool that holds a catalogue to the categories a locale needs or
  to the values a program passes. Each `plural`, `ordinal` and `eq`, named
  or implied, is a `Parser.Selector`: the parameter it selects by, its kind,
  the option keys it writes and the branches of other selections it stands
  in. A selection in a place resolution never reads, past the nesting limit
  or in an option nothing reads, is left out, and so is one whose name
  `customModifiers` registers. It calls no modifier and needs no locale. What
  a message resolves to, and every report, stay as they were, and a bundle
  that does not import it does not carry it.

## 4.1.0

* **A parser has room for a whole catalogue, and bounds what it keeps by
  the memory it takes.** A parser kept what it read off at most 1 024
  messages and 131 072 characters of them, so one resolving a catalogue of
  more messages in turn kept reading every one of them: none came back
  before it had made room. It now keeps at most 22 MiB, counted in bytes:
  each kept message's copy of its text, what was read off it, which a
  message with more placeholders has more of and which grows as later
  resolutions read further into it, its place in the parser's table, and
  the table of at most 128 KiB it remembers the texts seen once in. The
  count is of what a 64-bit V8 holds at most, and the tests hold it to the
  heap on Node and on Bun. That is room for a catalogue of 10 000 typical
  messages, about 19.0 MB as counted and about 15 MB as Node holds them,
  where a parser held about 1 MB before. A text is kept the second time it
  is seen, as before, and remembered until then by a number computed from
  it rather than by a copy of it, in a table of at most 32 768 numbers:
  where the four places a number may take are taken, it takes one of them
  at random, and the text whose number it replaces is kept a resolution
  later. Of a catalogue resolved in turn, about 99 % of 10 000 messages are
  kept on their second resolution, 91 % of 20 000 and 44 % of 50 000. A
  message longer than 8 192 characters is still read on every call, and one
  holding neither `{{` nor a backslash is still neither read nor kept.
  On Node 22, 8 000 messages resolved in turn take about 1.5 microseconds
  each where they took about 3.8, and 10 000 resolved as often as a Zipf
  distribution has them about 1.9 where they took about 2.5; a message seen
  for the first time takes about 8 % less, and a message already kept, a
  single message resolved again and a message of 12 000 characters take
  what they took, within the spread of the measurements. Nothing a message
  resolves to, and no report, changes.

## 4.0.0

* **Breaking: `createParser` reads its options once, when it is called.**
  `onReport`, `customModifiers`, `modifierDefaults`, `onSuspectValue` and
  `recognizeWrappers` were read off the option bag by every `resolve`, and
  by every `resolve` of a compiled message, and so were the modifiers
  `customModifiers` registers; they are now read once, as own enumerable
  entries as before, and every resolution of that parser and of the messages
  it compiles uses what was read then. So is what `modifierDefaults` holds,
  into the parser's own copy, under each name the registry answers to — the
  format's twelve modifiers and each one `customModifiers` registers — the
  entry and every property of an entry that is an object, and, where
  `plural` is the format's own, the nine digit properties under `number`, by
  name. Every resolution composes a placeholder's props from that copy, then
  the call's `props`, then a wrapper's. A call no longer pays for five reads
  of the bag, nor for a copy of the registry, nor for reading and composing
  the defaults at each placeholder; a request the defaults configure for a
  modifier of the format, every property a string, a number, a boolean or
  null, is built and spelled once, and is the request the same properties
  under a call's `props` make. What changes for a host:
  * to resolve with other options, create a new parser: an entry assigned,
    deleted or replaced on the bag after `createParser` returned changes
    nothing, and a getter among them runs once, when the parser is created;
  * `recognizeWrappers` cannot be switched off, or on, once the parser is
    created;
  * a modifier added to `customModifiers`, replaced in it or removed from it
    after `createParser` returned is not seen: a message naming one added
    later reads that name as it would had nothing been registered under it,
    as `createExtractor` already read the registry — where a built-in answers
    to it, that built-in answers as it did, and where nothing else does, as
    one nobody registered (`unknown-modifier`, the fallback chain); what a
    registered modifier does when it is called is still its own, on every
    call;
  * a default assigned, replaced or deleted after `createParser` returned
    changes nothing, whether it is an entry of `modifierDefaults` or a
    property under one: to resolve with other defaults, create a new parser;
  * a getter or a proxy trap under `modifierDefaults` runs when the parser is
    created, under every name the registry answers to, whether or not a
    message reads it, and never afterwards; a digit property under `number`
    is read twice then, once for `number` and once for the format's
    `plural`;
  * a name no modifier answers to is never read, and `modifierDefaults` is
    never enumerated, as before;
  * an entry or a property under `modifierDefaults` that refuses to be read
    when the parser is created is absent for the parser's life, and is
    reported as `unserializable-value` on every call by each placeholder that
    reads that name, once among its props, and by no other placeholder — by
    the format's `plural` also for a digit property under `number`, or for
    `number` itself; nothing is reported when the parser is created;
  * a modifier a host registered is handed a fresh copy of its props on each
    call, as before, so what it writes reaches nothing else, the parser's
    defaults included;
  * `compile()` and `resolve` agree, as they did: a compiled message resolves
    with the defaults its parser read;
  * an entry of the bag that refuses to be read when the parser is created
    is absent, as it was, an entry of the registry among them, and every
    resolution still reports it as `unserializable-value`, with that call's
    `id` and message, after the context's own refusals, once for the
    registry however many of its entries refuse: the read is not made
    again, but the report is; an `onReport` that refuses leaves the parser
    reporting nowhere;
  * a modifier's `parserOptions` is still the bag the host passed, so what
    it holds now may differ from what the parser resolves with, and
    `parserOptions.modifierDefaults` is the host's object, not the parser's
    copy;
  * `createParser` itself costs more with options set, by the reads a
    resolution no longer makes and the copies of the registry and of the
    defaults: with defaults for two modifiers, about 1 µs more, and up to
    about 2.5 µs with defaults for all six of the Intl level, so a parser
    created for a single `resolve` pays about 1.35 to 1.5 times what it did,
    and a host that creates a parser for each call gains nothing.
    That is not the common flow: the usage the README gives creates a
    parser once and resolves every message with it, and a second
    placeholder the defaults configure repays the copy.

* **A text longer than the parser holds no longer raises or ends the
  process.** `resolve` threw `RangeError: Invalid string length` where a
  message's own text and its results, or an option's value or a default,
  passed the longest string V8 holds, and the process ended on Node where
  `eq`, `ne`, `lte` or `gte` lowered a key or a value whose lower case
  passed it, or where one span of a message's text held more than about
  67 million backslash sequences, which escape removal now reads without a
  pattern. The
  parser now documents a text length of 268435440 UTF-16 code units on
  every runtime, the longest string a 32-bit V8 holds, and answers past it
  as section 13 of spec 3.1.4 lets an implementation document (README,
  *Usage*). On a 64-bit host, and on Bun, this changes
  what a text past 268435440 units answers, where it was held before:
  * at the message, a placeholder whose result would carry the output past
    268435440 units resolves to the empty string and reports
    `output-limit` naming 268435440; only a message whose own text is
    within 100000 characters of that length meets it;
  * below the message the answer is unchanged, since the placeholder that
    carries such a text has a result longer than the output limit and
    resolves to the empty string with `output-limit` as before, except that
    a custom modifier reading such an option's value or default, written
    as text or assembled from results, gets a `RangeError`, and so, unless
    it catches it, reports `failed-modifier` and takes its fallback chain,
    and reads it as the empty string once `resolve` has returned;
  * `eq`, `ne`, `lte` and `gte` treat a key or a value whose lower case
    would be longer than 268435440 units as equal to nothing, the same text
    included: a text longer than 268435440, or one longer than 134217720
    that holds enough `İ` (U+0130).
* **A message of more than 2^24 opening pairs no longer raises.** `resolve`,
  `createExtractor` and `cst` threw `RangeError: Map maximum size exceeded`
  where a message held more than 16777216 positions the scan asks about,
  such as 17 million placeholders or a run of that many `{`, since the
  scan's record of each pair's verdict was a `Map`. A message longer than
  2^24 code units is now recorded by position, a page at a time, which
  holds every message up to the text length; a shorter one keeps its
  `Map`.
* **A placeholder with a modifier of the format resolves in less time.** The
  input a modifier of the format is handed no longer costs an accessor
  defined per option and per call; the request `number`, `date`, `plural`
  and `ordinal` make where no layer configures them is composed once and
  copied only for a formatter being built; `lte` and `gte` build no second
  input; and a call makes its tables on the first write to them. A modifier
  a host registers is handed what it was, and a read of an option kept past
  its modifier's call is counted as it was. What a message resolves to does
  not change.
* **A placeholder with no modifier and a message read for the first time
  resolve in less time.** A placeholder that names no modifier and declares
  no option returns its value without building the walk's closures for its
  options and its default; a span's text is joined as it is written rather
  than collected first; and the scan of a message compares code units, with
  no regular expression per character. What a message resolves to, what it
  reads of the payload and what it reports do not change.

* **A selection of the format resolves in less time.** The format's own
  `eq`, `plural` and `ordinal` select the option they render without the
  input a call is handed, and a plural placeholder that has selected once
  keeps each key read as a number for the selections after, where a message
  resolved once keeps nothing more than it did. A modifier a host registers
  under one of their names is handed what it was. The search of `plural` and
  `ordinal` uses `findIndex` and `indexOf` in place of `find`: a host that
  replaced `Array.prototype.find` no longer sees it, and one that replaced
  `findIndex` or `indexOf` now does. What a message resolves to, what it
  reads of the payload and what it reports do not change.

* **A message written as text resolves again in less time.** A string is
  looked up among the messages a parser keeps as it is, without converting
  it or searching it a second time for `{{` and a backslash. A message of
  another type converts and is searched as before. What a message resolves
  to, what it reads of the payload and what it reports do not change.

* **A placeholder naming the format's own `eq` resolves in less time.**
  `eq` is handed no props, so the layers that configure it are read entry
  by entry, in the order composing them reads them, and nothing is
  composed: a getter or a proxy among them sees the reads it saw, and a
  refusal reports as it did. A modifier a host registers as `eq` is still
  handed a fresh composition. What a message resolves to, what it reads of
  the payload, the context and the props, and what it reports do not
  change.

* **An entry of the payload, the context, the options or the props is read
  in less time.** Whether an entry is an own enumerable one is asked of its
  descriptor rather than through `propertyIsEnumerable`, which asks the
  target the same one question, so a proxy's traps and a getter see the
  calls they saw. What a message resolves to, what it reads and what it
  reports do not change.

* **A message resolves in less time.** A resolution is walked by one object
  that holds what the call read, with one more for each placeholder that
  reads past its value, rather than by functions made anew for the call and
  for each placeholder. A message resolved again with one placeholder takes
  about a quarter to a third less time, and one with a selection or a
  modifier 7 to 28% less. What a message resolves to, what it reads, in which order, and
  what it reports do not change.

## 3.2.2

* **`eq`'s table of option keys lives with the placeholder it describes.**
  The lowercased keys `eq` compares against were kept in a table of the
  module, shared by every parser, whose memory followed the garbage
  collector's high-water mark rather than the messages a parser keeps. The
  table is now held by the placeholder it was built for, still on its first
  comparison, and goes when that placeholder goes. What a message resolves
  to does not change.

## 3.2.1

* **The package tests against the conformance set 4.3.0**, which pins that a
  number is a double (section 4 of the specification): in the numeric
  comparisons, the number key of `plural`, and the number a formatting
  modifier is handed. What a message resolves to does not change.

## 3.2.0

* **A message can be compiled once and resolved many times.** What
  `createParser()` returns has `compile(message)` beside `resolve`: a compiled
  message's `resolve(context?)` returns, and reads the context and the
  options, as `resolve` does for the message's text and the same context, and
  reports as `resolve` does for the message. It reads its text on its first
  resolution and keeps what it read for as long as the caller holds it,
  outside the bounds of what a parser keeps, which it leaves as they were.
  `compile` converts a message that is not text once, as `resolve` would, and
  keeps a copy of the text, never the message; it reads no option and no
  context, reports nothing and never throws. On Node 22 a compiled catalogue
  message resolves in about the time one the parser keeps does, and 2 000
  messages, more than a parser keeps, resolve in about half the time compiled
  as through `resolve`. Its types are `Parser.Compiled`, `Parser.Compile`,
  `Parser.Full` and `Parser.FullFactory`, which types `createParser`.
  `Parser.T` and `Parser.Factory` are unchanged, so a parser or a factory a
  caller writes against them still compiles; one written against
  `typeof createParser` or its return type now needs a `compile` as well.
* **`resolve` follows inline defaults however deeply they nest.** Past the
  nesting limit a placeholder takes its fallback chain, and the chain's last
  link is the inline default, whose own placeholders are refused in turn. The
  walk called itself once per such level, so on Node 22 a message nesting
  inline defaults about 1 400 levels deep — fewer inside a caller already deep
  in its own stack — threw `RangeError: Maximum call stack size exceeded` out
  of `resolve`, and on Bun one about 8 000 levels deep did. One just short of
  that resolved but lost the report the stack ran out in, since what a raising
  `onReport` throws is swallowed. The spans still to render are now kept on a
  stack of the walk's own, so a message nested twenty thousand levels deep
  resolves, in time linear in its length, and reports each level past the
  limit once. The output, the reports and their order, and every read of the
  payload are the ones a message the old walk could reach always had.
* **Text holding no backslash is not searched for escape sequences.** Every
  span of text a resolution renders, and every key, modifier name and option
  key it reads, went through a regular expression that removes escape
  sequences, whether or not the span held the backslash each of them opens
  with. Such a span is now returned as it is, which takes a tenth to a fifth
  off a resolution on Node 22. `cst` and `createExtractor` read names the same
  way. Nothing a message resolves to, and nothing the tree or the extractor
  describes, changes.
* **A parser stops reading a message it keeps resolving.** `resolve` read a
  message's text afresh on every call, placeholder by placeholder, though
  what that text says does not change between calls. A parser now keeps what
  it read off a text once it has resolved the text twice: at most 1 024
  messages and 131 072 characters of them, the oldest making room, and none
  longer than 8 192 characters. A text holding neither `{{` nor a backslash
  is its own text, so it is neither read nor kept. On Node 22 a catalogue
  message resolved a third time or more takes about 40 to 50 percent less
  time, and one holding an escape and no `{{`, which is kept like it, about
  three quarters less; text holding neither takes about a third less at the
  length of a catalogue message, and about four fifths less from a few
  hundred characters, on every call. A message with a placeholder or an
  escape costs more on the calls that do not pay off: one that never comes
  back about half a microsecond more per call, which is about half of a short
  one, and one resolved exactly twice about twice as long over its two calls.
  The payload, the props, the locale and the options are read on every call,
  and nothing a message resolves to, and no report, changes.
* **A modifier's config resolves nothing once `resolve` has returned.** Its
  `defaultValue` and each option's `value` are read by accessors, and a
  modifier that kept its config and read one after the call still walked the
  resolution it came from: it rendered the default or the option, called the
  payload's accessors, and reported to `onReport` about a message that had
  already been resolved. A read after the call now answers the text a read
  during the call produced, or the empty string, and resolves, reports and
  runs nothing. What a message resolves to, and every read and report during
  the call, are unchanged; a modifier that keeps its options to read later
  copies their values while it is called.
* **One serialization writes at most 536870888 UTF-16 code units.** The
  conversion limit bounded the nodes a serialization visits and not the text
  it writes, so the longest JSON a plain object or a plain array could become
  was whatever the engine's longest string happened to be: 536870888 code
  units on Node and Deno, 2147483647 on Bun. The bound is now the parser's
  own, the lower of the two, counted as a string's `length` counts. A
  serialization that would write more is a value no conversion describes: it
  takes its fallback chain, reports `unserializable-value` and spends none of
  the read budget. Node and Deno already refused such a serialization, and
  refuse it as before. On Bun a serialization of 536870889 to 2147483647 code
  units was written: a payload value's was then read, so its placeholder
  resolved to the empty string with `output-limit` and left no read budget to
  the placeholders after it; a custom modifier's answer of that size resolved
  to the empty string with `output-limit` as well; and a message that is not
  text was resolved as that text. Each is now refused as it is on the other
  two, the first two with `unserializable-value` and the message by resolving
  to the empty string. Where the text is held in strings or in object keys, a
  refusal no longer walks the rest of the value: an array naming one string
  of 100 000 characters 20 000 times was read to its end and is now left at
  the 5 369th. That is the one change on Node and Deno: an accessor of the
  refused value past that point is no longer called, so whatever it did
  besides answering no longer happens. The bound holds one serialization and
  not a value's own string conversion, whose longest text is still the
  engine's.
* **A kept option or default read from outside its placeholder is bounded.** A
  custom modifier may keep its config, and it or other code of the host may
  read an option's `value` or its `defaultValue` later in the call. The parser
  tells those reads apart by the current modifier: the one whose call is the
  innermost call of a modifier that has not returned, the format's own or a
  custom one, through whatever host code runs beneath that call. Read while
  any other modifier is current, or while none is, a kept option or default
  produces its text where its placeholder stands, so the nesting limit never
  counted it, and a flat message whose modifiers each read what the one before
  kept went a level deeper per placeholder: resolved from the top of a script,
  about 1 800 placeholders ran the engine's stack out on Node 22, which was
  contained as a `failed-modifier`, and about 5 000 did on Bun, which reported
  nothing. At most 32 such reads are now producing their text at once, of an
  option value, of an inline default or of a default the payload declares
  becoming text; a read gives its place back when it returns, and a read of
  text already produced holds no place and answers that text. **This changes
  every chain of 33 or more such reads, those that resolved in full before
  among them**: a message of 50 placeholders each reading what the one before
  kept resolved without a report, and its 33rd read is now refused. A read of
  an option or the default of the placeholder the current modifier was called
  for, made by that modifier or by host code beneath its call while no option
  value or default of that placeholder is being produced, a placeholder taking
  its fallback chain and a `resolve` called from inside another are not
  counted and resolve as they did. Made while one of that placeholder is being
  produced, such a read is counted like any other, so the options of one
  placeholder read each from inside the one before stop at the same depth.
* **An option value or default read while it is being produced is refused.** A
  read of one from inside its own production, by a modifier of a placeholder
  it holds or by a value becoming text there, used to produce it again, a
  level deeper each time until the stack ran out, so a modifier inside it ran
  and reported more than once. It is now refused at once, whatever else is in
  progress and whoever reads, the current modifier reading its own placeholder
  included, and the text is produced once. Read after that has finished, it
  answers its text as before.
* **What a refused read does.** It produces nothing, answers the empty string
  and is not kept, so a later read that is not refused produces the text. It
  fails nothing and reports nothing: the code that made the read carries on
  with the empty string, and what a modifier then answers is its placeholder's
  result like any other answer. No type, report code or report field is added.
* **A refused read reports once for each input a placeholder reads.** Props
  are one input, however many layers and properties make them up, so props
  whose properties refuse to be read report `unserializable-value` once for
  the placeholder: `{{n:number}}` with three refusing `number` properties
  reported three times, and reports once. A payload entry that refuses to name
  its keys is absent, as one that refuses to be read already was, and is not
  converted after the refusal: it reported twice, once when asked whether it
  configures a value and once when described, and reports once. **This changes
  what such an entry resolves to where a conversion never asks for its keys**:
  one whose `toJSON` answers resolved to that answer, and now takes the
  fallback chain, as one without did already. Props that refuse still name
  nothing. The answer a modifier gives and each link of the chain still report
  on their own account (section 14.3 of the specification).
* **A modifier registry whose entries refuse to be read reports once for the
  call.** Each refusing entry of `customModifiers` reported
  `unserializable-value` on its own, even for a message with no placeholder:
  three refusing entries reported three times on every call. The registry is
  one input of the call, so it reports once, naming the message. The entries
  that refuse are still not registered, and the ones that answer still are.
* **The package is larger.** `compile` and the bound on kept reads bring the
  minified entry point from 15 576 bytes in 3.1.2 to 17 970, and from about
  6.2 kB to about 7.2 kB gzipped.
* **The adapter states the bound on kept reads.** The conformance set 4.2.0
  builds its cases of section 13's counted reads from the `reentry` an
  adapter states, so the adapter states 32 and the package tests against
  `@curly-message/conformance` 4.2.0. The set leaves out one case, built from
  a bound that counts a resolution asked for inside another: this bound
  counts kept reads alone.

## 3.1.2

* **A nested message is read in time linear in its depth.** Dropping the
  padding around a span read the whole span to find where the padding at its
  end began, and an option value is a span holding every placeholder nested
  in it, so `cst` and `createExtractor` read a message nested n levels deep
  n times over: 1 000 levels took tens of milliseconds, and each doubling of
  the depth four times as long. The padding is now read from either end and
  nothing between, so each level costs the same however deep it sits.
  `resolve` stopped descending at the nesting limit and stayed linear, but it
  too read the whole of each span it trimmed; it now reads only the ends.
* **`cst` and `createExtractor` describe a message however deep it nests.**
  Each called itself once per nesting level, so on Node 22 a message nested
  about 1 300 levels deep could throw `RangeError: Maximum call stack size
  exceeded` from `cst`, and one about 2 800 levels deep from the extractor —
  fewer inside a caller already deep in its own stack, such as an ESLint
  rule — where `resolve` renders the same message. Both now keep the spans
  still to read on a stack of their own, as the scanner always did, and read
  a message nested 100 000 levels deep. The tree and the parameters are the
  ones they were.
* **`createExtractor` lists a parameter's values in time linear in how often
  the message names it.** Each placeholder naming a key copied every kind
  and value listed for the key before it, so a message naming one key with
  a new option 8 000 times took about two seconds, and each doubling of that
  count four times as long. A placeholder now adds only what it says. The
  parameters and the order of their values are the ones they were.

## 3.1.1

A resolution costs less. Nothing a message resolves to changes, save where
the host's own `Intl` answers one request differently over time, as it does a
date shown in a default time zone the host changes while it runs.

* **The `Intl` objects are kept.** `number`, `currency`, `date`, `ago`,
  `plural` and `ordinal` built a new `Intl` object on every call, and that was
  nearly all they cost. Each of the host's own `Intl` constructors now keeps
  the 256 requests it built most recently, and a request spelled like one of
  them reuses its object, so each of these placeholders costs a fraction of
  what it did. A polyfill's constructor or one installed after the package
  loaded, a request holding an object, one the host refused and one past the
  bounds on its size are built afresh as before. A kept object shows what the
  host showed when it was built: a date shows in the default time zone the
  host had then, so a zone changed at runtime does not reach a kept request's
  times.
* **A modifier is looked up by name.** A call holding `customModifiers` copied
  the built-in modifiers and the host's into a new table and searched its
  names for every modifier a placeholder wrote, and a call without one still
  listed the built-ins' names. A name is now looked up in the host's table and
  then among the built-ins. The table is still read once for each call, so an
  entry added, replaced or refusing since the last call is what this one reads
  and reports.
* **Whitespace is tested by code unit.** Trimming a key, a modifier name or an
  option tested every code unit of the span with a regular expression; a set
  of the class's code units answers now, in about a third of the time.
  `createExtractor` and `cst` trim the same way. The class is still the
  twenty-five code points section 6 enumerates.

## 3.1.0

Implements revision 3.1.0 of the Curly Message Format: the plural selections
`plural` and `ordinal`. A message that names neither renders as it did.

* **`plural` and `ordinal`** select an option by the category the locale's
  plural rules put a number in, cardinal and ordinal, through
  `Intl.PluralRules`. A key is a category or a number. A number selects for the
  value it equals, before any category is asked for and wherever it is
  written, and a category is compared exactly as written. Where nothing is
  selected the placeholder takes the fallback chain. Both need a locale as the
  formatting modifiers do, and a value that is not a number — for `ordinal`,
  not an integer — reports `failed-modifier` and takes the chain.
* **`plural` takes its category from the number `number` would show.** It
  reads the digit properties composed under `number` beneath its own props, so
  `{{n:number}} {{n:plural; …}}` agrees on `1,0 souboru`, and on the `2` that
  `1.999` is shown as.
* **A plural selection declaring no options reports `missing-options`**, as a
  comparison does, and takes the chain before the locale is tested or the value
  compared.
  The report's `message` says "selection" now, and `missing-locale`'s names a
  modifier that depends on a locale rather than a formatting one.
* **`createExtractor` narrows both to `number`**, and lists a plural
  selection's number keys under `values` — `ordinal`'s integers alone — but not
  its categories, which are forms of the language rather than values.
* A host's own `plural` or `ordinal` still answers in the format's place, and
  is handed the props under its own name alone.

## 3.0.0

Implements `curly-message-3` — version 3 of the Curly Message Format. One kind
of payload value converts differently; nothing a message spells changes, so a
catalogue whose payload carries no derived or foreign array renders exactly as
it did.

* **An array is read by its own prototype, the way a plain object already
  was.** A plain array — one whose prototype is the running realm's
  `Array.prototype` — still serializes as JSON. A value of a type derived from
  `Array`, and an array built in another realm, carry a prototype of their own
  and now convert with `String` instead, so a `class Tags extends Array`
  holding `a` and `b` reaches the output as `a,b` where it used to reach it as
  `["a","b"]`. An option comparison sees that same text. A caller that wants
  the serialization passes a plain array; copying the entries into one is
  enough. A report can move with the conversion: a derived array that holds
  itself, which no serialization could describe, is a value now where it was
  absent and reported, and one whose `toString` raises is absent and reported
  now where it serialized. Section 4 of the specification states the reading
  and appendix D says what it costs. Nothing a message spells changes, so no
  message needs migrating.

Two options join it, both opt-in, both leaving a parser that asks for neither
exactly where it was.

* **`recognizeWrappers`** says whether a payload entry shaped like a wrapper
  carries the value's own configuration. It is on where the caller says
  nothing. `false` turns it off, and an entry of that shape is then a value
  like any other: it converts to JSON, carries no `props` and joins no
  fallback chain. That is where a caller holding untrusted data passes it — an
  entry the caller did not write, shaped like a wrapper, otherwise
  reconfigures every modifier the placeholder reaches without spelling any
  syntax at all, and nothing can tell it from an entry the caller meant.
  Section 4.1 of the specification asks for the switch and 14.1 is the rule it
  answers.
* **`onSuspectValue`** says which payload values version 1 of the format would
  have read as syntax. That migration breaks silently — a value holding `{{`
  or a backslash renders as the characters it spells now, which is correct and
  reports nothing — so this announces one as a placeholder reads it, with a
  `Suspect` naming what it found, the placeholder that read it, the message's
  id and the value's text. It is not a report: no code of section 14.3
  describes a resolution that went right. Unset or `null`, nothing is looked
  for. `createExtractor` answers the same question over a catalogue at build
  time.

## 2.0.0

Implements `curly-message-2` — version 2 of the Curly Message Format. Message
text is syntax, payload text is data, and a message is resolved in one walk. A
catalogue whose payload values carry neither a `{{` nor a backslash renders
exactly as it did.

* **A payload value is never read as syntax.** Version 1 substituted the whole
  message and scanned what came back, so a value holding `{{v}}` named a
  placeholder, a value holding `;` ended a segment, and a value holding `}}`
  closed a construct. None of that happens now: a value holding the nine
  characters `{{count}}` renders those nine characters. A catalogue that
  composed a message out of a value carrying a placeholder is the one migration
  this release asks for, and it breaks silently — nothing reports a placeholder
  that is now text. `createExtractor` over the catalogue says where: a key
  whose value holds `{{` is the one to look at.
* **A placeholder may hold a placeholder, in an option value and nowhere
  else.** `{{count:gt; 0:{{count:number;}} items; default:no items;}}` is one
  message the scan reads whole, and the inner placeholder resolves only where
  the option holding it is selected: a branch the message did not take reads no
  payload entry, runs no modifier and makes no report. A `{{` in a key, in an
  option key or in a modifier name opens nothing — the construct around it does
  not derive, and the scan resumes one brace along, exactly as before.
* **No escape sequence is removed from a payload value.** Version 1 unescaped
  the finished text, so a value had to double a backslash standing before a
  character the syntax reserves, and the JSON a plain object serialized to did
  not necessarily reach the output parsable as JSON. A value now reaches the
  output as it was passed: `\\server\share` renders `\\server\share`, and a
  serialization reaches the output parsable as the format it was made in. A
  catalogue that doubled backslashes in its payload renders them doubled.
* **Three budgets bound a resolution, and `pass-limit` is gone with the passes
  it counted.** The output budget is what the output carries: a placeholder
  whose result would take it past 100000 code units resolves to the empty
  string and reports `output-limit`, spends nothing, and the placeholder after
  it is resolved and carried. The read budget is what the payload is read for,
  100000 code units, spent by every character a placeholder takes whether or
  not any of it reaches the output; the placeholder that meets it already spent
  reports the new `read-limit`. The nesting budget is eight levels, the
  outermost counting as level one; a placeholder deeper than that takes its
  fallback chain and reports the new `nesting-limit`.
* **A `Report` carries message text and never a payload value.** `Report.text`
  is the placeholder that reported, or the message as the caller wrote it where
  the read that refused is of the call's own structure. It is still cut at 120
  code units, and still leaves with every line terminator escaped.
* `Cst.OptionValue` carries no `name`. An option value is message text rather
  than a name, so it states its children — among them any placeholder it holds
  — and a consumer that wants what the option renders as walks that subtree.
* `createExtractor` names the keys a nested placeholder names beside the ones
  holding it, in the order the message writes them.

## 1.1.0

Nothing about resolution changes. What is new is a second way to read a
message, for a caller that needs to show one rather than render it.

* `cst(message)` describes a message as it is written: where its placeholders
  are, what each is made of, where every name begins and ends, and where every
  escape sequence falls. Every node carries a range, every character of the
  message lies in exactly one leaf, and concatenating the leaves spells the
  message back, so an editor can color a message by walking them. It reads the
  scanner resolution reads, so the two cannot disagree about what a placeholder
  is — a construct enclosing another is text here exactly as it is to
  resolution. It takes no options, and resolution never calls it. The tree is
  the one `CST.md` specifies, a companion document to the specification, and
  the conformance set holds this package to it.

## 1.0.1

Tracks revision 1.0.1 of the specification: the message's key is the message's
**id**, and it is diagnostics only.

* `resolve(message, context)` reads `id` off the context where it read `key`,
  and a `Report` carries `id` where it carried `key`. No step of resolution
  reads it: it says which message a report came from, and nothing else.
* A caller that supplies no message — `undefined`, or a message no conversion
  can describe — resolves to the empty string. The chain such a message took,
  the payload's own `default` entry and then the key echoed verbatim, is gone:
  nothing behind the message is read on its account, and nothing is reported,
  because a message nobody wrote is not a defect. Every message that exists
  resolves exactly as it did, empty ones included.
* A caller that passed `key`, or read it off a report, passes and reads `id`
  instead. Nothing else about a call changes.

## 1.0.0

First stable release. The package implements `curly-message-1` — version 1 of
the Curly Message Format, which the specification states is stable — and
satisfies every conformance level it defines: Core, Intl and Extensions. The
specification's conformance set holds it to that on every run.

* `createExtractor` reads the parameters a message names, as a named export
  beside `createParser` and over the same scanner. Each parameter says the
  payload key it is named by, what the modifiers narrow it to, the values an
  `eq` selection names explicitly, and whether the message states a fallback for
  it. It is the build-time half of the parser: a message scanner is of no use
  while rendering, so the package declares `sideEffects: false` and a bundle
  that never reaches it drops it.

## 1.0.0-next.2

* `onReport` accepts `null`, which says the same as leaving it out: the parser
  reports nowhere. A host can state the silence rather than omit it.

## 1.0.0-next.1

Initial version line for `@curly-message/parser`.

* Resolution takes named inputs. `resolve(message, context)` reads `payload`,
  `props`, `locale` and `key` off the context, replacing the host library's
  positional argument tuple, and the factory is the named export
  `createParser` — there is no default export. The payload type is the
  factory's first type parameter.
* No dependency on a host library, in any form. The types the parser needs are
  its own.
* Diagnostics leave through the `onReport` option instead of `console.warn`.
  Reaching either interpolation limit hands the caller a structured `Report`
  and, where no handler is set, reports nowhere at all. Resolution still fails
  soft either way. A report's excerpt of the unsettled text arrives truncated
  — never between the halves of a surrogate pair — and with every line
  terminator escaped, U+2028 and U+2029 included, so a payload cannot forge a
  line wherever the caller writes it.
* A report says who fixes it. `Report.origin` accompanies `code` — `'message'`
  for a defect in the message that was written, `'payload'` for one in what the
  caller passed, `'limit'` for a bound this parser set. Every code declares
  one, so the axis is the code's own and never the reporting site's. It ranks
  nothing: a report is no graver for coming from one of the three than from
  another.
* The specification's conformance set drives this implementation. The
  adapter of section 14.3 (`tests/conformance/adapter.ts`) presents the parser
  to `@curly-message/conformance`, and the test run executes every case the
  set ships — Core, Intl and Extensions, the generated boundary cases at this
  parser's documented limits included.
* A modifier the parser does not know is a defect in the message, not a
  comparison. `{{count:plural; 1:message; default:messages}}` used to run `eq`
  in its place and render `'message'`, answering a question the message never
  asked; it now resolves to the fallback chain and reports `unknown-modifier`.
  Registering the name through `customModifiers` makes it known — a caller's
  table overrides the built-in one, so a host can supply what its messages
  need. What it registers has to be a modifier: an entry that cannot be called
  registers none, so it takes no name of its own and does not shadow the
  built-in it names. The parser's own exports are the registry a caller's table
  composes with, and the `ago` unit ladder was among them, so `{{v:agoMap}}`
  used to answer to a private data table and resolve to the fallback chain in
  silence where `{{v:nosuch}}` reports.
* A modifier that cannot produce a result is reported as `failed-modifier`.
  A locale the host rejects, a currency style with no currency code and a
  `customModifiers` entry that throws all raised out of `resolve`. Contained,
  each resolves the placeholder to its fallback chain, and contained alone a
  message that quietly rendered its default would read exactly like one that
  had no value to render. The specification asks for both halves: the failure
  is contained and it is reported. The origin is the payload: the value, the
  props and the locale a modifier is handed are the caller's, and so is a
  `customModifiers` entry that raised, so none of it is a defect in the
  message that was written.
* A formatting modifier that rejects its input reports it too. `number`,
  `date`, `ago` and `currency` each test the value before the host's formatter
  sees it, and one that fails that test — blank text, text that is not a
  number, a date nothing can parse, a `ratio` that leaves no finite product —
  takes the fallback chain, and a chain taken in silence reads like a value
  that was never there. It is reported now, as `failed-modifier`, like a
  formatter that raised. Reporting changes no output: the chain the modifier
  returned for itself and the chain the parser resolves to are the same read.
* A formatting modifier given no locale reports `missing-locale`. It resolves
  to the empty string as it always did — a declared default stands in for a
  value the modifier cannot read, never for the locale it would have formatted
  in — and the caller now hears why the placeholder came out empty. The origin
  is the payload: a locale that is absent and one that is empty are alike a
  defect in what the caller passed. The report is reached only where a
  placeholder reaches a modifier at all, so an absent value takes its chain
  before any of it and reports nothing, and a comparison, which reads no
  locale, never reports it.
* A comparison given no options to select from reports `missing-options`.
  `{{count:eq}}` and `{{count:eq; default:none}}` ask a comparison to choose
  among nothing, and the inline `default` is the fallback itself rather than
  something to choose, so the second declares no options either. The output is
  unchanged — the placeholder takes the fallback chain it always took — and the
  caller now hears that the message described no selection. The check reads how
  the placeholder is written, so it reports whether or not the payload carries
  the key. It reads the six names this format defines as comparisons while the
  format's own modifier answers to them: a host that registered its own `eq`
  has replaced the comparison, and whether that modifier needs options is its
  own business, so `{{count:eq}}` over that registration reports nothing.
  A placeholder naming no modifier is not a comparison: `{{count}}`
  interpolates and reports nothing. Neither is one naming no key, which has
  nothing to compare: `{{:eq}}` takes the fallback chain and reports nothing,
  though `{{:zz}}` still reports the modifier nobody registered.
* Everything a modifier reads is text. A value used to reach a modifier at the
  type the payload gave it while a default arrived as text; both are converted
  the same way now, so a modifier has one kind of input to read. A plain object
  and an array become JSON — `{ v: { a: 1 } }` reaches a modifier as
  `{"a":1}` — and every other value becomes what the host makes of it, so a
  `Date`, a `RegExp` and a class instance keep the text their own `toString`
  writes, and `{{v:date}}` over a `Date` still formats.
* The output is that same text. A placeholder naming no modifier rendered its
  value through the host's plain string conversion, and so did a modifier's
  own answer: `{{tags}}` over `['a', 'b']` rendered `a,b`, `{{user}}` over a
  plain object rendered `[object Object]`, and a custom modifier answering
  with an array or an object rendered the same way. Both render the JSON now
  — `["a","b"]`, `{"name":"Al"}` — so what a placeholder renders, what a
  comparison reads and what a modifier is handed are one conversion, and an
  `eq` key written against `a,b` no longer matches an array. A modifier that
  answers with nothing takes the fallback chain rather than rendering the
  text `undefined`.
* A `Date` reaches a modifier at second precision, because that is what
  `String(date)` writes. The offset survives, so the instant does, but the
  milliseconds do not: `{{v:date}}` over `new Date('2024-03-05T10:00:00.123Z')`
  renders `10:00:00.000` where the same instant written as an ISO string or as
  a timestamp renders `10:00:00.123`. That text is not numeric either, so
  `{{v:number}}`, `{{v:currency}}`, `{{v:ago}}`, `{{v:lt}}` and `{{v:gt}}` over
  a `Date` resolve to the fallback chain — the three formatting ones given a
  locale, because with none they resolve to the empty string whatever the value
  is; pass `getTime()` where a placeholder needs the number.
* A value that is present but cannot become text is reported as
  `unserializable-value`. Resolution reads it as missing and falls through to
  the fallback chain, as it already did, and now says so. The report fires for
  a placeholder's value and for each default link the chain reads and cannot
  convert, never for a key nobody passed or a default nothing consulted —
  neither is a defect.
* A payload entry may carry the value's own configuration instead of the value.
  An entry is that configuration — a wrapper — when it is a plain object owning
  at least one key, every one of them among `value`, `default` and `props`, so
  `{ count: { value: 1, default: 'none' } }` resolves `{{count}}` to `'1'` and
  falls back to `'none'` wherever it carries no value. An entry owning anything
  else is a value, wrapper-shaped or not: `{ value: 1, unit: 'kg' }` and `{}`
  are data and become JSON. Unwrapping happens once, so a wrapper's `value` is
  never read as a wrapper of its own, and the payload's own `default` is always
  a value.
* A placeholder falls back through the payload before it falls back to the
  message. The first link that yields text answers: the wrapper's `default`,
  then the payload's `default`, then the `default` the placeholder declares,
  then the empty string. The message carries the fallback a translator wrote
  and the payload is where a caller overrides it for one call, so
  `{{count; default:no}}` under `{ default: '-' }` now resolves to `'-'` rather
  than `'no'`, and under `{ count: { default: 'none' }, default: '-' }` to
  `'none'`. A link that is missing, or that no conversion turns into text, is
  skipped, and a present value still outranks the whole chain.
* A modifier reads that chain rather than being handed it. Its `defaultValue`
  resolves at the moment of the read, so a modifier that never asks leaves the
  chain unresolved and a link nobody consulted is never reported. A generic
  copy of the config is such a read — a rest destructure, a spread,
  `JSON.stringify` — so a modifier with no use for the default takes the keys
  it needs by name.
* A layer of formatting options cannot reset the layer beneath it. The parser's
  `modifierDefaults` and the `props` a call passes keep the same modifier-keyed
  shape and compose per property: each layer overrides only the properties it
  names, so a property set to `undefined` leaves the layer beneath it standing
  rather than erasing it. One set to the host's null is named: null is a value,
  like zero, and it is what the modifier is handed — a null
  `maximumFractionDigits` formats no fraction digits and a null `numeric` is
  one the host rejects. A `customModifiers` table composes with the built-in
  one the same way, and one the host will not describe reads as no custom
  modifiers at all rather than raising.
* A wrapper's `props` layer over the `props` the call passes, property by
  property. They keep the same modifier-keyed shape and compose the way the
  parser's `modifierDefaults` and a call's `props` already do: each layer
  overrides only the properties it names and cannot reset an earlier one.
  Under `modifierDefaults` of `{ number: { maximumFractionDigits: 4 } }`, a
  call's `props` of `{ number: { useGrouping: false } }` and a wrapper's
  `props` of `{ number: { maximumFractionDigits: 1 } }`, `{{v:number}}` over
  `1234.56` renders `'1234.6'`.
* A modifier reads the slice of `props` its own name holds. The three layers
  compose as they did, under that name alone, and what a modifier is handed is
  what they hold under the name the placeholder wrote: an object of its own
  properties, empty where nobody configured it, rather than the whole
  modifier-keyed table. What a layer holds under any other name is not read
  for the placeholder, so a placeholder costs the slice its modifier reads and
  not every name the layers configure.
  That is how `modifierDefaults` reaches a host-defined modifier at all — one
  registered as `x-temp` read `props['x-temp']` for its per-call layer and
  could reach the defaults the parser was built with only by walking
  `parserOptions` itself. The slice is the parser's own copy and carries no
  prototype, so a modifier writing into it reaches nothing else and a name
  somebody wrote onto `Object.prototype` configures nothing. Effective
  formatting options are unchanged: the built-in modifiers composed these same
  layers for themselves.
* A wrapper's `props` is checked like the two layers beneath it. The factory's
  props type parameter reaches the wrapper through the payload, so a wrapper
  carries the same modifier-keyed table `modifierDefaults` and a call's `props`
  carry — the built-in modifiers' options plus whatever the host registered,
  and `{ number: { maximumFractionDigits: 'lots' } }` does not compile in one.
* A `Modifier.Wrapper` owns at least one wrapper key. All three of `value`,
  `default` and `props` are optional, and a type admitting the empty object
  would promise a wrapper where resolution reads a value and renders the JSON
  text `{}`, so the type is the union of its three branches, each requiring
  one key and leaving the other two optional. The constraint bites where a
  wrapper is written out or the payload is typed; an entry of an untyped
  payload collapses to `any`, as it always has.
* Resolution never raises. A modifier that cannot produce a result now resolves
  its placeholder to the fallback chain instead of propagating out of
  `resolve`: `{{price:currency}}` with no currency code configured, and any
  formatting modifier under a locale the host rejects, used to throw.
* A formatting modifier reads its value as the host does, and falls back when
  that conversion fails. `{{when:date}}` over `'tomorrow'` used to render the
  Unix epoch and `{{count:number; default:99;}}` over `0` used to render `99`;
  given a locale, both now resolve to the fallback chain only when the value is
  not a number, and zero formats as zero.
* Blank text is not a number. `+''` is `0`, so `{{v:number}}` over `''`
  rendered `'0'` and `{{v:date}}` over `''` rendered the Unix epoch, formatting
  a value nobody wrote; given a locale, text that is empty, or made only of the
  whitespace the specification enumerates, now resolves to the fallback chain
  in `number`, `date`, `ago` and `currency`. `currency` applied its `ratio`
  before it read the value, which turned blank text into a `0` its guard never
  saw; it reads the value first, then applies the ratio.
* `date` reads a date string, not only a timestamp. `+'2024-03-05T10:00:00Z'`
  is `NaN`, so a date written as text resolved to the fallback chain. Numeric
  text is still a timestamp, and anything else is now left to the host's own
  `Date` parsing, so an ISO string and the form `String(new Date())` writes
  both format. Text that is no date at all — `'tomorrow'`, `''` — still
  resolves to the fallback chain given a locale, and `number`, `ago` and
  `currency` stay numeric.
* Resolution always returns a string. A message that is not one is converted
  rather than handed back as it arrived — `42` resolves to `'42'` and `null` to
  `'null'` — and a resolution that reaches the end of the fallback chain with
  nothing left to fall back to resolves to the empty string.
* An own `default` entry counts as present whatever its value — zero, empty,
  `false`, `null` and `NaN` included — at the placeholder level and at the
  message level alike. Only a key the payload does not own falls further down
  the chain: `{{count}}` under the payload `{ default: 0 }` used to resolve to
  the empty string, and a message that does not exist under that same payload
  used to resolve to its own key; both now resolve to `'0'`. A `default` that
  is not a string renders as text like any other value, so `null` renders as
  `'null'`.
* No value can raise out of resolution. A payload value, a declared `default`,
  a modifier's result or the message itself that no conversion turns into text
  — a structure that references itself, a `toString` that raises — resolves to
  the fallback chain instead, and a payload member whose own getter raises when
  it is read counts as missing.
* An option declares its value at its colon, empty included. `{{count; 1:;
  default:some}}` used to answer with the option's own key and render `'1'`,
  and `{{count; 1: ; default:some}}` — the same intent one space apart — used
  to drop the option and render `'some'`; both now render the empty string the
  option declares. An option that names no value at all is unchanged and still
  stands for itself, so `{{count; 1}}` renders `'1'`.
* Whitespace around an option's value and around an inline `default` is
  layout, not content. `{{count; 1 : one ; default : none }}` rendered
  `'one '` and `'none '`, so a message spaced out for readability leaked that
  spacing into what it resolved to, and only the leading side was ever
  dropped; both sides are now trimmed. Whitespace inside a value is untouched.
* An option's value starts at its first colon and keeps every colon after it.
  `{{shift; 1:10:30; 2:22:00}}` rendered `'30'`, discarding everything but the
  last segment, so a time, a URL or a namespaced identifier had to be escaped
  to survive being written down. Escaping still works and is no longer
  required.
* A backslash escapes every character the syntax reserves, anywhere in a
  message. The escape set was `:`, `;`, `{` and `}`, and only inside a
  placeholder, so a backslash in the surrounding text — or one before
  whitespace or another backslash — had no way to say what it meant. It now
  covers a backslash and whitespace as well and applies to the whole message:
  `a\ b` resolves to `a b`, `\\` to a single backslash, `{{v\ x}}` names the
  payload key `v x`, and `{{count; 1:ONE\ }}` keeps its trailing space instead
  of having it trimmed away. A backslash before anything the syntax does not
  reserve is text, as it was, so `\d+` and `C:\Users\name` survive as typed.
  The whitespace it reserves is the class the specification enumerates, not
  the host's own — a host's notion is defined over a Unicode category that
  has changed membership before, which would leave the same message resolving
  two ways on two engines.
* A payload value is unescaped by that same rule. It always went through the
  unescaping pass — a value is rescanned so that it may carry a placeholder of
  its own — but under the narrower set the difference only showed inside a
  placeholder. A value holding `\\server\share` now resolves to
  `\server\share` and one holding `a\ b` to `a b`, so a value that has to keep
  a backslash before a reserved character doubles it; `\d+` is unaffected.
* A modifier is selected on its unescaped name. A key and an option key were
  matched against their unescaped spelling while the modifier name was
  matched raw, so a host whose modifier name carries a reserved character had
  to register the source spelling: `{{v:x-a\:b}}` reached a modifier
  registered as `x-a\:b` and not one registered as `x-a:b`. The name is what
  the author wrote and the escape only how a reserved character reaches the
  parser, so it is unescaped before the lookup, like a key.
* A backslash reaches the braces themselves, so a brace it consumed cannot be
  half of a delimiter. A pair used to open or close a placeholder whatever
  stood in front of it: `\{{v}}` resolved and rendered `\HIT` over the payload
  `{ v: 'HIT' }`, and `{{v\}}` named the key `v\`, which put a closing brace
  out of reach at the end of a key. Both are text now — `\{{v}}` renders
  `{{v}}`, and `{{v\}}` has no closing pair, so it renders `{{v}}` as well —
  while `{{v\}}}` closes at its last two braces and names the key `v}`.
  Doubling the backslash gives each side its own meaning back: `\\{{v}}` is a
  backslash in front of a placeholder, and `{{v\\}}` names the key `v\`. An
  escape that consumed a lone brace is unchanged, so `{{\{v}}` still names
  `{v` and `{{a\}b}}` still names `a}b`.
* A placeholder holds no line terminator, in any position. A terminator beside
  the key was padding to the pass that substitutes placeholders and a
  rejection to the scan that decides whether to run one, so `"{{\nv\n}}"` was
  text on its own and resolved inside `"{{a}} {{\nv\n}}"` — one construct with
  two answers, decided by what else the message carried. Such a construct is
  text unconditionally now, and carriage return, U+2028 and U+2029 count
  exactly as a newline does. Escaping the terminator still does not make a
  placeholder of it.
* A placeholder that names no key is a placeholder still. `{{}}` was text
  while `{{ }}` resolved, so a single space decided whether the braces meant
  anything at all; `{{}}` now resolves through the same fallback chain as its
  spaced twin, rendering the payload's `default` where the payload carries one
  and the empty string otherwise.
* An inline `default` whose value starts with a colon declares that value.
  `{{count; default::x}}` used to drop the default and resolve to the empty
  string, because the inline default was read by a rule of its own instead of
  being split at its first colon like every other option; it now resolves to
  `':x'`.
* The inline `default` is reserved in lowercase only. The scan that claimed it
  folded case while the filter that removed it from the option list compared
  exactly, so `{{v; DEFAULT:UPPER; default:LOWER}}` rendered `'UPPER'` — one
  segment standing as the inline default and as a comparison option at once,
  with the default the message actually declared discarded. Both gates now
  compare the same spelling, so `DEFAULT:x` is an ordinary option and
  `{{v; DEFAULT:X}}` over `{ v: 'DEFAULT' }` renders `'X'` through `eq`.
* An absent value takes the fallback chain under every comparison, `ne`
  included. `ne` was exempt from the guard, so a placeholder whose key the
  payload does not carry still ran the comparison — against the host's own word
  for absence, the text `undefined` — and `{{v:ne; 10:V2; default:D}}` rendered
  `'V2'` because `10` differs from that word. It renders `'D'` now, and
  `{{v:ne; a:A; b:B}}` the empty string. The old answer was a spelling one
  language happens to use rather than anything the format decides.
* A numeric comparison reads only the options it can order. `lt`, `lte`, `gt`
  and `gte` sorted the whole option list with a comparator that answers `NaN`
  for any key that is not a number, and a `NaN` answer sorts as equal, so one
  such key froze the pairs around it and the wrong option won:
  `{{v:lt; 10:TEN; abc:ABC; 5:FIVE; default:D}}` over `1` rendered `'TEN'`
  where the same message without `abc` rendered `'FIVE'` — the order decided by
  an option that can never be selected. Keys that are not numeric are now left
  out of the ordering entirely, which is also the rule that keeps them
  unselectable, and the ordering runs on a copy, so the caller's list keeps
  the order the message wrote.
* A zero in `modifierDefaults` is a value, not an absence. The built-in
  formatting defaults were read with `||`, so a parser-level
  `{ number: { maximumFractionDigits: 0 } }` or `{ currency: { ratio: 0 } }`
  was discarded and the built-in `2` and `1` won — the bottom layer resetting a
  property the layer above it named, which is exactly what the layering rule
  forbids. The defaults layer is now read for presence, so `0` composes like
  any other value.
* `number`'s two fraction digits are a default, not a cap. The modifier
  applied its `maximumFractionDigits` of two over every layer rather than
  under them, so a layer naming a `minimumFractionDigits` above two reached
  `Intl` paired with a maximum that contradicted it, and `Intl` raised out of
  the resolution: `{{v:number}}` over `1.5` under a `number` layer of
  `{ minimumFractionDigits: 4 }` used to throw. The two digits sit under the
  layers now — a named maximum is used as named, and where no layer names one
  the default widens to reach a named minimum, the way `Intl.NumberFormat`
  widens its own — so the same placeholder renders `1.5000`.
* `currency` formats in the currency style whatever a layer names. The style
  was pinned against the parser's `modifierDefaults` alone and the call's
  `props` layered over the result, so a call naming a style of its own won:
  over `0.5` with `currency: 'USD'`, a `style` of `percent` in the call's
  `props` rendered `50%` and one of `decimal` rendered `0.5`. The style is
  what the modifier is, not one of the options it layers, so it is applied
  over every layer now and both render `$0.50`.
* A failing `onReport` no longer fails the resolution. The diagnostic callback
  ran unguarded, so a host whose logger raises — a full disk, a structured
  logger that cannot serialize a field — turned every reported message into an
  application-level exception. Reporting is an observation, not a step of the
  resolution: the callback is dispatched inside a guard and the message still
  comes back.
* `ago` accepts the units it can actually resolve to. `format` was typed as the
  whole `Intl` vocabulary, so `quarter` — a unit `Intl` knows and this ladder
  does not climb — compiled and then rendered as `year`, and a typo did the
  same thing silently. The accepted units are now read off the ladder itself,
  so the two cannot drift and an unclimbable unit is a compile error rather
  than a wrong answer.
* An `ago` `format` the ladder does not climb takes the fallback chain. The
  accepted units are read off the ladder, but a caller reaching past the type —
  from JavaScript, or through a layer typed loosely — had its format climbed
  past in silence: `{{v:ago}}` over a week ago under
  `{ ago: { format: 'YEAR' } }` rendered `'this year'`, which is the climb
  running out at `year`. The reading is case sensitive, so `YEAR` is not the
  `year` beside it on the ladder. A format that is neither a rung, in the
  singular or the plural, nor `auto` is a property the modifier cannot process
  now: the placeholder takes its fallback chain and reports `failed-modifier`,
  which is what an empty format already did on a raise from the host's own
  formatter.
* `ago` rounds a rung on its magnitude. Each rung of the ladder was rounded
  with the host's own rounding, which takes a half toward positive infinity,
  so a delta and its negation read as different distances: 1.5 hours ahead
  rendered `in 2 hours` while 1.5 hours past rendered `1 hour ago`, and half
  an hour ahead climbed to `in 1 hour` while half an hour past stayed at
  `30 minutes ago`. A rung is now rounded on its magnitude and given its sign
  back, so both directions select the same unit and the same count, and a
  delta sitting on a rung's half climbs in both: half an hour past reads
  `1 hour ago`.
* Turning a value into text is bounded. A plain object or an array became
  JSON with nothing watching the walk, and both interpolation guards measure a
  string that already exists, so they could not see the cost of building one: a
  payload of twenty-five objects, each of twenty-four levels naming the same
  child twice, holds no cycle for `JSON.stringify` to refuse and describes
  sixteen million leaves. Named by a placeholder it spent over a second before
  reporting `output-limit`; passed as the message itself it never reached the
  interpolation loop at all, because the eighty-eight-megabyte result carries no
  placeholder, and the caller got every character of it with no report. The walk
  now has a node budget of its own — what one conversion may spend, written as
  the output limit's own number — and a value that exhausts it is a value no
  conversion can describe: the placeholder takes the fallback chain and reports
  `unserializable-value`.
* A value converts once per resolution, however many placeholders read it. Each
  placeholder that named a key paid for its own walk of that key's value, and a
  value whose text carries the placeholder that read it paid again on every pass
  and twice as often on each. A payload object of twenty thousand keys valued
  `undefined` — assembled in JavaScript, because `JSON.parse` carries no such
  value — serializes to twenty-two characters after 20002 node visits, so the
  output bound never saw it coming: named by `{{ v }}` while carrying
  `{{ v }}{{ v }}` it was walked 1023 times and spent six seconds, and it still
  ended in an ordinary `pass-limit` report. The text each value came out as is
  now recorded for the length of the `resolve` call, the answer that a value has
  no text included, so what a resolution spends converting is bounded by the
  distinct values it reaches. That covers the host's own string conversion as
  well as the JSON walk: a value the host describes through its own `toString`
  runs it once for the resolution, and one whose `toString` raises is not asked
  a second time, so a value cannot be absent at one placeholder and present at
  the next. A `toString` that answers differently on each call therefore answers
  every placeholder with the text the first read produced. A primitive whose
  conversion costs nothing to repeat is not recorded — it runs no host code
  and cannot answer twice over — but a bigint is, because the digits it
  converts to are work the engine charges for on every read. A value built
  afresh on each read — by a payload getter, or by a custom modifier — is a
  new value every time and is converted every time. The report
  is not recorded with the text: each link that finds none is a defect of its
  own and still reports.
* An entry is asked once per resolution whether it configures its value.
  Recognizing a wrapper enumerates the entry's own names, work that grows with
  the entry as a walk does, and each placeholder that named a key asked again:
  a value of ninety thousand names read by two thousand placeholders was
  enumerated two thousand times and spent half a minute before a single
  conversion of it ran. The answer is now recorded for the length of the
  `resolve` call like a conversion, the answer that the entry refused the
  question included, so an entry is enumerated once to ask and once to describe
  it, however many placeholders name it. The report is not recorded: a refusing
  entry still reports at every placeholder that reads it.
* A pass past the output limit is measured rather than built. The limit read
  the length of a pass the parser had already assembled, so a message half of
  this host's longest string that named itself asked for a pass twice that
  long: `resolve` raised `RangeError: Invalid string length` where every other
  output over the bound reports `output-limit` and hands back the last output
  under it. A pass produces its text in order and what it has produced only
  grows, so a pass that reaches the limit is past it whatever the rest of the
  message holds — it is measured from there, and text nobody would read is
  neither resolved nor assembled. What resolves and what reports is unchanged.
* The call's own inputs are read as own properties. `payload`, `props`,
  `locale` and `key` were read off the context by plain member access, so a
  polluted `Object.prototype` supplied a payload to a call that passed none —
  the own-property rule that protects every payload key, undone one level above
  the payload. They are read like the payload now, and a context of `null` is a
  context nobody passed rather than a `TypeError`: `resolve('a{{v}}b', null)`
  renders `ab`.
* A `props` layer is composed by its own entries, not by its prototype and not
  by whether it can be called. The layer test asked whether an object's
  prototype was `Object.prototype`, so a `props` carried by a class instance —
  or by anything else with a prototype of its own — was discarded whole and the
  layer beneath it stood alone, and a callable carrying entries was discarded
  the same way. A layer is now anything carrying entries to read, a function
  among them, and its own entries are what compose.
* A polluted prototype configures no formatter. The layers were read as own
  entries and then handed to `Intl` on an ordinary object literal, and a
  formatter reads its options by name — so through that object's prototype:
  with `Object.prototype.style` set to `'percent'`, `{{v:number}}` over
  `1.23456789` rendered `123.46%` instead of `1.23`, `{{v:date}}` took a
  `dateStyle` nobody passed, `{{v:currency}}` took a `currencyDisplay`, and a
  `minimumFractionDigits` above the modifier's own maximum made `Intl` raise
  out of the resolution. What carries the composed layers to a formatter now
  owns every entry it is configured with and answers for no prototype.
* A polluted prototype names no limit in a report either. `Report.limit` was
  read out of a table holding only the codes that reach a limit, so every code
  that reaches none read through that table's prototype: with
  `Object.prototype['unknown-modifier']` set, an `unknown-modifier` report
  carried that value as the limit this parser had reached, in a field typed as
  a number and given none of the truncation and terminator escaping `text`
  gets. The table now names every code, so no read of it leaves the table.
* A polluted prototype closes no placeholder. Both delimiters are two
  characters, so each scan read one character ahead, and past the end of the
  message that read left the string: with `Object.prototype['4']` set to `'}'`,
  the four-character message `{{v}` was read as a placeholder somebody had
  closed, resolved through the fallback chain and rendered what the payload's
  `default` held instead of the text a translator wrote. The scans read one
  ahead through `charAt` now, which stops at the end of the message.
* A modifier's answer that no conversion describes is reported. Such an answer
  already took the fallback chain, the way a payload value that cannot become
  text does, but only half of that treatment reached it: the placeholder
  rendered its fallback and the caller heard nothing, so a custom modifier
  returning a structure that references itself, or one whose `toString` raises,
  failed invisibly. It now reports `unserializable-value` like the payload value
  it is converted as. An answer that is nothing at all is an absent answer
  rather than one that could not be described, so it still takes the chain
  silently. The code's message reads `A value could not become text, so
  resolution read it as missing.`, which is what it now covers.
* A fallback chain link that refuses to be read is reported. A payload entry, a
  wrapper's `value` or `default`, or the payload's own `default` could be an
  accessor that raises; the read answered "absent" and moved on silently, while
  a raise one level deeper — inside the conversion — reported. Every link now
  reports `unserializable-value`, so a chain that ends early says why.
* The chain a message resolves through reports like the one a placeholder
  resolves through. A message no conversion describes steps to the payload's
  `default` and then to the key, and that step read the payload entry with
  nothing watching: an entry that could not become text, or a getter that
  raised, passed for an entry nobody wrote, and the caller saw its key echoed
  with no report. The link is a payload value like any other and now reports
  `unserializable-value`; the report names no placeholder, because at this level
  there is none, so its `text` is empty and its `key` is what says which message
  went looking. Stepping past the message itself stays unreported: a message
  nothing describes is one nobody wrote, not a defect in the payload.
* A key is echoed, not resolved. Where the chain ran out, the key was handed to
  interpolation like a message, so a key shaped like a placeholder rendered what
  the payload said — `{{name}}` over `{ name: 'Alice' }` resolved to `Alice`,
  and over nothing at all to the empty string — a key carrying `\;` lost the
  backslash to the final unescape pass, and a key naming a value the payload
  could not describe reported a second time. The key echo is what the format
  says when there is no message, not text the format resolves over: it now
  leaves as the caller spelled it. It still becomes text, because `resolve`
  answers with text, so a caller that named a key the host wrote as something
  else keeps the echo it had.
* A host-defined modifier can be given implementation defaults.
  `modifierDefaults` named only the built-in modifiers, so an `x-` modifier the
  factory declares could be handed props per call but never configured at the
  bottom layer without a cast. It now names the same modifiers the call's own
  `props` does. The position does not decide the factory's props parameter —
  `customModifiers` and the explicit argument do — so a parser configured only
  through `modifierDefaults` keeps the context type it had.
* The published types ship the documentation written against them. The build's
  tsconfig asked for comments to be removed and tsup's declaration build reads
  that tsconfig, so every JSDoc block was stripped from `dist/index.d.ts`, and
  `dist` is the whole published package: a consumer installing
  `@curly-message/parser` got a type surface with nothing written on it. The
  option never reached the runtime bundle, which esbuild writes and which comes
  out byte-identical either way — it only deleted documentation.
* The published types declare the library they read. `Modifier.AgoProperties`
  is built on `Intl.RelativeTimeFormatOptions`, which TypeScript declares in
  its ES2020 library, and nothing said so: a consumer compiling for an older
  target with library checking on failed inside `dist/index.d.ts`, told that
  `Intl` has no such member. The declaration bundle now opens with a reference
  to that library, and the type resolves at every target.
* The package builds when it is packed, not only when it is published. The
  build hung on `prepublishOnly`, which `npm publish` runs and `npm pack` does
  not, so a tarball packed from a fresh checkout — what a `file:` or a git
  dependency installs, and what a release pipeline packs before it publishes —
  carried a manifest pointing at a `dist` that was not in it. The build now
  hangs on `prepack`, which both run, and the test workflow packs the package
  from a checkout that has built nothing and asserts the tarball holds the
  runtime bundle and the types.
* `Parser.Options` is the option bag, not the bag or nothing. The published
  type closed with `| undefined`, a union the `?` on the factory's own
  parameter already carried, so a consumer who indexed the type for one option
  — `Parser.Options['customModifiers']` — or took the bag as a parameter got
  errors
  about a type that might be absent. Assigning a bag to it and intersecting it
  were unaffected, and whether the factory takes an argument at all is
  unchanged.
* A modifier declares the props it reads. `Modifier.T` and
  `Modifier.CustomModifiers` defaulted their props type parameter to `any`,
  so a modifier written down without one read its `props` unchecked:
  `props?.['x-own']?.width` compiled against a layer carrying no such name,
  in the modifier and in a table of them alike. Both now default to
  `Modifier.DefaultProps`, the table every other position —
  `Modifier.Wrapper`, `Parser.PayloadEntry`, `Parser.Payload`,
  `Parser.Context` — defaults to, and a modifier reading props of its own
  names them — `Modifier.T<MyProps>`, `Modifier.CustomModifiers<Key, MyProps>`
  — as the factory's own props parameter already had to. The table's names
  defaulted to `any` as well, which typed every entry's `props` as `any`
  whatever the table was set to; they default to `Modifier.Key` now, so a
  table written down without its names types every entry as reading no props
  by name, a built-in name's included — the slice a name holds reaches an
  entry through the names the factory infers from the table it is given, or
  the ones an annotation names, `Parser.Options<'number'>`. Nothing about
  resolution changes; a parser that names its props type is unaffected.
* A modifier is typed by the properties it is handed, not by the table they
  come from. What a modifier receives is the composition under its own name,
  and its config named the whole table, which is what it used to be handed:
  a modifier read `props?.['x-temp']?.unit` where `props.unit` is what it is
  given now. `Modifier.T` names that composition, a table written with its
  names types each entry by what
  the name it sits under holds, and the built-in modifiers name theirs beside
  the layer that carries
  them: `Modifier.NumberProperties` for `Modifier.NumberProps`, and the same
  pair for `date`, `ago` and `currency`. A name a table carries no properties
  for holds a modifier handed the empty composition, which is what such a name
  composes to, so a modifier declaring no props still reads none by name. For
  the composition to reach a modifier's type the parser names the modifier's
  name as well as its props — `createParser<Payload, MyProps, 'x-temp'>` —
  and `parserOptions` stays typed by the table, so a modifier still reaches
  its own `modifierDefaults` entry. Resolution is unchanged.
* The option bag declares the props its modifiers read. `Parser.Options`
  defaulted its props type parameter to `any`, so a bag written down without
  one typed nothing its `customModifiers` carried: an entry reading
  `props?.['x-own']?.width` compiled against a built-in table naming no such
  name. It defaults to `Modifier.DefaultProps` now, like every other
  position, and a bag carrying props of its own names them —
  `Parser.Options<Key, MyProps>`. The `parserOptions` a modifier receives is
  typed by the same table that modifier reads, so a host-defined modifier
  reaches its own `modifierDefaults` entry without a cast. The factory supplies
  the parameter itself, so a parser built through `createParser` is unaffected.
* A modifier's config is typed as the text it is handed. `value` was `any` and
  `defaultValue` an optional `string | undefined` where resolution has always
  passed a string for both — a placeholder whose value is absent takes its
  fallback chain before any modifier is called, and that chain ends in the
  empty string — so every built-in defaulted `defaultValue` to the empty
  string in its own signature, a default that could never fire, and a
  host-defined modifier had to do the same to read a default as text. Both
  are `string` and required now, and the `Modifier.DefaultValue` alias that
  carried the `undefined` is gone. A wrapper's `default` is untouched: a
  payload may declare any value as a fallback, and it is the config that always
  sees text. Nothing about resolution changes.
* Every entry is read the way the value conversion reads one. "Own" meant two
  things: the value conversion, the key enumerations and the layer merges read
  own **enumerable** properties, while the payload key, the payload's
  `default`, a wrapper's `default`, `onReport` and the call context tested own
  properties alone. The enumerable rule is now the only one, so a property
  `Object.defineProperty` left hidden is read nowhere: after
  `Object.defineProperty(payload, 'v', { value: 'V' })`, `{{v; default:D}}`
  resolved to `'V'` and now resolves to `'D'`, a hidden context `payload`
  resolves to the empty string, and a hidden `onReport` reports nowhere. What a
  prototype offers is unread as it was.
* A read that refuses is reported wherever it sits. A value that raised when
  read already reported `unserializable-value`; a `props` entry, a
  `modifierDefaults` entry, a `customModifiers` entry, a context entry or a key
  enumeration that raised was contained in silence. All of them report now.
  Resolution is unchanged — a layer entry that refuses leaves the layer beneath
  it standing, and a formatting request is composed of exactly what it was
  before — so this adds the report and nothing else. A layer entry is read at
  the placeholder that needed it and reports with the placeholder as its
  `text`; a configuration or context entry is read once for the call, reports
  with the text that went looking, and where the entry that raised is the `key`
  itself the report names no key. One read that raised is one report, so a
  payload entry whose enumeration raises reports twice: it is enumerated once
  to ask whether it configures a value and once to describe it.
