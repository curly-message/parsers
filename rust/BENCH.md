## Benchmark of curly-message-parser

Node v24.22.3, linux x64. A time is per run: the median of 20 samples, and the range of the samples without their fastest and slowest quarter.

| Row | Kind | 1.0.1 | |
|---|---|--:|---|
| curly-message-parser.crate | size | 89,827 B |  |
| hello: a program resolving one message, stripped | size | 521,440 B |  |
| hello-intl: a program resolving through every Intl modifier, stripped | size | 7,599,264 B |  |
| hello-intl, gzipped | size | 2,383,783 B |  |
| crates: the parser's dependency tree | count | 1 |  |
| crates: the parser's dependency tree with intl | count | 64 |  |
| allocations: resolving five catalogue messages | count | 60 |  |
| allocations: resolving nested 10 000 levels | count | 55 |  |
| allocations: resolving four numbers written as text | count | 12 |  |
| allocations: resolving a message with no placeholder | count | 1 |  |
| allocations: cst of five catalogue messages | count | 62 |  |
| allocations: a payload of 100 owned strings | count | 202 |  |
| allocations: 100 placeholders a modifier answers with an owned string | count | 212 |  |
| Display calls: one value read by 1 000 placeholders | count | 1 |  |
| Display calls: one prop read by 100 placeholders | count | 1 |  |
| stack bytes: per level of a modifier reading an option | count | 2,640 |  |
| stack bytes: per resolution a modifier starts | count | 3,424 |  |
| resolve: five catalogue messages, 1 000 times | time | 4.38 ms (4.35 ms–4.41 ms) |  |
| resolve: four numbers written as text, 10 000 times | time | 4.41 ms (4.19 ms–4.54 ms) |  |
| resolve: a message with no placeholder, 100 000 times | time | 2.47 ms (2.46 ms–2.49 ms) |  |
| resolve: a bare placeholder, 100 000 times | time | 9.09 ms (9.06 ms–9.1 ms) |  |
| resolve: a number through Intl, digits from props, 10 000 times | time | 8.47 ms (8.43 ms–8.5 ms) |  |
| resolve: one date format read by three placeholders, 10 000 times | time | 23.1 ms (23 ms–23.2 ms) |  |
| resolve: 5 000 placeholders, 10 times | time | 2.32 ms (2.27 ms–2.36 ms) |  |
| resolve: nested 10 000 levels, 10 times | time | 2.28 ms (2.27 ms–2.28 ms) |  |
| resolve: a placeholder of 10 000 blanks, 100 times | time | 2.79 ms (2.78 ms–2.81 ms) |  |
| resolve: a key with 10 000 blanks inside, 100 times | time | 1.72 ms (1.71 ms–1.72 ms) |  |
| resolve: 1 000 placeholders that never close, 10 times | time | 148 µs (148 µs–149 µs) |  |
| resolve: 5 000 options, 10 times | time | 824 µs (799 µs–838 µs) |  |
| resolve: an option key of 50 000 characters, 100 times | time | 8.92 ms (8.89 ms–9.01 ms) |  |
| resolve: wrapper props of 5 000 entries, 1 000 times | time | 174 µs (172 µs–175 µs) |  |
| resolve: an object of 2 000 short strings, serialized, 100 times | time | 4.49 ms (4.47 ms–4.51 ms) |  |
| resolve: 100 000 nested inline defaults past the nesting limit, once | time | 8.33 ms (8.26 ms–8.37 ms) |  |
| resolve: 250 placeholders, a custom modifier reading its own option two levels deep, 100 times | time | 9.63 ms (9.61 ms–9.64 ms) |  |
| cst: five catalogue messages, 1 000 times | time | 1.91 ms (1.9 ms–1.93 ms) |  |
| cst: 5 000 placeholders, 10 times | time | 1.87 ms (1.86 ms–1.88 ms) |  |
| cst: nested 250 levels, 100 times | time | 1.82 ms (1.82 ms–1.83 ms) |  |

Passed; nothing was compared.
