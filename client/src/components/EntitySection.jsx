import { useMemo, useState } from 'react';
import { Plus, Lock, Trash2 } from 'lucide-react';
import { api, fmt } from '../api.js';
import { useApp, useApi } from '../context/AppContext.jsx';
import { Card, Table, Button, Modal, StatusBadge, Badge, Loading, ErrorBox, Select } from './ui.jsx';
import { EntityForm } from './EntityForm.jsx';

/** Renders a value for display based on field metadata. */
export function useDisplay() {
  const { lookups } = useApp();
  return (f, v) => {
    if (v == null || v === '' || (Array.isArray(v) && !v.length)) return <span className="text-slate-300">–</span>;
    switch (f.type) {
      case 'ref': return lookups?.[f.ref]?.find((o) => o.id === v)?.name?.replace(/ \(.*\)$/, '') || '–';
      case 'multiref': return v.map((id) => lookups?.[f.ref]?.find((o) => o.id === id)?.name).filter(Boolean).join(', ');
      case 'tags': return <div className="flex flex-wrap gap-1">{v.map((t) => <Badge key={t}>{t}</Badge>)}</div>;
      case 'date': return <span className="whitespace-nowrap">{fmt.date(v)}</span>;
      case 'number': return <span className="tabular">{fmt.num(v, 2)}</span>;
      case 'url': return <a href={v} target="_blank" rel="noreferrer" className="text-indigo-600 hover:underline" onClick={(e) => e.stopPropagation()}>Link</a>;
      case 'select':
        if (f.key === 'status' || f.key === 'severity') return <StatusBadge value={v} />;
        return typeof f.options?.[0] === 'object' ? f.options.find((o) => o.value === v)?.label || v : v;
      default: return v;
    }
  };
}

/**
 * Generic, role/phase-aware log section: table + create/edit forms.
 * Visibility & allowed actions come from the server (`permissions`).
 */
export function EntitySection({ entityKey, columns, title, subtitle, extraColumns = [], rowActions, filterKey, compact }) {
  const { meta, projectId, notify, project, userId } = useApp();
  const def = meta.entities[entityKey];
  const { data, error, loading, reload } = useApi(`/projects/${projectId}/e/${entityKey}`);
  const [editing, setEditing] = useState(null); // record | {} for new
  const [filter, setFilter] = useState('');
  const display = useDisplay();
  const perm = data?.permissions;

  const cols = useMemo(() => {
    const keys = columns || def.fields.slice(0, 6).map((f) => f.key);
    const base = keys.map((k) => {
      const f = def.fields.find((x) => x.key === k);
      return f ? { key: k, label: f.label, right: f.type === 'number', render: (r) => display(f, r[k]) } : null;
    }).filter(Boolean);
    return [...base, ...extraColumns, ...(rowActions ? [{ key: '_act', label: '', render: (r) => <div className="flex gap-1 justify-end" onClick={(e) => e.stopPropagation()}>{rowActions(r, { reload, perm })}</div> }] : [])];
  }, [columns, def, display, extraColumns, rowActions, reload, perm]);

  if (loading && !data) return <Card title={title || def.plural}><Loading /></Card>;
  if (error) return <Card title={title || def.plural}><ErrorBox error={error} /></Card>;

  const filterField = filterKey && def.fields.find((f) => f.key === filterKey);
  const rows = (data.rows || []).filter((r) => !filter || r[filterKey] === filter);
  const phaseText = def.phases.map((n) => `P${n}`).join(' · ');
  const canEditRow = (r) => perm.edit || (r.createdBy && r.createdBy === userId);

  const save = async (vals) => {
    if (editing?.id) await api(`/projects/${projectId}/e/${entityKey}/${editing.id}`, { method: 'PATCH', body: vals });
    else await api(`/projects/${projectId}/e/${entityKey}`, { method: 'POST', body: vals });
    notify(`${def.label} ${editing?.id ? 'updated' : 'logged'}`);
    setEditing(null);
    reload();
  };
  const remove = async () => {
    if (!window.confirm(`Delete this ${def.label.toLowerCase()}?`)) return;
    await api(`/projects/${projectId}/e/${entityKey}/${editing.id}`, { method: 'DELETE' });
    notify(`${def.label} deleted`);
    setEditing(null);
    reload();
  };

  return (
    <Card
      title={title || def.plural}
      subtitle={subtitle || <span>Relevant in {phaseText}{!perm.inPhase && <span className="text-amber-700"> · outside active phase (Phase {project.currentPhase})</span>}</span>}
      actions={
        <>
          {filterField && (
            <Select className="h-7 text-xs w-36" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={`All ${filterField.label.toLowerCase()}`}
              options={(filterField.options || []).map((o) => (typeof o === 'object' ? o : { value: o, label: o }))} />
          )}
          {perm.create ? (
            <Button size="sm" icon={Plus} onClick={() => setEditing({})}>Log {def.label.toLowerCase()}</Button>
          ) : (
            <span className="inline-flex items-center gap-1 text-[11px] text-slate-400" title="Logging is limited by your role and the active phase"><Lock size={12} /> View only</span>
          )}
        </>
      }
    >
      <Table columns={cols} rows={compact ? rows.slice(0, compact) : rows} dense
        onRowClick={(r) => setEditing(r)}
        empty={perm.ownOnly ? 'You have not logged any yet' : `No ${def.plural.toLowerCase()} yet`} />
      {compact && rows.length > compact && <div className="text-xs text-slate-400 mt-2">Showing {compact} of {rows.length}</div>}
      <Modal open={!!editing} wide={def.fields.length > 8} onClose={() => setEditing(null)} title={editing?.id ? `Edit ${def.label}` : `Log ${def.label}`}>
        {editing && (
          <>
            {editing.id && <div className="text-xs text-slate-500 mb-3">Logged by {editing.createdByName || 'system'} · {fmt.date(editing.createdAt)}{editing.phaseAtCreation && ` · during Phase ${editing.phaseAtCreation}`}</div>}
            {editing.id && !canEditRow(editing) ? (
              <div className="text-sm text-slate-600 space-y-2">
                {def.fields.map((f) => <div key={f.key} className="flex gap-3"><span className="w-44 text-slate-500 shrink-0">{f.label}</span><span>{display(f, editing[f.key])}</span></div>)}
                <p className="text-xs text-slate-400 pt-2 flex items-center gap-1"><Lock size={12} /> Your role has read-only access to this record.</p>
              </div>
            ) : (
              <EntityForm entityKey={entityKey} initial={editing} onSubmit={save} onCancel={() => setEditing(null)} submitLabel={editing.id ? 'Save changes' : `Log ${def.label.toLowerCase()}`} />
            )}
            {editing.id && perm.edit && <div className="border-t border-slate-100 mt-4 pt-3"><Button variant="ghost" size="sm" icon={Trash2} onClick={remove} className="text-red-600">Delete</Button></div>}
          </>
        )}
      </Modal>
    </Card>
  );
}
