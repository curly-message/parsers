"""``create_selector_extractor``: the selections a message makes, read off its text alone."""

from __future__ import annotations

import math
from collections.abc import Callable
from typing import Final, cast

from ._convert import to_number
from ._modifiers import SELECTIONS
from ._resolve import _registry
from ._types import MAX_NESTING, Modifier, Selector, SelectorKind
from ._utils import Scanner, Segment, parse_placeholder

_KINDS: Final[dict[str, SelectorKind]] = {"eq": "select", "plural": "plural", "ordinal": "ordinal"}

_CATEGORIES: Final = frozenset(("zero", "one", "two", "few", "many", "other"))

# The selections a range stands under, each as its parameter and its branch.
_Enclosing = tuple[tuple[str, str], ...]

# A range still to read: where it starts and ends, how deep a placeholder
# written in it stands, and what it stands under.
_Frame = tuple[int, int, int, _Enclosing]


def _identity(kind: SelectorKind, key: str) -> str | float | None:
    """What an option key selects for, by the comparison its selection makes.

    Two keys that select for the same are one to it, and the first of them
    answers. ``None`` is a key no value selects.
    """
    if kind == "select":
        return key.lower()
    number = to_number(key)
    if number is None:
        return key if key in _CATEGORIES else None
    # A value that is not finite is never selected by, so no key that is not
    # equals one; an ordinal is asked of whole numbers alone.
    if not math.isfinite(number) or (kind == "ordinal" and not number.is_integer()):
        return None
    return number


def _reachable(kind: SelectorKind, options: list[Segment]) -> list[Segment]:
    met: set[str | float | None] = {None}
    read: list[Segment] = []
    for option in options:
        identity = _identity(kind, option[0])
        if identity not in met:
            met.add(identity)
            read.append(option)
    return read


def create_selector_extractor(
    *, custom_modifiers: dict[str, Modifier] | None = None
) -> Callable[[object], list[Selector]]:
    """Create a function that lists the selections a message makes, for build-time tools.

    Each ``plural``, ``ordinal`` and ``eq``, named or implied by options with
    no modifier, is one :class:`Selector`, in the order the message writes
    them, an enclosing one before those it holds. A selection is left out
    only where no payload and no locale can make the parser perform it: one
    that names no key, one nested deeper than ``MAX_NESTING``, and one inside
    an option nothing reads. ``ne`` and the inequalities are not listed, since
    their keys are exclusions and thresholds.

    ``custom_modifiers`` is the registry ``create_parser`` takes, read once,
    here, by the same rules: a selection whose name it registers is the
    host's and is not listed. No modifier is called.

    The answer is the same whether or not Babel is installed. The function
    raises on no message and reports nothing; a message that is not a ``str``
    makes no selections.
    """
    registry = _registry(custom_modifiers)

    def extract(message: object) -> list[Selector]:
        selectors: list[Selector] = []
        if not issubclass(type(message), str):
            return selectors
        # A subclass is read through `str`'s own storage, so no override runs.
        text = str.__str__(cast(str, message))
        scan = Scanner(text)
        frames: list[_Frame] = [(0, len(text), 1, ())]
        while frames:
            from_, to, depth, when = frames.pop()
            found = scan.next(from_, to)
            if found is None:
                continue
            open_, close = found
            frames.append((close, to, depth, when))
            key, modifier, options, inline = parse_placeholder(text, open_, close, scan)
            name = modifier or ("eq" if options else "")
            hosted = name in registry
            kind = None if key is None or hosted else _KINDS.get(name)
            if key is not None and kind is not None:
                selectors.append(
                    {
                        "param": key,
                        "kind": kind,
                        "branches": list(dict.fromkeys(option[0] for option in options)),
                        "when": [{"param": param, "branch": branch} for param, branch in when],
                    }
                )
            # A placeholder past the limit takes its fallback chain unread,
            # and so would every one it holds.
            if depth == MAX_NESTING:
                continue
            held: list[_Frame] = []
            if key is not None and kind is not None:
                held.extend(
                    (start, end, depth + 1, (*when, (key, branch)))
                    for branch, start, end in _reachable(kind, options)
                )
            elif key is not None and (hosted or name in SELECTIONS):
                held.extend((start, end, depth + 1, when) for _, start, end in options)
            if inline is not None:
                held.append((*inline, depth + 1, when))
            # The last written goes in first, so that they are read as written.
            held.sort(key=lambda frame: frame[0], reverse=True)
            frames.extend(held)
        return selectors

    return extract
