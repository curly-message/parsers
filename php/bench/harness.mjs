// The benchmark: what a build costs, row by row. A row is a count, a size or a
// time, and `bench/rows.mjs` of the package the command runs in lists them.
//
//   node bench/harness.mjs [--compare <dir>] [--accepted]
//
// With `--compare`, the rows of the package checked out and built at `<dir>`
// measure that build, and each is set beside the row of the same name here.
// Each side's rows read its own build, so a row survives a change to the API
// it calls. A count gates: one that grew fails the run, as do a time slower by
// over SLOWDOWN, a row gone missing, a row whose kind changed, a base whose
// rows fail to load and a row of the base that fails, unless `--accepted` says
// the change means them. Whether the base holds the package is the caller's to
// decide, and the harness takes its word: without `--compare` nothing is
// compared, as for the change that adds the package or its benchmark, and an
// empty `<dir>`, or one that does not exist or holds no `bench/rows.mjs`, is a
// path given wrong, which fails the run whatever `--accepted` says. This
// package fails the run regardless when its `bench/rows.mjs` is missing or
// fails to load, or when a row of it fails. A size that grew is flagged for
// review.
//
// A time is `slower` or `faster` where two things hold: the difference is
// significant, and it is over THRESHOLD. Any other time compared is `noise`,
// its difference beside it. Significant is what an exact Mann-Whitney test at
// 1% says of the two sides' processes, the median of each process's samples
// standing for it, since the samples of one process are not independent: the
// 99% confidence interval of the difference leaves out zero. The test alone
// would flag any difference that repeats, however small, and the threshold
// alone a row whose processes scatter. A row that would be marked is measured
// a second time, which is what the table then shows, and marked only where
// both measurements say the same: of the hundreds of rows a change leaves as
// they were, a test at 1% marks a few by chance, and hardly one twice.
//
// A count is read in READINGS processes of each side, and the lowest reading
// is the row's: what a runtime does beside the work, a garbage collection say,
// only adds to a count, and a count that grew is higher in every reading. One
// whose lowest readings are equal and whose others are not is `noise`, with
// the range they span.
//
// Each side of a row is measured in processes of its own, forked from this one
// with `--side`, so neither side's code, nor a row measured before it, shapes
// the engine the other is measured on; a row's `run` is called once in each.
// A size is read once.
// A time is per run of what the row measures, from ROUNDS pairs of processes,
// one pair after the other. The two of a pair warm up and then take turns
// sample by sample, one waiting while the other runs, so both sides see the
// same machine, and how one process happens to settle the engine widens the
// spread rather than reading as a difference. What a time row
// times may return a promise, which is awaited as part of the run; whether it
// does is read from its first call, so a synchronous one is timed by a loop
// that awaits nothing. A row that holds something open while it is measured,
// a browser say, gives it back in its `close`, which each process calls once
// the row is measured or has failed there; a process that dies fails the row,
// and takes with it what lives in it, but not a child process it started. The
// spread beside a time is for its reader and decides nothing: it leaves out the
// lowest and the highest quarter of the samples, rounded down, so that a busy
// neighbour does not widen it.
//
// A row over a child process, as a package that is not JavaScript measures
// what it ships, keeps to more. A child the row keeps open between calls is
// started in the row's `run`, ends when its standard input closes, so that it
// ends with the process measuring it however that ends, and is given back in
// the row's `close`. The child writes and flushes each reply before it reads
// the next request, since a reply left unflushed never arrives and the run
// hangs, and the row rejects a pending call once the child exits or fails to
// start, so that a child that fails fails the row. A child that runs to
// completion within `run` needs none of this. A time row that measures work
// done in a child sends that one child a batch per call, large enough that
// the round trip, tens of microseconds, is not what it measures: a process
// started per sample measures its start, some milliseconds whose spread alone
// hides a parse of 20 microseconds grown tenfold. A row that measures a
// command end to end, its start included, starts it per call.
//
// A package's name and version are read each on its own: from its
// `package.json` where that names it, and otherwise from the `name` or
// `version` its `bench/rows.mjs` exports, so a package that npm does not
// manage is measured like one it does; the table is headed by the directory's
// name where neither gives one.
//
// This file is the same in every repository of the family; change every copy
// at once.
import { fork } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { arch, platform } from 'node:os';
import { basename, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const KINDS = ['count', 'size', 'time'];
const READINGS = 4;
const ROUNDS = 6;
// The most pairs of a process of each side, of the ROUNDS * ROUNDS there are,
// that may contradict a difference for it to be significant: were the sides
// the same, 2 or fewer would in 8 of the 924 ways to deal 12 processes to two
// sides, 0.9%, and 3 or fewer in 14, 1.5%. It follows from ROUNDS and changes
// with it; fewer than 5 rounds can show no difference at 1%.
const CONTRADICTIONS = 2;
const THRESHOLD = 0.03;
const SLOWDOWN = 0.1;
const SAMPLES = ROUNDS * 5;
const SAMPLE_MS = 10;
const WARMUP_MS = 250;

const { values: args } = parseArgs({
  options: {
    compare: { type: 'string' },
    accepted: { type: 'boolean', default: false },
    side: { type: 'string' },
    row: { type: 'string' },
  },
});

const failure = (error) => ({ error: error instanceof Error ? error.message : String(error) });

const readManifest = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`its package.json could not be read: ${failure(error).error}`, { cause: error });
  }
};

// A side's name, version and rows by name, or why there are no rows to read.
const load = async (dir) => {
  const manifest = resolve(dir, 'package.json');
  const file = resolve(dir, 'bench/rows.mjs');
  let read;

  try {
    read = existsSync(manifest) ? readManifest(manifest) : undefined;

    if (!existsSync(file)) return { name: read?.name, version: read?.version };

    const { default: rows, ...exported } = await import(pathToFileURL(file).href);
    const name = read?.name ?? exported.name;
    const version = read?.version ?? exported.version;
    const named = new Map();

    for (const row of rows) {
      if (typeof row?.name !== 'string' || !row.name) throw new Error('a row has no name');
      if (!KINDS.includes(row.kind)) throw new Error(`the row \`${row.name}\` is of kind ${String(row.kind)}, not one of ${KINDS.join(', ')}`);
      if (typeof row.run !== 'function') throw new Error(`the row \`${row.name}\` has no run`);
      if (row.close !== undefined && typeof row.close !== 'function') throw new Error(`the row \`${row.name}\` has a close that is not a function`);
      if (named.has(row.name)) throw new Error(`two rows are named \`${row.name}\``);

      named.set(row.name, row);
    }

    return { name, version, rows: named };
  } catch (error) {
    return { name: read?.name, version: read?.version, ...failure(error) };
  }
};

const runs = (op, count) => {
  const start = performance.now();

  for (let index = 0; index < count; index += 1) op();

  return performance.now() - start;
};

const awaitedRuns = async (op, count) => {
  const start = performance.now();

  for (let index = 0; index < count; index += 1) await op();

  return performance.now() - start;
};

// How to time an op, and how many runs one sample takes to last at least
// SAMPLE_MS, after the engine has had WARMUP_MS to optimize what it runs in a
// process that has run nothing else.
const calibrate = async (op) => {
  const start = performance.now();
  const first = op();
  const timed = typeof first?.then === 'function' ? awaitedRuns : runs;

  await first;

  while (performance.now() - start < WARMUP_MS) await timed(op, 1);

  let count = 1;

  while ((await timed(op, count)) < SAMPLE_MS) count *= 2;

  return { timed, count };
};

const ascending = (values) => [...values].sort((a, b) => a - b);

const median = (values) => {
  const sorted = ascending(values);
  const middle = sorted.length / 2;

  return sorted.length % 2 ? sorted[Math.floor(middle)] : (sorted[middle - 1] + sorted[middle]) / 2;
};

// A side's time, from the samples of each of its processes.
const summary = (processes) => {
  const sorted = ascending(processes.flat());
  const cut = Math.floor(sorted.length / 4);

  return { value: median(sorted), low: sorted[cut], high: sorted[sorted.length - 1 - cut], medians: processes.map(median) };
};

// A side's count, from its readings: the lowest, and the highest beside it.
const lowest = (readings) => readings.find(({ error }) => error)
  ?? { value: Math.min(...readings.map(({ value }) => value)), high: Math.max(...readings.map(({ value }) => value)) };

const measure = async (row) => {
  try {
    const value = await row.run();

    if (row.kind === 'time') return typeof value === 'function' ? value : failure(new Error('a time row returns the function it times'));

    return Number.isFinite(value) ? { value } : failure(new Error(`a ${row.kind} row returns a number, not ${String(value)}`));
  } catch (error) {
    return failure(error);
  }
};

// The messages that reach one end of a channel, in order, each read once. An
// end that has gone away answers what is read after with why.
const inbox = (channel) => {
  const queued = [];
  const waiting = [];
  let gone;

  channel.on('message', (message) => (waiting.length ? waiting.shift()(message) : queued.push(message)));

  return {
    next: () => (queued.length ? Promise.resolve(queued.shift()) : gone ? Promise.resolve(gone) : new Promise((settle) => waiting.push(settle))),
    end: (reason) => {
      gone = reason;
      for (const settle of waiting.splice(0)) settle(reason);
    },
  };
};

// A side in a process of its own: the rows of the package at `dir` by name
// and kind, or, given `row`, that row. Its first message is what the row's
// `run` returned; a time row then answers `calibrate` and each `sample`, and
// every row closes on `end`.
const forkSide = (dir, row) => {
  const child = fork(fileURLToPath(import.meta.url), [`--side=${dir}`, ...(row === undefined ? [] : [`--row=${row}`])]);
  const { next, end } = inbox(child);
  const exited = new Promise((settle) => {
    const gone = (error) => {
      end(failure(error));
      settle();
    };

    child.once('exit', (code, signal) => gone(new Error(`its process exited with ${signal ?? `code ${code}`}`)));
    child.once('error', gone);
  });

  return {
    next,
    ask: (message) => {
      if (child.connected) child.send(message);

      return next();
    },
    exited,
  };
};

// What a process forked for a side does: answers the harness, then exits, so
// what a row leaves running cannot keep it alive, and exits as well once the
// harness has gone.
const serve = async (dir, name) => {
  process.on('disconnect', () => process.exit());
  if (!process.connected) process.exit();

  const { next } = inbox(process);
  const reply = (message) => new Promise((settle) => process.send(message, settle));
  const loaded = await load(dir);

  if (name === undefined) {
    await reply(loaded.rows ? { ...loaded, rows: [...loaded.rows.values()].map((row) => ({ name: row.name, kind: row.kind })) } : loaded);
    process.exit();
  }

  const row = loaded.rows?.get(name);
  const measured = row ? await measure(row) : failure(new Error(loaded.error ?? `no row is named \`${name}\``));

  await reply(typeof measured === 'function' ? { timed: true } : measured);

  for (let plan, request = await next(); !request.end; request = await next()) {
    try {
      if (request.calibrate) {
        plan = await calibrate(measured);
        await reply({});
      } else {
        // A run that is not recorded first, so the wait on the other side's
        // sample is no part of this one.
        await plan.timed(measured, plan.count);
        await reply({ sample: (await plan.timed(measured, plan.count)) / plan.count });
      }
    } catch (error) {
      await reply(failure(error));
    }
  }

  try {
    await row?.close?.();
    await reply({});
  } catch (error) {
    await reply(failure(error));
  }

  process.exit();
};

// Each side's time per run. The first pair is the processes given as `first`,
// which ran the row's `run` already, where there are any; every other pair is
// forked afresh. Within a pair the side that goes first alternates, sample by
// sample and round by round, so a drift in the machine reaches both alike.
const time = async (dirs, name, first) => {
  const results = dirs.map(() => undefined);
  const samples = dirs.map(() => []);

  for (let round = 0; round < ROUNDS; round += 1) {
    const live = [...dirs.keys()].filter((index) => !results[index]);
    const given = round === 0 && first;
    const pair = live.map((index) => (given ? first[index] : forkSide(dirs[index], name)));
    // Whether a side's reply is no failure; the first failure is its result.
    const holds = (turn, reply) => {
      if (reply.error) results[live[turn]] ??= reply;

      return !reply.error;
    };
    const order = round % 2 ? [...live.keys()].reverse() : [...live.keys()];

    if (!given) (await Promise.all(pair.map((side) => side.next()))).forEach((reply, turn) => holds(turn, reply));

    for (const turn of order) {
      if (!results[live[turn]]) holds(turn, await pair[turn].ask({ calibrate: true }));
    }

    for (let index = 0; index < SAMPLES / ROUNDS; index += 1) {
      for (const turn of index % 2 ? [...order].reverse() : order) {
        if (results[live[turn]]) continue;

        const reply = await pair[turn].ask({ sample: true });

        if (holds(turn, reply)) (samples[live[turn]][round] ??= []).push(reply.sample);
      }
    }

    (await Promise.all(pair.map((side) => side.ask({ end: true })))).forEach((reply, turn) => holds(turn, reply));
    await Promise.all(pair.map((side) => side.exited));
  }

  return results.map((result, index) => result ?? summary(samples[index]));
};

// Whether the processes of `under` are significantly faster than those of
// `over`: in how many pairs of one of each the first is no faster.
const significant = (under, over) => under.medians.reduce((sum, one) => sum + over.medians.filter((other) => one >= other).length, 0) <= CONTRADICTIONS;

const differenceOf = (base, change) => (change.value - base.value) / base.value;

// What one measurement of both sides says of a time, a failed side nothing.
const markOf = (base, change) => {
  if (base.error || change.error) return 'noise';

  const difference = differenceOf(base, change);

  if (difference > THRESHOLD && significant(base, change)) return 'slower';
  if (difference < -THRESHOLD && significant(change, base)) return 'faster';

  return 'noise';
};

// Both sides' times and what they say, measured again where the first
// measurement marks the row.
const timeBoth = async (dirs, name, first) => {
  const once = await time(dirs, name, first);
  const mark = markOf(...once);

  if (mark === 'noise') return { times: once, mark };

  const again = await time(dirs, name);

  return { times: again, mark: markOf(...again) === mark ? mark : 'noise' };
};

// Ends the sides whose rows are measured, each given with what it measured,
// and answers that, or why the row failed to close.
const settle = async (sides, measured) => {
  const closed = await Promise.all(sides.map((side) => side?.ask({ end: true })));

  await Promise.all(sides.map((side) => side?.exited));

  return measured.map((result, index) => (closed[index]?.error && !result.error ? closed[index] : result));
};

// Every row of either side: this package's in its order, then the ones only
// the base has. A row whose kind differs between the sides is measured on this
// package's side alone, since a count and a time do not compare.
const measureAll = async (dirs, change, base) => {
  const names = [...change.keys(), ...[...(base?.keys() ?? [])].filter((name) => !change.has(name))];
  const results = [];

  for (const name of names) {
    const rows = [base?.get(name), change.get(name)];
    const kind = (rows[1] ?? rows[0]).kind;
    const was = rows[0] && rows[1] && rows[0].kind !== kind ? rows[0].kind : undefined;

    if (was) rows[0] = undefined;

    const read = () => rows.map((row, index) => (row ? forkSide(dirs[index], name) : undefined));
    const sides = read();
    const first = await Promise.all(sides.map((side) => side?.next()));
    const timed = [0, 1].filter((index) => first[index]?.timed);
    const measured = await settle(sides.map((side, index) => (timed.includes(index) ? undefined : side)), first);

    let mark;

    if (timed.length === 2) {
      const both = await timeBoth(dirs, name, sides);

      measured.splice(0, 2, ...both.times);
      mark = both.mark;
    } else if (timed.length) {
      [measured[timed[0]]] = await time([dirs[timed[0]]], name, [sides[timed[0]]]);
    }

    if (kind === 'count') {
      const readings = measured.map((result) => [result]);

      for (let reading = 1; reading < READINGS; reading += 1) {
        const again = read();

        (await settle(again, await Promise.all(again.map((side) => side?.next())))).forEach((result, index) => readings[index].push(result));
      }

      for (const index of [0, 1]) measured[index] &&= lowest(readings[index]);
    }

    results.push({ name, kind, was, mark, base: measured[0], change: measured[1] });
  }

  return results;
};

const UNITS = [['s', 1e3], ['ms', 1], ['\u00b5s', 1e-3], ['ns', 1e-6]];

const duration = (ms) => {
  const [unit, size] = UNITS.find(([, size]) => ms >= size) ?? UNITS[UNITS.length - 1];

  return `${Number((ms / size).toPrecision(3))} ${unit}`;
};

const number = (value) => value.toLocaleString('en-US');

const formatted = (kind, result) => {
  if (!result) return '\u2014';
  if (result.error) return 'failed';
  if (kind === 'time') return `${duration(result.value)} (${duration(result.low)}\u2013${duration(result.high)})`;

  return `${number(result.value)}${kind === 'size' ? ' B' : ''}`;
};

// What a row's comparison says, and whether it fails the run.
const verdict = ({ kind, was, mark, base, change }, compared) => {
  if (change?.error) return { note: `failed: ${change.error}`, fatal: true };
  if (!compared) return { note: '' };
  if (!change) return { note: 'missing', gated: true };
  if (was) return { note: `was a ${was}`, gated: true };
  if (base?.error) return { note: `base failed: ${base.error}`, gated: true };
  if (!base) return { note: 'new' };

  const difference = differenceOf(base, change);
  const delta = base.value === 0 ? 'from 0' : `${change.value >= base.value ? '+' : ''}${(difference * 100).toFixed(1)}%`;

  if (kind === 'time') return { note: `${mark}, ${delta}`, gated: mark === 'slower' && difference > SLOWDOWN };

  if (change.value > base.value) return { note: `grew, ${delta}`, gated: kind === 'count' };
  if (change.value < base.value) return { note: `fell, ${delta}` };
  if (kind === 'count' && (base.high > base.value || change.high > change.value)) return { note: `noise, ${number(base.value)} to ${number(Math.max(base.high, change.high))}` };

  return { note: '' };
};

const cell = (text) => text.replaceAll('|', '\\|').replaceAll('\n', ' ');

// A side's name, version and rows by name and kind, or why there are no rows
// to read.
const list = async (dir) => {
  const listing = forkSide(dir);
  const reply = await listing.next();

  await listing.exited;

  return reply.rows ? { ...reply, rows: new Map(reply.rows.map((row) => [row.name, row])) } : reply;
};

// A column's heading, with the version of the side it holds where there is one.
const heading = (...words) => words.filter(Boolean).join(' ');

if (args.side !== undefined) await serve(args.side, args.row);

const change = await list(resolve('.'));
const lines = [`## Benchmark of ${change.name || basename(resolve('.'))}`, ''];

// Written where the table would be, so a PR's comment says why there is none.
if (!change.rows) {
  console.log([...lines, `Failed: ${change.error ? `this package's rows failed to load: ${change.error}` : 'this package has no bench/rows.mjs'}.`].join('\n'));
  process.exit(1);
}

// A path is meant from where the command was given: npm runs a workspace's
// script in the workspace and names that place in INIT_CWD.
const against = args.compare === undefined ? undefined : resolve(process.env.INIT_CWD ?? '.', args.compare);

// The caller gives a base only where it holds the package, so a base without
// rows is a path given wrong, not a change with nothing to compare. An empty
// path would resolve to the place the command was given, often this package.
const wrong = args.compare === ''
  ? '`--compare` names no base'
  : against !== undefined && !existsSync(resolve(against, 'bench/rows.mjs')) && `the base at \`${against}\` ${existsSync(against) ? 'has no bench/rows.mjs' : 'does not exist'}`;

if (wrong) {
  console.log([...lines, `Failed: ${wrong}.`].join('\n'));
  process.exit(1);
}

const base = against === undefined ? undefined : await list(against);
const compared = Boolean(base?.rows);

if (base?.error) lines.push(`The base at \`${against}\` failed to load its rows: ${base.error}`, '');
else if (compared) lines.push(`Compared with the base at \`${against}\`.`, '');

const results = await measureAll([against, resolve('.')], change.rows, base?.rows);
const verdicts = results.map((result) => verdict(result, compared));

lines.push(
  `Node ${process.version}, ${platform()} ${arch()}. A time is per run: the median of ${SAMPLES} samples from ${ROUNDS} processes, and the range of the samples without their fastest and slowest quarter. A count is the lowest of ${READINGS} readings.`,
  '',
);

if (compared) lines.push(`A time is \`slower\` or \`faster\` where two measurements in a row find it so, by a difference significant at 99% and over ${THRESHOLD * 100}%, and \`noise\` otherwise. One slower by over ${SLOWDOWN * 100}% fails.`, '');

if (compared) {
  lines.push(`| Row | Kind | ${heading('Base', base.version)} | ${heading('Change', change.version)} | |`, '|---|---|--:|--:|---|');
  results.forEach((result, index) => lines.push(`| ${cell(result.name)} | ${result.kind} | ${formatted(result.kind, result.base)} | ${formatted(result.kind, result.change)} | ${cell(verdicts[index].note)} |`));
} else {
  lines.push(`| Row | Kind | ${change.version || 'Value'} | |`, '|---|---|--:|---|');
  results.forEach((result, index) => lines.push(`| ${cell(result.name)} | ${result.kind} | ${formatted(result.kind, result.change)} | ${cell(verdicts[index].note)} |`));
}

const named = (key) => results.filter((_, index) => verdicts[index][key]).map(({ name }) => `\`${name}\``);
const rowsThat = (what, names) => `${names.length} row${names.length > 1 ? 's' : ''} ${what}: ${names.join(', ')}.`;
const fatal = named('fatal');
const gated = [...(base?.error ? ['the rows of the base'] : []), ...named('gated')];
const gatedRows = rowsThat(`grew, slowed by over ${SLOWDOWN * 100}%, went missing, changed kind or failed on the base`, gated);
const outcome = [];

if (fatal.length) outcome.push(`Failed: ${rowsThat('of this package failed', fatal)}`);
if (gated.length && !args.accepted) outcome.push(`Failed: ${gatedRows} A change that means it is accepted with \`--accepted\` (the \`bench-accepted\` label on a PR).`);

process.exitCode = outcome.length ? 1 : 0;

if (!outcome.length) outcome.push(against === undefined ? 'Passed; nothing was compared.' : 'Passed.');
if (gated.length && args.accepted) outcome.push(`Accepted: ${gatedRows}`);

console.log([...lines, '', outcome.join(' ')].join('\n'));
