// What the local server and the build share: finding the site's pages,
// naming the revision under review, and adding the agent to a page.

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REVIEW_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const REPO_DIR = path.resolve(REVIEW_DIR, '..');
export const SHELL_DIR = path.join(REVIEW_DIR, 'shell');
// The shell's own files, served from its root. agent.js and core.js are also loaded by the site's pages.
export const SHELL_FILES = ['index.html', 'shell.css', 'shell.js', 'core.js', 'storage.js', 'agent.js'];

export const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.map': 'application/json',
};

/** Read "--name value" options and bare arguments from a command line. */
export function parseArguments(argv) {
  const options = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) options[argv[i].slice(2)] = true;
      else {
        options[argv[i].slice(2)] = next;
        i++;
      }
    } else options._.push(argv[i]);
  }
  return options;
}

const git = (...args) => execFileSync('git', args, { cwd: REPO_DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

/** The commit the site was built from, and whether the site's files differ from it. */
export function readRevision(siteDir) {
  let revision = 'unknown';
  try {
    revision = git('rev-parse', 'HEAD');
    const inside = !path.relative(REPO_DIR, siteDir).startsWith('..');
    // A site kept outside the repository cannot be compared with the commit, so it counts as changed.
    return { revision, dirty: !inside || git('status', '--porcelain', '--', path.relative(REPO_DIR, siteDir) || '.') !== '' };
  } catch (error) {
    return { revision, dirty: revision !== 'unknown' };
  }
}

const PAGE_ORDER = ['index.html', 'explorer.html', 'methods.html'];
const PAGE_TITLES = { story: 'Story', explorer: 'Explorer', methods: 'Methods' };

/** The site's pages: every HTML file at the top of the site folder. */
export function listPages(siteDir) {
  const sourceRoot = `${path.relative(REPO_DIR, siteDir).split(path.sep).join('/')}/`;
  const files = readdirSync(siteDir).filter((name) => name.endsWith('.html')).sort((a, b) => {
    const rank = (name) => (PAGE_ORDER.includes(name) ? PAGE_ORDER.indexOf(name) : PAGE_ORDER.length);
    return rank(a) - rank(b) || a.localeCompare(b);
  });
  return files.map((file) => {
    const html = readFileSync(path.join(siteDir, file), 'utf8');
    const stem = file.replace(/\.html$/, '');
    const page = (/<html[^>]*\sdata-page="([^"]+)"/i.exec(html) || [])[1] || stem;
    const title = PAGE_TITLES[page] || (stem === 'index' ? 'Home' : stem[0].toUpperCase() + stem.slice(1));
    return { page, file, route: stem === 'index' ? '/' : `/${stem}`, title, sourceFile: `${sourceRoot}${file}` };
  });
}

export function buildConfig(siteDir, extra = {}) {
  if (!existsSync(siteDir)) throw new Error(`No site folder at ${siteDir}`);
  const pages = listPages(siteDir);
  if (!pages.length) throw new Error(`No HTML pages in ${siteDir}`);
  return {
    ...readRevision(siteDir),
    builtAt: new Date().toISOString(),
    siteRoot: 'site/',
    sourceRoot: `${path.relative(REPO_DIR, siteDir).split(path.sep).join('/')}/`,
    pages,
    ...extra,
  };
}

/** The shell page with its configuration written in. */
export function renderShell(config) {
  const html = readFileSync(path.join(SHELL_DIR, 'index.html'), 'utf8');
  const json = JSON.stringify(config).replace(/</g, '\\u003c');
  const pattern = /(<script id="review-config" type="application\/json">)[\s\S]*?(<\/script>)/;
  if (!pattern.test(html)) throw new Error('The shell page has no review-config script');
  return html.replace(pattern, (_, open, close) => `${open}${json}${close}`);
}

/**
 * A page of the site with the review agent added: one script tag, and
 * nothing else changed. `depth` is how many folders below the site's root the
 * page sits. The agent stays idle unless the page is inside the review shell.
 */
export function injectAgent(html, depth = 0) {
  if (html.includes('data-review-agent')) return html;
  const tag = `<script type="module" src="${'../'.repeat(depth + 1)}agent.js" data-review-agent></script>`;
  if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, `${tag}\n</head>`);
  if (/<\/body>/i.test(html)) return html.replace(/<\/body>/i, `${tag}\n</body>`);
  return `${html}\n${tag}\n`;
}
