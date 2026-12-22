import type { Parser } from './types';
import { getModifierInput, lowered, MAX_NESTING, ownModifiers, ownValue, parsePlaceholder, scanner } from './utils';
import type { Segment } from './utils';

// A name a message writes is asked of a Map or a Set that holds no name of a
// message, never of an object: an engine may keep every text it reads a
// property by, in a table a message could fill with names that collide.
const KINDS: ReadonlyMap<string, Parser.SelectorKind> = new Map([['eq', 'select'], ['plural', 'plural'], ['ordinal', 'ordinal']]);

const COMPARISONS = ['ne', 'lt', 'lte', 'gt', 'gte'];

const CATEGORIES = ['zero', 'one', 'two', 'few', 'many', 'other'];

type Enclosing = readonly { param: string, branch: string }[];

type Frame = { from: number, to: number, depth: number, when: Enclosing };

// What an option key selects for, by the comparison its selection makes: two
// keys that select for the same are one to it, and the first of them answers.
// A key that selects for nothing has no identity.
const identity = (kind: Parser.SelectorKind, key: string): string | undefined => {
  if (kind === 'select') return lowered(key);

  const input = getModifierInput(key);

  if (input === undefined) return CATEGORIES.includes(key) ? key : undefined;

  return kind === 'plural' || Number.isInteger(input) ? String(input) : undefined;
};

// The most options compared pair by pair, which costs about what sorting them
// does, or less.
const FEW = 32;

// The first option of each identity, in the order written. Many are sorted
// rather than looked up: an engine may hash a text by a function anyone can
// compute, so a message could write keys that a Set searches one by one. The
// engine's own order tells whether any two are the same far sooner than one
// that also keeps where each was written.
const distinct = (options: readonly Segment[], identify: (key: string) => string | undefined) => {
  const ids = options.map(({ key }) => identify(key));

  if (ids.length <= FEW) return options.filter((_, at) => ids[at] !== undefined && ids.indexOf(ids[at]) === at);

  const sorted = ids.filter((id) => id !== undefined).sort();

  if (sorted.every((id, index) => index === 0 || id !== sorted[index - 1])) return options.filter((_, at) => ids[at] !== undefined);

  const met = ids.flatMap((id, at) => (id === undefined ? [] : [{ id, at }]));

  met.sort((a, b) => (a.id === b.id ? a.at - b.at : a.id < b.id ? -1 : 1));

  return met
    .filter(({ id }, index) => index === 0 || id !== met[index - 1].id)
    .sort((a, b) => a.at - b.at)
    .map(({ at }) => options[at]);
};

export const createSelectorExtractor: Parser.SelectorExtractorFactory = (options) => {
  const registered = new Set(Object.keys(ownModifiers(ownValue(options, 'customModifiers'))));

  const extract = (message: Parser.Value) => {
    const selectors: Parser.Selector[] = [];

    if (typeof message !== 'string') return selectors;

    const scan = scanner(message);
    const frames: Frame[] = [{ from: 0, to: message.length, depth: 1, when: [] }];

    for (let frame = frames.pop(); frame; frame = frames.pop()) {
      const { to, depth, when } = frame;
      const match = scan.next(frame.from, to);

      if (!match) continue;

      const [open, close] = match;
      const { key, modifier, options: declared, inlineDefault } = parsePlaceholder(message, open, close, scan.end);
      const name = modifier || (declared.length ? 'eq' : '');
      const hosted = registered.has(name);
      const kind = key === undefined || hosted ? undefined : KINDS.get(name);

      const answering = kind && distinct(declared, (option) => identity(kind, option));

      frames.push({ from: close, to, depth, when });

      if (key !== undefined && kind && answering) {
        selectors.push({
          param: key,
          kind,
          // Two keys of one text select for the same, so where every option
          // answers, no key is written twice.
          branches: (answering.length === declared.length ? declared : distinct(declared, (option) => option)).map((option) => option.key),
          ...(when.length ? { when: when.map((branch) => ({ ...branch })) } : {}),
        });
      }

      // A placeholder past the limit takes its fallback chain unread, and so
      // would every one it holds.
      if (depth === MAX_NESTING) continue;

      const read = answering ?? declared.filter(() => key !== undefined && (hosted || COMPARISONS.includes(name)));

      const held: Frame[] = read.map(({ key: branch, value: [from, end] }) => ({
        from,
        to: end,
        depth: depth + 1,
        when: key !== undefined && kind ? [...when, { param: key, branch }] : when,
      }));

      if (inlineDefault) held.push({ from: inlineDefault[0], to: inlineDefault[1], depth: depth + 1, when });

      // The last written goes in first, so that they are read as written.
      held.sort((a, b) => b.from - a.from);

      for (const each of held) frames.push(each);
    }

    return selectors;
  };

  return Object.assign(extract, { kinds: Object.freeze(['plural', 'ordinal', 'select'] as const) });
};
