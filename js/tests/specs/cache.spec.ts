import { describe, expect, it } from 'vitest';
import { plan } from '@curly-message/conformance';
import type { Adapter } from '@curly-message/conformance';
import { createParser, Modifier, Parser, Report } from '@curly-message/parser';
import { calls, READS } from '../calls';
import { adapter, contextOf, parserFor } from '../conformance/adapter';

// Whether a resolution read the message's text: a message with a placeholder
// or an escape is read one code unit at a time, and one a parser kept is not
// read again.
const reads = (resolve: Parser.T['resolve'], message: string) => calls(READS, () => resolve(message, { payload: { a: 'A' } })) > 0;

// Messages with a placeholder each, distinct from `from` on, padded to `length`.
const distinct = (count: number, from = 0, length = 0) => Array.from({ length: count }, (_, index) => `${from + index}{{a}}`.padEnd(length, '.'));

// Seen twice, so a parser keeps it.
const keep = (resolve: Parser.T['resolve'], messages: string[]) => {
  for (const message of messages) {
    resolve(message, {});
    resolve(message, {});
  }
};

// Messages as long as a parser keeps one, distinct from `from` on, each a
// placeholder for every five characters: 80 of them come to more than the
// 22 MiB a parser keeps, and 48 to less.
const heavy = (count: number, from = 0) => Array.from({ length: count }, (_, index) => `${1000 + from + index}${'{{a}}'.repeat(1637)}`);

// A parser that keeps all it has room for, and has made room for the rest.
const full = () => {
  const { resolve } = createParser();

  keep(resolve, heavy(96));

  return resolve;
};

describe('what a parser keeps of a message', () => {
  it('reads a message twice, and not after', () => {
    const { resolve } = createParser();

    expect(reads(resolve, 'Hello, {{a}}!')).toBe(true);
    expect(reads(resolve, 'Hello, {{a}}!')).toBe(true);
    expect(reads(resolve, 'Hello, {{a}}!')).toBe(false);
    expect(resolve('Hello, {{a}}!', { payload: { a: 'Ada' } })).toBe('Hello, Ada!');
  });
  it('reads a message twice as well once it has made room for one', () => {
    const resolve = full();

    expect(reads(resolve, 'Hello, {{a}}!')).toBe(true);
    expect(reads(resolve, 'Hello, {{a}}!')).toBe(true);
    expect(reads(resolve, 'Hello, {{a}}!')).toBe(false);
    expect(resolve('Hello, {{a}}!', { payload: { a: 'Ada' } })).toBe('Hello, Ada!');
  });
  // No timeout: the test asserts what is kept, not how long filling a parser
  // takes.
  it('keeps what comes to 22 MiB as it counts it, the oldest making room for the next', () => {
    const { resolve } = createParser();
    const [first, second] = distinct(2);
    const [between, ...rest] = heavy(96);
    let kept = 0;

    keep(resolve, [first, between, second]);

    // The oldest two make room for one that takes more than the first of
    // them and less than both, so the third stays.
    while (kept < rest.length && !reads(resolve, first)) {
      keep(resolve, [rest[kept]]);
      kept += 1;
    }

    expect(kept).toBeGreaterThan(48);
    expect(kept).toBeLessThan(80);
    expect(reads(resolve, between)).toBe(true);
    expect(reads(resolve, second)).toBe(false);
    expect(rest.slice(0, kept).map((message) => reads(resolve, message))).toEqual(rest.slice(0, kept).map(() => false));
  }, 0);
  it('keeps a message no longer for being resolved again', () => {
    const { resolve } = createParser();
    const [first, second] = distinct(2);
    const [between, ...rest] = heavy(96);

    keep(resolve, [first, between, second]);

    // Resolved again while it is kept, before each of the 48 there is room
    // for, and not after, which would be seeing it anew.
    rest.forEach((message, index) => {
      if (index < 48) resolve(first, {});

      keep(resolve, [message]);
    });

    expect(reads(resolve, first)).toBe(true);
  });
  it('counts what a later resolution reads of a message it keeps', () => {
    // Each message nests a placeholder in an option of every one it holds,
    // which only a resolution that selects the option reads: resolved without,
    // 64 are kept, and the options read then, the oldest make room.
    const nesting = heavy(64).map((message) => message.replaceAll('{{a}}', '{{a;b:{{a}}}}').slice(0, 8190));
    const { resolve } = createParser();

    keep(resolve, nesting);
    expect(nesting.map((message) => reads(resolve, message))).toEqual(nesting.map(() => false));
    nesting.forEach((message) => resolve(message, { payload: { a: 'b' } }));
    expect(reads(resolve, nesting[0])).toBe(true);
    expect(reads(resolve, nesting[63])).toBe(false);
  });
  it('reads a message longer than 8 192 characters on every call, and makes no room for it', () => {
    const { resolve } = createParser();
    const kept = distinct(16, 0, 8192);
    const [long] = distinct(1, 100, 8193);

    keep(resolve, [...kept, long]);
    expect(reads(resolve, long)).toBe(true);
    expect(kept.map((message) => reads(resolve, message))).toEqual(kept.map(() => false));
  });
  it('makes no room for a message holding neither a placeholder nor an escape, however often it comes', () => {
    const resolve = full();
    const kept = distinct(1024);
    const plain = Array.from({ length: 2048 }, (_, index) => `plain ${index} {a} }}`.padEnd(8192, '.'));

    keep(resolve, kept);
    keep(resolve, plain);
    expect(plain.slice(0, 3).map((message) => resolve(message, {}))).toEqual(plain.slice(0, 3));
    expect(kept.map((message) => reads(resolve, message))).toEqual(kept.map(() => false));
  });
  it('keeps a message holding an escape and no placeholder as it keeps one with a placeholder', () => {
    const resolve = full();

    expect([0, 1, 2].map(() => reads(resolve, 'C:\\Users\\Ada \\{a\\}'))).toEqual([true, true, false]);
    expect(resolve('C:\\Users\\Ada \\{a\\}', {})).toBe('C:\\Users\\Ada {a}');
  });
  // No timeout: the test asserts what is read, not how long 400 000
  // resolutions take.
  it('remembers a message seen once while 1 000 others are seen once, and not while 400 000 are', () => {
    // A text seen once is remembered in one of four slots of up to 32 768 until
    // another takes it, which none of 1 000 others does, since four slots
    // hold them, and one of 400 000 does but for a text in 200 000.
    const remembered = (others: number) => {
      const resolve = full();
      const [message] = distinct(1, 0, 32);

      resolve(message, {});
      distinct(others, 1, 32).forEach((other) => resolve(other, {}));
      resolve(message, {});

      return !reads(resolve, message);
    };

    expect(remembered(1000)).toBe(true);
    expect(remembered(400000)).toBe(false);
  }, 0);
  // No timeout: the test asserts what is kept, not how long 8 192 long
  // messages take.
  it('keeps messages seen twice while a stream of others is seen once', () => {
    const resolve = full();
    const kept = distinct(512);

    keep(resolve, kept);
    distinct(8192, 1000, 8192).forEach((other) => resolve(other, {}));
    expect(kept.map((message) => reads(resolve, message))).toEqual(kept.map(() => false));
  }, 0);
  it('shares nothing between two parsers', () => {
    const one = createParser();
    const other = createParser();

    keep(one.resolve, ['Hello, {{a}}!']);
    expect(reads(other.resolve, 'Hello, {{a}}!')).toBe(true);
    keep(other.resolve, heavy(96));
    expect(reads(one.resolve, 'Hello, {{a}}!')).toBe(false);
  });
  it('resolves a kept message by what each call passes', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });
    const message = '{{a}} {{n:number}} {{n:plural; one:file; other:files}} {{b:nope}}';

    keep(resolve, [message]);
    reports.length = 0;
    expect(resolve(message, { payload: { a: 'A', n: 1 }, locale: 'en', id: 'first' })).toBe('A 1 file ');
    expect(resolve(message, { payload: { a: 'B', n: 2000 }, locale: 'de', id: 'second' })).toBe(`B ${new Intl.NumberFormat('de').format(2000)} files `);
    expect(reports.map(({ code, id }) => [code, id])).toEqual([['unknown-modifier', 'first'], ['unknown-modifier', 'second']]);
  });
  it('resolves a kept message by the modifiers of the parser that resolves it', () => {
    const custom: Modifier.T = ({ value }) => `<${value}>`;
    const plain = createParser();
    const extended = createParser({ customModifiers: { custom } });

    keep(plain.resolve, ['{{a:custom}}']);
    keep(extended.resolve, ['{{a:custom}}']);
    expect(plain.resolve('{{a:custom}}', { payload: { a: 'A' } })).toBe('');
    expect(extended.resolve('{{a:custom}}', { payload: { a: 'A' } })).toBe('<A>');
  });
  it('reads the payload of a kept message on every call, a getter that raises included', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });
    let raises = false;
    const payload = { get a() { if (raises) throw new Error('refused'); return 'A'; } };

    keep(resolve, ['{{a}}!']);
    expect(resolve('{{a}}!', { payload })).toBe('A!');
    raises = true;
    expect(resolve('{{a}}!', { payload })).toBe('!');
    expect(reports.map(({ code }) => code)).toEqual(['unserializable-value']);
  });
});

// Every case of the set resolved twice by one parser, the second time from
// what the first kept, and once more from it: the outputs and the reports
// agree with the first. A resolution a modifier of the set asks for from
// inside one is resolved once, as the modifier asked: it reads what the
// modifiers kept, which a second resolution of it would find spent.
let inside = false;

const thrice: Adapter = {
  ...adapter,
  resolve: (input) => {
    if (inside) return adapter.resolve(input);

    inside = true;

    try {
      const reports: Report[] = [];
      const { resolve } = parserFor(input, reports);
      const runs = [0, 1, 2].map(() => ({ output: resolve(input.message, contextOf(input)), reports: reports.splice(0) }));

      expect(runs[1]).toEqual(runs[0]);
      expect(runs[2]).toEqual(runs[0]);

      return runs[2];
    }
    finally {
      inside = false;
    }
  },
};

// The cases that configure no modifier, all through one parser, so each finds
// what the cases before it left kept, a span half rendered included.
const reports: Report[] = [];
const shared = parserFor({}, reports);
const together: Adapter = {
  ...adapter,
  resolve: (input) => {
    if (input.modifiers || input.defaults) return adapter.resolve(input);

    reports.length = 0;

    const output = shared.resolve(input.message, contextOf(input));

    return { output, reports: [...reports] };
  },
};

describe('conformance through what a parser keeps', () => {
  for (const [name, runner] of [['thrice', thrice], ['together', together]] as const) {
    for (const planned of plan(runner).cases) {
      it(`${name}: ${planned.id}`, () => {
        expect(planned.execute()).toEqual({ ok: true });
      });
    }
  }
});
