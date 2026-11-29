import type { BodyTransport } from './transports';
import type { ApprovalMode, ToolCall, ToolDef, ToolResult } from './types';

export const TOOLS: ToolDef[] = [
  {
    name: 'get_ui_tree',
    description: 'Read the current screen of the current screen as a numbered element list. Always call this before acting and after any action that changes the screen.',
    args: '{}',
    sideEffect: 'read',
    requiresApproval: false,
  },
  {
    name: 'tap_element',
    description: 'Tap an element by its id from the latest get_ui_tree result. Ids are only valid for the snapshot they came from.',
    args: '{"id": string}',
    sideEffect: 'write',
    requiresApproval: false,
  },
  {
    name: 'type_text',
    description: 'Set text into an editable element by id. The text is read back and verified. Sending still requires a separate tap on the send button.',
    args: '{"id": string, "text": string}',
    sideEffect: 'write',
    requiresApproval: true,
  },
  {
    name: 'swipe',
    description: 'Scroll the current screen up, down, left, or right.',
    args: '{"direction": "up" | "down" | "left" | "right"}',
    sideEffect: 'write',
    requiresApproval: false,
  },
  {
    name: 'app_launch',
    description: 'Launch an app on the phone by Android package name.',
    args: '{"packageName": string}',
    sideEffect: 'write',
    requiresApproval: true,
  },
  {
    name: 'get_device_info',
    description: 'Read real device state: battery percent, charging, free storage, free RAM, device model, Android version, screen size. Use for battery/settings/status questions.',
    args: '{}',
    sideEffect: 'read',
    requiresApproval: false,
  },
  {
    name: 'go_back',
    description: 'Press the system Back button. Use to dismiss a screen or go back.',
    args: '{}',
    sideEffect: 'write',
    requiresApproval: false,
  },
  {
    name: 'go_home',
    description: 'Press the system Home button. Use to return to the home screen.',
    args: '{}',
    sideEffect: 'write',
    requiresApproval: false,
  },
  {
    name: 'get_notifications',
    description: 'Read the latest notifications on the phone (WhatsApp, SMS, email, etc). Requires notification access permission — returns the most recent ones with app, title and text.',
    args: '{}',
    sideEffect: 'read',
    requiresApproval: false,
  },
  {
    name: 'wait',
    description: 'Wait briefly for the screen to settle before taking the next action.',
    args: '{"ms": number}',
    sideEffect: 'read',
    requiresApproval: false,
  },
  {
    name: 'screenshot',
    description: 'Capture a screenshot of the current screen. Returns the saved file path.',
    args: '{}',
    sideEffect: 'read',
    requiresApproval: false,
  },
];

const BLOCKED_PACKAGE_MARKERS = [
  'bank', 'banking', 'upi', 'crypto', 'wallet', 'authenticator', 'otp',
  'paytm', 'phonepe', 'gpay', 'googlepay', 'paypal', 'paisa', 'cred',
  'binance', 'coinbase', 'metamask', 'trustwallet', 'zerodha', 'groww', 'upstox',
  'sbi', 'hdfc', 'icici', 'axis', 'kotak', 'indusind', 'idbi', 'canara',
  'baroda', 'pnb', 'unionbank', 'federal', 'rbl', 'idfc', 'dcb',
  'dreamplug', 'snapwork',
];

const IRREVERSIBLE_TARGET = /send|post|comment|share|publish|pay|confirm|delete|submit|order|buy|checkout/i;

export function isBlockedPackage(packageName: string): boolean {
  const p = packageName.toLowerCase();
  return BLOCKED_PACKAGE_MARKERS.some((m) => p.includes(m));
}

export function isIrreversibleTarget(targetText: string): boolean {
  return IRREVERSIBLE_TARGET.test(targetText);
}

export function needsApproval(call: ToolCall, targetText: string): boolean {
  if (call.tool === 'app_launch') return true;
  if (call.tool === 'type_text') return true;
  if (call.tool === 'tap_element' && isIrreversibleTarget(targetText)) return true;
  return false;
}

export function gateRequired(call: ToolCall, targetText: string, modelFlag: boolean, mode: ApprovalMode): boolean {
  if (mode === 'full') return false;
  if (mode === 'auto') return modelFlag || needsApproval(call, targetText);
  return modelFlag || needsApproval(call, targetText);
}

export class McpClient {
  constructor(private transport: BodyTransport) {}

  validate(call: ToolCall): string | null {
    const def = TOOLS.find((t) => t.name === call.tool);
    if (!def) return `Unknown tool: ${call.tool}`;
    const a = call.args;

    switch (call.tool) {
      case 'get_ui_tree':
        return null;
      case 'tap_element':
        return typeof a.id === 'string' && a.id.length > 0 ? null : 'tap_element requires a string id';
      case 'type_text':
        if (typeof a.id !== 'string' || !a.id) return 'type_text requires a string id';
        if (typeof a.text !== 'string') return 'type_text requires string text';
        return null;
      case 'swipe':
        return ['up', 'down', 'left', 'right'].includes(a.direction as string)
          ? null : 'swipe direction must be up, down, left or right';
      case 'app_launch':
        if (typeof a.packageName !== 'string' || !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/i.test(a.packageName)) {
          return 'app_launch requires a valid Android package name';
        }
        if (isBlockedPackage(a.packageName)) {
          return 'Refused: banking, payment, crypto and authenticator apps are blacklisted';
        }
        return null;
      case 'get_device_info':
        return null;
      case 'wait':
        return typeof a.ms === 'number' && a.ms > 0 && a.ms <= 15000 ? null : 'wait requires a positive ms value up to 15000';
      case 'go_back':
        return null;
      case 'go_home':
        return null;
      case 'get_notifications':
        return null;
      case 'screenshot':
        return null;
      default:
        return `Unknown tool: ${call.tool}`;
    }
  }

  async execute(call: ToolCall): Promise<ToolResult> {
    const invalid = this.validate(call);
    if (invalid) return { ok: false, error: invalid };
    try {
      const a = call.args;
      switch (call.tool) {
        case 'get_ui_tree':
          return { ok: true, data: await this.transport.getUiTree() };
        case 'tap_element': {
          const r = await this.transport.tapElement(a.id as string);
          if (r && r.verified === false) {
            return { ok: false, error: (r as { detail?: string }).detail ?? 'Tap failed — element may be gone. Refresh the screen and try again.' };
          }
          return { ok: true, data: r };
        }
        case 'type_text': {
          const r = await this.transport.typeText(a.id as string, a.text as string);
          if (r && r.verified === false) {
            return { ok: false, error: (r as { detail?: string }).detail ?? 'Type failed — element may not be editable.' };
          }
          return { ok: true, data: r };
        }
        case 'swipe': {
          const r = await this.transport.swipe(a.direction as 'up' | 'down' | 'left' | 'right');
          if (r && r.verified === false) {
            return { ok: false, error: (r as { detail?: string }).detail ?? 'Swipe failed.' };
          }
          return { ok: true, data: r };
        }
        case 'app_launch': {
          const r = await this.transport.appLaunch(a.packageName as string);
          if (r && r.verified === false) {
            return { ok: false, error: (r as { detail?: string }).detail ?? `Cannot launch ${a.packageName} — app is not installed or has no launcher.` };
          }
          return { ok: true, data: r };
        }
        case 'get_device_info':
          if (!this.transport.getDeviceInfo) return { ok: false, error: 'device info unavailable' };
          return { ok: true, data: await this.transport.getDeviceInfo() };
        case 'wait':
          await new Promise((r) => setTimeout(r, Math.min((a.ms as number) ?? 500, 15000)));
          return { ok: true, data: { waited: Math.min((a.ms as number) ?? 500, 15000) } };
        case 'go_back': {
          const r = (await this.transport.goBack?.()) ?? { back: true };
          return r.back === false
            ? { ok: false, error: 'Back action failed — nothing to go back to.' }
            : { ok: true, data: r };
        }
        case 'go_home': {
          const r = (await this.transport.goHome?.()) ?? { home: true };
          return r.home === false
            ? { ok: false, error: 'Home action failed.' }
            : { ok: true, data: r };
        }
        case 'get_notifications':
          if (!this.transport.getNotifications) return { ok: false, error: 'notifications unavailable on this device' };
          return { ok: true, data: await this.transport.getNotifications({}) };
        case 'screenshot': {
          const r = (await this.transport.takeScreenshot?.()) ?? { captured: true };
          return r.captured === false
            ? { ok: false, error: 'Screenshot failed.' }
            : { ok: true, data: r };
        }
        default:
          return { ok: false, error: `Unknown tool: ${call.tool}` };
      }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }
}
