"""What a parser keeps of the messages it resolves, for the next resolution of each.

A record is what a message's text settles for every resolution of it: each
verdict of the scan and each declaration, read once and whole, and never
written again. Nothing of a payload, props, a locale or the parser enters it.
A record is paid for out of ``KEPT_BYTES`` by an estimate of the bytes it
holds, no less than CPython holds for it, which the suite measures; once one
does not fit, nothing more is kept and nothing is let go. A message whose
record would hold more than ``KEPT_RECORD`` is kept as too large, by the hash
of its text and paid for as a table entry, so that it is read whole once.
"""

from __future__ import annotations

import os
import sys
from collections.abc import Callable
from threading import Lock
from typing import Final

from ._utils import Parsed, Scanner, parse_placeholder

KEPT_BYTES: Final = 19 << 20
"""The most a parser's records are charged, in bytes, its table's entries included.

It holds the 10 000 typical messages of the family's set, with a fifth more:
their charge on the CPython that charges them most, and the bound, are pinned
by the suite.
"""

KEPT_RECORD: Final = 1 << 14
"""The most one record holds: a message that needs more is read each time it resolves."""

KEPT_LENGTH: Final = 1 << 13
"""The longest message, in code points, a record is kept of."""

KEPT_EVERY: Final = 16
"""How many messages a parser resolves without a record before it keeps one, and then
the odds against keeping the record of each message it finds none for."""


def _first_draw(bits: int) -> int:
    """A source of the module's own, made at the first draw, which then draws from it.

    It moves no sequence a caller seeded, and a process that never draws never
    imports ``random``.
    """
    global _draw  # noqa: PLW0603 - the first draw puts the source in its own place
    # An import can fail where a resolution cannot: deep in a stack, or in a
    # handler that interrupted the same import. That draw keeps nothing, and
    # the next one tries again.
    try:
        import random  # noqa: PLC0415

        source = random.Random()  # noqa: S311 - a draw decides only what is kept
    except Exception:
        return 1
    # A child of a fork draws a sequence of its own, not its parent's.
    if hasattr(os, "register_at_fork"):
        os.register_at_fork(after_in_child=source.seed)
    _draw = source.getrandbits
    return _draw(bits)


_draw: Callable[[int], int] = _first_draw


_BITS: Final = KEPT_EVERY.bit_length() - 1

_sizeof = sys.getsizeof

_ENTRY: Final = 128 + 16 * 3
"""A dict entry of the table at its sparsest, and the GC headers of a record's containers."""

Record = tuple[dict[int, int], dict[int, Parsed]]
"""A message's verdicts, as ``Scanner.verdict`` holds them, and its declarations by position."""


class Known(Scanner):
    """A scanner that starts from a record's verdicts and writes to none of them."""

    __slots__ = ("_known",)

    def __init__(self, value: str, known: dict[int, int]) -> None:
        Scanner.__init__(self, value)
        self._known = known

    def end(self, open_: int) -> int | None:
        known = self._known.get(open_)
        if known is not None:
            return None if known < 0 else known
        return Scanner.end(self, open_)


def compile_(source: str) -> tuple[Record, int]:
    """The record of ``source``, and the bytes it holds as an upper bound."""
    scan = Scanner(source)
    length = len(source)
    at = 0
    while (found := scan.next(at, length)) is not None:
        at = found[1]
    verdict = scan.verdict
    parsed: dict[int, Parsed] = {}
    size = _sizeof(source) + 56 + 16
    for open_, close in verdict.items():
        size += 64
        if close < 0:
            continue
        declared = parse_placeholder(source, open_, close, scan)
        key, name, segments, inline = declared
        parsed[open_] = declared
        size += _sizeof(declared) + 16 + _sizeof(segments) + 16 + _sizeof(name)
        if key is not None:
            size += _sizeof(key)
        if inline is not None:
            size += _sizeof(inline) + 16 + 64
        for segment in segments:
            size += _sizeof(segment) + 16 + _sizeof(segment[0]) + 64
    size += _sizeof(verdict) + _sizeof(parsed)
    return (verdict, parsed), size


class Kept:
    """One parser's records, and what admitting them has spent."""

    __slots__ = ("admitting", "early", "full", "records", "spent", "too_large")

    def __init__(self) -> None:
        self.records: dict[str, Record] = {}
        # The hashes of the messages whose records are too large to keep. A
        # message whose hash another's took is not kept, and resolves the same.
        self.too_large: set[int] = set()
        self.spent = 0
        self.early = 0
        self.full = False
        self.admitting = Lock()

    def of(self, source: str) -> Record | None:
        """The record of ``source``: the one kept, one read now, or ``None``."""
        if len(source) > KEPT_LENGTH:
            return None
        record = self.records.get(source)
        if record is not None or self.full or hash(source) in self.too_large:
            return record
        # A parser keeps nothing of its first messages, so one made for a few
        # resolutions pays for no record. After them one message in
        # KEPT_EVERY it has no record of is read whole and kept, drawn at
        # random rather than counted, so that no order the messages arrive
        # in keeps the same ones out.
        if self.early < KEPT_EVERY:
            self.early += 1
            return None
        if _draw(_BITS):
            return None
        # A finalizer or a signal handler may resolve a message with this
        # parser while a record is being read, on this thread: it finds the
        # lock held, does not wait for it, and keeps nothing. The lock is
        # taken inside the `try`, so an interrupt cannot leave it held.
        admitting = self.admitting
        held = False
        try:
            held = admitting.acquire(blocking=False)
            if not held:
                return None
            record, size = compile_(source)
            # A record too large to keep is used once and dropped, and the
            # message is kept as too large, its text not held, so that it is
            # not read whole again.
            large = size > KEPT_RECORD
            if large:
                size = 0
            if self.spent + size + _ENTRY > KEPT_BYTES:
                self.full = True
                return record
            self.spent += size + _ENTRY
            if large:
                self.too_large.add(hash(source))
            else:
                self.records[source] = record
            return record
        finally:
            if held:
                admitting.release()
