import { describe, expect, it } from 'vitest';
import { createParser, Modifier, Report } from '@curly-message/parser';

// The texts in here run to hundreds of megabytes, so they are a file of their
// own: a worker runs one file's tests in sequence, and what one of them holds
// is given back before the next starts. No timeouts: each case asserts
// lengths and reports, not how long building a quarter of a gigabyte takes.

// The parser's text length, in the UTF-16 code units a string's `length`
// counts, spelled out rather than read from the source: a length derived
// from the constant it is meant to pin would move along with it.
const L = 268435440;
// The longest string a 64-bit V8 holds, where a text past it raised.
const M = 536870888;

const resolved = (message: string, payload: Record<string, unknown>, customModifiers?: Record<string, Modifier.T>) => {
  const reports: Report[] = [];
  const output = createParser({ customModifiers, onReport: (report) => { reports.push(report); } }).resolve(message, { payload });

  // The length rather than the text: a mismatch prints a number here and a
  // quarter of a gigabyte anywhere else.
  return { output: output.length > 100 ? output.length : output, reports: reports.map(({ code, limit, text }) => `${code}/${limit}/${text}`) };
};

describe('the text length', () => {
  it('at the message, a result that would carry the output past the length resolves to nothing', () => {
    const reports: Report[] = [];
    const output = createParser({ onReport: (report) => { reports.push(report); } })
      .resolve(`${'b'.repeat(L - 30)}{{x}}{{y}}{{w}}`, { payload: { x: 'c'.repeat(30), y: 'd', w: 'c'.repeat(100001) } });

    // `x` fills the length exactly, `y` is one unit past it, and `w` is past
    // the output limit, which is tested first.
    expect(output.length).toBe(L);
    expect(output.endsWith(`b${'c'.repeat(30)}`)).toBe(true);
    expect(reports.map(({ code, limit, text }) => `${code}/${limit}/${text}`)).toEqual([`output-limit/${L}/{{y}}`, 'output-limit/100000/{{w}}']);
    expect(reports[0].message).toBe(`A placeholder resolved to text this resolution has no room for, and would have carried the output past ${L} characters, so it resolved to the empty string.`);
  }, 0);
  it('the message\'s own text renders past the length', () => {
    expect(resolved(`${'b'.repeat(L + 10)}{{x}}`, { x: 'c' })).toEqual({ output: L + 10, reports: [`output-limit/${L}/{{x}}`] });
  }, 0);
  it('a level past the length is still read and reported', () => {
    expect(resolved('{{a; default:{{x}}bbbbbbbbbb{{q:zz}};}}after', { x: 'c'.repeat(M - 5) })).toEqual({
      output: 'after',
      reports: ['read-limit/100000/{{q:zz}}', 'output-limit/100000/{{a; default:{{x}}bbbbbbbbbb{{q:zz}};}}'],
    });
  }, 0);
  it('the result that carries a level past the length is past the output limit', () => {
    expect(resolved('{{a; default:bbbbbbbbbb{{x}};}}after', { x: 'c'.repeat(M - 5) })).toEqual({
      output: 'after',
      reports: ['output-limit/100000/{{a; default:bbbbbbbbbb{{x}};}}'],
    });
  }, 0);

  describe('an option the format\'s own selection hands back', () => {
    const message = '{{v:gt; 0:{{x}}bbbbbbbbbb; default:D;}}';
    const at = (length: number) => resolved(message, { v: 1, x: 'c'.repeat(length) });
    const refused = { output: '', reports: [`output-limit/100000/${message}`] };

    it('past the length, resolves as one longer than the output limit', () => {
      expect(at(M - 5)).toEqual(refused);
    }, 0);
    // An option of exactly the length is built, and one unit more is not:
    // the answer is the same either way.
    it('of exactly the length is past the output limit', () => {
      expect(at(L - 10)).toEqual(refused);
    }, 0);
    it('one unit past the length is past it alike', () => {
      expect(at(L - 9)).toEqual(refused);
    }, 0);
  });

  it('an inline default past the length, refused by the nesting limit, is still read and reported', () => {
    const wrap = (inner: string, depth: number): string => depth === 0 ? inner : `{{a${depth}; default:${wrap(inner, depth - 1)};}}`;
    const message = `${wrap('{{z}}bbbbbbbbbb{{q:zz}}', 10)}after`;
    const { output, reports } = resolved(message, { z: { value: 1, default: 'c'.repeat(M - 5) } });

    // The placeholders nested past the limit are `a2`, `a1`, `z` and `q`,
    // which the read limit refuses first, and `a10` carries the level.
    expect(output).toBe('after');
    expect(reports.map((report) => report.slice(0, report.indexOf('/{{')))).toEqual([
      'nesting-limit/8',
      'nesting-limit/8',
      'nesting-limit/8',
      'read-limit/100000',
      'output-limit/100000',
    ]);
    expect(reports[3]).toBe('read-limit/100000/{{q:zz}}');
  }, 0);
  it('a default past the length is produced once', () => {
    const message = '{{v:gt; 0:A; default:{{q:zz}}{{x}}bbbbbbbbbb;}}';

    expect(resolved(message, { v: -1, x: 'c'.repeat(M - 5) })).toEqual({
      output: '',
      reports: ['unknown-modifier/undefined/{{q:zz}}', `output-limit/100000/${message}`],
    });
  }, 0);

  describe('a custom modifier reading an option past the length', () => {
    const message = '{{v:mod; 0:{{x}}bbbbbbbbbb; default:D;}}';
    const read = (length: number) => {
      let kept: { options: Modifier.ModifierOption[] } | undefined;
      const mod: Modifier.T = (input) => {
        kept = input;

        return input.options[0].value;
      };
      const answer = resolved(message, { v: 1, x: 'c'.repeat(length) }, { mod });

      const later = kept!.options[0].value;

      return { ...answer, later: later.length > 100 ? later.length : later };
    };
    const failed = { output: 'D', reports: [`failed-modifier/undefined/${message}`], later: '' };

    it('past what the host holds, fails, and a kept read answers nothing', () => {
      expect(read(M - 5)).toEqual(failed);
    }, 0);
    it('past the length, fails alike', () => {
      expect(read(L - 5)).toEqual(failed);
    }, 0);
  });

  // A text the message writes as it is reads as one the same length its
  // placeholders write: both are past the length, or neither is.
  describe('a custom modifier reading a text the message writes past the length', () => {
    type Input = Parameters<Modifier.T>[0];
    const reading = (read: (input: Input) => string) => (text: string, payload: Record<string, unknown>) => {
      let kept: Input | undefined;
      const mod: Modifier.T = (input) => {
        kept = input;

        return `${read(input).length}`;
      };
      const { output, reports } = resolved(text, { v: 1, ...payload }, { mod });
      const later = read(kept!);

      return { output, reports: reports.map((line) => line.slice(0, line.indexOf('/'))), later: later.length > 100 ? later.length : later };
    };

    it('as an option, fails as the same option its placeholders write does', () => {
      const read = reading((input) => input.options[0].value);

      expect(read(`{{v:mod; 0:${'p'.repeat(L + 1)}; default:D;}}`, {})).toEqual({ output: 'D', reports: ['failed-modifier'], later: '' });
      expect(read('{{v:mod; 0:{{x}}p; default:D;}}', { x: 'p'.repeat(L) })).toEqual({ output: 'D', reports: ['failed-modifier'], later: '' });
    }, 0);
    it('as a default, fails as the same default its placeholders write does', () => {
      const read = reading((input) => input.defaultValue);
      const refused = { output: '', reports: ['failed-modifier', 'output-limit'], later: '' };

      expect(read(`{{v:mod; default:${'p'.repeat(L + 1)};}}`, {})).toEqual(refused);
      expect(read('{{v:mod; default:{{x}}p;}}', { x: 'p'.repeat(L) })).toEqual(refused);
    }, 0);
    it('of exactly the length, is read whole', () => {
      const read = reading((input) => input.options[0].value);

      expect(read(`{{v:mod; 0:${'p'.repeat(L)};}}`, {})).toEqual({ output: `${L}`, reports: [], later: L });
    }, 0);
  });

  // An engine's replacement by a pattern keeps every match in one array, which
  // a text of more escape sequences than that array holds ends the process.
  it('a text of more escape sequences than an engine\'s array holds unescapes', () => {
    expect(resolved(`${'\\{'.repeat(70_000_000)}{{y}}`, { y: 'q' })).toEqual({ output: 70_000_001, reports: [] });
  }, 0);
  // The scan records a verdict for every opening pair it is asked about, and
  // each brace of a run opens one: a message of the length asks about more
  // positions than an engine's `Map` holds (2^24 in V8).
  it('a message of the length, each code unit opening a pair, resolves', () => {
    expect(resolved(`${'{'.repeat(L - 6)} {{y}}`, { y: 'q' })).toEqual({ output: L - 4, reports: [] });
  }, 0);
  it('a message of more positions than a `Map` holds reads no verdict off the prototype', () => {
    const proto = Object.prototype as any;
    const message = `{{y}}${'{'.repeat(2 ** 24)} {{y}}`;

    for (const [name, value] of [['0', 3], ['0', -1], ['1', 9]] as const) {
      proto[name] = value;

      try {
        expect(resolved(message, { y: 'q' })).toEqual({ output: 2 ** 24 + 3, reports: [] });
      } finally {
        delete proto[name];
      }
    }
  }, 0);
});

// `İ` (U+0130) is the one character whose lower case is longer than itself.
describe('the lower case of a text', () => {
  // Past the length already, so it has no lower case and is not searched for one.
  const long = () => 'İ'.repeat(268435445);

  it('`eq` matches no key with a value whose lower case would pass the length', () => {
    expect(resolved('{{v:eq; a:A; default:D;}}', { v: long() })).toEqual({ output: 'D', reports: [] });
  }, 0);
  it('`ne` selects the first key for a value whose lower case would pass the length', () => {
    expect(resolved('{{v:ne; a:A; default:D;}}', { v: long() })).toEqual({ output: 'A', reports: [] });
  }, 0);
  it('`eq` passes over a key whose lower case would pass the length', () => {
    expect(resolved(`{{v:eq; ${long()}:A; default:D;}}`, { v: 'a' })).toEqual({ output: 'D', reports: [] });
  }, 0);
  it('`ne` selects a key whose lower case would pass the length', () => {
    expect(resolved(`{{v:ne; ${long()}:A; b:B;}}`, { v: 'a' })).toEqual({ output: 'A', reports: [] });
  }, 0);
  it('a key and a value whose lower case is exactly the length still match', () => {
    const half = 'İ'.repeat(L / 2);

    expect(resolved(`{{v:eq; ${half}:A; default:D;}}`, { v: half })).toEqual({ output: 'A', reports: [] });
  }, 0);
  it('a key and a value longer than half the length whose lower case is exactly the length still match', () => {
    const text = `aa${'İ'.repeat(L / 2 - 1)}`;

    expect(resolved(`{{v:eq; ${text}:A; default:D;}}`, { v: text })).toEqual({ output: 'A', reports: [] });
  }, 0);

  describe('a key and a value whose lower case is one unit past the length', () => {
    const half = () => 'İ'.repeat(L / 2 + 1);

    it('are not equal under `eq`', () => {
      const text = half();

      expect(resolved(`{{v:eq; ${text}:A; default:D;}}`, { v: text })).toEqual({ output: 'D', reports: [] });
    }, 0);
    it('differ under `ne`', () => {
      const text = half();

      expect(resolved(`{{v:ne; ${text}:A; b:B;}}`, { v: text })).toEqual({ output: 'A', reports: [] });
    }, 0);
  });

  it('lower case lengthens `İ` alone, by one unit, and shortens nothing', () => {
    const changed: string[] = [];

    for (let point = 0; point <= 0x10ffff; point += 1) {
      const character = String.fromCodePoint(point);
      const grows = point === 0x130 ? 1 : 0;

      for (const text of [character, `a${character}a`, `A${character}A`, `A${character}`]) {
        if (text.toLowerCase().length !== text.length + grows) changed.push(`${point.toString(16)} in ${JSON.stringify(text)}`);
      }
    }

    expect(changed).toEqual([]);
  });
});
