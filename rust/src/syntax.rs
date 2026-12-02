use std::borrow::Cow;

use crate::scan::{Scanner, char_at, escape_end, is_blank, is_blank_ascii};

/// Whether a backslash in front of this character cancels a structural
/// meaning rather than denoting itself (section 7). The syntax reserves a
/// colon, a semicolon, either brace, a backslash and whitespace.
pub(crate) fn cancels(character: char) -> bool {
    matches!(character, ':' | ';' | '{' | '}' | '\\') || is_blank(character)
}

/// Text as the format reads it, with every escape sequence it claims
/// resolved. Text holding no backslash is returned as it is.
pub(crate) fn unescape(text: &str) -> Cow<'_, str> {
    if !text.contains('\\') {
        return Cow::Borrowed(text);
    }

    let mut output = String::with_capacity(text.len());
    let mut characters = text.chars();

    while let Some(character) = characters.next() {
        if character != '\\' {
            output.push(character);
            continue;
        }

        match characters.next() {
            Some(consumed) => {
                if !cancels(consumed) {
                    output.push('\\');
                }

                output.push(consumed);
            }
            None => output.push('\\'),
        }
    }

    Cow::Owned(output)
}

/// The span between `from` and `to` with its blank padding dropped, empty at
/// `from` where the span is padding throughout. Whitespace an escape sequence
/// claims is text, not padding around it.
///
/// Only the padding is read, from either end: an option value is a span that
/// holds every placeholder nested in it, so reading the whole span at each
/// level would read a message nested n levels deep n times over.
pub(crate) fn trimmed(text: &str, from: usize, to: usize) -> (usize, usize) {
    let bytes = text.as_bytes();
    let mut start = from;

    // A byte of ASCII is a whole character, read without decoding it.
    while start < to {
        let width = match bytes.get(start).copied().and_then(is_blank_ascii) {
            Some(true) => 1,
            Some(false) => break,
            None => match char_at(text, start) {
                Some(character) if is_blank(character) => character.len_utf8(),
                _ => break,
            },
        };

        start = start.saturating_add(width);
    }

    if start >= to {
        return (from, from);
    }

    let mut end = to;

    while end > start {
        let last = end.saturating_sub(1);
        let width = match bytes.get(last).copied().and_then(is_blank_ascii) {
            Some(true) => 1,
            Some(false) => break,
            None => match text.get(..end).and_then(|head| head.chars().next_back()) {
                Some(character) if is_blank(character) => character.len_utf8(),
                _ => break,
            },
        };
        let blank = end.saturating_sub(width);
        // A blank is text where a backslash consumes it, which is where an
        // odd run of them inside the span precedes it.
        let run = bytes.get(from..blank).map_or(0, |head| {
            head.iter().rev().take_while(|&&byte| byte == b'\\').count()
        });

        if run % 2 == 1 {
            break;
        }

        end = blank;
    }

    (start, end)
}

/// Where the first `separator` between `from` and `to` stands, passing over
/// every occurrence an escape sequence claims and every one a nested
/// placeholder writes (section 6, note 5). A caller that passes no scanner
/// divides by escapes alone: a key, a modifier name and an option key hold no
/// placeholder (note 10).
///
/// Each call names its separator and whether it has a scanner, and the loop
/// is written for both where it is inlined: standing apart, it tests them
/// at every byte.
#[inline(always)]
pub(crate) fn find(
    text: &str,
    from: usize,
    to: usize,
    separator: u8,
    scan: Option<&Scanner<'_>>,
) -> Option<usize> {
    let bytes = text.as_bytes();
    let mut at = from;

    while at < to {
        let byte = bytes.get(at).copied();

        if byte == Some(b'\\') {
            at = escape_end(text, at, to);
            continue;
        }

        if let Some(scan) = scan
            && byte == Some(b'{')
            && bytes.get(at.saturating_add(1)) == Some(&b'{')
            && let Some(close) = scan.end(at)
            && close <= to
        {
            at = close;
            continue;
        }

        if byte == Some(separator) {
            return Some(at);
        }

        at = at.saturating_add(1);
    }

    None
}

/// A span with its padding dropped, and the name it answers to.
pub(crate) struct Named<'m> {
    pub(crate) start: usize,
    pub(crate) end: usize,
    pub(crate) name: Cow<'m, str>,
}

pub(crate) fn named(text: &str, from: usize, to: usize) -> Named<'_> {
    let (start, end) = trimmed(text, from, to);

    Named {
        start,
        end,
        name: unescape(text.get(start..end).unwrap_or_default()),
    }
}

/// A name a placeholder declares: the span of the message that spells it, or
/// its text where an escape sequence makes the two differ. It borrows
/// nothing, so a parser can keep it past the message it was read from
/// (`records`), and reads against any copy of that message's text.
pub(crate) enum Name {
    Span(usize, usize),
    Unescaped(String),
}

impl Name {
    /// What `named` read, without the borrow of the message.
    pub(crate) fn of(named: Named<'_>) -> Self {
        match named.name {
            Cow::Borrowed(_) => Self::Span(named.start, named.end),
            Cow::Owned(name) => Self::Unescaped(name),
        }
    }

    /// The name, read from the text of the message that declares it.
    pub(crate) fn read<'t>(&'t self, text: &'t str) -> &'t str {
        match self {
            Self::Span(start, end) => text.get(*start..*end).unwrap_or_default(),
            Self::Unescaped(name) => name,
        }
    }

    /// The bytes the name holds beside itself.
    pub(crate) fn capacity(&self) -> usize {
        match self {
            Self::Span(..) => 0,
            Self::Unescaped(name) => name.capacity(),
        }
    }
}

/// An option a placeholder declares, its value left as a span to render: a
/// value is message text, and rendering it is work the modifier asks for
/// rather than work reading the placeholder does (section 9.4).
pub(crate) struct Segment {
    pub(crate) key: Name,
    pub(crate) value: (usize, usize),
}

/// What a placeholder declares (section 6): the key it names, the modifier it
/// names, its options in source order and the default it states inline. The
/// key and the modifier are held as `N`: borrowing the message for the walk
/// that reads them at once, or as a [`Name`] for a parser to keep.
pub(crate) struct Placeholder<N = Name> {
    pub(crate) key: Option<N>,
    pub(crate) modifier: N,
    pub(crate) options: Vec<Segment>,
    pub(crate) inline_default: Option<(usize, usize)>,
}

/// Reads the placeholder `scan` derived between `open` and `close`, its key
/// and its modifier each held as `name` makes of what was read. It is read
/// in the walk's own frame, where what it returns is never built whole.
#[inline(always)]
pub(crate) fn placeholder<'m, N>(
    scan: &Scanner<'m>,
    open: usize,
    close: usize,
    name: impl Fn(Named<'m>) -> N,
) -> Placeholder<N> {
    let text = scan.text();
    let from = open.saturating_add(2);
    let to = close.saturating_sub(2);
    let declaration = find(text, from, to, b';', Some(scan)).unwrap_or(to);
    // The selector's colon is the first one no escape claims, and everything
    // after it is the modifier name (section 6, note 3).
    let key_end = find(text, from, declaration, b':', None).unwrap_or(declaration);
    let key = named(text, from, key_end);
    let modifier = named(
        text,
        key_end.saturating_add(1).min(declaration),
        declaration,
    );
    let mut options = Vec::new();
    let mut inline_default = None;
    let mut at = declaration;

    while at < to {
        let start = at.saturating_add(1);
        let end = find(text, start, to, b';', Some(scan)).unwrap_or(to);
        let colon = find(text, start, end, b':', Some(scan));
        let option_key = named(text, start, colon.unwrap_or(end));
        // The first colon is the separator and every later one is value. An
        // option that names no value stands for itself; one that ends at its
        // colon declares the empty string.
        let value = match colon {
            Some(colon) => trimmed(text, colon.saturating_add(1), end),
            None => trimmed(text, start, end),
        };

        at = end;

        if option_key.start == option_key.end {
            continue;
        }

        // `default` is reserved in lowercase, so a segment is either the
        // inline default or an option, and a second `default` is neither.
        if option_key.name == "default" {
            inline_default.get_or_insert(value);
        } else {
            options.push(Segment {
                key: Name::of(option_key),
                value,
            });
        }
    }

    Placeholder {
        key: (key.start != key.end).then(|| name(key)),
        modifier: name(modifier),
        options,
        inline_default,
    }
}

#[cfg(test)]
mod tests {
    #![allow(
        clippy::unwrap_used,
        clippy::indexing_slicing,
        clippy::arithmetic_side_effects
    )]

    use super::trimmed;
    use crate::scan::{char_at, is_blank};

    // `trimmed` read a character at a time, every one of them decoded.
    fn by_characters(text: &str, from: usize, to: usize) -> (usize, usize) {
        let mut start = from;

        while start < to {
            match char_at(text, start) {
                Some(character) if is_blank(character) => start += character.len_utf8(),
                _ => break,
            }
        }

        if start >= to {
            return (from, from);
        }

        let mut end = to;

        while end > start {
            let last = text.get(..end).unwrap().chars().next_back().unwrap();

            if !is_blank(last) {
                break;
            }

            let blank = end - last.len_utf8();
            let run = text.as_bytes()[from..blank]
                .iter()
                .rev()
                .take_while(|&&byte| byte == b'\\')
                .count();

            if run % 2 == 1 {
                break;
            }

            end = blank;
        }

        (start, end)
    }

    #[test]
    fn the_ascii_path_trims_as_the_characters_do() {
        let blanks: Vec<char> = ('\0'..='\u{ffff}').filter(|&c| is_blank(c)).collect();
        let others = [
            'x',
            '\\',
            ':',
            '{',
            '\u{e9}',
            '\u{2027}',
            '\u{20ac}',
            '\u{1f600}',
        ];
        let ascii: Vec<char> = blanks.iter().copied().filter(char::is_ascii).collect();
        let wide: Vec<char> = blanks.iter().copied().filter(|c| !c.is_ascii()).collect();
        let alphabets: [Vec<char>; 3] = [
            ascii.iter().copied().chain(['x', '\\', ':']).collect(),
            wide.iter()
                .copied()
                .chain(['\u{e9}', '\u{2027}', '\u{20ac}', '\\'])
                .collect(),
            blanks.iter().copied().chain(others).collect(),
        ];
        let mut state = 0x9e37_79b9_7f4a_7c15_u64;
        let mut random = |bound: usize| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            (state % bound as u64) as usize
        };
        let mut compared = 0;

        assert_eq!(ascii.len(), 6);
        assert_eq!(wide.len(), 19);

        for alphabet in &alphabets {
            for _ in 0..20_000 {
                let length = random(12);
                let text: String = (0..length)
                    .map(|_| alphabet[random(alphabet.len())])
                    .collect();
                let bounds: Vec<usize> = (0..=text.len())
                    .filter(|&at| text.is_char_boundary(at))
                    .collect();
                let from = bounds[random(bounds.len())];
                let to = bounds[random(bounds.len())].max(from);

                assert_eq!(
                    trimmed(&text, from, to),
                    by_characters(&text, from, to),
                    "{text:?} from {from} to {to}"
                );
                compared += 1;
            }
        }

        assert_eq!(compared, 60_000);
    }
}
