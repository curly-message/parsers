## Benchmark of @curly-message/parser

Node v24.24.0, linux x64. A time is per run: the median of 30 samples from 6 processes, and the range of the samples without their fastest and slowest quarter. A count is the lowest of 4 readings.

| Row | Kind | 4.2.0 | |
|---|---|--:|---|
| dist/index.js | size | 27,917 B |  |
| dist/index.js, gzipped | size | 10,986 B |  |
| payload reads: resolving five catalogue messages | count | 22 |  |
| props reads: 100 placeholders of each of three modifiers over one props slice of 1 000 entries | count | 900,300 |  |
| checker: instantiations of resolve calls against a payload type of 20 keys | count | 832 |  |
| resolve: five catalogue messages | time | 5 µs (4.96 µs–5.09 µs) |  |
| resolve: five catalogue messages of plain text | time | 292 ns (290 ns–297 ns) |  |
| resolve: five catalogue messages, compiled | time | 4.95 µs (4.69 µs–5.08 µs) |  |
| resolve: one placeholder, again | time | 104 ns (99.1 ns–111 ns) |  |
| resolve: one placeholder, a configured parser, again | time | 104 ns (99.3 ns–119 ns) |  |
| resolve: one placeholder, a parser with 50 registered modifiers, again | time | 99.6 ns (97.9 ns–105 ns) |  |
| resolve: a selection, again | time | 161 ns (152 ns–166 ns) |  |
| resolve: a plural selection, again | time | 636 ns (618 ns–658 ns) |  |
| resolve: an ordinal selection, again | time | 717 ns (704 ns–725 ns) |  |
| resolve: a plural selection, a host's plural, again | time | 1.65 µs (1.43 µs–2.77 µs) |  |
| resolve: a plural selection among 40 options, exact match | time | 259 ns (254 ns–277 ns) |  |
| resolve: a formatted number, again | time | 824 ns (814 ns–832 ns) |  |
| resolve: a formatted date, again | time | 1.76 µs (1.71 µs–1.81 µs) |  |
| resolve: a numeric comparison, again | time | 548 ns (540 ns–568 ns) |  |
| resolve: a custom modifier with two options, again | time | 1.34 µs (831 ns–1.41 µs) |  |
| resolve: a formatted number, props for the call, again | time | 1.52 µs (1.51 µs–1.53 µs) |  |
| resolve: a formatted number, parser defaults, again | time | 1.12 µs (1.1 µs–1.15 µs) |  |
| resolve: a currency amount, parser defaults, again | time | 1.1 µs (1.07 µs–1.11 µs) |  |
| resolve: a formatted date, parser defaults, again | time | 2.01 µs (1.99 µs–2.05 µs) |  |
| resolve: a relative time, parser defaults, again | time | 3.14 µs (3.09 µs–3.26 µs) |  |
| resolve: a plural selection, parser defaults, again | time | 1.04 µs (1.03 µs–1.07 µs) |  |
| resolve: an ordinal selection, parser defaults, again | time | 1.09 µs (1.08 µs–1.1 µs) |  |
| createParser: defaults for a number and a date | time | 451 ns (445 ns–456 ns) |  |
| createParser: defaults for a number and a date, then one formatted number | time | 3.49 µs (3.41 µs–3.98 µs) |  |
| kept: typical messages of 10 000 a parser does not keep | count | 0 |  |
| kept: bytes a parser counts for 10 000 typical messages | count | 17,170,692 |  |
| resolve: 8 000 typical messages in turn, each kept | time | 8.7 ms (7.47 ms–9.67 ms) |  |
| resolve: 2 000 catalogue messages | time | 2.18 ms (2.15 ms–2.2 ms) |  |
| resolve: 2 000 catalogue messages, compiled | time | 2.03 ms (1.98 ms–2.07 ms) |  |
| resolve: five catalogue messages, each new to the parser | time | 12.7 µs (12.5 µs–13.3 µs) |  |
| resolve: a stream of short messages, none seen before | time | 514 ns (497 ns–522 ns) |  |
| resolve: a message of 12 000 characters, a new string each call | time | 24.5 µs (23.8 µs–25.2 µs) |  |
| resolve: 5 000 placeholders | time | 1.6 ms (1.58 ms–1.63 ms) |  |
| resolve: nested 10 000 levels | time | 867 µs (849 µs–875 µs) |  |
| resolve: inline defaults nested 1 000 levels | time | 648 µs (624 µs–677 µs) |  |
| resolve: inline defaults nested 1 000 levels, each writing text | time | 809 µs (783 µs–835 µs) |  |
| resolve: a placeholder of 10 000 blanks | time | 107 µs (106 µs–109 µs) |  |
| resolve: a key with 10 000 blanks inside | time | 89.4 µs (88.5 µs–90.5 µs) |  |
| resolve: 1 000 placeholders that never close | time | 76.3 µs (75.5 µs–77 µs) |  |
| resolve: 5 000 options | time | 616 µs (601 µs–637 µs) |  |
| resolve: an option key of 50 000 characters | time | 436 µs (433 µs–440 µs) |  |
| resolve: wrapper props of 5 000 entries | time | 623 µs (613 µs–644 µs) |  |
| resolve: a value of 4 000 nodes, serialized | time | 178 µs (176 µs–180 µs) |  |
| resolve: one formatted number, no props | time | 812 ns (797 ns–848 ns) |  |
| resolve: a selection and a formatted number, props for the call | time | 1.83 µs (1.81 µs–2.09 µs) |  |
| resolve: a selection among 100 options | time | 235 ns (222 ns–244 ns) |  |
| resolve: 250 placeholders, a custom modifier reading its own option two levels deep | time | 462 µs (423 µs–622 µs) |  |
| cst: five catalogue messages | time | 8.51 µs (8.38 µs–8.75 µs) |  |
| cst: 5 000 placeholders | time | 2.05 ms (1.42 ms–2.8 ms) |  |
| cst: nested 250 levels | time | 130 µs (129 µs–132 µs) |  |
| createExtractor: five catalogue messages | time | 11.1 µs (11.1 µs–11.2 µs) |  |
| createExtractor: nested 250 levels | time | 120 µs (117 µs–121 µs) |  |
| createSelectorExtractor: five catalogue messages | time | 7.75 µs (7.59 µs–7.81 µs) |  |
| createSelectorExtractor: a plural of 5 000 options, each holding a selection | time | 5.64 ms (5.13 ms–5.77 ms) |  |

Passed; nothing was compared.
