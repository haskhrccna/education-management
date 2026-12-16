#!/usr/bin/env node
// Builds the API as one file that runs in a Supabase Edge Function (Deno).
//
//   node scripts/build-edge.mjs [outFile]
//
// Needs `deno` on PATH and `prisma generate` already run. The default output
// is supabase/functions/api/server.js at the repo root, which
// supabase/functions/api/index.ts imports. That file is generated, so it is
// git-ignored and rebuilt by the deploy workflow.
//
// Five things are done on top of `deno bundle`:
//  1. --minify, which also makes the bundler set NODE_ENV to "production"
//     (without it the bundle hard-codes "development" and asks pino for a
//     pretty-print worker that cannot start on the edge).
//  2. A two-line banner that defines __filename/__dirname, which some
//     CommonJS packages (swagger-ui-express) read at load time.
//  3. Prisma's query compiler (a .wasm file it normally reads from disk next
//     to the generated client) is embedded as base64, because the function
//     cannot rely on that folder existing.
//  4. Reads of process.pid get a fallback. Supabase Edge Functions have no
//     process id (process.pid is undefined, and Deno won't let it be
//     redefined), and Prisma calls process.pid.toString(36) when it loads.
//  5. Node globals that npm packages use without importing them (Buffer,
//     process, global, setImmediate) are set from Deno's node: modules.
//     Supabase's runtime doesn't provide Buffer as a global, so pino's file
//     writer threw "Buffer is not defined" at load.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverDir = path.resolve(here, '..');
const repoRoot = path.resolve(serverDir, '..', '..');
const outFile = path.resolve(process.argv[2] ?? path.join(repoRoot, 'supabase/functions/api/server.js'));
const tmpFile = outFile.replace(/\.js$/, '') + '.tmp.js';

const require = createRequire(path.join(serverDir, 'package.json'));
const prismaClientDir = path.dirname(require.resolve('.prisma/client/index.js'));
const wasm = readFileSync(path.join(prismaClientDir, 'query_compiler_bg.wasm'));

mkdirSync(path.dirname(outFile), { recursive: true });
execFileSync(
  'deno',
  [
    'bundle',
    '--platform=deno',
    '--node-modules-dir=manual',
    '--sloppy-imports',
    '--minify',
    '-o',
    tmpFile,
    'src/edge.ts',
  ],
  { cwd: serverDir, stdio: 'inherit', env: { ...process.env, DENO_NO_UPDATE_CHECK: '1' } }
);

let code = readFileSync(tmpFile, 'utf8');
rmSync(tmpFile);

// Swap the disk read of the query compiler for the embedded copy.
const loader =
  /getQueryCompilerWasmModule:async\(\)=>\{let (\w+)=\w+\("node:path"\)\.join\([\w$.]+,"query_compiler_bg\.wasm"\),(\w+)=\w+\("node:fs"\)\.readFileSync\(\1\);return new WebAssembly\.Module\(\2\)\}/g;
const matches = code.match(loader) ?? [];
if (matches.length !== 1) {
  throw new Error(
    `Expected one Prisma wasm loader in the bundle, found ${matches.length}. Prisma's generated client may have changed.`
  );
}
code = code.replace(
  loader,
  'getQueryCompilerWasmModule:async()=>new WebAssembly.Module(Uint8Array.from(atob(__PRISMA_QC_WASM__),c=>c.charCodeAt(0)))'
);
// process.pid is undefined on Supabase; Prisma only uses it to seed ids.
const pidReads = code.split('process.pid.').length - 1;
code = code.replaceAll('process.pid.', '(process.pid??1).');
if (pidReads === 0) {
  console.warn('No process.pid reads found to guard; check that the function still starts.');
}
if (/env:"development"/.test(code)) {
  throw new Error('The bundle still hard-codes NODE_ENV=development.');
}

const banner = [
  'import { Buffer as __NodeBuffer } from "node:buffer";',
  'import __nodeProcess from "node:process";',
  'import { setImmediate as __setImmediate, clearImmediate as __clearImmediate } from "node:timers";',
  'globalThis.Buffer ??= __NodeBuffer;',
  'globalThis.process ??= __nodeProcess;',
  'globalThis.global ??= globalThis;',
  'globalThis.setImmediate ??= __setImmediate;',
  'globalThis.clearImmediate ??= __clearImmediate;',
  'const __filename = import.meta.filename ?? new URL(import.meta.url).pathname;',
  'const __dirname = import.meta.dirname ?? __filename.replace(/\\/[^/]*$/, "");',
  `const __PRISMA_QC_WASM__ = ${JSON.stringify(wasm.toString('base64'))};`,
].join('\n');

writeFileSync(outFile, `${banner}\n${code}`);
const mb = (Buffer.byteLength(banner) + Buffer.byteLength(code)) / 1024 / 1024;
console.log(`Wrote ${path.relative(repoRoot, outFile)} (${mb.toFixed(1)} MB)`);
if (mb > 20) throw new Error('Supabase Edge Functions allow 20 MB; the bundle is larger.');
