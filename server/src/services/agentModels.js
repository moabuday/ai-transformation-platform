// AI models an enterprise connects so that agents built on the platform can be chatted with.
// These are inference API keys, separate from the read-only admin keys used by the usage connectors.
import Anthropic from '@anthropic-ai/sdk';
import { db } from '../db/store.js';
import { decryptSecret } from './secrets.js';
import { accessToken } from './oauth.js';

export const AGENT_PROVIDERS = {
  anthropic: {
    label: 'Claude (Anthropic)',
    models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'],
    help: 'Claude Console → API keys → Create key.',
  },
  openai: { label: 'ChatGPT models (OpenAI)', modelHint: 'Model name as shown in your OpenAI account', help: 'platform.openai.com → API keys → Create new secret key.' },
  azure_openai: {
    label: 'Azure OpenAI (Microsoft)', modelHint: 'Deployment name', needsEndpoint: true, signIn: 'azure_openai_chat',
    help: 'Azure portal → your Azure OpenAI resource → Keys and Endpoint. To sign in instead, your account needs the "Cognitive Services OpenAI User" role on that resource.',
  },
  gemini: { label: 'Gemini (Google)', modelHint: 'Model name as shown in Google AI Studio', signIn: 'gemini_chat', help: 'aistudio.google.com → Get API key, or sign in with a Google account that can use the Gemini API.' },
};

const MAX_TOKENS = 16000;
/** Claude models that can hand a declined request to a fallback model inside the same call. */
const FALLBACK_MODELS = /^claude-(opus-5|sonnet-5-5|fable-5-[12])/;

/** Azure keys are only ever sent to Azure hosts. */
export function cleanEndpoint(input) {
  let url;
  try { url = new URL(String(input || '').trim()); } catch { url = null; }
  if (!url || url.protocol !== 'https:' || !/^[a-z0-9-]+\.(openai\.azure\.com|services\.ai\.azure\.com|cognitiveservices\.azure\.com)$/i.test(url.hostname)) return null;
  return url.origin;
}

/** 424, not 5xx: the reason must survive production's masking of server errors. */
const fail = (message) => Object.assign(new Error(message), { status: 424 });

async function postJson(url, headers, body, label) {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(120000) })
    .catch((e) => { throw fail(`${label} could not be reached: ${e.message}`); });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw fail(`${label} ${res.status}: ${json.error?.message || res.statusText}`);
  return json;
}

async function claude({ model }, apiKey, system, messages) {
  const client = new Anthropic({ apiKey, maxRetries: 1, timeout: 120000 });
  const request = { model, max_tokens: MAX_TOKENS, system, messages };
  let res;
  try {
    res = FALLBACK_MODELS.test(model)
      ? await client.beta.messages.create({ ...request, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' })
      : await client.messages.create(request);
  } catch (e) {
    if (e instanceof Anthropic.APIError) throw fail(`Claude ${e.status ?? ''}: ${e.error?.error?.message || e.message}`);
    throw e;
  }
  if (res.stop_reason === 'refusal') return 'The model declined to answer this request. Try rephrasing it.';
  const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  return res.stop_reason === 'max_tokens' ? `${text}\n\n(The answer was cut off because it was too long.)` : text;
}

async function openAiStyle(url, headers, model, system, messages, label) {
  const json = await postJson(url, headers, { model, max_completion_tokens: MAX_TOKENS, messages: [{ role: 'system', content: system }, ...messages] }, label);
  return json.choices?.[0]?.message?.content || '';
}

async function gemini({ model, project }, auth, system, messages) {
  const json = await postJson(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    auth.token ? { authorization: `Bearer ${auth.token}`, ...(project ? { 'x-goog-user-project': project } : {}) } : { 'x-goog-api-key': auth.key },
    {
      systemInstruction: { parts: [{ text: system }] },
      contents: messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
      generationConfig: { maxOutputTokens: MAX_TOKENS },
    },
    'Gemini',
  );
  return (json.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
}

/** One reply from the connected model. messages = [{ role: 'user' | 'assistant', content }] */
export async function complete(connection, system, messages) {
  const auth = connection.oauth
    ? { token: await accessToken(connection.oauth, (oauth) => { db.update('agentModel', connection.id, { oauth }); }) }
    : { key: decryptSecret(connection.secret) };
  const apiKey = auth.key;
  let text;
  if (connection.provider === 'anthropic') text = await claude(connection, apiKey, system, messages);
  else if (connection.provider === 'openai') text = await openAiStyle('https://api.openai.com/v1/chat/completions', { authorization: `Bearer ${apiKey}` }, connection.model, system, messages, 'OpenAI');
  else if (connection.provider === 'azure_openai') text = await openAiStyle(`${connection.endpoint}/openai/v1/chat/completions`, auth.token ? { authorization: `Bearer ${auth.token}` } : { 'api-key': apiKey }, connection.model, system, messages, 'Azure OpenAI');
  else if (connection.provider === 'gemini') text = await gemini(connection, auth, system, messages);
  else throw fail('Unknown AI provider');
  return text || 'The model returned an empty answer.';
}
