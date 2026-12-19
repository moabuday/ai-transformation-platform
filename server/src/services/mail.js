// Sending email from an enterprise's own mailbox.
//
//  - Microsoft 365 / Exchange Online: Microsoft Graph sendMail with an app registration from the enterprise's own
//    Entra directory (application permission Mail.Send, client credentials). The message is sent as the chosen mailbox.
//  - SMTP: any mail server the enterprise runs or rents (Google Workspace, Exchange on-premises, SendGrid, ...).
import nodemailer from 'nodemailer';

const GRAPH = 'https://graph.microsoft.com/v1.0';
const GUID = /^[0-9a-f-]{36}$/;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export const SENDER_TYPES = {
  microsoft365: { label: 'Microsoft 365 (Exchange Online)' },
  smtp: { label: 'SMTP mail server' },
};

const bad = (message) => Object.assign(new Error(message), { status: 400 });

/** Validate the settings an admin submitted (the secret is handled separately). */
export function cleanSenderConfig(type, input = {}) {
  if (!SENDER_TYPES[type]) throw bad('Choose how emails are sent');
  const fromAddress = String(input.fromAddress || '').trim().toLowerCase();
  if (!EMAIL.test(fromAddress)) throw bad('Enter the email address the notifications are sent from');
  const fromName = String(input.fromName || '').trim().slice(0, 80);
  const replyTo = String(input.replyTo || '').trim().toLowerCase();
  if (replyTo && !EMAIL.test(replyTo)) throw bad(`${replyTo} is not a valid reply-to address`);
  const common = { fromAddress, fromName, replyTo };
  if (type === 'microsoft365') {
    const tenantId = String(input.tenantId || '').trim().toLowerCase();
    const clientId = String(input.clientId || '').trim().toLowerCase();
    if (!GUID.test(tenantId) || !GUID.test(clientId)) throw bad('Enter the Entra tenant ID and application (client) ID (both look like 00000000-0000-0000-0000-000000000000)');
    return { ...common, tenantId, clientId };
  }
  const host = String(input.host || '').trim().toLowerCase();
  if (!/^[a-z0-9.-]+$/.test(host)) throw bad('Enter the SMTP server name, for example smtp.office365.com or smtp.gmail.com');
  const port = Number(input.port) || 587;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw bad('Enter a valid SMTP port (usually 587 or 465)');
  const username = String(input.username || '').trim();
  return { ...common, host, port, secure: port === 465 || !!input.secure, username };
}

/** Who a secret belongs to: a blank secret is kept only while these stay the same. */
export const secretIdentity = (type, c) => (type === 'microsoft365' ? `${c.tenantId}|${c.clientId}` : `${c.host}|${c.username}`);

const reason = (e) => String(e?.message || e).split('\n')[0].slice(0, 300);

function microsoft365(config, secret) {
  let token;
  const authorize = async () => {
    if (token && token.expires > Date.now()) return token.value;
    const res = await fetch(`https://login.microsoftonline.com/${config.tenantId}/oauth2/v2.0/token`, {
      method: 'POST', signal: AbortSignal.timeout(20000),
      body: new URLSearchParams({ client_id: config.clientId, client_secret: secret, grant_type: 'client_credentials', scope: 'https://graph.microsoft.com/.default' }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Microsoft sign-in failed (${res.status}): ${String(json.error_description || json.error || res.statusText).split('\n')[0]}`);
    token = { value: json.access_token, expires: Date.now() + ((Number(json.expires_in) || 3600) - 120) * 1000 };
    return token.value;
  };
  const people = (list) => list.map((address) => ({ emailAddress: { address } }));
  return {
    async send({ to = [], bcc = [], subject, html }) {
      const message = {
        subject,
        body: { contentType: 'HTML', content: html },
        toRecipients: people(to),
        ...(bcc.length ? { bccRecipients: people(bcc) } : {}),
        ...(config.replyTo ? { replyTo: people([config.replyTo]) } : {}),
      };
      for (let attempt = 0; ; attempt++) {
        const res = await fetch(`${GRAPH}/users/${encodeURIComponent(config.fromAddress)}/sendMail`, {
          method: 'POST', signal: AbortSignal.timeout(30000),
          headers: { authorization: `Bearer ${await authorize()}`, 'content-type': 'application/json' },
          body: JSON.stringify({ message, saveToSentItems: false }),
        });
        if (res.ok) return;
        // Exchange Online allows about 30 messages a minute per mailbox; wait as long as it asks.
        if ((res.status === 429 || res.status === 503) && attempt < 5) {
          await new Promise((r) => setTimeout(r, Math.min(Number(res.headers.get('retry-after')) || 2 ** (attempt + 1), 60) * 1000));
          continue;
        }
        const json = await res.json().catch(() => ({}));
        const msg = json.error?.message || res.statusText;
        if (res.status === 403) throw new Error(`Microsoft 365 refused to send as ${config.fromAddress}: ${msg}. Check that the app has the Mail.Send application permission with admin consent, and that it may use this mailbox.`);
        if (res.status === 404) throw new Error(`${config.fromAddress} was not found in your Microsoft 365 directory, or it has no mailbox.`);
        throw new Error(`Microsoft 365 could not send the email (${res.status}): ${msg}`);
      }
    },
    async verify() { await authorize(); },
    close() {},
  };
}

function smtp(config, secret) {
  const transport = nodemailer.createTransport({
    // Credentials are only ever sent over an encrypted connection; an internal relay without sign-in may skip TLS.
    host: config.host, port: config.port, secure: config.secure, requireTLS: !config.secure && !!config.username,
    ...(config.username ? { auth: { user: config.username, pass: secret || '' } } : {}),
    connectionTimeout: 20000, greetingTimeout: 20000, socketTimeout: 30000,
  });
  const from = config.fromName ? { name: config.fromName, address: config.fromAddress } : config.fromAddress;
  return {
    async send({ to = [], bcc = [], subject, html, text }) {
      try {
        await transport.sendMail({ from, to, bcc, subject, html, text, ...(config.replyTo ? { replyTo: config.replyTo } : {}) });
      } catch (e) {
        throw new Error(`The mail server did not accept the email: ${reason(e)}`);
      }
    },
    async verify() {
      try { await transport.verify(); } catch (e) { throw new Error(`Could not sign in to the mail server: ${reason(e)}`); }
    },
    close() { transport.close(); },
  };
}

/** A mailer for saved settings: { type, config } plus the plain-text secret. */
export function createMailer(type, config, secret) {
  if (type === 'microsoft365') return microsoft365(config, secret);
  if (type === 'smtp') return smtp(config, secret);
  throw bad('Choose how emails are sent');
}
