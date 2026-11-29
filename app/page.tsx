'use client';

import React, { useEffect, useCallback, useRef, useState } from 'react';
import AmbientBackground from '@/components/ui/AmbientBackground';
import ConversationContainer from '@/components/avatar/ConversationContainer';
import { useAlwaysOnMic } from '@/hooks/useAlwaysOnMic';
import { useIndicTTS } from '@/hooks/useIndicTTS';
import { useConversationOrchestrator } from '@/hooks/useConversationOrchestrator';

export default function SiddhiLandingPage() {
  const {
    state,
    startConversation,
    processUserInput,
    handleClipComplete,
    handleUserStartSpeaking,
    handleUserStopSpeaking,
  } = useConversationOrchestrator();

  const {
    permissionState,
    activityState,
    isListening,
    transcript,
    interimTranscript,
    startSession,
    stopSession,
    setTtsPlaying,
    isSupported: isSpeechSupported,
    hasSpeech,
  } = useAlwaysOnMic();

  const [micError, setMicError] = useState<string | null>(null);
  const prevSpokenText = useRef<string | undefined>(undefined);
  const isTTSActive = useRef(false);
  const conversationStarted = useRef(false);
  const bargeInCooldown = useRef(false);
  const inputQueue = useRef<string[]>([]);
  const isProcessingQueue = useRef(false);

  const onTTSStart = useCallback(() => {
    isTTSActive.current = true;
    setTtsPlaying(true);
  }, [setTtsPlaying]);

  const onTTSEnd = useCallback(() => {
    isTTSActive.current = false;
    setTtsPlaying(false);
    handleClipComplete();
  }, [handleClipComplete, setTtsPlaying]);

  const { speak, stop: stopTTS, warmUp, isSpeaking } = useIndicTTS(onTTSStart, onTTSEnd);

  useEffect(() => {
    if (hasSpeech && isTTSActive.current && !bargeInCooldown.current) {
      bargeInCooldown.current = true;
      stopTTS();
      isTTSActive.current = false;
      setTtsPlaying(false);
      setTimeout(() => {
        bargeInCooldown.current = false;
      }, 200);
    }
  }, [hasSpeech, stopTTS, setTtsPlaying]);

  useEffect(() => {
    if (hasSpeech && !isTTSActive.current) {
      handleUserStartSpeaking();
    }
  }, [hasSpeech, handleUserStartSpeaking]);

  const processQueue = useCallback(async () => {
    if (isProcessingQueue.current) return;
    if (inputQueue.current.length === 0) return;

    isProcessingQueue.current = true;
    
    while (inputQueue.current.length > 0) {
      const input = inputQueue.current.shift()!;
      await processUserInput(input);
      
      if (inputQueue.current.length > 0) {
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    isProcessingQueue.current = false;
  }, [processUserInput]);

  useEffect(() => {
    if (transcript) {
      handleUserStopSpeaking();
      inputQueue.current.push(transcript);
      processQueue();
    }
  }, [transcript, handleUserStopSpeaking, processQueue]);

  useEffect(() => {
    const decision = state.lastDecision;

    if (decision.spokenText && decision.spokenText !== prevSpokenText.current) {
      prevSpokenText.current = decision.spokenText;
      stopTTS();
      speak(decision.spokenText);
    }
  }, [state.lastDecision.spokenText, speak, stopTTS]);

  const handleStart = useCallback(async () => {
    conversationStarted.current = true;
    setMicError(null);

    warmUp();
    startConversation();

    try {
      await startSession();
    } catch {
      setMicError('Microphone access denied. Please allow mic permission.');
    }
  }, [startConversation, startSession, warmUp]);

  useEffect(() => {
    if (process.env.NODE_ENV === 'development') {
      (window as any).__testInput = (text: string) => {
        inputQueue.current.push(text);
        processQueue();
      };
      (window as any).__getState = () => ({
        phase: state.phase,
        step: state.step,
        userName: state.userName,
        isProcessing: state.isProcessing,
        clip: state.avatarState.currentClip,
        queueLen: inputQueue.current.length,
        queueBusy: isProcessingQueue.current,
        display: state.displayText.slice(0, 40),
      });
    }
  }, [processQueue, state]);

  return (
    <main className="relative min-h-[100dvh]">
      <AmbientBackground />
      <ConversationContainer
        phase={state.phase}
        avatarState={state.avatarState}
        displayText={state.displayText}
        userName={state.userName}
        isProcessing={state.isProcessing}
        isListening={isListening}
        isSpeaking={isSpeaking}
        isSpeechSupported={isSpeechSupported}
        onStart={handleStart}
        onClipComplete={handleClipComplete}
        interimTranscript={interimTranscript}
        micError={micError}
        permissionState={permissionState}
        activityState={activityState}
      />
    </main>
  );
}
