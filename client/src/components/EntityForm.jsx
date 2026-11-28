import { useState } from 'react';
import { useApp } from '../context/AppContext.jsx';
import { Field, Input, Textarea, Select, ErrorBox, Button } from './ui.jsx';

/** Metadata-driven form - fields come from the server's entity definitions. */
export function EntityForm({ entityKey, initial = {}, onSubmit, onCancel, submitLabel = 'Save', readOnlyKeys = [] }) {
  const { meta, lookups } = useApp();
  const def = meta.entities[entityKey];
  const [vals, setVals] = useState(() => {
    const v = {};
    for (const f of def.fields) v[f.key] = initial[f.key] ?? f.default ?? (['multiref', 'tags'].includes(f.type) ? [] : '');
    return v;
  });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setVals((s) => ({ ...s, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const out = {};
      for (const f of def.fields) {
        if (readOnlyKeys.includes(f.key)) continue;
        let v = vals[f.key];
        if (f.type === 'number') v = v === '' || v == null ? null : Number(v);
        if ((f.type === 'ref' || f.type === 'select' || f.type === 'date') && v === '') v = null;
        out[f.key] = v;
      }
      await onSubmit(out);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {def.fields.map((f) => {
          if (entityKey === 'kpi' && f.key === 'sourceMetric' && vals.sourceType === 'manual') return null;
          const wide = ['textarea', 'multiref', 'tags'].includes(f.type) || f.key === 'title' || f.key === 'name';
          const disabled = readOnlyKeys.includes(f.key) || (f.readOnlyOnCreate && !initial.id);
          const label = `${f.label}${f.required ? ' *' : ''}`;
          let input;
          const common = { value: vals[f.key] ?? '', onChange: (e) => set(f.key, e.target.value), disabled, required: f.required };
          switch (f.type) {
            case 'textarea': input = <Textarea {...common} />; break;
            case 'number': input = <Input type="number" step="any" {...common} />; break;
            case 'date': input = <Input type="date" {...common} />; break;
            case 'url': input = <Input type="url" placeholder="https://" {...common} />; break;
            case 'select': {
              let opts = f.options || [];
              if (entityKey === 'kpi' && f.key === 'sourceMetric') opts = opts.filter((o) => o.source === vals.sourceType);
              input = <Select options={opts} placeholder={f.required ? undefined : '—'} {...common} />;
              break;
            }
            case 'ref':
              input = <Select options={(lookups?.[f.ref] || []).filter((o) => o.id !== initial.id).map((o) => ({ value: o.id, label: o.name }))} placeholder="—" {...common} />;
              break;
            case 'multiref': {
              const opts = (lookups?.[f.ref] || []).filter((o) => o.id !== initial.id);
              const cur = vals[f.key] || [];
              input = (
                <div className="max-h-36 overflow-y-auto rounded-lg border border-slate-300 p-2 grid grid-cols-1 sm:grid-cols-2 gap-1">
                  {opts.length === 0 && <span className="text-xs text-slate-400">No options</span>}
                  {opts.map((o) => (
                    <label key={o.id} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" disabled={disabled} checked={cur.includes(o.id)} onChange={(e) => set(f.key, e.target.checked ? [...cur, o.id] : cur.filter((x) => x !== o.id))} />
                      <span className="truncate">{o.name}</span>
                    </label>
                  ))}
                </div>
              );
              break;
            }
            case 'tags':
              input = <Input value={(vals[f.key] || []).join(', ')} onChange={(e) => set(f.key, e.target.value.split(',').map((s) => s.trimStart()))} onBlur={(e) => set(f.key, e.target.value.split(',').map((s) => s.trim()).filter(Boolean))} placeholder="Comma separated" disabled={disabled} />;
              break;
            default: input = <Input {...common} />;
          }
          return <Field key={f.key} label={label} className={wide ? 'sm:col-span-2' : ''} hint={disabled && f.readOnlyOnCreate ? 'Set by the approval workflow' : undefined}>{input}</Field>;
        })}
      </div>
      <ErrorBox error={error} />
      <div className="flex justify-end gap-2 pt-1">
        {onCancel && <Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button>}
        <Button type="submit" disabled={busy}>{busy ? 'Saving…' : submitLabel}</Button>
      </div>
    </form>
  );
}
