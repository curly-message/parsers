## Benchmark of @curly-message/parser

Node v24.22.3, linux x64. A time is per run: the median of 20 samples, and the range of the samples without their fastest and slowest quarter.

| Row | Kind | 3.2.1 | |
|---|---|--:|---|
| dist/index.js | size | 18,512 B |  |
| dist/index.js, gzipped | size | 7,369 B |  |
| payload reads: resolving five catalogue messages | count | 22 |  |
| props reads: 100 placeholders of each of three modifiers over one props slice of 1 000 entries | count | 900,300 |  |
| checker: instantiations of resolve calls against a payload type of 20 keys | count | 832 |  |
| resolve: five catalogue messages | time | 14.4 µs (13.1 µs–19.7 µs) |  |
| resolve: five catalogue messages of plain text | time | 515 ns (492 ns–572 ns) |  |
| resolve: five catalogue messages, compiled | time | 14.5 µs (13.2 µs–25.6 µs) |  |
| resolve: 2 000 catalogue messages, more than a parser keeps | time | 11.9 ms (11.2 ms–14.4 ms) |  |
| resolve: 2 000 catalogue messages, compiled | time | 7.76 ms (5.82 ms–13 ms) |  |
| resolve: five catalogue messages, each new to the parser | time | 32.8 µs (30.7 µs–55.8 µs) |  |
| resolve: a stream of short messages, none seen before | time | 1.09 µs (1.04 µs–1.14 µs) |  |
| resolve: a message of 12 000 characters, a new string each call | time | 33.7 µs (32.1 µs–36.8 µs) |  |
| resolve: 5 000 placeholders | time | 3.1 ms (2.9 ms–3.35 ms) |  |
| resolve: nested 10 000 levels | time | 1.82 ms (1.71 ms–1.89 ms) |  |
| resolve: inline defaults nested 1 000 levels | time | 1.08 ms (953 µs–1.29 ms) |  |
| resolve: inline defaults nested 1 000 levels, each writing text | time | 1.47 ms (1.33 ms–1.55 ms) |  |
| resolve: a placeholder of 10 000 blanks | time | 198 µs (194 µs–205 µs) |  |
| resolve: a key with 10 000 blanks inside | time | 180 µs (174 µs–190 µs) |  |
| resolve: 1 000 placeholders that never close | time | 148 µs (138 µs–152 µs) |  |
| resolve: 5 000 options | time | 814 µs (773 µs–878 µs) |  |
| resolve: an option key of 50 000 characters | time | 899 µs (884 µs–941 µs) |  |
| resolve: wrapper props of 5 000 entries | time | 746 µs (713 µs–780 µs) |  |
| resolve: a value of 4 000 nodes, serialized | time | 202 µs (191 µs–212 µs) |  |
| resolve: one formatted number, no props | time | 1.64 µs (1.49 µs–1.81 µs) |  |
| resolve: a selection and a formatted number, props for the call | time | 2.73 µs (2.56 µs–3.14 µs) |  |
| resolve: a selection among 100 options | time | 591 ns (564 ns–616 ns) |  |
| resolve: 250 placeholders, a custom modifier reading its own option two levels deep | time | 561 µs (352 µs–943 µs) |  |
| cst: five catalogue messages | time | 13.3 µs (12.9 µs–13.5 µs) |  |
| cst: 5 000 placeholders | time | 2.69 ms (1.93 ms–3.77 ms) |  |
| cst: nested 250 levels | time | 173 µs (166 µs–201 µs) |  |
| createExtractor: five catalogue messages | time | 16.8 µs (15.9 µs–17.4 µs) |  |
| createExtractor: nested 250 levels | time | 162 µs (150 µs–171 µs) |  |

Passed; nothing was compared.
