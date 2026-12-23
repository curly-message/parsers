## Benchmark of curly-message/parser

Node v24.24.0, linux x64. A time is per run: the median of 30 samples from 6 processes, and the range of the samples without their fastest and slowest quarter. A count is the lowest of 4 readings.

| Row | Kind | 1.2.0 | |
|---|---|--:|---|
| src/ | size | 367,205 B |  |
| src/, gzipped | size | 87,782 B |  |
| host calls: resolving five catalogue messages over objects | count | 4 |  |
| modifier calls: resolving the catalogue and three messages a host modifier is on | count | 10 |  |
| bytes marked: 10 numbers taking turns between two wrappers, over a fraction digit option padded with 1 MiB of medium mathematical spaces | count | 2,228,138 |  |
| characters read: a number and a date of a value padded with 24 000 no-break spaces a side | count | 2 |  |
| peak bytes of the resolution: 50 numbers over wrappers each with a fraction digit option listing one text of 1 MiB twenty times | count | 20,993,448 |  |
| bytes counted: the records of the 10 000 typical messages of the family's set | count | 47,920,853 |  |
| resolve: five catalogue messages, x 10 (PHP 8.4.29, opcache on, JIT off, ICU 78.2) | time | 1.15 ms (1.12 ms–1.19 ms) |  |
| resolve: the 10 000 typical messages of the family's set by turns, each kept, x 1 (PHP 8.4.29, opcache on, JIT off, ICU 78.2) | time | 160 ms (158 ms–162 ms) |  |
| resolve: five catalogue messages, each new to the process, x 10 (PHP 8.4.29, opcache on, JIT off, ICU 78.2) | time | 1.84 ms (1.83 ms–1.9 ms) |  |
| resolve: 5 000 placeholders, x 1 (PHP 8.4.29, opcache on, JIT off) | time | 21.6 ms (21 ms–21.8 ms) |  |
| resolve: nested 10 000 levels, x 1 (PHP 8.4.29, opcache on, JIT off) | time | 6.94 ms (6.87 ms–7.07 ms) |  |
| resolve: a fallback chain nested 10 000 levels, x 1 (PHP 8.4.29, opcache on, JIT off) | time | 57.4 ms (56.8 ms–57.9 ms) |  |
| resolve: a placeholder of 10 000 blanks, x 1 (PHP 8.4.29, opcache on, JIT off) | time | 72.3 µs (62.8 µs–84 µs) |  |
| resolve: a key with 10 000 blanks inside, x 10 (PHP 8.4.29, opcache on, JIT off) | time | 261 µs (257 µs–274 µs) |  |
| resolve: 1 000 placeholders that never close, x 1 (PHP 8.4.29, opcache on, JIT off) | time | 778 µs (759 µs–809 µs) |  |
| resolve: 5 000 options, x 1 (PHP 8.4.29, opcache on, JIT off) | time | 6.1 ms (6.03 ms–6.28 ms) |  |
| resolve: 5 000 placeholders in a fiber, beside 250 suspended holding options, x 1 (PHP 8.4.29, opcache on, JIT off) | time | 37.8 ms (37.7 ms–38.4 ms) |  |
| resolve: an option key of 50 000 bytes, x 1 (PHP 8.4.29, opcache on, JIT off) | time | 155 µs (148 µs–160 µs) |  |
| resolve: wrapper props of 5 000 entries, x 10 (PHP 8.4.29, opcache on, JIT off) | time | 162 µs (132 µs–170 µs) |  |
| resolve: 1 000 placeholders over props of 5 000 entries in a wrapper and in the call, x 1 (PHP 8.4.29, opcache on, JIT off) | time | 9.64 ms (9.52 ms–9.74 ms) |  |
| resolve: 500 keys, each wrapped with a property of its own, over props of 1 000 entries in the call, x 1 (PHP 8.4.29, opcache on, JIT off) | time | 4.35 ms (4.31 ms–4.38 ms) |  |
| resolve: 5 000 keys beginning with NUL, over an object of 5 000 entries, x 1 (PHP 8.4.29, opcache on, JIT off) | time | 22.5 ms (22.4 ms–22.8 ms) |  |
| resolve: 1 000 comparisons of text outside ASCII, x 1 (PHP 8.4.29, opcache on, JIT off) | time | 15.7 ms (15.4 ms–16 ms) |  |
| resolve: 1 000 numeric comparisons, x 1 (PHP 8.4.29, opcache on, JIT off) | time | 14.7 ms (14.2 ms–14.8 ms) |  |
| resolve: a selection among 100 options, the last selected, x 1000 (PHP 8.4.29, opcache on, JIT off) | time | 186 ms (184 ms–189 ms) |  |
| resolve: an ordered comparison over 100 keys out of order, x 1000 (PHP 8.4.29, opcache on, JIT off) | time | 230 ms (228 ms–230 ms) |  |
| resolve: a message with no placeholder, x 10000 (PHP 8.4.29, opcache on, JIT off) | time | 7.5 ms (7.45 ms–7.56 ms) |  |
| resolve: a message with one bare placeholder, x 10000 (PHP 8.4.29, opcache on, JIT off) | time | 35 ms (34.7 ms–36.3 ms) |  |
| resolve: a message with one bare placeholder, each new to the process, x 10000 (PHP 8.4.29, opcache on, JIT off) | time | 63.2 ms (62.5 ms–63.7 ms) |  |
| resolve: a list of 1 000 records, serialized, x 10 (PHP 8.4.29, opcache on, JIT off) | time | 69.4 ms (69.2 ms–70.2 ms) |  |
| resolve: a list no conversion describes, read at 1 000 placeholders, x 1 (PHP 8.4.29, opcache on, JIT off) | time | 7.27 ms (7.23 ms–7.38 ms) |  |
| resolve: a list with a hole, past what a conversion visits, read at 1 000 keys, x 1 (PHP 8.4.29, opcache on, JIT off) | time | 8.14 ms (8.07 ms–8.2 ms) |  |
| resolve: an object past what a conversion visits, in a list read at 100 keys, x 1 (PHP 8.4.29, opcache on, JIT off) | time | 4.94 ms (4.89 ms–5.02 ms) |  |
| resolve: 5 000 placeholders whose host modifier reads an option and the chain, in a fiber, x 1 (PHP 8.4.29, opcache on, JIT off) | time | 97.8 ms (96.4 ms–99.2 ms) |  |
| Cst::parse: five catalogue messages, x 10 (PHP 8.4.29, opcache on, JIT off) | time | 1.86 ms (1.84 ms–1.89 ms) |  |
| Cst::parse: 5 000 placeholders, x 1 (PHP 8.4.29, opcache on, JIT off) | time | 32.8 ms (31.9 ms–38.1 ms) |  |
| Cst::parse: nested 250 levels, x 1 (PHP 8.4.29, opcache on, JIT off) | time | 2.87 ms (2.86 ms–2.91 ms) |  |
| Parser::selectors: five catalogue messages, x 10 (PHP 8.4.29, opcache on, JIT off) | time | 910 µs (875 µs–935 µs) |  |
| resolve: five catalogue messages at cs, formatters kept, x 10 (PHP 8.4.29, opcache on, JIT off, ICU 78.2) | time | 1.2 ms (1.18 ms–1.21 ms) |  |
| resolve: five catalogue messages at cs, formatters built afresh, x 10 (PHP 8.4.29, opcache on, JIT off, ICU 78.2) | time | 7.45 ms (7.41 ms–7.55 ms) |  |
| resolve: a number at cs, formatters built afresh, x 10 (PHP 8.4.29, opcache on, JIT off, ICU 78.2) | time | 2.95 ms (2.9 ms–3.01 ms) |  |
| resolve: 1 000 numbers at cs over props of 5 000 entries, formatters kept, x 1 (PHP 8.4.29, opcache on, JIT off, ICU 78.2) | time | 10.7 ms (10.6 ms–10.8 ms) |  |
| resolve: 100 numbers at cs, a fraction digit option padded with 2 000 blanks a side, x 1 (PHP 8.4.29, opcache on, JIT off, ICU 78.2) | time | 4.29 ms (4.24 ms–4.34 ms) |  |
| resolve: 10 numbers at cs, a fraction digit option padded with 64 KiB of ideographic spaces a side, x 1 (PHP 8.4.29, opcache on, JIT off, ICU 78.2) | time | 1.42 ms (1.42 ms–1.47 ms) |  |
| resolve: 10 numbers at cs, a fraction digit option padded with 64 KiB of medium mathematical spaces a side, x 1 (PHP 8.4.29, opcache on, JIT off, ICU 78.2) | time | 1.85 ms (1.84 ms–1.86 ms) |  |
| resolve: a date at cs, formatters built afresh, x 10 (PHP 8.4.29, opcache on, JIT off, ICU 78.2) | time | 2.82 ms (2.79 ms–2.88 ms) |  |
| resolve: a relative time at cs, formatters built afresh, x 10 (PHP 8.4.29, opcache on, JIT off, ICU 78.2) | time | 3.32 ms (3.27 ms–3.36 ms) |  |

Passed; nothing was compared.
