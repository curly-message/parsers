## Benchmark of github.com/curly-message/parsers/go

Node v24.22.3, linux x64. A time is per run: the median of 20 samples, and the range of the samples without their fastest and slowest quarter.

| Row | Kind | 1.0.1 | |
|---|---|--:|---|
| dist/size: a program resolving one message, stripped | size | 2,244,770 B |  |
| dist/size, gzipped | size | 996,707 B |  |
| allocations: resolving five catalogue messages with a stand-in Intl | count | 77 |  |
| bytes allocated: resolving a short plain message | count | 360 |  |
| String calls: one value read by 100 placeholders | count | 1 |  |
| allocations: resolving a message that reports, told to OnReport | count | 6 |  |
| CurlyText calls: one Texter value read by 100 placeholders | count | 1 |  |
| allocations: one placeholder more reading wrapper props of 5 000 entries | count | 2 |  |
| allocations: one placeholder more composing alternating wrapper props over a caller's text | count | 8 |  |
| allocations: resolving a message with no placeholder | count | 0 |  |
| allocations: resolving a selection among 20 options | count | 8 |  |
| allocations: resolving an lt comparison among 20 keys | count | 10 |  |
| allocations: one placeholder more whose wrapper holds empty props | count | 4 |  |
| allocations: resolving a plural among category keys with a stand-in Intl | count | 15 |  |
| allocations: resolving a number between words | count | 7 |  |
| resolve: five catalogue messages with a stand-in Intl, 1 000 times | time | 8.83 ms (8.73 ms–8.99 ms) |  |
| resolve: a short plain message, 10 000 times | time | 4.04 ms (4.01 ms–4.25 ms) |  |
| resolve: a plural among category keys with a stand-in Intl, 10 000 times | time | 16.6 ms (16.3 ms–16.7 ms) |  |
| resolve: a number between words, 10 000 times | time | 6.05 ms (5.7 ms–6.19 ms) |  |
| resolve: a message with no placeholder, 10 000 times | time | 521 µs (508 µs–536 µs) |  |
| resolve: a selection among 20 options, 10 000 times | time | 8.34 ms (7.95 ms–8.51 ms) |  |
| resolve: an lt comparison among 20 keys, 10 000 times | time | 16.7 ms (16.5 ms–16.9 ms) |  |
| resolve: 10 placeholders whose wrapper holds empty props, 1 000 times | time | 8.74 ms (8.32 ms–8.9 ms) |  |
| resolve: 100 catalogue messages in turn, 10 000 times | time | 9.5 ms (9.38 ms–9.76 ms) |  |
| resolve: 100 000 catalogue messages in turn, each its own text, 10 000 times | time | 15.7 ms (15.2 ms–16.2 ms) |  |
| resolve: a host modifier reading its option, 10 000 times | time | 8.81 ms (8.73 ms–8.91 ms) |  |
| resolve: a message that reports, told to OnReport, 10 000 times | time | 6.71 ms (6.64 ms–6.83 ms) |  |
| resolve: a Texter value resolving a message, 10 000 times | time | 13.3 ms (13.1 ms–13.6 ms) |  |
| resolve: 5 000 placeholders, 10 times | time | 7.95 ms (7.85 ms–8.42 ms) |  |
| resolve: nested 10 000 levels, 10 times | time | 5.18 ms (5.03 ms–5.33 ms) |  |
| resolve: a placeholder of 10 000 blanks, 100 times | time | 8.56 ms (8.52 ms–8.58 ms) |  |
| resolve: a key with 10 000 blanks inside, 100 times | time | 6.68 ms (6.65 ms–6.7 ms) |  |
| resolve: 1 000 placeholders that never close, 10 times | time | 662 µs (642 µs–733 µs) |  |
| resolve: 5 000 options, 10 times | time | 3.05 ms (3.01 ms–3.15 ms) |  |
| resolve: an option key of 50 000 characters, 100 times | time | 38.7 ms (38.4 ms–39.2 ms) |  |
| resolve: wrapper props of 5 000 entries, 10 times | time | 6.01 ms (5.92 ms–6.11 ms) |  |
| resolve: 1 000 placeholders reading wrapper props of 5 000 entries, 10 times | time | 12.2 ms (12.1 ms–12.3 ms) |  |
| resolve: 100 000 nested inline defaults past the nesting limit, once | time | 35.3 ms (32.9 ms–36.9 ms) |  |
| resolve: a plain object of 5 000 members, 10 times | time | 23.4 ms (23.3 ms–23.6 ms) |  |
| resolve: a plain array of 5 000 structs, each written by encoding/json, 10 times | time | 102 ms (102 ms–103 ms) |  |
| resolve: an array nested 99 999 levels, once | time | 48.9 ms (46 ms–52.3 ms) |  |
| resolve: a struct of 1 000 fields, as fmt prints it, 10 times | time | 1.01 ms (1 ms–1.03 ms) |  |
| resolve: a DAG of 25 levels, given up at the node limit, 10 times | time | 299 ms (298 ms–300 ms) |  |
| resolve: a map of 5 000 array keys, as fmt prints it, 10 times | time | 59.3 ms (59 ms–59.5 ms) |  |
| resolve: a map of 10 000 keys of 256 numbers, as fmt prints it, 10 times | time | 1.2 s (1.19 s–1.21 s) |  |
| resolve: a map of 70 000 keys of 256 numbers, sorted, then refused past the text bound, once | time | 517 ms (516 ms–523 ms) |  |
| resolve: a map of 49 keys of 400 000 zero-size elements a method prints, sorted, once | time | 3.33 s (3.27 s–3.36 s) |  |
| resolve: a map of 50 keys of 400 000 zero-size elements a method prints, refused at the count, once | time | 512 ms (511 ms–512 ms) |  |
| resolve: a named slice shared over 21 levels, as fmt prints it, once | time | 383 ms (379 ms–386 ms) |  |
| resolve: 20 000 bytes of text around one placeholder, 100 times | time | 2.5 ms (2.4 ms–2.55 ms) |  |
| cst: five catalogue messages, 1 000 times | time | 22.9 ms (22.4 ms–23.1 ms) |  |
| cst: 5 000 placeholders, 10 times | time | 55.3 ms (48.8 ms–59.3 ms) |  |
| cst: nested 250 levels, 100 times | time | 32.2 ms (31.7 ms–32.8 ms) |  |
| cst: the encoding of a tree nested 100 000 levels, once | time | 57.8 ms (57.3 ms–58.9 ms) |  |

Passed; nothing was compared.
