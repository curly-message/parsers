# Changelog

### 2.2.0 (Unreleased)

* **`create_selector_extractor` lists the selections a message makes**, for
  a build-time tool that holds a catalogue to the categories a locale needs
  or to the values a program passes. Each `plural`, `ordinal` and `eq`, named
  or implied, is a `Selector`: the parameter it selects by, its kind, the
  option keys it writes and the branches it stands in. Selections nothing can
  reach are left out by the rules resolution follows: the nesting limit, the
  options nothing reads, and the names `custom_modifiers` registers. It calls
  no modifier, and needs no locale and no Babel. What a message resolves to
  and what it reports do not change.

## 2.1.0

* **A parser keeps the records of 10 000 typical messages**: what it keeps
  is charged at most 19 MiB, up from 4 MiB, which held about 2 600 of them.
  That is the charge of the 10 000 typical messages of the family's set on
  the CPython that charges them most, 16 520 140 bytes on 3.11, with a fifth
  more. A record is still charged at most 16 KiB, now a bound of its own. A
  parser that resolves those 10 000 again and again reads each whole once
  (round-robin at the Core level: about 16 µs to 6 µs a resolution), and
  holds about 11 MB for them, up from about 2.9 MB. What a message resolves
  to and what it reports do not change.

## 2.0.0

### Breaking

* **`create_parser` reads `custom_modifiers` and `modifier_defaults` once,
  when it is called, and never again.** A resolution no longer reads either
  table: a modifier registered, or a default entry or one of its properties
  added, changed or removed, once the parser is created reaches none of its
  resolutions. A value a property holds is the host's, read as it stands
  when a resolution reads it: a list changed in place is read changed. A
  host that changed a table in place creates a parser over the table as it
  now stands. What a parser resolves a message to over tables nobody changes
  does not change. In detail:
  * `custom_modifiers` is read whole: every own entry that can be called.
  * `modifier_defaults` is read under each name a modifier answers to, the
    twelve the format defines and each registered one: the entry with every
    property it holds, and, where the format's `plural` is not replaced, the
    digit properties under `number`. A table holding fewer entries than
    there are such names, each under a plain `str` key or one no name equals
    (an `int`, `float`, `bool` or `None`), is walked through `dict`'s own
    storage, which runs no host code; any other table is looked up name by
    name. A name no modifier answers to is never read, and no defaults, or
    an empty table, cost nothing to read.
    A lookup that runs host code, a stored key's `__eq__` that collides with
    one of those names, runs here, once, and no longer on each resolution;
    one that raises is still reported, as `unserializable-value`, by each
    placeholder that reads that name, on every call. A `RecursionError` or
    `MemoryError` raised by one leaves `create_parser`.
  * A host modifier is handed a `props` mapping made for that resolution,
    as before; a modifier of the format, where the call passes no `props`
    and every value composed for it is exactly a `str`, `int`, `float`,
    `bool` or `None`, reads one composition, and its request, kept by the
    parser.
  * A copy or a pickle of a parser holds the tables as it read them; a
    parser pickled by an earlier version reads its tables as it is unpickled.
  * Creating a parser costs what it reads: about 0.4 µs given nothing,
    about 4 µs given three defaults, about 38 µs given 1 000 modifiers. Each
    resolution of a message that the defaults configure is about a fifth
    cheaper (`{{n:number}}` with a `number` default: about 16 µs to 12 µs).

### Performance

* **The plural category of a number as a request shows it is kept for the
  process**, at most 1 024, keyed by the locale, the kind of rules and the
  digits shown, of at most 24 characters; a number shown with more is asked
  of the rules each time (`{{n:plural; ...}}` in `en`: about 40 µs to 32 µs;
  in `cs`: about 45 µs to 35 µs).
* **Fraction digits rounded to an increment of 1 are quantized at once**,
  without dividing by the increment and multiplying it back: about 1 µs less
  for each number rounded.
* **A double whose digits a request rounds none of is written from its
  shortest text**, with no `Decimal`, by `number` in its decimal style and
  standard notation and by `plural` and `ordinal` (`{{n:number}}`: about
  19 µs to 13 µs; `{{n:plural; ...}}` in `en`: about 47 µs to 40 µs). A double
  written with an exponent and every other style and notation keep the
  `Decimal` path.
* **A `plural` or `ordinal` reads no digit option off a layer whose `number`
  entry is no dict**, which holds none: 116 Python calls to 98 for
  `{{n:plural; one:a; other:b}}`, about 48 µs to 47 µs in `en`.
* **A number with no more fraction digits than the most a request shows is
  not rounded**: it rounds to itself under every mode, so its digits are read
  off its text (`{{n:number}}`: about 23 µs to 19 µs; `{{n:plural; ...}}` in
  `cs`: about 62 µs to 52 µs).
* **An Intl modifier whose layers compose no props for it reads its request
  once for the process**, not once per resolution: the request is decided by
  the props alone and nothing writes it once read, so one is kept for each of
  `number`, `currency`, `date`, `plural` and `ordinal` (`{{n:number}}`: about
  37 µs to 27 µs). What a message resolves to and what it reports do not
  change.
* **A date asks for the instant's day period only where its pattern writes
  a flexible one** (`dayPeriod`, CLDR's `B`), the one field that reads it
  (`{{d:date}}`: about 60 µs to 53 µs).
* **The process keeps the date patterns it builds**, at most 1 024, each
  keyed by the values that decide it: the locale, the components, the two
  styles, `hour12`, `hourCycle` and the hour cycle the tag names
  (`{{d:date}}`: about 53 µs to 36 µs). The time, its zone and the payload
  are no part of a key, so what a message resolves to does not change.
* **A date pattern that writes no field the instant decides is rewritten
  once for the process**, not once per date: only a day period and a zone
  name change with the instant, so a pattern holding neither is kept as ICU
  writes it, at most 1 024 of them (`{{d:date}}` at `dateStyle: short`:
  about 41 µs to 29 µs).
* **A locale's Latin digits, its decimal pattern and its plural rules are
  read once for the process**, at most 256 locales, instead of through
  Babel's view of its data on each number and each selection
  (`{{n:number}}`: about 28 µs to 25 µs).
* **An Intl request over props of a few short plain values is kept for the
  process**: at most 16 properties, each named by a `str` of at most 64
  code points and holding an exact `str` of at most 64 code points, an `int` of at
  most 64 bits, a `float` other than zero and NaN, a `bool` or `None`,
  keyed by each one's name, type and value, at most 256 requests
  (`{{d:date}}` under `date` defaults: about 29 µs to 22 µs). What a
  message resolves to and what it reports do not change.
* **Reading an own entry casts nothing at run time** (`Hello, {{name}}!`:
  about 4.0 µs to 3.6 µs; `{{v:select; ...}}`: about 6.5 µs to 5.7 µs).

## 1.0.1

* **A parser keeps what a message's text settles across its resolutions**:
  where each of its placeholders closes and what each declares. It keeps a
  record only of a message that holds a placeholder's opening pair and is at
  most 8 192 code points long, charged at most 16 KiB a record and 4 MiB a
  parser, and only for one in 16 of the resolutions that may keep, drawn at
  random, once the parser's first 16 have kept nothing; nothing kept is let
  go. Neither the payload nor any option is kept, so what a message resolves
  to and what it reports do not change.
* **A message that writes neither `:` nor `;` reads no modifier registry.**
  No placeholder of it can name a modifier or hold options, so it no longer
  pays for every entry of `custom_modifiers` on each resolution (`Hello,
  {{name}}!` beside 1 000 host modifiers: about 120 µs to 4 µs). Any other
  message reads the registry as before, once, before the walk. What a
  message resolves to and what it reports do not change.
* **The suite runs the conformance set 4.3.0**, which pins that a number is
  a double (section 4 of the specification) in the numeric comparisons, the
  number key of `plural` and the number a formatting modifier is handed.
  What a message resolves to does not change.

## 1.0.0

* **The package is `curly-message-parser`, imported as
  `curly_message_parser`.** `1.0.0rc0` and `1.0.0` were first published as
  `curly-message`, imported as `curly_message`; that PyPI project is
  archived and takes no more releases. To move, install
  `curly-message-parser` in its place (`pip install curly-message-parser`,
  with `[intl]` where the extra was installed) and import
  `curly_message_parser`. Nothing else changes from `1.0.0` as published
  under the former name.
* **The first implementation of `curly-message-3` in Python.** `create_parser`
  resolves a message at the Core and Extensions levels with no dependencies,
  and at the Intl level where Babel 2.14 or later is installed, as the
  `intl` extra installs it; `levels()` answers which. `cst` describes a
  message as the tree of CST.md, its spans in code points. Every case of
  the conformance set passes, at every level and over the tree, but the five
  that hand over a modifier's layer of props refusing to be read: a `dict`
  entry raises only where it is looked up by name, and a layer is enumerated,
  but for the digit entries `plural` looks up by name in the `number` layer.
* **`Level` is exported**: the type `levels()` answers members of.
* **A host builds a modifier's input from strings.** `Option` and
  `ModifierInput`, built to test a modifier directly, take an option's value
  and a default as `str` and raise `TypeError` on anything else, where
  `1.0.0rc0` took a callable.
* **A date without a zone is local time as Python's `datetime` reads it.**
  Outside Windows, local time is the C library's, from `TZ` or
  `/etc/localtime` and the system's zone database alone (a `TZ` naming a
  zone the system lacks is UTC, whatever `tzdata` holds), and follows a
  later `time.tzset()`. A time shown in it without a `timeZone` names the
  local zone by its offset (`GMT+1`, `GMT` at offset zero), not by a zone
  name. A local time a transition skips is read as the running Python reads
  it: at the offset after the transition on 3.11, before it from 3.12. A
  time at a local offset of a day or more cannot be formatted, where it was
  read at offset zero.
* **A unit is read at the next length where one holds nothing for it.** A
  length of a unit's data that holds neither the plural category nor
  `other` gives the pattern to the next one, and the `long` length falls
  back to the `short`, where `1.0.0rc0` wrote the number without its unit.
