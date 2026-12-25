## Benchmark of @curly-message/parser

Node v24.24.0, linux x64. A time is per run: the median of 30 samples from 6 processes, and the range of the samples without their fastest and slowest quarter. A count is the lowest of 4 readings.

| Row | Kind | 4.2.2 | |
|---|---|--:|---|
| dist/index.js | size | 29,102 B |  |
| dist/index.js, gzipped | size | 11,369 B |  |
| payload reads: resolving five catalogue messages | count | 22 |  |
| props reads: 100 placeholders of each of three modifiers over one props slice of 1 000 entries | count | 900,300 |  |
| checker: instantiations of resolve calls against a payload type of 20 keys | count | 832 |  |
| resolve: five catalogue messages | time | 8.02 µs (7.97 µs–8.07 µs) |  |
| resolve: five catalogue messages of plain text | time | 556 ns (550 ns–567 ns) |  |
| resolve: five catalogue messages, compiled | time | 7.49 µs (7.43 µs–7.53 µs) |  |
| resolve: one placeholder, again | time | 191 ns (190 ns–195 ns) |  |
| resolve: one placeholder, a configured parser, again | time | 192 ns (191 ns–195 ns) |  |
| resolve: one placeholder, a parser with 50 registered modifiers, again | time | 190 ns (188 ns–194 ns) |  |
| resolve: a selection, again | time | 314 ns (308 ns–317 ns) |  |
| resolve: a plural selection, again | time | 807 ns (802 ns–815 ns) |  |
| resolve: an ordinal selection, again | time | 971 ns (959 ns–981 ns) |  |
| resolve: a plural selection, a host's plural, again | time | 2.5 µs (2.46 µs–2.57 µs) |  |
| resolve: a plural selection among 40 options, exact match | time | 434 ns (433 ns–437 ns) |  |
| resolve: a formatted number, again | time | 1.23 µs (1.21 µs–1.26 µs) |  |
| resolve: a formatted date, again | time | 2.86 µs (2.84 µs–2.88 µs) |  |
| resolve: a numeric comparison, again | time | 767 ns (762 ns–771 ns) |  |
| resolve: a custom modifier with two options, again | time | 1.66 µs (1.53 µs–2.83 µs) |  |
| resolve: a formatted number, props for the call, again | time | 2.43 µs (2.42 µs–2.46 µs) |  |
| resolve: a formatted number, parser defaults, again | time | 1.73 µs (1.71 µs–1.76 µs) |  |
| resolve: a currency amount, parser defaults, again | time | 1.6 µs (1.58 µs–1.62 µs) |  |
| resolve: a formatted date, parser defaults, again | time | 3.35 µs (3.32 µs–3.37 µs) |  |
| resolve: a relative time, parser defaults, again | time | 5.3 µs (5.19 µs–5.35 µs) |  |
| resolve: a plural selection, parser defaults, again | time | 1.48 µs (1.46 µs–1.51 µs) |  |
| resolve: an ordinal selection, parser defaults, again | time | 1.53 µs (1.52 µs–1.55 µs) |  |
| createParser: defaults for a number and a date | time | 835 ns (829 ns–840 ns) |  |
| createParser: defaults for a number and a date, then one formatted number | time | 5.5 µs (5.39 µs–5.74 µs) |  |
| kept: typical messages of 10 000 a parser does not keep | count | 0 |  |
| kept: bytes a parser counts for 10 000 typical messages | count | 17,170,692 |  |
| resolve: 8 000 typical messages in turn, each kept | time | 11.8 ms (11.1 ms–12.4 ms) |  |
| resolve: 2 000 catalogue messages | time | 3.4 ms (3.38 ms–3.44 ms) |  |
| resolve: 2 000 catalogue messages, compiled | time | 3.12 ms (3.09 ms–3.14 ms) |  |
| resolve: five catalogue messages, each new to the parser | time | 21.2 µs (20.9 µs–22 µs) |  |
| resolve: a stream of short messages, none seen before | time | 710 ns (707 ns–716 ns) |  |
| resolve: a message of 12 000 characters, a new string each call | time | 47.9 µs (47.7 µs–48.2 µs) |  |
| resolve: 5 000 placeholders | time | 2.82 ms (2.75 ms–2.91 ms) |  |
| resolve: nested 10 000 levels | time | 1.29 ms (1.27 ms–1.39 ms) |  |
| resolve: inline defaults nested 1 000 levels | time | 1.02 ms (994 µs–1.07 ms) |  |
| resolve: inline defaults nested 1 000 levels, each writing text | time | 1.38 ms (1.32 ms–1.66 ms) |  |
| resolve: a placeholder of 10 000 blanks | time | 188 µs (188 µs–191 µs) |  |
| resolve: a key with 10 000 blanks inside | time | 156 µs (155 µs–157 µs) |  |
| resolve: 1 000 placeholders that never close | time | 128 µs (120 µs–130 µs) |  |
| resolve: 5 000 options | time | 1.07 ms (1.04 ms–1.11 ms) |  |
| resolve: an option key of 50 000 characters | time | 775 µs (765 µs–786 µs) |  |
| resolve: wrapper props of 5 000 entries | time | 1.03 ms (1.02 ms–1.05 ms) |  |
| resolve: a value of 4 000 nodes, serialized | time | 288 µs (286 µs–290 µs) |  |
| resolve: one formatted number, no props | time | 1.25 µs (1.19 µs–1.3 µs) |  |
| resolve: a selection and a formatted number, props for the call | time | 2.88 µs (2.85 µs–2.95 µs) |  |
| resolve: a selection among 100 options | time | 356 ns (353 ns–361 ns) |  |
| resolve: 250 placeholders, a custom modifier reading its own option two levels deep | time | 901 µs (490 µs–938 µs) |  |
| cst: five catalogue messages | time | 13.9 µs (13.8 µs–14 µs) |  |
| cst: 5 000 placeholders | time | 2.93 ms (2.73 ms–5.15 ms) |  |
| cst: nested 250 levels | time | 239 µs (219 µs–243 µs) |  |
| createExtractor: five catalogue messages | time | 14.8 µs (14.7 µs–15 µs) |  |
| createExtractor: nested 250 levels | time | 166 µs (163 µs–170 µs) |  |
| createSelectorExtractor: five catalogue messages | time | 12.2 µs (12.2 µs–12.3 µs) |  |
| createSelectorExtractor: a plural of 5 000 options, each holding a selection | time | 10.2 ms (9.18 ms–12.4 ms) |  |

Passed; nothing was compared.
