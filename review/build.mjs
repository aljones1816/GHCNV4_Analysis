#!/usr/bin/env node
// Build the review tool as a folder of static files.
//
//   node review/build.mjs [--site <folder>] [--out <folder>]
//
// Writes review/dist/ (or --out): the shell at its root, and under site/ a
// byte-for-byte copy of the site (public/ unless --site says otherwise) in
// which the only change is one script tag added to each HTML page. Every path
// is relative, so the folder can be published as a multi-file Claude artifact
// or opened through any static file server. Nothing is bundled or minified.
//
// The folder is rebuilt from the site every time, so it cannot drift from it.
// It is never deployed: wrangler.jsonc publishes public/ only.

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { REPO_DIR, REVIEW_DIR, SHELL_DIR, SHELL_FILES, buildConfig, injectAgent, parseArguments, renderShell } from './lib/site.mjs';

const options = parseArguments(process.argv.slice(2));
const siteDir = path.resolve(REPO_DIR, typeof options.site === 'string' ? options.site : 'public');
const outDir = path.resolve(REPO_DIR, typeof options.out === 'string' ? options.out : path.join(REVIEW_DIR, 'dist'));

if (outDir === siteDir || siteDir.startsWith(outDir + path.sep) || outDir === REPO_DIR) {
  throw new Error(`Refusing to build into ${outDir}`);
}

const config = buildConfig(siteDir, { served: 'built' });
rmSync(outDir, { recursive: true, force: true });
mkdirSync(path.join(outDir, 'site'), { recursive: true });

writeFileSync(path.join(outDir, 'index.html'), renderShell(config));
for (const file of SHELL_FILES) {
  if (file !== 'index.html') cpSync(path.join(SHELL_DIR, file), path.join(outDir, file));
}

let count = SHELL_FILES.length;
let bytes = 0;
function copy(from, to, depth) {
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const source = path.join(from, name);
    const target = path.join(to, name);
    if (statSync(source).isDirectory()) {
      mkdirSync(target, { recursive: true });
      copy(source, target, depth + 1);
    } else if (name.toLowerCase().endsWith('.html')) {
      writeFileSync(target, injectAgent(readFileSync(source, 'utf8'), depth));
      count += 1;
      bytes += statSync(target).size;
    } else {
      cpSync(source, target);
      count += 1;
      bytes += statSync(target).size;
    }
  }
}
copy(siteDir, path.join(outDir, 'site'), 0);

console.log(`Built ${path.relative(REPO_DIR, outDir)}/ from ${path.relative(REPO_DIR, siteDir)}/ at ${config.revision.slice(0, 12)}${config.dirty ? ' (with uncommitted changes)' : ''}`);
console.log(`  ${count} files, ${(bytes / 1048576).toFixed(1)} MiB of site; pages: ${config.pages.map((page) => page.file).join(', ')}`);
if (count > 256) console.log('  More than 256 files: a Claude artifact takes at most 256 per publish, so send the rest in a second publish.');
if (!existsSync(path.join(outDir, 'site', 'index.html'))) console.log('  Warning: the site has no index.html.');
