use std::borrow::Cow;
use std::cell::{Cell, OnceCell};

use crate::builtins::{Builtin, Selected};
use crate::convert::{Converted, Record, Txt};
use crate::depth::{Current, Producing, host_call, modifier_call};
use crate::formatting::{Asked, Conversions, Formatting};
use crate::modifier::{Modifier, ModifierInput};
use crate::parser::{Config, Context};
use crate::props::{Layers, Props};
use crate::records::{self, Record as Kept};
use crate::report::{Code, Report};
use crate::scan::Scanner;
use crate::syntax::{self, Segment, unescape};
use crate::value::{Object, Value};
use crate::{MAX_NESTING, MAX_OUTPUT_LENGTH, MAX_READ_LENGTH};

// Reserved by the payload for a value's own configuration (section 4.1).
const WRAPPED: [&str; 3] = ["value", "default", "props"];

/// One resolution: the message, what it reads and what it has spent.
pub(crate) struct Walker<'a> {
    config: &'a Config,
    // One scanner for the walk: a verdict is final, so the span an opening
    // brace derives is settled once however often the walk asks for it.
    scan: Scanner<'a>,
    payload: Option<&'a Object>,
    props: Option<&'a Object>,
    locale: Option<&'a str>,
    id: Option<&'a str>,
    // What the output carries and what the payload is read for are budgets of
    // the resolution rather than of a placeholder: what one placeholder
    // spends is gone for every placeholder after it (section 13).
    output: Cell<usize>,
    read: Cell<isize>,
    record: Record,
    // What the formatting modifiers convert from the layers a placeholder
    // without props of its own shares with every other.
    conversions: Conversions,
}

/// How a placeholder resolved: to text, or to a span of the message to be
/// rendered one level deeper in its place.
enum Outcome<'a> {
    Done(Txt<'a>),
    Inline(usize, usize),
}

/// What reading a placeholder came to: its outcome, or a host's modifier or
/// a formatting modifier to call for it. The call is made from the walk's
/// loop, so the frame that read the placeholder is gone from the stack while
/// the host's code holds it.
enum Step<'a> {
    Settled(Outcome<'a>),
    // What one of the format's own modifiers selected, rendered while that
    // modifier is current, as a host's call is (section 13).
    Selected(Outcome<'a>, Current),
    Call(&'a dyn Modifier, Box<Ph<'a>>),
    Intl(Formatting, Box<Ph<'a>>),
}

// A span being rendered: where it ends, how deep it stands, how far the walk
// has read it, and the text the walk has made of it so far.
struct Span {
    to: usize,
    depth: usize,
    at: usize,
    out: String,
}

// A span the walk renders in a placeholder's place, a default or an option:
// the placeholder it stands for, and the format's modifier current while it
// renders, where one selected it.
struct Frame {
    span: Span,
    placeholder: (usize, usize),
    current: Option<Current>,
}

thread_local! {
    // The frames of the last walk on this thread to render a span in a
    // placeholder's place, empty, for the next to take: a walk that finds
    // none, as one beneath another does, starts its own.
    static FRAMES: Cell<Vec<Frame>> = const { Cell::new(Vec::new()) };
}

// The most frames a walk gives back room for, so that what a thread keeps
// does not grow with the deepest message it rendered.
const KEPT_FRAMES: usize = 8;

// This stands apart from `Walker::render`, whose frame each level of a
// resolution in progress holds on the stack, so that what it reads adds
// nothing to it.
#[inline(never)]
fn push(frames: &mut Vec<Frame>, frame: Frame) {
    if frames.capacity() == 0 {
        *frames = FRAMES.try_with(Cell::take).unwrap_or_default();
    }

    frames.push(frame);
}

fn give_back(frames: Vec<Frame>) {
    if (1..=KEPT_FRAMES).contains(&frames.capacity()) {
        let _ = FRAMES.try_with(|kept| kept.set(frames));
    }
}

/// One placeholder as the walk resolves it: what it declares, what it read,
/// and what a modifier has asked of it so far. A modifier reaches it through
/// a shared borrow, so each memo is a cell filled once.
pub(crate) struct Ph<'a> {
    open: usize,
    close: usize,
    depth: usize,
    names_default: bool,
    // The name the modifier answers to, `eq` where the placeholder names
    // none: the name its props are composed under.
    name: Cow<'a, str>,
    options: Options<'a>,
    // What a modifier's input has rendered of the options, and which of them
    // it is rendering.
    rendered: Vec<Rendered>,
    inline_default: Option<(usize, usize)>,
    wrapper: Option<&'a Object>,
    value_text: Option<Txt<'a>>,
    // The chain's payload links, read at most once: what they came to, or
    // nothing where neither holds text.
    links: OnceCell<Option<Box<str>>>,
    // The inline default, rendered for a modifier that asked for it.
    default: OnceCell<Box<str>>,
    default_in_progress: Cell<bool>,
    // How many of its option values and its default are being produced.
    producing: Cell<usize>,
}

// The options a placeholder declares: those read for this resolution, or
// those of the record the parser keeps of the message, where it keeps one.
// The two stand side by side, one of them empty or absent, and the record's
// are a borrow of it and a place in it, so that a placeholder is moved and
// dropped as it was before a parser kept anything.
pub(crate) struct Options<'a> {
    read: Vec<Segment>,
    kept: Option<records::Options<'a>>,
}

impl Options<'_> {
    pub(crate) fn len(&self) -> usize {
        match &self.kept {
            Some(kept) => kept.len(),
            None => self.read.len(),
        }
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// The key of the option at `at`, escapes removed, read from `text`, the
    /// message, where the parser keeps no record of it.
    pub(crate) fn key<'s>(&'s self, at: usize, text: &'s str) -> Option<&'s str> {
        match &self.kept {
            Some(kept) => kept.key(at),
            None => self.read.get(at).map(|option| option.key.read(text)),
        }
    }

    /// The keys of the options, in source order.
    pub(crate) fn keys<'s>(&'s self, text: &'s str) -> impl Iterator<Item = &'s str> {
        let (kept, read) = match self.kept {
            Some(kept) => (Some(kept.keys()), None),
            None => (None, Some(&self.read)),
        };

        kept.into_iter().flatten().chain(
            read.into_iter()
                .flatten()
                .map(move |option| option.key.read(text)),
        )
    }

    /// The place of the first option whose key `is` holds for.
    pub(crate) fn position(&self, text: &str, mut is: impl FnMut(&str) -> bool) -> Option<usize> {
        match self.kept {
            Some(kept) => kept.keys().position(is),
            None => self
                .read
                .iter()
                .position(|option| is(option.key.read(text))),
        }
    }

    /// The span of the message that is the value of the option at `at`.
    pub(crate) fn value(&self, at: usize) -> Option<(usize, usize)> {
        match &self.kept {
            Some(kept) => kept.value(at),
            None => self.read.get(at).map(|option| option.value),
        }
    }
}

// What a placeholder declares, as the walk reads it: from the message, or
// from the record the parser keeps of it.
struct Declared<'a> {
    key: Option<Cow<'a, str>>,
    modifier: Cow<'a, str>,
    options: Options<'a>,
    inline_default: Option<(usize, usize)>,
}

#[derive(Default)]
struct Rendered {
    text: OnceCell<Box<str>>,
    in_progress: Cell<bool>,
}

// What names a placeholder while its modifier is current: its address, which
// no other placeholder alive at the same time shares.
fn address(ph: &Ph<'_>) -> usize {
    std::ptr::from_ref(ph).addr()
}

impl<'a> Ph<'a> {
    pub(crate) fn value_text(&self) -> Option<&str> {
        self.value_text.as_deref()
    }

    pub(crate) fn options(&self) -> usize {
        self.options.len()
    }
}

/// The modifier a name answers to: one the format defines, or one the host
/// registered, which replaces the format's under the same name.
#[derive(Clone, Copy)]
enum Resolved<'c> {
    Builtin(Builtin),
    Intl(Formatting),
    Host(&'c dyn Modifier),
}

impl Resolved<'_> {
    fn is_selection(self) -> bool {
        match self {
            Self::Builtin(builtin) => builtin.is_selection(),
            Self::Intl(formatting) => formatting.is_selection(),
            Self::Host(_) => false,
        }
    }
}

// Text an answer converted to, held past the answer itself.
fn detached(text: Txt<'_>) -> Txt<'static> {
    match text {
        Txt::Borrowed(text) => Txt::Owned(text.to_owned()),
        Txt::Shared(text) => Txt::Shared(text),
        Txt::Owned(text) => Txt::Owned(text),
    }
}

fn is_wrapper(object: &Object) -> bool {
    !object.is_empty() && object.iter().all(|(key, _)| WRAPPED.contains(&key))
}

// The props a placeholder's wrapper adds over the resolution's.
fn own_props<'p>(ph: &'p Ph<'_>) -> Option<&'p Object> {
    ph.wrapper
        .and_then(|wrapper| wrapper.get("props"))
        .and_then(Value::as_object)
}

fn push_text(out: &mut String, text: &str, from: usize, to: usize) {
    out.push_str(&unescape(text.get(from..to).unwrap_or_default()));
}

impl<'a> Walker<'a> {
    pub(crate) fn new(
        config: &'a Config,
        message: &'a str,
        context: Context<'a>,
        record: Record,
        kept: Option<&'a Kept>,
    ) -> Self {
        Self {
            config,
            scan: match kept {
                Some(kept) => Scanner::kept(message, kept),
                None => Scanner::new(message),
            },
            payload: context.payload,
            props: context.props,
            locale: context.locale,
            id: context.id,
            output: Cell::new(MAX_OUTPUT_LENGTH),
            read: Cell::new(isize::try_from(MAX_READ_LENGTH).unwrap_or(isize::MAX)),
            record,
            conversions: Conversions::default(),
        }
    }

    /// A span of the message: the characters it writes itself, with their
    /// escape sequences removed, and the placeholders it writes resolved. The
    /// whole message is one such span.
    ///
    /// A default or an option value standing in for a placeholder is rendered
    /// on a stack of the walk's own rather than by a call per level, so how
    /// deeply a message nests never reaches the host's call stack.
    pub(crate) fn render(&self, from: usize, to: usize, depth: usize) -> String {
        let text = self.scan.text();
        let mut root = Span {
            to,
            depth,
            at: from,
            out: String::new(),
        };
        // What renders in a placeholder's place stands above the span
        // itself, so a span that renders nothing there takes no frames.
        let mut frames: Vec<Frame> = Vec::new();

        loop {
            let top = frames.last_mut().map_or(&mut root, |frame| &mut frame.span);
            let Some((open, close)) = self.scan.next(top.at, top.to) else {
                push_text(&mut top.out, text, top.at, top.to);

                let Some(Frame {
                    span,
                    placeholder: (open, close),
                    current,
                }) = frames.pop()
                else {
                    give_back(frames);

                    return root.out;
                };

                drop(current);

                let parent = frames.last_mut().map_or(&mut root, |frame| &mut frame.span);

                self.deliver(parent, open, close, &span.out);

                continue;
            };

            push_text(&mut top.out, text, top.at, open);
            top.at = close;

            let depth = top.depth;

            let (outcome, current) = match self.placeholder(open, close, depth) {
                Step::Settled(outcome) => (outcome, None),
                Step::Selected(outcome, current) => (outcome, Some(current)),
                Step::Call(modifier, ph) => (self.call(modifier, ph), None),
                Step::Intl(formatting, ph) => self.intl(formatting, *ph),
            };

            match outcome {
                Outcome::Done(resolved) => {
                    drop(current);

                    let top = frames.last_mut().map_or(&mut root, |frame| &mut frame.span);

                    self.deliver(top, open, close, &resolved);
                }
                Outcome::Inline(from, to) => push(
                    &mut frames,
                    Frame {
                        span: Span {
                            to,
                            depth: depth.saturating_add(1),
                            at: from,
                            out: String::new(),
                        },
                        placeholder: (open, close),
                        current,
                    },
                ),
            }
        }
    }

    // Only what the output carries is counted, and a result nested in another
    // reaches the output through the one around it, so the charge is made
    // where the walk meets the message itself and a result is counted once.
    // The message's own text is the caller's and always renders.
    fn deliver(&self, span: &mut Span, open: usize, close: usize, resolved: &str) {
        if span.depth > 1 {
            span.out.push_str(resolved);

            return;
        }

        let left = self.output.get();

        match left.checked_sub(resolved.len()) {
            Some(rest) => {
                self.output.set(rest);
                span.out.push_str(resolved);
            }
            None => self.report(Code::OutputLimit, open, close),
        }
    }

    // What a placeholder declares, off the record the parser keeps of the
    // message or read from its text.
    fn declared(&self, open: usize, close: usize) -> Declared<'a> {
        match self.scan.declared(open) {
            Some(kept) => Declared {
                key: kept.key.map(Cow::Borrowed),
                modifier: Cow::Borrowed(kept.modifier),
                options: Options {
                    read: Vec::new(),
                    kept: Some(kept.options),
                },
                inline_default: kept.inline_default,
            },
            None => self.spelled(open, close),
        }
    }

    // What a placeholder declares, read from the message's text. It stands
    // in a frame of its own, as nothing a level of the walk keeps standing
    // is read here.
    #[inline(never)]
    fn spelled(&self, open: usize, close: usize) -> Declared<'a> {
        let read = syntax::placeholder(&self.scan, open, close, |named| named.name);

        Declared {
            key: read.key,
            modifier: read.modifier,
            options: Options {
                read: read.options,
                kept: None,
            },
            inline_default: read.inline_default,
        }
    }

    // The steps of one placeholder, in the order their reports are observable.
    fn placeholder(&self, open: usize, close: usize, depth: usize) -> Step<'a> {
        // The budget is tested before this placeholder reads, so one that found
        // budget and spent it past the limit resolved all the same, and this is
        // the one that pays for it.
        if self.read.get() < 0 {
            self.report(Code::ReadLimit, open, close);

            return Step::Settled(Outcome::Done(Txt::Borrowed("")));
        }

        let declared = self.declared(open, close);
        let key = declared.key.as_deref();
        let entry = key.and_then(|key| self.payload?.get(key));
        // The payload's root `default` is the fallback itself, never
        // configuration, and a caller that turned recognition off passes
        // entries it did not write: an entry shaped like a wrapper is a value
        // then.
        let wrapper = match entry {
            Some(Value::Object(object))
                if self.config.recognize_wrappers
                    && key != Some("default")
                    && is_wrapper(object) =>
            {
                Some(&**object)
            }
            _ => None,
        };
        let value = match wrapper {
            Some(wrapper) => wrapper.get("value"),
            None => entry,
        };
        let value_text = value.and_then(|value| self.payload_text(value, open, close));
        let names_default = key == Some("default");
        let names_key = key.is_some();
        let mut ph = Ph {
            open,
            close,
            depth,
            names_default,
            name: declared.modifier,
            options: declared.options,
            rendered: Vec::new(),
            inline_default: declared.inline_default,
            wrapper,
            value_text,
            links: OnceCell::new(),
            default: OnceCell::new(),
            default_in_progress: Cell::new(false),
            producing: Cell::new(0),
        };

        // The nesting limit bounds resolution and not derivation: what it
        // refuses is resolving this placeholder, which takes its chain.
        if depth > MAX_NESTING {
            self.report(Code::NestingLimit, open, close);

            return Step::Settled(self.chain(ph));
        }

        let modifier = if ph.name.is_empty() {
            None
        } else {
            // A modifier nobody registered is a defect in the message, not a
            // comparison to run in its place.
            let Some(modifier) = self.modifier_for(&ph.name) else {
                self.report(Code::UnknownModifier, open, close);

                return Step::Settled(self.chain(ph));
            };

            Some(modifier)
        };

        // A selection declaring no options was asked to select from nothing.
        // How the placeholder is written says so, so the report does not wait
        // on the value. A placeholder naming no key has nothing to compare and
        // is no selection, and neither is a host's modifier registered under a
        // selection's name: it replaced the format's.
        if names_key && ph.options.is_empty() && modifier.is_some_and(Resolved::is_selection) {
            self.report(Code::MissingOptions, open, close);

            return Step::Settled(self.chain(ph));
        }

        // An absent value is nothing to compare against, whatever the modifier
        // asks.
        if ph.value_text.is_none() {
            return Step::Settled(self.chain(ph));
        }

        if modifier.is_none() && ph.options.is_empty() {
            return Step::Settled(Outcome::Done(ph.value_text.unwrap_or(Txt::Borrowed(""))));
        }

        let modifier = match modifier {
            Some(modifier) => modifier,
            None => {
                ph.name = Cow::Borrowed("eq");

                match self.modifier_for("eq") {
                    Some(modifier) => modifier,
                    None => return Step::Settled(self.chain(ph)),
                }
            }
        };

        match modifier {
            Resolved::Builtin(builtin) => {
                let value = ph.value_text.as_deref().unwrap_or_default();
                let selected = builtin.select(self.scan.text(), value, &ph.options);
                let current = Current::format_defined();
                let outcome = match selected {
                    Selected::Option(at) => self.option(ph, at),
                    Selected::Default => self.chain(ph),
                };

                Step::Selected(outcome, current)
            }
            Resolved::Intl(formatting) => Step::Intl(formatting, Box::new(ph)),
            Resolved::Host(modifier) => Step::Call(modifier, Box::new(ph)),
        }
    }

    // The formatting modifiers are known only where a facility was configured
    // to delegate them to.
    fn modifier_for(&self, name: &str) -> Option<Resolved<'a>> {
        if let Some(modifier) = self.config.modifiers.get(name) {
            return Some(Resolved::Host(&**modifier));
        }

        if let Some(builtin) = Builtin::named(name) {
            return Some(Resolved::Builtin(builtin));
        }

        self.config
            .intl
            .as_ref()
            .and(Formatting::named(name))
            .map(Resolved::Intl)
    }

    // The steps of sections 11.2 and 11.5 in their order: the locale, then
    // what the modifier tests itself, then the request. The facility is host
    // code, so how it fails and whether it came back are the placeholder's to
    // settle. A locale nobody supplied is the one failure the chain does not
    // answer: a default stands in for a value, never for the locale it would
    // have been formatted in. The modifier is current from the test of its
    // value, through its props' conversion and the facility's call, to the
    // end of what a selection selected; the chain a failure takes renders
    // after the call.
    //
    // A request and its answer are most of what one placeholder stands on
    // the stack, so they stand in a frame of their own: a level of `render`
    // that a host's modifier holds in progress does not carry them.
    #[inline(never)]
    fn intl(&self, formatting: Formatting, ph: Ph<'a>) -> (Outcome<'a>, Option<Current>) {
        let Some(facility) = self.config.intl.as_deref() else {
            return (self.chain(ph), None);
        };
        let Some(locale) = self.locale.filter(|locale| !locale.is_empty()) else {
            self.report(Code::MissingLocale, ph.open, ph.close);

            return (Outcome::Done(Txt::Borrowed("")), None);
        };
        let current = Current::format_defined();
        let value = ph.value_text.as_deref().unwrap_or_default();
        let input = match formatting.input(self.scan.text(), value, &ph.options) {
            Ok(input) => input,
            Err(Asked::Option(at)) => return (self.option(ph, at), Some(current)),
            Err(_) => {
                drop(current);

                return (self.failed(ph), None);
            }
        };
        let own = own_props(&ph);
        let kept = own.is_none().then_some(&self.conversions);
        let mut configured = formatting.configure(&self.layers(own), kept);

        // Props the parser's defaults alone lend to read as the parser read
        // them.
        #[cfg(feature = "intl")]
        if let Some(kept) = self.config.kept_defaults.of_modifier(formatting) {
            configured.request.options.lend(kept);
        }

        let answer = match formatting.ask(input, &mut configured) {
            Asked::Format => host_call(|| facility.format(locale, &configured.request))
                .and_then(Result::ok)
                .map(Ok),
            Asked::Select => host_call(|| facility.select(locale, &configured.request))
                .and_then(Result::ok)
                .map(Err),
            Asked::Option(_) | Asked::Failed => None,
        };

        match answer {
            Some(Ok(text)) => (Outcome::Done(Txt::Owned(text)), None),
            Some(Err(category)) => {
                let category = category.as_str();
                let selected = ph.options.position(self.scan.text(), |key| key == category);
                let outcome = match selected {
                    Some(at) => self.option(ph, at),
                    None => self.chain(ph),
                };

                (outcome, Some(current))
            }
            None => {
                drop(current);

                (self.failed(ph), None)
            }
        }
    }

    fn option(&self, ph: Ph<'a>, at: usize) -> Outcome<'a> {
        match ph.options.value(at) {
            Some((start, end)) => Outcome::Inline(start, end),
            None => self.chain(ph),
        }
    }

    fn failed(&self, ph: Ph<'a>) -> Outcome<'a> {
        self.report(Code::FailedModifier, ph.open, ph.close);

        self.chain(ph)
    }

    // A modifier is host code: what it answers, how it fails and whether it
    // came back at all are each the placeholder's to settle, and none of them
    // leaves the resolution.
    fn call(&self, modifier: &dyn Modifier, mut ph: Box<Ph<'a>>) -> Outcome<'a> {
        ph.rendered = (0..ph.options.len()).map(|_| Rendered::default()).collect();

        let answer = modifier_call(address(&ph), || {
            modifier.call(&ModifierInput::new(self, &ph))
        });

        match answer {
            Some(Ok(Some(value))) => self.answer(value, *ph),
            Some(Ok(None)) => self.chain(*ph),
            Some(Err(_)) | None => {
                self.report(Code::FailedModifier, ph.open, ph.close);

                self.chain(*ph)
            }
        }
    }

    // An answer converts as a payload entry does, so a structure a modifier
    // built stays structured. It is this placeholder's result rather than
    // text it read, so it is bounded by the output and spends nothing of the
    // read budget.
    fn answer(&self, value: Value, ph: Ph<'a>) -> Outcome<'a> {
        if let Value::String(text) = value {
            return Outcome::Done(Txt::Owned(text));
        }

        match self.record.convert(&value) {
            Converted::Text(text) => Outcome::Done(detached(text)),
            Converted::Absent => self.chain(ph),
            Converted::Undescribable => {
                self.report(Code::UnserializableValue, ph.open, ph.close);

                self.chain(ph)
            }
        }
    }

    // The wrapper speaks for its own value, the payload for every key it does
    // not carry, and the message only for what neither says. A link waits for
    // the one before it to come back empty, since converting one can cost a
    // full serialization. A placeholder naming `default` itself has read the
    // payload's link already, as its value: one entry is read once.
    fn links(&self, ph: &Ph<'a>, value_text: Option<Txt<'a>>) -> Option<Txt<'a>> {
        let wrapped = ph
            .wrapper
            .and_then(|wrapper| wrapper.get("default"))
            .and_then(|value| self.payload_text(value, ph.open, ph.close));

        if wrapped.is_some() {
            return wrapped;
        }

        if ph.names_default {
            return value_text;
        }

        self.payload
            .and_then(|payload| payload.get("default"))
            .and_then(|value| self.payload_text(value, ph.open, ph.close))
    }

    // The chain as the walk takes it, after whatever a modifier asked of it:
    // what the modifier was given is what the placeholder resolves to, and
    // an inline default nobody rendered is rendered on the walk's own stack.
    fn chain(&self, mut ph: Ph<'a>) -> Outcome<'a> {
        match ph.links.take() {
            Some(Some(text)) => return Outcome::Done(Txt::Owned(text.into_string())),
            Some(None) => {}
            None => {
                let value_text = ph.value_text.take();

                if let Some(text) = self.links(&ph, value_text) {
                    return Outcome::Done(text);
                }
            }
        }

        if let Some(text) = ph.default.take() {
            return Outcome::Done(Txt::Owned(text.into_string()));
        }

        match ph.inline_default {
            Some((from, to)) => Outcome::Inline(from, to),
            None => Outcome::Done(Txt::Borrowed("")),
        }
    }

    /// An option's value for a modifier's input, rendered on the first ask.
    /// A read refused (section 13) answers the empty string and records
    /// nothing.
    pub(crate) fn option_value<'p>(&self, ph: &'p Ph<'_>, at: usize) -> Option<&'p str> {
        let (start, end) = ph.options.value(at)?;
        let rendered = ph.rendered.get(at)?;

        if let Some(text) = rendered.text.get() {
            return Some(text);
        }

        let Some(producing) = Producing::begin(&rendered.in_progress, &ph.producing, address(ph))
        else {
            return Some("");
        };
        let text = self.render(start, end, ph.depth.saturating_add(1));

        drop(producing);

        let _ = rendered.text.set(text.into_boxed_str());

        Some(rendered.text.get().map_or("", |text| text))
    }

    /// The chain for a modifier's input, walked on the first ask. A read
    /// refused (section 13) answers the empty string and records nothing.
    pub(crate) fn default_text<'p>(&self, ph: &'p Ph<'a>) -> &'p str {
        const NOTHING: &Option<Box<str>> = &None;

        match (ph.links.get(), ph.default.get()) {
            (Some(Some(text)), _) | (Some(None), Some(text)) => return text,
            _ => {}
        }

        let Some(producing) = Producing::begin(&ph.default_in_progress, &ph.producing, address(ph))
        else {
            return "";
        };
        let links = match ph.links.get() {
            Some(links) => links,
            None => {
                let value_text = if ph.names_default {
                    ph.value_text.clone()
                } else {
                    None
                };
                let found = self.links(ph, value_text).map(Box::from);
                let _ = ph.links.set(found);

                ph.links.get().unwrap_or(NOTHING)
            }
        };

        if let Some(text) = links {
            return text;
        }

        let text = match ph.inline_default {
            Some((from, to)) => self
                .render(from, to, ph.depth.saturating_add(1))
                .into_boxed_str(),
            None => Box::from(""),
        };

        drop(producing);

        let _ = ph.default.set(text);

        ph.default.get().map_or("", |text| text)
    }

    /// The props the layers hold under the modifier's name (section 11.2).
    pub(crate) fn props<'p>(&self, ph: &'p Ph<'_>) -> Props<'p>
    where
        'a: 'p,
    {
        Props::layered(&self.layers(own_props(ph)), &ph.name)
    }

    // The layers of section 11.2, a placeholder's own props on top.
    fn layers<'p>(&self, own: Option<&'p Object>) -> Layers<'p>
    where
        'a: 'p,
    {
        [self.config.modifier_defaults.as_ref(), self.props, own]
    }

    /// The key of the option at `at`, escapes removed.
    pub(crate) fn option_key<'p>(&self, ph: &'p Ph<'a>, at: usize) -> Option<&'p str>
    where
        'a: 'p,
    {
        ph.options.key(at, self.scan.text())
    }

    pub(crate) fn locale(&self) -> Option<&'a str> {
        self.locale
    }

    // Value text is what a placeholder takes from the payload, and every byte
    // of it is spent whether or not any of it reaches the output. A value
    // nobody passed is no defect; a value that cannot become text is, and
    // each link that finds one is a defect of its own.
    fn payload_text(&self, value: &'a Value, open: usize, close: usize) -> Option<Txt<'a>> {
        match self.record.convert(value) {
            Converted::Absent => None,
            Converted::Undescribable => {
                self.report(Code::UnserializableValue, open, close);

                None
            }
            Converted::Text(text) => {
                let spent = isize::try_from(text.len()).unwrap_or(isize::MAX);

                self.read.set(self.read.get().saturating_sub(spent));

                Some(text)
            }
        }
    }

    // Reporting is an observation, not a step of the resolution: a handler
    // that fails still gets its message back.
    fn report(&self, code: Code, open: usize, close: usize) {
        let Some(handler) = &self.config.on_report else {
            return;
        };
        let spelling = self.scan.text().get(open..close).unwrap_or_default();
        let report = Report::new(code, spelling, self.id);

        let _ = host_call(|| handler(&report));
    }
}
