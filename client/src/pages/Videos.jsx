import { useState } from 'react';
import { Upload, Film, ExternalLink, Play, Info, Lightbulb, Bot } from 'lucide-react';
import { ref, uploadBytesResumable } from 'firebase/storage';
import { api, fmt, fileUrl } from '../api.js';
import { storage } from '../firebase.js';

const LINK_MODE = import.meta.env.VITE_VIDEO_MODE === 'link';
import { useApp, useApi } from '../context/AppContext.jsx';
import { Card, Button, Modal, Field, Input, Select, Textarea, Badge, StatusBadge, Loading, ErrorBox, PageHeader, Empty } from '../components/ui.jsx';

/** A numbered step in the SharePoint sharing flow. */
function Step({ n, title, children }) {
  return (
    <div className="flex gap-3">
      <span className="w-6 h-6 shrink-0 rounded-full bg-indigo-600 text-white text-xs font-semibold grid place-items-center">{n}</span>
      <div className="flex-1 min-w-0 space-y-2">
        <div className="text-sm font-semibold text-slate-900">{title}</div>
        {children}
      </div>
    </div>
  );
}

/** Link mode: record, put the file in the enterprise's SharePoint folder, paste its link. */
function SharePointForm({ f, s, lookups, folderUrl, busy, err, onSubmit }) {
  return (
    <form onSubmit={onSubmit} className="space-y-5">
      <Step n={1} title="Record your screen">
        <p className="text-sm text-slate-600">On Windows 11 press <b>Win + Shift + R</b>, select the area, and save the recording. Please don't show passwords or customer details.</p>
      </Step>
      <Step n={2} title="Upload the file to SharePoint">
        {folderUrl
          ? <a href={folderUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 text-white px-3 py-2 text-sm font-medium hover:bg-indigo-700"><ExternalLink size={14} />Open SharePoint folder</a>
          : <p className="text-sm text-amber-700">No folder link is set up yet. Ask your administrator to add it under Enterprise Setup → Edit enterprise.</p>}
        <p className="text-sm text-slate-600">Drag your recording into the folder. Then select the file and choose <b>Copy link</b>.</p>
      </Step>
      <Step n={3} title="Paste the link and describe it">
        <Field label="Video link *"><Input type="url" required placeholder="Paste the SharePoint link here" {...s('videoUrl')} /></Field>
        <Field label="Title *"><Input required placeholder="e.g. Refund request handling" {...s('title')} /></Field>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Business unit *"><Select required placeholder="—" options={lookups.businessUnit.map((b) => ({ value: b.id, label: b.name }))} {...s('buId')} /></Field>
          <Field label="Process *"><Input required placeholder="e.g. Customer refunds" {...s('process')} /></Field>
        </div>
        {!lookups.businessUnit.length && <p className="text-sm text-amber-700">No business units yet. Ask your administrator to add one first.</p>}
        <details className="rounded-lg border border-slate-200 px-3 py-2">
          <summary className="cursor-pointer text-sm font-medium text-slate-700">More details (optional, helps estimate time saved)</summary>
          <div className="grid sm:grid-cols-2 gap-3 pt-3">
            <Field label="Minutes each time"><Input type="number" {...s('baselineMinutes')} /></Field>
            <Field label="Times per month"><Input type="number" {...s('occurrencesPerMonth')} /></Field>
            <Field label="How often"><Select options={['Daily', 'Weekly', 'Monthly', 'Per request']} {...s('frequency')} /></Field>
            <Field label="Tools used"><Input placeholder="e.g. Excel, CRM" {...s('toolsUsed')} /></Field>
            <Field label="What is slow or painful?" className="sm:col-span-2"><Textarea {...s('painPoints')} /></Field>
          </div>
        </details>
      </Step>
      <ErrorBox error={err} />
      <div className="flex justify-end"><Button type="submit" disabled={busy} icon={Upload}>{busy ? 'Saving…' : 'Share video'}</Button></div>
    </form>
  );
}

function UploadForm({ onDone }) {
  const { tenant } = useApp();
  const { projectId, project, lookups, notify } = useApp();
  const [f, setF] = useState({ title: '', buId: '', process: '', frequency: 'Daily', baselineMinutes: '', occurrencesPerMonth: '', toolsUsed: '', painPoints: '', videoUrl: '', analysisLink: '', analysisNotes: '' });
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [progress, setProgress] = useState(null);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      if (LINK_MODE) {
        await api(`/projects/${projectId}/videos`, { method: 'POST', body: f });
      } else if (storage) {
        // Upload straight to Firebase Storage, then register metadata with the API
        let storagePath = null;
        if (file) {
          if (!file.type.startsWith('video/')) throw new Error('Only video files are accepted');
          const ext = (file.name.split('.').pop() || 'mp4').toLowerCase().replace(/[^a-z0-9]/g, '');
          storagePath = `uploads/${project.tenantId}/${projectId}/${crypto.randomUUID()}.${ext}`;
          const task = uploadBytesResumable(ref(storage, storagePath), file, { contentType: file.type });
          await new Promise((resolve, reject) => task.on('state_changed', (s) => setProgress(Math.round((s.bytesTransferred / s.totalBytes) * 100)), reject, resolve));
        }
        await api(`/projects/${projectId}/videos`, { method: 'POST', body: { ...f, storagePath, originalName: file?.name } });
      } else {
        const form = new FormData();
        Object.entries(f).forEach(([k, v]) => form.append(k, v));
        if (file) form.append('file', file);
        await api(`/projects/${projectId}/videos`, { method: 'POST', form });
      }
      notify(LINK_MODE ? 'Video shared. Thank you!' : 'Video uploaded - event sent for external analysis');
      onDone();
    } catch (x) { setErr(x); } finally { setBusy(false); setProgress(null); }
  };
  const s = (k) => ({ value: f[k], onChange: (e) => setF({ ...f, [k]: e.target.value }) });
  if (LINK_MODE) return <SharePointForm f={f} s={s} lookups={lookups} folderUrl={tenant?.videoFolderUrl} busy={busy} err={err} onSubmit={submit} />;
  return (
    <form onSubmit={submit} className="space-y-3">
      <label className="flex flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-slate-300 py-6 cursor-pointer hover:border-indigo-400 hover:bg-indigo-50/30">
        <Upload size={22} className="text-slate-400" />
        <span className="text-sm font-medium text-slate-700">{file ? file.name : 'Choose a screen recording (MP4, MOV, WEBM)'}</span>
        <span className="text-xs text-slate-400">{file ? `${(file.size / 1048576).toFixed(1)} MB` : 'Recorded outside the platform · upload only'}</span>
        <input type="file" accept="video/*" className="hidden" onChange={(e) => setFile(e.target.files[0] || null)} />
      </label>
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Title *" className="sm:col-span-2"><Input required {...s('title')} /></Field>
        <Field label="Business unit *"><Select required placeholder="—" options={lookups.businessUnit.map((b) => ({ value: b.id, label: b.name }))} {...s('buId')} /></Field>
        <Field label="Process / workflow *"><Input required {...s('process')} /></Field>
        <Field label="Frequency"><Select options={['Daily', 'Weekly', 'Monthly', 'Per request']} {...s('frequency')} /></Field>
        <Field label="Tools used" hint="Comma separated"><Input {...s('toolsUsed')} /></Field>
        <Field label="Baseline time per occurrence (min)"><Input type="number" {...s('baselineMinutes')} /></Field>
        <Field label="Occurrences per month"><Input type="number" {...s('occurrencesPerMonth')} /></Field>
        <Field label="Pain points" className="sm:col-span-2"><Textarea {...s('painPoints')} /></Field>
        <Field label="External analysis link" className="sm:col-span-2"><Input type="url" placeholder="https://" {...s('analysisLink')} /></Field>
      </div>
      <ErrorBox error={err} />
      <div className="flex justify-end"><Button type="submit" disabled={busy} icon={Upload}>{busy ? (progress != null ? `Uploading ${progress}%…` : 'Saving…') : 'Upload video'}</Button></div>
    </form>
  );
}

function VideoCard({ v, statuses, canEdit, onSaved }) {
  const { projectId, lookups, notify } = useApp();
  const [edit, setEdit] = useState(false);
  const [f, setF] = useState({ status: v.status, analysisLink: v.analysisLink || '', analysisNotes: v.analysisNotes || '' });
  const save = async () => { await api(`/projects/${projectId}/videos/${v.id}`, { method: 'PATCH', body: f }); notify('Video updated'); setEdit(false); onSaved(); };
  const bu = lookups.businessUnit.find((b) => b.id === v.buId)?.name;
  return (
    <Card>
      <div className="flex gap-3">
        <div className="w-24 h-16 shrink-0 rounded-lg bg-slate-800 grid place-items-center text-white relative">
          {v.videoUrl ? (
            <a href={v.videoUrl} target="_blank" rel="noreferrer" aria-label="Open video"><Play size={20} /></a>
          ) : v.file?.storedName || v.file?.storagePath ? (
            <button aria-label="Play" onClick={async () => { const w = window.open('', '_blank'); w.location = await fileUrl(`/projects/${projectId}/videos/${v.id}/file`); }}><Play size={20} /></button>
          ) : <Film size={20} className="opacity-60" />}
          <span className="absolute bottom-1 right-1 text-[9px] bg-black/50 px-1 rounded">{v.videoUrl ? 'link' : v.file ? `${Math.round(v.file.size / 1048576)}MB` : 'no file'}</span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="font-medium text-sm text-slate-900 truncate" title={v.title}>{v.title}</div>
            <StatusBadge value={v.status} />
          </div>
          <div className="text-xs text-slate-500 mt-0.5">{bu} · {v.process} · {v.frequency}</div>
          <div className="flex flex-wrap gap-1.5 mt-1.5">
            <Badge>{v.baselineMinutes} min × {v.occurrencesPerMonth}/mo</Badge>
            <Badge tone="blue">{fmt.num(v.monthlyBaselineHours, 1)} baseline hrs/mo</Badge>
            {v.linkedQuickWins > 0 && <Badge tone="green"><Lightbulb size={10} />{v.linkedQuickWins} quick wins</Badge>}
            {v.linkedAgents > 0 && <Badge tone="violet"><Bot size={10} />{v.linkedAgents} agents</Badge>}
          </div>
        </div>
      </div>
      {v.painPoints && <div className="text-xs text-slate-600 mt-2"><span className="text-slate-400">Pain points: </span>{v.painPoints}</div>}
      {v.analysisNotes && <div className="text-xs text-slate-600 mt-1"><span className="text-slate-400">Analysis: </span>{v.analysisNotes}</div>}
      <div className="flex items-center justify-between mt-2 text-xs text-slate-400">
        <span>Uploaded by {v.uploadedByName} · {fmt.date(v.uploadedAt || v.createdAt)}</span>
        <div className="flex gap-2">
          {v.analysisLink && <a href={v.analysisLink} target="_blank" rel="noreferrer" className="text-indigo-600 inline-flex items-center gap-1">Analysis <ExternalLink size={11} /></a>}
          {canEdit && <button className="text-indigo-600" onClick={() => setEdit(true)}>Update</button>}
        </div>
      </div>
      <Modal open={edit} onClose={() => setEdit(false)} title="Update analysis status" footer={<Button onClick={save}>Save</Button>}>
        <div className="space-y-3">
          <Field label="Status"><Select options={statuses} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} /></Field>
          <Field label="External analysis link"><Input value={f.analysisLink} onChange={(e) => setF({ ...f, analysisLink: e.target.value })} /></Field>
          <Field label="Analysis notes"><Textarea value={f.analysisNotes} onChange={(e) => setF({ ...f, analysisNotes: e.target.value })} /></Field>
        </div>
      </Modal>
    </Card>
  );
}

export default function Videos() {
  const { projectId, meta, access, lookups } = useApp();
  const { data, error, loading, reload } = useApi(`/projects/${projectId}/videos`);
  const [open, setOpen] = useState(false);
  const [bu, setBu] = useState('');
  const canEdit = !!access.videos?.contribute;
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const rows = data.rows.filter((v) => !bu || v.buId === bu);
  return (
    <div className="space-y-5">
      <PageHeader title="Workflow videos" subtitle="Share screen recordings of how you work today, so we can find where AI can help" phases={[2]}
        actions={<>
          <Select className="w-48" value={bu} onChange={(e) => setBu(e.target.value)} placeholder="All business units" options={lookups.businessUnit.map((b) => ({ value: b.id, label: b.name }))} />
          {canEdit && <Button icon={Upload} onClick={() => setOpen(true)}>{LINK_MODE ? 'Share a video' : 'Upload video'}</Button>}
        </>} />
      <div className="flex items-start gap-2 rounded-lg bg-sky-50 border border-sky-100 px-3 py-2 text-xs text-sky-900">
        <Info size={14} className="shrink-0 mt-0.5" />
        {LINK_MODE ? 'Videos stay in your company SharePoint. Here you only share the link and a short description.' : <>Upload-only: there is no in-app recording or built-in video analysis. Each upload emits <code>aitp.video.uploaded</code> so a Power Automate flow can route it to your external analysis process and write results back.</>}
      </div>
      {rows.length ? <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">{rows.map((v) => <VideoCard key={v.id} v={v} statuses={data.statuses} canEdit={canEdit} onSaved={reload} />)}</div> : <Card><Empty title="No videos uploaded yet" icon={Film} /></Card>}
      <Modal open={open} onClose={() => setOpen(false)} title={LINK_MODE ? 'Share a workflow video' : 'Upload workflow video'} wide>
        {open && <UploadForm onDone={() => { setOpen(false); reload(); }} />}
      </Modal>
    </div>
  );
}
