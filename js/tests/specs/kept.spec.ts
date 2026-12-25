import { describe, expect, it } from 'vitest';
import { createParser, Parser } from '@curly-message/parser';
import { heap, heaviest, HEAVIEST, KEPT_SHA256, typical, watched } from '../kept';

// All a parser keeps, in bytes as it counts them, and what the typical
// messages come to: the count is the package's own, so the same on every
// runtime, and no less than the engine holds, which the tests below measure
// where it reports it.
const KEPT_BYTES = 22 << 20;
const TYPICAL_BYTES = 18980692;

// Each option a typical message or a shape selects among is selected.
const PAYLOADS = [
  { name: 'Ada', user: 'Ada', other: 'Grace', count: 1, state: 'draft', amount: 12.5, when: new Date(0), city: 'Brno', n: 1, place: 'here', a: 'b' },
  { name: 'Ada', user: 'Ada', other: 'Grace', count: 2, state: 'live', amount: 12.5, when: new Date(0), city: 'Brno', n: 2, place: 'here', a: 'b' },
  { name: 'Ada', user: 'Ada', other: 'Grace', count: 0, state: 'gone', amount: 12.5, when: new Date(0), city: 'Brno', n: 0, place: 'here', a: 'b' },
];

const resolveEach = (resolve: Parser.T['resolve'], messages: string[], payloads = PAYLOADS) => {
  for (const payload of payloads) {
    for (const message of messages) resolve(message, { payload, locale: 'en' });
  }
};

// A message is kept the second time it is seen, so one resolved twice in a
// row is kept whatever the parser saw before it: each message is admitted so,
// then resolved with each payload, so every option it selects among is read.
const admitEach = (resolve: Parser.T['resolve'], messages: string[]) => {
  for (const message of messages) resolveEach(resolve, [message], [PAYLOADS[0], ...PAYLOADS]);
};

// What the engine holds for what `fill` leaves a parser keeping, or
// `undefined` where the runtime reports none. The same is done once before,
// through a parser let go, so what the engine makes of the code is not
// measured with it.
const held = (fill: (parser: Parser.T) => void) => {
  fill(createParser());

  const before = heap();
  const parser = createParser();

  fill(parser);

  const after = heap();

  // The parser is reached until here, so everything it keeps is counted.
  parser.resolve('', {});

  return before === undefined || after === undefined ? undefined : after - before;
};

describe('the bound on what a parser keeps', () => {
  // No timeouts: each case asserts counts, not how long filling a parser takes.
  it('sizes it by the family\'s set of messages', () => {
    expect(KEPT_SHA256).toBe('61a44c6587c7c484f1d332e609fb63d3cde97a56bb2989312b0f17c5d78ee15d');
  });
  it('keeps the 10 000 typical messages, at no more than the bound is sized by', () => {
    const messages = typical();

    expect(new Set(messages).size).toBe(10000);

    const [kept, gone, bytes] = watched(createParser(), ({ resolve, messages: count, gone: evicted, bytes: counted }) => {
      admitEach(resolve, messages);

      return [count(), evicted(), counted()];
    });

    expect([kept, gone]).toEqual([10000, 0]);
    expect(bytes).toBeLessThanOrEqual(TYPICAL_BYTES);
    expect(KEPT_BYTES / TYPICAL_BYTES).toBeGreaterThanOrEqual(1.1);
    expect(KEPT_BYTES / TYPICAL_BYTES).toBeLessThanOrEqual(1.3);
  }, 0);
  it('counts the typical messages at no less than the engine holds for them', () => {
    const messages = typical();
    const bytes = held(({ resolve }) => admitEach(resolve, messages));

    if (bytes !== undefined) expect(bytes).toBeLessThanOrEqual(TYPICAL_BYTES);
  }, 0);
  it.each(HEAVIEST)('stays within the bound, and counts no less than the engine holds, filled with messages of %j', (shape) => {
    // Each message is resolved twice in turn, so that one only remembered
    // the first time is kept the second: the newest are kept, the oldest
    // make room.
    const fill = (resolve: Parser.T['resolve'], count: number, each?: (index: number) => boolean) => {
      for (let index = 0; index < count; index += 1) {
        resolveEach(resolve, [heaviest(shape, index)], PAYLOADS.slice(0, 2));

        if (each?.(index)) return index + 1;
      }

      return count;
    };

    const [count, most, least, kept] = watched(createParser(), ({ resolve, messages, gone, bytes }) => {
      const counted: number[] = [];
      let full = Infinity;

      // Until the oldest made room, and for as many messages again.
      const filled = fill(resolve, Infinity, (index) => {
        counted.push(bytes());

        if (full === Infinity && gone() > 0) full = index;

        return index >= 2 * full;
      });

      return [filled, Math.max(...counted), Math.min(...counted.slice(-full)), messages()];
    });

    expect(kept).toBeGreaterThan(0);
    expect(kept).toBeLessThan(count);
    expect(most).toBeLessThanOrEqual(KEPT_BYTES);
    expect(least).toBeGreaterThan(KEPT_BYTES * 0.9);

    const bytes = held(({ resolve }) => fill(resolve, count));

    if (bytes !== undefined) expect(bytes).toBeLessThanOrEqual(KEPT_BYTES);
  }, 0);
  it('counts a selection among thousands of options at no less than the engine holds for it', () => {
    // Each message writes 2 600 different keys of one character, and is kept.
    const options = Array.from({ length: 2600 }, (_, at) => `;${String.fromCharCode(0x4e00 + at)}`).join('');
    const messages = Array.from({ length: 24 }, (_, at) => `${at}{{a${options}}}`);
    const [kept, counted] = watched(createParser(), ({ resolve, messages: count, bytes }) => {
      admitEach(resolve, messages);

      return [count(), bytes()];
    });
    const bytes = held(({ resolve }) => admitEach(resolve, messages));

    expect(kept).toBe(messages.length);
    if (bytes !== undefined) expect(bytes).toBeLessThanOrEqual(counted);
  }, 0);
});
