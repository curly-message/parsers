<?php

declare(strict_types=1);

// Resolves one message as often as the argument says where the system gives
// no random bytes, and writes as JSON what the resolutions answered, how
// often random bytes were asked for and what the process kept.

namespace CurlyMessage\Internal {
    // The parser asks for random bytes through this function in place of
    // PHP's own; a namespaced function is looked up before the global one.
    function random_bytes(int $length): string
    {
        \Asked::$times += 1;

        throw new \Random\RandomException('No source of randomness.');
    }
}

namespace {
    use CurlyMessage\Internal\Records;
    use CurlyMessage\Parser;

    require dirname(__DIR__) . '/autoload.php';

    final class Asked
    {
        public static int $times = 0;
    }

    $parser = new Parser();
    $outputs = [];

    for ($at = 0; $at < (int) ($argv[1] ?? 0); $at += 1) {
        $outputs[$parser->resolve('{{n}} of {{v:eq; a:A; default:D}}', ['n' => 1, 'v' => 'a'])] = true;
    }

    echo json_encode(['outputs' => array_keys($outputs), 'asked' => Asked::$times, 'kept' => Records::kept()]);
}
