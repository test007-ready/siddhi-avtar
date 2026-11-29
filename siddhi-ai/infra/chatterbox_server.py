# infra/chatterbox_server.py — Chatterbox (Resemble AI, MIT) · emotional multilingual TTS
# POST /tts {text, emotion_exaggeration (0.25–2.0, default 0.5), lang} → audio/wav
import json
import os
import subprocess
import tempfile
from http.server import BaseHTTPRequestHandler, HTTPServer

print('[cb] lazy loader ready — weights download on first /tts (~1.5 GB to /opt/chatterbox-cache)', flush=True)
_model = None


def get_model():
    global _model
    if _model is None:
        from chatterbox.tts import ChatterboxTTS
        print('[cb] loading ChatterboxTTS (first call downloads weights)…', flush=True)
        _model = ChatterboxTTS.from_pretrained(device='cpu')
        print('[cb] model ready', flush=True)
    return _model


class Handler(BaseHTTPRequestHandler):
    def _json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code); self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)

    def _wav(self, code, data):
        self.send_response(code); self.send_header('Content-Type', 'audio/wav'); self.send_header('Content-Length', str(len(data))); self.send_header('Cache-Control', 'no-store'); self.end_headers(); self.wfile.write(data)

    def do_GET(self):
        if self.path == '/health':
            self._json(200, {'ok': True, 'engines': ['chatterbox'], 'weights_loaded': _model is not None, 'langs_note': 'multilingual; hi works well, best with exaggeration 0.7-1.3'})
            return
        self._json(404, {'error': 'not found'})

    def do_POST(self):
        if self.path != '/tts':
            self._json(404, {'error': 'not found'}); return
        try:
            length = int(self.headers.get('Content-Length', '0'))
            req = json.loads(self.rfile.read(length) or b'{}')
        except Exception:
            self._json(400, {'error': 'bad json'}); return
        text = str(req.get('text', '')).strip()[:500]
        if not text:
            self._json(400, {'error': 'text required'}); return
        exaggeration = float(req.get('exaggeration', 0.5))
        exaggeration = max(0.25, min(2.0, exaggeration))
        try:
            model = get_model()
            import torchaudio
            wav = model.generate(text, emotion_exaggeration=exaggeration)
            with tempfile.NamedTemporaryFile(suffix='.wav', delete=False) as f:
                wav_path = f.name
            torchaudio.save(wav_path, wav, model.sr)
            data = open(wav_path, 'rb').read()
            try:
                os.unlink(wav_path)
            except OSError:
                pass
            self._wav(200, data)
        except Exception as e:
            self._json(500, {'error': str(e)[:300]})

    def log_message(self, *args):
        pass


HTTPServer(('0.0.0.0', 8091), Handler).serve_forever()
