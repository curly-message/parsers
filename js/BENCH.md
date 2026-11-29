## Benchmark of @curly-message/parser

Node v24.22.3, linux x64. A time is per run: the median of 20 samples, and the range of the samples without their fastest and slowest quarter.

| Row | Kind | 3.2.2 | |
|---|---|--:|---|
| dist/index.js | size | 18,512 B |  |
| dist/index.js, gzipped | size | 7,374 B |  |
| payload reads: resolving five catalogue messages | count | 22 |  |
| props reads: 100 placeholders of each of three modifiers over one props slice of 1 000 entries | count | 900,300 |  |
| checker: instantiations of resolve calls against a payload type of 20 keys | count | 832 |  |
| resolve: five catalogue messages | time | 12.9 µs (12.4 µs–21.2 µs) |  |
| resolve: five catalogue messages of plain text | time | 463 ns (440 ns–472 ns) |  |
| resolve: five catalogue messages, compiled | time | 16.6 µs (12 µs–20.8 µs) |  |
| resolve: 2 000 catalogue messages, more than a parser keeps | time | 10.8 ms (10.7 ms–11.2 ms) |  |
| resolve: 2 000 catalogue messages, compiled | time | 6.73 ms (5.97 ms–16.1 ms) |  |
| resolve: five catalogue messages, each new to the parser | time | 27.5 µs (26.2 µs–32.7 µs) |  |
| resolve: a stream of short messages, none seen before | time | 1.02 µs (988 ns–1.03 µs) |  |
| resolve: a message of 12 000 characters, a new string each call | time | 30.7 µs (29.9 µs–31.1 µs) |  |
| resolve: 5 000 placeholders | time | 2.95 ms (2.89 ms–3.08 ms) |  |
| resolve: nested 10 000 levels | time | 1.66 ms (1.53 ms–1.71 ms) |  |
| resolve: inline defaults nested 1 000 levels | time | 891 µs (858 µs–917 µs) |  |
| resolve: inline defaults nested 1 000 levels, each writing text | time | 1.19 ms (1.17 ms–1.23 ms) |  |
| resolve: a placeholder of 10 000 blanks | time | 179 µs (178 µs–180 µs) |  |
| resolve: a key with 10 000 blanks inside | time | 159 µs (159 µs–161 µs) |  |
| resolve: 1 000 placeholders that never close | time | 129 µs (126 µs–132 µs) |  |
| resolve: 5 000 options | time | 719 µs (714 µs–735 µs) |  |
| resolve: an option key of 50 000 characters | time | 827 µs (813 µs–837 µs) |  |
| resolve: wrapper props of 5 000 entries | time | 633 µs (620 µs–656 µs) |  |
| resolve: a value of 4 000 nodes, serialized | time | 182 µs (181 µs–184 µs) |  |
| resolve: one formatted number, no props | time | 1.42 µs (1.35 µs–2.49 µs) |  |
| resolve: a selection and a formatted number, props for the call | time | 3.03 µs (2.5 µs–3.16 µs) |  |
| resolve: a selection among 100 options | time | 509 ns (499 ns–530 ns) |  |
| resolve: 250 placeholders, a custom modifier reading its own option two levels deep | time | 620 µs (341 µs–690 µs) |  |
| cst: five catalogue messages | time | 11.4 µs (11 µs–11.5 µs) |  |
| cst: 5 000 placeholders | time | 2.47 ms (2.37 ms–3.09 ms) |  |
| cst: nested 250 levels | time | 155 µs (154 µs–157 µs) |  |
| createExtractor: five catalogue messages | time | 14.5 µs (14.4 µs–14.7 µs) |  |
| createExtractor: nested 250 levels | time | 142 µs (139 µs–145 µs) |  |

Passed; nothing was compared.
