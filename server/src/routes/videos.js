// Phase 2: upload-only workflow videos (recorded externally). No in-app recording or analysis pipeline -
// we store files + metadata + links/notes to external analysis.
import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { fileURLToPath } from 'node:url';
import { uid, nowIso, trackPending } from '../db/store.js';
import { can, canView } from '../services/access.js';
import { HttpError, projectParam, actorOf } from '../middleware/context.js';
import { emit } from '../services/events.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const UPLOAD_DIR = path.resolve(__dirname, '../../uploads');

export const videos = Router();
videos.param('projectId', projectParam);

const storage = multer.diskStorage({
  destination: (req, _file, cb) => {
    const dir = path.join(UPLOAD_DIR, req.ctx.tenantId, req.ctx.projectId);
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (_req, file, cb) => cb(null, `${uid('vid')}${path.extname(file.originalname).toLowerCase()}`),
});
const upload = multer({
  storage,
  limits: { fileSize: 2 * 1024 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => (file.mimetype.startsWith('video/') ? cb(null, true) : cb(new HttpError(415, 'Only video files are accepted'))),
});

// videoUrl = link to the recording where it is stored (SharePoint / OneDrive / Stream / Drive) - free-tier friendly.
const FIELDS = ['title', 'buId', 'process', 'frequency', 'baselineMinutes', 'occurrencesPerMonth', 'toolsUsed', 'painPoints', 'videoUrl', 'analysisLink', 'analysisNotes', 'status'];
const STATUSES = ['Uploaded', 'Analysis Requested', 'Analyzed', 'Recommendations Logged', 'Archived'];

function guard(req, write = false) {
  const { role, phase } = req.ctx;
  if (!canView(req.ctx.tenantId, req.ctx.permRole, 'videos', phase)) throw new HttpError(403, 'Workflow videos are not available for your role in this phase');
  if (write && !can(req.ctx.tenantId, req.ctx.permRole, 'videos', 'contribute')) throw new HttpError(403, 'Your role cannot upload videos');
}
function pick(body) {
  const out = {};
  for (const k of FIELDS) if (body[k] !== undefined) out[k] = ['baselineMinutes', 'occurrencesPerMonth'].includes(k) ? Number(body[k]) || 0 : k === 'toolsUsed' && typeof body[k] === 'string' ? body[k].split(',').map((s) => s.trim()).filter(Boolean) : body[k];
  if (out.status && !STATUSES.includes(out.status)) delete out.status;
  for (const k of ['videoUrl', 'analysisLink']) if (out[k] && !/^https?:\/\//i.test(out[k])) throw new HttpError(400, `${k} must be an http(s) link`);
  return out;
}

videos.get('/projects/:projectId/videos', (req, res) => {
  guard(req);
  const rows = req.ctx.repo.list('workflowVideo').sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const qw = req.ctx.repo.list('quickWin');
  const ag = req.ctx.repo.list('agentRequirement');
  res.json({
    statuses: STATUSES,
    rows: rows.map((v) => ({
      ...v,
      linkedQuickWins: qw.filter((q) => q.sourceVideoId === v.id).length,
      linkedAgents: ag.filter((a) => a.sourceVideoId === v.id).length,
      monthlyBaselineHours: Math.round(((v.baselineMinutes || 0) * (v.occurrencesPerMonth || 0)) / 6) / 10,
    })),
  });
});

// Production: the browser uploads the file to Firebase Storage (path uploads/<tenant>/<project>/...), then
// registers metadata here. The server verifies the path is inside the caller's tenant/project and the object exists.
async function bucket() {
  const { getApps, initializeApp } = await import('firebase-admin/app');
  const { getStorage } = await import('firebase-admin/storage');
  if (!getApps().length) initializeApp();
  return getStorage().bucket();
}

videos.post('/projects/:projectId/videos', (req, res, next) => {
  try { guard(req, true); } catch (e) { return next(e); }
  if (req.is('application/json')) {
    const b = req.body;
    if (!b.title) return next(new HttpError(400, 'title is required'));
    const prefix = `uploads/${req.ctx.tenantId}/${req.ctx.projectId}/`;
    if (b.storagePath && (!b.storagePath.startsWith(prefix) || b.storagePath.includes('..'))) return next(new HttpError(400, 'Invalid storage path'));
    (async () => {
      let file = null;
      if (b.storagePath) {
        const [meta] = await (await bucket()).file(b.storagePath).getMetadata().catch(() => [null]);
        if (!meta) throw new HttpError(400, 'Uploaded file not found in storage');
        if (!String(meta.contentType || '').startsWith('video/')) throw new HttpError(415, 'Only video files are accepted');
        file = { storagePath: b.storagePath, originalName: b.originalName || b.storagePath.split('/').pop(), size: Number(meta.size), mimeType: meta.contentType };
      }
      const rec = req.ctx.repo.insert('workflowVideo', {
        id: uid('wfv'), ...pick(b), status: 'Uploaded', file,
        uploadedBy: req.user.id, uploadedByName: req.user.name, createdBy: req.user.id, uploadedAt: nowIso(),
      });
      emit('video.uploaded', { tenantId: req.ctx.tenantId, projectId: req.ctx.projectId, entity: 'workflowVideo', record: rec, actor: actorOf(req) });
      res.status(201).json(rec);
    })().catch(next);
    return;
  }
  upload.single('file')(req, res, (err) => {
    if (err) return next(err.status ? err : new HttpError(400, err.message));
    if (!req.body.title) return next(new HttpError(400, 'title is required'));
    let meta;
    try { meta = pick(req.body); } catch (e) { return next(e); }
    const rec = req.ctx.repo.insert('workflowVideo', {
      id: uid('wfv'), ...meta, status: 'Uploaded',
      file: req.file ? { storedName: req.file.filename, originalName: req.file.originalname, size: req.file.size, mimeType: req.file.mimetype } : null,
      uploadedBy: req.user.id, uploadedByName: req.user.name, createdBy: req.user.id, uploadedAt: nowIso(),
    });
    emit('video.uploaded', { tenantId: req.ctx.tenantId, projectId: req.ctx.projectId, entity: 'workflowVideo', record: { ...rec, fileUrl: rec.file ? `/api/projects/${req.ctx.projectId}/videos/${rec.id}/file` : null }, actor: actorOf(req) });
    res.status(201).json(rec);
  });
});

videos.patch('/projects/:projectId/videos/:id', (req, res) => {
  guard(req, true);
  const v = req.ctx.repo.get('workflowVideo', req.params.id);
  if (!v) throw new HttpError(404, 'Video not found');
  const patch = pick(req.body);
  const rec = req.ctx.repo.update('workflowVideo', v.id, patch);
  emit('workflowVideo.updated', { tenantId: req.ctx.tenantId, projectId: req.ctx.projectId, entity: 'workflowVideo', record: rec, actor: actorOf(req) });
  res.json(rec);
});

videos.get('/projects/:projectId/videos/:id/file', (req, res) => {
  guard(req);
  const v = req.ctx.repo.get('workflowVideo', req.params.id);
  if (!v?.file) throw new HttpError(404, 'No file stored for this video (metadata-only record)');
  if (v.file.storagePath) {
    bucket().then((bk) => {
      const f = bk.file(v.file.storagePath);
      res.setHeader('Content-Type', v.file.mimeType || 'video/mp4');
      res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(v.file.originalName || 'video')}"`);
      f.createReadStream().on('error', () => res.status(404).end()).pipe(res);
    }).catch(() => res.status(500).end());
    return;
  }
  const p = path.join(UPLOAD_DIR, req.ctx.tenantId, req.ctx.projectId, v.file.storedName);
  if (!fs.existsSync(p)) throw new HttpError(404, 'File missing on disk');
  res.type(v.file.mimeType).sendFile(p);
});

videos.delete('/projects/:projectId/videos/:id', (req, res) => {
  guard(req, true);
  const v = req.ctx.repo.get('workflowVideo', req.params.id);
  if (!v) throw new HttpError(404, 'Video not found');
  if (!(req.ctx.user.allProjects || v.uploadedBy === req.user.id)) throw new HttpError(403, 'Only the uploader or a lead can delete');
  if (v.file?.storagePath) trackPending(bucket().then((bk) => bk.file(v.file.storagePath).delete()));
  else if (v.file?.storedName) fs.rmSync(path.join(UPLOAD_DIR, req.ctx.tenantId, req.ctx.projectId, v.file.storedName), { force: true });
  req.ctx.repo.remove('workflowVideo', v.id);
  emit('workflowVideo.deleted', { tenantId: req.ctx.tenantId, projectId: req.ctx.projectId, entity: 'workflowVideo', record: v, actor: actorOf(req) });
  res.status(204).end();
});
