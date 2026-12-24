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
    try {
      setErr(await signIn(email.trim(), pwd));
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : 'Erreur de connexion');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="relative flex min-h-screen items-center justify-center bg-ink bg-cover bg-center px-4 py-10"
      style={{ backgroundImage: 'url(/login-embroidery.jpg)' }}
    >
      {/* Voile léger pour un contraste net tout en gardant la broderie rouge bien visible */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background: 'radial-gradient(circle at center, rgba(17,17,17,0.35) 0%, rgba(17,17,17,0.68) 100%)',
        }}
      />

      {/* Carte centrale épurée — couvre naturellement le centre de la photo */}
      <div className="relative w-full max-w-[400px] overflow-hidden rounded-2xl bg-white shadow-[0_24px_60px_-15px_rgba(0,0,0,0.55)]">
        <div className="h-1.5 w-full bg-brand" />

        <div className="p-7 sm:p-9">
          {/* Logo + identité Tenue Pro */}
          <div className="mb-7 flex flex-col items-center text-center">
            <img src="/logo.png" alt="Tenue Pro" className="h-14 w-14 object-contain" />
            <h1 className="mt-2 font-serif text-2xl font-bold tracking-tight text-ink">{T.topBar}</h1>
            <p className="mt-1 text-xs font-medium text-gray-500">
              Suivi de commande &amp; production
            </p>
          </div>

          {!isConfigured && (
            <div className="mb-4 rounded-lg border border-brand bg-red-50 p-3 text-xs font-medium text-brand">
              {T.notConfigured}
            </div>
          )}

          <form onSubmit={submit} className="flex flex-col gap-4">
            <label className="flex flex-col gap-1.5 text-xs font-semibold uppercase tracking-wider text-gray-600">
              <span>{T.email}</span>
              <input
                type="email"
                autoComplete="username"
                placeholder="nom@tenuepro.tn"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="min-h-[46px] w-full rounded-lg border border-gray-300 bg-gray-50/70 px-3.5 py-2 text-sm font-normal normal-case tracking-normal text-ink transition-all placeholder:text-gray-400 focus:border-brand focus:bg-white focus:outline-none focus:ring-4 focus:ring-brand/10"
              />
            </label>

            <label className="flex flex-col gap-1.5 text-xs font-semibold uppercase tracking-wider text-gray-600">
              <span>{T.password}</span>
              <div className="relative">
                <input
                  type={showPwd ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="••••••••"
                  required
                  value={pwd}
                  onChange={(e) => setPwd(e.target.value)}
                  className="min-h-[46px] w-full rounded-lg border border-gray-300 bg-gray-50/70 py-2 pl-3.5 pr-20 text-sm font-normal normal-case tracking-normal text-ink transition-all placeholder:text-gray-400 focus:border-brand focus:bg-white focus:outline-none focus:ring-4 focus:ring-brand/10"
                />
                <button
                  type="button"
                  onClick={() => setShowPwd((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded px-2 py-1 text-xs font-semibold normal-case tracking-normal text-gray-500 transition-colors hover:text-brand"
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
              className="mt-2 min-h-[48px] w-full rounded-lg bg-brand px-4 py-2.5 text-sm font-semibold text-white shadow-[0_8px_18px_-6px_rgba(224,32,39,0.55)] transition-all hover:bg-brand-dark active:scale-[0.99] disabled:opacity-50"
            >
              {busy ? T.loading : T.signIn}
            </button>
          </form>

          <p className="mt-6 text-center font-serif text-xs italic text-gray-400">
            Le détail qui fait toute la différence
          </p>
        </div>
      </div>
    </div>
  );
}
