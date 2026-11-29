//! The formatters [`IcuIntl`](super::IcuIntl) built last on a thread, kept
//! for the requests after them that would build them alike.
//!
//! A formatter is built from a locale tag, the numbering system and the
//! calendar its request names, and what it is for (a [`Kind`], which holds
//! every option it is built from), and from nothing else: the number, the
//! instant and the zone are handed to it as it formats. So a kept
//! formatter formats as one built afresh would, and a request finds it by
//! those alone. A thread keeps at most [`FORMATTERS`] of them, built for at
//! most [`BYTES`] of tags, numbering systems and calendars between them, and
//! lets go of the one used longest ago first. The cache is skipped, never
//! waited on, where it is in use or its thread is ending.

use std::cell::RefCell;
use std::rc::Rc;

use icu_datetime::DateTimeFormatter;
use icu_datetime::fieldsets::enums::{CompositeDateTimeFieldSet, CompositeFieldSet};
use icu_decimal::DecimalFormatter;
use icu_experimental::dimension::currency::formatter::CurrencyFormatter;
use icu_experimental::dimension::percent::formatter::PercentFormatter;
use icu_experimental::relativetime::RelativeTimeFormatter;
use icu_plurals::PluralRules;

use crate::ecma::Grouping;
use crate::intl::Unit;

/// The most formatters a thread keeps.
pub(crate) const FORMATTERS: usize = 16;

/// The most bytes of locale tags, numbering systems and calendars the
/// formatters a thread keeps were built for, between them. A request naming
/// more is formatted and nothing is kept for it.
pub(crate) const BYTES: usize = 1024;

/// What a formatter is built for, beside its locale.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Kind {
    Decimal(Grouping),
    Currency {
        code: [u8; 3],
        display: &'static str,
        accounting: bool,
    },
    Percent {
        grouping: Grouping,
        explicit_sign: bool,
    },
    Relative {
        style: &'static str,
        unit: Unit,
        always: bool,
    },
    Plural {
        ordinal: bool,
    },
    /// The date and time styles, which choose the field set, and with it
    /// whether the formatter shows the zone.
    Date(Option<&'static str>, Option<&'static str>),
}

/// Everything a formatter is built from.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Probe<'a> {
    pub(crate) tag: &'a str,
    pub(crate) numbering_system: Option<&'a str>,
    pub(crate) calendar: Option<&'a str>,
    pub(crate) kind: Kind,
}

impl Probe<'_> {
    // The tag's first eight bytes, which tell most tags apart without a
    // comparison of the whole.
    fn head(&self) -> u64 {
        let mut head = [0; 8];

        head.iter_mut()
            .zip(self.tag.as_bytes())
            .for_each(|(byte, &tag)| *byte = tag);

        u64::from_le_bytes(head)
    }

    fn bytes(&self) -> usize {
        self.tag
            .len()
            .saturating_add(self.numbering_system.map_or(0, str::len))
            .saturating_add(self.calendar.map_or(0, str::len))
    }
}

#[derive(Clone)]
pub(crate) enum Formatter {
    Decimal(Rc<DecimalFormatter>),
    Plural(Rc<PluralRules>),
    Currency(Rc<CurrencyFormatter<DecimalFormatter>>),
    Percent(Rc<PercentFormatter<DecimalFormatter>>),
    Relative(Rc<RelativeTimeFormatter>),
    Date(Rc<DateTimeFormatter<CompositeDateTimeFieldSet>>),
    Zoned(Rc<DateTimeFormatter<CompositeFieldSet>>),
}

struct Entry {
    head: u64,
    tag: Box<str>,
    numbering_system: Option<Box<str>>,
    calendar: Option<Box<str>>,
    kind: Kind,
    bytes: usize,
    used: u64,
    formatter: Formatter,
}

impl Entry {
    fn is(&self, probe: &Probe<'_>, head: u64) -> bool {
        self.head == head
            && self.kind == probe.kind
            && *self.tag == *probe.tag
            && self.numbering_system.as_deref() == probe.numbering_system
            && self.calendar.as_deref() == probe.calendar
    }
}

// The entries in no order, each stamped with the turn it was last used on.
struct Kept {
    entries: Vec<Entry>,
    bytes: usize,
    turn: u64,
}

impl Kept {
    fn turn(&mut self) -> u64 {
        self.turn = self.turn.saturating_add(1);
        self.turn
    }
}

thread_local! {
    static KEPT: RefCell<Kept> = const {
        RefCell::new(Kept {
            entries: Vec::new(),
            bytes: 0,
            turn: 0,
        })
    };
}

/// The formatter kept for `probe`, now the latest used.
pub(crate) fn find(probe: &Probe<'_>) -> Option<Formatter> {
    KEPT.try_with(|kept| {
        let mut kept = kept.try_borrow_mut().ok()?;
        let turn = kept.turn();
        let head = probe.head();
        let entry = kept
            .entries
            .iter_mut()
            .find(|entry| entry.is(probe, head))?;

        entry.used = turn;

        Some(entry.formatter.clone())
    })
    .ok()
    .flatten()
}

/// Keeps `formatter`, built for `probe`, letting go of the ones used longest
/// ago until both bounds hold.
pub(crate) fn keep(probe: &Probe<'_>, formatter: Formatter) {
    let bytes = probe.bytes();

    if bytes > BYTES {
        return;
    }

    let _ = KEPT.try_with(|kept| {
        let Ok(mut kept) = kept.try_borrow_mut() else {
            return;
        };

        let head = probe.head();
        let mut oldest = None;

        for (at, entry) in kept.entries.iter().enumerate() {
            if entry.is(probe, head) {
                return;
            }

            if oldest.is_none_or(|(_, used)| entry.used < used) {
                oldest = Some((at, entry.used));
            }
        }

        while let Some((at, _)) = oldest
            && (kept.entries.len() >= FORMATTERS || kept.bytes.saturating_add(bytes) > BYTES)
        {
            let gone = kept.entries.swap_remove(at);

            kept.bytes = kept.bytes.saturating_sub(gone.bytes);
            oldest = kept
                .entries
                .iter()
                .enumerate()
                .min_by_key(|(_, entry)| entry.used)
                .map(|(at, entry)| (at, entry.used));
        }

        let used = kept.turn();

        kept.bytes = kept.bytes.saturating_add(bytes);
        kept.entries.push(Entry {
            head,
            tag: probe.tag.into(),
            numbering_system: probe.numbering_system.map(Into::into),
            calendar: probe.calendar.map(Into::into),
            kind: probe.kind,
            bytes,
            used,
            formatter,
        });
    });
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    fn probe(tag: &str) -> Probe<'_> {
        Probe {
            tag,
            numbering_system: None,
            calendar: None,
            kind: Kind::Plural { ordinal: false },
        }
    }

    fn rules() -> Formatter {
        Formatter::Plural(Rc::new(
            PluralRules::try_new_cardinal(Default::default()).unwrap(),
        ))
    }

    fn held() -> (usize, usize) {
        KEPT.with(|kept| {
            let kept = kept.borrow();

            (kept.entries.len(), kept.bytes)
        })
    }

    fn clear() {
        KEPT.with(|kept| {
            let mut kept = kept.borrow_mut();

            kept.entries.clear();
            kept.bytes = 0;
        });
    }

    // The README and the docs of `IcuIntl` state both bounds.
    #[test]
    fn the_bounds_are_the_ones_the_docs_state() {
        assert_eq!((FORMATTERS, BYTES), (16, 1024));
    }

    #[test]
    fn a_formatter_is_found_by_everything_it_was_built_from() {
        clear();

        let kept = Probe {
            numbering_system: Some("latn"),
            calendar: Some("gregory"),
            ..probe("en")
        };

        keep(&kept, rules());

        assert!(find(&kept).is_some());

        for near in [
            probe("en"),
            Probe {
                tag: "en-US",
                ..kept
            },
            Probe {
                numbering_system: Some("arab"),
                ..kept
            },
            Probe {
                calendar: None,
                ..kept
            },
            Probe {
                kind: Kind::Plural { ordinal: true },
                ..kept
            },
            Probe {
                kind: Kind::Decimal(Grouping::Auto),
                ..kept
            },
            Probe {
                kind: Kind::Date(None, None),
                ..kept
            },
            Probe { kind: EURO, ..kept },
            Probe {
                kind: Kind::Percent {
                    grouping: Grouping::Auto,
                    explicit_sign: false,
                },
                ..kept
            },
            Probe { kind: DAYS, ..kept },
        ] {
            assert!(find(&near).is_none(), "{near:?}");
        }

        keep(&kept, rules());

        assert_eq!(held(), (1, 13));
    }

    const EURO: Kind = currency(*b"EUR", "symbol", false);
    const DAYS: Kind = relative("long", Unit::Day, false);

    const fn currency(code: [u8; 3], display: &'static str, accounting: bool) -> Kind {
        Kind::Currency {
            code,
            display,
            accounting,
        }
    }

    const fn relative(style: &'static str, unit: Unit, always: bool) -> Kind {
        Kind::Relative {
            style,
            unit,
            always,
        }
    }

    // A kind is told apart by every option its formatter is built from.
    #[test]
    fn a_kind_is_found_by_every_option_it_was_built_from() {
        clear();

        let kinds = [
            EURO,
            currency(*b"USD", "symbol", false),
            currency(*b"EUR", "code", false),
            currency(*b"EUR", "symbol", true),
            Kind::Percent {
                grouping: Grouping::Auto,
                explicit_sign: false,
            },
            Kind::Percent {
                grouping: Grouping::Never,
                explicit_sign: false,
            },
            Kind::Percent {
                grouping: Grouping::Auto,
                explicit_sign: true,
            },
            DAYS,
            relative("short", Unit::Day, false),
            relative("long", Unit::Hour, false),
            relative("long", Unit::Day, true),
            Kind::Date(Some("medium"), Some("long")),
            Kind::Date(Some("medium"), Some("full")),
        ];

        for (at, kind) in kinds.iter().enumerate() {
            let probe = Probe {
                kind: *kind,
                ..probe("en")
            };

            assert!(find(&probe).is_none(), "{kind:?}");

            keep(&probe, rules());

            assert!(find(&probe).is_some(), "{kind:?}");
            assert_eq!(held().0, at.saturating_add(1));
        }
    }

    #[test]
    fn the_formatter_used_longest_ago_goes_first() {
        clear();

        let tags: Vec<String> = (0..=FORMATTERS).map(|n| format!("x{n}")).collect();

        for tag in tags.iter().take(FORMATTERS) {
            keep(&probe(tag), rules());
        }

        assert!(find(&probe("x0")).is_some());

        if let Some(last) = tags.last() {
            keep(&probe(last), rules());
        }

        assert_eq!(held().0, FORMATTERS);
        assert!(find(&probe("x0")).is_some());
        assert!(find(&probe("x1")).is_none());
        assert!(tags.iter().skip(2).all(|tag| find(&probe(tag)).is_some()));
    }

    #[test]
    fn the_bytes_kept_stay_within_their_bound() {
        clear();

        let long = "a".repeat(BYTES / 2);
        let longer = "b".repeat(BYTES / 2);
        let longest = "c".repeat(BYTES.saturating_add(1));

        keep(&probe("en"), rules());
        keep(&probe(&long), rules());
        keep(&probe(&longer), rules());

        assert_eq!(held(), (2, BYTES));
        assert!(find(&probe("en")).is_none());

        keep(&probe(&longest), rules());

        assert_eq!(held(), (2, BYTES));
        assert!(find(&probe(&longest)).is_none());
        assert!(find(&probe(&long)).is_some());
    }

    #[test]
    fn a_cache_in_use_is_skipped() {
        clear();
        keep(&probe("en"), rules());

        KEPT.with(|kept| {
            let _held = kept.borrow_mut();

            assert!(find(&probe("en")).is_none());
            keep(&probe("fr"), rules());
        });

        assert_eq!(held(), (1, 2));
    }
}
