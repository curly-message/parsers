## Benchmark of curly-message-parser

Node v24.24.0, linux x64. A time is per run: the median of 20 samples, and the range of the samples without their fastest and slowest quarter.

| Row | Kind | 1.1.0 | |
|---|---|--:|---|
| curly-message-parser.crate | size | 119,350 B |  |
| hello: a program resolving one message, stripped | size | 550,960 B |  |
| hello-intl: a program resolving through every Intl modifier, stripped | size | 7,660,856 B |  |
| hello-intl, gzipped | size | 2,411,112 B |  |
| crates: the parser's dependency tree | count | 1 |  |
| crates: the parser's dependency tree with intl | count | 64 |  |
| allocations: resolving five catalogue messages | count | 42 |  |
| allocations: resolving five catalogue messages a parser keeps | count | 31 |  |
| allocations: resolving nested 10 000 levels | count | 35 |  |
| allocations: resolving four numbers written as text | count | 7 |  |
| allocations: the selections of five catalogue messages | count | 50 |  |
| allocations: resolving a message with no placeholder | count | 1 |  |
| allocations: cst of five catalogue messages | count | 62 |  |
| allocations: a payload of 100 owned strings | count | 202 |  |
| allocations: 100 placeholders a modifier answers with an owned string | count | 211 |  |
| Display calls: one value read by 1 000 placeholders | count | 1 |  |
| Display calls: one prop read by 100 placeholders | count | 1 |  |
| stack bytes: per level of a modifier reading an option | count | 1,488 |  |
| stack bytes: per resolution an option of an Intl request starts | count | 4,720 |  |
| stack bytes: per resolution a modifier starts | count | 2,256 |  |
| resolve: five catalogue messages, 1 000 times | time | 5.1 ms (5.06 ms–5.17 ms) |  |
| resolve: four numbers written as text, 10 000 times | time | 6.47 ms (6.45 ms–6.5 ms) |  |
| resolve: a message with no placeholder, 100 000 times | time | 4.44 ms (4.43 ms–4.52 ms) |  |
| resolve: a bare placeholder, 100 000 times | time | 11.7 ms (11.6 ms–11.7 ms) |  |
| resolve: a bare placeholder, each text new to the parser, 100 000 times | time | 18.5 ms (18.4 ms–18.6 ms) |  |
| resolve: five catalogue messages, each text new to the parser, 1 000 times | time | 6.86 ms (6.81 ms–6.91 ms) |  |
| resolve: a selection among three options, 100 000 times | time | 22.8 ms (22.7 ms–22.9 ms) |  |
| resolve: a selection among three options, each text new to the parser, 100 000 times | time | 47.3 ms (47.2 ms–47.6 ms) |  |
| resolve: 10 placeholders, 10 000 times | time | 8.9 ms (8.88 ms–8.98 ms) |  |
| resolve: a bare placeholder 10 000 times on each of four threads sharing a parser, 10 times | time | 25.4 ms (25.3 ms–25.4 ms) |  |
| resolve: a selection 10 000 times on each of four threads sharing a parser, 10 times | time | 50.2 ms (50 ms–50.3 ms) |  |
| resolve: a number through Intl, digits from props, 10 000 times | time | 12.9 ms (12.7 ms–13 ms) |  |
| resolve: a number through Intl with modifier defaults, 10 000 times | time | 8.67 ms (8.61 ms–8.83 ms) |  |
| resolve: a plural with modifier defaults, 10 000 times | time | 6.89 ms (6.87 ms–6.91 ms) |  |
| resolve: a currency with modifier defaults, 1 000 times | time | 1.05 ms (1.02 ms–1.06 ms) |  |
| resolve: one date format read by three placeholders, 10 000 times | time | 34.8 ms (34.7 ms–35.5 ms) |  |
| resolve: eq over five options, 100 000 times | time | 22.8 ms (22.7 ms–22.9 ms) |  |
| resolve: a plural without props, 10 000 times | time | 7.25 ms (7.23 ms–7.27 ms) |  |
| resolve: a date without props, 10 000 times | time | 7.88 ms (7.85 ms–8.07 ms) |  |
| resolve: a date showing its zone, 1 000 times | time | 2.19 ms (2.19 ms–2.22 ms) |  |
| resolve: a currency, 1 000 times | time | 1.45 ms (1.43 ms–1.46 ms) |  |
| resolve: a percent, 1 000 times | time | 1.35 ms (1.32 ms–1.36 ms) |  |
| resolve: a relative time, 1 000 times | time | 794 µs (778 µs–803 µs) |  |
| resolve: 5 000 placeholders, 10 times | time | 4.09 ms (4.07 ms–4.1 ms) |  |
| resolve: nested 10 000 levels, 10 times | time | 3.76 ms (3.75 ms–3.78 ms) |  |
| resolve: a placeholder of 10 000 blanks, 100 times | time | 3.03 ms (3.01 ms–3.05 ms) |  |
| resolve: a key with 10 000 blanks inside, 100 times | time | 2.29 ms (2.29 ms–2.31 ms) |  |
| resolve: 1 000 placeholders that never close, 10 times | time | 311 µs (310 µs–326 µs) |  |
| resolve: 5 000 options, 10 times | time | 1.28 ms (1.27 ms–1.3 ms) |  |
| resolve: an option key of 50 000 characters, 100 times | time | 13 ms (12.9 ms–13.1 ms) |  |
| resolve: wrapper props of 5 000 entries, 1 000 times | time | 235 µs (229 µs–239 µs) |  |
| resolve: an object of 2 000 short strings, serialized, 100 times | time | 9.04 ms (9.03 ms–9.06 ms) |  |
| resolve: 100 000 nested inline defaults past the nesting limit, once | time | 16 ms (15.4 ms–16.4 ms) |  |
| resolve: 250 placeholders, a custom modifier reading its own option two levels deep, 100 times | time | 15.5 ms (15.5 ms–15.6 ms) |  |
| selectors: five catalogue messages, 1 000 times | time | 3.29 ms (3.24 ms–3.31 ms) |  |
| cst: five catalogue messages, 1 000 times | time | 3.8 ms (3.79 ms–3.82 ms) |  |
| cst: 5 000 placeholders, 10 times | time | 3.65 ms (3.61 ms–3.67 ms) |  |
| cst: nested 250 levels, 100 times | time | 3.67 ms (3.63 ms–3.69 ms) |  |

Passed; nothing was compared.
