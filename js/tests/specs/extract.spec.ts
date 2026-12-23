import { describe, expect, it, vi } from 'vitest';
import { createExtractor, Parser } from '@curly-message/parser';
import { LINE_TERM } from '../../src/utils';
import { calls, READS } from '../calls';

const params = (message: any, options?: Parameters<Parser.ExtractorFactory>[0]) => createExtractor(options)(message);

const names = (message: string) => params(message).map(({ name }) => name);

const kinds = (message: string) => params(message).map(({ kind }) => kind);

describe('the parameters a message names', () => {
  it('names each key once, in the order the message first names it', () => {
    expect(names('{{b}} {{a}} {{b}}')).toEqual(['b', 'a']);
  });

  it('names nothing where the message carries no placeholder', () => {
    expect(params('Hello.')).toEqual([]);
  });

  it('names nothing where a placeholder names no key', () => {
    expect(params('{{:number}} {{ }} {{;a:1}}')).toEqual([]);
  });

  it('names a key the way the payload is keyed by it', () => {
    expect(names('{{a\\:b}} {{ spaced }} {{a\\ b}}')).toEqual(['a:b', 'spaced', 'a b']);
  });

  it('names the reserved `default` key like any other', () => {
    expect(params('{{default}}')).toEqual([{ name: 'default', kind: 'unknown', optional: false }]);
  });

  it('names a key spelled like a prototype member', () => {
    expect(names('{{toString}} {{__proto__}} {{constructor}}')).toEqual(['toString', '__proto__', 'constructor']);
  });

  it('names nothing for a message that is not text', () => {
    expect(params(undefined)).toEqual([]);
    expect(params(null)).toEqual([]);
    expect(params(42)).toEqual([]);
    expect(params({ a: '{{name}}' })).toEqual([]);
  });

  it('names nothing for braces no placeholder closes', () => {
    expect(params('{{a')).toEqual([]);
    expect(params('{a}')).toEqual([]);
    expect(params('\\{{a}}')).toEqual([]);
  });

  it('names nothing for a placeholder carrying a line terminator', () => {
    LINE_TERM.forEach((terminator) => {
      expect(params(`{{a${terminator}b}}`)).toEqual([]);
    });
  });

  it('names what both placeholders name where one holds another', () => {
    // An option value is message text, so a placeholder it holds is one the
    // message names a key through, in the order the message writes them.
    expect(names('{{n:eq; 1:you have {{x}}}}')).toEqual(['n', 'x']);
    expect(names('{{n:eq; 1:{{a}}; default:{{b}};}} {{c}}')).toEqual(['n', 'a', 'b', 'c']);
    expect(names('{{n; default:{{b}}; 1:{{a}}}}')).toEqual(['n', 'b', 'a']);
  });
  it('reads a message in time linear in how deep it nests', () => {
    const nested = (depth: number) => `${'{{v; a:'.repeat(depth)}x${'}}'.repeat(depth)}`;
    const reads = (depth: number) => calls(READS, () => params(nested(depth)));
    const shallow = reads(100);

    // Each level reads its own padding, which a level reading every level
    // below it multiplies sixteenfold when the depth quadruples.
    expect(shallow).toBeGreaterThanOrEqual(100);
    expect(reads(400)).toBeLessThan(shallow * 5);
  });
  it('reads a message nested deeper than a host lets a call recurse', () => {
    const depth = 100000;
    const keys = Array.from({ length: depth }, (_, level) => `k${level}`);
    const named = names(`${keys.map((key) => `{{${key}; a:`).join('')}x${';}}'.repeat(depth)}`);

    expect(named).toHaveLength(depth);
    expect(named.findIndex((name, level) => name !== keys[level])).toBe(-1);
  });
});

describe('what a parameter accepts', () => {
  it('narrows nothing where the modifier reads the value as text', () => {
    expect(kinds('{{a}} {{b:eq; 1:one}} {{c:ne; 1:one}}')).toEqual(['unknown', 'unknown', 'unknown']);
  });

  it('narrows a numeric comparison to a number', () => {
    expect(kinds('{{a:lt; 5:few}} {{b:gt; 5:many}}')).toEqual(['number', 'number']);
  });

  it('narrows an inequality that also matches text to either', () => {
    expect(kinds('{{a:lte; 5:few}} {{b:gte; 5:many}}')).toEqual([['number', 'string'], ['number', 'string']]);
  });

  it('narrows a formatting modifier to what it formats', () => {
    expect(kinds('{{a:number}} {{b:currency}} {{c:ago}} {{d:date}}')).toEqual(['number', 'number', 'number', ['date', 'string']]);
  });

  it('narrows a plural selection to a number', () => {
    expect(kinds('{{a:plural; one:A}} {{b:ordinal; one:B}}')).toEqual(['number', 'number']);
  });

  it('narrows nothing for a modifier nobody registered', () => {
    expect(kinds('{{a:nosuch}} {{b:toString}} {{c:constructor}}')).toEqual(['unknown', 'unknown', 'unknown']);
  });

  it('says what every placeholder naming the key says together', () => {
    expect(kinds('{{a}} {{a:number}}')).toEqual(['number']);
    expect(kinds('{{a:number}} {{a:date}}')).toEqual([['number', 'date', 'string']]);
    expect(kinds('{{a:number}} {{a:currency}}')).toEqual(['number']);
  });
});

describe('the values a message names', () => {
  it('lists the option keys an equality selects among', () => {
    expect(params('{{a:eq; yes:Y; no:N}}')).toEqual([{ name: 'a', kind: 'unknown', values: ['yes', 'no'], optional: false }]);
  });

  it('lists them for a placeholder that names no modifier', () => {
    expect(params('{{a; yes:Y; no:N}}')[0]?.values).toEqual(['yes', 'no']);
  });

  it('reads an option that names no value as its own key', () => {
    expect(params('{{a; yes; no}}')[0]?.values).toEqual(['yes', 'no']);
  });

  it('lists a key the way the message compares it', () => {
    expect(params('{{a; y\\:z:Y; \\ pad\\ :P}}')[0]?.values).toEqual(['y:z', ' pad ']);
  });

  it('lists the numbers a plural selection selects for, and none of its categories', () => {
    expect(params('{{a:plural; 0:none; one:A; 1e3:K; 1,000:G; other:B}}')[0]?.values).toEqual(['0', '1e3']);
    expect(params('{{a:plural; one:A; few:B; other:C}}')[0]).not.toHaveProperty('values');
  });

  it('lists only the integers of an ordinal, the only numbers it can take', () => {
    expect(params('{{a:ordinal; 1:first; 1.5:half; 2:second; other:th}}')[0]?.values).toEqual(['1', '2']);
  });

  it('never lists the inline default', () => {
    expect(params('{{a; yes:Y; default:N}}')[0]?.values).toEqual(['yes']);
  });

  it('lists nothing where the keys are not values of the parameter', () => {
    expect(params('{{a:ne; yes:Y}}')[0]).not.toHaveProperty('values');
    expect(params('{{a:lt; 5:few}}')[0]).not.toHaveProperty('values');
    expect(params('{{a:gte; 5:many}}')[0]).not.toHaveProperty('values');
    expect(params('{{a:number; 5:five}}')[0]).not.toHaveProperty('values');
    expect(params('{{a:nosuch; 5:five}}')[0]).not.toHaveProperty('values');
  });

  it('lists what every placeholder naming the key lists together', () => {
    expect(params('{{a; yes:Y}} {{a:eq; no:N; yes:Y}}')[0]?.values).toEqual(['yes', 'no']);
  });

  it('lists them in time linear in how many placeholders name the key', () => {
    const message = (count: number) => Array.from({ length: count }, (_, index) => `{{v; k${index}}}`).join('');
    const pushed = (count: number) => calls([[Array.prototype, 'push']], () => params(message(count)));
    const few = pushed(200);

    // Each placeholder pushes once what it lists; none carries over and
    // re-pushes every value listed before it, so quadrupling the count does
    // not multiply the work sixteenfold. (Few distinct keys are grouped pair
    // by pair as the message is read; past that, as at these counts, they are
    // grouped by sorting once at the end — never by a per-key structure a
    // message fills.)
    expect(few).toBeGreaterThanOrEqual(200);
    expect(pushed(800)).toBeLessThan(few * 8);
  });
});

describe('whether the message states a fallback', () => {
  it('reports a parameter the message expects', () => {
    expect(params('{{a}}')[0]?.optional).toBe(false);
  });

  it('reports a parameter the placeholder declares a default for', () => {
    expect(params('{{a; default:none}}')[0]?.optional).toBe(true);
    expect(params('{{a; default:}}')[0]?.optional).toBe(true);
    expect(params('{{a; default}}')[0]?.optional).toBe(true);
  });

  it('reports it where any placeholder naming the key declares one', () => {
    expect(params('{{a}} {{a; default:none}}')[0]?.optional).toBe(true);
  });

  it('reads only the lowercase spelling as a default', () => {
    expect(params('{{a; Default:none}}')[0]?.optional).toBe(false);
  });
});

describe('a host that registered its own modifiers', () => {
  const custom = { customModifiers: { shout: ({ value }: { value: string }) => value.toUpperCase() } };

  it('narrows nothing for a name the host registered', () => {
    expect(params('{{a:shout}}', custom)[0]?.kind).toBe('unknown');
    expect(params('{{a:shout; x:1}}', custom)[0]).not.toHaveProperty('values');
  });

  it('stops reading a built-in name the host replaced', () => {
    const replaced = { customModifiers: { number: ({ value }: { value: string }) => value } };

    expect(params('{{a:number}}', replaced)[0]?.kind).toBe('unknown');
  });

  it('stops listing option keys where the host replaced the equality', () => {
    const replaced = { customModifiers: { eq: ({ value }: { value: string }) => value } };

    expect(params('{{a; yes:Y}}', replaced)[0]).not.toHaveProperty('values');
    expect(params('{{a:eq; yes:Y}}', replaced)[0]).not.toHaveProperty('values');
  });

  it('stops reading a plural selection the host replaced', () => {
    const replaced = { customModifiers: { plural: ({ value }: { value: string }) => value } };

    expect(params('{{a:plural; 0:none; one:A}}', replaced)[0]).toEqual({ name: 'a', kind: 'unknown', optional: false });
  });

  it('reads a registry entry that is not a modifier as registering nothing', () => {
    const broken = { customModifiers: { number: 'not a modifier' } } as any;

    expect(params('{{a:number}}', broken)[0]?.kind).toBe('number');
  });

  it('reads no options at all where the host registered none', () => {
    expect(params('{{a:number}}', {})[0]?.kind).toBe('number');
    expect(params('{{a:number}}', undefined)[0]?.kind).toBe('number');
  });

  // An engine may keep every text it reads a property by in a table a message
  // could fill with names that collide, so a message naming many modifiers
  // that land in one bucket would make each name cost a scan of all before it.
  // The name is asked of the registered Set and the NARROWED_KINDS Map
  // instead, neither holding a name of a message. Mirrors selectors.ts. No
  // host registry and a narrowed kind, so the counts are exact: `narrowed`
  // asks the Set once and the Map once, `named` asks the Set once and the Map
  // not at all. A revert of either read in either function moves a count.
  it('asks the registry for the name of a modifier, never reads it as a property', () => {
    const has = vi.spyOn(Set.prototype, 'has');
    const get = vi.spyOn(Map.prototype, 'get');
    const asked = (calls: unknown[][], name: string) => calls.filter(([value]) => value === name).length;

    try {
      params('{{n:number}}', {});

      // `narrowed` and `named` each ask the Set whether a host took `number`.
      expect(asked(has.mock.calls, 'number')).toBe(2);
      // `narrowed` alone asks the Map what kind `number` narrows a value to.
      expect(asked(get.mock.calls, 'number')).toBe(1);
    } finally {
      get.mockRestore();
      has.mockRestore();
    }
  });
});

describe('a key or an option key a message writes', () => {
  // An engine may keep every text it reads a Map key or a Set element by in a
  // table a message could fill with names that collide, so a message naming
  // many keys that land in one bucket would make each cost a scan of all
  // before it. A key a parameter is named by, and an option key a value is
  // read from, are grouped by sorting instead and reached by a position, a
  // number, never stored in a Map or a Set. Mirrors selectors.ts. The only
  // Map or Set reads are of a modifier's name, the subject of the test above.
  const stored = (name: string, run: () => void) => {
    const spies = [vi.spyOn(Map.prototype, 'set'), vi.spyOn(Map.prototype, 'get'), vi.spyOn(Set.prototype, 'add'), vi.spyOn(Set.prototype, 'has')];

    try {
      run();

      return spies.some((spy) => spy.mock.calls.some(([value]) => value === name));
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  };

  it('groups the key of a parameter by sorting, never stores it in a Map or a Set', () => {
    // A key that repeats, so the grouping has something to group.
    const keys = ['alpha', 'beta', 'gamma', 'delta'];

    for (const key of keys) expect(stored(key, () => params('{{alpha}}{{beta}}{{gamma}}{{alpha}}{{delta}}', {}))).toBe(false);
  });

  it('collects the values of a parameter by sorting, never stores an option key in a Map or a Set', () => {
    // An option key that repeats, so the dedup has something to drop.
    const options = ['foo', 'bar', 'baz'];

    for (const option of options) expect(stored(option, () => params('{{v:eq; foo:1; bar:2; foo:3; baz:4}}', {}))).toBe(false);
  });
});

describe('grouping more distinct keys or values than the pairwise threshold', () => {
  // Few distinct keys (up to 32) are grouped pair by pair as the message is
  // read; past that the drafts so far are gathered and the whole is grouped by
  // sorting. That sorting path carries its own dedup and first-seen ordering,
  // which the small messages elsewhere never reach, so a defect in it would go
  // unseen. These exercise it with 50 distinct, above the threshold, each with
  // one repetition for the grouping to collapse: a sorting path that loses or
  // doubles an entry, or reorders them, fails here.
  const names = (count: number) => Array.from({ length: count }, (_, index) => `k${index}`);

  it('groups the keys and lists each once, in the order first named', () => {
    const keys = names(50);
    const message = `${keys.map((key) => `{{${key}}}`).join('')}{{${keys[0]}}}`;

    expect(params(message).map((parameter) => parameter.name)).toEqual(keys);
  });

  it('dedupes the values of one parameter, in the order first written', () => {
    const values = names(50);
    const message = `{{a:eq; ${values.map((value) => `${value}:x`).join('; ')}; ${values[0]}:x}}`;

    expect(params(message)[0]?.values).toEqual(values);
  });
});
