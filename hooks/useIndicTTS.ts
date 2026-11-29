'use client';

import { useRef, useCallback, useEffect, useState } from 'react';

interface UseIndicTTSReturn {
  speak: (text: string) => Promise<void>;
  stop: () => void;
  warmUp: () => void;
  isSpeaking: boolean;
  isSupported: boolean;
  voiceName: string;
}

const FEMALE_PATTERNS = [
  'female', 'woman', 'girl', 'lady',
  'zira', 'heera', 'priya', 'lekha', 'neerja', 'kalpana', 'swara',
  'samantha', 'victoria', 'karen', 'moira', 'tessa', 'fiona', 'veena',
];

function isFemaleVoice(v: SpeechSynthesisVoice): boolean {
  const name = v.name.toLowerCase();
  const lang = v.lang.toLowerCase();
  if (FEMALE_PATTERNS.some((p) => name.includes(p))) return true;
  if (name.includes('google') && (lang.startsWith('hi') || name.includes('हिन्दी'))) return true;
  if (name.includes('microsoft') && lang.startsWith('hi')) {
    return name.includes('heera') || name.includes('kalpana') || name.includes('swara') || name.includes('lekha');
  }
  return false;
}

// Chrome/Chromium cuts off SpeechSynthesis utterances longer than ~15s.
// Splitting on sentence boundaries keeps every chunk short and lets us
// resume cleanly, so long Hindi scripts never stall mid-word.
function chunkText(text: string): string[] {
  const parts = text
    .split(/(?<=[।.!?])\s+|(?<=\s)\|\s*/g)
    .flatMap((s) => (s.length > 180 ? s.split(/(?<=,)\s+/g) : [s]))
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length ? parts : [text.trim()].filter(Boolean);
}

function sanitize(text: string): string {
  return text
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function useIndicTTS(onStart?: () => void, onEnd?: () => void): UseIndicTTSReturn {
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isSupported, setIsSupported] = useState(true);
  const [voiceName, setVoiceName] = useState('');

  const voiceRef = useRef<SpeechSynthesisVoice | null>(null);
  const generationRef = useRef(0);
  const keepAliveRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startedRef = useRef(false);
  const onStartRef = useRef(onStart);
  const onEndRef = useRef(onEnd);
  onStartRef.current = onStart;
  onEndRef.current = onEnd;

  useEffect(() => {
    if (typeof window === 'undefined' || !window.speechSynthesis) {
      setIsSupported(false);
      return;
    }

    const pickVoice = (): SpeechSynthesisVoice | null => {
      const voices = window.speechSynthesis.getVoices();
      if (!voices.length) return null;
      return (
        voices.find((v) => v.lang === 'hi-IN' && v.localService && isFemaleVoice(v)) ||
        voices.find((v) => v.lang.startsWith('hi') && isFemaleVoice(v)) ||
        voices.find((v) => v.lang === 'en-IN' && isFemaleVoice(v)) ||
        voices.find((v) => v.lang.startsWith('hi')) ||
        voices.find((v) => v.lang === 'en-IN') ||
        voices.find((v) => v.lang.startsWith('en') && isFemaleVoice(v)) ||
        voices.find((v) => isFemaleVoice(v)) ||
        voices.find((v) => v.lang.startsWith('en')) ||
        voices[0] ||
        null
      );
    };

    const load = () => {
      const v = pickVoice();
      if (v) {
        voiceRef.current = v;
        setVoiceName(v.name);
      }
    };

    load();
    window.speechSynthesis.addEventListener?.('voiceschanged', load);
    const t1 = setTimeout(load, 200);
    const t2 = setTimeout(load, 800);

    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', load);
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (keepAliveRef.current) clearInterval(keepAliveRef.current);
    };
  }, []);

  const startKeepAlive = useCallback(() => {
    if (keepAliveRef.current) clearInterval(keepAliveRef.current);
    // Chromium pauses long synthesis; a periodic resume keeps the pipeline warm.
    keepAliveRef.current = setInterval(() => {
      try {
        if (window.speechSynthesis.speaking && !window.speechSynthesis.paused) {
          window.speechSynthesis.pause();
          window.speechSynthesis.resume();
        }
      } catch {}
    }, 8000);
  }, []);

  const stopKeepAlive = useCallback(() => {
    if (keepAliveRef.current) {
      clearInterval(keepAliveRef.current);
      keepAliveRef.current = null;
    }
  }, []);

  // Prime the audio pipeline inside a user gesture so the first real
  // utterance isn't blocked by autoplay policy.
  const warmUp = useCallback(() => {
    if (!window.speechSynthesis) return;
    try {
      const u = new SpeechSynthesisUtterance(' ');
      u.volume = 0;
      if (voiceRef.current) u.voice = voiceRef.current;
      window.speechSynthesis.speak(u);
    } catch {}
  }, []);

  const stop = useCallback(() => {
    generationRef.current += 1;
    stopKeepAlive();
    try {
      window.speechSynthesis?.cancel();
    } catch {}
    startedRef.current = false;
    setIsSpeaking(false);
  }, [stopKeepAlive]);

  const speak = useCallback(
    async (text: string): Promise<void> => {
      const clean = sanitize(text);
      if (!clean) return;
      if (typeof window === 'undefined' || !window.speechSynthesis) return;

      // Invalidate any in-flight speech so its callbacks can't fire onEnd.
      const gen = ++generationRef.current;
      try {
        window.speechSynthesis.cancel();
      } catch {}
      stopKeepAlive();

      const chunks = chunkText(clean);
      startedRef.current = false;
      setIsSpeaking(true);
      startKeepAlive();

      await new Promise<void>((resolve) => {
        let idx = 0;

        const finish = () => {
          if (gen !== generationRef.current) return resolve();
          stopKeepAlive();
          setIsSpeaking(false);
          if (startedRef.current) {
            startedRef.current = false;
            onEndRef.current?.();
          }
          resolve();
        };

        const speakNext = () => {
          if (gen !== generationRef.current) return resolve();
          if (idx >= chunks.length) return finish();

          const u = new SpeechSynthesisUtterance(chunks[idx++]);
          if (voiceRef.current) u.voice = voiceRef.current;
          u.lang = voiceRef.current?.lang || 'hi-IN';
          u.rate = 0.95;
          u.pitch = 1.15;
          u.volume = 1.0;

          let settled = false;
          const advance = () => {
            if (settled) return;
            settled = true;
            if (gen !== generationRef.current) return resolve();
            speakNext();
          };

          u.onstart = () => {
            if (gen !== generationRef.current) return;
            if (!startedRef.current) {
              startedRef.current = true;
              onStartRef.current?.();
            }
          };
          u.onend = advance;
          u.onerror = advance;

          try {
            window.speechSynthesis.speak(u);
          } catch {
            advance();
          }
        };

        speakNext();
      });
    },
    [startKeepAlive, stopKeepAlive],
  );

  return { speak, stop, warmUp, isSpeaking, isSupported, voiceName };
}
