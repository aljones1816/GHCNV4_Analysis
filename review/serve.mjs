#!/usr/bin/env node
// Review the site as it is on disk right now.
//
//   node review/serve.mjs [port] [--site <folder>]
//
// Serves the review shell at /, and the site (public/ unless --site says
// otherwise) under /site/ with the review agent added to each page as it is
// served. Nothing is copied or built, so a change to the site shows on reload.
// It listens on this machine only.

import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { MIME, REPO_DIR, SHELL_DIR, SHELL_FILES, buildConfig, injectAgent, parseArguments, renderShell } from './lib/site.mjs';

const options = parseArguments(process.argv.slice(2));
const port = Number(options._[0] || options.port || 8787);
const siteDir = path.resolve(REPO_DIR, typeof options.site === 'string' ? options.site : 'public');

function resolveSiteFile(relative) {
  const target = path.resolve(siteDir, relative);
  if (target !== siteDir && !target.startsWith(siteDir + path.sep)) return null;
  const candidates = [target, `${target}.html`, path.join(target, 'index.html')];
  return candidates.find((candidate) => existsSync(candidate) && statSync(candidate).isFile()) || null;
}

const server = createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost');
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch (error) {
    pathname = '/';
  }
  const reply = (status, type, body) => {
    response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    response.end(body);
  };
  try {
    if (pathname === '/' || pathname === '/index.html') {
      reply(200, MIME['.html'], renderShell(buildConfig(siteDir, { served: 'local' })));
      return;
    }
    const shellFile = pathname.slice(1);
    if (SHELL_FILES.includes(shellFile)) {
      reply(200, MIME[path.extname(shellFile)], readFileSync(path.join(SHELL_DIR, shellFile)));
      return;
    }
    if (pathname === '/site' || pathname.startsWith('/site/')) {
      const relative = pathname.slice('/site/'.length) || 'index.html';
      const file = resolveSiteFile(relative);
      if (!file) {
        reply(404, MIME['.txt'], 'Not found');
        return;
      }
      const extension = path.extname(file).toLowerCase();
      if (extension === '.html') {
        const depth = path.relative(siteDir, file).split(path.sep).length - 1;
        reply(200, MIME['.html'], injectAgent(readFileSync(file, 'utf8'), depth));
      } else reply(200, MIME[extension] || 'application/octet-stream', readFileSync(file));
      return;
    }
    reply(404, MIME['.txt'], 'Not found');
  } catch (error) {
    reply(500, MIME['.txt'], String(error.message));
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Review shell: http://localhost:${port}/`);
  console.log(`Site under review: ${path.relative(REPO_DIR, siteDir) || '.'}/ (served live under /site/)`);
});
