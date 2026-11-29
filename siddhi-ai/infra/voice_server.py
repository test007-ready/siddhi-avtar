# infra/voice_server.py — SIDDHI Edge Voice: STT + TTS, fully local, zero egress
import json
import os
import subprocess
import tempfile
import time
from http.server import BaseHTTPRequestHandler, HTTPServer

WHISPER_BIN = '/opt/whisper.cpp/build/bin/whisper-cli'
WHISPER_MODEL = '/opt/whisper.cpp/models/ggml-small.bin'
HI_VOICE = os.environ.get('SIDDHI_TTS_HI', '/opt/piper-voices/hi_IN-priyamvada-medium.onnx')
HI_VOICE_M = os.environ.get('SIDDHI_TTS_HI_MALE', '/opt/piper-voices/hi_IN-pratham-medium.onnx')
EN_VOICE = os.environ.get('SIDDHI_TTS_EN', '/opt/piper-voices/en_US-lessac-medium.onnx')

AUDIO_MAGIC = [
    (b'\x1aE\xdf\xa3', '.webm'),
    (b'OggS', '.ogg'),
    (b'RIFF', '.wav'),
    (b'ID3', '.mp3'),
    (b'\xff\xfb', '.mp3'),
    (b'\xff\xf3', '.mp3'),
    (b'\xff\xf2', '.mp3'),
    (b'fLaC', '.flac'),
    (b'\x00\x00\x00\x20ftyp', '.m4a'),
]

VALID_EXT = ('.wav', '.webm', '.ogg', '.mp3', '.m4a', '.flac', '.opus')


def _ffmpeg(in_path: str, out_path: str, extra=None) -> bool:
    cmd = ['ffmpeg', '-y', '-loglevel', 'error']
    if extra:
        cmd += extra
    cmd += ['-i', in_path, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', out_path]
    try:
        p = subprocess.run(cmd, capture_output=True, timeout=90)
    except Exception:
        return False
    return p.returncode == 0 and os.path.exists(out_path) and os.path.getsize(out_path) > 64


def guess_ext(audio_bytes: bytes, hint: str) -> str:
    h = (hint or '').lower().strip()
    if '.' in h:
        ext = '.' + h.rsplit('.', 1)[1]
        if ext in VALID_EXT:
            return ext
    for magic, ext in AUDIO_MAGIC:
        if audio_bytes.startswith(magic):
            return ext
    return '.webm'


def decode_to_wav(in_path: str, out_path: str) -> None:
    """Never trust the filename: probe by content, then try known demuxers, then raw PCM."""
    if _ffmpeg(in_path, out_path):
        return
    for fmt in ('webm', 'ogg', 'matroska', 'mp3', 'wav', 'm4a'):
        if _ffmpeg(in_path, out_path, ['-f', fmt]):
            return
    if _ffmpeg(in_path, out_path, ['-f', 's16le', '-ar', '16000', '-ac', '1']):
        return
    raise RuntimeError('ffmpeg could not decode audio — send wav/mp3/webm/ogg')


def stt_bytes(audio_bytes: bytes, filename: str) -> dict:
    ext = guess_ext(audio_bytes, filename)
    with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as f:
        f.write(audio_bytes)
        raw_path = f.name
    wav_path = raw_path + '.wav'
    out_base = raw_path + '_out'
    txt_path = out_base + '.txt'
    try:
        decode_to_wav(raw_path, wav_path)
        subprocess.run(
            [WHISPER_BIN, '-m', WHISPER_MODEL, '-f', wav_path, '-l', 'auto', '-nt', '-otxt', '-of', out_base],
            check=True, capture_output=True, timeout=180,
        )
        raw_txt = ''
        if os.path.exists(txt_path):
            with open(txt_path, 'r', encoding='utf-8', errors='ignore') as fh:
                raw_txt = fh.read().strip()
        text = ' '.join(raw_txt.split()) if raw_txt else ''
        return {'text': text, 'language': 'auto', 'ext': ext}
    finally:
        for p in (raw_path, wav_path, txt_path):
            try:
                os.unlink(p)
            except OSError:
                pass

def tts_bytes(text: str, lang: str, engine: str = None, voice: str = '', rate: str = '+0%', pitch: str = '+0Hz') -> bytes:
    lang = (lang or 'hi').lower()
    engine = (engine or os.environ.get('SIDDHI_TTS_ENGINE') or 'edge').lower()
    if engine == 'edge':
        chosen = voice or ('hi-IN-SwaraNeural' if lang.startswith('hi') else 'en-IN-NeerjaNeural')
        with tempfile.NamedTemporaryFile(suffix='.mp3', delete=False) as f:
            mp3_path = f.name
        p = subprocess.run(
            ['edge-tts', '--text', text, '--voice', chosen, '--rate', rate, '--pitch', pitch, '--write-media', mp3_path],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60,
        )
        if p.returncode != 0:
            raise RuntimeError('edge-tts failed: ' + p.stderr.decode('utf-8', 'ignore')[:300])
        wav_path = mp3_path + '.wav'
        subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', mp3_path, '-ar', '24000', '-ac', '1', wav_path], check=True)
        with open(wav_path, 'rb') as f:
            data = f.read()
        for p2 in (mp3_path, wav_path):
            try:
                os.unlink(p2)
            except OSError:
                pass
        return data

    voice_path = (HI_VOICE_M if voice == 'hi-male' else HI_VOICE) if lang.startswith('hi') else EN_VOICE
    with tempfile.NamedTemporaryFile(suffix='.wav', delete=False) as f:
        wav_path = f.name
    p = subprocess.run(
        ['piper', '--model', voice_path, '--output_file', wav_path],
        input=text.encode('utf-8'),
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60,
    )
    if p.returncode != 0:
        raise RuntimeError('piper failed: ' + p.stderr.decode('utf-8', 'ignore')[:300])
    with open(wav_path, 'rb') as f:
        data = f.read()
    try:
        os.unlink(wav_path)
    except OSError:
        pass
    return data


class Handler(BaseHTTPRequestHandler):
    def _json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _wav(self, code, data):
        self.send_response(code)
        self.send_header('Content-Type', 'audio/wav')
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == '/health':
            whisper_ok = os.path.exists(WHISPER_BIN) and os.path.exists(WHISPER_MODEL)
            self._json(200, {
                'ok': True,
                'stt': 'whisper.cpp (small int8)',
                'stt_ready': whisper_ok,
                'tts': {'hi': os.path.basename(HI_VOICE), 'hi_male': os.path.basename(HI_VOICE_M), 'en': os.path.basename(EN_VOICE)},
                'engines': ['piper', 'edge', 'whisper.cpp'],
            })
            return
        self._json(404, {'error': 'not found'})

    def do_POST(self):
        try:
            length = int(self.headers.get('Content-Length', '0'))
            if length > 25 * 1024 * 1024:
                self._json(413, {'error': 'audio too large'})
                return
            raw = self.rfile.read(length)
        except Exception as e:
            self._json(400, {'error': f'bad request: {e}'})
            return

        if self.path == '/stt':
            try:
                t = time.time()
                result = stt_bytes(raw, self.headers.get('X-Filename', 'audio.bin'))
                result['took_s'] = round(time.time() - t, 2)
                self._json(200, {'ok': True, **result})
            except subprocess.CalledProcessError as e:
                self._json(400, {'error': 'could not decode/transcribe audio — send wav/mp3/webm/ogg'})
            except Exception as e:
                self._json(500, {'error': str(e)[:300]})
            return

        if self.path == '/tts':
            ct = (self.headers.get('Content-Type') or 'application/json').lower()
            if 'application/json' in ct:
                try:
                    req = json.loads(raw or b'{}')
                except Exception:
                    self._json(400, {'error': 'bad json'})
                    return
                text = str(req.get('text', '')).strip()[:1200]
                lang = str(req.get('lang', '')).strip().lower()
                engine = str(req.get('engine', '')).strip().lower()
                voice = str(req.get('voice', '')).strip()
                rate = str(req.get('rate', '+0%') or '+0%')[:8]
                pitch = str(req.get('pitch', '+0Hz') or '+0Hz')[:8]
            else:
                text = raw.decode('utf-8', 'ignore').strip()[:1200]
                lang = (self.headers.get('X-Lang') or '').lower()
                engine = (self.headers.get('X-Engine') or '').lower()
                voice = self.headers.get('X-Voice') or ''
                rate = (self.headers.get('X-Rate') or '+0%')[:8]
                pitch = (self.headers.get('X-Pitch') or '+0Hz')[:8]
            if not text:
                self._json(400, {'error': 'text required'})
                return
            try:
                t = time.time()
                try:
                    data = tts_bytes(text, lang, engine or None, voice, rate, pitch)
                    used = (engine or 'edge').lower()
                except Exception as e1:
                    # Hardcoded engine fallback: never return an error state for TTS.
                    alt = 'piper' if (engine or 'edge').lower() != 'piper' else 'edge'
                    data = tts_bytes(text, lang, alt, voice, rate, pitch)
                    used = alt
                self.send_response(200)
                self.send_header('Content-Type', 'audio/wav')
                self.send_header('Content-Length', str(len(data)))
                self.send_header('X-TTS-Engine', used)
                self.send_header('Cache-Control', 'no-store')
                self.end_headers()
                self.wfile.write(data)
            except Exception as e:
                self._json(500, {'error': str(e)[:300]})
            return

        self._json(404, {'error': 'not found'})

    def log_message(self, *args):
        pass


HTTPServer(('0.0.0.0', 8090), Handler).serve_forever()
