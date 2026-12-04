## Benchmark of curly-message/parser

Node v24.22.3, linux x64. A time is per run: the median of 20 samples, and the range of the samples without their fastest and slowest quarter.

| Row | Kind | 1.0.2 | |
|---|---|--:|---|
| src/ | size | 357,274 B |  |
| src/, gzipped | size | 85,289 B |  |
| host calls: resolving five catalogue messages over objects | count | 4 |  |
| modifier calls: resolving the catalogue and three messages a host modifier is on | count | 10 |  |
| bytes marked: 10 numbers taking turns between two wrappers, over a fraction digit option padded with 1 MiB of medium mathematical spaces | count | 2,228,138 |  |
| characters read: a number and a date of a value padded with 24 000 no-break spaces a side | count | 2 |  |
| peak bytes of the resolution: 50 numbers over wrappers each with a fraction digit option listing one text of 1 MiB twenty times | count | 20,993,448 |  |
| resolve: five catalogue messages, x 10 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 684 µs (674 µs–732 µs) |  |
| resolve: five catalogue messages, each new to the process, x 10 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 1.23 ms (1.2 ms–1.26 ms) |  |
| resolve: 5 000 placeholders, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 13.4 ms (13.3 ms–13.6 ms) |  |
| resolve: nested 10 000 levels, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 4.1 ms (4.07 ms–4.18 ms) |  |
| resolve: a fallback chain nested 10 000 levels, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 36.6 ms (36.4 ms–36.8 ms) |  |
| resolve: a placeholder of 10 000 blanks, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 44.4 µs (25.7 µs–47.8 µs) |  |
| resolve: a key with 10 000 blanks inside, x 10 (PHP 8.4.28, opcache on, JIT off) | time | 192 µs (191 µs–194 µs) |  |
| resolve: 1 000 placeholders that never close, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 443 µs (426 µs–445 µs) |  |
| resolve: 5 000 options, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 3.79 ms (3.77 ms–3.83 ms) |  |
| resolve: 5 000 placeholders in a fiber, beside 250 suspended holding options, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 23.8 ms (23.7 ms–23.9 ms) |  |
| resolve: an option key of 50 000 bytes, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 96.8 µs (82.7 µs–99.2 µs) |  |
| resolve: wrapper props of 5 000 entries, x 10 (PHP 8.4.28, opcache on, JIT off) | time | 87.3 µs (86.3 µs–88 µs) |  |
| resolve: 1 000 placeholders over props of 5 000 entries in a wrapper and in the call, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 6.1 ms (6.08 ms–6.16 ms) |  |
| resolve: 500 keys, each wrapped with a property of its own, over props of 1 000 entries in the call, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 2.93 ms (2.9 ms–3.05 ms) |  |
| resolve: 5 000 keys beginning with NUL, over an object of 5 000 entries, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 14.4 ms (14.2 ms–14.6 ms) |  |
| resolve: 1 000 comparisons of text outside ASCII, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 9.27 ms (9.24 ms–9.29 ms) |  |
| resolve: 1 000 numeric comparisons, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 8.98 ms (8.91 ms–9.12 ms) |  |
| resolve: a selection among 100 options, the last selected, x 1000 (PHP 8.4.28, opcache on, JIT off) | time | 108 ms (108 ms–109 ms) |  |
| resolve: an ordered comparison over 100 keys out of order, x 1000 (PHP 8.4.28, opcache on, JIT off) | time | 137 ms (137 ms–138 ms) |  |
| resolve: a message with no placeholder, x 10000 (PHP 8.4.28, opcache on, JIT off) | time | 4.93 ms (4.9 ms–4.99 ms) |  |
| resolve: a message with one bare placeholder, x 10000 (PHP 8.4.28, opcache on, JIT off) | time | 22.9 ms (22.9 ms–23.1 ms) |  |
| resolve: a message with one bare placeholder, each new to the process, x 10000 (PHP 8.4.28, opcache on, JIT off) | time | 40 ms (39.8 ms–40 ms) |  |
| resolve: a list of 1 000 records, serialized, x 10 (PHP 8.4.28, opcache on, JIT off) | time | 40.1 ms (39.9 ms–40.2 ms) |  |
| resolve: a list no conversion describes, read at 1 000 placeholders, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 4.77 ms (4.73 ms–4.86 ms) |  |
| resolve: a list with a hole, past what a conversion visits, read at 1 000 keys, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 5.06 ms (5 ms–5.11 ms) |  |
| resolve: an object past what a conversion visits, in a list read at 100 keys, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 2.85 ms (2.81 ms–2.88 ms) |  |
| resolve: 5 000 placeholders whose host modifier reads an option and the chain, in a fiber, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 55.5 ms (55.2 ms–56 ms) |  |
| Cst::parse: five catalogue messages, x 10 (PHP 8.4.28, opcache on, JIT off) | time | 1.12 ms (1.11 ms–1.14 ms) |  |
| Cst::parse: 5 000 placeholders, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 20.9 ms (20.7 ms–21 ms) |  |
| Cst::parse: nested 250 levels, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 1.76 ms (1.74 ms–1.78 ms) |  |
| resolve: five catalogue messages at cs, formatters kept, x 10 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 746 µs (713 µs–761 µs) |  |
| resolve: five catalogue messages at cs, formatters built afresh, x 10 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 4.9 ms (4.85 ms–4.95 ms) |  |
| resolve: a number at cs, formatters built afresh, x 10 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 1.82 ms (1.8 ms–1.87 ms) |  |
| resolve: 1 000 numbers at cs over props of 5 000 entries, formatters kept, x 1 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 6.6 ms (6.53 ms–6.66 ms) |  |
| resolve: 100 numbers at cs, a fraction digit option padded with 2 000 blanks a side, x 1 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 2.06 ms (2.01 ms–2.09 ms) |  |
| resolve: 10 numbers at cs, a fraction digit option padded with 64 KiB of ideographic spaces a side, x 1 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 818 µs (784 µs–850 µs) |  |
| resolve: 10 numbers at cs, a fraction digit option padded with 64 KiB of medium mathematical spaces a side, x 1 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 1.09 ms (1.06 ms–1.1 ms) |  |
| resolve: a date at cs, formatters built afresh, x 10 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 1.73 ms (1.69 ms–1.75 ms) |  |
| resolve: a relative time at cs, formatters built afresh, x 10 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 2.06 ms (2.04 ms–2.15 ms) |  |

Passed; nothing was compared.
