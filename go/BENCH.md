## Benchmark of github.com/curly-message/parsers/go

Node v24.22.3, linux x64. A time is per run: the median of 20 samples, and the range of the samples without their fastest and slowest quarter.

| Row | Kind | 1.0.2 | |
|---|---|--:|---|
| dist/size: a program resolving one message, stripped | size | 2,252,962 B |  |
| dist/size, gzipped | size | 999,923 B |  |
| allocations: resolving five catalogue messages with a stand-in Intl | count | 21 |  |
| bytes allocated: resolving a short plain message | count | 32 |  |
| String calls: one value read by 100 placeholders | count | 1 |  |
| allocations: resolving a message that reports, told to OnReport | count | 5 |  |
| CurlyText calls: one Texter value read by 100 placeholders | count | 1 |  |
| allocations: one placeholder more reading wrapper props of 5 000 entries | count | 2 |  |
| allocations: one placeholder more composing alternating wrapper props over a caller's text | count | 5 |  |
| allocations: resolving a message with no placeholder | count | 0 |  |
| allocations: resolving a selection among 20 options | count | 2 |  |
| allocations: resolving an lt comparison among 20 keys | count | 3 |  |
| allocations: one placeholder more whose wrapper holds empty props | count | 2 |  |
| allocations: resolving a plural among category keys with a stand-in Intl | count | 2 |  |
| allocations: resolving a number between words | count | 2 |  |
| allocations: resolving a whole number between words | count | 2 |  |
| allocations: resolving a formatted number with a stand-in Intl | count | 3 |  |
| allocations: resolving a date with the parser's defaults with a stand-in Intl | count | 3 |  |
| resolve: five catalogue messages with a stand-in Intl, 1 000 times | time | 4.7 ms (4.68 ms–5.08 ms) |  |
| resolve: a short plain message, 10 000 times | time | 2.74 ms (2.71 ms–2.82 ms) |  |
| resolve: a plural among category keys with a stand-in Intl, 10 000 times | time | 5.65 ms (5.58 ms–5.69 ms) |  |
| resolve: a formatted number with a stand-in Intl, 10 000 times | time | 5.83 ms (5.81 ms–5.88 ms) |  |
| resolve: a plural with the parser's defaults with a stand-in Intl, 10 000 times | time | 5.67 ms (5.61 ms–5.7 ms) |  |
| resolve: a date with the parser's defaults with a stand-in Intl, 10 000 times | time | 4.86 ms (4.85 ms–4.9 ms) |  |
| resolve: a number between words, 10 000 times | time | 4.65 ms (4.61 ms–4.77 ms) |  |
| resolve: a whole number between words, 10 000 times | time | 3.22 ms (3.19 ms–3.31 ms) |  |
| resolve: a message with no placeholder, 10 000 times | time | 511 µs (505 µs–542 µs) |  |
| resolve: a selection among 20 options, 10 000 times | time | 5.52 ms (5.49 ms–5.53 ms) |  |
| resolve: an lt comparison among 20 keys, 10 000 times | time | 12.9 ms (12.8 ms–13 ms) |  |
| resolve: 10 placeholders whose wrapper holds empty props, 1 000 times | time | 6.27 ms (6.24 ms–6.33 ms) |  |
| resolve: 100 catalogue messages in turn, 10 000 times | time | 6.08 ms (6.05 ms–6.11 ms) |  |
| resolve: 100 000 catalogue messages in turn, each its own text, 10 000 times | time | 12.4 ms (12.1 ms–12.5 ms) |  |
| resolve: a host modifier reading its option, 10 000 times | time | 8.89 ms (8.79 ms–8.97 ms) |  |
| resolve: a message that reports, told to OnReport, 10 000 times | time | 7.19 ms (6.85 ms–7.27 ms) |  |
| resolve: a Texter value resolving a message, 10 000 times | time | 13.5 ms (13.1 ms–14.2 ms) |  |
| resolve: 5 000 placeholders, 10 times | time | 8.64 ms (8.61 ms–9.06 ms) |  |
| resolve: nested 10 000 levels, 10 times | time | 5.12 ms (5.06 ms–5.38 ms) |  |
| resolve: a placeholder of 10 000 blanks, 100 times | time | 8.54 ms (8.53 ms–8.57 ms) |  |
| resolve: a key with 10 000 blanks inside, 100 times | time | 6.69 ms (6.67 ms–6.8 ms) |  |
| resolve: 1 000 placeholders that never close, 10 times | time | 644 µs (628 µs–665 µs) |  |
| resolve: 5 000 options, 10 times | time | 2.96 ms (2.94 ms–3 ms) |  |
| resolve: an option key of 50 000 characters, 100 times | time | 43.2 ms (42.7 ms–43.4 ms) |  |
| resolve: wrapper props of 5 000 entries, 10 times | time | 5.97 ms (5.94 ms–6.21 ms) |  |
| resolve: 1 000 placeholders reading wrapper props of 5 000 entries, 10 times | time | 12.1 ms (11.9 ms–12.3 ms) |  |
| resolve: 100 000 nested inline defaults past the nesting limit, once | time | 37.2 ms (34.5 ms–40.3 ms) |  |
| resolve: a plain object of 5 000 members, 10 times | time | 17.9 ms (16.8 ms–18.3 ms) |  |
| resolve: a plain array of 5 000 structs, each written by encoding/json, 10 times | time | 102 ms (101 ms–103 ms) |  |
| resolve: an array nested 99 999 levels, once | time | 44.2 ms (43.7 ms–46.4 ms) |  |
| resolve: a struct of 1 000 fields, as fmt prints it, 10 times | time | 1 ms (984 µs–1.06 ms) |  |
| resolve: a DAG of 25 levels, given up at the node limit, 10 times | time | 294 ms (292 ms–295 ms) |  |
| resolve: a map of 5 000 array keys, as fmt prints it, 10 times | time | 59.4 ms (59.3 ms–59.8 ms) |  |
| resolve: a map of 10 000 keys of 256 numbers, as fmt prints it, 10 times | time | 1.25 s (1.24 s–1.25 s) |  |
| resolve: a map of 70 000 keys of 256 numbers, sorted, then refused past the text bound, once | time | 542 ms (535 ms–545 ms) |  |
| resolve: a map of 49 keys of 400 000 zero-size elements a method prints, sorted, once | time | 3.21 s (3.16 s–3.27 s) |  |
| resolve: a map of 50 keys of 400 000 zero-size elements a method prints, refused at the count, once | time | 524 ms (523 ms–524 ms) |  |
| resolve: a named slice shared over 21 levels, as fmt prints it, once | time | 374 ms (370 ms–377 ms) |  |
| resolve: 20 000 bytes of text around one placeholder, 100 times | time | 2.96 ms (2.91 ms–3.1 ms) |  |
| cst: five catalogue messages, 1 000 times | time | 22.4 ms (21.9 ms–22.7 ms) |  |
| cst: 5 000 placeholders, 10 times | time | 57.5 ms (49.7 ms–63.2 ms) |  |
| cst: nested 250 levels, 100 times | time | 31.3 ms (31 ms–31.6 ms) |  |
| cst: the encoding of a tree nested 100 000 levels, once | time | 58.4 ms (57.5 ms–60.4 ms) |  |

Passed; nothing was compared.
