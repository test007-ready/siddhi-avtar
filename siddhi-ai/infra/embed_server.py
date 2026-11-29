# infra/embed_server.py — zero-dep FastAPI-free embedding service
# BAAI/bge-small-en-v1.5 : 384 dims, matches halfvec(384) in prana_memory_nodes
import json
from http.server import BaseHTTPRequestHandler, HTTPServer
from fastembed import TextEmbedding

MODEL = 'BAAI/bge-small-en-v1.5'
embedder = TextEmbedding(MODEL)


class Handler(BaseHTTPRequestHandler):
    def _json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == '/health':
            self._json(200, {'ok': True, 'model': MODEL, 'dims': 384})
        else:
            self._json(404, {'error': 'not found'})

    def do_POST(self):
        if self.path != '/embed':
            self._json(404, {'error': 'not found'})
            return
        try:
            n = int(self.headers.get('Content-Length', '0'))
            req = json.loads(self.rfile.read(n) or b'{}')
        except Exception:
            self._json(400, {'error': 'bad json'})
            return
        text = str(req.get('text', '')).strip()[:8000]
        if not text:
            self._json(400, {'error': 'text required'})
            return
        vec = next(iter(embedder.embed([text])))
        self._json(200, {'vector': [float(x) for x in vec]})

    def log_message(self, *args):
        pass


HTTPServer(('0.0.0.0', 8081), Handler).serve_forever()
