#!/usr/bin/env python3
"""SIDDHI Glassbox control plane — the agent's hands & eyes inside the Linux window.
Listens on :6902 (never published to host; reachable only from the docker mesh,
e.g. siddhi-api). JSON in / JSON out. Tap-law guards baked into exec."""
import base64
import json
import os
import re
import subprocess
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ENV = dict(os.environ, DISPLAY=':99', HOME='/root')
PORT = int(os.environ.get('GLASSBOX_CTL_PORT', '6902'))
MAX_OUT = 8000
# Tap Law for the window: writes ONLY into agent scratch (/root/site, /root/app, /tmp) + cwd (/root). Else read-only.
DESTRUCTIVE = re.compile(r'\b(rm|rmdir|mkfs|dd|shutdown|reboot|halt|poweroff|kill|pkill|killall|truncate|drop|dropdb|delete|update|insert|alter|grant|revoke|mv|cp|tee)\b', re.I)
REDIR = re.compile(r'(?:^|[\s;&|(])(?:\d)?>{1,2}\s*(?:&\d+|"[^"]*"|\'[^\']*\'|[^\s&|]+)')
SCRATCH = re.compile(r'^(/root/site|/root/app|/tmp/)')


def scratch_ok(cmd):
    if DESTRUCTIVE.search(cmd):
        return False
    for tok in REDIR.findall(cmd):
        t = tok.strip()
        t = re.sub(r'^[0-9]?>+\s*', '', t)
        if re.match(r'^&\d+$', t):
            continue  # fd dup like 2>&1 — bound by the earlier redirect
        t = re.sub(r'^["\']|["\']$', '', t)
        if not SCRATCH.match(t):
            return False
    return True


def run(cmd, timeout=20):
    try:
        p = subprocess.run(['bash', '-lc', cmd], env=ENV, capture_output=True,
                           text=True, timeout=timeout)
        out = (p.stdout + (('\n' + p.stderr) if p.stderr else '')).strip()
        return p.returncode, out[:MAX_OUT]
    except subprocess.TimeoutExpired:
        return 124, 'timeout'
    except Exception as e:
        return 127, str(e)[:500]


def shot_png_b64():
    tmp = '/tmp/_siddhi_shot.png'
    try:
        p = subprocess.run(['scrot', '-z', '-o', tmp], env=ENV, capture_output=True, timeout=10)
        if p.returncode != 0 or not os.path.exists(tmp):
            return None
        with open(tmp, 'rb') as f:
            return base64.b64encode(f.read()).decode('ascii')
    except Exception:
        return None


def firefox_running():
    rc, out = run("pgrep -c firefox-esr || pgrep -c firefox || true", 5)
    try:
        return int((out or '0').split('\n')[0]) > 0
    except Exception:
        return False


def handle_get(path):
    if path == '/status':
        return 200, {'ok': True, 'display': ':99', 'screen': [1600, 1000],
                     'firefox_running': firefox_running()}
    if path == '/shot':
        b64 = shot_png_b64()
        if not b64:
            return 503, {'ok': False, 'error': 'screenshot failed'}
        return 200, {'ok': True, 'png': b64, 'bytes': len(b64) * 3 // 4}
    return 404, {'ok': False, 'error': 'unknown path'}


def handle_post(path, body):
    try:
        data = json.loads(body.decode('utf-8') or '{}')
    except Exception:
        return 400, {'ok': False, 'error': 'bad json'}
    # ── DETERMINISTIC FILE WRITER: content + path in, bytes on disk, no shell ──
    if path == '/write':
        fpath = str(data.get('path') or '').strip()
        content = data.get('content')
        if not fpath or content is None:
            return 400, {'ok': False, 'error': 'path and content required'}
        # realpath must land strictly inside the agent scratch dirs
        abs_path = os.path.realpath(fpath)
        if not any(abs_path == d or abs_path.startswith(d + os.sep) for d in ('/root/site', '/root/app', '/tmp')):
            return 403, {'ok': False, 'error': 'writes limited to /root/site, /root/app and /tmp'}
        try:
            os.makedirs(os.path.dirname(abs_path), exist_ok=True)
            with open(abs_path, 'w', encoding='utf-8') as f:
                n = f.write(str(content))
            return 200, {'ok': True, 'path': abs_path, 'bytes': n}
        except Exception as e:
            return 500, {'ok': False, 'error': str(e)[:300]}
    if path == '/mkdir':
        dpath = str(data.get('path') or '').strip()
        abs_path = os.path.realpath(dpath)
        if not any(abs_path == d or abs_path.startswith(d + os.sep) for d in ('/root/site', '/root/app', '/tmp')):
            return 403, {'ok': False, 'error': 'dirs limited to /root/site, /root/app and /tmp'}
        try:
            os.makedirs(abs_path, exist_ok=True)
            return 200, {'ok': True, 'path': abs_path}
        except Exception as e:
            return 500, {'ok': False, 'error': str(e)[:300]}
    if path == '/open':
        url = str(data.get('url') or '').strip()
        if not re.match(r'^(https?://|file://|about:)', url):
            return 400, {'ok': False, 'error': 'url must start with http(s)://, file:// or about:'}
        esc = url.replace("'", "'\\''")
        # Firefox remote-IPC is unreliable in this sandboxed X11 — so we drive the UI
        # deterministically: (1) dismiss any stray modal dialog, (2) focus the browser
        # window, (3) ctrl+l to the address bar, (4) type the URL, (5) Return.
        steps = [
            "xdotool search --name '^Close Firefox$' windowactivate --sync 2>/dev/null && xdotool key --clearmodifiers Return; true",
            "xdotool search --name 'Mozilla Firefox$' windowactivate --sync",
            "xdotool key --clearmodifiers ctrl+t",
            "xdotool key --clearmodifiers ctrl+l",
            f"xdotool type --delay 18 '{esc}'",
            "xdotool key --clearmodifiers Return",
        ]
        out = []
        ok = True
        for s in steps:
            rc, o = run(s, 10)
            out.append(f'[{rc}] {o[:80]}')
            if rc not in (0,) and 'Close Firefox' not in s:
                ok = False if rc else ok
        return 200, {'ok': ok, 'url': url, 'via': 'xdotool-ui', 'steps': out}
    if path == '/click':
        x, y = int(data.get('x', -1)), int(data.get('y', -1))
        if x < 0 or y < 0 or x > 4000 or y > 4000:
            return 400, {'ok': False, 'error': 'bad coords'}
        btn = int(data.get('button', 1))
        rc, out = run(f"xdotool mousemove {x} {y} && xdotool click {btn}", 8)
        return 200, {'ok': rc == 0, 'out': out}
    if path == '/type':
        text = str(data.get('text') or '')[:2000]
        if not text:
            return 400, {'ok': False, 'error': 'empty text'}
        esc = text.replace("'", "'\\''")
        rc, out = run(f"xdotool type --delay 12 --clearmodifiers '{esc}'", 30)
        return 200, {'ok': rc == 0}
    if path == '/key':
        keys = str(data.get('keys') or '').strip()[:60]
        if not re.match(r'^[a-zA-Z0-9+_-]{1,60}$', keys):
            return 400, {'ok': False, 'error': 'bad keys'}
        rc, out = run(f"xdotool key --clearmodifiers '{keys}'", 8)
        return 200, {'ok': rc == 0, 'out': out}
    if path == '/scroll':
        dy = int(data.get('dy', 0))
        n = max(1, min(12, abs(dy)))
        btn = 5 if dy > 0 else 4
        rc, out = run(f"xdotool click --repeat {n} {btn}", 8)
        return 200, {'ok': rc == 0}
    if path == '/exec':
        cmd = str(data.get('cmd') or '').strip()[:1000]
        if not cmd:
            return 400, {'ok': False, 'error': 'empty cmd'}
        if not scratch_ok(cmd):
            return 403, {'ok': False, 'error': 'blocked by tap-law guard (writes limited to /root/site, /root/app, /tmp)'}
        rc, out = run(cmd, 25)
        return 200, {'ok': rc == 0, 'rc': rc, 'out': out}
    return 404, {'ok': False, 'error': 'unknown path'}


class H(BaseHTTPRequestHandler):
    def _send(self, code, obj):
        body = json.dumps(obj).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('X-SIDDHI-CTL', '1')
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        try:
            code, obj = handle_get(self.path.split('?')[0])
        except Exception as e:
            code, obj = 500, {'ok': False, 'error': str(e)[:300]}
        self._send(code, obj)

    def do_POST(self):
        try:
            n = int(self.headers.get('Content-Length') or 0)
            body = self.rfile.read(n) if n else b'{}'
            code, obj = handle_post(self.path.split('?')[0], body)
        except Exception as e:
            code, obj = 500, {'ok': False, 'error': str(e)[:300]}
        self._send(code, obj)

    def log_message(self, *a):
        sys.stderr.write('[glassbox-ctl] ' + (a[0] % a[1:]) + '\n')


if __name__ == '__main__':
    httpd = ThreadingHTTPServer(('0.0.0.0', PORT), H)
    print(f'[glassbox-ctl] listening on :{PORT}', flush=True)
    httpd.serve_forever()
