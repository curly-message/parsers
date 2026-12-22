"""The selections a message makes, driven through ``create_selector_extractor``."""

from __future__ import annotations

import copy
import itertools
import json
import random
from collections.abc import Iterator
from pathlib import Path
from typing import Any, NoReturn, cast

import pytest

from curly_message_parser import (
    MAX_NESTING,
    Modifier,
    ModifierInput,
    Selector,
    SelectorBranch,
    _selectors,
    create_parser,
    create_selector_extractor,
    levels,
)
from curly_message_parser._convert import to_number
from curly_message_parser._utils import Parsed, Scanner, parse_placeholder

CASES: list[dict[str, Any]] = json.loads(
    (Path(__file__).resolve().parents[1] / "selectors.json").read_text(encoding="utf-8")
)

INEQUALITIES = (":ne", ":lt", ":lte", ":gt", ":gte")

intl = pytest.mark.skipif("intl" not in levels(), reason="plural and ordinal need Babel")


def _reads_all(config: ModifierInput) -> str:
    return "".join(option.value for option in config.options) + config.default


def _registered(names: list[str]) -> dict[str, Modifier]:
    return dict.fromkeys(names, _reads_all)


def _named(cases: list[dict[str, Any]]) -> list[Any]:
    return [pytest.param(case, id=case["name"]) for case in cases]


@pytest.mark.parametrize("case", _named(CASES))
def test_shared_case(case: dict[str, Any]) -> None:
    extract = create_selector_extractor(custom_modifiers=_registered(case["registered"]))
    assert extract(case["message"]) == case["selectors"]


class _Probe:
    """A payload value that says when a resolution reads it."""

    def __init__(self, name: str, text: str, read: set[str]) -> None:
        self._name = name
        self._text = text
        self._read = read

    def __str__(self) -> str:
        self._read.add(self._name)
        return self._text


def _values(kind: str, branch: str) -> list[str]:
    """Texts that select a branch in Welsh, whose rules have the six categories for both kinds.

    A Welsh `one` is 1 alone, which a key `1` answers before it, so 21 stands
    beside it, a Russian `one`.
    """
    if kind == "select":
        return [branch]
    category = {
        "zero": ["0"],
        "one": ["1", "21"],
        "two": ["2"],
        "few": ["3"],
        "many": ["6"],
        "other": ["10"],
    }
    return category.get(branch, [branch])


def _payloads(selector: Selector, selectors: list[Selector]) -> Iterator[dict[str, str]]:
    choices = []
    for enclosing in selector["when"]:
        kinds = {s["kind"] for s in selectors if s["param"] == enclosing["param"]}
        choices.append(
            [
                (enclosing["param"], value)
                for kind in sorted(kinds)
                for value in _values(kind, enclosing["branch"])
            ]
        )
    for chosen in itertools.product(*choices):
        yield dict(chosen)


@intl
@pytest.mark.parametrize(
    "case", _named([c for c in CASES if not any(name in c["message"] for name in INEQUALITIES)])
)
def test_a_payload_reaches_each_reported_selection(case: dict[str, Any]) -> None:
    modifiers = _registered(case["registered"])
    parser = create_parser(custom_modifiers=modifiers)
    selectors = create_selector_extractor(custom_modifiers=modifiers)(case["message"])
    # A host's modifier is asked only where its own parameter has a value.
    hosted = dict.fromkeys("gnv", "x") if case["registered"] else {}
    for selector in selectors:
        reached: set[str] = set()
        for payload in _payloads(selector, selectors):
            texts = {selector["param"]: "x", **hosted, **payload}
            probes = {name: _Probe(name, text, reached) for name, text in texts.items()}
            for locale in ("cy", "ru"):
                parser.resolve(case["message"], cast(dict[str, object], probes), locale=locale)
        assert selector["param"] in reached, selector


KEYS = ("a", "A", "b", "one", "One", "few", "other", "0", "-0", "1", "1.0", "1.5", "x y", " ")

MODIFIERS = ("", "eq", "plural", "ordinal", "ne", "lt", "gte", "number", "zz", "host")


class _Written:
    """A message written at random, each placeholder over a parameter of its own."""

    def __init__(self, seed: int) -> None:
        self.random = random.Random(seed)  # noqa: S311
        self.params: dict[str, tuple[str, list[str]]] = {}
        self.text = " ".join(self._placeholder(1) for _ in range(self.random.randint(1, 3)))

    def _placeholder(self, depth: int) -> str:
        param = f"p{len(self.params)}"
        modifier = self.random.choice(MODIFIERS)
        keys = [
            self.random.choice((*KEYS, "default")) for _ in range(self.random.choice((0, 1, 2, 4)))
        ]
        options = [key for key in keys if key != "default"]
        self.params[param] = (modifier or ("eq" if "".join(options).strip() else ""), options)
        segments = "".join(f" {key}:{self._value(depth)};" for key in keys)
        return f"{{{{{param}{':' if modifier else ''}{modifier};{segments}}}}}"

    def _value(self, depth: int) -> str:
        nests = depth < MAX_NESTING and self.random.random() < 0.7
        return self._placeholder(depth + 1) if nests else "t"

    def payload(self, read: set[str]) -> dict[str, object]:
        probes: dict[str, object] = {}
        for param, (_, options) in self.params.items():
            texts = [*options, "0", "1", "3", "10", "z"]
            if self.random.random() < 0.85:
                probes[param] = _Probe(param, self.random.choice(texts), read)
        return probes


@intl
def test_each_selection_a_resolution_performs_is_reported() -> None:
    modifiers: dict[str, Modifier] = {"host": _reads_all}
    parser = create_parser(custom_modifiers=modifiers)
    extract = create_selector_extractor(custom_modifiers=modifiers)
    performed = 0
    deepest = 0
    for seed in range(600):
        written = _Written(seed)
        selectors = extract(written.text)
        reported = [selector["param"] for selector in selectors]
        assert len(reported) == len(set(reported))
        deepest = max(deepest, *(len(selector["when"]) for selector in selectors), 0)
        read: set[str] = set()
        for _ in range(20):
            payload = written.payload(read)
            parser.resolve(written.text, payload, locale=written.random.choice(("cy", "en", "ru")))
        selections = {p for p in read if written.params[p][0] in ("eq", "plural", "ordinal")}
        performed += len(selections)
        assert selections <= set(reported), written.text
    assert performed > 500
    assert deepest >= 4


@pytest.mark.parametrize("message", [None, 3, b"{{n:plural; one:a;}}", ["{{g; a:b;}}"], object()])
def test_a_message_that_is_not_text_makes_none(message: object) -> None:
    assert create_selector_extractor()(message) == []


class _Refusing(str):  # noqa: PLW1641
    """Text that answers through none of its own methods."""

    __slots__ = ()

    def _refuse(self, *_: object) -> NoReturn:
        raise AssertionError("host code ran")

    __str__ = __len__ = __getitem__ = __iter__ = find = lower = __hash__ = _refuse
    __eq__ = _refuse


def test_a_str_subclass_is_read_as_text_and_runs_nothing() -> None:
    expected: list[Selector] = [{"param": "g", "kind": "select", "branches": ["a"], "when": []}]
    assert create_selector_extractor()(_Refusing("{{g; a:b;}}")) == expected


@pytest.mark.parametrize("name", ["__class__", "__dict__", "__init__", "__proto__", "get"])
def test_a_reserved_name_is_a_name_like_any_other(name: str) -> None:
    extract = create_selector_extractor()
    expected: list[Selector] = [
        {"param": name, "kind": "select", "branches": [name], "when": []},
        {
            "param": "g",
            "kind": "select",
            "branches": ["a"],
            "when": [{"param": name, "branch": name}],
        },
    ]
    assert extract(f"{{{{{name}; {name}:{{{{g; a:b;}}}};}}}}") == expected
    assert extract(f"{{{{v:{name}; a:{{{{g; a:b;}}}};}}}}") == []


@pytest.mark.parametrize("key", ["inf", "Infinity", "-Infinity", "nan", "1e999"])
@pytest.mark.parametrize("kind", ["plural", "ordinal"])
def test_a_key_that_is_no_finite_number_selects_nothing(kind: str, key: str) -> None:
    (only,) = create_selector_extractor()(f"{{{{n:{kind}; {key}:{{{{g; a:b;}}}};}}}}")
    assert only["branches"] == [key]


@pytest.mark.parametrize("key", ["0x1", "1_0"])
def test_a_key_is_a_number_as_resolution_reads_it(key: str) -> None:
    # Which text is a number is the host's to say, so no shared case asks it.
    message = f"{{{{n:plural; {key}:{{{{g; a:b;}}}};}}}}"
    reported = [selector["param"] for selector in create_selector_extractor()(message)]
    assert reported == (["n", "g"] if to_number(key) is not None else ["n"])


def _never(_: ModifierInput) -> NoReturn:
    raise AssertionError("a modifier was called")


def test_the_registry_is_read_once_and_never_called() -> None:
    registered: dict[str, Modifier] = {"plural": _never}
    extract = create_selector_extractor(custom_modifiers=registered)
    registered.clear()
    registered["eq"] = _never
    message = "{{n:plural; one:a;}} {{g; a:b;}}"
    assert [selector["param"] for selector in extract(message)] == ["g"]


@pytest.mark.parametrize("given", [None, 3, [("plural", _never)], "plural", {"plural": 3}, {3: 4}])
def test_a_registry_that_registers_nothing_is_none(given: Any) -> None:
    extract = create_selector_extractor(custom_modifiers=given)
    assert [selector["param"] for selector in extract("{{n:plural; one:a;}}")] == ["n"]


class _Overriding(dict[str, Modifier]):
    def _refuse(self, *_: object) -> NoReturn:
        raise AssertionError("host code ran")

    __getitem__ = __iter__ = __contains__ = __len__ = get = keys = items = values = _refuse


def test_a_registry_that_refuses_its_reads_is_read_by_its_entries() -> None:
    extract = create_selector_extractor(custom_modifiers=_Overriding(plural=_never))
    assert extract("{{n:plural; one:a;}}") == []


def test_an_entry_shares_no_list_with_another() -> None:
    extract = create_selector_extractor()
    message = "{{n:plural; one:{{g; a:{{t; c:1;}};}} {{h; a:b;}};}}"
    selectors = extract(message)
    expected = copy.deepcopy(selectors)
    added: SelectorBranch = {"param": "z", "branch": "z"}
    selectors[1]["when"][0]["param"] = "changed"
    selectors[1]["when"].append(added)
    selectors[1]["branches"].append("changed")
    assert [selectors[0], *selectors[2:]] == [expected[0], *expected[2:]]
    assert extract(message) == expected


class _Work:
    """The calls an extraction makes to the scanner and to the reader of a placeholder."""

    def __init__(self, monkeypatch: pytest.MonkeyPatch) -> None:
        self.parsed = 0
        self.scanned = 0
        self.settled = 0
        work = self

        def spy(message: str, open_: int, close: int, scan: Scanner) -> Parsed:
            work.parsed += 1
            return parse_placeholder(message, open_, close, scan)

        class Counted(Scanner):
            __slots__ = ()

            def next(self, from_: int, to: int) -> tuple[int, int] | None:
                work.scanned += 1
                found = super().next(from_, to)
                work.settled = len(self.verdict)
                return found

        monkeypatch.setattr(_selectors, "parse_placeholder", spy)
        monkeypatch.setattr(_selectors, "Scanner", Counted)


@pytest.mark.parametrize("opening", ["{{n:plural; one:", "{{v; default:", "{{v:gt; 1:"])
def test_a_deep_message_is_read_to_the_limit_and_scanned_once(
    opening: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    depth = 20000
    work = _Work(monkeypatch)
    selectors = create_selector_extractor()(opening * depth + "x" + "}}" * depth)
    assert len(selectors) == (MAX_NESTING if "plural" in opening else 0)
    assert work.parsed == MAX_NESTING
    assert work.scanned == 2 * MAX_NESTING
    assert work.settled == depth


def test_a_message_that_never_closes_is_scanned_once(monkeypatch: pytest.MonkeyPatch) -> None:
    depth = 20000
    work = _Work(monkeypatch)
    assert create_selector_extractor()("{{n:plural; one:" * depth) == []
    assert (work.parsed, work.scanned, work.settled) == (0, 1, depth)


@pytest.mark.parametrize("modifier", ["", ":plural", ":gt"])
def test_a_wide_message_reads_each_option_once(
    modifier: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    width = 100000
    work = _Work(monkeypatch)
    identified = 0
    identity = _selectors._identity

    def spy(kind: Any, key: str) -> object:
        nonlocal identified
        identified += 1
        return identity(kind, key)

    monkeypatch.setattr(_selectors, "_identity", spy)
    options = "".join(f"{index}:x;" for index in range(width))
    selectors = create_selector_extractor()(f"{{{{n{modifier}; {options}}}}}")
    assert [len(selector["branches"]) for selector in selectors] == (
        [] if modifier == ":gt" else [width]
    )
    assert work.parsed == 1
    assert work.scanned == width + 2
    assert identified == (0 if modifier == ":gt" else width)


def test_an_entry_shares_the_text_of_the_key_it_stands_under() -> None:
    key = "k" * 1000
    selectors = create_selector_extractor()(f"{{{{g; {key}:{'{{h; a:b;}}' * 1000};}}}}")
    assert len(selectors) == 1001
    assert len({id(selector["when"][0]["branch"]) for selector in selectors[1:]}) == 1
