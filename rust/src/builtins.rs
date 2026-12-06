use std::borrow::Cow;
use std::cmp::Ordering;

use crate::number::to_number;
use crate::walk::Options;

/// The comparisons of section 11.1.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Builtin {
    Eq,
    Ne,
    Lt,
    Gt,
    Lte,
    Gte,
}

/// What a comparison selected: one of the options, by its place in source
/// order, or the fallback chain.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Selected {
    Option(usize),
    Default,
}

impl Builtin {
    pub(crate) fn named(name: &str) -> Option<Self> {
        match name {
            "eq" => Some(Self::Eq),
            "ne" => Some(Self::Ne),
            "lt" => Some(Self::Lt),
            "gt" => Some(Self::Gt),
            "lte" => Some(Self::Lte),
            "gte" => Some(Self::Gte),
            _ => None,
        }
    }

    /// Whether the modifier selects among the options a placeholder declares,
    /// so that one declaring none was asked to select from nothing.
    pub(crate) fn is_selection(self) -> bool {
        matches!(
            self,
            Self::Eq | Self::Ne | Self::Lt | Self::Gt | Self::Lte | Self::Gte
        )
    }

    // A comparison reads keys alone, each from `text`, the message. The
    // option it selects is message text, which the walk renders after it, so
    // no comparison reaches the walk again. It stands in a frame of its own:
    // what a comparison lowercases is no part of what a level of the walk
    // keeps standing.
    #[inline(never)]
    pub(crate) fn select(self, text: &str, value: &str, options: &Options<'_>) -> Selected {
        let found = match self {
            Self::Eq => equal(text, value, options),
            Self::Ne => unequal(text, value, options),
            Self::Lt => ordered(text, value, options, Ordering::Less),
            Self::Gt => ordered(text, value, options, Ordering::Greater),
            Self::Lte => equal(text, value, options)
                .or_else(|| ordered(text, value, options, Ordering::Less)),
            Self::Gte => equal(text, value, options)
                .or_else(|| ordered(text, value, options, Ordering::Greater)),
        };

        found.map_or(Selected::Default, Selected::Option)
    }
}

// The value is lowercased once, ahead of the options: what that costs grows
// with the value, and a comparison's cost adds it to its options rather than
// multiplying the two. Text in ASCII lowercases in place, so neither it nor a
// key in ASCII is copied; a key outside it is lowercased as a string, which
// can bring a character outside ASCII inside it (the Kelvin sign to `k`).
fn equal(text: &str, value: &str, options: &Options<'_>) -> Option<usize> {
    let needle = lowered(value);

    options.position(text, |key| same(key, &needle))
}

fn unequal(text: &str, value: &str, options: &Options<'_>) -> Option<usize> {
    let needle = lowered(value);

    options.position(text, |key| !same(key, &needle))
}

fn lowered(value: &str) -> Cow<'_, str> {
    if value.is_ascii() {
        Cow::Borrowed(value)
    } else {
        Cow::Owned(value.to_lowercase())
    }
}

// Whether a key lowercases to what the needle does. The needle is the value
// lowercased, or the value itself where it is ASCII, and a key outside ASCII
// is lowercased here: what is left to lowercase on either side is ASCII, which
// the comparison folds.
fn same(key: &str, needle: &str) -> bool {
    if key.is_ascii() {
        key.eq_ignore_ascii_case(needle)
    } else {
        key.to_lowercase().eq_ignore_ascii_case(needle)
    }
}

// A numeric comparison reads only the options it can order: a key that is no
// number can never be selected by one. The order is a list of places sorted
// stably, so ties keep source order and the options themselves stay as
// written. `Less` asks for the first key greater than the value, scanning
// upward; `Greater` for the first key less than it, scanning downward.
fn ordered(text: &str, value: &str, options: &Options<'_>, direction: Ordering) -> Option<usize> {
    let input = to_number(value);
    let mut keys: Vec<(usize, f64)> = options
        .keys(text)
        .enumerate()
        .map(|(at, key)| (at, to_number(key)))
        .filter(|(_, key)| !key.is_nan())
        .collect();

    keys.sort_by(|(_, a), (_, b)| {
        let order = a.partial_cmp(b).unwrap_or(Ordering::Equal);

        if direction == Ordering::Less {
            order
        } else {
            order.reverse()
        }
    });

    keys.into_iter()
        .find(|(_, key)| input.partial_cmp(key) == Some(direction))
        .map(|(at, _)| at)
}
