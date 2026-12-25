import * as defaultModifiers from './modifiers';
import type { Cst, Parser, Modifier, Locale, Report } from './types';
import type { Grown, Placeholder, Raiser, Scanner, Span, Structure } from './utils';
import { categorized, EVERY_TERMINATOR, failureCode, getModifierInput, keep, lowered, MAX_NESTING, MAX_TEXT_LENGTH, heldKeys, heldNumbers, heldRecord, mergeLayer, ownKeys, ownModifiers, ownValue, partsOf, plainText, raise, scanner, structure, unicodeEscape } from './utils';

export type { Cst, Parser, Modifier, Locale, Report };

// The scanner is a named export of this entry rather than a subpath of its
// own: the package is ESM and declares `sideEffects: false`, so a bundle that
// never reaches it drops it, and a build-time caller is not bundled at all.
export { createExtractor } from './extract';
export { createSelectorExtractor } from './selectors';
export { cst } from './cst';

/**
 * The text every value a resolution has converted came out as, keyed by the
 * value the conversion read, the answer that a value has no text included.
 * Converting is the costly step, and a value is read once for every placeholder
 * that names it, so one resolution converts one value once. A primitive whose
 * conversion runs no host code and costs nothing to repeat is not recorded:
 * converting it again is neither observable nor worth an entry. A bigint is,
 * because the digits it converts to are work the engine charges for on every
 * read.
 */
type Conversions = Map<any, string | undefined>;

/**
 * Whether each entry a resolution has asked configures its value, keyed by the
 * entry, the answer that the entry refused the question included. Recognizing
 * a wrapper enumerates the entry's own names, which reads the entry as a
 * conversion does and costs what the entry holds, and an entry is read once
 * for every placeholder that names it, so one resolution asks one entry once.
 */
type Wrappers = Map<object, boolean | undefined>;

/**
 * What one call has recorded. Most calls convert no value worth recording and
 * read no entry that could configure its value, so each table is made by the
 * first write to it.
 */
type Recorded = { conversions?: Conversions, wrappers?: Wrappers };

// A `Date`, a `RegExp` and a `Map` all say what they are through `toString`,
// and so does a type an application declared or derived; a plain object says
// `[object Object]` and a plain array says its entries joined, so those two are
// the shapes JSON describes better.
//
// Which is a question about the value's own type, and the running realm's: a
// value built elsewhere, or of a derived type, carries a prototype of its own
// and keeps whatever text it describes itself as (specification, section 4).
const prototypeIs = (value: any, ...prototypes: unknown[]) => {
  if (!value || typeof value !== 'object') return false;

  // A value the host will not describe is not a shape this can read.
  try {
    return prototypes.includes(Object.getPrototypeOf(value));
  } catch {
    return false;
  }
};

const isPlainObject = (value: any) => prototypeIs(value, Object.prototype, null);

// An object that merely inherits from `Array.prototype` holds no entries in
// order, so the sequence is what is asked for first and the prototype second.
const isPlainArray = (value: any) => Array.isArray(value) && prototypeIs(value, Array.prototype);

// Serialization follows a shared reference again every time it meets one, so a
// value holding twenty-five objects — each of twenty-four levels naming the
// same child twice — serializes to sixteen million leaves with no cycle for the
// `catch` to find. The budget is what one conversion may spend: a value
// visiting more nodes than a resolvable output can hold is one no conversion
// describes, which is what a cycle and a `toJSON` answering nothing are too.
//
// So is one whose text runs past `MAX_SERIALIZED_LENGTH`, however few nodes
// hold it. The length of what was written decides that, on every engine
// alike. The count beside the budget only spares writing the rest of such a
// value where it can: it adds a string between its quotes, and a key between
// its quotes and before its colon. An index is never written, and the budget
// keeps one under six digits, so a key longer than ten is an object's, and
// one whose entry is left out is left out with it. The count is at most the
// text written, so it refuses nothing the length would not.
const serialize = (value: any): string | undefined => {
  let budget = MAX_CONVERSION_NODES;
  let written = 0;

  try {
    const json = JSON.stringify(value, (key, entry) => {
      budget -= 1;

      if (budget < 0) throw new RangeError('The value visits more nodes than a resolvable output can hold.');

      const type = typeof entry;

      if (type === 'string') written += entry.length + 2;
      if (key.length > 10 && type !== 'undefined' && type !== 'function' && type !== 'symbol') written += key.length + 3;
      if (written > MAX_SERIALIZED_LENGTH) throw new RangeError('The value serializes to more text than one serialization may write.');

      return entry;
    });

    return typeof json === 'string' && json.length <= MAX_SERIALIZED_LENGTH ? json : undefined;
  } catch {
    return undefined;
  }
};

const convert = (value: any): string | undefined => {
  // Classifying a value reads it, and a value the host will not describe raises
  // at that read as readily as at its coercion.
  try {
    if (!isPlainObject(value) && !isPlainArray(value)) return String(value);
  } catch {
    return undefined;
  }

  return serialize(value);
};

/**
 * The text a value resolves to. Everything the format carries is text: a plain
 * object and a plain array become JSON, so a custom modifier can read them
 * back, and every other value becomes what the host makes of it.
 *
 * `undefined` answers "this is not a value" — for a value nobody passed, and
 * for one no conversion can describe. Both fall through to the fallback chain,
 * so nothing raises out of `resolve`.
 *
 * Converting is what costs, and a value is read once for every placeholder that
 * names it, so `conversions` records what each value came out as, the answer
 * that none describes it included, and one resolution converts one value once.
 */
const text = (value: any, recorded: Recorded): string | undefined => {
  if (value === undefined) return undefined;

  // Recording pays where converting costs. An object or a function runs host
  // code, which can answer differently the second time as readily as it can
  // cost twice; a bigint runs none, but the digits it converts to are work the
  // engine charges for again on every read. Every other primitive converts for
  // free, so an entry for one buys nothing and costs an entry per distinct
  // value.
  if (value === null || (typeof value !== 'object' && typeof value !== 'function' && typeof value !== 'bigint')) return convert(value);

  const conversions = recorded.conversions ??= new Map();

  if (!conversions.has(value)) conversions.set(value, convert(value));

  return conversions.get(value);
};

// A value nobody passed is not a defect; a value that cannot become text is.
// Both answer nothing, so the one that is a defect has to say so on the way
// past, and every chain the format resolves reads its links through here. The
// conversion behind it runs once for a value; the report does not, because each
// link that finds nothing is a defect of its own.
const describedText = (declared: any, onUndescribed: Raiser, recorded: Recorded) => {
  const output = text(declared, recorded);

  if (declared !== undefined && output === undefined) raise(onUndescribed);

  return output;
};

// Reserved by the payload for a value's own configuration.
const WRAPPED = ['value', 'default', 'props'];

// Recognizing a wrapper enumerates the entry, which reads it as a conversion
// does and costs what the entry holds, so the verdict is recorded for the
// resolution the way a conversion is, the answer that the entry refused the
// question included. The report is not: each placeholder that reads a refusing
// entry is a defect of its own. An entry that refused is neither a wrapper nor
// a value, so the answer is `undefined` and the caller reads it as absent
// rather than converting it, which would ask it the same question again.
const isWrapped = (value: any, recorded: Recorded, onRaise?: Raiser) => {
  if (!isPlainObject(value)) return false;

  const wrappers = recorded.wrappers ??= new Map();

  if (!wrappers.has(value)) {
    let refused = false;
    const keys = ownKeys(value, () => { refused = true; });

    wrappers.set(value, refused ? undefined : !!keys.length && keys.every((key) => WRAPPED.includes(key)));
  }

  const wrapped = wrappers.get(value);

  if (wrapped === undefined) raise(onRaise);

  return wrapped;
};

// A configuration layer is anything carrying entries to read. `isPlainObject`
// answers which conversion describes a value better, which is a question about
// values; a layer is read for its own entries and never converted, so neither
// a prototype nor a call signature it happens to carry decides how it
// composes.
const isLayer = (value: any) => !!value && (typeof value === 'object' || typeof value === 'function');

// The properties the layers hold under one name, over `start`, what the
// parser kept there: each contributes the entry it holds under it, and an
// entry overrides only the properties it names, so an entry that is no layer
// names none and overrides nothing. A modifier reads the composition under its
// own name, and the format's own `plural` the digits composed under `number`
// beneath it. Where a layer contributes, what leaves is a copy of the
// resolution's own, so a modifier that writes into what it was handed reaches
// neither the next placeholder nor the caller; where none does, it is `start`.
const ownSlice = (layers: any[], name: string, onRaise: Raiser | undefined, start: object) => layers.reduce((from, layer) => {
  const to = isLayer(layer) ? ownValue(layer, name, onRaise) : undefined;

  return isLayer(to) ? mergeLayer(from, to, onRaise) : from;
}, start);

// What composing a layer's slice under one name reads, read without composing
// it, for a modifier handed nothing composed: every entry is read in the order
// `ownSlice` reads it, so a getter or a proxy among the layers sees what it
// would, and a refusal reports as it would.
const readSlice = (layer: any, name: string, onRaise: Raiser) => {
  const to = isLayer(layer) ? ownValue(layer, name, onRaise) : undefined;

  if (!isLayer(to)) return;

  const keys = ownKeys(to, onRaise);

  for (let index = 0; index < keys.length; index += 1) ownValue(to, keys[index], onRaise);
};

// The names this format defines as selections — the comparisons and the plural
// selections — typed off the registry so a name that stops being a built-in
// stops compiling here. A message that writes one has asked for a selection
// while the format's own modifier answers to the name; a host that registered
// its own has replaced the format's, and whether that modifier needs options
// is its own business.
const SELECTIONS: Modifier.DefaultKeys[] = ['eq', 'ne', 'lt', 'gt', 'lte', 'gte', 'plural', 'ordinal'];

// Whether the modifier answering to a name is the selection this format
// defines under it, and not one a host registered in its place.
const isSelection = (name: string, modifier: unknown) => SELECTIONS.includes(name as Modifier.DefaultKeys) && modifier === defaultModifiers[name as Modifier.DefaultKeys];

// The properties that decide which digits a number is shown with, which are
// the ones the host's plural rules take from its number formatting so that a
// category can be asked of a number as it is shown.
const SHOWN_DIGITS = ['minimumIntegerDigits', 'minimumFractionDigits', 'maximumFractionDigits', 'minimumSignificantDigits', 'maximumSignificantDigits', 'roundingIncrement', 'roundingMode', 'roundingPriority', 'trailingZeroDisplay'];

// The digit properties the layers hold under `number`, composed per property
// over `start`, what the parser kept of them, and read name by name, so that
// nothing else `number` is configured with is read on `plural`'s account.
const shownDigitsOf = (layers: any[], onRaise: Raiser | undefined, start: object) => layers.reduce((from, layer) => {
  const entry = isLayer(layer) ? ownValue(layer, 'number', onRaise) : undefined;

  if (!isLayer(entry)) return from;

  return SHOWN_DIGITS.reduce((to, name) => {
    const value = ownValue(entry, name, onRaise);

    return value === undefined ? to : { ...to, [name]: value };
  }, from);
}, start);

// The modifier module's exports are the registry a host's table composes with.
// They are a constant of the module, so the registry is read off them once.
const builtInModifiers = ownModifiers(defaultModifiers);

// A name a message writes is asked of this Map, which holds no name of a
// message, never read as a property of a registry: an engine may keep every
// text it reads a property by, in a table a message could fill with names that
// collide. The host's table is a Map for the same reason (see `configured`).
// This mirrors `selectors.ts`.
const BUILT_IN = new Map(Object.entries(builtInModifiers));

// What a parser keeps of its defaults under one name, read once when it is
// created: its own copy of the properties the entry there holds, read as a
// placeholder of 3.x read them, and whether a read refused, which each
// placeholder that reads the name reports among its props. `kept` is whether
// a modifier of the format has been handed the copy, which then spells its
// request once.
type Slice = { own: Record<string, unknown>, refused: boolean, kept: boolean };

// `shown` is what the format's own `plural` reads under `number`, name by name,
// apart from what `number` reads, and `digits` whether that refused; `plural`
// is what it is handed where a call configures nothing, composed of both.
type Defaults = { slices: Map<string, Slice>, shown: Record<string, unknown>, digits: boolean, plural: object | undefined };

const BUILT_IN_NAMES = Object.keys(builtInModifiers);

// Counts the reads that refused, so that one reader serves every name.
class Refusals {
  count = 0;

  raised() {
    this.count += 1;
  }
}

const sliceOf = (defaults: object, name: string, refusals: Refusals): Slice | undefined => {
  const before = refusals.count;
  const entry = ownValue(defaults, name, refusals);

  if (refusals.count === before && !isLayer(entry)) return undefined;

  const own = mergeLayer(undefined, entry, refusals);

  return { own, refused: refusals.count > before, kept: false };
};

// The defaults are read under every name the registry answers to, which the
// parser fixed when it was created, and under no other: a placeholder naming
// a modifier nobody registered reports so before it composes any props. The
// layer itself is never enumerated, so what it holds beyond those names costs
// nothing.
const defaultsOf = (defaults: unknown, registered: Record<string, unknown> | undefined): Defaults | undefined => {
  if (!isLayer(defaults)) return undefined;

  const refusals = new Refusals();
  const slices = new Map<string, Slice>();
  const add = (name: string) => {
    const slice = sliceOf(defaults as object, name, refusals);

    if (slice) slices.set(name, slice);
  };

  for (let at = 0; at < BUILT_IN_NAMES.length; at += 1) add(BUILT_IN_NAMES[at]);

  for (const name in registered) if (builtInModifiers[name] === undefined) add(name);

  const before = refusals.count;
  const shown: Record<string, unknown> = {};
  const entry = registered?.plural === undefined ? ownValue(defaults, 'number', refusals) : undefined;

  if (isLayer(entry)) {
    for (let at = 0; at < SHOWN_DIGITS.length; at += 1) {
      const value = ownValue(entry, SHOWN_DIGITS[at], refusals);

      if (value !== undefined) shown[SHOWN_DIGITS[at]] = value;
    }
  }

  return { slices, shown, digits: refusals.count > before, plural: undefined };
};

// What the format's own `plural` is handed where the call configures nothing:
// `number`'s digits beneath its own slice, composed the first time it is asked
// for, from the parser's copies alone.
const pluralOf = (defaults: Defaults) => defaults.plural ??= keep(mergeLayer(defaults.shown, defaults.slices.get('plural')?.own));

// How many keys one table of an option's keys holds. A message writes the keys,
// and an engine may hash them by a function a message can compute, so keys
// hashed alike would make one table of them cost the square of their number;
// tables of a bounded size cost at most that size for each key.
const MAX_TABLE = 256;

const loweredOf = (placeholder: Placeholder, grown: Grown) => {
  const kept = placeholder.selection;
  if (typeof kept === 'object' && !Array.isArray(kept)) return kept;
  const keys = [new Map<string, number>()];
  let longest = -1;

  // A key with no lower case equals no value, so it is left out, and a
  // value longer than every key lowercased can equal none of them.
  placeholder.options.forEach(({ key }, index) => {
    const k = lowered(key);

    if (k === undefined) return;
    if (keys[keys.length - 1].size === MAX_TABLE) keys.push(new Map());

    const table = keys[keys.length - 1];

    if (!table.has(k)) table.set(k, index);
    if (k.length > longest) longest = k.length;
  });
  const table = { keys, longest };
  placeholder.selection = table;
  grown.grow(heldKeys(keys));
  return table;
};

// The option `eq` selects for a value, or -1. Lower case never shortens a
// text, so a value longer than every key lowercased is left as it is.
const equalOf = (placeholder: Placeholder, value: string, grown: Grown) => {
  const { keys, longest } = loweredOf(placeholder, grown);
  const needle = value.length > longest ? undefined : lowered(value);

  if (needle === undefined) return -1;

  // The first table to hold the key holds the first option that writes it.
  for (let at = 0; at < keys.length; at += 1) {
    const index = keys[at].get(needle);

    if (index !== undefined) return index;
  }

  return -1;
};

// A plural selection reads each key as a number. A placeholder selected once
// reads them as it searches and is only marked, in the field it already has,
// so a message resolved once keeps nothing more than it did; one selected
// again keeps what they read.
const exactOf = (placeholder: Placeholder, grown: Grown) => {
  const { selection } = placeholder;

  if (Array.isArray(selection)) return selection;

  if (selection !== 'selected-once') {
    placeholder.selection = 'selected-once';

    return undefined;
  }

  grown.grow(heldNumbers(placeholder.options.length));

  return placeholder.selection = placeholder.options.map(({ key }) => getModifierInput(key));
};

const MAX_OUTPUT_LENGTH = 100000;

const MAX_READ_LENGTH = 100000;

const MAX_CONVERSION_NODES = 100000;

// In UTF-16 code units, which a string's `length` counts: the longest string
// a 64-bit V8 holds, so that Node, Deno and Bun refuse the same serialization.
const MAX_SERIALIZED_LENGTH = 536870888;

// What a level hands up in place of a text longer than `MAX_TEXT_LENGTH`: the
// text is never built, and the marker reaches the format's own modifiers,
// which only hand it back, and the message, where it is longer than the
// output limit.
const OVERLONG: unique symbol = Symbol('overlong');

type Text = string | typeof OVERLONG;

// What a host modifier reads where the parser kept no text: a text longer
// than the parser holds raises into the modifier's containment.
const readByHost = (text: Text, closed: boolean): string => {
  if (text !== OVERLONG) return text;
  if (closed) return '';
  throw new RangeError('The text is longer than the longest string this parser holds.');
};

const MAX_REENTRY = 32;

const MAX_REPORTED_LENGTH = 120;

// The current modifier, named by the options of the placeholder it was called
// for, or by that placeholder's read where the modifier is the format's own:
// the innermost call of a modifier that has not returned, the format's
// own or a host's alike, through whatever host code runs beneath that call.
// Beside it, how many option values and defaults are being produced for a
// reader the walk does not own. Both are the module's and not a resolution's:
// what the count bounds is the host's one call stack, which every parser and
// every resolution begun inside another share. Each is put back on the way
// out of what changed it, so neither outlives a call to `resolve`.
let current: unknown;
let reentered = 0;

// What a placeholder is producing the text of, innermost first: a span for an
// option value, none for the default.
type Producing = { slot: Span | undefined, below: Producing | undefined };

// What a modifier of the format is handed: the fields of the input a host's
// modifier is handed, each text read through an accessor the class states
// once. A read is the current modifier's where the placeholder that made the
// object is the one whose modifier is current, which its own read names it
// by, and nothing but `key` and the fields of the input is an entry.
class OwnOption {
  readonly #slot: Span;

  readonly #reading: Reading;

  constructor(readonly key: string, slot: Span, reading: Reading) {
    this.#slot = slot;
    this.#reading = reading;
  }

  // The marker passes as text: only the format's own modifiers are handed
  // this, and they hand it back unread.
  get value() {
    return this.#reading.textOf(this.#slot, current === this.#reading) as string;
  }
}

class OwnInput {
  readonly #reading: Reading;

  constructor(readonly value: string, readonly options: OwnOption[], readonly props: any, readonly locale: Locale | undefined, readonly parserOptions: Parser.Options<Modifier.Key, any> | undefined, reading: Reading) {
    this.#reading = reading;
  }

  get defaultValue() {
    return this.#reading.textOf(undefined, current === this.#reading) as string;
  }
}

// A cut that would fall between the halves of a surrogate pair stops one unit
// short, so an excerpt ends on a whole character and not on an escaped half.
const cut = (value: string) => value.slice(0, (value.codePointAt(MAX_REPORTED_LENGTH - 1) ?? 0) > 0xffff ? MAX_REPORTED_LENGTH - 1 : MAX_REPORTED_LENGTH);

// `JSON.stringify` leaves a terminator it has no short escape for raw, so
// every terminator the format holds is escaped again on top of it. The ones
// it did escape are two characters by then and no longer match.
const excerpt = (value: string) => JSON.stringify(value.length > MAX_REPORTED_LENGTH ? `${cut(value)}...` : value).slice(1, -1).replace(EVERY_TERMINATOR, unicodeEscape);

// The output limit's message, naming the limit a placeholder reached: the
// output limit's own, or the text length at the message.
const outputLimited = (limit: number) => `A placeholder resolved to text this resolution has no room for, and would have carried the output past ${limit} characters, so it resolved to the empty string.`;

// The origin is a property of the code rather than of the site that reported
// it, so every code names its own here and no report site chooses one. A
// modifier that could not produce a result was handed the caller's value,
// props and locale, or is the caller's own, so what it reports is the
// payload's. A code that reached no limit names one all the same, because a
// table read by a key it does not carry answers for its prototype, and a
// report would then carry out whatever somebody else had written there.
const REPORTS: Record<Report['code'], Pick<Report, 'origin' | 'message' | 'limit'>> = {
  'unknown-modifier': { origin: 'message', message: 'A placeholder named a modifier this parser does not know.', limit: undefined },
  'failed-modifier': { origin: 'payload', message: 'A modifier could not produce a result, so the placeholder took its fallback chain.', limit: undefined },
  'missing-options': { origin: 'message', message: 'A selection was given no options to select from, so the placeholder took its fallback chain.', limit: undefined },
  'unserializable-value': { origin: 'payload', message: 'A value could not become text, so resolution read it as missing.', limit: undefined },
  'missing-locale': { origin: 'payload', message: 'A modifier that depends on a locale was given none, so the placeholder resolved to the empty string.', limit: undefined },
  'nesting-limit': { origin: 'message', message: `A placeholder was nested deeper than ${MAX_NESTING} levels, so it took its fallback chain.`, limit: MAX_NESTING },
  'output-limit': { origin: 'limit', message: outputLimited(MAX_OUTPUT_LENGTH), limit: MAX_OUTPUT_LENGTH },
  'read-limit': { origin: 'limit', message: `Resolution read more than ${MAX_READ_LENGTH} characters of value text, so this placeholder resolved to the empty string.`, limit: MAX_READ_LENGTH },
};

// An output limit other than the table's is the text length, which the
// output at the message is bounded by too.
const report = (code: Report['code'], reported: string, id: Parser.Id | undefined, onReport: Parser.OnReport | undefined, limit?: number) => {
  if (!onReport) return;

  try {
    const { origin, message, limit: tabled } = REPORTS[code];

    onReport({ code, origin, message: limit === undefined ? message : outputLimited(limit), id, limit: limit ?? tabled, text: excerpt(reported) });
  } catch {
    // Reporting is an observation, not a step of the resolution. A host whose
    // logger fails must still get its message back.
  }
};

// Version 1 of this format resolved a message by repeated substitution over
// the whole current text, so a value holding `{{` or a backslash was read back
// as message source on the next pass. Version 2 stopped, no version since
// reads any of it, and it stopped silently: such a value renders as the
// characters it spells, which is correct and is the whole point of that
// version. A catalogue being migrated wants to hear about it all the same, so
// a host may ask and nobody is told otherwise.
//
// It is not a report. The codes of section 14.3 describe defects of a
// resolution and this is none — the placeholder resolved to exactly the text
// the payload holds. The channel is separate for what it carries as well: a
// report's text is message text throughout, and this is payload text.
const suspect = (declaredText: string, placeholder: string, id: Parser.Id | undefined, onSuspectValue: Parser.OnSuspectValue | undefined) => {
  if (!onSuspectValue) return;

  const found: Parser.SuspectKind[] = [];

  if (declaredText.includes('{{')) found.push('placeholder');

  if (declaredText.includes('\\')) found.push('escape');

  if (!found.length) return;

  try {
    onSuspectValue({ found, placeholder: excerpt(placeholder), id, text: excerpt(declaredText) });
  } catch {
    // An observation, the way a report is: a host whose logger fails must
    // still get its message back.
  }
};

// A message is resolved in one walk (specification, section 5). The message's
// own text is syntax and is scanned for placeholders; what a placeholder
// resolves to is data and is never scanned again, so nesting is what the
// message spells rather than what a payload arranges (section 12).
//
// The walk is an object and its steps are methods, so a resolution allocates
// what it holds and nothing per step: a message resolved again, whose spans
// are all read, costs the walk, a reading per placeholder and the text.
const NO_MESSAGE = structure('');

class Walk {
  // What the call has converted and recognized, the tables made by the first
  // write to each.
  conversions?: Conversions;

  wrappers?: Wrappers;

  // The call's own structure, read once for the call by `resolveCall` in the
  // order a report of it names: the id first, so a read of the id that
  // refuses reports with none. The option bag's entries were read when the
  // parser was created, and are the walk's from its start.
  id: Parser.Id | undefined = undefined;

  payload: Parser.Payload | undefined = undefined;

  props: Modifier.Props | undefined = undefined;

  locale: Locale | undefined = undefined;

  registered: Map<string, Modifier.T<any, any>> | undefined = undefined;

  // The message the walk reads, set before it starts.
  message = NO_MESSAGE;

  // One scanner for the walk, made only if it reads a span no walk read
  // before: a verdict is final, so the span an opening brace derives is
  // settled once however many times the walk asks for it.
  scan: Scanner | undefined = undefined;

  // What the output carries and what the payload is read for are budgets of
  // the resolution rather than of a placeholder: each is spent by what reaches
  // it, and what one placeholder spends is gone for every placeholder after
  // it (section 13).
  output = MAX_OUTPUT_LENGTH;

  read = MAX_READ_LENGTH;

  // A modifier may keep its input past the call, and the input's accessors
  // close over this walk. Once the walk has returned they answer what it
  // already rendered, so a read after the resolution renders nothing,
  // reports nothing and runs no host code.
  closed = false;

  // The constructor only stores what it is handed: one that also reads the
  // parser's snapshot costs more than JavaScriptCore inlines a `new` of, and
  // every call, plain text included, then makes the walk out of line.
  constructor(readonly reported: string, readonly parserOptions: Parser.Options<Modifier.Key, any> | undefined, readonly onReport: Parser.OnReport | undefined, readonly defaults: Defaults | undefined, readonly onSuspectValue: Parser.OnSuspectValue | undefined, readonly recognizeWrappers: boolean) {}

  // A context entry or an entry of the option bag that refuses to be read.
  raised() {
    report('unserializable-value', this.reported, this.id, this.onReport);
  }

  scanOf() {
    return this.scan ??= scanner(this.message.source);
  }

  // What the walk reads of the message that no walk had read, counted as it
  // is read where a parser keeps the message, so the parser makes room before
  // the walk goes on; a message that made room is kept by none from then on.
  grow(by: number) {
    const { message } = this;

    if (message.keeper) message.keeper(message, by);
  }

  // A name a message writes is asked of the host's table and then of the
  // built-in registry, each a Map read by `get` (see `BUILT_IN`), never read
  // as a property, rather than the two merged anew.
  modifierFor(name: string): Modifier.T<any, any> | undefined {
    return this.registered?.get(name) ?? BUILT_IN.get(name);
  }

  // Value text is what a placeholder takes from the payload, and every
  // character of it is spent whether or not any of it reaches the output: a
  // placeholder that reads a long value and selects nothing from it has
  // still done the reading.
  readText(declared: any, reading: Reading) {
    const declaredText = typeof declared === 'string' ? declared : describedText(declared, reading, this);

    if (declaredText !== undefined) {
      this.read -= declaredText.length;
      suspect(declaredText, reading.placeholder.spelling, this.id, this.onSuspectValue);
    }

    return declaredText;
  }

  resolvePlaceholder(placeholder: Placeholder, depth: number): Text | Span {
    const { spelling, key, modifier: modifierKey, options: segments, inlineDefault } = placeholder;
    // A link that refuses to be read is not a link nobody passed. `ownValue`
    // answers nothing either way, because resolution must not throw; the
    // difference between the two is what a report is for, and the reading
    // is what reports it.
    const reading = new Reading(this, placeholder, depth);

    // The budget is tested before this placeholder reads, so one that found a
    // budget and spent it past the limit resolved all the same, and this is
    // the one that pays for it.
    if (this.read < 0) {
      report('read-limit', spelling, this.id, this.onReport);

      return '';
    }

    const entry = ownValue(this.payload, key, reading);
    // The payload's root `default` is the fallback itself, never configuration.
    // A caller that turned recognition off passes entries it did not write, so
    // an entry shaped like a wrapper is a value here and converts as one.
    const wrapped = this.recognizeWrappers && key !== 'default' ? isWrapped(entry, this, reading) : false;
    const wrapper = wrapped ? entry : undefined;
    const value = wrapper ? ownValue(wrapper, 'value', reading) : wrapped === undefined ? undefined : entry;
    const valueText = this.readText(value, reading);

    // A placeholder that names no modifier and declares no option is its
    // value, where it has one and is within the nesting limit: nothing below
    // would read, call or report anything else for it.
    if (valueText !== undefined && !modifierKey && !segments.length && depth <= MAX_NESTING) return valueText;

    reading.wrapper = wrapper;
    reading.valueText = valueText;

    // The nesting limit bounds resolution and not derivation: every
    // placeholder's span is settled before the walk starts, and what the limit
    // refuses is resolving this one. It is a defect of the message, so the
    // placeholder takes its fallback chain and the walk carries on.
    //
    // A refused placeholder calls no modifier, so the one span it can render
    // is its inline default, and every placeholder in that is refused in turn.
    // Nothing bounds how deeply a message nests those (section 12), so the
    // span is handed back for the walk to render in this placeholder's place
    // rather than rendered from here, a call deeper per level.
    if (depth > MAX_NESTING) {
      report('nesting-limit', spelling, this.id, this.onReport);

      return reading.declaredDefault() ?? inlineDefault ?? '';
    }

    const hasModifier = !!modifierKey;

    // A modifier nobody registered is a defect in the message, not a selection:
    // running `eq` in its place would render a plausible answer to a question the
    // message never asked.
    if (hasModifier && this.modifierFor(modifierKey) === undefined) {
      report('unknown-modifier', spelling, this.id, this.onReport);

      return reading.defaultText();
    }

    // A selection selects among the options a placeholder declares, so one
    // declaring none was asked to select from nothing. It is how the
    // placeholder is written that says so, which is why the report does not
    // wait on the value, and why the placeholder takes the chain as every
    // message error does, before a locale or a value is asked anything. A
    // placeholder naming no key has nothing to compare and is no selection, so
    // a selection it names was asked nothing. A host that registered its own
    // modifier under the name replaced the format's, so the placeholder asks
    // the host's modifier and is no selection either.
    if (key !== undefined && !segments.length && isSelection(modifierKey, this.modifierFor(modifierKey))) {
      report('missing-options', spelling, this.id, this.onReport);

      return reading.defaultText();
    }

    // An absent value is nothing to compare against, whatever the modifier
    // asks: the placeholder takes the fallback chain rather than measuring the
    // host's own word for absence.
    if (valueText === undefined) return reading.defaultText();

    if (!hasModifier && !segments.length) return valueText;

    const modifierName = hasModifier ? modifierKey : 'eq';
    const modifier = this.modifierFor(modifierName)!;

    const around = current;

    // Fail soft: a modifier that raises resolves its placeholder, never out of `resolve`.
    // Containment is what keeps that failure out of the caller's render path,
    // and not a reason for the caller to hear nothing about it.
    try {
      // Every layer names the modifiers it configures, and a modifier reads the
      // slice its own name holds rather than the table those layers are: what
      // one modifier is configured with is not what the next reads, and a
      // modifier nobody configured reads an object all the same.
      // Props are one input of the placeholder, however many layers and
      // properties make them up, so what refuses among them reports once.
      const propsRaised = new Once(reading);
      const { defaults, props } = this;
      const wrapperProps = ownValue(wrapper, 'props', propsRaised);
      const slice = defaults?.slices.get(modifierName);

      // What refused when the parser read its defaults is reported by each
      // placeholder that reads that name, among its props.
      if (slice?.refused) propsRaised.raised();

      // The format's own `eq` reads no props, and is handed none, so what
      // configures it is read and nothing is composed of it.
      if (modifier === defaultModifiers.eq) {
        readSlice(props, modifierName, propsRaised);
        readSlice(wrapperProps, modifierName, propsRaised);

        current = placeholder;

        const index = equalOf(placeholder, valueText, this);
        const answer = index < 0 ? reading.defaultText() : this.option(segments[index].value, depth);

        current = around;

        return answer;
      }

      // The call's layers compose over what the parser kept under the name.
      // Where neither is a layer, nothing configures the modifier, and the
      // composition is the empty one there is nothing to read for.
      const layers = isLayer(props) || isLayer(wrapperProps) ? [props, wrapperProps] : undefined;
      const beneath = slice ? slice.own : Object.create(null);
      const ownProps = layers ? ownSlice(layers, modifierName, propsRaised, beneath) : beneath;
      let modifierProps = ownProps;

      // The format's own `plural` takes its category from the number `number`
      // shows, so it is handed the digit properties composed under `number`
      // beneath its own. One a host registered reads its own name alone, like
      // any modifier a host registered.
      if (modifier === defaultModifiers.plural) {
        if (defaults?.digits) propsRaised.raised();

        if (layers) modifierProps = mergeLayer(shownDigitsOf(layers, propsRaised, defaults ? defaults.shown : {}), ownProps, propsRaised);
        else if (defaults) modifierProps = pluralOf(defaults);
      } else if (slice && ownProps === slice.own) {
        // What the parser kept is its own: a modifier a host registered may
        // write into what it is handed, so it is handed a copy, and one of the
        // format's, which writes nothing, the copy itself.
        if (modifier !== BUILT_IN.get(modifierName)) modifierProps = mergeLayer(slice.own, undefined);
        else if (!slice.kept) {
          slice.kept = true;
          keep(slice.own);
        }
      }

      // A modifier answers with a host value like any other, so it becomes text
      // by the conversion a payload entry does: an object it built stays
      // structured instead of collapsing to the host's own word for an object.
      // An answer no conversion can describe is not an answer, and neither is
      // nothing, so the placeholder takes the fallback chain — the whole of the
      // treatment a value that is not a value gets, the report included, and
      // an answer that is nothing is absent rather than undescribable.
      // The default reaches the modifier as a property it reads, not as work
      // done before it was called: a modifier that never asks leaves the chain
      // unresolved, so a link nobody consulted is never described as missing.
      // What the modifier answers with is this placeholder's result rather than
      // text it read, so it is bounded by the output limit and spends nothing
      // of the read budget.
      //
      // A selection of the format's own is the current modifier while it
      // selects and while it renders what it selected, as it is when called
      // (README, current modifier). It is handed no input, so no host code
      // holds one of its options, and the one it selects is rendered here as
      // the read the call would make of it.
      const categories = modifier === defaultModifiers.plural || modifier === defaultModifiers.ordinal ? categorized.get(modifier) : undefined;

      if (categories) {
        current = placeholder;

        const index = categories(valueText, segments, modifierProps, this.locale, exactOf(placeholder, this));
        const answer = index < 0 ? reading.defaultText() : this.option(segments[index].value, depth);

        current = around;

        return answer;
      }

      // `OwnInput` mirrors the fields of the literal a host's modifier is handed.
      const own = modifier === BUILT_IN.get(modifierName);
      const options = own ? segments.map((segment) => new OwnOption(segment.key, segment.value, reading)) : reading.optionsOf();
      const input = own
        ? new OwnInput(valueText, options, modifierProps, this.locale, this.parserOptions, reading)
        : { value: valueText, options, props: modifierProps, get defaultValue() { return readByHost(reading.textOf(undefined, current === options), reading.walk.closed); }, locale: this.locale, parserOptions: this.parserOptions };

      current = own ? reading : options;

      const answer: unknown = modifier(input);

      current = around;

      // Text describes itself, and only the format's own modifiers are handed
      // the marker, which they hand back as the text they selected.
      if (typeof answer === 'string' || answer === OVERLONG) return answer;

      return describedText(answer, reading, this) ?? reading.defaultText();
    } catch (failure) {
      current = around;

      // A built-in modifier that cannot answer says why by raising, the way a
      // host-defined one already does; a raise that says nothing is the
      // failure it has always been.
      const code = failureCode(failure) ?? 'failed-modifier';

      report(code, spelling, this.id, this.onReport);

      // A locale nobody supplied is the one failure the chain does not answer:
      // a declared default stands in for a value the modifier cannot read,
      // never for the locale it would have formatted in.
      return code === 'missing-locale' ? '' : reading.defaultText();
    }
  }

  // An option value or an inline default as the walk renders it: its text,
  // where it writes no placeholder, and otherwise the span rendered one level
  // deeper.
  option(span: Span, depth: number): Text {
    return plainText(this.message.source, this, span) ?? this.render(span, depth + 1);
  }

  // The inline default a refused placeholder hands back, rendered one level
  // deeper in the placeholder's place, onto the parts of the span it is nested
  // in. Every placeholder in it is refused in turn, and nothing bounds how
  // deeply a message nests those (section 12), so the spans are kept on a
  // stack of the walk's own rather than the host's, the way the scan keeps its
  // constructs: a message nesting them twenty thousand levels deep must not
  // take the host's call stack down with it. Each is finished before the span
  // around it carries on, so everything is read and reported in the order a
  // call per level would have read and reported it, and what they write is
  // joined once, with the span they are nested in, rather than once per level.
  // A result past the limit is nested in another, so it is never charged to
  // the output here: it reaches the output through the one around it. What
  // would carry the parts past the room the level has left is not written,
  // and the walk carries on, so everything is still read and reported; it
  // answers the text, or the marker where it is not all written.
  follow(span: Span, depth: number, room: number): Text {
    const spans = [{ ...partsOf(this.message.source, this, span), next: 0 }];
    const parts: string[] = [];
    let left = room;
    const push = (piece: Text) => {
      if (piece !== OVERLONG && piece.length <= left) {
        left -= piece.length;
        parts.push(piece);
      } else left = -1;
    };

    push(spans[0].texts[0]);

    while (spans.length) {
      const frame = spans[spans.length - 1];

      if (frame.next === frame.placeholders.length) {
        spans.pop();

        const below = spans[spans.length - 1];

        if (below) push(below.texts[below.next]);
        continue;
      }

      const resolved = this.resolvePlaceholder(frame.placeholders[frame.next], depth + spans.length - 1);

      frame.next += 1;

      if (typeof resolved !== 'object') {
        push(resolved);
        push(frame.texts[frame.next]);
      } else {
        const inner = partsOf(this.message.source, this, resolved);

        push(inner.texts[0]);
        spans.push({ ...inner, next: 0 });
      }
    }

    return left >= 0 ? parts.join('') : OVERLONG;
  }

  // A span below the message: the characters it wrote itself, with their
  // escape sequences removed, and the placeholders it wrote resolved. Each
  // option value a modifier asks for is one such span.
  //
  // A level whose text would pass `MAX_TEXT_LENGTH` stops building it and
  // hands up `OVERLONG`, but resolves every placeholder it writes, so what
  // they read and report is what a host that holds the text reads and
  // reports.
  render(span: Span, depth: number): Text {
    const { texts, placeholders } = partsOf(this.message.source, this, span);
    let text = texts[0];
    let index = 0;

    for (; index < placeholders.length; index += 1) {
      const resolved = this.resolvePlaceholder(placeholders[index], depth);
      const after = texts[index + 1];
      const piece = typeof resolved === 'object' ? this.follow(resolved, depth + 1, MAX_TEXT_LENGTH - text.length) : resolved;

      if (piece === OVERLONG || text.length + piece.length + after.length > MAX_TEXT_LENGTH) break;

      text += piece;
      text += after;
    }

    // Each step holds the text to the length, and a level that writes no
    // placeholder is held to it here.
    if (index === placeholders.length) return text.length > MAX_TEXT_LENGTH ? OVERLONG : text;

    // Past the length, nothing more of the level is written, and every
    // placeholder it writes still resolves.
    for (index += 1; index < placeholders.length; index += 1) {
      const resolved = this.resolvePlaceholder(placeholders[index], depth);

      if (typeof resolved === 'object') this.follow(resolved, depth + 1, -1);
    }

    return OVERLONG;
  }

  // The message, rendered as a span below it is, but that its own text is the
  // caller's and always renders, so it never hands up the marker.
  run(root: Span) {
    try {
      const { texts, placeholders } = partsOf(this.message.source, this, root);
      let text = texts[0];
      // How far the output limit lies beyond the text length, where the length
      // binds first at the message.
      let beyond = 0;

      // What the results may add beside the message's own text is bounded by
      // the text length too. Unescaped text is never longer than the source,
      // so below this the output limit binds first and the length is never
      // counted; above it, where the length binds first, the output is lowered
      // to it, and a result past it is told apart by how far the output limit
      // lies beyond.
      if (this.message.source.length > MAX_TEXT_LENGTH - MAX_OUTPUT_LENGTH) {
        const room = Math.max(0, texts.reduce((left, piece) => left - piece.length, MAX_TEXT_LENGTH));

        if (room < this.output) {
          beyond = this.output - room;
          this.output = room;
        }
      }

      for (let index = 0; index < placeholders.length; index += 1) {
        const resolved = this.resolvePlaceholder(placeholders[index], 1) as Text;

        // Only what the output carries is counted, and a result nested in
        // another reaches the output through the one around it, so the charge
        // is made where the walk meets the message itself and a result is
        // counted once. A placeholder of the message is within the nesting
        // limit, so it hands back no span.
        if (resolved !== OVERLONG && resolved.length <= this.output) {
          this.output -= resolved.length;

          text += resolved;
        } else report('output-limit', placeholders[index].spelling, this.id, this.onReport, resolved !== OVERLONG && resolved.length <= this.output + beyond ? MAX_TEXT_LENGTH : undefined);

        text += texts[index + 1];
      }

      return text;
    } finally {
      this.closed = true;
    }
  }
}

// What refuses among one input however many of its entries refuse, a
// placeholder's props or the registry, which reports once.
class Once {
  refused = false;

  constructor(readonly inner: { raised: () => void }) {}

  raised() {
    if (this.refused) return;
    this.refused = true;
    this.inner.raised();
  }
}

// One placeholder as the walk resolves it: what it read of the payload, and
// what its option values and its default produced.
//
// An option value is the message's own text, so it is rendered rather than
// read, and the placeholders it writes resolve one level deeper. A modifier
// asks for the options it was given when it wants them and may ask twice, so
// what a read produced is kept and not produced again, and an option the
// modifier passes over is never rendered at all, so however deeply it nests it
// costs nothing and reaches no limit. The default is kept the same way, under
// no span: its chain is walked once.
//
// A modifier may keep what it was handed, so not every read is made while the
// modifier called for this placeholder is the current one, and code beneath
// that call may read one option from inside the render of another. Either
// read stands at this placeholder's depth and not at its reader's, so the
// nesting limit does not count it: a flat message whose modifiers each read
// what the one before kept goes a level deeper per placeholder. Those are
// counted while they produce their text, and one made with `MAX_REENTRY` of
// them in progress is refused. A read of what is being produced is refused
// whatever the count and whoever makes it: it has no text yet, and producing
// it inside itself would resolve its placeholders twice. A refused read
// answers the empty string, fails nothing and is not kept, so a later read
// produces the text. A read of text already produced is none of these: it
// holds no place and answers what is kept.
class Reading {
  wrapper: any = undefined;

  valueText: string | undefined = undefined;

  produced: Map<Span | undefined, Text> | undefined = undefined;

  producing: Producing | undefined = undefined;

  built: any[] | undefined = undefined;

  constructor(readonly walk: Walk, readonly placeholder: Placeholder, readonly depth: number) {}

  raised() {
    report('unserializable-value', this.placeholder.spelling, this.walk.id, this.walk.onReport);
  }

  textOf(slot: Span | undefined, mine: boolean): Text {
    const known = this.produced?.get(slot);

    if (known !== undefined) return known;
    if (this.walk.closed) return '';

    let inside = this.producing;

    while (inside && inside.slot !== slot) inside = inside.below;

    const own = mine && !this.producing;

    if (inside || (!own && reentered >= MAX_REENTRY)) return '';

    const below = this.producing;

    this.producing = { slot, below };

    if (!own) reentered += 1;

    try {
      const { inlineDefault } = this.placeholder;
      const text = slot ? this.walk.option(slot, this.depth) : this.declaredDefault() ?? (inlineDefault ? this.walk.option(inlineDefault, this.depth) : '');

      (this.produced ??= new Map()).set(slot, text);

      return text;
    } finally {
      // Each is put back by an assignment and none by a call: the host's
      // stack may have run out under the read, and a call made on the way
      // out of it could raise in turn and leave the rest as it stood.
      this.producing = below;

      if (!own) reentered -= 1;
    }
  }

  // The walk taking this placeholder's fallback chain reads the default as
  // the modifier called for the placeholder does while it is current.
  defaultText() {
    return this.textOf(undefined, true);
  }

  // The wrapper speaks for its own value, the payload for every key it does
  // not carry, and the message only for what neither of them says. Converting
  // one costs a full serialization, so a link waits for the one before it to
  // come back empty, and the chain waits for a reader.
  //
  // A placeholder can name `default` itself, and then the chain's payload
  // link is the entry it has already read as its value. One entry is read
  // once: reading it again would describe a single value that cannot become
  // text as two, and would spend the read budget twice over.
  declaredDefault() {
    const { walk } = this;

    return walk.readText(ownValue(this.wrapper, 'default', this), this) ?? (this.placeholder.key === 'default' ? this.valueText : walk.readText(ownValue(walk.payload, 'default', this), this));
  }

  // The options a host's modifier is handed, made once for the placeholder.
  optionsOf() {
    return this.built ??= this.placeholder.options.map((segment) => hostOption(this, segment.key, segment.value));
  }
}

// An option as a host's modifier is handed it: `key` and `value` its own
// entries, the value read when it is asked for.
const hostOption = (reading: Reading, key: string, slot: Span) => ({ key, get value() { return readByHost(reading.textOf(slot, current === reading.built), reading.walk.closed); } });

// What a parser keeps of the messages it resolved, so a message resolved
// again is not read again. The bound is on what the engine holds for it, in
// bytes: each message is counted at what `heldRecord` says of it and at what
// each read of it added since (`Structure.charge`), and no count is less
// than the engine holds. `KEPT_BYTES` is all of it, the typical messages of
// `tests/data/kept.json` and a fifth more: `KEPT_SEEN` for the table of the
// texts seen once, of `SEEN` slots, and the rest for the messages kept. A
// message longer than `KEPT_LENGTH` is read for each call and never looked
// up, so a long text that changes between calls costs no lookup either, and
// neither does one holding neither `{{` nor a backslash, which is its own
// text.
const KEPT_BYTES = 22 << 20;

const SEEN = 1 << 15;

const KEPT_SEEN = 4 * SEEN + 128;

const KEPT_RECORDS = KEPT_BYTES - KEPT_SEEN;

// The first of the four slots a text's number names in a table of `length`.
const slotOf = (print: number, length: number) => {
  const mixed = Math.imul(print ^ print >>> 16, 0x85ebca6b);

  return (mixed ^ mixed >>> 13) & length - 4;
};

// A table of the texts seen once with twice the slots, each number where it
// is looked for there: a parser that sees few texts holds a small one. The
// four slots of a number are four of the eight it had with its neighbours.
const wider = (seen: Uint32Array) => {
  const wide = new Uint32Array(seen.length * 2);

  for (let index = 0; index < seen.length; index += 1) {
    const print = seen[index];

    if (print) {
      let slot = slotOf(print, wide.length);

      while (wide[slot]) slot += 1;

      wide[slot] = print;
    }
  }

  return wide;
};

const KEPT_LENGTH = 1 << 13;

// A text the caller cut from a longer one can hold all of that one alive; the
// copy kept holds its own characters alone. A joined array is laid out in one
// piece on every engine the package runs on, where a joined template is not
// on all of them, so what is cut from it is cut from the copy. A text at the
// engine's longest has no room for the character joined to it, and is held as
// it is.
const owned = (text: string) => {
  try {
    return [text, ' '].join('').slice(0, -1);
  } catch {
    return text;
  }
};

// What a compiled message hands a resolution: the structure it holds, read
// once when it was compiled.
const compiledStructure = (compiled: Structure | undefined) => compiled;

// What a parser reads of its option bag, read once when it is created: each
// slot is an own entry, and a slot that refuses to be read is absent. A
// refusal is the call's own defect rather than a placeholder's, so every
// resolution reports it as it reports a context entry that refuses, with the
// id and the message of that call; only the read is not made again. Where
// `onReport` itself refuses there is nowhere to report to, so nothing is
// remembered of it. The registry's entries are read here too, and so are the
// defaults (`defaultsOf`), and a host that changes either changes nothing; the
// registry is one input however many of its entries refuse, so it adds one
// refusal, while what refuses among the defaults is a placeholder's props.
type Configured = {
  parserOptions: Parser.Options<Modifier.Key, any> | undefined;
  onReport: Parser.OnReport | undefined;
  registered: Map<string, Modifier.T<any, any>> | undefined;
  defaults: Defaults | undefined;
  onSuspectValue: Parser.OnSuspectValue | undefined;
  recognizeWrappers: boolean;
  refused: number;
};

const configured = (parserOptions: Parser.Options<Modifier.Key, any> | undefined): Configured => {
  let refused = 0;
  const raised = () => {
    refused += 1;
  };

  const onReport: Parser.OnReport | undefined = ownValue(parserOptions, 'onReport') ?? undefined;
  const customModifiers: Modifier.CustomModifiers | undefined = ownValue(parserOptions, 'customModifiers', raised);
  const modifierDefaults: Modifier.Props | undefined = ownValue(parserOptions, 'modifierDefaults', raised);
  const onSuspectValue: Parser.OnSuspectValue | undefined = ownValue(parserOptions, 'onSuspectValue', raised) ?? undefined;
  // Recognition is on where the caller says nothing (specification, section
  // 4.1), so an entry that refuses to be read leaves it where it was and is
  // reported like every other refusal.
  const recognizeWrappers = !!(ownValue(parserOptions, 'recognizeWrappers', raised) ?? true);
  // Each entry of the registry contributes the modifier it holds and nothing
  // else: an entry that cannot be called is not one a message can name and
  // not one that shadows the name it would replace. Filtered after the
  // lookup instead, a host's bad entry would take the built-in down with it.
  const registeredModifiers = customModifiers === undefined ? undefined : ownModifiers(customModifiers, new Once({ raised }));
  // A name a message writes is looked up in a Map, not read as a property of
  // the object (see `modifierFor`): an engine may keep every text it reads a
  // property by, in a table a message could fill with names that collide. The
  // object is still what the defaults are read under, by the names the parser
  // fixed rather than by a message's.
  const registered = registeredModifiers && new Map(Object.entries(registeredModifiers));

  return { parserOptions, onReport, registered, defaults: defaultsOf(modifierDefaults, registeredModifiers), onSuspectValue, recognizeWrappers, refused };
};

// One resolution, of a message or of a compiled one: what it reads of the
// context, what it reports of the option bag, and in which order, does not
// depend on which. What it resolves is `structureFor(source)`, a function the
// parser holds rather than one made for the call.
const resolveCall = <Source>(options: Configured, reported: string, context: Parser.Context<any, any> | undefined, source: Source, structureFor: (source: Source, recorded: Recorded) => Structure | undefined) => {
  // The context is caller-supplied like the payload inside it, and is read
  // the same way: own entries only. A prototype somebody else wrote to is
  // not a context a caller passed, and a caller that passed `null` for one
  // is a caller that passed none.
  //
  // A context entry that refuses to be read is the call's own defect rather
  // than a placeholder's, and the id that would name the message is one of
  // the entries, so the message is what a report of one carries: `reported`.
  // The entries are the call's own structure, read once for the call: a pass
  // composes over what the call holds rather than asking the context again.
  // The walk holds them, and reports a refusal with the id it holds, which is
  // none while the id itself is read.
  const walk = new Walk(reported, options.parserOptions, options.onReport, options.defaults, options.onSuspectValue, options.recognizeWrappers);

  walk.id = ownValue(context, 'id', walk);
  walk.payload = ownValue(context, 'payload', walk);
  walk.props = ownValue(context, 'props', walk);
  walk.locale = ownValue(context, 'locale', walk);

  // A slot of the option bag that refused when the parser was created is
  // reported by every call, after the context and with its id, as it was
  // when each call read the bag.
  for (let refused = options.refused; refused > 0; refused -= 1) walk.raised();

  walk.registered = options.registered;
  // One value converts once, however many placeholders read it: the walk is
  // the costly step. So is one entry asked once whether it configures its
  // value, because asking enumerates it. The call is the scope — a payload
  // the host mutates between two of them must not be answered with the older
  // text.
  // Text that opens no placeholder and writes no escape is its own
  // resolution, once the call has read what every call reads.
  if (typeof source === 'string' && !source.includes('{{') && !source.includes('\\')) return source;

  const value = structureFor(source, walk);

  if (value === undefined) return '';

  // A span that holds no placeholder renders as its text, and the walk would
  // read nothing else.
  const { parts } = value.root;

  if (parts && !parts.placeholders.length) return parts.texts[0];

  walk.message = value;

  return walk.run(value.root);
};

// The message converts once, here, as a resolution would convert it, and only
// a copy of the text is held: a text cut from a longer one holds nothing of
// that one alive. It is not put among what the parser keeps, which messages
// the caller holds itself would only crowd, and it is made outside the
// parser's scope, so holding it holds nothing the parser keeps. Each
// resolution converts its payload afresh, as one of the text would, a payload
// value that is the message included.
const compiledMessage = (options: Configured, message: Parser.Value): Parser.Compiled<any> => {
  const value = text(message, {});
  const compiled = value === undefined ? undefined : structure(owned(value));
  const reported = typeof message === 'string' ? compiled?.source ?? '' : '';

  return { resolve: (context) => resolveCall(options, reported, context, compiled, compiledStructure) };
};

export const createParser: Parser.FullFactory = (parserOptions) => {
  const options = configured(parserOptions);
  // A message is kept the second time it is seen: a stream of texts that
  // never come back then pushes out none of the ones that do. A text seen
  // once leaves a number computed from its code units in one of the four
  // slots the number names, and is seen again while no other text took its
  // place: the table grows to `SEEN` slots and no further, so a text met
  // once allocates nothing past that, one whose place was taken is kept a
  // resolution later, and one that reads as seen though it was not, one
  // earlier. Where the four are taken, a text takes one by a number that
  // follows no order of the texts, so that texts resolved in turn do not take
  // each other's place for good.
  let seen: Uint32Array | undefined;
  let lone = 0;
  let marks = 0;
  let turn = 1;
  // What is kept makes room by its oldest, and a hit changes nothing, so a
  // lookup costs a lookup alone. The order is a chain of its own rather than
  // the map's, whose iterator walks past every slot a deletion left behind.
  const kept = new Map<string, Structure>();
  let oldest: Structure | undefined;
  let newest: Structure | undefined;
  let keptBytes = 0;

  // A message that made room is counted at nothing and kept by none from
  // then on, so a walk still reading it counts nothing of what it reads.
  const makeRoom = () => {
    while (keptBytes > KEPT_RECORDS && oldest) {
      const evicted = oldest;

      kept.delete(evicted.source);
      keptBytes -= evicted.charge;
      evicted.charge = 0;
      evicted.keeper = undefined;
      oldest = evicted.next;
      evicted.next = undefined;
    }

    if (!oldest) newest = undefined;
  };

  const grown = (value: Structure, by: number) => {
    value.charge += by;
    keptBytes += by;

    if (keptBytes > KEPT_RECORDS) makeRoom();
  };

  // A text that holds `{{` or a backslash, read through what is kept.
  const keptOf = (source: string) => {
    if (source.length > KEPT_LENGTH) return structure(source);

    const known = kept.get(source);

    if (known) return known;

    let print = 0x811c9dc5;

    for (let index = 0; index < source.length; index += 1) print = Math.imul(print ^ source.charCodeAt(index), 0x01000193);

    // Never zero, which is what a slot no text took holds.
    print = print >>> 0 || 1;

    // The first text a parser sees once is remembered without a table.
    if (!seen) {
      if (!lone) {
        lone = print;

        return structure(source);
      }

      // Of 64 bytes, which V8 makes among its objects: a larger one is a
      // buffer of its own, which takes a microsecond or more to make.
      seen = new Uint32Array(16);
      seen[slotOf(lone, 16)] = lone;
      marks = 1;
    }

    let slot = slotOf(print, seen.length);
    const at = seen[slot] === print ? slot : seen[slot + 1] === print ? slot + 1 : seen[slot + 2] === print ? slot + 2 : seen[slot + 3] === print ? slot + 3 : -1;

    if (at < 0) {
      if (marks > seen.length >> 2 && seen.length < SEEN) {
        seen = wider(seen);
        slot = slotOf(print, seen.length);
      }

      marks += 1;

      if (!seen[slot]) seen[slot] = print;
      else if (!seen[slot + 1]) seen[slot + 1] = print;
      else if (!seen[slot + 2]) seen[slot + 2] = print;
      else if (!seen[slot + 3]) seen[slot + 3] = print;
      else {
        marks -= 1;
        turn = Math.imul(turn, 1103515245) + 12345 | 0;
        seen[slot + (turn >>> 16 & 3)] = print;
      }

      return structure(source);
    }

    // A kept text leaves its place to one seen once.
    seen[at] = 0;
    marks -= 1;

    const fresh = structure(owned(source));

    fresh.charge = heldRecord(fresh);
    fresh.keeper = grown;
    keptBytes += fresh.charge;

    if (newest) newest.next = fresh;
    else oldest = fresh;

    newest = fresh;
    kept.set(fresh.source, fresh);

    if (keptBytes > KEPT_RECORDS) makeRoom();

    return fresh;
  };

  // Everything the format carries is text, and the message becomes text
  // before anything reads it rather than after everything has: a host that
  // wrote its message as something else gets it interpolated and unescaped
  // like any other. A message no conversion can describe is nothing to
  // resolve, the same way such a value is not a value, and that is not a
  // condition to report: a message nothing describes is a message nobody
  // wrote, and nothing behind it is read on its account. The conversion is
  // the resolution's own, so a payload value that is the message converts
  // once.
  //
  // Text converts to itself, and a call has returned a text that holds
  // neither `{{` nor a backslash before it asks for its structure, so text is
  // looked up as it is.
  const messageStructure = (message: Parser.Value, recorded: Recorded) => {
    if (typeof message === 'string') return keptOf(message);

    const value = text(message, recorded);

    if (value === undefined) return undefined;

    return !value.includes('{{') && !value.includes('\\') ? structure(value) : keptOf(value);
  };

  return {
    // A report carries the message as text where the caller wrote text,
    // because nothing has converted it yet.
    resolve: (message, context) => resolveCall(options, typeof message === 'string' ? message : '', context, message, messageStructure),
    compile: (message) => compiledMessage(options, message),
  };
};
