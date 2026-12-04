## Benchmark of @curly-message/parser

Node v24.22.3, linux x64. A time is per run: the median of 20 samples, and the range of the samples without their fastest and slowest quarter.

| Row | Kind | 4.0.0 | |
|---|---|--:|---|
| dist/index.js | size | 24,663 B |  |
| dist/index.js, gzipped | size | 9,550 B |  |
| payload reads: resolving five catalogue messages | count | 22 |  |
| props reads: 100 placeholders of each of three modifiers over one props slice of 1 000 entries | count | 900,300 |  |
| checker: instantiations of resolve calls against a payload type of 20 keys | count | 832 |  |
| resolve: five catalogue messages | time | 10 µs (9.92 µs–10.1 µs) |  |
| resolve: five catalogue messages of plain text | time | 595 ns (574 ns–604 ns) |  |
| resolve: five catalogue messages, compiled | time | 8.92 µs (8.86 µs–8.95 µs) |  |
| resolve: one placeholder, again | time | 229 ns (226 ns–232 ns) |  |
| resolve: one placeholder, a configured parser, again | time | 222 ns (221 ns–235 ns) |  |
| resolve: one placeholder, a parser with 50 registered modifiers, again | time | 223 ns (222 ns–228 ns) |  |
| resolve: a selection, again | time | 392 ns (389 ns–395 ns) |  |
| resolve: a plural selection, again | time | 1.09 µs (1.09 µs–1.1 µs) |  |
| resolve: an ordinal selection, again | time | 1.28 µs (1.26 µs–1.3 µs) |  |
| resolve: a plural selection, a host's plural, again | time | 2.45 µs (2.44 µs–2.48 µs) |  |
| resolve: a plural selection among 40 options, exact match | time | 553 ns (548 ns–559 ns) |  |
| resolve: a formatted number, again | time | 1.5 µs (1.48 µs–1.51 µs) |  |
| resolve: a formatted date, again | time | 3.09 µs (3.05 µs–3.14 µs) |  |
| resolve: a numeric comparison, again | time | 968 ns (966 ns–972 ns) |  |
| resolve: a custom modifier with two options, again | time | 1.35 µs (1.33 µs–1.38 µs) |  |
| resolve: a formatted number, props for the call, again | time | 2.89 µs (2.88 µs–2.92 µs) |  |
| resolve: a formatted number, parser defaults, again | time | 2.09 µs (2.08 µs–2.11 µs) |  |
| resolve: a currency amount, parser defaults, again | time | 1.97 µs (1.96 µs–2.01 µs) |  |
| resolve: a formatted date, parser defaults, again | time | 3.75 µs (3.73 µs–3.77 µs) |  |
| resolve: a relative time, parser defaults, again | time | 5.93 µs (5.88 µs–5.99 µs) |  |
| resolve: a plural selection, parser defaults, again | time | 1.78 µs (1.76 µs–1.8 µs) |  |
| resolve: an ordinal selection, parser defaults, again | time | 1.86 µs (1.85 µs–1.88 µs) |  |
| createParser: defaults for a number and a date | time | 970 ns (963 ns–1.01 µs) |  |
| createParser: defaults for a number and a date, then one formatted number | time | 6.41 µs (6.36 µs–6.62 µs) |  |
| resolve: 2 000 catalogue messages, more than a parser keeps | time | 12.7 ms (12.3 ms–13.6 ms) |  |
| resolve: 2 000 catalogue messages, compiled | time | 4.29 ms (4.22 ms–4.51 ms) |  |
| resolve: five catalogue messages, each new to the parser | time | 27.2 µs (27 µs–27.6 µs) |  |
| resolve: a stream of short messages, none seen before | time | 1.15 µs (1.15 µs–1.16 µs) |  |
| resolve: a message of 12 000 characters, a new string each call | time | 48.5 µs (48.2 µs–49.1 µs) |  |
| resolve: 5 000 placeholders | time | 3.29 ms (3.23 ms–3.61 ms) |  |
| resolve: nested 10 000 levels | time | 1.4 ms (1.25 ms–1.5 ms) |  |
| resolve: inline defaults nested 1 000 levels | time | 1.09 ms (1.07 ms–1.12 ms) |  |
| resolve: inline defaults nested 1 000 levels, each writing text | time | 1.44 ms (1.42 ms–1.74 ms) |  |
| resolve: a placeholder of 10 000 blanks | time | 185 µs (184 µs–192 µs) |  |
| resolve: a key with 10 000 blanks inside | time | 149 µs (148 µs–150 µs) |  |
| resolve: 1 000 placeholders that never close | time | 122 µs (121 µs–122 µs) |  |
| resolve: 5 000 options | time | 1.08 ms (1.06 ms–1.14 ms) |  |
| resolve: an option key of 50 000 characters | time | 781 µs (771 µs–793 µs) |  |
| resolve: wrapper props of 5 000 entries | time | 940 µs (936 µs–946 µs) |  |
| resolve: a value of 4 000 nodes, serialized | time | 343 µs (340 µs–345 µs) |  |
| resolve: one formatted number, no props | time | 1.47 µs (1.44 µs–1.49 µs) |  |
| resolve: a selection and a formatted number, props for the call | time | 3.35 µs (3.28 µs–3.75 µs) |  |
| resolve: a selection among 100 options | time | 451 ns (443 ns–460 ns) |  |
| resolve: 250 placeholders, a custom modifier reading its own option two levels deep | time | 470 µs (464 µs–975 µs) |  |
| cst: five catalogue messages | time | 16.4 µs (16.4 µs–16.5 µs) |  |
| cst: 5 000 placeholders | time | 2.9 ms (2.85 ms–4.63 ms) |  |
| cst: nested 250 levels | time | 226 µs (222 µs–234 µs) |  |
| createExtractor: five catalogue messages | time | 19.4 µs (19.2 µs–19.4 µs) |  |
| createExtractor: nested 250 levels | time | 215 µs (214 µs–222 µs) |  |

Passed; nothing was compared.
