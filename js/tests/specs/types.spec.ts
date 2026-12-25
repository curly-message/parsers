import { describe, expect, it } from 'vitest';
import { createExtractor, createParser, createSelectorExtractor, cst } from '@curly-message/parser';
import type { Cst, Modifier, Parser, Report } from '@curly-message/parser';

const GREETING = 'Hi {{applicationName}}!';

type Payload = { applicationName: string };

// Resolution has no host to stand up, so these run for real. The negative
// cases are compile-time only — `tsc`, run by pretest against the source and
// against the shipped declarations (tests/types), is what makes them
// assertions.
describe('payload typing', () => {
  it('accepts a named payload key when no payload type is declared', () => {
    const { resolve } = createParser();

    expect(resolve(GREETING, { payload: { applicationName: 'App' } })).toBe('Hi App!');
  });

  it('accepts a payload declared apart from the call', () => {
    const { resolve } = createParser();
    const payload = { applicationName: 'App' };

    expect(resolve(GREETING, { payload })).toBe('Hi App!');
  });

  it('accepts a declared payload type', () => {
    const { resolve } = createParser<Payload>();

    expect(resolve(GREETING, { payload: { applicationName: 'App' } })).toBe('Hi App!');
  });

  it('keeps the `default` payload key', () => {
    const { resolve } = createParser();

    expect(resolve('{{applicationName}}', { payload: { default: 'FALLBACK' } })).toBe('FALLBACK');
  });

  it('resolves to nothing when the message is missing', () => {
    const { resolve } = createParser();

    expect(resolve(undefined, { id: 'greeting' })).toBe('');
  });

  it('resolves without a context', () => {
    const { resolve } = createParser();

    expect(resolve('Hi!')).toBe('Hi!');
  });

  it('accepts a wrapper where a declared payload type names a value', () => {
    const { resolve } = createParser<Payload>();

    expect(resolve(GREETING, { payload: { applicationName: { value: 'App' } } })).toBe('Hi App!');
  });

  it('accepts a wrapper where no payload type is declared', () => {
    const { resolve } = createParser();

    expect(resolve(GREETING, { payload: { applicationName: { value: 'App' } } })).toBe('Hi App!');
  });

  it('accepts a wrapper carrying a default and no value', () => {
    const { resolve } = createParser<Payload>();

    expect(resolve(GREETING, { payload: { applicationName: { default: 'Guest' } } })).toBe('Hi Guest!');
  });

  it('accepts a payload entry declared apart from the call', () => {
    const { resolve } = createParser<Payload>();
    const applicationName: Parser.PayloadEntry<string> = { value: 'App', default: 'Guest' };

    expect(resolve(GREETING, { payload: { applicationName } })).toBe('Hi App!');
  });

  it('accepts a wrapper declaring the props its modifier reads', () => {
    const { resolve } = createParser<{ count: number }>();
    const count: Modifier.Wrapper<number> = { value: 1234.56, props: { number: { maximumFractionDigits: 1 } } };

    expect(resolve('You have {{count:number}}.', { payload: { count }, locale: 'en' })).toBe('You have 1,234.6.');
  });

  it('accepts a wrapper carrying any one of its keys, and all three', () => {
    const { resolve } = createParser<{ count: number }>();
    const value: Modifier.Wrapper<number> = { value: 1234.56 };
    const fallback: Modifier.Wrapper<number> = { default: 'none' };
    const props: Modifier.Wrapper<number> = { props: { number: { maximumFractionDigits: 1 } } };
    const every: Modifier.Wrapper<number> = { value: 1234.56, default: 'none', props: { number: { maximumFractionDigits: 1 } } };

    expect(resolve('{{count:number}}', { payload: { count: value }, locale: 'en' })).toBe('1,234.56');
    expect(resolve('{{count:number}}', { payload: { count: fallback }, locale: 'en' })).toBe('none');
    expect(resolve('{{count:number}}', { payload: { count: props }, locale: 'en' })).toBe('');
    expect(resolve('{{count:number}}', { payload: { count: every }, locale: 'en' })).toBe('1,234.6');
  });

  it('accepts a wrapper owning a key that holds no value', () => {
    const { resolve } = createParser<{ count: number }>();
    const count: Modifier.Wrapper<number> = { value: undefined };

    expect(resolve('{{count; default:D}}', { payload: { count } })).toBe('D');
  });

  it('rejects an `ago` format the resolution ladder does not walk', () => {
    const { resolve } = createParser<{ v: number }>();
    const payload = { v: -40 * 24 * 60 * 60 * 1000 };

    expect(resolve('{{v:ago}}', { payload, props: { ago: { format: 'month' } }, locale: 'en' })).toBe('last month');
    expect(resolve('{{v:ago}}', { payload, props: { ago: { format: 'days' } }, locale: 'en' })).toBe('40 days ago');

    // The type is one guard of two: a caller reaching past it, or reaching the
    // table from JavaScript, takes the fallback chain rather than the `year`
    // the climb used to run out at.
    // @ts-expect-error `quarter` is a unit `Intl` knows and this ladder does not walk
    expect(resolve('{{v:ago}}', { payload, props: { ago: { format: 'quarter' } }, locale: 'en' })).toBe('');
  });

  it('accepts implementation defaults for a host-defined modifier', () => {
    const { resolve } = createParser<{ v: string }, { 'x-temp'?: { unit: 'C' | 'F' } }, 'x-temp'>({
      customModifiers: {
        // A modifier is handed the properties its own name holds, composed out
        // of the layers a table declares, and reads them by name: the table it
        // is registered in is what types the slice it is given.
        'x-temp': ({ value, props }) => `${value}${props.unit}`,
      },
      modifierDefaults: { 'x-temp': { unit: 'C' } },
    });

    expect(resolve('{{v:x-temp}}', { payload: { v: '21' } })).toBe('21C');
    expect(resolve('{{v:x-temp}}', { payload: { v: '21' }, props: { 'x-temp': { unit: 'F' } } })).toBe('21F');
  });

  it('accepts a wrapper declaring props for a host-defined modifier', () => {
    const { resolve } = createParser<{ v: string }, { 'x-temp'?: { unit: 'C' | 'F' } }, 'x-temp'>({
      customModifiers: {
        'x-temp': ({ value, props }) => `${value}${props.unit}`,
      },
    });

    expect(resolve('{{v:x-temp}}', { payload: { v: { value: '21', props: { 'x-temp': { unit: 'F' } } } }, props: { 'x-temp': { unit: 'C' } } })).toBe('21F');
  });

  it('rejects a modifier reading the table its own name sits in', () => {
    const table: Modifier.CustomModifiers<'x-temp', { 'x-temp'?: { unit: 'C' | 'F' } }> = {
      // @ts-expect-error a modifier is handed the properties its name holds, not the table holding that name
      'x-temp': ({ value, props }) => `${value}${props?.['x-temp']?.unit}`,
    };
    const { resolve } = createParser<{ v: string }, { 'x-temp'?: { unit: 'C' | 'F' } }, 'x-temp'>({
      customModifiers: table,
      modifierDefaults: { 'x-temp': { unit: 'C' } },
    });

    // The name it read is one the slice does not hold, so it reads nothing —
    // which is what the type says before the resolution shows it.
    expect(resolve('{{v:x-temp}}', { payload: { v: '21' } })).toBe('21undefined');
  });
  it('rejects a props name a modifier declaring none cannot read', () => {
    const digits: Modifier.T<Intl.NumberFormatOptions> = ({ value, props }) => `${value}@${props.maximumFractionDigits ?? 0}`;
    // @ts-expect-error a modifier declaring no props of its own is handed none it can read by name
    const own: Modifier.T = ({ value, props }) => `${value}@${props?.width}`;
    // A modifier reads the slice its own name holds, so the one reading the
    // built-in table's `number` properties is the one registered under that
    // name — a caller's table stands over the built-in it names.
    const { resolve } = createParser({ customModifiers: { number: digits, 'x-own': own } });
    const context = { payload: { v: '1' }, props: { number: { maximumFractionDigits: 3 } } };

    expect(resolve('{{v:number}}', context)).toBe('1@3');
    expect(resolve('{{v:x-own}}', context)).toBe('1@undefined');
  });

  it('rejects a props name a modifier table declaring none cannot read', () => {
    // @ts-expect-error a table declaring no props under `x-own` holds a modifier there that is handed none it can read
    const table: Modifier.CustomModifiers<'x-own'> = { 'x-own': ({ value, props }) => `${value}@${props?.width}` };
    const { resolve } = createParser({ customModifiers: table });

    expect(resolve('{{v:x-own}}', { payload: { v: '1' } })).toBe('1@undefined');
  });

  it('rejects a typo against a declared payload type', () => {
    const { resolve } = createParser<Payload>();

    // @ts-expect-error `aplicationName` is not a key of the declared payload
    expect(resolve(GREETING, { payload: { aplicationName: 'App' } })).toBe('Hi !');
  });

  it('rejects a context key resolution does not read', () => {
    const { resolve } = createParser();

    // @ts-expect-error a call carries the payload, the props, the locale and the id
    expect(resolve(GREETING, { payload: { applicationName: 'App' }, extra: true })).toBe('Hi App!');
  });

  it('rejects a wrapper value of a type the payload does not declare', () => {
    const { resolve } = createParser<Payload>();

    // @ts-expect-error a wrapper carries the value its key declares, and that is a `string`
    expect(resolve(GREETING, { payload: { applicationName: { value: 42 } } })).toBe('Hi 42!');
  });

  it('rejects an entry owning a key no wrapper declares', () => {
    const { resolve } = createParser<Payload>();

    // @ts-expect-error `unit` is no wrapper key, which leaves the declared `string`
    expect(resolve(GREETING, { payload: { applicationName: { value: 'App', unit: 'kg' } } })).toBe('Hi {"value":"App","unit":"kg"}!');
  });

  it('rejects an entry owning no wrapper key at all', () => {
    const { resolve } = createParser<Payload>();
    // @ts-expect-error an entry owning nothing is a value, which leaves the declared `string`
    const applicationName: Modifier.Wrapper<string> = {};

    expect(resolve(GREETING, { payload: { applicationName } })).toBe('Hi {}!');
  });

  it('rejects wrapper props that are not a table of modifier props', () => {
    const { resolve } = createParser<{ count: number }>();
    // @ts-expect-error a wrapper's `props` is keyed by modifier name, like every other layer
    const count: Modifier.Wrapper<number> = { value: 1234.56, props: 42 };

    expect(resolve('You have {{count:number}}.', { payload: { count }, locale: 'en' })).toBe('You have 1,234.56.');
  });

  it('rejects a wrapper prop option of a type its modifier does not take', () => {
    const { resolve } = createParser<{ count: number }>();
    // @ts-expect-error `maximumFractionDigits` is a number, and a modifier that throws takes its fallback
    const count: Modifier.Wrapper<number> = { value: 1234.56, props: { number: { maximumFractionDigits: 'lots' } } };

    expect(resolve('You have {{count:number}}.', { payload: { count }, locale: 'en' })).toBe('You have .');
  });

  it('rejects wrapper props naming a modifier nobody registered', () => {
    const { resolve } = createParser<{ count: number }>();
    // @ts-expect-error `nope` is no registered modifier, so no layer carries props for it
    const count: Modifier.Wrapper<number> = { value: 1234.56, props: { nope: { a: 1 } } };

    expect(resolve('You have {{count:number}}.', { payload: { count }, locale: 'en' })).toBe('You have 1,234.56.');
  });
});

// A compiled message resolves against the context the parser's `resolve`
// takes, so it is typed by the same payload and props. `compile` is a member
// of what `createParser` returns and of no type a consumer writes for a
// parser of its own: a stand-in typed `Parser.T` still compiles.
describe('compile typing', () => {
  type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;

  it('types a compiled message by the declared payload', () => {
    const { compile } = createParser<Payload>();
    const greeting = compile(GREETING);
    const output = greeting.resolve({ payload: { applicationName: 'App' } });
    const typed: Equal<typeof output, string> = true;

    expect([output, typed]).toEqual(['Hi App!', true]);
    // @ts-expect-error the declared payload names `applicationName` a `string`
    expect(greeting.resolve({ payload: { applicationName: 42 } })).toBe('Hi 42!');
    // @ts-expect-error `aplicationName` is not a key of the declared payload
    expect(greeting.resolve({ payload: { aplicationName: 'App' } })).toBe('Hi !');
    expect(greeting.resolve()).toBe('Hi !');
  });

  it('types a compiled message by the declared props', () => {
    const { compile } = createParser<{ v: string }, { 'x-temp'?: { unit: 'C' | 'F' } }, 'x-temp'>({
      customModifiers: { 'x-temp': ({ value, props }) => `${value}${props.unit}` },
    });
    const temperature = compile('{{v:x-temp}}');

    expect(temperature.resolve({ payload: { v: '21' }, props: { 'x-temp': { unit: 'F' } } })).toBe('21F');
    // @ts-expect-error `x-temp` reads a unit of `C` or `F`
    expect(temperature.resolve({ payload: { v: '21' }, props: { 'x-temp': { unit: 'K' } } })).toBe('21K');
  });

  it('types what compile returns as `Parser.Compiled`', () => {
    const parser: Parser.Full = createParser();
    const compiled: Parser.Compiled = parser.compile(GREETING);
    const compile: Parser.Compile = parser.compile;
    const typed: Equal<ReturnType<typeof parser.compile>, Parser.Compiled> = true;

    expect([compiled.resolve({ payload: { applicationName: 'App' } }), compile('Hi!').resolve(), typed]).toEqual(['Hi App!', 'Hi!', true]);
  });

  it('leaves `Parser.T` and `Parser.Factory` to what a consumer writes', () => {
    const mock: Parser.T = { resolve: () => 'mock' };
    const factory: Parser.Factory = () => ({ resolve: () => 'factory' });
    const annotated: Parser.T = createParser();
    const asFactory: Parser.Factory = createParser;
    const asFull: Parser.FullFactory = createParser;

    expect([mock.resolve('Hi!'), factory().resolve('Hi!'), annotated.resolve('Hi!'), asFactory().resolve('Hi!'), asFull().compile('Hi!').resolve()]).toEqual(['mock', 'factory', 'Hi!', 'Hi!', 'Hi!']);
    // @ts-expect-error a `Parser.T` promises `resolve` alone
    expect(annotated.compile).toBeTypeOf('function');
  });
});

// `Parser.Options` is published, so it has to read like one a consumer can
// take apart: indexing it for a single option and taking the bag as a
// parameter are the ordinary uses.
describe('parser option typing', () => {
  it('names a single option and reads it off the bag', () => {
    const reports: Report[] = [];
    const onReport: Parser.Options['onReport'] = (report) => { reports.push(report); };
    const readHandler = (options: Parser.Options) => options.onReport;
    const options = { onReport };
    const { resolve } = createParser(options);

    expect(readHandler(options)).toBe(onReport);
    expect(resolve('{{v:nosuch; default:D}}', { payload: { v: 'X' } })).toBe('D');
    expect(reports.map(({ code }) => code)).toEqual(['unknown-modifier']);
  });

  it('accepts `null` for `onReport`, the silence unset leaves spelled out', () => {
    const silent: Parser.Options['onReport'] = null;
    const { resolve } = createParser({ onReport: silent });

    expect(resolve('{{v:nosuch; default:D}}', { payload: { v: 'X' } })).toBe('D');
  });

  // Only `tests/types/tsconfig.exact.json` tells an option passed as
  // `undefined` from one left out, so it is what holds the types here.
  it('takes an unset handler as `undefined`, in every factory the bag configures', () => {
    const onReport: Parser.OnReport | null | undefined = undefined;
    const onSuspectValue: Parser.OnSuspectValue | null | undefined = undefined;
    const options: Parser.Options = { onReport, onSuspectValue };
    const message = '{{v:nosuch; default:D}}';

    expect(createParser(options).resolve(message, { payload: { v: '{{x}}' } })).toBe('D');
    expect(createExtractor(options)(message).map(({ name }) => name)).toEqual(['v']);
    expect(createSelectorExtractor(options)('{{v; a:A}}').map(({ param }) => param)).toEqual(['v']);
  });

  it('takes the options a host package widens with an `undefined` handler', () => {
    type HostOptions = Omit<Parser.Options, 'onReport'> & { onReport: Parser.OnReport | null | undefined };
    const options: HostOptions = { onReport: undefined };

    expect(createParser(options).resolve('Hi!')).toBe('Hi!');
    expect(createExtractor(options)('Hi!')).toEqual([]);
    expect(createSelectorExtractor(options)('Hi!')).toEqual([]);
  });

  it('rejects an option bag carrying a key the parser does not read', () => {
    // @ts-expect-error the parser reads `customModifiers`, `modifierDefaults`, `onReport`, `recognizeWrappers` and `onSuspectValue`
    const { resolve } = createParser({ onreport: () => {} });

    expect(resolve('Hi!')).toBe('Hi!');
  });

  it('rejects props names a bag declaring none cannot read', () => {
    const options: Parser.Options = {
      // @ts-expect-error a bag declaring no props holds modifiers reading the built-in table, which names no `x-own`
      customModifiers: { 'x-own': ({ value, props }) => `${value}@${props?.['x-own']?.width}` },
      // @ts-expect-error and carries defaults for that same table, which names no `x-own` either
      modifierDefaults: { 'x-own': { width: 3 } },
    };
    const { resolve } = createParser(options);

    expect(resolve('{{v:x-own}}', { payload: { v: '1' } })).toBe('1@undefined');
  });
});

// `Modifier.DefaultKeys` is `keyof typeof modifiers`, so the modifier module's
// exports are what the type names as modifiers — a helper exported beside them
// would be typed as one, though the registry holds it under no name. This is
// the type-level half of the tripwire; `the modifier registry holds modifiers
// alone` is the runtime half.
describe('modifier typing', () => {
  it('names the registered modifiers, and nothing else', () => {
    type Exact<A, B> = [A] extends [B] ? [B] extends [A] ? true : never : never;
    type Registered = 'eq' | 'ne' | 'lt' | 'gt' | 'lte' | 'gte' | 'number' | 'date' | 'ago' | 'currency' | 'plural' | 'ordinal';

    const registered: Exact<Modifier.DefaultKeys, Registered> = true;

    expect(registered).toBe(true);
  });

  it('rejects a config that hands a modifier anything but the text it reads', () => {
    const choose: Modifier.T = ({ value, defaultValue }) => value || defaultValue;

    // @ts-expect-error a config always carries the fallback chain, whether the modifier reads it or not
    expect(choose({ value: '', options: [] })).toBe(undefined);
    // @ts-expect-error a value reaches a modifier as text, whatever the payload carried
    expect(choose({ value: 42, options: [], defaultValue: 'D' })).toBe(42);
  });
});

// Describing a message answers in a tree of tagged nodes, so a caller narrows
// by `type` and reads what that node carries — and nothing a node of another
// type does.
describe('description typing', () => {
  it('describes a message the parser beside it resolves', () => {
    const parse: Cst.Parse = cst;
    const { type, nodes }: Cst.Message = parse(GREETING);

    expect([type, nodes.map((node) => node.type)]).toEqual(['message', ['text', 'placeholder', 'text']]);
  });

  it('narrows a node to the parts its own type carries', () => {
    const [, placeholder] = cst(GREETING).nodes;

    if (placeholder.type !== 'placeholder') throw new Error('A message writing a placeholder describes one.');

    const named = placeholder.nodes.filter((node): node is Cst.Name => node.type === 'key');
    const read: [string, number, number][] = named.map(({ name, start, end }) => [name, start, end]);

    expect(read).toEqual([['applicationName', 5, 20]]);
  });

  it('says of an escape sequence what only an escape sequence says', () => {
    const [escape] = cst('\\;').nodes;

    if (escape.type !== 'escape') throw new Error('A message writing an escape sequence describes one.');

    const cancels: boolean = escape.cancels;

    expect(cancels).toBe(true);
  });

  it('rejects a part read for something the node it is does not carry', () => {
    const [node] = cst(GREETING).nodes;

    // @ts-expect-error text carries no name; only the nodes a placeholder writes a name with do
    expect(node.name).toBe(undefined);
    // @ts-expect-error the tree describes the text, so no node states what a placeholder resolves to
    expect(node.value).toBe(undefined);
  });
});

// The extractor takes the options the parser takes and answers in types of its
// own, so a caller that only extracts still names what it builds one from and
// what it reads back.
describe('extractor typing', () => {
  it('builds an extractor from no options at all', () => {
    const extract: Parser.Extractor = createExtractor();

    expect(extract(GREETING)).toEqual([{ name: 'applicationName', kind: 'unknown', optional: false }]);
  });

  it('builds one from the options the parser beside it is built from', () => {
    const options: Parser.Options = { customModifiers: { shout: ({ value }) => value.toUpperCase() }, onReport: null };
    const extract = createExtractor(options);
    const { resolve } = createParser(options);

    expect(resolve('{{applicationName:shout}}', { payload: { applicationName: 'App' } })).toBe('APP');
    expect(extract('{{applicationName:shout}}')).toEqual([{ name: 'applicationName', kind: 'unknown', optional: false }]);
  });

  it('reads the props a declared table names', () => {
    const extract = createExtractor<{ pad?: { width?: number } }, 'pad'>({
      customModifiers: { pad: ({ value, props }) => value.padStart(props.width ?? 0, '0') },
      modifierDefaults: { pad: { width: 3 } },
    });

    expect(extract('{{count:pad}}')).toEqual([{ name: 'count', kind: 'unknown', optional: false }]);
  });

  it('rejects an option bag the parser does not read', () => {
    // @ts-expect-error the extractor is built from `Parser.Options`, which names no `messages`
    const extract = createExtractor({ messages: {} });

    expect(extract(GREETING)).toHaveLength(1);
  });

  it('states a kind and a fallback for every parameter it names', () => {
    const specs: readonly Parser.ParamSpec[] = createExtractor()('{{count:lt; 5:few; default:many}}');
    const [{ name, kind, optional, values }] = specs;
    const read: [string, Parser.ParamKind | readonly Parser.ParamKind[], boolean, readonly string[] | undefined] = [name, kind, optional, values];

    expect(read).toEqual(['count', 'number', true, undefined]);
  });
});

describe('selector extractor typing', () => {
  it('builds one from the options the parser beside it is built from', () => {
    const options: Parser.Options = { customModifiers: { shout: ({ value }) => value.toUpperCase() }, onReport: null };
    const extract: Parser.SelectorExtractor = createSelectorExtractor(options);

    expect(extract('{{name:shout; a:x}}')).toEqual([]);
  });

  it('rejects an option bag the parser does not read', () => {
    // @ts-expect-error the extractor is built from `Parser.Options`, which names no `messages`
    expect(createSelectorExtractor({ messages: {} })(GREETING)).toEqual([]);
  });

  it('states a kind of the format and leaves `when` optional', () => {
    const [selector]: readonly Parser.Selector[] = createSelectorExtractor()('{{n:plural; one:x}}');
    const kind: 'plural' | 'ordinal' | 'select' = selector.kind;

    // @ts-expect-error a selection that stands under none carries no `when`
    const enclosing = () => selector.when.length;

    expect(kind).toBe('plural');
    expect(enclosing).toThrow(TypeError);
  });

  it('is read only', () => {
    const extract = createSelectorExtractor();
    const [selector] = extract('{{n:plural; one:x}}');
    // @ts-expect-error the branches are the message's
    const { push } = selector.branches;

    expect(push).toBe(Array.prototype.push);
    // @ts-expect-error a kind the format does not have
    expect(selector.kind === 'range').toBe(false);
  });

  // The shape a host declares for its own `extractSelectors` slot, which an
  // extractor is handed to with no cast.
  it('is what a host that takes any reader of selections takes', () => {
    type Slot<Kind extends string> = ((message: any, context?: unknown) => readonly { param: string, kind: Kind, branches: readonly string[], when?: readonly { param: string, branch: string }[] }[]) & { kinds: readonly Kind[] };

    const slot: Slot<Parser.SelectorKind> = createSelectorExtractor();

    expect(slot('{{n:ordinal; one:x}}', { locale: 'en' })).toEqual([{ param: 'n', kind: 'ordinal', branches: ['one'] }]);
  });
});
