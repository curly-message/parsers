# Changelog

### 1.2.0 (Unreleased)

- `Parser.Selectors` lists the selections a message makes, for a build-time
  tool that holds a catalogue to the categories a locale needs or to the
  values a program passes. Each `plural`, `ordinal` and `eq`, named or
  implied, is a `Selector`: the param it selects by, its kind, the option
  keys it writes and the branches it stands in. A selection past `MaxNesting`
  or in an option nothing reads is left out, and so is one whose name
  `Options.CustomModifiers` registers. It calls
  no modifier and needs no locale and no `Options.Intl`. What a message
  resolves to and what it reports do not change.

## 1.1.0

- A `Parser` keeps records of the messages it resolves often within
  6.75 MiB, up from 1 MiB: room for the 10 000 typical messages of the
  family's set, which take about 5.6 MiB, where 1 MiB held about 2 000 of
  them. Its table of records grows once a quarter full rather than half,
  and a text is looked for in 32 slots rather than 16, so that the table
  does not grow past what its records need where a seed crowds its slots. A
  catalogue of 10 000 messages resolved in turn resolves each about 40 %
  faster, with one allocation fewer. What a message resolves to and what it
  reports do not change.

## 1.0.2

- A host modifier is handed nil `Input.Props`, and `date` asks
  `Intl.DateTimeFormat` with a nil map of options, wherever no layer holds a
  property under the modifier's name, as the docs of `Input.Props` and of
  `Intl` say. Each was handed an empty map where the defaults held there an
  empty layer, a layer whose properties are all `Undefined`, or a nil map,
  and where the caller's props or a wrapper held any of those or a value
  that is no layer, such as a number, a string or a map keyed otherwise.
  What a message resolves to does not change.
- A resolution keeps its scanner in the state it already allocates rather
  than beside it, so each one that reads a placeholder allocates once less.
  What a message resolves to does not change.
- A number a payload holds is written as text into a buffer the resolution
  does not allocate, and a whole number of at most 2^53 in magnitude as the
  integer it is, without the search for its shortest digits, so a number
  between words allocates once less, and a plural selection among three
  forms twice less. The text is the same, byte for byte.
- A resolution that hands host code no means to reach it, no `Input` and no
  `Resolver`, gives the state of its walk to the next resolution rather than
  to the collector, so each one allocates once less. One that hands host
  code a means keeps its state to itself, as before. What a message
  resolves to does not change.
- A selection the format defines renders the one option it selects without a
  record of every option's text, where no host code holds a means to reach
  the resolution, so a selection that matches allocates twice less. Where
  host code holds one, an option is still rendered once whoever reads it.
  What a message resolves to does not change.
- A placeholder whose modifier the format defines keeps its state on the
  walk's stack rather than the heap, where no host code holds a means to
  reach the resolution, so each one allocates once less. A placeholder whose
  modifier the host defines, and one asked after host code was handed a
  means, keep theirs on the heap. What a message resolves to does not
  change.
- A message's text is gathered on the stack as its placeholders resolve,
  128 bytes at each level of nesting, and moves to the heap only past them,
  so a message with a placeholder allocates its text once. Each level of
  nesting stands up to about 240 bytes more on the goroutine's stack with
  this and the changes beside it, so the lineage `MaxReentry` bounds takes
  about 14.6 MB of it on a 64-bit platform where it took 13.0 MB, in the
  costliest shape measured, as the README's Limits now say. What a message
  resolves to does not change.
- The default of two fraction digits that `number` and `plural` hand the
  `Intl` facility is boxed once for the process rather than in each
  resolution's composition of their properties, so each such composition
  allocates once less. What a message resolves to does not change.
- A number read from the payload as a `float64` is kept beside its text for
  the modifiers that compare or format it, rather than read back from that
  text: its text is the shortest that reads back as it, so they compare and
  format what they did, and `-0`, whose text is `0`, is kept as `0`. What a
  message resolves to does not change.
- A `Parser` composes what `Options.ModifierDefaults` holds for each
  modifier of the Intl level, with what the modifier pins, once, and hands
  that one map to every request where `Context.Props` holds no entry under
  the modifier's name, nor for `plural` under `number`, and the wrapper no
  layer there that holds a property, rather than composing it in each
  resolution, so a number formatted with no layer, a plural selection among
  three forms, and a date formatted with the parser's defaults each allocate
  three times less. It keeps one such map for each of the six modifiers, of
  the defaults it was configured with alone, and never writes to one it has
  handed out. With such an entry or layer, and for a modifier the host
  defines, the properties are composed in each resolution as before, and so
  they are for a wrapper's empty layer only where neither the defaults nor
  what the modifier pins hold anything. What a message resolves to does not
  change.
- A placeholder of the Intl level with no wrapper, in a resolution where
  `Context.Props` is nil or empty, is handed the map the parser keeps of its
  defaults without its layers being read again once the parser keeps it. It
  allocates as before and is handed the same map; what a message resolves
  to does not change.
- A supplier may now be handed the same options map by requests of several
  resolutions, on several goroutines, so one that writes to it, which the
  `Intl` docs have always forbidden, changes what other resolutions ask.
- A whole number of at most 2^53 in magnitude that a payload holds as a
  `float64` is written by `strconv` straight into the text it returns,
  without a buffer copied after it, and one from 0 to 99 without
  allocating, so a whole number below 100 between words allocates once
  less. The text is the same, byte for byte.
- With the changes above, where the parser has not kept the message,
  `Hello, {{name}}!` allocates 3 times where 1.0.1 allocated 7, a select
  between words 4 times where it allocated 11, a plural selection among
  three forms 6 times where it allocated 19, a number formatted with no
  layer 5 times where it allocated 14, and a whole number below 100 between
  words 3 times where it allocated 9; where it has, a selection among 20
  options allocates twice where it allocated 8, a number between words twice
  where it allocated 7, a date formatted with the parser's defaults 3 times
  where it allocated 13, and five messages of a catalogue 21 times where
  they allocated 77.

## 1.0.1

- A `Parser` keeps a record of messages it resolves often, what their scan
  settled and what each placeholder declares, and a later resolution of the
  same text reads it instead of scanning again: at most 1 MiB for a
  `Parser` and 4 KiB for one message, which a message of about 30
  placeholders, or about 20 with options, passes, though texts that pass it
  spend that megabyte too, slowly, a few dozen bytes for each one marked,
  until the `Parser` keeps nothing more; and nothing kept is let go.
  What a message resolves to and what it reports do not change.
- Text that cannot start a number, an option key such as `one` or `other`
  among them, is refused before Go's float parser is asked, which allocated
  an error for each: a plural of three categories allocates 19 times where
  it allocated 25. What a message resolves to does not change.
- The suite runs the conformance set 4.3.0, which pins that a number is a
  double (SPEC.md section 4) in the numeric comparisons, the number key of
  `plural` and the number a formatting modifier is handed. What a message
  resolves to does not change.

## 1.0.0

- The first release: `curly.CST`, the concrete syntax tree of a message, and
  its interchange encoding through `Node.AppendJSON`.
- `curly.New` and `Parser.Resolve`, resolution at the Core level: the
  fallback chain, value wrappers, the comparison modifiers, the limits of
  section 13 and the reports of section 14.3 through `Options.OnReport`.
- The Extensions level: `Options.CustomModifiers` registers a host's own
  modifiers, which receive an `Input` with the value, the options and the
  fallback chain rendered on demand until `Resolve` returns, the composed
  properties of `Options.ModifierDefaults`, `Context.Props` and a wrapper's
  `props`, and `Context.Locale`. The properties are one read-only map: the
  layers every placeholder shares are composed once in a resolution, a
  wrapper's layer once for each run of placeholders whose wrappers hold it,
  and the map is shared by the placeholders its composition serves.
  Resolutions are counted along a lineage: `Parser.Resolve` begins one and
  is never refused, and the parser hands each piece of host code it calls a
  `Resolver` that continues it, a modifier through `Input.Resolver`, a
  value implementing `Texter` through `CurlyText`, and the
  `Options.OnReport` handler, a `func(Report, Resolver)`;
  `Resolver.With` resolves with another parser on the same lineage. A
  resolution one past `MaxReentry` is refused with `ErrReentryLimit`. A
  read of an option or default kept from another call counts as a
  resolution in progress while it renders, and one past `MaxReentry` is
  refused: it renders nothing, answers the empty string and fails nothing.
  A read never waits: one of an option or default being rendered is refused
  at once in the same way, and one that meets a value being converted is
  refused where it meets it, the empty string being that option's or
  default's one production.
- The Intl level, delegated to the host's facility through `Options.Intl`:
  `number`, `currency`, `date`, `ago`, `plural` and `ordinal`, with every
  rule of the format decided in the parser and only the text and the plural
  category asked of the supplier. A supplier implementing `IntlResolving` is
  handed the `Resolver` of the resolution asking it.
- A report's origin is read off the report: `Code.Origin` is no longer
  exported, as it was in `v1.0.0-next.0`, and a host reads `Report.Origin`.
