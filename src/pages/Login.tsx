import { useState, type FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { isConfigured } from '../lib/supabase';
import { Btn, Input } from '../components/ui';
import { T } from '../lib/constants';

export function Hero() {
  return (
    <div className="relative flex h-44 items-center justify-center bg-cover bg-center" style={{ backgroundImage: 'url(/hero.svg)' }}>
      <div className="absolute inset-0 bg-brand/60" />
      <p className="relative mx-4 rounded bg-white px-5 py-4 text-center font-serif text-lg font-bold shadow-lg">{T.tagline}</p>
    </div>
  );
}

export default function Login() {
  const { session, signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [pwd, setPwd] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (session) return <Navigate to="/" replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(await signIn(email.trim(), pwd));
    setBusy(false);
  };

  return (
    <div className="min-h-screen bg-white">
      <div className="bg-brand py-1 text-center font-serif text-sm font-bold text-white">{T.topBar}</div>
      <div className="border-b border-gray-200 px-4 py-2"><img src="/logo.png" alt="TP Tenue Pro" className="-my-3 h-16 w-16 object-contain" /></div>
      <Hero />
      <form onSubmit={submit} className="mx-auto mt-8 flex max-w-sm flex-col gap-4 px-4">
        <h1 className="font-serif text-2xl font-bold">{T.login}</h1>
        {!isConfigured && <p className="rounded border-2 border-brand p-3 text-sm text-brand">{T.notConfigured}</p>}
        <label className="flex flex-col gap-1 text-sm font-semibold">{T.email}
          <Input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-sm font-semibold">{T.password}
          <Input type="password" autoComplete="current-password" required value={pwd} onChange={(e) => setPwd(e.target.value)} />
        </label>
        {err && <p role="alert" className="text-sm font-semibold text-brand">{err}</p>}
        <Btn type="submit" disabled={busy || !isConfigured}>{busy ? T.loading : T.signIn}</Btn>
      </form>
    </div>
  );
}
