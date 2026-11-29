## Benchmark of curly-message/parser

Node v24.22.3, linux x64. A time is per run: the median of 20 samples, and the range of the samples without their fastest and slowest quarter.

| Row | Kind | 1.0.1 | |
|---|---|--:|---|
| src/ | size | 323,446 B |  |
| src/, gzipped | size | 76,981 B |  |
| host calls: resolving five catalogue messages over objects | count | 4 |  |
| modifier calls: resolving the catalogue and three messages a host modifier is on | count | 10 |  |
| bytes marked: 10 numbers taking turns between two wrappers, over a fraction digit option padded with 1 MiB of medium mathematical spaces | count | 2,228,138 |  |
| characters read: a number and a date of a value padded with 24 000 no-break spaces a side | count | 12 |  |
| peak bytes of the resolution: 50 numbers over wrappers each with a fraction digit option listing one text of 1 MiB twenty times | count | 20,993,880 |  |
| resolve: five catalogue messages, x 10 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 1.32 ms (1.24 ms–1.33 ms) |  |
| resolve: 5 000 placeholders, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 17.5 ms (17.4 ms–17.8 ms) |  |
| resolve: nested 10 000 levels, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 5.07 ms (5 ms–5.11 ms) |  |
| resolve: a fallback chain nested 10 000 levels, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 49 ms (48.7 ms–49.4 ms) |  |
| resolve: a placeholder of 10 000 blanks, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 939 µs (927 µs–951 µs) |  |
| resolve: a key with 10 000 blanks inside, x 10 (PHP 8.4.28, opcache on, JIT off) | time | 213 µs (210 µs–214 µs) |  |
| resolve: 1 000 placeholders that never close, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 534 µs (531 µs–541 µs) |  |
| resolve: 5 000 options, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 6.18 ms (6.14 ms–6.22 ms) |  |
| resolve: 5 000 placeholders in a fiber, beside 250 suspended holding options, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 29.8 ms (29.8 ms–29.9 ms) |  |
| resolve: an option key of 50 000 bytes, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 107 µs (103 µs–115 µs) |  |
| resolve: wrapper props of 5 000 entries, x 10 (PHP 8.4.28, opcache on, JIT off) | time | 116 µs (109 µs–124 µs) |  |
| resolve: 1 000 placeholders over props of 5 000 entries in a wrapper and in the call, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 7.58 ms (7.54 ms–7.69 ms) |  |
| resolve: 500 keys, each wrapped with a property of its own, over props of 1 000 entries in the call, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 3.4 ms (3.39 ms–3.41 ms) |  |
| resolve: 5 000 keys beginning with NUL, over an object of 5 000 entries, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 17.7 ms (17.5 ms–17.8 ms) |  |
| resolve: 1 000 comparisons of text outside ASCII, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 11.1 ms (11 ms–11.3 ms) |  |
| resolve: 1 000 numeric comparisons, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 11.8 ms (11.8 ms–11.9 ms) |  |
| resolve: a selection among 100 options, the last selected, x 1000 (PHP 8.4.28, opcache on, JIT off) | time | 177 ms (175 ms–178 ms) |  |
| resolve: an ordered comparison over 100 keys out of order, x 1000 (PHP 8.4.28, opcache on, JIT off) | time | 201 ms (201 ms–202 ms) |  |
| resolve: a message with no placeholder, x 10000 (PHP 8.4.28, opcache on, JIT off) | time | 5.27 ms (5.24 ms–5.33 ms) |  |
| resolve: a message with one bare placeholder, x 10000 (PHP 8.4.28, opcache on, JIT off) | time | 46.2 ms (45.6 ms–46.8 ms) |  |
| resolve: a list of 1 000 records, serialized, x 10 (PHP 8.4.28, opcache on, JIT off) | time | 54 ms (53.3 ms–54.9 ms) |  |
| resolve: a list no conversion describes, read at 1 000 placeholders, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 5.99 ms (5.97 ms–6 ms) |  |
| resolve: a list with a hole, past what a conversion visits, read at 1 000 keys, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 6.62 ms (6.58 ms–6.64 ms) |  |
| resolve: an object past what a conversion visits, in a list read at 100 keys, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 3.65 ms (3.59 ms–3.84 ms) |  |
| resolve: 5 000 placeholders whose host modifier reads an option and the chain, in a fiber, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 69.4 ms (69 ms–69.9 ms) |  |
| Cst::parse: five catalogue messages, x 10 (PHP 8.4.28, opcache on, JIT off) | time | 1.39 ms (1.37 ms–1.44 ms) |  |
| Cst::parse: 5 000 placeholders, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 33.2 ms (31 ms–35 ms) |  |
| Cst::parse: nested 250 levels, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 2.22 ms (2.2 ms–2.23 ms) |  |
| resolve: five catalogue messages at cs, formatters kept, x 10 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 1.18 ms (1.17 ms–1.2 ms) |  |
| resolve: five catalogue messages at cs, formatters built afresh, x 10 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 6.03 ms (5.98 ms–6.11 ms) |  |
| resolve: a number at cs, formatters built afresh, x 10 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 1.92 ms (1.91 ms–2.06 ms) |  |
| resolve: 1 000 numbers at cs over props of 5 000 entries, formatters kept, x 1 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 8.66 ms (8.63 ms–8.83 ms) |  |
| resolve: 100 numbers at cs, a fraction digit option padded with 2 000 blanks a side, x 1 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 2.21 ms (2.2 ms–2.23 ms) |  |
| resolve: 10 numbers at cs, a fraction digit option padded with 64 KiB of ideographic spaces a side, x 1 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 1.15 ms (1.13 ms–1.2 ms) |  |
| resolve: 10 numbers at cs, a fraction digit option padded with 64 KiB of medium mathematical spaces a side, x 1 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 1.44 ms (1.42 ms–1.46 ms) |  |
| resolve: a date at cs, formatters built afresh, x 10 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 1.93 ms (1.93 ms–1.95 ms) |  |
| resolve: a relative time at cs, formatters built afresh, x 10 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 2.22 ms (2.2 ms–2.35 ms) |  |

Passed; nothing was compared.
