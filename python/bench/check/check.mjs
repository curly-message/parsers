// The harness beside this directory, run on the rows here as CI runs it before
// a benchmark: compared with this package, run alone, and given no base, a
// base that does not exist, one without rows, one whose rows fail to load, and
// one whose package.json names no version; then on measurements written down,
// for what it says of each and which of them fail. It prints each case and the
// harness's output where one fails.
//
//   node check.mjs
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const temp = mkdtempSync(join(tmpdir(), 'bench-base-'));
let failed = 0;

// `--compare .` means this directory only where INIT_CWD, which npm sets, is
// not set.
const harness = (args, cwd = here) => {
  const { status, stdout, stderr, error } = spawnSync(process.execPath, [join(here, '..', 'harness.mjs'), ...args], {
    cwd,
    env: { ...process.env, INIT_CWD: undefined },
    encoding: 'utf8',
  });

  return { status, error, output: `${stdout ?? ''}${stderr ?? ''}`, lines: (stdout ?? '').split('\n') };
};

// The cells of the table's line that starts with `name`, if there is one.
const cells = (lines, name) => lines.find((line) => line.startsWith(`| ${name} |`))?.split('|').slice(1, -1).map((text) => text.trim());

const check = (title, args, expected, cwd) => {
  const run = harness(args, cwd);
  const missed = [...(run.error ? [`it ran: ${run.error.message}`] : []), ...expected(run).filter(([, holds]) => !holds).map(([what]) => what)];

  if (!missed.length) return console.log(`Passed: ${title}.`);

  failed += 1;
  console.log(`Failed: ${title}: expected ${missed.join('; ')}.\n\n${run.output}`);
};

// A row's measurements on the base and on the change, a value a process, and
// what the harness is to say of them: a note, and whether it fails the run
// unless accepted. The sides of a time are given as what a run takes in each
// process, in milliseconds, so that their medians and how far they overlap are
// read off here. A row one side lacks gives nothing for it, and one whose kind
// changed gives the base's as `was`. A time the first six processes of each
// side would mark takes six more, and any other row fails where more measure
// it.
const each = (value, processes = 6) => Array.from({ length: processes }, () => value);
// Processes of five samples, one sample of each far off, and between them
// one in every place: the harness records every other run, so five in turn are
// each recorded once.
const disturbed = (value, off) => Array.from({ length: 12 }, (_, process) => Array.from({ length: 5 }, (_, run) => (run === process % 5 ? off : value)));
const VERDICTS = [
  { name: 'a slowdown of 3%', kind: 'time', base: each(1000), change: each(1030), note: 'noise, +3.0%' },
  { name: 'a slowdown over 3%', kind: 'time', base: each(1000, 12), change: each(1031, 12), note: 'slower, +3.1%' },
  { name: 'a slowdown of 10%', kind: 'time', base: each(1000, 12), change: each(1100, 12), note: 'slower, +10.0%' },
  { name: 'a slowdown over 10%', kind: 'time', base: each(1000, 12), change: each(1101, 12), note: 'slower, +10.1%', gated: true },
  { name: 'a slowdown over 10% two pairs contradict', kind: 'time', base: [...each(100, 5), 111, ...each(100, 5), 111], change: [110, 110, ...each(112, 4), 110, 110, ...each(112, 4)], note: 'slower, +12.0%', gated: true },
  { name: 'a slowdown over 10% three pairs contradict', kind: 'time', base: [100, 100, 100, 100, 100, 111], change: [110, 110, 110, 114, 114, 114], note: 'noise, +12.0%' },
  { name: 'a slowdown over 10% three pairs tie', kind: 'time', base: [100, 100, 100, 100, 100, 110], change: [110, 110, 110, 114, 114, 114], note: 'noise, +12.0%' },
  { name: 'a slowdown over 10% of scattered processes', kind: 'time', base: [80, 90, 100, 100, 130, 150], change: [85, 100, 140, 140, 150, 160], note: 'noise, +40.0%' },
  { name: 'a slowdown over 10% with a sample of each process disturbed', kind: 'time', base: disturbed(100, 200), change: disturbed(112, 20), note: 'slower, +12.0%', gated: true },
  { name: 'a speed-up of 3%', kind: 'time', base: each(1000), change: each(970), note: 'noise, -3.0%' },
  { name: 'a speed-up over 3%', kind: 'time', base: each(1000, 12), change: each(969, 12), note: 'faster, -3.1%' },
  { name: 'a speed-up over 10%', kind: 'time', base: each(100, 12), change: each(88, 12), note: 'faster, -12.0%' },
  { name: 'a speed-up over 10% of scattered processes', kind: 'time', base: [85, 100, 140, 140, 150, 160], change: [80, 90, 100, 100, 130, 150], note: 'noise, -28.6%' },
  { name: 'a slowdown over 10% the second measurement does not find', kind: 'time', base: each(100, 12), change: [...each(112), ...each(100)], note: 'noise, +0.0%' },
  { name: 'a slowdown over 10% the second measurement finds a speed-up', kind: 'time', base: each(100, 12), change: [...each(112), ...each(88)], note: 'noise, -12.0%' },
  { name: 'a slowdown the second measurement finds over 10%', kind: 'time', base: each(100, 12), change: [...each(105), ...each(112)], note: 'slower, +12.0%', gated: true },
  { name: 'a slowdown the second measurement finds within 10%', kind: 'time', base: each(100, 12), change: [...each(112), ...each(105)], note: 'slower, +5.0%' },
  { name: 'a time that did not move', kind: 'time', base: each(100), change: each(100), note: 'noise, +0.0%' },
  { name: 'a count that did not move', kind: 'count', base: [5, 5, 5, 5], change: [5, 5, 5, 5], note: '' },
  { name: 'a count disturbed on the change', kind: 'count', base: [33750, 33750, 33750, 33750], change: [33752, 33752, 33750, 33752], note: 'noise, 33,750 to 33,752' },
  { name: 'a count disturbed on the base', kind: 'count', base: [33754, 33750, 33752, 33750], change: [33750, 33750, 33750, 33750], note: 'noise, 33,750 to 33,754' },
  { name: 'a count disturbed in all readings but the last', kind: 'count', base: [10, 10, 10, 10], change: [11, 11, 11, 10], note: 'noise, 10 to 11' },
  { name: 'a count that grew by 1', kind: 'count', base: [33752, 33750, 33750, 33750], change: [33751, 33753, 33751, 33751], note: 'grew, +0.0%', gated: true },
  { name: 'a count that fell', kind: 'count', base: [10, 10, 10, 10], change: [9, 9, 9, 10], note: 'fell, -10.0%' },
  { name: 'a size that grew', kind: 'size', base: [10], change: [11], note: 'grew, +10.0%' },
  { name: 'a row the base lacks', kind: 'size', change: [10], note: 'new' },
  { name: 'a row whose kind changed', kind: 'size', was: 'count', base: [10, 10, 10, 10], change: [10], note: 'was a count', gated: true },
  { name: 'a count that fails on the base', kind: 'count', base: ['broken', 10, 10, 10], change: [10, 10, 10, 10], note: 'base failed: broken', gated: true },
  { name: 'a time that fails on the base', kind: 'time', base: [100, 100, 'broken'], change: each(100), note: 'base failed: broken', gated: true },
  // Last, as the harness lists what only the base has.
  { name: 'a row gone missing', kind: 'size', base: [10], note: 'missing', gated: true },
];
const FAILING = [
  { name: 'a count that fails in its last reading', kind: 'count', base: [10, 10, 10, 10], change: [10, 10, 10, 'broken'], note: 'failed: broken' },
  { name: 'a time that fails in its last process', kind: 'time', base: each(100), change: [...each(100, 5), 'broken'], note: 'failed: broken' },
  { name: 'a time that fails in its second measurement', kind: 'time', base: each(100, 12), change: [...each(112), ...each(112, 5), 'broken'], note: 'failed: broken' },
];

// A side of `rows` in a directory of its own.
const written = (side, rows) => {
  const dir = mkdtempSync(join(temp, `${side}-`));
  const entries = rows
    .filter((row) => row[side])
    .map(({ name, kind, was, [side]: values }) => ({ name, kind: (side === 'base' && was) || kind, values }));

  mkdirSync(join(dir, 'bench'));
  writeFileSync(join(dir, 'bench', 'rows.mjs'), `import { scripted } from ${JSON.stringify(new URL('./scripted.mjs', import.meta.url).href)};\n\nexport default scripted(${JSON.stringify(entries)}, import.meta.url);\n`);

  return dir;
};

const verdicts = (title, rows, accepted, expected) => {
  const [base, change] = ['base', 'change'].map((side) => written(side, rows));

  check(title, ['--compare', base, ...(accepted ? ['--accepted'] : [])], (run) => [
    ...rows.map(({ name, note }) => [`${name} to say \`${note}\``, cells(run.lines, name)?.[4] === note]),
    ...expected(run),
  ], change);
};

const COUNTED = 'the processes the time row ran in';

try {
  check('compared with this package', ['--compare', '.'], ({ status, lines }) => [
    ['exit 0', status === 0],
    ['the heading to name bench-check', lines.includes('## Benchmark of bench-check')],
    ['the base and the change to read 0.0.0', cells(lines, 'Row')?.slice(2, 4).join() === 'Base 0.0.0,Change 0.0.0'],
    ['the base to be named by its path', lines.includes(`Compared with the base at \`${realpathSync(here)}\`.`)],
    ['12 processes on each side, or 24 where the row was measured twice', ['12,12', '24,24'].includes(cells(lines, COUNTED)?.slice(2, 4).join())],
    ['a pass', lines.includes('Passed.')],
  ]);

  check('run alone', [], ({ status, lines }) => [
    ['exit 0', status === 0],
    ['no base', !lines.some((line) => line.startsWith('Compared with'))],
    ['6 processes', cells(lines, COUNTED)?.[2] === '6'],
    ['a pass that compared nothing', lines.includes('Passed; nothing was compared.')],
  ]);

  const missing = join(temp, 'missing');
  const rowless = join(temp, 'rowless');
  const broken = join(temp, 'broken');
  const unversioned = join(temp, 'unversioned');

  mkdirSync(rowless);
  writeFileSync(join(rowless, 'package.json'), JSON.stringify({ name: 'bench-check', version: '0.0.0', type: 'module' }));
  mkdirSync(join(broken, 'bench'), { recursive: true });
  writeFileSync(join(broken, 'bench', 'rows.mjs'), 'throw new Error(\'a base that fails to load\');\n');
  mkdirSync(join(unversioned, 'bench'), { recursive: true });
  copyFileSync(join(here, 'bench', 'rows.mjs'), join(unversioned, 'bench', 'rows.mjs'));
  writeFileSync(join(unversioned, 'package.json'), JSON.stringify({ name: 'bench-check', type: 'module' }));

  for (const accepted of [[], ['--accepted']]) {
    check(`given no base${accepted.length ? ', accepted' : ''}`, ['--compare', '', ...accepted], ({ status, lines }) => [
      ['exit 1', status === 1],
      ['no base to be named', lines.includes('Failed: `--compare` names no base.')],
      ['no row to run', !cells(lines, COUNTED)],
    ]);

    check(`given a base that does not exist${accepted.length ? ', accepted' : ''}`, ['--compare', missing, ...accepted], ({ status, lines }) => [
      ['exit 1', status === 1],
      ['the base to be missing', lines.includes(`Failed: the base at \`${missing}\` does not exist.`)],
      ['no row to run', !cells(lines, COUNTED)],
    ]);

    check(`given a base without rows${accepted.length ? ', accepted' : ''}`, ['--compare', rowless, ...accepted], ({ status, lines }) => [
      ['exit 1', status === 1],
      ['the base to have no rows', lines.includes(`Failed: the base at \`${rowless}\` has no bench/rows.mjs.`)],
      ['no row to run', !cells(lines, COUNTED)],
    ]);
  }

  check('given a base whose rows fail to load', ['--compare', broken], ({ status, lines }) => [
    ['exit 1', status === 1],
    ['the base to be named by its path', lines.includes(`The base at \`${broken}\` failed to load its rows: a base that fails to load`)],
    ['a failure the label accepts', lines.some((line) => line.startsWith('Failed: 1 row grew,'))],
  ]);

  check('given a base whose rows fail to load, accepted', ['--compare', broken, '--accepted'], ({ status, lines }) => [
    ['exit 0', status === 0],
    ['an accepted pass', lines.includes('Passed. Accepted: 1 row grew, slowed by over 10%, went missing, changed kind or failed on the base: the rows of the base.')],
  ]);

  check('given a base whose package.json names no version', ['--compare', unversioned], ({ status, lines }) => [
    ['exit 0', status === 0],
    ['the base to read 0.0.0', cells(lines, 'Row')?.[2] === 'Base 0.0.0'],
    ['a pass', lines.includes('Passed.')],
  ]);

  const names = (rows) => rows.map(({ name }) => `\`${name}\``).join(', ');
  const gated = VERDICTS.filter((row) => row.gated);
  const gatedRows = `${gated.length} rows grew, slowed by over 10%, went missing, changed kind or failed on the base: ${names(gated)}.`;
  const failingRows = `Failed: ${FAILING.length} rows of this package failed: ${names(FAILING)}.`;

  verdicts('given measurements some of which fail', VERDICTS, false, ({ status, lines }) => [
    ['exit 1', status === 1],
    ['the rows that failed to be named', lines.some((line) => line.startsWith(`Failed: ${gatedRows} A change that means it`))],
  ]);

  verdicts('given measurements some of which fail, accepted', VERDICTS, true, ({ status, lines }) => [
    ['exit 0', status === 0],
    ['the rows accepted to be named', lines.includes(`Passed. Accepted: ${gatedRows}`)],
  ]);

  verdicts('given measurements none of which fails', VERDICTS.filter((row) => !row.gated), false, ({ status, lines }) => [
    ['exit 0', status === 0],
    ['a pass', lines.includes('Passed.')],
  ]);

  verdicts('given rows of this package that fail', [...FAILING, ...gated], false, ({ status, lines }) => [
    ['exit 1', status === 1],
    ['every row that failed to be named', lines.some((line) => line.startsWith(`${failingRows} Failed: ${gatedRows}`))],
  ]);

  verdicts('given rows of this package that fail, accepted', [...FAILING, ...gated], true, ({ status, lines }) => [
    ['exit 1', status === 1],
    ['the rows that failed and the ones accepted to be named', lines.includes(`${failingRows} Accepted: ${gatedRows}`)],
  ]);
} finally {
  rmSync(temp, { recursive: true, force: true });
}

process.exitCode = failed ? 1 : 0;
