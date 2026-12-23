import type { Modifier, Parser } from './types';
import { getModifierInput, ownModifiers, ownValue, parsePlaceholder, scanner } from './utils';
import type { Segment } from './utils';

export type { Modifier, Parser };

/**
 * What each built-in modifier narrows the value it is handed to. A modifier
 * that reads the value as text narrows it not at all and names nothing here,
 * because every value arrives as text (SPEC.md section 4) and so satisfies it.
 * The table is keyed by the registry, so a modifier this format gains is one
 * that stops compiling until it says what it reads.
 */
const NARROWED: Record<Modifier.DefaultKeys, readonly Parser.ParamKind[]> = {
  eq: [],
  ne: [],
  lt: ['number'],
  gt: ['number'],
  // The equality leg selects on text over every option before the numeric leg
  // is reached, so a value no numeric order accepts still selects one
  // (SPEC.md section 11.1).
  lte: ['number', 'string'],
  gte: ['number', 'string'],
  number: ['number'],
  currency: ['number'],
  // A signed millisecond delta relative to now, not a point in time.
  ago: ['number'],
  // Milliseconds since the epoch, and failing that text the host reads as a
  // date — which is what keeps a value authored as a date instance formattable.
  date: ['date', 'string'],
  plural: ['number'],
  // A whole number: a fraction is a value an ordinal cannot take, though the
  // kinds have no word for the difference.
  ordinal: ['number'],
};

// A name a message writes is asked of this Map, which holds no name of a
// message, never read as a property of the table above: an engine may keep
// every text it reads a property by, in a table a message could fill with
// names that collide. The typed object stays the source of truth, so a
// modifier this format gains still stops compiling until it says what it
// reads. This mirrors `selectors.ts`.
const NARROWED_KINDS = new Map(Object.entries(NARROWED));

// What one placeholder says about the key it names: the kinds it narrows the
// value to, the values it reads as the parameter's own, and whether it holds
// an inline default. Placeholders are grouped by key as the message is read,
// each key held to the few before it pair by pair; only once the distinct keys
// pass `FEW` are the drafts so far and every placeholder after them gathered as
// `Said` and grouped by sorting (below), so nothing a message supplies is ever
// stored as a Map key or a Set element.
type Said = { key: string, kinds: readonly Parser.ParamKind[], values: readonly string[], optional: boolean };

// The kinds the format narrows a value to are a fixed set, so a Set of them is
// read by a name of the format's own; the other two, a key and an option key,
// are the message's and are grouped by sorting instead.
type Draft = { key: string, kinds: Set<Parser.ParamKind>, values: string[], optional: boolean };

const kind = (kinds: readonly Parser.ParamKind[]): Parser.ParamKind | readonly Parser.ParamKind[] => {
  if (!kinds.length) return 'unknown';

  return kinds.length === 1 ? kinds[0] : kinds;
};

// The most strings compared pair by pair, which costs about what sorting them
// does, or less. Mirrors `selectors.ts`.
const FEW = 32;

// For each string, the position of the first string equal to it, in the order
// written. Nothing is keyed by a string the message supplies: an engine may
// keep every text it reads a Map key or a Set element by, in a table a message
// could fill with names that collide. So while the distinct strings are few,
// each is held to the ones before it pair by pair, which costs nothing a table
// a message fills would save; past `FEW` distinct, the whole is grouped by
// sorting, which tells equality sooner than such a table and never hashes a
// name. Many placeholders naming one key, as a deeply nested message does,
// stay on the cheap path. This mirrors `selectors.ts`.
const firstOf = (ids: readonly string[]): number[] => {
  const first = new Array<number>(ids.length);
  const reps: number[] = [];

  for (let at = 0; at < ids.length; at += 1) {
    let lead = -1;

    for (let r = 0; r < reps.length; r += 1) if (ids[reps[r]] === ids[at]) { lead = reps[r]; break; }

    if (lead >= 0) { first[at] = lead; continue; }
    if (reps.length >= FEW) return sortedFirst(ids);

    reps.push(at);
    first[at] = at;
  }

  return first;
};

const sortedFirst = (ids: readonly string[]): number[] => {
  const first = new Array<number>(ids.length);
  const order = ids.map((_, at) => at).sort((a, b) => (ids[a] === ids[b] ? a - b : ids[a] < ids[b] ? -1 : 1));

  for (let index = 0; index < order.length; index += 1) {
    const at = order[index];

    first[at] = index > 0 && ids[order[index - 1]] === ids[at] ? first[order[index - 1]] : at;
  }

  return first;
};

// Group the placeholders gathered once the distinct keys passed `FEW` into one
// draft per key, in the order the keys were first named: the first placeholder
// to name a key is found by sorting, never by a Map a message could fill, and
// reaches its draft by that position, a number, not by the key itself.
const group = (said: readonly Said[]): Draft[] => {
  const first = firstOf(said.map(({ key }) => key));
  const drafts: (Draft | undefined)[] = new Array(said.length);
  const order: Draft[] = [];

  for (let at = 0; at < said.length; at += 1) {
    const lead = first[at];
    let draft = drafts[lead];

    if (!draft) {
      draft = { key: said[at].key, kinds: new Set(), values: [], optional: false };
      drafts[lead] = draft;
      order.push(draft);
    }

    for (const each of said[at].kinds) draft.kinds.add(each);

    for (const each of said[at].values) draft.values.push(each);

    draft.optional ||= said[at].optional;
  }

  return order;
};

export const createExtractor: Parser.ExtractorFactory = (options) => {
  // A name a host registered its own modifier under no longer answers with
  // this format's, so what a message naming it says about its value is no
  // longer something the table above knows. The registry is read the way
  // resolution reads it: an entry that is not a modifier registers none.
  const registered = new Set(Object.keys(ownModifiers(ownValue(options, 'customModifiers'))));

  const narrowed = (modifier: string): readonly Parser.ParamKind[] => (registered.has(modifier) ? undefined : NARROWED_KINDS.get(modifier)) ?? [];

  // Only `eq` and the plural selections select on the value itself, so only
  // their keys are values the parameter takes: `ne`'s keys are what the value
  // must differ from, and an inequality's are thresholds it is ordered
  // against. A placeholder naming no modifier selects with `eq` too (SPEC.md
  // section 9.5). A plural selection's category keys are forms of the language
  // rather than values, so only its numbers are named — and of `ordinal`'s,
  // only the integers it can take (SPEC.md section 11.5).
  const exactly = (declared: readonly Segment[], takes: (input: number) => boolean) => declared.map(({ key }) => key).filter((key) => {
    const input = getModifierInput(key);

    return input !== undefined && takes(input);
  });

  const named = (modifier: string, declared: readonly Segment[]) => {
    const name = modifier || 'eq';

    if (registered.has(name)) return [];

    if (name === 'eq') return declared.map(({ key }) => key);

    if (name === 'plural') return exactly(declared, () => true);

    return name === 'ordinal' ? exactly(declared, Number.isInteger) : [];
  };

  return (message) => {
    if (typeof message !== 'string') return [];

    const scan = scanner(message);

    // An option value is the message's own text, so a placeholder written in
    // one names a parameter like any other (SPEC.md section 12). The outer
    // placeholder is written first and is drafted first, which is the order
    // the parameters come back in. The spans still to read wait on a stack
    // rather than in a call per level: nesting is not otherwise limited
    // (section 6, note 10), and a message nested deep enough must not take the
    // host's call stack down with it.
    const spans: [number, number][] = [[0, message.length]];

    // A key several placeholders name says what all of them say together, each
    // in the order it was first said. While the distinct keys are few, each
    // placeholder is grouped into its draft as it is read, its key held to the
    // drafts so far one by one — never looked up in a Map a message could fill.
    // Only once the distinct keys pass `FEW` are the drafts turned back into
    // `Said`, every placeholder after them gathered, and the whole grouped by
    // sorting (`group`), which tells equality without hashing a name either.
    const order: Draft[] = [];
    let said: Said[] | undefined;

    for (let span = spans.pop(); span; span = spans.pop()) {
      const [from, to] = span;
      const match = scan.next(from, to);

      if (!match) continue;

      const [open, close] = match;
      const { key, modifier, options, inlineDefault } = parsePlaceholder(message, open, close, scan.end);

      // A placeholder naming no key reads no payload entry, so it names no
      // parameter itself — what it writes in its options it still names.
      if (key !== undefined) {
        if (said) {
          said.push({ key, kinds: narrowed(modifier), values: named(modifier, options), optional: inlineDefault !== undefined });
        } else {
          let draft: Draft | undefined;

          for (let at = 0; at < order.length; at += 1) if (order[at].key === key) { draft = order[at]; break; }

          if (!draft && order.length >= FEW) {
            // The distinct keys have passed `FEW`: keep every draft so far and
            // gather the rest, to be grouped by sorting once the read is done.
            said = order.map((made) => ({ key: made.key, kinds: [...made.kinds], values: made.values, optional: made.optional }));
            said.push({ key, kinds: narrowed(modifier), values: named(modifier, options), optional: inlineDefault !== undefined });
          } else {
            if (!draft) {
              draft = { key, kinds: new Set(), values: [], optional: false };
              order.push(draft);
            }

            for (const each of narrowed(modifier)) draft.kinds.add(each);

            for (const each of named(modifier, options)) draft.values.push(each);

            draft.optional ||= inlineDefault !== undefined;
          }
        }
      }

      // The spans the placeholder holds message text in, read in the order
      // the message writes them and before the rest of the span: an option
      // and the inline default are one sequence of segments, and a parameter a
      // nested placeholder names comes back where the message names it.
      const held = [...options.map(({ value }) => value), ...(inlineDefault ? [inlineDefault] : [])].sort(([a], [b]) => a - b);

      spans.push([close, to]);

      for (let index = held.length - 1; index >= 0; index -= 1) spans.push(held[index]);
    }

    return (said ? group(said) : order).map((draft) => {
      const seen = firstOf(draft.values);
      const values = draft.values.filter((_, at) => seen[at] === at);

      return {
        name: draft.key,
        kind: kind([...draft.kinds]),
        ...(values.length ? { values } : {}),
        optional: draft.optional,
      };
    });
  };
};
