import { useEffect, useState } from 'react';
import { ROLE_LABELS } from '../lib/constants';
import { tBi, type FormationLang, type RoleFormationGuide } from '../lib/formationData';
import { FORMATION_REAL_TOURS, type FormationTourSlide } from '../lib/formationToursManifest';
import type { AppRole } from '../lib/types';

/** Transforme un lien YouTube / Loom / Google Drive en URL embeddable dans un iframe. */
export function getVideoEmbedInfo(rawUrl: string): { kind: 'iframe' | 'video' | 'link'; src: string } {
  const url = rawUrl.trim();
  if (!url) return { kind: 'link', src: url };
  if (/\.(mp4|webm|ogg)(\?.*)?$/i.test(url)) {
    return { kind: 'video', src: url };
  }
  const ytMatch = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/)([A-Za-z0-9_-]{6,})/);
  if (ytMatch) {
    return { kind: 'iframe', src: `https://www.youtube.com/embed/${ytMatch[1]}?rel=0` };
  }
  const loomMatch = url.match(/loom\.com\/(?:share|embed)\/([A-Za-z0-9]+)/);
  if (loomMatch) {
    return { kind: 'iframe', src: `https://www.loom.com/embed/${loomMatch[1]}` };
  }
  const driveMatch = url.match(/drive\.google\.com\/file\/d\/([A-Za-z0-9_-]+)/);
  if (driveMatch) {
    return { kind: 'iframe', src: `https://drive.google.com/file/d/${driveMatch[1]}/preview` };
  }
  return { kind: 'link', src: url };
}

interface SimAction {
  stepLabelFr: string;
  stepLabelTn: string;
  buttonText: string;
  buttonStyle: string;
  hintFr: string;
  hintTn: string;
  badgeAfter: string;
  badgeCls: string;
  toastFr: string;
  toastTn: string;
  metricsAfter: { prevu: string; recu: string; ecart: string };
}

function getSimScenario(role: AppRole): {
  titleFr: string;
  titleTn: string;
  cardTitle: string;
  client: string;
  priorityBadge: string;
  actions: SimAction[];
} {
  if (role === 'responsable_impression') {
    return {
      titleFr: 'Mission réelle : Gérer une commande DTF P1 de A à Z',
      titleTn: 'تمرين حقيقي : تسيير طلبية DTF من الأول للآخر',
      cardTitle: 'Polo Piqué – Société Atlas',
      client: 'Société Atlas · Palette : Rouge 186 C',
      priorityBadge: 'P1 · Production (après Tracé)',
      actions: [
        {
          stepLabelFr: '1. Envoyer le test logo à la Machine DTF',
          stepLabelTn: '1. ابعث الـ test logo لماكينة الـ DTF',
          buttonText: '📤 Envoyer à Machine DTF',
          buttonStyle: 'bg-indigo-600 text-white hover:bg-indigo-700',
          hintFr: 'Cliquez sur le bouton qui clignote pour envoyer le logo et la palette à Machine DTF.',
          hintTn: 'انزل على الزرّ المضيء باش تبعث اللوغو وألوان الحريف لماكينة الـ DTF.',
          badgeAfter: '⏳ Attente sortie test Machine DTF',
          badgeCls: 'bg-blue-100 text-blue-900',
          toastFr: 'Machine DTF alertée ! Photo test #1 reçue 📸',
          toastTn: 'ماكينة الـ DTF تنبّهت ووصلت تصويرة التيست 📸',
          metricsAfter: { prevu: '20 pcs', recu: 'Test #1 reçu', ecart: 'Photo OK' },
        },
        {
          stepLabelFr: '2. Contrôler la photo et valider la bonne version',
          stepLabelTn: '2. تثبّت من التصويرة وصادق على النسخة الصحيحة',
          buttonText: '✔ Valider cette version',
          buttonStyle: 'bg-emerald-600 text-white hover:bg-emerald-700',
          hintFr: 'La photo correspond à la palette client (Rouge 186 C). Validez cette version !',
          hintTn: 'التصويرة مطابقة لألوان الحريف. صادق على النسخة هاذي!',
          badgeAfter: '✔ Version validée → Prêt pour tirage',
          badgeCls: 'bg-emerald-100 text-emerald-900',
          toastFr: 'Version validée ✔ Vous pouvez envoyer le détail du tirage.',
          toastTn: 'النسخة تصادق عليها ✔ تنجم تبعث تفاصيل الطباعة.',
          metricsAfter: { prevu: '20 pcs', recu: 'Validé ✔', ecart: '0' },
        },
        {
          stepLabelFr: '3. Envoyer le détail du tirage (10 cm & 25 cm)',
          stepLabelTn: '3. ابعث تفاصيل الطباعة (10 صم و 25 صم)',
          buttonText: '📤 Envoyer tirage (Cœur 10cm×20 · Dos 25cm×20)',
          buttonStyle: 'bg-indigo-700 text-white hover:bg-indigo-800',
          hintFr: 'Les quantités par taille sont reprises automatiquement. Envoyez le tirage !',
          hintTn: 'الكميات حسب المقاس حاضرة أوتوماتيكيا. ابعث الطباعة!',
          badgeAfter: '✔ Logos sortis par Machine DTF (40 logos)',
          badgeCls: 'bg-emerald-600 text-white',
          toastFr: 'Machine DTF a sorti les 40 logos → Presses débloquées ✔',
          toastTn: 'ماكينة الـ DTF خرّجت 40 لوغو ← الـ Presses تفتحو ✔',
          metricsAfter: { prevu: '40 logos', recu: '40 sortis', ecart: '0' },
        },
        {
          stepLabelFr: '4. Affecter la commande à la Presse la moins chargée',
          stepLabelTn: '4. وزّع الطلبية على الـ Presse الأقل ضغط',
          buttonText: '🖨 Affecter à Presse 1 (charge faible)',
          buttonStyle: 'bg-brand text-white hover:bg-brand-dark',
          hintFr: 'Choisissez Presse 1 pour lancer le pressage immédiatement.',
          hintTn: 'اختار Presse 1 باش تبدا الخدمة فورا.',
          badgeAfter: '🖨 Affectée à Presse 1 · Prêt à presser',
          badgeCls: 'bg-purple-100 text-purple-900',
          toastFr: 'Bravo ! Circuit DTF maîtrisé à 100 % 🎉',
          toastTn: 'برافو! أتقنت مسار الـ DTF 100 % 🎉',
          metricsAfter: { prevu: '20 pcs', recu: 'Presse 1', ecart: '0' },
        },
      ],
    };
  }

  if (role === 'responsable_machine_dtf') {
    return {
      titleFr: 'Mission réelle : Sortir un test logo + photo puis le tirage final',
      titleTn: 'تمرين حقيقي : تخريج test logo + تصويرة ومن بعد الطباعة النهائية',
      cardTitle: 'Veste Softshell – Clinique Horizon',
      client: 'Clinique Horizon · Palette : Bleu 289 C',
      priorityBadge: 'P1 · Production (après Tracé)',
      actions: [
        {
          stepLabelFr: '1. Sortir le film DTF "test logo" + photo et alerter Resp. Impression',
          stepLabelTn: '1. خرّج فيلم "test logo" + تصويرة ونبّه مسؤول الـ Impression',
          buttonText: '🧪 Noter sortie "Test logo" + photo',
          buttonStyle: 'bg-amber-600 text-white hover:bg-amber-700',
          hintFr: 'Vous avez vérifié la palette Bleu 289 C et pris la photo. Envoyez le test !',
          hintTn: 'تثبّت من اللون الأزرق وصوّرت التيست. ابعث التيست توا!',
          badgeAfter: '⏳ En attente validation Resp. Impression',
          badgeCls: 'bg-blue-100 text-blue-900',
          toastFr: 'Test #1 envoyé → Responsable Impression a validé et envoyé le tirage ✔',
          toastTn: 'التيست وصل ومسؤول الـ Impression صادق وبعثلك تفاصيل الطباعة ✔',
          metricsAfter: { prevu: '15 logos', recu: 'Test validé', ecart: '0' },
        },
        {
          stepLabelFr: '2. Sortir les logos du tirage final pour débloquer les Presses',
          stepLabelTn: '2. خرّج اللوغوات النهائية باش تفتح الخدمة للـ Presses',
          buttonText: '✔ Noter les logos sortis (15 pcs) & alerter',
          buttonStyle: 'bg-emerald-600 text-white hover:bg-emerald-700',
          hintFr: 'Les 15 logos sont sortis propres. Confirmez pour débloquer Presse 1/2/3 !',
          hintTn: 'الـ 15 لوغو خرجو صافيين. أكّد باش تفتح الـ Presses!',
          badgeAfter: '✔ Logos sortis · Presses débloquées',
          badgeCls: 'bg-emerald-600 text-white',
          toastFr: 'Parfait ! Les Presses peuvent maintenant démarrer 🎉',
          toastTn: 'ممتاز! الـ Presses ينجمو يبداو توا 🎉',
          metricsAfter: { prevu: '15 logos', recu: '15 sortis', ecart: '0' },
        },
      ],
    };
  }

  if (role === 'presse_1' || role === 'presse_2' || role === 'presse_3' || role === 'agent_impression') {
    return {
      titleFr: 'Mission réelle : Réceptionner avec écart, presser, pause et terminer',
      titleTn: 'تمرين حقيقي : استلام بفارق، بدء الخدمة، Pause وإنهاء المهمة',
      cardTitle: 'T-Shirt Coton – Hôtel Jasmin',
      client: 'Hôtel Jasmin · Logos sortis ✔',
      priorityBadge: 'P2 · Stock',
      actions: [
        {
          stepLabelFr: '1. Déclarer une réception partielle (8/10) et signaler l’écart',
          stepLabelTn: '1. سجّل استلام ناقص (8/10) وبلّغ الفارق',
          buttonText: '📥 Réception 8/10 + ⚠ Signaler écart (-2)',
          buttonStyle: 'bg-amber-600 text-white hover:bg-amber-700',
          hintFr: 'Vous avez compté 8 pièces au lieu de 10. Déclarez 8 et alertez l’expéditeur !',
          hintTn: 'عدّيت 8 قطع عوض 10. سجّل 8 وبلّغ الفارق للمرسل!',
          badgeAfter: 'Prêt à démarrer · Écart -2 signalé ⚠',
          badgeCls: 'bg-amber-100 text-amber-950',
          toastFr: 'Réception 8/10 enregistrée & Responsable Impression alerté ⚠',
          toastTn: 'تم تسجيل 8/10 وتنبيه مسؤول الـ Impression ⚠',
          metricsAfter: { prevu: '10 pcs', recu: '8 pcs', ecart: '-2 ⚠' },
        },
        {
          stepLabelFr: '2. Démarrer le pressage (débloqué car logos sortis ✔)',
          stepLabelTn: '2. ابدا الخدمة (مفتوحة خاطر اللوغو خرج ✔)',
          buttonText: '▶ Démarrer (8 pcs)',
          buttonStyle: 'bg-orange-500 text-white hover:bg-orange-600',
          hintFr: 'Les logos sont validés et sortis : cliquez ▶ Démarrer !',
          hintTn: 'اللوغو حاضر وخرج: انزل ▶ Démarrer!',
          badgeAfter: '🔥 En cours (00:01)',
          badgeCls: 'bg-orange-100 text-orange-900',
          toastFr: 'Pressage démarré ▶ Chrono lancé',
          toastTn: 'بدات الخدمة والوقت يحسب ▶',
          metricsAfter: { prevu: '10 pcs', recu: '8 pcs', ecart: '-2 ⚠' },
        },
        {
          stepLabelFr: '3. Mettre en Pause avec motif puis Terminer le lot',
          stepLabelTn: '3. اعمل Pause بالسبب ومن بعد كمّل المهمة',
          buttonText: '✔ Terminer & alerter Stock / Ordo',
          buttonStyle: 'bg-emerald-600 text-white hover:bg-emerald-700',
          hintFr: 'Les 8 pièces sont pressées. Terminez pour alerter Stock & Ordo !',
          hintTn: 'الـ 8 قطع كملو. انزل Terminer باش يتنبّه الستوك والأوردو!',
          badgeAfter: '✔ Personnalisation terminée',
          badgeCls: 'bg-emerald-600 text-white',
          toastFr: 'Mission réussie ! Stock et Ordo alertés 🎉',
          toastTn: 'ممتاز! الستوك والأوردو تنبّهو 🎉',
          metricsAfter: { prevu: '10 pcs', recu: '8 faites', ecart: '-2 suivi' },
        },
      ],
    };
  }

  return {
    titleFr: `Mission réelle : Maîtriser le circuit ${ROLE_LABELS[role]}`,
    titleTn: `تمرين حقيقي : إتقان مسار ${ROLE_LABELS[role]}`,
    cardTitle: 'Commande Prioritaire – Tenue Pro',
    client: 'Client Demo · Livraison 30/12',
    priorityBadge: 'P1 · Prioritaire',
    actions: [
      {
        stepLabelFr: '1. Vérifier les priorités, quantités et remarques',
        stepLabelTn: '1. تثبّت من الأولويات والكميات والملاحظات',
        buttonText: '👁 Vérifier la fiche & les détails',
        buttonStyle: 'bg-indigo-600 text-white hover:bg-indigo-700',
        hintFr: 'Cliquez pour vérifier toutes les infos (client, délai, tailles, consignes).',
        hintTn: 'انزل باش تتثبّت من كل المعطيات (الحريف، الأجل، المقاسات).',
        badgeAfter: '✔ Fiche vérifiée',
        badgeCls: 'bg-blue-100 text-blue-900',
        toastFr: 'Infos vérifiées — zéro risque d’erreur ✔',
        toastTn: 'تم التثبّت — صفر أخطاء ✔',
        metricsAfter: { prevu: '12 pcs', recu: '12 pcs', ecart: '0' },
      },
      {
        stepLabelFr: '2. Démarrer l’action sur votre poste',
        stepLabelTn: '2. ابدا الخدمة في البوست متاعك',
        buttonText: '▶ Démarrer / Enregistrer',
        buttonStyle: 'bg-orange-500 text-white hover:bg-orange-600',
        hintFr: 'Déclarez le démarrage réel pour informer le suivi en direct.',
        hintTn: 'سجّل البداية باش يبان التقدّم مباشر.',
        badgeAfter: '🔥 En cours',
        badgeCls: 'bg-orange-100 text-orange-900',
        toastFr: 'Statut passé en « En cours » ▶',
        toastTn: 'الحالة تعدّات « En cours » ▶',
        metricsAfter: { prevu: '12 pcs', recu: '12 pcs', ecart: '0' },
      },
      {
        stepLabelFr: '3. Valider la fin pour alerter le poste suivant',
        stepLabelTn: '3. أكّد النهاية باش يتنبّه البوست اللي بعدك',
        buttonText: '✔ Valider & Transmettre',
        buttonStyle: 'bg-emerald-600 text-white hover:bg-emerald-700',
        hintFr: 'Terminez proprement : le poste suivant reçoit l’alerte automatiquement.',
        hintTn: 'كمّل بالصحيح: البوست اللي بعدك يتنبّه أوتوماتيكيا.',
        badgeAfter: '✔ Terminé & transmis',
        badgeCls: 'bg-emerald-600 text-white',
        toastFr: 'Bravo ! Circuit maîtrisé à 100 % 🎉',
        toastTn: 'برافو! أتقنت المسار 100 % 🎉',
        metricsAfter: { prevu: '12 pcs', recu: '12 pcs', ecart: '0' },
      },
    ],
  };
}

/**
 * Studio Interactif de Formation :
 * 1. Mini-film visuel auto-joué (diaporama animé + voix off 🔊) pour chaque poste
 * 2. Simulateur pratique cliquable sur une vraie carte Tenue Pro (sans toucher la BDD)
 */
export function FormationSimulator({
  guide,
  lang,
  onComplete,
}: {
  guide: RoleFormationGuide;
  lang: FormationLang;
  onComplete?: () => void;
}) {
  const isRtl = lang === 'tn';
  const scenario = getSimScenario(guide.role);

  // Mode 1: Visite guidée réelle (captures réelles Tenue Pro + voix off)
  const realSlides: FormationTourSlide[] = FORMATION_REAL_TOURS[guide.role] ?? [];
  const totalSlides = realSlides.length > 0 ? realSlides.length : guide.tutorielEtapes.length;
  const [movieIdx, setMovieIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [withVoice, setWithVoice] = useState(true);
  const [zoomedSlide, setZoomedSlide] = useState<FormationTourSlide | null>(null);

  // Mode 2: Simulateur interactif
  const [simStep, setSimStep] = useState(0);
  const [simDone, setSimDone] = useState(false);
  const [simToast, setSimToast] = useState<string | null>(null);

  useEffect(() => {
    setMovieIdx(0);
    setIsPlaying(false);
    setZoomedSlide(null);
    setSimStep(0);
    setSimDone(false);
    setSimToast(null);
  }, [guide.role]);

  function speakSlide(idx: number) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    let text = '';
    if (realSlides.length > 0) {
      const s = realSlides[idx];
      if (!s) return;
      text = lang === 'tn' ? `${s.titleTn}. ${s.captionTn}` : `${s.titleFr}. ${s.captionFr}`;
    } else {
      const step = guide.tutorielEtapes[idx];
      if (!step) return;
      text = `${tBi(step.titre, lang)}. ${tBi(step.action, lang)}. ${tBi(step.resultat, lang)}`;
    }
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang === 'tn' ? 'ar-TN' : 'fr-FR';
    u.rate = 0.98;
    window.speechSynthesis.speak(u);
  }

  useEffect(() => {
    if (!isPlaying) return;
    if (withVoice) {
      speakSlide(movieIdx);
    }
    const timer = setTimeout(() => {
      if (movieIdx < totalSlides - 1) {
        setMovieIdx((i) => i + 1);
      } else {
        setIsPlaying(false);
      }
    }, 6500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, movieIdx, totalSlides, lang, withVoice, guide.role]);

  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const currentRealSlide = realSlides[movieIdx] ?? realSlides[0] ?? null;
  const currentMovie = guide.tutorielEtapes[movieIdx] ?? guide.tutorielEtapes[0];
  const activeSimAction = scenario.actions[simStep];
  const lastCompletedAction = simStep > 0 ? scenario.actions[simStep - 1] : null;
  const displayedMetrics = lastCompletedAction?.metricsAfter ?? { prevu: '10 pcs', recu: '0 pcs', ecart: '-10' };

  function handleSimClick() {
    if (!activeSimAction) return;
    setSimToast(lang === 'tn' ? activeSimAction.toastTn : activeSimAction.toastFr);
    if (simStep < scenario.actions.length - 1) {
      setSimStep((s) => s + 1);
    } else {
      setSimDone(true);
      onComplete?.();
    }
  }

  return (
    <div className="flex flex-col gap-5" dir={isRtl ? 'rtl' : 'ltr'}>
      {/* 1. VISITE RÉELLE DE L'APPLICATION (CAPTURES RÉELLES + VOIX OFF) — Style clair Tenue Pro */}
      <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 bg-surface/80 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-brand text-xs font-bold text-white shadow-sm">▶</span>
            <div>
              <div className="text-xs font-extrabold uppercase tracking-wider text-ink">
                {lang === 'tn'
                  ? '🎬 جولة حقيقية في شاشتك على Tenue Pro'
                  : '🎬 Visite guidée réelle de votre écran Tenue Pro'}
              </div>
              <div className="text-[11px] text-gray-500">
                {ROLE_LABELS[guide.role]} ·{' '}
                {realSlides.length > 0
                  ? `${realSlides.length} ${realSlides.length > 1 ? 'écrans réels capturés' : 'écran réel capturé'}`
                  : `${guide.tutorielEtapes.length} scènes guidées`}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setWithVoice((v) => !v)}
              className={`rounded-full border px-2.5 py-1 text-[11px] font-bold transition-colors ${
                withVoice
                  ? 'border-gray-300 bg-white text-ink'
                  : 'border-gray-200 bg-gray-100 text-gray-400'
              }`}
            >
              {withVoice ? '🔊 Voix ON' : '🔇 Muet'}
            </button>
            <button
              type="button"
              onClick={() => {
                if (isPlaying) {
                  setIsPlaying(false);
                  if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel();
                } else {
                  if (movieIdx >= totalSlides - 1) setMovieIdx(0);
                  setIsPlaying(true);
                }
              }}
              className="rounded-full bg-brand px-4 py-1.5 text-xs font-extrabold text-white shadow-sm transition-transform hover:scale-[1.02] hover:bg-brand-dark"
            >
              {isPlaying ? '⏸ Pause' : lang === 'tn' ? '▶ ابدا الجولة' : '▶ Lancer la visite'}
            </button>
          </div>
        </div>

        {/* Scène visuelle : Vraie capture d'écran de l'application Tenue Pro */}
        <div className="relative bg-gradient-to-b from-surface/50 to-white p-4 sm:p-5">
          {currentRealSlide ? (
            <div className="mx-auto max-w-4xl">
              {/* Cadre type fenêtre navigateur */}
              <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-md">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 bg-surface px-3.5 py-2 text-[11px]">
                  <div className="flex items-center gap-2">
                    <span className="rounded-full bg-red-50 px-2.5 py-0.5 font-bold text-brand">
                      {lang === 'tn' ? `شاشة ${movieIdx + 1} / ${totalSlides}` : `Écran ${movieIdx + 1} / ${totalSlides}`}
                    </span>
                    <span className="rounded bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-gray-600 ring-1 ring-gray-200">
                      tenuepro.app{currentRealSlide.route}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => speakSlide(movieIdx)}
                      className="rounded-lg border border-gray-200 bg-white px-2 py-1 text-[11px] font-bold text-ink hover:border-brand hover:text-brand"
                    >
                      🔊 {lang === 'tn' ? 'اسمع الشرح' : 'Écouter'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoomedSlide(currentRealSlide)}
                      className="rounded-lg border border-gray-200 bg-white px-2 py-1 text-[11px] font-bold text-ink hover:border-brand hover:text-brand"
                    >
                      🔍 {lang === 'tn' ? 'كبّر الشاشة' : 'Agrandir'}
                    </button>
                  </div>
                </div>

                {/* Vraie capture d'écran cliquable pour zoom */}
                <button
                  type="button"
                  onClick={() => setZoomedSlide(currentRealSlide)}
                  className="group relative block w-full overflow-hidden bg-gray-50 text-left focus:outline-none"
                  title={lang === 'tn' ? 'انزل باش تكبّر الشاشة' : 'Cliquez pour agrandir la capture'}
                >
                  <img
                    src={currentRealSlide.image}
                    alt={lang === 'tn' ? currentRealSlide.titleTn : currentRealSlide.titleFr}
                    className="max-h-[440px] w-full object-contain object-top transition-transform duration-300 group-hover:scale-[1.01]"
                  />
                  <span className="pointer-events-none absolute bottom-2.5 right-2.5 rounded-full bg-white/90 px-2.5 py-1 text-[11px] font-bold text-ink shadow-sm ring-1 ring-gray-200">
                    🔍 {lang === 'tn' ? 'انقر للتكبير' : 'Cliquer pour zoomer'}
                  </span>
                </button>

                {/* Explication courte & claire de cet écran */}
                <div className="border-t border-gray-200 bg-white p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <h3 className="font-serif text-base font-extrabold text-ink sm:text-lg">
                        {lang === 'tn' ? currentRealSlide.titleTn : currentRealSlide.titleFr}
                      </h3>
                      <p className="mt-1.5 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs font-medium leading-relaxed text-ink sm:text-sm">
                        💡 {lang === 'tn' ? currentRealSlide.captionTn : currentRealSlide.captionFr}
                      </p>
                    </div>
                    {totalSlides > 1 && (
                      <div className="flex shrink-0 items-center gap-1.5 pt-1">
                        <button
                          type="button"
                          disabled={movieIdx === 0}
                          onClick={() => {
                            setIsPlaying(false);
                            setMovieIdx((i) => Math.max(0, i - 1));
                          }}
                          className="rounded-lg border border-gray-200 bg-surface px-3 py-1.5 text-xs font-bold text-ink hover:border-brand hover:text-brand disabled:opacity-40"
                        >
                          ◀ {lang === 'tn' ? 'السابق' : 'Préc.'}
                        </button>
                        <button
                          type="button"
                          disabled={movieIdx >= totalSlides - 1}
                          onClick={() => {
                            setIsPlaying(false);
                            setMovieIdx((i) => Math.min(totalSlides - 1, i + 1));
                          }}
                          className="rounded-lg bg-brand px-3 py-1.5 text-xs font-bold text-white hover:bg-brand-dark disabled:opacity-40"
                        >
                          {lang === 'tn' ? 'التالي' : 'Suiv.'} ▶
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-2xl rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between gap-2 text-[11px] text-gray-500">
                <span className="rounded-full bg-red-50 px-2.5 py-0.5 font-bold text-brand">
                  Scène {movieIdx + 1} / {guide.tutorielEtapes.length}
                </span>
                <span className="font-mono text-gray-400">Tenue Pro Academy</span>
              </div>
              {currentMovie && (
                <div className="mt-3 flex flex-col gap-3">
                  <h3 className="font-serif text-lg font-extrabold text-ink">
                    {tBi(currentMovie.titre, lang)}
                  </h3>
                  <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-950">
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-amber-800">
                      {lang === 'tn' ? '👉 الخطوة العملية' : '👉 Action à l’écran'}
                    </div>
                    <div className="mt-1 text-sm font-semibold text-ink">{tBi(currentMovie.action, lang)}</div>
                  </div>
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs text-emerald-950">
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-800">
                      {lang === 'tn' ? '✨ النتيجة المباشرة' : '✨ Résultat immédiat'}
                    </div>
                    <div className="mt-1 text-sm font-semibold text-ink">{tBi(currentMovie.resultat, lang)}</div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Timeline cliquable */}
          {totalSlides > 1 && (
            <div className="mx-auto mt-4 flex max-w-4xl items-center gap-2">
              {Array.from({ length: totalSlides }).map((_, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setMovieIdx(i);
                  }}
                  className="group flex flex-1 flex-col gap-1"
                  aria-label={`Écran ${i + 1}`}
                >
                  <div className="h-2 w-full overflow-hidden rounded-full bg-gray-200">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${
                        i < movieIdx
                          ? 'w-full bg-emerald-500'
                          : i === movieIdx
                            ? 'w-full bg-brand'
                            : 'w-0'
                      }`}
                    />
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Modal plein écran pour zoomer sur une capture réelle */}
      {zoomedSlide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => setZoomedSlide(null)}
        >
          <div
            className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 border-b border-gray-200 bg-surface px-4 py-2.5">
              <div className="min-w-0">
                <div className="truncate font-serif text-sm font-extrabold text-ink">
                  {lang === 'tn' ? zoomedSlide.titleTn : zoomedSlide.titleFr}
                </div>
                <div className="truncate font-mono text-[11px] text-gray-500">tenuepro.app{zoomedSlide.route}</div>
              </div>
              <button
                type="button"
                onClick={() => setZoomedSlide(null)}
                className="rounded-lg border border-gray-300 bg-white px-3 py-1 text-xs font-bold text-ink hover:border-brand hover:text-brand"
              >
                ✕ Fermer
              </button>
            </div>
            <div className="flex-1 overflow-auto bg-gray-50 p-3">
              <img
                src={zoomedSlide.image}
                alt={lang === 'tn' ? zoomedSlide.titleTn : zoomedSlide.titleFr}
                className="mx-auto max-h-[72vh] w-auto rounded-lg border border-gray-200 shadow-sm"
              />
            </div>
            <div className="border-t border-gray-200 bg-amber-50/80 px-4 py-2.5 text-xs font-medium text-ink">
              💡 {lang === 'tn' ? zoomedSlide.captionTn : zoomedSlide.captionFr}
            </div>
          </div>
        </div>
      )}

      {/* 2. SIMULATEUR PRATIQUE INTERACTIF (Style clair & propre Tenue Pro) */}
      <div className="rounded-2xl border border-gray-200 border-l-4 border-l-brand bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="rounded-full bg-red-50 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-brand">
              🎯 Simulateur pratique (sans risque)
            </span>
            <h3 className="mt-1 font-serif text-base font-extrabold text-ink">
              {lang === 'tn' ? scenario.titleTn : scenario.titleFr}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => {
              setSimStep(0);
              setSimDone(false);
              setSimToast(null);
            }}
            className="rounded-lg border border-gray-200 bg-surface px-2.5 py-1 text-xs font-bold text-ink hover:border-brand hover:text-brand"
          >
            🔄 Recommencer
          </button>
        </div>

        {/* Mini-écran Tenue Pro simulé */}
        <div className="mt-3 rounded-xl border-2 border-gray-200 bg-white p-4 shadow-md">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded bg-ink px-2 py-0.5 font-mono text-[11px] font-bold text-white">CMD-DEMO-101</span>
              <span className="rounded bg-purple-100 px-2 py-0.5 text-[11px] font-bold text-purple-900">
                {scenario.priorityBadge}
              </span>
              <span className="rounded bg-brand px-2 py-0.5 text-[10px] font-extrabold uppercase text-white">
                🔥 URGENT
              </span>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                lastCompletedAction ? lastCompletedAction.badgeCls : 'bg-gray-100 text-gray-700'
              }`}
            >
              {lastCompletedAction ? lastCompletedAction.badgeAfter : 'À traiter'}
            </span>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-serif text-sm font-bold text-ink">{scenario.cardTitle}</div>
              <div className="text-xs text-gray-600">{scenario.client}</div>
            </div>
            <div className="flex gap-2 rounded-lg bg-surface px-3 py-1.5 text-[11px] font-semibold text-gray-700">
              <span>Prévu: <strong className="text-ink">{displayedMetrics.prevu}</strong></span>
              <span>· Reçu: <strong className="text-blue-900">{displayedMetrics.recu}</strong></span>
              <span>· Écart: <strong className={displayedMetrics.ecart.includes('-') ? 'text-brand' : 'text-emerald-700'}>{displayedMetrics.ecart}</strong></span>
            </div>
          </div>

          {simToast && (
            <div className="mt-3 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-900">
              💬 {simToast}
            </div>
          )}

          {simDone ? (
            <div className="mt-4 flex flex-col items-center gap-2 rounded-xl border-2 border-emerald-400 bg-emerald-50/70 p-4 text-center">
              <div className="text-2xl">🏆</div>
              <div className="font-serif text-sm font-extrabold text-emerald-950">
                {lang === 'tn' ? 'ممتاز! كمّلت التمرين التطبيقي بنجاح!' : 'Bravo ! Vous avez complété la simulation réelle sans erreur !'}
              </div>
              <button
                type="button"
                onClick={() => {
                  setSimStep(0);
                  setSimDone(false);
                  setSimToast(null);
                }}
                className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
              >
                🔄 Rejouer la mission
              </button>
            </div>
          ) : (
            activeSimAction && (
              <div className="mt-4 rounded-xl border-2 border-dashed border-indigo-300 bg-indigo-50/50 p-3.5">
                <div className="text-xs font-extrabold text-indigo-950">
                  {lang === 'tn' ? activeSimAction.stepLabelTn : activeSimAction.stepLabelFr}
                </div>
                <p className="mt-0.5 text-[11px] text-indigo-900/80">
                  💡 {lang === 'tn' ? activeSimAction.hintTn : activeSimAction.hintFr}
                </p>
                <div className="mt-3 flex items-center gap-3">
                  <button
                    type="button"
                    onClick={handleSimClick}
                    className={`relative min-h-[42px] rounded-xl px-4 text-xs font-extrabold shadow-md ring-4 ring-indigo-300/60 transition-transform hover:scale-[1.02] active:scale-95 ${activeSimAction.buttonStyle}`}
                  >
                    {activeSimAction.buttonText}
                  </button>
                  <span className="text-[11px] font-bold text-indigo-700">
                    ← {lang === 'tn' ? 'انزل هنا' : 'Cliquez ici'} ({simStep + 1}/{scenario.actions.length})
                  </span>
                </div>
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
}
