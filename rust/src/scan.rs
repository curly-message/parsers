use std::cell::Cell;

use crate::records::{Declared, Record};

/// The format's `line-term` production (section 6, note 1): the four code
/// points a placeholder holds in no position. Every rule that reads the set
/// reads it from here, so an amendment moves one list.
pub(crate) const LINE_TERM: [char; 4] = ['\u{a}', '\u{d}', '\u{2028}', '\u{2029}'];

// The whitespace class section 6 enumerates: the line terminators and
// twenty-one code points besides.
const WHITESPACE: [char; 25] = [
    LINE_TERM[0],
    LINE_TERM[1],
    LINE_TERM[2],
    LINE_TERM[3],
    '\u{9}',
    '\u{b}',
    '\u{c}',
    '\u{20}',
    '\u{a0}',
    '\u{1680}',
    '\u{2000}',
    '\u{2001}',
    '\u{2002}',
    '\u{2003}',
    '\u{2004}',
    '\u{2005}',
    '\u{2006}',
    '\u{2007}',
    '\u{2008}',
    '\u{2009}',
    '\u{200a}',
    '\u{202f}',
    '\u{205f}',
    '\u{3000}',
    '\u{feff}',
];

/// Whether a character is in the whitespace class of section 6.
pub(crate) fn is_blank(character: char) -> bool {
    WHITESPACE.contains(&character)
}

// The members of the whitespace class that are ASCII, a flag for each byte.
static ASCII_BLANK: [bool; 256] = {
    let mut table = [false; 256];
    let mut rest = WHITESPACE.as_slice();

    while let [character, tail @ ..] = rest {
        if character.is_ascii() {
            table = flag(table, *character as u8);
        }

        rest = tail;
    }

    table
};

/// Whether an ASCII byte is the character of the whitespace class it
/// encodes, or nothing where the byte is part of a character beyond ASCII.
pub(crate) fn is_blank_ascii(byte: u8) -> Option<bool> {
    byte.is_ascii()
        .then(|| ASCII_BLANK.get(usize::from(byte)) == Some(&true))
}

fn is_terminator(character: char) -> bool {
    LINE_TERM.contains(&character)
}

// The byte a character's encoding starts with, which is never one inside
// an encoding: a scan that passes over every byte it does not stop at lands
// on a character's first byte, and passes over whole characters.
const fn lead(character: char) -> u8 {
    let mut encoded = [0; 4];

    character.encode_utf8(&mut encoded);

    let [first, ..] = encoded;

    first
}

// A table of bytes with `byte` flagged.
const fn flag(mut table: [bool; 256], byte: u8) -> [bool; 256] {
    if let Some((_, [flag, ..])) = table.split_at_mut_checked(byte as usize) {
        *flag = true;
    }

    table
}

// The bytes a scan stops at, a flag for each: `structural`, and with
// `terminators` the byte each of `LINE_TERM` starts with.
const fn stops(structural: &[u8], terminators: bool) -> [bool; 256] {
    let mut table = [false; 256];
    let mut rest = structural;

    while let [byte, tail @ ..] = rest {
        table = flag(table, *byte);
        rest = tail;
    }

    let mut rest = LINE_TERM.as_slice();

    while terminators && let [character, tail @ ..] = rest {
        table = flag(table, lead(*character));
        rest = tail;
    }

    table
}

// What `Scanner::end` acts on, and what `Scanner::next` does.
static IN_PLACEHOLDER: [bool; 256] = stops(b"\\;:{}", true);
static IN_TEXT: [bool; 256] = stops(b"\\{", false);

// The first byte between `from` and `to` that `stops` holds, or `to`.
fn skip(bytes: &[u8], from: usize, to: usize, stops: &[bool; 256]) -> usize {
    let mut at = from;

    while at < to
        && let Some(&byte) = bytes.get(at)
        && stops.get(usize::from(byte)) == Some(&false)
    {
        at = at.saturating_add(1);
    }

    at
}

/// The character starting at byte `at`, where one starts there.
pub(crate) fn char_at(text: &str, at: usize) -> Option<char> {
    text.get(at..).and_then(|rest| rest.chars().next())
}

/// Where the escape sequence opening at `at` ends. A backslash consumes the
/// whole code point after it (section 7), so the sequence is claimed whole
/// rather than cut inside a character. With nothing left before `to` it
/// consumes nothing, and the end falls past `to`.
pub(crate) fn escape_end(text: &str, at: usize, to: usize) -> usize {
    let next = at.saturating_add(1);
    let width = if next < to {
        char_at(text, next).map_or(1, char::len_utf8)
    } else {
        1
    };

    next.saturating_add(width)
}

// Which part of a placeholder the scan is inside. Only a value admits a nested
// placeholder (section 6, note 10).
#[derive(Clone, Copy, PartialEq, Eq)]
enum Part {
    Key,
    Modifier,
    OptionKey,
    OptionValue,
}

struct Frame {
    slot: usize,
    at: usize,
    part: Part,
}

// The verdict of each opening the message holds, in the order the openings
// stand: one slot per `{{` pair, found by a search of the text when the scan
// is made, so the record grows with the openings and never with the text
// around them. An opening's slot is found from the last one asked about, the
// next one, or else by a binary search; a frame keeps its own. A slot holds
// `UNREAD`, `REFUSED`, or the end of the placeholder opening there, which lies
// at least four bytes past it.
struct Opening {
    at: usize,
    verdict: Cell<usize>,
}

const UNREAD: usize = 0;
const REFUSED: usize = 1;

/// A cell of what a parser keeps of a message (`records`), four numbers
/// each within the store of a record, which is of a message at most
/// `records::KEPT_LENGTH` long and holds its names once more at most. An
/// opening is one: where it stands, where the placeholder opening there
/// ends, 0 where none derives, and two more the record reads its
/// declaration by.
#[derive(Clone, Copy)]
pub(crate) struct Settled(pub(crate) [u16; 4]);

impl Settled {
    fn close(self) -> usize {
        usize::from(self.0[1])
    }
}

// The openings a scan reads its verdicts from: its own, settled as they are
// asked about, or a record's, each settled before the record was kept.
enum Openings<'m> {
    Own(Vec<Opening>),
    Kept(&'m Record),
}

// Where an opening stands, for the search both kinds of openings share.
trait Standing {
    fn at(&self) -> usize;
}

impl Standing for Opening {
    fn at(&self) -> usize {
        self.at
    }
}

impl Standing for Settled {
    fn at(&self) -> usize {
        usize::from(self.0[0])
    }
}

const BRACES: u64 = u64::from_le_bytes([b'{'; 8]);
const LOW: u64 = u64::from_le_bytes([0x7f; 8]);

// The high bit of each byte of `word` that is a brace, and no other bit: a
// byte the brace is xored away from is zero, and only a zero byte keeps its
// high bit clear once its low bits are carried into it and it is ored back.
fn braces(word: [u8; 8]) -> u64 {
    let bytes = u64::from_le_bytes(word) ^ BRACES;

    !((bytes & LOW).wrapping_add(LOW) | bytes | LOW)
}

fn openings(text: &str) -> Vec<Opening> {
    let (words, rest) = text.as_bytes().as_chunks::<8>();
    let mut last = [0; 8];

    last.iter_mut()
        .zip(rest)
        .for_each(|(byte, &rest)| *byte = rest);

    let mut openings = Vec::new();
    let mut record = |from: usize, mut pairs: u64| {
        while pairs != 0 {
            openings.push(Opening {
                at: from.saturating_add(pairs.trailing_zeros() as usize / 8),
                verdict: Cell::new(UNREAD),
            });
            pairs &= pairs.wrapping_sub(1);
        }
    };
    let mut held = (0, 0);

    // An opening stands where a brace's next byte is one too, which for the
    // last byte of a word is the first of the next, so each word is read for
    // its openings once the next one's braces are known.
    for (index, &word) in words.iter().enumerate() {
        let (from, mask) = held;
        let next = braces(word);

        record(from, mask & (mask >> 8 | next << 56));
        held = (index.saturating_mul(8), next);
    }

    let (from, mask) = held;
    let next = braces(last);

    record(from, mask & (mask >> 8 | next << 56));
    record(words.len().saturating_mul(8), next & next >> 8);

    openings
}

/// Reads one message for the placeholders it derives.
///
/// A verdict per opening position is final (section 6, note 11), so it is
/// recorded and never recomputed. That record is what keeps the scan linear in
/// the length of the message: the scan resumes one code point past a brace
/// that opened nothing (note 7), so attempts overlap, and without the record a
/// message that nests deeply costs time growing faster than any polynomial.
pub(crate) struct Scanner<'m> {
    text: &'m str,
    openings: Openings<'m>,
    last: Cell<usize>,
    #[cfg(test)]
    steps: Cell<usize>,
}

impl<'m> Scanner<'m> {
    pub(crate) fn new(text: &'m str) -> Self {
        Self {
            text,
            openings: Openings::Own(openings(text)),
            last: Cell::new(0),
            #[cfg(test)]
            steps: Cell::new(0),
        }
    }

    /// A scan of a message a parser keeps a record of, which reads every
    /// verdict from the record.
    pub(crate) fn kept(text: &'m str, record: &'m Record) -> Self {
        Self {
            text,
            openings: Openings::Kept(record),
            last: Cell::new(0),
            #[cfg(test)]
            steps: Cell::new(0),
        }
    }

    /// What the placeholder opening at `open` declares, where the scan reads
    /// a record and one derives there.
    pub(crate) fn declared(&self, open: usize) -> Option<Declared<'m>> {
        let Openings::Kept(record) = self.openings else {
            return None;
        };
        let settled = record.openings();
        let opening = settled.get(self.slot(settled, open)?)?;

        record.declared(*opening)
    }

    /// Every opening the message holds, each settled: where it stands, and
    /// where the placeholder opening there ends, where one derives.
    pub(crate) fn settled(&self) -> Vec<(usize, Option<usize>)> {
        let Openings::Own(openings) = &self.openings else {
            return Vec::new();
        };

        openings
            .iter()
            .map(|opening| (opening.at, self.end(opening.at)))
            .collect()
    }

    pub(crate) fn text(&self) -> &'m str {
        self.text
    }

    fn byte(&self, at: usize) -> Option<u8> {
        self.text.as_bytes().get(at).copied()
    }

    fn pair(&self, at: usize, brace: u8) -> bool {
        self.byte(at) == Some(brace) && self.byte(at.saturating_add(1)) == Some(brace)
    }

    // Counts the bytes a scan reads, each it passes over among them.
    #[cfg_attr(not(test), allow(unused_variables))]
    fn step(&self, bytes: usize) {
        #[cfg(test)]
        self.steps.set(self.steps.get().saturating_add(bytes));
    }

    // The first byte between `from` and `to` that `stops` holds, or `to`.
    #[inline(always)]
    fn skip(&self, from: usize, to: usize, stops: &[bool; 256]) -> usize {
        let at = skip(self.text.as_bytes(), from, to, stops);

        self.step(at.saturating_sub(from));

        at
    }

    // The slot of the opening at `open`, where one stands there.
    fn slot<T: Standing>(&self, openings: &[T], open: usize) -> Option<usize> {
        let stands = |slot: usize| {
            openings
                .get(slot)
                .is_some_and(|opening| opening.at() == open)
        };
        let last = self.last.get();
        let near = [last, last.saturating_add(1)]
            .into_iter()
            .find(|&slot| stands(slot));
        let slot = near.or_else(|| {
            let slot = openings.partition_point(|opening| opening.at() < open);

            stands(slot).then_some(slot)
        })?;

        self.last.set(slot);

        Some(slot)
    }

    fn verdict(openings: &[Opening], slot: usize) -> Option<Option<usize>> {
        match openings.get(slot).map(|opening| opening.verdict.get()) {
            None | Some(UNREAD) => None,
            Some(REFUSED) => Some(None),
            Some(close) => Some(Some(close)),
        }
    }

    fn settle(openings: &[Opening], slot: usize, verdict: Option<usize>) {
        if let Some(opening) = openings.get(slot) {
            opening.verdict.set(verdict.unwrap_or(REFUSED));
        }
    }

    #[cfg(test)]
    fn known(&self, open: usize) -> Option<Option<usize>> {
        let Openings::Own(openings) = &self.openings else {
            return None;
        };

        Self::verdict(openings, self.slot(openings, open)?)
    }

    /// Where a complete placeholder opening at `open` ends, or nothing.
    pub(crate) fn end(&self, open: usize) -> Option<usize> {
        let openings = match &self.openings {
            Openings::Own(openings) => openings.as_slice(),
            Openings::Kept(record) => {
                let settled = record.openings();
                let opening = settled.get(self.slot(settled, open)?)?;

                return (opening.close() != 0).then_some(opening.close());
            }
        };
        let slot = self.slot(openings, open)?;

        if let Some(known) = Self::verdict(openings, slot) {
            return known;
        }

        // An explicit stack rather than recursion: nesting is not otherwise
        // limited (note 10), and a message a hundred thousand levels deep must
        // not take the host's call stack down with it. The innermost frame is
        // held apart, so a placeholder nesting none allocates nothing.
        let mut outer: Vec<Frame> = Vec::new();
        let mut frame = Frame {
            slot,
            at: open.saturating_add(2),
            part: Part::Key,
        };
        let length = self.text.len();

        loop {
            self.step(1);

            let at = frame.at;
            let Some(byte) = self.byte(at) else {
                break;
            };

            match byte {
                b'\\' => {
                    if char_at(self.text, at.saturating_add(1)).is_some_and(is_terminator) {
                        break;
                    }

                    frame.at = escape_end(self.text, at, length);
                }
                b';' => {
                    frame.part = Part::OptionKey;
                    frame.at = at.saturating_add(1);
                }
                b':' => {
                    // The first colon of a part is its separator and a later
                    // one is content (notes 3 and 4), so a part only moves on.
                    frame.part = match frame.part {
                        Part::Key => Part::Modifier,
                        Part::OptionKey => Part::OptionValue,
                        part => part,
                    };
                    frame.at = at.saturating_add(1);
                }
                b'{' if self.pair(at, b'{') => {
                    // A `{{` in a value must open a complete placeholder or the
                    // construct around it does not derive; anywhere else it
                    // opens none, so the construct does not derive either.
                    if frame.part != Part::OptionValue {
                        break;
                    }

                    let Some(slot) = self.slot(openings, at) else {
                        break;
                    };

                    match Self::verdict(openings, slot) {
                        Some(Some(close)) => frame.at = close,
                        Some(None) => break,
                        None => outer.push(std::mem::replace(
                            &mut frame,
                            Frame {
                                slot,
                                at: at.saturating_add(2),
                                part: Part::Key,
                            },
                        )),
                    }
                }
                b'}' if self.pair(at, b'}') => {
                    let close = at.saturating_add(2);

                    Self::settle(openings, frame.slot, Some(close));

                    match outer.pop() {
                        Some(parent) => {
                            frame = parent;
                            frame.at = close;
                        }
                        None => return Some(close),
                    }
                }
                _ if byte.is_ascii() => {
                    if is_terminator(char::from(byte)) {
                        break;
                    }

                    frame.at = self.skip(at.saturating_add(1), length, &IN_PLACEHOLDER);
                }
                _ => {
                    let character = char_at(self.text, at);

                    if character.is_some_and(is_terminator) {
                        break;
                    }

                    let next = at.saturating_add(character.map_or(1, char::len_utf8));

                    frame.at = self.skip(next, length, &IN_PLACEHOLDER);
                }
            }
        }

        // Every construct still open when the scan dies is one whose closing
        // pair never arrived, so each of them derives nothing.
        Self::settle(openings, frame.slot, None);

        for frame in outer {
            Self::settle(openings, frame.slot, None);
        }

        None
    }

    /// Where the next placeholder opening at or after `from` opens and ends.
    /// The search stops at `to`, so a span is read for what it holds rather
    /// than for what follows it.
    pub(crate) fn next(&self, from: usize, to: usize) -> Option<(usize, usize)> {
        let mut at = from;

        while at < to {
            self.step(1);

            match self.byte(at) {
                Some(b'\\') => {
                    at = escape_end(self.text, at, to);
                    continue;
                }
                // Both braces belong to the span: a placeholder that derives
                // inside one closes inside it, so a lone brace at the end
                // opens nothing.
                Some(b'{') if at.saturating_add(1) < to && self.pair(at, b'{') => {
                    // The braces a refused construct opened are text, and the
                    // scan resumes at the very next code point (note 7).
                    if let Some(close) = self.end(at) {
                        return Some((at, close));
                    }
                }
                _ => {}
            }

            at = self.skip(at.saturating_add(1), to, &IN_TEXT);
        }

        None
    }

    #[cfg(test)]
    pub(crate) fn steps(&self) -> usize {
        self.steps.get()
    }
}

#[cfg(test)]
mod tests {
    #![allow(
        clippy::unwrap_used,
        clippy::indexing_slicing,
        clippy::arithmetic_side_effects
    )]

    use super::{Scanner, openings};

    // Every placeholder a message derives, found the way a walk finds them:
    // the message, then each span a nested placeholder could open in.
    fn steps(message: &str) -> usize {
        let scan = Scanner::new(message);
        let mut spans = vec![(0, message.len())];

        while let Some((mut at, to)) = spans.pop() {
            while let Some((open, close)) = scan.next(at, to) {
                spans.push((open + 2, close - 2));
                at = close;
            }
        }

        scan.steps()
    }

    // A step is a byte the scan reads, each it passes over without acting
    // on it among them: the count is how often the scan reads the text.
    #[test]
    fn the_scan_is_linear_in_the_message() {
        let shapes: [fn(usize) -> String; 12] = [
            |n| "{{a".repeat(n),
            |n| format!("{}x{}", "{{a; b:".repeat(n), "}}".repeat(n)),
            |n| format!("{}x{}", "{{a; b:".repeat(n), "y}}".repeat(n)),
            |n| format!("{}x", "{{a; b:".repeat(n)),
            |n| "{{a; b:{{".repeat(n),
            |n| "{{\\}".repeat(n),
            |n| "{{a {{b".repeat(n),
            |n| "{{a; b:{{c {{d".repeat(n),
            |n| format!("{{{{a; b:{}}}}}", "x\u{20ac}\u{2027}".repeat(n)),
            |n| "\u{20ac}{\u{2027}}".repeat(n),
            |n| format!("{{{{{}}}}}", "x".repeat(n)),
            |n| "x".repeat(n),
        ];

        for shape in shapes {
            let (small, large) = (shape(1000), shape(2000));
            let (read, more) = (steps(&small), steps(&large));

            assert!(more <= 2 * read + 16, "{read} then {more}");
            assert!(
                more <= 3 * large.len(),
                "{more} steps over {} bytes",
                large.len()
            );
        }

        // Text the scan passes over is read once, a byte at a time.
        let plain = "x".repeat(2000);

        assert_eq!(steps(&plain), plain.len());
    }

    #[test]
    fn a_terminator_stops_the_scan_where_its_first_byte_starts_others_too() {
        // U+20AC and U+2027 start with the byte U+2028 and U+2029 do.
        for (message, end) in [
            ("{{a \u{20ac}\u{2027}}}", Some(12)),
            ("{{a; b:x\u{2027}y}}", Some(14)),
            ("{{a \u{2028}}}", None),
            ("{{a; b:x\u{2029}y}}", None),
            ("{{a \n}}", None),
            ("{{a \r}}", None),
            ("{{a \\\u{2028}}}", None),
        ] {
            assert_eq!(Scanner::new(message).end(0), end, "{message:?}");
        }
    }

    #[test]
    fn a_verdict_is_reached_once() {
        let message = format!("{}x{}", "{{a; b:".repeat(100), "}}".repeat(100));
        let scan = Scanner::new(&message);

        assert_eq!(scan.end(0), Some(message.len()));

        let first = scan.steps();

        assert_eq!(scan.end(0), Some(message.len()));
        assert_eq!(scan.end(7), Some(message.len() - 2));
        assert_eq!(scan.steps(), first);
    }

    #[test]
    fn a_verdict_is_the_same_with_and_without_a_nested_frame() {
        // No nested placeholder: the innermost frame is the only one.
        let scan = Scanner::new("{{a; b:c}}");

        assert_eq!(scan.end(0), Some(10));

        // One nested placeholder, closed: the outer frame waits on the stack.
        let scan = Scanner::new("{{a; b:{{c}}}}");

        assert_eq!(scan.end(0), Some(14));
        assert_eq!(scan.end(7), Some(12));

        // A nested placeholder that never closes refuses both.
        let scan = Scanner::new("{{a; b:{{c}");

        assert_eq!(scan.end(0), None);
        assert_eq!(scan.end(7), None);

        // A nested placeholder that closes inside one that never does.
        let scan = Scanner::new("{{a; b:{{c}} d");

        assert_eq!(scan.end(0), None);
        assert_eq!(scan.end(7), Some(12));
        assert_eq!(scan.known(0), Some(None));
    }

    #[test]
    fn a_verdict_is_recorded_whichever_opening_is_asked_about_first() {
        let scan = Scanner::new("{{a}} {{b; c:{{d}}}} {{e {{{f}}");

        assert_eq!(scan.end(6), Some(20));
        assert_eq!(scan.known(6), Some(Some(20)));
        assert_eq!(scan.known(13), Some(Some(18)));
        assert_eq!(scan.known(21), None);
        assert_eq!(scan.end(21), None);
        assert_eq!(scan.known(21), Some(None));
        assert_eq!(scan.end(0), Some(5));
        assert_eq!(scan.known(0), Some(Some(5)));

        // `{{{` holds two openings, and only a pair of braces is one.
        assert_eq!(scan.end(25), Some(31));
        assert_eq!(scan.end(26), Some(31));
        assert_eq!(scan.end(27), None);
        assert_eq!(scan.known(27), None);
    }

    #[test]
    fn every_pair_of_braces_is_an_opening_across_the_words_it_is_read_in() {
        let units = ["{", "{", "x", "\u{e9}", "}"];

        for length in 0..40 {
            for seed in 0..64usize {
                let text: String = (0..length)
                    .map(|at| units[(seed * 7 + at * at * 3 + at / 5) % units.len()])
                    .collect();
                let expected: Vec<usize> = (0..text.len())
                    .filter(|&at| text.as_bytes().get(at..at + 2) == Some(b"{{"))
                    .collect();
                let found: Vec<usize> = openings(&text).iter().map(|opening| opening.at).collect();

                assert_eq!(found, expected, "{text:?}");
            }
        }
    }
}
