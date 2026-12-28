import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { ROLE_LABELS } from '../lib/constants';
import { todayDateStr } from '../lib/planJour';
import { formatDateTime } from '../lib/format';
import {
  ALL_FORMATION_ROLES,
  computeFormationPercent,
  FORMATION_GUIDES_BY_ROLE,
  FORMATION_MODULE_KEYS,
  tBi,
  type FormationLang,
  type FormationModuleKey,
} from '../lib/formationData';
import type { AppRole, Profile } from '../lib/types';
import { Btn, Card, Input, Select, Spinner } from '../components/ui';
import { FormationSimulator, getVideoEmbedInfo } from '../components/FormationSimulator';
import { useToast } from '../components/Toast';

type FormationTab =
  | 'tutoriel'
  | 'fiche'
  | 'checklist'
  | 'boutons'
  | 'erreurs'
  | 'quiz'
  | 'procedures'
  | 'equipe';

interface ProgressionRow {
  id: string;
  user_id: string;
  role_code: string;
  modules_lus: string[];
  checklist_date: string | null;
  checklist_faits: string[];
  quiz_score: number | null;
  quiz_reussi: boolean;
  quiz_tentatives: number;
  quiz_valide_at: string | null;
  updated_at: string;
}

interface TutorielRow {
  id: string;
  role_code: string;
  titre: string;
  url: string;
  description: string;
  duree: string;
  created_at: string;
}

const LANG_KEY = 'stp_formation_lang';

const ROLE_MANUAL_PDF: Record<AppRole, string> = {
  admin: '/manuels-formation/01-Direction-Generale.pdf',
  responsable: '/manuels-formation/01-Direction-Generale.pdf',
  finance: '/manuels-formation/01-Direction-Generale.pdf',
  ordo: '/manuels-formation/02-Responsable-de-Production.pdf',
  rd: '/manuels-formation/03-Styliste-et-Modeliste.pdf',
  modeliste: '/manuels-formation/03-Styliste-et-Modeliste.pdf',
  traceur: '/manuels-formation/03-Styliste-et-Modeliste.pdf',
  magasin: '/manuels-formation/04-Responsable-Stock-Matiere-Premiere.pdf',
  matelassage: '/manuels-formation/05-Matelassage.pdf',
  coupe: '/manuels-formation/06-Coupe.pdf',
  etiquetage: '/manuels-formation/07-Ticketage.pdf',
  semi_fini: '/manuels-formation/08-Responsable-Stock-Semi-Fini.pdf',
  chef_chaine_1: '/manuels-formation/09-Chef-Atelier.pdf',
  chef_chaine_2: '/manuels-formation/09-Chef-Atelier.pdf',
  responsable_rd_express: '/manuels-formation/09-Chef-Atelier.pdf',
  finition: '/manuels-formation/10-Controle-Qualite.pdf',
  responsable_impression: '/manuels-formation/11-Responsable-Impression.pdf',
  responsable_machine_dtf: '/manuels-formation/12-Operateur-DTF.pdf',
  responsable_picage: '/manuels-formation/13-Operateur-Broderie.pdf',
  responsable_broderie: '/manuels-formation/13-Operateur-Broderie.pdf',
  presse_1: '/manuels-formation/14-Presseur.pdf',
  presse_2: '/manuels-formation/14-Presseur.pdf',
  presse_3: '/manuels-formation/14-Presseur.pdf',
  agent_impression: '/manuels-formation/14-Presseur.pdf',
  responsable_stock: '/manuels-formation/15-Responsable-Stock-Produits-Finis.pdf',
  commercial: '/manuels-formation/17-Service-Commercial.pdf',
  graphiste: '/manuels-formation/17-Service-Commercial.pdf',
};

function ProgressRing({ percent }: { percent: number }) {
  const r = 26;
  const circ = 2 * Math.PI * r;
  const offset = circ - (Math.min(100, Math.max(0, percent)) / 100) * circ;
  return (
    <div className="relative flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-surface">
      <svg className="h-16 w-16 -rotate-90" viewBox="0 0 64 64">
        <circle cx="32" cy="32" r={r} fill="none" stroke="#e5e7eb" strokeWidth="5" />
        <circle
          cx="32"
          cy="32"
          r={r}
          fill="none"
          stroke={percent >= 80 ? '#059669' : '#C8102E'}
          strokeWidth="5"
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={offset}
          className="transition-all duration-500"
        />
      </svg>
      <span className="absolute text-sm font-extrabold text-ink">{percent}%</span>
    </div>
  );
}

export default function Formation() {
  const { session, profile, hasAnyRole } = useAuth();
  const isDirection = hasAnyRole(['admin', 'responsable', 'ordo']);
  const qc = useQueryClient();
  const toast = useToast();
  const today = todayDateStr();

  const myRole: AppRole = profile?.role ?? 'commercial';
  const [selectedRole, setSelectedRole] = useState<AppRole>(myRole);
  const [lang, setLang] = useState<FormationLang>(() =>
    localStorage.getItem(LANG_KEY) === 'tn' ? 'tn' : 'fr',
  );
  // Par défaut on ouvre directement sur les Tutoriels & Simulateur interactif !
  const [activeTab, setActiveTab] = useState<FormationTab>('tutoriel');
  const [speaking, setSpeaking] = useState(false);

  // Interactive Button Inspector
  const [selectedBtnIdx, setSelectedBtnIdx] = useState(0);

  // Interactive Mistake Flip Cards
  const [revealedErrors, setRevealedErrors] = useState<Record<number, boolean>>({});

  // Interactive quiz state
  const [quizAnswers, setQuizAnswers] = useState<Record<string, number>>({});
  const [quizSubmitted, setQuizSubmitted] = useState(false);

  // Direction video tutorial form
  const [vidTitle, setVidTitle] = useState('');
  const [vidUrl, setVidUrl] = useState('');
  const [vidDuree, setVidDuree] = useState('');
  const [vidDesc, setVidDesc] = useState('');

  // Direction team filter
  const [teamSearch, setTeamSearch] = useState('');
  const [teamFilter, setTeamFilter] = useState<'all' | 'autonome' | 'en_cours' | 'a_accompagner'>('all');

  useEffect(() => {
    setSelectedRole(myRole);
  }, [myRole]);

  useEffect(() => {
    setSelectedBtnIdx(0);
    setRevealedErrors({});
    setQuizAnswers({});
    setQuizSubmitted(false);
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
    }
  }, [selectedRole]);

  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  function switchLang(next: FormationLang) {
    setLang(next);
    localStorage.setItem(LANG_KEY, next);
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
    }
  }

  const activeRole: AppRole = isDirection ? selectedRole : myRole;
  const isViewingOwnRole = activeRole === myRole;
  const guide = FORMATION_GUIDES_BY_ROLE[activeRole] ?? FORMATION_GUIDES_BY_ROLE.commercial;
  const isRtl = lang === 'tn';

  const { data: myProg } = useQuery({
    queryKey: ['formation_progression', 'me', session?.user.id ?? '', myRole],
    enabled: Boolean(session?.user.id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('formation_progression')
        .select('*')
        .eq('user_id', session!.user.id)
        .eq('role_code', myRole)
        .maybeSingle();
      if (error) return null as ProgressionRow | null;
      return (data ?? null) as ProgressionRow | null;
    },
  });

  const { data: tutoriels = [] } = useQuery({
    queryKey: ['formation_tutoriels', activeRole],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('formation_tutoriels')
        .select('*')
        .eq('role_code', activeRole)
        .order('created_at', { ascending: false });
      if (error) return [] as TutorielRow[];
      return (data ?? []) as TutorielRow[];
    },
  });

  const { data: allProfiles = [], isLoading: loadingTeam } = useQuery({
    queryKey: ['formation_team_profiles'],
    enabled: isDirection && activeTab === 'equipe',
    queryFn: async () => {
      const { data, error } = await supabase
        .from('profiles')
        .select('id, full_name, role, actif')
        .eq('actif', true)
        .order('full_name');
      if (error) return [] as Profile[];
      return (data ?? []) as Profile[];
    },
  });

  const { data: allProgressions = [] } = useQuery({
    queryKey: ['formation_progression', 'all'],
    enabled: isDirection && activeTab === 'equipe',
    queryFn: async () => {
      const { data, error } = await supabase
        .from('formation_progression')
        .select('*')
        .order('updated_at', { ascending: false });
      if (error) return [] as ProgressionRow[];
      return (data ?? []) as ProgressionRow[];
    },
  });

  const modulesLus = useMemo(() => (Array.isArray(myProg?.modules_lus) ? myProg!.modules_lus : []), [myProg]);
  const todayChecklistIds = useMemo(
    () => (myProg?.checklist_date === today && Array.isArray(myProg?.checklist_faits) ? myProg!.checklist_faits : []),
    [myProg, today],
  );
  const allChecklistItems = useMemo(
    () => [...guide.checklist.matin, ...guide.checklist.journee, ...guide.checklist.soir],
    [guide],
  );
  const myPercent = computeFormationPercent(modulesLus, Boolean(myProg?.quiz_reussi));
  const levelLabel =
    myPercent >= 90 && myProg?.quiz_reussi
      ? '🏆 Expert Tenue Pro'
      : myPercent >= 50
        ? '⭐ Confirmé'
        : '🌱 En apprentissage';

  const saveProgression = useMutation({
    mutationFn: async (patch: Partial<ProgressionRow>) => {
      if (!session?.user.id) return;
      const payload = {
        user_id: session.user.id,
        role_code: myRole,
        modules_lus: patch.modules_lus ?? modulesLus,
        checklist_date: patch.checklist_date !== undefined ? patch.checklist_date : (myProg?.checklist_date ?? today),
        checklist_faits: patch.checklist_faits ?? todayChecklistIds,
        quiz_score: patch.quiz_score !== undefined ? patch.quiz_score : (myProg?.quiz_score ?? null),
        quiz_reussi: patch.quiz_reussi !== undefined ? patch.quiz_reussi : Boolean(myProg?.quiz_reussi),
        quiz_tentatives: patch.quiz_tentatives !== undefined ? patch.quiz_tentatives : (myProg?.quiz_tentatives ?? 0),
        quiz_valide_at: patch.quiz_valide_at !== undefined ? patch.quiz_valide_at : (myProg?.quiz_valide_at ?? null),
        updated_at: new Date().toISOString(),
      };
      const { error } = await supabase
        .from('formation_progression')
        .upsert(payload, { onConflict: 'user_id,role_code' });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['formation_progression'] });
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  function markModuleRead(mod: FormationModuleKey) {
    if (!isViewingOwnRole) return;
    if (modulesLus.includes(mod)) return;
    const next = [...modulesLus, mod];
    saveProgression.mutate(
      { modules_lus: next },
      { onSuccess: () => toast('Module validé ✔ (+10% progression)', 'ok') },
    );
  }

  function toggleChecklistItem(itemId: string) {
    if (!isViewingOwnRole) return;
    const exists = todayChecklistIds.includes(itemId);
    const next = exists ? todayChecklistIds.filter((x) => x !== itemId) : [...todayChecklistIds, itemId];
    saveProgression.mutate({ checklist_date: today, checklist_faits: next });
  }

  function handleToggleSpeak() {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      toast('Lecture audio non disponible sur ce navigateur', 'err');
      return;
    }
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(tBi(guide.scriptAudio, lang));
    utter.lang = lang === 'tn' ? 'ar-TN' : 'fr-FR';
    utter.rate = 0.96;
    utter.onend = () => setSpeaking(false);
    utter.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utter);
  }

  function handleSubmitQuiz() {
    if (Object.keys(quizAnswers).length < guide.quiz.length) {
      toast('Répondez à toutes les questions avant de valider le test', 'err');
      return;
    }
    let good = 0;
    for (const q of guide.quiz) {
      if (quizAnswers[q.id] === q.correctIndex) good += 1;
    }
    const score = Math.round((good / guide.quiz.length) * 100);
    const passed = score >= 80;
    setQuizSubmitted(true);
    if (isViewingOwnRole) {
      const nextModules = modulesLus.includes('fiche') ? modulesLus : [...modulesLus, 'fiche'];
      saveProgression.mutate(
        {
          modules_lus: nextModules,
          quiz_score: Math.max(score, myProg?.quiz_score ?? 0),
          quiz_reussi: Boolean(myProg?.quiz_reussi) || passed,
          quiz_tentatives: (myProg?.quiz_tentatives ?? 0) + 1,
          quiz_valide_at: passed ? (myProg?.quiz_valide_at ?? new Date().toISOString()) : (myProg?.quiz_valide_at ?? null),
        },
        {
          onSuccess: () =>
            toast(
              passed
                ? `🏆 Bravo ! Test réussi avec ${score}% — Certificat débloqué !`
                : `Score : ${score}% — Relisez les explications et réessayez (80% requis)`,
              passed ? 'ok' : 'info',
            ),
        },
      );
    }
  }

  const addTutoriel = useMutation({
    mutationFn: async () => {
      if (!vidTitle.trim() || !vidUrl.trim()) {
        throw new Error('Titre et lien vidéo obligatoires');
      }
      const { error } = await supabase.from('formation_tutoriels').insert({
        role_code: activeRole,
        titre: vidTitle.trim(),
        url: vidUrl.trim(),
        duree: vidDuree.trim(),
        description: vidDesc.trim(),
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['formation_tutoriels', activeRole] });
      setVidTitle('');
      setVidUrl('');
      setVidDuree('');
      setVidDesc('');
      toast('Vidéo tutoriel ajoutée ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const deleteTutoriel = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('formation_tutoriels').delete().eq('id', id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['formation_tutoriels', activeRole] });
      toast('Tutoriel supprimé ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const teamRows = useMemo(() => {
    const byUserRole = new Map<string, ProgressionRow>();
    for (const p of allProgressions) {
      byUserRole.set(`${p.user_id}:${p.role_code}`, p);
    }
    const q = teamSearch.trim().toLowerCase();
    return allProfiles
      .map((u) => {
        const pr = byUserRole.get(`${u.id}:${u.role}`);
        const pct = computeFormationPercent(pr?.modules_lus, Boolean(pr?.quiz_reussi));
        const status: 'autonome' | 'en_cours' | 'a_accompagner' =
          pr?.quiz_reussi && pct >= 80
            ? 'autonome'
            : pct > 0 || (pr?.quiz_tentatives ?? 0) > 0
              ? 'en_cours'
              : 'a_accompagner';
        const todayChecks = pr?.checklist_date === today && Array.isArray(pr?.checklist_faits) ? pr!.checklist_faits.length : 0;
        return { u, pr, pct, status, todayChecks };
      })
      .filter((r) => {
        if (teamFilter !== 'all' && r.status !== teamFilter) return false;
        if (!q) return true;
        return (
          r.u.full_name.toLowerCase().includes(q) ||
          (ROLE_LABELS[r.u.role] ?? r.u.role).toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.pct - a.pct);
  }, [allProfiles, allProgressions, teamSearch, teamFilter, today]);

  const teamStats = useMemo(() => {
    let autonome = 0;
    let enCours = 0;
    let aAccompagner = 0;
    for (const r of teamRows) {
      if (r.status === 'autonome') autonome += 1;
      else if (r.status === 'en_cours') enCours += 1;
      else aAccompagner += 1;
    }
    return { total: teamRows.length, autonome, enCours, aAccompagner };
  }, [teamRows]);

  const tabs: { key: FormationTab; icon: string; label: string; done?: boolean }[] = [
    { key: 'tutoriel', icon: '🎬', label: 'Vidéo & Simulateur', done: isViewingOwnRole && modulesLus.includes('tutoriel') },
    { key: 'fiche', icon: '🎓', label: 'Ma formation', done: isViewingOwnRole && modulesLus.includes('fiche') },
    { key: 'checklist', icon: '📋', label: `Checklist (${isViewingOwnRole ? `${todayChecklistIds.length}/${allChecklistItems.length}` : allChecklistItems.length})`, done: isViewingOwnRole && todayChecklistIds.length >= allChecklistItems.length },
    { key: 'boutons', icon: '💡', label: 'Aide boutons', done: isViewingOwnRole && modulesLus.includes('boutons') },
    { key: 'erreurs', icon: '⚠️', label: 'Pièges & Erreurs', done: isViewingOwnRole && modulesLus.includes('erreurs') },
    { key: 'quiz', icon: '🏆', label: 'Test & Certificat', done: isViewingOwnRole && Boolean(myProg?.quiz_reussi) },
    { key: 'procedures', icon: '📖', label: 'Procédures', done: isViewingOwnRole && modulesLus.includes('procedures') },
    ...(isDirection ? [{ key: 'equipe' as const, icon: '📊', label: 'Suivi Équipe' }] : []),
  ];

  const activeButtonGuide = guide.boutons[selectedBtnIdx] ?? guide.boutons[0];

  return (
    <div className="flex flex-col gap-5 pb-12">
      {/* HERO BANNER TENUE PRO ACADEMY — Clair, épuré, fidèle à l'identité Tenue Pro */}
      <div className="relative overflow-hidden rounded-2xl border border-gray-200 border-t-4 border-t-brand bg-gradient-to-br from-white via-white to-red-50/40 p-5 text-ink shadow-sm sm:p-6">
        <div className="relative flex flex-col gap-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-3.5">
              {isViewingOwnRole ? (
                <ProgressRing percent={myPercent} />
              ) : (
                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-red-50 text-2xl text-brand">
                  🎓
                </div>
              )}
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-red-50 px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wider text-brand">
                    Tenue Pro Academy
                  </span>
                  <span className="rounded-full bg-ink px-2.5 py-0.5 text-[11px] font-bold text-white">
                    {ROLE_LABELS[activeRole]}
                  </span>
                  <a
                    href={ROLE_MANUAL_PDF[activeRole] ?? '/manuels-formation/00-Synthese-Globale-TenuePro.pdf'}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-full border border-brand/30 bg-white px-2.5 py-0.5 text-[11px] font-bold text-brand transition-colors hover:bg-brand hover:text-white"
                  >
                    📄 Manuel A4 (PDF)
                  </a>
                  {(isDirection || hasAnyRole(['finance'])) && (
                    <a
                      href="/manuels-formation/00-Synthese-Globale-TenuePro.pdf"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-full border border-gray-300 bg-white px-2.5 py-0.5 text-[11px] font-bold text-ink transition-colors hover:bg-ink hover:text-white"
                    >
                      📘 Synthèse &amp; RACI (PDF)
                    </a>
                  )}
                  {isViewingOwnRole && (
                    <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                      {levelLabel}
                    </span>
                  )}
                </div>
                <h1 className="mt-1 font-serif text-xl font-extrabold tracking-tight text-ink sm:text-2xl">
                  {lang === 'tn' ? 'مركز التكوين التفاعلي — Tenue Pro' : 'Centre de Formation Interactif'}
                </h1>
                <p
                  className={`mt-1 max-w-2xl text-xs text-gray-600 sm:text-sm ${isRtl ? 'text-right' : ''}`}
                  dir={isRtl ? 'rtl' : 'ltr'}
                >
                  {tBi(guide.tagline, lang)}
                </p>
              </div>
            </div>

            {/* Contrôles langue + Imprimer + Mon poste */}
            <div className="no-print flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl border border-gray-200 bg-surface p-0.5 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => switchLang('fr')}
                  className={`rounded-lg px-3 py-1.5 transition-all ${
                    lang === 'fr' ? 'bg-white text-ink shadow-sm' : 'text-gray-500 hover:text-ink'
                  }`}
                >
                  🇫🇷 Français
                </button>
                <button
                  type="button"
                  onClick={() => switchLang('tn')}
                  className={`rounded-lg px-3 py-1.5 transition-all ${
                    lang === 'tn' ? 'bg-brand text-white shadow-sm' : 'text-gray-500 hover:text-ink'
                  }`}
                >
                  🇹🇳 تونسي
                </button>
              </div>
              <button
                type="button"
                onClick={() => window.print()}
                className="min-h-[36px] rounded-xl border border-gray-200 bg-white px-3 text-xs font-bold text-ink hover:border-brand hover:text-brand"
              >
                🖨 Fiche A4
              </button>
              <Link
                to={guide.mainPath}
                className="inline-flex min-h-[36px] items-center rounded-xl bg-brand px-3.5 text-xs font-extrabold text-white shadow-sm hover:bg-brand-dark"
              >
                Mon poste →
              </Link>
            </div>
          </div>

          {/* Barre stats & sélecteur Direction */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 pt-3 text-xs">
            <div className="flex flex-wrap items-center gap-3 text-gray-600">
              <span>
                📚 Modules : <strong className="text-ink">{modulesLus.length}/{FORMATION_MODULE_KEYS.length}</strong>
              </span>
              <span>
                📋 Checklist jour : <strong className="text-ink">{todayChecklistIds.length}/{allChecklistItems.length}</strong>
              </span>
              <span>
                🏆 Quiz :{' '}
                <strong className={myProg?.quiz_reussi ? 'text-emerald-700' : 'text-brand'}>
                  {myProg?.quiz_score != null ? `${myProg.quiz_score}%` : 'À passer'}
                </strong>
              </span>
            </div>

            {isDirection && (
              <div className="no-print flex items-center gap-2">
                <span className="text-[11px] font-bold text-gray-500">Poste :</span>
                <Select
                  value={selectedRole}
                  onChange={(e) => setSelectedRole(e.target.value as AppRole)}
                  className="!min-h-[34px] border-gray-300 bg-white text-xs font-bold text-ink"
                >
                  {ALL_FORMATION_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r]}
                    </option>
                  ))}
                </Select>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* BARRE D'ONGLETS MODERNE (sans barre de défilement) */}
      <div className="no-print flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setActiveTab(t.key)}
            className={`flex min-h-[42px] shrink-0 items-center gap-2 rounded-xl border px-3.5 text-xs font-bold transition-all ${
              activeTab === t.key
                ? 'border-brand bg-brand text-white shadow-md shadow-brand/25'
                : 'border-gray-200 bg-white text-ink hover:border-brand/50 hover:bg-red-50/40'
            }`}
          >
            <span className="text-sm">{t.icon}</span>
            <span>{t.label}</span>
            {t.done && (
              <span
                className={`flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-extrabold ${
                  activeTab === t.key ? 'bg-white text-emerald-700' : 'bg-emerald-500 text-white'
                }`}
              >
                ✓
              </span>
            )}
          </button>
        ))}
      </div>

      {/* ONGLET 1 : VIDÉO ANIMÉE + SIMULATEUR PRATIQUE + VIDÉOS RÉELLES */}
      {activeTab === 'tutoriel' && (
        <div className="flex flex-col gap-5">
          <FormationSimulator
            guide={guide}
            lang={lang}
            onComplete={() => markModuleRead('tutoriel')}
          />

          {/* Vidéos réelles (YouTube / Loom / Google Drive / MP4 intégrées inline) */}
          <Card className="flex flex-col gap-3 rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-serif text-base font-extrabold text-ink">
                  🎥 Vidéos de formation terrain ({ROLE_LABELS[activeRole]}) — {tutoriels.length}
                </h3>
                <p className="text-xs text-gray-500">
                  Lecteur intégré : YouTube, Loom, Google Drive ou MP4 lus directement ici.
                </p>
              </div>
            </div>

            {tutoriels.length === 0 ? (
              <div className="rounded-xl border border-dashed border-gray-300 bg-surface/50 p-4 text-center text-xs text-gray-500">
                Aucune vidéo externe ajoutée pour ce poste — le <strong>Mini-film animé</strong> et le{' '}
                <strong>Simulateur pratique</strong> ci-dessus sont déjà prêts !
                {isDirection && ' Ajoutez vos vidéos filmées en atelier ci-dessous.'}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {tutoriels.map((v) => {
                  const emb = getVideoEmbedInfo(v.url);
                  return (
                    <div key={v.id} className="flex flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
                      {emb.kind === 'iframe' ? (
                        <iframe
                          src={emb.src}
                          title={v.titre}
                          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                          allowFullScreen
                          className="aspect-video w-full bg-black"
                        />
                      ) : emb.kind === 'video' ? (
                        <video src={emb.src} controls className="aspect-video w-full bg-black" />
                      ) : (
                        <div className="flex aspect-video items-center justify-center bg-ink text-white">
                          <a
                            href={v.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="rounded-full bg-brand px-4 py-2 text-xs font-extrabold text-white hover:bg-brand-dark"
                          >
                            ▶ Ouvrir la vidéo
                          </a>
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-2 p-3 text-xs">
                        <div>
                          <div className="font-bold text-ink">{v.titre}</div>
                          {v.description && <div className="text-[11px] text-gray-500">{v.description}</div>}
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          {v.duree && (
                            <span className="rounded-full bg-surface px-2 py-0.5 text-[10px] font-bold text-gray-700">
                              ⏱ {v.duree}
                            </span>
                          )}
                          {isDirection && (
                            <button
                              type="button"
                              disabled={deleteTutoriel.isPending}
                              onClick={() => deleteTutoriel.mutate(v.id)}
                              className="text-[11px] font-bold text-brand hover:underline"
                            >
                              Supprimer
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {isDirection && (
              <div className="no-print mt-1 flex flex-col gap-2 rounded-xl border border-indigo-200 bg-indigo-50/50 p-3.5 text-xs">
                <div className="font-extrabold text-indigo-950">
                  + Ajouter une vidéo réelle pour {ROLE_LABELS[activeRole]} (YouTube, Drive, Loom, MP4)
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <Input value={vidTitle} onChange={(e) => setVidTitle(e.target.value)} placeholder="Titre (ex: Comment sortir un test DTF) *" className="!min-h-[36px] bg-white text-xs" />
                  <Input value={vidUrl} onChange={(e) => setVidUrl(e.target.value)} placeholder="Lien YouTube / Drive / Loom / MP4 *" className="!min-h-[36px] bg-white text-xs" />
                  <Input value={vidDuree} onChange={(e) => setVidDuree(e.target.value)} placeholder="Durée (ex: 1m30)" className="!min-h-[36px] bg-white text-xs" />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Input value={vidDesc} onChange={(e) => setVidDesc(e.target.value)} placeholder="Ce que la vidéo montre (optionnel)" className="!min-h-[36px] flex-1 bg-white text-xs" />
                  <Btn
                    type="button"
                    disabled={addTutoriel.isPending || !vidTitle.trim() || !vidUrl.trim()}
                    onClick={() => addTutoriel.mutate()}
                    className="!min-h-[36px] text-xs font-bold"
                  >
                    {addTutoriel.isPending ? 'Ajout…' : '+ Publier la vidéo'}
                  </Btn>
                </div>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* ONGLET 2 : MA FORMATION (Script audio + Flux visuel) */}
      {activeTab === 'fiche' && (
        <div dir={isRtl ? 'rtl' : 'ltr'}>
          <Card className="flex flex-col gap-4 rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-serif text-base font-extrabold text-ink">
                {lang === 'tn' ? '🎙️ شرح الخدمة متاعك بصوت المكوّن' : '🎙️ Explication du formateur (2 minutes)'}
              </h2>
              <button
                type="button"
                onClick={handleToggleSpeak}
                className={`no-print flex min-h-[38px] items-center gap-2 rounded-full px-4 text-xs font-extrabold shadow-sm transition-all ${
                  speaking
                    ? 'bg-brand text-white ring-4 ring-brand/25'
                    : 'bg-indigo-600 text-white hover:bg-indigo-700'
                }`}
              >
                <span>{speaking ? '⏹ Arrêter' : '🔊 Écouter le formateur'}</span>
              </button>
            </div>

            <div className="rounded-2xl border-l-4 border-l-amber-500 bg-gradient-to-r from-amber-50 to-orange-50/40 p-4 text-sm font-medium leading-relaxed text-ink">
              “ {tBi(guide.scriptAudio, lang)} ”
            </div>

            {/* Flux visuel 3 cartes connectées */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-2xl border border-blue-200 bg-blue-50/60 p-4">
                <div className="text-[11px] font-extrabold uppercase tracking-wide text-blue-900">
                  {lang === 'tn' ? '📥 شكون يبعثلي الخدمة' : '📥 1. Entrée (Amont)'}
                </div>
                <div className="mt-1.5 text-xs font-bold text-ink">{tBi(guide.flux.amont, lang)}</div>
              </div>
              <div className="rounded-2xl border-2 border-brand bg-red-50/60 p-4 shadow-sm">
                <div className="text-[11px] font-extrabold uppercase tracking-wide text-brand">
                  {lang === 'tn' ? '⭐ القاعدة الذهبية متاعي' : '⭐ 2. Ma règle d’or'}
                </div>
                <div className="mt-1.5 text-xs font-extrabold text-ink">{tBi(guide.flux.regleOr, lang)}</div>
              </div>
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4">
                <div className="text-[11px] font-extrabold uppercase tracking-wide text-emerald-900">
                  {lang === 'tn' ? '📤 لشكون نعدّي الخدمة' : '📤 3. Sortie (Aval)'}
                </div>
                <div className="mt-1.5 text-xs font-bold text-ink">{tBi(guide.flux.aval, lang)}</div>
              </div>
            </div>

            {isViewingOwnRole && (
              <div className="no-print flex justify-end pt-1">
                <Btn
                  type="button"
                  variant={modulesLus.includes('fiche') ? 'green' : 'primary'}
                  disabled={saveProgression.isPending}
                  onClick={() => markModuleRead('fiche')}
                  className="!min-h-[40px] rounded-xl px-5 text-xs font-bold"
                >
                  {modulesLus.includes('fiche') ? '✔ Module maîtrisé' : '✔ J’ai compris mon poste'}
                </Btn>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* ONGLET 3 : CHECKLIST QUOTIDIENNE */}
      {activeTab === 'checklist' && (
        <div dir={isRtl ? 'rtl' : 'ltr'}>
          <Card className="flex flex-col gap-4 rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-serif text-base font-extrabold text-ink">
                  {lang === 'tn' ? '📋 قائمة المهام اليومية' : '📋 Ma checklist quotidienne'}
                </h2>
                <p className="text-xs text-gray-500">
                  {lang === 'tn' ? 'تتجدّد أوتوماتيكيا كل صباح.' : 'Réinitialisée automatiquement chaque matin.'}
                </p>
              </div>
              {isViewingOwnRole && (
                <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-extrabold text-emerald-900">
                  {todayChecklistIds.length} / {allChecklistItems.length} faits aujourd&apos;hui
                </span>
              )}
            </div>

            {([
              { title: lang === 'tn' ? '🌅 الصباح (بداية النهار)' : '🌅 Début de journée', items: guide.checklist.matin },
              { title: lang === 'tn' ? '⚙️ أثناء الخدمة' : '⚙️ Pendant le travail', items: guide.checklist.journee },
              { title: lang === 'tn' ? '🌙 آخر النهار' : '🌙 Fin de journée', items: guide.checklist.soir },
            ] as const).map((grp) => (
              <div key={grp.title} className="flex flex-col gap-2">
                <div className="text-xs font-extrabold uppercase tracking-wide text-gray-500">{grp.title}</div>
                {grp.items.map((item) => {
                  const checked = isViewingOwnRole && todayChecklistIds.includes(item.id);
                  return (
                    <label
                      key={item.id}
                      className={`flex cursor-pointer items-start gap-3 rounded-xl border-2 p-3.5 text-sm transition-all ${
                        checked
                          ? 'border-emerald-400 bg-emerald-50/70 text-emerald-950 line-through'
                          : 'border-gray-200 bg-white text-ink hover:border-brand/60'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!isViewingOwnRole || saveProgression.isPending}
                        onChange={() => toggleChecklistItem(item.id)}
                        className="mt-0.5 h-5 w-5 shrink-0 accent-emerald-600"
                      />
                      <span className="font-semibold">{tBi(item.label, lang)}</span>
                    </label>
                  );
                })}
              </div>
            ))}

            {isViewingOwnRole && (
              <div className="no-print flex justify-end">
                <Btn
                  type="button"
                  variant={modulesLus.includes('checklist') ? 'green' : 'primary'}
                  disabled={saveProgression.isPending}
                  onClick={() => markModuleRead('checklist')}
                  className="!min-h-[40px] rounded-xl px-5 text-xs font-bold"
                >
                  {modulesLus.includes('checklist') ? '✔ Routine maîtrisée' : '✔ Valider ma routine'}
                </Btn>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* ONGLET 4 : INSPECTEUR INTERACTIF DES BOUTONS */}
      {activeTab === 'boutons' && (
        <div dir={isRtl ? 'rtl' : 'ltr'}>
          <Card className="flex flex-col gap-4 rounded-2xl p-5">
            <div>
              <h2 className="font-serif text-base font-extrabold text-ink">
                {lang === 'tn' ? '💡 انزل على أي زرّ باش تعرف شنوة يعمل' : '💡 Inspecteur interactif : cliquez sur un bouton pour voir son rôle'}
              </h2>
              <p className="text-xs text-gray-500">
                {lang === 'tn' ? 'جرّب كل الأزرار الحقيقية متاع البوست متاعك هنا.' : 'Explorez chaque bouton réel de votre interface sans risque.'}
              </p>
            </div>

            {/* Barre de boutons cliquables */}
            <div className="flex flex-wrap gap-2 rounded-2xl border border-gray-200 bg-surface p-3.5">
              {guide.boutons.map((b, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setSelectedBtnIdx(i)}
                  className={`min-h-[40px] rounded-xl px-3.5 text-xs font-extrabold transition-all ${
                    selectedBtnIdx === i
                      ? 'scale-[1.03] bg-brand text-white shadow-md ring-4 ring-brand/20'
                      : 'border border-gray-300 bg-white text-ink hover:border-brand'
                  }`}
                >
                  {b.bouton}
                </button>
              ))}
            </div>

            {/* Carte d'explication détaillée du bouton sélectionné */}
            {activeButtonGuide && (
              <div className="flex flex-col gap-3 rounded-2xl border-2 border-indigo-200 bg-indigo-50/40 p-4 text-xs">
                <div className="inline-flex w-fit items-center rounded-lg bg-ink px-3 py-1.5 text-sm font-extrabold text-white">
                  {activeButtonGuide.bouton}
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="rounded-xl bg-white p-3.5 shadow-sm">
                    <div className="text-[10px] font-extrabold uppercase text-indigo-700">
                      {lang === 'tn' ? '⏱ وقتاش ننزل عليه' : '⏱ Quand cliquer'}
                    </div>
                    <div className="mt-1 text-sm font-semibold text-ink">{tBi(activeButtonGuide.quand, lang)}</div>
                  </div>
                  <div className="rounded-xl bg-white p-3.5 shadow-sm">
                    <div className="text-[10px] font-extrabold uppercase text-emerald-700">
                      {lang === 'tn' ? '✨ شنوة يصير' : '✨ Ce qui se passe'}
                    </div>
                    <div className="mt-1 text-sm font-semibold text-ink">{tBi(activeButtonGuide.effet, lang)}</div>
                  </div>
                </div>
                {activeButtonGuide.attention && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 font-bold text-amber-950">
                    ⚠ {tBi(activeButtonGuide.attention, lang)}
                  </div>
                )}
              </div>
            )}

            {isViewingOwnRole && (
              <div className="no-print flex justify-end">
                <Btn
                  type="button"
                  variant={modulesLus.includes('boutons') ? 'green' : 'primary'}
                  disabled={saveProgression.isPending}
                  onClick={() => markModuleRead('boutons')}
                  className="!min-h-[40px] rounded-xl px-5 text-xs font-bold"
                >
                  {modulesLus.includes('boutons') ? '✔ Boutons maîtrisés' : '✔ J’ai compris mes boutons'}
                </Btn>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* ONGLET 5 : CARTES INTERACTIVES PIÈGES & ERREURS */}
      {activeTab === 'erreurs' && (
        <div dir={isRtl ? 'rtl' : 'ltr'}>
          <Card className="flex flex-col gap-4 rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-serif text-base font-extrabold text-ink">
                  {lang === 'tn' ? '⚠️ تحدّي الأخطاء : انزل باش تشوف التصرف الصحيح' : '⚠️ Défi erreurs fréquentes : cliquez pour révéler le bon réflexe'}
                </h2>
                <p className="text-xs text-gray-500">
                  {lang === 'tn' ? 'تعلّم كيفاش تتفادى الأخطاء اللي تضيع الوقت.' : 'Testez votre réflexe sur chaque piège classique de l’atelier.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  const allOpen: Record<number, boolean> = {};
                  guide.erreurs.forEach((_, idx) => {
                    allOpen[idx] = true;
                  });
                  setRevealedErrors(allOpen);
                }}
                className="rounded-lg border border-gray-300 bg-white px-3 py-1 text-xs font-bold text-ink hover:border-brand"
              >
                👁 Tout révéler
              </button>
            </div>

            <div className="flex flex-col gap-3">
              {guide.erreurs.map((er, i) => {
                const isRevealed = Boolean(revealedErrors[i]);
                return (
                  <div key={i} className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2 bg-red-50/70 p-4">
                      <div className="flex-1">
                        <span className="rounded bg-brand px-2 py-0.5 text-[10px] font-extrabold uppercase text-white">
                          ❌ {lang === 'tn' ? `خطأ #${i + 1}` : `Piège #${i + 1}`}
                        </span>
                        <div className="mt-1.5 text-sm font-bold text-red-950">{tBi(er.erreur, lang)}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setRevealedErrors((p) => ({ ...p, [i]: !p[i] }))}
                        className="min-h-[36px] rounded-xl bg-ink px-3.5 text-xs font-extrabold text-white hover:bg-gray-800"
                      >
                        {isRevealed ? '▴ Masquer' : '💡 Voir le bon réflexe'}
                      </button>
                    </div>
                    {isRevealed && (
                      <div className="border-t border-emerald-200 bg-emerald-50/80 p-4 text-sm font-bold text-emerald-950">
                        <span className="mr-1.5 rounded bg-emerald-600 px-2 py-0.5 text-[10px] font-extrabold uppercase text-white">
                          ✔ Bon réflexe
                        </span>
                        {tBi(er.reflexe, lang)}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {isViewingOwnRole && (
              <div className="no-print flex justify-end">
                <Btn
                  type="button"
                  variant={modulesLus.includes('erreurs') ? 'green' : 'primary'}
                  disabled={saveProgression.isPending}
                  onClick={() => markModuleRead('erreurs')}
                  className="!min-h-[40px] rounded-xl px-5 text-xs font-bold"
                >
                  {modulesLus.includes('erreurs') ? '✔ Pièges maîtrisés' : '✔ J’ai retenu les bons réflexes'}
                </Btn>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* ONGLET 6 : TEST DE VALIDATION + CERTIFICAT */}
      {activeTab === 'quiz' && (
        <div dir={isRtl ? 'rtl' : 'ltr'}>
          <Card className="flex flex-col gap-4 rounded-2xl p-5">
            {isViewingOwnRole && myProg?.quiz_reussi && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-emerald-400 bg-gradient-to-r from-emerald-50 to-teal-50 p-4">
                <div className="flex items-center gap-3">
                  <span className="text-3xl">🏆</span>
                  <div>
                    <div className="font-serif text-base font-extrabold text-emerald-950">
                      Certificat de Maîtrise — {ROLE_LABELS[activeRole]}
                    </div>
                    <div className="text-xs font-semibold text-emerald-800">
                      {profile?.full_name} · Score validé : <strong>{myProg.quiz_score}%</strong>
                      {myProg.quiz_valide_at ? ` · ${formatDateTime(myProg.quiz_valide_at)}` : ''}
                    </div>
                  </div>
                </div>
                <span className="rounded-full bg-emerald-600 px-3 py-1 text-xs font-extrabold text-white">
                  ✔ Validé
                </span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-serif text-base font-extrabold text-ink">
                  {lang === 'tn' ? '✅ اختبار الفهم العملي (80% للنجاح)' : '✅ Test de validation pratique (80% requis)'}
                </h2>
                <p className="text-xs text-gray-500">
                  {Object.keys(quizAnswers).length} / {guide.quiz.length} réponses sélectionnées
                </p>
              </div>
            </div>

            <div className="flex flex-col gap-3">
              {guide.quiz.map((q, qi) => {
                const picked = quizAnswers[q.id];
                return (
                  <div key={q.id} className="rounded-2xl border border-gray-200 bg-surface/40 p-4 text-xs">
                    <div className="text-sm font-extrabold text-ink">
                      {qi + 1}. {tBi(q.question, lang)}
                    </div>
                    <div className="mt-2.5 flex flex-col gap-2">
                      {q.options.map((opt, oi) => {
                        const isSelected = picked === oi;
                        const isCorrect = oi === q.correctIndex;
                        let cls = 'border-gray-200 bg-white text-ink hover:border-brand';
                        if (quizSubmitted) {
                          if (isCorrect) cls = 'border-emerald-500 bg-emerald-50 text-emerald-950 font-bold';
                          else if (isSelected && !isCorrect) cls = 'border-brand bg-red-50 text-brand font-bold';
                        } else if (isSelected) {
                          cls = 'border-brand bg-red-50/70 text-ink font-bold ring-2 ring-brand/20';
                        }
                        return (
                          <button
                            key={oi}
                            type="button"
                            disabled={quizSubmitted}
                            onClick={() => setQuizAnswers((prev) => ({ ...prev, [q.id]: oi }))}
                            className={`rounded-xl border-2 px-3.5 py-2.5 text-left text-xs transition-all ${cls} ${isRtl ? 'text-right' : ''}`}
                          >
                            {quizSubmitted && isCorrect ? '✔ ' : quizSubmitted && isSelected && !isCorrect ? '✕ ' : ''}
                            {tBi(opt, lang)}
                          </button>
                        );
                      })}
                    </div>
                    {quizSubmitted && (
                      <div className="mt-2.5 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-950">
                        💡 {tBi(q.explication, lang)}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="no-print flex justify-end">
              {quizSubmitted ? (
                <Btn
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setQuizAnswers({});
                    setQuizSubmitted(false);
                  }}
                  className="!min-h-[40px] rounded-xl text-xs font-bold"
                >
                  🔄 Refaire le test
                </Btn>
              ) : (
                <Btn
                  type="button"
                  disabled={saveProgression.isPending}
                  onClick={handleSubmitQuiz}
                  className="!min-h-[42px] rounded-xl px-6 text-xs font-extrabold"
                >
                  ✔ Valider mes réponses
                </Btn>
              )}
            </div>
          </Card>
        </div>
      )}

      {/* ONGLET 7 : PROCÉDURES INTERNES */}
      {activeTab === 'procedures' && (
        <div dir={isRtl ? 'rtl' : 'ltr'}>
          <Card className="flex flex-col gap-3 rounded-2xl p-5">
            <h2 className="font-serif text-base font-extrabold text-ink">
              {lang === 'tn' ? '📖 إجراءات الخدمة الرسمية — Tenue Pro' : '📖 Procédures internes officielles — Tenue Pro'}
            </h2>
            <ol className="flex flex-col gap-2.5">
              {guide.procedures.map((p, i) => (
                <li key={i} className="flex items-start gap-3 rounded-xl border border-gray-200 bg-surface/50 p-3.5 text-xs font-semibold text-ink">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand text-[11px] font-extrabold text-white">
                    {i + 1}
                  </span>
                  <span className="pt-0.5 text-sm leading-relaxed">{tBi(p, lang)}</span>
                </li>
              ))}
            </ol>
            {isViewingOwnRole && (
              <div className="no-print flex justify-end pt-1">
                <Btn
                  type="button"
                  variant={modulesLus.includes('procedures') ? 'green' : 'primary'}
                  disabled={saveProgression.isPending}
                  onClick={() => markModuleRead('procedures')}
                  className="!min-h-[40px] rounded-xl px-5 text-xs font-bold"
                >
                  {modulesLus.includes('procedures') ? '✔ Procédures validées' : '✔ J’ai lu les procédures'}
                </Btn>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* ONGLET 8 : TABLEAU DE BORD DIRECTION */}
      {activeTab === 'equipe' && isDirection && (
        <Card className="flex flex-col gap-4 rounded-2xl p-5">
          <div>
            <h2 className="font-serif text-base font-extrabold text-ink">
              📊 Tableau de bord Formation — Direction
            </h2>
            <p className="text-xs text-gray-500">
              Suivez en direct qui est autonome, qui progresse et qui a besoin d&apos;accompagnement.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-2xl border border-gray-200 bg-surface p-3.5 text-center">
              <div className="text-2xl font-extrabold text-ink">{teamStats.total}</div>
              <div className="text-[11px] font-bold text-gray-600">Comptes actifs</div>
            </div>
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3.5 text-center">
              <div className="text-2xl font-extrabold text-emerald-700">{teamStats.autonome}</div>
              <div className="text-[11px] font-bold text-emerald-900">🏆 Autonomes</div>
            </div>
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-center">
              <div className="text-2xl font-extrabold text-amber-700">{teamStats.enCours}</div>
              <div className="text-[11px] font-bold text-amber-900">⏳ En cours</div>
            </div>
            <div className="rounded-2xl border border-red-200 bg-red-50 p-3.5 text-center">
              <div className="text-2xl font-extrabold text-brand">{teamStats.aAccompagner}</div>
              <div className="text-[11px] font-bold text-red-900">⚠ À accompagner</div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {([
                ['all', 'Tous'],
                ['autonome', '🏆 Autonomes'],
                ['en_cours', '⏳ En cours'],
                ['a_accompagner', '⚠ À accompagner'],
              ] as const).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setTeamFilter(k)}
                  className={`min-h-[34px] rounded-full border px-3 text-xs font-bold ${
                    teamFilter === k ? 'border-ink bg-ink text-white' : 'border-gray-300 bg-white text-ink'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
            <Input
              type="search"
              value={teamSearch}
              onChange={(e) => setTeamSearch(e.target.value)}
              placeholder="Filtrer par nom ou poste…"
              className="!min-h-[36px] w-full text-xs sm:w-60"
            />
          </div>

          {loadingTeam ? (
            <Spinner />
          ) : (
            <div className="overflow-x-auto rounded-xl border border-gray-200">
              <table className="w-full min-w-[600px] border-collapse text-xs">
                <thead>
                  <tr className="border-b border-gray-200 bg-surface text-left font-bold text-gray-600">
                    <th className="px-3 py-2.5">Employé</th>
                    <th className="px-3 py-2.5">Poste</th>
                    <th className="px-3 py-2.5">Progression</th>
                    <th className="px-3 py-2.5">Quiz</th>
                    <th className="px-3 py-2.5">Checklist jour</th>
                    <th className="px-3 py-2.5">Statut</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 bg-white">
                  {teamRows.map(({ u, pr, pct, status, todayChecks }) => (
                    <tr key={u.id} className="hover:bg-surface/40">
                      <td className="px-3 py-2.5 font-bold text-ink">{u.full_name}</td>
                      <td className="px-3 py-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedRole(u.role);
                            setActiveTab('tutoriel');
                          }}
                          className="rounded-lg bg-surface px-2.5 py-1 font-semibold text-ink hover:bg-brand hover:text-white"
                          title="Voir la formation de ce poste"
                        >
                          {ROLE_LABELS[u.role] ?? u.role}
                        </button>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-2">
                          <div className="h-2 w-20 overflow-hidden rounded-full bg-gray-200">
                            <div
                              className={`h-full rounded-full ${pct >= 80 ? 'bg-emerald-600' : 'bg-brand'}`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="font-bold">{pct}%</span>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 font-mono font-bold">
                        {pr?.quiz_score != null ? `${pr.quiz_score}%` : '—'}
                      </td>
                      <td className="px-3 py-2.5 font-semibold text-gray-700">
                        {todayChecks > 0 ? `✔ ${todayChecks}` : '—'}
                      </td>
                      <td className="px-3 py-2.5">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                            status === 'autonome'
                              ? 'bg-emerald-100 text-emerald-900'
                              : status === 'en_cours'
                                ? 'bg-amber-100 text-amber-950'
                                : 'bg-red-100 text-brand'
                          }`}
                        >
                          {status === 'autonome'
                            ? '🏆 Autonome'
                            : status === 'en_cours'
                              ? '⏳ En cours'
                              : '⚠ Accompagnement'}
                        </span>
                        {pr?.updated_at && (
                          <div className="mt-0.5 text-[10px] text-gray-400">
                            {formatDateTime(pr.updated_at)}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
