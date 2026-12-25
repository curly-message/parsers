import { describe, expect, it, vi } from 'vitest';
import { createParser, Modifier, Parser, Report } from '@curly-message/parser';
import { getDateInput, getModifierInput, isBlank, isBlankAt, LINE_TERM } from '../../src/utils';
import { calls, READS as UNIT_READS } from '../calls';
import { MESSAGES } from '../data';

const defaultLocale = 'en';
const altLocale = 'cs';

const message = (locale: string, id: string) => {
  const [namespace, ...path] = id.split('.');

  return MESSAGES[locale]?.[namespace]?.[path.join('.')];
};

// What a host formatter was asked for while `run` ran: the locale and the
// options of each construction, copied as plain data, including one the host
// refused.
const built = (name: 'NumberFormat' | 'DateTimeFormat' | 'RelativeTimeFormat' | 'PluralRules', run: () => void) => {
  const Original = Intl[name] as unknown as new (locale?: unknown, options?: object) => object;
  const asked: unknown[][] = [];

  Object.assign(Intl, {
    [name]: class extends Original {
      constructor(locale?: unknown, options?: object) {
        asked.push([locale, { ...options }]);
        super(locale, options);
      }
    },
  });

  try {
    run();
  } finally {
    Object.assign(Intl, { [name]: Original });
  }

  return asked;
};

const askedForCategories = (run: () => void) => built('PluralRules', run);

// The host formatters `run` formatted or selected with, one entry for each use,
// so that one used twice is the same object twice.
const used = (name: 'NumberFormat' | 'DateTimeFormat' | 'RelativeTimeFormat' | 'PluralRules', run: () => void) => {
  const { prototype } = Intl[name] as unknown as { prototype: object };
  const member = name === 'PluralRules' ? 'select' : 'format';
  const original = Object.getOwnPropertyDescriptor(prototype, member)!;
  const seen: object[] = [];

  Object.defineProperty(prototype, member, original.get
    ? { ...original, get(this: object) { seen.push(this); return original.get!.call(this); } }
    : { ...original, value(this: object, ...args: unknown[]) { seen.push(this); return (original.value as (...args: unknown[]) => unknown).apply(this, args); } });

  try {
    run();
  } finally {
    Object.defineProperty(prototype, member, original);
  }

  return seen;
};

const defaultParser = createParser({
  customModifiers: {
    test: ({ value }) => value,
  },
});

const resolverFor = <P = Parser.PayloadDefault>(locale: string, { resolve }: Parser.T = defaultParser) => (id: string, payload?: Parser.Payload<P>, props?: Parser.Context['props']): string => resolve(message(locale, id), { payload, props, locale, id });

// Four values no conversion can describe: `JSON.stringify` raises on the
// circular one and on the one whose own read raises, `String` raises on the
// class instance, which its prototype keeps off the JSON path, and the last
// serializes to nothing at all.
const circular: Record<string, unknown> = {};

circular.self = circular;

class Opaque {
  toString(): string {
    throw new Error('NO TEXT');
  }
}

const raisingRead = { get a(): never { throw new Error('TO STRING FAILURE'); } };
const noDescription = { toJSON: () => undefined };

// A context whose payload refuses to be read. That is the call's own defect
// rather than a placeholder's, so it is reported against the whole message --
// the one excerpt nothing but the bound holds the length of.
const refusing = { get payload(): never { throw new Error('PAYLOAD FAILURE'); } };

// A message nesting the stated number of levels, each selecting the option
// that holds the next. The innermost declares a fallback, so a level the
// nesting limit refuses is visible as the chain it takes.
const nest = (levels: number): string => (levels <= 1 ? '{{v; a:settled; default:fallback;}}' : `{{v; a:${nest(levels - 1)};}}`);

// A value long enough to spend the read budget whole, on a placeholder that
// selects nothing from it, so what reaches the output is two characters.
const READS = '{{v:eq; nomatch:X; default:ok}}';

// What a caller reads when somebody else has written to the prototype every
// object inherits from. The name is removed again whatever the read does, so
// one test's pollution never reaches the next.
const polluted = (name: string, value: any, read: () => string) => {
  const proto = Object.prototype as any;

  proto[name] = value;

  try {
    return read();
  } finally {
    delete proto[name];
  }
};

// A parser whose modifiers keep what they are handed and read it from another
// placeholder. `x-keep` and its two variants put an option value, a default or
// a whole input on a stack and answer `k`; `x-read` takes the last one off and
// answers its text, or `e` where nothing is kept, so a message of n keeping
// placeholders followed by one reading placeholder reads n values, each from
// inside the one before it. `deepest` is how many of those reads were ever in
// progress at once. The `spare` is an input kept outside that stack, `full`
// writes a message that renders `innermost` with 32 of those reads in
// progress, and a test adds the modifiers and the report handler it needs.
const keeping = (customModifiers: Modifier.CustomModifiers = {}, onReport: Parser.OnReport = () => {}) => {
  type Input = Parameters<Modifier.T>[0];

  const reports: Report[] = [];
  const kept: { readonly value: string }[] = [];
  let spare: Input | undefined;
  let reading = 0;
  let deepest = 0;

  const { resolve } = createParser({
    customModifiers: {
      'x-keep': ({ options }) => { kept.push(options[0]); return 'k'; },
      'x-keep-default': (input) => { kept.push({ get value() { return input.defaultValue; } }); return 'k'; },
      'x-keep-input': (input) => { kept.push({ get value() { return input.options[0].value; } }); return 'k'; },
      'x-read': () => {
        const slot = kept.pop();

        if (!slot) return 'e';

        reading += 1;
        deepest = Math.max(deepest, reading);

        try {
          return slot.value;
        } finally {
          reading -= 1;
        }
      },
      'x-own': ({ options, defaultValue }) => `${options[0].value}${defaultValue}`,
      'x-own-after': (input) => `${input.options[0].value}${input.defaultValue}`,
      'x-value': ({ value }) => value,
      'x-raise': () => { throw new Error('MODIFIER FAILURE'); },
      'x-spare': (input) => { spare = input; return ''; },
      'x-spare-own': (input) => { spare = input; void input.options[0].value; return undefined; },
      'x-read-spare': () => spare?.options[0].value,
      'x-read-spare-default': () => spare?.defaultValue,
      ...customModifiers,
    },
    onReport: (report) => { reports.push(report); onReport(report); },
  });

  return {
    resolve: (text: string, context: Parser.Context) => { kept.length = 0; return resolve(text, context); },
    reports,
    deepest: () => deepest,
    left: () => kept.length,
    spare: () => spare,
    full: (innermost: string) => `{{x:x-keep; o:${innermost}}}${'{{x:x-keep; o:{{x:x-read}}}}'.repeat(31)}{{x:x-read}}`,
  };
};

// The format's whitespace class (SPEC.md section 6). Every member is written as
// an escape: a literal invisible code point is invisible to review and to a
// diff.
const WHITESPACE = [
  '\u0009', '\u000a', '\u000b', '\u000c', '\u000d', '\u0020', '\u00a0', '\u1680',
  '\u2000', '\u2001', '\u2002', '\u2003', '\u2004', '\u2005', '\u2006', '\u2007',
  '\u2008', '\u2009', '\u200a', '\u2028', '\u2029', '\u202f', '\u205f', '\u3000',
  '\ufeff',
];

// The four the class shares with `line-term`, which a placeholder holds in no
// position (section 6, note 1), so only the rest reach the trimming rules.
const LINE_TERMINATORS = ['\u000a', '\u000d', '\u2028', '\u2029'];

const PLACEHOLDER_WHITESPACE = WHITESPACE.filter((character) => !LINE_TERMINATORS.includes(character));

// A code point as the label a specification writes it under, so a failure
// names the character instead of printing it invisibly.
const codePoint = (character: string) => `U+${character.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`;

// Code points some other notion of whitespace reaches for and this class does
// not: U+0085, which Unicode's White_Space property holds; U+001C-U+001F, which
// Python's `str.isspace` holds; U+180E, which White_Space held until UCD 6.3.0;
// and six more that only look blank.
const NOT_WHITESPACE = [
  '\u0085', '\u001c', '\u001d', '\u001e', '\u001f', '\u180e', '\u200b', '\u2060',
  '\u061c', '\u00ad', '\u3164', '\u2800',
];

describe('parser', () => {
  it('resolves to nothing where the catalogue holds no message', () => {
    const resolve = resolverFor<{ value?: any }>(defaultLocale);

    expect(resolve('common.undefined')).toBe('');
  });
  it('resolves every message to a string', () => {
    const { resolve } = defaultParser;

    expect(resolve(42)).toBe('42');
    expect(resolve(null)).toBe('null');
    expect(resolve(true)).toBe('true');
    expect(resolve(undefined)).toBe('');
  });
  it('a message carrying no placeholder resolves to its own text', () => {
    const resolve = resolverFor<{ value?: any }>(defaultLocale);

    expect(resolve('common.no_placeholder')).toBe('NO_PLACEHOLDER');
  });
  it('placeholders work', () => {
    const resolve = resolverFor<{ value?: any }>(defaultLocale);

    expect(resolve('common.placeholder', { value: 'TEST_VALUE' })).toBe('VALUES: TEST_VALUE, TEST_VALUE, TEST_VALUE, TEST_VALUE');
  });
  it('a placeholder a payload value spells is text the output carries', () => {
    const resolve = resolverFor<{ value?: any, another: string }>(defaultLocale);

    expect(resolve('common.placeholder', { value: 'TEST_{{another}}', another: 'VALUE' })).toBe('VALUES: TEST_{{another}}, TEST_{{another}}, TEST_{{another}}, TEST_{{another}}');
  });
  it('an inline default fills a placeholder whose key the payload does not carry', () => {
    const resolve = resolverFor<{ value?: any }>(defaultLocale);

    expect(resolve('common.placeholder_default')).toBe('VALUES: DEFAULT_VALUE, DEFAULT_VALUE, DEFAULT_VALUE, DEFAULT_VALUE');
  });
  it('the payload\'s `default` fills a placeholder whose key it does not carry', () => {
    const resolve = resolverFor<{ value?: any }>(defaultLocale);

    expect(resolve('common.placeholder', { default: 'DYNAMIC_DEFAULT_VALUE' })).toBe('VALUES: DYNAMIC_DEFAULT_VALUE, DYNAMIC_DEFAULT_VALUE, DYNAMIC_DEFAULT_VALUE, DYNAMIC_DEFAULT_VALUE');
  });
  it('reads a falsy own `default` as present', () => {
    const { resolve } = defaultParser;

    expect(resolve('{{count}}', { payload: { default: 0 } })).toBe('0');
    expect(resolve('{{count}}', { payload: { default: '' } })).toBe('');
    expect(resolve('{{count}}', { payload: { default: false } })).toBe('false');
    expect(resolve('{{count:number}}', { payload: { count: 'not a number', default: 0 }, locale: 'en' })).toBe('0');
    expect(resolve('{{count; default:INLINE}}', { payload: { default: 0 } })).toBe('0');
  });
  it('an own payload `default` overrides an inline one', () => {
    const { resolve } = defaultParser;

    expect(resolve('{{count; default:INLINE}}', { payload: {} })).toBe('INLINE');
    expect(resolve('{{count; default:INLINE}}', { payload: { default: 'PAYLOAD' } })).toBe('PAYLOAD');
    expect(resolve('{{count; default:INLINE}}', { payload: { count: 7, default: 'PAYLOAD' } })).toBe('7');
    expect(resolve('Hi {{name; default:friend}}, you have {{count; default:no}} messages', { payload: { name: 'Ann', default: '-' } })).toBe('Hi Ann, you have - messages');

    const inherited = Object.create({ default: 'INHERITED' });

    expect(resolve('{{count; default:INLINE}}', { payload: inherited })).toBe('INLINE');
  });
  it('a payload value reaches a placeholder as text', () => {
    class Amount {
      toString(): string {
        return '10 USD';
      }
    }

    const { resolve } = defaultParser;
    const stamp = Date.parse('2024-03-05T10:00:00.000Z');

    expect(resolve('{{v}}', { payload: { v: { a: 1, b: 'x' } } })).toBe('{"a":1,"b":"x"}');
    expect(resolve('{{v}}', { payload: { v: Object.assign(Object.create(null), { a: 1 }) } })).toBe('{"a":1}');
    expect(resolve('{{v}}', { payload: { v: [1, 2] } })).toBe('[1,2]');
    expect(resolve('{{v}}', { payload: { v: ['a', { b: 2 }] } })).toBe('["a",{"b":2}]');

    expect(resolve('{{v}}', { payload: { v: new Date(stamp) } })).toBe(String(new Date(stamp)));
    expect(resolve('{{v}}', { payload: { v: /ab+c/gi } })).toBe('/ab+c/gi');
    expect(resolve('{{v}}', { payload: { v: new Map([['a', 1]]) } })).toBe('[object Map]');
    expect(resolve('{{v}}', { payload: { v: new Set([1, 2]) } })).toBe('[object Set]');
    expect(resolve('{{v}}', { payload: { v: new Amount() } })).toBe('10 USD');

    expect(resolve('{{v}}', { payload: { v: null } })).toBe('null');
    expect(resolve('{{v}}', { payload: { v: NaN } })).toBe('NaN');
    expect(resolve('{{v}}', { payload: { v: {} } })).toBe('{}');
  });
  it('an array is read by its own prototype, the way a plain object is', () => {
    class Tags extends Array<string> {}

    const { resolve } = defaultParser;
    const derived = Tags.from(['a', 'b']);
    // An array from another realm is this same shape to this reading: an array
    // whose prototype is not the running realm's, standing in here because a
    // second realm is the host's to make and not the parser's.
    const foreign = Object.setPrototypeOf(['a', 'b'], Object.create(Array.prototype)) as string[];

    // Both answer to `Array.isArray`, which is what the narrow reading is not.
    expect([Array.isArray(derived), Array.isArray(foreign)]).toEqual([true, true]);

    expect(resolve('{{v}}', { payload: { v: ['a', 'b'] } })).toBe('["a","b"]');
    expect(resolve('{{v}}', { payload: { v: derived } })).toBe('a,b');
    expect(resolve('{{v}}', { payload: { v: foreign } })).toBe('a,b');

    // An object that only inherits from `Array.prototype` is no sequence
    // either, and serializing it would describe it as the object it is.
    expect(resolve('{{v}}', { payload: { v: Object.create(Array.prototype) } })).toBe('');
  });
  it('a comparison sees the text a derived array converts to', () => {
    class Tags extends Array<string> {}

    const { resolve } = defaultParser;
    const message = '{{v:eq; ["solo"]:JSON; solo:TEXT; default:D}}';

    expect(resolve(message, { payload: { v: ['solo'] } })).toBe('JSON');
    expect(resolve(message, { payload: { v: Tags.from(['solo']) } })).toBe('TEXT');
  });
  it('which conversion describes a derived array is which one may fail to', () => {
    class Tags extends Array<string> {}

    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });

    // No serialization describes a value that holds itself, and the string
    // conversion describes this one perfectly well.
    const cyclic = Tags.from(['a']);

    cyclic.push(cyclic as unknown as string);

    expect(resolve('{{v; default:D}}', { payload: { v: cyclic } })).toBe('a,');

    // And the other way: a serialization would have described this one.
    const raising = Tags.from(['a', 'b']);

    raising.toString = () => { throw new Error('NO TEXT'); };

    expect(resolve('{{v; default:D}}', { payload: { v: raising } })).toBe('D');

    expect(reports.map(({ code }) => code)).toEqual(['unserializable-value']);
  });
  it('a payload entry owning only wrapper keys is a wrapper', () => {
    const { resolve } = defaultParser;

    expect(resolve('{{v}}', { payload: { v: { value: 1 } } })).toBe('1');
    expect(resolve('{{v}}', { payload: { v: { value: 1, default: 'D' } } })).toBe('1');
    expect(resolve('{{v}}', { payload: { v: { default: 'D' } } })).toBe('D');
    expect(resolve('{{v:number; default:INLINE}}', { payload: { v: { props: { number: {} } } }, locale: defaultLocale })).toBe('INLINE');
  });
  it('a payload entry owning anything else is a value', () => {
    const { resolve } = defaultParser;

    expect(resolve('{{v}}', { payload: { v: { value: 1, unit: 'kg' } } })).toBe('{"value":1,"unit":"kg"}');
    expect(resolve('{{v}}', { payload: { v: { valu: 'X' } } })).toBe('{"valu":"X"}');
    expect(resolve('{{v}}', { payload: { v: {} } })).toBe('{}');
    expect(resolve('{{v}}', { payload: { v: ['value'] } })).toBe('["value"]');
  });
  it('an entry that is not a plain object is a value, wrapper-shaped or not', () => {
    class Wrapped {
      value = 'V';
    }

    const { resolve } = defaultParser;

    expect(resolve('{{v}}', { payload: { v: new Wrapped() } })).toBe('[object Object]');
    expect(resolve('{{v}}', { payload: { v: Object.assign(Object.create({ inherited: 1 }), { value: 'V' }) } })).toBe('[object Object]');
    expect(resolve('{{v}}', { payload: { v: Object.assign(Object.create(null), { value: 'V' }) } })).toBe('V');
  });
  it('a payload entry is unwrapped exactly once', () => {
    const { resolve } = defaultParser;

    expect(resolve('{{v}}', { payload: { v: { value: { a: 1 } } } })).toBe('{"a":1}');
    expect(resolve('{{v}}', { payload: { v: { value: { value: 2 } } } })).toBe('{"value":2}');
    expect(resolve('{{v}}', { payload: { default: { value: 'X' } } })).toBe('{"value":"X"}');
  });
  it('a wrapper carries a value unless that value is `undefined`', () => {
    const { resolve } = defaultParser;

    expect(resolve('{{v}}', { payload: { v: { value: undefined, default: 'D' } } })).toBe('D');
    expect(resolve('{{v}}', { payload: { v: { value: null, default: 'D' } } })).toBe('null');
    expect(resolve('{{v}}', { payload: { v: { value: 0, default: 'D' } } })).toBe('0');
    expect(resolve('{{v}}', { payload: { v: { value: false, default: 'D' } } })).toBe('false');
    expect(resolve('{{v}}', { payload: { v: { value: '', default: 'D' } } })).toBe('');
    expect(resolve('{{v}}', { payload: { v: { value: NaN, default: 'D' } } })).toBe('NaN');
  });
  it('the payload\'s root `default` is a value, never a wrapper', () => {
    const { resolve } = defaultParser;

    expect(resolve('{{default}}', { payload: { default: { value: 'X' } } })).toBe('{"value":"X"}');
    expect(resolve('{{v}}', { payload: { default: { value: 'X' } } })).toBe('{"value":"X"}');
  });
  it('a wrapper default outranks the payload default, which outranks the inline one', () => {
    const { resolve } = defaultParser;

    expect(resolve('{{v; default:INLINE}}', { payload: { v: { default: 'WRAPPER' }, default: 'PAYLOAD' } })).toBe('WRAPPER');
    expect(resolve('{{v; default:INLINE}}', { payload: { v: { value: undefined }, default: 'PAYLOAD' } })).toBe('PAYLOAD');
    expect(resolve('{{v; default:INLINE}}', { payload: { default: 'PAYLOAD' } })).toBe('PAYLOAD');
    expect(resolve('{{v; default:INLINE}}', { payload: {} })).toBe('INLINE');
    expect(resolve('{{v}}', { payload: {} })).toBe('');
  });
  it('a default link that cannot become text is skipped', () => {
    const { resolve } = defaultParser;

    expect(resolve('{{v; default:INLINE}}', { payload: { v: { default: circular }, default: 'PAYLOAD' } })).toBe('PAYLOAD');
    expect(resolve('{{v; default:INLINE}}', { payload: { v: { default: circular }, default: new Opaque() } })).toBe('INLINE');
    expect(resolve('{{v}}', { payload: { v: { default: circular }, default: new Opaque() } })).toBe('');
  });
  it('a default the payload holds is data, placeholders included', () => {
    const { resolve } = defaultParser;

    expect(resolve('{{v}}', { payload: { v: { default: 'W-{{n}}' }, n: 'N' } })).toBe('W-{{n}}');
    expect(resolve('{{v}}', { payload: { default: 'P-{{n}}', n: 'N' } })).toBe('P-{{n}}');
    expect(resolve('{{v:eq; z:Z}}', { payload: { v: { value: 'q', default: 'W-{{n}}' }, n: 'N' } })).toBe('W-{{n}}');
    // An inline default is the message's own text, so a placeholder it holds
    // resolves where the chain reaches it.
    expect(resolve('{{v; default:I-{{n}}}}', { payload: { n: 'N' } })).toBe('I-N');
  });
  it('a key spelled with escape sequences names the entry they spell', () => {
    const resolve = resolverFor<{ 'pl:ace;holder'?: any }>(defaultLocale);

    // The value is data: the backslashes it carries reach the output, because
    // escape sequences are removed from the message's own text and from
    // nothing else (section 7).
    expect(resolve('common.placeholder_escaped', { 'pl:ace;holder': 'TEST \\{\\{VALUE\\}\\}' })).toBe('TEST \\{\\{VALUE\\}\\}');
  });
  it('`eq` modifier works', () => {
    const resolve = resolverFor<{ value?: any }>(defaultLocale);

    expect(resolve('common.modifier_eq', { value: 'option9' })).toBe('VALUES: DEFAULT VALUE, DEFAULT VALUE, DEFAULT VALUE, DEFAULT VALUE');
    expect(resolve('common.modifier_eq', { value: 'option2' })).toBe('VALUES: VALUE2, VALUE2, VALUE2, VALUE2');
    expect(resolve('common.modifier_eq')).toBe('VALUES: DEFAULT VALUE, DEFAULT VALUE, DEFAULT VALUE, DEFAULT VALUE');
  });
  it('`ne` modifier works', () => {
    const resolve = resolverFor<{ value?: any }>(defaultLocale);

    expect(resolve('common.modifier_ne', { value: 10 })).toBe('DEFAULT VALUE');
    expect(resolve('common.modifier_ne', { value: 5 })).toBe('VALUE2');
    expect(resolve('common.modifier_ne', { value: 15 })).toBe('VALUE2');
    expect(resolve('common.modifier_ne')).toBe('DEFAULT VALUE');
  });
  it('`eq` and `ne` compare an option key against a value case-insensitively', () => {
    const { resolve } = defaultParser;

    expect(resolve('{{v:eq; YES:A; default:D}}', { payload: { v: 'yes' } })).toBe('A');
    expect(resolve('{{v:eq; yes:A; default:D}}', { payload: { v: 'YES' } })).toBe('A');
    expect(resolve('{{v:eq; yEs:A; default:D}}', { payload: { v: 'YeS' } })).toBe('A');

    expect(resolve('{{v:ne; YES:A; NO:B; default:D}}', { payload: { v: 'yes' } })).toBe('B');
    expect(resolve('{{v:ne; yes:A; default:D}}', { payload: { v: 'YES' } })).toBe('D');
  });
  it('the comparison lower-cases, so it folds nothing and reads no locale', () => {
    const { resolve } = defaultParser;

    // U+00DF written as an escape: a full case fold maps it to `ss` and would
    // select the option, where a lower case mapping leaves it standing.
    expect(resolve('{{v:eq; STRASSE:X; default:D}}', { payload: { v: 'stra\u00dfe' } })).toBe('D');
    expect(resolve('{{v:ne; STRASSE:X; default:D}}', { payload: { v: 'stra\u00dfe' } })).toBe('X');

    // A locale-tailored mapping takes `I` to a dotless `i` under Turkish and
    // Azerbaijani, which would lose the selection every other locale makes.
    ['en', 'cs', 'tr', 'tr-TR', 'az', 'lt'].forEach((locale) => {
      expect(resolve('{{v:eq; I:X; default:D}}', { payload: { v: 'i' }, locale })).toBe('X');
      expect(resolve('{{v:ne; I:X; default:D}}', { payload: { v: 'i' }, locale })).toBe('D');
    });
  });
  it('an absent value takes the fallback chain under `ne` like every other modifier', () => {
    const { resolve } = defaultParser;

    expect(resolve('{{v:ne; 10:V2; default:D}}')).toBe('D');
    expect(resolve('{{v:ne; a:A; b:B}}')).toBe('');
    expect(resolve('{{v:ne; 10:V2; default:D}}', { payload: { v: 10 } })).toBe('D');
    expect(resolve('{{v:ne; 10:V2; default:D}}', { payload: { v: 5 } })).toBe('V2');
  });
  it('`lt` modifier works', () => {
    const resolve = resolverFor<{ value?: any }>(defaultLocale);

    expect(resolve('common.modifier_lt', { value: 10 })).toBe('DEFAULT VALUE');
    expect(resolve('common.modifier_lt', { value: 5 })).toBe('VALUE2');
    expect(resolve('common.modifier_lt')).toBe('DEFAULT VALUE');
  });
  it('`lte` modifier works', () => {
    const resolve = resolverFor<{ value?: any }>(defaultLocale);

    expect(resolve('common.modifier_lte', { value: 10 })).toBe('VALUE2');
    expect(resolve('common.modifier_lte', { value: 5 })).toBe('VALUE2');
    expect(resolve('common.modifier_lte')).toBe('DEFAULT VALUE');
  });
  it('`gt` modifier works', () => {
    const resolve = resolverFor<{ value?: any }>(defaultLocale);

    expect(resolve('common.modifier_gt', { value: 10 })).toBe('VALUE1');
    expect(resolve('common.modifier_gt', { value: 15 })).toBe('VALUE2');
    expect(resolve('common.modifier_gt')).toBe('DEFAULT VALUE');
  });
  it('`gte` modifier works', () => {
    const resolve = resolverFor<{ value?: any }>(defaultLocale);

    expect(resolve('common.modifier_gte', { value: 10 })).toBe('VALUE2');
    expect(resolve('common.modifier_gte', { value: 15 })).toBe('VALUE2');
    expect(resolve('common.modifier_gte')).toBe('DEFAULT VALUE');
  });
  it('a numeric comparison orders its options and skips a key that is not numeric', () => {
    const { resolve } = defaultParser;

    expect(resolve('{{v:lt; 10:TEN; 5:FIVE; default:D}}', { payload: { v: 1 } })).toBe('FIVE');
    expect(resolve('{{v:gt; 5:FIVE; 10:TEN; default:D}}', { payload: { v: 20 } })).toBe('TEN');
    expect(resolve('{{v:lt; 10:TEN; abc:ABC; 5:FIVE; default:D}}', { payload: { v: 1 } })).toBe('FIVE');
    expect(resolve('{{v:gt; 5:FIVE; abc:ABC; 10:TEN; default:D}}', { payload: { v: 20 } })).toBe('TEN');
    expect(resolve('{{v:lt; abc:ABC; default:D}}', { payload: { v: 1 } })).toBe('D');
    expect(resolve('{{v:gte; abc:ABC; 5:FIVE; default:D}}', { payload: { v: 7 } })).toBe('FIVE');
  });
  it('a numeric comparison breaks a tie by source order', () => {
    const { resolve } = defaultParser;

    // Two keys spelled differently that carry the same numeric value tie, and
    // the ordering leaves them as the message wrote them: whichever of the two
    // the message wrote first is the one selected, in either direction.
    expect(resolve('{{v:lt; 2:FIRST; 2.0:SECOND; default:D}}', { payload: { v: 1 } })).toBe('FIRST');
    expect(resolve('{{v:lt; 2.0:FIRST; 2:SECOND; default:D}}', { payload: { v: 1 } })).toBe('FIRST');
    expect(resolve('{{v:gt; 2:FIRST; 2.0:SECOND; default:D}}', { payload: { v: 3 } })).toBe('FIRST');
    expect(resolve('{{v:gt; 2.0:FIRST; 2:SECOND; default:D}}', { payload: { v: 3 } })).toBe('FIRST');
  });
  it('a two-legged comparison runs equality over every option, numeric or not', () => {
    const { resolve } = defaultParser;

    // The equality leg reads the options as the message wrote them, so a key
    // no numeric ordering could hold is still one it can select.
    expect(resolve('{{v:lte; abc:X; default:D}}', { payload: { v: 'abc' } })).toBe('X');
    expect(resolve('{{v:gte; abc:X; default:D}}', { payload: { v: 'abc' } })).toBe('X');
    expect(resolve('{{v:lte; 10:TEN; abc:X; default:D}}', { payload: { v: 'abc' } })).toBe('X');
    expect(resolve('{{v:gte; abc:X; 5:FIVE; default:D}}', { payload: { v: 'abc' } })).toBe('X');
  });
  it('`number` modifier works', () => {
    const resolve = resolverFor<{ value?: any }>(defaultLocale);
    const resolveAlt = resolverFor<{ value?: any }>(altLocale);
    const value = 123456.789;

    expect(resolve('common.modifier_number', { value })).toBe(new Intl.NumberFormat(defaultLocale, { maximumFractionDigits: 2 }).format(value));
    expect(resolveAlt('common.modifier_number', { value })).toBe(new Intl.NumberFormat(altLocale, { maximumFractionDigits: 2 }).format(value));
  });
  it('`number` props work', () => {
    const resolve = resolverFor<{ value?: any }>(defaultLocale);
    const value = 123456.78987686643;

    expect(resolve('common.modifier_number', { value }, { number: { maximumFractionDigits: 4 } })).toBe(new Intl.NumberFormat(defaultLocale, { maximumFractionDigits: 4 }).format(value));
  });
  it('`number` defaults work', () => {
    const resolve = resolverFor<{ value?: any }>(defaultLocale, createParser({ modifierDefaults: { number: { maximumFractionDigits: 4 } } }));
    const value = 123456.78987686643;

    expect(resolve('common.modifier_number', { value })).toBe(new Intl.NumberFormat(defaultLocale, { maximumFractionDigits: 4 }).format(value));
  });
  it('the two-digit maximum widens to reach a minimum a layer names', () => {
    const { resolve } = createParser({ modifierDefaults: { number: { minimumFractionDigits: 4 } } });

    expect(resolve('{{v:number; default:D}}', { payload: { v: 1.5 }, locale: defaultLocale })).toBe('1.5000');
    expect(resolve('{{v:number; default:D}}', { payload: { v: 1.5 }, props: { number: { minimumFractionDigits: 6 } }, locale: defaultLocale })).toBe('1.500000');
    // A minimum under the default leaves the default in place, and a named
    // maximum is used as named.
    expect(resolve('{{v:number}}', { payload: { v: { value: 1.23456, props: { number: { minimumFractionDigits: 1 } } } }, locale: defaultLocale })).toBe('1.23');
    expect(resolve('{{v:number}}', { payload: { v: { value: 1.23456, props: { number: { maximumFractionDigits: 5 } } } }, locale: defaultLocale })).toBe('1.23456');
    // The default widens to the minimum exactly, not past it: a minimum of
    // three over more digits than three is three digits.
    expect(resolve('{{v:number}}', { payload: { v: 1.23456789 }, props: { number: { minimumFractionDigits: 3 } }, locale: defaultLocale })).toBe('1.235');
  });
  it('a layer that names the maximum decides it, even under a larger minimum', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ modifierDefaults: { number: { minimumFractionDigits: 4 } }, onReport: (report) => { reports.push(report); } });

    // Only the default widens. A named maximum is what the host is asked for,
    // and a maximum under the minimum is a request the host rejects, so the
    // placeholder takes the chain and says so.
    expect(resolve('{{v:number; default:D}}', { payload: { v: 1.5 }, props: { number: { maximumFractionDigits: 1 } }, locale: defaultLocale })).toBe('D');
    expect(reports.map(({ code, origin }) => `${code}/${origin}`)).toEqual(['failed-modifier/payload']);
  });
  it('a zero in `modifierDefaults` is a value, not an absence', () => {
    const { resolve } = createParser({ modifierDefaults: { number: { maximumFractionDigits: 0 }, currency: { ratio: 0, currency: 'EUR' } } });

    expect(resolve('{{v:number}}', { payload: { v: 1234.56 }, locale: defaultLocale })).toBe('1,235');
    expect(resolve('{{v:currency}}', { payload: { v: 1234.56 }, locale: defaultLocale })).toBe('€0.00');
  });
  it('a property a layer sets to null is named, and null is what the formatter is handed', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({
      modifierDefaults: { number: { maximumFractionDigits: 4 }, currency: { currency: 'USD', ratio: 100 }, ago: { numeric: 'always', format: 'day' } },
      onReport: (report) => { reports.push(report); },
    });
    const day = 1000 * 60 * 60 * 24;

    const answer = (message: string, value: any, props: any) => {
      reports.length = 0;

      const text = resolve(message, { payload: { v: value }, props, locale: defaultLocale });

      return { text, reported: reports.map(({ code, origin }) => `${code}/${origin}`) };
    };

    // A layer's `undefined` names nothing, so the layer beneath stands.
    expect(answer('{{v:number}}', 1.23456, { number: { maximumFractionDigits: undefined } })).toEqual({ text: '1.2346', reported: [] });
    expect(answer('{{v:currency}}', 2, { currency: { ratio: undefined } })).toEqual({ text: '$200.00', reported: [] });
    expect(answer('{{v:ago}}', -day, { ago: { numeric: undefined, format: undefined } })).toEqual({ text: new Intl.RelativeTimeFormat(defaultLocale, { numeric: 'always' }).format(-1, 'day'), reported: [] });

    // Its null is a value (SPEC.md section 3), so it is what the modifier is
    // handed: neither the layer beneath nor the modifier's own default
    // resurfaces. The host reads a null maximum as zero and multiplies by a
    // null ratio to zero, and rejects a null `numeric`; a null `format` names
    // no rung of the ladder.
    expect(answer('{{v:number; default:D}}', 1.23456, { number: { maximumFractionDigits: null } })).toEqual({ text: '1', reported: [] });
    expect(answer('{{v:currency; default:D}}', 2, { currency: { ratio: null } })).toEqual({ text: '$0.00', reported: [] });
    expect(answer('{{v:ago; default:D}}', -day, { ago: { numeric: null } })).toEqual({ text: 'D', reported: ['failed-modifier/payload'] });
    expect(answer('{{v:ago; default:D}}', -7 * day, { ago: { format: null } })).toEqual({ text: 'D', reported: ['failed-modifier/payload'] });
  });
  it('`props` compose per property over the parser defaults and the call', () => {
    const { resolve } = createParser({ modifierDefaults: { number: { maximumFractionDigits: 4, useGrouping: false } } });
    const value = 1234.56789;

    expect(resolve('{{v:number}}', { payload: { v: value }, locale: defaultLocale })).toBe('1234.5679');
    expect(resolve('{{v:number}}', { payload: { v: value }, props: { number: { useGrouping: true } }, locale: defaultLocale })).toBe('1,234.5679');
    expect(resolve('{{v:number}}', { payload: { v: { value, props: { number: { maximumFractionDigits: 1 } } } }, locale: defaultLocale })).toBe('1234.6');
    expect(resolve('{{v:number}}', { payload: { v: { value, props: { number: { maximumFractionDigits: 1 } } } }, props: { number: { useGrouping: true } }, locale: defaultLocale })).toBe('1,234.6');
  });
  it('every formatting modifier layers its `props` over its own defaults', () => {
    const stamp = Date.parse('2024-03-05T10:00:00.000Z');
    const days = -2 * 24 * 60 * 60 * 1000;

    const dates = createParser({ modifierDefaults: { date: { dateStyle: 'full' } } });
    const agos = createParser({ modifierDefaults: { ago: { style: 'long' } } });
    const currencies = createParser({ modifierDefaults: { currency: { currency: 'USD', currencyDisplay: 'name' } } });

    expect(dates.resolve('{{v:date}}', { payload: { v: stamp }, props: { date: { dateStyle: 'short' } }, locale: defaultLocale }))
      .toBe(new Intl.DateTimeFormat(defaultLocale, { dateStyle: 'short' }).format(stamp));
    expect(agos.resolve('{{v:ago}}', { payload: { v: days }, props: { ago: { style: 'narrow' } }, locale: defaultLocale }))
      .toBe(new Intl.RelativeTimeFormat(defaultLocale, { numeric: 'auto', style: 'narrow' }).format(-2, 'day'));
    expect(currencies.resolve('{{v:currency}}', { payload: { v: 10 }, props: { currency: { currencyDisplay: 'code' } }, locale: defaultLocale }))
      .toBe(new Intl.NumberFormat(defaultLocale, { style: 'currency', currency: 'USD', currencyDisplay: 'code' }).format(10));
  });
  it('a wrapper leaves every prop it does not name alone', () => {
    const seen: unknown[] = [];
    const { resolve } = createParser<{ v: any }, { test?: Intl.NumberFormatOptions }>({ customModifiers: { test: ({ props }) => { seen.push(props); return 'DONE'; } } });

    expect(resolve('{{v:test}}', { payload: { v: { value: 1, props: { test: { maximumFractionDigits: 1 } } } }, props: { test: { useGrouping: true }, date: { timeStyle: 'full' } } })).toBe('DONE');
    expect(resolve('{{v:test}}', { payload: { v: 1 }, props: { test: { useGrouping: true } } })).toBe('DONE');

    expect(seen).toEqual([
      { useGrouping: true, maximumFractionDigits: 1 },
      { useGrouping: true },
    ]);
  });
  it('a modifier reads the slice its own name holds, layered over every source', () => {
    const seen: unknown[] = [];
    const table = { test: ({ props }: { props?: unknown }) => { seen.push(props); return 'DONE'; } };
    const { resolve } = createParser<{ v: any }, { test?: Intl.NumberFormatOptions }>({
      customModifiers: table,
      modifierDefaults: { test: { maximumFractionDigits: 4, useGrouping: false }, number: { style: 'percent' } },
    });

    // A host-defined modifier is configured through the layers a built-in one
    // is, `modifierDefaults` included, and reads what its own name holds in
    // them — never what another modifier was configured with, and never the
    // table those layers are.
    expect(resolve('{{v:test}}', { payload: { v: { value: 1, props: { test: { maximumFractionDigits: 1 } } } }, props: { test: { useGrouping: true }, number: { style: 'decimal' } } })).toBe('DONE');
    expect(resolve('{{v:test}}', { payload: { v: 1 } })).toBe('DONE');
    // A modifier nobody configured reads an object all the same.
    expect(createParser({ customModifiers: table }).resolve('{{v:test}}', { payload: { v: 1 } })).toBe('DONE');

    expect(seen).toEqual([
      { maximumFractionDigits: 1, useGrouping: true },
      { maximumFractionDigits: 4, useGrouping: false },
      {},
    ]);
  });
  it('a wrapper prop set to `undefined` leaves the layer beneath it standing', () => {
    const { resolve } = createParser();
    const value = 1234.56789;

    expect(resolve('{{v:number}}', { payload: { v: { value, props: { number: undefined } } }, props: { number: { useGrouping: false } }, locale: defaultLocale })).toBe('1234.57');
    expect(resolve('{{v:number}}', { payload: { v: { value, props: { number: { useGrouping: undefined } } } }, props: { number: { useGrouping: false, maximumFractionDigits: 3 } }, locale: defaultLocale })).toBe('1234.568');
  });
  it('a wrapper prop set to `undefined` leaves `modifierDefaults` standing', () => {
    const { resolve } = createParser({ modifierDefaults: { number: { maximumFractionDigits: 4, useGrouping: false } } });
    const value = 1234.56789;

    expect(resolve('{{v:number}}', { payload: { v: { value, props: { number: undefined } } }, locale: defaultLocale })).toBe('1234.5679');
    expect(resolve('{{v:number}}', { payload: { v: { value, props: { number: { useGrouping: undefined } } } }, locale: defaultLocale })).toBe('1234.5679');
  });
  it('a call prop set to `undefined` leaves `modifierDefaults` standing', () => {
    const { resolve } = createParser({ modifierDefaults: { number: { maximumFractionDigits: 4, useGrouping: false } } });
    const value = 1234.56789;

    expect(resolve('{{v:number}}', { payload: { v: value }, props: { number: { useGrouping: undefined, maximumFractionDigits: undefined } }, locale: defaultLocale })).toBe('1234.5679');
  });
  it('a `modifierDefaults` prop set to `undefined` leaves the modifier\'s own default standing', () => {
    const { resolve } = createParser({ modifierDefaults: { number: { maximumFractionDigits: undefined } } });

    // `modifierDefaults` is the bottom layer a caller writes, and the layer
    // under it is the modifier itself: a name it sets to `undefined` names
    // nothing, so the two fraction digits `number` formats stand rather than
    // giving way to what `Intl` would have chosen.
    expect(resolve('{{v:number}}', { payload: { v: 1.23456 }, locale: defaultLocale })).toBe('1.23');
    expect(resolve('{{v:number}}', { payload: { v: 1.23456 }, props: { number: { maximumFractionDigits: 4 } }, locale: defaultLocale })).toBe('1.2346');
  });
  it('a modifier receives a payload-supplied `props` as a copy', () => {
    const seen: any[] = [];
    const { resolve } = createParser<{ v: any }, { test?: Intl.NumberFormatOptions }>({ customModifiers: { test: ({ props }) => { seen.push(props); return 'DONE'; } } });
    const wrapperProps = { test: { maximumFractionDigits: 1 } };

    expect(resolve('{{v:test}}', { payload: { v: { value: 1, props: wrapperProps } } })).toBe('DONE');
    expect(resolve('{{v:test}}', { payload: { v: { value: 1, props: wrapperProps } }, props: { date: { timeStyle: 'full' } } })).toBe('DONE');

    seen.forEach((props) => {
      expect(props).not.toBe(wrapperProps.test);

      props.maximumFractionDigits = 4;
    });

    expect(wrapperProps).toEqual({ test: { maximumFractionDigits: 1 } });
  });
  it('a modifier receives the call\'s `props` as a copy', () => {
    const seen: any[] = [];
    const { resolve } = createParser<{ v: any }, { test?: Intl.NumberFormatOptions }>({ customModifiers: { test: ({ props }) => { seen.push(props); return 'DONE'; } } });
    const callProps = { test: { maximumFractionDigits: 1 } };

    expect(resolve('{{v:test}}', { payload: { v: 1 }, props: callProps })).toBe('DONE');
    expect(resolve('{{v:test}}', { payload: { v: { value: 1 } }, props: callProps })).toBe('DONE');

    seen.forEach((props) => {
      expect(props).not.toBe(callProps.test);

      props.maximumFractionDigits = 4;
    });

    expect(callProps).toEqual({ test: { maximumFractionDigits: 1 } });
  });
  it('a modifier receives its `props` carrying no prototype', () => {
    const seen: any[] = [];
    const { resolve } = createParser<{ v: any }, { test?: Intl.NumberFormatOptions }>({ customModifiers: { test: ({ props }) => { seen.push(props); return 'DONE'; } } });

    // The slice is accumulated onto a null prototype and leaves on one, so a
    // name a message or a payload supplies is an own entry of it rather than a
    // write through a prototype setter, and a modifier reading its properties
    // reads what it was configured with and never what somebody else wrote
    // where every object would have found it.
    expect(resolve('{{v:test}}', { payload: { v: { value: 1, props: { test: { maximumFractionDigits: 1 } } } }, props: { date: { timeStyle: 'full' } } })).toBe('DONE');
    expect(resolve('{{v:test}}', { payload: { v: 1 }, props: { test: { useGrouping: true } } })).toBe('DONE');

    seen.forEach((props) => { expect(Object.getPrototypeOf(props)).toBe(null); });
  });
  it('merging a wrapper\'s `props` cannot reach a prototype', () => {
    const { resolve } = createParser<{ v: any }, { test?: Intl.NumberFormatOptions }>({ customModifiers: { test: ({ props }) => JSON.stringify(props) } });
    const polluting = JSON.parse('{"__proto__":{"polluted":true}}');

    expect(resolve('{{v:test}}', { payload: { v: { value: 1, props: { test: polluting } } }, props: { test: { useGrouping: true } } })).toBe('{"useGrouping":true,"__proto__":{"polluted":true}}');
    expect(({} as any).polluted).toBe(undefined);
  });
  it('a modifier\'s own layer cannot reach a prototype either', () => {
    const { resolve } = createParser({});
    // `JSON.parse` is how a `__proto__` arrives as an own key: an object
    // literal spelling one sets the prototype instead of recording it.
    const injected = (json: string) => JSON.parse(json);

    expect(resolve('{{v:ago}}', {
      payload: { v: -2 * 24 * 60 * 60 * 1000 },
      props: { ago: injected('{"__proto__":{"format":"year","numeric":"always"}}') },
      locale: defaultLocale,
    })).toBe('2 days ago');
    expect(resolve('{{v:currency}}', {
      payload: { v: 10 },
      props: { currency: injected('{"__proto__":{"ratio":100},"currency":"USD"}') },
      locale: defaultLocale,
    })).toBe('$10.00');

    expect(({} as any).ratio).toBe(undefined);
  });
  it('a `props` layer overrides only the names it carries, whatever its prototype', () => {
    const { resolve } = createParser<{ v: any }, { test?: Intl.NumberFormatOptions }>({ customModifiers: { test: ({ props }) => JSON.stringify(props) } });
    const layer: any = Object.create({ inherited: 'INHERITED' });

    layer.maximumFractionDigits = 1;

    const wrapper = { value: 1, props: { test: layer } };
    const inheritedBag: any = Object.create({ date: { month: 'long' } });

    inheritedBag.test = { maximumFractionDigits: 1 };

    expect(resolve('{{v:test}}', { payload: { v: wrapper }, props: { test: { useGrouping: false } } })).toBe('{"useGrouping":false,"maximumFractionDigits":1}');
    expect(resolve('{{v:test}}', { payload: { v: { value: 1, props: inheritedBag } }, props: { test: { useGrouping: false } } })).toBe('{"useGrouping":false,"maximumFractionDigits":1}');
  });
  it('a `props` layer composes per property whether or not it is callable', () => {
    const { resolve } = createParser({ modifierDefaults: { number: { useGrouping: false, maximumFractionDigits: 4 } } });
    const callable: any = () => 'a layer is read for its entries, never called';

    callable.maximumFractionDigits = 0;

    // The layer beneath names grouping and this one does not, so grouping stays
    // off: a layer resets no property it leaves unnamed, whatever it is.
    expect(resolve('{{v:number}}', { payload: { v: 1234.56789 }, props: { number: callable }, locale: defaultLocale })).toBe('1235');
    expect(resolve('{{v:number}}', { payload: { v: 1234.56789 }, props: { number: { maximumFractionDigits: 0 } }, locale: defaultLocale })).toBe('1235');
  });
  it('an entry under a modifier\'s name that is no layer names no property', () => {
    const seen: unknown[] = [];
    const { resolve } = createParser<{ v: any }, { test?: unknown }>({
      customModifiers: { test: ({ props }) => { seen.push(props); return 'DONE'; } },
      modifierDefaults: { number: { useGrouping: false, maximumFractionDigits: 4 } },
    });
    const entries: any[] = [null, 0, false, '', 'ab'];

    // A layer composes per property, and an entry that is no layer holds no
    // property to compose: it overrides nothing beneath it, and it is not
    // what a modifier is handed either.
    entries.forEach((entry) => {
      expect(resolve('{{v:number}}', { payload: { v: 1234.56789 }, props: { number: entry }, locale: defaultLocale })).toBe('1234.5679');
      expect(resolve('{{v:number}}', { payload: { v: { value: 1234.56789, props: { number: entry } } }, props: { number: { maximumFractionDigits: 1 } }, locale: defaultLocale })).toBe('1234.6');
      expect(resolve('{{v:test}}', { payload: { v: 1 }, props: { test: entry } })).toBe('DONE');
    });

    expect(seen).toEqual([{}, {}, {}, {}, {}]);
  });
  it('configuration is read as own properties, never through a prototype', () => {
    const payload = { v: 1.23456789 };
    const seen: Report[] = [];

    expect(polluted('customModifiers', { number: () => 'HIJACKED' }, () => createParser({}).resolve('{{v:number}}', { payload, locale: defaultLocale }))).toBe('1.23');
    expect(polluted('modifierDefaults', { number: { maximumFractionDigits: 5 } }, () => createParser({}).resolve('{{v:number}}', { payload, locale: defaultLocale }))).toBe('1.23');
    expect(polluted('number', { maximumFractionDigits: 5 }, () => createParser({ modifierDefaults: {} }).resolve('{{v:number}}', { payload, props: {}, locale: defaultLocale }))).toBe('1.23');
    expect(polluted('onReport', (entry: Report) => seen.push(entry), () => createParser({}).resolve('{{v:nosuch}}', { payload, locale: defaultLocale }))).toBe('');
    // The interpolation guards read the channel for themselves too, between the
    // two, and a payload value that references its own placeholder is what
    // reaches one of them.
    expect(polluted('onReport', (entry: Report) => seen.push(entry), () => createParser({}).resolve('{{v}}', { payload: { v: '{{v}}' } }))).toBe('{{v}}');
    expect(seen).toEqual([]);
  });
  it('an own property nobody can enumerate is not one the format reads', () => {
    // `Object.defineProperty` leaves a property non-enumerable unless the
    // descriptor says otherwise, and the value conversion has always read by
    // enumerability, so every other read now agrees with it.
    const hidden = (name: string, value: any, target: any = {}) => Object.defineProperty(target, name, { value, configurable: true });
    const seen: Report[] = [];
    const { resolve } = createParser({});

    expect(resolve('{{v; default:D}}', { payload: { v: 'V' } })).toBe('V');
    expect(resolve('{{v; default:D}}', { payload: hidden('v', 'V') })).toBe('D');

    expect(resolve('{{v}}', { payload: { default: 'D' } })).toBe('D');
    expect(resolve('{{v}}', { payload: hidden('default', 'D') })).toBe('');

    expect(resolve('{{v}}', { payload: { v: { value: undefined, default: 'D' } } })).toBe('D');
    expect(resolve('{{v}}', { payload: { v: hidden('default', 'D', { value: undefined }) } })).toBe('');

    // A wrapper is recognized by the names it owns, and it owns what it can
    // enumerate: a hidden name outside the three does not make a value of it.
    expect(resolve('{{v}}', { payload: { v: hidden('unit', 'kg', { value: 'V' }) } })).toBe('V');

    expect(resolve('{{v}}', { payload: { v: 'V' } })).toBe('V');
    expect(resolve('{{v}}', hidden('payload', { v: 'V' }))).toBe('');

    expect(createParser({ onReport: (entry) => seen.push(entry) }).resolve('{{v:nosuch}}', { payload: { v: 'V' } })).toBe('');
    expect(seen).toHaveLength(1);

    expect(createParser(hidden('onReport', (entry: Report) => seen.push(entry))).resolve('{{v:nosuch}}', { payload: { v: 'V' } })).toBe('');
    expect(seen).toHaveLength(1);
  });
  it('reports nowhere under a null `onReport`, as it does under none', () => {
    const { resolve } = createParser({ onReport: null });

    expect(resolve('{{v:nosuch}}', { payload: { v: 'V' } })).toBe('');
    expect(resolve('{{v:nosuch; default:D}}', { payload: { v: 'V' }, id: 'common.id' })).toBe('D');
  });
  it('a wrapper-shaped entry is a value where recognition is off', () => {
    const { resolve } = createParser({ recognizeWrappers: false });

    expect(resolve('{{v}}', { payload: { v: { value: 1 } } })).toBe('{"value":1}');
    expect(resolve('{{v}}', { payload: { v: { value: 1, default: 'D' } } })).toBe('{"value":1,"default":"D"}');
    // The entry is the value, so the chain below it is never reached: there
    // is a value here, and it is that object.
    expect(resolve('{{v; default:INLINE}}', { payload: { v: { default: 'WRAPPER' }, default: 'PAYLOAD' } })).toBe('{"default":"WRAPPER"}');
  });
  it('a wrapper configures nothing where recognition is off', () => {
    const payload = { v: { value: 1.23456, props: { number: { maximumFractionDigits: 5 } } } };

    expect(createParser({}).resolve('{{v:number}}', { payload, locale: defaultLocale })).toBe('1.23456');
    // The entry is a JSON object now, and that is not a number, so the
    // formatter has nothing to format and the placeholder takes its chain.
    expect(createParser({ recognizeWrappers: false }).resolve('{{v:number; default:D}}', { payload, locale: defaultLocale })).toBe('D');
  });
  it('recognition is on where the caller says nothing', () => {
    const payload = { v: { value: 1 } };

    expect(createParser({}).resolve('{{v}}', { payload })).toBe('1');
    expect(createParser({ recognizeWrappers: true }).resolve('{{v}}', { payload })).toBe('1');
    expect(createParser({ recognizeWrappers: undefined }).resolve('{{v}}', { payload })).toBe('1');
    expect(createParser({ recognizeWrappers: null as any }).resolve('{{v}}', { payload })).toBe('1');
  });
  it('the switch is read as an own property, like every other option', () => {
    const payload = { v: { value: 1 } };
    const seen: Report[] = [];
    const refusing = Object.defineProperty(
      { onReport: (entry: Report) => seen.push(entry) },
      'recognizeWrappers',
      { get() { throw new Error('unreadable'); }, enumerable: true },
    );

    // A prototype somebody else wrote to turns nothing off, and an entry that
    // refuses to be read leaves recognition where it was and says so.
    expect(polluted('recognizeWrappers', false, () => createParser({}).resolve('{{v}}', { payload }))).toBe('1');
    expect(createParser(refusing).resolve('{{v}}', { payload })).toBe('1');
    expect(seen.map(({ code }) => code)).toEqual(['unserializable-value']);
  });
  it('announces a value version 1 would have read as syntax', () => {
    const seen: Parser.Suspect[] = [];
    const { resolve } = createParser({ onSuspectValue: (entry) => seen.push(entry) });

    expect(resolve('{{v}}', { payload: { v: '{{other}}' }, id: 'common.id' })).toBe('{{other}}');
    expect(seen).toEqual([{ found: ['placeholder'], placeholder: '{{v}}', id: 'common.id', text: '{{other}}' }]);
  });
  it('announces an escape a value carries, and both where it carries both', () => {
    const seen: Parser.Suspect[] = [];
    const { resolve } = createParser({ onSuspectValue: (entry) => seen.push(entry) });

    expect(resolve('{{v}}', { payload: { v: '\\d+' } })).toBe('\\d+');
    expect(resolve('{{v}}', { payload: { v: 'C:\\x {{y}}' } })).toBe('C:\\x {{y}}');
    expect(seen.map(({ found, text }) => [found, text])).toEqual([
      [['escape'], '\\\\d+'],
      [['placeholder', 'escape'], 'C:\\\\x {{y}}'],
    ]);
  });
  it('message text is never suspect, an option value included', () => {
    const seen: Parser.Suspect[] = [];
    const { resolve } = createParser({ onSuspectValue: (entry) => seen.push(entry) });

    expect(resolve('{{v:eq; a:{{w}}}}', { payload: { v: 'a', w: 'W' } })).toBe('W');
    expect(resolve('{{v; default:\\{}}', { payload: {} })).toBe('{');
    expect(seen).toEqual([]);
  });
  it('a default link is suspect where a placeholder read it, and only then', () => {
    const seen: Parser.Suspect[] = [];
    const { resolve } = createParser({ onSuspectValue: (entry) => seen.push(entry) });

    expect(resolve('{{v}}', { payload: { v: { default: '{{a}}' } } })).toBe('{{a}}');
    expect(resolve('{{v}}', { payload: { default: '{{b}}' } })).toBe('{{b}}');
    // A link the chain never reached is a link nobody read.
    expect(resolve('{{v}}', { payload: { v: 'V', default: '{{c}}' } })).toBe('V');
    expect(seen.map(({ text }) => text)).toEqual(['{{a}}', '{{b}}']);
  });
  it('a modifier\u2019s answer is not a payload value', () => {
    const seen: Parser.Suspect[] = [];
    const { resolve } = createParser({ customModifiers: { test: () => '{{injected}}' }, onSuspectValue: (entry) => seen.push(entry) });

    expect(resolve('{{v:test}}', { payload: { v: 'V' } })).toBe('{{injected}}');
    expect(seen).toEqual([]);
  });
  it('every placeholder that reads a suspect value announces its own', () => {
    const seen: Parser.Suspect[] = [];
    const { resolve } = createParser({ onSuspectValue: (entry) => seen.push(entry) });

    expect(resolve('{{v}} {{v}}', { payload: { v: '{{a}}' } })).toBe('{{a}} {{a}}');
    expect(seen).toHaveLength(2);
  });
  it('the announced text is cut and escaped the way a report\u2019s is', () => {
    const limit = 120;
    const seen: Parser.Suspect[] = [];
    const { resolve } = createParser({ onSuspectValue: (entry) => seen.push(entry) });

    resolve('{{v}}', { payload: { v: `{{a}}${'x'.repeat(limit)}` } });
    resolve('{{v}}', { payload: { v: '{{a}}\nb' } });

    expect(seen.map(({ text }) => text)).toEqual([`{{a}}${'x'.repeat(limit - 5)}...`, '{{a}}\\nb']);
  });
  it('looks for nothing under a null `onSuspectValue`, as it does under none', () => {
    const payload = { v: '{{a}}\\b' };

    expect(createParser({ onSuspectValue: null }).resolve('{{v}}', { payload })).toBe('{{a}}\\b');
    expect(createParser({}).resolve('{{v}}', { payload })).toBe('{{a}}\\b');
  });
  it('an announcement that raises is an observation all the same', () => {
    const { resolve } = createParser({ onSuspectValue: () => { throw new Error('unreadable'); } });

    expect(resolve('{{v}}', { payload: { v: '{{a}}' } })).toBe('{{a}}');
  });
  it('a polluted prototype configures no formatter', () => {
    const { resolve } = createParser({});

    const stamp = Date.parse('2024-03-05T10:00:00.000Z');
    const days = -2 * 24 * 60 * 60 * 1000;

    const asNumber = () => resolve('{{v:number}}', { payload: { v: 1.23456789 }, locale: defaultLocale });
    const asDate = () => resolve('{{v:date}}', { payload: { v: stamp }, locale: defaultLocale });
    const asAgo = () => resolve('{{v:ago}}', { payload: { v: days }, locale: defaultLocale });
    const asCurrency = () => resolve('{{v:currency}}', { payload: { v: 10 }, props: { currency: { currency: 'USD' } }, locale: defaultLocale });

    // What each modifier renders with nothing on the prototype, read off `Intl`
    // rather than spelled out: a date renders in the host's own zone.
    const clean = [
      new Intl.NumberFormat(defaultLocale, { maximumFractionDigits: 2 }).format(1.23456789),
      new Intl.DateTimeFormat(defaultLocale).format(stamp),
      new Intl.RelativeTimeFormat(defaultLocale, { numeric: 'auto' }).format(-2, 'day'),
      new Intl.NumberFormat(defaultLocale, { style: 'currency', currency: 'USD' }).format(10),
    ];

    expect([asNumber(), asDate(), asAgo(), asCurrency()]).toEqual(clean);

    expect(polluted('style', 'percent', asNumber)).toBe(clean[0]);
    expect(polluted('minimumFractionDigits', 4, asNumber)).toBe(clean[0]);
    expect(polluted('dateStyle', 'full', asDate)).toBe(clean[1]);
    expect(polluted('style', 'narrow', asAgo)).toBe(clean[2]);
    expect(polluted('currencyDisplay', 'name', asCurrency)).toBe(clean[3]);

    // A formatter first asked for under a polluted prototype, in a locale no
    // other test formats in, is built from what the parser configured alone,
    // and is kept as that.
    const unseen = 'en-x-proto';
    const asUnseen = () => resolve('{{v:number}}', { payload: { v: 1.23456789 }, locale: unseen });
    const cleanUnseen = new Intl.NumberFormat(unseen, { maximumFractionDigits: 2 }).format(1.23456789);

    expect(polluted('style', 'percent', asUnseen)).toBe(cleanUnseen);
    expect(asUnseen()).toBe(cleanUnseen);
  });
  it('a polluted prototype writes no limit into a report', () => {
    const reports: Report[] = [];
    const raising = { 'x-raise': () => { throw new Error('MODIFIER FAILURE'); } };
    const { resolve } = createParser({ customModifiers: raising, onReport: (report) => { reports.push(report); } });

    const read = () => {
      reports.length = 0;

      resolve('{{v:nosuch}}', { payload: { v: 'V' }, id: 'common.id' });
      resolve('{{v:x-raise}}', { payload: { v: 'V' }, id: 'common.id' });
      resolve('{{v}}', { payload: { v: circular }, id: 'common.id' });
      resolve(nest(9), { payload: { v: 'a' }, id: 'common.id' });
      resolve('{{v}}', { payload: { v: 'x'.repeat(100001) }, id: 'common.id' });
      resolve(`${READS}{{w}}`, { payload: { v: 'x'.repeat(100001), w: 'W' }, id: 'common.id' });

      return reports.map(({ code, limit }) => `${code}=${limit}`).join(' ');
    };

    // A report about no limit carries none, and a code that is about no limit
    // is one the table behind that field names with nothing. Read through a
    // prototype, a name somebody else wrote there answers for the table, and a
    // host prints it as the limit this parser reached.
    const clean = 'unknown-modifier=undefined failed-modifier=undefined unserializable-value=undefined nesting-limit=8 output-limit=100000 read-limit=100000';

    expect(read()).toBe(clean);

    for (const code of ['unknown-modifier', 'failed-modifier', 'unserializable-value', 'nesting-limit', 'output-limit', 'read-limit']) {
      expect(polluted(code, 'HIJACKED', read)).toBe(clean);
    }
  });
  it('every code declares one origin, and a report carries the one its code declares', () => {
    const reports: Report[] = [];
    const raising = { 'x-raise': () => { throw new Error('MODIFIER FAILURE'); } };
    const { resolve } = createParser({ customModifiers: raising, onReport: (report) => { reports.push(report); } });

    // The whole vocabulary, against the table the parser reads: a code added
    // there without an origin stops compiling here rather than reaching a
    // caller carrying none.
    const origins: Record<Report['code'], Report['origin']> = {
      'unknown-modifier': 'message',
      'failed-modifier': 'payload',
      'missing-options': 'message',
      'unserializable-value': 'payload',
      'missing-locale': 'payload',
      'nesting-limit': 'message',
      'output-limit': 'limit',
      'read-limit': 'limit',
    };

    resolve('{{v:nosuch}}', { payload: { v: 'V' } });
    resolve('{{v:x-raise}}', { payload: { v: 'V' } });
    resolve('{{v:eq}}', { payload: { v: 'V' } });
    resolve('{{v:number}}', { payload: { v: 1 } });
    resolve('{{v}}', { payload: { v: circular } });
    resolve(nest(9), { payload: { v: 'a' } });
    resolve('{{v}}', { payload: { v: 'x'.repeat(100001) } });
    resolve(`${READS}{{w}}`, { payload: { v: 'x'.repeat(100001), w: 'W' } });

    expect(reports.map(({ code }) => code)).toEqual(['unknown-modifier', 'failed-modifier', 'missing-options', 'missing-locale', 'unserializable-value', 'nesting-limit', 'output-limit', 'read-limit']);

    // A report carries the origin its own code declares, so the axis a caller
    // reads is the code's and never the reporting site's.
    for (const { code, origin } of reports) expect(origin).toBe(origins[code]);

    // Every code the vocabulary holds is emitted above, so the loop reads the
    // whole table rather than the part a resolution happens to reach.
    expect(new Set(reports.map(({ code }) => code)).size).toBe(Object.keys(origins).length);
  });
  it('the scanner reads no character past the end of the message', () => {
    const { resolve } = createParser({});
    const messages = ['{{v}', '{{v{', '{{v', 'a{', '{{{}', '{{v:eq}'];
    const resolveAll = () => messages.map((message) => resolve(message, { payload: { v: 'V', default: 'CHAIN' }, id: 'common.id' })).join('|');

    // Both delimiters are two characters, so every scan asks what follows the
    // character it is on, and past the last one that question leaves the
    // message: a `}` somebody else wrote on the prototype closes a placeholder
    // the message left open, and the text a translator wrote resolves away.
    const clean = messages.join('|');

    expect(resolveAll()).toBe(clean);

    for (let index = 0; index <= Math.max(...messages.map(({ length }) => length)); index += 1) {
      for (const character of ['{', '}', '\\']) {
        expect(polluted(`${index}`, character, resolveAll)).toBe(clean);
      }
    }
  });
  it('the segment scan reads no character past the end of a placeholder', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });
    const messages = ['{{v:eq}}', '{{v:eq; 1:one}}', '{{:}}', '{{v;}}', '{{v; :D}}', '{{v:number}}', '{{v:nosuch}}'];

    const resolveAll = () => {
      reports.length = 0;

      const text = messages.map((each) => resolve(each, { payload: { v: 'V', default: 'CHAIN' }, locale: defaultLocale, id: 'common.id' })).join('|');

      return `${text} ${reports.map(({ code }) => code).join(' ')}`;
    };

    // What a placeholder holds is cut into segments and options by scans over
    // the text between its delimiters, and past the last character those scans
    // ask the prototype: a separator somebody else wrote there cuts a segment
    // the message does not have, and the parser reports a modifier nobody named.
    // `{{v:eq}}` reports the options it declares none of and `number` over `'V'`
    // reports a value no locale formats, and what a polluted prototype must not
    // do is move either list.
    const clean = 'CHAIN|CHAIN|CHAIN|V|V|CHAIN|CHAIN missing-options failed-modifier unknown-modifier';

    expect(resolveAll()).toBe(clean);

    for (let index = 0; index <= Math.max(...messages.map(({ length }) => length)); index += 1) {
      for (const character of [':', ';']) {
        expect(polluted(`${index}`, character, resolveAll)).toBe(clean);
      }
    }
  });
  it('the call context is read as own properties, never through a prototype', () => {
    const { resolve } = createParser({});

    expect(polluted('payload', { v: 'HIJACKED' }, () => resolve('{{v; default:D}}', {}))).toBe('D');
    expect(polluted('payload', { v: 'HIJACKED' }, () => resolve('{{v; default:D}}'))).toBe('D');
    expect(polluted('locale', altLocale, () => resolve('{{v:number}}', { payload: { v: 1.5 } }))).toBe('');
    expect(polluted('props', { number: { minimumFractionDigits: 4 } }, () => resolve('{{v:number}}', { payload: { v: 1.5 }, locale: defaultLocale }))).toBe('1.5');

    // The id reaches no output, so what a prototype wrote is looked for where
    // the id does reach: the report that would name it.
    let named: unknown = 'UNSET';
    const reporting = createParser({ onReport: ({ id }) => { named = id; } });

    polluted('id', 'HIJACKED', () => reporting.resolve('{{v:nosuch}}', { payload: { v: 'V' } }));

    expect(named).toBeUndefined();
  });
  it('a context nobody passed and one passed as `null` resolve alike', () => {
    const { resolve } = createParser({});

    expect(resolve('{{v; default:D}}', null as any)).toBe('D');
    expect(resolve('{{v; default:D}}', undefined)).toBe('D');
    expect(resolve(undefined, null as any)).toBe('');
  });
  it('`date` modifier works', () => {
    const resolve = resolverFor<{ value?: any }>(defaultLocale);
    const resolveAlt = resolverFor<{ value?: any }>(altLocale);
    const value = Date.now();

    expect(resolve('common.modifier_date', { value })).toBe(new Intl.DateTimeFormat(defaultLocale, {}).format(value));
    expect(resolveAlt('common.modifier_date', { value })).toBe(new Intl.DateTimeFormat(altLocale, {}).format(value));
  });
  it('`date` props work', () => {
    const resolve = resolverFor<{ value?: any }>(defaultLocale);
    const value = Date.now();

    expect(resolve('common.modifier_date', { value }, { date: { year: '2-digit', month: 'numeric', day: 'numeric' } })).toBe(new Intl.DateTimeFormat(defaultLocale, { year: '2-digit', month: 'numeric', day: 'numeric' }).format(value));
  });
  it('`date` defaults work', () => {
    const resolve = resolverFor<{ value?: any }>(defaultLocale, createParser({ modifierDefaults: { date: { timeStyle: 'full' } } }));
    const value = Date.now();

    expect(resolve('common.modifier_date', { value })).toBe(new Intl.DateTimeFormat(defaultLocale, { timeStyle: 'full' }).format(value));
  });
  it('`ago` modifier works', () => {
    const resolve = resolverFor<{ value?: any }>(defaultLocale);
    const resolveAlt = resolverFor<{ value?: any }>(altLocale);
    // Under half an hour, so the automatic climb stops at the minute rung.
    const value = -1000 * 60 * 20;

    expect(resolve('common.modifier_ago', { value })).toBe(new Intl.RelativeTimeFormat(defaultLocale, { numeric: 'auto' }).format(-20, 'minute'));
    expect(resolveAlt('common.modifier_ago', { value })).toBe(new Intl.RelativeTimeFormat(altLocale, { numeric: 'auto' }).format(-20, 'minute'));
  });
  it('`ago` asks for the word a locale keeps, unless a caller asks for the count', () => {
    const resolve = resolverFor<{ value?: any }>(defaultLocale);
    const resolveAlt = resolverFor<{ value?: any }>(altLocale);
    const resolveAlways = resolverFor<{ value?: any }>(defaultLocale, createParser({ modifierDefaults: { ago: { numeric: 'always' } } }));
    const value = -1000 * 60 * 60 * 24;

    // A single day out is where the two spellings part. Every other fixture
    // here sits at a magnitude they agree on, so only this one measures which
    // of the two the modifier actually asks for.
    expect(resolve('common.modifier_ago', { value })).toBe(new Intl.RelativeTimeFormat(defaultLocale, { numeric: 'auto' }).format(-1, 'day'));
    expect(resolve('common.modifier_ago', { value })).not.toBe(new Intl.RelativeTimeFormat(defaultLocale, { numeric: 'always' }).format(-1, 'day'));
    expect(resolveAlt('common.modifier_ago', { value })).toBe(new Intl.RelativeTimeFormat(altLocale, { numeric: 'auto' }).format(-1, 'day'));

    expect(resolve('common.modifier_ago', { value }, { ago: { numeric: 'always' } })).toBe(new Intl.RelativeTimeFormat(defaultLocale, { numeric: 'always' }).format(-1, 'day'));
    expect(resolveAlways('common.modifier_ago', { value })).toBe(new Intl.RelativeTimeFormat(defaultLocale, { numeric: 'always' }).format(-1, 'day'));
  });
  it('`ago` props work', () => {
    const resolve = resolverFor<{ value?: any }>(defaultLocale);
    const value = -1000 * 60 * 60 * 24 * 7;

    expect(resolve('common.modifier_ago', { value }, { ago: { format: 'day' } })).toBe(new Intl.RelativeTimeFormat(defaultLocale, { numeric: 'auto' }).format(-7, 'day'));
    expect(resolve('common.modifier_ago', { value }, { ago: { format: 'week' } })).not.toBe(new Intl.RelativeTimeFormat(defaultLocale, { numeric: 'auto' }).format(-7, 'day'));
  });
  it('`ago` defaults work', () => {
    const resolveDays = resolverFor<{ value?: any }>(defaultLocale, createParser({ modifierDefaults: { ago: { format: 'days' } } }));
    const resolveWeek = resolverFor<{ value?: any }>(defaultLocale, createParser({ modifierDefaults: { ago: { format: 'week' } } }));
    const value = -1000 * 60 * 60 * 24 * 7;

    expect(resolveDays('common.modifier_ago', { value })).toBe(new Intl.RelativeTimeFormat(defaultLocale, { numeric: 'auto' }).format(-7, 'day'));
    expect(resolveWeek('common.modifier_ago', { value })).not.toBe(new Intl.RelativeTimeFormat(defaultLocale, { numeric: 'auto' }).format(-7, 'day'));
  });
  it('`ago` cannot count in a unit its ladder does not climb', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });
    const value = -1000 * 60 * 60 * 24 * 7;
    const relative = (delta: number, unit: Intl.RelativeTimeFormatUnit) => new Intl.RelativeTimeFormat(defaultLocale, { numeric: 'auto' }).format(delta, unit);

    const answer = (format: any) => {
      reports.length = 0;

      const text = resolve('{{v:ago; default:FALLBACK}}', { payload: { v: value }, props: { ago: { format } }, locale: defaultLocale });

      return { text, reported: reports.map(({ code, origin }) => `${code}/${origin}`) };
    };

    // A rung of the ladder, in the singular or in the plural, and the `auto` a
    // layer naming no format leaves in place.
    expect(answer('day')).toEqual({ text: relative(-7, 'day'), reported: [] });
    expect(answer('days')).toEqual({ text: relative(-7, 'day'), reported: [] });
    expect(answer('week')).toEqual({ text: relative(-1, 'week'), reported: [] });
    expect(answer('auto')).toEqual({ text: relative(-1, 'week'), reported: [] });

    // Anything else is a property the modifier cannot process: the reading is
    // case sensitive, so `YEAR` is not the `year` beside it on the ladder, and
    // a unit `Intl` knows the ladder still does not climb. Each of these used
    // to climb past the format in silence and render `'this year'`, which is
    // what the ladder running out at `year` says about a delta of a week; only
    // the empty one already took the chain, on a raise from the host's own
    // formatter.
    for (const format of ['YEAR', 'Day', 'quarter', 'fortnight', '', ' day', 'dayss', 42]) {
      expect(answer(format)).toEqual({ text: 'FALLBACK', reported: ['failed-modifier/payload'] });
    }
  });
  it('a falsy `numeric` reaches the host formatter as written', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });
    const day = 1000 * 60 * 60 * 24;

    const answer = (numeric: any) => {
      reports.length = 0;

      const text = resolve('{{v:ago; default:FALLBACK}}', { payload: { v: -day }, props: { ago: { numeric } }, locale: defaultLocale });

      return { text, reported: reports.map(({ code, origin }) => `${code}/${origin}`) };
    };

    expect(answer('always')).toEqual({ text: '1 day ago', reported: [] });
    expect(answer(undefined)).toEqual({ text: 'yesterday', reported: [] });

    // The empty string and zero are values, not absences, and values the
    // host's formatter rejects: the placeholder takes the chain rather than
    // reading either as the `auto` a layer naming no `numeric` leaves in place.
    for (const numeric of ['', 0]) {
      expect(answer(numeric)).toEqual({ text: 'FALLBACK', reported: ['failed-modifier/payload'] });
    }
  });
  it('`ago` reads a delta and its negation the same way', () => {
    const { resolve } = createParser({});
    const relative = new Intl.RelativeTimeFormat(defaultLocale, { numeric: 'auto' });
    const at = (value: number) => resolve('{{v:ago}}', { payload: { v: value }, locale: defaultLocale });
    const hour = 1000 * 60 * 60;

    // A half rounds away from zero on both sides, so the two directions choose
    // the same unit and the same count.
    expect(at(1.5 * hour)).toBe(relative.format(2, 'hour'));
    expect(at(-1.5 * hour)).toBe(relative.format(-2, 'hour'));
    expect(at(hour / 2)).toBe(relative.format(1, 'hour'));
    expect(at(-hour / 2)).toBe(relative.format(-1, 'hour'));
    expect(at(500)).toBe(relative.format(1, 'second'));
    expect(at(-500)).toBe(relative.format(-1, 'second'));
  });
  it('`ago` counts zero at a named unit and under half a second', () => {
    const { resolve } = createParser({});
    const relative = (delta: number, unit: Intl.RelativeTimeFormatUnit, numeric: 'auto' | 'always' = 'auto') => new Intl.RelativeTimeFormat(defaultLocale, { numeric }).format(delta, unit);
    const at = (value: number, ago?: Modifier.AgoProperties) => resolve('{{v:ago; default:FALLBACK}}', { payload: { v: value }, props: { ago }, locale: defaultLocale });
    const minute = 1000 * 60;
    const hour = 60 * minute;

    // A named unit stops at the unit it names whatever the count is there, so
    // three hours is a count of zero days, not one of three hours.
    expect(at(-3 * hour, { format: 'day' })).toBe(relative(0, 'day'));
    expect(at(3 * hour, { format: 'day', numeric: 'always' })).toBe(relative(0, 'day', 'always'));
    expect(at(-2 * minute, { format: 'hour' })).toBe(relative(0, 'hour'));

    // The climb starts at the count of seconds whatever it is, so a delta
    // under half a second is a count of zero seconds, which the host reads as
    // the present.
    expect(at(0)).toBe(relative(0, 'second'));
    expect(at(499)).toBe(relative(0, 'second'));
    expect(at(-499)).toBe(relative(0, 'second'));
    expect(at(0, { numeric: 'always' })).toBe(relative(0, 'second', 'always'));
  });
  it('`ago` climbs every step of its unit ladder', () => {
    const { resolve } = createParser({});
    const relative = new Intl.RelativeTimeFormat(defaultLocale, { numeric: 'auto' });
    const at = (value: number) => resolve('{{v:ago}}', { payload: { v: value }, locale: defaultLocale });

    // The ladder is spelled out again rather than read from the source: a step
    // derived from the table it is meant to pin would move along with it.
    const second = 1000;
    const minute = 60 * second;
    const hour = 60 * minute;
    const day = 24 * hour;
    const week = 7 * day;
    const month = 13 / 3 * week;
    const year = 12 * month;

    expect(at(2 * second)).toBe(relative.format(2, 'second'));
    expect(at(2 * minute)).toBe(relative.format(2, 'minute'));
    expect(at(2 * hour)).toBe(relative.format(2, 'hour'));
    expect(at(2 * day)).toBe(relative.format(2, 'day'));
    expect(at(2 * week)).toBe(relative.format(2, 'week'));
    expect(at(2 * month)).toBe(relative.format(2, 'month'));
    expect(at(2 * year)).toBe(relative.format(2, 'year'));

    // A doubled step rounds to the same answer for any factor near twelve, so
    // the top rung is pinned where that rounding parts instead.
    expect(at(17 * month)).toBe(relative.format(1, 'year'));
    expect(at(18 * month)).toBe(relative.format(2, 'year'));

    // The month is thirteen thirds of a week, and 24 weeks is where that
    // multiple parts from the nearby ones: it is 5.54 months, six, and six
    // months are half a year and so a year, where 24 weeks over 4.4 is 5.45
    // months, five.
    expect(at(24 * week)).toBe(relative.format(1, 'year'));
    expect(at(-24 * week)).toBe(relative.format(-1, 'year'));
  });
  it('`currency` modifier works', () => {
    const resolve = resolverFor<{ value?: number }>(defaultLocale);
    const value = 10;
    const ratio = 21.4;

    expect(resolve('common.modifier_currency', { value }, { currency: { currency: 'USD', ratio: 1 } })).toBe(new Intl.NumberFormat(defaultLocale, { style: 'currency', currency: 'USD' }).format(value));
    expect(resolve('common.modifier_currency', { value }, { currency: { currency: 'CZK', ratio } })).toBe(new Intl.NumberFormat(defaultLocale, { style: 'currency', currency: 'CZK' }).format(value * ratio));
  });
  it('`currency` defaults work', () => {
    const value = 10;
    const ratio = 21.4;
    const resolveUsd = resolverFor<{ value?: number }>(defaultLocale, createParser({ modifierDefaults: { currency: { currency: 'USD', ratio: 1 } } }));
    const resolveCzk = resolverFor<{ value?: number }>(defaultLocale, createParser({ modifierDefaults: { currency: { currency: 'CZK', ratio } } }));

    expect(resolveUsd('common.modifier_currency', { value })).toBe(new Intl.NumberFormat(defaultLocale, { style: 'currency', currency: 'USD' }).format(value));
    expect(resolveCzk('common.modifier_currency', { value })).toBe(new Intl.NumberFormat(defaultLocale, { style: 'currency', currency: 'CZK' }).format(value * ratio));
  });
  it('`currency` formats as currency, whatever a layer names as the style', () => {
    const { resolve } = createParser({ modifierDefaults: { currency: { currency: 'USD', style: 'percent' } } });
    const expected = new Intl.NumberFormat(defaultLocale, { style: 'currency', currency: 'USD' }).format(0.5);

    expect(resolve('{{v:currency}}', { payload: { v: 0.5 }, locale: defaultLocale })).toBe(expected);
    expect(resolve('{{v:currency}}', { payload: { v: 0.5 }, props: { currency: { style: 'percent' } }, locale: defaultLocale })).toBe(expected);
    expect(resolve('{{v:currency}}', { payload: { v: { value: 0.5, props: { currency: { style: 'decimal' } } } }, locale: defaultLocale })).toBe(expected);
  });
  it('`plural` selects by the category the locale puts a number in', () => {
    const { resolve } = defaultParser;
    const files = '{{n:plural; one:A; few:B; many:C; other:D;}}';
    const pick = (locale: string, n: unknown) => resolve(files, { payload: { n }, locale });

    // A remainder, not a size: no set of keys a comparison orders spells it.
    expect([1, 21, 101, 2, 22, 102, 5, 11, 12].map((n) => pick('ru', n)).join('')).toBe('AAABBBCCC');
    expect([1, 2, 4, 5, 1.5].map((n) => pick('cs', n)).join('')).toBe('ABBDC');
    expect(resolve('{{n:plural; zero:Z; one:O; two:T; few:F; many:M; other:X;}}', { payload: { n: 0 }, locale: 'ar' })).toBe('Z');
    expect([0, 1, 2, 3, 11, 100].map((n) => resolve('{{n:plural; zero:Z; one:O; two:T; few:F; many:M; other:X;}}', { payload: { n }, locale: 'ar' })).join('')).toBe('ZOTFMX');
  });
  it('a category is grammar and a number is a number, and a message may write both', () => {
    const { resolve } = defaultParser;
    const both = '{{n:plural; 0:NONE; zero:ZERO; one:ONE; other:OTHER;}}';

    // In Latvian `zero` is not zero alone, and English has no `zero` at all.
    expect([0, 10, 20, 21].map((n) => resolve(both, { payload: { n }, locale: 'lv' }))).toEqual(['NONE', 'ZERO', 'ZERO', 'ONE']);
    expect(resolve('{{n:plural; zero:ZERO; other:OTHER;}}', { payload: { n: 0 }, locale: defaultLocale })).toBe('OTHER');
    // French puts zero in `one`.
    expect(resolve('{{n:plural; one:ONE; other:OTHER;}}', { payload: { n: 0 }, locale: 'fr' })).toBe('ONE');
  });
  it('a number wins over a category wherever the two are written', () => {
    const { resolve } = defaultParser;
    const files = '{{n:plural; one:{{n}} file; other:{{n}} files; 0:No files;}}';

    expect([0, 1, 5].map((n) => resolve(files, { payload: { n }, locale: defaultLocale }))).toEqual(['No files', '1 file', '5 files']);
    // A key is compared as a number, and the first of two equal keys wins.
    expect(resolve('{{n:plural; 2.0:FIRST; 2:SECOND; other:OTHER;}}', { payload: { n: '+2' }, locale: defaultLocale })).toBe('FIRST');
    expect(resolve('{{n:plural; 1e3:THOUSAND; other:OTHER;}}', { payload: { n: 1000 }, locale: defaultLocale })).toBe('THOUSAND');
    // A key the number test does not read as one is no number, and it is no
    // category either, so it never selects.
    expect(resolve('{{n:plural; 1,000:GROUPED; other:OTHER;}}', { payload: { n: 1000 }, locale: defaultLocale })).toBe('OTHER');
    expect(resolve('{{n:plural; Infinity:INF; twelve:TWELVE; default:D;}}', { payload: { n: 12 }, locale: defaultLocale })).toBe('D');
    // A key is compared with the value, not with the number as it is shown.
    expect(resolve('{{n:plural; 2:TWO; few:FEW; many:MANY; other:OTHER;}}', { payload: { n: 1.999 }, locale: altLocale })).toBe('FEW');
  });
  it('a category is compared exactly as written', () => {
    const { resolve } = defaultParser;

    expect(resolve('{{n:plural; One:CAPITAL; default:D;}}', { payload: { n: 1 }, locale: defaultLocale })).toBe('D');
    expect(resolve('{{n:plural; One:CAPITAL; one:ONE;}}', { payload: { n: 1 }, locale: defaultLocale })).toBe('ONE');
  });
  it('a plural selection that selects nothing takes the fallback chain', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });
    const files = '{{n:plural; one:{{n}} soubor; few:{{n}} soubory; other:{{n}} souborů; default:neznámý počet;}}';

    expect(resolve(files, { payload: { n: 5 }, locale: altLocale })).toBe('5 souborů');
    // Czech puts a fraction in `many`, which this placeholder writes no option for.
    expect(resolve(files, { payload: { n: 1.5 }, locale: altLocale })).toBe('neznámý počet');
    expect(resolve(files, { payload: {}, locale: altLocale })).toBe('neznámý počet');
    // The payload's own default outranks the message's, as it does for every selection.
    expect(resolve(files, { payload: { n: 1.5, default: 'PAYLOAD' }, locale: altLocale })).toBe('PAYLOAD');
    expect(reports).toEqual([]);
  });
  it('a plural selection over a value that is not a number fails and takes the chain', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });

    for (const n of ['abc', '', ' ', 'Infinity', '12px']) {
      expect(resolve('{{n:plural; one:ONE; other:OTHER; default:D;}}', { payload: { n }, locale: defaultLocale })).toBe('D');
    }

    expect(reports.map(({ code, origin }) => `${code}/${origin}`)).toEqual(Array(5).fill('failed-modifier/payload'));
  });
  it('`plural` takes its category from the number `number` would show', () => {
    const { resolve } = createParser({ modifierDefaults: { number: { minimumFractionDigits: 1 } } });
    const files = '{{n:number}} {{n:plural; one:soubor; few:soubory; many:souboru; other:souborů;}}';

    // `number` shows two fraction digits at most by default, so 1.999 is shown
    // as 2, and it is 2 whose category is asked for.
    expect(defaultParser.resolve(files, { payload: { n: 1.5 }, locale: altLocale })).toBe('1,5 souboru');
    expect(defaultParser.resolve(files, { payload: { n: 1.999 }, locale: altLocale })).toBe('2 soubory');
    expect(defaultParser.resolve(files, { payload: { n: 4.999 }, locale: altLocale })).toBe('5 souborů');
    // A layer that has `number` show a fraction has `plural` select for one,
    // whichever layer names it, the wrapper's included.
    expect(resolve(files, { payload: { n: 1 }, locale: altLocale })).toBe('1,0 souboru');
    expect(defaultParser.resolve(files, { payload: { n: 2 }, props: { number: { minimumFractionDigits: 1 } }, locale: altLocale })).toBe('2,0 souboru');
    expect(defaultParser.resolve(files, { payload: { n: { value: 1, props: { number: { minimumFractionDigits: 1 } } } }, locale: altLocale })).toBe('1,0 souboru');
  });
  it('`plural` reads the digits of `number` beneath its own, and nothing else of it', () => {
    const { resolve } = defaultParser;
    const pick = (props: Parser.Context['props'], n = 1.999) => resolve('{{n:plural; one:ONE; few:FEW; many:MANY; other:OTHER;}}', { payload: { n }, props, locale: altLocale });

    // Its own properties override `number`'s, property by property.
    expect(pick({ plural: { maximumFractionDigits: 3 } })).toBe('MANY');
    expect(pick({ number: { maximumFractionDigits: 0 }, plural: { maximumFractionDigits: 3 } })).toBe('MANY');
    expect(pick({ number: { maximumFractionDigits: 3 } })).toBe('MANY');
    // Its own minimum widens the default maximum the way `number`'s does.
    expect(pick({ plural: { minimumFractionDigits: 3 } }, 2)).toBe('MANY');
    // How a number is written, as against which digits it is shown with, is
    // not `plural`'s concern: a percent style would have it select for 50.
    expect(pick({ number: { style: 'percent' } }, 0.5)).toBe('MANY');
    // The rule type is what the modifier is, whatever a layer names.
    expect(resolve('{{n:plural; one:ONE; two:TWO; other:OTHER;}}', { payload: { n: 2 }, props: { plural: { type: 'ordinal' } }, locale: defaultLocale })).toBe('OTHER');
  });
  it('`plural` reads nothing of `number` but its digits', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });
    const number = { minimumFractionDigits: 1, get style(): string { throw new Error('read'); } };

    // A property of `number`'s that `plural` does not read is never asked for,
    // so one that raises when read leaves the selection unreported.
    expect(resolve('{{n:plural; one:ONE; few:FEW; many:MANY; other:OTHER;}}', { payload: { n: 1 }, props: { number } as Parser.Context['props'], locale: altLocale })).toBe('MANY');
    expect(reports).toEqual([]);
  });
  it('a plural selection the host cannot make fails and takes the chain', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });

    expect(resolve('{{n:plural; one:ONE; default:D;}}', { payload: { n: 5 }, props: { plural: { minimumFractionDigits: 3, maximumFractionDigits: 2 } }, locale: defaultLocale })).toBe('D');
    expect(reports.map(({ code }) => code)).toEqual(['failed-modifier']);
  });
  it('the host is asked for a category only where no number matched', () => {
    const { resolve } = defaultParser;

    const asked = askedForCategories(() => {
      expect(resolve('{{n:plural; 0:NONE; other:OTHER;}}', { payload: { n: 0 }, locale: defaultLocale })).toBe('NONE');
      expect(resolve('{{n:plural; 0:NONE; other:OTHER; default:D;}}', { payload: { n: 'abc' }, locale: defaultLocale })).toBe('D');
      expect(resolve('{{n:plural; 0:NONE; other:OTHER;}}', { payload: { n: 0 } })).toBe('');
      expect(resolve('{{n:plural; 0:NONE; other:OTHER;}}', { payload: { n: 3 }, locale: defaultLocale })).toBe('OTHER');
    });

    expect(asked).toEqual([[defaultLocale, { maximumFractionDigits: 2, type: 'cardinal' }]]);
  });
  it('an option a plural selection passes over is never read', () => {
    const read: string[] = [];
    const payload = { n: 1, get a() { read.push('a'); return 'A'; }, get b() { read.push('b'); return 'B'; } };

    expect(defaultParser.resolve('{{n:plural; one:{{a}}; other:{{b}};}}', { payload, locale: defaultLocale })).toBe('A');
    expect(read).toEqual(['a']);
  });
  it('`ordinal` selects by the ordinal rules, over integers alone', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });
    const place = '{{n}}{{n:ordinal; one:st; two:nd; few:rd; other:th; default:?;}}';
    const places = (ns: unknown[]) => ns.map((n) => resolve(place, { payload: { n }, locale: defaultLocale })).join(' ');

    expect(places([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111])).toBe('1st 2nd 3rd 4th 11th 12th 13th 21st 22nd 23rd 101st 111th');
    expect(places(['3.0', -1])).toBe('3.0rd -1st');
    expect(reports).toEqual([]);

    // An ordinal of a fraction names no position, whatever a locale's rules
    // would make of it.
    expect(places([1.5])).toBe('1.5?');
    expect(resolve('{{n:ordinal; one:ONE; two:TWO; many:MANY; other:OTHER; default:D;}}', { payload: { n: 1.5 }, locale: 'mk' })).toBe('D');
    expect(reports.map(({ code }) => code)).toEqual(['failed-modifier', 'failed-modifier']);
  });
  it('`ordinal` reads its own properties alone, and its rule type is pinned', () => {
    const asked = askedForCategories(() => {
      expect(defaultParser.resolve('{{n:ordinal; one:ONE; two:TWO; other:OTHER;}}', { payload: { n: 2 }, props: { number: { minimumFractionDigits: 1 }, ordinal: { type: 'cardinal', minimumIntegerDigits: 2 } }, locale: defaultLocale })).toBe('TWO');
    });

    expect(asked).toEqual([[defaultLocale, { minimumIntegerDigits: 2, type: 'ordinal' }]]);
  });
  it('a host that registers its own `plural` replaces the format\'s, and reads its own name alone', () => {
    const seen: unknown[] = [];
    const { resolve } = createParser({ customModifiers: { plural: ({ props }) => { seen.push({ ...props }); return 'HOST'; } } });

    expect(resolve('{{n:plural}}', { payload: { n: 1 }, props: { number: { minimumFractionDigits: 1 }, plural: { own: true } } as Parser.Context['props'], locale: defaultLocale })).toBe('HOST');
    expect(seen).toEqual([{ own: true }]);
  });
  it('a host formatter is built once for every request spelled alike', () => {
    const props = { currency: { currency: 'EUR' }, date: { timeZone: 'UTC' } };
    const once = (name: Parameters<typeof used>[0], message: string, v: unknown, locale = altLocale) => {
      const seen = used(name, () => {
        const [first, second] = [1, 2].map(() => defaultParser.resolve(message, { payload: { v }, props, locale }));

        expect(second).toBe(first);
      });

      expect([seen.length, new Set(seen).size]).toEqual([2, 1]);
    };

    once('NumberFormat', '{{v:number}}', 1234.5);
    once('NumberFormat', '{{v:currency}}', 2);
    once('DateTimeFormat', '{{v:date}}', 0);
    once('RelativeTimeFormat', '{{v:ago}}', -3600000);
    once('PluralRules', '{{v:plural; one:A; other:B;}}', 1);
    once('PluralRules', '{{v:ordinal; one:A; other:B;}}', 1, defaultLocale);
  });
  it('what a constructor writes to the request it was handed ends with the call', () => {
    // A locale no other test formats in, so no formatter is kept for it yet.
    const unseen = 'en-x-write';
    const Original = Intl.NumberFormat;
    const { resolve } = createParser();
    const asNumber = () => resolve('{{v:number}}', { payload: { v: 1.23456 }, locale: unseen });
    const clean = new Original(unseen, { maximumFractionDigits: 2 }).format(1.23456);

    Object.assign(Intl, { NumberFormat: function NumberFormat(locale: unknown, options: Record<string, unknown>) { options.maximumFractionDigits = 0; return new Original(locale as string, options); } });

    try {
      expect(asNumber()).toBe(new Original(unseen, { maximumFractionDigits: 0 }).format(1.23456));
    } finally {
      Object.assign(Intl, { NumberFormat: Original });
    }

    expect(asNumber()).toBe(clean);
  });
  it('what a constructor writes to a request no layer configured ends with the call', () => {
    // A locale no other test formats in, so no formatter is kept for it yet.
    const unseen = 'en-x-request';
    const written = <Name extends 'DateTimeFormat' | 'PluralRules'>(name: Name, write: (options: Record<string, unknown>) => void, message: string, v: number, clean: string) => {
      const Original = Intl[name] as new (locale: string, options: object) => object;
      const { resolve } = createParser();
      const asked = () => resolve(message, { payload: { v }, locale: unseen });
      Object.assign(Intl, { [name]: function Writing(locale: string, options: Record<string, unknown>) { write(options); return new Original(locale, options); } });

      try {
        expect(asked()).not.toBe(clean);
      } finally {
        Object.assign(Intl, { [name]: Original });
      }

      expect(asked()).toBe(clean);
    };

    written('DateTimeFormat', (options) => { options.year = '2-digit'; }, '{{v:date}}', 0, new Intl.DateTimeFormat(unseen).format(0));
    written('PluralRules', (options) => { options.type = 'ordinal'; }, '{{v:plural; two:O; other:C;}}', 2, 'C');
    written('PluralRules', (options) => { options.type = 'cardinal'; }, '{{v:ordinal; two:O; other:C;}}', 2, 'O');
  });
  it('a constructor installed after the package loaded is asked on every call', () => {
    const Original = Intl.NumberFormat;
    const twice = () => [1, 2].forEach(() => expect(defaultParser.resolve('{{v:number}}', { payload: { v: 1234 }, locale: defaultLocale })).toBe('1,234'));
    let builds = 0;

    // A subclass, and a Proxy of the host's own that prints as native code.
    expect(built('NumberFormat', twice)).toHaveLength(2);

    Object.assign(Intl, { NumberFormat: new Proxy(Original, { construct: (target, args: [string, object]) => { builds += 1; return new target(...args); } }) });

    try {
      twice();
    } finally {
      Object.assign(Intl, { NumberFormat: Original });
    }

    expect(builds).toBe(2);
  });
  it('a polyfill already in place when the package loaded is asked on every call', async () => {
    const Original = Intl.NumberFormat;
    let builds = 0;

    Object.assign(Intl, {
      NumberFormat: class extends Original {
        constructor(...args: ConstructorParameters<typeof Original>) {
          super(...args);
          builds += 1;
        }
      },
    });

    try {
      vi.resetModules();

      const { createParser: loaded } = await import('@curly-message/parser');
      const { resolve } = loaded();
      const [first, second] = [1, 2].map(() => resolve('{{v:number}}', { payload: { v: 1234 }, locale: defaultLocale }));

      expect(second).toBe(first);
      expect(builds).toBe(2);
    } finally {
      Object.assign(Intl, { NumberFormat: Original });
      vi.resetModules();
    }
  });
  it('a host formatter is kept for the exact spelling of its request, types included', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });
    const number = (options: object) => resolve('{{v:number; default:D}}', { payload: { v: 12345.5 }, props: { number: options }, locale: defaultLocale });

    expect(number({ useGrouping: false })).toBe('12345.5');
    expect(number({ useGrouping: 'false' })).toBe('12,345.5');
    expect(number({ 'useGrouping","boolean",false': true })).toBe('12,345.5');
    expect(number({ minimumFractionDigits: null })).toBe('12,345.5');
    expect(reports).toEqual([]);

    // JSON writes `NaN` as it writes `null`, and the host refuses the one it
    // takes the other for.
    expect(number({ minimumFractionDigits: NaN })).toBe('D');
    expect(reports.map(({ code }) => code)).toEqual(['failed-modifier']);
  });
  it('a request the host refuses is never kept', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });

    [1, 2].forEach(() => expect(resolve('{{v:number; default:D}}', { payload: { v: 1 }, props: { number: { minimumFractionDigits: NaN } }, locale: defaultLocale })).toBe('D'));
    expect(reports.map(({ code }) => code)).toEqual(['failed-modifier', 'failed-modifier']);
  });
  it('a request holding an object is built afresh, since converting it runs host code', () => {
    let calls = 0;
    const currency = { toString: () => (calls++ % 2 ? 'USD' : 'EUR') };
    const amounts = [1, 2, 3, 4].map(() => defaultParser.resolve('{{v:currency}}', { payload: { v: 1 }, props: { currency: { currency } } as unknown as Parser.Context['props'], locale: defaultLocale }));

    expect(amounts).toEqual(['€1.00', '$1.00', '€1.00', '$1.00']);
  });
  it('a host formatter table keeps 256 requests, the oldest making room', () => {
    const number = (tag: number) => defaultParser.resolve('{{v:number}}', { payload: { v: 1 }, props: { number: { tag: `evicted ${tag}` } } as Parser.Context['props'], locale: defaultLocale });
    const seen = used('NumberFormat', () => {
      for (let tag = 0; tag <= 256; tag += 1) number(tag);

      number(256);
      number(0);
    });

    expect(seen).toHaveLength(259);
    expect(seen[257]).toBe(seen[256]);
    expect(seen[258]).not.toBe(seen[0]);
  });
  it('a request with a part or a key past the bounds is never kept', () => {
    const locale = `en-x-${Array(10).fill('abcdefgh').join('-')}`;
    const long = 'x'.repeat(65);
    const many = Object.fromEntries(Array.from({ length: 40 }, (_, index) => [`option ${index}`, 'x'.repeat(30)]));
    const seen = used('NumberFormat', () => {
      [1, 2].forEach(() => {
        expect(defaultParser.resolve('{{v:number}}', { payload: { v: 1234 }, locale })).toBe('1,234');
        expect(defaultParser.resolve('{{v:number}}', { payload: { v: 1234 }, props: { number: { [long]: 1 } }, locale: defaultLocale })).toBe('1,234');
        expect(defaultParser.resolve('{{v:number}}', { payload: { v: 1234 }, props: { number: { tag: long } } as Parser.Context['props'], locale: defaultLocale })).toBe('1,234');
        expect(defaultParser.resolve('{{v:number}}', { payload: { v: 1234 }, props: { number: many }, locale: defaultLocale })).toBe('1,234');
      });
    });

    expect(new Set(seen).size).toBe(8);
  });
  it('a formatting modifier reads its properties from `props`, never from an option', () => {
    const { resolve } = defaultParser;
    const usd = (amount: number) => new Intl.NumberFormat(defaultLocale, { style: 'currency', currency: 'USD' }).format(amount);
    const digits = (amount: number, maximumFractionDigits: number) => new Intl.NumberFormat(defaultLocale, { maximumFractionDigits }).format(amount);
    const relative = (delta: number, unit: Intl.RelativeTimeFormatUnit) => new Intl.RelativeTimeFormat(defaultLocale, { numeric: 'auto' }).format(delta, unit);
    const week = -7 * 24 * 60 * 60 * 1000;

    // A placeholder segment spelled like a property is an option, and an
    // option reaches no layer: the ratio stays 1, the maximum stays two, and
    // the unit stays the one the climb selects.
    expect(resolve('{{v:currency; ratio:100}}', { payload: { v: 2 }, props: { currency: { currency: 'USD' } }, locale: defaultLocale })).toBe(usd(2));
    expect(resolve('{{v:currency}}', { payload: { v: 2 }, props: { currency: { currency: 'USD', ratio: 100 } }, locale: defaultLocale })).toBe(usd(200));

    expect(resolve('{{v:number; maximumFractionDigits:4}}', { payload: { v: 1.23456 }, locale: defaultLocale })).toBe(digits(1.23456, 2));
    expect(resolve('{{v:number}}', { payload: { v: 1.23456 }, props: { number: { maximumFractionDigits: 4 } }, locale: defaultLocale })).toBe(digits(1.23456, 4));

    expect(resolve('{{v:ago; format:day}}', { payload: { v: week }, locale: defaultLocale })).toBe(relative(-1, 'week'));
    expect(resolve('{{v:ago}}', { payload: { v: week }, props: { ago: { format: 'day' } }, locale: defaultLocale })).toBe(relative(-7, 'day'));
  });
  it('custom modifier works', () => {
    const resolve = resolverFor<{ data?: any }>(defaultLocale, createParser({
      customModifiers: {
        test: ({ value }) => value,
      },
    }));

    expect(resolve('common.modifier_custom', { data: 'TEST_STRING' })).toBe('TEST_STRING');
  });
  it('a modifier is handed the value as text, its options and the locale', () => {
    const seen: unknown[] = [];
    const { resolve } = createParser({ customModifiers: { 'x-see': ({ value, options, locale }) => { seen.push({ value, options: options.map(({ key, value }) => ({ key, value })), locale }); return 'DONE'; } } });

    // A modifier receives the value, the options, the default, the locale and
    // the props. The default and the props are handed over above; these are the
    // other three, and no modifier sees a value at the type it was authored
    // with.
    expect(resolve('{{v:x-see; 10:TEN; 2:TWO; abc:X; z; w:; default:D}}', { payload: { v: { a: 1 } }, locale: altLocale })).toBe('DONE');
    expect(resolve('{{v:x-see; a\\:b : X ; \\ :SPACE}}', { payload: { v: 1 }, locale: defaultLocale })).toBe('DONE');
    expect(resolve('{{v:x-see}}', { payload: { v: 'V' } })).toBe('DONE');

    expect(seen).toEqual([
      // Every segment but the inline default, in the order the message wrote
      // them, each key and value unescaped and trimmed the way a key is.
      {
        value: '{"a":1}',
        options: [
          { key: '10', value: 'TEN' },
          { key: '2', value: 'TWO' },
          { key: 'abc', value: 'X' },
          { key: 'z', value: 'z' },
          { key: 'w', value: '' },
        ],
        locale: altLocale,
      },
      { value: '1', options: [{ key: 'a:b', value: 'X' }, { key: ' ', value: 'SPACE' }], locale: defaultLocale },
      // A message that names no option hands over an empty list rather than
      // nothing, and a caller that named no locale hands over none.
      { value: 'V', options: [], locale: undefined },
    ]);
  });
  it('a modifier name selects on its unescaped spelling, like a key', () => {
    const { resolve } = createParser({ customModifiers: { 'x-a:b': () => 'COLON', 'x-c ': () => 'SPACE' } });

    expect(resolve('{{v:x-a\\:b}}', { payload: { v: 1 }, locale: defaultLocale })).toBe('COLON');
    expect(resolve('{{v:x-c\\ }}', { payload: { v: 1 }, locale: defaultLocale })).toBe('SPACE');
  });
  it('a modifier name keeps every colon after the first, like an option value', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ customModifiers: { 'x-a:b': () => 'COLON' }, onReport: (report) => { reports.push(report); } });

    // The first colon of a declaration separates the key from the modifier and
    // every later one is part of the name, so a name carrying one needs no
    // escape and escaping it names the same modifier. The rule is what keeps a
    // name with something appended to it from running the modifier it starts
    // with.
    expect(resolve('{{v:x-a:b}}', { payload: { v: 1 }, locale: defaultLocale })).toBe('COLON');
    expect(resolve('{{v:x-a\\:b}}', { payload: { v: 1 }, locale: defaultLocale })).toBe('COLON');
    expect(resolve('{{v:number:x; default:D}}', { payload: { v: 1.5 }, locale: defaultLocale })).toBe('D');

    expect(reports.map(({ code }) => code)).toEqual(['unknown-modifier']);
    expect(reports[0].text).toBe('{{v:number:x; default:D}}');
  });
  it('a modifier answers with a host value, converted like any other', () => {
    const { resolve } = createParser({
      customModifiers: {
        'x-void': () => undefined,
        'x-obj': () => ({ a: 1 }),
        'x-arr': () => [1, 2],
        'x-circ': () => circular,
      },
    });
    const payload = { v: 1 };

    // A plain object and an array serialize, the way a payload value does.
    expect(resolve('{{v:x-obj}}', { payload, locale: defaultLocale })).toBe('{"a":1}');
    expect(resolve('{{v:x-arr}}', { payload, locale: defaultLocale })).toBe('[1,2]');

    // An answer that is nothing, or that no conversion can describe, is no
    // answer: the placeholder takes the fallback chain rather than rendering
    // the host's own word for it.
    expect(resolve('{{v:x-void; default:D}}', { payload, locale: defaultLocale })).toBe('D');
    expect(resolve('{{v:x-void}}', { payload, locale: defaultLocale })).toBe('');
    expect(resolve('{{v:x-circ; default:D}}', { payload, locale: defaultLocale })).toBe('D');
  });
  it('an answer no conversion can describe is reported, and one that is nothing is not', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({
      customModifiers: {
        'x-void': () => undefined,
        'x-circ': () => circular,
        'x-opaque': () => new Opaque(),
      },
      onReport: (report) => { reports.push(report); },
    });
    const payload = { v: 1 };

    // A modifier's answer converts the way a payload entry does, so an answer
    // it cannot describe is described as missing the same way one of those is.
    expect(resolve('{{v:x-circ; default:D}}', { payload, locale: defaultLocale, id: 'common.opaque' })).toBe('D');

    expect(reports).toEqual([{
      code: 'unserializable-value',
      origin: 'payload',
      message: 'A value could not become text, so resolution read it as missing.',
      id: 'common.opaque',
      text: '{{v:x-circ; default:D}}',
    }]);

    expect(resolve('{{v:x-opaque; default:D}}', { payload, locale: defaultLocale })).toBe('D');

    expect(reports.map(({ code }) => code)).toEqual(['unserializable-value', 'unserializable-value']);

    // An answer that is nothing at all is an absent answer, not one that could
    // not be described, so it takes the chain without reporting.
    expect(resolve('{{v:x-void; default:D}}', { payload, locale: defaultLocale })).toBe('D');
    expect(resolve('{{v:x-void}}', { payload, locale: defaultLocale })).toBe('');

    expect(reports).toHaveLength(2);
  });
  it('the fallback chain waits for a reader, and reports only what one read', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });
    const payload = { v: 1, default: circular };

    // The value resolved, so nothing read the chain and nothing went missing.
    expect(resolve('{{v:number}}', { payload, locale: defaultLocale })).toBe('1');
    expect(reports).toHaveLength(0);

    // A two-leg comparison reads the chain no earlier: the strict leg answers
    // where the equality leg did not, and the default stays behind both.
    expect(resolve('{{v:lte; 5:FIVE}}', { payload, locale: defaultLocale })).toBe('FIVE');
    expect(reports).toHaveLength(0);

    // And the equality leg answering does not pay for the strict one either:
    // the strict leg is handed over unread, so a hit leaves the entry behind
    // it unconverted rather than converting it for an answer nobody wanted.
    expect(resolve('{{v:lte; 1:ONE}}', { payload, locale: defaultLocale })).toBe('ONE');
    expect(resolve('{{v:gte; 1:ONE}}', { payload, locale: defaultLocale })).toBe('ONE');
    expect(reports).toHaveLength(0);

    // A selection matching nothing does read it, and there the entry no
    // conversion can describe is a value resolution read as missing.
    expect(resolve('{{v:eq; 2:TWO}}', { payload, locale: defaultLocale })).toBe('');
    expect(reports.map(({ code }) => code)).toEqual(['unserializable-value']);
  });
  it('a placeholder that names `default` reads that entry once', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });

    // The payload's root `default` is this placeholder's own value, and the
    // chain link behind it is the same entry. One entry that cannot become
    // text is one value that went missing, not two.
    expect(resolve('{{default}}', { payload: { default: circular }, locale: defaultLocale })).toBe('');
    expect(reports.map(({ code }) => code)).toEqual(['unserializable-value']);

    // A modifier that cannot format it reads the chain, and lands back on the
    // text the same entry already gave: the payload still speaks for the key
    // it carries, whatever that key is called.
    expect(resolve('{{default:number}}', { payload: { default: 'abc' }, locale: defaultLocale })).toBe('abc');
  });
  it('a placeholder that asks its fallback chain twice converts it once', () => {
    const reports: Report[] = [];
    const seen: unknown[] = [];
    const { resolve } = createParser({
      customModifiers: {
        'x-void': ({ defaultValue }) => { seen.push(defaultValue); },
        'x-raise': ({ defaultValue }) => { seen.push(defaultValue); throw new Error('MODIFIER FAILURE'); },
      },
      onReport: (report) => { reports.push(report); },
    });
    const payload = { v: 1, default: circular };

    // Only a custom modifier asks twice: every built-in that reads the chain
    // returns what it read, so its answer converts and the placeholder never
    // comes back. One entry that cannot become text is one value that went
    // missing, however many times the placeholder asked for it.
    expect(resolve('{{v:x-void}}', { payload, locale: defaultLocale })).toBe('');
    expect(reports.map(({ code }) => code)).toEqual(['unserializable-value']);

    // And a modifier that raises after reading lands on the same chain, not on
    // a second walk of it. The raise earns a report of its own; what the chain
    // owes is the one entry it could not describe, read once more and not twice.
    expect(resolve('{{v:x-raise; default:INLINE}}', { payload, locale: defaultLocale })).toBe('INLINE');
    expect(reports.map(({ code }) => code)).toEqual(['unserializable-value', 'unserializable-value', 'failed-modifier']);

    expect(seen).toEqual(['', 'INLINE']);
  });
  it('a modifier the parser does not know resolves to the fallback chain and reports it', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });

    expect(resolve('{{value:duration; 1:one; default:many}}', { payload: { value: 1 }, id: 'common.duration' })).toBe('many');
    expect(resolve('{{value:duration; 1:one}}', { payload: { value: 1 } })).toBe('');
    expect(resolve('{{value:GT; 1:ONE; default:FALLBACK}}', { payload: { value: 1 } })).toBe('FALLBACK');
    expect(resolve('{{value:x-icon; ok:CHECK; default:FALLBACK}}', { payload: { value: 'ok' } })).toBe('FALLBACK');
    expect(resolve('{{value:duration; 1:one; default:FALLBACK}}', { payload: {} })).toBe('FALLBACK');

    expect(reports).toHaveLength(5);
    expect(reports[0]).toEqual({
      code: 'unknown-modifier',
      origin: 'message',
      message: 'A placeholder named a modifier this parser does not know.',
      id: 'common.duration',
      text: '{{value:duration; 1:one; default:many}}',
    });
  });
  it('the modifier registry holds modifiers alone', () => {
    const reports: Report[] = [];
    // The types admit modifiers alone, but a JavaScript caller reaches this
    // table with anything, and the parser's own exports once reached it with a
    // data table of their own.
    const registry = { agoMap: [{ key: 'second', multiplier: 1000 }], eq: 'not a modifier' } as any;
    const { resolve } = createParser({ customModifiers: registry, onReport: (entry) => reports.push(entry) });

    expect(resolve('{{v:agoMap; default:D}}', { payload: { v: 'X' } })).toBe('D');
    // An entry that is not a modifier registers none, so it takes no name a
    // message can write and shadows no modifier that already answers to one.
    expect(resolve('{{v; X:HIT; default:D}}', { payload: { v: 'X' } })).toBe('HIT');
    expect(resolve('{{v:eq; X:HIT; default:D}}', { payload: { v: 'X' } })).toBe('HIT');
    expect(reports.map(({ code }) => code)).toEqual(['unknown-modifier']);
  });
  it('the modifier registry is read as own properties, never through a prototype', () => {
    const reports: Report[] = [];
    // A registry is a caller's object like the payload and the props layers,
    // and it is read the same way: what it inherits it does not hold. Types
    // describe a table's shape, never whose object the entries sit on.
    const inherited = Object.create({ 'x-inherited': () => 'INHERITED' });
    const { resolve } = createParser({ customModifiers: inherited, onReport: (entry) => reports.push(entry) });

    expect(resolve('{{v:x-inherited; default:D}}', { payload: { v: 'X' } })).toBe('D');
    // The prototype every object inherits from is the same story one step
    // further out: a name written there registers no modifier, and one written
    // over a built-in leaves the built-in answering.
    expect(polluted('x-polluted', () => 'HIJACKED', () => createParser({ customModifiers: {} }).resolve('{{v:x-polluted; default:D}}', { payload: { v: 'X' } }))).toBe('D');
    expect(polluted('number', () => 'HIJACKED', () => createParser({ customModifiers: {} }).resolve('{{v:number}}', { payload: { v: 1.5 }, locale: defaultLocale }))).toBe('1.5');
    expect(reports.map(({ code }) => code)).toEqual(['unknown-modifier']);
  });
  it('a modifier registered under a prototype name answers to it', () => {
    const reports: Report[] = [];
    // A registry reaches the parser from JavaScript, where a name a prototype
    // already answers to is a name like any other. The table is built onto a
    // null prototype and finished with a spread, which defines rather than
    // assigns, so the name stays the table's own.
    const registry: Parser.Options['customModifiers'] = { ['__proto__']: ({ value }) => `HIT:${value}` };
    const { resolve } = createParser({ customModifiers: registry, onReport: (entry) => reports.push(entry) });

    expect(resolve('{{v:__proto__; default:D}}', { payload: { v: 'X' } })).toBe('HIT:X');
    expect(reports).toHaveLength(0);
  });
  it('a modifier the caller registers is one the parser knows', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({
      customModifiers: { duration: ({ value }) => (`${value}` === '1' ? 'one' : 'many') },
      onReport: (report) => { reports.push(report); },
    });

    expect(resolve('{{value:duration}}', { payload: { value: 1 } })).toBe('one');
    expect(resolve('{{value:duration}}', { payload: { value: 7 } })).toBe('many');

    expect(reports).toHaveLength(0);
  });
  it('the modifier registry is read once, when the parser is created', () => {
    const reports: string[] = [];
    const registry: Record<string, unknown> = { kept: () => 'KEPT', gone: () => 'GONE' };
    const { compile, resolve } = createParser({ customModifiers: registry as Parser.Options['customModifiers'], onReport: (report) => { reports.push(`${report.code}/${report.text}`); } });
    const message = '{{v:shout; default:D}} {{v:kept; default:D}} {{v:gone; default:D}}';
    const compiled = compile(message);
    const both = () => {
      const fromText = [resolve(message, { payload: { v: 'a' } }), reports.splice(0)];

      expect([compiled.resolve({ payload: { v: 'a' } }), reports.splice(0)]).toEqual(fromText);

      return fromText;
    };
    const before = both();

    expect(before).toEqual(['D KEPT GONE', ['unknown-modifier/{{v:shout; default:D}}']]);

    // An entry added, replaced or deleted afterwards changes nothing: a name
    // added later is one nobody registered, and one deleted still answers.
    registry.shout = ({ value }: { value: string }) => value.toUpperCase();
    registry.kept = () => 'REPLACED';
    delete registry.gone;
    expect(both()).toEqual(before);

    // An accessor runs once, when the parser is created, and what it answered
    // then is what every call reads.
    let reads = 0;
    const read = createParser({ customModifiers: Object.defineProperty({}, 'shout', { enumerable: true, get: () => { reads += 1; return () => `READ ${reads}`; } }) });

    const context = { payload: { v: 'a' } };

    expect([read.resolve('{{v:shout}}', context), read.compile('{{v:shout}}').resolve(context), read.resolve('{{v:shout}}', context)]).toEqual(['READ 1', 'READ 1', 'READ 1']);
    expect(reads).toBe(1);
  });
  it('what a registered modifier does is its own on every call', () => {
    let mode = 'lower';
    const { compile, resolve } = createParser({ customModifiers: { shout: ({ value }) => (mode === 'upper' ? value.toUpperCase() : value) } });
    const compiled = compile('{{v:shout}}');

    expect([resolve('{{v:shout}}', { payload: { v: 'a' } }), compiled.resolve({ payload: { v: 'a' } })]).toEqual(['a', 'a']);
    mode = 'upper';
    expect([resolve('{{v:shout}}', { payload: { v: 'a' } }), compiled.resolve({ payload: { v: 'a' } })]).toEqual(['A', 'A']);
  });
  it('a modifier the caller registers under a built-in name answers in its place', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({
      customModifiers: { eq: ({ value }) => `CUSTOM:${value}`, number: () => 'CUSTOM NUMBER' },
      onReport: (report) => { reports.push(report); },
    });

    // A caller's table layers over the built-in one rather than under it, so a
    // name it carries is the modifier a message writing that name reaches —
    // the placeholder that names none and runs `eq` included.
    expect(resolve('{{v:eq; X:HIT; default:D}}', { payload: { v: 'X' } })).toBe('CUSTOM:X');
    expect(resolve('{{v; X:HIT; default:D}}', { payload: { v: 'X' } })).toBe('CUSTOM:X');
    expect(resolve('{{v:number}}', { payload: { v: 1.5 }, locale: defaultLocale })).toBe('CUSTOM NUMBER');

    expect(reports).toHaveLength(0);
  });
  it('a value that cannot become text is reported, and one nobody passed is not', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });

    expect(resolve('{{v; default:INLINE}}', { payload: { v: circular }, id: 'common.opaque' })).toBe('INLINE');

    expect(reports).toHaveLength(1);
    expect(reports[0]).toEqual({
      code: 'unserializable-value',
      origin: 'payload',
      message: 'A value could not become text, so resolution read it as missing.',
      id: 'common.opaque',
      text: '{{v; default:INLINE}}',
    });

    expect(resolve('{{v; default:INLINE}}', { payload: { v: circular, default: new Opaque() } })).toBe('INLINE');

    expect(reports.map(({ code }) => code)).toEqual(['unserializable-value', 'unserializable-value', 'unserializable-value']);

    expect(resolve('{{v; default:INLINE}}', { payload: {} })).toBe('INLINE');
    expect(resolve('{{v}}', { payload: { v: { value: undefined } } })).toBe('');
    expect(resolve('{{v}}', { payload: { v: 'TEXT' } })).toBe('TEXT');

    expect(reports).toHaveLength(3);
  });
  it('a default nobody reads is never consulted, and one that is read still reports', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });

    expect(resolve('{{v}} {{v}} {{v}}', { payload: { v: 'A', default: circular } })).toBe('A A A');

    expect(reports).toHaveLength(0);

    expect(resolve('{{v}}', { payload: { default: circular } })).toBe('');

    expect(reports.map(({ code }) => code)).toEqual(['unserializable-value']);
  });
  it('a chain link whose read raises is reported like a value that could not become text', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });
    const raise = () => { throw new Error('NO READ'); };

    expect(resolve('{{v; default:INLINE}}', { payload: { get v() { return raise(); } } })).toBe('INLINE');
    expect(resolve('{{v; default:INLINE}}', { payload: { v: { get value() { return raise(); } } } })).toBe('INLINE');
    expect(resolve('{{v; default:INLINE}}', { payload: { v: { value: undefined, get default() { return raise(); } } } })).toBe('INLINE');
    expect(resolve('{{v; default:INLINE}}', { payload: { get default() { return raise(); } } })).toBe('INLINE');

    expect(reports.map(({ code }) => code)).toEqual(Array(4).fill('unserializable-value'));

    // A link that raises is read once, like any other link: the chain behind it
    // resolves from the report, not from a second read of the same entry.
    expect(resolve('{{default}}', { payload: { get default() { return raise(); } } })).toBe('');
    expect(resolve('{{v}}', { payload: { v: { get value() { return raise(); }, get default() { return raise(); } } } })).toBe('');

    expect(reports).toHaveLength(7);
  });
  it('a modifier reads a payload default as text, whatever type the payload gave it', () => {
    const seen: unknown[] = [];
    const { resolve } = createParser({ customModifiers: { test: ({ defaultValue }) => { seen.push(defaultValue); return 'DONE'; } } });

    expect(resolve('{{value:test}}', { payload: { value: 'V', default: 0 } })).toBe('DONE');
    expect(resolve('{{value:test}}', { payload: { value: 'V', default: false } })).toBe('DONE');
    expect(resolve('{{value:test}}', { payload: { value: 'V', default: null } })).toBe('DONE');
    expect(resolve('{{value:test}}', { payload: { value: 'V', default: [1, 2] } })).toBe('DONE');
    expect(resolve('{{value:test; default:INLINE}}', { payload: { value: 'V' } })).toBe('DONE');

    expect(seen).toEqual(['0', 'false', 'null', '[1,2]', 'INLINE']);
  });
  it('a modifier reads its default through an accessor, so the read is what walks the chain', () => {
    const reports: Report[] = [];
    const descriptors: (PropertyDescriptor | undefined)[] = [];
    const { resolve } = createParser({
      customModifiers: {
        'x-descriptor': (config) => { descriptors.push(Object.getOwnPropertyDescriptor(config, 'defaultValue')); return 'DONE'; },
        'x-named': ({ value }) => value,
        'x-copy': (config) => ({ ...config }).value,
      },
      onReport: (report) => { reports.push(report); },
    });
    const payload = { v: 'V', default: circular };

    expect(resolve('{{v:x-descriptor}}', { payload: { v: 'V', default: 'D' } })).toBe('DONE');
    expect(typeof descriptors[0]?.get).toBe('function');
    expect(descriptors[0]).toMatchObject({ enumerable: true, configurable: true });
    expect(descriptors[0]).not.toHaveProperty('value');

    // The chain is work the read does, so a modifier taking the keys it needs
    // by name never reaches the link nothing can describe, and one copying the
    // config generically reads the accessor and does.
    expect(resolve('{{v:x-named}}', { payload })).toBe('V');
    expect(reports).toHaveLength(0);

    expect(resolve('{{v:x-copy}}', { payload })).toBe('V');
    expect(reports.map(({ code }) => code)).toEqual(['unserializable-value']);
  });
  it('a modifier input kept past its resolution resolves nothing once the resolution returned', () => {
    const reports: Report[] = [];
    const kept: Parameters<Modifier.T>[0][] = [];
    let defaultReads = 0;
    const { resolve } = createParser({
      customModifiers: { 'x-keep': (input) => { kept.push(input); return 'NOW'; } },
      onReport: (report) => { reports.push(report); },
    });

    expect(resolve('{{v:x-keep; a:A{{w:zz}}; default:D{{w:zz}};}}', { payload: { v: 1, w: 2 } })).toBe('NOW');
    expect(resolve('{{v:x-keep}}', { payload: { v: 1, get default() { defaultReads += 1; return 'D'; } } })).toBe('NOW');

    // Read only after `resolve` returned, the default and the option values
    // render nothing, report nothing and call no accessor of the payload.
    expect(kept.map(({ defaultValue, options }) => [defaultValue, options.map(({ value }) => value)])).toEqual([['', ['']], ['', []]]);
    expect(reports).toEqual([]);
    expect(defaultReads).toBe(0);
  });
  it('a modifier input read during its resolution reads the same text once the resolution returned', () => {
    const reports: Report[] = [];
    const kept: Parameters<Modifier.T>[0][] = [];
    let defaultReads = 0;
    const { resolve } = createParser({
      customModifiers: { 'x-keep': (input) => { kept.push(input); return `${input.defaultValue}|${input.options.map(({ value }) => value).join()}`; } },
      onReport: (report) => { reports.push(report); },
    });

    expect(resolve('{{v:x-keep; a:A{{w:zz}}; default:D{{w:zz}};}}', { payload: { v: 1, w: 2 } })).toBe('D|A');
    expect(resolve('{{v:x-keep}}', { payload: { v: 1, get default() { defaultReads += 1; return 'P'; } } })).toBe('P|');
    expect(reports.map(({ code }) => code)).toEqual(['unknown-modifier', 'unknown-modifier']);
    expect(defaultReads).toBe(1);

    expect(kept.map(({ defaultValue, options }) => [defaultValue, options.map(({ value }) => value)])).toEqual([['D', ['A']], ['P', []]]);
    expect(reports).toHaveLength(2);
    expect(defaultReads).toBe(1);
  });
  it('a chain of 32 kept option values, each read from another placeholder, resolves in full', () => {
    const { resolve, deepest, reports } = keeping();

    expect(resolve(`${'{{x:x-keep; o:{{x:x-read; default:D}}}}'.repeat(32)}{{x:x-read}}`, { payload: { x: 1 } })).toBe(`${'k'.repeat(32)}e`);
    expect(deepest()).toBe(32);
    expect(reports).toEqual([]);
  });
  it.each([33, 50, 200])('the 33rd of %i kept option values read in a chain is refused, and the modifier that asked is answered the empty string', (kept) => {
    const { resolve, deepest, left, reports } = keeping();

    // The message is flat, so the nesting limit never meets it: what stops the
    // chain is how many of those renders are in progress, and the read past
    // that answers the empty string to a modifier that then answers with it.
    // The empty string is an answer, so the default beside it is not taken.
    expect(resolve(`${'{{x:x-keep; o:{{x:x-read; default:D}}}}'.repeat(kept)}{{x:x-read}}`, { payload: { x: 1 } })).toBe('k'.repeat(kept));
    expect(deepest()).toBe(33);
    expect(left()).toBe(kept - 33);
    expect(reports).toEqual([]);
  });
  it('a kept default and the option of a kept input count as a kept option value does', () => {
    const run = (slot: string, kept: number) => {
      const { resolve, reports } = keeping();

      return [resolve(`${slot.repeat(kept)}{{x:x-read}}`, { payload: { x: 1 } }), reports.map(({ code }) => code)];
    };

    expect(run('{{x:x-keep-default; default:{{x:x-read}}}}', 32)).toEqual([`${'k'.repeat(32)}e`, []]);
    expect(run('{{x:x-keep-default; default:{{x:x-read}}}}', 33)).toEqual(['k'.repeat(33), []]);
    expect(run('{{x:x-keep-input; o:{{x:x-read}}}}', 32)).toEqual([`${'k'.repeat(32)}e`, []]);
    expect(run('{{x:x-keep-input; o:{{x:x-read}}}}', 33)).toEqual(['k'.repeat(33), []]);
  });
  it('a modifier reading its own options and default is counted by the nesting limit alone', () => {
    const { resolve, deepest, full, reports } = keeping();

    // 32 kept values are being read, each from inside the one before, so the
    // count is full, and the innermost of them holds a placeholder whose
    // modifier reads its own option and its own default. Neither read leaves
    // the placeholder that asked, so neither is a 33rd and both answer.
    expect(resolve(`{{x:x-keep; o:{{x:x-own; o:a; default:b}}}}${'{{x:x-keep; o:{{x:x-read}}}}'.repeat(31)}{{x:x-read}}`, { payload: { x: 1 } })).toBe(`${'k'.repeat(32)}ab`);
    expect(deepest()).toBe(32);
    expect(reports).toEqual([]);

    // A modifier is the current one again once a modifier called beneath it
    // has returned or raised, so the default it reads next is still its own.
    expect(resolve(full('{{x:x-own-after; o:{{x:x-value}}; default:b}}'), { payload: { x: 1 } })).toBe(`${'k'.repeat(32)}1b`);
    expect(reports).toEqual([]);
    expect(resolve(full('{{x:x-own-after; o:<{{x:x-raise}}>; default:b}}'), { payload: { x: 1 } })).toBe(`${'k'.repeat(32)}<>b`);
    expect(reports.map(({ code, text }) => [code, text])).toEqual([['failed-modifier', '{{x:x-raise}}']]);
  });
  it('each hop of a kept chain may read its own options eight levels deep', () => {
    const { resolve, deepest, reports } = keeping();
    const own = (levels: number, innermost: string): string => (levels <= 1 ? innermost : `{{x:x-own; o:${own(levels - 1, innermost)}}}`);

    // The count is of renders asked for from outside their placeholder, so
    // what a hop nests in its own options costs it nothing of the 32.
    expect(resolve(`${`{{x:x-keep; o:${own(7, '{{x:x-read}}')}}}`.repeat(32)}{{x:x-read}}`, { payload: { x: 1 } })).toBe(`${'k'.repeat(32)}e`);
    expect(deepest()).toBe(32);
    expect(reports).toEqual([]);
  });
  it('a refused read is not kept: the value renders for a later read, and the placeholder that owns it reads its own', () => {
    const { resolve, spare, reports } = keeping();
    const chain = (kept: number, innermost: string) => `{{x:x-keep; o:${innermost}}}${'{{x:x-keep; o:{{x:x-read}}}}'.repeat(kept - 1)}{{x:x-read}}`;

    // The innermost hop of 32 reads a value kept outside the chain: the 33rd
    // render, refused. The placeholder after the chain reads the same value
    // with nothing in progress, and it renders.
    expect(resolve(`{{x:x-spare; o:S}}${chain(32, '<{{x:x-read-spare}}>')}{{x:x-read-spare}}`, { payload: { x: 1 } })).toBe(`${'k'.repeat(32)}<>S`);
    expect(reports).toEqual([]);

    // A placeholder that kept its own input starts the chain from its own
    // option, and the innermost hop is refused that placeholder's default.
    // The placeholder still owns it: its modifier answers nothing, and its
    // fallback chain is the default it wrote.
    expect(resolve(`${chain(32, '<{{x:x-read-spare-default}}>').slice(0, -'{{x:x-read}}'.length)}[{{x:x-spare-own; o:{{x:x-read}}; default:D}}]`, { payload: { x: 1 } })).toBe(`${'k'.repeat(32)}[D]`);
    expect(reports).toEqual([]);
    expect(spare()?.defaultValue).toBe('D');
  });
  it('a read refused while a value becomes text answers the empty string to that conversion, and nothing fails', () => {
    const { resolve, spare, reports } = keeping();
    let read: string | undefined;
    let coercions = 0;
    // A class instance says what it is through its own `toString`.
    const reading = new class Reading { toString() { coercions += 1; read = spare()?.options[0].value; return 'T'; } }();

    // The value becomes text with 32 reads in progress, and the read it makes
    // is a 33rd. The conversion is answered the empty string and goes on: the
    // value is the text it then says it is, for both placeholders that name
    // it, and every `x-read` answers what it read.
    const innermost = '[{{t:x-value; default:D}}{{t}}]';

    expect(resolve(`{{x:x-spare; o:S}}{{x:x-keep; o:${innermost}}}${'{{x:x-keep; o:{{x:x-read}}}}'.repeat(31)}{{x:x-read}}`, { payload: { x: 1, t: reading } })).toBe(`${'k'.repeat(32)}[TT]`);
    expect(read).toBe('');
    expect(coercions).toBe(1);
    expect(reports).toEqual([]);
    coercions = 0;

    // The near miss: the same value read with one render in progress.
    expect(resolve('{{x:x-spare; o:S}}{{x:x-keep; o:[{{t}}]}}{{x:x-read}}', { payload: { x: 1, t: reading } })).toBe('k[T]');
    expect(read).toBe('S');
    expect(coercions).toBe(1);
    expect(reports).toEqual([]);
  });
  it('a refused read made after every modifier has returned answers the empty string and fails nothing', () => {
    type Input = Parameters<Modifier.T>[0];

    const reports: Report[] = [];
    let kept: Input | undefined;
    let read: string | undefined;
    const { resolve } = createParser({
      customModifiers: { 'x-keep': (input) => { kept = input; return 'k'; } },
      onReport: (report) => { reports.push(report); },
    });
    // The default reads itself as it becomes text, and what reads it first is
    // a value of a placeholder that names no modifier.
    const declared = new class Declared { toString() { read = kept?.defaultValue; return `d<${read}>`; } }();
    const reading = new class Reading { toString() { return `t(${kept?.defaultValue})`; } }();

    expect(resolve('{{w:x-keep}}[{{t; default:D}}]', { payload: { t: reading, w: { value: 1, default: declared } } })).toBe('k[t(d<>)]');
    expect(read).toBe('');
    expect(reports).toEqual([]);
  });
  it('a read refused beneath the call of a modifier the format defines fails nothing', () => {
    type Option = Parameters<Modifier.T>[0]['options'][number];

    const reports: Report[] = [];
    let kept: Option | undefined;
    let read: string | undefined;
    const { resolve } = createParser({
      customModifiers: { 'x-keep': ({ options }) => { kept = options[0]; return options[0].value; } },
      onReport: (report) => { reports.push(report); },
    });
    // `number` hands its properties to the host's formatter, which converts
    // this one beneath the call of `number`, inside the option it reads.
    const digits = (reads: boolean) => ({ minimumFractionDigits: { valueOf() { if (reads) read = kept?.value; return 1; } } as unknown as number });

    expect(resolve('{{x:x-keep; o:[{{n:number; default:DEF}}]}}', { payload: { x: 1, n: 5 }, locale: 'en', props: { number: digits(true) } })).toBe('[5.0]');
    expect(read).toBe('');
    expect(reports).toEqual([]);

    // The near miss: the same conversion reading the option once it has
    // rendered.
    expect(resolve('{{x:x-keep; o:V}}[{{n:number; default:DEF}}]', { payload: { x: 1, n: 5 }, locale: 'en', props: { number: digits(true) } })).toBe('V[5.0]');
    expect(read).toBe('V');
    expect(reports).toEqual([]);
  });
  it('an option a modifier of the format searched is read, once kept, as any kept option is', () => {
    type Option = { readonly key: string, readonly value: string };

    // Host code meets what a modifier of the format was handed only where
    // that modifier hands it to a method the host replaced.
    const searched = (message: string, seen: (options: Option[]) => void) => {
      const descriptor = Object.getOwnPropertyDescriptor(Array.prototype, 'find')!;
      const find = descriptor.value as (this: unknown[], ...rest: unknown[]) => unknown;

      Object.defineProperty(Array.prototype, 'find', {
        ...descriptor,
        value(this: unknown[], ...rest: unknown[]) {
          const [first] = this;

          if (typeof first === 'object' && first !== null && 'key' in first) seen(this as Option[]);

          return find.apply(this, rest);
        },
      });

      try {
        return createParser().resolve(message, { payload: { n: 1 } });
      } finally {
        Object.defineProperty(Array.prototype, 'find', descriptor);
      }
    };

    // Each of 40 placeholders leaves an option it did not select, whose value
    // is a placeholder. The search of the last one reads the newest of them,
    // the search inside that value reads the one before it, and so on: each
    // read is made while another placeholder's modifier is current, so each
    // holds a place, and the 33rd is refused.
    const kept: Option[] = [];
    const read: string[] = [];
    let at = -1;
    const previous = () => {
      at -= 1;

      if (at >= 0) read.push(kept[at].value);
    };

    expect(searched(`${'{{n:lt; 0:{{n:lt; 9:x;}}; 9:s;}}'.repeat(40)}{{n:lt; 7:t; 9:s;}}`, (options) => {
      const [{ key }] = options;

      if (key === '0') kept.push(options[0]);
      if (key === '7') at = kept.length;
      if (key === '7' || (key === '9' && options.length === 1)) previous();
    })).toBe(`${'s'.repeat(40)}t`);
    expect(read).toEqual(['', ...Array.from({ length: 32 }, () => 'x')]);

    // What such an option holds for host code to reach is its key and its
    // value, and nothing a read is made through.
    const entries: PropertyKey[] = [];

    expect(searched('{{n:lt; 0:zero; 9:nine;}}', ([option]) => { entries.push(...Reflect.ownKeys(option)); })).toBe('nine');
    expect(entries.filter((entry) => entry !== 'key' && entry !== 'value')).toEqual([]);
  });
  it('a read of text already produced holds no place: with 32 reads in progress it answers the text and fails nothing', () => {
    const { resolve, full, reports } = keeping();

    // The spare value is produced by a read with nothing in progress, and
    // read again as a 33rd: the near miss of the read refused there.
    expect(resolve(`{{x:x-spare; o:S}}<{{x:x-read-spare}}>${full('[{{x:x-read-spare; default:D}}]')}`, { payload: { x: 1 } })).toBe(`<S>${'k'.repeat(32)}[S]`);
    expect(reports).toEqual([]);

    expect(resolve(`{{x:x-spare; o:S}}${full('[{{x:x-read-spare; default:D}}]')}`, { payload: { x: 1 } })).toBe(`${'k'.repeat(32)}[]`);
    expect(reports).toEqual([]);
  });
  it('a read refused to a payload accessor or a handler answers the empty string and fails nothing', () => {
    type Option = Parameters<Modifier.T>[0]['options'][number];

    const reports: Report[] = [];
    const heard: (string | undefined)[] = [];
    let kept: Option | undefined;
    let listening = false;
    const { resolve } = createParser({
      customModifiers: { 'x-keep': ({ options }) => { kept = options[0]; return options[0].value; } },
      onReport: (report) => { reports.push(report); if (listening && report.code === 'unknown-modifier') heard.push(kept?.value); },
      onSuspectValue: () => { if (listening) heard.push(kept?.value); },
    });
    const codes = () => reports.splice(0).map(({ code, text }) => [code, text]);

    // The accessor runs while the option `x-keep` asked for renders, and the
    // option it reads is the one in progress.
    const payload = { x: 1, get g() { heard.push(kept?.value); return 'G'; } };

    expect(resolve('{{x:x-keep; o:[{{g; default:D}}]; default:F}}', { payload })).toBe('[G]');
    expect(heard.splice(0)).toEqual(['']);
    expect(codes()).toEqual([]);

    // The near miss: the accessor reads the value once it has rendered.
    expect(resolve('{{x:x-keep; o:V}}[{{g; default:D}}]', { payload })).toBe('V[G]');
    expect(heard.splice(0)).toEqual(['V']);
    expect(codes()).toEqual([]);

    // So does a handler told of a placeholder inside that option.
    listening = true;

    expect(resolve('{{x:x-keep; o:<{{x:x-nobody; default:D}}>; default:F}}', { payload: { x: 1 } })).toBe('<D>');
    expect(heard.splice(0)).toEqual(['']);
    expect(codes()).toEqual([['unknown-modifier', '{{x:x-nobody; default:D}}']]);

    // And a handler told of a value that holds message syntax.
    expect(resolve('{{x:x-keep; o:<{{s}}>; default:F}}', { payload: { x: 1, s: '{{' } })).toBe('<{{>');
    expect(heard.splice(0)).toEqual(['']);
    expect(codes()).toEqual([]);
  });
  it('a value read again while it renders is refused at once, and is not rendered again', () => {
    type Option = Parameters<Modifier.T>[0]['options'][number];

    const reports: Report[] = [];
    let kept: Option | undefined;
    let asked = 0;
    const { resolve } = createParser({
      customModifiers: {
        'x-keep': ({ options }) => { kept = options[0]; return `[${options[0].value}]`; },
        'x-again': () => { asked += 1; return `<${kept?.value}>`; },
      },
      onReport: (report) => { reports.push(report); },
    });

    // Nothing else is being read, so no count refuses these: each `x-again`
    // inside the value asks for the value it is part of, is answered the empty
    // string and answers with it. The one after it reads the value once it
    // has rendered, and is answered its text without another render.
    expect(resolve('a{{x:x-keep; o:{{x:x-again; default:D}}-{{x:x-again}}}}b{{x:x-again}}', { payload: { x: 1 } })).toBe('a[<>-<>]b<<>-<>>');
    expect(asked).toBe(3);
    expect(reports).toEqual([]);
  });
  it('a value read while another value of its placeholder renders is rendered, and only the one rendering is refused', () => {
    type Options = Parameters<Modifier.T>[0]['options'];

    const reports: Report[] = [];
    let kept: Options = [];
    const { resolve } = createParser({
      customModifiers: {
        'x-keep': ({ options }) => { kept = options; return options[0].value; },
        'x-first': () => kept[0].value,
        'x-second': () => kept[1].value,
      },
      onReport: (report) => { reports.push(report); },
    });

    expect(resolve('{{x:x-keep; a:<{{x:x-second}}>; b:B}}', { payload: { x: 1 } })).toBe('<B>');
    expect(reports).toEqual([]);

    // The second value renders inside the first and asks for the first.
    expect(resolve('{{x:x-keep; a:<{{x:x-second}}>; b:({{x:x-first; default:F}})}}', { payload: { x: 1 } })).toBe('<()>');
    expect(reports).toEqual([]);

    // The first value is still rendering once the second has rendered in it.
    expect(resolve('{{x:x-keep; a:<{{x:x-second}}{{x:x-first; default:F}}>; b:B}}', { payload: { x: 1 } })).toBe('<B>');
    expect(reports).toEqual([]);
  });
  it('a current modifier is refused its own option too while that option renders', () => {
    type Option = Parameters<Modifier.T>[0]['options'][number];

    const reports: Report[] = [];
    let kept: Option | undefined;
    let read: string | undefined;
    const { resolve } = createParser({
      customModifiers: { 'x-keep': ({ options }) => { kept = options[0]; return options[0].value; } },
      onReport: (report) => { reports.push(report); },
    });
    const reading = new class Reading { toString() { read = kept?.value; return 'T'; } }();

    // The value becomes text beneath the call of `x-keep`, inside the option
    // `x-keep` is reading, so the read is one of its own placeholder's and
    // is refused all the same.
    expect(resolve('{{x:x-keep; o:[{{t; default:D}}]; default:F}}', { payload: { x: 1, t: reading } })).toBe('[T]');
    expect(read).toBe('');
    expect(reports).toEqual([]);
  });
  it('the format\'s own eq is the current modifier while the option it selected renders', () => {
    const N = 32;
    const kept: Parameters<Modifier.T>[0][] = [];
    let next = N - 1;
    const Lazy = class { constructor(readonly read: () => string) {} toString() { return this.read(); } };
    const parser = createParser({
      customModifiers: {
        'x-keep': (config) => { kept.push(config); return ''; },
        'x-walk': (config) => {
          const index = next--;

          if (index >= 0) return `(${kept[index].options[0].value})`;

          return parser.resolve('{{g; a:{{p}}}}', { payload: { g: 'a', p: new Lazy(() => config.defaultValue) } });
        },
      },
    });

    // Beneath 32 counted reads, the outer modifier's own default is read
    // from inside an option `eq` selected, so it is not the current
    // modifier's read: it is the 33rd counted, and refused.
    expect(parser.resolve(`${'{{v:x-keep; o:{{v:x-walk; default:DEEP}}}}'.repeat(N)}{{v:x-walk}}`, { payload: { v: 1 } })).toBe(`${'('.repeat(N)}${')'.repeat(N)}`);
  });
  it('the count of kept values being read is restored when a chain ends, however it ends', () => {
    const { resolve, deepest, reports } = keeping();
    const chain = (kept: number, innermost = '{{x:x-read}}') => `{{x:x-keep; o:${innermost}}}${'{{x:x-keep; o:{{x:x-read}}}}'.repeat(kept - 1)}{{x:x-read}}`;

    // A refused chain, a chain a modifier raised out of, and then a full
    // chain of 32 on the same parser and on another: each starts from none.
    expect(resolve(chain(40), { payload: { x: 1 } })).toBe('k'.repeat(40));
    expect(resolve(chain(32, '{{x:x-raise}}'), { payload: { x: 1 } })).toBe('k'.repeat(32));
    expect(reports.map(({ code, text }) => [code, text])).toEqual([['failed-modifier', '{{x:x-raise}}']]);
    reports.length = 0;

    expect(resolve(chain(32), { payload: { x: 1 } })).toBe(`${'k'.repeat(32)}e`);
    expect(keeping().resolve(chain(32), { payload: { x: 1 } })).toBe(`${'k'.repeat(32)}e`);
    expect(deepest()).toBe(33);
    expect(reports).toEqual([]);
  });
  it('a kept value read from a resolution begun inside the one that owns it is counted, and that resolution is not', () => {
    const reports: Report[] = [];
    const kept: Parameters<Modifier.T>[0]['options'] = [];
    let asked = 0;
    const parser: Parser.T = createParser({
      customModifiers: {
        'x-keep': ({ options }) => { kept.push(options[0]); return 'k'; },
        // Each hop reads the next kept value through a `resolve` of its own.
        'x-resolve': () => parser.resolve('{{x:x-read}}', { payload: { x: 1 } }),
        'x-read': () => kept.pop()?.value ?? 'e',
        // A message that names itself again, 100 resolutions deep and then no
        // deeper: nothing is kept, so nothing is counted.
        'x-nest': ({ value }) => { asked += 1; return Number(value) > 1 ? parser.resolve('{{x:x-nest}}', { payload: { x: Number(value) - 1 } }) : 'end'; },
      },
      onReport: (report) => { reports.push(report); },
    });
    const chain = (count: number) => `${'{{x:x-keep; o:{{x:x-resolve}}}}'.repeat(count)}{{x:x-read}}`;

    expect(parser.resolve(chain(32), { payload: { x: 1 } })).toBe(`${'k'.repeat(32)}e`);
    expect(reports).toEqual([]);

    expect(parser.resolve(chain(33), { payload: { x: 1 } })).toBe('k'.repeat(33));
    expect(reports).toEqual([]);

    expect(parser.resolve('{{x:x-nest}}', { payload: { x: 100 } })).toBe('end');
    expect(asked).toBe(100);
    expect(reports).toEqual([]);
  });
  it('a resolution a modifier begins runs beneath its call, and a modifier called inside that resolution is the current one', () => {
    const reports: Report[] = [];
    const kept: Parameters<Modifier.T>[0]['options'] = [];
    let mine: Parameters<Modifier.T>[0]['options'] = [];
    const parser: Parser.T = createParser({
      customModifiers: {
        'x-keep': ({ options }) => { kept.push(options[0]); return 'k'; },
        'x-read': () => kept.pop()?.value ?? 'e',
        // The option is read by a value becoming text in a resolution
        // `x-inner` begins: beneath its call, with no other modifier called.
        'x-inner': ({ options }) => parser.resolve('[{{t; default:D}}]', { payload: { t: new class Reading { toString() { return options[0].value; } }() } }),
        // The option is read by a modifier that resolution calls.
        'x-outer': ({ options }) => { mine = options; return parser.resolve('[{{y:x-other; default:D}}]', { payload: { y: 1 } }); },
        'x-other': () => mine[0].value,
      },
      onReport: (report) => { reports.push(report); },
    });
    const chain = (count: number, innermost: string) => `{{x:x-keep; o:${innermost}}}${'{{x:x-keep; o:{{x:x-read}}}}'.repeat(count - 1)}{{x:x-read}}`;

    // With 32 counted reads in progress, the read is one `x-inner` makes of
    // its own placeholder, and costs nesting alone.
    expect(parser.resolve(chain(32, '{{x:x-inner; o:V}}'), { payload: { x: 1 } })).toBe(`${'k'.repeat(32)}[V]`);
    expect(reports).toEqual([]);

    // Made by `x-other`, it is a read of another placeholder's option and a
    // 33rd: `x-other` is answered the empty string and answers with it.
    expect(parser.resolve(chain(32, '{{x:x-outer; o:V}}'), { payload: { x: 1 } })).toBe(`${'k'.repeat(32)}[]`);
    expect(reports).toEqual([]);

    // The near miss: the same read as a 32nd.
    expect(parser.resolve(chain(31, '{{x:x-outer; o:V}}'), { payload: { x: 1 } })).toBe(`${'k'.repeat(31)}[V]`);
    expect(reports).toEqual([]);
  });
  it.each([
    ['a wrapper declares', true],
    ['the payload declares', false],
  ])('a kept default %s is counted while it becomes text, and the 33rd in a chain is refused', (_, wrapped) => {
    type Input = Parameters<Modifier.T>[0];

    const reports: Report[] = [];
    const kept: Input[] = [];
    let converting = 0;
    let deepest = 0;
    const { resolve } = createParser({
      customModifiers: {
        'x-keep': (input) => { kept.push(input); return 'k'; },
        'x-read': () => kept.pop()?.defaultValue,
      },
      onReport: (report) => { reports.push(report); },
    });
    // Each default becomes text by reading the one kept before it, so the
    // conversions stand one inside another in a message that nests nothing.
    const text = () => {
      converting += 1;
      deepest = Math.max(deepest, converting);

      try {
        return `d${kept.length ? kept.pop()!.defaultValue : 'e'}`;
      } finally {
        converting -= 1;
      }
    };
    const declared = () => new class Declared { toString() { return text(); } }();
    // The first of the chain is read by a modifier, or by a value becoming
    // text for a placeholder that names none.
    const first = new class First { toString() { return kept.pop()?.defaultValue ?? ''; } }();
    const run = (count: number, reader: string) => {
      const keys = Array.from({ length: count }, (__, index) => `a${index}`);
      const entries = keys.map((key) => [key, wrapped ? { value: 1, default: declared() } : 1]);

      kept.length = 0;
      deepest = 0;

      return resolve(`${keys.map((key) => `{{${key}:x-keep}}`).join('')}${reader}`, { payload: { ...Object.fromEntries(entries), x: 1, t: first, default: wrapped ? undefined : declared() } });
    };

    expect(run(32, '{{x:x-read}}')).toBe(`${'k'.repeat(32)}${'d'.repeat(32)}e`);
    expect(deepest).toBe(32);
    expect(run(32, '{{t}}')).toBe(`${'k'.repeat(32)}${'d'.repeat(32)}e`);
    expect(deepest).toBe(32);
    expect(reports).toEqual([]);

    // The read refused is answered the empty string and nothing fails: the
    // chain ends there, 32 deep.
    expect(run(40, '{{t}}')).toBe(`${'k'.repeat(40)}${'d'.repeat(32)}`);
    expect(deepest).toBe(32);
    expect(kept.length).toBe(7);
    expect(reports).toEqual([]);

    // Read first by a modifier, the chain ends 32 deep as well, and the
    // modifier answers what it read.
    expect(run(40, '{{x:x-read; default:D}}')).toBe(`${'k'.repeat(40)}${'d'.repeat(32)}`);
    expect(deepest).toBe(32);
    expect(reports).toEqual([]);
  });
  it('a default read while it becomes text is refused at once, and is not converted again', () => {
    type Input = Parameters<Modifier.T>[0];

    const reports: Report[] = [];
    let kept: Input | undefined;
    let coercions = 0;
    const { resolve } = createParser({
      customModifiers: {
        'x-keep': (input) => { kept = input; return `[${input.defaultValue}]`; },
        'x-again': () => `(${kept?.defaultValue})`,
      },
      onReport: (report) => { reports.push(report); },
    });
    const declared = new class Declared { toString() { coercions += 1; return `d<${kept?.defaultValue}>`; } }();

    // Nothing else is being read, so no count refuses the read the default
    // makes of itself. It is answered the empty string, and the first read
    // goes on to produce the default. The placeholder after it reads that
    // text.
    expect(resolve('{{w:x-keep}}{{x:x-again}}', { payload: { x: 1, w: { value: 1, default: declared } } })).toBe('[d<>](d<>)');
    expect(coercions).toBe(1);
    expect(reports).toEqual([]);

    // An inline default asked for by a modifier of a placeholder it holds.
    expect(resolve('{{x:x-keep; default:i{{x:x-again; default:D}}}}{{x:x-again}}', { payload: { x: 1 } })).toBe('[i()](i())');
    expect(reports).toEqual([]);
  });
  it('host code beneath a modifier\'s call reads that modifier\'s options uncounted while none of them is being produced', () => {
    type Input = Parameters<Modifier.T>[0];

    const heard: string[] = [];
    let mine: Input | undefined;
    const reading = (read: () => string | undefined) => new class Reading { toString() { return `<${read()}>`; } }();
    const own = reading(() => mine?.options[0].value);
    const { resolve, full, reports } = keeping({
      // Converts a value that reads its first option, then reads that option.
      'x-convert': (input) => { mine = input; return `${String(own)}${input.options[0].value}`; },
      // Reads its second option, then its default, then its first option.
      'x-mine': (input) => { mine = input; return `${input.options[1]?.value ?? ''}${input.defaultValue}${input.options[0].value}`; },
      'x-answer': (input) => reading(() => input.options[0].value),
      'x-raise-mine': (input) => { mine = input; throw new Error('MODIFIER FAILURE'); },
      'x-resolve': (input) => `${resolve('{{x}}', { payload: { x: 'r' } })}${input.options[0].value}${input.defaultValue}`,
    }, ({ text }) => { if (mine && text.includes('x-raise-mine')) heard.push(mine.options[0].value); });

    // With 32 counted reads in progress, a value becoming text beneath the
    // call of `x-convert` reads that modifier's option. Nothing of the
    // placeholder is being produced, so the read is the modifier's own.
    expect(resolve(full('{{x:x-convert; a:A}}'), { payload: { x: 1 } })).toBe(`${'k'.repeat(32)}<A>A`);
    expect(reports).toEqual([]);
    mine = undefined;

    // A value becoming text inside the modifier's second option, and a
    // default the payload declares becoming text, each read the modifier's
    // first option while another value of the placeholder is being produced.
    // Those reads stand inside it, so they are counted, and each is a 33rd.
    // The modifier's own read of its first option, made last, is not.
    expect(resolve(full('{{w:x-mine; a:A; b:{{u}}}}'), { payload: { x: 1, u: own, w: { value: 1, default: own } } })).toBe(`${'k'.repeat(32)}<><>A`);
    expect(reports).toEqual([]);
    mine = undefined;

    // The near miss: the same reads with room for them.
    expect(resolve('{{w:x-mine; a:A; b:{{u}}}}', { payload: { x: 1, u: own, w: { value: 1, default: own } } })).toBe('<A><A>A');
    expect(reports).toEqual([]);
    mine = undefined;

    // An answer becomes text once its modifier has returned, so the read it
    // makes is a 33rd.
    expect(resolve(full('{{x:x-answer; a:A}}'), { payload: { x: 1 } })).toBe(`${'k'.repeat(32)}<>`);
    expect(resolve('{{x:x-answer; a:A}}', { payload: { x: 1 } })).toBe('<A>');
    expect(reports).toEqual([]);

    // So is what a handler reads once the modifier has raised.
    expect(resolve(full('{{x:x-raise-mine; a:A; default:D}}'), { payload: { x: 1 } })).toBe(`${'k'.repeat(32)}D`);
    expect(heard.splice(0)).toEqual(['']);
    expect(reports.splice(0).map(({ code, text }) => [code, text])).toEqual([['failed-modifier', '{{x:x-raise-mine; a:A; default:D}}']]);
    mine = undefined;

    // A modifier that began a resolution is still the current one once that
    // resolution returns.
    expect(resolve(full('{{x:x-resolve; a:A; default:D}}'), { payload: { x: 1 } })).toBe(`${'k'.repeat(32)}rAD`);
    expect(reports).toEqual([]);
  });
  it.each([33, 40, 200])('options of one placeholder read each from inside the one before stop 33 deep, of %i', (count) => {
    type Input = Parameters<Modifier.T>[0];

    const reports: Report[] = [];
    let mine: Input | undefined;
    let next = 1;
    let converting = 0;
    let deepest = 0;
    const { resolve } = createParser({
      customModifiers: { 'x-first': (input) => { mine = input; return input.options[0].value; } },
      onReport: (report) => { reports.push(report); },
    });
    // The value becomes text beneath the call of `x-first`, inside the option
    // being produced, by reading the option after it: no modifier is called
    // in between, and the message nests one level however many options it
    // has.
    const chained = new class Chained {
      toString() {
        const option = mine?.options[next];

        next += 1;
        converting += 1;
        deepest = Math.max(deepest, converting);

        try {
          return `<${option ? option.value : 'e'}>`;
        } finally {
          converting -= 1;
        }
      }
    }();

    // The first option is the modifier's own read, and the 32 after it are
    // counted. With 33 options the innermost conversion finds no option left;
    // with more, the read it makes is refused and the rest never render.
    expect(resolve(`{{x:x-first${'; o:{{t}}'.repeat(count)}}}`, { payload: { x: 1, t: chained } })).toBe(`${'<'.repeat(33)}${count === 33 ? 'e' : ''}${'>'.repeat(33)}`);
    expect(deepest).toBe(33);
    expect(next).toBe(34);
    expect(reports).toEqual([]);
  });
  it('a read the stack ran out under is not kept, and leaves nothing counted', () => {
    type Option = Parameters<Modifier.T>[0]['options'][number];

    let kept: Option | undefined;
    let raised = 0;
    // How deep the stack goes is the runtime's to say: the read is tried from
    // its far end and again from each level above it, until one has the room.
    const dive = (): string | undefined => {
      try {
        return dive();
      } catch {
        raised += 1;

        return kept?.value;
      }
    };
    const { resolve, full, reports } = keeping({
      'x-hold': ({ options }) => { kept = options[0]; return 'h'; },
      'x-dive': () => dive(),
      'x-held': () => kept?.value,
    });

    for (let round = 0; round < 3; round += 1) {
      expect(resolve('{{x:x-hold; o:V}}[{{x:x-dive}}]({{x:x-held}})', { payload: { x: 1 } })).toBe('h[V](V)');
      expect(raised).toBeGreaterThan(0);
      expect(resolve(full('{{x:x-read}}'), { payload: { x: 1 } })).toBe(`${'k'.repeat(32)}e`);
      expect(reports).toEqual([]);
    }
  });
  it('a read refused to an accessor of a context answers the empty string and fails nothing', () => {
    const reports: Report[] = [];
    let kept: Parameters<Modifier.T>[0]['options'][number] | undefined;
    let read: string | undefined;
    const parser: Parser.T = createParser({
      customModifiers: {
        'x-keep': ({ options }) => { kept = options[0]; return options[0].value; },
        // The accessor is called by the resolution `x-call` begins, beneath
        // the call of `x-call`, and that resolution calls no modifier.
        'x-call': () => parser.resolve('{{p}}', { get payload() { read = kept?.value; return { p: 'P' }; } }),
      },
      onReport: (report) => { reports.push(report); },
    });

    expect(parser.resolve('{{x:x-keep; o:[{{x:x-call; default:D}}]}}', { payload: { x: 1 } })).toBe('[P]');
    expect(read).toBe('');
    expect(reports).toEqual([]);

    // The near miss: the accessor reads the value once it has rendered.
    expect(parser.resolve('{{x:x-keep; o:V}}[{{x:x-call; default:D}}]', { payload: { x: 1 } })).toBe('V[P]');
    expect(read).toBe('V');
    expect(reports).toEqual([]);
  });
  it('a payload default a modifier cannot turn into text still fails soft', () => {
    const { resolve } = defaultParser;

    expect(resolve('{{value; 1:ONE}}', { payload: { value: 2, default: new Opaque() } })).toBe('');
    expect(resolve('{{value}}', { payload: { default: circular } })).toBe('');
  });
  it('a modifier that raises resolves to the fallback chain', () => {
    const throwing = createParser({ customModifiers: { test: () => { throw new Error('MODIFIER FAILURE'); } } });
    const resolveThrowing = resolverFor<{ data?: any }>(defaultLocale, throwing);
    const resolve = resolverFor<{ value?: any }>(defaultLocale);

    expect(resolveThrowing('common.modifier_custom_default', { data: 'TEST_STRING' })).toBe('FALLBACK');
    expect(resolveThrowing('common.modifier_custom', { data: 'TEST_STRING' })).toBe('');

    expect(resolve('common.modifier_currency_default', { value: 10 })).toBe('FALLBACK');

    const { resolve: resolveRaw } = defaultParser;

    expect(resolveRaw(message(defaultLocale, 'common.modifier_number_default'), { payload: { value: 10 }, locale: 'not a locale' })).toBe('FALLBACK');
  });
  it('a modifier that could not produce a result reports', () => {
    const reports: Report[] = [];
    const onReport = (entry: Report) => reports.push(entry);
    // Reading the raise is the first thing containment asks of it, and a raise
    // can refuse: telling one of the parser's own from anything else walks a
    // prototype chain, which a proxy answers by raising again.
    const hostile = new Proxy(new Error('MODIFIER FAILURE'), { getPrototypeOf() { throw new Error('WHAT IT IS FAILURE'); } });
    const raising = { 'x-raise': () => { throw new Error('MODIFIER FAILURE'); }, 'x-hostile': () => { throw hostile; } };
    const { resolve } = createParser({ customModifiers: raising, onReport });

    // Containment is what keeps a modifier out of the caller's render path; it
    // is not a reason for the caller to hear nothing about it.
    expect(resolve('{{v:x-raise; default:D}}', { payload: { v: 'X' } })).toBe('D');
    expect(resolve('{{v:x-hostile; default:D}}', { payload: { v: 'X' } })).toBe('D');
    expect(resolve('{{v:number; default:D}}', { payload: { v: 1 }, locale: 'not a locale' })).toBe('D');
    expect(resolve('{{v:currency; default:D}}', { payload: { v: 1 }, locale: defaultLocale })).toBe('D');
    expect(reports.map(({ code }) => code)).toEqual(['failed-modifier', 'failed-modifier', 'failed-modifier', 'failed-modifier']);

    // The report names the placeholder that named the modifier, like the one a
    // name nobody registered earns. Its `message` is the text a host prints,
    // and it is the same sentence whatever the modifier raised: `text` is the
    // one field a report derives from what it was resolving.
    expect(reports[0].text).toBe('{{v:x-raise; default:D}}');
    expect(reports[0].message).toBe('A modifier could not produce a result, so the placeholder took its fallback chain.');

    // A code is what the parser's own failures carry, and a raise that merely
    // carries one is not among them: a host's error naming `ENOENT`, or one
    // naming a code of this parser's, reports as the failure it is rather than
    // as what it says.
    reports.length = 0;
    const coded = (code: string) => () => { throw Object.assign(new Error('MODIFIER FAILURE'), { code }); };
    const forging = createParser({ customModifiers: { 'x-forge': coded('missing-locale'), 'x-host': coded('ENOENT') }, onReport });

    expect(forging.resolve('{{v:x-forge; default:D}}', { payload: { v: 'X' } })).toBe('D');
    expect(forging.resolve('{{v:x-host; default:D}}', { payload: { v: 'X' } })).toBe('D');
    expect(reports.map(({ code, origin }) => `${code}/${origin}`)).toEqual(['failed-modifier/payload', 'failed-modifier/payload']);

    // A modifier that answers, with nothing or with text, has produced a
    // result: the chain it may land on is the message's own answer, not a
    // failure.
    reports.length = 0;
    const answering = createParser({ customModifiers: { 'x-none': () => undefined, 'x-text': () => 'OK' }, onReport });

    expect(answering.resolve('{{v:x-none; default:D}}', { payload: { v: 'X' } })).toBe('D');
    expect(answering.resolve('{{v:x-text; default:D}}', { payload: { v: 'X' } })).toBe('OK');
    expect(reports).toEqual([]);
  });
  it('a formatting modifier resolves to the empty string where no locale is available', () => {
    const { resolve } = defaultParser;

    // A locale is not available where the caller supplied none and where what
    // it supplied is empty. A locale the caller did supply and the host then
    // rejects is available but unusable, which is a formatting failure and
    // takes the chain like any other.
    //
    // The locale is read before the value, so a value the modifier could not
    // have formatted answers the same way: a declared default stands in for a
    // value the modifier cannot read, never for a locale nobody supplied.
    for (const modifier of ['number', 'date', 'ago', 'currency']) {
      for (const value of [10, 'not a number']) {
        expect(resolve(`{{value:${modifier}; default:FALLBACK;}}`, { payload: { value } })).toBe('');
        expect(resolve(`{{value:${modifier}; default:FALLBACK;}}`, { payload: { value }, locale: '' })).toBe('');
      }
    }

    expect(resolve(message(defaultLocale, 'common.modifier_number_default'), { payload: { value: 10 } })).toBe('');

    // The plural selections test the locale first as well, before a number
    // that would have matched a key exactly is compared.
    for (const modifier of ['plural', 'ordinal']) {
      for (const value of [10, 'not a number']) {
        expect(resolve(`{{value:${modifier}; 10:TEN; other:OTHER; default:FALLBACK;}}`, { payload: { value } })).toBe('');
        expect(resolve(`{{value:${modifier}; 10:TEN; other:OTHER; default:FALLBACK;}}`, { payload: { value }, locale: '' })).toBe('');
      }
    }
  });
  it('a formatting modifier given no locale reports', () => {
    const reports: Report[] = [];
    const seen = { 'x-locale': ({ locale }: { locale?: string }) => `[${locale ?? ''}]` };
    const { resolve } = createParser({ customModifiers: seen, onReport: (report) => { reports.push(report); } });

    const answer = (placeholder: string, context: Parser.Context) => {
      reports.length = 0;

      const text = resolve(placeholder, context);

      return { text, reported: reports.map(({ code, origin }) => `${code}/${origin}`) };
    };

    // The empty string is what the specification asks for, and the report is
    // what says why the placeholder came out empty. Its origin is the payload:
    // a locale nobody supplied is a defect in what the caller passed, not in
    // the message that was written.
    for (const modifier of ['number', 'date', 'ago', 'currency']) {
      for (const locale of [undefined, '']) {
        expect(answer(`{{v:${modifier}; default:FALLBACK}}`, { payload: { v: 10 }, locale })).toEqual({ text: '', reported: ['missing-locale/payload'] });
      }
    }

    // The locale is read before the value, so a value the modifier could not
    // have formatted either reports the locale and nothing else.
    expect(answer('{{v:number; default:FALLBACK}}', { payload: { v: 'not a number' } })).toEqual({ text: '', reported: ['missing-locale/payload'] });

    for (const modifier of ['plural', 'ordinal']) {
      expect(answer(`{{v:${modifier}; 10:TEN; default:FALLBACK}}`, { payload: { v: 10 } })).toEqual({ text: '', reported: ['missing-locale/payload'] });
    }

    expect(answer('{{v:date}}', { payload: { v: 10 } })).toEqual({ text: '', reported: ['missing-locale/payload'] });
    expect(reports[0].message).toBe('A modifier that depends on a locale was given none, so the placeholder resolved to the empty string.');
    expect(reports[0].text).toBe('{{v:date}}');

    // A placeholder whose value is absent takes its chain before any modifier
    // is called, so there is no modifier there to be given a locale.
    expect(answer('{{v:number; default:FALLBACK}}', { payload: {} })).toEqual({ text: 'FALLBACK', reported: [] });
    expect(answer('{{v:number; default:FALLBACK}}', { payload: { v: undefined } })).toEqual({ text: 'FALLBACK', reported: [] });

    // A comparison reads no locale, and a host-defined modifier reads whatever
    // it likes: the report belongs to the four that format.
    expect(answer('{{v:eq; 10:TEN}}', { payload: { v: 10 } })).toEqual({ text: 'TEN', reported: [] });
    expect(answer('{{v; 10:TEN}}', { payload: { v: 10 } })).toEqual({ text: 'TEN', reported: [] });
    expect(answer('{{v:x-locale}}', { payload: { v: 10 } })).toEqual({ text: '[]', reported: [] });
  });
  it('a comparison normalizes its value once, not once per option', () => {
    const { resolve } = defaultParser;
    const lowered = vi.spyOn(String.prototype, 'toLowerCase');
    // What a value costs to normalize grows with the value and what a
    // comparison costs grows with its options, and the two must add rather
    // than multiply: two more options that match nothing are two more
    // normalizations, the keys' own, and none of the value's.
    const count = (placeholder: string, value: string) => {
      lowered.mockClear();
      resolve(placeholder, { payload: { v: value } });

      return lowered.mock.calls.length;
    };

    try {
      expect(count('{{v:eq; a:A; b:B; c:C; default:D}}', 'zzz') - count('{{v:eq; a:A; default:D}}', 'zzz')).toBe(2);
      // `ne` selects the first key that differs, so keys that all fold to the
      // value are what make it read every one.
      expect(count('{{v:ne; a:A; A:B; a:C; default:D}}', 'a') - count('{{v:ne; a:A; default:D}}', 'a')).toBe(2);
    } finally {
      lowered.mockRestore();
    }
  });
  it('a selection given no options to select from reports', () => {
    const reports: Report[] = [];
    const onReport = (entry: Report) => reports.push(entry);
    const { resolve } = createParser({ onReport });

    const answer = (placeholder: string, context: Parser.Context) => {
      reports.length = 0;

      const text = resolve(placeholder, context);

      return { text, reported: reports.map(({ code, origin }) => `${code}/${origin}`) };
    };

    // A selection selects among the options a placeholder declares, so one
    // declaring none has nothing to select from: the placeholder takes the
    // fallback chain, and the report is what says the message asked for a
    // selection it never described. The plural selections are selections too.
    for (const modifier of ['eq', 'ne', 'lt', 'gt', 'lte', 'gte', 'plural', 'ordinal']) {
      expect(answer(`{{v:${modifier}; default:FALLBACK}}`, { payload: { v: 10 } })).toEqual({ text: 'FALLBACK', reported: ['missing-options/message'] });

      // The check reads how the placeholder is written, so what the payload
      // carries under the key — a value, or nothing at all — moves neither the
      // report nor the chain the placeholder takes.
      expect(answer(`{{v:${modifier}}}`, { payload: { v: 10, default: 'CHAIN' } })).toEqual({ text: 'CHAIN', reported: ['missing-options/message'] });
      expect(answer(`{{v:${modifier}}}`, { payload: { default: 'CHAIN' } })).toEqual({ text: 'CHAIN', reported: ['missing-options/message'] });
    }

    expect(answer('{{v:eq}}', { payload: { v: 10 } })).toEqual({ text: '', reported: ['missing-options/message'] });
    expect(reports[0].message).toBe('A selection was given no options to select from, so the placeholder took its fallback chain.');
    expect(reports[0].text).toBe('{{v:eq}}');

    // A message error takes the chain before anything is asked of the locale
    // or the value, so a plural selection declaring nothing reports that alone.
    expect(answer('{{v:plural; default:FALLBACK}}', { payload: { v: 'not a number' } })).toEqual({ text: 'FALLBACK', reported: ['missing-options/message'] });
    expect(answer('{{v:ordinal; default:FALLBACK}}', { payload: { v: 1.5 }, locale: defaultLocale })).toEqual({ text: 'FALLBACK', reported: ['missing-options/message'] });

    // An option is what a comparison selects from, and the inline `default` is
    // the fallback itself rather than something to select, so a placeholder
    // declaring one and nothing else is still a comparison given nothing.
    expect(answer('{{v:eq; 10:TEN; default:FALLBACK}}', { payload: { v: 10 } })).toEqual({ text: 'TEN', reported: [] });
    expect(answer('{{v:eq; 10:TEN}}', { payload: {} })).toEqual({ text: '', reported: [] });

    // A placeholder naming no modifier is not a comparison, whatever the
    // parser runs behind it, and neither is one naming a modifier that does
    // not compare.
    expect(answer('{{v}}', { payload: { v: 10 } })).toEqual({ text: '10', reported: [] });
    expect(answer('{{v; default:FALLBACK}}', { payload: {} })).toEqual({ text: 'FALLBACK', reported: [] });
    expect(answer('{{v:number}}', { payload: { v: 10 }, locale: defaultLocale })).toEqual({ text: '10', reported: [] });

    // A placeholder naming no key has nothing to compare, so it is not a
    // selection and a comparison it names was asked to select from nothing
    // about nothing: it takes the fallback chain and reports nothing. The name
    // it carries is still a modifier's name, so one nobody registered reports
    // as it does anywhere.
    expect(answer('{{:eq; default:FALLBACK}}', { payload: { v: 10 } })).toEqual({ text: 'FALLBACK', reported: [] });
    expect(answer('{{ :gte }}', { payload: { default: 'CHAIN' } })).toEqual({ text: 'CHAIN', reported: [] });
    expect(answer('{{:zz}}', { payload: { default: 'CHAIN' } })).toEqual({ text: 'CHAIN', reported: ['unknown-modifier/message'] });

    // The six names are the format's comparisons while the format's own
    // modifier answers to them. A host that registered its own `eq` replaced
    // the comparison, so the placeholder asks the host's modifier and whether
    // that one needs options is its own business, the way it is for any other
    // name the host registered.
    reports.length = 0;
    const hosted = createParser({ customModifiers: { eq: () => 'HOST', 'x-pick': () => 'PICKED' }, onReport });

    expect(hosted.resolve('{{v:eq}}', { payload: { v: 10 } })).toBe('HOST');
    expect(hosted.resolve('{{v:x-pick}}', { payload: { v: 10 } })).toBe('PICKED');
    expect(reports).toEqual([]);

    // A host entry that is no modifier registers nothing under the name, so
    // the format's own comparison still answers to it and is reported as it
    // was.
    const unregistered = createParser({ customModifiers: { eq: 'HOST' as any }, onReport });

    expect(unregistered.resolve('{{v:eq}}', { payload: { v: 10 } })).toBe('');
    expect(reports.map(({ code, origin }) => `${code}/${origin}`)).toEqual(['missing-options/message']);
  });
  it('a value that cannot become text resolves to the fallback chain', () => {
    const { resolve } = defaultParser;

    expect(resolve('{{value}}', { payload: { value: circular } })).toBe('');
    expect(resolve('{{value}}', { payload: { value: raisingRead, default: 'FALLBACK' } })).toBe('FALLBACK');
    expect(resolve('{{value}}', { payload: { value: noDescription, default: 'FALLBACK' } })).toBe('FALLBACK');
    expect(resolve('{{value}}', { payload: { value: 'TEST_STRING', default: circular } })).toBe('TEST_STRING');

    const { resolve: resolveThrowing } = createParser({ customModifiers: { test: () => { throw new Error('MODIFIER FAILURE'); } } });

    expect(resolveThrowing('{{value:test}}', { payload: { value: 'TEST_STRING', default: new Opaque() } })).toBe('');

    const { resolve: resolveOpaque } = createParser({ customModifiers: { test: () => new Opaque() } });

    expect(resolveOpaque('{{value:test; default:FALLBACK}}', { payload: { value: 'TEST_STRING' } })).toBe('FALLBACK');
  });
  it('a message no conversion can describe is nothing to resolve', () => {
    const { resolve } = defaultParser;
    const payload = { default: 'DEFAULT VALUE' };

    // Nothing stands behind a message that is not there. The payload speaks for
    // the placeholders of a message, and a message nothing describes has none;
    // the id says which message went looking, and saying it is not resolving it.
    expect(resolve(circular, { payload, id: 'common.id' })).toBe('');
    expect(resolve(new Opaque(), { payload, id: 'common.id' })).toBe('');
    expect(resolve(circular, { id: 'common.id' })).toBe('');
    expect(resolve(new Opaque(), { id: 'common.id' })).toBe('');

    // Whichever way the conversion failed: a read that raises and a value that
    // serializes to nothing are as absent as a message that raises on the way
    // to text.
    expect(resolve(circular)).toBe('');
    expect(resolve(new Opaque())).toBe('');
    expect(resolve(raisingRead)).toBe('');
    expect(resolve(noDescription)).toBe('');

    // A message a conversion does describe is still the message.
    expect(resolve({ a: 1 }, { payload, id: 'common.id' })).toBe('{"a":1}');
    expect(resolve(42, { payload, id: 'common.id' })).toBe('42');
  });
  it('an empty message is a message, and nothing is read in its place', () => {
    const { resolve } = defaultParser;

    // A translator who wrote an empty string wrote a message: answering it with
    // the payload's `default` would put text on screen where that translator
    // asked for none, and that entry is there for the placeholders it fills.
    expect(resolve('', { payload: { default: 'CHAIN' }, id: 'common.id' })).toBe('');
    expect(resolve('', { id: 'common.id' })).toBe('');
    expect(resolve('', { payload: { default: 'CHAIN' } })).toBe('');
    expect(resolve('{{v}}', { payload: { default: 'CHAIN' }, id: 'common.id' })).toBe('CHAIN');
  });
  it('a message that is not there reads nothing behind it and reports nothing', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });

    // The message resolved, so nothing read the payload's entry behind it.
    expect(resolve('MESSAGE', { payload: { default: circular }, id: 'common.id' })).toBe('MESSAGE');
    expect(reports).toHaveLength(0);

    // And a message that did not resolve reads it no more than that one did.
    // An entry nothing describes is a defect where a placeholder asked for it
    // and nowhere else, and a message nobody wrote is no defect at all: there
    // is nothing behind it to read and nothing to report.
    expect(resolve(circular, { payload: { default: circular }, id: 'common.id' })).toBe('');
    expect(resolve(circular, { payload: { get default() { throw new Error('READ FAILURE'); } }, id: 'common.id' })).toBe('');
    expect(resolve(undefined, { payload: { default: 'CHAIN' }, id: 'common.id' })).toBe('');
    expect(resolve(undefined, { payload: { default: circular } })).toBe('');
    expect(reports).toHaveLength(0);
  });
  it('the id reaches no output, whatever the caller spelled it as', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });
    const backslash = String.fromCharCode(92);

    // The id is what a report names the message by, not text the format
    // resolves over and not text it falls back to. One shaped like a
    // placeholder is neither resolved nor echoed, and neither is one of another
    // shape: nothing reads it on the way to an output.
    expect(resolve(undefined, { payload: { name: 'Alice' }, id: '{{name}}' })).toBe('');
    expect(resolve(undefined, { id: '{{lit}}' })).toBe('');
    expect(resolve(undefined, { id: `a${backslash};b` })).toBe('');
    expect(resolve(undefined, { payload: { a: '{{a}}' }, id: '{{a}}' })).toBe('');
    expect(resolve(undefined, { id: 42 as any })).toBe('');
    expect(resolve(undefined, { id: {} as any })).toBe('');
    expect(resolve(undefined, {})).toBe('');
    expect(reports).toHaveLength(0);

    // Where a report does name it, it is the id the caller passed, as passed.
    expect(resolve('{{v:nosuch}}', { payload: { v: 'V' }, id: 'common.id' })).toBe('');
    expect(reports.map(({ id }) => id)).toEqual(['common.id']);
  });
  it('a message becomes text before it is read, not after', () => {
    const { resolve } = defaultParser;

    // A host's own string object carries a message like any other: its
    // placeholders resolve and its escape sequences are removed.
    expect(resolve(new String('{{value}}'), { payload: { value: 'TEST_STRING' } })).toBe('TEST_STRING');
    expect(resolve(new String('a\\;b'))).toBe('a;b');
    expect(resolve({ a: '{{value}}' }, { payload: { value: 'TEST_STRING' } })).toBe('{"a":"TEST_STRING"}');
  });
  it('a custom modifier map the host will not describe reads as no custom modifiers', () => {
    const revocable = Proxy.revocable({}, {});

    revocable.revoke();

    const hostile = [
      revocable.proxy,
      new Proxy({}, { ownKeys() { throw new Error('CUSTOM MODIFIERS FAILURE'); } }),
      Object.defineProperty({}, 'test', { enumerable: true, get() { throw new Error('CUSTOM MODIFIERS FAILURE'); } }),
    ];

    for (const customModifiers of hostile) {
      const { resolve } = createParser({ customModifiers });

      expect(resolve('{{value}}', { payload: { value: 'TEST_STRING' } })).toBe('TEST_STRING');
      expect(resolve('{{value:test}}', { payload: { value: 'TEST_STRING', default: 'FALLBACK' } })).toBe('FALLBACK');
    }
  });
  it('a custom modifier set to `undefined` leaves the modifier beneath it standing', () => {
    const { resolve } = createParser({ customModifiers: { eq: undefined } as unknown as Parser.Options['customModifiers'] });

    expect(resolve('{{value; TEST_STRING:HIT}}', { payload: { value: 'TEST_STRING' } })).toBe('HIT');
  });
  it('a payload member that raises when read resolves to the fallback chain', () => {
    const { resolve } = defaultParser;
    const raise = () => { throw new Error('PAYLOAD MEMBER FAILURE'); };

    expect(resolve('{{value}}', { payload: { get value() { return raise(); }, default: 'FALLBACK' } })).toBe('FALLBACK');
    expect(resolve('{{value}}', { payload: { get default() { return raise(); } } })).toBe('');
  });
  it('a payload entry the host will not describe resolves to the fallback chain', () => {
    const { resolve } = defaultParser;
    const { proxy, revoke } = Proxy.revocable({}, {});

    revoke();

    expect(resolve('{{v; default:FALLBACK}}', { payload: { v: proxy } })).toBe('FALLBACK');
    expect(resolve('{{v; default:FALLBACK}}', { payload: { v: new Proxy({}, { ownKeys: () => { throw new Error('OWN KEYS FAILURE'); } }) } })).toBe('FALLBACK');
  });
  it('a wrapper prop that raises when read reads as missing and reports', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (entry) => reports.push(entry) });
    const value = 1234.56;

    expect(resolve('{{v:number}}', {
      payload: { v: { value, props: { number: { get maximumFractionDigits(): number { throw new Error('WRAPPER PROP FAILURE'); } } } } },
      props: { number: { useGrouping: true } },
      locale: defaultLocale,
    })).toBe(new Intl.NumberFormat(defaultLocale, { useGrouping: true }).format(value));

    // The property is missing, which is what the formatting request says; that
    // it is missing because it refused to be read is what the report says.
    expect(reports.map(({ code, origin, text }) => `${code}/${origin}/${text}`)).toEqual(['unserializable-value/payload/{{v:number}}']);
  });
  it('props that refuse to be read report once for the placeholder, however many refuse', () => {
    const reports: Report[] = [];
    const { resolve } = createParser<any, { echo?: object }>({ customModifiers: { echo: ({ value }) => value }, onReport: (entry) => reports.push(entry) });
    const refusing = (...names: string[]) => Object.defineProperties({}, Object.fromEntries(names.map((name) => [name, { enumerable: true, get(): never { throw new Error(`${name} FAILURE`); } }])));
    const codes = () => reports.splice(0).map(({ code, text }) => `${code}/${text}`);

    expect(resolve('{{v:echo}}', { payload: { v: 'x' }, props: { echo: refusing('a', 'b', 'c') } })).toBe('x');
    expect(codes()).toEqual(['unserializable-value/{{v:echo}}']);

    expect(resolve('{{v:echo}}', { payload: { v: { value: 'x', props: { echo: refusing('d') } } }, props: { echo: refusing('e') } })).toBe('x');
    expect(codes()).toEqual(['unserializable-value/{{v:echo}}']);

    expect(resolve('{{v:echo}}', { payload: { v: 'x' }, props: refusing('echo') })).toBe('x');
    expect(codes()).toEqual(['unserializable-value/{{v:echo}}']);

    // `plural` reads its own layers and the digits under `number`, all of them
    // the props of the one placeholder.
    expect(resolve('{{n:plural; one:A; other:B}}', { payload: { n: 1 }, props: { number: refusing('maximumFractionDigits'), plural: refusing('type') }, locale: defaultLocale })).toBe('A');
    expect(codes()).toEqual(['unserializable-value/{{n:plural; one:A; other:B}}']);

    // Each placeholder reads its props on its own account.
    expect(resolve('{{v:echo}}{{w:echo}}', { payload: { v: 'x', w: 'y' }, props: { echo: refusing('a', 'b') } })).toBe('xy');
    expect(codes()).toEqual(['unserializable-value/{{v:echo}}', 'unserializable-value/{{w:echo}}']);
  });
  it('modifier defaults that refuse to be read report once for the placeholder', () => {
    const reports: Report[] = [];
    const refusing = Object.defineProperties({}, { a: { enumerable: true, get(): never { throw new Error('A FAILURE'); } }, b: { enumerable: true, get(): never { throw new Error('B FAILURE'); } } });
    const { resolve } = createParser<any, { echo?: object }>({ customModifiers: { echo: ({ value }) => value }, modifierDefaults: { echo: refusing }, onReport: (entry) => reports.push(entry) });

    expect(resolve('{{v:echo}}', { payload: { v: 'x' } })).toBe('x');
    expect(reports.map(({ code }) => code)).toEqual(['unserializable-value']);
  });
  it('an entry that refuses to name its keys is absent, and reported once', () => {
    const reports: Report[] = [];
    let conversions = 0;
    const entry = new Proxy({}, { ownKeys: () => { throw new Error('OWN KEYS FAILURE'); }, get: (target, name) => { conversions += 1; return Reflect.get(target, name); } });
    const { resolve } = createParser({ onReport: (report) => reports.push(report) });

    expect(resolve('{{v; default:D}}', { payload: { v: entry } })).toBe('D');
    expect(reports.map(({ code }) => code)).toEqual(['unserializable-value']);
    expect(conversions).toBe(0);

    // Even where a conversion would never ask for the keys it refused.
    reports.length = 0;

    expect(resolve('{{v; default:D}}', { payload: { v: new Proxy({ toJSON: () => 'converted' }, { ownKeys: () => { throw new Error('OWN KEYS FAILURE'); } }) } })).toBe('D');
    expect(reports.map(({ code }) => code)).toEqual(['unserializable-value']);
  });
  it('a refused input and the link the chain reaches next each report', () => {
    const reports: Report[] = [];
    const refusingKeys = new Proxy({}, { ownKeys: () => { throw new Error('OWN KEYS FAILURE'); } });
    const { resolve } = createParser({ customModifiers: { opaque: () => circular }, onReport: (report) => reports.push(report) });

    expect(resolve('{{v}}', { payload: { v: refusingKeys, default: circular } })).toBe('');
    expect(reports.map(({ code }) => code)).toEqual(['unserializable-value', 'unserializable-value']);
    reports.length = 0;

    expect(resolve('{{v:opaque}}', { payload: { v: 'x', default: circular } })).toBe('');
    expect(reports.map(({ code }) => code)).toEqual(['unserializable-value', 'unserializable-value']);
  });
  it('a registry whose entries refuse to be read reports once for the call, however many refuse', () => {
    const reports: Report[] = [];
    const registry = Object.defineProperties({ echo: ({ value }: { value: string }) => value }, Object.fromEntries(['a', 'b', 'c'].map((name) => [name, { enumerable: true, get(): never { throw new Error(`${name} FAILURE`); } }])));
    const { resolve } = createParser({ customModifiers: registry, onReport: (entry) => reports.push(entry) });

    // The registry is one input of the call, so a message with no placeholder
    // reports it once, and the modifiers it holds that can be read still answer.
    expect(resolve('plain')).toBe('plain');
    expect(reports.splice(0).map(({ code, text }) => `${code}/${text}`)).toEqual(['unserializable-value/plain']);

    expect(resolve('{{v:echo}}{{w:a; default:D}}', { payload: { v: 'x', w: 'y' } })).toBe('xD');
    expect(reports.splice(0).map(({ code, text }) => `${code}/${text}`)).toEqual(['unserializable-value/{{v:echo}}{{w:a; default:D}}', 'unknown-modifier/{{w:a; default:D}}']);
  });
  it('the option bag is read once, when the parser is created, and not for a call or a placeholder', () => {
    const reports: Report[] = [];
    const reads = { onReport: 0, customModifiers: 0, modifierDefaults: 0 };
    const onReport = (entry: Report) => reports.push(entry);
    const { resolve } = createParser({
      get onReport() { reads.onReport += 1; return onReport; },
      get customModifiers(): never { reads.customModifiers += 1; throw new Error('CUSTOM MODIFIERS FAILURE'); },
      get modifierDefaults(): never { reads.modifierDefaults += 1; throw new Error('MODIFIER DEFAULTS FAILURE'); },
    });

    expect(reads).toEqual({ onReport: 1, customModifiers: 1, modifierDefaults: 1 });
    expect(reports).toEqual([]);

    // Three placeholders, one of them written inside another's option value:
    // an entry read once per placeholder would refuse three times over and
    // would name an option value's own text, where the message the caller
    // wrote is what a report about the call's own structure carries.
    const written = 'A{{a}}Z{{n:eq; 1:{{a}}; default:D}}';

    expect(resolve(written, { payload: { a: '1', n: 1 } })).toBe('A1Z1');
    expect(resolve(written, { payload: { a: '1', n: 1 } })).toBe('A1Z1');
    expect(reads).toEqual({ onReport: 1, customModifiers: 1, modifierDefaults: 1 });
    expect(reports.map(({ code, text }) => `${code}/${text}`)).toEqual(Array.from({ length: 4 }, () => `unserializable-value/${written}`));
  });
  it('an entry of the option bag assigned after the parser is created changes nothing', () => {
    const reports: string[] = [];
    const suspects: string[] = [];
    const options: Parser.Options<any, any> = {};
    const { resolve } = createParser(options);
    const message = '{{v:echo; default:D}} {{w}} {{s}} {{n:number}}';
    const context = { payload: { v: 'x', w: { value: 'W' }, s: '{{' }, locale: defaultLocale };

    options.customModifiers = { echo: ({ value }: { value: string }) => `<${value}>` };
    options.modifierDefaults = { number: { maximumFractionDigits: 0 } };
    options.onReport = (report: Report) => { reports.push(report.code); };
    options.onSuspectValue = (suspect: Parser.Suspect) => { suspects.push(suspect.placeholder); };
    options.recognizeWrappers = false;

    expect(resolve(message, { ...context, payload: { ...context.payload, n: 1.25 } })).toBe('D W {{ 1.25');
    expect([reports, suspects]).toEqual([[], []]);

    // Nor is one turned off: `recognizeWrappers` read on at creation stays on.
    const on: Parser.Options<any, any> = { recognizeWrappers: true };
    const wrapping = createParser(on);

    on.recognizeWrappers = false;
    delete on.recognizeWrappers;

    expect(wrapping.resolve('{{w}}', { payload: { w: { value: 'W' } } })).toBe('W');
  });
  it('what the defaults and the registry hold is read once, when the parser is created', () => {
    const customModifiers: Record<string, Modifier.T<any, any>> = {};
    const modifierDefaults: Record<string, any> = { number: { maximumFractionDigits: 0 } };
    const { compile, resolve } = createParser({ customModifiers, modifierDefaults });
    const message = '{{v:echo; default:D}} {{n:number}} {{n:plural; one:A; other:B}}';
    const compiled = compile(message);
    const context = { payload: { v: 'x', n: 1.25 }, locale: defaultLocale };
    const both = () => [resolve(message, context), compiled.resolve(context)];

    expect(both()).toEqual(['D 1 A', 'D 1 A']);

    customModifiers.echo = ({ value }) => `<${value}>`;
    modifierDefaults.number.maximumFractionDigits = 2;

    expect(both()).toEqual(['D 1 A', 'D 1 A']);

    modifierDefaults.number = { maximumFractionDigits: 1 };
    modifierDefaults.plural = { type: 'ordinal' };

    expect(both()).toEqual(['D 1 A', 'D 1 A']);

    delete modifierDefaults.number;

    expect(both()).toEqual(['D 1 A', 'D 1 A']);

    // A host changes what its parser is configured with by creating another.
    modifierDefaults.number = { maximumFractionDigits: 1 };

    expect(createParser({ customModifiers, modifierDefaults }).resolve(message, context)).toBe('<x> 1.3 B');
  });
  it('the defaults are read under each name the registry answers to, when the parser is created, and never again', () => {
    const asked: string[] = [];
    const traced = <T extends object>(name: string, target: T): T => new Proxy(target, {
      get: (object, key, receiver) => {
        asked.push(`${name} get ${String(key)}`);

        return Reflect.get(object, key, receiver) as unknown;
      },
      getOwnPropertyDescriptor: (object, key) => {
        asked.push(`${name} own ${String(key)}`);

        return Reflect.getOwnPropertyDescriptor(object, key);
      },
      ownKeys: (object) => {
        asked.push(`${name} keys`);

        return Reflect.ownKeys(object);
      },
    });
    const number = traced('number', { maximumFractionDigits: 1, useGrouping: false });
    const modifierDefaults = traced('defaults', { number, echo: traced('echo', { tag: '<' }), unused: traced('unused', { tag: '?' }) });
    const { compile, resolve } = createParser<any, any>({ customModifiers: { echo: ({ value, props }) => `${props.tag}${value}` }, modifierDefaults });
    const created = asked.splice(0);
    const count = (line: string) => created.filter((each) => each === line).length;
    const names = ['ago', 'currency', 'date', 'eq', 'gt', 'gte', 'lt', 'lte', 'ne', 'number', 'ordinal', 'plural', 'echo'];

    // Each name once, and `number` a second time for the digits `plural` reads
    // under it; the layer is never enumerated, and a name nothing answers to
    // is never read.
    expect(created.filter((line) => line.startsWith('defaults own')).sort()).toEqual([...names, 'number'].map((name) => `defaults own ${name}`).sort());
    expect(created).not.toContain('defaults keys');
    expect(created.filter((line) => line.includes('unused'))).toEqual([]);

    // An entry is enumerated once; a digit property is read for `number` and
    // again, by name, for `plural`, and any other property once.
    expect([count('number keys'), count('echo keys')]).toEqual([1, 1]);
    expect([count('number get maximumFractionDigits'), count('number get useGrouping'), count('echo get tag')]).toEqual([2, 1, 1]);
    expect(count('number own minimumFractionDigits')).toBe(1);

    const message = '{{n:number}} {{n:plural; one:A; other:B}} {{v:echo}} {{v:unused; default:D}} {{v:eq; x:E}}';
    const context = { payload: { n: 12345.25, v: 'x' }, locale: defaultLocale };

    expect(resolve(message, context)).toBe('12345.3 B <x D E');
    expect(compile(message).resolve(context)).toBe('12345.3 B <x D E');
    expect(resolve(message, { ...context, props: { number: { minimumIntegerDigits: 6 } } })).toBe('012345.3 B <x D E');
    expect(asked).toEqual([]);
  });
  it('a host\'s own `plural` reads no digit the defaults hold under `number`', () => {
    let digits = 0;
    const number = Object.defineProperty({}, 'minimumFractionDigits', { enumerable: true, get: () => { digits += 1; return 1; } });

    createParser({ modifierDefaults: { number } });

    expect(digits).toBe(2);

    createParser({ customModifiers: { plural: () => 'HOST' }, modifierDefaults: { number } });

    expect(digits).toBe(3);
  });
  it('what refused when the defaults were read is reported by each placeholder that reads that name, on every call', () => {
    const reports: Report[] = [];
    let attempts = 0;
    const refusing = (name: string, target: object = {}) => Object.defineProperty(target, name, { enumerable: true, get(): never { attempts += 1; throw new Error(`${name} FAILURE`); } });
    const parser = (modifierDefaults: object, customModifiers: Record<string, Modifier.T<any, any>> = {}) => createParser({ customModifiers: { echo: ({ value }) => value, ...customModifiers }, modifierDefaults, onReport: (report) => reports.push(report) });
    const message = '{{n:number}}|{{n:plural; one:A; other:B}}|{{v:echo}}|{{n:date}}|{{n:eq; 1:E}}|{{v:echo}}';
    const context = { payload: { n: 1, v: 'x' }, locale: defaultLocale };
    // What reports, by the placeholder that reports it, for two calls.
    const reported = (modifierDefaults: object, customModifiers?: Record<string, Modifier.T<any, any>>) => {
      const { compile, resolve } = parser(modifierDefaults, customModifiers);

      expect(reports).toEqual([]);

      resolve(message, context);
      compile(message).resolve(context);

      return reports.splice(0).map(({ code, text }) => `${code}/${text}`);
    };
    const twice = (...texts: string[]) => [...texts, ...texts].map((text) => `unserializable-value/${text}`);

    // A property `number` holds that is no digit is `number`'s alone.
    expect(reported({ number: refusing('useGrouping') })).toEqual(twice('{{n:number}}'));

    // A digit property is `plural`'s too, which reads it by name.
    expect(reported({ number: refusing('maximumFractionDigits') })).toEqual(twice('{{n:number}}', '{{n:plural; one:A; other:B}}'));

    // So is `number` itself, which `plural` reads on its own account.
    expect(reported(refusing('number'))).toEqual(twice('{{n:number}}', '{{n:plural; one:A; other:B}}'));

    // An entry, and a property under it, are their name's alone, whichever
    // modifier answers to it, and each placeholder reads them on its own
    // account.
    expect(reported({ plural: refusing('type') })).toEqual(twice('{{n:plural; one:A; other:B}}'));
    expect(reported(refusing('echo'))).toEqual(twice('{{v:echo}}', '{{v:echo}}'));
    expect(reported({ eq: refusing('a'), date: refusing('timeZone') })).toEqual(twice('{{n:date}}', '{{n:eq; 1:E}}'));

    // A layer that refuses to name an entry's keys refuses for that entry.
    expect(reported({ echo: new Proxy({}, { ownKeys: () => { throw new Error('OWN KEYS FAILURE'); } }) })).toEqual(twice('{{v:echo}}', '{{v:echo}}'));

    // A host's own `plural` reads its own name alone.
    expect(reported({ number: refusing('maximumFractionDigits') }, { plural: () => 'HOST' })).toEqual(twice('{{n:number}}'));

    const before = attempts;

    reported(refusing('echo'));

    expect(attempts).toBe(before + 1);
  });
  it('what a modifier a host registered writes into its props reaches nothing else', () => {
    const seen: object[] = [];
    const modifierDefaults = { echo: { tag: 'kept' } };
    const echo: Modifier.T<any, any> = ({ value, props }) => {
      seen.push(props);
      expect(Object.getPrototypeOf(props)).toBe(null);
      expect({ ...props }).toEqual({ tag: 'kept' });
      props.tag = 'written';
      props.added = true;

      return value;
    };
    const { compile, resolve } = createParser({ customModifiers: { echo }, modifierDefaults });

    expect(resolve('{{v:echo}}{{v:echo}}', { payload: { v: 'x' } })).toBe('xx');
    expect(compile('{{v:echo}}').resolve({ payload: { v: 'x' } })).toBe('x');
    expect(resolve('{{v:echo}}', { payload: { v: 'x' }, props: { number: {} } })).toBe('x');
    expect(new Set(seen).size).toBe(4);
    expect(modifierDefaults).toEqual({ echo: { tag: 'kept' } });
  });
  it('a default holding an object is converted for every request, as one a call holds is', () => {
    let digits = 0;
    let zone = 'UTC';
    const { resolve } = createParser({
      modifierDefaults: {
        number: { maximumFractionDigits: { valueOf: () => digits } },
        date: { timeZone: { toString: () => zone }, hour: 'numeric', hourCycle: 'h23' },
      } as unknown as Modifier.Props,
    });
    const asked = () => resolve('{{n:number}} {{d:date}}', { payload: { n: 1.25, d: 0 }, locale: defaultLocale });

    expect(asked()).toBe('1 00');

    digits = 2;
    zone = 'Asia/Tokyo';

    expect(asked()).toBe('1.25 09');
  });
  it('a request the defaults configure is built once, and is the one the same request a call configures is', () => {
    const defaults = { number: { maximumFractionDigits: 3 }, currency: { currency: 'EUR' }, date: { timeZone: 'UTC' }, ago: { numeric: 'always' }, plural: { minimumFractionDigits: 1 }, ordinal: { minimumIntegerDigits: 2 } } as Modifier.Props;
    const kept = createParser({ modifierDefaults: defaults });
    const same = (name: Parameters<typeof used>[0], message: string, v: unknown) => {
      const context = { payload: { v }, locale: 'en-x-kept' };
      const seen = used(name, () => {
        const [first, second, third] = [kept.resolve(message, context), kept.resolve(message, context), defaultParser.resolve(message, { ...context, props: defaults })];

        expect([second, third]).toEqual([first, first]);
      });

      expect([seen.length, new Set(seen).size]).toEqual([3, 1]);
    };

    same('NumberFormat', '{{v:number}}', 1.23456);
    same('NumberFormat', '{{v:currency}}', 2);
    same('DateTimeFormat', '{{v:date}}', 0);
    same('RelativeTimeFormat', '{{v:ago}}', -3600000);
    same('PluralRules', '{{v:plural; one:A; other:B;}}', 1);
    same('PluralRules', '{{v:ordinal; one:A; other:B;}}', 1);

    // Spelled and composed once: a placeholder more reads nothing more.
    const keys = (count: number) => calls([[Object, 'keys'], [JSON, 'stringify']], () => kept.resolve(Array(count).fill('{{v:number}}{{v:currency}}{{v:date}}{{v:ago}}').join(''), { payload: { v: 1 }, locale: 'en-x-kept' }));

    expect(keys(4)).toBe(keys(1) + 3 * 4);
  });
  it('a registry entry that refused when the parser was created reports once on every call, with each call\'s own id', () => {
    const reports: Report[] = [];
    let attempts = 0;
    const refusing = (name: string) => ({ enumerable: true, get(): never { attempts += 1; throw new Error(`${name} FAILURE`); } });
    const registry = Object.defineProperties({ echo: ({ value }: { value: string }) => `<${value}>` }, { a: refusing('A'), b: refusing('B') });
    const { compile, resolve } = createParser({ customModifiers: registry, onReport: (entry) => reports.push(entry) });

    expect(attempts).toBe(2);

    const seen = () => reports.splice(0).map(({ code, origin, id, text }) => `${code}/${origin}/${String(id)}/${text}`);
    const message = '{{v:echo}}{{v:a; default:D}}';
    const compiled = compile(message);

    expect(resolve(message, { id: 'first', payload: { v: 'x' } })).toBe('<x>D');
    expect(seen()).toEqual([`unserializable-value/payload/first/${message}`, 'unknown-modifier/message/first/{{v:a; default:D}}']);
    expect(compiled.resolve({ id: 'second', payload: { v: 'x' } })).toBe('<x>D');
    expect(seen()).toEqual([`unserializable-value/payload/second/${message}`, 'unknown-modifier/message/second/{{v:a; default:D}}']);
    expect(resolve('plain', { id: 'third' })).toBe('plain');
    expect(compile('plain').resolve({ id: 'fourth' })).toBe('plain');
    expect(seen()).toEqual(['unserializable-value/payload/third/plain', 'unserializable-value/payload/fourth/plain']);
    expect(attempts).toBe(2);
  });
  it('an option slot and registry entries that refused when the parser was created report twice on every call, once for the slot and once for the registry', () => {
    const reports: Report[] = [];
    let attempts = 0;
    const refusing = (name: string) => ({ enumerable: true, get(): never { attempts += 1; throw new Error(`${name} FAILURE`); } });
    const registry = Object.defineProperties({ echo: ({ value }: { value: string }) => `<${value}>` }, { a: refusing('A'), b: refusing('B') });
    const options = Object.defineProperties({ customModifiers: registry, onReport: (entry: Report) => reports.push(entry) }, { modifierDefaults: refusing('MODIFIER DEFAULTS') });
    const { compile, resolve } = createParser(options);

    expect(attempts).toBe(3);

    const seen = () => reports.splice(0).map(({ code, origin, id, text }) => `${code}/${origin}/${String(id)}/${text}`);
    const message = '{{v:echo}}';
    const compiled = compile(message);

    expect(resolve(message, { id: 'first', payload: { v: 'x' } })).toBe('<x>');
    expect(seen()).toEqual(Array.from({ length: 2 }, () => `unserializable-value/payload/first/${message}`));
    expect(compiled.resolve({ id: 'second', payload: { v: 'x' } })).toBe('<x>');
    expect(seen()).toEqual(Array.from({ length: 2 }, () => `unserializable-value/payload/second/${message}`));
    expect(attempts).toBe(3);
  });
  it('an entry that refused when the parser was created reports on every call, with each call\'s own id', () => {
    const reports: Report[] = [];
    let attempts = 0;
    const refusing = (name: string) => ({ enumerable: true, get(): never { attempts += 1; throw new Error(`${name} FAILURE`); } });
    const options = Object.defineProperties({ onReport: (entry: Report) => reports.push(entry) }, {
      customModifiers: refusing('CUSTOM MODIFIERS'),
      modifierDefaults: refusing('MODIFIER DEFAULTS'),
      onSuspectValue: refusing('ON SUSPECT VALUE'),
      recognizeWrappers: refusing('RECOGNIZE WRAPPERS'),
    });
    const { resolve } = createParser(options);

    expect(attempts).toBe(4);

    const seen = () => reports.splice(0).map(({ code, origin, id, text }) => `${code}/${origin}/${String(id)}/${text}`);

    // Plain text, which returns before any structure is read, reports them
    // all the same, each call with its own id.
    expect(resolve('plain', { id: 'first' })).toBe('plain');
    expect(seen()).toEqual(Array.from({ length: 4 }, () => 'unserializable-value/payload/first/plain'));
    expect(resolve('plain', { id: 'second' })).toBe('plain');
    expect(seen()).toEqual(Array.from({ length: 4 }, () => 'unserializable-value/payload/second/plain'));

    // A refused entry is absent: wrappers stay recognized, and nothing is
    // registered.
    expect(resolve('{{w}} {{v:a; default:D}}', { id: '3', payload: { w: { value: 'W' }, v: 'x' } })).toBe('W D');
    expect(seen()).toEqual([...Array.from({ length: 4 }, () => 'unserializable-value/payload/3/{{w}} {{v:a; default:D}}'), 'unknown-modifier/message/3/{{v:a; default:D}}']);

    // The reports follow the context's own: an id that refuses leaves them
    // naming none.
    expect(resolve('plain', Object.defineProperty({}, 'id', refusing('ID')))).toBe('plain');
    expect(seen()).toEqual(Array.from({ length: 5 }, () => 'unserializable-value/payload/undefined/plain'));
    expect(attempts).toBe(5);
  });
  it('an entry whose getter throws once, when the parser is created, stays absent', () => {
    const reports: Report[] = [];
    let thrown = false;
    const { resolve } = createParser<any, { echo?: object }>({
      onReport: (entry) => reports.push(entry),
      get customModifiers() {
        if (!thrown) {
          thrown = true;
          throw new Error('ONCE');
        }

        return { echo: ({ value }: { value: string }) => `<${value}>` };
      },
    });

    expect(resolve('{{v:echo; default:D}}', { payload: { v: 'x' } })).toBe('D');
    expect(resolve('{{v:echo; default:D}}', { payload: { v: 'x' } })).toBe('D');
    expect(reports.map(({ code }) => code)).toEqual(['unserializable-value', 'unknown-modifier', 'unserializable-value', 'unknown-modifier']);
  });
  it('an onReport that refuses when the parser is created leaves it reporting nowhere', () => {
    let attempts = 0;
    const { resolve } = createParser({
      get onReport(): never { attempts += 1; throw new Error('ON REPORT FAILURE'); },
      get modifierDefaults(): never { throw new Error('MODIFIER DEFAULTS FAILURE'); },
    });

    expect(resolve('{{v:nope; default:D}}', { payload: { v: 'x' } })).toBe('D');
    expect(resolve('{{v:nope; default:D}}', { payload: { v: 'x' } })).toBe('D');
    expect(attempts).toBe(1);
  });
  it('the Intl modifiers answer as they did, configured once', () => {
    const stamp = Date.parse('2024-03-05T10:00:00.000Z');
    const days = -2 * 24 * 60 * 60 * 1000;
    const { resolve } = createParser({
      modifierDefaults: { number: { maximumFractionDigits: 1 }, date: { dateStyle: 'medium', timeZone: 'UTC' }, ago: { style: 'short' } },
      onReport: () => {},
      onSuspectValue: () => {},
      recognizeWrappers: true,
      customModifiers: {},
    });

    for (let round = 0; round < 2; round += 1) {
      expect(resolve('{{v:number}}', { payload: { v: 1234.56 }, locale: defaultLocale })).toBe(new Intl.NumberFormat(defaultLocale, { maximumFractionDigits: 1 }).format(1234.56));
      expect(resolve('{{v:date}}', { payload: { v: stamp }, locale: defaultLocale })).toBe(new Intl.DateTimeFormat(defaultLocale, { dateStyle: 'medium', timeZone: 'UTC' }).format(stamp));
      expect(resolve('{{v:ago}}', { payload: { v: days }, locale: defaultLocale })).toBe(new Intl.RelativeTimeFormat(defaultLocale, { numeric: 'auto', style: 'short' }).format(-2, 'day'));
      expect(resolve('{{v:ago}}', { payload: { v: days }, props: { ago: { style: 'long' } }, locale: defaultLocale })).toBe(new Intl.RelativeTimeFormat(defaultLocale, { numeric: 'auto', style: 'long' }).format(-2, 'day'));
    }
  });
  it('the layers are read under the name a modifier holds and under no other', () => {
    const reports: Report[] = [];
    const refusing = (label: string, entries: object = {}) => ({ ...entries, get date(): never { throw new Error(`${label} DATE FAILURE`); } });
    const { resolve } = createParser({ modifierDefaults: refusing('DEFAULTS', { number: { useGrouping: false } }), onReport: (entry) => reports.push(entry) });

    // Every layer refuses under `date`, and `{{v:number}}` never asks: a read
    // is made where a modifier needs it, and a placeholder costs the slice
    // its modifier reads rather than every name the layers configure.
    expect(resolve('{{v:number}}', { payload: { v: { value: 1234.5678, props: refusing('WRAPPER') } }, locale: defaultLocale, props: refusing('PROPS', { number: { maximumFractionDigits: 1 } }) }))
      .toBe(new Intl.NumberFormat(defaultLocale, { useGrouping: false, maximumFractionDigits: 1 }).format(1234.5678));
    expect(reports).toEqual([]);
  });
  it('every read of the caller\'s own structure that raises reports', () => {
    const reports: Report[] = [];
    const boom = (name: string) => ({ get [name](): never { throw new Error(`${name.toUpperCase()} FAILURE`); } });

    // A spread reads every property it copies, and half of these raise when
    // read: the entries a case needs alongside the raising one are defined
    // rather than copied.
    const withOwn = (target: any, entries: Record<string, any>) => {
      Object.entries(entries).forEach(([name, value]) => Object.defineProperty(target, name, { value, enumerable: true, configurable: true }));

      return target;
    };

    const answer = (message: string | undefined, context: any, options: any = {}) => {
      reports.length = 0;

      const text = createParser(withOwn(options, { onReport: (entry: Report) => reports.push(entry) })).resolve(message, context);

      return { text, reported: reports.map(({ code, origin, text: excerpt }) => `${code}/${origin}/${excerpt}`) };
    };

    const formatted = new Intl.NumberFormat(defaultLocale, { maximumFractionDigits: 2 }).format(1234.5678);
    const payload = { v: 1234.5678 };

    // A layer entry is read at the placeholder that needed it, so that is what
    // the report names it by. The formatting request is the one the layer
    // beneath it describes, exactly as it was before the report existed.
    expect(answer('{{v:number}}', { payload, locale: defaultLocale, props: boom('number') }))
      .toEqual({ text: formatted, reported: ['unserializable-value/payload/{{v:number}}'] });
    expect(answer('{{v:number}}', { payload, locale: defaultLocale, props: { number: boom('maximumFractionDigits') } }))
      .toEqual({ text: formatted, reported: ['unserializable-value/payload/{{v:number}}'] });
    expect(answer('{{v:number}}', { payload: { v: { value: 1234.5678, props: boom('number') } }, locale: defaultLocale }))
      .toEqual({ text: formatted, reported: ['unserializable-value/payload/{{v:number}}'] });
    expect(answer('{{v:number}}', { payload, locale: defaultLocale }, { modifierDefaults: boom('number') }))
      .toEqual({ text: formatted, reported: ['unserializable-value/payload/{{v:number}}'] });

    // A configuration entry is read once for the parser and a context entry
    // once for the call, rather than at a placeholder, so the text that went
    // looking is what names them — and an id that refuses to be read names
    // nothing at all.
    expect(answer('{{v:number}}', { payload, locale: defaultLocale }, boom('customModifiers')))
      .toEqual({ text: formatted, reported: ['unserializable-value/payload/{{v:number}}'] });
    expect(answer('{{v:number}}', withOwn(boom('props'), { payload, locale: defaultLocale })))
      .toEqual({ text: formatted, reported: ['unserializable-value/payload/{{v:number}}'] });
    expect(answer('{{v}}', boom('payload'))).toEqual({ text: '', reported: ['unserializable-value/payload/{{v}}'] });
    expect(answer('{{v:number}}', withOwn(boom('locale'), { payload })))
      .toEqual({ text: '', reported: ['unserializable-value/payload/{{v:number}}', 'missing-locale/payload/{{v:number}}'] });

    expect(reports[0].id).toBeUndefined();
    expect(answer('{{v}}', withOwn(boom('id'), { payload }))).toEqual({ text: '1234.5678', reported: ['unserializable-value/payload/{{v}}'] });
    expect(reports[0].id).toBeUndefined();

    // The two are told apart by what the report names: a read at a placeholder
    // names the placeholder and not the message around it, and a read of the
    // call's own structure names the message and carries the id it was
    // resolving under.
    expect(answer('A {{v:number}} B', { payload, locale: defaultLocale, props: boom('number') }))
      .toEqual({ text: `A ${formatted} B`, reported: ['unserializable-value/payload/{{v:number}}'] });
    expect(answer('A {{v}} B', withOwn(boom('payload'), { id: 'common.id' }))).toEqual({ text: 'A  B', reported: ['unserializable-value/payload/A {{v}} B'] });
    expect(reports[0].id).toBe('common.id');

    // A wrapper is read entry by entry like the payload holding it, so each of
    // its own keys refuses on its own: the chain steps past the value it would
    // not give up and past the default alike.
    expect(answer('{{v; default:INLINE}}', { payload: { v: withOwn(boom('value'), { default: 'WRAPPED' }) } }))
      .toEqual({ text: 'WRAPPED', reported: ['unserializable-value/payload/{{v; default:INLINE}}'] });
    expect(answer('{{v; default:INLINE}}', { payload: { v: withOwn(boom('default'), { value: undefined }) } }))
      .toEqual({ text: 'INLINE', reported: ['unserializable-value/payload/{{v; default:INLINE}}'] });
    expect(answer('{{nope}}', withOwn({}, { payload: withOwn(boom('default'), { v: 1 }) })))
      .toEqual({ text: '', reported: ['unserializable-value/payload/{{nope}}'] });
    expect(answer('{{v:number}}', { payload: { v: withOwn(boom('props'), { value: 1234.5678 }) }, locale: defaultLocale }))
      .toEqual({ text: formatted, reported: ['unserializable-value/payload/{{v:number}}'] });

    // A layer refuses to be enumerated as readily as it refuses one property,
    // wherever it sits: the layer beneath stands and the formatting request is
    // what that one describes. A table is asked for the name the placeholder
    // wrote and never enumerated, so one that refuses the enumeration and
    // answers the name has refused nothing.
    const keysRaise = (label: string) => new Proxy({}, { ownKeys: () => { throw new Error(`${label} KEYS FAILURE`); } });

    expect(answer('{{v:number}}', { payload, locale: defaultLocale, props: keysRaise('PROPS') }))
      .toEqual({ text: formatted, reported: [] });
    expect(answer('{{v:number}}', { payload, locale: defaultLocale, props: { number: keysRaise('LAYER') } }))
      .toEqual({ text: formatted, reported: ['unserializable-value/payload/{{v:number}}'] });
    expect(answer('{{v:number}}', { payload: { v: { value: 1234.5678, props: { number: keysRaise('WRAPPER') } } }, locale: defaultLocale }))
      .toEqual({ text: formatted, reported: ['unserializable-value/payload/{{v:number}}'] });
    expect(answer('{{v:number}}', { payload, locale: defaultLocale }, { modifierDefaults: { number: boom('maximumFractionDigits') } }))
      .toEqual({ text: formatted, reported: ['unserializable-value/payload/{{v:number}}'] });

    // The bag's own entries are read once for the parser, so the report names
    // the whole message rather than a placeholder.
    expect(answer('A {{v:number}} B', { payload, locale: defaultLocale }, boom('modifierDefaults')))
      .toEqual({ text: `A ${formatted} B`, reported: ['unserializable-value/payload/A {{v:number}} B'] });
    expect(answer('A {{v:number}} B', withOwn(boom('props'), { payload, locale: defaultLocale })))
      .toEqual({ text: `A ${formatted} B`, reported: ['unserializable-value/payload/A {{v:number}} B'] });
    // The registry is one of them, read entry by entry: an entry that refuses
    // registers nothing and the built-in under its name stands, one that
    // answers registers beside it, and a registry refusing to be enumerated
    // registers nothing at all.
    expect(answer('A {{v:number}} B', { payload, locale: defaultLocale }, { customModifiers: boom('number') }))
      .toEqual({ text: `A ${formatted} B`, reported: ['unserializable-value/payload/A {{v:number}} B'] });
    expect(answer('A {{v:x-own}} B', { payload, locale: defaultLocale }, { customModifiers: withOwn(boom('number'), { 'x-own': () => 'OWN' }) }))
      .toEqual({ text: 'A OWN B', reported: ['unserializable-value/payload/A {{v:x-own}} B'] });
    expect(answer('A {{v:number}} B', { payload, locale: defaultLocale }, { customModifiers: keysRaise('REGISTRY') }))
      .toEqual({ text: `A ${formatted} B`, reported: ['unserializable-value/payload/A {{v:number}} B'] });

    // Enumerating a target reads it as surely as reading one entry does. An
    // entry that refuses to say whether it configures a value is absent, and
    // is not asked again to be described, so the one read reports once.
    expect(answer('{{v; default:FALLBACK}}', { payload: { v: new Proxy({}, { ownKeys: () => { throw new Error('OWN KEYS FAILURE'); } }) } }))
      .toEqual({ text: 'FALLBACK', reported: ['unserializable-value/payload/{{v; default:FALLBACK}}'] });

    // Nothing raised, so nothing is reported: the layers a caller passes are
    // read the same way whether they answer or not.
    expect(answer('{{v:number}}', { payload, locale: defaultLocale, props: { number: { maximumFractionDigits: 1 } } }, { modifierDefaults: { number: { useGrouping: false } } }))
      .toEqual({ text: new Intl.NumberFormat(defaultLocale, { maximumFractionDigits: 1, useGrouping: false }).format(1234.5678), reported: [] });
  });
  it('a formatting modifier that cannot format its input resolves to the fallback chain', () => {
    const resolve = resolverFor<{ value?: any, default?: string }>(defaultLocale);

    expect(resolve('common.modifier_number_default', { value: 'not a number' })).toBe('FALLBACK');
    expect(resolve('common.modifier_currency_default', { value: 'not a number' }, { currency: { currency: 'USD', ratio: 1 } })).toBe('FALLBACK');
    expect(resolve('common.modifier_date', { value: 'not a number', default: 'FALLBACK' })).toBe('FALLBACK');
    expect(resolve('common.modifier_ago', { value: 'not a number', default: 'FALLBACK' })).toBe('FALLBACK');
    expect(resolve('common.modifier_date', { value: 'not a number' })).toBe('');
  });
  it('a formatting modifier that cannot format its input reports', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });
    const props = { currency: { currency: 'USD', ratio: 21.4 } };

    const answer = (placeholder: string, value: any) => {
      reports.length = 0;

      const text = resolve(placeholder, { payload: { v: value }, props, locale: defaultLocale });

      return { text, reported: reports.map(({ code, origin }) => `${code}/${origin}`) };
    };

    // Each of the four tests its value before the host's formatter sees it, and
    // a value that fails that test used to take the fallback chain in silence
    // where the same placeholder under a locale the host rejects reported. Both
    // halves of the failure report now, and the output is the one the modifier
    // read for itself: the same chain, resolved by the same read.
    for (const modifier of ['number', 'date', 'ago', 'currency']) {
      for (const value of ['not a number', '', '   ']) {
        expect(answer(`{{v:${modifier}; default:FALLBACK}}`, value)).toEqual({ text: 'FALLBACK', reported: ['failed-modifier/payload'] });
      }

      expect(answer(`{{v:${modifier}}}`, 'not a number')).toEqual({ text: '', reported: ['failed-modifier/payload'] });
    }

    // `currency` reads its value and then multiplies it by its ratio, so the
    // product is a second input it can reject.
    expect(answer('{{v:currency; default:FALLBACK}}', 1e308)).toEqual({ text: 'FALLBACK', reported: ['failed-modifier/payload'] });
    expect(reports[0].text).toBe('{{v:currency; default:FALLBACK}}');
  });
  it('the formatting modifiers answer a value none of them can format alike', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });
    const props = { currency: { currency: 'USD' } };

    const answer = (modifier: string, value: any) => {
      reports.length = 0;

      const text = resolve(`{{v:${modifier}; default:FALLBACK}}`, { payload: { v: value }, props, locale: defaultLocale, id: 'common.id' });

      return `${text} ${reports.map(({ code }) => code).join(' ')}`;
    };

    // All four reject an input they cannot format before the host's formatter
    // sees it, so they answer such a value alike: the same text, and the same
    // nothing or something on the report channel. What is pinned is that they
    // agree, not what they agree on.
    for (const value of ['not a number', '   ', {}, [1, 2], true]) {
      for (const modifier of ['date', 'ago', 'currency']) {
        expect(answer(modifier, value)).toBe(answer('number', value));
      }
    }
  });
  it('blank text is not a number a formatting modifier can format', () => {
    const { resolve } = defaultParser;
    const props = { currency: { currency: 'USD', ratio: 21.4 } };

    for (const value of ['', '   ']) {
      expect(resolve('{{v:number; default:FALLBACK}}', { payload: { v: value }, locale: defaultLocale })).toBe('FALLBACK');
      expect(resolve('{{v:date; default:FALLBACK}}', { payload: { v: value }, locale: defaultLocale })).toBe('FALLBACK');
      expect(resolve('{{v:ago; default:FALLBACK}}', { payload: { v: value }, locale: defaultLocale })).toBe('FALLBACK');
      expect(resolve('{{v:currency; default:FALLBACK}}', { payload: { v: value }, props, locale: defaultLocale })).toBe('FALLBACK');
    }
  });
  it('a payload value of only whitespace is not a number a formatting modifier can format', () => {
    const { resolve } = defaultParser;
    const props = { currency: { currency: 'USD', ratio: 21.4 } };

    // No arm for a code point outside the class: it is not blank, so it reaches
    // the host's numeric conversion, reads as `NaN`, and takes the same
    // fallback for the opposite reason.
    for (const space of WHITESPACE) {
      expect(resolve('{{v:number; default:FALLBACK}}', { payload: { v: space }, locale: defaultLocale })).toBe('FALLBACK');
      expect(resolve('{{v:date; default:FALLBACK}}', { payload: { v: space }, locale: defaultLocale })).toBe('FALLBACK');
      expect(resolve('{{v:ago; default:FALLBACK}}', { payload: { v: space }, locale: defaultLocale })).toBe('FALLBACK');
      expect(resolve('{{v:currency; default:FALLBACK}}', { payload: { v: space }, props, locale: defaultLocale })).toBe('FALLBACK');
    }
  });
  it('an infinite value is not a number a formatting modifier can format', () => {
    const { resolve } = createParser({});

    // The host's own conversion answers with infinity both for a value that
    // spells it and for a decimal that overflows into it, and neither is a
    // count a locale has a rendering for.
    for (const value of [Infinity, -Infinity, 'Infinity', '1e400', '-1e400']) {
      expect(resolve('{{v:number; default:FALLBACK}}', { payload: { v: value }, locale: defaultLocale })).toBe('FALLBACK');
    }
  });
  it('`currency` falls back where its ratio leaves no number to format', () => {
    const { resolve } = defaultParser;
    const at = (ratio: number, value: unknown = 2) => resolve('{{v:currency; default:FALLBACK}}', { payload: { v: value }, props: { currency: { currency: 'USD', ratio } }, locale: defaultLocale });

    // The value is read as a number before the ratio is applied, so the
    // product is a second place the pair stops being one: a ratio that is not
    // finite, a ratio that turns a finite amount into infinity, and the zero
    // times infinity that answers `NaN` all leave nothing to format.
    expect(at(1)).toBe(new Intl.NumberFormat(defaultLocale, { style: 'currency', currency: 'USD' }).format(2));
    expect(at(Infinity)).toBe('FALLBACK');
    expect(at(-Infinity)).toBe('FALLBACK');
    expect(at(NaN)).toBe('FALLBACK');
    expect(at(10, 1e308)).toBe('FALLBACK');
    expect(at(Infinity, 0)).toBe('FALLBACK');
  });
  it('a numeric comparison converts a blank payload value like any other text', () => {
    const { resolve } = defaultParser;

    for (const space of WHITESPACE) {
      expect(resolve('{{v:lt; 1:X; default:D}}', { payload: { v: space } })).toBe('X');
      expect(resolve('{{v:gt; -1:X; default:D}}', { payload: { v: space } })).toBe('X');
    }

    for (const character of NOT_WHITESPACE) {
      expect(resolve('{{v:lt; 1:X; default:D}}', { payload: { v: character } })).toBe('D');
      expect(resolve('{{v:gt; -1:X; default:D}}', { payload: { v: character } })).toBe('D');
    }
  });
  it('`date` reads a date string, not only a timestamp', () => {
    const { resolve } = defaultParser;
    const stamp = Date.parse('2024-03-05T10:00:00.000Z');
    const formatted = new Intl.DateTimeFormat(defaultLocale, {}).format(stamp);

    expect(resolve('{{v:date; default:FALLBACK}}', { payload: { v: `${stamp}` }, locale: defaultLocale })).toBe(formatted);
    expect(resolve('{{v:date; default:FALLBACK}}', { payload: { v: '2024-03-05T10:00:00.000Z' }, locale: defaultLocale })).toBe(formatted);
    expect(resolve('{{v:date; default:FALLBACK}}', { payload: { v: String(new Date(stamp)) }, locale: defaultLocale })).toBe(formatted);
    expect(resolve('{{v:date; default:FALLBACK}}', { payload: { v: new Date(stamp) }, locale: defaultLocale })).toBe(formatted);

    // Numeric text is read as a timestamp before the host's date grammar sees
    // it, and the two readings disagree wherever that grammar accepts a number
    // too: `2024` is 2024 milliseconds after the epoch, not the year of it.
    expect(Date.parse('2024')).toBe(Date.parse('2024-01-01T00:00:00.000Z'));
    expect(resolve('{{v:date; default:FALLBACK}}', { payload: { v: '2024' }, locale: defaultLocale })).toBe(new Intl.DateTimeFormat(defaultLocale, {}).format(2024));

    expect(resolve('{{v:date; default:FALLBACK}}', { payload: { v: 'tomorrow' }, locale: defaultLocale })).toBe('FALLBACK');
    expect(resolve('{{v:date; default:FALLBACK}}', { payload: { v: '' }, locale: defaultLocale })).toBe('FALLBACK');

    expect(resolve('{{v:number; default:FALLBACK}}', { payload: { v: '2024-03-05T10:00:00.000Z' }, locale: defaultLocale })).toBe('FALLBACK');
    expect(resolve('{{v:ago; default:FALLBACK}}', { payload: { v: '2024-03-05T10:00:00.000Z' }, locale: defaultLocale })).toBe('FALLBACK');
    expect(resolve('{{v:currency; default:FALLBACK}}', { payload: { v: '2024-03-05T10:00:00.000Z' }, props: { currency: { currency: 'USD' } }, locale: defaultLocale })).toBe('FALLBACK');
  });
  it('a date the host cannot parse answers nothing, not the host\'s own word for nothing', () => {
    // Both readings a timestamp can fail at answer the same way, because the
    // modifier tests for nothing and hands whatever it gets to `Intl`: an
    // answer of `NaN` reads as a timestamp the format would then have to raise
    // over, and containment is not what makes a value the modifier cannot
    // format take the fallback chain.
    expect(getModifierInput('tomorrow')).toBeUndefined();
    expect(getDateInput('tomorrow')).toBeUndefined();
    expect(getDateInput('')).toBeUndefined();
    expect(getDateInput('2024-13-45')).toBeUndefined();
    expect(getDateInput({})).toBeUndefined();

    const stamp = Date.parse('2024-03-05T10:00:00.000Z');

    expect(getDateInput(`${stamp}`)).toBe(stamp);
    expect(getDateInput('2024-03-05T10:00:00.000Z')).toBe(stamp);
    expect(getDateInput(0)).toBe(0);
  });
  it('a formatting modifier formats zero rather than falling back', () => {
    const resolve = resolverFor<{ value?: any }>(defaultLocale);

    expect(resolve('common.modifier_number_default', { value: 0 })).toBe(new Intl.NumberFormat(defaultLocale, { maximumFractionDigits: 2 }).format(0));
    expect(resolve('common.modifier_currency_default', { value: 0 }, { currency: { currency: 'USD', ratio: 1 } })).toBe(new Intl.NumberFormat(defaultLocale, { style: 'currency', currency: 'USD' }).format(0));
  });
  it('modifiers containing escaped values work', () => {
    const resolve = resolverFor<{ 'va:lue'?: any }>(defaultLocale);

    expect(resolve('common.modifier_escaped', { 'va:lue': 'option:1' })).toBe('VA;{{LUE}}:1');
    expect(resolve('common.modifier_escaped', { 'va:lue': 'option:2' })).toBe('VA;{{LUE}}:2');
    expect(resolve('common.modifier_escaped')).toBe('DEFAULT {{VALUE}};');
  });
  it('single character default value works', () => {
    const resolve = resolverFor<{ age?: number, value?: any }>(defaultLocale);

    expect(resolve('common.modifier_default_single_char', { age: 7 })).toBe('as a 7-year-old');
    expect(resolve('common.modifier_default_single_char', { age: 18 })).toBe('as an 18-year-old');
    expect(resolve('common.placeholder_default_single_char')).toBe('VALUES: a, a, a, a');
    expect(resolve('common.placeholder_default_single_char', { value: 'TEST_VALUE' })).toBe('VALUES: TEST_VALUE, TEST_VALUE, TEST_VALUE, TEST_VALUE');
  });
  it('escaped semicolons in default values work', () => {
    const resolve = resolverFor<{ value?: any }>(defaultLocale);

    expect(resolve('common.placeholder_default_escaped')).toBe('VALUES: ;SEMI, SEMI;, ;');
    expect(resolve('common.placeholder_default_escaped', { value: 'TEST_VALUE' })).toBe('VALUES: TEST_VALUE, TEST_VALUE, TEST_VALUE');
  });
  it('short keys work', () => {
    const resolve = resolverFor<{ n?: any, nn?: any }>(defaultLocale);

    expect(resolve('common.placeholder_short_key', { n: 'TEST_VALUE', nn: 'TEST_VALUE' })).toBe('VALUES: TEST_VALUE, TEST_VALUE, TEST_VALUE, TEST_VALUE, TEST_VALUE');
    expect(resolve('common.modifier_short_key', { n: 1, nn: 1 })).toBe('VALUES: VALUE1, VALUE1, DEFAULT VALUE');
    expect(resolve('common.modifier_short_key', { n: 15, nn: 10 })).toBe('VALUES: DEFAULT VALUE, VALUE2, VALUE2');
    expect(resolve('common.modifier_short_key')).toBe('VALUES: DEFAULT VALUE, DEFAULT VALUE, DEFAULT VALUE');
  });
  it('short option segments work', () => {
    const resolve = resolverFor<{ value?: any }>(defaultLocale);

    expect(resolve('common.modifier_short_option')).toBe('VALUES: DEF, DEF, DEF');
    expect(resolve('common.modifier_short_option', { value: 'x' })).toBe('VALUES: , DEF, z');
    expect(resolve('common.modifier_short_option', { value: 5 })).toBe('VALUES: FIVE, , z');
    expect(resolve('common.modifier_short_option', { value: 2 })).toBe('VALUES: DEF, , z');
  });
  it('an option that ends at its colon declares an empty value', () => {
    const { resolve } = defaultParser;

    expect(resolve('{{v; 1:; 2:TWO}}', { payload: { v: 1 } })).toBe('');
    expect(resolve('{{v; 1: ; 2:TWO}}', { payload: { v: 1 } })).toBe('');
    expect(resolve('{{v; 1:; default:D}}', { payload: { v: 1 } })).toBe('');
    expect(resolve('{{v:gt; 1:; default:D}}', { payload: { v: 7 } })).toBe('');
    expect(resolve('{{v; 2:; default:D}}', { payload: { v: 1 } })).toBe('D');
  });
  it('an option that names no value at all stands for itself', () => {
    const { resolve } = defaultParser;

    expect(resolve('{{v; 1}}', { payload: { v: 1 } })).toBe('1');
    expect(resolve('{{v; 2}}', { payload: { v: 1 } })).toBe('');
    expect(resolve('{{v; 2; default:D}}', { payload: { v: 1 } })).toBe('D');
    expect(resolve('{{v:ne; z; default:D}}', { payload: { v: 'a' } })).toBe('z');
  });
  it('a valueless option stands for its source spelling, unescaped once with the output', () => {
    const { resolve } = defaultParser;

    // The key is unescaped to be compared; the value is the spelling the
    // author wrote, and the output's single removal of escape sequences is
    // what reads it. `a\\\\b` compares as `a\\b` and resolves to `a\\b`, not to
    // the `a\b` unescaping it twice would leave.
    expect(resolve('{{v:eq; a\\\\\\\\b}}', { payload: { v: 'a\\\\b' } })).toBe('a\\\\b');
    expect(resolve('{{v; a\\\\\\\\b}}', { payload: { v: 'a\\\\b' } })).toBe('a\\\\b');
  });
  it('an option value and an inline default are trimmed on both sides', () => {
    const { resolve } = defaultParser;

    expect(resolve('{{v; 1:ONE   ; 2:TWO}}', { payload: { v: 1 } })).toBe('ONE');
    expect(resolve('{{v; 1:   ONE}}', { payload: { v: 1 } })).toBe('ONE');
    expect(resolve('{{v; 1 : ONE ; default : D }}', { payload: { v: 1 } })).toBe('ONE');
    expect(resolve('{{v;  default : D }}', { payload: {} })).toBe('D');
    expect(resolve('{{v; 1:   ; default:D}}', { payload: { v: 1 } })).toBe('');
  });
  it('an option value keeps every colon after the first', () => {
    const { resolve } = defaultParser;

    expect(resolve('{{v; 1:10:30; 2:11:30}}', { payload: { v: 1 } })).toBe('10:30');
    expect(resolve('{{v; 1:10:30; 2:11:30}}', { payload: { v: 2 } })).toBe('11:30');
    expect(resolve('{{v; 1:10\\:30}}', { payload: { v: 1 } })).toBe('10:30');
    expect(resolve('{{v; 1:https://example.com/a:b; default:D}}', { payload: { v: 1 } })).toBe('https://example.com/a:b');
  });
  it('a backslash escapes every character the syntax reserves', () => {
    const { resolve } = defaultParser;

    expect(resolve('a\\\\b')).toBe('a\\b');
    expect(resolve('a\\ b')).toBe('a b');
    expect(resolve('a\\;b')).toBe('a;b');
    expect(resolve('a\\{\\{b')).toBe('a{{b');
  });
  it('a backslash before anything else is text', () => {
    const { resolve } = defaultParser;

    expect(resolve('C:\\Users\\name')).toBe('C:\\Users\\name');
    expect(resolve('\\d+')).toBe('\\d+');
  });
  it('an empty placeholder names no key and resolves to the fallback chain', () => {
    const { resolve } = defaultParser;

    expect(resolve('{{}}')).toBe('');
    expect(resolve('{{}}', { payload: { default: 'D' } })).toBe('D');
    expect(resolve('{{ }}', { payload: { default: 'D' } })).toBe('D');
  });
  it('a backslash before the opening pair writes it as text', () => {
    const { resolve } = defaultParser;

    expect(resolve('\\{{v}}', { payload: { v: 'HIT' } })).toBe('{{v}}');
    expect(resolve('\\{{v}}')).toBe('{{v}}');
    expect(resolve('\\\\{{v}}', { payload: { v: 'HIT' } })).toBe('\\HIT');
  });
  it('a backslash before the closing pair writes it as text', () => {
    const { resolve } = defaultParser;

    expect(resolve('{{v\\}}', { payload: { v: 'HIT' } })).toBe('{{v}}');
    expect(resolve('{{v\\}}}', { payload: { 'v}': 'HIT' } })).toBe('HIT');
    expect(resolve('{{v\\\\}}', { payload: { 'v\\': 'HIT' } })).toBe('HIT');
    expect(resolve('{{a\\}b}}', { payload: { 'a}b': 'HIT' } })).toBe('HIT');
    expect(resolve('{{v\\{}}', { payload: { 'v{': 'HIT' } })).toBe('HIT');
  });
  it('an opening pair inside a placeholder ends the attempt', () => {
    const { resolve } = defaultParser;
    const payload = { 'a{{b': 'NESTKEY', b: 'B', '{v': 'BRACEV' };

    // Only the first brace of the rejected pair becomes text; the scan resumes
    // at the very next code point, where the inner pair opens for itself.
    expect(resolve('{{a{{b}}', { payload })).toBe('{{aB');
    expect(resolve('x {{a{{b}} y', { payload })).toBe('x {{aB y');
    expect(resolve('{{{{v}}', { payload })).toBe('{BRACEV');

    // A backslash claims the brace after it, so what is left is not a pair and
    // the attempt runs on to name a key nobody could name otherwise.
    expect(resolve('{{a\\{{b}}', { payload })).toBe('NESTKEY');
  });
  it('a placeholder holds no line terminator in any position', () => {
    const { resolve } = defaultParser;

    for (const terminator of LINE_TERMINATORS) {
      expect(resolve(`{{${terminator}v${terminator}}}`, { payload: { v: 'HIT' } })).toBe(`{{${terminator}v${terminator}}}`);
      expect(resolve(`{{a}} {{${terminator}v${terminator}}}`, { payload: { a: 'A', v: 'HIT' } })).toBe(`A {{${terminator}v${terminator}}}`);
      expect(resolve(`{{v; a:${terminator}b; default:D}}`, { payload: { v: 'HIT' } })).toBe(`{{v; a:${terminator}b; default:D}}`);
      expect(resolve(`{{a}} {{v; a:${terminator}b; default:D}}`, { payload: { a: 'A', v: 'HIT' } })).toBe(`A {{v; a:${terminator}b; default:D}}`);
      expect(resolve(`{{v\\${terminator}x}}`, { payload: { [`v${terminator}x`]: 'HIT' } })).toBe(`{{v${terminator}x}}`);
    }
  });
  it('the implementation reads `line-term` from the set spelled out above', () => {
    expect([...LINE_TERM].map(codePoint).sort()).toEqual(LINE_TERMINATORS.map(codePoint).sort());
  });
  it('escaped whitespace is text, not padding', () => {
    const { resolve } = defaultParser;

    expect(resolve('{{v; 1:ONE\\ }}', { payload: { v: 1 } })).toBe('ONE ');
    expect(resolve('{{v; 1:\\ ONE}}', { payload: { v: 1 } })).toBe(' ONE');
    expect(resolve('{{v\\ x; 1:ONE}}', { payload: { 'v x': 1 } })).toBe('ONE');
    expect(resolve('{{v; \\ :X; default:D}}', { payload: { v: ' ' } })).toBe('X');
    expect(resolve('{{v; \\ :X; default:D}}', { payload: { v: 'x' } })).toBe('D');
  });
  it('whitespace an escape sequence does not claim is still padding', () => {
    const { resolve } = defaultParser;

    // An escape sequence claims the one character behind the backslash. Blanks
    // past it are padding, and a trim that let the sequence claim them too
    // would carry them into a rendered message and into the key a placeholder
    // reads by.
    expect(resolve('{{v; 1:ONE\\: }}', { payload: { v: 1 } })).toBe('ONE:');
    expect(resolve('{{v; 1:ONE\\  }}', { payload: { v: 1 } })).toBe('ONE ');
    expect(resolve('{{v; default:D\\: }}', { payload: {} })).toBe('D:');
    expect(resolve('{{v\\: ; default:D}}', { payload: { 'v:': 'HIT' } })).toBe('HIT');
  });
  it('the whitespace class is the twenty-five code points section 6 enumerates', () => {
    const members = [
      0x000a, 0x000d, 0x2028, 0x2029, 0x0009, 0x000b, 0x000c, 0x0020, 0x00a0, 0x1680,
      0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a,
      0x202f, 0x205f, 0x3000, 0xfeff,
    ];
    const misread: number[] = [];

    for (let unit = 0; unit <= 0xffff; unit += 1) {
      const text = String.fromCharCode(unit);

      if (isBlank(text) !== members.includes(unit) || isBlankAt(text, 0) !== members.includes(unit)) misread.push(unit);
    }

    expect(misread).toEqual([]);
    expect([isBlank(''), isBlank(' \u3000\t'), isBlank(' \u0085'), isBlank('\u{1F600}')]).toEqual([true, true, false, false]);
  });
  it('only the whitespace class is trimmed around a key', () => {
    const { resolve } = defaultParser;

    for (const space of PLACEHOLDER_WHITESPACE) {
      expect(resolve(`{{${space}v${space}}}`, { payload: { [`${space}v${space}`]: 'PADDED', v: 'HIT' } })).toBe('HIT');
    }

    for (const character of NOT_WHITESPACE) {
      expect(resolve(`{{${character}v${character}}}`, { payload: { [`${character}v${character}`]: 'PADDED', v: 'HIT' } })).toBe('PADDED');
    }
  });
  it('only the whitespace class is trimmed around a modifier name', () => {
    const { resolve } = defaultParser;

    for (const space of PLACEHOLDER_WHITESPACE) {
      expect(resolve(`{{v:${space}test${space}; default:D}}`, { payload: { v: 'HIT' } })).toBe('HIT');
    }

    for (const character of NOT_WHITESPACE) {
      expect(resolve(`{{v:${character}test${character}; default:D}}`, { payload: { v: 'HIT' } })).toBe('D');
    }
  });
  it('only the whitespace class is trimmed around an option key', () => {
    const { resolve } = defaultParser;

    for (const space of PLACEHOLDER_WHITESPACE) {
      expect(resolve(`{{v;${space}1${space}:ONE; default:D}}`, { payload: { v: 1 } })).toBe('ONE');
    }

    for (const character of NOT_WHITESPACE) {
      expect(resolve(`{{v;${character}1${character}:ONE; default:D}}`, { payload: { v: 1 } })).toBe('D');
    }
  });
  it('only the whitespace class is trimmed around an option value and an inline default', () => {
    const { resolve } = defaultParser;

    for (const space of PLACEHOLDER_WHITESPACE) {
      expect(resolve(`{{v; 1:${space}ONE${space}}}`, { payload: { v: 1 } })).toBe('ONE');
      expect(resolve(`{{v; default:${space}D${space}}}`, { payload: {} })).toBe('D');
    }

    for (const character of NOT_WHITESPACE) {
      expect(resolve(`{{v; 1:${character}ONE${character}}}`, { payload: { v: 1 } })).toBe(`${character}ONE${character}`);
      expect(resolve(`{{v; default:${character}D${character}}}`, { payload: {} })).toBe(`${character}D${character}`);
    }
  });
  it('escaped whitespace is text at every code point the class enumerates', () => {
    const { resolve } = defaultParser;

    for (const space of PLACEHOLDER_WHITESPACE) {
      expect(resolve(`{{v; 1:ONE\\${space}}}`, { payload: { v: 1 } })).toBe(`ONE${space}`);
      expect(resolve(`{{v; 1:\\${space}ONE}}`, { payload: { v: 1 } })).toBe(`${space}ONE`);
      expect(resolve(`{{v\\${space}x; 1:ONE; default:D}}`, { payload: { [`v${space}x`]: 1 } })).toBe('ONE');
      expect(resolve(`{{v; \\${space}:X; default:D}}`, { payload: { v: space } })).toBe('X');
    }

    for (const character of NOT_WHITESPACE) {
      expect(resolve(`{{v; 1:ONE\\${character}}}`, { payload: { v: 1 } })).toBe(`ONE\\${character}`);
      expect(resolve(`{{v; 1:\\${character}ONE}}`, { payload: { v: 1 } })).toBe(`\\${character}ONE`);
      expect(resolve(`{{v\\${character}x; 1:ONE; default:D}}`, { payload: { [`v${character}x`]: 1 } })).toBe('D');
      expect(resolve(`{{v; \\${character}:X; default:D}}`, { payload: { v: character } })).toBe('D');
    }
  });
  it('a backslash escapes the whitespace class and nothing outside it', () => {
    const { resolve } = defaultParser;

    for (const space of WHITESPACE) {
      expect(resolve(`a\\${space}b`)).toBe(`a${space}b`);
    }

    for (const character of NOT_WHITESPACE) {
      expect(resolve(`a\\${character}b`)).toBe(`a\\${character}b`);
    }
  });
  it('a valueless option is trimmed by the whitespace class', () => {
    const { resolve } = defaultParser;

    for (const space of PLACEHOLDER_WHITESPACE) {
      expect(resolve(`{{v:ne;${space}z${space}; default:D}}`, { payload: { v: 'a' } })).toBe('z');
      expect(resolve(`{{v;${space}; default:D}}`, { payload: { v: 1 } })).toBe('1');
    }

    for (const character of NOT_WHITESPACE) {
      expect(resolve(`{{v:ne;${character}z${character}; default:D}}`, { payload: { v: 'a' } })).toBe(`${character}z${character}`);
      expect(resolve(`{{v;${character}; default:D}}`, { payload: { v: 1 } })).toBe('D');
    }
  });
  it('a placeholder part made only of whitespace trims away to nothing', () => {
    const { resolve } = defaultParser;

    for (const space of PLACEHOLDER_WHITESPACE) {
      expect(resolve(`{{v; 1:${space}; default:D}}`, { payload: { v: 1 } })).toBe('');
      expect(resolve(`{{v:${space}}}`, { payload: { v: 'HIT' } })).toBe('HIT');
    }

    for (const character of NOT_WHITESPACE) {
      expect(resolve(`{{v; 1:${character}; default:D}}`, { payload: { v: 1 } })).toBe(character);
      expect(resolve(`{{v:${character}}}`, { payload: { v: 'HIT' } })).toBe('');
    }
  });
  it('a run of whitespace trims like a single member', () => {
    const { resolve } = defaultParser;
    const run = PLACEHOLDER_WHITESPACE.join('');

    expect(resolve(`{{${run}v${run}}}`, { payload: { v: 'HIT' } })).toBe('HIT');
    expect(resolve(`{{v; 1:${run}ONE${run}}}`, { payload: { v: 1 } })).toBe('ONE');
    expect(resolve('{{v:number; default:FALLBACK}}', { payload: { v: WHITESPACE.join('') }, locale: defaultLocale })).toBe('FALLBACK');
  });
  it('the whitespace class is exactly what it enumerates, and nothing else in the plane', () => {
    const { resolve } = defaultParser;
    // Spelled out, not filtered from `WHITESPACE`: that constant would absorb
    // whatever `line-term` gave up, and the expectation would never move.
    const besideLineTerm = [
      '\u0009', '\u000b', '\u000c', '\u0020', '\u00a0', '\u1680', '\u2000', '\u2001',
      '\u2002', '\u2003', '\u2004', '\u2005', '\u2006', '\u2007', '\u2008', '\u2009',
      '\u200a', '\u202f', '\u205f', '\u3000', '\ufeff',
    ];
    const reserved = [':', ';', '{', '}', '\\'];
    const expected = [...LINE_TERMINATORS, ...besideLineTerm].map(codePoint).sort();
    const measured: string[] = [];

    for (let code = 0x0000; code <= 0xffff; code += 1) {
      const character = String.fromCharCode(code);

      if (reserved.includes(character)) continue;

      const text = `{{${character}v${character}}}`;
      const output = resolve(text, { payload: { v: 'HIT' } });

      if (output === text || output === 'HIT') measured.push(codePoint(character));
    }

    expect(measured).toEqual(expected);
  });
  it('an escaped backslash does not escape what follows it', () => {
    const { resolve } = defaultParser;

    expect(resolve('{{v; a\\\\:b:X}}', { payload: { v: 'a\\' } })).toBe('b:X');
    expect(resolve('{{v; a\\\\:b:X}}', { payload: { v: 'a\\:b' } })).toBe('');
    expect(resolve('{{v; a\\\\:b:X; default:D}}', { payload: { v: 'z' } })).toBe('D');
  });
  it('an inline default keeps every colon after the first', () => {
    const { resolve } = defaultParser;

    expect(resolve('{{v; default::x}}')).toBe(':x');
    expect(resolve('{{v; default:10:30}}')).toBe('10:30');
    expect(resolve('{{v; default:https://example.com/a:b}}')).toBe('https://example.com/a:b');
  });
  it('a backslash at the end of the text denotes itself', () => {
    const { resolve } = defaultParser;

    // It has no character to cancel, so both a message and a value ending in
    // one keep it.
    expect(resolve('abc\\')).toBe('abc\\');
    expect(resolve('{{v}}', { payload: { v: 'abc\\' } })).toBe('abc\\');
    expect(resolve('{{v; default:D}}\\', { payload: {} })).toBe('D\\');
  });
  it('where two options share a key, the first wins', () => {
    const { resolve } = defaultParser;

    // A comparison selects the first option its key matches, in source order,
    // so a later option under the same key is never the one selected — the
    // equality leg of `lte` and `gte` included, and `ne`, which selects the
    // first key that differs.
    expect(resolve('{{v:eq; a:first; a:second}}', { payload: { v: 'a' } })).toBe('first');
    expect(resolve('{{v:eq; a:first; A:second}}', { payload: { v: 'A' } })).toBe('first');
    expect(resolve('{{v:lte; 2:first; 2:second}}', { payload: { v: 2 } })).toBe('first');
    expect(resolve('{{v:gte; 2:first; 2:second}}', { payload: { v: 2 } })).toBe('first');
    expect(resolve('{{v:ne; a:first; b:second; b:third}}', { payload: { v: 'a' } })).toBe('second');
  });
  it('the first segment named `default` is the inline default', () => {
    const { resolve } = defaultParser;

    expect(resolve('{{v; default:FIRST; default:SECOND}}')).toBe('FIRST');
    expect(resolve('{{v; default:; default:SECOND}}')).toBe('');
    // `default` alone — no colon — declares the key itself, the text
    // `default`, the way any valueless option stands for its own spelling.
    expect(resolve('{{v; default}}')).toBe('default');
    expect(resolve('{{v; default; default:SECOND}}')).toBe('default');
  });
  it('`default` is reserved in lowercase only', () => {
    const { resolve } = defaultParser;

    expect(resolve('{{v; DEFAULT:UPPER; default:LOWER}}')).toBe('LOWER');
    expect(resolve('{{v; Default:X}}')).toBe('');
    expect(resolve('{{v; DEFAULT:X}}', { payload: { v: 'DEFAULT' } })).toBe('X');
  });
  it('a payload value is never unescaped', () => {
    const { resolve } = defaultParser;

    // Escape sequences are removed from the message's own text and from the
    // names it writes, and from nothing else (section 7), so a value reaches
    // the output spelled as the payload spelled it.
    expect(resolve('{{v}}', { payload: { v: 'a\\\\b' } })).toBe('a\\\\b');
    expect(resolve('{{v}}', { payload: { v: 'a\\ b' } })).toBe('a\\ b');
    expect(resolve('{{v}}', { payload: { v: '\\\\server\\share' } })).toBe('\\\\server\\share');
    expect(resolve('{{v}}', { payload: { v: 'C:\\Users\\name' } })).toBe('C:\\Users\\name');
    // Which is what lets a serialization reach the output parsable as the
    // format it was made in.
    expect(resolve('{{v}}', { payload: { v: { a: 'x\\y' } } })).toBe('{"a":"x\\\\y"}');
  });
  it('keys starting with an escaped semicolon work', () => {
    const resolve = resolverFor<{ ';value'?: any }>(defaultLocale);

    expect(resolve('common.placeholder_escaped_leading', { ';value': 'TEST_VALUE' })).toBe('VALUES: TEST_VALUE, DEFAULT VALUE');
    expect(resolve('common.placeholder_escaped_leading', { ';value': 1 })).toBe('VALUES: 1, VALUE1');
    expect(resolve('common.placeholder_escaped_leading')).toBe('VALUES: , DEFAULT VALUE');
  });
  it('unparsable placeholders do not resolve a payload key', () => {
    const resolve = resolverFor<{ [key: string]: any }>(defaultLocale);

    expect(resolve('common.placeholder_unparsable', { null: 'LEAKED_VALUE' })).toBe('VALUES: , , ');
    expect(resolve('common.placeholder_unparsable', { undefined: 'LEAKED_VALUE' })).toBe('VALUES: , , ');
    expect(resolve('common.placeholder_unparsable', { '': 'LEAKED_VALUE' })).toBe('VALUES: , , ');
    expect(resolve('common.placeholder_unparsable', { null: 'LEAKED_VALUE', default: 'DEFAULT VALUE' })).toBe('VALUES: DEFAULT VALUE, DEFAULT VALUE, DEFAULT VALUE');
  });
  it('inherited payload members are not resolved', () => {
    const resolve = resolverFor<{ [key: string]: any }>(defaultLocale);

    expect(resolve('common.placeholder_inherited')).toBe('VALUES: , , , INLINE DEFAULT');
    expect(resolve('common.placeholder_inherited', { default: 'DEFAULT VALUE' })).toBe('VALUES: DEFAULT VALUE, DEFAULT VALUE, DEFAULT VALUE, DEFAULT VALUE');
    expect(resolve('common.placeholder_inherited', { constructor: 'OWN VALUE' })).toBe('VALUES: OWN VALUE, , , INLINE DEFAULT');

    const inherited = Object.create({ default: 'INHERITED DEFAULT' });

    expect(resolve('common.placeholder', inherited)).toBe('VALUES: , , , ');
    expect(resolve('common.undefined', inherited)).toBe('');
  });
  it('a value naming its own placeholder is text, so nothing loops', () => {
    const resolve = resolverFor<{ value?: any, first?: string, second?: string }>(defaultLocale);

    expect(resolve('common.placeholder', { value: '{{value}}' })).toBe('VALUES: {{value}}, {{value}}, {{value}}, {{value}}');
    expect(resolve('common.placeholder', { value: '{{first}}', first: '{{second}}', second: 'TEST_VALUE' })).toBe('VALUES: {{first}}, {{first}}, {{first}}, {{first}}');
  });
  it('nesting past the limit takes the fallback chain and reports the placeholder refused', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });

    // The limit bounds resolution and not derivation, so the message parses
    // either way and what differs is what the innermost placeholder resolves
    // to.
    expect(resolve(nest(8), { payload: { v: 'a' }, id: 'common.nested' })).toBe('settled');
    expect(reports).toHaveLength(0);

    expect(resolve(nest(9), { payload: { v: 'a' }, id: 'common.nested' })).toBe('fallback');
    expect(reports).toEqual([{
      code: 'nesting-limit',
      origin: 'message',
      message: 'A placeholder was nested deeper than 8 levels, so it took its fallback chain.',
      id: 'common.nested',
      limit: 8,
      text: '{{v; a:settled; default:fallback;}}',
    }]);
  });
  // No timeout: the test asserts counts, not how long 20 000 levels take.
  it('a refused placeholder takes its inline default however deeply the defaults nest', () => {
    // Every level names a key the payload lacks, so each takes its chain down
    // to the next, and each level past the limit is refused and reported once.
    const defaults = (levels: number) => `${'{{a; default:'.repeat(levels)}x${'}}'.repeat(levels)}`;
    const resolved = (message: string, onReport?: () => void) => {
      const codes: string[] = [];
      const { resolve } = createParser({ onReport: ({ code }) => { codes.push(code); onReport?.(); } });

      return { output: resolve(message, { payload: {} }), refused: codes.filter((code) => code === 'nesting-limit').length, codes: codes.length };
    };

    for (const levels of [1350, 1400, 5000, 20000]) expect(resolved(defaults(levels))).toEqual({ output: 'x', refused: levels - 8, codes: levels - 8 });

    // A handler that raises loses nothing but its own report.
    expect(resolved(defaults(20000), () => { throw new Error('LOGGER FAILURE'); })).toEqual({ output: 'x', refused: 19992, codes: 19992 });

    // An option value is one level deeper than the placeholder holding it, so
    // a chain written there is refused one level sooner.
    const { resolve } = createParser({ onReport: () => {} });
    const reports: Report[] = [];
    const reporting = createParser({ onReport: (report) => { reports.push(report); } });

    expect(reporting.resolve(`{{n:eq; 1:${defaults(20000)}; default:D}}`, { payload: { n: 1 } })).toBe('x');
    expect(reports).toHaveLength(19993);

    // A resolution begun while another reports walks its own message on its
    // own: neither the depth of the other nor its budgets reach it.
    const inner: string[] = [];
    const reentrant = createParser({
      onReport: () => {
        if (!inner.length) inner.push(resolve(defaults(20000), { payload: {} }));
      },
    });

    expect(reentrant.resolve(defaults(20000), { payload: {} })).toBe('x');
    expect(inner).toEqual(['x']);
  }, 0);
  it('a span handed back past the limit renders as the same text within it does', () => {
    // Each level names a key the payload lacks, so it renders its inline
    // default, and from the ninth level on that default is handed back.
    const chain = (levels: number, inner: string) => `${'{{a; default:'.repeat(levels)}${inner}${'}}'.repeat(levels)}`;
    const { resolve } = createParser({ onReport: () => {} });

    expect(resolve(chain(10, 'x\\{\\\\'), { payload: {} })).toBe('x{\\');
    expect(resolve(chain(10, '\\{{{a; default:y}}'), { payload: {} })).toBe('{y');
    expect(resolve(chain(9, '[{{w}}]'), { payload: { w: { value: undefined, default: 'W' } } })).toBe('[W]');
    expect(resolve(chain(8, '[{{w; default:INLINE}}]'), { payload: { w: { value: undefined, default: '' } } })).toBe('[]');
    expect(resolve(chain(8, '[{{b}}]'), { payload: {} })).toBe('[]');
    expect(resolve(chain(10, '[{{b}}]'), { payload: {} })).toBe('[]');
    // What a placeholder past the limit takes reaches the output through the
    // placeholder around it, and is charged there alone.
    expect(resolve(chain(9, '{{w}}'), { payload: { w: { value: undefined, default: 'W'.repeat(60000) } } })).toBe('W'.repeat(60000));
    expect(resolve(`${'{{a; default:L'.repeat(10)}x${'R}}'.repeat(10)}`, { payload: {} })).toBe('LLLLLLLLLLxRRRRRRRRRR');
  });
  it('copies what a chain of inline defaults renders in time linear in its depth', () => {
    // Each level writes text of its own, so a level joining everything nested
    // in it would copy the levels below it once per level.
    const joined = (levels: number) => {
      const { resolve } = createParser({ onReport: () => {} });
      const message = `${'{{a; default:y'.repeat(levels)}x${'}}'.repeat(levels)}`;
      const descriptor = Object.getOwnPropertyDescriptor(Array.prototype, 'join')!;
      const join = descriptor.value as (this: unknown[], separator?: string) => string;
      let characters = 0;

      Object.defineProperty(Array.prototype, 'join', {
        ...descriptor,
        value(this: unknown[], separator?: string) {
          const text = join.call(this, separator);

          characters += text.length;

          return text;
        },
      });

      try {
        resolve(message, { payload: {} });
      } finally {
        Object.defineProperty(Array.prototype, 'join', descriptor);
      }

      return characters;
    };

    expect(joined(2000)).toBeGreaterThan(0);
    expect(joined(4000)).toBeLessThanOrEqual(2.5 * joined(2000));
  });
  it('the walk past the nesting limit reads and reports in the order the levels are written', () => {
    // Five kinds of level in turn: a key the payload lacks, a wrapper holding
    // nothing, a value with an unknown modifier, a selection that selects
    // nothing, and a value converted by its own `toString`. Each takes its
    // chain down to the next, so the walk reaches every level.
    const LEVELS = ['{{b; default:', '{{c; default:', '{{d:nope; default:', '{{e:eq; z:{{b}}; default:', '{{f:nope; default:'];
    const nested = (levels: number) => `${Array.from({ length: levels }, (_, index) => LEVELS[index % LEVELS.length]).join('')}x${'}}'.repeat(levels)}`;
    const traced = (name: string, target: object, events: string[]) => new Proxy(target, Object.fromEntries((['get', 'has', 'getOwnPropertyDescriptor', 'ownKeys', 'getPrototypeOf'] as const).map((trap) => [trap, (...args: unknown[]) => {
      events.push(`${name} ${trap}${typeof args[1] === 'string' ? ` ${args[1]}` : ''}`);

      return (Reflect[trap] as (...args: unknown[]) => unknown)(...args);
    }])));
    const walked = (levels: number) => {
      const events: string[] = [];
      const { resolve } = createParser({
        onReport: ({ code, text }) => { events.push(`report ${code} ${text}`); },
        onSuspectValue: ({ found, placeholder }) => { events.push(`suspect ${found.join()} ${placeholder}`); },
      });
      const payload = traced('payload', {
        c: traced('wrapper', { value: undefined, default: undefined }, events),
        d: '{{\\',
        e: 'q',
        f: new (class { toString() { events.push('f toString'); return 'F{{'; } })(),
      }, events);

      return { output: resolve(nested(levels), { payload }), events };
    };
    // What each level does, in the order the recursive walk did it: its
    // reads, its report, then its chain, whose last link is the next level.
    // A value is converted and a wrapper recognized once per resolution.
    const expected = (levels: number) => {
      const message = nested(levels);
      const events: string[] = [];
      let open = 0;

      for (let index = 0; index < levels; index += 1) {
        const kind = index % LEVELS.length;
        const spelling = message.slice(open, message.length - 2 * index);
        const text = spelling.length > 120 ? `${spelling.slice(0, 120)}...` : spelling;
        const refused = index >= 8 ? [`report nesting-limit ${text}`] : [];
        const failed = [`report ${index >= 8 ? 'nesting-limit' : 'unknown-modifier'} ${text}`];

        events.push(...[
          ['payload getOwnPropertyDescriptor b', ...refused],
          ['payload getOwnPropertyDescriptor c', 'payload get c', 'wrapper getPrototypeOf', ...(index === 1 ? ['wrapper ownKeys', 'wrapper getOwnPropertyDescriptor value', 'wrapper getOwnPropertyDescriptor default'] : []), 'wrapper getOwnPropertyDescriptor value', 'wrapper get value', ...refused, 'wrapper getOwnPropertyDescriptor default', 'wrapper get default'],
          ['payload getOwnPropertyDescriptor d', 'payload get d', `suspect placeholder,escape ${text}`, ...failed],
          ['payload getOwnPropertyDescriptor e', 'payload get e', ...refused],
          ['payload getOwnPropertyDescriptor f', 'payload get f', ...(index === 4 ? ['f toString'] : []), `suspect placeholder ${text}`, ...failed],
        ][kind], 'payload getOwnPropertyDescriptor default');
        open += LEVELS[kind].length;
      }

      return events;
    };

    for (const levels of [50, 5000]) expect(walked(levels)).toEqual({ output: 'x', events: expected(levels) });

    // The read budget is tested where the walk meets a placeholder, so the one
    // that spends it past the limit still takes its chain, and the next
    // resolves to the empty string and descends no further.
    const codes: string[] = [];
    const { resolve } = createParser({ onReport: ({ code }) => { codes.push(code); } });

    expect(resolve(`${'{{d:nope; default:'.repeat(20000)}x${'}}'.repeat(20000)}`, { payload: { d: 'x'.repeat(10000) } })).toBe('');
    expect(codes).toEqual([...Array(8).fill('unknown-modifier'), ...Array(3).fill('nesting-limit'), 'read-limit']);
  });
  it('a value whose serialization outgrows a resolvable output is read as missing', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });

    // Twenty-five objects, each of twenty-four levels naming the same child
    // twice. Nothing here is circular, so serialization has nothing to refuse —
    // it just walks sixteen million leaves to describe twenty-five objects.
    let shared: unknown = { leaf: 1 };

    for (let level = 0; level < 24; level += 1) shared = { a: shared, b: shared };

    expect(resolve('{{v; default:INLINE}}', { payload: { v: shared } })).toBe('INLINE');
    expect(resolve(shared as string, { payload: {}, id: 'common.shared' })).toBe('');

    expect(reports.map(({ code }) => code)).toEqual(['unserializable-value']);

    // The budget bounds the walk, not the value: a value that describes itself
    // in one pass is serialized however deep or wide it is.
    let chain: unknown = { leaf: 1 };

    for (let level = 0; level < 24; level += 1) chain = { a: chain };

    expect(resolve('{{v}}', { payload: { v: chain } })).toBe(`${'{"a":'.repeat(24)}{"leaf":1}${'}'.repeat(24)}`);
    expect(resolve('{{v}}', { payload: { v: Array.from({ length: 1000 }, (_, index) => index) } })).toBe(JSON.stringify(Array.from({ length: 1000 }, (_, index) => index)));

    expect(reports).toHaveLength(1);
  });
  it('the conversion budget is a node count a walk may reach, not one it may not', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });

    // The value itself is the first node the walk visits, so a bag of one key
    // fewer than the bound is walked exactly to it. Every entry is `undefined`,
    // which JSON omits, so what the walk costs is not what the text costs and
    // the output bound never sees either bag. The bound is spelled out here
    // rather than read from the source: a count derived from the constant it is
    // meant to pin would move along with it.
    const budget = 100000;
    const bag = (keys: number) => Object.fromEntries(Array.from({ length: keys }, (_, index) => [`k${index}`, undefined]));

    expect(resolve('{{v; default:INLINE}}', { payload: { v: bag(budget - 1) } })).toBe('{}');
    expect(resolve('{{v; default:INLINE}}', { payload: { v: bag(budget) } })).toBe('INLINE');

    expect(reports.map(({ code }) => code)).toEqual(['unserializable-value']);
  });
  it('a value converts once, however many reads a resolution makes of it', () => {
    const { resolve } = defaultParser;

    let conversions = 0;
    // An enumerable getter is read once per walk, so the count is the number of
    // conversions the resolution made of the object carrying it.
    const counted = (json: string) => ({ get read() { conversions += 1; return json; } });

    expect(resolve('{{v}}'.repeat(50), { payload: { v: counted('A') } })).toBe('{"read":"A"}'.repeat(50));
    expect(conversions).toBe(1);

    // A value whose own text carries the placeholder that read it is read again
    // on every pass and twice as often on each, so the ten passes reach this one
    // 1023 times.
    conversions = 0;

    resolve('{{v}}', { payload: { v: counted('{{v}}{{v}}') } });

    expect(conversions).toBe(1);

    // Identity is what a conversion answers for. Two values that describe
    // themselves alike are still two values.
    conversions = 0;

    resolve('{{v}}{{w}}', { payload: { v: counted('A'), w: counted('A') } });

    expect(conversions).toBe(2);

    // The ordinary string conversion is a conversion too. A value the host
    // describes through its own `toString` answers every later read with the
    // text the first one produced, so host code a value carries runs once for
    // the resolution rather than once for each placeholder naming it.
    let coercions = 0;

    class Coerced {
      toString() { coercions += 1; return 'T'; }
    }

    expect(resolve('{{v}}'.repeat(50), { payload: { v: new Coerced() } })).toBe('T'.repeat(50));
    expect(coercions).toBe(1);

    // The answer that no conversion describes it is recorded alike: a
    // `toString` that raises is not asked a second time, so one value cannot be
    // absent at one placeholder and present at the next.
    coercions = 0;

    class Raising {
      toString(): string { coercions += 1; throw new Error('undescribable'); }
    }

    expect(resolve('{{v}}|{{v}}', { payload: { v: new Raising(), default: 'D' } })).toBe('D|D');
    expect(coercions).toBe(1);

    // A function carries host code the same way an object does, so it is
    // recorded the same way: it is a value the format converts, not a
    // primitive whose conversion nobody can observe.
    coercions = 0;

    const carrier = () => 'UNCALLED';

    carrier.toString = () => { coercions += 1; return 'FN'; };

    expect(resolve('{{v}}{{v}}{{v}}', { payload: { v: carrier } })).toBe('FNFNFN');
    expect(coercions).toBe(1);
  });
  it('an entry is asked once for the resolution whether it configures its value', () => {
    const { resolve } = defaultParser;

    // A wrapper is recognized by the names an entry owns, and enumerating a
    // plain object reads nothing a getter could count, so a proxy's own trap is
    // the count of how often the entry was enumerated.
    let enumerations = 0;
    const counted = (target: object, onEnumerate: () => void = () => {}) => new Proxy(target, { ownKeys(entry) { enumerations += 1; onEnumerate(); return Reflect.ownKeys(entry); } });

    // A value is enumerated once to ask and once to describe it: two for the
    // resolution, not two for each placeholder naming it.
    expect(resolve('{{v}}{{v}}{{v}}', { payload: { v: counted({ a: 1 }) } })).toBe('{"a":1}'.repeat(3));
    expect(enumerations).toBe(2);

    // A wrapper is enumerated to ask alone; what it carries is read by name.
    enumerations = 0;

    expect(resolve('{{v}}{{v}}{{v}}', { payload: { v: counted({ value: 'V' }) } })).toBe('VVV');
    expect(enumerations).toBe(1);

    // Nor is it asked again where a placeholder written inside another names
    // it: the answer is the resolution's, not the level's.
    enumerations = 0;

    expect(resolve('{{n:eq; 1:{{v}}; default:D}} {{v}}', { payload: { n: 1, v: counted({ value: 'V' }) } })).toBe('V V');
    expect(enumerations).toBe(1);

    // The answer that the entry refused the question is recorded like the
    // answer that no conversion describes it, and the entry is not asked again
    // to be described; the report is not recorded, because each placeholder
    // that reads a refusing entry is a defect of its own.
    const reports: Report[] = [];
    const { resolve: reporting } = createParser({ onReport: (entry) => reports.push(entry) });

    enumerations = 0;

    expect(reporting('{{v; default:D}}|{{v; default:D}}', { payload: { v: counted({}, () => { throw new Error('OWN KEYS FAILURE'); }) } })).toBe('D|D');
    expect(enumerations).toBe(1);
    expect(reports.map(({ code, text }) => `${code}/${text}`)).toEqual(Array(2).fill('unserializable-value/{{v; default:D}}'));
  });
  it('a bigint converts once for the resolution, like every value carrying host code', () => {
    const { resolve } = defaultParser;
    const value = 10n ** 40n;
    const recorded: any[] = [];
    const Native = globalThis.Map;

    // Every other conversion this suite counts runs host code the payload can
    // count for itself. A bigint's runs none — `String` reads it through the
    // engine and not through `BigInt.prototype` — so what the resolution
    // recorded is the only account there is of how often it converted one.
    class Recording extends Native<any, any> {
      set(key: any, entry: any) {
        recorded.push(key);

        return super.set(key, entry);
      }
    }

    globalThis.Map = Recording;

    try {
      expect(resolve('{{v}}|{{v}}|{{v}}', { payload: { v: value } })).toBe(`${value}|${value}|${value}`);
    } finally {
      globalThis.Map = Native;
    }

    expect(recorded.filter((key) => typeof key === 'bigint')).toEqual([value]);
  });
  it('a conversion is recorded for the call that made it, not for the parser', () => {
    const { resolve } = defaultParser;

    let coercions = 0;

    class Counted {
      toString() { coercions += 1; return `T${coercions}`; }
    }

    const value = new Counted();

    // One call is the scope. Inside it the first read answers every later one;
    // the next call converts afresh, however many calls the parser has served.
    expect(resolve('{{v}}{{v}}', { payload: { v: value } })).toBe('T1T1');
    expect(resolve('{{v}}{{v}}', { payload: { v: value } })).toBe('T2T2');
    expect(coercions).toBe(2);

    // So a payload the host mutates between two calls is answered with what it
    // says now, not with the text an earlier call came out with.
    const mutated = { a: 1 };

    expect(resolve('{{v}}', { payload: { v: mutated } })).toBe('{"a":1}');

    mutated.a = 2;

    expect(resolve('{{v}}', { payload: { v: mutated } })).toBe('{"a":2}');
  });
  it('a resolution begun inside another is its own scope', () => {
    const reports: Report[] = [];
    const inner: string[] = [];

    let coercions = 0;

    class Counted {
      toString() { coercions += 1; return 'C'; }
    }

    const counted = new Counted();
    const big = 'x'.repeat(60000);
    const huge = 'x'.repeat(100001);
    // A modifier resolving a message of its own is the plainest way a host
    // begins a resolution inside one; an `onReport` handler writing its
    // diagnostic into a translated string, a payload accessor and a value's
    // own `toString` all reach it too. What it is handed is a value, which
    // this walk never reads as syntax — the host does, by beginning a call
    // with it.
    const parser: Parser.T = createParser({
      onReport: (report) => { reports.push(report); },
      customModifiers: {
        'x-nest': ({ value }) => {
          inner.push(parser.resolve(value, { payload: { c: counted, big, huge }, id: 'inner' }));

          return `[${inner.length}]`;
        },
      },
    });

    // The call is the scope, and a call begun inside another is a call: each
    // converts the value they share once for itself and spends its own output
    // and read budgets, and neither reaches a bound the other owns.
    expect(parser.resolve('{{c}} {{m:x-nest}} {{c}}', { payload: { c: counted, m: '{{c}}{{c}}' }, id: 'outer' })).toBe('C [1] C');
    expect(coercions).toBe(2);

    // The inner call stops at the output bound while the outer goes on
    // building the text it was building, and spends its read budget whole
    // while the outer has almost all of its own left.
    expect(parser.resolve('{{m:x-nest}}{{big}}', { payload: { m: '{{big}}{{big}}', big }, id: 'outer' })).toBe(`[2]${big}`);
    expect(parser.resolve('{{m:x-nest}}{{c}}', { payload: { m: '{{huge:eq; no:X; default:ok}}{{c}}', c: counted }, id: 'outer' })).toBe('[3]C');

    expect(inner).toEqual(['CC', big, 'ok']);

    // And a report names the message the call that made it was resolving, not
    // the one further out.
    expect(reports.map(({ code, id }) => `${id}/${code}`)).toEqual(['inner/output-limit', 'inner/read-limit']);
  });
  it('a resolution that never stops beginning another still fails soft', () => {
    // Nothing bounds a resolution a host's own callback begins, so what ends
    // one that never stops beginning another is the host's own stack. Running
    // out of it is contained where every other failure is: the placeholder
    // takes the fallback chain and `resolve` still answers with text. Each
    // entry point gets a parser of its own — two of them feeding each other is
    // the host's own loop, not a bound resolution can hold.
    const modifier: Parser.T = createParser({ customModifiers: { 'x-loop': ({ value }) => modifier.resolve('{{v:x-loop}}', { payload: { v: value } }) } });
    const reporter: Parser.T = createParser({ onReport: () => { reporter.resolve('{{v:nope}}', { payload: { v: 'V' } }); } });
    const reader: Parser.T = createParser({});
    const coercer: Parser.T = createParser({});
    const payload = { get v(): string { return reader.resolve('{{v}}', { payload }); } };

    class Coerced {
      toString(): string { return coercer.resolve('{{v}}', { payload: { v: new Coerced() } }); }
    }

    expect(modifier.resolve('{{v:x-loop}}!', { payload: { v: 'V' } })).toBe('!');
    expect(reporter.resolve('{{v:nope}}!', { payload: { v: 'V' } })).toBe('!');
    expect(reader.resolve('{{v}}!', { payload })).toBe('!');
    expect(coercer.resolve('{{v}}!', { payload: { v: new Coerced() } })).toBe('!');
  });
  it('converting a value once leaves what a message resolves to unchanged', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ customModifiers: { test: ({ value }) => value }, onReport: (report) => { reports.push(report); } });

    const shared = { a: [1, 2] };

    expect(resolve('{{v}} {{w}} {{v:test}}', { payload: { v: shared, w: shared } })).toBe('{"a":[1,2]} {"a":[1,2]} {"a":[1,2]}');
    expect(resolve('{{v}}', { payload: { v: shared, default: shared } })).toBe('{"a":[1,2]}');
    expect(reports).toHaveLength(0);

    // A value that cannot become text is a defect wherever it is read, so the
    // recorded answer spares the walk and not the report.
    expect(resolve('{{v}} {{v}}', { payload: { v: circular } })).toBe(' ');
    expect(reports.map(({ code }) => code)).toEqual(Array(2).fill('unserializable-value'));
  });
  it('a reported excerpt is cut at the bound, not at whatever reached it', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });

    // The bound is spelled out here rather than read from the source: a length
    // derived from the constant it is meant to pin would move along with it.
    const limit = 120;
    const carried = (text: string) => {
      reports.length = 0;
      resolve(text, refusing);

      return reports[0].text;
    };

    // However far past the bound what arrived reaches, the excerpt stops at
    // the bound: what a report costs a host is the bound and not the message.
    expect(carried('x'.repeat(limit))).toBe('x'.repeat(limit));
    expect(carried('x'.repeat(limit + 1))).toBe(`${'x'.repeat(limit)}...`);
    expect(carried('x'.repeat(1000))).toBe(`${'x'.repeat(limit)}...`);
  });
  it('the report bound is a length an excerpt may reach, not one it may not', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });

    // A placeholder naming a modifier nobody registered reports the placeholder
    // itself, which is the one excerpt whose length a message spells exactly.
    // The bound is spelled out here rather than read from the source.
    const limit = 120;
    const named = (name: string) => {
      reports.length = 0;
      resolve(`{{v:${name}}}`, { payload: { v: 1 }, locale: defaultLocale });

      return reports[0].text;
    };
    const name = 'x'.repeat(limit - '{{v:}}'.length);
    // One character longer, the cut takes the first 120 and stops inside the
    // closing pair, so what the marker is appended to ends at a single brace.
    const cut = `{{v:${'x'.repeat(limit - '{{v:}'.length)}}`;

    expect(named(name)).toBe(`{{v:${name}}}`);
    expect(named(`${name}x`)).toBe(`${cut}...`);
  });
  it('the cut stops short of a surrogate pair it would otherwise sever', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });

    const limit = 120;
    const named = (name: string) => {
      reports.length = 0;
      resolve(`{{v:${name}}}`, { payload: { v: 1 }, locale: defaultLocale });

      return reports[0].text;
    };
    // `{{v:` is four units, so a pair after this many fills has its high half
    // as the bound's last unit and its low half as the first past it. A cut
    // at the bound would keep the high half alone, and the escaping would
    // write the half it kept as `\ud83d`.
    const fill = 'x'.repeat(limit - '{{v:'.length - 1);

    expect(named(`${fill}\u{1F600}y`)).toBe(`{{v:${fill}...`);
    // One fill fewer and the whole pair is within the bound; one more and the
    // whole pair is past it. Neither moves the cut.
    expect(named(`${fill.slice(1)}\u{1F600}y`)).toBe(`{{v:${fill.slice(1)}\u{1F600}...`);
    expect(named(`${fill}x\u{1F600}y`)).toBe(`{{v:${fill}x...`);
  });
  it('the cut counts what reached the report, and the escaping happens after it', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });

    const limit = 120;
    // A placeholder naming a modifier nobody registered reports the placeholder
    // itself, so the excerpt is exactly what the message spelled.
    const named = (name: string) => {
      reports.length = 0;
      resolve(`{{v:${name}}}`, { payload: { v: 1 }, locale: defaultLocale });

      return reports[0].text;
    };

    expect(named('x'.repeat(200))).toBe(`{{v:${'x'.repeat(limit - 4)}...`);

    // Every backslash the cut carried leaves as two, so what arrives is longer
    // than the bound. Cutting the escaped form instead would hold the bound and
    // sever a sequence at it, which is the worse trade: the bound is there to
    // keep a report small, and the escaping is there to keep it safe.
    expect(named('\\'.repeat(200))).toBe(`{{v:${'\\\\'.repeat(limit - 4)}...`);
  });
  it('a report never carries a line terminator out of the message', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });

    for (const terminator of LINE_TERMINATORS) {
      expect(resolve(`A${terminator}[i18n]: FORGED${'x'.repeat(1000)}`, refusing)).toContain('[i18n]: FORGED');
    }

    expect(reports).toHaveLength(LINE_TERMINATORS.length);

    for (const report of reports) {
      expect(report.text.length).toBeLessThan(300);
      // The terminator leaves as an escape sequence, so a host writing the
      // excerpt into a log has no line the message opened for it.
      expect(report.text.slice(0, 2)).toBe('A\\');
      for (const terminator of LINE_TERMINATORS) expect(report.text).not.toContain(terminator);
      expect(report.message).not.toContain('FORGED');
    }
  });
  it('a report escapes every terminator its excerpt carries, not only the first', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });

    // `JSON.stringify` writes a short escape for two of the four terminators
    // and leaves U+2028 and U+2029 raw, so an excerpt carrying more than one of
    // those is what an escaping pass stopping at its first match lets through.
    const run = LINE_TERMINATORS.join('').repeat(10);

    // Short of the cut, so the excerpt carries every terminator the message did.
    expect(run.length).toBeLessThanOrEqual(120);
    expect(resolve(run, refusing)).toBe(run);
    expect(reports).toHaveLength(1);

    for (const terminator of LINE_TERMINATORS) expect(reports[0].text).not.toContain(terminator);

    // The two `JSON.stringify` leaves raw are the ones this pass rewrites, and
    // it rewrites each of them.
    expect(reports[0].text.split('\\n')).toHaveLength(11);
    expect(reports[0].text.split('\\r')).toHaveLength(11);
    expect(reports[0].text.split('\\u2028')).toHaveLength(11);
    expect(reports[0].text.split('\\u2029')).toHaveLength(11);
  });
  it('a result the output has no room for resolves to nothing and reports the placeholder', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });

    // The message's own text is the caller's and always reaches the output,
    // so the placeholder that overran is the one that resolves to nothing.
    expect(resolve('A{{v}}B', { payload: { v: 'x'.repeat(100001) }, id: 'common.id' })).toBe('AB');

    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      code: 'output-limit',
      origin: 'limit',
      message: 'A placeholder resolved to text this resolution has no room for, and would have carried the output past 100000 characters, so it resolved to the empty string.',
      limit: 100000,
      id: 'common.id',
      text: '{{v}}',
    });
  });
  it('escape removal still runs over the text around a placeholder a limit refused', () => {
    const { resolve } = defaultParser;

    // A placeholder a limit refuses ends the way one resolving to nothing
    // does, so the message's own text around it is unescaped once like any
    // other span.
    expect(resolve('a\\;b {{v}} c\\;d', { payload: { v: 'x'.repeat(100001) } })).toBe('a;b  c;d');
    expect(resolve(`a\\;b ${READS}{{w}} c\\;d`, { payload: { v: 'x'.repeat(100001), w: 'W' } })).toBe('a;b ok c;d');
  });
  it('the output budget is a length a result may reach, not one it may not', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });
    // The bound is spelled out here rather than read from the source: a length
    // derived from the constant it is meant to pin would move along with it.
    const limit = 100000;
    const at = (length: number) => {
      reports.length = 0;

      return resolve('{{v}}', { payload: { v: 'x'.repeat(length) }, id: 'common.id' });
    };

    // A result that lands exactly on the budget has not carried the output
    // past it, so it is carried; one character further is refused whole.
    expect(at(limit)).toHaveLength(limit);
    expect(reports).toHaveLength(0);

    expect(at(limit + 1)).toBe('');
    expect(reports.map(({ code }) => code)).toEqual(['output-limit']);

    // What a placeholder carried is gone for every placeholder after it, so
    // the budget the second is measured against is what the first left.
    const twice = (second: number) => {
      reports.length = 0;

      return resolve('{{a}}{{b}}', { payload: { a: 'a'.repeat(limit - 5), b: 'b'.repeat(second) }, id: 'common.id' });
    };

    expect(twice(5)).toHaveLength(limit);
    expect(reports).toHaveLength(0);

    expect(twice(6)).toBe('a'.repeat(limit - 5));
    expect(reports.map(({ code }) => code)).toEqual(['output-limit']);
  });
  it('a result the output has no room for spends nothing, so the placeholder after it is carried', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });

    // The first placeholder leaves two characters of the budget, the second
    // asks for three and is refused, and the third asks for one and is
    // carried: what the refused one would have spent is still there. Its
    // result is message text, which nothing reads the payload for, so the
    // reading budget is untouched by the overrun.
    const output = resolve('{{a}}{{v; q:zzz;}}{{w}}', { payload: { a: 'x'.repeat(99998), v: 'q', w: '!' }, id: 'common.id' });

    expect(output).toBe(`${'x'.repeat(99998)}!`);
    // The report carries the placeholder that was refused, not the message
    // that held it.
    expect(reports.map(({ code, text }) => `${code}/${text}`)).toEqual(['output-limit/{{v; q:zzz;}}']);
  });
  it('a result nested in another is counted against the output once', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });
    const payload = { n: 1, v: 'x'.repeat(60000) };

    // Each result is more than half the budget, so counting it where it is
    // nested as well as where it reaches the output would refuse it.
    expect(resolve('{{n; 1:{{v}}; default:D}}', { payload })).toBe(payload.v);
    expect(resolve('{{a; default:{{v}}}}', { payload })).toBe(payload.v);
    expect(reports).toHaveLength(0);
  });
  it('what a resolution carries beyond its own message is bounded by the budget', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });

    // Three placeholders each asking for more than half of both budgets: the
    // first is carried, the second has no room in the output, and the third is
    // past the reading the second did. However many placeholders a message
    // writes, what they add to it is the budget at most.
    const output = resolve('{{b}}'.repeat(3), { payload: { b: 'x'.repeat(52000) }, id: 'common.placeholder_chain' });

    expect(output).toBe('x'.repeat(52000));
    expect(reports.map(({ code, limit, id }) => `${code}/${limit}/${id}`)).toEqual(['output-limit/100000/common.placeholder_chain', 'read-limit/100000/common.placeholder_chain']);
  });
  // No timeout: the test asserts lengths and reports, not how long handing
  // out a quarter of a gigabyte three times over takes.
  it('a result no string could hold is measured rather than carried', () => {
    const reports: Report[] = [];
    const { resolve } = createParser({ onReport: (report) => { reports.push(report); } });
    // The longest string this host will hold, spelled out rather than probed
    // for: a value more than half that long is one no output could carry a
    // second copy of beside the message that named it, and the budget it is
    // refused by is far below both.
    const held = 536870888;
    const huge = 'a'.repeat(Math.ceil(held / 2) + 50);

    const output = resolve(`{{v}}${huge}`, { payload: { v: huge }, id: 'common.id' });

    // Lengths rather than the text: a mismatch prints a number here and a
    // quarter of a gigabyte of `a` anywhere else.
    expect(output.length).toBe(huge.length);
    expect(reports.map(({ code }) => code)).toEqual(['output-limit']);
  }, 0);
  // No timeouts in here either: each case asserts lengths, counts and
  // reports, not how long writing half a gigabyte takes.
  describe('the text one serialization writes', () => {
    // The bound, in the UTF-16 code units a string's `length` counts.
    const bound = 536870888;
    const long = 'x'.repeat(100000);
    // The length rather than the text: a mismatch prints a number here and
    // half a gigabyte anywhere else.
    const resolved = (message: string, payload: Record<string, unknown>) => {
      const reports: Report[] = [];
      const output = createParser({ onReport: (report) => { reports.push(report); } }).resolve(message, { payload });

      return { output: output.length > 100 ? output.length : output, codes: reports.map(({ code }) => code) };
    };

    it('a serialization past the bound stops at the string that carries it there', () => {
      let reads = 0;
      const entry = {
        get s() {
          reads += 1;

          return long;
        },
      };
      const { output, codes } = resolved('{{v; default:A}}{{v; default:B}}{{w}}', { v: Array.from({ length: 20000 }, () => entry), w: 'W' });

      // The value is converted once for both placeholders, and what that
      // wrote spends none of what `w` reads.
      expect(output).toBe('ABW');
      expect(codes).toEqual(['unserializable-value', 'unserializable-value']);
      // A string is written between two quotes, so this is the first one the
      // text has no room for.
      expect(reads).toBe(Math.floor(bound / (long.length + 2)) + 1);
    }, 0);
    it('a serialization past the bound stops at the key that carries it there', () => {
      let reads = 0;
      const entry = Object.defineProperty({}, long, {
        enumerable: true,
        get: () => {
          reads += 1;

          return 1;
        },
      });
      const { output, codes } = resolved('{{v; default:A}}{{w}}', { v: Array.from({ length: 20000 }, () => entry), w: 'W' });

      expect(output).toBe('AW');
      expect(codes).toEqual(['unserializable-value']);
      // A key is written between two quotes and before a colon.
      expect(reads).toBe(Math.floor(bound / (long.length + 3)) + 1);
    }, 0);
    it('a serialization of exactly the bound is text, and one unit more is not', () => {
      // An array of strings writes its two brackets, and each string's two
      // quotes and the comma after it, the last string's comma aside.
      const count = Math.floor((bound - 4) / (long.length + 3));
      const strings = (length: number) => [...Array.from({ length: count }, () => long), 'x'.repeat(length - 4 - count * (long.length + 3))];

      // Text the output has no room for and the read budget is spent on.
      expect(resolved('{{v}}|{{w; default:after}}', { v: strings(bound) })).toEqual({ output: '|', codes: ['output-limit', 'read-limit'] });
      // No text at all, so `w` still has a budget to find nothing in.
      expect(resolved('{{v}}|{{w; default:after}}', { v: strings(bound + 1) })).toEqual({ output: '|after', codes: ['unserializable-value'] });
    }, 0);
    it('the bound measures the text written, not the strings it was written from', () => {
      // Every quotation mark is written as two characters, so strings holding
      // half the bound between them write more than all of it.
      const quotes = '"'.repeat(100000);
      const v = Array.from({ length: Math.ceil(bound / (2 * quotes.length + 3)) + 1 }, () => quotes);

      expect(v.length * (quotes.length + 2)).toBeLessThan(bound * 0.51);
      expect(resolved('{{v}}|{{w; default:after}}', { v })).toEqual({ output: '|after', codes: ['unserializable-value'] });
    }, 0);
    it('a key the serialization leaves out counts for nothing', () => {
      const entry = { [long]: undefined, ['y'.repeat(100000)]: () => 1 };
      const v = Array.from({ length: 5400 }, () => entry);

      expect(v.length * (long.length + 3)).toBeGreaterThan(bound);
      // `[{},{},...]`, then the message's `|` and its inline default.
      expect(resolved('{{v}}|{{w; default:after}}', { v })).toEqual({ output: 3 * v.length + 1 + '|after'.length, codes: [] });
    }, 0);
  });
  it('an `onReport` that throws does not take the resolution down', () => {
    const seen: string[] = [];
    const { resolve } = createParser({
      onReport: ({ code }) => {
        seen.push(code);

        throw new Error('the observer blew up');
      },
    });

    expect(resolve('{{v:zz; default:D}}', { payload: { v: '1' }, locale: defaultLocale })).toBe('D');
    expect(seen).toEqual(['unknown-modifier']);
  });
  it('without `onReport` a parser reports nowhere and still fails soft', () => {
    const { warn } = console;
    const warnings: unknown[] = [];

    console.warn = (...args: unknown[]) => { warnings.push(args); };

    try {
      const resolve = resolverFor<{ v1?: string }>(defaultLocale);

      expect(resolve('common.placeholder_chain', { v1: '{{v1}}' })).toBe('{{v1}}');
    } finally {
      console.warn = warn;
    }

    expect(warnings).toHaveLength(0);
  });
  // What reading a message of a size costs, counted in the code units a
  // parser that has read no message yet reads, at the size and four times
  // over: at least one read per eight units, so the count sees the work, and
  // at most a quadrupled count, give or take, where a read that went back over
  // what it had read would grow sixteenfold. What no
  // count sees — a pattern backtracking inside one call, a read by index, a
  // copy — the benchmark times instead.
  const readLinearly = (spelled: (size: number) => string, size: number) => {
    const reads = (at: number) => calls(UNIT_READS, () => createParser().resolve(spelled(at), { payload: { a: 'A' } }));
    const few = reads(size);

    expect(few).toBeGreaterThanOrEqual(size / 8);
    expect(reads(size * 4)).toBeLessThan(few * 5);
  };

  // An object whose every trap is counted, standing in for a payload entry.
  const trapped = <T extends object>(target: T) => {
    const counted = { traps: 0 };
    const handler = Object.fromEntries((['get', 'has', 'getOwnPropertyDescriptor', 'ownKeys', 'getPrototypeOf'] as const).map((trap) => [trap, (...args: unknown[]) => {
      counted.traps += 1;

      return (Reflect[trap] as (...args: unknown[]) => unknown)(...args);
    }]));

    return { proxy: new Proxy(target, handler), counted };
  };
  it('text holding no backslash is not searched for escape sequences', () => {
    // Every span of text, a key and an option value included, has its escape
    // sequences removed by a search for each backslash, and a span with no
    // backslash holds none.
    const searches = (message: string) => calls([[String.prototype, 'indexOf']], () => createParser().resolve(message, { payload: { a: 'A' } }));

    expect(searches('Hello, {{a; A:{{a}} one; default:two}}!')).toBe(0);
    expect(searches('Hello, \\{{a}}!')).toBeGreaterThan(0);
    expect(defaultParser.resolve('Hello, \\{{a}}!', { payload: { a: 'A' } })).toBe('Hello, {{a}}!');
  });
  it('reading a padded placeholder costs linear time', () => {
    readLinearly((size) => `{{${' '.repeat(size)}}}`, 1000);
  });
  it('reading a placeholder key padded with inner whitespace costs linear time', () => {
    readLinearly((size) => `{{a${' '.repeat(size)}b}}`, 1000);
  });
  it('scanning placeholders that never close costs linear time', () => {
    // Each nests in the value of the one before it, so each opening pair is
    // asked about again by every scan that reaches it after the first.
    readLinearly((size) => '{{a; c:'.repeat(size / 7), 1000);
  });
  it('merging a large wrapper `props` reads each entry a bounded number of times', () => {
    // A copy per entry costs nothing a trap sees, so only the reads are
    // counted here, and the benchmark times the merge.
    const { resolve } = createParser<{ v: any }, { test?: object }>({ customModifiers: { test: ({ value }) => value } });
    const traps = (size: number) => {
      const { proxy, counted } = trapped(Object.fromEntries(Array.from({ length: size }, (_, index) => [`p${index}`, {}])));

      expect(resolve('{{v:test}}', { payload: { v: { value: 'A', props: { test: proxy } } }, props: { test: { q: 1 } } })).toBe('A');

      return counted.traps;
    };
    const few = traps(1000);

    expect(few).toBeGreaterThanOrEqual(1000);
    expect(traps(4000)).toBeLessThan(few * 5);
  });
  it('a default nobody reads is never read', () => {
    const { proxy, counted } = trapped(Object.fromEntries(Array.from({ length: 100 }, (_, index) => [`k${index}`, index])));

    expect(defaultParser.resolve('{{v}}'.repeat(200), { payload: { v: 'A', default: proxy } })).toBe('A'.repeat(200));
    expect(counted.traps).toBe(0);
  });
});

describe('a selection of the format', () => {
  // A seeded generator, so a failure reproduces.
  const random = (seed: number) => () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;

    return seed / 0x80000000;
  };
  const KEYS = ['n', 'm', 'w', 'default'];
  const OPTION_KEYS = ['one', 'two', 'few', 'other', '1', '01', '1.0', '2', '0', '-1', ' 1', 'x', 'X'];
  const MODIFIERS = ['', 'eq', 'plural', 'plural', 'ordinal', 'host'];

  const messageOf = (next: () => number, depth: number): string => {
    const pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)];
    const parts: string[] = [];
    const count = 1 + Math.floor(next() * 3);

    for (let index = 0; index < count; index += 1) {
      if (next() < 0.25 || depth > 3) {
        parts.push(pick(['a ', '-', ' b']));
        continue;
      }

      const modifier = pick(MODIFIERS);
      // A selection declaring no option reports it, which a host's modifier
      // registered under its name does not: every one here declares one.
      const options = Array.from({ length: 1 + Math.floor(next() * 4) }, () => `${pick(OPTION_KEYS)}:${next() < 0.4 ? messageOf(next, depth + 1) : pick(['yes', 'no', ''])}`);
      const inline = next() < 0.3 ? `; default:${next() < 0.5 ? messageOf(next, depth + 1) : 'D'}` : '';

      parts.push(`{{${pick(KEYS)}${modifier && `:${modifier}`}; ${options.join('; ')}${inline}}}`);
    }

    return parts.join('');
  };
  const valueOf = (next: () => number, depth = 0): unknown => {
    const roll = next();

    if (roll < 0.35) return Math.floor(next() * 5) - 1;
    if (roll < 0.45) return 1.5;
    if (roll < 0.6) return ['1', '01', ' 1', 'one', 'x', 'X', '', 'nope'][Math.floor(next() * 8)];
    if (roll < 0.7) return undefined;
    if (roll < 0.8 && depth < 1) return { value: valueOf(next, depth + 1), ...next() < 0.5 ? { default: valueOf(next, depth + 1) } : {}, ...next() < 0.5 ? { props: { plural: { minimumFractionDigits: 1 } } } : {} };

    return 1;
  };

  // A host's modifier that reads every option it was handed, nested among
  // the selections.
  const host: Modifier.T = ({ value, options }) => `${value}<${options.map((option) => option.value).join('|')}>`;
  // A host's modifier under a selection's name, handing its input to the
  // format's own: what the walk selects without calling it must be what the
  // call answers.
  const through = (modifier: Modifier.T): Modifier.T => (input) => modifier(input);

  // Every read of the payload, the reports and the outputs of three
  // resolutions, so the first selection of a placeholder, its second and one
  // after both are each compared. What a wrapper's props hold is read apart:
  // the format's own plural is composed `number`'s digits beneath its props,
  // and a modifier a host registered under its name is not.
  const side = (customModifiers: Record<string, Modifier.T>, payload: object, context: Omit<Parser.Context, 'payload'>, run: (parser: ReturnType<typeof createParser>, context: Parser.Context) => string) => {
    const log: string[] = [];
    const view = (target: object): object => new Proxy(target, {
      get: (object, key) => {
        log.push(`get ${String(key)}`);

        const value = Reflect.get(object, key) as unknown;

        return value && typeof value === 'object' && key !== 'props' ? view(value) : value;
      },
      getOwnPropertyDescriptor: (object, key) => {
        log.push(`own ${String(key)}`);

        return Reflect.getOwnPropertyDescriptor(object, key);
      },
      ownKeys: (object) => {
        log.push('keys');

        return Reflect.ownKeys(object);
      },
    });
    const parser = createParser({ customModifiers, onReport: (report) => { log.push(`report ${JSON.stringify(report)}`); } });
    const outputs = [0, 1, 2].map(() => run(parser, { ...context, payload: view(payload) }));

    return { outputs, log };
  };

  // No timeout: the test asserts what 3 000 seeds resolve to, not how long
  // they take beside the files that run with it.
  it('answers, reports and reads as its own modifier does when a host calls it, resolved or compiled', async () => {
    const { eq, plural, ordinal } = await import('../../src/modifiers');

    for (let seed = 1; seed <= 3000; seed += 1) {
      const next = random(seed);
      const message = messageOf(next, 0);
      const payload = Object.fromEntries(KEYS.filter(() => next() < 0.8).map((key) => [key, valueOf(next)]));
      const context = { locale: ['en', 'cs', 'ar', 'fr'][Math.floor(next() * 4)], props: next() < 0.3 ? { plural: { minimumFractionDigits: 1 }, ordinal: { minimumIntegerDigits: 2 } } : undefined };
      const resolved = side({ host }, payload, context, ({ resolve }, given) => resolve(message, given));
      const compiled = side({ host }, payload, context, ({ compile }, given) => compile(message).resolve(given));
      const called = side({ host, eq: through(eq), plural: through(plural), ordinal: through(ordinal) }, payload, context, ({ resolve }, given) => resolve(message, given));

      try {
        expect(compiled).toEqual(resolved);
        expect(called).toEqual(resolved);
      } catch (failure) {
        throw new Error(`seed ${seed}: ${JSON.stringify(message)} ${JSON.stringify(payload)}\n${(failure as Error).message}`, { cause: failure });
      }
    }
  }, 0);
  it('reads the props that configure `eq` as a host\'s `eq` is composed them, and reports a refusal once', async () => {
    const { eq } = await import('../../src/modifiers');
    // Every layer traced, one entry a getter and one refusing, so what the
    // format's own `eq` reads of them is what composing them for a host reads.
    const run = (customModifiers: Record<string, Modifier.T>) => {
      const log: string[] = [];
      const traced = (name: string, target: object): object => new Proxy(target, {
        get: (object, key, receiver) => {
          log.push(`${name} get ${String(key)}`);

          return Reflect.get(object, key, receiver) as unknown;
        },
        getOwnPropertyDescriptor: (object, key) => {
          log.push(`${name} own ${String(key)}`);

          return Reflect.getOwnPropertyDescriptor(object, key);
        },
        ownKeys: (object) => {
          log.push(`${name} keys`);

          return Reflect.ownKeys(object);
        },
      });
      const slice = (name: string) => traced(`${name}.eq`, Object.defineProperties({ a: 1 }, {
        b: { enumerable: true, get: () => { log.push(`${name}.eq b read`); return 2; } },
        c: { enumerable: true, get: () => { throw new Error('REFUSED'); } },
        d: { enumerable: false, value: 4 },
      }));
      const parser = createParser({ customModifiers, modifierDefaults: traced('defaults', { eq: slice('defaults'), number: {} }), onReport: (report) => { log.push(`report ${report.code}`); } });
      const payload = { v: { value: 'x', props: traced('wrapper', { eq: slice('wrapper') }) } };
      const output = parser.resolve('{{v:eq; x:X; default:D}} {{v; x:Y}}', { payload, props: traced('props', { eq: slice('props') }) });

      return { output, log };
    };
    const own = run({});

    expect(own.output).toBe('X Y');
    expect(own.log.filter((line) => line.startsWith('report'))).toEqual(['report unserializable-value', 'report unserializable-value']);
    expect(own.log).toContain('props.eq b read');
    expect(own).toEqual(run({ eq: (input) => eq(input) }));
  });
});

describe('the name of a modifier', () => {
  // An engine may keep every text it reads a property by in a table a message
  // could fill with names that collide, so a message naming many modifiers
  // that land in one bucket would make each name cost a scan of all before it.
  // The name a message writes is asked of the registry (a Map that holds no
  // name of a message) instead. Mirrors selectors.ts. An unknown name is used
  // so the only lookup of it is `modifierFor`'s: a known name is compared to
  // the registry again at the call site, which would pass even if `modifierFor`
  // read it as a property. No modifierDefaults, so the defaults' own
  // `slices.get` cannot stand in for the lookup either.
  it('is asked of the registry, never read as a property', () => {
    const got = vi.spyOn(Map.prototype, 'get');
    const asked = (name: string) => got.mock.calls.filter(([value]) => value === name).length;

    try {
      // No host registry: the only lookup of the name is `BUILT_IN.get` in `modifierFor`.
      createParser({}).resolve('{{v:nosuch}}', { payload: { v: 5 }, locale: 'en' });
      expect(asked('nosuch')).toBe(1);

      got.mockClear();

      // A host registry: `modifierFor` asks it (a miss), then `BUILT_IN` — two lookups, no property read.
      createParser({ customModifiers: { host: () => 'x' } }).resolve('{{v:nosuch}}', { payload: { v: 5 }, locale: 'en' });
      expect(asked('nosuch')).toBe(2);
    } finally {
      got.mockRestore();
    }
  });
});

describe('the option keys an `eq` selection compares', () => {
  const COUNT = 600;
  const listed = Array.from({ length: COUNT }, (_, at) => `K${at}`);
  const message = `{{v; ${listed.map((key, at) => `${key}:${at}`).join('; ')}; default:none}}`;

  it('are kept in tables of a bounded size', () => {
    const wrote = vi.spyOn(Map.prototype, 'set');
    const tables = new Set<unknown>();
    let resolved: string;

    try {
      resolved = createParser().resolve(message, { payload: { v: 'k599' } });
      for (const [at, [key]] of wrote.mock.calls.entries()) if (/^k\d+$/.test(String(key))) tables.add(wrote.mock.contexts[at]);
    } finally {
      wrote.mockRestore();
    }

    const sizes = [...tables].map((table) => (table as Map<unknown, unknown>).size);

    expect(resolved).toBe('599');
    expect(sizes.reduce((sum, size) => sum + size, 0)).toBe(COUNT);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(256);
  });

  it('each select their own option, on the first resolution and on a later one', () => {
    const { resolve } = createParser();

    for (const at of [0, 255, 256, 511, 512, 599, 0, 599]) expect(resolve(message, { payload: { v: `k${at}` } })).toBe(`${at}`);

    expect(resolve(message, { payload: { v: 'k600' } })).toBe('none');
  });

  it('select the first option that writes a key, however far apart two do', () => {
    const { resolve } = createParser();
    const twice = `{{v; ${[...listed, 'k0', 'k300', 'k300'].map((key, at) => `${key}:${at}`).join('; ')}}}`;

    expect(resolve(twice, { payload: { v: 'K0' } })).toBe('0');
    expect(resolve(twice, { payload: { v: 'K300' } })).toBe('300');
  });
});
