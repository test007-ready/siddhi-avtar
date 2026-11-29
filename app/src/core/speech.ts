import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export type SpeechState = 'idle' | 'listening' | 'speaking' | 'processing';

export interface SpeechLevel {
  level: number;
}
export interface SpeechText {
  text: string;
}

interface SpeechNative {
  speak(opts: { text: string }): Promise<{ spoken: boolean; engine?: string }>;
  stopSpeaking(): Promise<void>;
  voiceAvailable(): Promise<{ available: boolean }>;
  setNeuralVoice(opts: { enabled: boolean }): Promise<{ enabled: boolean }>;
  neuralVoiceEnabled(): Promise<{ enabled: boolean }>;
  startListening(): Promise<{ text: string }>;
  stopListening(): Promise<void>;
  cancelListening(): Promise<void>;
  addListener(
    event: 'speechState',
    cb: (e: { state: SpeechState }) => void
  ): Promise<PluginListenerHandle>;
  addListener(event: 'speechLevel', cb: (e: SpeechLevel) => void): Promise<PluginListenerHandle>;
  addListener(event: 'speechPartial', cb: (e: SpeechText) => void): Promise<PluginListenerHandle>;
  addListener(event: 'speechResult', cb: (e: SpeechText) => void): Promise<PluginListenerHandle>;
}

export const Speech = registerPlugin<SpeechNative>('Speech');
