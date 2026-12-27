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
import { Btn, Card, Input, PageTitle, Select, Spinner } from '../components/ui';
import { useToast } from '../components/Toast';

type FormationTab =
  | 'fiche'
  | 'checklist'
  | 'boutons'
  | 'erreurs'
  | 'tutoriel'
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
  const [activeTab, setActiveTab] = useState<FormationTab>('fiche');
  const [speaking, setSpeaking] = useState(false);

  // Interactive tutorial stepper
  const [tutStepIdx, setTutStepIdx] = useState(0);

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
    setTutStepIdx(0);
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

  // 1. My progression for myRole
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

  // 2. Tutorials for activeRole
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

  // 3. Direction dashboard data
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
    if (modulesLus.includes(mod)) {
      toast('Module déjà validé ✔', 'ok');
      return;
    }
    const next = [...modulesLus, mod];
    saveProgression.mutate(
      { modules_lus: next },
      { onSuccess: () => toast('Module marqué comme maîtrisé ✔', 'ok') },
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
                ? `Bravo ! Test réussi avec ${score}% ✔ Formation validée`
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

  const tabs: { key: FormationTab; label: string; done?: boolean }[] = [
    { key: 'fiche', label: '🎓 Ma formation', done: isViewingOwnRole && modulesLus.includes('fiche') },
    { key: 'checklist', label: `📋 Checklist (${isViewingOwnRole ? `${todayChecklistIds.length}/${allChecklistItems.length}` : allChecklistItems.length})`, done: isViewingOwnRole && todayChecklistIds.length >= allChecklistItems.length },
    { key: 'boutons', label: '💡 Aide boutons', done: isViewingOwnRole && modulesLus.includes('boutons') },
    { key: 'erreurs', label: '⚠️ Erreurs', done: isViewingOwnRole && modulesLus.includes('erreurs') },
    { key: 'tutoriel', label: '🎥 Tutoriels', done: isViewingOwnRole && modulesLus.includes('tutoriel') },
    { key: 'quiz', label: '✅ Test validation', done: isViewingOwnRole && Boolean(myProg?.quiz_reussi) },
    { key: 'procedures', label: '📖 Procédures', done: isViewingOwnRole && modulesLus.includes('procedures') },
    ...(isDirection ? [{ key: 'equipe' as const, label: '📊 Suivi Équipe' }] : []),
  ];

  const currentTutStep = guide.tutorielEtapes[tutStepIdx] ?? guide.tutorielEtapes[0];

  return (
    <div className="flex flex-col gap-4 pb-10">
      <PageTitle
        right={
          <div className="no-print flex flex-wrap items-center gap-1.5">
            <div className="inline-flex rounded-lg border border-gray-300 bg-white p-0.5 text-xs font-bold">
              <button
                type="button"
                onClick={() => switchLang('fr')}
                className={`rounded-md px-2.5 py-1 transition-colors ${lang === 'fr' ? 'bg-ink text-white' : 'text-gray-600 hover:text-ink'}`}
              >
                🇫🇷 Français
              </button>
              <button
                type="button"
                onClick={() => switchLang('tn')}
                className={`rounded-md px-2.5 py-1 transition-colors ${lang === 'tn' ? 'bg-brand text-white' : 'text-gray-600 hover:text-ink'}`}
              >
                🇹🇳 تونسي
              </button>
            </div>
            <button
              type="button"
              onClick={() => window.print()}
              className="min-h-[34px] rounded-lg border border-gray-300 bg-white px-2.5 text-xs font-bold text-ink hover:border-brand hover:text-brand"
            >
              🖨 Imprimer fiche
            </button>
            <Link
              to={guide.mainPath}
              className="inline-flex min-h-[34px] items-center rounded-lg bg-brand px-3 text-xs font-bold text-white hover:bg-brand-dark"
            >
              Mon poste →
            </Link>
          </div>
        }
      >
        🎓 Centre de Formation Tenue Pro
      </PageTitle>

      {/* Bandeau poste actif + progression + sélecteur de rôle pour Direction */}
      <Card className="flex flex-col gap-3 border-l-4 border-l-brand p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-ink px-2 py-0.5 text-xs font-bold text-white">
                {ROLE_LABELS[activeRole]}
              </span>
              <span className="rounded bg-surface px-2 py-0.5 text-[11px] font-semibold text-gray-600">
                {guide.categorie}
              </span>
              {isViewingOwnRole && myProg?.quiz_reussi && (
                <span className="rounded-full bg-emerald-600 px-2.5 py-0.5 text-[11px] font-bold text-white">
                  ✔ Poste maîtrisé ({myProg.quiz_score}%)
                </span>
              )}
            </div>
            <p className={`mt-1.5 text-sm font-semibold text-ink ${isRtl ? 'text-right' : ''}`} dir={isRtl ? 'rtl' : 'ltr'}>
              {tBi(guide.tagline, lang)}
            </p>
          </div>

          {isDirection && (
            <div className="no-print flex flex-col gap-1 sm:w-64">
              <label className="text-[10px] font-bold uppercase tracking-wide text-gray-500">
                Prévisualiser un autre poste (Direction)
              </label>
              <Select
                value={selectedRole}
                onChange={(e) => setSelectedRole(e.target.value as AppRole)}
                className="!min-h-[36px] bg-white text-xs font-semibold"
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

        {/* Barre de progression personnelle */}
        {isViewingOwnRole && (
          <div className="flex flex-col gap-1.5 rounded-lg border border-gray-200 bg-surface/70 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-ink">
                📊 Ma progression : <span className="text-brand">{myPercent}%</span>
              </span>
              <span className="text-[11px] text-gray-600">
                Modules : <strong>{modulesLus.length}/{FORMATION_MODULE_KEYS.length}</strong> · Checklist du jour :{' '}
                <strong>{todayChecklistIds.length}/{allChecklistItems.length}</strong> · Quiz :{' '}
                <strong>{myProg?.quiz_score != null ? `${myProg.quiz_score}%` : 'Non passé'}</strong>
              </span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-gray-200">
              <div
                className={`h-full rounded-full transition-all ${myPercent >= 80 ? 'bg-emerald-600' : 'bg-brand'}`}
                style={{ width: `${myPercent}%` }}
              />
            </div>
          </div>
        )}
      </Card>

      {/* Navigation des modules */}
      <div className="no-print flex flex-wrap gap-1.5">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setActiveTab(t.key)}
            className={`flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 text-xs font-bold transition-colors ${
              activeTab === t.key
                ? 'border-brand bg-brand text-white shadow-sm'
                : 'border-gray-200 bg-white text-ink hover:border-brand hover:text-brand'
            }`}
          >
            <span>{t.label}</span>
            {t.done && (
              <span className={`rounded-full px-1.5 py-0.5 text-[10px] ${activeTab === t.key ? 'bg-white/25 text-white' : 'bg-emerald-100 text-emerald-800'}`}>
                ✔
              </span>
            )}
          </button>
        ))}
      </div>

      {/* ONGLET 1 : MA FORMATION (Script formateur + Audio + Flux) */}
      {activeTab === 'fiche' && (
        <div className="flex flex-col gap-4" dir={isRtl ? 'rtl' : 'ltr'}>
          <Card className="flex flex-col gap-3 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-serif text-base font-bold text-ink">
                {lang === 'tn' ? '🎙️ شرح الخدمة متاعك (في دقيقتين)' : '🎙️ Script du formateur (en 2 minutes)'}
              </h2>
              <button
                type="button"
                onClick={handleToggleSpeak}
                className={`no-print min-h-[34px] rounded-lg border px-3 text-xs font-bold transition-colors ${
                  speaking
                    ? 'border-brand bg-brand text-white'
                    : 'border-indigo-300 bg-indigo-50 text-indigo-900 hover:bg-indigo-700 hover:text-white'
                }`}
              >
                {speaking ? '⏹ Arrêter audio' : '🔊 Écouter'}
              </button>
            </div>
            <p className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-sm leading-relaxed text-ink">
              {tBi(guide.scriptAudio, lang)}
            </p>

            {/* Flux Amont -> Mon poste -> Aval */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-gray-200 bg-surface/60 p-3.5">
                <div className="text-[11px] font-extrabold uppercase tracking-wide text-gray-500">
                  {lang === 'tn' ? '📥 شكون يبعثلي الخدمة' : '📥 Qui m’envoie le travail'}
                </div>
                <div className="mt-1 text-xs font-semibold text-ink">{tBi(guide.flux.amont, lang)}</div>
              </div>
              <div className="rounded-xl border-2 border-brand bg-red-50/40 p-3.5">
                <div className="text-[11px] font-extrabold uppercase tracking-wide text-brand">
                  {lang === 'tn' ? '⭐ القاعدة الذهبية متاعي' : '⭐ Ma règle d’or'}
                </div>
                <div className="mt-1 text-xs font-bold text-ink">{tBi(guide.flux.regleOr, lang)}</div>
              </div>
              <div className="rounded-xl border border-gray-200 bg-surface/60 p-3.5">
                <div className="text-[11px] font-extrabold uppercase tracking-wide text-gray-500">
                  {lang === 'tn' ? '📤 لشكون نعدّي الخدمة' : '📤 À qui je transmets'}
                </div>
                <div className="mt-1 text-xs font-semibold text-ink">{tBi(guide.flux.aval, lang)}</div>
              </div>
            </div>

            {isViewingOwnRole && (
              <div className="no-print flex justify-end pt-1">
                <Btn
                  type="button"
                  variant={modulesLus.includes('fiche') ? 'green' : 'primary'}
                  disabled={saveProgression.isPending}
                  onClick={() => markModuleRead('fiche')}
                  className="!min-h-[38px] text-xs font-bold"
                >
                  {modulesLus.includes('fiche') ? '✔ Fiche métier maîtrisée' : '✔ J’ai compris mon poste'}
                </Btn>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* ONGLET 2 : CHECKLIST QUOTIDIENNE */}
      {activeTab === 'checklist' && (
        <div dir={isRtl ? 'rtl' : 'ltr'}>
        <Card className="flex flex-col gap-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-serif text-base font-bold text-ink">
                {lang === 'tn' ? '📋 قائمة المهام اليومية (تتجدّد كل صباح)' : '📋 Ma checklist quotidienne (remise à zéro chaque matin)'}
              </h2>
              <p className="text-xs text-gray-500">
                {lang === 'tn' ? 'علّم على كل خطوة تكملها اليوم باش ما تنسى شيء.' : 'Cochez chaque étape réalisée aujourd’hui pour ne rien oublier.'}
              </p>
            </div>
            {isViewingOwnRole && (
              <span className="rounded-full bg-brand/10 px-3 py-1 text-xs font-extrabold text-brand">
                {todayChecklistIds.length} / {allChecklistItems.length} faits
              </span>
            )}
          </div>

          {([
            { title: lang === 'tn' ? '🌅 بداية النهار (الصباح)' : '🌅 Début de journée (Matin)', items: guide.checklist.matin },
            { title: lang === 'tn' ? '⚙️ أثناء الخدمة (في النهار)' : '⚙️ Pendant la journée', items: guide.checklist.journee },
            { title: lang === 'tn' ? '🌙 آخر النهار (قبل المرواح)' : '🌙 Fin de journée', items: guide.checklist.soir },
          ] as const).map((grp) => (
            <div key={grp.title} className="flex flex-col gap-2">
              <div className="text-xs font-extrabold uppercase tracking-wide text-gray-600">{grp.title}</div>
              {grp.items.map((item) => {
                const checked = isViewingOwnRole && todayChecklistIds.includes(item.id);
                return (
                  <label
                    key={item.id}
                    className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-sm transition-colors ${
                      checked
                        ? 'border-emerald-300 bg-emerald-50/70 text-emerald-950 line-through'
                        : 'border-gray-200 bg-white text-ink hover:border-brand'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={!isViewingOwnRole || saveProgression.isPending}
                      onChange={() => toggleChecklistItem(item.id)}
                      className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-600"
                    />
                    <span className="font-medium">{tBi(item.label, lang)}</span>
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
                className="!min-h-[38px] text-xs font-bold"
              >
                {modulesLus.includes('checklist') ? '✔ Routine validée' : '✔ Valider ma routine'}
              </Btn>
            </div>
          )}
        </Card>
        </div>
      )}

      {/* ONGLET 3 : AIDE INTERACTIVE (Dictionnaire des boutons) */}
      {activeTab === 'boutons' && (
        <div dir={isRtl ? 'rtl' : 'ltr'}>
        <Card className="flex flex-col gap-3 p-5">
          <h2 className="font-serif text-base font-bold text-ink">
            {lang === 'tn' ? '💡 تفسير كل زرّ في الشاشة متاعك' : '💡 Aide interactive : chaque bouton de mon poste expliqué'}
          </h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {guide.boutons.map((b, i) => (
              <div key={i} className="flex flex-col gap-1.5 rounded-xl border border-gray-200 bg-surface/50 p-3.5 text-xs">
                <div className="inline-flex w-fit items-center rounded-md bg-ink px-2.5 py-1 font-bold text-white">
                  {b.bouton}
                </div>
                <div>
                  <span className="font-bold text-gray-600">{lang === 'tn' ? 'وقتاش ننزل : ' : 'Quand cliquer : '}</span>
                  <span className="text-ink">{tBi(b.quand, lang)}</span>
                </div>
                <div>
                  <span className="font-bold text-emerald-800">{lang === 'tn' ? 'شنوة يصير : ' : 'Effet : '}</span>
                  <span className="text-ink">{tBi(b.effet, lang)}</span>
                </div>
                {b.attention && (
                  <div className="mt-1 rounded border border-amber-300 bg-amber-50 px-2 py-1 font-semibold text-amber-950">
                    ⚠ {tBi(b.attention, lang)}
                  </div>
                )}
              </div>
            ))}
          </div>
          {isViewingOwnRole && (
            <div className="no-print flex justify-end pt-1">
              <Btn
                type="button"
                variant={modulesLus.includes('boutons') ? 'green' : 'primary'}
                disabled={saveProgression.isPending}
                onClick={() => markModuleRead('boutons')}
                className="!min-h-[38px] text-xs font-bold"
              >
                {modulesLus.includes('boutons') ? '✔ Boutons maîtrisés' : '✔ J’ai compris mes boutons'}
              </Btn>
            </div>
          )}
        </Card>
        </div>
      )}

      {/* ONGLET 4 : GUIDE DES ERREURS */}
      {activeTab === 'erreurs' && (
        <div dir={isRtl ? 'rtl' : 'ltr'}>
        <Card className="flex flex-col gap-3 p-5">
          <h2 className="font-serif text-base font-bold text-ink">
            {lang === 'tn' ? '⚠️ الأخطاء اللي لازم تتفاداهم + الحل الصحيح' : '⚠️ Guide des erreurs fréquentes → Bons réflexes'}
          </h2>
          <div className="flex flex-col gap-3">
            {guide.erreurs.map((er, i) => (
              <div key={i} className="grid grid-cols-1 gap-2 rounded-xl border border-gray-200 bg-white p-3.5 text-xs sm:grid-cols-2">
                <div className="rounded-lg border border-red-200 bg-red-50/70 p-2.5 text-red-950">
                  <div className="mb-1 text-[10px] font-extrabold uppercase text-brand">
                    {lang === 'tn' ? '❌ غلطة تتكرّر' : '❌ Erreur à éviter'}
                  </div>
                  <div className="font-semibold">{tBi(er.erreur, lang)}</div>
                </div>
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-2.5 text-emerald-950">
                  <div className="mb-1 text-[10px] font-extrabold uppercase text-emerald-800">
                    {lang === 'tn' ? '✔ التصرف الصحيح' : '✔ Bon réflexe'}
                  </div>
                  <div className="font-semibold">{tBi(er.reflexe, lang)}</div>
                </div>
              </div>
            ))}
          </div>
          {isViewingOwnRole && (
            <div className="no-print flex justify-end pt-1">
              <Btn
                type="button"
                variant={modulesLus.includes('erreurs') ? 'green' : 'primary'}
                disabled={saveProgression.isPending}
                onClick={() => markModuleRead('erreurs')}
                className="!min-h-[38px] text-xs font-bold"
              >
                {modulesLus.includes('erreurs') ? '✔ Guide des erreurs validé' : '✔ J’ai retenu les bons réflexes'}
              </Btn>
            </div>
          )}
        </Card>
        </div>
      )}

      {/* ONGLET 5 : TUTORIELS (Simulateur pas-à-pas + Vidéos) */}
      {activeTab === 'tutoriel' && (
        <div className="flex flex-col gap-4" dir={isRtl ? 'rtl' : 'ltr'}>
          <Card className="flex flex-col gap-3 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-serif text-base font-bold text-ink">
                {lang === 'tn' ? '🧭 تمرين تفاعلي خطوة بخطوة' : '🧭 Tutoriel interactif pas-à-pas'}
              </h2>
              <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-xs font-bold text-indigo-900">
                Étape {tutStepIdx + 1} / {guide.tutorielEtapes.length}
              </span>
            </div>

            {/* Indicateur d'étapes cliquable */}
            <div className="flex flex-wrap gap-1.5">
              {guide.tutorielEtapes.map((st, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setTutStepIdx(idx)}
                  className={`rounded-full px-3 py-1 text-xs font-bold transition-colors ${
                    idx === tutStepIdx
                      ? 'bg-brand text-white'
                      : idx < tutStepIdx
                        ? 'bg-emerald-100 text-emerald-900'
                        : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                  }`}
                >
                  {idx < tutStepIdx ? '✔ ' : ''}
                  {idx + 1}
                </button>
              ))}
            </div>

            {currentTutStep && (
              <div className="rounded-xl border-2 border-indigo-200 bg-indigo-50/40 p-4">
                <div className="text-sm font-extrabold text-indigo-950">{tBi(currentTutStep.titre, lang)}</div>
                <div className="mt-2 rounded-lg bg-white p-3 text-xs text-ink shadow-sm">
                  <div className="text-[10px] font-bold uppercase text-gray-500">
                    {lang === 'tn' ? '👉 شنوة تعمل :' : '👉 Action à faire :'}
                  </div>
                  <div className="mt-0.5 font-semibold">{tBi(currentTutStep.action, lang)}</div>
                </div>
                <div className="mt-2 rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 text-xs text-emerald-950">
                  <div className="text-[10px] font-bold uppercase text-emerald-800">
                    {lang === 'tn' ? '✨ النتيجة :' : '✨ Résultat :'}
                  </div>
                  <div className="mt-0.5 font-semibold">{tBi(currentTutStep.resultat, lang)}</div>
                </div>
              </div>
            )}

            <div className="no-print flex flex-wrap items-center justify-between gap-2">
              <Btn
                type="button"
                variant="ghost"
                disabled={tutStepIdx === 0}
                onClick={() => setTutStepIdx((i) => Math.max(0, i - 1))}
                className="!min-h-[36px] text-xs font-bold"
              >
                ← Précédent
              </Btn>
              {tutStepIdx < guide.tutorielEtapes.length - 1 ? (
                <Btn
                  type="button"
                  onClick={() => setTutStepIdx((i) => Math.min(guide.tutorielEtapes.length - 1, i + 1))}
                  className="!min-h-[36px] text-xs font-bold"
                >
                  Suivant →
                </Btn>
              ) : (
                isViewingOwnRole && (
                  <Btn
                    type="button"
                    variant="green"
                    disabled={saveProgression.isPending}
                    onClick={() => markModuleRead('tutoriel')}
                    className="!min-h-[36px] text-xs font-bold"
                  >
                    ✔ Tutoriel terminé
                  </Btn>
                )
              )}
            </div>
          </Card>

          {/* Vidéos tutoriels gérées par la Direction */}
          <Card className="flex flex-col gap-3 p-5">
            <h3 className="font-serif text-sm font-bold text-ink">
              🎥 Vidéos tutoriels ({ROLE_LABELS[activeRole]}) — {tutoriels.length}
            </h3>
            {tutoriels.length === 0 ? (
              <p className="text-xs text-gray-500">
                Aucune vidéo ajoutée pour ce poste pour le moment.
                {isDirection ? ' Vous pouvez ajouter un lien YouTube, Google Drive ou Loom ci-dessous.' : ''}
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {tutoriels.map((v) => (
                  <div key={v.id} className="flex flex-col justify-between gap-2 rounded-xl border border-gray-200 bg-surface/50 p-3 text-xs">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-ink">🎬 {v.titre}</span>
                        {v.duree && <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-bold text-gray-600">{v.duree}</span>}
                      </div>
                      {v.description && <p className="mt-1 text-[11px] text-gray-600">{v.description}</p>}
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <a
                        href={v.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[32px] items-center rounded-md bg-brand px-3 text-[11px] font-bold text-white hover:bg-brand-dark"
                      >
                        ▶ Regarder la vidéo
                      </a>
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
                ))}
              </div>
            )}

            {isDirection && (
              <div className="no-print mt-2 flex flex-col gap-2 rounded-xl border border-dashed border-gray-300 bg-surface/50 p-3 text-xs">
                <div className="font-bold text-ink">+ Ajouter une vidéo tutoriel pour {ROLE_LABELS[activeRole]}</div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <Input value={vidTitle} onChange={(e) => setVidTitle(e.target.value)} placeholder="Titre (ex: Test logo DTF en 2 min) *" className="!min-h-[36px] bg-white text-xs" />
                  <Input value={vidUrl} onChange={(e) => setVidUrl(e.target.value)} placeholder="Lien vidéo (YouTube / Drive / Loom) *" className="!min-h-[36px] bg-white text-xs" />
                  <Input value={vidDuree} onChange={(e) => setVidDuree(e.target.value)} placeholder="Durée (ex: 2 min)" className="!min-h-[36px] bg-white text-xs" />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Input value={vidDesc} onChange={(e) => setVidDesc(e.target.value)} placeholder="Description courte (optionnel)" className="!min-h-[36px] flex-1 bg-white text-xs" />
                  <Btn
                    type="button"
                    disabled={addTutoriel.isPending || !vidTitle.trim() || !vidUrl.trim()}
                    onClick={() => addTutoriel.mutate()}
                    className="!min-h-[36px] text-xs font-bold"
                  >
                    {addTutoriel.isPending ? 'Ajout…' : '+ Enregistrer vidéo'}
                  </Btn>
                </div>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* ONGLET 6 : TEST DE VALIDATION (QUIZ) */}
      {activeTab === 'quiz' && (
        <div dir={isRtl ? 'rtl' : 'ltr'}>
        <Card className="flex flex-col gap-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-serif text-base font-bold text-ink">
                {lang === 'tn' ? '✅ اختبار صغير للتأكّد من الفهم (80% للنجاح)' : '✅ Test de validation pratique (80% requis)'}
              </h2>
              <p className="text-xs text-gray-500">
                {lang === 'tn' ? 'جاوب على الأسئلة العملية متاع البوست متاعك.' : 'Mises en situation réelles de votre poste.'}
              </p>
            </div>
            {isViewingOwnRole && myProg?.quiz_score != null && (
              <span className={`rounded-full px-3 py-1 text-xs font-extrabold ${myProg.quiz_reussi ? 'bg-emerald-100 text-emerald-900' : 'bg-amber-100 text-amber-950'}`}>
                Meilleur score : {myProg.quiz_score}% {myProg.quiz_reussi ? '✔' : ''}
              </span>
            )}
          </div>

          <div className="flex flex-col gap-3">
            {guide.quiz.map((q, qi) => {
              const picked = quizAnswers[q.id];
              return (
                <div key={q.id} className="rounded-xl border border-gray-200 bg-surface/40 p-3.5 text-xs">
                  <div className="font-bold text-ink">
                    {qi + 1}. {tBi(q.question, lang)}
                  </div>
                  <div className="mt-2 flex flex-col gap-1.5">
                    {q.options.map((opt, oi) => {
                      const isSelected = picked === oi;
                      const isCorrect = oi === q.correctIndex;
                      let cls = 'border-gray-200 bg-white text-ink hover:border-brand';
                      if (quizSubmitted) {
                        if (isCorrect) cls = 'border-emerald-500 bg-emerald-50 text-emerald-950 font-bold';
                        else if (isSelected && !isCorrect) cls = 'border-brand bg-red-50 text-brand font-bold';
                      } else if (isSelected) {
                        cls = 'border-brand bg-red-50/60 text-ink font-bold';
                      }
                      return (
                        <button
                          key={oi}
                          type="button"
                          disabled={quizSubmitted}
                          onClick={() => setQuizAnswers((prev) => ({ ...prev, [q.id]: oi }))}
                          className={`rounded-lg border px-3 py-2 text-left transition-colors ${cls} ${isRtl ? 'text-right' : ''}`}
                        >
                          {quizSubmitted && isCorrect ? '✔ ' : quizSubmitted && isSelected && !isCorrect ? '✕ ' : ''}
                          {tBi(opt, lang)}
                        </button>
                      );
                    })}
                  </div>
                  {quizSubmitted && (
                    <div className="mt-2 rounded border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-[11px] font-medium text-blue-950">
                      💡 {tBi(q.explication, lang)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="no-print flex flex-wrap justify-end gap-2">
            {quizSubmitted ? (
              <Btn
                type="button"
                variant="ghost"
                onClick={() => {
                  setQuizAnswers({});
                  setQuizSubmitted(false);
                }}
                className="!min-h-[38px] text-xs font-bold"
              >
                🔄 Refaire le test
              </Btn>
            ) : (
              <Btn
                type="button"
                disabled={saveProgression.isPending}
                onClick={handleSubmitQuiz}
                className="!min-h-[40px] px-5 text-xs font-bold"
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
        <Card className="flex flex-col gap-3 p-5">
          <h2 className="font-serif text-base font-bold text-ink">
            {lang === 'tn' ? '📖 إجراءات الخدمة الرسمية — Tenue Pro' : '📖 Procédures internes officielles — Tenue Pro'}
          </h2>
          <ol className="flex flex-col gap-2">
            {guide.procedures.map((p, i) => (
              <li key={i} className="flex items-start gap-2.5 rounded-xl border border-gray-200 bg-surface/50 p-3 text-xs font-semibold text-ink">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ink text-[11px] font-bold text-white">
                  {i + 1}
                </span>
                <span className="pt-0.5 leading-relaxed">{tBi(p, lang)}</span>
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
                className="!min-h-[38px] text-xs font-bold"
              >
                {modulesLus.includes('procedures') ? '✔ Procédures lues et approuvées' : '✔ J’ai lu les procédures'}
              </Btn>
            </div>
          )}
        </Card>
        </div>
      )}

      {/* ONGLET 8 : TABLEAU DE BORD DIRECTION */}
      {activeTab === 'equipe' && isDirection && (
        <Card className="flex flex-col gap-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-serif text-base font-bold text-ink">
                📊 Tableau de bord Formation — Direction
              </h2>
              <p className="text-xs text-gray-500">
                Suivez en direct qui a terminé sa formation, réussi son test et qui a besoin d&apos;accompagnement.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-xl border border-gray-200 bg-surface p-3 text-center">
              <div className="text-xl font-extrabold text-ink">{teamStats.total}</div>
              <div className="text-[11px] font-semibold text-gray-600">Comptes actifs</div>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-center">
              <div className="text-xl font-extrabold text-emerald-800">{teamStats.autonome}</div>
              <div className="text-[11px] font-semibold text-emerald-900">✔ Autonomes</div>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-center">
              <div className="text-xl font-extrabold text-amber-800">{teamStats.enCours}</div>
              <div className="text-[11px] font-semibold text-amber-900">⏳ En cours</div>
            </div>
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-center">
              <div className="text-xl font-extrabold text-brand">{teamStats.aAccompagner}</div>
              <div className="text-[11px] font-semibold text-red-900">⚠ À accompagner</div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {([
                ['all', 'Tous'],
                ['autonome', '✔ Autonomes'],
                ['en_cours', '⏳ En cours'],
                ['a_accompagner', '⚠ À accompagner'],
              ] as const).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setTeamFilter(k)}
                  className={`min-h-[32px] rounded-full border px-3 text-xs font-bold ${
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
                    <th className="px-3 py-2">Employé</th>
                    <th className="px-3 py-2">Poste</th>
                    <th className="px-3 py-2">Progression</th>
                    <th className="px-3 py-2">Quiz</th>
                    <th className="px-3 py-2">Checklist jour</th>
                    <th className="px-3 py-2">Statut</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 bg-white">
                  {teamRows.map(({ u, pr, pct, status, todayChecks }) => (
                    <tr key={u.id} className="hover:bg-surface/40">
                      <td className="px-3 py-2 font-bold text-ink">{u.full_name}</td>
                      <td className="px-3 py-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedRole(u.role);
                            setActiveTab('fiche');
                          }}
                          className="rounded bg-surface px-2 py-0.5 font-semibold text-ink hover:bg-brand hover:text-white"
                          title="Voir la formation de ce poste"
                        >
                          {ROLE_LABELS[u.role] ?? u.role}
                        </button>
                      </td>
                      <td className="px-3 py-2">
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
                      <td className="px-3 py-2 font-mono font-bold">
                        {pr?.quiz_score != null ? `${pr.quiz_score}%` : '—'}
                      </td>
                      <td className="px-3 py-2 font-semibold text-gray-700">
                        {todayChecks > 0 ? `✔ ${todayChecks}` : '—'}
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            status === 'autonome'
                              ? 'bg-emerald-100 text-emerald-900'
                              : status === 'en_cours'
                                ? 'bg-amber-100 text-amber-950'
                                : 'bg-red-100 text-brand'
                          }`}
                        >
                          {status === 'autonome'
                            ? '✔ Autonome'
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
