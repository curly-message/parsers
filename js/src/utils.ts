import type { Report } from './types';

/**
 * The format's `line-term` production (SPEC.md section 6, note 1): the four
 * code points a placeholder holds in no position. Every rule that reads the
 * set reads it from here, so an amendment moves one list rather than four.
 * Written as escapes: a literal terminator is invisible to review and to a
 * diff.
 */
export const LINE_TERM = ['\u000a', '\u000d', '\u2028', '\u2029'];

// The ladder `ago` climbs, each step a multiple of the one below it. A `format`
// naming a unit `Intl` knows but this ladder does not climb is one the
// modifier refuses, so the ladder is also what `Modifier.AgoUnit` accepts as a
// format, read straight off this list. It lives here rather than
// beside `ago` because `Modifier.DefaultKeys` is the modifier module's
// exports: a table exported there would be typed as a modifier name.
export const AGO_LADDER = [
  { key: 'second', multiplier: 1000 },
  { key: 'minute', multiplier: 60 },
  { key: 'hour', multiplier: 60 },
  { key: 'day', multiplier: 24 },
  { key: 'week', multiplier: 7 },
  { key: 'month', multiplier: 13 / 3 },
  { key: 'year', multiplier: 12 },
] as const satisfies readonly { key: Intl.RelativeTimeFormatUnit, multiplier: number }[];

/**
 * A code point as the four-digit escape a JSON string carries, which is how
 * both a regular expression source and a diagnostic excerpt name one.
 */
export const unicodeEscape = (character: string) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`;

// The whitespace class SPEC.md section 6 enumerates: the line terminators and
// twenty-one code points besides, each a single code unit.
const WHITESPACE = new Set([
  ...LINE_TERM,
  '\u0009', '\u000b', '\u000c', '\u0020', '\u00a0', '\u1680',
  '\u2000', '\u2001', '\u2002', '\u2003', '\u2004', '\u2005', '\u2006', '\u2007', '\u2008', '\u2009', '\u200a',
  '\u202f', '\u205f', '\u3000', '\ufeff',
].map((character) => character.charCodeAt(0)));

/** Whether the code unit at `index` is in the whitespace class. */
export const isBlankAt = (value: string, index: number) => WHITESPACE.has(value.charCodeAt(index));

// A whole text is tested in one native scan for a unit outside the class,
// which a long run of padding reaches the end of faster than a lookup per unit.
const NON_BLANK = new RegExp(`[^${[...WHITESPACE].map((unit) => unicodeEscape(String.fromCharCode(unit))).join('')}]`);

/**
 * Whether text carries nothing outside the whitespace class SPEC.md section 6
 * enumerates and forbids substituting. The host's own notion is no substitute
 * anyway: it is defined over a live Unicode general category and has changed
 * membership before.
 */
export const isBlank = (value: string) => !NON_BLANK.test(value);

const TERMINATOR_CLASS = `[${LINE_TERM.map(unicodeEscape).join('')}]`;

// The terminators as the code units the scan compares, read off the same
// list: a table indexed by code unit, so the test of an ordinary character is
// one bounded load.
const TERMINATOR_CODES = LINE_TERM.map((character) => character.charCodeAt(0));

const TERMINATOR_UNITS = new Uint8Array(Math.max(...TERMINATOR_CODES) + 1).map((_, unit) => (TERMINATOR_CODES.includes(unit) ? 1 : 0));

const isTerminatorUnit = (unit: number) => unit < TERMINATOR_UNITS.length && TERMINATOR_UNITS[unit] === 1;

const BACKSLASH = 0x5c;

const COLON = 0x3a;

const SEMICOLON = 0x3b;

const OPEN_BRACE = 0x7b;

const CLOSE_BRACE = 0x7d;

/**
 * Where the escape sequence opening at `index` ends. A backslash consumes the
 * character after it (section 7), and a character outside the basic plane is
 * written as two code units, so the pair is claimed whole rather than cut in
 * half. Every scan that steps over a sequence reads its extent here, so the
 * rule has one implementation and not one per scanner.
 */
export const escapeEnd = (value: string, index: number, to: number) => (index + 2 < to && value.codePointAt(index + 1)! > 0xffff ? index + 3 : index + 2);

/**
 * Every line terminator in a text at once, for a diagnostic that escapes them
 * all. It reads the same list the scanner does, so amending `line-term`
 * reaches both.
 */
export const EVERY_TERMINATOR = new RegExp(TERMINATOR_CLASS, 'g');

// Which part of a placeholder the scan is inside. Only a value admits a
// nested placeholder (SPEC.md section 6, note 10), so the scan carries the
// part to know whether a `{{` it meets opens one or refuses the construct.
type Part = 'key' | 'modifier' | 'option-key' | 'option-value';

// What a scan records of each opening pair it was asked about: where the
// placeholder opening there ends, `-1` where none derives, nothing where the
// scan has not asked.
type Verdicts = {
  get: (open: number) => number | undefined,
  set: (open: number, close: number) => unknown,
};

// A `Map` holds at most 2^24 entries in V8, so it holds a verdict for every
// position of a message up to that length and no longer.
const MAP_POSITIONS = 2 ** 24;
// How many positions one page of a longer message's record holds, as a power
// of two.
const PAGE_BITS = 12;
const PAGE_MASK = (1 << PAGE_BITS) - 1;

/**
 * The record of a message longer than a `Map` has positions for, kept by
 * position a page at a time, each made when a verdict first falls in it, so a
 * long text that opens few placeholders costs a few pages rather than a slot
 * for every code unit. A page is a typed array, whose storage lies outside the
 * heap a runtime limits and takes four bytes a position, and where `0`, never
 * a close, is a position not asked about. The list of pages is filled, since a
 * read of a hole in an array falls through to `Array.prototype`.
 */
const paged = (length: number): Verdicts => {
  const pages: (Int32Array | undefined)[] = new Array(Math.ceil(length / (PAGE_MASK + 1))).fill(undefined);

  return {
    get: (open) => pages[open >>> PAGE_BITS]?.[open & PAGE_MASK] || undefined,
    set: (open, close) => {
      const page = pages[open >>> PAGE_BITS] ??= new Int32Array(Math.min(PAGE_MASK + 1, length - (open & ~PAGE_MASK)));

      page[open & PAGE_MASK] = close;
    },
  };
};

/**
 * Reads one message for the placeholders it derives. It is scoped to that
 * message because it records what it has decided, and a verdict belongs to a
 * message and a position rather than to the parser.
 */
export type Scanner = {
  /** Where a complete placeholder opening at `open` ends, or nothing. */
  end: (open: number) => number | undefined,
  /**
   * Where the next placeholder opening at or after `from` opens and ends, or
   * nothing. The search stops at `to`, so a span of the message is read for
   * what it holds rather than for what follows it.
   */
  next: (from: number, to: number) => [number, number] | undefined,
};

/**
 * A scanner for one message.
 *
 * A backslash consumes the character after it, so a brace an escape claimed is
 * text rather than half of a delimiter, and a placeholder holds no line
 * terminator in any position. The scan compares code units, every character
 * it acts on being one. Both delimiters are two characters, so the scan reads
 * one unit ahead, and `charCodeAt` answers `NaN` past the end of the message,
 * which is no delimiter.
 *
 * A verdict is final (section 6, note 11): whether a placeholder derives at a
 * position is a function of the message and that position alone, so an answer
 * is recorded and never recomputed. That record is what keeps the scan linear
 * in the length of the message — note 7 has the scan resume one code point
 * past a brace that opened nothing, so the attempts overlap, and without the
 * record a message that nests deeply costs time growing faster than any
 * polynomial in its length.
 */
export const scanner = (value: string): Scanner => {
  const length = value.length;
  const verdict: Verdicts = length <= MAP_POSITIONS ? new Map<number, number>() : paged(length);

  const end = (open: number) => {
    const known = verdict.get(open);

    if (known !== undefined) return known < 0 ? undefined : known;

    // An explicit stack rather than recursion: nesting is not otherwise
    // limited (section 6, note 10), and a message twenty thousand levels deep
    // must not take the host's call stack down with it. The construct being
    // read is held in locals, and the stack holds the ones around it.
    const stack: { open: number, part: Part }[] = [];
    let from = open;
    let index = open + 2;
    let part: Part = 'key';
    // Every construct still open when the scan dies is one whose closing pair
    // never arrived, so each of them derives nothing.
    const refuse = () => {
      stack.forEach((frame) => verdict.set(frame.open, -1));
      verdict.set(from, -1);

      return undefined;
    };

    for (;;) {
      if (index >= length) return refuse();

      const unit = value.charCodeAt(index);

      if (unit === BACKSLASH) {
        if (index + 1 < length && isTerminatorUnit(value.charCodeAt(index + 1))) return refuse();

        index = escapeEnd(value, index, length);
        continue;
      }

      if (unit === SEMICOLON) {
        part = 'option-key';
        index += 1;
        continue;
      }

      if (unit === COLON) {
        // The first colon of a part is its separator and a later one is
        // content (section 6, notes 3 and 4), so a part only ever moves on.
        if (part === 'key') part = 'modifier';
        else if (part === 'option-key') part = 'option-value';

        index += 1;
        continue;
      }

      if (unit === OPEN_BRACE && value.charCodeAt(index + 1) === OPEN_BRACE) {
        // A `{{` in a value must open a complete placeholder or the construct
        // around it does not derive at all; anywhere else it opens none, so
        // the construct around it does not derive either (note 10).
        if (part !== 'option-value') return refuse();

        const nested = verdict.get(index);

        if (nested !== undefined) {
          if (nested < 0) return refuse();

          index = nested;
          continue;
        }

        stack.push({ open: from, part });
        from = index;
        index += 2;
        part = 'key';
        continue;
      }

      if (unit === CLOSE_BRACE && value.charCodeAt(index + 1) === CLOSE_BRACE) {
        const close = index + 2;

        verdict.set(from, close);

        const around = stack.pop();

        if (!around) return close;

        from = around.open;
        part = around.part;
        index = close;
        continue;
      }

      if (isTerminatorUnit(unit)) return refuse();

      index += 1;
    }
  };

  const next = (from: number, to: number): [number, number] | undefined => {
    for (let index = from; index < to; index += 1) {
      const unit = value.charCodeAt(index);

      if (unit === BACKSLASH) {
        index = escapeEnd(value, index, to) - 1;
        continue;
      }

      // Both braces belong to the span: a placeholder that derives inside one
      // closes inside it, so a lone brace at the end opens nothing.
      if (unit !== OPEN_BRACE || index + 1 >= to || value.charCodeAt(index + 1) !== OPEN_BRACE) continue;

      const close = end(index);

      // The braces a refused construct opened are text, and the scan resumes
      // at the very next code point rather than past the pair (note 7).
      if (close !== undefined) return [index, close];
    }

    return undefined;
  };

  return { end, next };
};

// The syntax reserves a colon, a semicolon, either brace, a backslash and
// whitespace, which `isBlank` answers for. A backslash writes any of them as
// text; before anything else it is text itself, so a Windows path and a
// regular expression survive as typed.
const RESERVED = /[:;{}\\]/;

/**
 * Whether a backslash in front of this character cancels a structural meaning
 * rather than denoting itself (SPEC.md section 7). Both readings are escape
 * sequences; they differ in what removing one leaves behind.
 */
export const cancels = (character: string) => RESERVED.test(character) || isBlank(character);

// How many pieces of an unescaped text are joined at once. A replacement by a
// pattern keeps every match in one array, and V8 ends the process where a
// message writes more sequences than that array holds; text built a piece at a
// time holds a node per piece until it is read.
const UNESCAPED_BATCH = 4096;

/**
 * Text as the format reads it, with every escape sequence it claims resolved.
 * Every sequence opens with a backslash, so text holding none is returned as
 * it is rather than searched. A sequence that cancels a meaning drops its
 * backslash; any other is text, the character after it included, and the
 * search resumes past that character, which is never a backslash where the
 * sequence claims a pair.
 */
export const unesc = (value: any) => {
  if (typeof value !== 'string' || !value.includes('\\')) return value;

  const pieces: string[] = [];
  let text = '';
  let from = 0;

  for (let at = value.indexOf('\\'); at !== -1 && at + 1 < value.length; at = value.indexOf('\\', at + 2)) {
    if (!cancels(value[at + 1])) continue;

    pieces.push(value.slice(from, at));
    from = at + 1;

    if (pieces.length === UNESCAPED_BATCH) {
      text += pieces.join('');
      pieces.length = 0;
    }
  }

  pieces.push(value.slice(from));

  return text + pieces.join('');
};

/**
 * The span between `from` and `to` with its blank padding dropped, empty at
 * `from` where the span is padding throughout. Whitespace an escape sequence
 * claims is text, not padding around it.
 *
 * Only the padding is read, from either end: an option value is a span that
 * holds every placeholder nested in it, so reading the whole span at each
 * level would read a message nested n levels deep n times over.
 */
export const trimmed = (value: string, from: number, to: number): [number, number] => {
  let start = from;

  while (start < to && isBlankAt(value, start)) start += 1;

  if (start === to) return [from, from];

  let end = to;

  // A blank is text where a backslash consumes it, which is where an odd run
  // of them inside the span precedes it. Every blank is one code unit, so it
  // is never the second half of a pair a sequence claims.
  while (end > start && isBlankAt(value, end - 1)) {
    let run = 0;

    while (end - 2 - run >= from && value[end - 2 - run] === '\\') run += 1;

    if (run % 2) break;

    end -= 1;
  }

  return [start, end];
};

/**
 * The spans between `from` and `to` that `separator` divides, passing over
 * every occurrence an escape sequence claims and every one a nested
 * placeholder writes (SPEC.md section 6, note 5). There is always one span: a
 * range the separator does not occur in is itself.
 *
 * `end` is the scanner's, and a caller that has none passes none: a key, a
 * modifier name and an option key hold no placeholder (note 10), so a range
 * inside one is divided by escapes alone.
 */
export const separated = (value: string, from: number, to: number, separator: ';' | ':', end?: Scanner['end']): [number, number][] => {
  const parts: [number, number][] = [];
  const unit = separator.charCodeAt(0);
  let start = from;

  for (let index = from; index < to; index += 1) {
    const at = value.charCodeAt(index);

    if (at === BACKSLASH) { index = escapeEnd(value, index, to) - 1; continue; }

    if (end && at === OPEN_BRACE && value.charCodeAt(index + 1) === OPEN_BRACE) {
      const close = end(index);

      if (close !== undefined && close <= to) { index = close - 1; continue; }
    }

    if (at === unit) {
      parts.push([start, index]);
      start = index + 1;
    }
  }

  return [...parts, [start, to]];
};

/** A span with its blank padding dropped, unescaped: a name as it answers. */
const named = (value: string, from: number, to: number) => {
  const [start, end] = trimmed(value, from, to);

  return { empty: start === end, name: unesc(value.slice(start, end)) as string };
};

/** An option a placeholder declares, with its value left as a span to read. */
export type Segment = {
  /** The option key, padding dropped and escapes removed. */
  key: string,
  /**
   * Where the value is written, padding dropped. A segment that states no
   * value stands for its own key (section 9.4), so the span is the key's.
   * It is a span and not text because a value is message text: it may hold a
   * placeholder, and reading it is work the modifier asks for rather than
   * work collecting it does (section 9.4).
   */
  value: [number, number],
};

/**
 * What a placeholder declares: the payload key it names, the modifier it
 * names, the options it carries and the default it states inline. Every name
 * arrives unescaped, because a name answers to itself rather than to the
 * spelling a message needed to write it. Every value arrives unread.
 *
 * Reading a placeholder is the same work whether it is being resolved or only
 * described, so resolution and extraction read it here.
 */
export const parsePlaceholder = (message: string, open: number, close: number, end: Scanner['end']): { key?: string, modifier: string, options: Segment[], inlineDefault?: [number, number] } => {
  const [declaration, ...segments] = separated(message, open + 2, close - 2, ';', end);
  // The selector's colon is the first one no escape claims, and everything
  // after it is the modifier name (section 6, note 3).
  const [declaredKey] = separated(message, declaration[0], declaration[1], ':');
  const declaredName = named(message, declaredKey[0], declaredKey[1]);
  const declaredModifier = named(message, Math.min(declaredKey[1] + 1, declaration[1]), declaration[1]);

  const options: Segment[] = [];
  let inlineDefault: [number, number] | undefined;

  segments.forEach(([from, to]) => {
    const [declaredOptionKey] = separated(message, from, to, ':', end);
    const optionKey = named(message, declaredOptionKey[0], declaredOptionKey[1]).name;
    // The first colon is the separator and every later one is value. An
    // option that names no value at all stands for itself; one that ends
    // at its colon declares the empty string.
    const declaredValue: [number, number] = declaredOptionKey[1] < to ? [declaredOptionKey[1] + 1, to] : declaredOptionKey;
    const value = trimmed(message, declaredValue[0], declaredValue[1]);

    if (!optionKey) return;

    // `default` is reserved in lowercase, so both gates read the same
    // spelling and a segment is either the inline default or an option.
    if (inlineDefault === undefined && optionKey === 'default') inlineDefault = value;

    if (optionKey !== 'default') options.push({ key: optionKey, value });
  });

  return { key: declaredName.empty ? undefined : declaredName.name, modifier: declaredModifier.name, options, inlineDefault };
};

/**
 * A span of a message as resolution reads it: where it runs, and what it
 * holds once a resolution has rendered it. An option value no resolution has
 * asked for is never read at all.
 */
export type Span = { from: number, to: number, parts?: Parts };

/**
 * The text a span writes itself, its escape sequences removed, around the
 * placeholders it holds: one text more than placeholders.
 */
type Parts = { texts: string[], placeholders: Placeholder[] };

/** A placeholder as resolution reads it, its option values left as spans. */
export type Placeholder = {
  spelling: string,
  key?: string,
  modifier: string,
  options: { key: string, value: Span }[],
  inlineDefault?: Span,
  /**
   * What a selection of the format keeps of the option keys, for the one
   * modifier the placeholder names: `eq`'s tables of each key lowercased, to
   * the first option of the table holding it, with the longest of those, built
   * on its first comparison; or each key read as a number by a plural selection, built on
   * its second selection and marked on its first.
   */
  selection: { keys: Map<string, number>[], longest: number } | (number | undefined)[] | 'selected-once' | undefined,
};

/**
 * What a message's text decides about its resolution, and nothing a payload,
 * a locale or the options decide: every resolution of the text reads it, and
 * none changes it but by reading more of it.
 */
export type Structure = {
  source: string,
  root: Span,
  /**
   * What a parser that keeps the structure counts it at, in bytes, and zero
   * where none keeps it: `structure` and every read of a span say what they
   * made, at no less than an engine holds for it.
   */
  charge: number,
  /** The structure a parser kept next. */
  next: Structure | undefined,
  /**
   * Where the parser that keeps the structure counts what a read of it adds,
   * and `undefined` where none keeps it.
   */
  keeper: ((kept: Structure, by: number) => void) | undefined,
};

const NO_PLACEHOLDERS: Placeholder[] = [];

/**
 * A message's structure, its spans read when a resolution first asks. A
 * message holding no `{{` opens no placeholder, so its parts are known from
 * the start: its text, with its escape sequences removed.
 */
export const structure = (source: string): Structure => ({
  source,
  root: source.includes('{{') ? { from: 0, to: source.length } : { from: 0, to: source.length, parts: { texts: [unesc(source)], placeholders: NO_PLACEHOLDERS } },
  charge: 0,
  next: undefined,
  keeper: undefined,
});

const spanOf = ([from, to]: [number, number]): Span => ({ from, to });

// What an engine holds for each piece of a structure, in bytes, at the most
// among the engines the package runs on: V8 with pointers of eight bytes,
// and a text of two bytes a character. A text cut from the message is a view
// of it from `CUT` characters on and a copy below; a name, and a text an
// escape sequence was removed from, is counted as a copy at any length. An
// array grown by `push` has room for half as many entries again and 16 more.
const HELD_TEXT = 16;
const HELD_VIEW = 32;
const CUT = 13;
const HELD_SPAN = 40;
// The parts of a span, the room the span gains to point at them, and the
// array of its texts.
const HELD_PARTS = 40 + 40 + 32;
const HELD_ARRAY = 32 + 16;
const HELD_PLACEHOLDER = 72 + 32 + 16;
const HELD_OPTION = 40 + HELD_SPAN;
// An entry of a `Map`, at a quarter full, where the table is at its emptiest.
const HELD_ENTRY = 112;
// An empty `Map` and what points at it.
const HELD_TABLE = 40 + 32 + 152;

const copied = (length: number) => (length ? HELD_TEXT + 8 + 2 * length : 0);

const cut = (length: number) => (length < CUT ? copied(length) : HELD_VIEW);

// The copy `owned` makes of a message, one character longer than it, and the
// view of the copy that leaves the character out.
const heldSource = (length: number) => HELD_VIEW + copied(length + 1);

/**
 * What an engine holds for a message a parser keeps and has read no span of:
 * its entry among the kept, its texts and the structure.
 */
export const heldRecord = ({ source, root: { parts } }: Structure) => HELD_ENTRY + heldSource(source.length) + 64 + HELD_SPAN + (parts ? HELD_PARTS + 24 + copied(parts.texts[0].length) : 0);

/** What an engine holds for the tables `eq` keeps of a placeholder's keys. */
export const heldKeys = (tables: Map<string, number>[]) => {
  let held = 0;

  for (const keys of tables) {
    held += HELD_TABLE;

    for (const key of keys.keys()) held += HELD_ENTRY + copied(key.length);
  }

  return held;
};

/** What an engine holds for the numbers a plural selection keeps of a placeholder's keys. */
export const heldNumbers = (count: number) => HELD_ARRAY + 32 * count;

// A text read off `length` characters of the message: a view or a copy where
// nothing was removed from them, a copy where an escape sequence was.
const heldText = (text: string, length: number) => (text.length === length ? cut(length) : copied(text.length));

const heldPlaceholder = ({ key, modifier, options, inlineDefault }: Placeholder, length: number) => {
  let held = HELD_PLACEHOLDER + cut(length) + copied(key?.length ?? 0) + copied(modifier.length) + (inlineDefault ? HELD_SPAN : 0) + (options.length ? 16 : 0);

  for (const option of options) held += HELD_OPTION + 8 + copied(option.key.length);

  return held;
};

// Read for a parser that keeps the message, what the parts hold is counted
// through `grown`; read for none, nothing is.
const read = (source: string, scan: Scanner, { from, to }: Span, grown: Grown | undefined): Parts => {
  const texts: string[] = [];
  const placeholders: Placeholder[] = [];
  let at = from;
  let held = HELD_PARTS;

  for (let match = scan.next(at, to); match; match = scan.next(at, to)) {
    const [open, close] = match;
    const { key, modifier, options, inlineDefault } = parsePlaceholder(source, open, close, scan.end);
    const text = unesc(source.slice(at, open));
    const placeholder: Placeholder = {
      spelling: source.slice(open, close),
      key,
      modifier,
      options: options.map((option) => ({ key: option.key, value: spanOf(option.value) })),
      inlineDefault: inlineDefault && spanOf(inlineDefault),
      selection: undefined,
    };

    texts.push(text);
    placeholders.push(placeholder);
    if (grown) held += heldText(text, open - at) + heldPlaceholder(placeholder, close - open);
    at = close;
  }

  const last = unesc(source.slice(at, to));

  if (!placeholders.length) {
    if (grown) grown.grow(held + heldText(last, to - at) + 24);

    return { texts: [last], placeholders: NO_PLACEHOLDERS };
  }

  texts.push(last);
  if (grown) grown.grow(held + heldText(last, to - at) + 2 * (HELD_ARRAY + 8 * (16 + texts.length + (texts.length >> 1))));

  return { texts, placeholders };
};

/**
 * What a resolution adds to a structure it reads more of, counted as
 * `Structure.charge` counts.
 */
export type Grown = { grow: (by: number) => void };

/**
 * What holds a resolution's scanner, made the first time it is asked for, and
 * what it read is counted in where a parser keeps the message it reads.
 */
export type Scanned = Grown & { scanOf: () => Scanner, message: Structure };

/**
 * What a span holds, read off the message the first time a resolution asks.
 * The scanner is the resolution's own, asked for only then: a verdict is a
 * function of the message alone, so two resolutions that read two spans of
 * one message agree on every placeholder either derives.
 */
export const partsOf = (source: string, scan: Scanned, span: Span): Parts => span.parts ??= read(source, scan.scanOf(), span, scan.message.keeper && scan);

/**
 * The text of a span that writes no placeholder, or `undefined` where it
 * writes one or is longer than `MAX_TEXT_LENGTH`: what most option values a
 * selection reads come to, answered without the walk that renders the rest
 * and holds a text to the length.
 */
export const plainText = (source: string, scan: Scanned, span: Span) => {
  const { texts, placeholders } = partsOf(source, scan, span);

  return placeholders.length || texts[0].length > MAX_TEXT_LENGTH ? undefined : texts[0];
};

const { getOwnPropertyDescriptor } = Object;

/**
 * What hears that a read refused: a function, or an object whose `raised`
 * says so, which a caller holding one for many reads makes once rather than a
 * closure per read.
 */
export type Raiser = (() => void) | { raised: () => void };

export const raise = (onRaise: Raiser | undefined) => {
  if (typeof onRaise === 'function') onRaise();
  else onRaise?.raised();
};

/**
 * A target's own enumerable entry under a key, or nothing. Section 4's value
 * conversion reads by enumerability already, so every read the parser makes
 * reads by it: an entry `Object.defineProperty` left hidden is not one the
 * format carries, wherever it sits.
 *
 * A read that raises answers nothing too — resolution must not throw — but a
 * caller that can tell the difference between an entry nobody passed and one
 * that refused to be read says so through `onRaise`.
 */
export const ownValue = (target: any, key?: PropertyKey, onRaise?: Raiser) => {
  try {
    // The descriptor is asked for as `propertyIsEnumerable` asks, once and of
    // the target alone, through a call the engine makes without leaving
    // optimized code; the entry is then read as before, so a getter or a
    // proxy's `get` answers what it would.
    return key !== undefined && !!target && getOwnPropertyDescriptor(target, key)?.enumerable ? target[key] : undefined;
  } catch {
    raise(onRaise);

    return undefined;
  }
};

/**
 * The names a target carries of its own. Enumerating them reads the target as
 * surely as reading one does, so a target that refuses the question answers
 * nothing and says so the same way.
 */
export const ownKeys = (target: any, onRaise?: Raiser) => {
  if (!target) return [];

  try {
    return Object.keys(target);
  } catch {
    raise(onRaise);

    return [];
  }
};

export const mergeLayer = (base: any, override: any, onRaise?: Raiser) => {
  // A null prototype takes `__proto__` as an own key instead of routing the
  // name through the prototype setter, and the merged layer keeps that
  // prototype on the way out: whatever reads it — a host formatter, a modifier
  // — then answers for the entries it was configured with and for no others.
  const output: Record<string, any> = Object.create(null);

  ownKeys(base, onRaise).forEach((name) => { output[name] = ownValue(base, name, onRaise); });

  ownKeys(override, onRaise).forEach((name) => {
    const to = ownValue(override, name, onRaise);

    // A name the override sets to `undefined` names nothing, like one it omits.
    if (to === undefined) return;

    output[name] = to;
  });

  return output;
};

/**
 * The modifiers a registry holds. An entry that is not one registers nothing:
 * it takes no name of its own and shadows no modifier the layer beneath it
 * holds under that name. A name no layer holds a modifier under is a name
 * nobody registered, which is what a message writing it reads.
 */
export const ownModifiers = (registry: any, onRaise?: Raiser) => {
  const output: Record<string, any> = Object.create(null);

  ownKeys(registry, onRaise).forEach((name) => {
    const entry = ownValue(registry, name, onRaise);

    if (typeof entry === 'function') output[name] = entry;
  });

  return output;
};

/**
 * Why a modifier could not answer, in the vocabulary a report is written in. A
 * built-in modifier says so by raising, the way a host-defined one already
 * does, and the parser reads the code off the raise. It never leaves the
 * parser.
 */
export class ModifierFailure extends Error {
  constructor(readonly code: Report['code']) {
    super(code);
  }
}

/**
 * The code a raise carries, where the raise is one of the parser's own. A
 * modifier may raise anything at all — an object that raises again at the mere
 * question of what it is included — so nothing is one of the answers.
 */
export const failureCode = (raised: any): Report['code'] | undefined => {
  try {
    return raised instanceof ModifierFailure ? raised.code : undefined;
  } catch {
    return undefined;
  }
};

// The locale and the options are the caller's to vary, so a table keeps at
// most `FORMATTERS` requests, the oldest making room, and none with a part or a
// key longer than the bounds below.
const FORMATTERS = 256;

const SPELLED_PART = 64;

const SPELLED_KEY = 1024;

const SPELLED_TYPES = ['string', 'number', 'boolean', 'undefined'];

// A constructor the host did not build in can answer for state of its own as
// well — a polyfill loads a locale's data after it is installed — so a table
// is kept only for a constructor this module found in place when it loaded,
// and only where it and its prototype's methods print as native code, which a
// polyfill's do not, whether or not a Proxy or a binding wraps it.
const HOST: unknown[] = typeof Intl === 'object' ? [Intl.NumberFormat, Intl.DateTimeFormat, Intl.RelativeTimeFormat, Intl.PluralRules] : [];

const sourceOf = Reflect.get(Function.prototype, 'toString');

const NATIVE = /\{\s*\[native code\]\s*\}\s*$/;

const isNative = (value: unknown) => typeof value === 'function' && NATIVE.test(sourceOf.call(value));

const formatters = new WeakMap<object, Map<string, object> | undefined>();

const hosted = (Constructor: object) => {
  try {
    return HOST.includes(Constructor) && isNative(Constructor) && isNative((Constructor as { prototype?: { resolvedOptions?: unknown } }).prototype?.resolvedOptions);
  } catch {
    return false;
  }
};

const tableFor = (Constructor: object) => {
  if (!formatters.has(Constructor)) formatters.set(Constructor, hosted(Constructor) ? new Map() : undefined);

  return formatters.get(Constructor);
};

// A request is spelled only where every part is a primitive the host reads
// without running code: an object is converted on every build, and a kept
// formatter would have converted it once. Each value goes in with its type,
// and a number by its own text, since JSON writes `NaN` and both infinities
// as `null`. The joined key is never shorter than the parts measured here, so
// a request past the bound is refused before it is joined.
//
// The parts are pushed after those `parts` holds, `size` code units long.
// Options a parser kept are spelled once for every locale, from none: their
// key is the locale's spelling and theirs joined, the one the same request
// composed for a call is spelled with.
const spelledParts = (parts: unknown[], options: Record<string, unknown>, size: number) => {
  for (const name of Object.keys(options)) {
    const value = options[name];

    if (name.length > SPELLED_PART || (value !== null && !SPELLED_TYPES.includes(typeof value))) return undefined;

    const text = String(value);

    size += name.length + text.length;

    if (text.length > SPELLED_PART || size > SPELLED_KEY) return undefined;

    parts.push(name, value === null ? 'null' : typeof value, typeof value === 'number' ? text : value);
  }

  return parts;
};

const isSpelledLocale = (locale: unknown): locale is string => typeof locale === 'string' && locale.length <= SPELLED_PART;

const bounded = (key: string) => key.length > SPELLED_KEY ? undefined : key;

const spelled = (locale: string, options: Record<string, unknown>) => {
  const parts = spelledParts([locale], options, locale.length);

  return parts && bounded(JSON.stringify(parts));
};

// What follows the locale in the key of kept options, `]` where there are none.
const spelledOptions = (options: Record<string, unknown>) => {
  const parts = spelledParts([], options, 0);

  return parts && (parts.length ? `,${JSON.stringify(parts).slice(1)}` : ']');
};

// The formatter kept under `key`, or built and kept there. `shared` options
// are another request's too, and the constructor is handed a copy of them.
const keptFormatter = <T extends object>(Constructor: new (locale: any, options: any) => T, locale: unknown, options: Record<string, unknown>, key: string | undefined, shared: boolean): T => {
  const table = key === undefined ? undefined : tableFor(Constructor);

  if (key === undefined || table === undefined) return new Constructor(locale, shared ? mergeLayer(undefined, options) : options);

  const kept = table.get(key);

  if (kept) return kept as T;

  const built = new Constructor(locale, shared ? mergeLayer(undefined, options) : options);

  if (table.size >= FORMATTERS) table.delete(table.keys().next().value!);

  table.set(key, built);

  return built;
};

/**
 * The host formatter `Constructor` builds for a locale and options, kept for
 * later requests spelled alike while its table holds it. A request the host
 * refuses raises and is never kept, and the constructor is the one read at
 * the call, so one installed later is the one asked, and asked every time.
 *
 * A request a modifier states as a constant of its own is named by `plain`,
 * and is the modifier's to share: a constructor is handed a copy made for the
 * build, on a null prototype like every request the parser composes, so it
 * reads nothing inherited and what it writes ends with the call.
 */
export const formatter = <T extends object>(Constructor: new (locale: any, options: any) => T, locale: unknown, options: Record<string, unknown>, plain?: string): T => {
  if (!isSpelledLocale(locale)) return keptFormatter(Constructor, locale, options, undefined, plain !== undefined);

  // A constant is spelled by its name, which no spelled request starts with.
  const key = plain === undefined ? spelled(locale, options) : `${plain}\u0000${locale}`;

  return keptFormatter(Constructor, locale, options, key, plain !== undefined);
};

// The request a modifier of the format builds from props the parser kept, and
// its options' spelling: `null` where a property is one the host runs code to
// read, or the request is too long to keep, and the request is then built for
// every placeholder, as it is from props the parser did not keep.
type Request = { options: Record<string, unknown> | undefined, spelling: string | null | undefined };

const requests = new WeakMap<object, Request>();

/** Marks props as the parser's own, which nothing writes to once they are kept. */
export const keep = <T extends object>(props: T): T => {
  requests.set(props, { options: undefined, spelling: undefined });

  return props;
};

const isPrimitive = (props: object) => {
  for (const name in props) {
    const value = (props as Record<string, unknown>)[name];

    if (value !== null && !SPELLED_TYPES.includes(typeof value)) return false;
  }

  return true;
};

/**
 * The host formatter for the request `build` makes of a modifier's props.
 * Props the parser kept make one request however many placeholders read
 * them, so it is built and spelled once for them.
 */
export const requested = <T extends object>(Constructor: new (locale: any, options: any) => T, locale: unknown, props: object, build: (props: object) => Record<string, unknown>): T => {
  const kept = requests.get(props);

  if (kept === undefined) return formatter(Constructor, locale, build(props));

  if (kept.spelling === undefined) {
    kept.options = isPrimitive(props) ? build(props) : undefined;
    kept.spelling = (kept.options && spelledOptions(kept.options)) ?? null;
  }

  if (kept.spelling === null) return formatter(Constructor, locale, build(props));

  return keptFormatter(Constructor, locale, kept.options!, isSpelledLocale(locale) ? bounded(`[${JSON.stringify(locale)}${kept.spelling}`) : undefined, true);
};

/**
 * The index of the option a plural selection of the format selects for a
 * value, or -1 where it selects none, by the modifier it is the body of: what
 * the walk asks in place of calling that modifier. `exact` is each key read as
 * a number, where the caller kept them.
 */
export const categorized = new WeakMap<object, (value: string, options: readonly { key: string }[], props: object, locale: unknown, exact?: readonly (number | undefined)[]) => number>();

/**
 * The number a formatting modifier will format, by the host's own conversion.
 * A value that does not convert is one the modifier cannot format — the
 * placeholder resolves to the fallback chain instead.
 */
export const getModifierInput = (value: any) => {
  // `+''` is `0`, so blank text would otherwise format as a number nobody wrote.
  if (typeof value === 'string' && isBlank(value)) return undefined;

  const input = +value;

  return Number.isFinite(input) ? input : undefined;
};

/**
 * The timestamp the `date` modifier will format. Numeric text is a timestamp
 * already; anything else is left to the host's own `Date` parsing, so an ISO
 * string and the form `String(new Date())` writes both read as dates.
 */
export const getDateInput = (value: any) => {
  const timestamp = getModifierInput(value);

  if (timestamp !== undefined) return timestamp;

  const parsed = Date.parse(value);

  return Number.isNaN(parsed) ? undefined : parsed;
};

/** How many placeholders deep a message resolves, the outermost one counted. */
export const MAX_NESTING = 8;

// In UTF-16 code units, which a string's `length` counts: the longest string
// a 32-bit V8 holds, so that Node, Deno and Bun answer alike on every machine.
export const MAX_TEXT_LENGTH = 268435440;

// `toLowerCase` lengthens a text by one code unit for each U+0130 and changes
// the length of nothing else, and V8 ends the process rather than raise where
// its result passes the longest string it holds. A text whose lower case
// would be longer than the parser holds has none, and equals no other.
export const lowered = (text: string): string | undefined => text.length > MAX_TEXT_LENGTH / 2 ? loweredLong(text) : text.toLowerCase();

// Only a text longer than half the length can have a lower case past it, so
// the count is kept out of the comparison every shorter text makes.
const loweredLong = (text: string): string | undefined => {
  let length = text.length;
  let at = length > MAX_TEXT_LENGTH ? -1 : text.indexOf('\u0130');

  // From the first U+0130 on, one code unit at a time: a search for each
  // occurrence costs several times as much where most of the text is U+0130.
  for (; at !== -1 && at < text.length && length <= MAX_TEXT_LENGTH; at += 1) {
    if (text.charCodeAt(at) === 0x130) length += 1;
  }

  return length > MAX_TEXT_LENGTH ? undefined : text.toLowerCase();
};
