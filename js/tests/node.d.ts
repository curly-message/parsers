// What `kept.ts` takes from Node's modules, which Bun and Deno implement too:
// the package depends on no declarations of them.
declare module 'node:crypto' {
  export const createHash: (algorithm: string) => { update: (data: Uint8Array) => { digest: (encoding: 'hex') => string } };
}

declare module 'node:fs' {
  export const readFileSync: (path: URL) => Uint8Array;
}

declare module 'node:v8' {
  export const setFlagsFromString: (flags: string) => void;
  export const getHeapStatistics: () => { used_heap_size: number };
}

declare module 'node:vm' {
  export const runInNewContext: (code: string) => unknown;
}
