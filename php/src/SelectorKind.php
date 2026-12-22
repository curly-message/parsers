<?php

declare(strict_types=1);

namespace CurlyMessage;

/**
 * What a selection compares by: a number or the plural category a locale puts
 * it in (`Plural`, `Ordinal`), or the text of the value, which is `eq`, named
 * or implied by options with no modifier (`Select`).
 */
enum SelectorKind: string
{
    case Plural = 'plural';
    case Ordinal = 'ordinal';
    case Select = 'select';
}
