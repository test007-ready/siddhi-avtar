import { registerPlugin } from '@capacitor/core';

export interface ContactLookup {
  granted: boolean;
  found?: boolean;
  /** The matched contact's display name */
  name?: string;
  /** International digits-only numbers, best match first (mobile preferred) */
  numbers?: string[];
}

interface ContactsNative {
  findContact(opts: { name: string }): Promise<ContactLookup>;
  requestContactsPermission(): Promise<{ requested: boolean }>;
  hasContactsPermission(): Promise<{ granted: boolean }>;
}

export const Contacts = registerPlugin<ContactsNative>('Contacts');

/** Normalize any raw number string to international digits-only form. */
export function toWaMeNumber(raw: string): string {
  let digits = raw.replace(/[^0-9+]/g, '');
  if (digits.startsWith('+')) digits = digits.slice(1);
  digits = digits.replace(/[^0-9]/g, '');
  if (digits.startsWith('0') && digits.length === 11) digits = '91' + digits.slice(1);
  if (digits.length === 10 && '6789'.includes(digits[0])) digits = '91' + digits;
  return digits;
}

/** Mask a phone number for display, e.g. 91••••••4321 → "91••••xx4321" style. */
export function maskNumber(digits: string): string {
  if (digits.length <= 4) return '••••';
  const keepHead = Math.min(2, Math.floor(digits.length / 2) - 2);
  const head = digits.slice(0, Math.max(2, keepHead));
  return `${head}•••••${digits.slice(-3)}`;
}
