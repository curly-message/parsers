## Benchmark of @curly-message/parser

Node v24.24.0, linux x64. A time is per run: the median of 30 samples from 6 processes, and the range of the samples without their fastest and slowest quarter. A count is the lowest of 4 readings.

| Row | Kind | 4.2.1 | |
|---|---|--:|---|
| dist/index.js | size | 29,102 B |  |
| dist/index.js, gzipped | size | 11,369 B |  |
| payload reads: resolving five catalogue messages | count | 22 |  |
| props reads: 100 placeholders of each of three modifiers over one props slice of 1 000 entries | count | 900,300 |  |
| checker: instantiations of resolve calls against a payload type of 20 keys | count | 832 |  |
| resolve: five catalogue messages | time | 5.79 µs (5.78 µs–5.8 µs) |  |
| resolve: five catalogue messages of plain text | time | 413 ns (412 ns–415 ns) |  |
| resolve: five catalogue messages, compiled | time | 5.36 µs (5.35 µs–5.37 µs) |  |
| resolve: one placeholder, again | time | 144 ns (144 ns–145 ns) |  |
| resolve: one placeholder, a configured parser, again | time | 142 ns (138 ns–146 ns) |  |
| resolve: one placeholder, a parser with 50 registered modifiers, again | time | 144 ns (143 ns–145 ns) |  |
| resolve: a selection, again | time | 229 ns (228 ns–231 ns) |  |
| resolve: a plural selection, again | time | 572 ns (571 ns–573 ns) |  |
| resolve: an ordinal selection, again | time | 673 ns (670 ns–674 ns) |  |
| resolve: a plural selection, a host's plural, again | time | 2.34 µs (1.58 µs–2.91 µs) |  |
| resolve: a plural selection among 40 options, exact match | time | 330 ns (328 ns–332 ns) |  |
| resolve: a formatted number, again | time | 804 ns (785 ns–820 ns) |  |
| resolve: a formatted date, again | time | 1.97 µs (1.96 µs–1.98 µs) |  |
| resolve: a numeric comparison, again | time | 558 ns (556 ns–560 ns) |  |
| resolve: a custom modifier with two options, again | time | 1.28 µs (978 ns–1.32 µs) |  |
| resolve: a formatted number, props for the call, again | time | 1.7 µs (1.69 µs–1.72 µs) |  |
| resolve: a formatted number, parser defaults, again | time | 1.15 µs (1.14 µs–1.16 µs) |  |
| resolve: a currency amount, parser defaults, again | time | 1.08 µs (1.07 µs–1.08 µs) |  |
| resolve: a formatted date, parser defaults, again | time | 2.41 µs (2.4 µs–2.42 µs) |  |
| resolve: a relative time, parser defaults, again | time | 3.92 µs (3.9 µs–3.96 µs) |  |
| resolve: a plural selection, parser defaults, again | time | 1 µs (991 ns–1.04 µs) |  |
| resolve: an ordinal selection, parser defaults, again | time | 1.05 µs (1.05 µs–1.06 µs) |  |
| createParser: defaults for a number and a date | time | 636 ns (634 ns–640 ns) |  |
| createParser: defaults for a number and a date, then one formatted number | time | 3.77 µs (3.74 µs–3.81 µs) |  |
| kept: typical messages of 10 000 a parser does not keep | count | 0 |  |
| kept: bytes a parser counts for 10 000 typical messages | count | 17,170,692 |  |
| resolve: 8 000 typical messages in turn, each kept | time | 7.83 ms (7.8 ms–7.88 ms) |  |
| resolve: 2 000 catalogue messages | time | 2.53 ms (2.51 ms–2.55 ms) |  |
| resolve: 2 000 catalogue messages, compiled | time | 2.27 ms (2.25 ms–2.28 ms) |  |
| resolve: five catalogue messages, each new to the parser | time | 15.8 µs (15.8 µs–15.9 µs) |  |
| resolve: a stream of short messages, none seen before | time | 520 ns (519 ns–522 ns) |  |
| resolve: a message of 12 000 characters, a new string each call | time | 33.1 µs (33 µs–33.5 µs) |  |
| resolve: 5 000 placeholders | time | 1.98 ms (1.95 ms–2 ms) |  |
| resolve: nested 10 000 levels | time | 908 µs (901 µs–931 µs) |  |
| resolve: inline defaults nested 1 000 levels | time | 683 µs (669 µs–692 µs) |  |
| resolve: inline defaults nested 1 000 levels, each writing text | time | 951 µs (942 µs–958 µs) |  |
| resolve: a placeholder of 10 000 blanks | time | 146 µs (145 µs–146 µs) |  |
| resolve: a key with 10 000 blanks inside | time | 122 µs (121 µs–122 µs) |  |
| resolve: 1 000 placeholders that never close | time | 87.6 µs (87.1 µs–91.5 µs) |  |
| resolve: 5 000 options | time | 693 µs (688 µs–703 µs) |  |
| resolve: an option key of 50 000 characters | time | 605 µs (602 µs–617 µs) |  |
| resolve: wrapper props of 5 000 entries | time | 758 µs (750 µs–764 µs) |  |
| resolve: a value of 4 000 nodes, serialized | time | 211 µs (209 µs–212 µs) |  |
| resolve: one formatted number, no props | time | 773 ns (766 ns–787 ns) |  |
| resolve: a selection and a formatted number, props for the call | time | 1.89 µs (1.87 µs–1.91 µs) |  |
| resolve: a selection among 100 options | time | 267 ns (265 ns–268 ns) |  |
| resolve: 250 placeholders, a custom modifier reading its own option two levels deep | time | 433 µs (324 µs–539 µs) |  |
| cst: five catalogue messages | time | 11.2 µs (11.1 µs–11.2 µs) |  |
| cst: 5 000 placeholders | time | 2.01 ms (1.71 ms–2.95 ms) |  |
| cst: nested 250 levels | time | 133 µs (132 µs–133 µs) |  |
| createExtractor: five catalogue messages | time | 11.3 µs (11.3 µs–11.4 µs) |  |
| createExtractor: nested 250 levels | time | 123 µs (122 µs–125 µs) |  |
| createSelectorExtractor: five catalogue messages | time | 9.6 µs (9.57 µs–9.63 µs) |  |
| createSelectorExtractor: a plural of 5 000 options, each holding a selection | time | 5.69 ms (5.36 ms–5.97 ms) |  |

Passed; nothing was compared.
