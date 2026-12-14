// Platform Admin: which features each enterprise gets, through packages plus per-enterprise exceptions.
import { useState } from 'react';
import { Plus } from 'lucide-react';
import { api } from '../api.js';
import { useApp, useApi } from '../context/AppContext.jsx';
import { Card, Table, Button, Modal, Field, Input, Select, Badge, Loading, ErrorBox } from './ui.jsx';

const GROUPS = [['page', 'Menu pages'], ['addon', 'Add-ons']];
const ALWAYS_ON = 'Status Dashboard and Enterprise Setup are always included.';

/** The package choice on the "Onboard enterprise" forms. */
export function usePackageField() {
  const { user } = useApp();
  const { data } = useApi('/platform/features', { skip: user?.role !== 'platform_admin' });
  const list = data?.packages || [{ id: 'basic', name: 'Basic' }, { id: 'standard', name: 'Standard' }, { id: 'full', name: 'Full' }];
  return { key: 'packageId', label: 'Package (features they get)', options: list.map((p) => ({ value: p.id, label: p.name })), required: true, default: 'standard' };
}

function Checklist({ catalog, checked, onToggle, base }) {
  return (
    <div className="space-y-3">
      {GROUPS.map(([kind, title]) => (
        <div key={kind}>
          <div className="text-xs font-medium text-slate-500 mb-1.5">{title}</div>
          <div className="grid sm:grid-cols-2 gap-x-4 gap-y-1.5">
            {Object.entries(catalog).filter(([, f]) => f.kind === kind).map(([key, f]) => {
              const blocked = f.requires && !checked[f.requires];
              return (
                <label key={key} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={!blocked && !!checked[key]} disabled={blocked} onChange={(e) => onToggle(key, e.target.checked)} />
                  <span className={blocked ? 'text-slate-400' : ''}>{f.label}</span>
                  {blocked && <span className="text-[11px] text-slate-400">needs {catalog[f.requires].label}</span>}
                  {!blocked && base && !!checked[key] !== base.includes(key) && <Badge tone="amber">{checked[key] ? 'added' : 'removed'}</Badge>}
                </label>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

const asMap = (catalog, list) => Object.fromEntries(Object.keys(catalog).map((k) => [k, list.includes(k)]));

function PackageForm({ catalog, pkg, onSave }) {
  const [name, setName] = useState(pkg?.name || '');
  const [checked, setChecked] = useState(() => asMap(catalog, pkg?.features || []));
  const [err, setErr] = useState(null);
  const save = async (e) => {
    e.preventDefault(); setErr(null);
    try { await onSave({ name, features: Object.keys(checked).filter((k) => checked[k]) }); } catch (x) { setErr(x); }
  };
  return (
    <form onSubmit={save} className="space-y-4">
      <Field label="Package name"><Input required value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Checklist catalog={catalog} checked={checked} onToggle={(k, v) => setChecked({ ...checked, [k]: v })} />
      <p className="text-xs text-slate-500">{ALWAYS_ON}{pkg?.enterprises ? ` Saving changes what ${pkg.enterprises} enterprise${pkg.enterprises > 1 ? 's' : ''} on this package can use.` : ''}</p>
      <ErrorBox error={err} />
      <div className="flex justify-end"><Button type="submit">Save package</Button></div>
    </form>
  );
}

function EnterpriseForm({ catalog, packages, tenant, onSave }) {
  const [packageId, setPackageId] = useState(tenant.packageId);
  const [checked, setChecked] = useState(tenant.features);
  const [err, setErr] = useState(null);
  const pkg = packages.find((p) => p.id === packageId);
  const pick = (id) => { setPackageId(id); setChecked(asMap(catalog, packages.find((p) => p.id === id).features)); };
  const effective = (k) => !!checked[k] && (!catalog[k].requires || !!checked[catalog[k].requires]);
  const losing = Object.keys(catalog).filter((k) => tenant.features[k] && !effective(k));
  const save = async (e) => {
    e.preventDefault(); setErr(null);
    try { await onSave({ packageId, features: checked }); } catch (x) { setErr(x); }
  };
  return (
    <form onSubmit={save} className="space-y-4">
      <Field label="Package" hint="Choosing a package resets the ticks below to what it contains"><Select value={packageId} onChange={(e) => pick(e.target.value)} options={packages.map((p) => ({ value: p.id, label: p.name }))} /></Field>
      <Checklist catalog={catalog} checked={checked} base={pkg.features} onToggle={(k, v) => setChecked({ ...checked, [k]: v })} />
      <p className="text-xs text-slate-500">{ALWAYS_ON}</p>
      {losing.length > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 space-y-1">
          <div>Switching off: <b>{losing.map((k) => catalog[k].label).join(', ')}</b>. It disappears for everyone in {tenant.name} and stops working. The data is kept.</div>
          {losing.includes('sso') && <div>People who use company sign-in will have to sign in with email and password, and “SSO only” stops applying.</div>}
          {losing.includes('customRoles') && <div>Roles and permissions already set up keep applying; they just cannot be changed.</div>}
        </div>
      )}
      <ErrorBox error={err} />
      <div className="flex justify-end"><Button type="submit">Save features</Button></div>
    </form>
  );
}

export function FeaturesPanel() {
  const { notify, reloadMe, refresh } = useApp();
  const { data, error, loading, reload } = useApi('/platform/features');
  const [modal, setModal] = useState(null); // { kind: 'package'|'tenant', row }
  const [delErr, setDelErr] = useState(null);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const { catalog, packages, tenants } = data;
  const done = (msg) => { notify(msg); setModal(null); reload(); refresh(); reloadMe(); };
  const remove = async (p) => {
    setDelErr(null);
    try { await api(`/platform/packages/${p.id}`, { method: 'DELETE' }); done('Package deleted'); } catch (e) { setDelErr(e); }
  };
  const labels = (keys) => keys.map((k) => catalog[k].label).join(', ');

  return (
    <div className="space-y-4">
      <Card title="Enterprise features" subtitle="What each enterprise can use. A switched-off feature is hidden from all its users, including you while you are inside that enterprise.">
        <Table rows={tenants} empty="No enterprises yet" columns={[
          { key: 'name', label: 'Enterprise', render: (r) => <span className="font-medium">{r.name}</span> },
          { key: 'packageId', label: 'Package', render: (r) => <Badge tone="indigo">{packages.find((p) => p.id === r.packageId)?.name}</Badge> },
          { key: 'overrides', label: 'Exceptions for this enterprise', render: (r) => {
            const added = Object.keys(r.overrides).filter((k) => r.overrides[k]);
            const removed = Object.keys(r.overrides).filter((k) => !r.overrides[k]);
            return <div className="text-xs space-y-0.5">{added.length > 0 && <div className="text-emerald-700">Added: {labels(added)}</div>}{removed.length > 0 && <div className="text-amber-700">Removed: {labels(removed)}</div>}{!added.length && !removed.length && <span className="text-slate-400">None</span>}</div>;
          } },
          { key: 'count', label: 'Features on', right: true, render: (r) => `${Object.values(r.features).filter(Boolean).length} of ${Object.keys(catalog).length}` },
          { key: 'act', label: '', render: (r) => <div className="flex justify-end"><Button size="sm" variant="secondary" onClick={() => setModal({ kind: 'tenant', row: r })}>Change</Button></div> },
        ]} />
      </Card>

      <Card title="Packages" subtitle="Changing a package applies to every enterprise on it; their exceptions stay."
        actions={<Button size="sm" icon={Plus} onClick={() => setModal({ kind: 'package' })}>New package</Button>}>
        <Table rows={packages} columns={[
          { key: 'name', label: 'Package', render: (r) => <span className="font-medium">{r.name}</span> },
          { key: 'features', label: 'Includes', render: (r) => <div className="text-xs text-slate-600 max-w-2xl">{labels(r.features.filter((k) => catalog[k])) || 'Dashboard and Setup only'}</div> },
          { key: 'enterprises', label: 'Enterprises', right: true },
          { key: 'act', label: '', render: (r) => <div className="flex justify-end gap-1"><Button size="sm" variant="ghost" onClick={() => setModal({ kind: 'package', row: r })}>Edit</Button>{!r.builtIn && <Button size="sm" variant="ghost" onClick={() => remove(r)}>Delete</Button>}</div> },
        ]} />
        <ErrorBox error={delErr} />
      </Card>

      <Modal open={!!modal} onClose={() => setModal(null)} wide title={modal?.kind === 'tenant' ? `Features · ${modal.row.name}` : modal?.row ? `Edit package · ${modal.row.name}` : 'New package'}>
        {modal?.kind === 'tenant' && <EnterpriseForm key={modal.row.id} catalog={catalog} packages={packages} tenant={modal.row} onSave={async (body) => { await api(`/platform/tenants/${modal.row.id}/features`, { method: 'PUT', body }); done(`Features updated for ${modal.row.name}`); }} />}
        {modal?.kind === 'package' && <PackageForm key={modal.row?.id || 'new'} catalog={catalog} pkg={modal.row} onSave={async (body) => { await api(modal.row ? `/platform/packages/${modal.row.id}` : '/platform/packages', { method: modal.row ? 'PUT' : 'POST', body }); done('Package saved'); }} />}
      </Modal>
    </div>
  );
}
