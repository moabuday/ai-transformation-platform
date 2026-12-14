// Enterprise-specific settings: custom fields, roles & permissions, custom baselines.
import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { api, fmt } from '../api.js';
import { useApp } from '../context/AppContext.jsx';
import { Card, Table, Button, Modal, Field, Input, Select, Badge, ErrorBox } from './ui.jsx';

// ---------- custom fields ----------
export const customInputs = (defs = [], values = {}) => defs.map((f) => ({
  key: `c_${f.key}`, label: f.label, type: f.type === 'select' ? undefined : f.type, default: values?.[f.key] ?? '',
  options: f.type === 'select' ? f.options.map((o) => ({ value: o, label: o })) : undefined,
}));

/** Move the `c_` form inputs into the record's `custom` object. */
export const splitCustom = (v) => Object.entries(v).reduce((out, [k, x]) => {
  if (k.startsWith('c_')) out.custom[k.slice(2)] = x; else out[k] = x;
  return out;
}, { custom: {} });

export const customColumns = (defs = []) => defs.map((f) => ({ key: `c_${f.key}`, label: f.label, render: (r) => r.custom?.[f.key] ?? '–' }));

export function FieldsManager({ tenantId, kind, title, defs = [], onClose, onSaved }) {
  const [rows, setRows] = useState(() => defs.map((f) => ({ ...f, options: (f.options || []).join(', ') })));
  const [err, setErr] = useState(null);
  const set = (i, k, v) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const save = async () => {
    setErr(null);
    try {
      await api(`/tenants/${tenantId}/fields/${kind}`, { method: 'PUT', body: { fields: rows.map((r) => ({ ...r, options: String(r.options || '').split(',') })) } });
      onSaved();
    } catch (e) { setErr(e); }
  };
  return (
    <Modal open onClose={onClose} title={`Custom fields · ${title}`} wide>
      <div className="space-y-3">
        {rows.map((r, i) => (
          <div key={r.key || `new${i}`} className="grid sm:grid-cols-[2fr_1fr_2fr_auto] gap-2 items-end">
            <Field label="Field name"><Input value={r.label} onChange={(e) => set(i, 'label', e.target.value)} /></Field>
            <Field label="Type"><Select value={r.type} onChange={(e) => set(i, 'type', e.target.value)} options={['text', 'number', 'date', 'select']} /></Field>
            <Field label="Choices (for select, comma separated)"><Input value={r.options} disabled={r.type !== 'select'} onChange={(e) => set(i, 'options', e.target.value)} /></Field>
            <Button size="sm" variant="ghost" icon={Trash2} onClick={() => setRows(rows.filter((_, j) => j !== i))}>Remove</Button>
          </div>
        ))}
        {!rows.length && <p className="text-sm text-slate-500">No custom fields yet.</p>}
        <ErrorBox error={err} />
        <div className="flex justify-between">
          <Button variant="secondary" size="sm" icon={Plus} onClick={() => setRows([...rows, { label: '', type: 'text', options: '' }])}>Add field</Button>
          <Button onClick={save}>Save fields</Button>
        </div>
      </div>
    </Modal>
  );
}

// ---------- roles & permissions ----------
const LEVEL_LABELS = { none: 'No access', view: 'View only', contribute: 'View + add', manage: 'Full (add, edit, approve)' };

function RoleEditor({ tenantId, role, base, config, onSaved }) {
  const { meta, notify, tenant } = useApp();
  const custom = base !== role;
  const standard = meta.defaultRoles[base].label;
  const [label, setLabel] = useState(config.label || '');
  const [modules, setModules] = useState(config.modules || {});
  const [err, setErr] = useState(null);
  const save = async (body) => {
    setErr(null);
    try {
      await api(`/tenants/${tenantId}/roles/${role}`, { method: 'PUT', body });
      notify('Role updated');
      onSaved();
    } catch (e) { setErr(e); }
  };
  return (
    <div className="space-y-4">
      <Field label="Role name shown in this enterprise"><Input value={label} placeholder={custom ? config.label : standard} onChange={(e) => setLabel(e.target.value)} /></Field>
      <div className="grid sm:grid-cols-2 gap-3">
        {Object.entries(meta.modules).filter(([key]) => tenant?.features?.[key] !== false).map(([key, m]) => (
          <Field key={key} label={m.label}>
            <Select value={modules[key] || 'default'} onChange={(e) => setModules({ ...modules, [key]: e.target.value })}
              options={[{ value: 'default', label: custom ? `Same as ${standard}` : `Standard (${m.view.includes(base) ? 'has access' : 'no access'})` },
                ...Object.entries(LEVEL_LABELS).filter(([l]) => !(key === 'dashboard' && l === 'none')).map(([value, text]) => ({ value, label: text }))]} />
          </Field>
        ))}
      </div>
      <ErrorBox error={err} />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={() => save({})}>{custom ? `Reset to ${standard} permissions` : 'Reset to standard'}</Button>
        <Button onClick={() => save({ label, modules })}>Save role</Button>
      </div>
    </div>
  );
}

export function RolesPanel({ tenantId, data, onSaved }) {
  const { meta } = useApp();
  const { notify } = useApp();
  const [picked, setRole] = useState(data.configurableRoles[0]);
  const role = data.configurableRoles.includes(picked) ? picked : data.configurableRoles[0];
  const config = data.roleConfig[role] || {};
  const base = data.customRoles[role]?.basedOn || role;
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ label: '', basedOn: 'end_user' });
  const [err, setErr] = useState(null);
  const create = async (e) => {
    e.preventDefault(); setErr(null);
    try {
      const r = await api(`/tenants/${tenantId}/roles`, { method: 'POST', body: form });
      notify('Role created - now set its permissions');
      setAdding(false); setForm({ label: '', basedOn: 'end_user' }); setRole(r.key); onSaved();
    } catch (x) { setErr(x); }
  };
  const remove = async () => {
    try { await api(`/tenants/${tenantId}/roles/${role}`, { method: 'DELETE' }); notify('Role deleted'); onSaved(); } catch (x) { notify(x.message, 'error'); }
  };
  return (
    <Card title="Roles & permissions" subtitle="Changes apply to this enterprise only. Platform Admin and Enterprise Admin always keep full access."
      actions={<Button size="sm" icon={Plus} onClick={() => setAdding(true)}>New role</Button>}>
      <div className="flex flex-wrap gap-2 mb-4">
        {data.configurableRoles.map((r) => (
          <Button key={r} size="sm" variant={r === role ? undefined : 'secondary'} onClick={() => setRole(r)}>
            {data.roleConfig[r]?.label || meta.defaultRoles[r]?.label}{data.roleConfig[r] && !data.customRoles[r] ? ' •' : ''}
          </Button>
        ))}
      </div>
      <RoleEditor key={`${tenantId}:${role}:${JSON.stringify(config)}`} tenantId={tenantId} role={role} base={base} config={config} onSaved={onSaved} />
      {base !== role && (
        <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
          <p className="text-xs text-slate-500">Deleting this role moves its users back to {meta.defaultRoles[base].label}.</p>
          <Button size="sm" variant="ghost" icon={Trash2} onClick={remove}>Delete role</Button>
        </div>
      )}
      <Modal open={adding} onClose={() => setAdding(false)} title="New role">
        <form className="space-y-3" onSubmit={create}>
          <Field label="Role name *"><Input required value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder="e.g. Department Head" /></Field>
          <Field label="Start from" hint="The new role behaves like this one until you change its permissions">
            <Select value={form.basedOn} onChange={(e) => setForm({ ...form, basedOn: e.target.value })} options={data.configurableRoles.filter((r) => !data.customRoles[r]).map((r) => ({ value: r, label: meta.defaultRoles[r].label }))} />
          </Field>
          <ErrorBox error={err} />
          <div className="flex justify-end"><Button type="submit">Create role</Button></div>
        </form>
      </Modal>
    </Card>
  );
}

// ---------- delete confirmation ----------
export function ConfirmDelete({ target, onClose, onDone }) {
  const [typed, setTyped] = useState('');
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setErr(null); setBusy(true);
    try { await api(target.url, { method: 'DELETE' }); await onDone(); } catch (e) { setErr(e); setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={`Delete ${target.name}?`}>
      <div className="space-y-3">
        <p className="text-sm text-slate-600">{target.message}</p>
        {target.typeName && <Field label={`Type "${target.name}" to confirm`}><Input value={typed} onChange={(e) => setTyped(e.target.value)} /></Field>}
        <ErrorBox error={err} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button icon={Trash2} disabled={busy || (target.typeName && typed !== target.name)} onClick={run}>Delete</Button>
        </div>
      </div>
    </Modal>
  );
}

// ---------- custom baselines ----------
const EMPTY = { label: '', unit: '', direction: 'down', baseline: '', current: '', target: '', valuePerUnit: '', kpiId: '' };

function BaselineForm({ initial, kpis, onSubmit }) {
  const [v, setV] = useState(() => Object.fromEntries(Object.keys(EMPTY).map((k) => [k, initial[k] ?? EMPTY[k]])));
  const [err, setErr] = useState(null);
  const input = (k, type = 'number', extra = {}) => <Input type={type} step="any" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} {...extra} />;
  return (
    <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); setErr(null); try { await onSubmit(v); } catch (x) { setErr(x); } }}>
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Metric name *" className="sm:col-span-2">{input('label', 'text', { required: true, placeholder: 'e.g. Average call handling time' })}</Field>
        <Field label="Unit">{input('unit', 'text', { placeholder: 'min, %, tickets…' })}</Field>
        <Field label="Better when"><Select value={v.direction} onChange={(e) => setV({ ...v, direction: e.target.value })} options={[{ value: 'down', label: 'It goes down' }, { value: 'up', label: 'It goes up' }]} /></Field>
        <Field label="Baseline value *">{input('baseline', 'number', { required: true })}</Field>
        <Field label="Target value">{input('target')}</Field>
        <Field label="Current value" hint={v.kpiId ? 'Taken from the linked KPI when it has a reading' : undefined}>{input('current')}</Field>
        <Field label="Take current value from KPI"><Select placeholder="—" value={v.kpiId} onChange={(e) => setV({ ...v, kpiId: e.target.value })} options={kpis.map((k) => ({ value: k.id, label: k.name }))} /></Field>
        <Field label="Monthly value of 1 unit of improvement (USD)" hint="Used in the ROI report. Leave empty if not monetary." className="sm:col-span-2">{input('valuePerUnit')}</Field>
      </div>
      <ErrorBox error={err} />
      <div className="flex justify-end"><Button type="submit">Save</Button></div>
    </form>
  );
}

export function CustomBaselines({ canEdit }) {
  const { project, projectId, lookups, notify, refresh } = useApp();
  const [editing, setEditing] = useState(null);
  const rows = project.baseline?.custom || [];
  const kpis = lookups?.kpi || [];
  const save = async (custom) => {
    await api(`/projects/${projectId}`, { method: 'PATCH', body: { baseline: { custom } } });
    notify('Custom baselines updated');
    setEditing(null);
    refresh();
  };
  const submit = (v) => save(editing.id ? rows.map((r) => (r.id === editing.id ? { ...r, ...v } : r)) : [...rows, v]);
  const num = (x) => (x == null ? '–' : fmt.num(x, 1));
  return (
    <Card title="Custom baselines" subtitle="Your own metrics for this project. They appear in the ROI report and dashboard." actions={canEdit && <Button size="sm" icon={Plus} onClick={() => setEditing({})}>Add metric</Button>}>
      <Table rows={rows} empty="No custom baselines yet" columns={[
        { key: 'label', label: 'Metric', render: (r) => <span className="font-medium">{r.label}{r.unit && <span className="text-slate-400"> ({r.unit})</span>}</span> },
        { key: 'direction', label: 'Better when', render: (r) => <Badge>{r.direction === 'up' ? 'Higher' : 'Lower'}</Badge> },
        { key: 'baseline', label: 'Baseline', right: true, render: (r) => num(r.baseline) },
        { key: 'current', label: 'Current', right: true, render: (r) => (r.kpiId ? `KPI: ${kpis.find((k) => k.id === r.kpiId)?.name || 'removed'}` : num(r.current)) },
        { key: 'target', label: 'Target', right: true, render: (r) => num(r.target) },
        { key: 'valuePerUnit', label: 'USD / unit / month', right: true, render: (r) => (r.valuePerUnit ? fmt.money(r.valuePerUnit) : '–') },
        { key: 'act', label: '', render: (r) => canEdit && <div className="flex gap-1 justify-end"><Button size="sm" variant="ghost" onClick={() => setEditing(r)}>Edit</Button><Button size="sm" variant="ghost" onClick={() => save(rows.filter((x) => x.id !== r.id)).catch((e) => notify(e.message, 'error'))}>Remove</Button></div> },
      ]} />
      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing?.id ? 'Edit metric' : 'Add baseline metric'} wide>
        {editing && <BaselineForm key={editing.id || 'new'} initial={editing} kpis={kpis} onSubmit={submit} />}
      </Modal>
    </Card>
  );
}
