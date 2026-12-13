import { useEffect, useRef, useState } from 'react';
import { LogIn, CheckCircle2 } from 'lucide-react';
import { api } from '../api.js';
import { useApp, useApi } from '../context/AppContext.jsx';
import { Button, ErrorBox, cx } from './ui.jsx';

/** Two ways to connect: sign in on the provider's page, or paste a key. */
export function AuthChoice({ value, onChange, keyLabel = 'API key' }) {
  const option = (key, label) => (
    <button type="button" aria-pressed={value === key} onClick={() => onChange(key)}
      className={cx('flex-1 rounded-lg border px-3 py-2 text-sm font-medium', value === key ? 'border-indigo-600 bg-indigo-50/60 text-indigo-800' : 'border-slate-200 text-slate-600 hover:border-slate-400')}>
      {label}
    </button>
  );
  return <div className="flex gap-2">{option('signin', 'Sign in with email')}{option('key', keyLabel)}</div>;
}

/**
 * Opens the provider's sign-in page. onDone receives a one-time code that is sent with "Save".
 * `signedInAs` is the account already saved on the connection.
 */
export default function SignInButton({ purpose, signedInAs, onDone }) {
  const { projectId } = useApp();
  const { data, error: loadError } = useApi(`/projects/${projectId}/oauth/config`);
  const [account, setAccount] = useState(null);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState(null);
  const channel = useRef(null);
  const stop = () => { channel.current?.close(); channel.current = null; setWaiting(false); };
  useEffect(() => () => channel.current?.close(), []);

  if (loadError) return <ErrorBox error={loadError} />;
  if (!data) return <p className="text-xs text-slate-500">Checking sign-in…</p>;
  const provider = data.providers[data.purposes[purpose]];

  if (!provider.ready) {
    return (
      <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 space-y-1">
        <p className="font-medium">Sign in with {provider.label} needs a one-time setup first.</p>
        <p>Register an app with {provider.label}, using this redirect address:</p>
        <code className="block break-all">{data.redirectUri}</code>
        <p>Then add {provider.variables.join(' and ')} to the server settings on Render. Until then, use the key option.</p>
      </div>
    );
  }

  const signIn = async () => {
    setError(null); stop();
    // Open the window during the click, or the browser blocks it.
    const popup = window.open('', '_blank', 'width=520,height=680');
    if (!popup) { setError(new Error('Allow pop-ups for this site, then press Sign in again.')); return; }
    popup.opener = null;
    setWaiting(true);
    channel.current = new BroadcastChannel('aitp-oauth');
    channel.current.onmessage = ({ data: result }) => {
      if (result?.purpose !== purpose) return;
      stop();
      if (result.error) setError(new Error(result.error));
      else { setAccount(result.account); onDone(result.handoff); }
    };
    try {
      const { url } = await api(`/projects/${projectId}/oauth/start`, { method: 'POST', body: { purpose, returnTo: `${window.location.origin}${import.meta.env.BASE_URL}oauth-done.html` } });
      popup.location = url;
    } catch (e) { popup.close(); stop(); setError(e); }
  };

  const who = account || signedInAs;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant={who ? 'secondary' : 'primary'} icon={LogIn} onClick={signIn}>{who ? 'Sign in again' : `Sign in with ${provider.label}`}</Button>
        {who && <span className="text-sm text-emerald-800 inline-flex items-center gap-1"><CheckCircle2 size={15} />Signed in as {who}</span>}
        {waiting && <span className="text-xs text-slate-500">Finish signing in in the new window… <button type="button" className="underline" onClick={stop}>Cancel</button></span>}
      </div>
      <ErrorBox error={error} />
    </div>
  );
}
