// The rows `bench/harness.mjs` measures, each on the build in `dist/`.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { cst, createExtractor, createParser, createSelectorExtractor } from '../dist/index.js';

// The checker of the package the command runs in, so both sides of a
// comparison count with one TypeScript.
const ts = createRequire(join(process.cwd(), 'package.json'))('typescript');

// Inside the package, so the probe's import reaches the declarations the
// build ships through the package's own `exports`. TypeScript names files
// with forward slashes on every platform.
const probe = fileURLToPath(new URL('../probe.ts', import.meta.url)).replaceAll('\\', '/');
const bundle = () => readFileSync(new URL('../dist/index.js', import.meta.url));

const { resolve, compile } = createParser();
const { resolve: resolveWrapped } = createParser({ customModifiers: { test: ({ value }) => value } });
// A parser a host configured, as most are: a handler for its reports and
// defaults for its formatting.
const { resolve: resolveConfigured } = createParser({ onReport: () => {}, modifierDefaults: { date: { timeZone: 'UTC' } } });
// A parser whose host registers a library of modifiers, as an application
// that shares one registry across its messages does.
const { resolve: resolveRegistry } = createParser({ customModifiers: Object.fromEntries(Array.from({ length: 50 }, (_, index) => [`m${index}`, ({ value }) => value])) });
// Defaults for each modifier of the format that formats through `Intl`, as a
// host that configures them once for every message does.
const DEFAULTS = {
  number: { maximumFractionDigits: 1 },
  currency: { currency: 'EUR' },
  date: { dateStyle: 'medium', timeZone: 'UTC' },
  ago: { numeric: 'always' },
  plural: { minimumFractionDigits: 0 },
  ordinal: { minimumIntegerDigits: 1 },
};
const { resolve: resolveDefaults } = createParser({ modifierDefaults: DEFAULTS });
// Defaults for a number and a date, as a host that creates its parser does.
const CREATED = { modifierDefaults: { number: DEFAULTS.number, date: DEFAULTS.date } };
const extract = createExtractor();
const select = createSelectorExtractor();

// A host's plural, registered under the format's name: the package does not
// export its own, so this one selects as it does, by a key equal to the value
// and then by the category the locale's rules name.
const rules = new Intl.PluralRules('en');
const { resolve: resolveHostPlural } = createParser({ customModifiers: { plural: ({ value, options, defaultValue }) => {
  const exact = options.find(({ key }) => +key === +value);
  const category = exact ?? options.find(({ key }) => key === rules.select(+value));

  return category ? category.value : defaultValue;
} } });

// Messages as a catalogue holds them: interpolation, a selection, a plural,
// a placeholder an option value writes, and a formatted number and date.
const MESSAGES = [
  'Hello, {{name}}!',
  '{{name}} has {{count:number}} new {{count:plural; one:message; other:messages}}.',
  '{{gender; male:He; female:She; default:They}} replied to {{thread}}.',
  '{{count:plural; one:{{count}} file; few:{{count}} files; other:{{count}} files}} in {{folder; :the root; default:{{folder}}}}.',
  'Total: {{amount:number}}, due {{due:date}}.',
];

// Messages a catalogue holds as plain text, with no placeholder to resolve.
const PLAIN = [
  'Save changes',
  'Your changes have been saved.',
  'Delete this folder? Everything in it is deleted too, and this cannot be undone.',
  'Signed in',
  'No results match your search. Try fewer or different words.',
];

const PAYLOAD = { name: 'Ada', count: 3, gender: 'female', thread: 'Plans', folder: 'docs', amount: 1234.5, due: new Date(Date.UTC(2026, 0, 31)) };

// A catalogue of 2 000 distinct messages.
const CATALOGUE = Array.from({ length: 2000 }, (_, index) => `${MESSAGES[index % MESSAGES.length]} (${index})`);

// The messages that size what a parser keeps: `count` of the typical ones,
// each a text of its own, and a payload that names what they read.
const KEPT = JSON.parse(readFileSync(new URL('../tests/data/kept.json', import.meta.url), 'utf8'));
const typical = (count = KEPT.count) => Array.from({ length: count }, (_, index) => KEPT.typical[index % KEPT.typical.length].split(KEPT.index).join(`${index}`));
const TYPICAL = { name: 'Ada', user: 'Ada', other: 'Grace', count: 3, state: 'live', amount: 12.5, when: new Date(Date.UTC(2026, 0, 31)), city: 'Brno', n: 3, place: 'here' };

// What a parser keeps of the typical messages once it has resolved each in
// turn often enough that none is only remembered, its table of the texts seen
// once included: a
// parser puts each message it keeps into a `Map`, counted in bytes under
// `charge`, which is zero once the message made room for another.
const kept = () => {
  const put = Map.prototype.set;
  const records = [];
  const parser = createParser();

  Map.prototype.set = function set(key, value) {
    if (typeof value?.charge === 'number' && 'source' in value) records.push(value);

    return put.call(this, key, value);
  };

  try {
    for (let turn = 0; turn < 8; turn += 1) {
      for (const message of typical()) parser.resolve(message, { payload: TYPICAL, locale: 'en' });
    }
  } finally {
    Map.prototype.set = put;
  }

  return { missing: KEPT.count - records.filter(({ charge }) => charge > 0).length, bytes: records.reduce((bytes, { charge }) => bytes + charge, 4 * (1 << 15) + 128) };
};

// A message the parser keeps, resolved again with the same context: what a
// resolution costs once nothing of the message is left to read.
const again = (message, parser = resolve, context = { payload: PAYLOAD, locale: 'en' }) => () => () => parser(message, context);

const nested = (depth) => `${'{{v; a:'.repeat(depth)}x${'}}'.repeat(depth)}`;
const flat = (count) => Array.from({ length: count }, (_, index) => `{{p${index}}}`).join(' ');

// A first resolution, through a parser that has seen no message yet, so a
// row of an input's shape times the reading of it and not what a parser may
// keep of it from the call before.
const first = (message, payload) => () => createParser().resolve(message, { payload, locale: 'en' });

// A view of `target` that counts every trap a read can go through.
const counted = (target) => {
  const counter = { count: 0 };
  const handler = Object.fromEntries(['get', 'has', 'getOwnPropertyDescriptor', 'ownKeys', 'getPrototypeOf'].map((trap) => [trap, (...args) => {
    counter.count += 1;

    return Reflect[trap](...args);
  }]));

  return { proxy: new Proxy(target, handler), counter };
};

// What resolving the message set reads of its payload: every trap a read can
// go through, counted.
const reads = () => {
  const { proxy: payload, counter } = counted(PAYLOAD);

  for (const message of MESSAGES) resolve(message, { payload, locale: 'en' });

  return counter.count;
};

// A props slice of 1 000 entries, as wide as a host cares to make one.
const WIDE = Object.fromEntries(Array.from({ length: 1000 }, (_, index) => [`k${index}`, index]));

const over = (placeholder, count) => Array.from({ length: count }, () => placeholder).join(' ');

// What 100 placeholders naming one modifier read of the slice it is
// configured with, for a selection, a plural selection and a modifier a host
// registered: every trap, counted.
const sliceReads = () => {
  const { proxy: slice, counter } = counted(WIDE);

  resolve(over('{{v:eq; 1:a}}', 100), { payload: { v: 1 }, props: { eq: slice } });
  resolve(over('{{v:plural; one:a; other:b}}', 100), { payload: { v: 1 }, props: { plural: slice }, locale: 'en' });
  resolveWrapped(over('{{v:test}}', 100), { payload: { v: 1 }, props: { test: slice } });

  return counter.count;
};

// What checking resolve calls against a payload type of 20 keys costs a
// consumer's checker, against the declarations the build ships. The checker
// carries what it works out for one call over to the next, so the count
// follows the payload type rather than the number of calls.
const instantiations = () => {
  const names = Array.from({ length: 20 }, (_, index) => `key${index}`);
  const payload = `{ ${names.map((name) => `${name}: 'value'`).join(', ')} }`;
  const text = [
    "import { createParser } from '@curly-message/parser';",
    `type Payload = { ${names.map((name) => `${name}: string;`).join(' ')} };`,
    'const { resolve } = createParser<Payload>();',
    ...names.map((name) => `resolve('{{${name}}}', { payload: ${payload} });`),
  ].join('\n');
  const options = {
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    noEmit: true,
    skipLibCheck: true,
    strict: true,
    target: ts.ScriptTarget.ES2022,
    types: [],
  };
  const host = ts.createCompilerHost(options);
  const fileExists = host.fileExists.bind(host);
  const readFile = host.readFile.bind(host);
  const getSourceFile = host.getSourceFile.bind(host);

  host.fileExists = (name) => name === probe || fileExists(name);
  host.readFile = (name) => (name === probe ? text : readFile(name));
  host.getSourceFile = (name, version, ...rest) => (name === probe ? ts.createSourceFile(name, text, version) : getSourceFile(name, version, ...rest));

  const program = ts.createProgram([probe], options, host);
  const diagnostics = ts.getPreEmitDiagnostics(program);

  if (diagnostics.length) throw new Error(ts.flattenDiagnosticMessageText(diagnostics[0].messageText, '\n'));

  return program.getInstantiationCount();
};

export default [
  { name: 'dist/index.js', kind: 'size', run: () => bundle().length },
  { name: 'dist/index.js, gzipped', kind: 'size', run: () => gzipSync(bundle(), { level: 9 }).length },
  { name: 'payload reads: resolving five catalogue messages', kind: 'count', run: reads },
  { name: 'props reads: 100 placeholders of each of three modifiers over one props slice of 1 000 entries', kind: 'count', run: sliceReads },
  { name: 'checker: instantiations of resolve calls against a payload type of 20 keys', kind: 'count', run: instantiations },
  { name: 'resolve: five catalogue messages', kind: 'time', run: () => () => {
    for (const message of MESSAGES) resolve(message, { payload: PAYLOAD, locale: 'en' });
  } },
  { name: 'resolve: five catalogue messages of plain text', kind: 'time', run: () => () => {
    for (const message of PLAIN) resolve(message, { payload: PAYLOAD, locale: 'en' });
  } },
  { name: 'resolve: five catalogue messages, compiled', kind: 'time', run: () => {
    const compiled = MESSAGES.map((message) => compile(message));

    return () => {
      for (const message of compiled) message.resolve({ payload: PAYLOAD, locale: 'en' });
    };
  } },
  { name: 'resolve: one placeholder, again', kind: 'time', run: again('{{name}}') },
  { name: 'resolve: one placeholder, a configured parser, again', kind: 'time', run: again('{{name}}', resolveConfigured) },
  { name: 'resolve: one placeholder, a parser with 50 registered modifiers, again', kind: 'time', run: again('{{name}}', resolveRegistry) },
  { name: 'resolve: a selection, again', kind: 'time', run: again('{{gender; male:He; female:She; default:They}}') },
  { name: 'resolve: a plural selection, again', kind: 'time', run: again('{{count:plural; one:message; other:messages}}') },
  { name: 'resolve: an ordinal selection, again', kind: 'time', run: again('{{count:ordinal; one:st; two:nd; few:rd; other:th}}') },
  { name: 'resolve: a plural selection, a host\'s plural, again', kind: 'time', run: again('{{count:plural; one:message; other:messages}}', resolveHostPlural) },
  { name: 'resolve: a plural selection among 40 options, exact match', kind: 'time', run: again(`{{count:plural; ${Array.from({ length: 38 }, (_, index) => `${index + 100}:k${index}`).join('; ')}; 3:three; other:others}}`) },
  { name: 'resolve: a formatted number, again', kind: 'time', run: again('{{amount:number}}') },
  { name: 'resolve: a formatted date, again', kind: 'time', run: again('{{due:date}}') },
  { name: 'resolve: a numeric comparison, again', kind: 'time', run: again('{{count:lte; 1:one; 10:some; default:many}}') },
  { name: 'resolve: a custom modifier with two options, again', kind: 'time', run: again('{{count:test; a:x; b:y}}', resolveWrapped) },
  { name: 'resolve: a formatted number, props for the call, again', kind: 'time', run: again('{{amount:number}}', resolve, { payload: PAYLOAD, props: { number: { maximumFractionDigits: 1 } }, locale: 'en' }) },
  { name: 'resolve: a formatted number, parser defaults, again', kind: 'time', run: again('{{amount:number}}', resolveDefaults) },
  { name: 'resolve: a currency amount, parser defaults, again', kind: 'time', run: again('{{amount:currency}}', resolveDefaults) },
  { name: 'resolve: a formatted date, parser defaults, again', kind: 'time', run: again('{{due:date}}', resolveDefaults) },
  { name: 'resolve: a relative time, parser defaults, again', kind: 'time', run: again('{{elapsed:ago}}', resolveDefaults, { payload: { elapsed: -7200000 }, locale: 'en' }) },
  { name: 'resolve: a plural selection, parser defaults, again', kind: 'time', run: again('{{count:plural; one:message; other:messages}}', resolveDefaults) },
  { name: 'resolve: an ordinal selection, parser defaults, again', kind: 'time', run: again('{{count:ordinal; one:st; two:nd; few:rd; other:th}}', resolveDefaults) },
  { name: 'createParser: defaults for a number and a date', kind: 'time', run: () => () => createParser(CREATED) },
  { name: 'createParser: defaults for a number and a date, then one formatted number', kind: 'time', run: () => () => createParser(CREATED).resolve('{{amount:number}}', { payload: PAYLOAD, locale: 'en' }) },
  { name: 'kept: typical messages of 10 000 a parser does not keep', kind: 'count', run: () => kept().missing },
  { name: 'kept: bytes a parser counts for 10 000 typical messages', kind: 'count', run: () => kept().bytes },
  { name: 'resolve: 8 000 typical messages in turn, each kept', kind: 'time', run: () => {
    const parser = createParser();
    const messages = typical(8000);

    return () => {
      for (const message of messages) parser.resolve(message, { payload: TYPICAL, locale: 'en' });
    };
  } },
  { name: 'resolve: 2 000 catalogue messages', kind: 'time', run: () => {
    const parser = createParser();

    return () => {
      for (const message of CATALOGUE) parser.resolve(message, { payload: PAYLOAD, locale: 'en' });
    };
  } },
  { name: 'resolve: 2 000 catalogue messages, compiled', kind: 'time', run: () => {
    const parser = createParser();
    const compiled = CATALOGUE.map((message) => parser.compile(message));

    return () => {
      for (const message of compiled) message.resolve({ payload: PAYLOAD, locale: 'en' });
    };
  } },
  { name: 'resolve: five catalogue messages, each new to the parser', kind: 'time', run: () => () => {
    const parser = createParser();

    for (const message of MESSAGES) parser.resolve(message, { payload: PAYLOAD, locale: 'en' });
  } },
  { name: 'resolve: a stream of short messages, none seen before', kind: 'time', run: () => {
    const parser = createParser();
    let index = 0;

    // Shorter than 13 characters, so V8 lays each out in one piece,
    // and never the same twice, however many calls a sample takes.
    return () => parser.resolve(`{{a}}${(index++).toString(36)}`, { payload: { a: 'Ada' }, locale: 'en' });
  } },
  { name: 'resolve: a message of 12 000 characters, a new string each call', kind: 'time', run: () => {
    const parser = createParser();
    const text = ` world${'.'.repeat(11980)}`;
    let index = 0;

    // Joined anew each call, as a host that writes its text per call hands
    // it over, and shorter than the 16 384 characters past which V8
    // may hash a text by its length alone, so a lookup of it would show.
    return () => parser.resolve(`{{name}}${index++}${text}`, { payload: PAYLOAD, locale: 'en' });
  } },
  { name: 'resolve: 5 000 placeholders', kind: 'time', run: () => first(flat(5000), {}) },
  { name: 'resolve: nested 10 000 levels', kind: 'time', run: () => first(nested(10000), { v: 'a' }) },
  { name: 'resolve: inline defaults nested 1 000 levels', kind: 'time', run: () => first(`${'{{v; default:'.repeat(1000)}x${'}}'.repeat(1000)}`, {}) },
  { name: 'resolve: inline defaults nested 1 000 levels, each writing text', kind: 'time', run: () => first(`${'{{v; default:text of a level '.repeat(1000)}x${'}}'.repeat(1000)}`, {}) },
  { name: 'resolve: a placeholder of 10 000 blanks', kind: 'time', run: () => first(`{{${' '.repeat(10000)}}}`, {}) },
  { name: 'resolve: a key with 10 000 blanks inside', kind: 'time', run: () => first(`{{a${' '.repeat(10000)}b}}`, {}) },
  { name: 'resolve: 1 000 placeholders that never close', kind: 'time', run: () => first('{{a; c:'.repeat(1000), {}) },
  { name: 'resolve: 5 000 options', kind: 'time', run: () => first(`{{a${'; a'.repeat(5000)}}}`, { a: 'a' }) },
  { name: 'resolve: an option key of 50 000 characters', kind: 'time', run: () => first(`{{a; ${'x'.repeat(50000)}:v}}`, { a: 'a' }) },
  { name: 'resolve: wrapper props of 5 000 entries', kind: 'time', run: () => {
    const payload = { v: { value: 'a', props: { test: Object.fromEntries(Array.from({ length: 5000 }, (_, index) => [`p${index}`, index])) } } };

    return () => resolveWrapped('{{v:test}}', { payload, props: { test: { q: 1 } }, locale: 'en' });
  } },
  { name: 'resolve: a value of 4 000 nodes, serialized', kind: 'time', run: () => {
    // Strings and object keys, some longer than an index runs to, and
    // under the output limit as JSON, so the text is written and carried.
    const payload = { v: Array.from({ length: 1000 }, (_, index) => ({ id: index, name: `item ${index}`, descriptionOfTheItem: 'x'.repeat(20) })) };

    return () => resolve('{{v}}', { payload, locale: 'en' });
  } },
  { name: 'resolve: one formatted number, no props', kind: 'time', run: () => {
    let index = 0;

    return () => resolve('You have {{n:number}} items', { payload: { n: index++ }, locale: 'en' });
  } },
  { name: 'resolve: a selection and a formatted number, props for the call', kind: 'time', run: () => {
    let index = 0;

    return () => resolve('{{n; 1:one; default:many}} and {{n:number}}', { payload: { n: index++ }, props: { number: { maximumFractionDigits: 1 } }, locale: 'en' });
  } },
  { name: 'resolve: a selection among 100 options', kind: 'time', run: () => {
    const message = `{{n; ${Array.from({ length: 100 }, (_, index) => `k${index}:option ${index}`).join('; ')}; default:none}}`;
    let index = 0;

    return () => resolve(message, { payload: { n: `k${index++ % 100}` } });
  } },
  { name: 'resolve: 250 placeholders, a custom modifier reading its own option two levels deep', kind: 'time', run: () => {
    const parser = createParser({ customModifiers: { own: ({ options }) => options[0].value } });
    const message = '{{v:own; o:{{v:own; o:{{v}}}}}}'.repeat(250);

    return () => parser.resolve(message, { payload: { v: 'a' }, locale: 'en' });
  } },
  { name: 'cst: five catalogue messages', kind: 'time', run: () => () => {
    for (const message of MESSAGES) cst(message);
  } },
  { name: 'cst: 5 000 placeholders', kind: 'time', run: () => {
    const message = flat(5000);

    return () => cst(message);
  } },
  { name: 'cst: nested 250 levels', kind: 'time', run: () => {
    const message = nested(250);

    return () => cst(message);
  } },
  { name: 'createExtractor: five catalogue messages', kind: 'time', run: () => () => {
    for (const message of MESSAGES) extract(message);
  } },
  { name: 'createExtractor: nested 250 levels', kind: 'time', run: () => {
    const message = nested(250);

    return () => extract(message);
  } },
  { name: 'createSelectorExtractor: five catalogue messages', kind: 'time', run: () => () => {
    for (const message of MESSAGES) select(message);
  } },
  { name: 'createSelectorExtractor: a plural of 5 000 options, each holding a selection', kind: 'time', run: () => {
    const message = `{{n:plural; ${Array.from({ length: 5000 }, (_, key) => `${key}:{{g; a:x}};`).join(' ')}}}`;

    return () => select(message);
  } },
];
