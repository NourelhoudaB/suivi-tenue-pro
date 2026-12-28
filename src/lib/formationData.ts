import type { AppRole } from './types';

export type FormationLang = 'fr' | 'tn';

export interface BiText {
  fr: string;
  tn: string;
}

export interface ChecklistItem {
  id: string;
  label: BiText;
}

export interface ButtonGuideItem {
  bouton: string;
  quand: BiText;
  effet: BiText;
  attention?: BiText;
}

export interface ErrorGuideItem {
  erreur: BiText;
  reflexe: BiText;
}

export interface TutorialStep {
  titre: BiText;
  action: BiText;
  resultat: BiText;
}

export interface QuizQuestion {
  id: string;
  question: BiText;
  options: BiText[];
  correctIndex: number;
  explication: BiText;
}

export interface RoleFormationGuide {
  role: AppRole;
  categorie: 'Direction & Ordo' | 'Commercial & Design' | 'Coupe & Préparation' | 'Personnalisation (DTF & Broderie)' | 'Chaînes, Contrôle & Stock';
  mainPath: string;
  tagline: BiText;
  scriptAudio: BiText;
  flux: {
    amont: BiText;
    aval: BiText;
    regleOr: BiText;
  };
  checklist: {
    matin: ChecklistItem[];
    journee: ChecklistItem[];
    soir: ChecklistItem[];
  };
  boutons: ButtonGuideItem[];
  erreurs: ErrorGuideItem[];
  tutorielEtapes: TutorialStep[];
  procedures: BiText[];
  quiz: QuizQuestion[];
}

const bi = (fr: string, tn: string): BiText => ({ fr, tn });

export function tBi(val: BiText, lang: FormationLang): string {
  return lang === 'tn' ? val.tn : val.fr;
}

// =====================================================================
// Guides spécialisés par famille de postes (réutilisés sans doublons)
// =====================================================================

const COMMERCIAL_GUIDE: RoleFormationGuide = {
  role: 'commercial',
  categorie: 'Commercial & Design',
  mainPath: '/nouvelle-commande',
  tagline: bi(
    'Saisir des commandes propres, complètes (logos, tailles, délais, palette client) et suivre la satisfaction client.',
    'تسجّل الطلبيات بالصحيح (اللوغو، المقاسات، الآجال، ألوان الحريف) وتتابع حالة كل طلبية حتى التسليم.',
  ),
  scriptAudio: bi(
    'Bonjour ! Sur Tenue Pro, votre rôle de Commercial est le point de départ de toute la chaîne. Une commande bien saisie avec le bon numéro client, les détails du logo (10, 15 ou 25 cm), la palette de couleurs et le délai évite 90% des retards en atelier.',
    'عسلامة! في plateforme Tenue Pro، خدمتك كـ Commercial هي أول خطوة في السلسلة. كي تدخّل الطلبية كاملة برقم الحريف، تفاصيل اللوغو (10، 15 ولا 25 صم)، ألوان الحريف والآجال، تنقّص 90% من الأخطاء والتعطيل في الورشة.',
  ),
  flux: {
    amont: bi('Client (demande, logos, couleurs, délai)', 'الحريف (الطلب، اللوغو، الألوان، تاريخ التسليم)'),
    aval: bi('Ordo, Stock, Graphiste, DTF & Broderie', 'الأوردو، الستوك، الغرافيست، الـ DTF والطرز'),
    regleOr: bi(
      'Jamais de commande sans téléphone 8 chiffres, type Standard/Personnalisé exact, et détails logo dès la saisie.',
      'ما تسجّلش طلبية من غير رقم تليفون 8 أرقام، نوع Standard/Personnalisé صحيح، وتفاصيل اللوغو من اللول.',
    ),
  },
  checklist: {
    matin: [
      { id: 'c-m1', label: bi('Consulter mes alertes et les commandes urgentes / en retard dans Suivi.', 'تثبّت من التنبيهات والطلبيات المستعجلة ولا المتأخرة في Suivi.') },
      { id: 'c-m2', label: bi('Vérifier les ruptures de stock signalées par Responsable Stock.', 'تثبّت من الـ ruptures de stock اللي بلّغ عليهم مسؤول الستوك.') },
    ],
    journee: [
      { id: 'c-j1', label: bi('Saisir chaque nouvelle commande avec fichier logo + emplacement + qté par taille (10/15/25 cm).', 'سجّل كل طلبية جديدة بملف اللوغو + البلاصة + الكمية حسب المقاس (10/15/25 صم).') },
      { id: 'c-j2', label: bi('Mettre à jour la Palette de couleurs du client si besoin (nom, référence, aperçu).', 'عدّل Palette الألوان متاع الحريف إذا فما لون خاص (الاسم، الريفيرونس واللون).') },
      { id: 'c-j3', label: bi('En cas de changement client en cours de route, envoyer une Alerte de changement.', 'إذا الحريف بدّل حاجة بعد الإرسال، ابعث Alerte de changement فورا.') },
    ],
    soir: [
      { id: 'c-s1', label: bi('Vérifier que tous les devis (numériques ou PDF) sont enregistrés sur les commandes du jour.', 'تأكّد اللي كل الـ Devis (رقمي ولا PDF) مسجّلين على طلبيات اليوم.') },
    ],
  },
  boutons: [
    {
      bouton: '+ Commande',
      quand: bi('Dès qu’un client confirme une commande.', 'أول ما الحريف يأكّد طلبية جديدة.'),
      effet: bi('Crée la commande avec quantité par défaut 1 par ligne, specs, et détails logos.', 'يصنع الطلبية بكمية افتراضية 1 لكل سطر، المواصفات وتفاصيل اللوغو.'),
      attention: bi('Vérifiez l’alerte anti-doublon téléphone avant de créer un nouveau client.', 'تثبّت من تنبيه التكرار متاع رقم التليفون قبل ما تصنع حريف جديد.'),
    },
    {
      bouton: '🧾 Devis → 📎 Devis PDF',
      quand: bi('Pour établir le devis numérique ou joindre votre devis PDF déjà prêt.', 'باش تعمل Devis رقمي ولا تحط الـ Devis PDF الحاضر متاعك.'),
      effet: bi('Enregistre le devis sur la commande, visible par Ordo et Direction.', 'يسجّل الـ Devis على الطلبية ويبان عند الأوردو والإدارة.'),
    },
    {
      bouton: '✎ Modifier (Suivi)',
      quand: bi('Pour corriger un délai, une note urgence, une quantité ou une taille avant livraison.', 'باش تبدّل الأجل، ملاحظة الاستعجال، الكمية ولا المقاس قبل التسليم.'),
      effet: bi('Met à jour la commande, synchronise le délai sur les tâches atelier et trace dans l’historique.', 'يحدّث الطلبية والأجل عند الورشة ويسجّل كل تغيير في الـ historique.'),
    },
    {
      bouton: '🎨 Palette (Clients / Suivi)',
      quand: bi('Quand un client a des couleurs précises (Pantone, CMJN, code couleur).', 'وقت الحريف عندو ألوان محددة (Pantone، CMJN ولا كود لون).'),
      effet: bi('Rend la palette immédiatement visible par Impression, Machine DTF et Presses.', 'يخلّي الألوان تبان مباشرة عند الـ Impression، ماكينة الـ DTF والـ Presses.'),
    },
  ],
  erreurs: [
    {
      erreur: bi('Oublier de joindre le fichier logo ou les tailles (10/15/25 cm) à la commande.', 'نسيان ملف اللوغو ولا المقاسات (10/15/25 صم) وقت تسجيل الطلبية.'),
      reflexe: bi('Toujours remplir le bloc « Fichier(s) logo & quantités par taille » ou utiliser « + Compléter détails logo » dans Suivi.', 'عمّر ديما خانة اللوغو والمقاسات، ولا استعمل « + Compléter détails logo » في Suivi.'),
    },
    {
      erreur: bi('Envoyer un changement par WhatsApp au lieu de l’application.', 'بعثان التغيير على واتساب عوض المنصّة.'),
      reflexe: bi('Utiliser la page « Changement » (/alertes-changement) : l’alerte s’affiche directement sur la fiche Impression & Presse.', 'استعمل صفحة « Changement » باش التنبيه يظهر مباشرة قدام الـ Impression والـ Presse.'),
    },
    {
      erreur: bi('Créer un doublon de client avec un numéro déjà existant.', 'صنع حريف مكرّر بنفس رقم التليفون.'),
      reflexe: bi('Cliquer sur le bouton « ✓ Utiliser ce client » proposé automatiquement.', 'انزل على زر « ✓ Utiliser ce client » اللي يظهر وحدو.'),
    },
  ],
  tutorielEtapes: [
    {
      titre: bi('1. Choisir ou créer le client', '1. اختار ولا اصنع الحريف'),
      action: bi('Saisissez le nom ou le téléphone 8 chiffres. Si le client existe, sélectionnez-le dans la liste.', 'اكتب الاسم ولا التليفون (8 أرقام). إذا موجود اختارو من القائمة.'),
      resultat: bi('Zéro doublon, téléphones et palette client liés automatiquement.', 'ما فماش تكرار، وألوان الحريف وتليفونو يتربطو وحدهم.'),
    },
    {
      titre: bi('2. Définir délai & urgence', '2. حدّد تاريخ التسليم والاستعجال'),
      action: bi('Indiquez la Date de livraison prévue, la Note délai/urgence et cochez URGENT si critique.', 'حط تاريخ التسليم وملاحظة الأجل، وعلّم URGENT إذا مستعجلة.'),
      resultat: bi('La commande passe automatiquement en tête dans les files DTF et Broderie.', 'الطلبية تطلع الأولى أوتوماتيكيا في ملفات الـ DTF والطرز.'),
    },
    {
      titre: bi('3. Ajouter article + détails logo', '3. زيد الموديل + تفاصيل اللوغو'),
      action: bi('Choisissez Standard ou Personnalisé, les tailles/quantités (défaut 1), puis le fichier logo et les quantités par taille (10/15/25 cm).', 'اختار Standard ولا Personnalisé، الكميات (تبدأ بـ 1)، ومن بعد ملف اللوغو والمقاسات (10/15/25 صم).'),
      resultat: bi('Responsable Impression et Machine DTF reçoivent tout sans aucune ressaisie.', 'مسؤول الـ Impression وماكينة الـ DTF يلقاو كل شيء حاضر من غير إعادة كتابة.'),
    },
    {
      titre: bi('4. Vérifier le récapitulatif & Devis', '4. راجع الملخص والـ Devis'),
      action: bi('Vérifiez le récapitulatif avant validation, puis créez le Devis numérique ou importez votre Devis PDF dans Suivi.', 'تثبّت من الملخص وأكّد، ومن بعد أعمل الـ Devis الرقمي ولا حط الـ PDF في Suivi.'),
      resultat: bi('Commande enregistrée et traçable de bout en bout.', 'الطلبية مسجّلة ومتابعة من اللول للآخر.'),
    },
  ],
  procedures: [
    bi('Quantité par défaut par ligne = 1 : ajustez toujours la quantité exacte avant d’ajouter la ligne.', 'الكمية الافتراضية لكل سطر = 1 : ديما عدّل الكمية الصحيحة قبل الإضافة.'),
    bi('Toute modification de délai se fait via Suivi → ✎ Modifier (jamais uniquement par oral).', 'أي تغيير في الأجل يتعمل في Suivi ← ✎ Modifier موش بالكلام برك.'),
    bi('Les couleurs spécifiques d’un client doivent être enregistrées dans sa Palette (historique tracé).', 'الألوان الخاصة بكل حريف تتسجّل في الـ Palette متاعو مع حفظ التاريخ.'),
    bi('Un devis peut être saisi en numérique OU importé en PDF dans la fenêtre Devis.', 'الـ Devis ينجم يكون رقمي ولا ملف PDF مرفوع مباشرة.'),
  ],
  quiz: [
    {
      id: 'q-c1',
      question: bi('Un client demande une modification de logo après le lancement de la commande. Que faites-vous ?', 'حريف طلب تبديل اللوغو بعد ما الطلبية بدات. شنوة تعمل؟'),
      options: [
        bi('J’envoie un message WhatsApp à la presse.', 'نبعث ميساج واتساب للـ Presse.'),
        bi('J’envoie une Alerte de changement dans l’app (/alertes-changement) avec la nouvelle image.', 'نبعث Alerte de changement في المنصّة مع التصويرة الجديدة.'),
        bi('J’attends la livraison pour voir.', 'نستنّى حتى وقت التسليم.'),
      ],
      correctIndex: 1,
      explication: bi('L’alerte de changement s’affiche directement sur les écrans Impression, Machine DTF et Presse.', 'التنبيه يظهر مباشرة قدام الـ Impression، ماكينة الـ DTF والـ Presse.'),
    },
    {
      id: 'q-c2',
      question: bi('Où saisir les quantités par taille de logo (10 cm, 15 cm, 25 cm) ?', 'وين تسجّل كميات مقاس اللوغو (10، 15، 25 صم)؟'),
      options: [
        bi('Dès la création de la commande (ou via « + Compléter détails logo » dans Suivi).', 'من وقت تسجيل الطلبية (ولا عبر « + Compléter détails logo » في Suivi).'),
        bi('Uniquement sur papier libre.', 'على ورقة خارجية برك.'),
        bi('C’est à la presse de deviner.', 'الـ Presse تخرّجها وحدها.'),
      ],
      correctIndex: 0,
      explication: bi('Ces quantités sont reprises automatiquement pour le tirage DTF sans ressaisie.', 'الكميات هاذي تتعدّى أوتوماتيكيا لطباعة الـ DTF من غير إعادة كتابة.'),
    },
    {
      id: 'q-c3',
      question: bi('Vous avez déjà un devis prêt en format PDF. Comment l’ajouter ?', 'عندك Devis حاضر بصيغة PDF. كيفاش تحطّو؟'),
      options: [
        bi('Impossible, il faut tout retaper en numérique.', 'مستحيل، لازم نعاود نكتبو رقمي.'),
        bi('Dans Suivi → 🧾 Devis → onglet 📎 Devis PDF → Importer le fichier PDF.', 'في Suivi ← 🧾 Devis ← تبويب 📎 Devis PDF ← رفع الملف.'),
        bi('Dans les commentaires client.', 'في ملاحظات الحريف.'),
      ],
      correctIndex: 1,
      explication: bi('La fenêtre Devis supporte les deux modes : numérique ET PDF importé.', 'نافذة الـ Devis تقبل الرقمي والـ PDF مع بعضهم.'),
    },
    {
      id: 'q-c4',
      question: bi('Comment modifier le délai d’une commande déjà enregistrée ?', 'كيفاش تبدّل تاريخ التسليم متاع طلبية مسجّلة؟'),
      options: [
        bi('Supprimer la commande et la recréer.', 'نفسخ الطلبية ونعاودها.'),
        bi('Suivi → ✎ Modifier → changer « Date de livraison / Délai prévu » et « Note délai / urgence ».', 'Suivi ← ✎ Modifier ← تبدّل تاريخ التسليم وملاحظة الأجل.'),
        bi('Appeler l’atelier sans toucher à l’app.', 'نكلّم الورشة من غير ما نبدّل في المنصّة.'),
      ],
      correctIndex: 1,
      explication: bi('La modification synchronise automatiquement le nouveau délai sur les tâches atelier.', 'التغيير يتحدّث أوتوماتيكيا عند كامل الورشة.'),
    },
    {
      id: 'q-c5',
      question: bi('À quoi sert la Palette de couleurs d’un client ?', 'علاش تصلح Palette الألوان متاع الحريف؟'),
      options: [
        bi('Uniquement pour la décoration.', 'للزينة برك.'),
        bi('Permettre à Impression, Machine DTF et Presses de voir les couleurs exactes (nom, référence, aperçu) avec historique.', 'تخلّي الـ Impression وماكينة الـ DTF والـ Presses يشوفو الألوان الصحيحة بالريفيرونس والتاريخ.'),
        bi('Remplacer le devis.', 'تعوّض الـ Devis.'),
      ],
      correctIndex: 1,
      explication: bi('Chaque modification de palette est historisée et immédiatement visible par la production DTF.', 'كل تعديل يتسجّل في التاريخ ويبان فورا للـ DTF والـ Presses.'),
    },
  ],
};

const GRAPHISTE_GUIDE: RoleFormationGuide = {
  ...COMMERCIAL_GUIDE,
  role: 'graphiste',
  mainPath: '/etape/graphiste',
  tagline: bi(
    'Préparer et joindre les conceptions logos propres (fichiers HD, emplacements, tailles 10/15/25 cm) et gérer les palettes couleurs clients.',
    'تحضير وإرسال ملفات اللوغو الصافية (بالبلاصة والمقاسات 10/15/25 صم) وإدارة ألوان الحرفاء.',
  ),
  scriptAudio: bi(
    'Bonjour ! En tant que Graphiste, vos fichiers logos (.AI, .PDF, .PNG, .SVG) et vos palettes de couleurs alimentent directement l’Impression DTF, la Machine DTF, le Picage et la Broderie. En renseignant l’emplacement et les quantités par taille dès l’envoi, vous faites gagner un temps précieux à toute l’équipe.',
    'عسلامة! كـ Graphiste، ملفات اللوغو وألوان الحرفاء اللي تحطّهم يمشيو طول للـ DTF، ماكينة الـ DTF، البيكاج والطرز. كي تكتب البلاصة وكمية كل مقاس (10، 15، 25 صم) من اللول، تربّح وقت كبير للورشة الكل.',
  ),
  boutons: [
    {
      bouton: 'Logos (/etape/graphiste)',
      quand: bi('Dès qu’un logo est prêt pour une commande.', 'أول ما يكون اللوغو حاضر لطلبية.'),
      effet: bi('Envoie le fichier HD + emplacement + quantités par taille vers Broderie, DTF ou Les deux.', 'يبعث الملف + البلاصة + الكميات حسب المقاس للطرز ولا للـ DTF ولا للزوز.'),
    },
    {
      bouton: '🎨 Palette (Clients / Suivi)',
      quand: bi('Pour définir ou ajuster les références couleurs d’un client.', 'باش تسجّل ولا تعدّل ألوان الحريف والريفيرونس متاعهم.'),
      effet: bi('Visible immédiatement par Responsable Impression, Machine DTF et Presses.', 'يبان فورا عند مسؤول الـ Impression، ماكينة الـ DTF والـ Presses.'),
    },
    ...COMMERCIAL_GUIDE.boutons.slice(0, 2),
  ],
};

const IMPRESSION_GUIDE: RoleFormationGuide = {
  role: 'responsable_impression',
  categorie: 'Personnalisation (DTF & Broderie)',
  mainPath: '/etape/impression',
  tagline: bi(
    'Piloter le circuit DTF : respecter P1/P2, réceptionner le Stock, valider les tests Machine DTF et répartir sur Presses 1/2/3.',
    'تسيير قسم الـ DTF: احترام الأولوية P1 قبل P2، استلام قطع الستوك، المصادقة على test logo من ماكينة الـ DTF وتوزيع الخدمة على Presses 1/2/3.',
  ),
  scriptAudio: bi(
    'Bonjour ! En tant que Responsable Impression, vous êtes le coordinateur du circuit DTF. Vous n’envoyez pas le test : la Machine DTF reçoit directement la commande avec le logo et les photos articles, sort le test et vous envoie la photo. Vous contrôlez cette photo, validez et lancez le tirage en un seul clic (ou refusez avec motif), réceptionnez les pièces, puis répartissez sur Presse 1, 2 ou 3.',
    'عسلامة! كـ Responsable Impression، إنت المنسّق متاع الـ DTF. إنت ما تبعثش التيست: ماكينة الـ DTF توصلها الطلبية مباشرة باللوغو وتصاور الموديلات، تخرّج التيست وتبعثلك التصويرة. إنت تتثبّت من التصويرة، تصادق وتطلق الطباعة في نقرة وحدة (ولا ترفض مع ذكر السبب)، تستلم القطع ومن بعد توزّع على Presse 1 ولا 2 ولا 3.',
  ),
  flux: {
    amont: bi('Machine DTF (photo du test logo reçu directement) + Étiquetage / Stock (pièces à personnaliser)', 'ماكينة الـ DTF (تصويرة الـ test logo) + الـ Étiquetage / الستوك (القطع للتخصيص)'),
    aval: bi('Validation & lancement tirage → Machine DTF (sortie logos) → Presses 1, 2, 3', 'المصادقة وإطلاق الطباعة ← ماكينة الـ DTF (خروج اللوغوات) ← Presses 1 و 2 و 3'),
    regleOr: bi(
      '1) P1 avant P2. 2) Vous recevez le test de Machine DTF (vous ne l’envoyez pas) et validez + lancez le tirage en 1 clic. 3) Jamais de presse avant sortie des logos.',
      '1) P1 قبل P2. 2) إنت تستلم التيست من ماكينة الـ DTF (ما تبعثوش) وتصادق وتطلق الطباعة في نقرة وحدة. 3) الـ Presse ما تبداش قبل خروج اللوغو.',
    ),
  },
  checklist: {
    matin: [
      { id: 'imp-m1', label: bi('Vérifier l’onglet « Tests à valider » : photos de tests logo reçues de Machine DTF (P1 avant P2).', 'تثبّت من تبويب « Tests à valider »: تصاور الـ test logo اللي وصلو من ماكينة الـ DTF (P1 قبل P2).') },
      { id: 'imp-m2', label: bi('Vérifier les Alertes de changement envoyées par les commerciaux/graphistes.', 'تثبّت من الـ Alertes de changement اللي بعثوهم التجاريين والغرافيست.') },
      { id: 'imp-m3', label: bi('Vérifier les pièces arrivées d’Étiquetage ou du Stock à réceptionner.', 'تثبّت من القطع اللي وصلت من الـ Étiquetage ولا الستوك للاستلام.') },
    ],
    journee: [
      { id: 'imp-j1', label: bi('Noter les pièces reçues (Prévu / Reçu / Écart) depuis Étiquetage ou Stock avant dispatch Presse.', 'سجّل القطع المستلمة (المتوقّع / المستلم / الفارق) قبل البعثان للـ Presse.') },
      { id: 'imp-j2', label: bi('Contrôler chaque photo de test reçue de Machine DTF : « Valider & Lancer le tirage » en 1 clic, ou « Refuser » avec motif précis.', 'تثبّت من كل تصويرة تيست وصلت من ماكينة الـ DTF: « Valider & Lancer » في نقرة وحدة، ولا « Refuser » مع السبب.') },
      { id: 'imp-j3', label: bi('Dès que les logos sont sortis par Machine DTF, répartir sur Presse 1/2/3 selon la charge.', 'أول ما تخرج اللوغوات من ماكينة الـ DTF، وزّع على Presse 1/2/3 حسب الضغط.') },
    ],
    soir: [
      { id: 'imp-s1', label: bi('Vérifier qu’aucune tâche P1 urgente n’est bloquée en attente de validation ou d’affectation presse.', 'تأكّد اللي ما فما حتى طلبية P1 مستعجلة واقفة في انتظار مصادقة ولا توزيع على الـ Presse.') },
    ],
  },
  boutons: [
    {
      bouton: '📥 Réception pièces (Tout reçu / Partielle & Écart)',
      quand: bi('Quand Étiquetage (P1) ou Responsable Stock (P2) remet les pièces à imprimer.', 'وقت الـ Étiquetage ولا مسؤول الستوك يسلّمك القطع للطباعة.'),
      effet: bi('Calcule Prévu / Reçu / Écart, transmet la quantité reçue à la presse et alerte le poste amont en cas d’écart.', 'يحسب المتوقّع والمستلم والفارق، يبعث الكمية للـ Presse وينبّه إذا فما نقص.'),
    },
    {
      bouton: '✔ Valider le test & Lancer le tirage',
      quand: bi('Après réception et contrôle de la photo du test logo envoyée par Machine DTF.', 'بعد استلام والتثبّت من تصويرة التيست اللي بعثتها ماكينة الـ DTF.'),
      effet: bi('Valide le test ET envoie en une seule fois les quantités/dimensions à Machine DTF pour lancer la sortie des logos.', 'يصادق على التيست ويبعث في نفس النقرة الكميات والمقاسات لماكينة الـ DTF باش تطبع اللوغوات.'),
    },
    {
      bouton: '✕ Refuser (avec motif obligatoire)',
      quand: bi('Si la photo du test reçu de Machine DTF présente une erreur de couleur, taille ou rendu.', 'إذا تصويرة التيست فيها غلطة لون، مقاس ولا جودة.'),
      effet: bi('Alerte immédiatement Machine DTF avec votre motif pour sortir un nouveau test corrigé.', 'ينبّه ماكينة الـ DTF فورا بالسبب باش تعاود التيست.'),
    },
    {
      bouton: '🖨 Affecter Presse 1 / 2 / 3 (ou ↩ Retirer)',
      quand: bi('Pour répartir volontairement une tâche sur Presse 1, 2 ou 3 selon la charge en direct.', 'باش توزّع ولا تحوّل مهمة لـ Presse 1 ولا 2 ولا 3 حسب الضغط في الوقت الحقيقي.'),
      effet: bi('Envoie la tâche sur la presse choisie (aucune commande ne passe en presse sans votre dispatch).', 'يبعث المهمة للـ Presse المختارة (حتى طلبية ما تتعدّى للـ Presse من غير توزيعك).'),
    },
  ],
  erreurs: [
    {
      erreur: bi('Refuser un test logo sans expliquer clairement le problème.', 'رفض الـ test logo من غير تفسير واضح للمشكل.'),
      reflexe: bi('Toujours écrire un motif précis (ex : « Rouge trop clair, voir Pantone 186 C sur palette client »).', 'اكتب ديما سبب دقيق (مثلا: « الأحمر فاتح برشا، تثبّت من Pantone 186 C في الـ Palette »).'),
    },
    {
      erreur: bi('Envoyer des pièces du Stock à la Presse sans les compter.', 'تعدية قطع الستوك للـ Presse من غير عدّ.'),
      reflexe: bi('Enregistrer la réception côté Impression d’abord : si écart, le Stock est alerté immédiatement.', 'سجّل الاستلام عند الـ Impression اللول: إذا فما نقص، الستوك يتنبّه فورا.'),
    },
    {
      erreur: bi('Traiter du Stock (P2) avant une commande Production urgente (P1).', 'تقديم خدمة الستوك (P2) قبل طلبية إنتاج مستعجلة (P1).'),
      reflexe: bi('Suivre l’ordre affiché à l’écran : P1 est toujours placé au-dessus de P2.', 'تبع الترتيب اللي في الشاشة: P1 ديما فوق P2.'),
    },
  ],
  tutorielEtapes: [
    {
      titre: bi('1. Réceptionner les pièces (Étiquetage / Stock)', '1. استلام القطع (Étiquetage / ستوك)'),
      action: bi('Ouvrez la fiche P1 ou P2 et enregistrez les pièces reçues (Tout reçu ou Partielle / Écart).', 'افتح البطاقة وسجّل القطع المستلمة (الكل ولا جزء مع الفارق).'),
      resultat: bi('La quantité exacte est tracée et tout écart alerte immédiatement le poste amont.', 'الكمية الصحيحة تتسجّل وأي نقص يبلّغ فورا.'),
    },
    {
      titre: bi('2. Recevoir la photo du test logo de Machine DTF', '2. استلام تصويرة الـ test logo من ماكينة الـ DTF'),
      action: bi('Machine DTF reçoit la commande directement et vous envoie la photo du test logo. Cliquez la photo pour la contrôler en grand.', 'ماكينة الـ DTF تاخو الطلبية مباشرة وتبعثلك تصويرة التيست. انزل على التصويرة باش تتثبّت منها.'),
      resultat: bi('Vous vérifiez les couleurs, dimensions et qualité sans avoir eu à envoyer le test.', 'تتثبّت من الألوان والمقاسات والجودة مباشرة.'),
    },
    {
      titre: bi('3. Valider & Lancer le tirage en 1 clic (ou Refuser)', '3. صادق وأطلق الطباعة في نقرة وحدة (ولا ارفض)'),
      action: bi('Vérifiez le détail des quantités/tailles pré-rempli et cliquez « ✔ Valider le test & Lancer le tirage » (ou « ✕ Refuser » avec motif).', 'تثبّت من الكميات والمقاسات وانزل « ✔ Valider le test & Lancer le tirage » (ولا « ✕ Refuser » بالسبب).'),
      resultat: bi('Machine DTF imprime tous les logos et confirme leur sortie.', 'ماكينة الـ DTF تطبع اللوغوات الكل وتأكّد خروجهم.'),
    },
    {
      titre: bi('4. Répartir sur Presse 1, 2 ou 3', '4. توزيع على Presse 1 ولا 2 ولا 3'),
      action: bi('Choisissez la presse la plus libre puis cliquez « Affecter ».', 'اختار الـ Presse الأقل ضغط وانزل « Affecter ».'),
      resultat: bi('La presse note les pièces et logos DTF reçus puis démarre le pressage.', 'الـ Presse تسجّل القطع واللوغوات المستلمة وتبدا الخدمة.'),
    },
  ],
  procedures: [
    bi('Ordre de priorité strict : P1 Production (après Tracé) → P2 Stock ; dans chaque groupe : Urgentes puis livraison la plus proche.', 'ترتيب الأولوية الإجباري: P1 إنتاج (بعد الـ Traceur) ← P2 ستوك؛ وفي كل مجموعة: المستعجل ثم الأقرب تسليم.'),
    bi('Tout écart de réception sur circuit Stock doit être signalé pour alerter Responsable Stock et Ordo.', 'أي فارق في استلام الستوك لازم يتبلّغ باش يتنبّه مسؤول الستوك والأوردو.'),
    bi('Aucune presse ne peut démarrer tant que la validation logo ET la sortie des logos DTF ne sont pas confirmées.', 'حتى Presse ما تنجم تبدا قبل المصادقة على اللوغو وخروج الطباعة من ماكينة الـ DTF.'),
  ],
  quiz: [
    {
      id: 'q-imp1',
      question: bi('Quelle commande passe en premier dans votre file ?', 'أنى طلبية تتعدّى الأولى في القائمة؟'),
      options: [
        bi('P2 · Stock urgente.', 'P2 · ستوك مستعجلة.'),
        bi('P1 · Production (après Traceur terminé).', 'P1 · إنتاج (بعد الـ Traceur).'),
        bi('La dernière créée.', 'آخر وحدة تسجّلت.'),
      ],
      correctIndex: 1,
      explication: bi('La Priorité 1 (Production après Tracé) passe toujours avant la Priorité 2 (Stock).', 'Priorité 1 (الإنتاج) ديما قبل Priorité 2 (الستوك).'),
    },
    {
      id: 'q-imp2',
      question: bi('La photo du test logo envoyée par Machine DTF a une couleur incorrecte. Que faites-vous ?', 'تصويرة الـ test logo فيها لون غالط. شنوة تعمل؟'),
      options: [
        bi('Je clique « ✕ Refuser », j’écris le motif précis et je confirme pour demander un nouveau test.', 'ننزل « ✕ Refuser »، نكتب السبب بالضبط ونأكّد باش يعاود التيست.'),
        bi('Je valide quand même pour aller vite.', 'نصادق عليها باش نزرب.'),
        bi('J’affecte directement à Presse 1.', 'نبعثها طول للـ Presse 1.'),
      ],
      correctIndex: 0,
      explication: bi('Le refus avec motif renvoie immédiatement la tâche en nouveau test chez Machine DTF.', 'الرفض بالسبب يرجّعها فورا لماكينة الـ DTF لتيست جديد.'),
    },
    {
      id: 'q-imp3',
      question: bi('Stock vous envoie 10 pièces, vous en comptez 8. Que faites-vous ?', 'الستوك بعث 10 قطع، لقيت 8 برك. شنوة تعمل؟'),
      options: [
        bi('Je note 10 pour ne pas bloquer.', 'نسجّل 10 باش ما نعطّلش.'),
        bi('Je note 8 reçues et je coche le signalement d’écart pour alerter Responsable Stock.', 'نسجّل 8 مستلمة ونعلّم على الفارق باش يتنبّه مسؤول الستوك.'),
        bi('Je laisse la presse compter.', 'نخلّي الـ Presse تعدّ وحدها.'),
      ],
      correctIndex: 1,
      explication: bi('L’écart (-2) est tracé et signalé immédiatement à Responsable Stock et Ordo.', 'الفارق (-2) يتسجّل ويتبلّغ فورا لمسؤول الستوك والأوردو.'),
    },
    {
      id: 'q-imp4',
      question: bi('Quand une Presse peut-elle démarrer son pressage ?', 'وقتاش الـ Presse تنجم تبدا الخدمة؟'),
      options: [
        bi('Dès réception des pièces, même sans logos.', 'أول ما يوصلو القطع حتى من غير لوغو.'),
        bi('Uniquement après validation du test logo ET sortie des logos par Machine DTF (+ réception pièces).', 'كان بعد المصادقة على الـ test logo وخروج اللوغو من ماكينة الـ DTF (+ استلام القطع).'),
        bi('Avant le test logo.', 'قبل الـ test logo.'),
      ],
      correctIndex: 1,
      explication: bi('Le bouton Démarrer de la presse est automatiquement verrouillé tant que les logos ne sont pas validés et sortis.', 'زر البدء في الـ Presse مقفول أوتوماتيكيا حتى المصادقة وخروج اللوغو.'),
    },
    {
      id: 'q-imp5',
      question: bi('Presse 1 est surchargée sur une tâche en cours. Pouvez-vous la transférer à Presse 2 ?', 'Presse 1 مضغوطة في مهمة بدات. تنجم تحوّلها لـ Presse 2؟'),
      options: [
        bi('Oui, via le bouton « 🖨 Affecter » (Presse 2).', 'إيه، عبر زر « 🖨 Affecter » (Presse 2).'),
        bi('Non, il faut supprimer la tâche.', 'لا، لازم نفسخ المهمة.'),
        bi('Il faut attendre demain.', 'لازم نستنّى غدوة.'),
      ],
      correctIndex: 0,
      explication: bi('La réaffectation entre Presse 1, 2 et 3 est autorisée tant que la tâche n’est pas terminée.', 'التحويل بين Presse 1 و 2 و 3 مسموح ما دامت المهمة ما كملتش.'),
    },
  ],
};

const MACHINE_DTF_GUIDE: RoleFormationGuide = {
  role: 'responsable_machine_dtf',
  categorie: 'Personnalisation (DTF & Broderie)',
  mainPath: '/etape/machine-dtf',
  tagline: bi(
    'Sortir les films DTF « test logo » avec photo, corriger en cas de refus, puis sortir le tirage complet et alerter Responsable Impression.',
    'تخريج فيلم الـ DTF « test logo » مع تصويرة، التصليح إذا ترفض، ومن بعد طباعة كامل الكمية وتنبيه مسؤول الـ Impression.',
  ),
  scriptAudio: bi(
    'Bonjour ! Sur votre poste Responsable Machine DTF, vous recevez directement chaque nouvelle commande DTF avec son fichier logo (.AI, .PDF, .PSD, .PNG…), les photos des articles et la palette client — sans attendre d’ordre du Responsable Impression. Vous sortez immédiatement le film test logo + photo pour validation ; dès que Responsable Impression valide et lance le tirage, vous sortez tous les logos finaux pour les Presses.',
    'عسلامة! في بوست Responsable Machine DTF، توصلك مباشرة كل طلبية DTF جديدة بملف اللوغو (.AI, .PDF, .PSD, .PNG…)، تصاور الموديلات وألوان الحريف — من غير ما تستنّى أمر من مسؤول الـ Impression. تخرّج مباشرة فيلم test logo مع تصويرة للمصادقة؛ وأول ما يصادق مسؤول الـ Impression ويطلق الطباعة، تخرّج اللوغوات الكل للـ Presses.',
  ),
  flux: {
    amont: bi('Commerciaux & Graphistes (réception directe du logo + photos articles & palette) · puis Responsable Impression (validation & lancement tirage)', 'التجاريين والغرافيست (استلام مباشر للوغو وتصاور الموديلات والألوان) · ثم مسؤول الـ Impression (المصادقة وإطلاق الطباعة)'),
    aval: bi('Responsable Impression (reçoit votre photo test pour valider & lancer) → Presses 1/2/3 (débloquées après sortie logos)', 'مسؤول الـ Impression (يستلم تصويرة التيست للمصادقة والإطلاق) ← Presses 1/2/3 (بعد خروج اللوغوات)'),
    regleOr: bi(
      'Sortir le test logo dès réception du fichier logo, mais ne jamais lancer le tirage complet avant la validation & lancement par Responsable Impression.',
      'خرّج الـ test logo أول ما يوصلك ملف اللوغو، أما ما تطبعش كامل الكمية قبل ما يصادق ويطلق مسؤول الـ Impression.',
    ),
  },
  checklist: {
    matin: [
      { id: 'dtf-m1', label: bi('Ouvrir l’onglet « À traiter » : traiter P1 · Production avant P2 · Stock.', 'افتح تبويب « À traiter »: ابدا بـ P1 · Production قبل P2 · Stock.') },
      { id: 'dtf-m2', label: bi('Vérifier en priorité les tests refusés (bandeau rouge avec motif).', 'تثبّت اللول من التيستات المرفوضة (الشريط الأحمر بالسبب).') },
    ],
    journee: [
      { id: 'dtf-j1', label: bi('Télécharger le logo HD, vérifier la palette client, sortir le test et ajouter une photo nette.', 'حمّل اللوغو، تثبّت من ألوان الحريف، خرّج التيست وزيد تصويرة واضحة.') },
      { id: 'dtf-j2', label: bi('Dès réception du détail de tirage (10/15/25 cm), imprimer la quantité exacte et noter les logos sortis.', 'أول ما توصلك تفاصيل الطباعة (10/15/25 صم)، اطبع الكمية الصحيحة وسجّل خروج اللوغوات.') },
    ],
    soir: [
      { id: 'dtf-s1', label: bi('Vérifier qu’aucun tirage validé n’est resté sans confirmation « Logos sortis ».', 'تأكّد اللي ما فما حتى طباعة مصادق عليها بقات من غير تأكيد خروج اللوغوات.') },
    ],
  },
  boutons: [
    {
      bouton: '🧪 Noter sortie "Test logo" + alerter Resp. Impression',
      quand: bi('Dès que le film test est sorti et photographié.', 'أول ما يخرج فيلم التيست وتصوّرو.'),
      effet: bi('Envoie la photo dans l’étape 2 de Responsable Impression avec alerte immédiate.', 'يبعث التصويرة مباشرة للمرحلة 2 عند مسؤول الـ Impression مع تنبيه.'),
      attention: bi('La photo du test est obligatoire.', 'تصويرة التيست إجبارية.'),
    },
    {
      bouton: '✔ Noter les logos sortis & alerter Resp. Impression',
      quand: bi('Après validation du test et réception du détail du tirage.', 'بعد المصادقة على التيست ووصول تفاصيل الطباعة.'),
      effet: bi('Valide l’étape 3, alerte Responsable Impression et débloque le bouton Démarrer des Presses.', 'يأكّد المرحلة 3، ينبّه مسؤول الـ Impression ويفتح زر البدء عند الـ Presses.'),
    },
  ],
  erreurs: [
    {
      erreur: bi('Lancer tout le tirage avant la validation du test logo.', 'طباعة الكمية الكل قبل المصادقة على الـ test logo.'),
      reflexe: bi('Attendre toujours le passage en « Détail du tirage reçu ».', 'استنّى ديما حتى توصلك « Détail du tirage reçu ».'),
    },
    {
      erreur: bi('Envoyer une photo floue ou sans vérifier la palette client.', 'بعثان تصويرة موش واضحة ولا من غير التثبّت من ألوان الحريف.'),
      reflexe: bi('Consulter le bandeau rose « 🎨 Palette client » sur la carte avant d’imprimer.', 'شوف ديما الشريط الوردي « 🎨 Palette client » قبل الطباعة.'),
    },
  ],
  tutorielEtapes: [
    {
      titre: bi('1. Consulter le logo & la palette client', '1. شوف اللوغو وألوان الحريف'),
      action: bi('Téléchargez le fichier logo joint et vérifiez les couleurs demandées dans la palette.', 'حمّل ملف اللوغو وتثبّت من الألوان في الـ Palette.'),
      resultat: bi('Couleurs et dimensions exactes dès le premier test.', 'الألوان والمقاسات صحيحة من أول تيست.'),
    },
    {
      titre: bi('2. Sortir le test + photo', '2. خرّج التيست + تصويرة'),
      action: bi('Ajoutez la photo du film test et cliquez « Noter sortie Test logo ».', 'زيد تصويرة التيست وانزل على زر إرسال التيست.'),
      resultat: bi('Responsable Impression est alerté et peut valider ou refuser.', 'مسؤول الـ Impression يتنبّه ويصادق ولا يرفض.'),
    },
    {
      titre: bi('3. Si refus, lire le motif et refaire le test', '3. إذا ترفض، اقرى السبب وعاود التيست'),
      action: bi('Lisez le bandeau rouge (motif du refus), corrigez et renvoyez une nouvelle photo.', 'اقرى السبب في الشريط الأحمر، صلّح وابعث تصويرة جديدة.'),
      resultat: bi('Historique des tentatives conservé automatiquement.', 'كل محاولة تتحفظ أوتوماتيكيا.'),
    },
    {
      titre: bi('4. Sortir le tirage final', '4. خرّج الطباعة النهائية'),
      action: bi('Après réception du détail du tirage, saisissez le nombre de logos sortis et confirmez.', 'بعد ما توصلك تفاصيل الطباعة، اكتب عدد اللوغوات اللي خرجو وأكّد.'),
      resultat: bi('Les Presses sont débloquées et alertées immédiatement.', 'الـ Presses يتفتحو ويتنبّهو فورا.'),
    },
  ],
  procedures: [
    bi('Toujours traiter P1 · Production avant P2 · Stock, et les urgentes en premier.', 'ديما P1 · Production قبل P2 · Stock، والمستعجل اللول.'),
    bi('Une photo nette du test logo est obligatoire à chaque soumission.', 'تصويرة واضحة للـ test logo إجبارية في كل مرة.'),
    bi('La sortie des logos débloque les Presses 1/2/3 : confirmez dès que le film est prêt.', 'خروج اللوغوات يفتح الـ Presses 1/2/3 : أكّد فورا أول ما يحضر الفيلم.'),
  ],
  quiz: [
    {
      id: 'q-dtf1',
      question: bi('Que faut-il joindre obligatoirement lors de la sortie du film « test logo » ?', 'شنوة لازم تزيد إجباريا وقت تخرّج الـ « test logo »؟'),
      options: [
        bi('Rien, juste cliquer.', 'شيء، ننزل برك.'),
        bi('Une photo du test logo.', 'تصويرة متاع الـ test logo.'),
        bi('Un devis PDF.', 'Devis PDF.'),
      ],
      correctIndex: 1,
      explication: bi('Responsable Impression a besoin de la photo pour valider ou refuser le test.', 'مسؤول الـ Impression يستحق التصويرة باش يصادق ولا يرفض.'),
    },
    {
      id: 'q-dtf2',
      question: bi('En cas de refus du test par Responsable Impression, que se passe-t-il ?', 'إذا ترفض الـ test من مسؤول الـ Impression، شنوة يصير؟'),
      options: [
        bi('La commande revient dans « À traiter » avec le motif du refus pour faire un nouveau test.', 'الطلبية ترجع في « À traiter » مع سبب الرفض باش نعاود تيست جديد.'),
        bi('On lance quand même le tirage complet.', 'نطبع الكمية الكل.'),
        bi('La tâche est supprimée.', 'المهمة تتفسخ.'),
      ],
      correctIndex: 0,
      explication: bi('Le motif s’affiche en rouge et vous renvoyez un nouveau test avec photo.', 'السبب يبان بالأحمر وتبعث تيست جديد بتصويرة.'),
    },
    {
      id: 'q-dtf3',
      question: bi('Quand pouvez-vous lancer le tirage complet des logos ?', 'وقتاش تنجم تطبع كامل كمية اللوغوات؟'),
      options: [
        bi('Avant la validation.', 'قبل المصادقة.'),
        bi('Après validation du test ET réception du détail du tirage envoyé par Responsable Impression.', 'بعد المصادقة على التيست ووصول تفاصيل الطباعة من مسؤول الـ Impression.'),
        bi('Quand la presse appelle.', 'وقت الـ Presse تكلّم.'),
      ],
      correctIndex: 1,
      explication: bi('Cela évite tout gaspillage de film DTF.', 'هكّا نتفاداو ضياع فيلم الـ DTF.'),
    },
    {
      id: 'q-dtf4',
      question: bi('Que débloque votre clic sur « ✔ Noter les logos sortis » ?', 'شنوة يفتح زر « ✔ Noter les logos sortis »؟'),
      options: [
        bi('Il alerte Responsable Impression et débloque le démarrage sur les Presses 1/2/3.', 'ينبّه مسؤول الـ Impression ويفتح زر البدء عند الـ Presses 1/2/3.'),
        bi('Il supprime la palette client.', 'يفسخ ألوان الحريف.'),
        bi('Il clôture la facture.', 'يسكّر الفاتورة.'),
      ],
      correctIndex: 0,
      explication: bi('Les presses restent bloquées tant que les logos ne sont pas confirmés sortis.', 'الـ Presses يبقاو مقفولين حتى تأكيد خروج اللوغوات.'),
    },
    {
      id: 'q-dtf5',
      question: bi('Où vérifier les références couleurs exactes d’un client ?', 'وين تتثبّت من الألوان الصحيحة متاع الحريف؟'),
      options: [
        bi('Dans le bloc « 🎨 Palette client » affiché directement sur la fiche commande.', 'في بلوك « 🎨 Palette client » اللي يبان مباشرة في البطاقة.'),
        bi('Il n’y a pas de palette.', 'ما فماش palette.'),
        bi('Dans le menu Finance.', 'في قسم المالية.'),
      ],
      correctIndex: 0,
      explication: bi('La palette client est visible sur chaque commande côté Impression, Machine DTF et Presses.', 'ألوان الحريف تبان على كل طلبية عند الـ Impression وماكينة الـ DTF والـ Presses.'),
    },
  ],
};

function makePresseGuide(role: AppRole): RoleFormationGuide {
  return {
    role,
    categorie: 'Personnalisation (DTF & Broderie)',
    mainPath: '/etape/agent-impression',
    tagline: bi(
      'Réceptionner les pièces (signaler tout écart), presser dès que les logos DTF sont sortis, gérer les pauses et terminer proprement.',
      'استلام القطع (والتبليغ على أي فارق)، الكيّ أول ما تخرج اللوغوات من الـ DTF، تسجيل الـ Pause وإنهاء المهمة بالصحيح.',
    ),
    scriptAudio: bi(
      'Bonjour ! Sur votre poste Presse, comptez toujours les pièces reçues avant de démarrer. Si le nombre reçu est différent du prévu, signalez l’écart immédiatement. Dès que le logo est validé et sorti par la Machine DTF, le bouton Démarrer se débloque : lancez, mettez en pause avec motif si besoin, puis terminez.',
      'عسلامة! في بوست الـ Presse، ديما عدّ القطع اللي وصلوك قبل ما تبدا. إذا العدد ناقص ولا زايد، بلّغ على الفارق فورا. أول ما يخرج اللوغو من ماكينة الـ DTF، زر البدء يتفتح: ابدا الخدمة، اعمل Pause بالسبب إذا وقفت، ومن بعد كمّل المهمة.',
    ),
    flux: {
      amont: bi('Responsable Impression (affectation + pièces Stock) / Étiquetage (semi-fini) + Machine DTF (logos sortis)', 'مسؤول الـ Impression (قطع ستوك) / Étiquetage (semi-fini) + ماكينة الـ DTF (خروج اللوغوات)'),
      aval: bi('Étiquetage (si semi-fini) ou Responsable Stock (si produit fini) + Ordo', 'Étiquetage (إذا semi-fini) ولا مسؤول الستوك (إذا produit fini) + الأوردو'),
      regleOr: bi(
        'Toujours compter les pièces reçues (Prévu / Reçu / Écart) et ne démarrer qu’après sortie des logos DTF.',
        'ديما عدّ القطع المستلمة (المتوقّع / المستلم / الفارق) وما تبداش كان بعد خروج اللوغوات.',
      ),
    },
    checklist: {
      matin: [
        { id: 'pr-m1', label: bi('Ouvrir ma file Presse : vérifier les tâches P1 · Production et les urgentes en haut.', 'افتح قائمة الـ Presse متاعك: تثبّت من P1 · Production والمستعجل الفوق.') },
        { id: 'pr-m2', label: bi('Vérifier les Alertes de changement (bandeau orange) avant de presser.', 'تثبّت من الـ Alertes de changement (الشريط البرتقالي) قبل ما تكوي.') },
      ],
      journee: [
        { id: 'pr-j1', label: bi('Déclarer chaque réception de pièces (complète ou partielle) et signaler tout écart à l’expéditeur.', 'سجّل كل استلام قطع (كامل ولا ناقص) وبلّغ على أي فارق للمرسل.') },
        { id: 'pr-j2', label: bi('Vérifier la Palette client et les emplacements/tailles logo avant de cliquer ▶ Démarrer.', 'تثبّت من ألوان الحريف وبلايص اللوغو قبل ما تنزل ▶ Démarrer.') },
        { id: 'pr-j3', label: bi('En cas d’arrêt, utiliser ⏸ Pause avec motif obligatoire, puis ▶ Reprendre.', 'إذا وقفت، استعمل ⏸ Pause بالسبب الإجباري، ومن بعد ▶ Reprendre.') },
      ],
      soir: [
        { id: 'pr-s1', label: bi('Cliquer ✔ Terminer (ou fin partielle) sur les lots finis pour alerter le poste suivant.', 'انزل ✔ Terminer (ولا fin partielle) على اللي كمل باش يتنبّه البوست اللي بعدك.') },
      ],
    },
    boutons: [
      {
        bouton: '✔ Tout reçu / 📥 Réception partielle & Écart',
        quand: bi('À la réception des pièces de Responsable Impression ou d’Étiquetage.', 'وقت يوصلك القطع من مسؤول الـ Impression ولا من الـ Étiquetage.'),
        effet: bi('Met à jour Prévu / Reçu / Écart et alerte l’expéditeur si écart signalé.', 'يحدّث المتوقّع والمستلم والفارق وينبّه المرسل إذا فما نقص.'),
      },
      {
        bouton: '▶ Démarrer',
        quand: bi('Dès que les pièces sont reçues ET les logos DTF validés & sortis.', 'أول ما تستلم القطع وتخرج اللوغوات من ماكينة الـ DTF.'),
        effet: bi('Démarre le chrono et passe la tâche en « En cours ».', 'يبدا الوقت ويعدّي المهمة « En cours ».'),
        attention: bi('Reste verrouillé 🔒 tant que les logos ne sont pas validés et sortis par Machine DTF.', 'يبقى مقفول 🔒 حتى المصادقة وخروج اللوغوات من ماكينة الـ DTF.'),
      },
      {
        bouton: '⏸ Pause / ▶ Reprendre',
        quand: bi('En cas de coupure, manque de film, changement de priorité…', 'إذا وقفت لسبب تقني ولا نقص فيلم ولا تغيير أولوية…'),
        effet: bi('Trace la pause avec motif obligatoire dans l’historique.', 'يسجّل التوقّف بالسبب في الـ historique.'),
      },
      {
        bouton: '✔ Terminer',
        quand: bi('Quand toutes les pièces reçues sont pressées.', 'كي تكمل كيّ كامل القطع المستلمة.'),
        effet: bi('Alerte automatiquement Ordo + Étiquetage (semi-fini) ou Stock (produit fini).', 'ينبّه أوتوماتيكيا الأوردو والـ Étiquetage ولا الستوك.'),
      },
    ],
    erreurs: [
      {
        erreur: bi('Cliquer « Tout reçu » sans compter les pièces.', 'النزول على « Tout reçu » من غير عدّ القطع.'),
        reflexe: bi('Compter réellement et utiliser « Réception partielle / Écart » dès qu’il manque ne serait-ce qu’une pièce.', 'عدّ بالصحيح واستعمل « Réception partielle / Écart » حتى لو ناقصة قطعة واحدة.'),
      },
      {
        erreur: bi('Laisser une tâche en cours bloquée sans déclarer de Pause.', 'تخلي المهمة En cours واقفة من غير Pause.'),
        reflexe: bi('Toujours mettre en ⏸ Pause avec le motif exact.', 'ديما اعمل ⏸ Pause مع ذكر السبب بالضبط.'),
      },
    ],
    tutorielEtapes: [
      {
        titre: bi('1. Ouvrir la tâche & vérifier les alertes', '1. افتح المهمة وتثبّت من التنبيهات'),
        action: bi('Cliquez « ▸ Ouvrir » sur la tâche P1 en haut de liste et lisez la palette client + logos.', 'انزل « ▸ Ouvrir » على أول مهمة P1 وشوف ألوان الحريف واللوغو.'),
        resultat: bi('Vous connaissez exactement l’emplacement et les tailles à presser.', 'تعرف بالضبط البلاصة والمقاس قبل ما تبدا.'),
      },
      {
        titre: bi('2. Compter et déclarer les pièces reçues', '2. عدّ وسجّل القطع المستلمة'),
        action: bi('Cliquez « ✔ Tout reçu » ou « 📥 Réception partielle / Écart » si différent du prévu.', 'انزل « ✔ Tout reçu » ولا « 📥 Réception partielle / Écart » إذا فما فارق.'),
        resultat: bi('Prévu / Reçu / Écart est affiché clairement et l’expéditeur est alerté en cas d’écart.', 'المتوقّع والمستلم والفارق يبانو واضحين والمرسل يتنبّه إذا فما نقص.'),
      },
      {
        titre: bi('3. Démarrer après sortie des logos', '3. ابدا بعد خروج اللوغوات'),
        action: bi('Une fois débloqué, cliquez « ▶ Démarrer » (et « ⏸ Pause » si arrêt).', 'أول ما يتفتح الزر، انزل « ▶ Démarrer » (و « ⏸ Pause » إذا وقفت).'),
        resultat: bi('Suivi temps réel visible par Responsable Impression et Ordo.', 'المتابعة المباشرة تبان عند مسؤول الـ Impression والأوردو.'),
      },
      {
        titre: bi('4. Terminer & alerter le poste suivant', '4. كمّل ونبّه البوست اللي بعدك'),
        action: bi('Cliquez « ✔ Terminer » une fois le lot fini.', 'انزل « ✔ Terminer » كي تكمل.'),
        resultat: bi('Le semi-fini retourne à Étiquetage ou le produit fini retourne au Stock.', 'الـ semi-fini يرجع للـ Étiquetage والـ produit fini يرجع للستوك.'),
      },
    ],
    procedures: [
      bi('Le démarrage est impossible sans : (1) réception de pièces déclarée, (2) logo validé et sorti par Machine DTF.', 'ما تنجمش تبدا من غير: (1) تسجيل استلام القطع، (2) المصادقة وخروج اللوغو من ماكينة الـ DTF.'),
      bi('En circuit Stock, tout écart alerte Responsable Impression et Ordo.', 'في مسار الستوك، أي فارق ينبّه مسؤول الـ Impression والأوردو.'),
      bi('Ne jamais cliquer deux fois rapidement : attendez la confirmation verte ✔.', 'ما تنزلش مرتين وراء بعضهم بسرعة: استنّى التأكيد الأخضر ✔.'),
    ],
    quiz: [
      {
        id: 'q-pr1',
        question: bi('Pourquoi le bouton « ▶ Démarrer » est-il parfois verrouillé 🔒 ?', 'علاش زر « ▶ Démarrer » يكون أحيانا مقفول 🔒؟'),
        options: [
          bi('Parce que les logos DTF ne sont pas encore validés et sortis par Machine DTF.', 'خاطر اللوغوات مازالو ما تصادقش عليهم وما خرجوش من ماكينة الـ DTF.'),
          bi('Parce qu’il faut rafraîchir 10 fois.', 'لازم نعمل refresh 10 مرات.'),
          bi('Parce que c’est la fin de journée.', 'خاطر وقت المرواح.'),
        ],
        correctIndex: 0,
        explication: bi('La presse ne démarre qu’après validation logo et confirmation de sortie des logos.', 'الـ Presse تبدا كان بعد المصادقة وخروج اللوغوات.'),
      },
      {
        id: 'q-pr2',
        question: bi('Responsable Impression vous envoie 8 pièces, vous n’en recevez que 7. Que faites-vous ?', 'مسؤول الـ Impression بعث 8 قطع، وصلوك 7 برك. شنوة تعمل؟'),
        options: [
          bi('J’enregistre 7 reçues et je signale l’écart (-1) à Responsable Impression.', 'نسجّل 7 مستلمة ونبلّغ الفارق (-1) لمسؤول الـ Impression.'),
          bi('Je clique « Tout reçu (8) ».', 'ننزل « Tout reçu (8) ».'),
          bi('Je ne note rien.', 'ما نسجّل شيء.'),
        ],
        correctIndex: 0,
        explication: bi('Signaler l’écart protège votre poste et alerte immédiatement l’expéditeur.', 'التبليغ على الفارق يحمي خدمتك وينبّه المرسل فورا.'),
      },
      {
        id: 'q-pr3',
        question: bi('Vous devez interrompre le pressage pendant 20 minutes. Quelle action faire ?', 'لازم توقف الخدمة 20 دقيقة. شنوة تعمل؟'),
        options: [
          bi('Ne rien faire.', 'ما نعمل شيء.'),
          bi('Cliquer « ⏸ Pause », saisir le motif obligatoire, puis « ▶ Reprendre » au retour.', 'ننزل « ⏸ Pause »، نكتب السبب الإجباري، ومن بعد « ▶ Reprendre » كي نرجع.'),
          bi('Cliquer « Terminer ».', 'ننزل « Terminer ».'),
        ],
        correctIndex: 1,
        explication: bi('La pause avec motif explique l’arrêt dans le suivi temps réel.', 'الـ Pause بالسبب تفسّر التوقّف في المتابعة المباشرة.'),
      },
      {
        id: 'q-pr4',
        question: bi('Quelle priorité devez-vous traiter en premier ?', 'أنى أولوية تخدمها اللولة؟'),
        options: [
          bi('P1 · Production avant P2 · Stock (et urgentes en tête).', 'P1 · Production قبل P2 · Stock (والمستعجل اللول).'),
          bi('P2 · Stock d’abord.', 'P2 · Stock اللول.'),
          bi('Par ordre alphabétique.', 'حسب الحروف.'),
        ],
        correctIndex: 0,
        explication: bi('Les commandes personnalisées de production (P1) sont toujours prioritaires sur le Stock (P2).', 'طلبيات الإنتاج (P1) ديما قبل الستوك (P2).'),
      },
      {
        id: 'q-pr5',
        question: bi('Où vérifier les couleurs exactes du logo d’un client ?', 'وين تتثبّت من ألوان لوغو الحريف؟'),
        options: [
          bi('Dans « 🎨 Palette client » sur la carte de la tâche.', 'في « 🎨 Palette client » على بطاقة المهمة.'),
          bi('En demandant au magasin tissu.', 'نسأل مغازة القماش.'),
          bi('C’est au choix de la presse.', 'على ذوق الـ Presse.'),
        ],
        correctIndex: 0,
        explication: bi('La palette client est affichée directement dans chaque carte Presse.', 'ألوان الحريف تظهر مباشرة في كل بطاقة Presse.'),
      },
    ],
  };
}

const STOCK_GUIDE: RoleFormationGuide = {
  role: 'responsable_stock',
  categorie: 'Chaînes, Contrôle & Stock',
  mainPath: '/reservations',
  tagline: bi(
    'Gérer l’inventaire, réserver les articles standards, envoyer les ordres Stock → DTF/Broderie avec quantités exactes et expédier.',
    'إدارة المخزون، حجز القطع Standard، إرسال طلبيات الستوك للـ DTF والطرز بالكميات الصحيحة وتجهيز التسليم.',
  ),
  scriptAudio: bi(
    'Bonjour ! En tant que Responsable Stock, vous contrôlez le stock disponible, signalez les ruptures, et envoyez les pièces produits finis vers Responsable Impression (DTF) ou Broderie en indiquant commande, article, couleur, taille et quantité exacte. En cas d’écart signalé par Impression, vous recevez une alerte directe.',
    'عسلامة! كـ Responsable Stock، إنت تراقب الستوك الموجود، تبلّغ على الـ ruptures، وتبعث قطع الـ produit fini لمسؤول الـ Impression ولا الطرز بالطلبية، الموديل، اللون، المقاس والكمية الصحيحة. وإذا فما أي فارق، يوصلك تنبيه فوري.',
  ),
  flux: {
    amont: bi('Commandes Standard (Commerciaux) + Réceptions de production / Contrôle', 'طلبيات Standard + استلامات الإنتاج والمراقبة'),
    aval: bi('Responsable Impression (DTF) / Broderie (P2 · Stock) → Livraison (À expédier)', 'مسؤول الـ Impression / الطرز (P2 · ستوك) ← التسليم (À expédier)'),
    regleOr: bi(
      'Toujours vérifier le stock réel avant de réserver et compter les pièces envoyées au DTF/Broderie.',
      'ديما تثبّت من الستوك الحقيقي قبل الحجز وعدّ القطع اللي تبعثها للـ DTF ولا للطرز.',
    ),
  },
  checklist: {
    matin: [
      { id: 'st-m1', label: bi('Vérifier l’inventaire journalier et les nouvelles lignes « À réserver ».', 'تثبّت من الجرد اليومي والطلبيات الجديدة « À réserver ».') },
      { id: 'st-m2', label: bi('Vérifier mes alertes (écarts de réception signalés par Impression ou Broderie).', 'تثبّت من التنبيهات (خاصة فوارق الاستلام من الـ Impression ولا الطرز).') },
    ],
    journee: [
      { id: 'st-j1', label: bi('Réserver les pièces disponibles ou déclarer les ruptures vers Ordo.', 'احجز القطع الموجودة ولا بلّغ الـ ruptures للأوردو.') },
      { id: 'st-j2', label: bi('Envoyer les pièces réservées vers DTF ou Broderie avec commande, article, couleur, taille et quantité.', 'ابعث القطع المحجوزة للـ DTF ولا للطرز بالطلبية، الموديل، اللون، المقاس والكمية.') },
    ],
    soir: [
      { id: 'st-s1', label: bi('Mettre à jour la page « À expédier » pour les commandes prêtes à livrer.', 'حدّث صفحة « À expédier » للطلبيات الحاضرة للتسليم.') },
    ],
  },
  boutons: [
    {
      bouton: 'Réserv. (/reservations) → Envoyer DTF / Broderie',
      quand: bi('Quand des articles en stock doivent être personnalisés.', 'وقت قطع من الستوك لازمهم DTF ولا طرز.'),
      effet: bi('Crée l’ordre P2 · Stock chez Responsable Impression (avec urgence & date livraison) et l’alerte.', 'يصنع مهمة P2 · ستوك عند مسؤول الـ Impression (بالاستعجال وتاريخ التسليم) وينبّهو.'),
    },
    {
      bouton: 'Inventaire (/inventaire-journalier)',
      quand: bi('Chaque matin / à chaque entrée ou sortie stock.', 'كل صباح وعند كل دخول ولا خروج ستوك.'),
      effet: bi('Garde le stock produits finis fiable pour toute l’équipe.', 'يخلّي ستوك الـ produit fini صحيح للجميع.'),
    },
    {
      bouton: 'Livraison (/a-expedier)',
      quand: bi('Quand les pièces personnalisées ou standards sont prêtes pour le client.', 'وقت القطع حاضرة للتسليم للحريف.'),
      effet: bi('Valide l’expédition et clôture le suivi client.', 'يأكّد التسليم ويسكّر متابعة الحريف.'),
    },
  ],
  erreurs: [
    {
      erreur: bi('Envoyer au DTF sans compter physiquement le lot.', 'بعثان قطع للـ DTF من غير عدّ.'),
      reflexe: bi('Compter avant l’envoi : Responsable Impression recomptera et signalera tout écart.', 'عدّ قبل البعثان خاطر مسؤول الـ Impression يعاود يعدّ ويبلّغ على أي فارق.'),
    },
    {
      erreur: bi('Ne pas déclarer une rupture immédiatement.', 'عدم التبليغ على rupture فورا.'),
      reflexe: bi('Déclarer la rupture dès constatation pour que l’Ordo lance le réassort.', 'بلّغ الـ rupture فورا باش الأوردو يطلق الإنتاج ولا الشراء.'),
    },
  ],
  tutorielEtapes: [
    {
      titre: bi('1. Réserver les pièces en stock', '1. احجز القطع من الستوك'),
      action: bi('Dans /reservations, vérifiez la disponibilité et réservez la ligne.', 'في /reservations، تثبّت من المتوفر واحجز السطر.'),
      resultat: bi('Stock réservé et visible dans Suivi Commandes.', 'الستوك محجوز ويبان في متابعة الطلبيات.'),
    },
    {
      titre: bi('2. Envoyer vers DTF ou Broderie', '2. ابعث للـ DTF ولا للطرز'),
      action: bi('Cliquez sur l’envoi vers DTF (Responsable Impression) ou Broderie.', 'انزل على إرسال للـ DTF ولا للطرز.'),
      resultat: bi('Responsable Impression reçoit l’ordre avec commande, article, couleur, taille, quantité et délai.', 'مسؤول الـ Impression يوصله الطلب كامل مع الأجل والتنبيه.'),
    },
    {
      titre: bi('3. Réceptionner le retour & Expédier', '3. استلم الرجوع وسلّم'),
      action: bi('Une fois la presse terminée, réceptionnez les pièces finies puis validez dans « À expédier ».', 'كي تكمل الـ Presse، استلم القطع وأكّد في « À expédier ».'),
      resultat: bi('Commande marquée livrée.', 'الطلبية تتسجّل مسلّمة.'),
    },
  ],
  procedures: [
    bi('Les ordres envoyés du Stock passent en Priorité 2 (P2 · Stock) chez DTF et Broderie, triés par urgence puis livraison.', 'طلبيات الستوك تتعدّى P2 · ستوك عند الـ DTF والطرز، مرتّبة بالاستعجال ثم تاريخ التسليم.'),
    bi('En cas d’alerte d’écart de Responsable Impression, régulariser immédiatement les pièces manquantes.', 'إذا وصلك تنبيه فارق من مسؤول الـ Impression، كمّل القطع الناقصة فورا.'),
  ],
  quiz: [
    {
      id: 'q-st1',
      question: bi('À qui envoyez-vous les produits finis qui nécessitent un marquage DTF ?', 'لشكون تبعث قطع الـ produit fini اللي يستحقو DTF؟'),
      options: [
        bi('Directement à la coupe.', 'طول للقصّ.'),
        bi('À Responsable Impression (qui réceptionne puis répartit aux Presses 1/2/3).', 'لمسؤول الـ Impression (هو يستلم ومن بعد يوزّع على Presses 1/2/3).'),
        bi('Au magasin tissu.', 'لمغازة القماش.'),
      ],
      correctIndex: 1,
      explication: bi('Responsable Impression réceptionne les pièces du Stock et pilote Machine DTF + Presses.', 'مسؤول الـ Impression يستلم قطع الستوك وينسّق مع ماكينة الـ DTF والـ Presses.'),
    },
    {
      id: 'q-st2',
      question: bi('Quelles informations sont transmises avec votre ordre Stock → DTF ?', 'شنوة المعلومات اللي تمشي مع طلبية الستوك ← DTF؟'),
      options: [
        bi('Commande, article, couleur, taille, quantité, urgence et date de livraison.', 'الطلبية، الموديل، اللون، المقاس، الكمية، الاستعجال وتاريخ التسليم.'),
        bi('Uniquement le nom du client.', 'اسم الحريف برك.'),
        bi('Rien, tout est oral.', 'شيء، كل شيء بالكلام.'),
      ],
      correctIndex: 0,
      explication: bi('Toutes ces données sont reprises automatiquement sans ressaisie.', 'كل المعطيات تتعدّى أوتوماتيكيا.'),
    },
    {
      id: 'q-st3',
      question: bi('Que se passe-t-il si Responsable Impression constate 2 pièces manquantes ?', 'شنوة يصير إذا مسؤول الـ Impression لقى قطعتين ناقصين؟'),
      options: [
        bi('Il signale l’écart et vous recevez une notification immédiate avec Prévu / Reçu / Écart.', 'يبلّغ الفارق ويوصلك تنبيه فوري بالمتوقّع والمستلم والفارق.'),
        bi('Personne n’est prévenu.', 'حدّ ما يتنبّه.'),
        bi('La commande est annulée.', 'الطلبية تتلغى.'),
      ],
      correctIndex: 0,
      explication: bi('La traçabilité Prévu / Reçu / Écart évite les pertes en atelier.', 'متابعة المتوقّع والمستلم والفارق تمنع ضياع القطع.'),
    },
    {
      id: 'q-st4',
      question: bi('Quelle priorité ont les articles envoyés du Stock en DTF / Broderie ?', 'شنوة الأولوية متاع قطع الستوك في الـ DTF والطرز؟'),
      options: [
        bi('Priorité 2 (P2 · Stock), après les commandes Production (P1).', 'Priorité 2 (P2 · ستوك)، بعد طلبيات الإنتاج (P1).'),
        bi('Toujours Priorité 1.', 'ديما Priorité 1.'),
        bi('Aucune priorité.', 'ما عندهمش أولوية.'),
      ],
      correctIndex: 0,
      explication: bi('P1 = Production après Traceur, P2 = Stock ; urgentes d’abord dans chaque priorité.', 'P1 للإنتاج، P2 للستوك؛ والمستعجل قبل في كل فئة.'),
    },
    {
      id: 'q-st5',
      question: bi('Que faire si un article commandé n’est pas disponible en stock ?', 'شنوة تعمل إذا الموديل المطلوب موش موجود في الستوك؟'),
      options: [
        bi('Déclarer la rupture dans /reservations pour alerter l’Ordo.', 'نبلّغ الـ rupture في /reservations باش يتنبّه الأوردو.'),
        bi('Ignorer la ligne.', 'نتجاهل السطر.'),
        bi('Changer la couleur sans demander.', 'نبدّل اللون وحدي.'),
      ],
      correctIndex: 0,
      explication: bi('L’Ordo décide ensuite réassort production ou achat fournisseur.', 'الأوردو يقرّر وقتها إنتاج ولا شراء.'),
    },
  ],
};

// =====================================================================
// Générateur propre pour les autres postes de l'atelier & Direction
// =====================================================================

function makeAtelierRoleGuide(cfg: {
  role: AppRole;
  categorie: RoleFormationGuide['categorie'];
  mainPath: string;
  titrePosteFr: string;
  titrePosteTn: string;
  amont: BiText;
  aval: BiText;
  regleOr: BiText;
  actionsJour: { fr: string; tn: string }[];
  boutons: ButtonGuideItem[];
  erreurs: ErrorGuideItem[];
}): RoleFormationGuide {
  return {
    role: cfg.role,
    categorie: cfg.categorie,
    mainPath: cfg.mainPath,
    tagline: bi(
      `Maîtriser le poste ${cfg.titrePosteFr} : suivre les priorités, exécuter sans erreur et transmettre au poste suivant.`,
      `إتقان بوست ${cfg.titrePosteTn} : احترام الأولويات، الخدمة من غير أخطاء والتسليم للبوست اللي بعدك.`,
    ),
    scriptAudio: bi(
      `Bonjour ! Bienvenue sur votre espace formation ${cfg.titrePosteFr}. Chaque matin, consultez vos tâches en cours et les urgences en haut de liste. Vérifiez les quantités, tailles et remarques avant de démarrer, puis validez chaque étape pour alerter automatiquement le poste suivant.`,
      `عسلامة! مرحبا بيك في تكوين بوست ${cfg.titrePosteTn}. كل صباح تثبّت من المهام اللي عندك والطلبيات المستعجلة الفوق. تثبّت من الكميات والمقاسات والملاحظات قبل ما تبدا، وأكّد كل مرحلة باش يتنبّه البوست اللي بعدك أوتوماتيكيا.`,
    ),
    flux: { amont: cfg.amont, aval: cfg.aval, regleOr: cfg.regleOr },
    checklist: {
      matin: [
        { id: `${cfg.role}-m1`, label: bi('Ouvrir ma page poste et vérifier les commandes urgentes / en retard.', 'افتح صفحة البوست متاعك وتثبّت من المستعجل والمتأخر.') },
        { id: `${cfg.role}-m2`, label: bi('Consulter mes Alertes et les consignes sur les fiches.', 'تثبّت من التنبيهات والملاحظات في البطاقات.') },
      ],
      journee: cfg.actionsJour.map((a, i) => ({ id: `${cfg.role}-j${i + 1}`, label: bi(a.fr, a.tn) })),
      soir: [
        { id: `${cfg.role}-s1`, label: bi('Vérifier que toutes les tâches terminées sont bien validées dans l’application.', 'تأكّد اللي كل المهام اللي كملت مسجّلة « Terminé » في المنصّة.') },
      ],
    },
    boutons: cfg.boutons,
    erreurs: cfg.erreurs,
    tutorielEtapes: [
      {
        titre: bi('1. Lire la fiche & les priorités', '1. اقرى البطاقة والأولويات'),
        action: bi('Vérifiez la référence commande, le client, les quantités, tailles et remarques.', 'تثبّت من ريفيرونس الطلبية، الحريف، الكميات، المقاسات والملاحظات.'),
        resultat: bi('Aucune erreur de modèle, couleur ou taille.', 'ما فما حتى غلطة في الموديل ولا اللون ولا المقاس.'),
      },
      {
        titre: bi('2. Démarrer & tracer l’avancement', '2. ابدا وتابع التقدّم'),
        action: bi('Cliquez « ▶ Démarrer » au début réel du travail (et signalez tout blocage/pause avec motif).', 'انزل « ▶ Démarrer » كي تبدا بالحق، وبلّغ أي توقّف ولا مشكل بالسبب.'),
        resultat: bi('L’Ordo et le suivi commande voient l’avancement en direct.', 'الأوردو ومتابعة الطلبيات يشوفو التقدّم مباشر.'),
      },
      {
        titre: bi('3. Valider la fin pour le poste suivant', '3. أكّد النهاية للبوست اللي بعدك'),
        action: bi('Vérifiez les quantités faites puis cliquez « ✔ Terminer ».', 'تثبّت من الكميات المنجزة وانزل « ✔ Terminer ».'),
        resultat: bi('Le poste suivant est automatiquement notifié.', 'البوست اللي بعدك يتنبّه أوتوماتيكيا.'),
      },
    ],
    procedures: [
      cfg.regleOr,
      bi('Toujours traiter les tâches urgentes et les dates de livraison les plus proches en premier.', 'ديما ابدا بالمستعجل والأقرب تاريخ تسليم.'),
      bi('Ne jamais double-cliquer sur les boutons de validation : attendre le message vert ✔.', 'ما تنزلش مرتين بسرعة: استنّى التأكيد الأخضر ✔.'),
    ],
    quiz: [
      {
        id: `q-${cfg.role}-1`,
        question: bi('Que devez-vous vérifier en premier chaque matin sur votre compte ?', 'شنوة أول حاجة تتثبّت منها كل صباح في الكونت متاعك؟'),
        options: [
          bi('Les tâches urgentes, en cours, en retard et les alertes.', 'المهام المستعجلة، اللي En cours، المتأخرة والتنبيهات.'),
          bi('Rien, on commence au hasard.', 'شيء، نبدا بالصدفة.'),
          bi('Uniquement les tâches déjà terminées.', 'كان المهام اللي كملت.'),
        ],
        correctIndex: 0,
        explication: bi('Consulter les priorités dès le matin évite les retards de livraison.', 'التثبّت من الأولويات الصباح يمنع التأخير.'),
      },
      {
        id: `q-${cfg.role}-2`,
        question: bi('Si une anomalie ou un blocage survient sur une tâche, que faites-vous ?', 'إذا صار مشكل ولا توقّف في مهمة، شنوة تعمل؟'),
        options: [
          bi('Je laisse la tâche sans rien écrire.', 'نخلّي المهمة من غير ما نكتب شيء.'),
          bi('Je déclare le blocage / la pause / l’écart dans l’application avec un motif clair.', 'نسجّل التوقّف ولا الفارق في المنصّة مع سبب واضح.'),
          bi('Je clique Terminer quand même.', 'ننزل Terminer رغم المشكل.'),
        ],
        correctIndex: 1,
        explication: bi('Un motif clair alerte immédiatement l’Ordo ou l’expéditeur pour débloquer vite.', 'السبب الواضح ينبّه الأوردو ولا المرسل باش يتحلّ المشكل بسرعة.'),
      },
      {
        id: `q-${cfg.role}-3`,
        question: bi('Quand devez-vous cliquer sur « ✔ Terminer » ?', 'وقتاش تنزل على « ✔ Terminer »؟'),
        options: [
          bi('Avant de commencer.', 'قبل ما تبدا.'),
          bi('Uniquement quand le travail est réellement terminé et vérifié.', 'كان كي تكمل الخدمة بالحق وتتثبّت منها.'),
          bi('Une semaine plus tard.', 'بعد جمعة.'),
        ],
        correctIndex: 1,
        explication: bi('Terminer déclenche automatiquement l’étape suivante.', 'التأكيد يفتح المرحلة اللي بعدك أوتوماتيكيا.'),
      },
    ],
  };
}

const DIRECTION_ROLES_GUIDE = (role: 'admin' | 'responsable' | 'ordo'): RoleFormationGuide =>
  makeAtelierRoleGuide({
    role,
    categorie: 'Direction & Ordo',
    mainPath: role === 'admin' ? '/suivi-commandes' : '/plan-du-jour',
    titrePosteFr: role === 'admin' ? 'Administrateur' : role === 'responsable' ? 'Responsable' : 'Ordo',
    titrePosteTn: role === 'admin' ? 'الإدارة (Admin)' : role === 'responsable' ? 'المسؤول' : 'الأوردو (Ordo)',
    amont: bi('Commerciaux, Graphistes, Demandes de manques Stock et Alertes atelier', 'التجاريين، الغرافيست، نواقص الستوك وتنبيهات الورشة'),
    aval: bi('Tous les postes de production, personnalisation, chaînes, contrôle et finance', 'كل بوستات الإنتاج، التخصيص، الشان، المراقبة والمالية'),
    regleOr: bi(
      'Piloter par les priorités (urgences, retards, blocages) et suivre le Tableau de bord Formation de l’équipe.',
      'التسيير حسب الأولويات (المستعجل، التأخير، البلوكاج) ومتابعة لوحة تكوين الفريق.',
    ),
    actionsJour: [
      { fr: 'Confirmer les nouvelles commandes et dispatcher les tâches du jour.', tn: 'تأكيد الطلبيات الجديدة وتوزيع مهام اليوم.' },
      { fr: 'Traiter les écarts de réception, manques Stock et demandes d’achat.', tn: 'معالجة فوارق الاستلام، نواقص الستوك وطلبات الشراء.' },
      { fr: 'Suivre le Tableau de bord Formation pour accompagner les nouveaux employés.', tn: 'متابعة لوحة التكوين لمرافقة الموظفين الجدد.' },
    ],
    boutons: [
      { bouton: 'Ordres jour (/plan-du-jour)', quand: bi('Chaque matin et dès qu’une commande arrive.', 'كل صباح وعند كل طلبية جديدة.'), effet: bi('Dispatch vers Modéliste, Traceur, Coupe, Chaînes et suivi en direct.', 'توزيع المهام على كل البوستات ومتابعتها مباشر.') },
      { bouton: 'Suivi (/suivi-commandes)', quand: bi('Pour vérifier l’avancement global, modifier délais/surplus et voir l’historique.', 'لمتابعة التقدّم العام وتعديل الآجال والكميات.'), effet: bi('Vue 360° de chaque commande, devis, logos et alertes.', 'نظرة شاملة على كل طلبية، الـ Devis واللوغو.') },
      { bouton: '📊 Tableau de bord Formation', quand: bi('Chaque semaine ou à l’arrivée d’un nouvel employé.', 'كل أسبوع ولا وقت يجي موظف جديد.'), effet: bi('Affiche qui a fini sa formation, son score quiz et qui a besoin d’aide.', 'يورّيك شكون كمّل التكوين، نتيجتو وشكون يستحق مرافقة.') },
    ],
    erreurs: [
      { erreur: bi('Laisser des tâches non affectées ou des manques Stock sans décision.', 'ترك مهام غير موزّعة ولا نواقص ستوك من غير قرار.'), reflexe: bi('Traiter le panneau Manques Ordo et les tâches en attente chaque matin.', 'عالج النواقص والمهام المنتظرة كل صباح.') },
      { erreur: bi('Oublier d’ajouter les vidéos tutoriels pour les nouveaux postes.', 'نسيان إضافة الفيديوهات التفسيرية للبوستات الجديدة.'), reflexe: bi('Ajouter le lien vidéo directement depuis l’onglet Tutoriels du Centre de formation.', 'زيد رابط الفيديو مباشرة من تبويب Tutoriels في مركز التكوين.') },
    ],
  });

const ALL_GUIDES_LIST: RoleFormationGuide[] = [
  DIRECTION_ROLES_GUIDE('admin'),
  DIRECTION_ROLES_GUIDE('responsable'),
  DIRECTION_ROLES_GUIDE('ordo'),
  COMMERCIAL_GUIDE,
  GRAPHISTE_GUIDE,
  STOCK_GUIDE,
  IMPRESSION_GUIDE,
  MACHINE_DTF_GUIDE,
  makePresseGuide('presse_1'),
  makePresseGuide('presse_2'),
  makePresseGuide('presse_3'),
  makePresseGuide('agent_impression'),
  makeAtelierRoleGuide({
    role: 'responsable_picage',
    categorie: 'Personnalisation (DTF & Broderie)',
    mainPath: '/etape/picage',
    titrePosteFr: 'Responsable Picage',
    titrePosteTn: 'مسؤول البيكاج',
    amont: bi('P1 : Traceur terminé · P2 : Stock + Logos Graphistes/Commerciaux', 'P1: بعد الـ Traceur · P2: ستوك + لوغو الغرافيست'),
    aval: bi('Responsable Machine Broderie (fichier Wilcom .EMB/.DST/.PES)', 'مسؤول ماكينة الطرز (ملف Wilcom)'),
    regleOr: bi('Respecter P1 avant P2, valider Test logo → Validation → Fiche Wilcom avant de terminer.', 'احترم P1 قبل P2 وأكّد الـ Test logo والمصادقة وملف Wilcom قبل النهاية.'),
    actionsJour: [
      { fr: 'Télécharger les logos HD (emplacements + tailles 10/15/25 cm) et préparer le fichier Wilcom.', tn: 'حمّل ملفات اللوغو وحضّر ملف الـ Wilcom.' },
      { fr: 'Valider les 3 étapes Picage et joindre le fichier .EMB / .DST / .PES.', tn: 'أكّد الـ 3 مراحل وزيد ملف .EMB / .DST / .PES.' },
    ],
    boutons: [
      { bouton: 'Joindre fichier Wilcom', quand: bi('Dès que le programme broderie est prêt.', 'أول ما يحضر برنامج الطرز.'), effet: bi('Rend le fichier téléchargeable directement par la Machine Broderie.', 'يخلّي ماكينة الطرز تحمّلو مباشرة.') },
      { bouton: '✔ Terminer Picage', quand: bi('Une fois les 3 étapes validées.', 'بعد ما تتأكّد الـ 3 مراحل.'), effet: bi('Transmet automatiquement la tâche à Broderie.', 'يعدّي المهمة أوتوماتيكيا للطرز.') },
    ],
    erreurs: [
      { erreur: bi('Terminer sans joindre le fichier Wilcom.', 'إنهاء المهمة من غير ملف Wilcom.'), reflexe: bi('Toujours uploader le fichier .EMB/.DST/.PES avant de terminer.', 'ديما ارفع ملف Wilcom قبل ما تنهي.') },
    ],
  }),
  makeAtelierRoleGuide({
    role: 'responsable_broderie',
    categorie: 'Personnalisation (DTF & Broderie)',
    mainPath: '/etape/broderie',
    titrePosteFr: 'Responsable Machine Broderie',
    titrePosteTn: 'مسؤول ماكينة الطرز',
    amont: bi('P1 : Étiquetage (semi-fini après Tracé) · P2 : Stock (produit fini) + Picage (Wilcom)', 'P1: Étiquetage (إنتاج) · P2: ستوك + بيكاج (Wilcom)'),
    aval: bi('Étiquetage (semi-fini prêt à coudre) ou Stock (produit fini)', 'Étiquetage (حاضر للخياطة) ولا الستوك (produit fini)'),
    regleOr: bi('P1 Production avant P2 Stock ; toujours compter les pièces reçues et signaler tout écart.', 'P1 إنتاج قبل P2 ستوك؛ ديما عدّ القطع المستلمة وبلّغ أي فارق.'),
    actionsJour: [
      { fr: 'Vérifier P1/P2, compter les pièces reçues (Prévu / Reçu / Écart) et télécharger le fichier Wilcom.', tn: 'تثبّت من P1/P2، عدّ القطع المستلمة وحمّل ملف Wilcom.' },
      { fr: 'Suivre les 5 étapes Broderie (Réception → Wilcom → Broderie → Qualité → Terminé).', tn: 'تبع الـ 5 مراحل متاع الطرز حتى النهاية.' },
    ],
    boutons: [
      { bouton: '📥 Réception pièces / Écart', quand: bi('À l’arrivée des pièces d’Étiquetage ou Stock.', 'وقت يوصلو القطع من الـ Étiquetage ولا الستوك.'), effet: bi('Affiche Prévu / Reçu / Écart et alerte l’expéditeur si écart.', 'يعرض المتوقّع والمستلم والفارق وينبّه المرسل.') },
      { bouton: '✔ Terminer Broderie', quand: bi('Après contrôle qualité final.', 'بعد مراقبة الجودة.'), effet: bi('Alerte Étiquetage ou Stock + Ordo.', 'ينبّه الـ Étiquetage ولا الستوك والأوردو.') },
    ],
    erreurs: [
      { erreur: bi('Broder sans vérifier l’emplacement ou le fichier Wilcom le plus récent.', 'الطرز من غير التثبّت من البلاصة ولا آخر ملف Wilcom.'), reflexe: bi('Vérifier toujours les logos joints et l’historique Wilcom.', 'تثبّت ديما من اللوغو وآخر نسخة Wilcom.') },
    ],
  }),
  makeAtelierRoleGuide({
    role: 'modeliste',
    categorie: 'Coupe & Préparation',
    mainPath: '/etape/modeliste',
    titrePosteFr: 'Modéliste',
    titrePosteTn: 'الموديليست',
    amont: bi('Ordo / Commandes personnalisées', 'الأوردو / الطلبيات الخاصة'),
    aval: bi('Traceur', 'الـ Traceur'),
    regleOr: bi('Valider le patronage, la gradation et les consignes techniques avant transmission au Traceur.', 'أكّد الباترون والتدريج والملاحظات التقنية قبل التسليم للـ Traceur.'),
    actionsJour: [
      { fr: 'Préparer patronages/modifications et joindre les fichiers/notes techniques.', tn: 'تحضير الباترونات وإرفاق الملفات والملاحظات.' },
    ],
    boutons: [
      { bouton: '▶ Démarrer / ✔ Terminer', quand: bi('Au début et à la fin du patronage.', 'في بداية ونهاية الخدمة.'), effet: bi('Transmet automatiquement la suite au Traceur.', 'يعدّي المرحلة اللي بعدها للـ Traceur.') },
    ],
    erreurs: [
      { erreur: bi('Oublier une remarque de coupe spéciale.', 'نسيان ملاحظة قصّ خاص.'), reflexe: bi('Noter toute particularité dans les consignes de la fiche.', 'سجّل كل تفصيل خاص في البطاقة.') },
    ],
  }),
  makeAtelierRoleGuide({
    role: 'traceur',
    categorie: 'Coupe & Préparation',
    mainPath: '/etape/traceur',
    titrePosteFr: 'Traceur',
    titrePosteTn: 'الـ Traceur',
    amont: bi('Ordo / Modéliste', 'الأوردو / الموديليست'),
    aval: bi('Matelassage + déclenchement automatique DTF / Broderie (P1 · Production)', 'Matelassage + فتح أوتوماتيكي للـ DTF والطرز (P1)'),
    regleOr: bi('Cliquer « Tracé terminé » uniquement quand le tracé est complet : cela crée automatiquement les tâches P1 en DTF et Broderie !', 'انزل « Tracé terminé » كان كي يكمل بالحق خاطر يصنع أوتوماتيكيا مهام P1 في الـ DTF والطرز!'),
    actionsJour: [
      { fr: 'Renseigner métrage/laize/fichiers .plt et valider « Tracé terminé ».', tn: 'عمّر الميتراج والملفات وأكّد « Tracé terminé ».' },
    ],
    boutons: [
      { bouton: '✔ Tracé terminé', quand: bi('Dès que le tracé est prêt pour matelassage.', 'أول ما يكون الـ Tracé حاضر.'), effet: bi('Déclenche automatiquement Matelassage et les tâches P1 DTF/Broderie.', 'يفتح أوتوماتيكيا الـ Matelassage ومهام P1 في الـ DTF والطرز.') },
    ],
    erreurs: [
      { erreur: bi('Valider le tracé trop tôt avant vérification des tailles.', 'تأكيد الـ Tracé قبل التثبّت من المقاسات.'), reflexe: bi('Toujours contrôler la répartition tailles/quantités avant de valider.', 'ديما تثبّت من المقاسات والكميات قبل التأكيد.') },
    ],
  }),
  makeAtelierRoleGuide({
    role: 'matelassage',
    categorie: 'Coupe & Préparation',
    mainPath: '/etape/matelassage',
    titrePosteFr: 'Matelassage',
    titrePosteTn: 'الـ Matelassage',
    amont: bi('Traceur + Magasin (sortie tissu)', 'الـ Traceur + المغازة (خروج القماش)'),
    aval: bi('Coupe', 'القصّ (Coupe)'),
    regleOr: bi('Vérifier tissu, couleur, longueur de matelas et nombre de plis avant de transmettre à la Coupe.', 'تثبّت من القماش، اللون، طول الماتلا وعدد الـ plis قبل القصّ.'),
    actionsJour: [
      { fr: 'Contrôler le tissu reçu du magasin, enregistrer les plis et valider.', tn: 'تثبّت من القماش المستلم، سجّل الـ plis وأكّد.' },
    ],
    boutons: [
      { bouton: '▶ Démarrer / ✔ Terminer', quand: bi('Au début et à la fin du matelas.', 'في بداية ونهاية الماتلا.'), effet: bi('Passe automatiquement le lot en file Coupe.', 'يعدّي اللوت مباشرة لقائمة القصّ.') },
    ],
    erreurs: [
      { erreur: bi('Matelasser avec une mauvaise nuance de tissu.', 'خدمة بقماش لون غالط.'), reflexe: bi('Vérifier référence tissu et couleur sur la fiche Tracé.', 'تثبّت من ريفيرونس ولون القماش في بطاقة الـ Tracé.') },
    ],
  }),
  makeAtelierRoleGuide({
    role: 'coupe',
    categorie: 'Coupe & Préparation',
    mainPath: '/etape/coupe',
    titrePosteFr: 'Coupe',
    titrePosteTn: 'القصّ (Coupe)',
    amont: bi('Matelassage', 'الـ Matelassage'),
    aval: bi('Étiquetage (et indicateur « Coupe OK » en DTF)', 'الـ Étiquetage (وعلامة Coupe OK عند الـ DTF)'),
    regleOr: bi('Vérifier les quantités coupées par taille et valider dès la fin de coupe.', 'تثبّت من الكميات المقصوصة حسب المقاس وأكّد فورا.'),
    actionsJour: [
      { fr: 'Couper selon la file prioritaire et confirmer la fin de coupe.', tn: 'قصّ حسب الأولوية وأكّد نهاية القصّ.' },
    ],
    boutons: [
      { bouton: '✔ Coupe terminée', quand: bi('Quand toutes les pièces du matelas sont coupées.', 'كي تكمل قصّ كامل القطع.'), effet: bi('Transmet à Étiquetage et passe l’indicateur « ✂ Coupe OK » côté Impression.', 'يعدّي للـ Étiquetage ويورّي « ✂ Coupe OK » عند الـ Impression.') },
    ],
    erreurs: [
      { erreur: bi('Oublier de valider la fin de coupe dans l’app.', 'نسيان تأكيد نهاية القصّ في المنصّة.'), reflexe: bi('Cliquer ✔ Terminer immédiatement pour débloquer Étiquetage et DTF.', 'انزل ✔ Terminer فورا باش تتعدّى الخدمة.') },
    ],
  }),
  makeAtelierRoleGuide({
    role: 'etiquetage',
    categorie: 'Coupe & Préparation',
    mainPath: '/etape/etiquetage',
    titrePosteFr: 'Étiquetage',
    titrePosteTn: 'الـ Étiquetage',
    amont: bi('Coupe + Retours Broderie / DTF', 'القصّ + رجوع الطرز والـ DTF'),
    aval: bi('Broderie / DTF (semi-fini à personnaliser) → Chaînes 1 & 2 / Stock Semi-fini', 'الطرز / الـ DTF ← الشان 1 و 2 / ستوك Semi-fini'),
    regleOr: bi('Bien répartir les quantités Broderie / DTF / Les deux / Standard et vérifier les retours avant envoi en chaîne.', 'وزّع الكميات بالصحيح (طرز / DTF / الزوز / Standard) وتثبّت من الرجوع قبل الشان.'),
    actionsJour: [
      { fr: 'Étiqueter par taille, envoyer les lots personnalisés et alimenter les chaînes.', tn: 'ركّب التيكيت حسب المقاس، ابعث القطع للتخصيص وغذّي الشان.' },
    ],
    boutons: [
      { bouton: 'Répartition Perso & Envoi', quand: bi('Après étiquetage d’un lot avec DTF/Broderie.', 'بعد التيكيت للوت فيه طرز ولا DTF.'), effet: bi('Envoie les pièces vers Broderie / Impression avec quantités exactes.', 'يبعث القطع للطرز ولا الـ Impression بالكميات الصحيحة.') },
    ],
    erreurs: [
      { erreur: bi('Envoyer en chaîne avant le retour de personnalisation.', 'بعثان القطع للشان قبل ما يرجعو من الطرز ولا الـ DTF.'), reflexe: bi('Vérifier le badge « Prêt à coudre (brodé / imprimé) ».', 'تثبّت من علامة « Prêt à coudre » قبل الإرسال.') },
    ],
  }),
  makeAtelierRoleGuide({
    role: 'semi_fini',
    categorie: 'Coupe & Préparation',
    mainPath: '/etape/semi_fini',
    titrePosteFr: 'Stock Semi-fini',
    titrePosteTn: 'ستوك الـ Semi-fini',
    amont: bi('Coupe / Étiquetage / Surplus production', 'القصّ / Étiquetage / فائض الإنتاج'),
    aval: bi('Étiquetage / Chaînes', 'الـ Étiquetage / الشان'),
    regleOr: bi('Enregistrer chaque entrée, emplacement et sortie semi-fini pour garder un inventaire exact.', 'سجّل كل دخول، بلاصة وخروج باش الستوك يبقى صحيح.'),
    actionsJour: [
      { fr: 'Mettre à jour les entrées/sorties et emplacements du stock semi-fini.', tn: 'تحديث الدخول والخروج والبلايص في ستوك الـ semi-fini.' },
    ],
    boutons: [
      { bouton: '+ Ajouter / Sortie', quand: bi('À chaque mouvement de pièces semi-finies.', 'عند كل حركة قطع semi-fini.'), effet: bi('Met à jour le stock disponible et l’historique des mouvements.', 'يحدّث الستوك والتاريخ.') },
    ],
    erreurs: [
      { erreur: bi('Sortir un paquet sans le saisir.', 'تخريج باكوات من غير تسجيل.'), reflexe: bi('Toujours enregistrer la sortie avec la destination.', 'ديما سجّل الخروج مع الوجهة.') },
    ],
  }),
  makeAtelierRoleGuide({
    role: 'magasin',
    categorie: 'Coupe & Préparation',
    mainPath: '/inventaire-magasin',
    titrePosteFr: 'Magasin (Tissu & Matières Premières)',
    titrePosteTn: 'المغازة (قماش ومواد أولية)',
    amont: bi('Besoins calculés par Traceur / Ordo + Réceptions fournisseurs', 'احتياجات القماش من الـ Traceur والأوردو + استلام المزوّدين'),
    aval: bi('Matelassage (sorties tissu) + Inventaire journalier MP + Finance (achats)', 'الـ Matelassage (خروج القماش) + الجرد اليومي للمواد الأولية + طلبات الشراء'),
    regleOr: bi('Enregistrer les métrages exacts sortis/retournés et tenir à jour l’inventaire journalier des matières premières (Tissu, Mercerie, Emballage).', 'سجّل الميتراج الصحيح اللي خرج واللي رجع وحدّث الجرد اليومي للمواد الأولية (قماش، Mercerie وتغليف) كل نهار.'),
    actionsJour: [
      { fr: 'Préparer les sorties tissu demandées par le Traceur et enregistrer les retours de rouleaux.', tn: 'تحضير خروج القماش حسب طلب الـ Traceur وتسجيل رجوع الرولوات.' },
      { fr: 'Saisir l’inventaire journalier Matières Premières (Initial, + Entrées, - Sorties) dans /inventaire-magasin.', tn: 'تسجيل الجرد اليومي للمواد الأولية (الأولي، الدخول والخروج) في /inventaire-magasin.' },
      { fr: 'Créer une demande d’achat dès qu’une matière première atteint un stock bas.', tn: 'إرسال طلب شراء أول ما تنقص مادة أولية في الستوك.' },
    ],
    boutons: [
      { bouton: 'Sortie / Retour tissu', quand: bi('À chaque remise au matelassage ou retour de rouleau.', 'عند كل تسليم للماتلا ولا رجوع رولو.'), effet: bi('Met à jour la consommation réelle de matière.', 'يحدّث الاستهلاك الحقيقي للقماش.') },
      { bouton: 'Saisir / Corriger (Inventaire MP)', quand: bi('Chaque jour pour les matières ayant eu un mouvement.', 'كل نهار للمواد اللي صار فيها دخول ولا خروج.'), effet: bi('Calcule le stock final, met à jour le stock actuel et trace l’historique.', 'يحسب الستوك النهائي، يحدّث الستوك الحالي ويحفظ التاريخ.') },
      { bouton: '+ Nouvelle matière', quand: bi('Lorsqu’un nouveau tissu, accessoire mercerie ou emballage arrive au magasin.', 'وقت يدخل قماش جديد ولا mercerie ولا تغليف جديد للمغازة.'), effet: bi('Ajoute la référence au référentiel officiel.', 'يزيد المادة الجديدة في القائمة الرسمية.') },
    ],
    erreurs: [
      { erreur: bi('Oublier d’enregistrer le retour de tissu restant.', 'نسيان تسجيل القماش اللي رجع.'), reflexe: bi('Saisir le retour le jour même pour garder un stock juste.', 'سجّل الرجوع في نفس النهار.') },
      { erreur: bi('Corriger un inventaire sans motif clair.', 'تعديل الجرد من غير سبب واضح.'), reflexe: bi('Toujours préciser le motif exact de la correction dans le journal.', 'ديما اكتب السبب الصحيح للتعديل باش يبقى التاريخ واضح.') },
    ],
  }),
  makeAtelierRoleGuide({
    role: 'chef_chaine_1',
    categorie: 'Chaînes, Contrôle & Stock',
    mainPath: '/chef-chaine',
    titrePosteFr: 'Chef Chaîne 1',
    titrePosteTn: 'شيف شان 1',
    amont: bi('Étiquetage / Stock Semi-fini (pièces prêtes à coudre)', 'الـ Étiquetage / ستوك Semi-fini'),
    aval: bi('Contrôle (Finition) / Stock', 'المراقبة (Contrôle) / الستوك'),
    regleOr: bi('Vérifier référence, tailles et quantités reçues avant de confirmer la réception et déclarer les sorties chaque jour.', 'تثبّت من الريفيرونس والمقاسات والكميات قبل ما تأكّد الاستلام وسجّل الخروج كل يوم.'),
    actionsJour: [
      { fr: 'Vérifier les séries reçues, suivre les commandes urgentes et saisir les sorties de chaîne.', tn: 'تثبّت من السيريات المستلمة، تابع المستعجل وسجّل خروج الشان.' },
    ],
    boutons: [
      { bouton: 'Confirmer réception / Déclarer sortie', quand: bi('À l’entrée et à la sortie de chaque série.', 'عند دخول وخروج كل سيري.'), effet: bi('Alimente automatiquement le poste Contrôle et met à jour le suivi commande.', 'يبعث أوتوماتيكيا للمراقبة ويحدّث متابعة الطلبيات.') },
    ],
    erreurs: [
      { erreur: bi('Oublier de saisir les sorties en fin de journée.', 'نسيان تسجيل الخروج آخر النهار.'), reflexe: bi('Saisir toutes les pièces sorties avant de quitter l’atelier.', 'سجّل كل القطع اللي خرجت قبل ما تروّح.') },
    ],
  }),
  makeAtelierRoleGuide({
    role: 'chef_chaine_2',
    categorie: 'Chaînes, Contrôle & Stock',
    mainPath: '/chef-chaine',
    titrePosteFr: 'Chef Chaîne 2',
    titrePosteTn: 'شيف شان 2',
    amont: bi('Étiquetage / Stock Semi-fini (pièces prêtes à coudre)', 'الـ Étiquetage / ستوك Semi-fini'),
    aval: bi('Contrôle (Finition) / Stock', 'المراقبة (Contrôle) / الستوك'),
    regleOr: bi('Vérifier référence, tailles et quantités reçues avant de confirmer la réception et déclarer les sorties chaque jour.', 'تثبّت من الريفيرونس والمقاسات والكميات قبل ما تأكّد الاستلام وسجّل الخروج كل يوم.'),
    actionsJour: [
      { fr: 'Vérifier les séries reçues, suivre les commandes urgentes et saisir les sorties de chaîne.', tn: 'تثبّت من السيريات المستلمة، تابع المستعجل وسجّل خروج الشان.' },
    ],
    boutons: [
      { bouton: 'Confirmer réception / Déclarer sortie', quand: bi('À l’entrée et à la sortie de chaque série.', 'عند دخول وخروج كل سيري.'), effet: bi('Alimente automatiquement le poste Contrôle et met à jour le suivi commande.', 'يبعث أوتوماتيكيا للمراقبة ويحدّث متابعة الطلبيات.') },
    ],
    erreurs: [
      { erreur: bi('Oublier de saisir les sorties en fin de journée.', 'نسيان تسجيل الخروج آخر النهار.'), reflexe: bi('Saisir toutes les pièces sorties avant de quitter l’atelier.', 'سجّل كل القطع اللي خرجت قبل ما تروّح.') },
    ],
  }),
  makeAtelierRoleGuide({
    role: 'finition',
    categorie: 'Chaînes, Contrôle & Stock',
    mainPath: '/finition',
    titrePosteFr: 'Contrôle',
    titrePosteTn: 'المراقبة (Contrôle)',
    amont: bi('Chaînes 1 & 2 / R&D Express', 'الشان 1 و 2 / R&D Express'),
    aval: bi('Responsable Stock (lots prêts à prendre / stockés)', 'مسؤول الستوك (القطع الحاضرة للتسليم)'),
    regleOr: bi('Contrôler chaque pièce sortie de chaîne, enregistrer les quantités conformes et signaler tout défaut.', 'راقب كل قطعة خارجة من الشان، سجّل الكميات الصحيحة وبلّغ أي ديفو.'),
    actionsJour: [
      { fr: 'Réceptionner les sorties chaîne, contrôler la qualité et passer en « Prêt Stock ».', tn: 'استلم خروج الشان، راقب الجودة وعدّيها « Prêt Stock ».' },
    ],
    boutons: [
      { bouton: 'Réceptionner / Passer Prêt Stock', quand: bi('Dès qu’un lot arrive de chaîne et passe le contrôle qualité.', 'أول ما يوصل لوت من الشان وتكمل مراقبتو.'), effet: bi('Rend le lot visible dans « Lots prêts Contrôle » chez Responsable Stock.', 'يخلّي اللوت يبان حاضر عند مسؤول الستوك.') },
    ],
    erreurs: [
      { erreur: bi('Valider un lot sans compter les pièces conformes.', 'تأكيد لوت من غير عدّ القطع الصافية.'), reflexe: bi('Séparer les retouches et n’envoyer au Stock que les pièces conformes.', 'افصل اللي فيه روتوش وابعث للستوك كان الصافي.') },
    ],
  }),
  makeAtelierRoleGuide({
    role: 'finance',
    categorie: 'Direction & Ordo',
    mainPath: '/finance',
    titrePosteFr: 'Finance',
    titrePosteTn: 'المالية (Finance)',
    amont: bi('Demandes d’achat de tous les services + Fournisseurs', 'طلبات الشراء من كل الأقسام + المزوّدين'),
    aval: bi('Bons de commande achat, paiements et reporting Direction', 'طلبات الشراء، الخلاص والتقارير للإدارة'),
    regleOr: bi('Valider/suivre chaque demande d’achat avec pièce jointe (devis/facture/BL) et tenir à jour les délais fournisseurs.', 'تابع كل طلب شراء بالوثائق (devis/فاتورة/BL) وحدّث آجال المزوّدين.'),
    actionsJour: [
      { fr: 'Traiter les demandes d’achat en attente, émettre les bons d’achat et archiver les justificatifs.', tn: 'عالج طلبات الشراء، خرّج الـ bons d’achat واحفظ الوثائق.' },
    ],
    boutons: [
      { bouton: 'Finance (/finance)', quand: bi('Pour valider, reporter, commander et générer les Bons d’achat PDF.', 'للمصادقة وإخراج Bons d’achat PDF.'), effet: bi('Trace chaque décision dans l’audit financier.', 'يسجّل كل قرار في الـ audit المالي.') },
    ],
    erreurs: [
      { erreur: bi('Valider un achat sans justificatif ou montant réel.', 'المصادقة من غير وثيقة ولا مبلغ حقيقي.'), reflexe: bi('Toujours joindre la facture/devis dans l’onglet dédié.', 'ديما ارفق الفاتورة ولا الـ devis.') },
    ],
  }),
  makeAtelierRoleGuide({
    role: 'rd',
    categorie: 'Commercial & Design',
    mainPath: '/rd-collections',
    titrePosteFr: 'R&D (Nouvelle Collection)',
    titrePosteTn: 'البحث والتطوير (R&D)',
    amont: bi('Direction / Nouveaux modèles', 'الإدارة / الموديلات الجديدة'),
    aval: bi('Traceur / Chaîne R&D / Validation Direction', 'الـ Traceur / شان R&D / مصادقة الإدارة'),
    regleOr: bi('Documenter chaque version prototype (photos, mesures, remarques) jusqu’à validation finale.', 'وثّق كل نسخة بروتوتيب (تصاور، قياسات، ملاحظات) حتى المصادقة النهائية.'),
    actionsJour: [
      { fr: 'Mettre à jour l’avancement des prototypes et soumettre pour validation.', tn: 'تحديث تقدّم البروتوتيبات وعرضها للمصادقة.' },
    ],
    boutons: [
      { bouton: 'R&D Coll. (/rd-collections)', quand: bi('À chaque nouvelle tentative ou version de modèle.', 'عند كل محاولة ولا نسخة جديدة.'), effet: bi('Garde l’historique complet des versions.', 'يحفظ تاريخ كل النسخ.') },
    ],
    erreurs: [
      { erreur: bi('Écraser une version sans garder l’historique.', 'تبديل نسخة من غير حفظ التاريخ.'), reflexe: bi('Créer une nouvelle étape/version pour garder la trace.', 'اصنع نسخة جديدة باش يبقى الأثر.') },
    ],
  }),
  makeAtelierRoleGuide({
    role: 'responsable_rd_express',
    categorie: 'Chaînes, Contrôle & Stock',
    mainPath: '/etape/rd-express',
    titrePosteFr: 'Responsable R&D / Chaîne Express',
    titrePosteTn: 'مسؤول الشان السريعة (R&D Express)',
    amont: bi('Ordo / Commandes urgentes & petites séries', 'الأوردو / الطلبيات المستعجلة والسيريات الصغيرة'),
    aval: bi('Contrôle / Stock (livraison rapide)', 'المراقبة / الستوك'),
    regleOr: bi('Respecter l’ordre de priorité Express, noter les quantités faites et déclarer toute pause si une urgence passe devant.', 'احترم ترتيب الأولوية السريعة، سجّل الكميات المنجزة وبلّغ أي Pause إذا تعدّات طلبية أكثر استعجال.'),
    actionsJour: [
      { fr: 'Suivre la file Express, mettre à jour les pièces faites et basculer en Finition.', tn: 'تابع قائمة الـ Express، حدّث القطع المنجزة وعدّيها للمراقبة.' },
    ],
    boutons: [
      { bouton: 'R&D / Express (/etape/rd-express)', quand: bi('Pour avancer, mettre en pause ou terminer une commande Express.', 'لتقدّم، توقيف ولا إنهاء طلبية Express.'), effet: bi('Met à jour le suivi client en temps réel.', 'يحدّث متابعة الحريف مباشر.') },
    ],
    erreurs: [
      { erreur: bi('Mettre en pause une commande sans indiquer pour quelle référence prioritaire.', 'توقيف طلبية من غير ذكر أنى طلبية مستعجلة تعدّات قبلها.'), reflexe: bi('Toujours renseigner la référence prioritaire lors d’une pause Express.', 'ديما اكتب ريفيرونس الطلبية المستعجلة وقت الـ Pause.') },
    ],
  }),
];

export const FORMATION_GUIDES_BY_ROLE: Record<AppRole, RoleFormationGuide> = ALL_GUIDES_LIST.reduce(
  (acc, g) => {
    acc[g.role] = g;
    return acc;
  },
  {} as Record<AppRole, RoleFormationGuide>,
);

export const ALL_FORMATION_ROLES: AppRole[] = ALL_GUIDES_LIST.map((g) => g.role);

export const FORMATION_MODULE_KEYS = [
  'fiche',
  'checklist',
  'boutons',
  'erreurs',
  'tutoriel',
  'procedures',
] as const;

export type FormationModuleKey = (typeof FORMATION_MODULE_KEYS)[number];

/** Calcule le pourcentage global d'avancement d'un employé (modules lus 60% + quiz réussi 40%). */
export function computeFormationPercent(
  modulesLus: string[] | null | undefined,
  quizReussi: boolean,
): number {
  const uniqueRead = new Set((modulesLus ?? []).filter((m) => FORMATION_MODULE_KEYS.includes(m as FormationModuleKey)));
  const modPct = (uniqueRead.size / FORMATION_MODULE_KEYS.length) * 60;
  const quizPct = quizReussi ? 40 : 0;
  return Math.min(100, Math.round(modPct + quizPct));
}
