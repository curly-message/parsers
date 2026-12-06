"""What the walk costs, asserted by count and never by time."""

from __future__ import annotations

import copy
import gc
import hashlib
import itertools
import json
import pickle
import subprocess
import sys
import threading
import tracemalloc
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path
from types import FrameType
from typing import Any

import pytest

from curly_message_parser import (
    MAX_CONVERSION_NODES,
    MAX_NESTING,
    MAX_OUTPUT_LENGTH,
    MAX_REENTRY,
    UNDEFINED,
    ModifierInput,
    Option,
    Parser,
    Report,
    _convert,
    _kept,
    _modifiers,
    _resolve,
    _utils,
    create_parser,
    levels,
)
from curly_message_parser._utils import Scanner


def test_the_scanner_settles_each_opening_brace_once() -> None:
    message = "{{a; c:" * 1000
    scan = Scanner(message)
    assert scan.next(0, len(message)) is None
    assert len(scan.verdict) <= message.count("{")
    assert all(verdict == -1 for verdict in scan.verdict.values())


def test_a_settled_verdict_is_answered_from_the_record() -> None:
    message = "{{a; b:" * 50 + "x" + "}}" * 50
    scan = Scanner(message)
    assert scan.end(0) == len(message)
    settled = dict(scan.verdict)
    assert len(settled) == 50
    for open_, close in settled.items():
        assert scan.end(open_) == close
    assert scan.verdict == settled


def _frames() -> int:
    count = 0
    frame: FrameType | None = sys._getframe()
    while frame is not None:
        count += 1
        frame = frame.f_back
    return count


@contextmanager
def _shallow_stack() -> Iterator[None]:
    """A host stack with room for what the walk needs at a constant depth, and no more."""
    limit = sys.getrecursionlimit()
    sys.setrecursionlimit(_frames() + 120)
    try:
        yield
    finally:
        sys.setrecursionlimit(limit)


@pytest.mark.parametrize("depth", [2000, 100000])
def test_inline_defaults_nested_past_the_host_stack_resolve(
    depth: int, monkeypatch: pytest.MonkeyPatch
) -> None:
    spans: list[tuple[int, int]] = []
    excerpt = _utils.excerpt

    def spy(source: str, open_: int, close: int) -> str:
        spans.append((open_, close))
        return excerpt(source, open_, close)

    monkeypatch.setattr(_utils, "excerpt", spy)
    message = "{{a; default:" * depth + "x" + "}}" * depth
    reports: list[Report] = []
    parser = create_parser(on_report=reports.append)
    with _shallow_stack():
        output = parser.resolve(message, {})
    assert output == "x"
    assert len(reports) == depth - MAX_NESTING
    assert {report.code for report in reports} == {"nesting-limit"}
    assert len(spans) == len(reports)


def test_selections_nested_past_the_host_stack_resolve() -> None:
    # Each level a modifier selects re-enters the walk from host code, which
    # the nesting limit bounds: deeper levels are refused before any is asked.
    depth = 100000
    message = "{{v; a:" * depth + "x" + "}}" * depth
    reports: list[Report] = []
    parser = create_parser(on_report=reports.append)
    with _shallow_stack():
        output = parser.resolve(message, {"v": "a"})
    assert output == ""
    assert [report.code for report in reports] == ["nesting-limit"]


def test_a_resolution_begun_by_a_modifier_at_the_deepest_level_resolves() -> None:
    # The deepest a walk calls host code from is a modifier at the nesting
    # limit, every level above it a selection on the stack; one that resolves
    # a deep message there walks it on a trampoline of its own.
    depth = 100000
    inner = "{{a; default:" * depth + "x" + "}}" * depth
    reports: list[Report] = []

    def deep(config: ModifierInput) -> str:
        return parser.resolve(inner, {}, message_id="inner")

    parser = create_parser(on_report=reports.append, custom_modifiers={"deep": deep})
    message = "{{v; a:" * (MAX_NESTING - 1) + "{{v:deep}}" + "}}" * (MAX_NESTING - 1)
    with _shallow_stack():
        output = parser.resolve(message, {"v": "a"}, message_id="outer")
    assert output == "x"
    assert len(reports) == depth - MAX_NESTING
    assert {(report.code, report.message_id) for report in reports} == {("nesting-limit", "inner")}


def _levels(selection: str, body: str, count: int) -> str:
    return selection * count + body + "}}" * count


_SELECTIONS = {
    "host": "{{v:own; a:",
    "eq": "{{v:eq; a:",
    "ne": "{{v:ne; b:",
    "lt": "{{n:lt; 5:",
    "gt": "{{n:gt; 0:",
    "lte": "{{n:lte; 1:",
    "lte, its strict leg": "{{n:lte; 5:",
    "gte": "{{n:gte; 1:",
    "gte, its strict leg": "{{n:gte; 0:",
    "a default": "{{v:eq; b:no; default:",
    "plural": "{{n:plural; one:",
    "ordinal": "{{n:ordinal; one:",
}

FRAMES_PER_READ = 3
"""The modifier that reads, the read, and the step of the walk the read resumes."""

_SELECTED_BY_THE_WALK = frozenset(("eq", "a default"))
"""The selections the format's own ``eq`` makes, which the walk makes without a read."""


@pytest.mark.parametrize("name", list(_SELECTIONS))
def test_a_read_in_progress_stands_three_frames_on_the_stack(name: str) -> None:
    # Reads stand one inside another to the depth the bounds allow, and the
    # interpreter's stack is what they stand on, so the frames of each are
    # counted: a helper that read for a modifier, or a call between the read
    # and the walk, would stand under every one of them. The format's own
    # `eq` is no call: the walk renders what it selects, and no read stands.
    if name in {"plural", "ordinal"} and "intl" not in levels():
        pytest.skip("this installation defines no plural selections")
    frames = 0 if name in _SELECTED_BY_THE_WALK else FRAMES_PER_READ
    depths: list[int] = []

    def probe(config: ModifierInput) -> str:
        depths.append(_frames())
        return "p"

    parser = create_parser(
        custom_modifiers={"probe": probe, "own": lambda config: config.options[0].value}
    )
    payload = {"v": "a", "n": 1}
    for count in (1, 1, 2, 3):
        message = _levels(_SELECTIONS[name], "{{v:probe}}", count)
        assert parser.resolve(message, payload, locale="en") == "p"
    # The first resolution paid whatever the first Intl call imports.
    _, one, two, three = depths
    assert (two - one, three - two) == (frames, frames)


@pytest.mark.parametrize("name", sorted(_SELECTED_BY_THE_WALK))
def test_eq_asked_for_beneath_a_host_modifier_reads_as_a_modifier_does(name: str) -> None:
    # Near miss: in a resolution a host-defined modifier asked for, what is
    # current while `eq` reads is observable, so `eq` is called and reads its
    # options as every modifier does.
    depths: list[int] = []
    inner: list[str] = []

    def probe(config: ModifierInput) -> str:
        depths.append(_frames())
        return "p"

    def outer(config: ModifierInput) -> str:
        return parser.resolve(inner[0], payload)

    parser = create_parser(custom_modifiers={"probe": probe, "outer": outer})
    payload = {"v": "a"}
    for count in (1, 2, 3):
        inner[:] = [_levels(_SELECTIONS[name], "{{v:probe}}", count)]
        assert parser.resolve("{{v:outer}}", payload) == "p"
    one, two, three = depths
    assert (two - one, three - two) == (FRAMES_PER_READ, FRAMES_PER_READ)


def test_a_kept_read_in_progress_stands_three_frames_on_the_stack() -> None:
    depths: list[int] = []
    kept: list[Any] = []

    def keep(config: ModifierInput) -> str:
        kept.append(config.options[0] if config.value == "o" else config)
        return "k"

    def pop(config: ModifierInput) -> str:
        depths.append(_frames())
        if not kept:
            return "e"
        last = kept.pop()
        return str(last.default if isinstance(last, ModifierInput) else last.value)

    parser = create_parser(custom_modifiers={"k": keep, "m": pop})
    message = "{{o:k; o:{{v:m}}}}{{d:k; default:{{v:m}}}}{{o:k; o:{{v:m}}}}{{v:m}}"
    assert parser.resolve(message, {"v": 1, "o": "o", "d": "d"}) == "kkke"
    assert [after - before for before, after in itertools.pairwise(depths)] == [FRAMES_PER_READ] * 3


STACK = 600
"""The frames the deepest chain of reads the bounds allow is promised to fit in."""


def _at_headroom(headroom: int, call: Callable[[], Any]) -> Any:
    """Call from so deep that the interpreter has ``headroom`` frames left, as it counts them."""
    spare = sys.getrecursionlimit() - _frames() - headroom
    if spare < 0:
        pytest.skip(f"the interpreter has no {headroom} frames left here")

    def descend(count: int) -> Any:
        return descend(count - 1) if count else call()

    return descend(spare)


def _deepest(shape: str, selection: str) -> tuple[Callable[[], tuple[str, list[str]]], str]:
    """The chain that stands the most reads the bounds allow, and what it resolves to.

    Every resolution in progress but the first is a read of a kept option, or
    a resolution a modifier asks for, and each is reached through a modifier
    reading its own options at every level the nesting limit leaves.
    """
    kept: list[Option] = []
    asked: list[None] = []
    reports: list[Report] = []

    def keep(config: ModifierInput) -> str:
        kept.append(config.options[0])
        return "k"

    def pop(config: ModifierInput) -> str:
        return kept.pop().value if kept else "e"

    def again(config: ModifierInput) -> str:
        asked.append(None)
        if len(asked) == MAX_REENTRY:
            return "e"
        return parser.resolve(inner, payload, locale="en")

    parser = create_parser(
        custom_modifiers={
            "k": keep,
            "m": pop,
            "again": again,
            "own": lambda config: config.options[0].value,
        },
        on_report=reports.append,
    )
    payload = {"v": "a", "n": 1}
    inner = _levels(selection, "{{v:again}}", MAX_NESTING - 1)
    if shape == "kept":
        # A kept option is written at the second level.
        slot = "{{v:k; o:" + _levels(selection, "{{v:m}}", MAX_NESTING - 2) + "}}"
        message = slot * (MAX_REENTRY - 1) + _levels(selection, "{{v:m}}", MAX_NESTING - 1)
        expected = "k" * (MAX_REENTRY - 1) + "e"
    else:
        message, expected = inner, "e"

    def run() -> tuple[str, list[str]]:
        kept.clear()
        asked.clear()
        reports.clear()
        output = parser.resolve(message, payload, locale="en")
        return output, [report.code for report in reports]

    return run, expected


@pytest.mark.parametrize("shape", ["kept", "resolved"])
@pytest.mark.parametrize("name", ["host", "lte, its strict leg", "plural"])
def test_the_deepest_chain_the_bounds_allow_fits_the_stack_it_is_promised(
    shape: str, name: str
) -> None:
    # `MAX_REENTRY` resolutions in progress, each under the `MAX_NESTING - 1`
    # reads a modifier makes of its own options, are the most reads that stand
    # at once. Each stands three frames, and four of the interpreter's limit
    # on CPython 3.11, which also counts the call that resumes the walk; a
    # resolution asked for by a modifier costs at most seven more than a read
    # does. That fits `STACK`, so a caller with that much room is answered by
    # the bounds and never by the interpreter's limit.
    if name == "plural" and "intl" not in levels():
        pytest.skip("this installation defines no plural selections")
    assert MAX_REENTRY * ((MAX_NESTING - 1) * (FRAMES_PER_READ + 1) + 7) <= STACK
    run, expected = _deepest(shape, _SELECTIONS[name])
    # The first Intl call imports its supplier, which is no part of the chain.
    assert run() == (expected, [])
    assert _at_headroom(STACK, run) == (expected, [])
    # Near miss: with a sixth of that room the interpreter's limit arrives
    # first, and is contained as the failure of a modifier.
    output, reports = _at_headroom(STACK // 6, run)
    assert output != expected
    assert set(reports) <= {"failed-modifier"}


def test_a_chain_of_kept_reads_alone_fits_a_caller_near_the_limit_of_its_stack() -> None:
    # With nothing nested under them, the reads the reentry bound allows stand
    # four frames each at most, so the bound answers a caller this close to
    # the interpreter's limit as it answers any other.
    kept = "{{v:k; o:{{v:m}}}}"

    def chain(count: int) -> Callable[[], tuple[str, list[str]]]:
        held: list[Option] = []
        found: list[Report] = []

        def keep(config: ModifierInput) -> str:
            held.append(config.options[0])
            return "k"

        def pop(config: ModifierInput) -> str:
            return held.pop().value if held else "e"

        parser = create_parser(custom_modifiers={"k": keep, "m": pop}, on_report=found.append)

        def run() -> tuple[str, list[str]]:
            held.clear()
            found.clear()
            output = parser.resolve(kept * count + "{{v:m}}", {"v": 1})
            return output, [report.code for report in found]

        return run

    room = MAX_REENTRY * (FRAMES_PER_READ + 1) + 40
    within = MAX_REENTRY - 1
    assert _at_headroom(room, chain(within)) == ("k" * within + "e", [])
    assert _at_headroom(room, chain(MAX_REENTRY)) == ("k" * MAX_REENTRY, [])


@pytest.fixture
def enumerated(monkeypatch: pytest.MonkeyPatch) -> list[int]:
    """How many entries each enumeration of a props layer handed the walk."""
    entries: list[int] = []
    own_items = _utils.own_items

    def spy(container: object) -> list[tuple[str, object]]:
        found = own_items(container)
        entries.append(len(found))
        return found

    monkeypatch.setattr(_resolve, "own_items", spy)
    return entries


def test_the_registry_is_read_once_when_the_parser_is_created(enumerated: list[int]) -> None:
    # A resolution pays nothing for the table's width, whether or not its
    # message can look a modifier up.
    width = 40
    registry: dict[Any, Any] = {f"m{index}": str for index in range(width)}
    parser = create_parser(custom_modifiers=registry)
    # A table of plain names, each holding a callable, is copied whole;
    # any other is enumerated, once.
    assert enumerated == []
    registry["m1"] = None
    parser = create_parser(custom_modifiers=registry)
    assert enumerated == [width]
    for message in ("{{v}} {{w}}", "{{v}} {{w; default:D}}", "{{v:m0}}", "{{v}};"):
        enumerated.clear()
        parser.resolve(message, {"v": "a"})
        assert sum(enumerated) == 0


def _value(config: ModifierInput) -> object:
    return config.value


class _NamedKey(str):
    """A key that is a ``str`` of a type of its own, so no name is known equal to it."""

    __slots__ = ()


def _looked_up(monkeypatch: pytest.MonkeyPatch, table: object) -> list[object]:
    """Each name ``table`` is looked up by."""
    names: list[object] = []
    own_value = _utils.own_value

    def spy(container: object, name: str) -> object:
        if container is table:
            names.append(name)
        return own_value(container, name)

    monkeypatch.setattr(_resolve, "own_value", spy)
    return names


_ANSWERING = len(dict.fromkeys((*_modifiers.CORE, *_modifiers.INTL)))
"""How many names a modifier of the format answers to."""


@pytest.mark.parametrize("width", [0, 1, 1000])
def test_defaults_held_by_plain_names_are_walked_and_never_looked_up(
    width: int, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Creating a parser costs what the smaller of the defaults and the names
    # a modifier answers to costs: a table of plain names smaller than those
    # names is walked, however many modifiers the host registers.
    defaults: dict[Any, Any] = {"number": {"minimumFractionDigits": 2}, "m0": {"a": 1}, 7: {"a": 2}}
    names = _looked_up(monkeypatch, defaults)
    registry: dict[str, Callable[[ModifierInput], object]] = {
        f"m{index}": _value for index in range(width)
    }
    parser = create_parser(custom_modifiers=registry, modifier_defaults=defaults)
    assert names == []
    assert parser.resolve("{{n:number}}", {"n": 1}, locale="en") == (
        "1.00" if "intl" in levels() else ""
    )


@pytest.mark.parametrize("width", [0, 1000])
def test_defaults_wider_than_the_names_are_looked_up_by_name(
    width: int, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Near miss: a table at least as wide as the names a modifier answers to
    # is read by those names, never walked, however wide it is.
    defaults: dict[Any, Any] = {f"x{index}": {"a": 1} for index in range(width + 20)}
    defaults["number"] = {"a": 2}
    names = _looked_up(monkeypatch, defaults)
    create_parser(custom_modifiers={"m0": _value}, modifier_defaults=defaults)
    assert len(names) == _ANSWERING + 1 + 1


def test_defaults_holding_a_key_of_a_type_of_its_own_are_looked_up_by_name(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Near miss: a key whose own `__hash__` or `__eq__` could answer a name
    # is met only by a lookup, which is made under each name a modifier
    # answers to, as for any table.
    defaults: dict[Any, Any] = {_NamedKey("number"): {"a": 1}}
    names = _looked_up(monkeypatch, defaults)
    create_parser(custom_modifiers={"m0": _value}, modifier_defaults=defaults)
    assert len(names) == _ANSWERING + 1 + 1


@pytest.mark.parametrize("defaults", [None, {}, [("number", {"a": 1})]])
def test_no_defaults_are_read_where_none_are_given(
    defaults: object, monkeypatch: pytest.MonkeyPatch
) -> None:
    names = _looked_up(monkeypatch, defaults)
    registry = {f"m{index}": _value for index in range(1000)}
    parser = create_parser(custom_modifiers=registry, modifier_defaults=defaults)  # type: ignore[arg-type]
    assert names == []
    assert parser.resolve("{{v:m1}}", {"v": "x"}) == "x"


@pytest.mark.parametrize("name", ["eq", "host"])
def test_a_props_layer_is_enumerated_once_however_many_placeholders_name_its_modifier(
    name: str, enumerated: list[int]
) -> None:
    # The width of a layer is the payload's and the count of placeholders the
    # message's: composing per placeholder would cost their product.
    width, placeholders = 40, 50
    wide = {f"k{index}": index for index in range(width)}
    parser = create_parser(
        custom_modifiers={"host": lambda config: str(len(config.props))},
        modifier_defaults={name: dict(wide)},
    )
    payload = {"w": {"value": 1, "props": {name: dict(wide)}}, "v": 1}
    message = f"{{{{w:{name}; 1:a}}}}{{{{v:{name}; 1:a}}}}" * placeholders
    expected = "aa" if name == "eq" else str(width) * 2
    # The defaults' layer, once, for the parser; the registry, of plain
    # names each holding a callable, is copied whole.
    assert sum(enumerated) == width
    enumerated.clear()
    assert parser.resolve(message, payload, props={name: dict(wide)}) == expected * placeholders
    # The call's layer and the wrapper's once: the wrapper's props are laid
    # over what the defaults and the call's props compose.
    assert sum(enumerated) == 2 * width
    # The record is the resolution's: the next one reads those two again.
    enumerated.clear()
    parser.resolve(message, payload, props={name: dict(wide)})
    assert sum(enumerated) == 2 * width


def test_each_wrapper_and_each_name_composes_its_own_props(enumerated: list[int]) -> None:
    def show(config: ModifierInput) -> str:
        return ",".join(f"{key}={value}" for key, value in sorted(config.props.items()))

    parser = create_parser(
        custom_modifiers={"show": show, "also": show}, modifier_defaults={"show": {"d": 0}}
    )
    payload = {
        "a": {"value": 1, "props": {"show": {"p": "a"}, "also": {"q": "a"}}},
        "b": {"value": 1, "props": {"show": {"p": "b"}}},
        "c": 1,
    }
    message = "{{a:show}}|{{b:show}}|{{c:show}}|{{a:also}}|{{b:also}}|{{a:show}}"
    enumerated.clear()
    assert parser.resolve(message, payload) == "d=0,p=a|d=0,p=b|d=0|q=a||d=0,p=a"
    # `a:show` is composed once for its two placeholders: one entry of each
    # of the two wrappers under `show`, and `also`; the registry and the
    # defaults were read when the parser was created.
    assert sum(enumerated) == 2 + 1


@pytest.mark.parametrize("name", ["eq", "host"])
def test_wrappers_that_each_configure_a_modifier_copy_nothing_beneath_them(
    name: str, enumerated: list[int]
) -> None:
    # What the parser's defaults and the call's props compose is shared by
    # every wrapper: one that adds a property lays it over that composition,
    # so many wrappers over wide props hold what each adds and not that many
    # copies of the width beneath.
    width = 2000
    wide = {f"k{index}": index for index in range(width)}

    def resolved(wrappers: int) -> tuple[str, int, int]:
        parser = create_parser(
            custom_modifiers={"host": lambda config: f"{len(config.props)},"},
            modifier_defaults={name: dict(wide)},
        )
        payload = {
            f"w{index}": {"value": 1, "props": {name: {"own": index, "k0": "over"}}}
            for index in range(wrappers)
        }
        message = "".join(f"{{{{w{index}:{name}; 1:a}}}}" for index in range(wrappers)) * 2
        enumerated.clear()
        tracemalloc.start()
        try:
            output = parser.resolve(message, payload)
            _, peak = tracemalloc.get_traced_memory()
        finally:
            tracemalloc.stop()
        return output, sum(enumerated), peak

    expected = "a" if name == "eq" else f"{width + 1},"
    output, entries, one = resolved(1)
    assert (output, entries) == (expected * 2, 2)
    output, entries, many = resolved(200)
    assert (output, entries) == (expected * 400, 2 * 200)
    assert many - one < 10 * sys.getsizeof(wide)


def test_a_layer_changed_while_a_resolution_runs_is_read_as_it_was_composed() -> None:
    layer = {"a": 1}

    def change(config: ModifierInput) -> str:
        shown = str(config.props["a"])
        layer["a"] += 1
        return shown

    parser = create_parser(custom_modifiers={"change": change})
    message = "{{v:change}}{{v:change}}"
    assert parser.resolve(message, {"v": 1}, props={"change": layer}) == "11"
    # The next resolution composes anew.
    assert parser.resolve(message, {"v": 1}, props={"change": layer}) == "33"


def test_a_report_copies_no_more_of_the_message_than_its_cut() -> None:
    copied: list[int] = []

    class Recording(str):
        def __getitem__(self, index: Any) -> str:
            part = str.__getitem__(self, index)
            copied.append(len(part))
            return part

    depth = 1000
    message = Recording("{{a; default:" * depth + "x" + "}}" * depth)
    text = _utils.excerpt(message, 0, len(message))
    assert text.endswith("...")
    assert copied == [_utils.MAX_REPORTED_LENGTH + 1]


def test_a_placeholder_that_renders_nothing_nested_starts_no_tail(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[object] = []
    tail = _resolve._Walk._tail

    def spy(*args: Any) -> Any:
        calls.append(args)
        return tail(*args)

    monkeypatch.setattr(_resolve._Walk, "_tail", spy)
    parser = create_parser()
    message = "Hi {{name}}, {{missing; default:you}} {{v:zz; default:D}} {{n:eq; default:E}}"
    assert parser.resolve(message, {"name": "Ann", "n": 1}) == "Hi Ann, you D E"
    assert calls == []
    # The format's own `eq` selects as a step of the walk, and starts none
    # either; any other selection does.
    assert parser.resolve("{{n; 1:one}}{{n:eq; 1:one}}", {"n": 1}) == "oneone"
    assert calls == []
    assert parser.resolve("{{n:ne; 2:one}}", {"n": 1}) == "one"
    assert len(calls) == 1


def test_a_selection_answering_text_at_the_top_level_builds_no_tree(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    built: list[int] = []

    class Counted(_resolve._Text):
        __slots__ = ()

        def __init__(self, pieces: list[str | _resolve._Text], length: int) -> None:
            built.append(length)
            super().__init__(pieces, length)

    monkeypatch.setattr(_resolve, "_Text", Counted)
    parser = create_parser()
    message = "{{gender; male:He; female:She; default:They}} replied to {{thread}}."
    output = parser.resolve(message, {"gender": "female", "thread": "Plans"})
    assert output == "She replied to Plans."
    assert built == []
    # Below the top level a span is still held as pieces: the option a
    # selection made, and an inline default the top level is handed. The
    # format's own `eq` hands the top level the option it selected as the
    # walk's nested text, which the top level holds as pieces too.
    message = "{{count; 1:{{count}} file; other:{{count}} files}} in {{folder; default:{{folder}}}}"
    assert parser.resolve(message, {"count": 1, "folder": "docs"}) == "1 file in docs"
    assert built == [len("1 file"), len("1 file in docs")]
    built.clear()
    message = "{{count:ne; 2:{{count}} file; other:{{count}} files}} in {{folder}}"
    assert parser.resolve(message, {"count": 1, "folder": "docs"}) == "1 file in docs"
    assert built == [len("1 file")]
    assert parser.resolve("{{a; default:x{{b}}y}}", {"b": "B"}) == "xBy"
    assert built[1:] == [len("xBy"), len("xBy")]


class _Counted:
    def __init__(self, conversions: list[str], name: str) -> None:
        self._conversions = conversions
        self._name = name

    def __str__(self) -> str:
        self._conversions.append(self._name)
        return self._name


def test_a_value_converts_once_per_resolution_however_often_it_is_named() -> None:
    conversions: list[str] = []
    value = _Counted(conversions, "v")
    parser = create_parser()
    message = "{{v}}" * 25 + "{{v:eq; v:{{v}}; default:D}}" * 25
    assert parser.resolve(message, {"v": value}) == "v" * 50
    assert conversions == ["v"]
    parser.resolve(message, {"v": value})
    assert conversions == ["v", "v"]


def test_an_option_the_modifier_passes_over_reads_nothing() -> None:
    conversions: list[str] = []
    payload = {name: _Counted(conversions, name) for name in ("a", "b", "c", "d")}
    message = "{{a; a:{{b}}; x:{{c}}; default:{{d}}}}"
    assert create_parser().resolve(message, payload) == "b"
    assert conversions == ["a", "b"]


@pytest.mark.parametrize(
    ("message", "read"),
    [
        ("{{a; x:{{b}}; A:{{c}}; a:{{d}}; default:{{b}}}}", ["a", "c"]),
        ("{{a:eq; x:{{b}}; y:{{c}}; default:{{d}}}}", ["a", "d"]),
        ("{{a:ne; a:{{b}}; x:{{c}}; default:{{d}}}}", ["a", "c"]),
    ],
)
def test_a_selection_renders_only_what_it_selected(message: str, read: list[str]) -> None:
    # The format's own `eq` selects as a step of the walk, and still renders
    # only the first option that matched, or the chain where none did; the
    # near miss is a selection that is called as a modifier.
    conversions: list[str] = []
    payload = {name: _Counted(conversions, name) for name in ("a", "b", "c", "d")}
    assert create_parser().resolve(message, payload) == read[-1]
    assert conversions == read


def test_a_conversion_is_abandoned_past_the_node_limit() -> None:
    assert _convert.serialize([0] * (MAX_CONVERSION_NODES - 1)) is not None
    assert _convert.serialize([0] * MAX_CONVERSION_NODES) is None
    shared: list[object] = []
    for _ in range(24):
        shared = [shared, shared]
    assert _convert.serialize(shared) is None


def test_a_member_left_out_still_spends_a_node() -> None:
    def members(count: int) -> dict[str, object]:
        return {f"k{index}": UNDEFINED for index in range(count)}

    reports: list[Report] = []
    parser = create_parser(on_report=reports.append)
    message = "{{v:ne; nomatch:ok; default:refused;}}"
    assert parser.resolve(message, {"v": members(MAX_CONVERSION_NODES - 1)}) == "ok"
    assert reports == []
    assert parser.resolve("{{v; default:D}}", {"v": members(MAX_CONVERSION_NODES)}) == "D"
    assert [(report.code, report.origin) for report in reports] == [
        ("unserializable-value", "payload")
    ]


def test_undefined_is_written_null_only_as_an_element() -> None:
    assert _convert.serialize([UNDEFINED]) == "[null]"
    assert _convert.serialize(UNDEFINED) is None


def _counting_serializer(monkeypatch: pytest.MonkeyPatch) -> list[object]:
    calls: list[object] = []
    serialize: Callable[[object], str | None] = _convert.serialize

    def spy(value: object) -> str | None:
        calls.append(value)
        return serialize(value)

    monkeypatch.setattr(_convert, "serialize", spy)
    return calls


def test_a_structured_value_is_serialized_once_per_resolution(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls = _counting_serializer(monkeypatch)
    held: dict[str, object] = {}
    held["self"] = held
    reports: list[Report] = []
    parser = create_parser(on_report=reports.append)
    assert parser.resolve("{{v; default:D}}" * 10, {"v": held}) == "D" * 10
    assert len(calls) == 1
    assert [report.code for report in reports] == ["unserializable-value"] * 10


@pytest.mark.parametrize(
    ("innermost", "payload"),
    [
        ("x" * 1000, {}),
        ("{{v}}", {"v": {"default": "x" * 1000}}),
        (".{{a; default:" * 20 + "x" * 1000 + "}}." * 20, {}),
    ],
)
def test_a_nested_result_is_copied_where_it_becomes_text_and_not_per_level(
    innermost: str, payload: dict[str, Any]
) -> None:
    def joins(depth: int) -> int:
        calls: list[None] = []

        def profile(frame: FrameType, event: str, arg: Any) -> None:
            if (
                event == "c_call"
                and getattr(arg, "__name__", None) == "join"
                and isinstance(getattr(arg, "__self__", None), str)
            ):
                calls.append(None)

        message = "{{a; default:" * depth + innermost + "}}" * depth
        parser = create_parser()
        with _shallow_stack():
            sys.setprofile(profile)
            try:
                output = parser.resolve(message, payload)
            finally:
                sys.setprofile(None)
        assert output.strip(".") == "x" * 1000
        return len(calls)

    assert joins(2000) == joins(20000) <= 2


@pytest.mark.parametrize("message", ["{{a; default:{{b}}}}", "{{a; default:x{{b}}y}}"])
def test_a_value_the_output_refuses_is_not_copied_below_the_top_level(message: str) -> None:
    value = "x" * (40 * MAX_OUTPUT_LENGTH)
    codes: list[str] = []
    parser = create_parser(on_report=lambda report: codes.append(report.code))
    # What the first report builds once per process is no copy of the value.
    parser.resolve(message, {"b": value})
    codes.clear()
    tracemalloc.start()
    try:
        output = parser.resolve(message, {"b": value})
        _, peak = tracemalloc.get_traced_memory()
    finally:
        tracemalloc.stop()
    assert (output, codes) == ("", ["output-limit"])
    assert peak < len(value) // 2


def test_a_conversion_is_abandoned_past_the_length_it_may_write() -> None:
    # Each member writes its 100 000 characters, two quotes and a separator.
    shared = "x" * 100000
    assert _convert.serialize([shared] * 99) is not None
    assert _convert.serialize([shared] * 100) is None
    assert _convert.serialize([int("7" * 4000)] * (MAX_CONVERSION_NODES - 1)) is None
    reports: list[Report] = []
    parser = create_parser(on_report=reports.append)
    assert parser.resolve("{{v:eq; x:y; default:d}}", {"v": [shared] * 200}) == "d"
    assert [report.code for report in reports] == ["unserializable-value"]


def test_a_member_name_with_no_room_is_not_encoded(monkeypatch: pytest.MonkeyPatch) -> None:
    encoded: list[int] = []
    encode = _convert._encode

    def spy(value: str) -> str:
        encoded.append(len(value))
        return encode(value)

    monkeypatch.setattr(_convert, "_encode", spy)
    # `{`, the name in its quotes, `:`, the member and `}` fill the room.
    room = _convert.MAX_CONVERSION_LENGTH
    assert _convert.serialize({"x" * (room - 6): 1}) is not None
    encoded.clear()
    # A name writes at least itself, its quotes and the colon after it.
    assert _convert.serialize({"\x00" * (room - 3): 1}) is None
    assert _convert.serialize({"v": {"\x00" * (room - 7): 1}}) is None
    assert encoded == [1]


def test_a_member_named_again_is_written_from_its_first_encoding(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    encoded: list[str] = []
    encode = _convert._encode

    def spy(value: str) -> str:
        encoded.append(value)
        return encode(value)

    monkeypatch.setattr(_convert, "_encode", spy)
    shared = "x" * 1000
    assert _convert.serialize([shared, [shared], shared, "".join(["x"] * 1000)]) is not None
    assert len(encoded) == 2
    # The near miss: a short member costs no more to encode than to look up,
    # so it is encoded where it is met rather than remembered.
    encoded.clear()
    assert _convert.serialize(["ab", "ab", ["ab"]]) == '["ab","ab",["ab"]]'
    assert encoded == ["ab", "ab", "ab"]


def _kept_of(parser: Parser) -> _kept.Kept:
    """The parser's table, made here where no message has made it yet."""
    found: _kept.Kept | None = getattr(parser, "_kept")  # noqa: B009
    if found is None:
        found = _kept.Kept()
        setattr(parser, "_kept", found)  # noqa: B010
    return found


@pytest.fixture
def admitting(monkeypatch: pytest.MonkeyPatch) -> None:
    """Every draw admits, so a parser keeps every message it finds no record of past its first."""
    monkeypatch.setattr(_kept, "_draw", lambda bits: 0)


@pytest.fixture
def parsed(monkeypatch: pytest.MonkeyPatch) -> list[int]:
    """Where the walk parsed a placeholder, rather than reading it off a record."""
    calls: list[int] = []
    parse = _utils.parse_placeholder

    def spy(message: str, open_: int, close: int, scan: Scanner) -> _utils.Parsed:
        calls.append(open_)
        return parse(message, open_, close, scan)

    monkeypatch.setattr(_resolve, "parse_placeholder", spy)
    return calls


@pytest.fixture
def compiled(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    """The messages a parser read whole for a record."""
    calls: list[str] = []
    compile_ = _kept.compile_

    def spy(source: str) -> tuple[_kept.Record, int]:
        calls.append(source)
        return compile_(source)

    monkeypatch.setattr(_kept, "compile_", spy)
    return calls


_SHAPES = [
    "Hello {{name}}!",
    "{{a}} and {{b; default:B}} and {{missing; default:{{name}}}}",
    "{{n; 1:one; other:{{n}} items; default:none}}",
    "{{n:gt; 10:many; 1:some; default:none}} left",
    "{{a; b:" * 10 + "x" + "}}" * 10,
    "{{a\\;b; x\\:y:v\\}}; default:d}}",
    "{{ {{a}} }} {{a; x:{{b}} {{a:zz}}}",
    "\\{{a}} {{a}} {{a",
    "{{v:upper}} {{v:eq; A:{{name:upper}}; default:no}} {{v; default}}",
    "{{v:ne; a:A; b:B}} {{w}} {{:eq; a:b}} {{v:eq}}",
    "{{" * 50 + "x" + "}}" * 49,
]
"""Messages of every kind of verdict, declaration and report."""


def test_a_kept_record_resolves_as_a_new_parser_does(
    admitting: None, parsed: list[int], compiled: list[str]
) -> None:
    reports: list[Report] = []
    modifiers = {"upper": lambda config: config.value.upper()}
    payload = {"name": "Ann", "a": "A", "b": "B", "n": 3, "v": "a", "w": {"value": "W"}}

    def resolved(parser: Parser, message: str) -> tuple[str, list[tuple[str, str]]]:
        reports.clear()
        output = parser.resolve(message, payload)
        return output, [(report.code, report.text) for report in reports]

    warm = create_parser(custom_modifiers=modifiers, on_report=reports.append)
    kept = _kept_of(warm)
    kept.early = _kept.KEPT_EVERY
    for message in _SHAPES:
        expected = resolved(
            create_parser(custom_modifiers=modifiers, on_report=reports.append), message
        )
        compiled.clear()
        assert resolved(warm, message) == expected
        assert compiled == [message]
        assert message in kept.records
        parsed.clear()
        for _ in range(3):
            assert resolved(warm, message) == expected
        # A kept message is read off its record: never read whole again, and
        # none of its placeholders parsed.
        assert compiled == [message]
        assert parsed == []
    # Near miss: a parser that keeps nothing parses each placeholder it reaches.
    cold = create_parser(custom_modifiers=modifiers, on_report=reports.append)
    parsed.clear()
    assert resolved(cold, "Hello {{name}} and {{a}}") == ("Hello Ann and A", [])
    assert len(parsed) == 2
    assert _kept_of(cold).records == {}


def test_a_parser_keeps_nothing_of_its_first_messages(admitting: None, compiled: list[str]) -> None:
    # A parser made for a few resolutions pays for no record.
    parser = create_parser()
    for index in range(_kept.KEPT_EVERY):
        assert parser.resolve(f"{{{{a}}}} {index}", {"a": 1}) == f"1 {index}"
    assert compiled == []
    assert (_kept_of(parser).records, _kept_of(parser).spent) == ({}, 0)
    # Near miss: the next message it finds no record of is drawn.
    parser.resolve("{{a}} next", {"a": 1})
    assert compiled == ["{{a}} next"]
    assert list(_kept_of(parser).records) == ["{{a}} next"]


def test_text_with_no_placeholder_asks_for_no_record(
    admitting: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    asked: list[str] = []
    of = _kept.Kept.of

    def spy(self: _kept.Kept, source: str) -> _kept.Record | None:
        asked.append(source)
        return of(self, source)

    monkeypatch.setattr(_kept.Kept, "of", spy)
    parser = create_parser()
    for message in ("plain", 12, ["{", "{"], "a { {b} }", "\\{ {"):
        parser.resolve(message, {})
    assert asked == []
    # Near miss: text holding an opening pair asks, whether or not one derives.
    parser.resolve("\\{{a}}", {})
    parser.resolve(["{{a}}"], {})
    assert asked == ["\\{{a}}", '["{{a}}"]']


def test_a_parser_makes_its_table_with_its_first_message_that_holds_an_opening_pair() -> None:
    # A parser made and dropped without resolving a placeholder pays for none.
    parser = create_parser()
    for message in ("plain", 12, "a { {b} }"):
        parser.resolve(message, {})
    assert getattr(parser, "_kept") is None  # noqa: B009
    assert parser.resolve("{{a}}", {"a": 1}) == "1"
    kept = getattr(parser, "_kept")  # noqa: B009
    assert isinstance(kept, _kept.Kept)
    assert parser.resolve("{{a}} 2", {"a": 1}) == "1 2"
    assert getattr(parser, "_kept") is kept  # noqa: B009


def test_a_message_too_long_or_too_large_is_read_and_never_kept(
    admitting: None, compiled: list[str], parsed: list[int]
) -> None:
    parser = create_parser()
    kept = _kept_of(parser)
    kept.early = _kept.KEPT_EVERY
    long = "{{a}}".ljust(_kept.KEPT_LENGTH + 1, "x")
    assert parser.resolve(long, {"a": 1}) == "1" + long[5:]
    assert compiled == []
    dense = "{{a}}" * 1000
    assert _kept.compile_(dense)[1] > _kept.KEPT_RECORD
    compiled.clear()
    parsed.clear()
    for _ in range(3):
        assert parser.resolve(dense, {"a": 1}) == "1" * 1000
    # Read whole once, by the resolution that drew it, and kept as too large,
    # charged a table entry and its text not held: never read whole again,
    # each placeholder parsed as a parser that keeps nothing parses it, and
    # the parser still keeps what fits.
    assert compiled == [dense]
    assert len(parsed) == 2000
    assert (kept.records, kept.spent, kept.full) == ({}, _kept._ENTRY, False)
    # Near miss: at the longest text kept, and at a record within the cap.
    at_most = long[:-1]
    assert _kept.compile_(at_most)[1] <= _kept.KEPT_RECORD
    parser.resolve(at_most, {"a": 1})
    assert list(kept.records) == [at_most]


def test_messages_too_large_to_keep_leave_room_for_those_that_fit(
    admitting: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    # A stream of distinct messages whose records are too large spends a table
    # entry each, never their text, so the messages met after them are kept.
    count = 100
    catalogue = [f"Hello {{{{name}}}}, item {index}: {{{{n; 1:one}}}}" for index in range(20)]
    room = sum(_kept.compile_(message)[1] + _kept._ENTRY for message in catalogue)
    monkeypatch.setattr(_kept, "KEPT_BYTES", count * _kept._ENTRY + room)
    parser = create_parser()
    kept = _kept_of(parser)
    kept.early = _kept.KEPT_EVERY
    for index in range(count):
        dense = "{{a}}" * 1000 + str(index)
        assert parser.resolve(dense, {"a": 1}) == "1" * 1000 + str(index)
    assert (kept.records, kept.spent, kept.full) == ({}, count * _kept._ENTRY, False)
    for message in catalogue:
        parser.resolve(message, {"name": "A", "n": 1})
    assert list(kept.records) == catalogue
    assert not kept.full


def test_a_message_too_large_to_keep_that_does_not_fit_stops_the_parser_keeping(
    admitting: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    dense = "{{a}}" * 1000
    monkeypatch.setattr(_kept, "KEPT_BYTES", _kept._ENTRY - 1)
    parser = create_parser()
    kept = _kept_of(parser)
    kept.early = _kept.KEPT_EVERY
    assert parser.resolve(dense, {"a": 1}) == "1" * 1000
    assert (kept.records, kept.spent, kept.full) == ({}, 0, True)


_FIRST_DRAWS = """
import sys
from curly_message_parser import _kept, create_parser
sys.modules["random"] = None
parser = create_parser()
for index in range(40):
    assert parser.resolve("{{a}} %d" % index, {"a": 1}) == "1 %d" % index
print(len(parser._kept.records), sys.modules["random"])
del sys.modules["random"]
for index in range(400):
    assert parser.resolve("{{a}} again %d" % index, {"a": 1}) == "1 again %d" % index
print(len(parser._kept.records) > 0, "random" in sys.modules)
"""


def test_a_draw_that_cannot_make_its_source_keeps_nothing_and_the_next_tries_again() -> None:
    # The source is made at the first draw, where importing it can fail.
    drawn = subprocess.run(
        [sys.executable, "-c", _FIRST_DRAWS], capture_output=True, text=True, check=True
    ).stdout
    assert drawn.split("\n") == ["0 None", "True True", ""]


def test_what_a_record_is_charged_bounds_what_it_holds(admitting: None) -> None:
    shapes: list[Callable[[int], str]] = [
        lambda index: f"Hello {{{{name}}}} {index}",
        lambda index: f"{{{{s; active:A {index}; pending:P; closed:C; default:U}}}}",
        lambda index: f"{{{{n:gt; 10:many; default:{{{{n}}}}}}}} {index} {{{{n; 1:{{{{n}}}}}}}}",
        lambda index: "{{a}}" * 12 + str(index),
        lambda index: "{{" * 40 + str(index),
        lambda index: "{{a; b:" * 8 + str(index) + "}}" * 8,
        lambda index: f"Gr\xfc\xdfe {{{{name}}}} \u4f60\u597d {index}",
        lambda index: ("{{a}}" + str(index)).ljust(4000, "x"),
    ]
    for make in shapes:
        for count in (22, 86):
            parser = create_parser()
            kept = _kept_of(parser)
            kept.early = _kept.KEPT_EVERY
            messages = [make(index) for index in range(1000, 1000 + count)]
            gc.collect()
            tracemalloc.start()
            try:
                before = tracemalloc.get_traced_memory()[0]
                for message in messages:
                    parser.resolve(message, {})
                gc.collect()
                held = tracemalloc.get_traced_memory()[0] - before
            finally:
                tracemalloc.stop()
            assert len(kept.records) == count
            assert 0 < held <= kept.spent <= _kept.KEPT_BYTES


_SET = Path(__file__).resolve().parents[1] / "kept.json"
"""The family's set of the messages that size what a parser keeps, a copy of ``spec``'s."""

_SET_SHA256 = "61a44c6587c7c484f1d332e609fb63d3cde97a56bb2989312b0f17c5d78ee15d"

_TYPICAL_CHARGE = 16_520_140
"""What the set's typical messages are charged on the CPython that charges them most, 3.11."""


def _kept_set() -> dict[str, Any]:
    found: dict[str, Any] = json.loads(_SET.read_bytes())
    return found


def _retained(fill: Callable[[], object]) -> int:
    """What ``fill`` allocates and leaves held, as tracemalloc counts it."""
    gc.collect()
    tracemalloc.start()
    try:
        before = tracemalloc.get_traced_memory()[0]
        fill()
        gc.collect()
        return tracemalloc.get_traced_memory()[0] - before
    finally:
        tracemalloc.stop()


def test_the_set_of_kept_messages_is_the_family_s() -> None:
    assert hashlib.sha256(_SET.read_bytes()).hexdigest() == _SET_SHA256


def test_a_parser_keeps_the_typical_messages_within_a_fifth_more_than_they_cost(
    admitting: None,
) -> None:
    held = _kept_set()
    typical: list[str] = held["typical"]
    kept = _kept.Kept()
    kept.early = _kept.KEPT_EVERY

    def fill() -> None:
        for index in range(held["count"]):
            message = typical[index % len(typical)].replace(held["index"], str(index))
            assert kept.of(message) is not None

    retained = _retained(fill)
    assert len(kept.records) == held["count"] == 10_000
    assert not kept.full
    # What they cost on this CPython is no more than the pin, and the charge
    # no less than what CPython holds for them, their text included.
    assert retained <= kept.spent <= _TYPICAL_CHARGE
    assert 1.1 <= _kept.KEPT_BYTES / _TYPICAL_CHARGE <= 1.3


def _repeated(shape: str) -> int:
    """How many times ``shape`` follows the widest index a fill reaches and is kept as a record."""

    def kept(times: int) -> bool:
        message = "99999" + shape * times
        return len(message) <= _kept.KEPT_LENGTH and (
            _kept.compile_(message)[1] <= _kept.KEPT_RECORD
        )

    low, high = 0, _kept.KEPT_LENGTH // len(shape)
    while low < high:
        middle = (low + high + 1) // 2
        if kept(middle):
            low = middle
        else:
            high = middle - 1
    return low


@pytest.mark.parametrize("shape", _kept_set()["heaviest"])
def test_messages_of_a_heaviest_shape_fill_the_bound_and_stay_within_it(
    admitting: None, shape: str
) -> None:
    times = _repeated(shape)
    if "{{" not in "0" + shape * 2:
        # No message of the shape holds an opening pair, so none asks for a
        # record (as test_text_with_no_placeholder_asks_for_no_record holds).
        parser = create_parser()
        parser.resolve("0" + shape * times, {})
        assert getattr(parser, "_kept") is None  # noqa: B009
        return
    assert times > 0
    parser = create_parser()
    kept = _kept_of(parser)
    kept.early = _kept.KEPT_EVERY

    def fill() -> None:
        index = 0
        while not kept.full:
            parser.resolve(str(index) + shape * times, {})
            index += 1

    retained = _retained(fill)
    assert len(kept.records) > 0
    assert not kept.too_large
    assert retained <= kept.spent <= _kept.KEPT_BYTES
    # Near miss: one more repetition and the record is too large to keep.
    longer = "99999" + shape * (times + 1)
    assert len(longer) > _kept.KEPT_LENGTH or _kept.compile_(longer)[1] > _kept.KEPT_RECORD


def test_a_full_parser_keeps_no_more_and_lets_nothing_go(
    admitting: None, parsed: list[int], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(_kept, "KEPT_BYTES", 20_000)
    parser = create_parser()
    kept = _kept_of(parser)
    kept.early = _kept.KEPT_EVERY
    messages = [f"{{{{a}}}} {index}" for index in range(100)]
    for message in messages:
        parser.resolve(message, {"a": 1})
    assert kept.full
    assert 0 < kept.spent <= 20_000
    held = list(kept.records)
    assert held == messages[: len(held)]
    # The first record that did not fit stopped the parser keeping, and what
    # it kept still answers.
    parsed.clear()
    for message in messages:
        assert parser.resolve(message, {"a": 1}) == "1" + message[5:]
    assert list(kept.records) == held
    assert len(parsed) == len(messages) - len(held)


def test_a_catalogue_beside_one_new_message_per_request_is_kept() -> None:
    # Admission is drawn, never counted, so no period of the caller's keeps
    # the same messages out for good.
    parser = create_parser()
    catalogue = [f"{{{{name}}}} {index}" for index in range(7)]
    for request in range(1000):
        for message in catalogue:
            parser.resolve(message, {"name": "A"})
        parser.resolve(f"{{{{name}}}} once {request}", {"name": "A"})
    kept = _kept_of(parser)
    assert not kept.full
    assert all(message in kept.records for message in catalogue)


def test_a_resolution_while_a_record_is_read_keeps_nothing_and_waits_for_nothing(
    admitting: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    # A finalizer or a signal handler may resolve with the same parser while
    # it reads a record, on the same thread.
    compile_ = _kept.compile_
    inner: list[str] = []

    def reentered(source: str) -> tuple[_kept.Record, int]:
        inner.append(parser.resolve("{{a}} inner", {"a": 2}))
        return compile_(source)

    monkeypatch.setattr(_kept, "compile_", reentered)
    parser = create_parser()
    kept = _kept_of(parser)
    kept.early = _kept.KEPT_EVERY
    assert parser.resolve("{{a}} outer", {"a": 1}) == "1 outer"
    assert inner == ["2 inner"]
    assert list(kept.records) == ["{{a}} outer"]
    assert not kept.admitting.locked()


def test_an_interrupt_while_a_record_is_read_leaves_the_parser_keeping(
    admitting: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    compile_ = _kept.compile_
    interrupted: list[str] = []

    def interrupt(source: str) -> tuple[_kept.Record, int]:
        if not interrupted:
            interrupted.append(source)
            raise KeyboardInterrupt
        return compile_(source)

    monkeypatch.setattr(_kept, "compile_", interrupt)
    parser = create_parser()
    kept = _kept_of(parser)
    kept.early = _kept.KEPT_EVERY
    with pytest.raises(KeyboardInterrupt):
        parser.resolve("{{a}} x", {"a": 1})
    assert not kept.admitting.locked()
    assert parser.resolve("{{a}} x", {"a": 1}) == "1 x"
    assert list(kept.records) == ["{{a}} x"]


def test_threads_sharing_a_parser_resolve_as_one_does() -> None:
    parser = create_parser()
    messages = [f"{{{{n; 1:one {index}; other:{{{{n}}}} {index}}}}}" for index in range(20)]
    expected = [create_parser().resolve(message, {"n": 2}) for message in messages]
    answers: list[list[str]] = []

    def run() -> None:
        answers.append(
            [parser.resolve(message, {"n": 2}) for _ in range(40) for message in messages][-20:]
        )

    threads = [threading.Thread(target=run) for _ in range(4)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert answers == [expected] * 4
    assert not _kept_of(parser).admitting.locked()


def _shout(config: ModifierInput) -> str:
    return config.value.upper()


_COPIES = pytest.mark.parametrize(
    "copied",
    [
        lambda parser: pickle.loads(pickle.dumps(parser)),  # noqa: S301 - its own pickle
        copy.deepcopy,
        copy.copy,
    ],
    ids=["pickle", "deepcopy", "copy"],
)


@_COPIES
def test_a_parser_copied_or_pickled_resolves_as_it_does_and_keeps_its_own(
    admitting: None, copied: Callable[[Parser], Parser]
) -> None:
    # What a parser kept is no part of its configuration: a copy, or a parser
    # unpickled, as in a worker process a pool started, keeps a table of its
    # own, from nothing.
    parser = create_parser(custom_modifiers={"shout": _shout}, modifier_defaults={"eq": {}})
    kept = _kept_of(parser)
    kept.early = _kept.KEPT_EVERY
    messages = ["{{a:shout}} {{b; x:X; default:D}}", "{{a}} {{c; default:{{a:shout}}}}"]
    expected = [parser.resolve(message, {"a": "a", "b": "x"}) for message in messages]
    assert list(kept.records) == messages
    twin = copied(parser)
    assert getattr(twin, "_kept") is None  # noqa: B009
    for _ in range(2):
        assert [twin.resolve(message, {"a": "a", "b": "x"}) for message in messages] == expected
    assert _kept_of(twin) is not kept
    assert list(kept.records) == messages


class _Tagged(_resolve._Parser):
    """A subclass with attributes of its own, beside the slots of a parser."""


@_COPIES
def test_a_parser_copied_or_pickled_keeps_the_attributes_a_subclass_gave_it(
    admitting: None, copied: Callable[[Parser], Parser]
) -> None:
    tagged = _Tagged(
        custom_modifiers={"shout": _shout},
        modifier_defaults={},
        on_report=None,
        recognize_wrappers=True,
    )
    tagged.tag = ["a"]  # type: ignore[attr-defined]
    tagged.resolve("{{a:shout}}", {"a": "a"})
    twin = copied(tagged)
    assert type(twin) is _Tagged
    assert twin.tag == ["a"]  # type: ignore[attr-defined]
    assert getattr(twin, "_kept") is None  # noqa: B009
    assert twin.resolve("{{a:shout}}", {"a": "a"}) == "A"
