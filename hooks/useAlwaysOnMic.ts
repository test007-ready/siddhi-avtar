'use client';

import { useState, useEffect, useCallback, useRef } from 'react';

export type MicPermissionState = 'prompt' | 'granted' | 'denied' | 'unsupported';
export type MicActivityState = 'idle' | 'listening' | 'processing';

interface UseAlwaysOnMicReturn {
  permissionState: MicPermissionState;
  activityState: MicActivityState;
  isListening: boolean;
  transcript: string;
  interimTranscript: string;
  startSession: () => Promise<void>;
  stopSession: () => void;
  setTtsPlaying: (playing: boolean) => void;
  isSupported: boolean;
  isModelLoaded: boolean;
  hasSpeech: boolean;
}

export function useAlwaysOnMic(): UseAlwaysOnMicReturn {
  const [permissionState, setPermissionState] = useState<MicPermissionState>('prompt');
  const [activityState, setActivityState] = useState<MicActivityState>('idle');
  const [isListening, setIsListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [interimTranscript, setInterimTranscript] = useState('');
  const [isSupported, setIsSupported] = useState(false);
  const [isModelLoaded, setIsModelLoaded] = useState(false);
  const [hasSpeech, setHasSpeech] = useState(false);

  const recognitionRef = useRef<any>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const vadIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const speechStartTimeRef = useRef<number>(0);
  const lastSpeechTimeRef = useRef<number>(0);
  const permissionRequestedRef = useRef(false);
  const sessionActiveRef = useRef(false);

  const hasSpeechRef = useRef(false);
  const isListeningRef = useRef(false);
  const permissionStateRef = useRef<MicPermissionState>('prompt');
  const restartAttemptsRef = useRef(0);
  const restartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ttsPlayingRef = useRef(false);

  useEffect(() => { hasSpeechRef.current = hasSpeech; }, [hasSpeech]);
  useEffect(() => { isListeningRef.current = isListening; }, [isListening]);
  useEffect(() => { permissionStateRef.current = permissionState; }, [permissionState]);

  useEffect(() => {
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      setIsSupported(false);
      setPermissionState('unsupported');
      permissionStateRef.current = 'unsupported';
      return;
    }

    setIsSupported(true);

    const recognition = new SpeechRecognition();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'hi-IN';
    recognition.maxAlternatives = 3;

    recognition.onresult = (event: any) => {
      let interim = '';
      let final = '';

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const text = result[0].transcript;
        if (result.isFinal) {
          final += text;
        } else {
          interim += text;
        }
      }

      // Echo guard: while the avatar is speaking, the mic can pick up its own
      // voice through the speakers. Barge-in is driven by the energy VAD (which
      // uses a higher threshold during playback), NOT by STT results, so we drop
      // any transcript captured during TTS that wasn't a genuine interruption.
      if (ttsPlayingRef.current && !hasSpeechRef.current) {
        return;
      }

      if (final) {
        restartAttemptsRef.current = 0;
        setTranscript(final.trim());
        setInterimTranscript('');
        setHasSpeech(false);
        hasSpeechRef.current = false;
        setActivityState('processing');
      }
      if (interim) {
        setInterimTranscript(interim);
        if (!hasSpeechRef.current) {
          setHasSpeech(true);
          hasSpeechRef.current = true;
        }
        setActivityState('listening');
      }
    };

    recognition.onend = () => {
      if (!sessionActiveRef.current || permissionStateRef.current !== 'granted') {
        setIsListening(false);
        isListeningRef.current = false;
        setActivityState('idle');
        return;
      }
      // Exponential backoff (100ms → 3.2s) prevents a tight restart loop when
      // the engine keeps ending immediately (e.g. transient service issues).
      const attempt = Math.min(restartAttemptsRef.current, 5);
      const delay = 100 * Math.pow(2, attempt);
      restartAttemptsRef.current += 1;
      if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
      restartTimerRef.current = setTimeout(() => {
        if (!sessionActiveRef.current) return;
        try {
          recognition.start();
        } catch {}
      }, delay);
    };

    recognition.onerror = (event: any) => {
      const err = event?.error;
      if (err === 'not-allowed' || err === 'service-not-allowed') {
        setPermissionState('denied');
        permissionStateRef.current = 'denied';
        setIsListening(false);
        isListeningRef.current = false;
        setActivityState('idle');
        sessionActiveRef.current = false;
      } else if (err === 'audio-capture') {
        setPermissionState('denied');
        permissionStateRef.current = 'denied';
        sessionActiveRef.current = false;
        setIsListening(false);
        isListeningRef.current = false;
      } else if (err === 'no-speech' || err === 'aborted') {
        // Normal silence / user barge-in — onend handles restart.
      } else if (err === 'network') {
        setActivityState('idle');
        // onend will retry with backoff once connectivity returns.
      }
    };

    recognition.onstart = () => {
      restartAttemptsRef.current = 0;
      setIsListening(true);
      isListeningRef.current = true;
      setActivityState('listening');
    };

    recognitionRef.current = recognition;

    return () => {
      sessionActiveRef.current = false;
      if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
      try { recognition.abort(); } catch {}
    };
  }, []);

  const startVAD = useCallback(() => {
    if (!streamRef.current) return;

    try {
      audioContextRef.current = new AudioContext();
      if (audioContextRef.current.state === 'suspended') {
        audioContextRef.current.resume().catch(() => {});
      }
      const source = audioContextRef.current.createMediaStreamSource(streamRef.current);
      const analyser = audioContextRef.current.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.8;
      source.connect(analyser);
      analyserRef.current = analyser;

      const bufferLength = analyser.frequencyBinCount;
      const dataArray = new Uint8Array(bufferLength);

      vadIntervalRef.current = setInterval(() => {
        if (!analyserRef.current) return;

        analyserRef.current.getByteFrequencyData(dataArray);

        let sum = 0;
        for (let i = 0; i < bufferLength; i++) {
          sum += dataArray[i] * dataArray[i];
        }
        const rms = Math.sqrt(sum / bufferLength);
        const dbfs = 20 * Math.log10(Math.max(rms, 1) / 255);

        // During avatar playback require a louder, longer utterance to count as
        // a real barge-in, so speaker echo doesn't falsely interrupt the TTS.
        const speaking = ttsPlayingRef.current;
        const threshold = speaking ? -30 : -40;
        const minSpeechMs = speaking ? 350 : 200;
        const isSpeech = dbfs > threshold;
        const now = Date.now();

        if (isSpeech) {
          if (!hasSpeechRef.current) {
            if (speechStartTimeRef.current === 0) speechStartTimeRef.current = now;
            if (now - speechStartTimeRef.current >= minSpeechMs) {
              setHasSpeech(true);
              hasSpeechRef.current = true;
              lastSpeechTimeRef.current = now;
            }
          } else {
            lastSpeechTimeRef.current = now;
          }
        } else if (hasSpeechRef.current) {
          // Endpointing: 450ms of trailing silence ends the turn (industry range
          // 380–550ms) — long enough to not clip natural pauses mid-sentence.
          if (now - lastSpeechTimeRef.current >= 450) {
            setHasSpeech(false);
            hasSpeechRef.current = false;
            speechStartTimeRef.current = 0;
            setActivityState('processing');
          }
        } else {
          speechStartTimeRef.current = 0;
        }
      }, 50);
    } catch {}
  }, []);

  const stopVAD = useCallback(() => {
    if (vadIntervalRef.current) {
      clearInterval(vadIntervalRef.current);
      vadIntervalRef.current = null;
    }
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (audioContextRef.current) {
      audioContextRef.current.close();
      audioContextRef.current = null;
    }
    analyserRef.current = null;
  }, []);

  const requestPermission = useCallback(async (): Promise<boolean> => {
    if (permissionStateRef.current === 'granted') return true;
    if (permissionRequestedRef.current) return false;

    permissionRequestedRef.current = true;

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        setPermissionState('unsupported');
        permissionStateRef.current = 'unsupported';
        return false;
      }

      // Check if microphone permission is available
      if (navigator.permissions) {
        try {
          const result = await navigator.permissions.query({ name: 'microphone' as PermissionName });
          if (result.state === 'denied') {
            setPermissionState('denied');
            permissionStateRef.current = 'denied';
            permissionRequestedRef.current = false;
            return false;
          }
        } catch {
          // Permissions API not supported, continue with getUserMedia
        }
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          sampleRate: 16000,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      streamRef.current = stream;
      setPermissionState('granted');
      permissionStateRef.current = 'granted';
      startVAD();
      return true;
    } catch {
      setPermissionState('denied');
      permissionStateRef.current = 'denied';
      permissionRequestedRef.current = false;
      return false;
    }
  }, [startVAD]);

  const startSession = useCallback(async () => {
    const granted = await requestPermission();
    if (!granted) return;

    sessionActiveRef.current = true;

    if (recognitionRef.current) {
      try {
        recognitionRef.current.start();
      } catch {}
    }
  }, [requestPermission]);

  const setTtsPlaying = useCallback((playing: boolean) => {
    ttsPlayingRef.current = playing;
    if (playing) {
      // Entering playback: clear any half-formed barge-in so echo at the very
      // start of TTS can't immediately re-trigger an interruption.
      speechStartTimeRef.current = 0;
    }
  }, []);

  const stopSession = useCallback(() => {
    sessionActiveRef.current = false;

    if (restartTimerRef.current) {
      clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    restartAttemptsRef.current = 0;

    if (recognitionRef.current) {
      try { recognitionRef.current.stop(); } catch {}
    }

    stopVAD();

    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    }

    setIsListening(false);
    isListeningRef.current = false;
    setActivityState('idle');
    setHasSpeech(false);
    hasSpeechRef.current = false;
    setPermissionState('prompt');
    permissionStateRef.current = 'prompt';
    permissionRequestedRef.current = false;
  }, [stopVAD]);

  useEffect(() => {
    return () => {
      sessionActiveRef.current = false;
      stopSession();
    };
  }, [stopSession]);

  return {
    permissionState,
    activityState,
    isListening,
    transcript,
    interimTranscript,
    startSession,
    stopSession,
    setTtsPlaying,
    isSupported,
    isModelLoaded,
    hasSpeech,
  };
}
