import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { getHeapStatistics, setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import type { Parser } from '@curly-message/parser';

/**
 * The messages that size what a parser keeps, the family's copy: its typical
 * messages and the shapes that cost the most to keep for their length.
 */
const file = readFileSync(new URL('./data/kept.json', import.meta.url));

export const KEPT_SHA256 = createHash('sha256').update(file).digest('hex');

const set = JSON.parse(new TextDecoder().decode(file)) as { count: number, index: string, typical: string[], heaviest: string[] };

/** The typical messages, each a text of its own. */
export const typical = () => Array.from({ length: set.count }, (_, index) => set.typical[index % set.typical.length].split(set.index).join(`${index}`));

export const HEAVIEST = set.heaviest;

/** Message `index` of a shape, as long as a parser keeps a message. */
export const heaviest = (shape: string, index: number, length = 8192) => `${index}${shape.repeat(Math.floor((length - `${index}`.length) / shape.length))}`;

/** What a parser counts its table of the texts it saw once at, in bytes. */
const SEEN_BYTES = 4 * (1 << 15) + 128;

type Kept = { charge: number };

const isKept = (value: unknown): value is Kept => typeof value === 'object' && value !== null && 'source' in value && 'root' in value && 'charge' in value && typeof value.charge === 'number';

/**
 * What one parser keeps while `run` resolves through it, as the parser counts
 * it. A parser puts each message it keeps into a `Map`, counted in bytes
 * under `charge`, which is zero once the message made room (`gone`), and it
 * has a table of the texts it saw once from the first it saw; the method is
 * replaced only while `resolve` runs, so nothing the test runner keeps is
 * counted.
 */
export const watched = <T>({ resolve }: Parser.T, run: (kept: { resolve: Parser.T['resolve'], messages: () => number, gone: () => number, bytes: () => number }) => T) => {
  const put = Object.getOwnPropertyDescriptor(Map.prototype, 'set')!;
  const records: Kept[] = [];
  let resolving = false;

  Object.defineProperty(Map.prototype, 'set', {
    ...put,
    value(this: Map<unknown, unknown>, key: unknown, value: unknown) {
      if (resolving && isKept(value)) records[records.length] = value;

      return (put.value as typeof Map.prototype.set).call(this, key, value);
    },
  });

  const live = () => records.filter(({ charge }) => charge > 0);

  try {
    return run({
      resolve: (message, context) => {
        resolving = true;

        try {
          return resolve(message, context);
        } finally {
          resolving = false;
        }
      },
      messages: () => live().length,
      gone: () => records.length - live().length,
      bytes: () => live().reduce((bytes, { charge }) => bytes + charge, records.length ? SEEN_BYTES : 0),
    });
  } finally {
    Object.defineProperty(Map.prototype, 'set', put);
  }
};

// The runtime's collector, where it hands one over: Bun's own, or V8's.
const collect = (() => {
  const { Bun } = globalThis as { Bun?: { gc: (force: boolean) => void } };

  if (Bun) return () => Bun.gc(true);

  try {
    setFlagsFromString('--expose-gc');

    const gc: unknown = runInNewContext('gc');

    return typeof gc === 'function' ? gc as () => void : undefined;
  } catch {
    return undefined;
  }
})();

/**
 * The bytes the engine holds once it has collected what nothing reaches, or
 * `undefined` on a runtime that reports none.
 */
export const heap = () => {
  if (!collect) return undefined;

  collect();
  collect();

  return getHeapStatistics().used_heap_size;
};
