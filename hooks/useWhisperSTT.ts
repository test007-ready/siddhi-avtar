'use client';

import { useState, useEffect, useCallback, useRef } from 'react';

interface UseWhisperSTTReturn {
  isListening: boolean;
  transcript: string;
  interimTranscript: string;
  startListening: () => Promise<void>;
  stopListening: () => void;
  isSupported: boolean;
  isModelLoaded: boolean;
  hasInterim: boolean;
}

export function useWhisperSTT(): UseWhisperSTTReturn {
  const [isListening, setIsListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [interimTranscript, setInterimTranscript] = useState('');
  const [isSupported, setIsSupported] = useState(false);
  const [isModelLoaded, setIsModelLoaded] = useState(false);
  const [hasInterim, setHasInterim] = useState(false);
  
  const transcriberRef = useRef<any>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const processingIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Initialize Whisper model on mount
  useEffect(() => {
    const loadModel = async () => {
      try {
        console.log('[Whisper] Loading model...');
        const { pipeline } = await import('@xenova/transformers');
        
        // Use whisper-tiny for speed (78MB) or whisper-small for better accuracy (466MB)
        transcriberRef.current = await pipeline(
          'automatic-speech-recognition',
          'Xenova/whisper-tiny'
        );
        
        console.log('[Whisper] Model loaded successfully');
        setIsModelLoaded(true);
        setIsSupported(true);
      } catch (err) {
        console.error('[Whisper] Failed to load model:', err);
        // Fallback to WASM if WebGPU not available
        try {
          const { pipeline } = await import('@xenova/transformers');
          transcriberRef.current = await pipeline(
            'automatic-speech-recognition',
            'Xenova/whisper-tiny'
          );
          console.log('[Whisper] Model loaded with WASM fallback');
          setIsModelLoaded(true);
          setIsSupported(true);
        } catch (fallbackErr) {
          console.error('[Whisper] WASM fallback also failed:', fallbackErr);
          setIsSupported(false);
        }
      }
    };

    loadModel();

    return () => {
      if (processingIntervalRef.current) {
        clearInterval(processingIntervalRef.current);
      }
    };
  }, []);

  const processAudioChunk = useCallback(async () => {
    if (!transcriberRef.current || audioChunksRef.current.length === 0) return;

    try {
      // Combine audio chunks
      const audioBlob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
      audioChunksRef.current = [];

      // Convert to ArrayBuffer
      const arrayBuffer = await audioBlob.arrayBuffer();
      const audioData = new Float32Array(arrayBuffer);

      // Transcribe with Whisper
      const result = await transcriberRef.current(audioData, {
        language: 'hindi',
        task: 'transcribe',
        return_timestamps: false,
        chunk_length_s: 5,
        stride_length_s: 1,
      });

      const text = result?.text?.trim();
      if (text) {
        console.log('[Whisper] Transcribed:', text);
        setInterimTranscript(text);
        setHasInterim(true);
        
        // Set as final transcript after a short delay
        setTimeout(() => {
          setTranscript(text);
          setInterimTranscript('');
          setHasInterim(false);
        }, 500);
      }
    } catch (err) {
      console.error('[Whisper] Transcription error:', err);
    }
  }, []);

  const startListening = useCallback(async () => {
    if (!transcriberRef.current || !isModelLoaded) {
      console.error('[Whisper] Model not ready');
      return;
    }

    try {
      // Request microphone access
      const stream = await navigator.mediaDevices.getUserMedia({ 
        audio: {
          channelCount: 1,
          sampleRate: 16000,
          echoCancellation: true,
          noiseSuppression: true,
        } 
      });
      streamRef.current = stream;

      // Create MediaRecorder
      const mediaRecorder = new MediaRecorder(stream, {
        mimeType: 'audio/webm;codecs=opus',
      });
      mediaRecorderRef.current = mediaRecorder;

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      // Start recording
      mediaRecorder.start(1000); // Collect data every 1 second
      setIsListening(true);
      console.log('[Whisper] Started listening');

      // Process audio chunks every 2 seconds for realtime feel
      processingIntervalRef.current = setInterval(() => {
        processAudioChunk();
      }, 2000);

    } catch (err) {
      console.error('[Whisper] Failed to start listening:', err);
    }
  }, [isModelLoaded, processAudioChunk]);

  const stopListening = useCallback(() => {
    if (mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      mediaRecorderRef.current = null;
    }

    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    }

    if (processingIntervalRef.current) {
      clearInterval(processingIntervalRef.current);
      processingIntervalRef.current = null;
    }

    setIsListening(false);
    console.log('[Whisper] Stopped listening');

    // Process any remaining audio
    setTimeout(() => {
      processAudioChunk();
    }, 100);
  }, [processAudioChunk]);

  const resetTranscript = useCallback(() => {
    setTranscript('');
    setInterimTranscript('');
    setHasInterim(false);
  }, []);

  return {
    isListening,
    transcript,
    interimTranscript,
    startListening,
    stopListening,
    isSupported,
    isModelLoaded,
    hasInterim,
  };
}
