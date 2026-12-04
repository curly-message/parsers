"""Resolution, driven through ``create_parser(...).resolve``."""

from __future__ import annotations

import collections
import dataclasses
import enum
import gc
import pickle
import subprocess
import sys
import threading
import traceback
import types
import unicodedata
from typing import Any, NamedTuple

import pytest

from curly_message_parser import (
    MAX_NESTING,
    MAX_OUTPUT_LENGTH,
    MAX_READ_LENGTH,
    MAX_REENTRY,
    UNDEFINED,
    Modifier,
    ModifierInput,
    Option,
    Parser,
    ReentryLimitError,
    Report,
    _modifiers,
    _reads,
    _resolve,
    create_parser,
    levels,
)
from curly_message_parser._utils import WHITESPACE


def resolve(message: object, payload: Any = None, **options: Any) -> tuple[str, list[Report]]:
    reports: list[Report] = []
    output = create_parser(on_report=reports.append, **options).resolve(
        message, payload, message_id="id"
    )
    return output, reports


def codes(reports: list[Report]) -> list[str]:
    return [report.code for report in reports]


class Name(enum.StrEnum):
    NAME = "name"
    VALUE = "value"


def test_plain_substitution_and_the_fallback_chain() -> None:
    message = "Hello, {{name; default:Guest;}}!"
    assert resolve(message, {"name": "Ann", "default": "Friend"})[0] == "Hello, Ann!"
    assert resolve(message, {"name": "", "default": "Friend"})[0] == "Hello, !"
    assert resolve(message, {"name": {"default": "You"}, "default": "Friend"})[0] == "Hello, You!"
    assert resolve(message, {"default": "Friend"})[0] == "Hello, Friend!"
    assert resolve(message, {})[0] == "Hello, Guest!"
    assert resolve(message)[0] == "Hello, Guest!"


def test_a_message_with_no_placeholder_is_its_text_unescaped() -> None:
    assert resolve("a\\{{b\\c") == ("a{{b\\c", [])


@pytest.mark.parametrize(
    ("message", "expected"),
    [
        (UNDEFINED, ""),
        (None, "None"),
        (0, "0"),
        (False, "False"),
        ({"a": "{{v}}"}, '{"a":"X"}'),
        (["{{v}}"], '["X"]'),
    ],
)
def test_a_message_that_is_not_text_is_converted_first(message: object, expected: str) -> None:
    assert resolve(message, {"v": "X"})[0] == expected


def test_a_message_no_conversion_describes_is_nothing_to_resolve() -> None:
    class Refuses:
        def __str__(self) -> str:
            raise ValueError("no text")

    assert resolve(Refuses()) == ("", [])


def test_a_message_held_in_a_str_subclass_is_its_text() -> None:
    class Loud(str):
        def __str__(self) -> str:
            return Loud("{{v}}!")

    output, _ = resolve(Loud("ignored"), {"v": "X"})
    assert output == "X!"
    assert type(output) is str


@pytest.mark.parametrize("name", ["__class__", "items", "__dict__", "get", "keys", "__proto__"])
def test_a_name_a_dict_inherits_is_no_entry(name: str) -> None:
    message = f"{{{{{name}; default:absent}}}}"
    assert resolve(message, {}) == ("absent", [])
    assert resolve(message, {name: "own"}) == ("own", [])


def test_a_defaultdict_payload_answers_only_what_it_stores() -> None:
    payload: collections.defaultdict[str, str] = collections.defaultdict(lambda: "made up")
    payload["kept"] = "K"
    assert resolve("{{kept}} {{other; default:D}}", payload)[0] == "K D"
    assert dict(payload) == {"kept": "K"}


def test_a_dict_subclass_is_read_through_its_storage() -> None:
    class Overriding(dict[str, object]):
        def __getitem__(self, key: str) -> object:
            raise AssertionError("an override answered")

        def get(self, key: str, default: object = None) -> object:
            raise AssertionError("an override answered")

    assert resolve("{{a}}", Overriding(a="A")) == ("A", [])


def test_a_mapping_that_is_not_a_dict_holds_no_entries() -> None:
    reads: list[object] = []

    class Counting(dict[str, object]):
        def __getitem__(self, key: str) -> object:
            reads.append(key)
            return "read"

    chained = collections.ChainMap({}, {"role": "admin"})
    assert resolve("{{role; default:guest}}", chained) == ("guest", [])
    proxy = types.MappingProxyType(Counting(role="admin"))
    assert resolve("{{role; default:guest}}", proxy) == ("guest", [])
    assert reads == []


def test_a_str_subclass_key_names_its_entry_by_its_text() -> None:
    assert resolve("{{name}}", {Name.NAME: "by enum"})[0] == "by enum"
    assert resolve("{{name}}", {"name": {Name.VALUE: "wrapped"}})[0] == "wrapped"


def test_a_key_that_is_not_a_str_names_nothing() -> None:
    assert resolve("{{v}}", {"v": {1: "x"}})[0] == '{"1":"x"}'
    assert resolve("{{1; default:D}}", {1: "int key"})[0] == "D"


@pytest.mark.parametrize("key", [1, (1,), None, 1.5])
def test_a_key_that_is_not_a_str_is_an_own_key_no_wrapper_holds(key: object) -> None:
    # Section 4.1: a wrapper is a dict whose every own key is one of the
    # three; a key naming nothing is still a key, so the dict is a value.
    assert resolve("{{v}}", {"v": {"value": "Ann"}})[0] == "Ann"
    near_miss = {"value": "Ann", key: "x"}
    assert resolve("{{v}}", {"v": near_miss}) == resolve(
        "{{v}}", {"v": near_miss}, recognize_wrappers=False
    )
    assert resolve("{{v}}", {"v": {key: "x", "value": "Ann"}})[0] != "Ann"


def test_a_stored_key_that_raises_on_comparison_is_absent_and_reported() -> None:
    class Colliding:
        def __hash__(self) -> int:
            return hash("name")

        def __eq__(self, other: object) -> bool:
            raise ValueError("no comparison")

    payload = {Colliding(): "hidden", "other": "O"}
    output, reports = resolve("{{name; default:D}} {{other}}", payload)
    assert output == "D O"
    assert codes(reports) == ["unserializable-value"]


def test_none_is_a_present_value_and_undefined_is_absent() -> None:
    assert resolve("{{v; default:D}}", {"v": None}) == ("None", [])
    assert resolve("{{v; default:D}}", {"v": UNDEFINED}) == ("D", [])
    assert resolve("{{v; default:D}}", {"v": {"value": UNDEFINED}}) == ("D", [])


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        (True, "True"),
        (1, "1"),
        (1.5, "1.5"),
        ({"a": 1, "b": "x"}, '{"a":1,"b":"x"}'),
        ([1, "a", None, True], '[1,"a",null,true]'),
        ({"t": (1, 2)}, '{"t":[1,2]}'),
        ({2: "a", 1.5: "b", True: "c", None: "d"}, '{"2":"a","1.5":"b","true":"c","null":"d"}'),
        ({"k": collections.OrderedDict(a=1)}, '{"k":{"a":1}}'),
        ({"s": '\u2028\\"'}, '{"s":"\u2028\\\\\\""}'),
        ({"a": UNDEFINED, "b": 1}, '{"b":1}'),
        ({"a": 1, "b": UNDEFINED, "c": 2}, '{"a":1,"c":2}'),
        ({"a": 1, "b": UNDEFINED}, '{"a":1}'),
        ({"a": UNDEFINED}, "{}"),
        ({(1, 2): UNDEFINED, "a": 1}, '{"a":1}'),
        ([UNDEFINED, 1], "[null,1]"),
        ((1, 2), "(1, 2)"),
        ({1}, "{1}"),
    ],
)
def test_a_plain_dict_or_list_serializes_and_anything_else_converts_by_str(
    value: object, expected: str
) -> None:
    assert resolve("{{v}}", {"v": value}) == (expected, [])


class Point(NamedTuple):
    x: int


@dataclasses.dataclass
class Box:
    x: int


def test_records_and_tuples_convert_as_the_host_describes_them() -> None:
    assert resolve("{{a}} {{b}}", {"a": Point(1), "b": Box(2)})[0] == "Point(x=1) Box(x=2)"


@pytest.mark.parametrize(
    "value",
    [
        {"n": float("nan")},
        {"n": float("inf")},
        {"o": object()},
        {(1, 2): "tuple key"},
        pytest.param(10**5000, id="int-past-the-digit-limit"),
    ],
)
def test_a_value_no_conversion_describes_is_absent_and_reported(value: object) -> None:
    output, reports = resolve("{{v; default:D}}", {"v": value})
    assert output == "D"
    assert codes(reports) == ["unserializable-value"]
    assert reports[0].origin == "payload"


def test_a_value_that_holds_itself_is_absent_and_reported() -> None:
    held: dict[str, object] = {}
    held["self"] = held
    assert codes(resolve("{{v; default:D}}", {"v": held})[1]) == ["unserializable-value"]


def test_a_value_nested_past_the_host_stack_still_serializes() -> None:
    nested: list[object] = []
    for _ in range(40000):
        nested = [nested]
    output, reports = resolve("{{v}}", {"v": nested})
    assert output == "[" * 40001 + "]" * 40001
    assert reports == []


def test_a_conversion_that_raises_a_base_exception_is_not_contained() -> None:
    class Interrupting:
        def __str__(self) -> str:
            raise KeyboardInterrupt

    with pytest.raises(KeyboardInterrupt):
        create_parser().resolve("{{v}}", {"v": Interrupting()})


def test_a_value_that_resolves_itself_takes_its_chain_at_the_reentry_bound() -> None:
    message = "A{{v; default:F}}B"
    refused: list[ReentryLimitError] = []

    class Again:
        def __str__(self) -> str:
            try:
                return "<" + parser.resolve(message, {"v": Again()}) + ">"
            except ReentryLimitError as failure:
                refused.append(failure)
                raise

    reports: list[Report] = []
    parser = create_parser(on_report=reports.append)
    # The resolution asked for and those its conversions ask for are in
    # progress together, and the one asked for past the bound is refused in the
    # conversion that asked, whose value is then one no conversion describes.
    held = MAX_REENTRY - 1
    assert parser.resolve(message, {"v": Again()}) == "A<" * held + "AFB" + ">B" * held
    assert (len(refused), codes(reports)) == (1, ["unserializable-value"])


SWEEP = """
import traceback
from curly_message_parser import create_parser

parser = create_parser()

def descend():
    try:
        return descend() + 1
    except RecursionError:
        return 0

def at(n):
    return at(n - 1) if n else parser.resolve("a{{x}}b", {"x": 1})

depth = descend()
for n in range(depth + 2, depth - 40, -1):
    try:
        at(n)
    except RecursionError as failure:
        for frame, line in traceback.walk_tb(failure.__traceback__):
            if frame.f_code is type(parser).resolve.__code__:
                print(n, line)
"""


def test_a_resolution_asked_for_where_the_stack_runs_out_answers_and_never_raises() -> None:
    # A fresh interpreter, deepest first: which call runs out depends on what
    # the process has already run, so the sweep is held to no test order.
    swept = subprocess.run(
        [sys.executable, "-c", SWEEP], capture_output=True, text=True, check=True
    ).stdout
    assert swept == ""


def test_a_selection_the_stack_cannot_finish_is_contained_as_a_called_modifier_is() -> None:
    # The walk selects for the format's `eq` without calling it, and keeps the
    # containment a call had: where the stack runs out as it selects, the
    # placeholder reports `failed-modifier` and takes its chain, as the same
    # placeholder does under `ne`, which the walk calls. Asked at every depth
    # near the limit, each on a parser of its own so none keeps a record,
    # neither selection answers nothing where `ne` answers.
    payload = {"v": "a", "w": "x", "u": "U"}
    messages = [
        "A{{v; a:<{{w; x:{{u}}}}>; default:FB}}Z",
        "A{{v; b:<{{w; x:{{u}}}}>; default:FB}}Z",
        "A{{v:ne; b:<{{w; x:{{u}}}}>; default:FB}}Z",
    ]

    def descend() -> int:
        try:
            return descend() + 1
        except RecursionError:
            return 0

    def at(depth: int, message: str) -> tuple[str, list[str]] | None:
        reports: list[Report] = []
        parser = create_parser(on_report=reports.append)

        def down(n: int) -> str:
            return down(n - 1) if n else parser.resolve(message, payload)

        try:
            answer = down(depth)
        except RecursionError:
            return None
        return answer, [report.code for report in reports]

    depth = descend()
    called: set[tuple[str, tuple[str, ...]] | None] = set()
    for back in range(1, 60):
        answers = [at(depth - back, message) for message in messages]
        *selected, by_ne = answers
        if by_ne is not None and by_ne != ("", []):
            assert ("", []) not in selected, (back, answers)
        called.add(None if by_ne is None else (by_ne[0], tuple(by_ne[1])))
    # The sweep reached the depths where `ne` fails and where it answers whole.
    assert ("AFBZ", ("failed-modifier",)) in called
    assert ("A<U>Z", ()) in called


def test_wrappers_are_recognized_exactly() -> None:
    assert resolve("{{v}}", {"v": {"value": 1, "unit": "kg"}})[0] == '{"value":1,"unit":"kg"}'
    assert resolve("{{v}}", {"v": {}})[0] == "{}"
    assert resolve("{{v}}", {"v": {"value": {"value": 1}}})[0] == '{"value":1}'
    assert resolve("{{v; default:I}}", {"v": {"props": {}}})[0] == "I"
    assert resolve("{{default}}", {"default": {"value": "x"}})[0] == '{"value":"x"}'


def test_a_wrapper_shaped_dict_subclass_is_a_value() -> None:
    # How the host spells one differs between its versions, so the expectation
    # is what this one makes of it.
    wrapped = collections.OrderedDict(value="x")
    assert resolve("{{v}}", {"v": wrapped}) == (str(wrapped), [])
    ordered = collections.OrderedDict(a=1)
    assert resolve("{{v}}", {"v": ordered}) == (str(ordered), [])


@pytest.mark.parametrize("off", [False])
def test_recognition_can_be_turned_off(off: bool) -> None:
    payload = {"v": {"value": "x"}}
    assert resolve("{{v}}", payload, recognize_wrappers=off)[0] == '{"value":"x"}'


@pytest.mark.parametrize("given", [None, 0, "", "no"])
def test_recognition_given_as_anything_but_a_bool_stays_on(given: object) -> None:
    assert resolve("{{v}}", {"v": {"value": "x"}}, recognize_wrappers=given)[0] == "x"


def test_the_default_entry_is_read_once_as_a_value_and_as_its_own_chain() -> None:
    held: dict[str, object] = {}
    held["self"] = held
    output, reports = resolve("{{default; default:I}}", {"default": held})
    assert output == "I"
    assert codes(reports) == ["unserializable-value"]
    # Read twice, 60 000 characters would spend the budget past the limit and
    # the placeholder after it would pay.
    long = "x" * 60000
    output, reports = resolve("{{default:eq; z:Z}}{{w}}", {"default": long, "w": "W"})
    assert output == long + "W"
    assert reports == []


def test_eq_and_ne_compare_lowercased_text() -> None:
    assert resolve("{{v:eq; STRASSE:X; default:D}}", {"v": "stra\xdfe"})[0] == "D"
    assert resolve("{{v:eq; \u212a:K; default:D}}", {"v": "k"})[0] == "K"
    assert resolve("{{v; A:first; a:second}}", {"v": "a"})[0] == "first"
    assert resolve("{{v:ne; a:A; b:B; default:D}}", {"v": "A"})[0] == "B"
    assert resolve("{{v:eq; 1:one; default:D}}", {"v": 1.0})[0] == "D"


_FOLDS = [
    ("stra\xdfe", "STRASSE"),
    ("k", "\u212a"),
    ("\u0130", "i\u0307"),
    ("i", "\u0130"),
    ("\u03c2", "\u03a3"),
    ("\u03c3", "\u03a3"),
    ("\u1e9e", "\xdf"),
    ("\u01c5", "\u01c6"),
]
"""Values and keys that one fold or another equates and another does not."""


@pytest.mark.parametrize(("value", "key"), _FOLDS)
def test_eq_selects_by_the_fold_its_modifier_compares_with(value: str, key: str) -> None:
    # The walk selects for the format's own `eq` without calling it; what it
    # selects is what the modifier answers, under either spelling of `eq`.
    expected = _modifiers.eq(
        ModifierInput(value=value, options=(Option("x", "N"), Option(key, "X")), default="D")
    )
    for message in ("{{v; x:N; %s:X; default:D}}", "{{v:eq; x:N; %s:X; default:D}}"):
        assert resolve(message % key, {"v": value})[0] == expected


def test_a_host_eq_is_handed_every_option_in_order() -> None:
    # Near miss: a host that registers `eq` replaces the format's, and is
    # handed every option, duplicates and unmatched ones included.
    handed: list[list[tuple[str, str]]] = []

    def eq(config: ModifierInput) -> str:
        handed.append([(option.key, option.value) for option in config.options])
        return config.default

    parser = create_parser(custom_modifiers={"eq": eq})
    payload = {"v": "a", "w": "W"}
    message = "{{v; a:A; B:{{w}}; a:C; default:D}}{{v:eq; z:Z; a:A}}"
    assert parser.resolve(message, payload) == "D"
    assert handed == [[("a", "A"), ("B", "W"), ("a", "C")], [("z", "Z"), ("a", "A")]]


def test_the_formats_eq_registered_under_another_name_is_asked_under_that_name() -> None:
    # Near miss: the walk selects for the format's `eq` where a placeholder
    # names `eq`, not wherever its function answers. Registered under another
    # name, it is a host modifier, and the props it is handed are composed
    # under that name: a defaults key whose comparison with it raises is
    # reported at its placeholder alone.
    class Colliding(str):
        __slots__ = ()

        def __hash__(self) -> int:
            return hash("same")

        def __eq__(self, other: object) -> bool:
            raise RuntimeError

    reports: list[Report] = []
    parser = create_parser(
        custom_modifiers={"same": _modifiers.eq},
        modifier_defaults={Colliding("zz"): {}},
        on_report=reports.append,
    )
    message = "{{v:same; a:S}} {{v:eq; a:E}} {{v; a:O}}"
    assert parser.resolve(message, {"v": "a"}) == "S E O"
    assert [(report.code, report.text) for report in reports] == [
        ("unserializable-value", "{{v:same; a:S}}")
    ]


def test_eq_lowercases_by_the_unicode_version_this_host_carries() -> None:
    # U+A7CB lowercases to U+0264 from Unicode 16.0; before it, to itself.
    joined = "\ua7cb".lower() == "\u0264"
    assert joined == (tuple(map(int, unicodedata.unidata_version.split("."))) >= (16, 0))
    output = resolve("{{v:eq; \ua7cb:X; default:D}}", {"v": "\u0264"})[0]
    assert output == ("X" if joined else "D")


def test_lt_and_gt_order_numeric_keys_and_pass_over_the_rest() -> None:
    assert resolve("{{v:lt; 5:A; abc:N; 3:B;}}", {"v": 2})[0] == "B"
    assert resolve("{{v:gt; 1:A; 3:B; default:D}}", {"v": 5})[0] == "B"
    assert resolve("{{v:lt; 2.0:first; 2:second}}", {"v": 1})[0] == "first"
    assert resolve("{{v:gt; 2:first; 2.0:second}}", {"v": 3})[0] == "first"
    assert resolve("{{v:lt; 5:A; default:D}}", {"v": "abc"})[0] == "D"


def test_a_nan_key_is_never_selected_and_freezes_nothing() -> None:
    assert resolve("{{v:lt; 5:A; nan:N; 3:B;}}", {"v": 2})[0] == "B"
    assert resolve("{{v:gt; 1:A; NaN:N; -nan:M; 3:B;}}", {"v": 5})[0] == "B"
    assert resolve("{{v:gte; 1:A; default:D}}", {"v": "nan"})[0] == "D"
    assert resolve("{{v:lt; 5:A; default:D}}", {"v": float("nan")})[0] == "D"


def test_numbers_are_read_by_the_host_conversion_after_the_format_whitespace() -> None:
    assert resolve("{{v:lt; 13:A; default:D}}", {"v": "\ufeff12"})[0] == "A"
    assert resolve("{{v:gt; 999:A; default:D}}", {"v": "1_000"})[0] == "A"
    # Blank text is no number to the host's conversion.
    assert resolve("{{v:lt; 1:A; default:D}}", {"v": " "})[0] == "D"


def test_a_code_point_the_host_skips_outside_the_class_is_part_of_the_number() -> None:
    message = "{{v:gt; 1:X; default:D}}"
    assert resolve(message, {"v": "\x855"})[0] == "D"
    assert resolve(message, {"v": "5\x85"})[0] == "D"
    assert resolve(message, {"v": "\u3000\x855 "})[0] == "D"
    assert resolve("{{v:lt; \x855:A; default:D}}", {"v": "3"})[0] == "D"
    # The near miss: the class around a number, escaped into a key or not, is not part of it.
    assert resolve(message, {"v": "\u30005\ufeff"})[0] == "X"
    assert resolve("{{v:lt; \\\u30005\\\ufeff:A; default:D}}", {"v": "3"})[0] == "A"


def _reads_as_five(text: str) -> bool:
    try:
        return float(text) == 5
    except ValueError:
        return False


def test_no_code_point_float_skips_outside_the_class_is_skipped_around_a_number() -> None:
    # What float skips is the running CPython's, so it is read off it here.
    skipped = [c for c in map(chr, range(sys.maxunicode + 1)) if _reads_as_five(c + "5" + c)]
    assert "\x85" in skipped
    for character in skipped:
        expected = "X" if character in WHITESPACE else "D"
        for value in (character + "5", "5" + character, character + "5" + character):
            assert resolve("{{v:gt; 1:X; default:D}}", {"v": value})[0] == expected, ascii(value)


def test_lte_and_gte_compare_for_equality_first() -> None:
    assert resolve("{{v:lte; abc:X; default:D}}", {"v": "ABC"})[0] == "X"
    assert resolve("{{v:lte; 5:five; 2.0:two; default:D}}", {"v": "2.0"})[0] == "two"
    assert resolve("{{v:gte; 5:five; 2:two; default:D}}", {"v": 3})[0] == "two"
    assert resolve("{{v:lte; 1:one; default:D}}", {"v": 3})[0] == "D"


def test_a_selection_answers_with_its_option_even_when_empty() -> None:
    assert resolve("{{v; a:; default:D}}", {"v": "a"})[0] == ""
    assert resolve("{{v; a; default:D}}", {"v": "a"})[0] == "a"
    assert resolve("{{v; a:A}}", {"v": "RAW"})[0] == ""


def test_a_value_is_data_and_message_text_is_syntax() -> None:
    payload = {"v": "{{w}}\\;", "w": "W"}
    assert resolve("{{v}} \\{{w}}", payload)[0] == "{{w}}\\; {{w}}"
    assert resolve("{{v; a:\\{\\:{{w}}}}", {"v": "a", "w": "W"})[0] == "{:W"


def test_the_whitespace_class_is_the_format_s_and_not_the_host_s() -> None:
    assert resolve("{{ v\x85}}", {"v\x85": "kept"})[0] == "kept"
    assert resolve("{{\u3000v\xa0}}", {"v": "trimmed"})[0] == "trimmed"


def test_message_errors_take_the_chain_and_are_reported_in_order() -> None:
    output, reports = resolve(
        "{{v:zz; default:A}} {{v:eq; default:B}} {{:zz}} {{v:EQ; x:X; default:C}}", {"v": "x"}
    )
    assert output == "A B  C"
    assert codes(reports) == [
        "unknown-modifier",
        "missing-options",
        "unknown-modifier",
        "unknown-modifier",
    ]
    assert [report.origin for report in reports] == ["message"] * 4
    assert resolve("{{:eq}}") == ("", [])


def test_a_placeholder_nested_too_deep_takes_its_chain() -> None:
    message = "{{v; a:" * MAX_NESTING + "{{v; a:deep; default:fallback}}" + "}}" * MAX_NESTING
    output, reports = resolve(message, {"v": "a"})
    assert output == "fallback"
    assert [(r.code, r.limit) for r in reports] == [("nesting-limit", MAX_NESTING)]


def test_only_the_selected_option_is_rendered() -> None:
    output, reports = resolve("{{v; a:A; b:{{w:zz}}}}", {"v": "a"})
    assert (output, reports) == ("A", [])
    assert codes(resolve("{{v; a:A; b:{{w:zz}}}}", {"v": "b"})[1]) == ["unknown-modifier"]


def test_the_output_limit_charges_the_top_level_once() -> None:
    # The nested result reaches the output once, through the one around it,
    # so the budget left is exactly what the second placeholder writes.
    nested, rest = "x" * 50000, "y" * (MAX_OUTPUT_LENGTH - 50000)
    message = f"A{{{{v; a:{{{{w}}}}}}}}{{{{v; a:{rest}}}}}{{{{v; a:z}}}}B"
    output, reports = resolve(message, {"v": "a", "w": nested})
    assert output == f"A{nested}{rest}B"
    assert [(r.code, r.origin, r.limit) for r in reports] == [
        ("output-limit", "limit", MAX_OUTPUT_LENGTH)
    ]


def test_the_read_limit_is_tested_before_a_placeholder_reads() -> None:
    long = "x" * (MAX_READ_LENGTH + 1)
    output, reports = resolve("{{v:eq; y:Y; default:ok}}{{w}}{{w}}", {"v": long, "w": "W"})
    assert output == "ok"
    assert [(r.code, r.limit) for r in reports] == [
        ("read-limit", MAX_READ_LENGTH),
        ("read-limit", MAX_READ_LENGTH),
    ]


def test_a_report_says_what_and_where_and_names_the_message_id() -> None:
    reports: list[Report] = []
    parser = create_parser(on_report=reports.append)
    parser.resolve("a {{v:zz}} b", {}, message_id=["ids", "are", "any", "value"])
    (report,) = reports
    assert report.code == "unknown-modifier"
    assert report.origin == "message"
    assert report.message == "A placeholder named a modifier this parser does not know."
    assert report.text == "{{v:zz}}"
    assert report.message_id == ["ids", "are", "any", "value"]
    assert report.limit is None
    parser.resolve("{{v:zz}}")
    assert reports[1].message_id is None
    parser.resolve("{{v:zz}}", message_id=UNDEFINED)
    assert reports[2].message_id is None


def test_a_report_is_read_only_and_compares_by_its_fields() -> None:
    first = resolve("{{v:zz}}")[1][0]
    second = resolve("{{v:zz}}")[1][0]
    assert first == second
    assert hash(first) == hash(second)
    assert first != resolve("{{w:zz}}")[1][0]
    assert repr(first).startswith("Report(code='unknown-modifier', origin='message'")
    with pytest.raises(AttributeError):
        first.code = "read-limit"
    with pytest.raises(AttributeError):
        del first.text


def test_a_report_text_is_cut_and_escaped() -> None:
    name = '\x0b\x0c\x1c\x85\ud800"\\' + "y" * 200
    report = resolve(f"{{{{{name}:zz}}}}")[1][0]
    assert report.text == ('{{\\u000b\\f\\u001c\\u0085\\ud800\\"\\\\' + "y" * (120 - 9) + "...")


def test_no_report_text_holds_anything_the_host_splits_lines_at() -> None:
    # Every code point a modifier name can hold: a line terminator ends a
    # placeholder, and a reserved character divides one.
    held = (*map(ord, "{}\\:;"), 0x0A, 0x0D, 0x2028, 0x2029)
    every = "".join(chr(code) for code in range(0x3000) if code not in held)
    for start in range(0, len(every), 100):
        report = resolve("{{v" + every[start : start + 100] + ":zz}}")[1]
        assert len(report[0].text.splitlines()) == 1
        report[0].text.encode()


def test_a_report_handler_that_raises_loses_only_its_report() -> None:
    def failing(report: Report) -> None:
        raise RuntimeError("logger down")

    assert create_parser(on_report=failing).resolve("{{v:zz; default:D}}!") == "D!"


@pytest.mark.parametrize("handler", ["not callable", 1])
def test_a_handler_that_cannot_be_called_is_no_handler(handler: object) -> None:
    assert create_parser(on_report=handler).resolve("{{v:zz; default:D}}") == "D"  # type: ignore[arg-type]


def resolve_in(message: str, payload: Any, **options: Any) -> tuple[str, list[Report]]:
    reports: list[Report] = []
    output = create_parser(on_report=reports.append, **options).resolve(
        message, payload, locale="en", message_id="id"
    )
    return output, reports


def test_this_installation_satisfies_the_levels_its_leg_expects(expect_intl: bool) -> None:
    expected = {"core", "extensions", "intl"} if expect_intl else {"core", "extensions"}
    assert levels() == frozenset(expected)


def test_the_intl_modifiers_are_defined_exactly_where_the_supplier_is(
    expect_intl: bool,
) -> None:
    output, reports = resolve_in("{{n:number}}", {"n": "5"})
    if expect_intl:
        assert (output, reports) == ("5", [])
    else:
        assert output == ""
        assert codes(reports) == ["unknown-modifier"]


def test_without_the_supplier_the_intl_names_are_unknown_modifiers(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(_modifiers, "supplier", lambda: False)
    for name in ("number", "currency", "date", "ago", "plural", "ordinal"):
        output, reports = resolve_in("{{n:" + name + "; one: a}}", {"n": "1"})
        assert codes(reports) == ["unknown-modifier"], name
        assert output == "", name
    assert levels() == frozenset({"core", "extensions"})


def test_a_host_modifier_overrides_an_intl_name_either_way(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def number(config: ModifierInput) -> str:
        return "host"

    for present in (True, False):
        monkeypatch.setattr(_modifiers, "supplier", lambda present=present: present)
        output, reports = resolve_in(
            "{{n:number}}", {"n": "1"}, custom_modifiers={"number": number}
        )
        assert (output, reports) == ("host", [])


def test_a_supplier_that_fails_to_import_fails_each_intl_call(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(_modifiers, "supplier", lambda: True)
    monkeypatch.setattr(_modifiers, "_intl", lambda: None)
    monkeypatch.setattr(_modifiers, "_LOADED", [])
    output, reports = resolve_in("{{n:number}} {{n:plural; one: a}}", {"n": "1"})
    assert output == " "
    assert codes(reports) == ["failed-modifier", "failed-modifier"]


def test_importing_the_package_loads_nothing_it_does_not_need() -> None:
    # importlib.metadata as well: it costs more to import than the package,
    # and only the first question about the supplier reads it; and random,
    # which only a parser's first draw for a record reads.
    probe = (
        "import sys, curly_message_parser; "
        "print(sorted({'babel', 'dataclasses', 'importlib.metadata', 'random'}"
        " & set(sys.modules)))"
    )
    loaded = subprocess.run(
        [sys.executable, "-c", probe], capture_output=True, text=True, check=True
    ).stdout
    assert loaded.strip() == "[]"


# Host-defined modifiers (section 11.3).


def props_of(config: ModifierInput) -> str:
    return ",".join(f"{name}={config.props[name]!r}" for name in sorted(config.props))


def with_modifiers(
    message: object, payload: Any = None, modifiers: Any = None, **options: Any
) -> tuple[str, list[Report]]:
    return resolve(message, payload, custom_modifiers=modifiers, **options)


def test_a_host_modifier_is_handed_the_value_the_options_and_the_default() -> None:
    def show(config: ModifierInput) -> str:
        options = ",".join(f"{o.key}={o.value}" for o in config.options)
        return f"{config.value}|{options}|{config.default}"

    message = "{{v:show; a:A{{w}}; b:; a:again; default:D}}"
    assert with_modifiers(message, {"v": "x", "w": "W"}, {"show": show}) == (
        "x|a=AW,b=,a=again|D",
        [],
    )


def test_an_input_built_from_strings_answers_them_and_one_the_walk_hands_renders_once() -> None:
    def show(config: ModifierInput) -> str:
        options = ",".join(f"{o.key}={o.value}" for o in config.options)
        return f"{config.value}|{options}|{config.default}"

    built = ModifierInput(value="x", options=(Option("a", "A"),), default="D")
    assert show(built) == show(built) == "x|a=A|D"

    rendered: list[str] = []

    def count(config: ModifierInput) -> str:
        rendered.append(config.value)
        return "C"

    modifiers = {
        "twice": lambda config: config.default + config.default,
        "skip": lambda config: "S",
        "count": count,
    }
    message = "{{v:twice; default:{{w:count}}}} {{v:skip; default:{{u:count}}}}"
    assert with_modifiers(message, {"v": "x", "w": "y", "u": "z"}, modifiers) == ("CC S", [])
    assert rendered == ["y"]


@pytest.mark.parametrize("given", [lambda: "x", None], ids=["callable", "None"])
def test_an_input_built_from_anything_but_strings_raises_where_it_is_built(given: Any) -> None:
    with pytest.raises(TypeError):
        Option("k", given)
    with pytest.raises(TypeError):
        ModifierInput(value="x", default=given)
    assert Option("k", "").value == ""
    assert ModifierInput(value="x", default="").default == ""


def test_a_host_modifier_answers_with_a_value_converted_like_a_payload_value() -> None:
    answers: dict[str, Modifier] = {
        "number": lambda config: 1,
        "object": lambda config: {"answer": config.value},
        "list": lambda config: [config.value, None],
        "empty": lambda config: "",
    }
    message = "{{v:number}} {{v:object}} {{v:list}} [{{v:empty; default:D}}]"
    assert with_modifiers(message, {"v": "x"}, answers) == (
        '1 {"answer":"x"} ["x",null] []',
        [],
    )


@pytest.mark.parametrize("nothing", [None, UNDEFINED])
def test_a_host_modifier_answering_nothing_takes_the_chain(nothing: object) -> None:
    assert with_modifiers("{{v:none; default:D}}", {"v": "x"}, {"none": lambda c: nothing}) == (
        "D",
        [],
    )


def test_a_host_modifier_answering_what_no_conversion_describes_takes_the_chain() -> None:
    cycle: dict[str, object] = {}
    cycle["self"] = cycle
    modifiers = {"cycle": lambda config: cycle}
    output, reports = with_modifiers("{{v:cycle; default:D}}", {"v": "x"}, modifiers)
    assert (output, codes(reports)) == ("D", ["unserializable-value"])


def test_a_host_modifier_that_raises_is_contained_and_reported() -> None:
    def failing(config: ModifierInput) -> str:
        raise RuntimeError("down")

    output, reports = with_modifiers("{{v:fail; default:D}}!", {"v": "x"}, {"fail": failing})
    assert (output, codes(reports)) == ("D!", ["failed-modifier"])
    assert reports[0].origin == "payload"
    assert reports[0].text == "{{v:fail; default:D}}"


def test_a_default_read_before_a_raise_is_read_once() -> None:
    reads: list[str] = []

    def failing(config: ModifierInput) -> str:
        reads.append(config.default)
        raise RuntimeError("down")

    def counted(config: ModifierInput) -> str:
        reads.append("chain")
        return "C"

    message = "{{v:fail; default:{{w:count}}}}"
    output, reports = with_modifiers(
        message, {"v": "x", "w": "y"}, {"fail": failing, "count": counted}
    )
    assert (output, codes(reports), reads) == ("C", ["failed-modifier"], ["chain", "C"])


def test_an_interrupt_a_host_modifier_raises_is_not_contained() -> None:
    def interrupted(config: ModifierInput) -> str:
        raise KeyboardInterrupt

    with pytest.raises(KeyboardInterrupt):
        with_modifiers("{{v:stop}}", {"v": "x"}, {"stop": interrupted})


def test_a_host_modifier_takes_its_name_from_the_format_s_own() -> None:
    def echo(config: ModifierInput) -> str:
        return f"<{config.value}>"

    modifiers = {"eq": echo, "lt": echo}
    # A placeholder declaring options and naming no modifier asks `eq`, and a
    # selection a host replaced is no selection, so it needs no options.
    message = "{{v:eq; x:X}} {{v; x:X}} {{v:lt}} {{v:gt; 1:G; default:D}}"
    assert with_modifiers(message, {"v": "x"}, modifiers) == ("<x> <x> <x> D", [])


@pytest.mark.parametrize("entry", [3, "eq", None, UNDEFINED])
def test_an_entry_that_cannot_be_called_registers_nothing(entry: object) -> None:
    output, reports = with_modifiers(
        "{{v:eq; x:X; default:D}} {{v:own; default:O}}", {"v": "x"}, {"eq": entry, "own": entry}
    )
    assert (output, codes(reports)) == ("X O", ["unknown-modifier"])


def test_a_registered_modifier_is_called_whatever_it_answers_to_truth() -> None:
    class Untruthful:
        def __call__(self, config: ModifierInput) -> str:
            return "called"

        def __bool__(self) -> bool:
            raise RuntimeError("asked")

        def __len__(self) -> int:
            return 0

    modifiers = {"own": Untruthful(), "eq": Untruthful()}
    assert with_modifiers("{{v:own}} {{v; x:X}}", {"v": "x"}, modifiers) == ("called called", [])


def test_a_registry_holds_only_its_own_string_keyed_entries() -> None:
    class Counting(dict[Any, Any]):
        reads = 0

        def __getitem__(self, key: object) -> Any:
            Counting.reads += 1
            return super().__getitem__(key)

        def get(self, key: object, default: Any = None) -> Any:
            Counting.reads += 1
            return super().get(key, default)

    def upper(config: ModifierInput) -> str:
        return config.value.upper()

    registry = Counting({Name.NAME: upper, 1: upper, "__proto__": upper})
    message = "{{v:name}} {{v:__proto__}} {{v:1; default:D}}"
    output, reports = with_modifiers(message, {"v": "x"}, registry)
    assert (output, codes(reports), Counting.reads) == ("X X D", ["unknown-modifier"], 0)
    for other in (types.MappingProxyType({"name": upper}), collections.ChainMap({"name": upper})):
        output, reports = with_modifiers("{{v:name; default:D}}", {"v": "x"}, other)
        assert (output, codes(reports)) == ("D", ["unknown-modifier"])


@pytest.mark.parametrize("name", ["__class__", "__init__", "get", "items", "keys", "__getitem__"])
def test_a_class_member_is_no_registered_modifier(name: str) -> None:
    output, reports = with_modifiers(f"{{{{v:{name}; default:D}}}}", {"v": "x"}, {})
    assert (output, codes(reports)) == ("D", ["unknown-modifier"])


def test_the_registry_and_the_defaults_are_read_once_when_the_parser_is_created() -> None:
    registry: dict[str, Modifier] = {"show": props_of}
    defaults: dict[str, dict[str, Any]] = {"show": {"k": 1, "j": 2}}
    parser = create_parser(custom_modifiers=registry, modifier_defaults=defaults)
    message = "{{v:show; default:D}} {{v:also; default:D}}"
    assert parser.resolve(message, {"v": "x"}) == "j=2,k=1 D"
    # An entry registered, replaced or deleted afterwards, in either table or
    # under an entry of the defaults, reaches no resolution.
    registry["also"] = props_of
    defaults["also"] = {"a": 1}
    defaults["show"]["k"] = 3
    del defaults["show"]["j"]
    assert parser.resolve(message, {"v": "x"}) == "j=2,k=1 D"
    defaults["show"] = {"k": 4}
    del registry["show"]
    assert parser.resolve(message, {"v": "x"}) == "j=2,k=1 D"
    # Near miss: a parser created now reads what the tables hold now.
    fresh = create_parser(custom_modifiers=registry, modifier_defaults=defaults)
    assert fresh.resolve(message, {"v": "x"}) == "D a=1"


class _Compared(str):
    """A key whose hash collides with ``name``, and that counts and refuses every comparison."""

    __slots__ = ("name",)
    name: str
    compared = 0

    def __new__(cls, text: str, name: str) -> _Compared:
        key = super().__new__(cls, text)
        key.name = name
        return key

    def __hash__(self) -> int:
        return hash(self.name)

    def __eq__(self, other: object) -> bool:
        # Raising ends the lookup, which probing could otherwise compare
        # with this key more than once.
        _Compared.compared += 1
        raise RuntimeError("compared")


@pytest.mark.parametrize(("name", "reads"), [("host", 1), ("eq", 1), ("number", 2), ("else", 0)])
def test_a_lookup_into_the_defaults_runs_when_the_parser_is_created_and_never_after(
    name: str, reads: int
) -> None:
    # A lookup runs host code only where a stored key collides with the name
    # looked up: under each name a modifier answers to, once, and under
    # `number` once more for the digits the format's `plural` reads; a name
    # nothing answers to is never looked up.
    class Overriding(dict[Any, Any]):
        def __getitem__(self, key: object) -> Any:
            raise AssertionError("read through an override")

    defaults = Overriding({_Compared("other", name): {"a": 9}, "show": {"a": 1}})
    _Compared.compared = 0
    parser = create_parser(
        custom_modifiers={"show": props_of, "host": props_of}, modifier_defaults=defaults
    )
    assert _Compared.compared == reads
    message = "{{v:show}} {{v; x:y; default:D}} {{v:else; default:E}}"
    for _ in range(3):
        assert parser.resolve(message, {"v": "z"}) == "a=1 D E"
    assert _Compared.compared == reads


@pytest.mark.parametrize("filler", [0, 40])
def test_defaults_read_the_same_whether_their_storage_is_walked_or_looked_up(
    filler: int,
) -> None:
    # A table narrower than the names a modifier answers to is walked, a
    # wider one looked up by name: either way only `dict`'s storage answers,
    # never a method of the subclass, and only under a name a modifier
    # answers to. The registry, a table of plain names each holding a
    # callable, is copied from its storage as well.
    class Overriding(dict[Any, Any]):
        def __getitem__(self, key: object) -> Any:
            raise AssertionError("read through an override")

        def __iter__(self) -> Any:
            raise AssertionError("read through an override")

        def __len__(self) -> int:
            raise AssertionError("read through an override")

        def __contains__(self, key: object) -> bool:
            raise AssertionError("read through an override")

        def get(self, *args: object) -> Any:
            raise AssertionError("read through an override")

        def items(self) -> Any:
            raise AssertionError("read through an override")

    defaults = Overriding({f"filler{index}": {"a": 0} for index in range(filler)})
    dict.update(defaults, {"show": {"a": 1, "u": UNDEFINED}, "else": {"a": 2}, 3: {"a": 3}})
    registry = Overriding({"show": props_of})
    parser = create_parser(custom_modifiers=registry, modifier_defaults=defaults)
    message = "{{v:show}} {{v:else; default:E}}"
    assert parser.resolve(message, {"v": "z"}) == "a=1 E"


class _Unhashable(type):
    """A metaclass whose classes cannot be hashed, as defining ``__eq__`` makes them."""

    def __eq__(cls, other: object) -> bool:
        return cls is other

    __hash__ = None  # type: ignore[assignment]


class _OfUnhashableType(metaclass=_Unhashable):
    def __str__(self) -> str:
        return "v"


def test_a_default_of_an_unhashable_type_composes_as_any_other() -> None:
    # A value's type is compared by identity, never hashed, so neither the
    # composition kept for the format's modifiers nor the walk of the table
    # meets the metaclass.
    reports: list[Report] = []
    parser = create_parser(
        modifier_defaults={"eq": {"note": _OfUnhashableType()}}, on_report=reports.append
    )
    for _ in range(2):
        assert parser.resolve("{{x; a:A; default:D}}", {"x": "a"}) == "A"
    assert reports == []


def test_a_default_under_a_key_of_an_unhashable_type_is_never_read() -> None:
    reports: list[Report] = []
    defaults: dict[Any, Any] = {_OfUnhashableType(): {"a": 0}, "show": {"a": 1}}
    parser = create_parser(
        custom_modifiers={"show": props_of}, modifier_defaults=defaults, on_report=reports.append
    )
    assert parser.resolve("{{v:show}}", {"v": "x"}) == "a=1"
    assert reports == []


def test_a_default_that_refused_is_reported_by_each_placeholder_that_reads_its_name() -> None:
    class Refusing(str):
        __slots__ = ()

        def __hash__(self) -> int:
            return hash("show")

        def __eq__(self, other: object) -> bool:
            raise RuntimeError("compared")

    reports: list[Report] = []
    parser = create_parser(
        custom_modifiers={"show": props_of, "also": props_of},
        modifier_defaults={Refusing("other"): {"b": 2}, "also": {"a": 1}},
        on_report=reports.append,
    )
    # Nothing is reported where the parser read it.
    assert reports == []
    message = "{{v:show}}|{{v:also}}|{{v:show}}|{{w}}"
    for message_id in ("first", "second"):
        reports.clear()
        assert parser.resolve(message, {"v": "x", "w": "W"}, message_id=message_id) == "|a=1||W"
        assert [(report.code, report.text, report.message_id) for report in reports] == [
            ("unserializable-value", "{{v:show}}", message_id),
            ("unserializable-value", "{{v:show}}", message_id),
        ]
    # A call's own props laid over it are read, and the refusal is still the
    # placeholder's one report.
    reports.clear()
    assert parser.resolve("{{v:show}}", {"v": "x"}, props={"show": {"c": 3}}) == "c=3"
    assert codes(reports) == ["unserializable-value"]


def test_a_host_modifier_is_handed_props_of_its_own_resolution() -> None:
    # Whatever a host modifier does with the mapping it was handed, even
    # writing beneath it, reaches neither the parser's defaults nor the next
    # resolution.
    handed: list[object] = []

    def scribble(config: ModifierInput) -> str:
        handed.append(config.props)
        shown = props_of(config)
        for beneath in gc.get_referents(config.props):
            if type(beneath) is dict:
                beneath["a"] = "written"
        return shown

    parser = create_parser(
        custom_modifiers={"scribble": scribble}, modifier_defaults={"scribble": {"a": 1}}
    )
    assert parser.resolve("{{v:scribble}}", {"v": "x"}) == "a=1"
    assert parser.resolve("{{v:scribble}}", {"v": "x"}) == "a=1"
    assert handed[0] is not handed[1]


def test_a_parser_pickled_by_1_x_reads_its_tables_as_it_is_unpickled() -> None:
    # 1.x pickled the host's tables themselves, under their own names.
    defaults = {"show": {"k": 1}}
    state = (
        None,
        {
            "_custom_modifiers": {"show": props_of, "no": 1},
            "_modifier_defaults": defaults,
            "_on_report": None,
            "_recognize": False,
        },
    )
    parser = _resolve._Parser.__new__(_resolve._Parser)
    parser.__setstate__(state)
    defaults["show"]["k"] = 2
    assert parser.resolve("{{v:show}} {{v:no; default:D}}", {"v": "x"}) == "k=1 D"
    assert parser.resolve("{{v}}", {"v": {"value": "x"}}) == """{"value":"x"}"""


# A parser 1.0.0 pickled, at protocol 4: a registry of `operator.attrgetter("value")`
# under `show`, defaults under `show` and `eq`, and `recognize_wrappers=False`.
_PICKLED_BY_1_0_0 = (
    b"\x80\x04\x95\xca\x00\x00\x00\x00\x00\x00\x00\x8c\x1dcurly_message_parser._resolve"
    b"\x94\x8c\x07_Parser\x94\x93\x94)\x81\x94N}\x94(\x8c\x11_custom_modifiers\x94}"
    b"\x94\x8c\x04show\x94\x8c\x08operator\x94\x8c\nattrgetter\x94\x93\x94\x8c\x05value"
    b"\x94\x85\x94R\x94s\x8c\x12_modifier_defaults\x94}\x94(h\x07}\x94\x8c\x01k\x94K\x01s"
    b"\x8c\x02eq\x94}\x94\x8c\x01x\x94K\x01su\x8c\n_on_report\x94N\x8c\n_recognize\x94\x89u"
    b"\x86\x94b."
)


def test_a_parser_pickled_by_1_0_0_resolves_as_it_did() -> None:
    parser = pickle.loads(_PICKLED_BY_1_0_0)  # noqa: S301 - the package's own pickle
    message = "{{v:show}} {{v; z:Z; default:D}} {{w}}"
    assert parser.resolve(message, {"v": "z", "w": {"value": "x"}}) == """z Z {"value":"x"}"""


def test_a_parser_s_pickle_holds_its_defaults_as_plain_tables() -> None:
    # The pickle names the parser's class and nothing else private to it, so
    # a later version reads it whatever its own classes are.
    parser = create_parser(
        custom_modifiers={"show": props_of},
        modifier_defaults={"show": {"a": 1, "u": UNDEFINED}, "else": {"a": 2}},
    )
    pickled = pickle.dumps(parser)
    assert b"_Defaults" not in pickled
    twin = pickle.loads(pickled)  # noqa: S301 - its own pickle
    message = "{{v:show}} {{v:else; default:E}}"
    assert twin.resolve(message, {"v": "z"}) == parser.resolve(message, {"v": "z"}) == "a=1 E"
    assert pickle.loads(pickle.dumps(create_parser())).resolve("{{v}}", {"v": "x"}) == "x"  # noqa: S301


def test_what_host_code_registers_while_the_walk_runs_reaches_no_resolution() -> None:
    registry: dict[str, Modifier] = {}

    class Registering:
        def __str__(self) -> str:
            registry["up"] = lambda config: config.value.upper()
            return "x"

    reports: list[Report] = []
    parser = create_parser(custom_modifiers=registry, on_report=reports.append)
    message = "{{a}} {{b:up; default:D}}"
    assert parser.resolve(message, {"a": Registering(), "b": "y"}) == "x D"
    assert parser.resolve(message, {"a": "x", "b": "y"}) == "x D"
    assert codes(reports) == ["unknown-modifier", "unknown-modifier"]
    # Near miss: a parser created after it registered reads it.
    assert with_modifiers(message, {"a": "x", "b": "y"}, registry) == ("x Y", [])


def test_props_compose_per_property_under_the_modifier_s_own_name() -> None:
    def show(config: ModifierInput) -> str:
        return f"{config.value}|{props_of(config)}"

    defaults: dict[str, dict[str, Any]] = {
        "show": {"a": "default", "b": "default", "c": "default"},
        "other": {"z": 1},
    }
    props: dict[str, dict[str, Any]] = {"show": {"b": "call", "c": "call"}, "other": {"y": 1}}
    payload = {"v": {"value": "x", "props": {"show": {"c": "wrapper"}, "other": {"x": 1}}}}
    parser = create_parser(custom_modifiers={"show": show}, modifier_defaults=defaults)
    assert parser.resolve("{{v:show}}", payload, props=props) == (
        "x|a='default',b='call',c='wrapper'"
    )
    # An entry read as a value configures nothing.
    off = create_parser(
        custom_modifiers={"show": show}, modifier_defaults=defaults, recognize_wrappers=False
    )
    assert off.resolve("{{v:show}}", {"v": {"value": "x"}}, props=props) == (
        """{"value":"x"}|a='default',b='call',c='call'"""
    )


def test_a_property_holding_undefined_names_nothing_and_none_is_named() -> None:
    parser = create_parser(
        custom_modifiers={"show": props_of}, modifier_defaults={"show": {"a": 1, "b": 1}}
    )
    props = {"show": {"a": UNDEFINED, "b": None, "c": UNDEFINED}}
    assert parser.resolve("{{v:show}}", {"v": "x"}, props=props) == "a=1,b=None"


@pytest.mark.parametrize(
    "layer", ["text", 1, None, UNDEFINED, ["a"], types.MappingProxyType({"a": 1})]
)
def test_an_entry_that_is_no_layer_configures_nothing(layer: object) -> None:
    parser = create_parser(
        custom_modifiers={"show": props_of}, modifier_defaults={"show": {"a": 1}}
    )
    payload = {"v": {"value": "x", "props": {"show": layer}}}
    assert parser.resolve("{{v:show}}", payload, props={"show": layer}) == "a=1"  # type: ignore[dict-item]
    assert parser.resolve("{{v:show}}", payload, props=layer) == "a=1"  # type: ignore[arg-type]


def test_props_layers_read_their_own_string_keyed_entries() -> None:
    class Overriding(dict[Any, Any]):
        def __getitem__(self, key: object) -> Any:
            raise AssertionError("read through an override")

        def items(self) -> Any:
            raise AssertionError("read through an override")

    parser = create_parser(custom_modifiers={"show": props_of})
    props = Overriding({Name.NAME: "ignored", "show": Overriding({Name.VALUE: 1, 2: 2})})
    assert parser.resolve("{{v:show}}", {"v": "x"}, props=props) == "value=1"


def test_a_layer_lookup_that_raises_is_reported_and_names_nothing() -> None:
    class Colliding(str):
        __slots__ = ()

        def __hash__(self) -> int:
            return hash("show")

        def __eq__(self, other: object) -> bool:
            raise RuntimeError("compared")

    parser_reports: list[Report] = []
    parser = create_parser(
        custom_modifiers={"show": props_of},
        modifier_defaults={"show": {"a": 1}},
        on_report=parser_reports.append,
    )
    props: Any = {Colliding("other"): {"b": 2}}
    assert parser.resolve("{{v:show}}|{{w}}", {"v": "x", "w": "W"}, props=props) == "a=1|W"
    assert codes(parser_reports) == ["unserializable-value"]
    # Each placeholder that reads the layer reports it, though the lookup is
    # made once for them all.
    parser_reports.clear()
    assert parser.resolve("{{v:show}}|{{v:show}}", {"v": "x"}, props=props) == "a=1|a=1"
    assert [(report.code, report.text) for report in parser_reports] == [
        ("unserializable-value", "{{v:show}}"),
        ("unserializable-value", "{{v:show}}"),
    ]


def test_layers_that_each_refuse_a_lookup_are_one_input_reported_once() -> None:
    # Section 11.2: the props are one input, however many layers compose them,
    # so a placeholder whose call's props and wrapper's props both refuse the
    # lookup reports once; near miss, another placeholder reports its own.
    class Colliding(str):
        __slots__ = ()

        def __hash__(self) -> int:
            return hash("show")

        def __eq__(self, other: object) -> bool:
            raise RuntimeError("compared")

    reports: list[Report] = []
    parser = create_parser(custom_modifiers={"show": props_of}, on_report=reports.append)
    props: Any = {Colliding("other"): {"a": 1}}
    payload: Any = {"v": {"value": "x", "props": {Colliding("else"): {"b": 2}}}, "w": "x"}
    assert parser.resolve("{{v:show}}|{{w:show}}", payload, props=props) == "|"
    assert [(report.code, report.text) for report in reports] == [
        ("unserializable-value", "{{v:show}}"),
        ("unserializable-value", "{{w:show}}"),
    ]


@pytest.mark.parametrize(
    "write",
    [
        lambda props: props.__setitem__("a", "written"),
        lambda props: props.update(new=1),
        lambda props: props.pop("a"),
        lambda props: props.clear(),
        lambda props: props.maps[0].update(a="written"),
    ],
)
def test_a_modifier_that_writes_to_its_props_fails_and_writes_nothing(
    write: Any,
) -> None:
    # One read-only mapping answers every placeholder that names the modifier
    # over the same layers, under a wrapper's props as beside them, so a write
    # is refused as host code that raises is (section 11.3).
    seen: list[Any] = []

    def scribble(config: ModifierInput) -> str:
        seen.append(config.props)
        if len(seen) % 3 == 1:
            write(config.props)
        return props_of(config)

    props = {"scribble": {"a": 1}}
    payload = {"v": "x", "w": {"value": "x", "props": {"scribble": {"b": 2}}}}
    reports: list[Report] = []
    parser = create_parser(custom_modifiers={"scribble": scribble}, on_report=reports.append)
    message = "{{v:scribble; default:D}} {{v:scribble}} {{v:scribble}}"
    assert parser.resolve(message, payload, props=props) == "D a=1 a=1"
    assert parser.resolve(message.replace("v:", "w:"), payload, props=props) == "D a=1,b=2 a=1,b=2"
    assert codes(reports) == ["failed-modifier"] * 2
    assert props == {"scribble": {"a": 1}}
    assert payload["w"] == {"value": "x", "props": {"scribble": {"b": 2}}}
    assert seen[0] is seen[1] is seen[2]
    assert seen[3] is seen[4] is seen[5]
    assert not isinstance(seen[0], dict)


def test_a_modifier_that_only_reads_its_props_reads_a_mapping() -> None:
    # Near miss: every read a mapping answers is answered, a copy is the
    # modifier's own to write, and the format's own modifiers read the same.
    def reading(config: ModifierInput) -> str:
        props = config.props
        own = dict(props)
        own["mine"] = 1
        listed = ",".join(f"{key}={props[key]}" for key in props)
        return f"{len(props)}:{listed}:{'b' in props}:{props.get('z', 'none')}:{len(own)}"

    payload = {"w": {"value": "x", "props": {"reading": {"b": 2, "a": 3}}}}
    parser = create_parser(custom_modifiers={"reading": reading})
    assert parser.resolve("{{w:reading}}", payload, props={"reading": {"a": 1}}) == (
        "2:a=3,b=2:True:none:3"
    )


_LOCALE = object()


@pytest.mark.parametrize(
    ("locale", "expected"),
    [(None, None), (UNDEFINED, None), ("", ""), ("cs-CZ", "cs-CZ"), (_LOCALE, _LOCALE)],
)
def test_a_host_modifier_is_handed_the_locale_as_the_caller_passed_it(
    locale: object, expected: object
) -> None:
    seen: list[object] = []

    def record(config: ModifierInput) -> str:
        seen.append(config.locale)
        return "ok"

    parser = create_parser(custom_modifiers={"record": record})
    assert parser.resolve("{{v:record}}", {"v": "x"}, locale=locale) == "ok"
    assert seen == [expected]


def test_what_a_modifier_keeps_answers_nothing_after_the_resolution() -> None:
    kept: list[ModifierInput] = []

    def keep(config: ModifierInput) -> str:
        kept.append(config)
        return "now"

    reports: list[Report] = []
    parser = create_parser(custom_modifiers={"keep": keep}, on_report=reports.append)
    assert parser.resolve("{{v:keep; a:{{w:zz}}; default:{{w:zz}}}}", {"v": "x"}) == "now"
    assert (kept[0].options[0].value, kept[0].default, reports) == ("", "", [])

    converted: list[None] = []

    class Fallback:
        def __str__(self) -> str:
            converted.append(None)
            return "F"

    assert parser.resolve("{{v:keep}}", {"v": "x", "default": Fallback()}) == "now"
    assert (kept[1].default, converted, reports) == ("", [], [])


def test_what_a_modifier_read_and_keeps_answers_the_same_after_the_resolution() -> None:
    kept: list[ModifierInput] = []

    def keep(config: ModifierInput) -> str:
        kept.append(config)
        return config.default + "|" + config.options[0].value

    reports: list[Report] = []
    parser = create_parser(custom_modifiers={"keep": keep}, on_report=reports.append)
    message = "{{v:keep; a:{{w:zz; default:A}}; default:{{w:zz; default:D}}}}"
    assert parser.resolve(message, {"v": "x"}) == "D|A"
    assert len(reports) == 2
    assert (kept[0].options[0].value, kept[0].default, len(reports)) == ("A", "D", 2)


def test_a_resolution_begun_by_a_modifier_owns_its_budgets_and_its_id() -> None:
    reports: list[Report] = []

    def nested(config: ModifierInput) -> str:
        return parser.resolve("{{w:zz; default:in}}", {"w": "y"}, message_id="inner")

    parser = create_parser(custom_modifiers={"nested": nested}, on_report=reports.append)
    output = parser.resolve("{{v:nested}}|{{w:zz; default:out}}", {"v": "x"}, message_id="outer")
    assert output == "in|out"
    assert [(r.code, r.message_id) for r in reports] == [
        ("unknown-modifier", "inner"),
        ("unknown-modifier", "outer"),
    ]


def kept_options(
    message: str, **modifiers: Modifier
) -> tuple[str, list[tuple[str, str]], list[Option]]:
    """Resolve over ``k``, which keeps its first option, and ``m``, which reads the last kept."""
    kept: list[Option] = []

    def keep(config: ModifierInput) -> str:
        kept.append(config.options[0])
        return "k"

    def pop(config: ModifierInput) -> str:
        return kept.pop().value if kept else "e"

    reports: list[Report] = []
    parser = create_parser(
        custom_modifiers={"k": keep, "m": pop, **modifiers}, on_report=reports.append
    )
    output = parser.resolve(message, {"x": 1})
    return output, [(report.code, report.text) for report in reports], kept


def test_a_chain_of_kept_options_resolves_up_to_the_reentry_bound() -> None:
    # Each read of a kept option renders at the depth of the placeholder that
    # wrote it, so the nesting limit never meets the chain: each counts as a
    # resolution in progress beside the one that was asked for.
    n = MAX_REENTRY - 1
    output, reports, kept = kept_options("{{x:k; o:{{x:m}}}}" * n + "{{x:m}}")
    assert (output, reports, kept) == ("k" * n + "e", [], [])


@pytest.mark.parametrize("n", [MAX_REENTRY, 20000])
def test_a_kept_option_read_past_the_reentry_bound_is_refused_and_fails_nothing(
    n: int,
) -> None:
    output, reports, kept = kept_options("{{x:k; o:{{x:m}}}}" * n + "{{x:m}}")
    assert (output, reports) == ("k" * n, [])
    # The read past the bound rendered nothing, so nothing below it was read.
    assert len(kept) == n - MAX_REENTRY
    # The modifier that made it goes on with the empty string, and what it
    # answers is taken: its fallback chain is never reached (section 13).
    output, reports, _ = kept_options("{{x:k; o:{{x:m; default:D}}}}" * n + "{{x:m}}")
    assert (output, reports) == ("k" * n, [])


def test_a_kept_default_read_past_the_reentry_bound_is_refused_and_fails_nothing() -> None:
    kept: list[ModifierInput] = []

    def keep(config: ModifierInput) -> str:
        kept.append(config)
        return "k"

    def pop(config: ModifierInput) -> str:
        return kept.pop().default if kept else "e"

    def chain(n: int) -> tuple[str, list[str]]:
        reports: list[Report] = []
        parser = create_parser(custom_modifiers={"k": keep, "m": pop}, on_report=reports.append)
        output = parser.resolve("{{x:k; default:{{x:m}}}}" * n + "{{x:m}}", {"x": 1})
        kept.clear()
        return output, codes(reports)

    assert chain(MAX_REENTRY - 1) == ("k" * (MAX_REENTRY - 1) + "e", [])
    assert chain(MAX_REENTRY) == ("k" * MAX_REENTRY, [])


def test_kept_options_read_one_after_another_hold_no_place_between_them() -> None:
    # The bound is on how many are in progress at once, not on how many are
    # read: each read gives its place back as it answers.
    n = 4 * MAX_REENTRY
    kept: list[Option] = []

    def keep(config: ModifierInput) -> str:
        kept.append(config.options[0])
        return "k"

    def every(config: ModifierInput) -> str:
        return "".join(option.value for option in kept)

    reports: list[Report] = []
    parser = create_parser(custom_modifiers={"k": keep, "all": every}, on_report=reports.append)
    output = parser.resolve("{{x:k; o:<{{x}}>}}" * n + "{{x:all}}{{x:all}}", {"x": 1})
    assert (output, reports) == ("k" * n + "<1>" * n * 2, [])


def test_a_modifier_reading_its_own_options_holds_no_place_at_any_depth() -> None:
    # A modifier reading what it was handed is the walk, one level deeper,
    # which the nesting limit bounds and the reentry bound does not count:
    # options read to the deepest level under a chain that stands exactly at
    # the bound resolve.
    def own(config: ModifierInput) -> str:
        return config.options[0].value or config.default

    def nested(levels: int) -> str:
        return "{{x:own; a:" * levels + "v" + "; default:D}}" * levels

    # A kept option is written at the second level.
    deepest = "{{x:k; o:" + nested(MAX_NESTING - 1) + "}}"
    chain = "{{x:k; o:{{x:m}}}}" * (MAX_REENTRY - 2) + "{{x:m}}"
    output, reports, _ = kept_options(deepest + chain, own=own)
    assert (output, reports) == ("k" * (MAX_REENTRY - 1) + "v", [])
    # Near miss: one level deeper is the nesting limit's to refuse, as ever.
    too_deep = "{{x:k; o:" + nested(MAX_NESTING) + "}}"
    output, reports, _ = kept_options(too_deep + chain, own=own)
    assert output == "k" * (MAX_REENTRY - 1) + "D"
    assert [code for code, _ in reports] == ["nesting-limit"]
    # And with nothing kept, nesting alone is as deep as it ever was.
    output, reports, _ = kept_options(nested(MAX_NESTING), own=own)
    assert (output, reports) == ("v", [])


def test_a_read_refused_at_the_reentry_bound_leaves_the_next_read_to_render() -> None:
    read: list[tuple[Option, str]] = []
    kept: list[Option] = []

    def keep(config: ModifierInput) -> str:
        kept.append(config.options[0])
        return "k"

    def pop(config: ModifierInput) -> str:
        if not kept:
            return "e"
        option = kept.pop()
        read.append((option, option.value))
        return read[-1][1]

    def again(config: ModifierInput) -> str:
        return read[0][0].value

    reports: list[Report] = []
    parser = create_parser(
        custom_modifiers={"k": keep, "m": pop, "again": again}, on_report=reports.append
    )
    n = MAX_REENTRY
    message = "{{x:k; o:[{{x:m}}]}}" * n + "{{x:m}}|{{x:again}}"
    # The deepest read was refused and answered the empty string; read again
    # where there is room, the same option renders, and what it renders finds
    # nothing kept.
    assert parser.resolve(message, {"x": 1}) == "k" * n + "[" * (n - 1) + "]" * (n - 1) + "|[e]"
    assert read[0][1] == ""
    assert codes(reports) == []


def test_a_read_refused_where_no_modifier_is_asked_fails_nothing_further() -> None:
    kept: list[Option] = []
    read: list[str] = []

    def keep(config: ModifierInput) -> str:
        kept.append(config.options[0])
        return "k"

    class Reader:
        def __str__(self) -> str:
            if not kept:
                return "e"
            read.append(kept.pop().value)
            return f"[{read[-1]}]"

    reports: list[Report] = []
    parser = create_parser(custom_modifiers={"k": keep}, on_report=reports.append)
    n = MAX_REENTRY
    output = parser.resolve("{{x:k; o:{{v}}}}" * n + "{{v}}", {"x": 1, "v": Reader()})
    # The read made by the deepest conversion was refused, and no modifier was
    # being asked, so the conversion answers over the empty string.
    assert output == "k" * n + "[" * n + "]" * n
    assert read[0] == ""
    assert reports == []


def test_a_kept_option_that_reads_itself_is_refused_and_fails_nothing() -> None:
    kept: list[ModifierInput] = []

    def keep(config: ModifierInput) -> str:
        kept.append(config)
        return "k"

    asked: list[None] = []

    def reread(config: ModifierInput) -> str:
        asked.append(None)
        return kept[-1].options[0].value if kept else config.default

    reports: list[Report] = []
    parser = create_parser(custom_modifiers={"k": keep, "r": reread}, on_report=reports.append)
    output = parser.resolve("{{x:k; o:{{x:r; default:D}}}}{{x:r}}", {"x": 1})
    # The read of what is already rendering is refused at once, whatever room
    # the reentry bound has: the modifier inside it answers over the empty
    # string and fails nothing, and the option is rendered once, by the read
    # that began it.
    assert (output, reports) == ("k", [])
    assert len(asked) == 2


def test_a_default_read_while_it_renders_is_refused_at_once() -> None:
    kept: list[ModifierInput] = []
    asked: list[str] = []

    def keep(config: ModifierInput) -> str:
        kept.append(config)
        return config.default

    def reread(config: ModifierInput) -> str:
        asked.append(config.value)
        return "<" + kept[0].default + ">"

    reports: list[Report] = []
    parser = create_parser(custom_modifiers={"k": keep, "r": reread}, on_report=reports.append)
    output = parser.resolve("{{x:k; default:[{{x:r; default:D}}]}}|{{x:r}}", {"x": 1})
    # Inside the default it reads, `r` is refused and answers over the empty
    # string; once the default has rendered, a read of it answers what that
    # render gave.
    assert (output, reports) == ("[<>]|<[<>]>", [])
    assert asked == ["1", "1"]


def test_a_refused_read_of_what_is_rendering_leaves_that_render_its_answer() -> None:
    # Near misses: the refusal answers the modifier that made the read the
    # empty string and fails nothing, a modifier that reads its own option
    # twice is answered the second time by the first, and another placeholder
    # that wrote the same text renders its own.
    kept: list[Option] = []
    rendered: list[str] = []

    def keep(config: ModifierInput) -> str:
        kept.append(config.options[0])
        first = config.options[0].value
        return first + config.options[0].value

    def count(config: ModifierInput) -> str:
        rendered.append(config.value)
        return "c"

    def inside(config: ModifierInput) -> str:
        return "(" + kept[-1].value + ")"

    reports: list[Report] = []
    parser = create_parser(
        custom_modifiers={"k": keep, "c": count, "in": inside}, on_report=reports.append
    )
    message = "{{x:k; o:{{x:c}}{{x:in; default:r}}}}|{{x:k; o:{{x:c}}{{x:in; default:r}}}}"
    assert parser.resolve(message, {"x": 1}) == "c()c()|c()c()"
    assert rendered == ["1", "1"]
    assert codes(reports) == []


def test_a_read_of_what_another_thread_is_rendering_waits_for_it(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # The render can finish while the read waits, so the read waits and
    # answers what it gave: the option is rendered once, and nothing fails.
    kept: list[Option] = []
    rendered: list[None] = []
    answers: list[str] = []
    waiting = threading.Event()
    wait = _reads._wait

    def spy(holder: Any, now: Any) -> None:
        waiting.set()
        wait(holder, now)

    monkeypatch.setattr(_reads, "_wait", spy)

    def keep(config: ModifierInput) -> str:
        kept.append(config.options[0])
        return "k"

    def slow(config: ModifierInput) -> str:
        rendered.append(None)
        thread = threading.Thread(target=lambda: answers.append(kept[0].value))
        thread.start()
        waiting.wait()
        threads.append(thread)
        return "s"

    def read(config: ModifierInput) -> str:
        return kept[0].value

    threads: list[threading.Thread] = []
    reports: list[Report] = []
    parser = create_parser(
        custom_modifiers={"k": keep, "slow": slow, "m": read}, on_report=reports.append
    )
    assert parser.resolve("{{x:k; o:<{{x:slow}}>}}{{x:m}}", {"x": 1}) == "k<s>"
    threads[0].join()
    assert (answers, len(rendered), reports) == (["<s>"], 1, [])


def test_a_modifier_that_resolves_itself_takes_its_chain_at_the_reentry_bound() -> None:
    message = "A{{x:again; default:F}}B"
    refused: list[ReentryLimitError] = []
    asked: list[None] = []

    def again(config: ModifierInput) -> str:
        asked.append(None)
        try:
            return "<" + parser.resolve(message, {"x": 1}) + ">"
        except ReentryLimitError as failure:
            refused.append(failure)
            raise

    reports: list[Report] = []
    parser = create_parser(custom_modifiers={"again": again}, on_report=reports.append)
    held = MAX_REENTRY - 1
    assert parser.resolve(message, {"x": 1}) == "A<" * held + "AFB" + ">B" * held
    assert (len(asked), len(refused), codes(reports)) == (MAX_REENTRY, 1, ["failed-modifier"])
    assert isinstance(refused[0], RecursionError)
    # The count was given back: the next resolution starts from none in progress.
    assert parser.resolve("{{x}}", {"x": 1}) == "1"


def test_a_resolution_at_the_reentry_bound_that_asks_for_none_is_not_refused() -> None:
    message = "A{{x:again; default:F}}B"
    asked: list[None] = []

    def again(config: ModifierInput) -> str:
        asked.append(None)
        if len(asked) == MAX_REENTRY:
            return "x"
        return "<" + parser.resolve(message, {"x": 1}) + ">"

    reports: list[Report] = []
    parser = create_parser(custom_modifiers={"again": again}, on_report=reports.append)
    held = MAX_REENTRY - 1
    assert parser.resolve(message, {"x": 1}) == "A<" * held + "AxB" + ">B" * held
    assert reports == []


class Reads:
    """A value whose conversion reads what host code hands it."""

    def __init__(self, read: collections.abc.Callable[[], str]) -> None:
        self.read = read

    def __str__(self) -> str:
        return f"<{self.read()}>"


def _innermost(
    asks: collections.abc.Callable[[ModifierInput, Parser], str],
) -> tuple[str, list[Report]]:
    """What ``asks`` answers for the innermost of ``MAX_REENTRY - 1`` resolutions in progress.

    A resolution it asks for is the last the bound admits, so a read counted
    there is refused.
    """
    held: list[None] = []

    def again(config: ModifierInput) -> str:
        if len(held) < MAX_REENTRY - 2:
            held.append(None)
            return parser.resolve("{{x:again; o:O; default:D}}", {"x": 1})
        return asks(config, parser)

    reports: list[Report] = []
    parser = create_parser(
        custom_modifiers={"again": again, "other": lambda config: "-"}, on_report=reports.append
    )
    return parser.resolve("{{x:again; o:O; default:D}}", {"x": 1}), reports


def test_a_modifier_stays_current_in_a_resolution_it_asked_for() -> None:
    # What a resolution asked for beneath a modifier's call runs outside any
    # modifier call of its own, so a read of that modifier's own option or
    # default there is the walk's, whatever code makes it, and counts toward
    # no bound (section 13): at the bound it renders, before and after a
    # modifier called there returns.
    def asks(config: ModifierInput, parser: Parser) -> str:
        reading = {"o": Reads(lambda: config.options[0].value), "d": Reads(lambda: config.default)}
        return parser.resolve("{{o}}{{x:other}}{{x:eq; 1:one}}{{d}}", {"x": 1, **reading})

    assert _innermost(asks) == ("<O>-one<D>", [])


def test_a_modifier_called_in_a_resolution_asked_for_beneath_another_is_current_instead() -> None:
    # Near miss: there a modifier called is current until it returns, one the
    # format defines too, and what it keeps is its own; a read of the outer
    # modifier's input beneath it, or of what it kept once it returned, is
    # counted, and at the bound refused.
    def asks(config: ModifierInput, parser: Parser) -> str:
        kept: list[ModifierInput] = []

        def keep(inner: ModifierInput) -> str:
            kept.append(inner)
            return "k"

        def outer(inner: ModifierInput) -> str:
            return str(Reads(lambda: config.default))

        reading = {"d": Reads(lambda: config.default), "k": Reads(lambda: kept[0].default)}
        nested = create_parser(custom_modifiers={"outer": outer, "keep": keep})
        return nested.resolve(
            "{{x:outer}}{{x:eq; 1:{{d}}}}{{x:keep; default:K}}{{k}}", {"x": 1, **reading}
        )

    assert _innermost(asks) == ("<><>k<>", [])


def test_a_modifier_may_handle_the_refusal_and_answer() -> None:
    def again(config: ModifierInput) -> str:
        try:
            return "<" + parser.resolve("{{x:again}}", {"x": 1}) + ">"
        except ReentryLimitError:
            return "refused"

    reports: list[Report] = []
    parser = create_parser(custom_modifiers={"again": again}, on_report=reports.append)
    held = MAX_REENTRY - 1
    assert parser.resolve("{{x:again}}", {"x": 1}) == "<" * held + "refused" + ">" * held
    assert reports == []


def test_a_resolution_on_a_thread_of_its_own_is_never_refused() -> None:
    # The bound counts what is in progress on one thread: at the bound on the
    # thread that started it, a thread resolves, and reads what was kept.
    answers: list[str] = []
    kept: list[Option] = []

    def keep(config: ModifierInput) -> str:
        kept.append(config.options[0])
        return "k"

    def deepest(config: ModifierInput) -> str:
        if len(answers) < MAX_REENTRY - 1:
            answers.append("")
            return parser.resolve("{{x:deepest}}", {"x": 1})

        def elsewhere() -> None:
            answers.append(parser.resolve("{{x}}", {"x": 1}) + kept[0].value)

        thread = threading.Thread(target=elsewhere)
        thread.start()
        thread.join()
        return answers[-1]

    reports: list[Report] = []
    parser = create_parser(
        custom_modifiers={"k": keep, "deepest": deepest}, on_report=reports.append
    )
    assert parser.resolve("{{x:k; o:{{x}}!}}{{x:deepest}}", {"x": 1}) == "k11!"
    assert reports == []


def test_a_resolution_on_a_thread_a_modifier_starts_answers_where_its_walk_runs_out() -> None:
    # A thread runs on a call stack of its own, so the resolution in progress
    # on the thread that started it is not in progress there (section 13):
    # asked for at every depth near the limit, it answers and never raises.
    message = "a{{x}}b{{y; default:{{z; default:D}}}}"
    answers: set[str] = set()
    raised: list[str] = []

    def descend() -> int:
        try:
            return descend() + 1
        except RecursionError:
            return 0

    def at(n: int) -> str:
        return at(n - 1) if n else parser.resolve(message, {"x": 1})

    def sweep() -> None:
        depth = descend()
        for back in range(1, 60):
            try:
                answers.add(at(depth - back))
            except RecursionError as failure:
                # A call that could not enter `resolve` at all is the host's.
                walked = traceback.walk_tb(failure.__traceback__)
                if any(frame.f_code is type(parser).resolve.__code__ for frame, _ in walked):
                    raised.append(traceback.format_exc())

    def spawn(config: ModifierInput) -> str:
        thread = threading.Thread(target=sweep)
        thread.start()
        thread.join()
        return "s"

    parser = create_parser(custom_modifiers={"spawn": spawn})
    assert parser.resolve("{{x:spawn}}", {"x": 1}) == "s"
    assert raised == []
    assert answers == {"", "a1bD"}
