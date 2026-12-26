## Benchmark of @curly-message/parser

Node v24.24.0, linux x64. A time is per run: the median of 30 samples from 6 processes, and the range of the samples without their fastest and slowest quarter. A count is the lowest of 4 readings.

| Row | Kind | 4.2.3 | |
|---|---|--:|---|
| dist/index.js | size | 29,268 B |  |
| dist/index.js, gzipped | size | 11,420 B |  |
| payload reads: resolving five catalogue messages | count | 22 |  |
| props reads: 100 placeholders of each of three modifiers over one props slice of 1 000 entries | count | 900,300 |  |
| checker: instantiations of resolve calls against a payload type of 20 keys | count | 832 |  |
| resolve: five catalogue messages | time | 5.57 µs (5.54 µs–5.6 µs) |  |
| resolve: five catalogue messages of plain text | time | 408 ns (404 ns–419 ns) |  |
| resolve: five catalogue messages, compiled | time | 5.22 µs (5.14 µs–5.25 µs) |  |
| resolve: one placeholder, again | time | 136 ns (134 ns–138 ns) |  |
| resolve: one placeholder, a configured parser, again | time | 136 ns (134 ns–139 ns) |  |
| resolve: one placeholder, a parser with 50 registered modifiers, again | time | 139 ns (136 ns–154 ns) |  |
| resolve: a selection, again | time | 244 ns (221 ns–247 ns) |  |
| resolve: a plural selection, again | time | 545 ns (542 ns–556 ns) |  |
| resolve: an ordinal selection, again | time | 681 ns (644 ns–693 ns) |  |
| resolve: a plural selection, a host's plural, again | time | 1.75 µs (1.64 µs–1.91 µs) |  |
| resolve: a plural selection among 40 options, exact match | time | 313 ns (310 ns–317 ns) |  |
| resolve: a formatted number, again | time | 784 ns (777 ns–872 ns) |  |
| resolve: a formatted date, again | time | 1.92 µs (1.9 µs–2.13 µs) |  |
| resolve: a numeric comparison, again | time | 531 ns (526 ns–586 ns) |  |
| resolve: a custom modifier with two options, again | time | 1.38 µs (1.11 µs–1.63 µs) |  |
| resolve: a formatted number, props for the call, again | time | 1.62 µs (1.6 µs–1.63 µs) |  |
| resolve: a formatted number, parser defaults, again | time | 1.12 µs (1.1 µs–1.22 µs) |  |
| resolve: a currency amount, parser defaults, again | time | 1.11 µs (1.03 µs–1.18 µs) |  |
| resolve: a formatted date, parser defaults, again | time | 2.39 µs (2.35 µs–2.48 µs) |  |
| resolve: a relative time, parser defaults, again | time | 3.64 µs (3.61 µs–3.71 µs) |  |
| resolve: a plural selection, parser defaults, again | time | 986 ns (963 ns–994 ns) |  |
| resolve: an ordinal selection, parser defaults, again | time | 1.02 µs (1 µs–1.03 µs) |  |
| createParser: defaults for a number and a date | time | 605 ns (601 ns–610 ns) |  |
| createParser: defaults for a number and a date, then one formatted number | time | 4.05 µs (3.88 µs–4.26 µs) |  |
| kept: typical messages of 10 000 a parser does not keep | count | 0 |  |
| kept: bytes a parser counts for 10 000 typical messages | count | 17,170,692 |  |
| resolve: 8 000 typical messages in turn, each kept | time | 8.94 ms (8.79 ms–9.19 ms) |  |
| resolve: 2 000 catalogue messages | time | 2.43 ms (2.42 ms–2.46 ms) |  |
| resolve: 2 000 catalogue messages, compiled | time | 2.19 ms (2.18 ms–2.27 ms) |  |
| resolve: five catalogue messages, each new to the parser | time | 15.4 µs (15.2 µs–17.3 µs) |  |
| resolve: a stream of short messages, none seen before | time | 525 ns (492 ns–555 ns) |  |
| resolve: a message of 12 000 characters, a new string each call | time | 32.1 µs (31.8 µs–32.5 µs) |  |
| resolve: 5 000 placeholders | time | 2.22 ms (2.14 ms–2.37 ms) |  |
| resolve: nested 10 000 levels | time | 1.01 ms (997 µs–1.02 ms) |  |
| resolve: inline defaults nested 1 000 levels | time | 855 µs (839 µs–892 µs) |  |
| resolve: inline defaults nested 1 000 levels, each writing text | time | 1.14 ms (1.1 ms–1.25 ms) |  |
| resolve: a placeholder of 10 000 blanks | time | 140 µs (139 µs–142 µs) |  |
| resolve: a key with 10 000 blanks inside | time | 119 µs (119 µs–119 µs) |  |
| resolve: 1 000 placeholders that never close | time | 94.9 µs (87.4 µs–100 µs) |  |
| resolve: 5 000 options | time | 825 µs (805 µs–861 µs) |  |
| resolve: an option key of 50 000 characters | time | 608 µs (582 µs–646 µs) |  |
| resolve: wrapper props of 5 000 entries | time | 746 µs (736 µs–828 µs) |  |
| resolve: a value of 4 000 nodes, serialized | time | 199 µs (198 µs–200 µs) |  |
| resolve: one formatted number, no props | time | 744 ns (734 ns–764 ns) |  |
| resolve: a selection and a formatted number, props for the call | time | 1.82 µs (1.79 µs–1.87 µs) |  |
| resolve: a selection among 100 options | time | 252 ns (249 ns–255 ns) |  |
| resolve: 250 placeholders, a custom modifier reading its own option two levels deep | time | 589 µs (333 µs–652 µs) |  |
| cst: five catalogue messages | time | 10.8 µs (10.5 µs–10.8 µs) |  |
| cst: 5 000 placeholders | time | 3.66 ms (2.6 ms–4.04 ms) |  |
| cst: nested 250 levels | time | 158 µs (143 µs–171 µs) |  |
| createExtractor: five catalogue messages | time | 11.9 µs (10.8 µs–12.2 µs) |  |
| createExtractor: nested 250 levels | time | 118 µs (116 µs–120 µs) |  |
| createSelectorExtractor: five catalogue messages | time | 9.07 µs (9.05 µs–9.1 µs) |  |
| createSelectorExtractor: a plural of 5 000 options, each holding a selection | time | 7.53 ms (6.85 ms–8.48 ms) |  |

Passed; nothing was compared.
