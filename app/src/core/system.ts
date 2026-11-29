import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export interface EnvironmentReport {
  accessibilityEnabled: boolean;
  modelPresent: boolean;
  modelSizeBytes: number;
  modelBytesOnDisk?: number;
  notifications: boolean;
  availMemMb?: number;
  androidVersion?: string;
  sdkInt?: number;
  storageAvailableBytes?: number;
  storageSufficient?: boolean;
  modelDownloadProgress?: number;
}

export interface ModelProgress {
  percent: number;
  bytes: number;
  total: number;
}

export interface DeviceInfo {
  batteryPercent: number;
  charging: boolean;
  storageFreeMb: number;
  ramFreeMb: number;
  manufacturer: string;
  model: string;
  androidVersion: string;
  sdkInt: number;
  screenWidth: number;
  screenHeight: number;
  screenDensityDpi: number;
}

export interface Notification {
  packageName: string;
  appName: string;
  title: string;
  text: string;
  timestamp: number;
  category: string;
}

interface SystemNative {
  verifyEnvironment(): Promise<EnvironmentReport>;
  downloadModel(): Promise<{ started: boolean; alreadyValid?: boolean }>;
  deleteModel(): Promise<{ deleted: boolean }>;
  getDeviceInfo(): Promise<DeviceInfo>;
  getNotifications(opts?: { limit?: number }): Promise<{ accessRequired?: boolean; notifications?: Notification[] }>;
  sendSms(opts: { phone: string; body: string }): Promise<{ sent: boolean; to?: string }>;
  makeCall(opts: { phone: string }): Promise<{ calling: boolean; to?: string }>;
  requestSmsPermission(): Promise<{ requested?: boolean; granted?: boolean }>;
  requestCallPermission(): Promise<{ requested?: boolean; granted?: boolean }>;
  openNotificationAccessSettings(): Promise<void>;
  openChrome(opts: { query: string }): Promise<{ launched: boolean }>;
  openWhatsApp(opts: { text: string; phone?: string }): Promise<{ launched: boolean }>;
  openAssistantSettings(): Promise<void>;
  consumePendingVoiceCommand(): Promise<{ text: string; hasCommand: boolean }>;
  startAlwaysOnMic(): Promise<{ started: boolean; needsMicPermission?: boolean }>;
  stopAlwaysOnMic(): Promise<void>;
  alwaysOnMicEnabled(): Promise<{ enabled: boolean }>;
  openAccessibilitySettings(): Promise<void>;
  requestNotificationPermission(): Promise<void>;
  startConductor(opts?: { title?: string }): Promise<void>;
  startMission(opts: { title?: string; steps: Array<Record<string, unknown>> }): Promise<{ started: boolean; title?: string }>;
  consumeMissionResult(): Promise<{ hasResult: boolean; ok?: boolean; title?: string; detail?: string; finishedAt?: number }>;
  watchAdd(opts: { appPackage?: string; matchText?: string; action?: 'speak' | 'notify' | 'open_app' }): Promise<{ id: string; appPackage?: string; matchText?: string; action: string }>;
  watchList(): Promise<{ rules: Array<{ index: number; id: string; enabled: boolean; appPackage: string; matchText: string; action: string; hits: number }>; granted: boolean }>;
  watchRemove(opts?: { id?: string }): Promise<{ removed: number }>;
  requestBackgroundExemption(): Promise<{ exemptDialogShown: boolean }>;
  openAutoStartSettings(): Promise<{ opened: boolean; screen?: string }>;
  addListener(event: 'modelProgress', cb: (e: ModelProgress) => void): Promise<PluginListenerHandle>;
}

export const System = registerPlugin<SystemNative>('System');
