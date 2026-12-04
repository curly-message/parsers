## Benchmark of curly-message-parser

Node v24.22.3, linux x64. A time is per run: the median of 20 samples, and the range of the samples without their fastest and slowest quarter.

| Row | Kind | 1.0.2 | |
|---|---|--:|---|
| curly-message-parser.crate | size | 115,144 B |  |
| hello: a program resolving one message, stripped | size | 550,400 B |  |
| hello-intl: a program resolving through every Intl modifier, stripped | size | 7,653,576 B |  |
| hello-intl, gzipped | size | 2,408,367 B |  |
| crates: the parser's dependency tree | count | 1 |  |
| crates: the parser's dependency tree with intl | count | 64 |  |
| allocations: resolving five catalogue messages | count | 42 |  |
| allocations: resolving five catalogue messages a parser keeps | count | 31 |  |
| allocations: resolving nested 10 000 levels | count | 35 |  |
| allocations: resolving four numbers written as text | count | 7 |  |
| allocations: resolving a message with no placeholder | count | 1 |  |
| allocations: cst of five catalogue messages | count | 62 |  |
| allocations: a payload of 100 owned strings | count | 202 |  |
| allocations: 100 placeholders a modifier answers with an owned string | count | 211 |  |
| Display calls: one value read by 1 000 placeholders | count | 1 |  |
| Display calls: one prop read by 100 placeholders | count | 1 |  |
| stack bytes: per level of a modifier reading an option | count | 1,488 |  |
| stack bytes: per resolution an option of an Intl request starts | count | 4,736 |  |
| stack bytes: per resolution a modifier starts | count | 2,256 |  |
| resolve: five catalogue messages, 1 000 times | time | 3.52 ms (3.5 ms–3.58 ms) |  |
| resolve: four numbers written as text, 10 000 times | time | 4.71 ms (4.69 ms–4.73 ms) |  |
| resolve: a message with no placeholder, 100 000 times | time | 3.82 ms (3.79 ms–3.89 ms) |  |
| resolve: a bare placeholder, 100 000 times | time | 9.9 ms (9.78 ms–9.96 ms) |  |
| resolve: a bare placeholder, each text new to the parser, 100 000 times | time | 13.9 ms (13.8 ms–14 ms) |  |
| resolve: five catalogue messages, each text new to the parser, 1 000 times | time | 4.74 ms (4.73 ms–4.77 ms) |  |
| resolve: a selection among three options, 100 000 times | time | 17.9 ms (17.9 ms–18 ms) |  |
| resolve: a selection among three options, each text new to the parser, 100 000 times | time | 34.6 ms (34.4 ms–34.6 ms) |  |
| resolve: 10 placeholders, 10 000 times | time | 6.59 ms (6.58 ms–6.61 ms) |  |
| resolve: a bare placeholder 10 000 times on each of four threads sharing a parser, 10 times | time | 18.9 ms (18.8 ms–19 ms) |  |
| resolve: a selection 10 000 times on each of four threads sharing a parser, 10 times | time | 36.1 ms (36 ms–37.6 ms) |  |
| resolve: a number through Intl, digits from props, 10 000 times | time | 9.22 ms (9.16 ms–9.25 ms) |  |
| resolve: a number through Intl with modifier defaults, 10 000 times | time | 6.3 ms (6.23 ms–6.34 ms) |  |
| resolve: a plural with modifier defaults, 10 000 times | time | 4.6 ms (4.59 ms–4.61 ms) |  |
| resolve: a currency with modifier defaults, 1 000 times | time | 772 µs (763 µs–789 µs) |  |
| resolve: one date format read by three placeholders, 10 000 times | time | 23.5 ms (23.5 ms–23.7 ms) |  |
| resolve: eq over five options, 100 000 times | time | 18.6 ms (18.6 ms–18.7 ms) |  |
| resolve: a plural without props, 10 000 times | time | 4.68 ms (4.65 ms–4.69 ms) |  |
| resolve: a date without props, 10 000 times | time | 5.78 ms (5.77 ms–5.79 ms) |  |
| resolve: a date showing its zone, 1 000 times | time | 1.62 ms (1.61 ms–1.64 ms) |  |
| resolve: a currency, 1 000 times | time | 1.08 ms (1.07 ms–1.08 ms) |  |
| resolve: a percent, 1 000 times | time | 927 µs (916 µs–935 µs) |  |
| resolve: a relative time, 1 000 times | time | 541 µs (536 µs–546 µs) |  |
| resolve: 5 000 placeholders, 10 times | time | 3.3 ms (3.28 ms–3.34 ms) |  |
| resolve: nested 10 000 levels, 10 times | time | 3.03 ms (3.02 ms–3.05 ms) |  |
| resolve: a placeholder of 10 000 blanks, 100 times | time | 2.5 ms (2.49 ms–2.51 ms) |  |
| resolve: a key with 10 000 blanks inside, 100 times | time | 1.86 ms (1.86 ms–1.87 ms) |  |
| resolve: 1 000 placeholders that never close, 10 times | time | 246 µs (241 µs–248 µs) |  |
| resolve: 5 000 options, 10 times | time | 1 ms (991 µs–1.02 ms) |  |
| resolve: an option key of 50 000 characters, 100 times | time | 10.6 ms (10.6 ms–10.7 ms) |  |
| resolve: wrapper props of 5 000 entries, 1 000 times | time | 187 µs (185 µs–194 µs) |  |
| resolve: an object of 2 000 short strings, serialized, 100 times | time | 7.09 ms (7.08 ms–7.11 ms) |  |
| resolve: 100 000 nested inline defaults past the nesting limit, once | time | 12.4 ms (12.3 ms–12.4 ms) |  |
| resolve: 250 placeholders, a custom modifier reading its own option two levels deep, 100 times | time | 11.9 ms (11.8 ms–11.9 ms) |  |
| cst: five catalogue messages, 1 000 times | time | 2.8 ms (2.79 ms–2.92 ms) |  |
| cst: 5 000 placeholders, 10 times | time | 2.86 ms (2.85 ms–2.87 ms) |  |
| cst: nested 250 levels, 100 times | time | 2.84 ms (2.81 ms–2.86 ms) |  |

Passed; nothing was compared.
