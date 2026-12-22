# @curly-message/parser

[![npm](https://img.shields.io/npm/v/@curly-message/parser)](https://www.npmjs.com/package/@curly-message/parser)
[![tests](https://github.com/curly-message/parsers/actions/workflows/tests-js.yml/badge.svg?branch=main)](https://github.com/curly-message/parsers/actions/workflows/tests-js.yml)

The JavaScript implementation of the
[Curly Message Format](https://github.com/curly-message/spec).

```json
{
  "greeting": "Hello, {{name; default:Guest;}}!",
  "inbox": "You have {{count:number;}} {{count:plural; one:message; other:messages;}}."
}
```

```
greeting  { name: 'Alice' }  ->  "Hello, Alice!"
greeting  {}                 ->  "Hello, Guest!"
inbox     { count: 1 }       ->  "You have 1 message."
inbox     { count: 1234 }    ->  "You have 1,234 messages."
```

A placeholder is written on one line: a `{{` and a `}}` with a line terminator
anywhere between them are text rather than a placeholder, and escaping the
terminator does not make them one. A placeholder that names no key — `{{}}`,
`{{ }}` — is a placeholder still, and resolves through the fallback chain.

Placeholders may carry a modifier (`:number`, `:date`, `:ago`, `:currency`, one
of the comparisons `eq`, `ne`, `lt`, `lte`, `gt`, `gte`, or one of the plural
selections `plural` and `ordinal`), a set of options, and a `default`.
Locale-dependent formatting is delegated to `Intl`; the package itself has no
runtime dependencies. A modifier that cannot produce a result — a locale the
host rejects, a custom modifier that throws — resolves the placeholder to its
`default` rather than raising, and so does a value that no conversion turns into
text. Neither is silent: containment keeps the failure out of the caller's
render path, and a report is how the caller hears about it anyway. A placeholder
naming a modifier the parser does not know resolves to its `default` and is
reported as well; it is never run as a comparison instead. A comparison or a
plural selection that declares no options has been asked to select from nothing
— the inline `default` is the fallback itself rather than something to select,
so `{{v:eq; default:D}}` declares none either. It resolves to the fallback
chain, before the locale or the value is asked anything, and reports
`missing-options`. That is a defect in how the placeholder was written, so it
reports whether or not the payload carries the key. The eight names are the
format's selections while the format's own modifier answers to them: a host that
registers its own `eq` has replaced the comparison, and whether its modifier
needs options is that modifier's business, so `{{v:eq}}` over that registration
reports nothing. A placeholder naming no key has nothing to compare, so
`{{:eq}}` is no selection and reports nothing; `{{:zz}}` still reports the
modifier nobody registered. Given no locale the formatting modifiers and the
plural selections resolve to the empty string, not to the fallback chain: a
declared default does not stand in for a locale nobody supplied. A caller that
passes none and a caller that passes the empty string resolve alike; one that
passes a locale the host then rejects has supplied one, and takes the fallback
chain like any other formatting failure. The empty string is reported as
`missing-locale`, whose origin is the payload: a locale nobody supplied is a
defect in what the caller passed rather than in the message that was written.

Given a locale, each formatting modifier and plural selection reads its value as
a particular kind of number, and a value that is not one resolves the
placeholder to its `default` and is reported as `failed-modifier`, like any
other result a modifier could not produce. Its origin is the payload too: the
value, the props and the locale a modifier is handed are the caller's, and so is
a `customModifiers` entry that raised, so none of it is a defect in the message
that was written. The kind each reads:

| Modifier | Value |
| --- | --- |
| `number` | a number |
| `date` | milliseconds since the Unix epoch, or text the host can parse as a date |
| `ago` | a signed millisecond delta relative to now, negative for the past |
| `currency` | a number, multiplied by the `ratio` property below |
| `plural` | a number |
| `ordinal` | an integer: an ordinal of a fraction names no position |

Empty text and text that is only whitespace are none of these, whatever the
host's own numeric conversion makes of them: `{{v:number}}` over `{ v: '' }`
takes the fallback chain rather than formatting a zero, and `{{v:date}}` over
the same value takes it rather than formatting the epoch.

The `Intl` object each of these modifiers asks is kept once it is built, and a
later request that spells the same locale and properties the same way reuses it.
Each `Intl` constructor keeps the 256 requests it built most recently, the
oldest making room, so `number` and `currency` share one table and `plural` and
`ordinal` another. A request is built afresh every time where a property holds
an object, where a part of it is longer than 64 code units or the whole longer
than 1024, and where the constructor is not the host's own as this package found
it on loading: a polyfill can load a locale's data after it has built for that
locale. A wrapper already in place then, printing as native code, is taken for
the host's own. A kept object shows what the host's `Intl` showed when it was
built. A date shows in the host's default time zone wherever no layer names a
`timeZone`, so a host whose zone changes while it runs — `process.env.TZ` set at
runtime, or a system zone that moves under an open browser tab — goes on showing
a kept request's times in the old zone. A layer that names a `timeZone` is
unaffected.

## Installation

```bash
npm install @curly-message/parser
```

## Usage

```js
import { createParser } from '@curly-message/parser';

const { resolve } = createParser();

resolve('Hello, {{name; default:Guest;}}!', { payload: { name: 'Alice' }, locale: 'en' });
// -> 'Hello, Alice!'
```

`createParser(options?)` returns a parser whose `resolve(message, context?)`
takes the four inputs resolution is defined over, plus the message's own id:

| Context | Meaning |
| --- | --- |
| `payload` | The values the placeholders name, or the configuration of one — see [Payload](#payload). Its `default` key is the message-wide fallback. |
| `props` | Per-call formatting options handed to the modifiers, keyed by modifier name. A payload entry layers over them. |
| `locale` | The locale the locale-dependent modifiers format for. |
| `id` | The message's identifier. No step of resolution reads it; a report names it, so that a report says which message went looking. |

A parser keeps what it read off a message's text — where its placeholders are,
and what each spells — once it has resolved that text twice, so a catalogue
resolved over and over reads each message on its first two resolutions and
not after. What it keeps depends on the text alone: every
resolution reads the payload, the props and the locale afresh, lays the props
over the defaults the parser read when it was created, and reports as the
first one did.
Each parser keeps at most 22 MiB, counted in bytes: for each message its own
copy of the text, what it has read off it so far, which grows as later
resolutions read an option another payload selects, and the message's place
in the parser's table. The count is the package's own, of what a 64-bit V8
holds at most for each piece, so it is the same on every runtime; the tests
hold it to no less than the engine holds on Node and on Bun, where they can
have it collect first. It has room for a catalogue of 10 000 typical
messages, which count about 19.0 MB and which Node holds in about 15 MB.
Past that the oldest messages make room, whether or not they were resolved
since. A text seen once is only remembered, as a number in a table of at most
128 KiB, which the 22 MiB include, until it is seen again or another text
takes its place there, which costs it one more resolution before it is kept:
a stream of messages that never come back pushes out nothing a parser keeps,
but for the rare one whose number is that of a text seen before. None longer
than 8 192 characters is kept, which is read on every call, and none holding
neither `{{` nor a backslash, which is its own text and so is never read. A
parser keeps a copy of each text, so a message cut out of a longer string
holds nothing of that string alive.

A caller that holds its messages can hold what is read off them as well.
`compile(message)` returns a compiled message, whose `resolve(context?)` returns
what `resolve` returns for the message's text and the same context, byte for
byte, reads the context and the parser's options as `resolve` does for that
text, and reports as `resolve` does for the message:

```js
const { compile } = createParser();
const greeting = compile('Hello, {{name; default:Guest;}}!');

greeting.resolve({ payload: { name: 'Alice' }, locale: 'en' });
// -> 'Hello, Alice!'
```

A compiled message reads its text on its first resolution and keeps what it
read for every later one, outside what the parser keeps and with no bound of
its own: it is the caller's to hold and to drop. `compile` reads no option and
no context, reports nothing and never throws. A message that is not text is
converted once, by `compile`, as `resolve` would convert it, and a compiled
message keeps a copy of the text, never the message: it resolves as the text
the message converted to when it was compiled, and a message cut out of a
longer string holds nothing of that string alive. A message no conversion
describes compiles to one that resolves to the empty string.

A caller that supplies no message — `undefined`, or a message no conversion
describes — has supplied nothing to resolve, and the resolution is the empty
string. Nothing stands in for it: the payload's `default` is there for the
placeholders of a message, and this message has none. Nothing behind it is read
and nothing is reported, because a message nobody wrote is not a defect. A
message that exists resolves as it is, even where it is empty, and one that is
`0`, `false` or `null` resolves as the text it converts to.

The id is not text the format resolves over and not text it falls back to. One
shaped like a placeholder is neither resolved nor echoed: nothing reads it on
the way to an output, and a report is the one place it is named.

`options` carries `customModifiers`, `modifierDefaults`, `onReport`,
`recognizeWrappers` and `onSuspectValue`. Nothing else is read, and the package
has no runtime dependencies — locale-dependent formatting is delegated to
`Intl`.

`createParser` reads those five entries of `options` once, when it is called,
and the parser it returns resolves with what it read then: a getter among them
runs then and not again, and an entry assigned, deleted or replaced afterwards
changes nothing, `recognizeWrappers` included. The modifiers `customModifiers`
holds are read then too, so a modifier added to the registry, replaced in it or
removed from it afterwards changes nothing either: a message naming one added
later reads that name as it would had nothing been registered under it — where
a built-in answers to it, that built-in answers as it did, and where nothing
else does, as one nobody registered: `unknown-modifier`, the fallback chain.
What a registered modifier does is up to it, on every call it answers. A
parser configured otherwise is a new parser. What `modifierDefaults` holds is
read then as well, into the parser's own copy: under each name a modifier
answers to — the built-in ones and each one `customModifiers` registers — the
entry and every property it holds, and, for the built-in `plural`, the digit
properties under `number` by name (see [Plural selection](#plural-selection)).
`modifierDefaults` is never enumerated, so a name no modifier answers to is
never read, and a default assigned, deleted or replaced inside it afterwards,
an entry or a property of one, changes nothing; a getter or a proxy there runs
when the parser is created, whether or not a message reads that name, and
never again. An entry of `options` that refuses to be read when the parser is
created is absent, as it would be at any other read, and is reported by every
call that parser makes, with that call's `id` and message, as
`unserializable-value` (see [Payload](#payload)); one among the defaults is
absent too, and is reported by each placeholder that reads its name, among
that placeholder's props, on every call. An `onReport` that refuses leaves the
parser reporting nowhere. The parser keeps the bag and what it read of it for
as long as it, or a message it compiled, is held, and a modifier's
`parserOptions` is the bag itself, which may hold other defaults by then.

`customModifiers` registers modifiers by name, over the built-in ones, so a
name it carries is a name a message may write, and so is a name the parser
holds a modifier under already. What it registers has to be a modifier: an
entry that cannot be called registers none, so it takes no name of its own and
does not shadow the built-in it names. Where nothing else answers to the name,
a message writing it reads it as one nobody registered — `unknown-modifier`,
the fallback chain; where a built-in answers to it, that built-in answers as it
did, so `{ eq: 'text' }` costs a caller the name it wrote and nothing further.
The types say as much, but a JavaScript caller reaches the table regardless.

`onReport` is where diagnostics go. The parser writes to no channel of its own,
so unset, or set to `null`, it reports nowhere; resolution still fails soft, it
just does so silently. `null` is for a host that states the silence rather than
omits it. It is called with a `Report` describing what the parser could not do
— `code`, the `origin` that code declares, an English `message` carrying
nothing from the payload, the `limit` reached where the report is about one,
the message's `id` where one was passed, and `text`, the source of the
trouble: the placeholder that named it, for every code a placeholder reports,
and the message as it was passed where the read that refused is of the call's
own structure — a context entry, or an entry of the option bag the parser was
created with. That one names no placeholder, and a message that is not text
carries none of itself either.
`origin` says who fixes what `code` names — `'message'` for a defect in the
message that was written, `'payload'` for one in what the caller passed, and
`'limit'` for a bound this parser set. Every code declares one, and it ranks
nothing: a report is no graver for coming from one of the three than from
another. `text` is message text throughout and never a payload value: what a
placeholder resolves to is data, and nothing reads it as text again. It is cut
to 120 UTF-16 code units of what reached it — what a string's `length` counts
— or one fewer where the last of them is the high half of a surrogate pair, so
the cut never severs a character. A cut is marked with a trailing `...` of the
parser's own, and the excerpt is escaped after that as the body of a JSON
string is — quotes, backslashes, every control character below U+0020 and every
lone surrogate — and U+2028 and U+2029 as well. That covers every line
terminator the format names; U+0085, at which some line readers end a line
too, is left as it is, for a host whose logs are read that way to escape. So a
cut excerpt arrives at 122 code units at the shortest, one carrying something
to escape arrives longer still, and no message can forge a line where a report
is written.

`recognizeWrappers` says whether a payload entry shaped like a wrapper carries
the value's own configuration. It is on where the caller says nothing, so a
payload written for this package reads as it always did. `false` turns it off,
and an entry of that shape is then a value like any other: it converts to JSON,
carries no `props` and joins no fallback chain. That is where a caller holding
untrusted data passes it — an entry the caller did not write, shaped like a
wrapper, otherwise reconfigures every modifier the placeholder reaches without
spelling any syntax at all, and nothing can tell it from an entry the caller
meant.

`onSuspectValue` is a migration aid and not a second report channel. Version 1
of the format resolved a message by repeated substitution, so a value holding
`{{` or a backslash was read back as message source; no version since reads
any of it, which is correct and is silent — the placeholder resolves to exactly
the characters the value spells. Set this and the parser says which values those
are, once for each placeholder that reads one, with a `Suspect`: `found`
listing what it holds (`'placeholder'` for `{{`, `'escape'` for a backslash,
both in that order where it holds both), the `placeholder` that read it as the
message spells it, cut and escaped the way a report's `text` is, the message's
`id` where one was passed, and `text`. Unlike a report's, that `text` **is**
payload text — cut and escaped the same way, so writing it somewhere forges no
line, but what it carries is what the payload holds. A parser created without
it, or with it `null`, looks for nothing, and a host that has finished
migrating creates its parser so: every value a placeholder reads is searched
while it is set. `createExtractor` answers the same question over a catalogue at build
time, without a payload and without a render.

Three budgets bound a resolution, and reaching one is what the three limit
codes report. The **output** budget is what the output carries: at most
**100000 UTF-16 code units** — what a string's `length` counts, so a character
outside the Basic Multilingual Plane counts twice. A placeholder whose result
would carry the output past it resolves to the empty string and reports
`output-limit`, and what that result would have spent is still there, so the
placeholder after it is resolved and carried. The **read** budget is what the
payload is read for: **100000 code units** as well, spent by every character a
placeholder takes from the payload whether or not any of it reaches the output,
so a placeholder that reads a long value and selects nothing from it has still
done the reading. It is tested before a placeholder reads, so the one that
found a budget and spent it past the bound resolves all the same and the next
one pays — resolving to the empty string and reporting `read-limit`. The
**nesting** budget is how deep a message writes placeholders inside one
another: the outermost is level 1, and one deeper than **8** levels is not
resolved at all, taking its fallback chain and reporting `nesting-limit`. It
bounds resolution rather than derivation, so which substrings are placeholders
is what it always was. The chain's last link is the inline default, whose own
placeholders are refused in turn, and the walk follows such a chain on a stack
of its own rather than the host's call stack, so however many levels it nests,
each reports once and `resolve` answers in time linear in the message. A
message's own text is the caller's and always reaches the output; what these
bound is what the payload and the nesting add to it.

A fourth bound holds the conversion that feeds them. Turning a value into JSON
follows a shared reference again every time it meets one, so a value naming the
same child twice at each of twenty-four levels holds twenty-five objects and
describes sixteen million leaves — no cycle anywhere, and nothing an output
bound measured after the fact can prevent. So the walk stops after **100000
nodes**, and the value is read as one no conversion describes: it falls through
its fallback chain and reports as `unserializable-value`. That is what a single
conversion may spend, and a resolution converts one value once however many
placeholders name it, so what a resolution spends converting is bounded by the
values it reaches rather than by the reads it makes of them. That covers the
host's own conversion as well as the JSON walk, so a class instance whose
`toString` runs host code runs it once for the resolution rather than once for
each placeholder, and one that raises is not asked a second time. It covers a
bigint as well, which runs no host code at all but converts to digits the
engine works out afresh on every read. A value built afresh on each read — by
a payload getter, or by a custom modifier — is a new value every time and is
converted every time. Whether an entry is a wrapper is asked the same way:
recognizing one enumerates the entry's own names, work that grows with the
entry, so a resolution asks one entry once however many placeholders name it,
and an entry that refuses the question is absent and is not asked again, nor
converted — though it reports at every placeholder that reads it.

The same limit bounds the text one serialization writes, since a handful of
nodes can hold strings of any length: at most **536870888 UTF-16 code units**,
which is what a string's `length` counts, or the engine's own longest string
where that is shorter, as on a 32-bit V8. A serialization that would write
more is one no conversion describes either: it falls through its fallback
chain, reports as `unserializable-value` and spends none of the read budget.
The number is the parser's own rather than the engine's, so Node, Deno and Bun
refuse the same serialization. It bounds a serialization — what a plain object
or a plain array becomes, a custom modifier's structured answer included — and
not a value's own string conversion, whose longest text stays the engine's.

The parser's text length is **268435440 UTF-16 code units**, 2^28 − 16, the
longest string V8 holds on a 32-bit machine. The number is the parser's
own, so Node, Deno and Bun hold texts to it alike on every machine, though a
64-bit V8 holds strings twice as long and Bun longer still; a serialization
may write more, up to the bound above, and what follows applies to its text
as to any other. The specification leaves what a resolution answers past
this length to the implementation (section 13), and this one answers as
follows.

- **The message's own text always renders.** A placeholder whose non-empty
  result the output limit has room for, but which would carry the output
  past that length beside the message's own text, resolves to the empty
  string and reports `output-limit` naming 268435440. Only a message whose
  own text is within 100000 characters of that length can meet it.
- **Below the message, the answer is that of a host that holds the text.**
  An option's value or a default longer than it, whether the message
  writes it as text or the walk would assemble it from results, is never
  handed over, and what it holds is still read and reported. The result
  that carries it is longer than the output limit, so the placeholder the
  message writes resolves to the empty string and reports `output-limit`,
  as on any host.
- **A custom modifier is the exception.** One that reads such an option's
  value or default gets a `RangeError` from the read; if it doesn't catch
  it, the placeholder whose modifier made the read reports
  `failed-modifier` and takes its fallback chain. Read after the
  resolution has returned, such a value is the empty string.
- **`eq`, `ne`, `lte` and `gte` compare in lower case only what has one
  within that length.** Lower case lengthens a text by one unit for each
  `İ` (U+0130) and changes no other length, so only a text of more than
  134217720 units can lack one, and one of up to 268435440 units only if
  it holds that many `İ`. `eq` lowers a value only where it is no longer
  than the longest lowered key, the only lengths it could equal. A key or a
  value whose lower case would pass 268435440 equals nothing: `eq` passes
  over such a key and `ne` selects it, even where the value is the same
  text.

An `output-limit` report whose `limit` is 268435440 is this length, not the
output limit: the output limit is 100000, and it is the one the
specification's adapter (section 14.3) names as the documented output
limit.

All four bounds belong to the call rather than to the parser, and a call is
what a host begins by calling `resolve` again while one is running — from a
custom modifier, from an `onReport` handler writing its diagnostic into a
translated string, from a payload accessor, or from a value's own `toString`.
Such a resolution spends its own output, does its own reading and keeps its
own record of what it has converted, so neither it nor the one around it can
reach a bound the other owns, each report names the message its own call was
resolving, and a value the two share is converted once for each of them.
Nothing bounds how deep that goes: a modifier resolving a message that names
it again recurses until the host's own stack runs out, which is contained like
any other failure — the placeholder takes its fallback chain and `resolve`
still answers with text.

One thing a custom modifier can do inside a call is bounded all the same. A
modifier may keep its config, or an option of it, and it or other code of the
host may read what it kept while the call is still running. The parser tells
those reads apart by the **current modifier**: the modifier whose call is the
innermost call of a modifier that has not returned, one of the format's own or
a custom one alike. A modifier stays current through whatever host code runs
beneath its call — a value's `toString` or `valueOf`, an accessor, an
`onReport` or `onSuspectValue` handler, a `resolve` it begins — until that
code calls another modifier, and is current again once that one returns.

While a modifier is current, a read of an option's `value` or of the
`defaultValue` of the placeholder it was called for is bounded by nesting
alone, whichever code beneath the call makes it and however often, as long as
no option value or default of that placeholder is being produced when it is
made; so is a placeholder taking its own fallback chain. Any other read by
host code that
produces its text produces it where the placeholder that wrote it stands
rather than where its reader does, so the nesting budget does not count it,
and a flat message whose modifiers each read what the one before kept would go
a level deeper for every placeholder it holds. Those reads are counted
instead: at most **32** of them are producing their text at once, on every
parser and through every `resolve` begun inside another. What is produced is
an option value rendering or a default, whether that is the inline default
rendering or a default the payload declares becoming text. The count is one of
depth: a read gives its place back when it returns. During a resolution an
option value or a default is produced at most once, so a read of text already
produced produces nothing: it holds no place, is never refused and answers
that text. A `resolve` begun inside another is not counted itself.

A counted read made with 32 in progress, the 33rd, is refused. So, whatever
the count and whoever reads, the current modifier reading its own placeholder
included, is a read of an option value or a default that is being produced at
that moment, asked for from inside itself: it has no text yet, and it is not
produced a second time. A refused read produces nothing and is not kept:
`value` or `defaultValue` answers the empty string, and a later read that is
not refused produces the text.

A refused read fails nothing and reports nothing. The code that made it
carries on with the empty string, whether that is a modifier, a value's
`toString`, an accessor or a handler, and what a modifier then answers is its
placeholder's result like any other answer: there is no report code for a
refused read.

## Plural selection

`plural` and `ordinal` select an option by the category the locale's plural
rules put a number in — `Intl.PluralRules`, cardinal and ordinal. The
categories are CLDR's six, `zero`, `one`, `two`, `few`, `many` and `other`, and
each locale has its own subset: in Russian 1, 21 and 101 are `one`, which is
why a comparison, which can order a count but cannot spell a remainder, could
not do this.

```js
resolve('{{n}} {{n:plural; one:файл; few:файла; many:файлов; other:файла;}}', { payload: { n: 21 }, locale: 'ru' });
// -> '21 файл'
resolve('{{n}}{{n:ordinal; one:st; two:nd; few:rd; other:th;}}', { payload: { n: 22 }, locale: 'en' });
// -> '22nd'
```

A key is a category or a number. A category is compared exactly as written, so
`One:` selects nothing. A number selects for the value it equals, compared
numerically, and it wins over a category wherever it is written, so
`{{n:plural; one:{{n}} file; other:{{n}} files; 0:No files;}}` renders
`No files` over `0` in English, where 0 is `other`. The two are not
interchangeable: `0` is the number, and `zero` is a category that in Latvian
holds 10 and 20 as well and in English holds nothing. The host is asked for a
category only where no number matched.

Where nothing is selected — the value absent, no option declared, a value the
modifier cannot take (for `ordinal`, a fraction), a request the host cannot
make, or a category the placeholder writes no option for — the placeholder takes
the fallback chain, whose inline link is `default`. `default` is no category:
over a placeholder that writes every category its locale has, it answers only
where no category is asked for, so it can say the count is not known where
`other` says it is many.

`plural` takes its category from the digits `number` would show, because the
plural rules are written over the number as it is shown: Czech says `1 soubor`
but `1,0 souboru`. It reads the digit properties composed under `number` —
`minimumIntegerDigits`, `minimumFractionDigits`, `maximumFractionDigits`,
`minimumSignificantDigits`, `maximumSignificantDigits`, `roundingIncrement`,
`roundingMode`, `roundingPriority` and `trailingZeroDisplay`, and nothing else
of `number`'s — beneath its own props, and `number`'s default of two fraction
digits widens for it as it does for `number`. A style or a notation that scales
or abbreviates what `number` shows, `percent` or `compact`, is not read. So
`{{n:number}} {{n:plural; one:soubor; few:soubory; many:souboru; other:souborů;}}`
over `1.999` renders `2 soubory`, the category of the `2` that is shown. A count
in a localized message is best shown with `{{n:number}}` for that reason.
`ordinal` takes integers, which show no fraction, and reads its own props
alone; a fraction fails and takes the chain. The rule type is what each
modifier is, so a `type` a layer names changes neither.

## Payload

Everything the format carries is text. A payload value reaches a modifier, and
the output, as text whatever type it was written at: a plain object and a plain
array become JSON, and every other value becomes what the host makes of it, so
a `Date`, a `RegExp` or a class instance reads as its own `toString` writes it.

```
{ v: 1234.5 }      ->  1234.5
{ v: [1, 2] }      ->  [1,2]
{ v: { a: 1 } }    ->  {"a":1}
{ v: /re/g }       ->  /re/g
```

**Plain** is the value's own prototype, and the running realm's: an object
whose prototype is `Object.prototype` or null, and an array whose prototype is
`Array.prototype`. A value of a type an application declared or derived, and
one built in another realm, carries a prototype of its own and keeps whatever
text it describes itself as — so a `class Tags extends Array` holding `a` and
`b` reaches the output as `a,b` rather than as `["a","b"]`. A caller that wants
the serialization passes a plain array; copying the entries into one is
enough.

That conversion costs a `Date` its sub-second precision, because `String(date)`
writes seconds: `{{v:date}}` over `new Date('2024-03-05T10:00:00.123Z')`
renders the same instant with its milliseconds zeroed. The text is not numeric
either, so `{{v:number}}`, `{{v:currency}}`, `{{v:ago}}`, `{{v:lt}}` and
`{{v:gt}}` over a `Date` resolve to the fallback chain — the three formatting
ones given a locale, because with none they resolve to the empty string
whatever the value is. Pass a timestamp or an ISO string where a placeholder
needs either.

A payload entry may carry the value's own configuration — a wrapper — instead
of the value itself:

```js
resolve('You have {{count:number}} points.', {
  payload: {
    count: { value: 1234.56, props: { number: { maximumFractionDigits: 1 } } },
  },
  locale: 'en',
});
// -> 'You have 1,234.6 points.'
```

An entry is a wrapper when it is a plain object that owns at least one key and
every key it owns is `value`, `default` or `props`. An entry owning anything
else is a value, wrapper-shaped or not: `{ value: 1, unit: 'kg' }` and `{}` are
data and become JSON. Unwrapping happens once, so a wrapper's `value` is never
read as a wrapper of its own, and a wrapper carrying no `value` falls back like
a key the payload does not carry. The payload's own `default` is always a
value, and so is every entry where the parser's `recognizeWrappers` is off.

A placeholder resolves to its value wherever the payload carries one, and
otherwise to the first of these that yields text:

1. the wrapper's `default`
2. the payload's `default`
3. the `default` the placeholder declares
4. the empty string

A value no conversion describes — a structure that references itself, a getter
that raises — is read as missing and falls through this chain, and so does any
link in it. Anything the chain reads and could not convert is reported as
`unserializable-value`; a link nothing reaches is never read, so it is never
reported either.

Every entry the parser reads is read as an own **enumerable** property: a
payload key, a wrapper's, a `props` layer's, an entry of the modifier registry,
and the call's own `payload`, `props`, `locale` and `id`. That is the rule the
value conversion has always followed, so a property `Object.defineProperty`
left hidden is not one the format carries anywhere — after
`Object.defineProperty(payload, 'v', { value: 'V' })`, `{{v}}` resolves to its
fallback chain, and a hidden `onReport` reports nowhere. A prototype somebody
else wrote to supplies nothing at any of those reads either.

A read that raises is an absence and a report wherever it sits, not only at a
value. A `props` entry that refuses to be read leaves the layer beneath it
standing and reports `unserializable-value` at the placeholder that needed it,
once however many of that placeholder's props refuse;
the context's own entries are read once for the call, and `customModifiers`,
its entries included, once for the parser, and each reports once for every
call, however many of the registry's entries refuse, while what refuses under
`modifierDefaults` is read once for the parser and reported by each
placeholder that reads its name, as one of its props. A
report about one names the text that went looking rather than a placeholder,
and an `id` that is itself the entry that raised leaves the report naming no
id.

A modifier's answer becomes text by that same conversion, so an answer no
conversion describes is read as missing and reported the same way, and the
placeholder takes the chain. An answer that is nothing at all is an absent
answer rather than one that could not be described: it takes the chain too, and
says nothing.

A modifier reaches the chain by reading its own `defaultValue`, which resolves
at the moment of that read — running whatever host code the chain carries and
reporting a link it cannot describe. A generic copy of a modifier's config is
such a read, so a rest destructure, a spread or `JSON.stringify` walks a chain
that a modifier taking the keys it needs by name leaves alone.

That read, and the read of an option's `value`, belong to the resolution that
called the modifier. A modifier that keeps its config and reads it once
`resolve` has returned gets the text a read during the call produced, or the
empty string: nothing more is resolved, reported or run.

Formatting options are keyed by modifier name, and their layers compose per
property: the parser's `modifierDefaults`, then the `props` the call passes,
then the wrapper's own `props`. Each layer overrides only the properties it
names, so a layer cannot reset an earlier one: a property set to `undefined`
names nothing, where one set to the host's null is named and null — a value,
like zero — is what the modifier is handed. Only what a layer owns composes, and
only under the name the placeholder wrote: what a layer holds under other names
is not read for it, save the digit properties of `number`, which the format's
own `plural` reads beneath its own (see [Plural selection](#plural-selection)).
The object a modifier is handed owns every entry it is configured with and
carries no prototype, so a prototype somebody else wrote to configures nothing.

```
modifierDefaults  { number: { maximumFractionDigits: 4, useGrouping: false } }
call props        { number: { useGrouping: true } }
wrapper props     { number: { maximumFractionDigits: 1 } }
effective         { maximumFractionDigits: 1, useGrouping: true }  ->  1,234.6
```

A modifier is handed that composition under its own name and nothing else — the
`effective` line is what `number` reads — so what one modifier is configured
with never reaches the next, save `number`'s digits, which reach the format's
own `plural`, and a modifier nobody configured is handed an empty object rather
than nothing. A modifier a host registers reads its properties the same way,
`modifierDefaults` included, and the object it holds is a copy made for that
call: writing into it reaches neither the next placeholder, nor the parser's
defaults, nor the caller.

`number` formats at most two fraction digits when no layer names a maximum.
That two is a default rather than a cap: a layer naming a
`minimumFractionDigits` above it widens the default to reach it, the way
`Intl.NumberFormat` widens its own.

`currency` formats in the currency style whatever a layer names as the style:
that style is the modifier rather than one of the options it layers. It
multiplies its value by a `ratio` property first, defaulting to 1, so a payload
carrying minor units renders as major ones.

`ago` takes the unit to count in from a `format` property holding a unit name,
in the singular or the plural: `second`, `minute`, `hour`, `day`, `week`,
`month` and `year` are the rungs of the ladder it climbs. Its `auto`, which is
what a layer naming none leaves in place, selects the unit from the magnitude
of the delta instead. A `format` naming anything else — a unit `Intl` knows and
this ladder does not climb, a rung spelled in another case — is a property the
modifier cannot process: the placeholder takes its fallback chain and reports
`failed-modifier`.

`ratio` and `format` are the format's own properties rather than `Intl`'s, and
both are read from the layers like every other property — a message cannot
write either as an option.

```
{ v: 2 }           { currency: { currency: 'USD', ratio: 100 } }  ->  $200.00
{ v: -172800000 }  { ago: {} }                                    ->  2 days ago
{ v: -172800000 }  { ago: { format: 'hour' } }                    ->  48 hours ago
```

## Nesting

An option value may hold a placeholder, and that is the one position where one
placeholder holds another.

```
{{count:gt; 0:{{count:number;}} items; default:no items;}}
```

```
{ count: 5 }     ->  "5 items"
{ count: 1234 }  ->  "1,234 items"
{ count: 0 }     ->  "no items"
```

The inner placeholder is part of the message, found by the same scan and
resolved like any other — but only where the option holding it is the one
selected. Over `{ count: 0 }` the comparison selects nothing, the default is
read instead, and the inner placeholder is never resolved: no payload entry is
read for it, no modifier runs, and no report it would have made is made. The
`;` in `{{count:number;}}` is the inner placeholder's own separator and ends no
segment of the outer one.

A key, an option key and a modifier name hold no placeholder, so a `{{` in one
of those opens nothing: the construct around it does not derive at all, and the
scan resumes one brace along — where the inner spelling may well derive a
placeholder of its own. `{{a{{b}}c}}` is therefore the text `{{a`, the
placeholder `{{b}}`, and the text `c}}`.

What a placeholder resolves to is nested in nothing. A value, a props value, a
`default` and a modifier's answer are data: one holding the nine characters
`{{count}}` renders those nine characters, one holding `;` ends no segment, one
holding `}}` closes nothing. So no payload can reach a branch the message did
not select for it, or write a construct the message did not spell.

```
{{state:eq; draft:{{note}}; live:Published; default:?;}}
```

Over `{ state: 'live', note: 'X; live:Leaked' }` this renders `Published`, and
`note` is never read.

How deeply a message nests is a fact about the message alone; how deeply this
parser resolves is what the nesting budget above bounds.

## Escaping

The syntax reserves a colon, a semicolon, either brace, a backslash and
whitespace. A backslash takes the structural meaning away from the character
that follows it, and the rule is the same everywhere in a message — inside a
placeholder and in the text around it alike.

Whitespace means the twenty-five code points the specification enumerates, not
whatever the host calls whitespace: a host's own class is defined over a
Unicode category that has changed membership before.

```
Braces are written \{\{ like this \}\}      ->  "Braces are written {{ like this }}"
Hello, {{first\ name; default:Guest}}!      ->  names the payload key "first name"
{{count; 1:one\ ; default:none}}            ->  keeps the trailing space
C:\\temp                                    ->  "C:\temp"
```

The rule reaches the braces themselves: a brace a backslash consumed is text,
so it cannot be half of a delimiter. That is what lets a key end in a closing
brace; one that starts no pair needs no escape.

```
\{{v}}      ->  "{{v}}"      text, whatever the payload carries
\\{{v}}     ->  a backslash, then the placeholder {{v}}
{{v\}}      ->  "{{v}}"      no closing pair, so the whole run is text
{{v\}}}     ->  names the payload key "v}"
{{v\\}}     ->  names the payload key "v\"
{{a}b}}     ->  names the payload key "a}b"
```

Before anything the syntax does not reserve, a backslash is text itself, so a
regular expression or a Windows path survives as typed: `\d+` resolves to
`\d+`, and `C:\Users\name` to `C:\Users\name`.

None of this reaches a payload value. A message is syntax and a value is data,
so escape removal runs over the text the message was written in and over
nothing else: a value arrives as it was passed, a backslash it carries is a
backslash, and a caller writing one into the payload writes it once —
`\\server\share` resolves to `\\server\share`.

That is what lets a serialization reach the output parsable as the format it
was made in. The two characters JSON writes for a backslash are the JSON that
was asked for, and nothing takes one of them away.

```
{ v: { a: 'C:\U' } }    serializes to  {"a":"C:\\U"}  and renders  {"a":"C:\\U"}
```

## Extracting parameters

What a message expects of its payload is fixed when the message is written, so
it can be read off the catalogue instead of discovered at render time.
`createExtractor` is that reader. It is a named export beside `createParser`,
over the same scanner, so the two can never disagree about what the syntax is;
a message scanner is of no use while rendering, and the package declares
`sideEffects: false` so a bundle that never reaches it drops it.

```js
import { createExtractor } from '@curly-message/parser';

const extract = createExtractor();

extract('You have {{count:number;}} {{count; 1:message; default:messages;}}.');
// -> [{ name: 'count', kind: 'number', values: ['1'], optional: true }]
```

Each parameter is reported once, in the order the message first names it, and
says what every placeholder naming it says together.

| Field | Meaning |
| --- | --- |
| `name` | The payload key, already unescaped. A key is arbitrary text rather than an identifier, so whatever writes it down quotes it. |
| `kind` | What the parameter accepts, or several kinds where the message reads it in several ways and any of them is valid. |
| `values` | The values the message names explicitly. Absent where it names none. |
| `optional` | Whether the message states a fallback for the parameter. |

`kind` is what the modifier narrows the value to. Every value arrives as text,
so a modifier that reads it as text narrows nothing and the parameter accepts
`unknown` — the top of the lattice rather than a kind of its own.

| Modifier | `kind` |
| --- | --- |
| none, `eq`, `ne` | `'unknown'` |
| `lt`, `gt` | `'number'` |
| `lte`, `gte` | `['number', 'string']` — the equality leg selects on text before the numeric one is reached |
| `number`, `currency` | `'number'` |
| `ago` | `'number'` — a signed millisecond delta relative to now, not a point in time |
| `date` | `['date', 'string']` — milliseconds since the epoch, and failing that text the host reads as a date |
| `plural`, `ordinal` | `'number'` — `ordinal`'s an integer, which the kinds have no word for |

A parameter several placeholders name accepts what all of them say together,
and `unknown` is the top of that lattice rather than a member of it: it is what
a parameter accepts while nothing has narrowed it, and it drops out the moment
something does. So `{{count}}` alone reports `unknown`, and the example above —
where a second placeholder formats the same key with `number` — reports
`'number'` rather than `['unknown', 'number']`.

`values` lists the option keys of an `eq` selection, which is the one comparison
whose keys are values of the parameter: `ne`'s are what the value must differ
from, and an inequality's are thresholds it is ordered against. It lists a
plural selection's keys that are numbers too — of `ordinal`'s, the integers —
because each selects for the value it equals; its categories are forms of the
language rather than values, and are not listed. It is a hint and never a closed
set — a value none of them matches resolves through the fallback chain, or in a
plural selection by its category, rather than failing.

`optional` reports what the message says rather than what resolution tolerates.
Every placeholder renders without its value, an absent one taking the fallback
chain, so a placeholder declaring an inline `default` is the message saying the
value may be missing, and one declaring none is the message saying it is
expected.

An extractor is built from the same options the parser beside it is built from:
a host's own modifier registered under a name this format defines changes what
a message naming it says about its value, and a message naming a replaced
modifier narrows nothing. `modifierDefaults`, `onReport`, `recognizeWrappers`
and `onSuspectValue` reach nothing — extraction formats nothing, reports
nothing and reads no payload.

Only the text of a message is scanned. A message that is not text names no
parameters rather than raising, a catalogue leaf being arbitrary data, and a
placeholder a payload value carries is not one the message names — a value is
data and is never read as syntax. A placeholder the message writes inside
another is named beside the one holding it, in the order the message writes
them.

V8, the engine of Node and Deno, holds at most 2^24 (16 777 216) entries in a
`Map` or a `Set`. A message naming more distinct parameters than that, or more
distinct values of one parameter, makes the extractor throw a `RangeError`.
Such a message is over 50 million characters long.

## Extracting selections

`createExtractor` says what a parameter accepts; `createSelectorExtractor`
says how the message branches on it. It is for a tool that checks a catalogue
where it is built: a Czech `plural` with no `few`, or a selection with no
branch for a value the program passes.

```js
import { createSelectorExtractor } from '@curly-message/parser';

const extract = createSelectorExtractor();

extract('{{n:plural; one:{{g; f:her; m:his;}} file; other:files;}}');
// -> [
//   { param: 'n', kind: 'plural', branches: ['one', 'other'] },
//   { param: 'g', kind: 'select', branches: ['f', 'm'], when: [{ param: 'n', branch: 'one' }] },
// ]
```

Each selection is an entry of its own, in the order the message writes them,
an enclosing one before those it holds.

| Field | Meaning |
| --- | --- |
| `param` | The payload key the placeholder selects by, already unescaped. |
| `kind` | `'plural'`, `'ordinal'`, or `'select'` for `eq`, named or implied by options with no modifier. |
| `branches` | Every option key the placeholder writes, already unescaped, in source order and each once. A key that can never select, such as `One` in a plural, is among them; `default` is a link of the fallback chain and is not. |
| `when` | The selections this one stands under, the outermost first, each with the branch it stands in. Absent where it stands under none. |

A selection is left out only where no payload and no locale can make the
parser perform it: one that names no key, one nested deeper than the parser
resolves, and one inside an option nothing reads, such as the second of the
keys `1` and `1.0` of a `plural`, or any option of `number`. `ne`, `lt`,
`lte`, `gt` and `gte` are not listed, since their keys are exclusions and
thresholds, but the selections their options hold are. What those options, an
inline `default` or an option of a host's modifier hold carries no entry in
`when` for the placeholder around it.

An extractor is built from the options the parser beside it is built from. A
name `customModifiers` registers is the host's modifier, so its placeholders
are not listed, and the selections in all their options are. No other option
reaches anything, no modifier is called, and a message that is not text makes
no selections. `extract.kinds` lists every kind the format has.

As with `createExtractor`, V8's limit of 2^24 entries in a `Set` holds here: a
placeholder with more distinct option keys than that makes the extractor throw
a `RangeError`.

## Describing a message

An editor needs to know where the parts of a message are, not what it resolves
to. `cst` answers that: it describes the message as it is written, over the
same scanner resolution uses, so what an editor colors and what the parser
finds cannot disagree. Like the two extractors, it is a named export that
resolution never calls. The tree it answers with is the one
[`CST.md`](https://github.com/curly-message/spec/blob/main/CST.md) specifies,
a companion to the specification; an implementation conforms to the format
without offering one at all.

```js
import { cst } from '@curly-message/parser';

cst('Hi {{name; default:you;}}');
// {
//   type: 'message', start: 0, end: 25,
//   nodes: [
//     { type: 'text', start: 0, end: 3 },
//     { type: 'placeholder', start: 3, end: 25, nodes: [
//       { type: 'open', start: 3, end: 5 },
//       { type: 'key', start: 5, end: 9, name: 'name', nodes: [ ... ] },
//       { type: 'separator', start: 9, end: 10 },
//       { type: 'space', start: 10, end: 11 },
//       { type: 'option-key', start: 11, end: 18, name: 'default', nodes: [ ... ] },
//       { type: 'separator', start: 18, end: 19 },
//       { type: 'option-value', start: 19, end: 22, nodes: [ ... ] },
//       { type: 'separator', start: 22, end: 23 },
//       { type: 'option-key', start: 23, end: 23, name: '', nodes: [] },
//       { type: 'close', start: 23, end: 25 },
//     ] },
//   ],
// }
```

It is a **concrete** tree. Every node carries `start` and `end` as a half-open
range of **UTF-16 code units** — what a string's `length` counts, which is the
unit section 4 of `CST.md` asks an implementation to name. Every character of
the message lies in exactly one leaf, the leaves come in the order they are
written, and concatenating them spells the message back. A highlighter can
therefore walk the leaves and emit a span per node without tracking a position
of its own.

There is no abstract tree to ask for instead, and that is the format rather
than an omission. What a tree can carry is the text, which is what sections 6,
7 and 8 define — section 8 included, because which characters are padding is a
fact about the spelling. The nesting section 12 gives a message is spelling
too, so the concrete tree carries it: a placeholder written in an option value
is a child of that value. Nothing from section 9 on appears here: which
placeholders bind, what an option selects and what the message renders are not
properties of what was typed, and an option no payload ever selects is text a
tree describes all the same.

| Node | Where | Carries |
| --- | --- | --- |
| `message` | the root | `nodes`: text, escape sequences and placeholders |
| `text` | anywhere | characters with no structural meaning where they stand |
| `escape` | anywhere | a backslash and the character it consumes, and `cancels` |
| `placeholder` | the root | `nodes`: the parts below, in the order they are written |
| `open`, `close` | a placeholder | the `{{` and `}}` that delimit it |
| `separator` | a placeholder | a `:` or `;` that divides |
| `space` | a placeholder | blank padding a name is read without |
| `key`, `modifier`, `option-key` | a placeholder | `name`, and `nodes`: how the message spells it |
| `option-value` | a placeholder | `nodes`: text, escape sequences and the placeholders it holds |

`name` is the range unescaped and `nodes` is how the message spells it, so
`{{my\;key}}` names the key `my;key` and the escape sequence that let it be
written is a node of its own. A key, a modifier name and an option key answer
to that name: the format matches them against a payload entry, a registered
modifier or the value. An option value answers to nobody and carries no `name`:
it is message text like the text around the placeholder, so what it states is
its children — among them any placeholder it holds.

`cancels` distinguishes the two readings of an escape sequence. A backslash
before `:`, `;`, `{`, `}`, `\` or whitespace cancels a structural meaning, and
removing the sequence leaves the character alone; before anything else the
backslash denotes itself and both characters stand, so `\;` reports `true` and
`\d` reports `false`. An editor that colors them alike is lying about one of
them.

Two things surprise, and both are the grammar showing through. A `{{ … }}`
construct that encloses another outside an option value is not a placeholder —
the inner one is, the text around it is text, and that is exactly how
resolution reads it, because the scan that failed on the outer construct
resumes one brace along. And the `;` an idiomatic placeholder ends with opens a
segment like any other, so that segment is there, empty, with a width of
nothing.

`cst` reads no options. A name is a name whether or not a modifier answers to
it, so nothing a host registers changes the text; a caller that wants to know
whether a modifier is one this package defines compares the `name` itself. A
message that is not text has no characters to describe and comes back with no
parts rather than raising.

## Status

**Stable.** This package implements **`curly-message-3`**, version 3 of the
[Curly Message Format](https://github.com/curly-message/spec), which the
specification states is stable: within that version, what a message resolves to
does not change.

Nothing here references a host framework: `resolve` and `compile` take the
format's own inputs, and an adapter that presents this parser to a host library belongs in
that host's own repository.

This implementation satisfies every conformance level the specification defines:
**Core**, **Intl** and **Extensions**. Section 2 asks an implementation to say
so, because a level it does not satisfy changes what a message resolves to
rather than merely what it can do — without Intl, `number`, `date`, `ago`,
`currency`, `plural` and `ordinal` are modifier names nobody registered.

The specification is normative — where this implementation and the
specification disagree, this implementation is wrong. The specification's
conformance set (`@curly-message/conformance`) holds it to that: the adapter of
section 14.3 lives in `tests/conformance/adapter.ts`, and `npm test` runs
every case the set ships against it, at every level and over the tree of
`CST.md` as well.

## Development

```bash
npm install
npm test          # builds, typechecks, lints, then runs vitest on the source and on the build
npm run test:bun  # builds, then runs the same suite on Bun
npm run test:deno # builds, then runs the same suite on Deno
npm run lint:fix  # applies what the lint step only reports
npm run bench     # builds, then measures what the build costs
npm run bench -- --compare ../other/js  # the same, beside another checkout's build
```

Requires Node.js 22 or newer; the runtime scripts need Bun or Deno 2 as well.

## License

[MIT](./LICENSE)
