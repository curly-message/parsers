import type { Parser } from './types';
import { getModifierInput, lowered, MAX_NESTING, ownModifiers, ownValue, parsePlaceholder, scanner } from './utils';
import type { Segment } from './utils';

const KINDS: Readonly<Record<string, Parser.SelectorKind>> = { eq: 'select', plural: 'plural', ordinal: 'ordinal' };

const COMPARISONS = ['ne', 'lt', 'lte', 'gt', 'gte'];

const CATEGORIES = ['zero', 'one', 'two', 'few', 'many', 'other'];

type Enclosing = readonly { param: string, branch: string }[];

type Frame = { from: number, to: number, depth: number, when: Enclosing };

// What an option key selects for, by the comparison its selection makes: two
// keys that select for the same are one to it, and the first of them answers.
// A key that selects for nothing has no identity.
const identity = (kind: Parser.SelectorKind, key: string): string | number | undefined => {
  if (kind === 'select') return lowered(key);

  const input = getModifierInput(key);

  if (input === undefined) return CATEGORIES.includes(key) ? key : undefined;

  return kind === 'plural' || Number.isInteger(input) ? input : undefined;
};

const reachable = (kind: Parser.SelectorKind, options: readonly Segment[]) => {
  const met = new Set<string | number>();

  return options.filter(({ key }) => {
    const id = identity(kind, key);

    if (id === undefined || met.has(id)) return false;

    met.add(id);

    return true;
  });
};

export const createSelectorExtractor: Parser.SelectorExtractorFactory = (options) => {
  const registered = ownModifiers(ownValue(options, 'customModifiers'));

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
      const hosted = !!registered[name];
      const kind = key === undefined || hosted ? undefined : ownValue(KINDS, name) as Parser.SelectorKind | undefined;

      frames.push({ from: close, to, depth, when });

      if (key !== undefined && kind) {
        selectors.push({
          param: key,
          kind,
          branches: [...new Set(declared.map((option) => option.key))],
          ...(when.length ? { when: when.map((branch) => ({ ...branch })) } : {}),
        });
      }

      // A placeholder past the limit takes its fallback chain unread, and so
      // would every one it holds.
      if (depth === MAX_NESTING) continue;

      const read = kind ? reachable(kind, declared) : declared.filter(() => key !== undefined && (hosted || COMPARISONS.includes(name)));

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
