use std::borrow::Cow;
use std::cell::{Cell, OnceCell};
use std::sync::LazyLock;

#[cfg(feature = "intl")]
use crate::ecma::{self, Kept, Read};
use crate::intl::{Api, Input, Request, Unit};
use crate::number::{date_input, modifier_input, to_number_value};
use crate::props::{Layers, Props};
use crate::syntax::Segment;
#[cfg(feature = "intl")]
use crate::value::Object;
use crate::value::Value;

/// The formatting modifiers of section 11.2 and the plural selections of
/// section 11.5, which delegate to the configured [`Intl`](crate::Intl).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Formatting {
    Number,
    Date,
    Ago,
    Currency,
    Plural,
    Ordinal,
}

/// What a modifier asks of the facility, or what it settled without asking.
pub(crate) enum Asked {
    Format,
    Select,
    /// The option at this place, whose key is a number the value equals.
    Option(usize),
    /// The value or a property is one the modifier cannot take.
    Failed,
}

/// What a modifier's layers configure it with: the request it hands the
/// facility, whose input each value sets, and the properties it reads
/// itself.
pub(crate) struct Configured<'a> {
    pub(crate) request: Request<'a>,
    // What `currency` multiplies an amount by.
    ratio: f64,
    // The rung `ago` stops at, `None` for `auto`; nothing where `format`
    // names no rung.
    resolution: Option<Option<usize>>,
}

// The properties that decide which digits a number is shown with: `plural`
// reads them from `number`'s layers, so a count and the word agreeing with it
// are decided on the same digits.
const SHOWN_DIGITS: [&str; 9] = [
    "minimumIntegerDigits",
    "minimumFractionDigits",
    "maximumFractionDigits",
    "minimumSignificantDigits",
    "maximumSignificantDigits",
    "roundingIncrement",
    "roundingMode",
    "roundingPriority",
    "trailingZeroDisplay",
];

// The rungs `ago` climbs, each with how many of the rung below it make one.
const LADDER: [(Unit, f64); 7] = [
    (Unit::Second, 1000.0),
    (Unit::Minute, 60.0),
    (Unit::Hour, 60.0),
    (Unit::Day, 24.0),
    (Unit::Week, 7.0),
    (Unit::Month, 13.0 / 3.0),
    (Unit::Year, 12.0),
];

/// What `number`, `currency` and `plural` convert from layers every
/// placeholder of a resolution shares: a property that is text, or a host's
/// value, whose conversion grows with it, is converted here once per
/// resolution; the facility reads its own. Nothing is kept until one is.
#[derive(Default)]
pub(crate) struct Conversions(OnceCell<Box<[Cell<Option<f64>>; 3]>>);

impl Conversions {
    fn number(&self, formatting: Formatting, value: &Value) -> f64 {
        let at = match formatting {
            _ if !matches!(value, Value::String(_) | Value::Host(_)) => None,
            Formatting::Number => Some(0),
            Formatting::Currency => Some(1),
            Formatting::Plural => Some(2),
            Formatting::Date | Formatting::Ago | Formatting::Ordinal => None,
        };
        let Some(at) = at else {
            return to_number_value(value);
        };
        let Some(kept) = self.0.get_or_init(Box::default).get(at) else {
            return to_number_value(value);
        };

        kept.get().unwrap_or_else(|| {
            let number = to_number_value(value);

            kept.set(Some(number));

            number
        })
    }
}

// What a modifier pins, the same for every placeholder.
static CURRENCY: LazyLock<Value> = LazyLock::new(|| Value::from("currency"));
static CARDINAL: LazyLock<Value> = LazyLock::new(|| Value::from("cardinal"));
static ORDINAL: LazyLock<Value> = LazyLock::new(|| Value::from("ordinal"));
static AUTO: LazyLock<Value> = LazyLock::new(|| Value::from("auto"));

// What takes a property out of every layer.
const NOTHING: Cow<'static, Value> = Cow::Owned(Value::Undefined);

// Two fraction digits is what `number` shows where no layer names a maximum:
// a default, not a cap. It widens to reach a larger minimum, as ECMA-402's own
// default does; held at two under a minimum of three it would contradict the
// minimum and fail a number nobody asked to fail.
fn widen<'p>(props: Props<'p>, number: impl Fn(&Value) -> f64) -> Props<'p> {
    let minimum = props.get("minimumFractionDigits").map_or(f64::NAN, number);
    let minimum = if minimum.is_nan() { 0.0 } else { minimum };

    props.or(
        "maximumFractionDigits",
        Cow::Owned(Value::from(minimum.max(2.0))),
    )
}

// A step of the ladder is rounded on its magnitude, half away from zero, and
// given its sign back, so a delta and its negation climb alike.
fn step(value: f64) -> f64 {
    value.abs().round().copysign(value)
}

// Where `ago` stops climbing: at the rung `format` names, singular or
// plural, spelled exactly; `None` for `auto`, which climbs while a rung counts
// at least one.
fn resolution(format: Option<&Value>) -> Option<Option<usize>> {
    let format = match format {
        None => return Some(None),
        Some(Value::String(format)) if &**format == "auto" => return Some(None),
        Some(Value::String(format)) => format,
        Some(_) => return None,
    };

    LADDER
        .iter()
        .position(|(unit, _)| {
            let unit = unit.as_str();

            format
                .strip_prefix(unit)
                .is_some_and(|rest| rest.is_empty() || rest == "s")
        })
        .map(Some)
}

fn climb(milliseconds: f64, resolution: Option<usize>) -> (f64, Unit) {
    let mut value = milliseconds;
    let mut current: Option<usize> = None;

    for (index, (_, multiplier)) in LADDER.iter().enumerate() {
        if current.is_some() && current == resolution {
            break;
        }

        let next = current.is_none_or(|current| current.checked_add(1) == Some(index));

        if !next {
            break;
        }

        let output = step(value / multiplier);

        if current.is_some() && output.abs() < 1.0 && resolution.is_none() {
            break;
        }

        value = output;
        current = Some(index);
    }

    let unit = current
        .and_then(|at| LADDER.get(at))
        .map_or(Unit::Second, |(unit, _)| *unit);

    (value, unit)
}

impl Formatting {
    pub(crate) fn named(name: &str) -> Option<Self> {
        match name {
            "number" => Some(Self::Number),
            "date" => Some(Self::Date),
            "ago" => Some(Self::Ago),
            "currency" => Some(Self::Currency),
            "plural" => Some(Self::Plural),
            "ordinal" => Some(Self::Ordinal),
            _ => None,
        }
    }

    pub(crate) fn is_selection(self) -> bool {
        matches!(self, Self::Plural | Self::Ordinal)
    }

    /// Whether a selection selects for this number: an ordinal of a fraction
    /// names no position.
    pub(crate) fn selects_for(self, number: f64) -> bool {
        self != Self::Ordinal || number.fract() == 0.0
    }

    /// The input a value is, tested before any property is read, or what the
    /// placeholder settles without one. The options' keys are read from
    /// `text`, the message.
    pub(crate) fn input(self, text: &str, value: &str, options: &[Segment]) -> Result<f64, Asked> {
        let input = match self {
            Self::Date => modifier_input(value).or_else(|| date_input(value)),
            _ => modifier_input(value),
        }
        .ok_or(Asked::Failed)?;

        if self.is_selection() {
            if !self.selects_for(input) {
                return Err(Asked::Failed);
            }

            // A key that is a number selects for the value it equals,
            // wherever it is written, before any category is asked for.
            if let Some(at) = options
                .iter()
                .position(|option| modifier_input(option.key.read(text)) == Some(input))
            {
                return Err(Asked::Option(at));
            }
        }

        Ok(input)
    }

    /// The names the modifier's props are layered under, which
    /// [`configure`](Self::configure) reads.
    #[cfg(feature = "intl")]
    fn names(self) -> &'static [&'static str] {
        match self {
            Self::Number => &["number"],
            Self::Date => &["date"],
            Self::Ago => &["ago"],
            Self::Currency => &["currency"],
            Self::Plural => &["number", "plural"],
            Self::Ordinal => &["ordinal"],
        }
    }

    /// What the layers configure the modifier with. Nothing is copied out of
    /// them: the request reads each property where it lies.
    pub(crate) fn configure<'l>(
        self,
        layers: &Layers<'l>,
        kept: Option<&Conversions>,
    ) -> Configured<'l> {
        let number = |value: &Value| match kept {
            Some(kept) => kept.number(self, value),
            None => to_number_value(value),
        };
        let mut ratio = 1.0;
        let mut resolved = Some(None);
        let (api, options) = match self {
            Self::Number => (
                Api::NumberFormat,
                widen(Props::layered(layers, "number"), number),
            ),
            Self::Currency => {
                let props = Props::layered(layers, "currency");

                ratio = props.get("ratio").map_or(1.0, number);

                // The style is what this modifier is, not one of the options
                // it layers, so it is pinned over every layer.
                let props = props
                    .pin("ratio", NOTHING)
                    .pin("style", Cow::Borrowed(&*CURRENCY));

                (Api::NumberFormat, props)
            }
            Self::Date => (Api::DateTimeFormat, Props::layered(layers, "date")),
            Self::Ago => {
                let props = Props::layered(layers, "ago");

                resolved = resolution(props.get("format"));

                let props = props
                    .pin("format", NOTHING)
                    .or("numeric", Cow::Borrowed(&*AUTO));

                (Api::RelativeTimeFormat, props)
            }
            Self::Plural => {
                let props = Props::default()
                    .over(layers, "number", Some(&SHOWN_DIGITS))
                    .over(layers, "plural", None);
                let props = widen(props, number).pin("type", Cow::Borrowed(&*CARDINAL));

                (Api::PluralRules, props)
            }
            Self::Ordinal => {
                let props = Props::layered(layers, "ordinal").pin("type", Cow::Borrowed(&*ORDINAL));

                (Api::PluralRules, props)
            }
        };

        Configured {
            request: Request::new(api, options, Input::Number(0.0)),
            ratio,
            resolution: resolved,
        }
    }

    /// Sets the request's input for one value, or fails where a property the
    /// modifier reads itself cannot take it.
    pub(crate) fn ask(self, input: f64, configured: &mut Configured<'_>) -> Asked {
        configured.request.input = match self {
            Self::Currency => {
                let input = input * configured.ratio;

                if !input.is_finite() {
                    return Asked::Failed;
                }

                Input::Number(input)
            }
            Self::Ago => {
                let Some(resolution) = configured.resolution else {
                    return Asked::Failed;
                };
                let (count, unit) = climb(input, resolution);

                Input::Relative(count, unit)
            }
            _ => Input::Number(input),
        };

        if self.is_selection() {
            Asked::Select
        } else {
            Asked::Format
        }
    }
}

/// What a parser with an Intl facility read, as it was built, of the props
/// its own defaults alone configure `number`, `currency`, `plural` and `date`
/// with: read only where every object of the defaults those props lend from
/// holds text, numbers, booleans and nothing, whose reading runs no host code
/// and reads the same every time.
#[cfg(feature = "intl")]
#[derive(Debug, Default)]
pub(crate) struct KeptDefaults {
    number: Option<Kept>,
    currency: Option<Kept>,
    plural: Option<Kept>,
    date: Option<Kept>,
}

#[cfg(feature = "intl")]
impl KeptDefaults {
    pub(crate) fn of(defaults: Option<&Object>) -> Self {
        let Some(defaults) = defaults else {
            return Self::default();
        };
        let layers: Layers<'_> = [Some(defaults), None, None];
        let kept = |formatting: Formatting, read: fn(&Props<'_>) -> Read| {
            let plain = formatting.names().iter().all(|name| {
                defaults
                    .get(name)
                    .and_then(Value::as_object)
                    .is_none_or(|object| {
                        object.entries().iter().all(|(_, value)| {
                            !matches!(value, Value::Array(_) | Value::Object(_) | Value::Host(_))
                        })
                    })
            });

            plain.then(|| {
                let options = formatting.configure(&layers, None).request.options;

                Kept {
                    layers: options.depth(),
                    read: read(&options),
                }
            })
        };

        Self {
            number: kept(Formatting::Number, |options| {
                Read::Number(ecma::read_number_options(options))
            }),
            currency: kept(Formatting::Currency, |options| {
                Read::Number(ecma::read_number_options(options))
            }),
            plural: kept(Formatting::Plural, |options| {
                Read::Plural(ecma::read_plural_options(options))
            }),
            date: kept(Formatting::Date, |options| {
                Read::Date(ecma::read_date_options::<true>(options))
            }),
        }
    }

    /// What the parser read for the modifier, where it read anything.
    pub(crate) fn of_modifier(&self, formatting: Formatting) -> Option<&Kept> {
        match formatting {
            Formatting::Number => self.number.as_ref(),
            Formatting::Currency => self.currency.as_ref(),
            Formatting::Plural => self.plural.as_ref(),
            Formatting::Date => self.date.as_ref(),
            Formatting::Ago | Formatting::Ordinal => None,
        }
    }
}

#[cfg(all(test, feature = "intl"))]
mod tests {
    use super::{Formatting, KeptDefaults};
    use crate::props::Props;
    use crate::value::{Object, Value};

    const READ: [Formatting; 4] = [
        Formatting::Number,
        Formatting::Currency,
        Formatting::Plural,
        Formatting::Date,
    ];

    // Props of a modifier, with what the parser read of its defaults lent
    // where it read them.
    fn lent<'a>(
        kept: &'a KeptDefaults,
        formatting: Formatting,
        layers: &[Option<&'a Object>; 3],
    ) -> Props<'a> {
        let mut options = formatting.configure(layers, None).request.options;

        if let Some(kept) = kept.of_modifier(formatting) {
            options.lend(kept);
        }

        options
    }

    // Every name a modifier's props are layered under lends a layer, and no
    // other does.
    #[test]
    fn the_names_are_those_the_props_are_layered_under() {
        let every = [
            "number", "date", "ago", "currency", "plural", "ordinal", "other",
        ]
        .into_iter()
        .map(|name| (name, Value::from(Object::new())))
        .collect::<Object>();

        for formatting in READ
            .into_iter()
            .chain([Formatting::Ago, Formatting::Ordinal])
        {
            let options = formatting
                .configure(&[Some(&every), None, None], None)
                .request
                .options;

            assert_eq!(options.depth(), formatting.names().len(), "{formatting:?}");
        }
    }

    // The parser's reading is lent to props its defaults alone compose,
    // whether or not they name the modifier, and to no props another layer
    // lends to, under any name the modifier reads.
    #[test]
    fn the_defaults_are_lent_to_the_props_they_alone_compose() {
        let defaults = [
            Object::new(),
            Object::new()
                .with("number", Object::new().with("minimumFractionDigits", 1))
                .with("currency", Object::new().with("currency", "EUR"))
                .with("plural", Object::new().with("roundingMode", "floor"))
                .with("date", Object::new().with("dateStyle", "short")),
        ];
        let others = [
            None,
            Some(Object::new()),
            Some(Object::new().with("number", 1).with("ago", Object::new())),
        ];

        for defaults in &defaults {
            let kept = KeptDefaults::of(Some(defaults));

            for formatting in READ {
                for other in &others {
                    for at in [1, 2] {
                        let mut layers = [Some(defaults), None, None];

                        if let Some(slot) = layers.get_mut(at) {
                            *slot = other.as_ref();
                        }

                        assert!(
                            lent(&kept, formatting, &layers).read().is_some(),
                            "{formatting:?}"
                        );
                    }
                }

                for name in formatting.names() {
                    let other = Object::new().with(*name, Object::new());

                    for at in [1, 2] {
                        let mut layers = [Some(defaults), None, None];

                        if let Some(slot) = layers.get_mut(at) {
                            *slot = Some(&other);
                        }

                        assert!(
                            lent(&kept, formatting, &layers).read().is_none(),
                            "{formatting:?} {name}"
                        );
                    }
                }
            }
        }

        // Nothing is read of defaults a host's value, an array or an object
        // is in, nor of defaults that are not there.
        let host = Object::new().with(
            "number",
            Object::new().with("style", Value::host("percent")),
        );
        let nested = Object::new().with("date", Object::new().with("timeZone", Object::new()));
        let listed = Object::new().with(
            "currency",
            Object::new().with("currency", vec![Value::from("EUR")]),
        );

        for (defaults, formatting) in [
            (Some(&host), Formatting::Number),
            (Some(&host), Formatting::Plural),
            (Some(&nested), Formatting::Date),
            (Some(&listed), Formatting::Currency),
            (None, Formatting::Number),
        ] {
            assert!(
                KeptDefaults::of(defaults).of_modifier(formatting).is_none(),
                "{formatting:?}"
            );
        }
        assert!(
            KeptDefaults::of(Some(&host))
                .of_modifier(Formatting::Currency)
                .is_some()
        );
    }
}
