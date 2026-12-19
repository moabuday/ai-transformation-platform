// Builds a Microsoft 365 Copilot "declarative agent" app package from an Agent Builder agent.
// The administrator uploads the .zip in the Microsoft 365 admin center (Settings → Integrated apps → Upload custom apps),
// so nothing is sent to Microsoft from here and no extra permission is needed from us.

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
const crc32 = (bytes) => { let c = 0xffffffff; for (const b of bytes) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

/** A zip with stored (uncompressed) entries; plenty for a manifest and two icons. */
export function zip(files) {
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = typeof content === 'string' ? enc.encode(content) : content;
    const nameBytes = enc.encode(name);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true); local.setUint16(8, 0, true);
    local.setUint32(14, crc, true); local.setUint32(18, data.length, true); local.setUint32(22, data.length, true); local.setUint16(26, nameBytes.length, true);
    parts.push(new Uint8Array(local.buffer), nameBytes, data);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true); entry.setUint16(4, 20, true); entry.setUint16(6, 20, true); entry.setUint16(8, 0x0800, true);
    entry.setUint32(16, crc, true); entry.setUint32(20, data.length, true); entry.setUint32(24, data.length, true); entry.setUint16(28, nameBytes.length, true); entry.setUint32(42, offset, true);
    central.push(new Uint8Array(entry.buffer), nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const size = central.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, Object.keys(files).length, true); end.setUint16(10, Object.keys(files).length, true); end.setUint32(12, size, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
}

function icon(size, { fill, glyph }) {
  const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size });
  const ctx = canvas.getContext('2d');
  if (fill) { ctx.fillStyle = fill; ctx.fillRect(0, 0, size, size); }
  ctx.fillStyle = glyph; ctx.beginPath(); ctx.arc(size / 2, size / 2, size * (fill ? 0.28 : 0.32), 0, Math.PI * 2); ctx.fill();
  return new Promise((resolve) => canvas.toBlob(async (b) => resolve(new Uint8Array(await b.arrayBuffer())), 'image/png'));
}

const cut = (s, n) => String(s || '').trim().slice(0, n);

/** `agent` is an Agent Builder agent: { name, purpose, instructions, starters[] }. Returns { blob, fileName }. */
export async function declarativeAgentPackage(agent) {
  const name = cut(agent.name, 100) || 'AI assistant';
  const description = cut(agent.purpose || agent.name, 1000);
  const site = /^https:\/\/(?!localhost)/.test(window.location.origin) ? window.location.origin : 'https://example.com';
  const manifest = {
    $schema: 'https://developer.microsoft.com/json-schemas/teams/v1.19/MicrosoftTeams.schema.json', manifestVersion: '1.19', version: '1.0.0', id: crypto.randomUUID(),
    developer: { name: 'AI Transformation Platform', websiteUrl: site, privacyUrl: site, termsOfUseUrl: site },
    icons: { color: 'color.png', outline: 'outline.png' }, accentColor: '#4F46E5',
    name: { short: cut(name, 30), full: name }, description: { short: cut(description, 80) || name, full: description || name },
    copilotAgents: { declarativeAgents: [{ id: 'declarativeAgent', file: 'declarativeAgent.json' }] },
  };
  const definition = {
    $schema: 'https://developer.microsoft.com/json-schemas/copilot/declarative-agent/v1.0/schema.json', version: 'v1.0', name: cut(name, 100), description,
    instructions: cut(agent.instructions, 8000),
    ...((agent.starters || []).length ? { conversation_starters: agent.starters.slice(0, 6).map((s) => ({ title: cut(s, 60), text: cut(s, 200) })) } : {}),
  };
  const blob = zip({
    'manifest.json': JSON.stringify(manifest, null, 2), 'declarativeAgent.json': JSON.stringify(definition, null, 2),
    'color.png': await icon(192, { fill: '#4F46E5', glyph: '#ffffff' }), 'outline.png': await icon(32, { glyph: '#000000' }),
  });
  return { blob, fileName: `${name.replace(/[^\p{L}\p{N}]+/gu, '-')}-m365-agent.zip` };
}
