use std::borrow::Cow;
use std::collections::HashSet;
use std::sync::Arc;

use crate::MAX_NESTING;
use crate::builtins::{Builtin, folded};
use crate::formatting::Formatting;
use crate::intl::Category;
use crate::number::modifier_input;
use crate::parser::Modifiers;
use crate::scan::Scanner;
use crate::syntax::{Placeholder, placeholder};

/// What a selection selects by.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum SelectorKind {
    /// `plural`: a number, or its cardinal category in the locale.
    Plural,
    /// `ordinal`: an integer, or its ordinal category in the locale.
    Ordinal,
    /// `eq`, named or implied by options with no modifier: the value's text.
    Select,
}

impl SelectorKind {
    /// The kind as every implementation spells it.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Plural => "plural",
            Self::Ordinal => "ordinal",
            Self::Select => "select",
        }
    }

    fn named(name: &str) -> Option<Self> {
        match (Builtin::named(name), Formatting::named(name)) {
            (Some(Builtin::Eq), _) => Some(Self::Select),
            (_, Some(Formatting::Plural)) => Some(Self::Plural),
            (_, Some(Formatting::Ordinal)) => Some(Self::Ordinal),
            _ => None,
        }
    }

    // What an option key selects for. Two keys that select for the same are
    // one to the selection, and the first of them answers; a key that selects
    // for nothing has no identity.
    fn identity(self, key: &str) -> Option<Identity<'_>> {
        let formatting = match self {
            Self::Select => return Some(Identity::Text(folded(key))),
            Self::Plural => Formatting::Plural,
            Self::Ordinal => Formatting::Ordinal,
        };

        match modifier_input(key) {
            // Adding zero makes a negative zero the positive one.
            Some(number) => formatting
                .selects_for(number)
                .then(|| Identity::Number((number + 0.0).to_bits())),
            None => Category::named(key).map(|category| Identity::Text(category.as_str().into())),
        }
    }
}

#[derive(PartialEq, Eq, Hash)]
enum Identity<'t> {
    Text(Cow<'t, str>),
    Number(u64),
}

/// A selection a message makes, as
/// [`Parser::selectors`](crate::Parser::selectors) lists it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Selector {
    param: Arc<str>,
    kind: SelectorKind,
    branches: Arc<[Arc<str>]>,
    when: Arc<[Enclosing]>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct Enclosing {
    param: Arc<str>,
    branch: Arc<str>,
}

impl Selector {
    /// The payload key it selects by, unescaped.
    pub fn param(&self) -> &str {
        &self.param
    }

    /// What it selects by.
    pub fn kind(&self) -> SelectorKind {
        self.kind
    }

    /// Every option key it writes, unescaped, in source order and each text
    /// once, a key that can never select included. `default` is none, and a
    /// selection that writes no option has none.
    pub fn branches(&self) -> impl DoubleEndedIterator<Item = &str> + ExactSizeIterator + Clone {
        self.branches.iter().map(|branch| &**branch)
    }

    /// The selections it stands under, outermost first: the key each selects
    /// by, and the branch of it that holds this one, as that selection's
    /// [`branches`](Self::branches) has it.
    pub fn when(
        &self,
    ) -> impl DoubleEndedIterator<Item = (&str, &str)> + ExactSizeIterator + Clone {
        self.when.iter().map(|held| (&*held.param, &*held.branch))
    }
}

// A placeholder to read, the text after it up to `to` left for once it is.
struct Frame {
    open: usize,
    close: usize,
    to: usize,
    depth: usize,
    when: Arc<[Enclosing]>,
}

// The options of a placeholder whose values some resolution renders.
enum Reads {
    None,
    All,
    Selected(SelectorKind),
}

fn reads(declared: &Placeholder<Cow<'_, str>>, modifiers: &Modifiers) -> Reads {
    let name = match &*declared.modifier {
        "" if !declared.options.is_empty() => "eq",
        name => name,
    };

    if declared.key.is_none() {
        Reads::None
    } else if modifiers.contains_key(name) {
        Reads::All
    } else if let Some(kind) = SelectorKind::named(name) {
        Reads::Selected(kind)
    } else if Builtin::named(name).is_some() {
        Reads::All
    } else {
        Reads::None
    }
}

pub(crate) fn selectors(scan: &Scanner<'_>, modifiers: &Modifiers) -> Vec<Selector> {
    let text = scan.text();
    let mut selectors = Vec::new();
    let mut frames = Vec::new();
    let mut held = Vec::new();
    let first = |(from, to): (usize, usize), depth, when: &dyn Fn() -> Arc<[Enclosing]>| {
        scan.next(from, to).map(|(open, close)| Frame {
            open,
            close,
            to,
            depth,
            when: when(),
        })
    };

    frames.extend(first((0, text.len()), 1, &|| Arc::new([])));

    while let Some(Frame {
        open,
        close,
        to,
        depth,
        when,
    }) = frames.pop()
    {
        let declared = placeholder(scan, open, close, |named| named.name);
        let reads = reads(&declared, modifiers);
        // A placeholder past the limit takes its fallback chain unread, and
        // so would every one it holds.
        let within = depth < MAX_NESTING;
        let below = depth.saturating_add(1);

        frames.extend(first((close, to), depth, &|| when.clone()));

        match reads {
            Reads::None => {}
            Reads::All if within => held.extend(
                declared
                    .options
                    .iter()
                    .filter_map(|option| first(option.value, below, &|| when.clone())),
            ),
            Reads::All => {}
            Reads::Selected(kind) => {
                let param: Arc<str> = declared.key.as_deref().unwrap_or_default().into();
                let mut branches = Vec::new();
                let mut texts = HashSet::new();
                let mut identities = HashSet::new();

                for option in &declared.options {
                    let key = option.key.read(text);

                    if !texts.insert(key) {
                        continue;
                    }

                    let branch: Arc<str> = key.into();

                    if within
                        && kind
                            .identity(key)
                            .is_some_and(|identity| identities.insert(identity))
                    {
                        held.extend(first(option.value, below, &|| {
                            when.iter()
                                .cloned()
                                .chain([Enclosing {
                                    param: param.clone(),
                                    branch: branch.clone(),
                                }])
                                .collect()
                        }));
                    }

                    branches.push(branch);
                }

                selectors.push(Selector {
                    param,
                    kind,
                    branches: branches.into(),
                    when: when.clone(),
                });
            }
        }

        if within && let Some(value) = declared.inline_default {
            held.extend(first(value, below, &|| when.clone()));
        }

        // The inline default stands anywhere among the options, and what the
        // message writes last goes in first.
        held.sort_unstable_by_key(|frame: &Frame| frame.open);
        frames.extend(held.drain(..).rev());
    }

    selectors
}

#[cfg(test)]
mod tests {
    #![allow(clippy::arithmetic_side_effects)]

    use std::collections::HashMap;

    use super::selectors;
    use crate::scan::Scanner;

    // The bytes the scan reads, a verdict once settled being read no more.
    fn steps(message: &str) -> usize {
        let scan = Scanner::new(message);

        selectors(&scan, &HashMap::new());

        scan.steps()
    }

    #[test]
    fn a_message_is_scanned_in_steps_linear_in_its_length() {
        let shapes: [fn(usize) -> String; 4] = [
            |n| format!("{}x{}", "{{v; a:".repeat(n), "}}".repeat(n)),
            |n| format!("{{{{v{}}}}}", "; a:{{w; b:c}}".repeat(n)),
            |n| "{{v; a:{{w; b:c}}}} ".repeat(n),
            |n| "{{v; a:".repeat(n),
        ];

        for shape in shapes {
            let (once, twice) = (steps(&shape(2_000)), steps(&shape(4_000)));

            assert!(twice <= once * 2 + 100, "{once} {twice}: {}", shape(2));
        }
    }
}
