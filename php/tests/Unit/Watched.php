<?php

declare(strict_types=1);

namespace CurlyMessage\Tests\Unit;

/** A value that records whether a resolution read it. */
final class Watched implements \Stringable
{
    public bool $read = false;

    public function __construct(private readonly string $text) {}

    public function __toString(): string
    {
        $this->read = true;

        return $this->text;
    }
}
