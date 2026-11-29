'use strict';

const crypto = require('crypto');
const nodemailer = require('nodemailer');

const PROVIDER = 'hostinger';
const KEY = 'mail:hostinger';
const SMTP_HOST = 'smtp.hostinger.com';
const SMTP_PORT = 465;
const EMAIL_PATTERN = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;

function encryptionKey() {
  const configured = String(process.env.MAIL_ENCRYPTION_KEY || '');
  if (configured.length < 32 || /[\u0000-\u001f\u007f]/.test(configured)) {
    throw new Error('Professional mail encryption is not configured.');
  }
  return /^[a-f0-9]{64}$/i.test(configured)
    ? Buffer.from(configured, 'hex')
    : crypto.createHash('sha256').update(configured, 'utf8').digest();
}

function encryptPassword(password, email) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  cipher.setAAD(Buffer.from('siddhi-professional-mail|v1|' + email, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()]);
  return {
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: ciphertext.toString('base64')
  };
}

function decryptPassword(row) {
  const iv = Buffer.from(String(row.password_iv || ''), 'base64');
  const tag = Buffer.from(String(row.password_tag || ''), 'base64');
  const data = Buffer.from(String(row.password_data || ''), 'base64');
  if (iv.length !== 12 || tag.length !== 16 || !data.length) throw new Error('Stored mail credentials are invalid.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), iv);
  decipher.setAAD(Buffer.from('siddhi-professional-mail|v1|' + row.email, 'utf8'));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

function transport(row) {
  return nodemailer.createTransport({
    host: SMTP_HOST,
    port: SMTP_PORT,
    secure: true,
    auth: { user: row.email, pass: decryptPassword(row) },
    connectionTimeout: 12000,
    greetingTimeout: 12000,
    socketTimeout: 20000,
    pool: false,
    tls: { minVersion: 'TLSv1.2' }
  });
}

async function ensureSchema(q) {
  await q(`create table if not exists siddhi_mail_accounts (
    id serial primary key,
    provider text not null unique,
    email text not null,
    display_name text not null default '',
    password_iv text,
    password_tag text,
    password_data text,
    verified_at timestamptz,
    revoked_at timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  )`);
}

function clean(values) {
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error('Mailbox details are required.');
  if (typeof values.email !== 'string' || typeof values.password !== 'string'
      || (values.displayName !== undefined && typeof values.displayName !== 'string')) {
    throw new Error('Mailbox details are invalid.');
  }
  const email = values.email.trim().toLowerCase();
  const password = values.password;
  const displayName = (values.displayName || '').trim();
  if (!EMAIL_PATTERN.test(email) || email.length > 320) throw new Error('Enter a valid professional email address.');
  if (!password || password.length > 512 || /[\u0000-\u001f\u007f]/.test(password)) throw new Error('Enter the mailbox password (1-512 characters).');
  if (displayName.length > 120 || /[\u0000-\u001f\u007f]/.test(displayName)) throw new Error('Display name must be up to 120 characters on one line.');
  return { email, password, displayName };
}

async function configure(q, values) {
  const input = clean(values);
  const encrypted = encryptPassword(input.password, input.email);
  const probe = transport({
    email: input.email,
    password_iv: encrypted.iv,
    password_tag: encrypted.tag,
    password_data: encrypted.data
  });
  try {
    await probe.verify();
  } catch {
    throw new Error('Hostinger did not accept this mailbox. Check the address and password; nothing was saved.');
  } finally {
    probe.close();
  }
  await ensureSchema(q);
  const safe = (value) => String(value).replace(/'/g, "''");
  await q(`insert into siddhi_mail_accounts
    (provider,email,display_name,password_iv,password_tag,password_data,verified_at,revoked_at,updated_at)
    values ('${PROVIDER}','${safe(input.email)}','${safe(input.displayName)}',
    '${encrypted.iv}','${encrypted.tag}','${encrypted.data}',now(),null,now())
    on conflict (provider) do update set
      email=excluded.email,display_name=excluded.display_name,
      password_iv=excluded.password_iv,password_tag=excluded.password_tag,password_data=excluded.password_data,
      verified_at=now(),revoked_at=null,updated_at=now()`);
  return { ok: true, key: KEY, kind: 'connected', account: { id: PROVIDER, label: input.email, email: input.email, displayName: input.displayName }, message: 'Professional mail verified and saved. Sending still requires your approval.' };
}

async function status(q) {
  if (!q) return { connected: false, key: KEY, account: null };
  await ensureSchema(q);
  const value = String(await q(`select email || '|' || display_name || '|' || coalesce(to_char(verified_at,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'')
    from siddhi_mail_accounts
    where provider='${PROVIDER}' and revoked_at is null and verified_at is not null
      and password_iv is not null and password_tag is not null and password_data is not null
    limit 1`) || '').trim();
  if (!value) return { connected: false, key: KEY, account: null };
  const parts = value.split('|');
  const email = parts.shift();
  return {
    connected: true,
    key: KEY,
    account: { id: PROVIDER, label: email, email, displayName: parts.slice(0, -1).join('|'), verifiedAt: parts[parts.length - 1] || null, expired: false, issues: [] }
  };
}

async function activeAccount(q) {
  await ensureSchema(q);
  const raw = String(await q(`select row_to_json(t)::text from (
    select email,display_name,password_iv,password_tag,password_data,verified_at
    from siddhi_mail_accounts
    where provider='${PROVIDER}' and revoked_at is null and verified_at is not null
      and password_iv is not null and password_tag is not null and password_data is not null
    limit 1
  ) t`) || '').trim();
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

async function sendEmails(q, { recipients, subject, body }) {
  const account = await activeAccount(q);
  if (!account) return { ok: false, sent: 0, error: 'Professional mail is not connected. Add it in SIDDHI CONNECT.' };
  const mailer = transport(account);
  let sent = 0;
  const failures = [];
  try {
    for (const recipient of recipients) {
      try {
        await mailer.sendMail({
          from: { name: account.display_name || '', address: account.email },
          to: recipient,
          subject,
          text: body
        });
        sent++;
      } catch {
        failures.push({ recipient, error: 'The mail server did not confirm the send.' });
      }
    }
  } finally {
    mailer.close();
  }
  return {
    ok: sent === recipients.length && sent > 0,
    sent,
    failed: failures.length,
    failures,
    message: sent + ' of ' + recipients.length + ' emails confirmed by the mail server.'
  };
}

async function revoke(q) {
  await ensureSchema(q);
  await q(`update siddhi_mail_accounts set revoked_at=now(),verified_at=null,
    password_iv=null,password_tag=null,password_data=null,updated_at=now()
    where provider='${PROVIDER}'`);
  return { ok: true, key: KEY, message: 'Professional mail disconnected. Future email drafts will not send until a mailbox is connected.' };
}

module.exports = { PROVIDER, KEY, configure, status, activeAccount, sendEmails, revoke, encryptPassword, decryptPassword };
