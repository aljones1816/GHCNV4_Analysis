"""Local server for the private editorial review tool.

    python review/serve.py            # then open http://127.0.0.1:8788/review/

It serves the public site exactly as it is deployed (the files in public/) and adds the review tool
at /review/, which loads those real pages in a frame. Nothing in this folder is deployed: the site
publishes ./public only (see wrangler.jsonc). The server listens on this computer only, answers
only GET and HEAD, and never writes a file. Feedback lives in the browser until it is exported.
"""

import argparse
import json
import mimetypes
import subprocess
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PUBLIC = ROOT / 'public'
APP = Path(__file__).resolve().parent / 'app'
LOOPBACK = '127.0.0.1'
ALLOWED_HOSTS = ('127.0.0.1', 'localhost')


def git(*arguments):
    try:
        done = subprocess.run(['git', *arguments], cwd=ROOT, capture_output=True, text=True, timeout=10, check=False)
    except (OSError, subprocess.TimeoutExpired):
        return None
    return done.stdout.strip() if done.returncode == 0 else None


def baseline():
    """The revision feedback is recorded against: the commit, marked when the working files differ from it."""
    commit = git('rev-parse', 'HEAD')
    changed = git('status', '--porcelain', '--', 'public', 'model')
    try:
        manifest = json.loads((PUBLIC / 'data' / 'world' / 'manifest.json').read_text())
    except (OSError, ValueError):
        manifest = {}
    return {
        'revision': (commit or 'unversioned') + ('+local-changes' if changed else ''),
        'commit': commit,
        'localChanges': bool(changed),
        'modelVersion': manifest.get('modelVersion'),
        'configHash': manifest.get('configHash'),
    }


def resolve(path):
    """Map a request path to a file: /review/... to the tool, everything else to the public site."""
    path = path.split('?', 1)[0].split('#', 1)[0]
    if path == '/review' or path.startswith('/review/'):
        base, rest = APP, path[len('/review'):].lstrip('/')
    else:
        base, rest = PUBLIC, path.lstrip('/')
    target = (base / rest).resolve()
    if base.resolve() not in (target, *target.parents):
        return None
    if target.is_dir():
        target = target / 'index.html'
    return target if target.is_file() else None


class Handler(SimpleHTTPRequestHandler):
    server_version = 'SimpleTempReview/1'

    def local_only(self):
        host = (self.headers.get('Host') or '').rsplit(':', 1)[0]
        if host in ALLOWED_HOSTS:
            return True
        self.send_error(HTTPStatus.FORBIDDEN, 'The review tool answers on this computer only')
        return False

    def answer(self, body, content_type, head_only):
        self.send_response(HTTPStatus.OK)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Robots-Tag', 'noindex')
        self.end_headers()
        if not head_only:
            self.wfile.write(body)

    def serve(self, head_only=False):
        if not self.local_only():
            return
        path = self.path.split('?', 1)[0]
        if path == '/review':
            self.send_response(HTTPStatus.MOVED_PERMANENTLY)
            self.send_header('Location', '/review/')
            self.end_headers()
            return
        if path == '/review/api/baseline':
            self.answer(json.dumps(baseline()).encode(), 'application/json', head_only)
            return
        if path == '/review/review-feedback.schema.json':
            self.answer((APP.parent / 'review-feedback.schema.json').read_bytes(), 'application/json', head_only)
            return
        target = resolve(self.path)
        if target is None:
            self.send_error(HTTPStatus.NOT_FOUND)
            return
        kind = mimetypes.guess_type(target.name)[0] or 'application/octet-stream'
        if kind.startswith('text/') or kind in ('application/javascript', 'application/json'):
            kind += '; charset=utf-8'
        self.answer(target.read_bytes(), kind, head_only)

    def do_GET(self):
        self.serve()

    def do_HEAD(self):
        self.serve(head_only=True)

    def log_message(self, format, *arguments):
        pass


def main():
    parser = argparse.ArgumentParser(description='Serve the site with the private review tool, on this computer only.')
    parser.add_argument('--port', type=int, default=8788)
    port = parser.parse_args().port
    mimetypes.add_type('application/javascript', '.js')
    mimetypes.add_type('application/javascript', '.mjs')
    mimetypes.add_type('font/woff', '.woff')
    server = ThreadingHTTPServer((LOOPBACK, port), Handler)
    print(f'Review tool: http://{LOOPBACK}:{port}/review/   (site as deployed: http://{LOOPBACK}:{port}/)')
    print('Listening on this computer only. Ctrl-C to stop.')
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
