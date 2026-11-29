// Native WAHA observation only. No sends, auth, QR or session mutations.
const TIMEOUT_MS = 5000;
const MAX_BODY_BYTES = 256 * 1024;
const SESSION_NAME = /^[A-Za-z0-9_.-]{1,128}$/;
const SESSION_STATUSES = new Set(['WORKING', 'STOPPED', 'STARTING', 'SCAN_QR_CODE', 'FAILED']);

async function status() {
  const base = String(process.env.WAHA_URL || '').trim();
  const key = String(process.env.WAHA_API_KEY || '').trim();
  const session = String(process.env.WAHA_SESSION || '').trim();
  const out = {
    configured: !!(base && key && session), reachable: false,
    configuredSession: SESSION_NAME.test(session) ? session : null,
    sessionStatus: null, checkedAt: new Date().toISOString(), working: false
  };
  if (!out.configured) return Object.assign(out, { error: 'WAHA is not configured.' });

  let url;
  try {
    url = new URL(base);
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname ||
        url.username || url.password || url.search || url.hash || !out.configuredSession) throw new Error();
    url.pathname = url.pathname.replace(/\/+$/, '') + '/api/sessions';
  } catch {
    return Object.assign(out, { error: 'WAHA configuration is invalid.' });
  }

  const controller = new AbortController();
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('The WhatsApp session status check timed out.'));
    }, TIMEOUT_MS);
  });
  try {
    // Redirects are forbidden: this key and GET must stay on the configured endpoint.
    const sessions = await Promise.race([deadline, (async () => {
      const response = await fetch(url.toString(), {
        method: 'GET', headers: { 'X-Api-Key': key, Accept: 'application/json' },
        redirect: 'error', signal: controller.signal
      });
      if (!response || response.ok !== true || !response.body) throw new Error();
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let bytes = 0, text = '';
      try {
        while (true) {
          const part = await reader.read();
          if (part.done) break;
          bytes += part.value.byteLength;
          if (bytes > MAX_BODY_BYTES) throw new Error();
          text += decoder.decode(part.value, { stream: true });
        }
        text += decoder.decode();
      } finally {
        reader.releaseLock();
      }
      const data = JSON.parse(text);
      if (!Array.isArray(data) || !data.every(s => s && typeof s === 'object' &&
          !Array.isArray(s) && typeof s.name === 'string' && typeof s.status === 'string')) throw new Error();
      return data;
    })()]);
    const selected = sessions.filter(s => s.name === session);
    if (selected.length > 1) throw new Error();
    out.reachable = true;
    out.sessionStatus = selected.length === 0 ? 'MISSING'
      : SESSION_STATUSES.has(selected[0].status) ? selected[0].status : 'UNKNOWN';
    out.working = out.sessionStatus === 'WORKING';
    return out;
  } catch {
    controller.abort();
    return Object.assign(out, { reachable: false, sessionStatus: null, working: false,
      error: 'WAHA session status check failed.' });
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { status };
