#!/usr/bin/env python3
"""
SIDDHI Voice Call Server - Real-time voice calling
WebSocket-based bidirectional audio streaming for GroqBot-style live calls.
"""
import asyncio
import json
import base64
import wave
import subprocess
import tempfile
import os
import logging
import io

from websockets import serve

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("siddhi-voice-call")

WHISPER_BIN = "/opt/whisper.cpp/build/bin/whisper-cli"
WHISPER_MODEL = "/opt/whisper.cpp/models/ggml-small.bin"
PIPER_VOICES = {
    "hi-IN-SwaraNeural": "/opt/piper-voices/hi_IN-priyamvada-medium.onnx",
    "hi-IN-MadhurNeural": "/opt/piper-voices/hi_IN-pratham-medium.onnx",
    "en-IN-NeerjaNeural": "/opt/piper-voices/en_US-lessac-medium.onnx",
}
API_URL = "http://siddhi-api:3012"

# Active call sessions: {call_id: {ws, employee, transcript}}
active_calls = {}

def stt_whisper(audio_bytes):
    """Convert speech to text using whisper.cpp"""
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as f:
        f.write(audio_bytes)
        wav_path = f.name
    try:
        result = subprocess.run(
            [WHISPER_BIN, "-m", WHISPER_MODEL, "-f", wav_path, "-l", "hi",
             "-otxt", "-of", wav_path.replace(".wav", ""),
             "--print-special", "False"],
            check=True, capture_output=True, timeout=30
        )
        txt_file = wav_path.replace(".wav", ".txt")
        if os.path.exists(txt_file):
            with open(txt_file, "r", encoding="utf-8") as f:
                return f.read().strip()
    except Exception as e:
        logger.error(f"STT error: {e}")
    return ""

def tts_piper(text, lang="hi", voice="hi-IN-SwaraNeural"):
    """Text to speech using Piper"""
    voice_map = {
        "hi-IN-SwaraNeural": "/opt/piper-voices/hi_IN-priyamvada-medium.onnx",
        "hi-IN-MadhurNeural": "/opt/piper-voices/hi_IN-pratham-medium.onnx",
        "en-IN-NeerjaNeural": "/opt/piper-voices/en_US-lessac-medium.onnx",
    }
    voice_path = voice_map.get(voice, "/opt/piper-voices/hi_IN-priyamvada-medium.onnx")
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as f:
        wav_path = f.name
    try:
        subprocess.run(
            ["piper", "--model", voice_path, "--output_file", wav_path],
            input=text.encode("utf-8"),
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60
        )
        with open(wav_path, "rb") as f:
            return f.read()
    except Exception as e:
        logger.error(f"TTS error: {e}")
        return b""

def brain_reply(text, persona="samyama"):
    """Get response from Siddhi brain API"""
    import urllib.request, urllib.parse
    payload = urllib.parse.urlencode({
        "message": text,
        "persona": persona
    }).encode()
    req = urllib.request.Request(
        f"{API_URL}/api/brain/chat",
        data=payload,
        headers={"Content-Type": "application/x-www-form-urlencoded"}
    )
    try:
        resp = urllib.request.urlopen(req, timeout=45)
        d = json.loads(resp.read().decode())
        return d.get("reply", "I didn't catch that. Could you repeat?")
    except Exception as e:
        logger.error(f"Brain error: {e}")
        return "I'm having trouble thinking right now. Please try again."

async def voice_handler(websocket, path):
    """WebSocket handler for real-time voice calls"""
    call_id = None
    employee = "samyama"
    audio_buffer = bytearray()
    
    try:
        async for message in websocket:
            if isinstance(message, bytes):
                if call_id is None:
                    # First message: initialize call
                    try:
                        meta = json.loads(message[:200])
                    except:
                        meta = {}
                    call_id = meta.get("call_id", f"call_{int(asyncio.get_event_loop().time()*1000)}")
                    employee = meta.get("employee", "samyama")
                    active_calls[call_id] = {
                        "ws": websocket,
                        "employee": employee,
                        "transcript": [],
                        "created": asyncio.get_event_loop().time()
                    }
                    await websocket.send(json.dumps({
                        "type": "call_connected",
                        "call_id": call_id,
                        "employee": employee,
                        "message": f"Hello! This is {employee.upper()}. How can I help you today?"
                    }))
                    continue
                
                # Accumulate audio
                audio_buffer.extend(message)
                
                # Process when we have ~1 second of audio (~32000 bytes at 16kHz mono 16-bit)
                if len(audio_buffer) > 32000:
                    audio_data = bytes(audio_buffer)
                    audio_buffer = bytearray()
                    
                    # STT
                    text = stt_whisper(audio_data)
                    if text and text.strip():
                        await websocket.send(json.dumps({
                            "type": "transcript",
                            "text": text,
                            "final": True
                        }))
                        
                        # Brain response
                        reply = brain_reply(text, employee)
                        await websocket.send(json.dumps({
                            "type": "reply",
                            "text": reply
                        }))
                        
                        # TTS - stream back
                        audio_reply = tts_piper(reply, lang="hi",
                            voice="hi-IN-SwaraNeural" if employee in ["garima", "prakamya", "ishitva"] else "en-IN-NeerjaNeural")
                        if audio_reply:
                            import wave as wave_mod
                            with wave.open(io.BytesIO(audio_reply), "rb") as w:
                                pcm_data = w.readframes(w.getnframes())
                            chunk_size = 4096
                            for i in range(0, len(pcm_data), chunk_size):
                                await websocket.send(pcm_data[i:i+chunk_size])
                                await asyncio.sleep(0.01)
                            await websocket.send(json.dumps({"type": "audio_end"}))
    except Exception as e:
        logger.error(f"Voice processing error: {e}")
        await websocket.send(json.dumps({"type": "error", "text": str(e)}))
    finally:
        if call_id and call_id in active_calls:
            del active_calls[call_id]

async def main():
    server = await serve(voice_handler, "0.0.0.0", 8092)
    logger.info("Voice call server running on port 8092")
    await server.wait_closed()

if __name__ == "__main__":
    asyncio.run(main())
