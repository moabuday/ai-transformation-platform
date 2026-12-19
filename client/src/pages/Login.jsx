import { useState } from 'react';
import {
  signInWithEmailAndPassword, createUserWithEmailAndPassword, sendEmailVerification, sendPasswordResetEmail,
  GoogleAuthProvider, OAuthProvider, signInWithPopup, updateProfile, reload, signOut as fbSignOut,
} from 'firebase/auth';
import { Sparkles, MailCheck, ShieldAlert, LogOut, Building2, ArrowLeft } from 'lucide-react';
import { api, setSsoGate, setSsoError, takeSsoError } from '../api.js';
import { auth } from '../firebase.js';
import { useApp } from '../context/AppContext.jsx';
import { Button, Field, Input, cx } from '../components/ui.jsx';

// Google sign-in is shown only when enabled for the Firebase project (VITE_GOOGLE_SIGNIN=true).
const GOOGLE_ENABLED = import.meta.env.VITE_GOOGLE_SIGNIN === 'true';

const friendly = (e) => ({
  'auth/invalid-credential': 'Incorrect email or password.',
  'auth/user-not-found': 'No account with this email - create one first.',
  'auth/wrong-password': 'Incorrect email or password.',
  'auth/email-already-in-use': 'An account already exists for this email - sign in instead.',
  'auth/weak-password': 'Password must be at least 6 characters.',
  'auth/popup-closed-by-user': 'Sign-in window was closed.',
  'auth/operation-not-allowed': 'This sign-in method is not enabled for the platform yet. A Platform Admin needs to turn it on in Firebase Authentication (see docs/SIGN_IN.md).',
  'auth/unauthorized-domain': 'This site is not yet authorized for this sign-in method - use email & password.',
  'auth/account-exists-with-different-credential': 'This email already has a password account here. Sign in with email & password, or ask your admin to remove the old account so you can use company sign-in.',
  'auth/popup-blocked': 'Your browser blocked the sign-in window - allow pop-ups for this site and try again.',
  'auth/cancelled-popup-request': 'Sign-in window was closed.',
}[e.code] || e.message);

function Shell({ children }) {
  return (
    <div className="min-h-screen grid place-items-center bg-slate-900 px-4">
      <div className="w-full max-w-md">
        <div className="flex items-center gap-2.5 mb-6 justify-center">
          <div className="w-9 h-9 rounded-xl bg-indigo-500 grid place-items-center"><Sparkles size={18} className="text-white" /></div>
          <div className="leading-tight">
            <div className="text-white font-semibold">AI Transformation Platform</div>
            <div className="text-xs text-slate-400">Adoption & Change Management</div>
          </div>
        </div>
        <div className="bg-white rounded-2xl shadow-xl p-6">{children}</div>
      </div>
    </div>
  );
}

export function VerifyEmail() {
  const { authUser, signOut } = useApp();
  const [msg, setMsg] = useState('');
  return (
    <Shell>
      <MailCheck className="text-indigo-600 mb-2" />
      <h2 className="font-semibold text-slate-900">Verify your email</h2>
      <p className="text-sm text-slate-600 mt-1">We sent a verification link to <b>{authUser.email}</b>. Click it, then continue.</p>
      {msg && <p className="text-sm text-emerald-700 mt-3">{msg}</p>}
      <div className="flex flex-wrap gap-2 mt-5">
        <Button onClick={async () => { await reload(auth.currentUser); if (auth.currentUser.emailVerified) { await auth.currentUser.getIdToken(true); window.location.reload(); } else setMsg('Not verified yet - check your inbox (and spam folder).'); }}>I've verified - continue</Button>
        <Button variant="secondary" onClick={async () => { await sendEmailVerification(auth.currentUser); setMsg('Verification email re-sent.'); }}>Resend email</Button>
        <Button variant="ghost" icon={LogOut} onClick={signOut}>Sign out</Button>
      </div>
    </Shell>
  );
}

export function AccessProblem({ error }) {
  const { signOut, reloadMe } = useApp();
  return (
    <Shell>
      <ShieldAlert className="text-amber-600 mb-2" />
      <h2 className="font-semibold text-slate-900">{error.code === 'NOT_INVITED' ? 'Access not set up yet' : 'Unable to sign you in'}</h2>
      <p className="text-sm text-slate-600 mt-1">{error.message}</p>
      <div className="flex gap-2 mt-5">
        <Button onClick={reloadMe}>Try again</Button>
        <Button variant="ghost" icon={LogOut} onClick={signOut}>Sign out</Button>
      </div>
    </Shell>
  );
}

export default function Login() {
  const [mode, setMode] = useState('signin');
  const [f, setF] = useState({ name: '', email: '', password: '' });
  const [err, setErr] = useState(() => takeSsoError() || '');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);
  const run = (fn) => async (e) => {
    e?.preventDefault();
    setErr(''); setInfo(''); setBusy(true);
    try { await fn(); } catch (x) { takeSsoError(); setErr(friendly(x)); } finally { setBusy(false); }
  };
  // Enterprise single sign-on: discover the company's identity provider from the work email, sign in there,
  // then have the API verify the provider's ID token and link / auto-create the user (no separate account needed).
  const companySignIn = run(async () => {
    const email = f.email.trim();
    if (!email) throw new Error('Enter your work email.');
    const d = await api(`/sso/discover?email=${encodeURIComponent(email)}`);
    const provider = d.provider === 'microsoft' ? new OAuthProvider('microsoft.com') : new GoogleAuthProvider();
    ['openid', 'email', 'profile'].forEach((s) => provider.addScope(s));
    provider.setCustomParameters(d.params);
    let release;
    setSsoGate(new Promise((r) => { release = r; }));
    try {
      const result = await signInWithPopup(auth, provider);
      const cred = d.provider === 'microsoft' ? OAuthProvider.credentialFromResult(result) : GoogleAuthProvider.credentialFromResult(result);
      if (!cred?.idToken) throw new Error('Your identity provider did not return an ID token.');
      await api('/sso/exchange', { method: 'POST', body: { idpToken: cred.idToken } });
    } catch (x) {
      setSsoError(friendly(x));
      if (auth.currentUser) await fbSignOut(auth).catch(() => {});
      throw x;
    } finally { release(); }
  });
  const signIn = run(() => signInWithEmailAndPassword(auth, f.email.trim(), f.password));
  const signUp = run(async () => {
    const cred = await createUserWithEmailAndPassword(auth, f.email.trim(), f.password);
    if (f.name) await updateProfile(cred.user, { displayName: f.name });
    await sendEmailVerification(cred.user);
  });
  const google = run(() => signInWithPopup(auth, new GoogleAuthProvider()));
  const reset = run(async () => { if (!f.email) throw new Error('Enter your email first.'); await sendPasswordResetEmail(auth, f.email.trim()); setInfo('Password reset email sent.'); });

  return (
    <Shell>
      {mode === 'sso' ? (
        <form onSubmit={companySignIn} className="space-y-3">
          <div className="flex items-center gap-2 text-slate-900 font-semibold"><Building2 size={16} className="text-indigo-600" />Sign in with your company account</div>
          <p className="text-xs text-slate-500">Use your organization's Microsoft 365 / Entra ID or Google Workspace account - no separate password needed.</p>
          <Field label="Work email"><Input type="email" required autoFocus value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="email" placeholder="you@company.com" /></Field>
          {err && <div className="text-sm text-red-700 bg-red-50 rounded-lg px-3 py-2">{err}</div>}
          <Button type="submit" className="w-full" disabled={busy}>{busy ? 'Signing in…' : 'Continue'}</Button>
          <button type="button" onClick={() => { setMode('signin'); setErr(''); }} className="flex items-center gap-1 mx-auto text-xs text-slate-500 hover:text-slate-700"><ArrowLeft size={12} />Back to email &amp; password</button>
        </form>
      ) : <>
      <div className="flex gap-1 mb-5 bg-slate-100 rounded-lg p-1">
        {[['signin', 'Sign in'], ['signup', 'Create account']].map(([k, l]) => (
          <button key={k} onClick={() => { setMode(k); setErr(''); }} className={cx('flex-1 rounded-md py-1.5 text-sm font-medium', mode === k ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500')}>{l}</button>
        ))}
      </div>
      <form onSubmit={mode === 'signin' ? signIn : signUp} className="space-y-3">
        {mode === 'signup' && <Field label="Full name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoComplete="name" /></Field>}
        <Field label="Work email"><Input type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="email" /></Field>
        <Field label="Password"><Input type="password" required minLength={6} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} /></Field>
        {err && <div className="text-sm text-red-700 bg-red-50 rounded-lg px-3 py-2">{err}</div>}
        {info && <div className="text-sm text-emerald-700 bg-emerald-50 rounded-lg px-3 py-2">{info}</div>}
        <Button type="submit" className="w-full" disabled={busy}>{mode === 'signin' ? 'Sign in' : 'Create account'}</Button>
      </form>
      {GOOGLE_ENABLED && <>
      <div className="flex items-center gap-3 my-4 text-xs text-slate-400"><div className="h-px bg-slate-200 flex-1" />or<div className="h-px bg-slate-200 flex-1" /></div>
      <Button variant="secondary" className="w-full" onClick={google} disabled={busy}>
        <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" /><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" /><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" /><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" /></svg>
        Continue with Google
      </Button>
      </>}
      <div className="flex items-center gap-3 my-4 text-xs text-slate-400"><div className="h-px bg-slate-200 flex-1" />or<div className="h-px bg-slate-200 flex-1" /></div>
      <Button variant="secondary" icon={Building2} className="w-full" onClick={() => { setMode('sso'); setErr(''); }} disabled={busy}>Sign in with your company account (SSO)</Button>
      {mode === 'signin' && <button onClick={reset} className="block mx-auto mt-4 text-xs text-indigo-600 hover:underline">Forgot password?</button>}
      </>}
      <p className="text-[11px] text-slate-400 mt-5 text-center">Access is by invitation or through your company's single sign-on, set up by your Enterprise Admin.</p>
    </Shell>
  );
}
