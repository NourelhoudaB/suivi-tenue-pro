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
    <div className="flex min-h-screen flex-col bg-surface lg:grid lg:grid-cols-2">
      {/* Panneau de marque Tenue Pro */}
      <div
        className="relative flex flex-col justify-between overflow-hidden bg-brand-dark bg-cover bg-center px-6 py-8 text-white lg:px-12 lg:py-12"
        style={{ backgroundImage: 'url(/hero.svg)' }}
      >
        <div className="absolute inset-0 bg-gradient-to-br from-brand/90 via-brand/80 to-ink/85" />

        {/* En-tête marque */}
        <div className="relative flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-white p-1.5 shadow-md">
            <img src="/logo.png" alt="TP Tenue Pro" className="h-full w-full object-contain" />
          </div>
          <div>
            <div className="font-serif text-xl font-bold tracking-wide text-white">{T.topBar}</div>
            <div className="text-xs text-white/80">Suivi de commande &amp; production</div>
          </div>
        </div>

        {/* Slogan central */}
        <div className="relative my-8 flex flex-col items-start gap-4 lg:my-0">
          <div className="inline-block rounded bg-white px-5 py-3.5 shadow-xl">
            <p className="font-serif text-lg font-bold text-ink sm:text-xl">{T.tagline}</p>
          </div>
          <p className="max-w-md text-sm leading-relaxed text-white/90">
            Pilotez les commandes, le stock et chaque étape de l'atelier en temps réel : Modélisation, Traçage, Matelassage, Coupe, Étiquetage et Livraison.
          </p>
        </div>

        {/* Pied de marque (desktop) */}
        <div className="relative hidden items-center justify-between border-t border-white/20 pt-4 text-xs text-white/75 lg:flex">
          <span>Atelier Tenue Pro</span>
          <span>tenuepro.tn</span>
        </div>
      </div>

      {/* Panneau formulaire de connexion */}
      <div className="flex flex-1 items-center justify-center px-4 py-8 sm:px-8 lg:px-12">
        <div className="w-full max-w-md rounded-lg border border-gray-200 border-t-4 border-t-brand bg-white p-6 shadow-md sm:p-8">
          <div className="mb-6">
            <h1 className="font-serif text-2xl font-bold text-ink sm:text-3xl">{T.login}</h1>
            <p className="mt-1 text-sm text-gray-500">
              Connectez-vous avec votre compte atelier Tenue Pro.
            </p>
          </div>

          {!isConfigured && (
            <p className="mb-4 rounded border-2 border-brand bg-red-50 p-3 text-sm font-medium text-brand">
              {T.notConfigured}
            </p>
          )}

          <form onSubmit={submit} className="flex flex-col gap-4">
            <label className="flex flex-col gap-1.5 text-sm font-semibold text-ink">
              <span>{T.email}</span>
              <Input
                type="email"
                autoComplete="username"
                placeholder="nom@tenuepro.tn"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full"
              />
            </label>

            <label className="flex flex-col gap-1.5 text-sm font-semibold text-ink">
              <span>{T.password}</span>
              <div className="relative">
                <Input
                  type={showPwd ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="••••••••"
                  required
                  value={pwd}
                  onChange={(e) => setPwd(e.target.value)}
                  className="w-full pr-20"
                />
                <button
                  type="button"
                  onClick={() => setShowPwd((v) => !v)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded px-2 py-1 text-xs font-semibold text-gray-500 hover:text-brand"
                >
                  {showPwd ? 'Masquer' : 'Afficher'}
                </button>
              </div>
            </label>

            {err && (
              <div role="alert" className="rounded border border-brand/40 bg-red-50 px-3 py-2.5 text-sm font-semibold text-brand">
                ⚠ {err}
              </div>
            )}

            <Btn type="submit" disabled={busy || !isConfigured} block className="mt-2 shadow-sm">
              {busy ? T.loading : T.signIn}
            </Btn>
          </form>

          <p className="mt-6 text-center text-xs text-gray-400">
            © Tenue Pro · Espace réservé à l'équipe
          </p>
        </div>
      </div>
    </div>
  );
}
