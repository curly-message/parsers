## Benchmark of github.com/curly-message/parsers/go

Node v24.24.0, linux x64. A time is per run: the median of 20 samples, and the range of the samples without their fastest and slowest quarter.

| Row | Kind | 1.2.0 | |
|---|---|--:|---|
| dist/size: a program resolving one message, stripped | size | 2,257,058 B |  |
| dist/size, gzipped | size | 1,000,242 B |  |
| allocations: resolving five catalogue messages with a stand-in Intl | count | 21 |  |
| bytes allocated: resolving a short plain message | count | 32 |  |
| String calls: one value read by 100 placeholders | count | 1 |  |
| allocations: resolving a message that reports, told to OnReport | count | 5 |  |
| CurlyText calls: one Texter value read by 100 placeholders | count | 1 |  |
| allocations: one placeholder more reading wrapper props of 5 000 entries | count | 2 |  |
| allocations: one placeholder more composing alternating wrapper props over a caller's text | count | 5 |  |
| allocations: resolving each of the 10 000 typical messages of tests/kept.json once, each kept, with a stand-in Intl | count | 33,750 |  |
| allocations: the selectors of five catalogue messages | count | 33 |  |
| allocations: resolving a message with no placeholder | count | 0 |  |
| allocations: resolving a selection among 20 options | count | 2 |  |
| allocations: resolving an lt comparison among 20 keys | count | 3 |  |
| allocations: one placeholder more whose wrapper holds empty props | count | 2 |  |
| allocations: resolving a plural among category keys with a stand-in Intl | count | 2 |  |
| allocations: resolving a number between words | count | 2 |  |
| allocations: resolving a whole number between words | count | 2 |  |
| allocations: resolving a formatted number with a stand-in Intl | count | 3 |  |
| allocations: resolving a date with the parser's defaults with a stand-in Intl | count | 3 |  |
| resolve: five catalogue messages with a stand-in Intl, 1 000 times | time | 4.8 ms (4.74 ms–5.08 ms) |  |
| resolve: a short plain message, 10 000 times | time | 2.78 ms (2.73 ms–2.84 ms) |  |
| resolve: a plural among category keys with a stand-in Intl, 10 000 times | time | 5.76 ms (5.69 ms–5.8 ms) |  |
| resolve: a formatted number with a stand-in Intl, 10 000 times | time | 5.61 ms (5.6 ms–5.64 ms) |  |
| resolve: a plural with the parser's defaults with a stand-in Intl, 10 000 times | time | 5.78 ms (5.76 ms–5.8 ms) |  |
| resolve: a date with the parser's defaults with a stand-in Intl, 10 000 times | time | 4.96 ms (4.94 ms–4.98 ms) |  |
| resolve: a number between words, 10 000 times | time | 4.56 ms (4.52 ms–4.61 ms) |  |
| resolve: a whole number between words, 10 000 times | time | 3.18 ms (3.17 ms–3.23 ms) |  |
| resolve: a message with no placeholder, 10 000 times | time | 521 µs (511 µs–545 µs) |  |
| resolve: a selection among 20 options, 10 000 times | time | 5.52 ms (5.5 ms–5.54 ms) |  |
| resolve: an lt comparison among 20 keys, 10 000 times | time | 13.2 ms (13.2 ms–13.3 ms) |  |
| resolve: 10 placeholders whose wrapper holds empty props, 1 000 times | time | 6.4 ms (6.37 ms–6.43 ms) |  |
| resolve: 100 catalogue messages in turn, 10 000 times | time | 6.19 ms (6.11 ms–6.26 ms) |  |
| resolve: 100 000 catalogue messages in turn, each its own text, 10 000 times | time | 12.2 ms (12 ms–12.5 ms) |  |
| resolve: the 10 000 typical messages of tests/kept.json in turn, each kept, with a stand-in Intl, 10 000 times | time | 8.08 ms (8.05 ms–8.31 ms) |  |
| resolve: a host modifier reading its option, 10 000 times | time | 8.92 ms (8.83 ms–9.01 ms) |  |
| resolve: a message that reports, told to OnReport, 10 000 times | time | 7.15 ms (6.85 ms–7.28 ms) |  |
| resolve: a Texter value resolving a message, 10 000 times | time | 13.9 ms (13.5 ms–14.3 ms) |  |
| resolve: 5 000 placeholders, 10 times | time | 8.02 ms (7.97 ms–8.42 ms) |  |
| resolve: nested 10 000 levels, 10 times | time | 5.41 ms (5.37 ms–5.52 ms) |  |
| resolve: a placeholder of 10 000 blanks, 100 times | time | 8.87 ms (8.85 ms–8.9 ms) |  |
| resolve: a key with 10 000 blanks inside, 100 times | time | 6.69 ms (6.68 ms–6.71 ms) |  |
| resolve: 1 000 placeholders that never close, 10 times | time | 687 µs (666 µs–704 µs) |  |
| resolve: 5 000 options, 10 times | time | 3.13 ms (3.1 ms–3.18 ms) |  |
| resolve: an option key of 50 000 characters, 100 times | time | 41.6 ms (40.4 ms–41.9 ms) |  |
| resolve: wrapper props of 5 000 entries, 10 times | time | 6.09 ms (6.05 ms–6.25 ms) |  |
| resolve: 1 000 placeholders reading wrapper props of 5 000 entries, 10 times | time | 12.5 ms (12.3 ms–12.6 ms) |  |
| resolve: 100 000 nested inline defaults past the nesting limit, once | time | 36.7 ms (35.8 ms–37.7 ms) |  |
| resolve: a plain object of 5 000 members, 10 times | time | 18.5 ms (17.5 ms–18.7 ms) |  |
| resolve: a plain array of 5 000 structs, each written by encoding/json, 10 times | time | 103 ms (103 ms–104 ms) |  |
| resolve: an array nested 99 999 levels, once | time | 52 ms (47.8 ms–55.6 ms) |  |
| resolve: a struct of 1 000 fields, as fmt prints it, 10 times | time | 949 µs (936 µs–984 µs) |  |
| resolve: a DAG of 25 levels, given up at the node limit, 10 times | time | 300 ms (298 ms–302 ms) |  |
| resolve: a map of 5 000 array keys, as fmt prints it, 10 times | time | 59.8 ms (59.5 ms–60 ms) |  |
| resolve: a map of 10 000 keys of 256 numbers, as fmt prints it, 10 times | time | 1.25 s (1.25 s–1.25 s) |  |
| resolve: a map of 70 000 keys of 256 numbers, sorted, then refused past the text bound, once | time | 565 ms (556 ms–576 ms) |  |
| resolve: a map of 49 keys of 400 000 zero-size elements a method prints, sorted, once | time | 3.17 s (3.08 s–3.21 s) |  |
| resolve: a map of 50 keys of 400 000 zero-size elements a method prints, refused at the count, once | time | 524 ms (523 ms–525 ms) |  |
| resolve: a named slice shared over 21 levels, as fmt prints it, once | time | 380 ms (373 ms–382 ms) |  |
| resolve: 20 000 bytes of text around one placeholder, 100 times | time | 2.62 ms (2.57 ms–2.78 ms) |  |
| selectors: five catalogue messages, 1 000 times | time | 5.93 ms (5.5 ms–5.99 ms) |  |
| selectors: 5 000 options, a selection in each, 10 times | time | 53.8 ms (53.4 ms–54.5 ms) |  |
| cst: five catalogue messages, 1 000 times | time | 23.8 ms (23.1 ms–24.7 ms) |  |
| cst: 5 000 placeholders, 10 times | time | 60.4 ms (57.6 ms–63.5 ms) |  |
| cst: nested 250 levels, 100 times | time | 32.8 ms (32.3 ms–33.6 ms) |  |
| cst: the encoding of a tree nested 100 000 levels, once | time | 59.4 ms (58.9 ms–62.7 ms) |  |

Passed; nothing was compared.
