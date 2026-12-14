// Sign-in for AI connectors and agent models. The callback is public (the provider redirects the browser
// to it); everything else requires a signed-in platform user with rights to manage that kind of connection.
import { Router } from 'express';
import { HttpError, projectParam } from '../middleware/context.js';
import { can } from '../services/access.js';
import { featureOn } from '../services/features.js';
import { PROVIDERS, PURPOSES, configured, start, callback } from '../services/oauth.js';

const redirectUri = (req) => `${process.env.PUBLIC_API_URL || process.env.RENDER_EXTERNAL_URL || `${req.protocol}://${req.get('host')}`}/api/oauth/callback`;

export const oauthCallback = Router();
oauthCallback.get('/oauth/callback', async (req, res, next) => {
  try {
    const url = await callback(req.query);
    if (!url) return res.status(400).type('text/plain').send('This sign-in link has expired. Close this window and press Sign in again.');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.redirect(302, url);
  } catch (e) {
    next(e);
  }
});

export const oauth = Router();
oauth.param('projectId', projectParam);

const mayManage = (req, moduleKey) => can(req.ctx.tenantId, req.ctx.permRole, moduleKey, 'manage');

oauth.get('/projects/:projectId/oauth/config', (req, res) => {
  if (!mayManage(req, 'usage') && !mayManage(req, 'agents')) throw new HttpError(403, 'Your role does not have permission for this action');
  res.json({
    redirectUri: redirectUri(req),
    providers: Object.fromEntries(Object.entries(PROVIDERS).map(([k, p]) => [k, { label: p.label, ready: configured(k), variables: [p.idVar, p.secretVar] }])),
    purposes: Object.fromEntries(Object.entries(PURPOSES).map(([k, p]) => [k, p.provider])),
  });
});

oauth.post('/projects/:projectId/oauth/start', (req, res) => {
  const { purpose, returnTo } = req.body || {};
  if (!PURPOSES[purpose]) throw new HttpError(400, 'Unknown sign-in type');
  if (!mayManage(req, PURPOSES[purpose].module)) throw new HttpError(403, 'Your role does not have permission for this action');
  if (PURPOSES[purpose].module === 'usage' && !featureOn(req.ctx.tenantId, 'aiConnectors')) throw new HttpError(403, 'This feature is not switched on for your organization');
  res.json({ url: start({ purpose, userId: req.user.id, tenantId: req.ctx.tenantId, returnTo, redirectUri: redirectUri(req) }) });
});
