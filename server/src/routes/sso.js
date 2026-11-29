// Enterprise SSO endpoints (no platform session required yet).
//   GET  /api/sso/discover?email=user@contoso.com  -> which company identity provider to use
//   POST /api/sso/exchange  (Authorization: Bearer <Firebase ID token>, body { idpToken })  -> verify + JIT-provision
import { Router } from 'express';
import { db } from '../db/store.js';
import { verifyIdToken } from '../services/auth.js';
import { tenantForEmail, exchangeSso, SSO_PROVIDERS } from '../services/sso.js';
import { emit } from '../services/events.js';
import { HttpError } from '../middleware/context.js';

export const sso = Router();

sso.get('/sso/discover', (req, res) => {
  const email = String(req.query.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, 'Enter your work email address');
  const t = tenantForEmail(email);
  if (!t) return res.status(404).json({ error: `No enterprise single sign-on is set up for ${email.split('@')[1]}. Sign in with email & password, or ask your Enterprise Admin to link your company directory.`, code: 'SSO_NOT_CONFIGURED' });
  res.json({
    enterprise: t.name,
    provider: t.sso.provider,
    providerLabel: SSO_PROVIDERS[t.sso.provider].label,
    // Restricts the Microsoft sign-in page to the enterprise's own directory / Google to its Workspace domain.
    params: t.sso.provider === 'microsoft' ? { tenant: t.sso.entraTenantId, login_hint: email, prompt: 'select_account' } : { hd: email.split('@')[1], login_hint: email, prompt: 'select_account' },
  });
});

sso.post('/sso/exchange', async (req, res, next) => {
  try {
    const h = req.header('authorization') || '';
    if (!h.startsWith('Bearer ')) throw new HttpError(401, 'Sign-in required');
    let decoded;
    try { decoded = await verifyIdToken(h.slice(7)); } catch { throw new HttpError(401, 'Your session has expired - please sign in again'); }
    const before = db.all('user').length;
    const user = await exchangeSso(decoded, req.body?.idpToken);
    if (db.all('user').length > before) {
      emit('user.provisioned', { tenantId: user.tenantId, entity: 'user', record: { id: user.id, name: user.name, email: user.email, role: user.role }, actor: { id: user.id, name: user.name, email: user.email, role: user.role } });
    }
    res.json({ ok: true, userId: user.id, tenantId: user.tenantId });
  } catch (e) {
    next(e);
  }
});
