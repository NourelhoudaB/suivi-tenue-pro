import { useState, type FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { isConfigured } from '../lib/supabase';
import { T } from '../lib/constants';

export function Hero() {
  return (
    <div className="relative flex h-44 items-center justify-center bg-cover bg-center" style={{ backgroundImage: 'url(/hero.svg)' }}>
      <div className="absolute inset-0 bg-brand/60" />
      <p className="relative mx-4 rounded bg-white px-5 py-4 text-center font-serif text-lg font-bold shadow-lg">{T.tagline}</p>
    </div>
  );
}

const WORKFLOW_STEPS = [
  { num: '01', title: 'Commandes & Stock', desc: 'Standard, personnalisé & réassort en direct' },
  { num: '02', title: 'Modélisation & Traçage', desc: 'Patrons .plt, laizes & consommation tissu' },
  { num: '03', title: 'Coupe & Étiquetage', desc: 'Semi-fini, dispatch & chaînes de production' },
  { num: '04', title: 'Broderie, DTF & Livraison', desc: 'Suivi par ligne jusqu\'à l\'expédition' },
];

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
    <div className="flex min-h-screen flex-col bg-[#FAFAFA] lg:grid lg:grid-cols-[1.15fr_1fr]">
      {/* Colonne gauche : Univers Atelier Tenue Pro */}
      <div className="relative flex flex-col justify-between overflow-hidden bg-[#111114] px-6 py-8 text-white sm:px-10 lg:px-14 lg:py-12">
        {/* Halo cramoisi Tenue Pro + motif couture subtil */}
        <div
          className="pointer-events-none absolute -left-24 -top-24 h-96 w-96 rounded-full opacity-35 blur-3xl"
          style={{ background: 'radial-gradient(circle, #E02027 0%, transparent 70%)' }}
        />
        <div
          className="pointer-events-none absolute -bottom-28 -right-20 h-96 w-96 rounded-full opacity-20 blur-3xl"
          style={{ background: 'radial-gradient(circle, #E02027 0%, transparent 70%)' }}
        />
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.07] bg-cover bg-center"
          style={{ backgroundImage: 'url(/hero.svg)' }}
        />
        {/* Fil de couture décoratif vertical */}
        <div className="pointer-events-none absolute bottom-0 right-6 top-0 hidden border-r border-dashed border-white/15 lg:block" />

        {/* En-tête marque */}
        <div className="relative flex items-center justify-between gap-3">
          <div className="flex items-center gap-3.5">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-white p-1.5 shadow-lg ring-1 ring-white/20">
              <img src="/logo.png" alt="TP Tenue Pro" className="h-full w-full object-contain" />
            </div>
            <div>
              <div className="font-serif text-xl font-bold tracking-wide text-white">{T.topBar}</div>
              <div className="text-[11px] font-medium uppercase tracking-[0.18em] text-white/55">
                Atelier · Confection &amp; Personnalisation
              </div>
            </div>
          </div>
          <span className="hidden items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-[11px] font-medium text-white/80 backdrop-blur-sm sm:inline-flex">
            <span className="h-2 w-2 rounded-full bg-brand" />
            Suivi en direct
          </span>
        </div>

        {/* Bloc éditorial central */}
        <div className="relative my-8 flex flex-col gap-6 lg:my-0">
          <div className="space-y-3">
            <div className="h-1 w-14 rounded-full bg-brand" />
            <h2 className="max-w-lg font-serif text-3xl font-bold leading-tight tracking-tight text-white sm:text-4xl">
              Le détail qui fait{' '}
              <span className="text-brand">toute la différence</span>.
            </h2>
            <p className="max-w-md text-sm leading-relaxed text-white/65">
              Plateforme interne de pilotage des commandes, du stock produits finis &amp; semi-fini et de toute la chaîne de production Tenue Pro.
            </p>
          </div>

          {/* Étapes de la chaîne atelier (desktop) */}
          <div className="hidden grid-cols-2 gap-3 pt-2 sm:grid">
            {WORKFLOW_STEPS.map((step) => (
              <div
                key={step.num}
                className="rounded-xl border border-white/10 bg-white/[0.04] p-3.5 backdrop-blur-sm transition-colors hover:border-brand/40 hover:bg-white/[0.07]"
              >
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] font-bold text-brand">{step.num}</span>
                  <span className="text-xs font-semibold text-white">{step.title}</span>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-white/55">{step.desc}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Pied de colonne */}
        <div className="relative hidden items-center justify-between border-t border-white/10 pt-4 text-xs text-white/45 lg:flex">
          <span>Tenue Pro · Gestion d'atelier</span>
          <span>tenuepro.tn</span>
        </div>
      </div>

      {/* Colonne droite : Carte de connexion épurée */}
      <div className="relative flex flex-1 items-center justify-center px-5 py-10 sm:px-10">
        {/* Motif discret de fond */}
        <div
          className="pointer-events-none absolute inset-0 opacity-40"
          style={{
            backgroundImage: 'radial-gradient(#d4d4d8 1px, transparent 1px)',
            backgroundSize: '22px 22px',
          }}
        />

        <div className="relative w-full max-w-[420px] rounded-2xl border border-gray-200/90 bg-white p-7 shadow-[0_20px_50px_-20px_rgba(17,17,17,0.18)] sm:p-9">
          <div className="mb-7">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-brand">
              Espace équipe Tenue Pro
            </span>
            <h1 className="mt-3 font-serif text-3xl font-bold tracking-tight text-ink">{T.login}</h1>
            <p className="mt-1.5 text-sm text-gray-500">
              Identifiez-vous pour accéder à votre poste et au suivi des commandes.
            </p>
          </div>

          {!isConfigured && (
            <div className="mb-5 rounded-lg border border-brand bg-red-50 p-3 text-xs font-medium text-brand">
              {T.notConfigured}
            </div>
          )}

          <form onSubmit={submit} className="flex flex-col gap-5">
            <label className="flex flex-col gap-1.5 text-xs font-semibold uppercase tracking-wider text-gray-600">
              <span>{T.email}</span>
              <div className="relative">
                <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" aria-hidden="true">
                  <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M21.75 6.75v10.5a2.25 2.25 0 0 1-2.25 2.25H4.5a2.25 2.25 0 0 1-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0 0 19.5 4.5H4.5a2.25 2.25 0 0 0-2.25 2.25m19.5 0-9.75 6.5-9.75-6.5" />
                  </svg>
                </span>
                <input
                  type="email"
                  autoComplete="username"
                  placeholder="nom@tenuepro.tn"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="min-h-[48px] w-full rounded-xl border border-gray-300 bg-gray-50/60 py-2.5 pl-10 pr-3.5 text-sm font-normal normal-case tracking-normal text-ink transition-all placeholder:text-gray-400 focus:border-brand focus:bg-white focus:outline-none focus:ring-4 focus:ring-brand/10"
                />
              </div>
            </label>

            <label className="flex flex-col gap-1.5 text-xs font-semibold uppercase tracking-wider text-gray-600">
              <span>{T.password}</span>
              <div className="relative">
                <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" aria-hidden="true">
                  <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 1 0-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 0 0 2.25-2.25v-6.75a2.25 2.25 0 0 0-2.25-2.25H6.75a2.25 2.25 0 0 0-2.25 2.25v6.75a2.25 2.25 0 0 0 2.25 2.25Z" />
                  </svg>
                </span>
                <input
                  type={showPwd ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="Votre mot de passe"
                  required
                  value={pwd}
                  onChange={(e) => setPwd(e.target.value)}
                  className="min-h-[48px] w-full rounded-xl border border-gray-300 bg-gray-50/60 py-2.5 pl-10 pr-20 text-sm font-normal normal-case tracking-normal text-ink transition-all placeholder:text-gray-400 focus:border-brand focus:bg-white focus:outline-none focus:ring-4 focus:ring-brand/10"
                />
                <button
                  type="button"
                  onClick={() => setShowPwd((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg px-2 py-1 text-xs font-semibold normal-case tracking-normal text-gray-500 transition-colors hover:bg-gray-100 hover:text-brand"
                >
                  {showPwd ? 'Masquer' : 'Afficher'}
                </button>
              </div>
            </label>

            {err && (
              <div role="alert" className="flex items-start gap-2 rounded-xl border border-brand/30 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-brand">
                <span aria-hidden="true">⚠</span>
                <span>{err}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={busy || !isConfigured}
              className="mt-1 flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-brand px-5 py-3 text-sm font-semibold text-white shadow-[0_10px_20px_-8px_rgba(224,32,39,0.55)] transition-all hover:bg-brand-dark active:scale-[0.99] disabled:opacity-50"
            >
              <span>{busy ? T.loading : T.signIn}</span>
              {!busy && <span aria-hidden="true">→</span>}
            </button>
          </form>

          <div className="mt-7 flex items-center justify-between border-t border-gray-100 pt-4 text-[11px] text-gray-400">
            <span>Accès sécurisé</span>
            <span>© Tenue Pro</span>
          </div>
        </div>
      </div>
    </div>
  );
}
