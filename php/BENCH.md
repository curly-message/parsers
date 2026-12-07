## Benchmark of curly-message/parser

Node v24.22.3, linux x64. A time is per run: the median of 20 samples, and the range of the samples without their fastest and slowest quarter.

| Row | Kind | 1.1.0 | |
|---|---|--:|---|
| src/ | size | 358,373 B |  |
| src/, gzipped | size | 85,594 B |  |
| host calls: resolving five catalogue messages over objects | count | 4 |  |
| modifier calls: resolving the catalogue and three messages a host modifier is on | count | 10 |  |
| bytes marked: 10 numbers taking turns between two wrappers, over a fraction digit option padded with 1 MiB of medium mathematical spaces | count | 2,228,138 |  |
| characters read: a number and a date of a value padded with 24 000 no-break spaces a side | count | 2 |  |
| peak bytes of the resolution: 50 numbers over wrappers each with a fraction digit option listing one text of 1 MiB twenty times | count | 20,993,448 |  |
| bytes counted: the records of the 10 000 typical messages of the family's set | count | 47,920,853 |  |
| resolve: five catalogue messages, x 10 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 1.13 ms (1.12 ms–1.13 ms) |  |
| resolve: the 10 000 typical messages of the family's set by turns, each kept, x 1 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 160 ms (159 ms–161 ms) |  |
| resolve: five catalogue messages, each new to the process, x 10 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 1.93 ms (1.87 ms–1.96 ms) |  |
| resolve: 5 000 placeholders, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 21.6 ms (21.6 ms–21.7 ms) |  |
| resolve: nested 10 000 levels, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 7.12 ms (7.06 ms–7.16 ms) |  |
| resolve: a fallback chain nested 10 000 levels, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 57.9 ms (57.6 ms–58.2 ms) |  |
| resolve: a placeholder of 10 000 blanks, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 84.4 µs (63.1 µs–88.8 µs) |  |
| resolve: a key with 10 000 blanks inside, x 10 (PHP 8.4.28, opcache on, JIT off) | time | 289 µs (265 µs–301 µs) |  |
| resolve: 1 000 placeholders that never close, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 774 µs (768 µs–787 µs) |  |
| resolve: 5 000 options, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 6.55 ms (6.47 ms–6.65 ms) |  |
| resolve: 5 000 placeholders in a fiber, beside 250 suspended holding options, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 38.6 ms (37.8 ms–38.8 ms) |  |
| resolve: an option key of 50 000 bytes, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 146 µs (137 µs–161 µs) |  |
| resolve: wrapper props of 5 000 entries, x 10 (PHP 8.4.28, opcache on, JIT off) | time | 147 µs (136 µs–166 µs) |  |
| resolve: 1 000 placeholders over props of 5 000 entries in a wrapper and in the call, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 9.82 ms (9.58 ms–9.97 ms) |  |
| resolve: 500 keys, each wrapped with a property of its own, over props of 1 000 entries in the call, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 4.52 ms (4.42 ms–4.58 ms) |  |
| resolve: 5 000 keys beginning with NUL, over an object of 5 000 entries, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 23.5 ms (23.4 ms–23.5 ms) |  |
| resolve: 1 000 comparisons of text outside ASCII, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 16 ms (15.8 ms–16.4 ms) |  |
| resolve: 1 000 numeric comparisons, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 14.4 ms (14.3 ms–14.5 ms) |  |
| resolve: a selection among 100 options, the last selected, x 1000 (PHP 8.4.28, opcache on, JIT off) | time | 185 ms (184 ms–185 ms) |  |
| resolve: an ordered comparison over 100 keys out of order, x 1000 (PHP 8.4.28, opcache on, JIT off) | time | 226 ms (226 ms–228 ms) |  |
| resolve: a message with no placeholder, x 10000 (PHP 8.4.28, opcache on, JIT off) | time | 7.56 ms (7.53 ms–7.59 ms) |  |
| resolve: a message with one bare placeholder, x 10000 (PHP 8.4.28, opcache on, JIT off) | time | 35.8 ms (35.5 ms–35.9 ms) |  |
| resolve: a message with one bare placeholder, each new to the process, x 10000 (PHP 8.4.28, opcache on, JIT off) | time | 63.2 ms (63 ms–63.4 ms) |  |
| resolve: a list of 1 000 records, serialized, x 10 (PHP 8.4.28, opcache on, JIT off) | time | 71 ms (70.4 ms–71.7 ms) |  |
| resolve: a list no conversion describes, read at 1 000 placeholders, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 7.45 ms (7.4 ms–7.71 ms) |  |
| resolve: a list with a hole, past what a conversion visits, read at 1 000 keys, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 8.11 ms (8.04 ms–8.16 ms) |  |
| resolve: an object past what a conversion visits, in a list read at 100 keys, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 5.15 ms (4.99 ms–5.22 ms) |  |
| resolve: 5 000 placeholders whose host modifier reads an option and the chain, in a fiber, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 99.4 ms (96.7 ms–101 ms) |  |
| Cst::parse: five catalogue messages, x 10 (PHP 8.4.28, opcache on, JIT off) | time | 1.85 ms (1.82 ms–1.87 ms) |  |
| Cst::parse: 5 000 placeholders, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 41.5 ms (39.4 ms–43.1 ms) |  |
| Cst::parse: nested 250 levels, x 1 (PHP 8.4.28, opcache on, JIT off) | time | 2.89 ms (2.86 ms–2.91 ms) |  |
| resolve: five catalogue messages at cs, formatters kept, x 10 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 1.15 ms (1.13 ms–1.17 ms) |  |
| resolve: five catalogue messages at cs, formatters built afresh, x 10 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 7.57 ms (7.54 ms–7.61 ms) |  |
| resolve: a number at cs, formatters built afresh, x 10 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 2.94 ms (2.94 ms–2.97 ms) |  |
| resolve: 1 000 numbers at cs over props of 5 000 entries, formatters kept, x 1 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 11 ms (10.9 ms–11.1 ms) |  |
| resolve: 100 numbers at cs, a fraction digit option padded with 2 000 blanks a side, x 1 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 4.29 ms (4.23 ms–4.32 ms) |  |
| resolve: 10 numbers at cs, a fraction digit option padded with 64 KiB of ideographic spaces a side, x 1 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 1.43 ms (1.43 ms–1.47 ms) |  |
| resolve: 10 numbers at cs, a fraction digit option padded with 64 KiB of medium mathematical spaces a side, x 1 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 1.87 ms (1.85 ms–1.89 ms) |  |
| resolve: a date at cs, formatters built afresh, x 10 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 2.94 ms (2.89 ms–2.95 ms) |  |
| resolve: a relative time at cs, formatters built afresh, x 10 (PHP 8.4.28, opcache on, JIT off, ICU 78.2) | time | 3.43 ms (3.37 ms–3.46 ms) |  |

Passed; nothing was compared.
