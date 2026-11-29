import { registerPlugin } from '@capacitor/core';
import { System } from './system';
import type { UiTree } from './types';

export interface BodyTransport {
  getUiTree(): Promise<UiTree>;
  tapElement(id: string): Promise<{ tapped: string; verified?: boolean; detail?: string }>;
  typeText(id: string, text: string): Promise<{ typed: string; verified?: boolean; detail?: string }>;
  swipe(direction: 'up' | 'down' | 'left' | 'right'): Promise<{ swiped: string; verified?: boolean; detail?: string }>;
  appLaunch(packageName: string): Promise<{ launched: string; verified?: boolean; detail?: string }>;
  closeSession(): Promise<void>;
  takeScreenshot?(): Promise<{ captured: boolean; path?: string }>;
  getDeviceInfo?(): Promise<Record<string, unknown>>;
  goBack?(): Promise<{ back: boolean }>;
  goHome?(): Promise<{ home: boolean }>;
  getNotifications?(opts?: { limit?: number }): Promise<{ accessRequired: boolean; notifications: unknown[] }>;
}

interface AutomationNative {
  getUiTree(opts?: { scope?: 'active' | 'all' }): Promise<UiTree & { scope?: string }>;
  tapElement(opts: { id: string; scope?: 'active' | 'all' }): Promise<{ tapped: string; verified?: boolean; detail?: string }>;
  typeText(opts: { id: string; text: string; scope?: 'active' | 'all' }): Promise<{ typed: string; verified?: boolean; detail?: string }>;
  swipe(opts: { direction: string }): Promise<{ swiped: string; verified?: boolean; detail?: string }>;
  appLaunch(opts: { packageName: string }): Promise<{ launched: string; verified?: boolean; detail?: string }>;
  closeSession(): Promise<void>;
  takeScreenshot?(): Promise<{ captured: boolean; path?: string }>;
  goBack?(): Promise<{ back: boolean }>;
  goHome?(): Promise<{ home: boolean }>;
  getNotifications?(opts?: { limit?: number }): Promise<{ accessRequired: boolean; notifications: unknown[] }>;
}

const Automation = registerPlugin<AutomationNative>('Automation');

export class NativeTransport implements BodyTransport {
  getUiTree() { return Automation.getUiTree(); }
  /** Merged view across ALL interactive windows (dialogs, multi-window, WA transitions). */
  getUiTreeAll() { return Automation.getUiTree({ scope: 'all' }); }
  tapElement(id: string) { return Automation.tapElement({ id }); }
  tapElementAll(id: string) { return Automation.tapElement({ id, scope: 'all' }); }
  typeText(id: string, text: string) { return Automation.typeText({ id, text }); }
  typeTextAll(id: string, text: string) { return Automation.typeText({ id, text, scope: 'all' }); }
  swipe(direction: 'up' | 'down' | 'left' | 'right') { return Automation.swipe({ direction }); }
  appLaunch(packageName: string) { return Automation.appLaunch({ packageName }); }
  closeSession() { return Automation.closeSession(); }
  async takeScreenshot() {
    if (Automation.takeScreenshot) {
      return Automation.takeScreenshot();
    }
    return { captured: false };
  }

  async getDeviceInfo() {
    const info = await System.getDeviceInfo();
    return info as unknown as Record<string, unknown>;
  }

  async goBack() {
    return Automation.goBack?.() ?? { back: true };
  }

  async goHome() {
    return Automation.goHome?.() ?? { home: true };
  }

  async getNotifications(opts?: { limit?: number }) {
    return System.getNotifications(opts) as unknown as Promise<{ accessRequired: boolean; notifications: unknown[] }>;
  }
}
