import { describe, expect, it, vi } from 'vitest';
import { createParser, createSelectorExtractor, Modifier, Parser } from '@curly-message/parser';
import { calls, READS } from '../calls';
import cases from '../data/selectors.json';
import { MAX_NESTING } from '../../src/utils';

type Case = {
  name: string;
  message: string;
  registered: readonly string[];
  selectors: readonly (Parser.Selector & { when: NonNullable<Parser.Selector['when']> })[];
};

const CASES = cases as Case[];

// Reads everything a modifier is handed, so what its options and its default
// hold is resolved.
const reader: Modifier.T = ({ options, defaultValue }) => options.map(({ value }) => value).join('') + defaultValue;

const registry = (names: readonly string[]) => Object.fromEntries(names.map((name) => [name, reader]));

const select = (message: any, registered: readonly string[] = []) => createSelectorExtractor({ customModifiers: registry(registered) })(message);

const params = (message: any, options?: any) => createSelectorExtractor(options)(message).map(({ param }) => param);

// The keys one resolution asks the payload for.
const asked = (message: string, registered: readonly string[], locale: string, payload: Record<string, unknown>) => {
  const keys = new Set<PropertyKey>();
  const watched = new Proxy(payload, {
    getOwnPropertyDescriptor: (target, key) => {
      keys.add(key);

      return Reflect.getOwnPropertyDescriptor(target, key);
    },
  });

  createParser({ customModifiers: registry(registered) }).resolve(message, { payload: watched, locale });

  return keys;
};

// Between them the two locales give every category of both kinds, and a
// number of each category that is none of the exact keys a case writes.
const LOCALES = ['cy', 'ru'];
const NUMBERS = Array.from({ length: 130 }, (_, index) => index);

const chosen = (selectors: readonly Parser.Selector[], { param, branch }: { param: string, branch: string }, locale: string) => {
  const enclosing = selectors.find((each) => each.param === param && each.branches.includes(branch))!;

  if (enclosing.kind === 'select' || branch.trim() !== '' && !Number.isNaN(Number(branch))) return branch;

  const rules = new Intl.PluralRules(locale, { type: enclosing.kind === 'plural' ? 'cardinal' : 'ordinal' });

  return NUMBERS.find((number) => rules.select(number) === branch && !enclosing.branches.some((key) => key.trim() !== '' && Number(key) === number));
};

// Payloads that select each branch a selection stands in. A key they do not
// give is absent, so an inline default is reached, or given, so a host's
// modifier is called.
const payloads = (selectors: readonly Parser.Selector[], { when = [] }: Parser.Selector, others: readonly string[]) => LOCALES.flatMap((locale) => {
  const pinned = when.map((branch) => [branch.param, chosen(selectors, branch, locale)] as const);

  if (pinned.some(([, value]) => value === undefined)) return [];

  return [[], others].map((given) => ({ locale, payload: { ...Object.fromEntries(given.map((key) => [key, 'none of them'])), ...Object.fromEntries(pinned) } }));
});

describe('the selections a message makes', () => {
  it.each(CASES)('$name', ({ message, registered, selectors }) => {
    expect(select(message, registered)).toEqual(selectors.map(({ when, ...selector }) => (when.length ? { ...selector, when } : selector)));
  });

  it('leaves `when` out rather than empty', () => {
    expect(Object.keys(select('{{n:plural; one:x}}')[0])).toEqual(['param', 'kind', 'branches']);
  });

  it.each([undefined, null, 42, true, {}, [], ['{{n:plural; one:x}}'], { toString: () => '{{n:plural; one:x}}' }, Symbol('a')])('are none where the message is %o', (message) => {
    expect(select(message)).toEqual([]);
  });

  it('reads the message alone, whatever else it is handed', () => {
    const extract = createSelectorExtractor() as (...args: unknown[]) => unknown;

    expect(extract('{{n:plural; one:x}}', { locale: 'en', payload: { n: 1 } })).toEqual([{ param: 'n', kind: 'plural', branches: ['one'] }]);
  });

  it('are read afresh on each call, and one answer shares nothing a caller can change with another', () => {
    const message = '{{a; x:{{b; y:{{c; z:1}} {{d; z:1}}}}}}';
    const extract = createSelectorExtractor();
    const expected = structuredClone(extract(message));
    const [, , third, ...rest] = extract(message) as any[];

    third.when[0].param = 'changed';
    third.when.pop();
    third.branches.push('changed');

    expect(rest).toEqual(expected.slice(3));
    expect(extract(message)).toEqual(expected);
  });

  it('names every kind the format has, whatever the options register', () => {
    const { kinds } = createSelectorExtractor({ customModifiers: registry(['plural', 'eq']) });

    expect(kinds).toEqual(['plural', 'ordinal', 'select']);
    expect(Object.isFrozen(kinds)).toBe(true);
  });
});

describe('the registry an extractor is built from', () => {
  it('is read as the parser reads it: own enumerable functions', () => {
    const message = '{{n:plural; one:x}}';
    const hidden = Object.defineProperty({}, 'plural', { value: reader, enumerable: false });

    expect(params(message, { customModifiers: { plural: reader } })).toEqual([]);
    expect(params(message, { customModifiers: { plural: 'text' } })).toEqual(['n']);
    expect(params(message, { customModifiers: Object.create({ plural: reader }) })).toEqual(['n']);
    expect(params(message, { customModifiers: hidden })).toEqual(['n']);
    expect(params(message, Object.create({ customModifiers: { plural: reader } }))).toEqual(['n']);
    expect(params(message, null)).toEqual(['n']);
  });

  it('is read once, when the extractor is built, and no entry of it is called', () => {
    let called = 0;
    const customModifiers: Record<string, Modifier.T> = { host: () => { called += 1; } };
    const extract = createSelectorExtractor({ customModifiers });

    customModifiers.plural = reader;

    expect(extract('{{n:plural; one:{{v:host; a:x}}}}')).toHaveLength(1);
    expect(called).toBe(0);
  });

  it('is read as empty where it raises', () => {
    const raising = new Proxy({}, { ownKeys: () => { throw new Error('no'); } });

    expect(params('{{n:plural; one:x}}', { customModifiers: raising })).toEqual(['n']);
  });
});

describe('a selection the extractor reports', () => {
  // Which options an inequality reads turns on an order between thresholds,
  // which `when` does not state.
  const reachable = CASES.filter(({ message, selectors }) => selectors.length && !/:(?:ne|lte?|gte?);/.test(message));

  it.each(reachable)('is one a resolution can perform: $name', ({ message, registered }) => {
    const selectors = select(message, registered);
    const others = [...message.matchAll(/\{\{(\w+):/g)].map(([, key]) => key);

    for (const selector of selectors) {
      const read = payloads(selectors, selector, others).some(({ locale, payload }) => asked(message, registered, locale, payload).has(selector.param));

      expect(read, `${selector.param} of ${message}`).toBe(true);
    }
  });

  // A seeded generator, so a failure reproduces.
  const random = (seed: number) => () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;

    return seed / 0x80000000;
  };

  // No timeout: the test asserts what is read, not how long 3 000 resolutions
  // take.
  it('is every one a resolution performs', () => {
    const KEYS = ['one', 'two', 'few', 'other', 'One', '1', '1.0', '2', '-0', '0', '1.5', 'x', 'X', ' ', 'default'];
    const MODIFIERS = ['', 'eq', 'plural', 'ordinal', 'ne', 'lt', 'gte', 'number', 'nobody', 'host'];
    let performed = 0;

    for (let seed = 1; seed <= 500; seed += 1) {
      const next = random(seed);
      const pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)];
      const selecting: string[] = [];
      const every: string[] = [];

      // Each placeholder names a key of its own, so a read of the key is a
      // read of the placeholder. None stands past the nesting limit, where the
      // key is read and the selection refused.
      const write = (depth: number): string => Array.from({ length: 1 + Math.floor(next() * 2) }, () => {
        if (depth > MAX_NESTING || next() < 0.1) return 'text';

        const key = `p${every.length}`;
        const modifier = pick(MODIFIERS);

        every.push(key);
        if (['', 'eq', 'plural', 'ordinal'].includes(modifier)) selecting.push(key);

        const options = Array.from({ length: 1 + Math.floor(next() * 3) }, () => `${pick(KEYS)}:${next() < 0.6 ? write(depth + 1) : 'x'};`);

        // An option at least, since one that writes only defaults selects nothing.
        return `{{${key}${modifier && `:${modifier}`}; z:x; ${options.join(' ')}}}`;
      }).join(' ');

      const message = write(1);
      const reported = new Set(select(message, ['host']).map(({ param }) => param));

      for (let round = 0; round < 6; round += 1) {
        const payload = Object.fromEntries(every.filter(() => next() < 0.85).map((key) => [key, pick([0, 1, 2, 3, 1.5, 21, '1', 'x', 'One', 'other'])]));
        const read = asked(message, ['host'], pick(['en', ...LOCALES]), payload);

        for (const key of selecting) {
          if (!read.has(key)) continue;

          performed += 1;
          if (!reported.has(key)) throw new Error(`seed ${seed}: ${key} of ${message} is read and not reported`);
        }
      }
    }

    expect(performed).toBeGreaterThan(1000);
  }, 0);
});

describe('what reading the selections costs', () => {
  const nested = (levels: number) => '{{v; default:'.repeat(levels) + '{{n:plural; one:x}}' + '}}'.repeat(levels);
  const wide = (options: number) => `{{n:plural; ${Array.from({ length: options }, (_, key) => `${key}:{{g; a:x}};`).join(' ')}}}`;

  it('reads a message nested past any call stack', () => {
    expect(params(nested(20000))).toEqual([]);
    expect(params('{{n:plural; one:'.repeat(20000) + '}}'.repeat(20000))).toHaveLength(8);
  });

  it('reads every option of a wide selection', () => {
    expect(params(wide(100000))).toHaveLength(100001);
  });

  it.each([['nested', nested], ['wide', wide]])('reads a %s message in proportion to its length, not to its square', (_, build) => {
    const cost = (size: number) => calls(READS, () => params(build(size)));

    expect(cost(4000)).toBeLessThan(2.2 * cost(2000));
  });

  it.each([1, 10, 11, 100])('reads the first of the options that select for the same, %i written twice', (length) => {
    const keys = Array.from({ length }, (_, at) => `${(at * 7) % length}`);
    const twice = [...keys.map((key) => `${key}:{{a${key}}};`), 'odd:{{b}};', ...keys.map((key) => `${key}.0:{{b; x:y;}};`), ...keys.map((key) => `${key}:{{b; x:y;}};`)];

    expect(createSelectorExtractor()(`{{n:plural; ${twice.join(' ')}}}`)).toEqual([
      { param: 'n', kind: 'plural', branches: [...keys, 'odd', ...keys.map((key) => `${key}.0`)] },
    ]);
  });

  // An engine may hash a number or a text by a function anyone can compute, so
  // keys a message writes could all fall into one bucket, each searched
  // through all before it.
  it('looks no option up in a hash table', () => {
    const lookups = [
      vi.spyOn(Set.prototype, 'add'),
      vi.spyOn(Set.prototype, 'has'),
      vi.spyOn(Map.prototype, 'get'),
      vi.spyOn(Map.prototype, 'has'),
      vi.spyOn(Map.prototype, 'set'),
    ];

    try {
      expect(params('{{n:plural; 1234567:a; 1234567.0:b;}}{{n:ordinal; 1234567:a;}}{{n; 1234567:a;}}')).toHaveLength(3);
      expect(params(`{{n:plural; ${Array.from({ length: 100 }, (_, at) => `1234567${at}:a; 1234567${at}.0:b;`).join(' ')}}}`)).toHaveLength(1);

      const looked = lookups.flatMap(({ mock }) => mock.calls.map(([value]) => String(value)));

      expect(looked.filter((value) => value.includes('1234567'))).toEqual([]);
    } finally {
      for (const lookup of lookups) lookup.mockRestore();
    }
  });

  it('asks a Set and a Map for the name of a modifier', () => {
    const lookups = [vi.spyOn(Set.prototype, 'has'), vi.spyOn(Map.prototype, 'get')];

    try {
      createSelectorExtractor({ customModifiers: { host: () => '' } })('{{n:unknown; a:b;}}');

      for (const { mock } of lookups) expect(mock.calls.filter(([value]) => value === 'unknown')).toHaveLength(1);
    } finally {
      for (const lookup of lookups) lookup.mockRestore();
    }
  });
});
