import { appendFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// The rows of a side whose measurements are written down, so that what the
// harness says of them is the same on every machine: each entry a row's name,
// kind and values, a value for each process that measures it, in order. Each
// process notes itself in a file beside `url`, the module that exports the
// rows, and takes the value after the ones taken before it. A time's value is
// how many milliseconds a run moves the clock the harness reads, which stands
// still otherwise, so no time passes; or a list of them, which the runs of the
// process take in turn. A value that is a string is the error the row fails
// with.
export const scripted = (entries, url) => entries.map(({ name, kind, values }, index) => ({ name, kind, run: () => {
  const taken = fileURLToPath(new URL(`./taken-${index}`, url));

  appendFileSync(taken, '.');

  const value = values[readFileSync(taken, 'utf8').length - 1];

  if (value === undefined) throw new Error(`more than ${values.length} processes measured it`);
  if (typeof value === 'string') throw new Error(value);
  if (kind !== 'time') return value;

  const steps = [value].flat();
  let now = 0;
  let run = 0;

  performance.now = () => now;

  return () => {
    now += steps[run % steps.length];
    run += 1;
  };
} }));
