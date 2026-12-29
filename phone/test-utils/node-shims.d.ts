// Jest runs in Node, but this app has no @types/node: declare only what the tests touch so the
// TypeScript compiler stays quiet without adding a dependency.
declare module 'fs' {
  export function readFileSync(path: string, encoding: string): string;
}
declare module 'path' {
  export function join(...parts: string[]): string;
}
declare const __dirname: string;
