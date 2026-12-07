## Benchmark of @curly-message/parser

Node v24.22.3, linux x64. A time is per run: the median of 20 samples, and the range of the samples without their fastest and slowest quarter.

| Row | Kind | 4.1.0 | |
|---|---|--:|---|
| dist/index.js | size | 26,200 B |  |
| dist/index.js, gzipped | size | 10,309 B |  |
| payload reads: resolving five catalogue messages | count | 22 |  |
| props reads: 100 placeholders of each of three modifiers over one props slice of 1 000 entries | count | 900,300 |  |
| checker: instantiations of resolve calls against a payload type of 20 keys | count | 832 |  |
| resolve: five catalogue messages | time | 10 µs (9.9 µs–10.1 µs) |  |
| resolve: five catalogue messages of plain text | time | 574 ns (571 ns–578 ns) |  |
| resolve: five catalogue messages, compiled | time | 9.17 µs (9.12 µs–9.19 µs) |  |
| resolve: one placeholder, again | time | 222 ns (222 ns–227 ns) |  |
| resolve: one placeholder, a configured parser, again | time | 222 ns (216 ns–226 ns) |  |
| resolve: one placeholder, a parser with 50 registered modifiers, again | time | 224 ns (222 ns–234 ns) |  |
| resolve: a selection, again | time | 400 ns (393 ns–407 ns) |  |
| resolve: a plural selection, again | time | 1.14 µs (1.13 µs–1.14 µs) |  |
| resolve: an ordinal selection, again | time | 1.33 µs (1.29 µs–1.34 µs) |  |
| resolve: a plural selection, a host's plural, again | time | 2.5 µs (2.48 µs–2.51 µs) |  |
| resolve: a plural selection among 40 options, exact match | time | 560 ns (559 ns–564 ns) |  |
| resolve: a formatted number, again | time | 1.55 µs (1.52 µs–1.57 µs) |  |
| resolve: a formatted date, again | time | 3.13 µs (3.12 µs–3.17 µs) |  |
| resolve: a numeric comparison, again | time | 992 ns (982 ns–995 ns) |  |
| resolve: a custom modifier with two options, again | time | 1.36 µs (1.36 µs–1.38 µs) |  |
| resolve: a formatted number, props for the call, again | time | 2.98 µs (2.96 µs–2.99 µs) |  |
| resolve: a formatted number, parser defaults, again | time | 2.19 µs (2.17 µs–2.26 µs) |  |
| resolve: a currency amount, parser defaults, again | time | 2.04 µs (2.02 µs–2.07 µs) |  |
| resolve: a formatted date, parser defaults, again | time | 3.76 µs (3.75 µs–3.78 µs) |  |
| resolve: a relative time, parser defaults, again | time | 5.89 µs (5.8 µs–5.94 µs) |  |
| resolve: a plural selection, parser defaults, again | time | 1.82 µs (1.8 µs–1.84 µs) |  |
| resolve: an ordinal selection, parser defaults, again | time | 1.91 µs (1.89 µs–1.93 µs) |  |
| createParser: defaults for a number and a date | time | 928 ns (924 ns–931 ns) |  |
| createParser: defaults for a number and a date, then one formatted number | time | 6.21 µs (6.08 µs–6.31 µs) |  |
| kept: typical messages of 10 000 a parser does not keep | count | 0 |  |
| kept: bytes a parser counts for 10 000 typical messages | count | 17,170,692 |  |
| resolve: 8 000 typical messages in turn, each kept | time | 15.4 ms (15.2 ms–16.5 ms) |  |
| resolve: 2 000 catalogue messages | time | 4.15 ms (4.13 ms–4.22 ms) |  |
| resolve: 2 000 catalogue messages, compiled | time | 3.83 ms (3.78 ms–4.04 ms) |  |
| resolve: five catalogue messages, each new to the parser | time | 25.6 µs (25.4 µs–25.7 µs) |  |
| resolve: a stream of short messages, none seen before | time | 941 ns (927 ns–947 ns) |  |
| resolve: a message of 12 000 characters, a new string each call | time | 48.2 µs (48.1 µs–48.4 µs) |  |
| resolve: 5 000 placeholders | time | 3.2 ms (3.15 ms–3.62 ms) |  |
| resolve: nested 10 000 levels | time | 1.39 ms (1.25 ms–1.43 ms) |  |
| resolve: inline defaults nested 1 000 levels | time | 1.15 ms (1.09 ms–1.48 ms) |  |
| resolve: inline defaults nested 1 000 levels, each writing text | time | 1.73 ms (1.43 ms–1.79 ms) |  |
| resolve: a placeholder of 10 000 blanks | time | 185 µs (185 µs–187 µs) |  |
| resolve: a key with 10 000 blanks inside | time | 148 µs (148 µs–149 µs) |  |
| resolve: 1 000 placeholders that never close | time | 125 µs (121 µs–127 µs) |  |
| resolve: 5 000 options | time | 1.11 ms (1.09 ms–1.18 ms) |  |
| resolve: an option key of 50 000 characters | time | 774 µs (767 µs–779 µs) |  |
| resolve: wrapper props of 5 000 entries | time | 942 µs (932 µs–956 µs) |  |
| resolve: a value of 4 000 nodes, serialized | time | 350 µs (348 µs–353 µs) |  |
| resolve: one formatted number, no props | time | 1.53 µs (1.51 µs–1.55 µs) |  |
| resolve: a selection and a formatted number, props for the call | time | 3.31 µs (3.26 µs–3.37 µs) |  |
| resolve: a selection among 100 options | time | 459 ns (452 ns–461 ns) |  |
| resolve: 250 placeholders, a custom modifier reading its own option two levels deep | time | 478 µs (472 µs–515 µs) |  |
| cst: five catalogue messages | time | 16.5 µs (16.3 µs–16.6 µs) |  |
| cst: 5 000 placeholders | time | 2.8 ms (2.74 ms–2.92 ms) |  |
| cst: nested 250 levels | time | 221 µs (219 µs–224 µs) |  |
| createExtractor: five catalogue messages | time | 19.7 µs (19.6 µs–19.8 µs) |  |
| createExtractor: nested 250 levels | time | 219 µs (216 µs–222 µs) |  |

Passed; nothing was compared.
