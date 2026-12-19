import { useState, type FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { isConfigured } from '../lib/supabase';
import { T } from '../lib/constants';

export function Hero() {
  return (
    <div className="relative flex h-44 items-center justify-center bg-cover bg-center" style={{ backgroundImage: 'url(/login-embroidery.jpg)' }}>
      <div className="absolute inset-0 bg-ink/40" />
      <p className="relative mx-4 rounded bg-white px-5 py-4 text-center font-serif text-lg font-bold shadow-lg">{T.tagline}</p>
    </div>
  );
}

export default function Login() {
  const { session, signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [pwd, setPwd] = useState('');
  const [showPwd, setShowPwd] = useState(false);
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
    <div className="flex min-h-screen flex-col bg-white lg:grid lg:grid-cols-2">
      {/* Gauche : Photo broderie Tenue Pro épurée */}
      <div
        className="relative flex min-h-[220px] flex-col justify-between bg-ink bg-cover bg-center p-6 text-white lg:min-h-screen lg:p-10"
        style={{ backgroundImage: 'url(/login-embroidery.jpg)' }}
      >
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background: 'linear-gradient(180deg, rgba(17,17,17,0.45) 0%, rgba(17,17,17,0.15) 45%, rgba(17,17,17,0.72) 100%)',
          }}
        />

        <div className="relative flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-white p-1.5 shadow">
            <img src="/logo.png" alt="TP Tenue Pro" className="h-full w-full object-contain" />
          </div>
          <span className="font-serif text-lg font-bold tracking-wide text-white drop-shadow-sm">{T.topBar}</span>
        </div>

        <p className="relative max-w-sm font-serif text-xl font-bold leading-snug text-white drop-shadow sm:text-2xl">
          {T.tagline}
        </p>
      </div>

      {/* Droite : Formulaire simple et propre */}
      <div className="flex flex-1 items-center justify-center bg-surface/50 px-5 py-10 sm:px-10">
        <div className="w-full max-w-sm rounded-xl border border-gray-200 bg-white p-7 shadow-sm sm:p-8">
          <h1 className="mb-6 font-serif text-2xl font-bold text-ink">{T.login}</h1>

          {!isConfigured && (
            <div className="mb-4 rounded-lg border border-brand bg-red-50 p-3 text-xs font-medium text-brand">
              {T.notConfigured}
            </div>
          )}

          <form onSubmit={submit} className="flex flex-col gap-4">
            <label className="flex flex-col gap-1.5 text-sm font-semibold text-ink">
              <span>{T.email}</span>
              <input
                type="email"
                autoComplete="username"
                placeholder="nom@tenuepro.tn"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="min-h-[46px] w-full rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-sm text-ink transition-colors placeholder:text-gray-400 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/15"
              />
            </label>

            <label className="flex flex-col gap-1.5 text-sm font-semibold text-ink">
              <span>{T.password}</span>
              <div className="relative">
                <input
                  type={showPwd ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="••••••••"
                  required
                  value={pwd}
                  onChange={(e) => setPwd(e.target.value)}
                  className="min-h-[46px] w-full rounded-lg border border-gray-300 bg-white py-2 pl-3.5 pr-20 text-sm text-ink transition-colors placeholder:text-gray-400 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/15"
                />
                <button
                  type="button"
                  onClick={() => setShowPwd((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded px-2 py-1 text-xs font-semibold text-gray-500 hover:text-brand"
                >
                  {showPwd ? 'Masquer' : 'Afficher'}
                </button>
              </div>
            </label>

            {err && (
              <p role="alert" className="rounded-lg border border-brand/30 bg-red-50 px-3 py-2 text-xs font-semibold text-brand">
                {err}
              </p>
            )}

            <button
              type="submit"
              disabled={busy || !isConfigured}
              className="mt-2 min-h-[48px] w-full rounded-lg bg-brand px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-brand-dark disabled:opacity-50"
            >
              {busy ? T.loading : T.signIn}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
