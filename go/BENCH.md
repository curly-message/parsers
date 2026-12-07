## Benchmark of github.com/curly-message/parsers/go

Node v24.22.3, linux x64. A time is per run: the median of 20 samples, and the range of the samples without their fastest and slowest quarter.

| Row | Kind | 1.1.0 | |
|---|---|--:|---|
| dist/size: a program resolving one message, stripped | size | 2,252,962 B |  |
| dist/size, gzipped | size | 999,917 B |  |
| allocations: resolving five catalogue messages with a stand-in Intl | count | 21 |  |
| bytes allocated: resolving a short plain message | count | 32 |  |
| String calls: one value read by 100 placeholders | count | 1 |  |
| allocations: resolving a message that reports, told to OnReport | count | 5 |  |
| CurlyText calls: one Texter value read by 100 placeholders | count | 1 |  |
| allocations: one placeholder more reading wrapper props of 5 000 entries | count | 2 |  |
| allocations: one placeholder more composing alternating wrapper props over a caller's text | count | 5 |  |
| allocations: resolving each of the 10 000 typical messages of tests/kept.json once, each kept, with a stand-in Intl | count | 33,750 |  |
| allocations: resolving a message with no placeholder | count | 0 |  |
| allocations: resolving a selection among 20 options | count | 2 |  |
| allocations: resolving an lt comparison among 20 keys | count | 3 |  |
| allocations: one placeholder more whose wrapper holds empty props | count | 2 |  |
| allocations: resolving a plural among category keys with a stand-in Intl | count | 2 |  |
| allocations: resolving a number between words | count | 2 |  |
| allocations: resolving a whole number between words | count | 2 |  |
| allocations: resolving a formatted number with a stand-in Intl | count | 3 |  |
| allocations: resolving a date with the parser's defaults with a stand-in Intl | count | 3 |  |
| resolve: five catalogue messages with a stand-in Intl, 1 000 times | time | 4.68 ms (4.65 ms–4.96 ms) |  |
| resolve: a short plain message, 10 000 times | time | 2.74 ms (2.74 ms–2.75 ms) |  |
| resolve: a plural among category keys with a stand-in Intl, 10 000 times | time | 5.66 ms (5.61 ms–5.71 ms) |  |
| resolve: a formatted number with a stand-in Intl, 10 000 times | time | 5.52 ms (5.49 ms–5.62 ms) |  |
| resolve: a plural with the parser's defaults with a stand-in Intl, 10 000 times | time | 5.65 ms (5.64 ms–5.69 ms) |  |
| resolve: a date with the parser's defaults with a stand-in Intl, 10 000 times | time | 4.92 ms (4.9 ms–4.98 ms) |  |
| resolve: a number between words, 10 000 times | time | 4.54 ms (4.53 ms–4.57 ms) |  |
| resolve: a whole number between words, 10 000 times | time | 3.15 ms (3.15 ms–3.17 ms) |  |
| resolve: a message with no placeholder, 10 000 times | time | 512 µs (509 µs–534 µs) |  |
| resolve: a selection among 20 options, 10 000 times | time | 5.48 ms (5.47 ms–5.51 ms) |  |
| resolve: an lt comparison among 20 keys, 10 000 times | time | 13 ms (13 ms–13 ms) |  |
| resolve: 10 placeholders whose wrapper holds empty props, 1 000 times | time | 6.24 ms (6.2 ms–6.28 ms) |  |
| resolve: 100 catalogue messages in turn, 10 000 times | time | 6 ms (5.96 ms–6.02 ms) |  |
| resolve: 100 000 catalogue messages in turn, each its own text, 10 000 times | time | 12 ms (11.8 ms–12.7 ms) |  |
| resolve: the 10 000 typical messages of tests/kept.json in turn, each kept, with a stand-in Intl, 10 000 times | time | 7.77 ms (7.74 ms–8.45 ms) |  |
| resolve: a host modifier reading its option, 10 000 times | time | 8.6 ms (8.51 ms–8.77 ms) |  |
| resolve: a message that reports, told to OnReport, 10 000 times | time | 6.96 ms (6.69 ms–7.09 ms) |  |
| resolve: a Texter value resolving a message, 10 000 times | time | 13.2 ms (12.8 ms–13.5 ms) |  |
| resolve: 5 000 placeholders, 10 times | time | 8.5 ms (8.46 ms–8.55 ms) |  |
| resolve: nested 10 000 levels, 10 times | time | 5.77 ms (5.57 ms–6.34 ms) |  |
| resolve: a placeholder of 10 000 blanks, 100 times | time | 8.55 ms (8.53 ms–8.58 ms) |  |
| resolve: a key with 10 000 blanks inside, 100 times | time | 6.66 ms (6.66 ms–6.69 ms) |  |
| resolve: 1 000 placeholders that never close, 10 times | time | 664 µs (644 µs–677 µs) |  |
| resolve: 5 000 options, 10 times | time | 3 ms (2.98 ms–3.01 ms) |  |
| resolve: an option key of 50 000 characters, 100 times | time | 41.9 ms (41.6 ms–42 ms) |  |
| resolve: wrapper props of 5 000 entries, 10 times | time | 6.03 ms (5.97 ms–6.14 ms) |  |
| resolve: 1 000 placeholders reading wrapper props of 5 000 entries, 10 times | time | 12.5 ms (12.3 ms–12.6 ms) |  |
| resolve: 100 000 nested inline defaults past the nesting limit, once | time | 37.2 ms (34.8 ms–40.4 ms) |  |
| resolve: a plain object of 5 000 members, 10 times | time | 17.9 ms (16.8 ms–18.1 ms) |  |
| resolve: a plain array of 5 000 structs, each written by encoding/json, 10 times | time | 101 ms (100 ms–102 ms) |  |
| resolve: an array nested 99 999 levels, once | time | 45.2 ms (44.5 ms–48.7 ms) |  |
| resolve: a struct of 1 000 fields, as fmt prints it, 10 times | time | 978 µs (948 µs–1.01 ms) |  |
| resolve: a DAG of 25 levels, given up at the node limit, 10 times | time | 294 ms (293 ms–295 ms) |  |
| resolve: a map of 5 000 array keys, as fmt prints it, 10 times | time | 59.6 ms (59.3 ms–59.7 ms) |  |
| resolve: a map of 10 000 keys of 256 numbers, as fmt prints it, 10 times | time | 1.24 s (1.24 s–1.24 s) |  |
| resolve: a map of 70 000 keys of 256 numbers, sorted, then refused past the text bound, once | time | 559 ms (547 ms–568 ms) |  |
| resolve: a map of 49 keys of 400 000 zero-size elements a method prints, sorted, once | time | 3.2 s (3.17 s–3.26 s) |  |
| resolve: a map of 50 keys of 400 000 zero-size elements a method prints, refused at the count, once | time | 524 ms (523 ms–525 ms) |  |
| resolve: a named slice shared over 21 levels, as fmt prints it, once | time | 383 ms (377 ms–390 ms) |  |
| resolve: 20 000 bytes of text around one placeholder, 100 times | time | 2.82 ms (2.77 ms–2.9 ms) |  |
| cst: five catalogue messages, 1 000 times | time | 22.7 ms (22.3 ms–23 ms) |  |
| cst: 5 000 placeholders, 10 times | time | 57.9 ms (53.3 ms–61.7 ms) |  |
| cst: nested 250 levels, 100 times | time | 31.9 ms (31.7 ms–33 ms) |  |
| cst: the encoding of a tree nested 100 000 levels, once | time | 58.9 ms (58.7 ms–59.2 ms) |  |

Passed; nothing was compared.
