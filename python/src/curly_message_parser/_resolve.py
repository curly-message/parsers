"""``create_parser`` and the walk a message resolves in (sections 5, 9, 10 and 13)."""

from __future__ import annotations

import contextlib
from collections import ChainMap
from collections.abc import Callable, Mapping
from functools import partial
from types import FrameType, MappingProxyType
from typing import Any, Final

from . import _utils
from ._convert import Conversions, WrapperParts, Wrappers, text, wrapper_parts
from ._kept import Kept, Known
from ._modifiers import CORE, SELECTIONS, ModifierFailure, builtin
from ._reads import THREAD, Asked, Job, Now, Text, drive
from ._reads import text as joined
from ._types import (
    MAX_NESTING,
    MAX_OUTPUT_LENGTH,
    MAX_READ_LENGTH,
    MAX_REENTRY,
    UNDEFINED,
    Modifier,
    ModifierInput,
    Parser,
    ReentryLimitError,
    Report,
    ReportCode,
    ReportOrigin,
    _walk_input,
    _walk_option,
)
from ._utils import (
    MISSING,
    UNFINISHED,
    Scanner,
    Segment,
    own_items,
    own_value,
    parse_placeholder,
    unesc,
)

_Text = Text
"""What the walk holds nested text as; read off this module where the walk builds one."""

_Result = str | Job
"""A placeholder's text, or the job that will produce it."""

_EQ: Final = CORE["eq"]

_MESSAGES: Final[dict[ReportCode, str]] = {
    "unknown-modifier": "A placeholder named a modifier this parser does not know.",
    "failed-modifier": (
        "A modifier could not produce a result, so the placeholder took its fallback chain."
    ),
    "missing-options": (
        "A selection was given no options to select from, so the placeholder took its"
        " fallback chain."
    ),
    "unserializable-value": "A value could not become text, so resolution read it as missing.",
    "missing-locale": (
        "A modifier that depends on a locale was given none, so the placeholder resolved to"
        " the empty string."
    ),
    "nesting-limit": (
        f"A placeholder was nested deeper than {MAX_NESTING} levels, so it took its fallback chain."
    ),
    "output-limit": (
        "A placeholder resolved to text this resolution has no room for, and would have"
        f" carried the output past {MAX_OUTPUT_LENGTH} characters, so it resolved to the empty"
        " string."
    ),
    "read-limit": (
        f"Resolution read more than {MAX_READ_LENGTH} characters of value text, so this"
        " placeholder resolved to the empty string."
    ),
}

SHOWN_DIGITS: Final = (
    "minimumIntegerDigits",
    "minimumFractionDigits",
    "maximumFractionDigits",
    "minimumSignificantDigits",
    "maximumSignificantDigits",
    "roundingIncrement",
    "roundingMode",
    "roundingPriority",
    "trailingZeroDisplay",
)
"""The properties that decide which digits a number is shown with."""

_LIMITS: Final[dict[ReportCode, int | None]] = {
    "unknown-modifier": None,
    "failed-modifier": None,
    "missing-options": None,
    "unserializable-value": None,
    "missing-locale": None,
    "nesting-limit": MAX_NESTING,
    "output-limit": MAX_OUTPUT_LENGTH,
    "read-limit": MAX_READ_LENGTH,
}

# The axis is a property of the code rather than of the site that reported it.
# A modifier that could not produce a result was handed the caller's value, or
# is the caller's own, so what it reports is the payload's.
_ORIGINS: Final[dict[ReportCode, ReportOrigin]] = {
    "unknown-modifier": "message",
    "failed-modifier": "payload",
    "missing-options": "message",
    "unserializable-value": "payload",
    "missing-locale": "payload",
    "nesting-limit": "message",
    "output-limit": "limit",
    "read-limit": "limit",
}


_Composed = tuple[
    Mapping[str, object],
    int,
    object,
    dict[str, object],
    dict[str, object],
    dict[str, object],
    dict[object, object],
]
"""What layers compose under a name: the mapping a modifier is handed and how
many lookups failed; the wrapper's props where it composes one, held so its
identity stays its own; then the composition as one ``dict``, and the entries
and the digits it is made of; and what the format's modifiers read off that
mapping, filled as they read it."""


class _Chain:
    """What a placeholder's fallback chain reads, kept for where the chain is walked."""

    __slots__ = ("close", "depth", "inline", "key", "open", "parts", "value_text")

    def __init__(  # noqa: PLR0917
        self,
        open_: int,
        close: int,
        depth: int,
        key: str | None,
        parts: WrapperParts | None,
        value_text: str | None,
        inline: tuple[int, int] | None,
    ) -> None:
        self.open = open_
        self.close = close
        self.depth = depth
        self.key = key
        self.parts = parts
        self.value_text = value_text
        self.inline = inline


class _Walk:
    """One resolution: the message, what it reads, and the budgets it spends (section 13).

    Every budget and record belongs to the resolution, so one begun inside
    another, by host code it called, owns its own.
    """

    __slots__ = (
        "beneath",
        "closed",
        "composed",
        "conversions",
        "defaults",
        "locale",
        "message_id",
        "on_report",
        "output",
        "parsed",
        "payload",
        "props",
        "read",
        "recognize",
        "registry",
        "scan",
        "source",
        "wrappers",
    )

    host: Final = False
    """The walk reads what it hands a modifier the format defines (``_reads.read``)."""

    def __init__(
        self,
        source: str,
        scan: Scanner,
        *,
        payload: object,
        props: object,
        locale: object,
        message_id: object,
        on_report: Callable[[Report], object] | None,
        recognize: bool,
        registry: dict[str, Modifier],
        defaults: object,
        conversions: Conversions,
        beneath: bool,
        parsed: dict[int, _utils.Parsed],
    ) -> None:
        self.source = source
        self.scan = scan
        # What a record of the message declares at each position, read
        # rather than parsed again.
        self.parsed = parsed
        self.payload = payload
        self.props = props
        self.locale = locale
        self.registry = registry
        self.defaults = defaults
        self.message_id = message_id
        self.on_report = on_report
        self.recognize = recognize
        self.conversions = conversions
        self.wrappers: Wrappers = {}
        # What the layers compose under a modifier's name: by the name for
        # the parser's defaults and the call's props, and by the name and the
        # wrapper's props for what a wrapper lays over that.
        self.composed: dict[tuple[object, ...], _Composed] = {}
        self.output = MAX_OUTPUT_LENGTH
        self.read = MAX_READ_LENGTH
        # A modifier may keep what it was handed and read it after the
        # resolution returned; by then the budgets are spent and the records
        # closed, so the walk answers nothing.
        self.closed = False
        # Asked for while a host-defined modifier was current, which stays
        # current through the walk but for its own modifiers' calls
        # (section 13).
        self.beneath = beneath

    def report(self, code: ReportCode, open_: int, close: int) -> None:
        handler = self.on_report
        if handler is None:
            return
        # Reporting is an observation, not a step of the resolution: a handler
        # that fails loses its report, and the message still renders.
        with contextlib.suppress(Exception):
            handler(
                Report(
                    code=code,
                    origin=_ORIGINS[code],
                    message=_MESSAGES[code],
                    text=_utils.excerpt(self.source, open_, close),
                    message_id=self.message_id,
                    limit=_LIMITS[code],
                )
            )

    def own(self, container: object, name: str, open_: int, close: int) -> object:
        # A lookup runs host code where a stored key collides with the name, and
        # an entry that refuses to be read is no entry, but a reported one.
        try:
            return own_value(container, name)
        except Exception:
            self.report("unserializable-value", open_, close)
            return MISSING

    def payload_text(self, declared: object, open_: int, close: int) -> str | None:
        # Every character of value text is spent whether or not any of it
        # reaches the output.
        found = text(declared, self.conversions)
        if found is None:
            if declared is not MISSING and declared is not UNDEFINED:
                self.report("unserializable-value", open_, close)
            return None
        self.read -= len(found)
        return found

    def modifier_for(self, name: str) -> Modifier | None:
        # The host's table is asked first and the format's own second, rather
        # than the two merged anew for each resolution. A registered modifier
        # is host code, so whether it is one is asked of identity, never of its
        # truth.
        registered = self.registry.get(name)
        return builtin(name) if registered is None else registered

    def props_for(
        self,
        name: str,
        parts: WrapperParts | None,
        open_: int,
        close: int,
        *,
        shown_digits: bool = False,
    ) -> tuple[Mapping[str, object], dict[object, object]]:
        """What the layers configure under a modifier's own name, composed per property (11.3).

        The defaults, the call's props and the wrapper's props each override
        only the properties they name, and a property holding ``UNDEFINED``
        names nothing.

        A layer's entries are enumerated once for each name a resolution's
        placeholders ask under, and every later placeholder that names the
        same modifier over the same layers is handed that one read-only
        mapping, so a wide layer costs its width once and not once per
        placeholder. What a wrapper's props add is laid over the composition
        beneath them rather than copied with it, so wrappers that each
        configure a modifier cost what they hold, not that many times what the
        defaults and the call's props hold. The layers are one input (11.2), so
        a placeholder whose lookups failed is reported once, however many of
        them failed, and again at each placeholder.

        ``shown_digits`` puts beneath that composition the digit properties
        the same layers compose under ``number``, read name by name, for the
        format's own ``plural``: a count and the word that agrees with it are
        two placeholders, and the category is asked of the number as ``number``
        shows it (section 11.5).

        With the mapping comes the record of what the format's modifiers read
        off it, so a request they make of the same mapping is read once.
        """
        wrapped = MISSING if parts is None else parts[2]
        key: tuple[object, ...] = (
            (name, shown_digits) if wrapped is MISSING else (name, shown_digits, id(wrapped))
        )
        known = self.composed.get(key)
        if known is None:
            known = self.composed[key] = self._compose(name, wrapped, shown_digits)
        # A lookup runs host code where a stored key collides with the name,
        # and an entry that refuses to be read is no entry, but a reported one.
        if known[1]:
            self.report("unserializable-value", open_, close)
        return known[0], known[6]

    def _compose(self, name: str, wrapped: object, shown_digits: bool) -> _Composed:
        if wrapped is MISSING:
            layers: tuple[object, ...] = (self.defaults, self.props)
            failures = 0
        else:
            found = self.composed.get((name, shown_digits))
            if found is None:
                found = self.composed[name, shown_digits] = self._compose(
                    name, MISSING, shown_digits
                )
            beneath = found
            layers = (wrapped,)
            failures = beneath[1]
        digits: dict[str, object] = {}
        entries: dict[str, object] = {}
        for layer in layers:
            if shown_digits:
                try:
                    entry = own_value(layer, "number")
                except Exception:
                    failures += 1
                else:
                    # An entry that is no dict holds no digit (`own_value`).
                    for prop in SHOWN_DIGITS if issubclass(type(entry), dict) else ():
                        try:
                            value = own_value(entry, prop)
                        except Exception:
                            failures += 1
                            continue
                        if value is not MISSING and value is not UNDEFINED:
                            digits[prop] = value
            try:
                entry = own_value(layer, name)
            except Exception:
                failures += 1
                continue
            for prop, value in own_items(entry):
                if value is not UNDEFINED:
                    entries[prop] = value
        if wrapped is MISSING:
            # Every digit lies beneath every entry, in whichever layer either
            # was named.
            flat = {**digits, **entries} if digits else entries
            return MappingProxyType(flat), failures, None, flat, entries, digits, {}
        if not digits and not entries:
            return beneath[0], failures, wrapped, beneath[3], entries, digits, beneath[6]
        # The composition beneath is shared by every wrapper, so this one's
        # entries are laid over it and it is not copied.
        over = ChainMap(entries, beneath[4], digits, beneath[5]) if digits else None
        view = ChainMap(entries, beneath[3]) if over is None else over
        return MappingProxyType(view), failures, wrapped, entries, entries, digits, {}

    def _head(self, open_: int, close: int, depth: int) -> _Result:
        """Resolve a placeholder as far as it can without rendering nested text.

        That is the whole of most placeholders. The rest, a modifier call, is a
        job for the trampoline, and so is a fallback chain whose inline default
        holds a placeholder.
        """
        # The budget is tested before this placeholder reads, so one that found
        # a budget and spent it past the limit resolved, and this one pays.
        if self.read < 0:
            self.report("read-limit", open_, close)
            return ""
        key, name, segments, inline = self.parsed.get(open_) or parse_placeholder(
            self.source, open_, close, self.scan
        )
        entry = MISSING if key is None else self.own(self.payload, key, open_, close)
        # The payload's root `default` is the fallback itself, never configuration.
        parts = wrapper_parts(entry, self.wrappers) if self.recognize and key != "default" else None
        value_text = self.payload_text(entry if parts is None else parts[0], open_, close)
        if depth > MAX_NESTING:
            self.report("nesting-limit", open_, close)
            return self._fallback(_Chain(open_, close, depth, key, parts, value_text, inline))
        modifier = self.modifier_for(name) if name else None
        if name and modifier is None:
            self.report("unknown-modifier", open_, close)
            return self._fallback(_Chain(open_, close, depth, key, parts, value_text, inline))
        # What the placeholder declares makes this error, so it does not wait
        # on the value; one a host registered under the name is no selection.
        if key is not None and not segments and name in SELECTIONS and modifier is builtin(name):
            self.report("missing-options", open_, close)
            return self._fallback(_Chain(open_, close, depth, key, parts, value_text, inline))
        if value_text is None:
            return self._fallback(_Chain(open_, close, depth, key, parts, value_text, inline))
        if not name and not segments:
            return value_text
        chain = _Chain(open_, close, depth, key, parts, value_text, inline)
        if modifier is None:
            # Options and no modifier compare with `eq`, which is whatever
            # answers to the name.
            name = "eq"
            registered = self.registry.get(name)
            modifier = _EQ if registered is None else registered
        # Under another name the format's `eq` is a host modifier like any other.
        if modifier is _EQ and name == "eq" and not self.beneath:
            return self._eq(chain, value_text, segments)
        return self._tail(chain, (name, modifier), value_text, segments)

    def _eq(self, chain: _Chain, value_text: str, segments: list[Segment]) -> _Result:
        """The format's own ``eq``, selected by the walk (section 11.1).

        Nothing a host could observe reads what ``eq`` would be handed, so
        none of it is built: the first option whose key equals the value
        under the same fold, or the chain where none does, renders as the
        walk's own nested text, and every other option renders nothing
        (section 9.4). Where a host-defined modifier was current when the
        resolution began, ``eq`` is called as any modifier is, since what is
        current while it reads is then observable.

        What fails as it selects, which only an exhausted host stack does,
        fails as the call would have (``_failed``).
        """
        try:
            # What the layers configure under the name is read for its reports.
            self.props_for("eq", chain.parts, chain.open, chain.close)
            needle = value_text.lower()
            for key, from_, to in segments:
                if key.lower() == needle:
                    return self._range(from_, to, chain.depth + 1)
            return self._fallback(chain)
        except Exception:
            return self._failed(chain)

    def _failed(self, chain: _Chain) -> Job:
        """A selection the walk could not finish: reported, and the chain taken in its place.

        It runs as a job, so the report and the chain are read as shallow on the
        host's stack as after a modifier that failed (``_tail``).
        """
        try:
            self.report("failed-modifier", chain.open, chain.close)
        except Exception:
            return ""
        result = self._fallback(chain)
        return result if isinstance(result, str) else (yield result)

    def _fallback(self, chain: _Chain) -> _Result:
        """The first link of the chain that yields text (section 10), read link by link."""
        open_, close = chain.open, chain.close
        if chain.parts is not None:
            found = self.payload_text(chain.parts[1], open_, close)
            if found is not None:
                return found
        # A placeholder naming `default` has already read the entry as its
        # value, and one entry is read once.
        if chain.key == "default":
            found = chain.value_text
        else:
            found = self.payload_text(self.own(self.payload, "default", open_, close), open_, close)
        if found is not None:
            return found
        if chain.inline is None:
            return ""
        return self._range(chain.inline[0], chain.inline[1], chain.depth + 1)

    def _range(self, from_: int, to: int, depth: int) -> _Result:
        """A span of the message's own text, its placeholders resolved one level deeper."""
        found = self.scan.next(from_, to)
        if found is None:
            return unesc(self.source[from_:to])
        return self._render(from_, to, depth, found)

    def _render(self, from_: int, to: int, depth: int, found: tuple[int, int] | None) -> Job:
        parts: list[str | _Text] = []
        length = 0
        nested = False
        source = self.source
        at = from_
        while found is not None:
            open_, close = found
            between = unesc(source[at:open_])
            parts.append(between)
            length += len(between)
            result = self._head(open_, close, depth)
            if isinstance(result, str):
                resolved: str | _Text = result
            else:
                resolved = yield result
                if not isinstance(resolved, str):
                    nested = True
            size = len(resolved) if isinstance(resolved, str) else resolved.length
            # Only what the output carries is counted, and a nested result
            # reaches it through the one around it, so the charge is made where
            # the walk meets the message's own top level.
            if depth > 1 or size <= self.output:
                if depth == 1:
                    self.output -= size
                parts.append(resolved)
                length += size
            else:
                self.report("output-limit", open_, close)
            at = close
            found = self.scan.next(at, to)
        rest = unesc(source[at:to])
        parts.append(rest)
        # A flat message is made text at once, so it never builds the tree it
        # has no use for. Below the top level nothing has met the output limit
        # yet, so a piece the limit will refuse is not copied there.
        if not nested and depth == 1:
            return "".join(parts)  # type: ignore[arg-type]
        return _Text(parts, length + len(rest))

    def _tail(
        self,
        chain: _Chain,
        named: tuple[str, Modifier],
        value_text: str,
        segments: list[Segment],
    ) -> Job:
        """Ask the modifier, and take the chain where it answers nothing (section 11)."""
        name, modifier = named
        config: ModifierInput | None = None
        try:
            try:
                # A host-defined modifier may keep what it is handed, so what
                # it is handed knows whom it was handed to (section 13); one
                # the format defines only reads it, as the walk.
                host = name in self.registry
                call: Asked | _Walk = Asked(self) if host else self
                depth = chain.depth + 1
                render = self._range
                options = [
                    _walk_option(key, partial(render, from_, to, depth), call)
                    for key, from_, to in segments
                ]
                props, prepared = self.props_for(
                    name,
                    chain.parts,
                    chain.open,
                    chain.close,
                    shown_digits=name == "plural" and not host,
                )
                config = _walk_input(
                    value=value_text,
                    options=tuple(options),
                    props=props,
                    locale=self.locale,
                    produce=partial(self._fallback, chain),
                    call=call,
                    prepared=None if host else prepared,
                )
                # The modifier called is current until it returns, one the
                # format defines too (section 13). Where no host-defined one
                # was current when the resolution began, none is when its own
                # modifiers are called, so one the format defines replaces
                # nothing there.
                if host or self.beneath:
                    now = THREAD.now
                    if now is None:
                        now = THREAD.now = Now()
                    current = now.asked
                    now.asked = call if host else None  # type: ignore[assignment]
                    try:
                        answer = modifier(config)
                    finally:
                        now.asked = current
                else:
                    answer = modifier(config)
            except Exception as failure:
                code: ReportCode = (
                    failure.code if type(failure) is ModifierFailure else "failed-modifier"
                )
                self.report(code, chain.open, chain.close)
                # A declared default stands in for a value the modifier cannot
                # read, never for the locale it would have formatted in.
                if code == "missing-locale":
                    return ""
                answered = None
            else:
                answered = self.answer_text(answer, chain.open, chain.close)
        except Exception:
            # The containment's own work failed, which only an exhausted host
            # stack does.
            return ""
        if answered is not None:
            return answered
        # A chain the modifier read is not walked again.
        if config is not None and config._text is not None:
            return config._text
        result = self._fallback(chain)
        return result if isinstance(result, str) else (yield result)

    def answer_text(self, answer: object, open_: int, close: int) -> str | None:
        # An answer is a host value converted like a payload value; nothing at
        # all is no answer, and neither is one no conversion describes, which
        # is reported. It is the placeholder's result rather than text read, so
        # it spends nothing of the read budget.
        if answer is None or answer is UNDEFINED:
            return None
        found = text(answer, self.conversions)
        if found is None:
            self.report("unserializable-value", open_, close)
        return found


_NOTHING_PARSED: Final[dict[int, _utils.Parsed]] = {}

_CONFIGURATION: Final = ("_custom_modifiers", "_modifier_defaults", "_on_report", "_recognize")
"""What a parser is made of, and a copy of it or its pickle holds."""


class _Parser:
    __slots__ = ("_custom_modifiers", "_kept", "_modifier_defaults", "_on_report", "_recognize")

    def __init__(
        self,
        *,
        custom_modifiers: object,
        modifier_defaults: object,
        on_report: object,
        recognize_wrappers: object,
    ) -> None:
        # The tables are the caller's and are read again for each resolution,
        # for their own entries, so a table the host fills after creating the
        # parser is the one the next resolution reads.
        self._custom_modifiers = custom_modifiers
        self._modifier_defaults = modifier_defaults
        self._on_report: Callable[[Report], object] | None = (
            on_report if callable(on_report) else None
        )
        # Recognition is on where the caller says nothing (section 4.1).
        self._recognize = recognize_wrappers if type(recognize_wrappers) is bool else True
        # Made by the first message that holds an opening pair, so a parser
        # that resolves none pays for no table.
        self._kept: Kept | None = None

    def __getstate__(self) -> tuple[dict[str, object] | None, dict[str, object]]:
        # What a parser kept is no part of its configuration: a copy, or a
        # parser unpickled, keeps a table of its own, from nothing. The state
        # is the one `object` writes, so a subclass's own attributes go too.
        attributes: dict[str, object] | None = getattr(self, "__dict__", None)
        return attributes, {name: getattr(self, name) for name in _CONFIGURATION}

    def __setstate__(self, state: tuple[dict[str, object] | None, dict[str, object]]) -> None:
        attributes, configuration = state
        if attributes:
            self.__dict__.update(attributes)
        for name in _CONFIGURATION:
            setattr(self, name, configuration[name])
        self._kept = None

    def resolve(
        self,
        message: object,
        payload: dict[str, Any] | None = None,
        *,
        props: dict[str, dict[str, Any]] | None = None,
        locale: object = None,
        message_id: object = None,
    ) -> str:
        held: Now | None = None
        try:
            # What the thread has in progress is asked for where a stack with
            # no room left is contained, since asking can itself run out.
            now = THREAD.now
            if now is None:
                now = THREAD.now = Now()
            if now.resolving < MAX_REENTRY:
                # Text that holds no placeholder calls no host code, so
                # nothing can be asked for while it resolves and it takes no
                # place.
                if type(message) is str and "{{" not in message:
                    return unesc(message)
                now.resolving += 1
                held = now
                return self._resolve(
                    message, payload, props, locale, message_id, now.asked is not None
                )
        except UNFINISHED as failure:
            # Every call into host code is contained where it is made, so what
            # reaches here is the interpreter's stack or memory running out in
            # the walk, or in a containment's own work. A resolution host code
            # asked for while another walks on the same call stack lets it pass
            # to that code, where the placeholder that called it takes its
            # fallback chain (section 13); the one the caller asked for
            # answers nothing. The stack is read here, once a walk has run
            # out, rather than recorded by every walk, and a thread or a fiber
            # runs on a stack of its own. It is read off the failure, since a
            # call made here could run out on the same stack.
            tb = failure.__traceback__
            frame: FrameType | None = None if tb is None else tb.tb_frame.f_back
            while frame is not None:
                if frame.f_code is _WALK:
                    raise
                frame = frame.f_back
            return ""
        except Exception:
            return ""
        finally:
            if held is not None:
                held.resolving -= 1
        raise ReentryLimitError(
            f"A resolution was asked for while {MAX_REENTRY} were in progress on its thread."
        )

    def _resolve(  # noqa: PLR0917
        self,
        message: object,
        payload: object,
        props: object,
        locale: object,
        message_id: object,
        beneath: bool,
    ) -> str:
        conversions: Conversions = {}
        # The message becomes text before anything reads it, and a message no
        # conversion describes is nothing to resolve (section 4).
        source = text(message, conversions)
        if source is None:
            return ""
        if "{{" not in source:
            return unesc(source)
        kept = self._kept
        if kept is None:
            # Threads that make it at once each keep a table until one is let
            # go, which costs what it kept and never an answer.
            kept = self._kept = Kept()
        record = kept.of(source)
        if record is None:
            scan, parsed = Scanner(source), _NOTHING_PARSED
        else:
            scan, parsed = Known(source, record[0]), record[1]
        found = scan.next(0, len(source))
        if found is None:
            return unesc(source)
        # An entry that cannot be called is not one a message can name, and
        # shadows nothing the format defines under its name. Only a placeholder
        # that names a modifier or holds options looks one up, and either
        # writes a colon or a semicolon; reading the table runs no host code,
        # so a message with neither skips it unobserved.
        registry: dict[str, object] = (
            {name: entry for name, entry in own_items(self._custom_modifiers) if callable(entry)}
            if ":" in source or ";" in source
            else {}
        )
        walk = _Walk(
            source,
            scan,
            payload=payload,
            props=props,
            locale=None if locale is UNDEFINED else locale,
            message_id=None if message_id is UNDEFINED else message_id,
            on_report=self._on_report,
            recognize=self._recognize,
            registry=registry,  # type: ignore[arg-type]
            defaults=self._modifier_defaults,
            conversions=conversions,
            beneath=beneath,
            parsed=parsed,
        )
        try:
            return joined(drive(walk._render(0, len(source), 1, found)))
        finally:
            walk.closed = True
            walk.composed.clear()


_WALK: Final = _Parser._resolve.__code__
"""What a resolution in progress has on its call stack."""


def create_parser(
    *,
    custom_modifiers: dict[str, Modifier] | None = None,
    modifier_defaults: dict[str, dict[str, Any]] | None = None,
    on_report: Callable[[Report], object] | None = None,
    recognize_wrappers: bool = True,
) -> Parser:
    """A parser for the Curly Message Format, version 3.

    ``custom_modifiers`` registers the host's modifiers by name (section 11.3);
    a name it holds is looked up there before the format's own, and an entry
    that cannot be called registers nothing. ``modifier_defaults`` is the
    bottom layer of the props a modifier receives, under its own name. Both are
    read again on each resolution. ``on_report`` receives every report a
    resolution makes (section 14.3), and is the only channel the parser reports
    through: a handler that raises loses that report and nothing else.
    ``recognize_wrappers=False`` reads every payload entry as a value, which is
    where a caller holding untrusted data passes it (section 4.1). An option of
    the wrong type is read as not given.
    """
    return _Parser(
        custom_modifiers=custom_modifiers,
        modifier_defaults=modifier_defaults,
        on_report=on_report,
        recognize_wrappers=recognize_wrappers,
    )
