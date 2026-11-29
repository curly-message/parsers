use std::fmt::{self, Write as _};

use crate::convert::display;
use crate::scan::is_blank;
use crate::value::Value;

/// The ordinary string conversion of a number (section 4): the text a
/// [`Value::Number`] converts to, and so the text an option key or a
/// comparison meets for it. The conversion is ECMAScript's
/// `Number::toString`: the shortest digits that read back as the same
/// double, laid out by that operation's rules, so a number writes the same
/// text here as in JavaScript.
///
/// ```
/// use curly_message_parser::string_conversion;
///
/// assert_eq!(string_conversion(0.5), "0.5");
/// assert_eq!(string_conversion(1e20), "100000000000000000000");
/// assert_eq!(string_conversion(1e21), "1e+21");
/// assert_eq!(string_conversion(1e-7), "1e-7");
/// assert_eq!(string_conversion(2516583712.37890625), "2516583712.3789062");
/// assert_eq!(string_conversion(0.000001), "0.000001");
/// assert_eq!(string_conversion(-0.0), "0");
/// assert_eq!(string_conversion(f64::NEG_INFINITY), "-Infinity");
/// assert_eq!(string_conversion(f64::NAN), "NaN");
/// ```
#[expect(
    clippy::arithmetic_side_effects,
    reason = "a double's decimal exponent and digit count lie within a few hundred"
)]
pub fn to_js_string(number: f64) -> String {
    if number.is_nan() {
        return "NaN".to_owned();
    }

    if number == 0.0 {
        return "0".to_owned();
    }

    if number.is_infinite() {
        return if number > 0.0 {
            "Infinity"
        } else {
            "-Infinity"
        }
        .to_owned();
    }

    // Below 2^53 an integer's shortest digits are its own, and Rust writes
    // them as ECMAScript does.
    if number.fract() == 0.0 && number.abs() < 9_007_199_254_740_992.0 {
        #[expect(
            clippy::cast_possible_truncation,
            reason = "an integer below 2^53 is exact in an i64"
        )]
        return (number as i64).to_string();
    }

    let shortest = Shortest::of(number);
    let digits = shortest.digits();
    let exponent = shortest.exponent;
    // `k` digits with the decimal point after the `n`th, as ECMAScript names
    // them.
    let k = digits.len() as i64;
    let n = exponent + 1;
    let mut text = String::with_capacity(digits.len().saturating_add(8));
    let zeros = |text: &mut String, count: i64| {
        text.extend(std::iter::repeat_n(
            '0',
            usize::try_from(count).unwrap_or(0),
        ));
    };

    if number < 0.0 {
        text.push('-');
    }

    if k <= n && n <= 21 {
        text.push_str(digits);
        zeros(&mut text, n - k);
    } else if 0 < n && n <= 21 {
        let (whole, fraction) = digits.split_at(usize::try_from(n).unwrap_or(0).min(digits.len()));

        text.push_str(whole);
        text.push('.');
        text.push_str(fraction);
    } else if -6 < n && n <= 0 {
        text.push_str("0.");
        zeros(&mut text, -n);
        text.push_str(digits);
    } else {
        let (first, rest) = digits.split_at(1.min(digits.len()));

        text.push_str(first);

        if !rest.is_empty() {
            text.push('.');
            text.push_str(rest);
        }

        text.push('e');
        text.push(if n > 0 { '+' } else { '-' });
        text.push_str(&(n - 1).abs().to_string());
    }

    text
}

// Text written on the stack, up to `N` bytes; a write past them fails.
pub(crate) struct StackText<const N: usize> {
    bytes: [u8; N],
    len: usize,
}

impl<const N: usize> StackText<N> {
    pub(crate) const fn new() -> Self {
        Self {
            bytes: [0; N],
            len: 0,
        }
    }

    pub(crate) fn as_str(&self) -> &str {
        self.bytes
            .get(..self.len)
            .and_then(|bytes| std::str::from_utf8(bytes).ok())
            .unwrap_or("")
    }
}

impl<const N: usize> fmt::Write for StackText<N> {
    fn write_str(&mut self, text: &str) -> fmt::Result {
        let end = self.len.checked_add(text.len()).ok_or(fmt::Error)?;

        self.bytes
            .get_mut(self.len..end)
            .ok_or(fmt::Error)?
            .copy_from_slice(text.as_bytes());
        self.len = end;

        Ok(())
    }
}

// The shortest digits that read back as a finite double's magnitude, as
// ECMAScript's `Number::toString` chooses them, and the decimal exponent of
// the first: what the ordinary string conversion lays out and what the Intl
// level formats, so the two never read a double as different decimals.
pub(crate) struct Shortest {
    digits: [u8; 17],
    len: usize,
    pub(crate) exponent: i64,
}

impl Shortest {
    pub(crate) fn of(number: f64) -> Self {
        let mut scientific = StackText::<32>::new();
        // The longest a double's magnitude writes, `1.2345678901234567e-308`,
        // fits.
        let _ = write!(scientific, "{:e}", number.abs());
        let text = scientific.as_str();
        let (mantissa, exponent) = text.split_once('e').unwrap_or((text, "0"));
        let mut shortest = Self {
            digits: [b'0'; 17],
            len: 0,
            exponent: exponent.parse().unwrap_or(0),
        };

        for digit in mantissa.bytes().filter(u8::is_ascii_digit) {
            shortest.push(digit);
        }

        shortest.even_at_a_tie(number.abs());

        shortest
    }

    pub(crate) fn digits(&self) -> &str {
        self.digits
            .get(..self.len)
            .and_then(|bytes| std::str::from_utf8(bytes).ok())
            .unwrap_or("")
    }

    // The decimal exponent of the last digit.
    pub(crate) fn places(&self) -> i64 {
        i64::try_from(self.len)
            .ok()
            .and_then(|k| self.exponent.checked_sub(k)?.checked_add(1))
            .unwrap_or(0)
    }

    fn push(&mut self, digit: u8) {
        if let Some(slot) = self.digits.get_mut(self.len) {
            *slot = digit;
            self.len = self.len.saturating_add(1);
        }
    }

    // Of two shortest digit strings equally close to the double, ECMAScript's
    // `Number::toString` takes the even one, where Rust's `{:e}` takes the
    // upper. They tie only where the double's exact decimal expansion is the
    // shortest digits and one more, a 5; that expansion is read off the
    // double exactly, and the even string is taken where it reads back as the
    // double.
    fn even_at_a_tie(&mut self, number: f64) {
        let Some(exact) = exact_digits(number) else {
            return;
        };

        // Decided first, since most numbers written, the integers and short
        // decimals, are their own shortest digits.
        let one_digit_more = exact
            .checked_ilog10()
            .and_then(|log| usize::try_from(log).ok())
            == Some(self.len);

        if !one_digit_more || exact.checked_rem(10) != Some(5) {
            return;
        }

        let truncated = exact.checked_div(10).unwrap_or(0);
        let even = if truncated.checked_rem(2) == Some(0) {
            Some(truncated)
        } else {
            truncated.checked_add(1)
        };
        let shortest = self.digits().parse::<u128>().ok();
        let is_candidate = shortest == Some(truncated) || shortest == truncated.checked_add(1);

        let Some(even) = even.filter(|&even| is_candidate && shortest != Some(even)) else {
            return;
        };
        let mut written = StackText::<40>::new();

        if write!(written, "{even}").is_err() || written.len != self.len {
            return;
        }

        let mut candidate = StackText::<48>::new();

        if write!(candidate, "{even}e{}", self.places()).is_err()
            || candidate.as_str().parse::<f64>() != Ok(number)
        {
            return;
        }

        let digits = written.bytes.get(..written.len).unwrap_or_default();

        if let Some(slots) = self.digits.get_mut(..digits.len()) {
            slots.copy_from_slice(digits);
        }
    }
}

// The digits of a finite, non-zero double's exact decimal expansion as an
// integer `N`, the double being `N` times a power of ten, where `N` fits in
// a `u128`; a tie needs at most 18 digits. The double is `m * 2^q` with
// `m` odd: for a negative `q` that is `m * 5^-q * 10^q`, and for a positive
// one `m / 5^q * 10^q`, where `5^q` divides `m`, and otherwise its digits end
// in an even one.
fn exact_digits(number: f64) -> Option<u128> {
    let bits = number.to_bits();
    let fraction = bits & ((1 << 52) - 1);
    let biased = (bits >> 52) & 0x7ff;
    let (significand, power) = if biased == 0 {
        (fraction, -1074)
    } else {
        (
            fraction | (1 << 52),
            i64::try_from(biased).ok()?.checked_sub(1075)?,
        )
    };
    let zeros = significand.trailing_zeros();
    let odd = significand.checked_shr(zeros)?;
    let power = power.checked_add(i64::from(zeros))?;

    if power >= 0 {
        let five = 5_u64.checked_pow(u32::try_from(power).ok()?)?;

        (odd.checked_rem(five)? == 0).then(|| u128::from(odd.checked_div(five).unwrap_or(0)))
    } else {
        5_u128
            .checked_pow(u32::try_from(power.unsigned_abs()).ok()?)?
            .checked_mul(u128::from(odd))
    }
}

/// The ordinary numeric conversion of text (section 4): what a numeric
/// comparison, `lt`, `lte`, `gt` or `gte`, reads the value and each option
/// key as (section 11.1). NaN is no number, and a key that reads as NaN is
/// never selected by one; an infinity is a number there.
///
/// The conversion is ECMAScript's StringToNumber. Members of section 6's
/// whitespace class are removed from both ends, which is exactly
/// ECMAScript's StrWhiteSpaceChar; empty or blank text is 0; `0x`, `0o` and
/// `0b` introduce an unsigned integer in that base; `Infinity` is spelled
/// exactly; anything else must be a StrDecimalLiteral, and one past the
/// largest double is an infinity. What a formatting modifier or a plural
/// selection reads is [`modifier_input`], which reads blank text and an
/// infinity as no number.
///
/// ```
/// use curly_message_parser::numeric_conversion;
///
/// assert_eq!(numeric_conversion(" 12 "), 12.0);
/// assert_eq!(numeric_conversion("2.0"), 2.0);
/// assert_eq!(numeric_conversion("0x10"), 16.0);
/// assert_eq!(numeric_conversion(""), 0.0);
/// assert_eq!(numeric_conversion("  "), 0.0);
/// assert_eq!(numeric_conversion("1e999"), f64::INFINITY);
/// assert_eq!(numeric_conversion("-Infinity"), f64::NEG_INFINITY);
/// assert!(numeric_conversion("NaN").is_nan());
/// assert!(numeric_conversion("inf").is_nan());
/// assert!(numeric_conversion("1_000").is_nan());
/// assert!(numeric_conversion("12px").is_nan());
/// ```
pub fn to_number(text: &str) -> f64 {
    let text = text.trim_matches(is_blank);

    match text {
        "" => return 0.0,
        "Infinity" | "+Infinity" => return f64::INFINITY,
        "-Infinity" => return f64::NEG_INFINITY,
        _ => {}
    }

    if let [b'0', prefix, digits @ ..] = text.as_bytes() {
        let radix = match prefix {
            b'x' | b'X' => Some(16),
            b'o' | b'O' => Some(8),
            b'b' | b'B' => Some(2),
            _ => None,
        };

        if let Some(radix) = radix {
            return radix_number(digits, radix);
        }
    }

    if is_decimal_literal(text.as_bytes()) {
        // The literal is checked first, so Rust's own grammar, which accepts
        // `inf` and `nan` in any case, never reads text ECMAScript rejects.
        text.parse().unwrap_or(f64::NAN)
    } else {
        f64::NAN
    }
}

// An unsigned integer in a base that is a power of two, rounded to the nearest
// double as ECMAScript rounds it: the first 128 bits are kept, any non-zero
// digit beyond them sets the lowest bit, and the conversion to a double then
// rounds once and correctly.
fn radix_number(digits: &[u8], radix: u32) -> f64 {
    if digits.is_empty() {
        return f64::NAN;
    }

    let bits = radix.trailing_zeros();
    let mut kept: u128 = 0;
    let mut dropped: u32 = 0;
    let mut sticky = false;

    for &byte in digits {
        let Some(digit) = char::from(byte).to_digit(radix) else {
            return f64::NAN;
        };

        match kept
            .checked_mul(u128::from(radix))
            .and_then(|wide| wide.checked_add(u128::from(digit)))
        {
            Some(wide) if dropped == 0 => kept = wide,
            _ => {
                dropped = dropped.saturating_add(1);
                sticky |= digit != 0;
            }
        }
    }

    let shift = i32::try_from(dropped.saturating_mul(bits))
        .unwrap_or(i32::MAX)
        .min(2048);

    (kept | u128::from(sticky)) as f64 * 2f64.powi(shift)
}

// `[+-]? (digits (. digits?)? | . digits) ([eE] [+-]? digits)?`, the whole text.
fn is_decimal_literal(bytes: &[u8]) -> bool {
    let digits = |from: usize| {
        bytes.get(from..).map_or(0, |rest| {
            rest.iter().take_while(|byte| byte.is_ascii_digit()).count()
        })
    };
    let mut at = usize::from(matches!(bytes.first(), Some(b'+' | b'-')));
    let whole = digits(at);

    at = at.saturating_add(whole);

    let mut fraction = 0;

    if bytes.get(at) == Some(&b'.') {
        fraction = digits(at.saturating_add(1));
        at = at.saturating_add(1).saturating_add(fraction);
    }

    if whole == 0 && fraction == 0 {
        return false;
    }

    if matches!(bytes.get(at), Some(b'e' | b'E')) {
        at = at.saturating_add(1);

        if matches!(bytes.get(at), Some(b'+' | b'-')) {
            at = at.saturating_add(1);
        }

        let exponent = digits(at);

        if exponent == 0 {
            return false;
        }

        at = at.saturating_add(exponent);
    }

    at == bytes.len()
}

const DAY: i64 = 86_400_000;

// The largest time value ECMAScript's TimeClip keeps, either side of the epoch.
const TIME_CLIP: f64 = 8.64e15;

/// The number section 11.2's test reads text as: what a formatting modifier
/// formats (section 11.2), and what `plural` and `ordinal` select for, the
/// value and an option key that is a number alike (section 11.5).
///
/// It is the [`numeric_conversion`](crate::numeric_conversion) of the text
/// where that is finite, and none where the text is empty or blank
/// (section 11.2), which the conversion reads as 0 and would format a number
/// nobody wrote, or where the conversion yields NaN or an infinity.
///
/// ```
/// use curly_message_parser::modifier_input;
///
/// assert_eq!(modifier_input(" 12 "), Some(12.0));
/// assert_eq!(modifier_input("+1e3"), Some(1000.0));
/// assert_eq!(modifier_input("0"), Some(0.0));
/// assert_eq!(modifier_input(""), None);
/// assert_eq!(modifier_input("  "), None);
/// assert_eq!(modifier_input("1e999"), None);
/// assert_eq!(modifier_input("Infinity"), None);
/// assert_eq!(modifier_input("NaN"), None);
/// assert_eq!(modifier_input("12px"), None);
/// ```
pub fn modifier_input(text: &str) -> Option<f64> {
    if text.chars().all(is_blank) {
        return None;
    }

    let number = to_number(text);

    number.is_finite().then_some(number)
}

/// ECMAScript's ToNumber over the value model: `Undefined` is NaN, `Null` 0,
/// a boolean 1 or 0, text and a host value's text by StringToNumber. An array
/// or an object is NaN, where ECMAScript would read the text its `toString`
/// gives.
pub(crate) fn to_number_value(value: &Value) -> f64 {
    match value {
        Value::Undefined | Value::Array(_) | Value::Object(_) => f64::NAN,
        Value::Null => 0.0,
        Value::Bool(flag) => f64::from(u8::from(*flag)),
        Value::Number(number) => *number,
        #[expect(
            clippy::cast_precision_loss,
            reason = "ToNumber rounds an integer to the nearest double"
        )]
        Value::Integer(number) => *number as f64,
        #[expect(
            clippy::cast_precision_loss,
            reason = "ToNumber rounds an integer to the nearest double"
        )]
        Value::Unsigned(number) => *number as f64,
        Value::String(text) => to_number(text),
        Value::Host(host) => display(&**host).map_or(f64::NAN, |text| to_number(&text)),
    }
}

/// The instant text names, in milliseconds since the epoch, by the grammar
/// `date` reads after a timestamp: `YYYY[-MM[-DD]]`, or `+YYYYYY[-MM[-DD]]`
/// or `-YYYYYY[-MM[-DD]]`; then optionally `T`, `t` or one space and
/// `HH:mm[:ss[.fraction]]`; then, after at most one space, `Z`, `z`, `UTC`,
/// or an offset of `+` or `-` and `HH:mm`, `HHmm` or `HH:mm:ss`; then any
/// number of bracketed annotations, read and ignored.
/// What names no offset is in UTC, since there is no local zone to read it
/// in. A day past the month's last rolls into the next, as JavaScript's
/// parser rolls it, and an instant outside TimeClip is none.
pub(crate) fn date_input(text: &str) -> Option<f64> {
    let mut reader = Reader {
        bytes: text.as_bytes(),
        at: 0,
    };
    let year = match reader.peek() {
        Some(sign @ (b'+' | b'-')) => {
            reader.at = reader.at.checked_add(1)?;

            let digits = reader.digits(6)?;

            // ECMAScript gives the year zero one spelling.
            if sign == b'-' && digits == 0 {
                return None;
            }

            if sign == b'-' {
                digits.checked_neg()?
            } else {
                digits
            }
        }
        _ => reader.digits(4)?,
    };
    let month = if reader.eat(b'-') {
        Some(reader.digits(2).filter(|month| (1..=12).contains(month))?)
    } else {
        None
    };
    let day = if month.is_some() && reader.eat(b'-') {
        reader.digits(2).filter(|day| (1..=31).contains(day))?
    } else {
        1
    };
    let mut time = 0;
    let mut offset = 0;

    if reader.eat(b'T') || reader.eat(b't') || reader.eat(b' ') {
        time = reader.time()?;

        let spaced = reader.eat(b' ');
        let start = reader.at;

        // A zone begun and not finished names none, and is no date.
        match reader.zone() {
            Some(zone) => offset = zone,
            None if spaced || reader.at != start => return None,
            None => {}
        }
    }

    while reader.eat(b'[') {
        while !reader.eat(b']') {
            reader.peek()?;
            reader.at = reader.at.checked_add(1)?;
        }
    }

    if reader.at != text.len() {
        return None;
    }

    let days = days_from_civil(year, month.unwrap_or(1), day)?;
    let milliseconds = days
        .checked_mul(DAY)?
        .checked_add(time)?
        .checked_sub(offset)?;

    #[expect(
        clippy::cast_precision_loss,
        reason = "TimeClip bounds the instant far inside a double's integers"
    )]
    let milliseconds = milliseconds as f64;

    (milliseconds.abs() <= TIME_CLIP).then_some(milliseconds)
}

struct Reader<'t> {
    bytes: &'t [u8],
    at: usize,
}

impl Reader<'_> {
    fn peek(&self) -> Option<u8> {
        self.bytes.get(self.at).copied()
    }

    fn eat(&mut self, byte: u8) -> bool {
        if self.peek() == Some(byte) {
            self.at = self.at.saturating_add(1);

            true
        } else {
            false
        }
    }

    // Exactly `count` ASCII digits, as a number.
    fn digits(&mut self, count: usize) -> Option<i64> {
        let end = self.at.checked_add(count)?;
        let digits = self.bytes.get(self.at..end)?;
        let mut number: i64 = 0;

        for digit in digits {
            if !digit.is_ascii_digit() {
                return None;
            }

            number = number
                .checked_mul(10)?
                .checked_add(i64::from(digit.wrapping_sub(b'0')))?;
        }

        self.at = end;

        Some(number)
    }

    // `HH:mm[:ss[.fraction]]`, in milliseconds into the day; `24:00` is the
    // day's end.
    fn time(&mut self) -> Option<i64> {
        let hour = self.digits(2).filter(|hour| *hour <= 24)?;

        if !self.eat(b':') {
            return None;
        }

        let minute = self.digits(2).filter(|minute| *minute <= 59)?;
        let mut second = 0;
        let mut millisecond = 0;

        if self.eat(b':') {
            second = self.digits(2).filter(|second| *second <= 59)?;

            if self.eat(b'.') {
                let start = self.at;
                let mut scale = 100;

                while let Some(digit) = self.peek().filter(u8::is_ascii_digit) {
                    millisecond = i64::from(digit.wrapping_sub(b'0'))
                        .checked_mul(scale)?
                        .checked_add(millisecond)?;
                    scale /= 10;
                    self.at = self.at.saturating_add(1);
                }

                if self.at == start {
                    return None;
                }
            }
        }

        if hour == 24 && (minute, second, millisecond) != (0, 0, 0) {
            return None;
        }

        hour.checked_mul(3_600_000)?
            .checked_add(minute.checked_mul(60_000)?)?
            .checked_add(second.checked_mul(1000)?)?
            .checked_add(millisecond)
    }

    // An offset from UTC in milliseconds, where the text names one.
    fn zone(&mut self) -> Option<i64> {
        if self.eat(b'Z') || self.eat(b'z') {
            return Some(0);
        }

        if self.bytes.get(self.at..)?.starts_with(b"UTC") {
            self.at = self.at.checked_add(3)?;

            return Some(0);
        }

        let sign = match self.peek()? {
            b'+' => 1,
            b'-' => -1,
            _ => return None,
        };

        self.at = self.at.checked_add(1)?;

        let hours = self.digits(2).filter(|hours| *hours <= 23)?;
        let colon = self.eat(b':');
        let minutes = self.digits(2).filter(|minutes| *minutes <= 59)?;
        let seconds = if colon && self.eat(b':') {
            self.digits(2).filter(|seconds| *seconds <= 59)?
        } else {
            0
        };

        hours
            .checked_mul(3600)?
            .checked_add(minutes.checked_mul(60)?)?
            .checked_add(seconds)?
            .checked_mul(1000)?
            .checked_mul(sign)
    }
}

// The days from the epoch to a proleptic Gregorian date; a day past the
// month's last counts on into the next month.
fn days_from_civil(year: i64, month: i64, day: i64) -> Option<i64> {
    let year = if month <= 2 {
        year.checked_sub(1)?
    } else {
        year
    };
    let era = year.div_euclid(400);
    let year_of_era = year.rem_euclid(400);
    let shifted_month = if month > 2 {
        month.checked_sub(3)?
    } else {
        month.checked_add(9)?
    };
    let day_of_year = shifted_month
        .checked_mul(153)?
        .checked_add(2)?
        .checked_div(5)?
        .checked_add(day)?
        .checked_sub(1)?;
    let day_of_era = year_of_era
        .checked_mul(365)?
        .checked_add(year_of_era / 4)?
        .checked_sub(year_of_era / 100)?
        .checked_add(day_of_year)?;

    era.checked_mul(146_097)?
        .checked_add(day_of_era)?
        .checked_sub(719_468)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::indexing_slicing)]

    use super::{date_input, modifier_input, to_js_string, to_number, to_number_value};
    use crate::value::{Object, Value};

    // Each row was read off Node 22: `String(n)`.
    #[test]
    fn numbers_are_written_as_ecmascript_writes_them() {
        let cases: [(f64, &str); 22] = [
            (0.0, "0"),
            (-0.0, "0"),
            (42.0, "42"),
            (-42.5, "-42.5"),
            (0.1, "0.1"),
            (0.1 + 0.2, "0.30000000000000004"),
            (1e21, "1e+21"),
            (1e20, "100000000000000000000"),
            (123_456_789_012_345_680_000.0, "123456789012345680000"),
            (1e-6, "0.000001"),
            (1e-7, "1e-7"),
            (1.5e-7, "1.5e-7"),
            (2.5e25, "2.5e+25"),
            (f64::MAX, "1.7976931348623157e+308"),
            (f64::MIN_POSITIVE, "2.2250738585072014e-308"),
            (5e-324, "5e-324"),
            (f64::INFINITY, "Infinity"),
            (f64::NEG_INFINITY, "-Infinity"),
            (f64::NAN, "NaN"),
            (9_007_199_254_740_993.0, "9007199254740992"),
            (1.0, "1"),
            (123.456, "123.456"),
        ];

        for (number, text) in cases {
            assert_eq!(to_js_string(number), text, "{number:?}");
        }
    }

    // An integer below 2^53 is written from its own digits; at 2^53 and past
    // it, and short of an integer, the shortest digits are worked out. Each
    // row was read off Node 22: `String(n)`.
    #[test]
    fn integers_either_side_of_two_to_the_fifty_third_are_written_alike() {
        let cases: [(f64, &str); 10] = [
            (9_007_199_254_740_991.0, "9007199254740991"),
            (-9_007_199_254_740_991.0, "-9007199254740991"),
            (9_007_199_254_740_992.0, "9007199254740992"),
            (-9_007_199_254_740_992.0, "-9007199254740992"),
            (9_007_199_254_740_994.0, "9007199254740994"),
            (10_000_000_000_000_000.0, "10000000000000000"),
            (4_503_599_627_370_495.5, "4503599627370495.5"),
            (-1.0, "-1"),
            (1000.0, "1000"),
            (999.999_999_999_999_9, "999.9999999999999"),
        ];

        for (number, text) in cases {
            assert_eq!(to_js_string(number), text, "{number:?}");
        }
    }

    // Each row was read off Node 22: `Number(text)`.
    #[test]
    fn text_is_read_as_ecmascript_reads_it() {
        let cases: [(&str, f64); 30] = [
            ("", 0.0),
            ("   ", 0.0),
            (" 12 ", 12.0),
            ("\u{a0}\u{3000}12\u{feff}\u{2028}", 12.0),
            ("12px", f64::NAN),
            ("0x10", 16.0),
            ("0X1f", 31.0),
            ("0x1g", f64::NAN),
            ("0x", f64::NAN),
            ("-0x10", f64::NAN),
            ("0o17", 15.0),
            ("0b101", 5.0),
            ("0b102", f64::NAN),
            ("Infinity", f64::INFINITY),
            ("+Infinity", f64::INFINITY),
            ("-Infinity", f64::NEG_INFINITY),
            ("inf", f64::NAN),
            ("INF", f64::NAN),
            ("nan", f64::NAN),
            ("infinity", f64::NAN),
            ("1_000", f64::NAN),
            ("1.", 1.0),
            (".5", 0.5),
            (".", f64::NAN),
            ("+.5e-3", 0.0005),
            ("1e", f64::NAN),
            ("1e+", f64::NAN),
            ("-1E3", -1000.0),
            ("1e400", f64::INFINITY),
            ("2.0", 2.0),
        ];

        for (text, number) in cases {
            let read = to_number(text);

            assert!(
                read == number || (read.is_nan() && number.is_nan()),
                "{text:?}: {read:?}"
            );
        }

        assert!(to_number("-0").is_sign_negative());
        assert_eq!(to_number("0x1fffffffffffff"), 9_007_199_254_740_991.0);
        assert_eq!(to_number("0x20000000000001"), 9_007_199_254_740_992.0);
        assert_eq!(to_number("0x20000000000003"), 9_007_199_254_740_996.0);
        assert_eq!(
            to_number(&format!("0x{}", "f".repeat(40))),
            1.461_501_637_330_903e48
        );
        assert_eq!(
            to_number(&format!("0x1{}1", "0".repeat(40))),
            2f64.powi(164)
        );
        assert_eq!(to_number(&format!("0x{}", "f".repeat(300))), f64::INFINITY);
        assert_eq!(to_number(&"1".repeat(400)), f64::INFINITY);
        assert_eq!(to_number(&"1".repeat(300)), 1.111_111_111_111_111_2e299);
    }

    // The values a formatting modifier reads as numbers, and their near
    // misses.
    #[test]
    fn a_modifier_reads_finite_numbers_written_as_text() {
        let cases: [(&str, Option<f64>); 10] = [
            (" 12 ", Some(12.0)),
            ("12px", None),
            ("0x10", Some(16.0)),
            ("0x1g", None),
            ("-0", Some(-0.0)),
            ("1e3", Some(1000.0)),
            ("Infinity", None),
            ("inf", None),
            ("", None),
            (" \t\n", None),
        ];

        for (text, number) in cases {
            assert_eq!(modifier_input(text), number, "{text:?}");
        }

        assert!(modifier_input("-0").unwrap().is_sign_negative());
    }

    #[test]
    fn a_property_is_read_as_ecmascript_reads_a_value_as_a_number() {
        let object = Value::from(Object::new().with("a", 1));
        let cases: [(Value, f64); 9] = [
            (Value::Null, 0.0),
            (Value::Bool(true), 1.0),
            (Value::Bool(false), 0.0),
            (Value::Number(2.5), 2.5),
            (Value::Integer(-3), -3.0),
            (Value::Unsigned(7), 7.0),
            (Value::from("  "), 0.0),
            (Value::from(" 0x10 "), 16.0),
            (Value::host(42), 42.0),
        ];

        for (value, number) in cases {
            let read = to_number_value(&value);

            assert_eq!(read, number, "{value:?}");
            assert!(
                read.is_sign_positive() || number.is_sign_negative(),
                "{value:?}"
            );
        }

        for value in [
            Value::Undefined,
            Value::from("12px"),
            Value::from(vec![1]),
            object,
        ] {
            assert!(to_number_value(&value).is_nan(), "{value:?}");
        }
    }

    // Node's `Date.parse` where it reads the text too, and the spellings of
    // the date crates' `Display` it does not read.
    #[test]
    fn date_text_is_read_by_its_grammar() {
        let cases: [(&str, Option<f64>); 34] = [
            ("2024-03-05T10:00:00Z", Some(1_709_632_800_000.0)),
            ("2024-03-05T10:00:00.000Z", Some(1_709_632_800_000.0)),
            (
                "2024-03-05T10:00:00.123456789+01:00",
                Some(1_709_629_200_123.0),
            ),
            ("2024-03-05t10:00:00z", Some(1_709_632_800_000.0)),
            ("2024-03-05T10:00Z", Some(1_709_632_800_000.0)),
            ("2024-03-05T10:00:00.5Z", Some(1_709_632_800_500.0)),
            ("2024-03-05T10:00:00+0100", Some(1_709_629_200_000.0)),
            ("2024-03-05T10:00:00", Some(1_709_632_800_000.0)),
            ("2024-03-05", Some(1_709_596_800_000.0)),
            ("2024-03", Some(1_709_251_200_000.0)),
            ("+002024-03-05T10:00:00Z", Some(1_709_632_800_000.0)),
            ("-000001-01-01T00:00:00Z", Some(-62_198_755_200_000.0)),
            ("2024-02-30", Some(1_709_251_200_000.0)),
            ("2024-03-05T24:00:00Z", Some(1_709_683_200_000.0)),
            ("+275760-09-13T00:00:00Z", Some(8.64e15)),
            // chrono's `DateTime<Utc>`, `DateTime<FixedOffset>` and
            // `NaiveDateTime`.
            ("2024-03-05 10:00:00 UTC", Some(1_709_632_800_000.0)),
            ("2024-03-05 10:00:00 +01:00", Some(1_709_629_200_000.0)),
            ("2024-03-05 10:00:00", Some(1_709_632_800_000.0)),
            // The `time` crate's `OffsetDateTime`.
            ("2024-03-05 10:00:00.0 +00:00:00", Some(1_709_632_800_000.0)),
            ("2024-03-05 10:00:00.0 -01:30:00", Some(1_709_638_200_000.0)),
            // jiff's `Zoned`, with its annotations.
            (
                "2024-03-05T11:00:00+01:00[Europe/Prague]",
                Some(1_709_632_800_000.0),
            ),
            (
                "2024-03-05T05:00:00-05:00[America/New_York][u-ca=iso8601]",
                Some(1_709_632_800_000.0),
            ),
            ("-000000-01-01T00:00:00Z", None),
            ("+275760-09-13T00:00:00.001Z", None),
            ("2024-03-05T24:00:01Z", None),
            ("2024-03-05T10:00:60Z", None),
            ("2024-03-05T10Z", None),
            ("2024-03-05T10:00:00+01", None),
            ("2024-13-01", None),
            ("2024-03-32", None),
            ("24-03-05", None),
            ("2024-03-05x", None),
            ("2024-03-05 10:00:00 ", None),
            ("2024-03-05T10:00:00[Europe/Prague", None),
        ];

        for (text, milliseconds) in cases {
            assert_eq!(date_input(text), milliseconds, "{text:?}");
        }
    }
}
