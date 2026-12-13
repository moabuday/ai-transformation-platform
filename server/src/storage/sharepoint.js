// An enterprise's own SharePoint Online site as its data store: one list, one item per record,
// reached through Microsoft Graph with an app registration from the enterprise's own directory.
export const LIST_NAME = 'AITPRecords';
const GRAPH = 'https://graph.microsoft.com/v1.0';
const CHUNK = 60000; // a multi-line text column holds just under 64,000 characters
const PARTS = ['Doc1', 'Doc2', 'Doc3', 'Doc4'];

export function clean(input) {
  const tenantId = String(input?.tenantId || '').trim().toLowerCase();
  const clientId = String(input?.clientId || '').trim().toLowerCase();
  let url;
  try { url = new URL(String(input?.siteUrl || '').trim()); } catch { url = null; }
  if (!/^[0-9a-f-]{36}$/.test(tenantId) || !/^[0-9a-f-]{36}$/.test(clientId)) throw new Error('Enter the Entra tenant ID and application (client) ID (both look like 00000000-0000-0000-0000-000000000000)');
  const site = url?.protocol === 'https:' && /^[a-z0-9-]+\.sharepoint\.com$/i.test(url.hostname) && url.pathname.match(/^\/(sites|teams)\/[^/]+/i);
  if (!site) throw new Error('The site address looks like https://yourcompany.sharepoint.com/sites/AITransformation');
  return { tenantId, clientId, siteUrl: `${url.origin}${site[0]}` };
}

export const location = (c) => c.siteUrl.toLowerCase();

/** Split without ending a part on a space, which SharePoint may trim. */
export function split(text) {
  const parts = [];
  for (let at = 0; at < text.length;) {
    let end = Math.min(at + CHUNK, text.length);
    while (end < text.length && end > at + 1 && (/\s/.test(text[end - 1]) || /\s/.test(text[end]))) end--;
    parts.push(text.slice(at, end));
    at = end;
  }
  if (parts.length > PARTS.length) throw new Error('One record is too large to store in SharePoint');
  return parts;
}

export function sharePointStore(config, clientSecret) {
  let token;
  let listUrl;
  let items; // "tenant|collection|id" -> SharePoint item id

  const authorize = async () => {
    if (token && token.expires > Date.now()) return token.value;
    const res = await fetch(`https://login.microsoftonline.com/${config.tenantId}/oauth2/v2.0/token`, {
      method: 'POST', signal: AbortSignal.timeout(20000),
      body: new URLSearchParams({ client_id: config.clientId, client_secret: clientSecret, grant_type: 'client_credentials', scope: 'https://graph.microsoft.com/.default' }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Microsoft sign-in ${res.status}: ${String(json.error_description || json.error || res.statusText).split('\n')[0]}`);
    token = { value: json.access_token, expires: Date.now() + ((Number(json.expires_in) || 3600) - 120) * 1000 };
    return token.value;
  };

  const graph = async (url, { method = 'GET', body, allow404 } = {}) => {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(url.startsWith('https://') ? url : `${GRAPH}${url}`, {
        method, signal: AbortSignal.timeout(30000),
        headers: { authorization: `Bearer ${await authorize()}`, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body && JSON.stringify(body),
      });
      if ((res.status === 429 || res.status === 503) && attempt < 4) {
        await new Promise((r) => setTimeout(r, Math.min(Number(res.headers.get('retry-after')) || 2 ** attempt, 30) * 1000));
        continue;
      }
      if (res.status === 404 && (allow404 || method === 'DELETE')) return null;
      if (res.status === 204) return null;
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`SharePoint ${res.status}: ${json.error?.message || res.statusText}`);
      return json;
    }
  };

  const list = async () => {
    if (listUrl) return listUrl;
    const url = new URL(config.siteUrl);
    const site = await graph(`/sites/${url.hostname}:${url.pathname}`);
    let found = await graph(`/sites/${site.id}/lists/${LIST_NAME}`, { allow404: true });
    if (!found) {
      found = await graph(`/sites/${site.id}/lists`, {
        method: 'POST',
        body: {
          displayName: LIST_NAME, list: { template: 'genericList' },
          columns: [
            { name: 'TenantKey', text: {}, indexed: true }, { name: 'Coll', text: {} }, { name: 'RecordId', text: {} },
            ...PARTS.map((name) => ({ name, text: { allowMultipleLines: true, textType: 'plain' } })),
          ],
        },
      });
    }
    listUrl = `/sites/${site.id}/lists/${found.id}`;
    return listUrl;
  };

  /** Every item belonging to the enterprise; also refreshes the id map. */
  const read = async (tenant) => {
    let next = `${await list()}/items?$expand=fields&$top=500`;
    const found = [];
    const ids = new Map();
    while (next) {
      const page = await graph(next);
      for (const item of page.value || []) {
        const f = item.fields || {};
        if (f.TenantKey !== tenant) continue;
        ids.set(`${tenant}|${f.Coll}|${f.RecordId}`, item.id);
        found.push(f);
      }
      next = page['@odata.nextLink'];
    }
    items = ids;
    return found;
  };

  const write = async (tenant, op) => {
    const key = `${tenant}|${op.coll}|${op.id}`;
    const base = `${await list()}/items`;
    const existing = items.get(key);
    if (op.type === 'delete') {
      if (existing) await graph(`${base}/${existing}`, { method: 'DELETE' });
      items.delete(key);
      return;
    }
    const parts = split(JSON.stringify(op.doc));
    const fields = { Title: `${op.coll}/${op.id}`, TenantKey: tenant, Coll: op.coll, RecordId: op.id, ...Object.fromEntries(PARTS.map((name, i) => [name, parts[i] || ''])) };
    if (existing) await graph(`${base}/${existing}/fields`, { method: 'PATCH', body: fields });
    else items.set(key, (await graph(base, { method: 'POST', body: { fields } })).id);
  };

  /** A few at a time: SharePoint throttles bursts. */
  const writeAll = async (tenant, ops) => {
    for (let i = 0; i < ops.length; i += 4) {
      const results = await Promise.allSettled(ops.slice(i, i + 4).map((op) => write(tenant, op)));
      const failed = results.find((r) => r.status === 'rejected');
      if (failed) throw failed.reason;
    }
  };

  return {
    async test() {
      await list();
    },
    async load(tenant) {
      return (await read(tenant)).map((f) => ({ coll: f.Coll, row: JSON.parse(PARTS.map((p) => f[p] || '').join('')) }));
    },
    async apply(tenant, ops) {
      if (!items) await read(tenant);
      await writeAll(tenant, ops);
    },
    /** Write every record first and only then remove the extra items, so a failure loses nothing. */
    async replace(tenant, records) {
      await read(tenant);
      const keep = new Set(records.map(({ coll, row }) => `${tenant}|${coll}|${row.id}`));
      await writeAll(tenant, records.map(({ coll, row }) => ({ type: 'set', coll, id: row.id, doc: row })));
      const extra = [...items.keys()].filter((k) => !keep.has(k)).map((k) => { const [, coll, id] = k.split('|'); return { type: 'delete', coll, id }; });
      await writeAll(tenant, extra);
    },
    async clear(tenant) {
      await this.replace(tenant, []);
    },
    async close() {},
  };
}
