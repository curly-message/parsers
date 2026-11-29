<?php

declare(strict_types=1);

namespace CurlyMessage\Tests\Unit;

use CurlyMessage\ModifierInput;

/** A modifier a parser can be serialized with, as a closure cannot. */
final class Shouting
{
    public function __invoke(ModifierInput $in): string
    {
        return strtoupper($in->value);
    }
}
