"""``Intl.PluralRules`` over the supplier's plural rules."""

from __future__ import annotations

import decimal
import functools
from decimal import Decimal

from babel import Locale
from babel.plural import PluralRule

from .digits import PRECISION, Digits, format_numeric, read_digits, shown_unrounded
from .locale import babel_locale
from .validate import LOCALE_MATCHERS, Options, get_string


class PluralSpec:
    """A ``PluralRules`` request, read as ECMA-402's constructor reads it."""

    __slots__ = ("digits", "kind")

    def __init__(self, options: Options) -> None:
        get_string(options, "localeMatcher", LOCALE_MATCHERS, "best fit")
        self.kind = get_string(options, "type", ("cardinal", "ordinal"), "cardinal")
        self.digits: Digits = read_digits(options, 0, 3, "standard")


@functools.lru_cache(maxsize=512)
def _rule(locale: Locale, kind: str) -> PluralRule:
    # Read once for each locale and kind, past the locale's view of its data.
    found: PluralRule = locale.ordinal_form if kind == "ordinal" else locale.plural_form
    return found


def select(tag: object, spec: PluralSpec, value: float) -> str:
    """``new Intl.PluralRules(tag, options).select(value)``, the options read into ``spec``.

    The category is asked of the number as the digit options show it, so
    ``1`` shown as ``1.0`` takes the category ``1.0`` does.
    """
    locale, _ = babel_locale(tag)
    text = repr(float(value))
    shown = shown_unrounded(spec.digits, text.removeprefix("-"))
    with decimal.localcontext(PRECISION):
        if shown is None:
            shown = format_numeric(spec.digits, Decimal(text), exact=False).text
        return str(_rule(locale, spec.kind)(Decimal(shown)))
