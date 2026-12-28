// Généré automatiquement — captures réelles de l'application Tenue Pro par poste
import type { AppRole } from './types';

export interface FormationTourSlide {
  image: string;
  route: string;
  titleFr: string;
  titleTn: string;
  captionFr: string;
  captionTn: string;
}

export const FORMATION_REAL_TOURS: Partial<Record<AppRole, FormationTourSlide[]>> = {
  "commercial": [
    {
      "image": "/formation-tours/commercial/step-1.jpg",
      "route": "/",
      "titleFr": "1. Accueil Commercial",
      "titleTn": "1. الصفحة الرئيسية للـ Commercial",
      "captionFr": "Depuis l’accueil, accédez en un clic à + Commande, Suivi, Stock et Alertes.",
      "captionTn": "من الصفحة الرئيسية تدخل بنقرة لـ + Commande، Suivi، الستوك والتنبيهات."
    },
    {
      "image": "/formation-tours/commercial/step-2.jpg",
      "route": "/nouvelle-commande",
      "titleFr": "2. Créer une nouvelle commande (Qté 1, logos multi-emplacements)",
      "titleTn": "2. تسجيل طلبية جديدة (الكمية 1، اللوغو والمقاسات)",
      "captionFr": "Saisissez le client (tél 8 chiffres), le délai, les articles (qté défaut 1) et les emplacements/tailles logo (10/15/25 cm).",
      "captionTn": "دخّل الحريف، الأجل، الموديلات (الكمية تبدأ بـ 1) وبلايص ومقاسات اللوغو."
    },
    {
      "image": "/formation-tours/commercial/step-3.jpg",
      "route": "/suivi-commandes",
      "titleFr": "3. Suivi commandes, Devis (numérique/PDF) & Délai",
      "titleTn": "3. متابعة الطلبيات، الـ Devis وتعديل الأجل",
      "captionFr": "Suivez chaque étape, modifiez le délai ou ouvrez 🧾 Devis pour saisir en numérique ou importer un PDF.",
      "captionTn": "تابع كل مرحلة، بدّل الأجل ولا افتح 🧾 Devis (رقمي ولا PDF)."
    },
    {
      "image": "/formation-tours/commercial/step-4.jpg",
      "route": "/clients",
      "titleFr": "4. Fiche Client & 🎨 Palette de couleurs",
      "titleTn": "4. بطاقة الحريف و 🎨 ألوان الحريف",
      "captionFr": "Gérez les téléphones et la Palette de couleurs (nom, référence, aperçu) visible par DTF et Presses.",
      "captionTn": "عدّل تليفونات وألوان الحريف اللي تبان عند الـ DTF والـ Presses."
    }
  ],
  "graphiste": [
    {
      "image": "/formation-tours/graphiste/step-1.jpg",
      "route": "/",
      "titleFr": "1. Accueil Graphiste",
      "titleTn": "1. الصفحة الرئيسية للـ Graphiste",
      "captionFr": "Accédez rapidement à Logos, + Commande, Suivi, Changement et Clients.",
      "captionTn": "ادخل بسرعة للـ Logos، + Commande، Suivi، Changement والحرفاء."
    },
    {
      "image": "/formation-tours/graphiste/step-2.jpg",
      "route": "/etape/graphiste",
      "titleFr": "2. Envoi des conceptions logos & quantités par taille",
      "titleTn": "2. إرسال ملفات اللوغو والكميات حسب المقاس",
      "captionFr": "Sélectionnez la commande, joignez les fichiers HD, précisez l’emplacement et les quantités (10/15/25 cm).",
      "captionTn": "اختار الطلبية، ارفع اللوغو، حدّد البلاصة والكميات (10/15/25 صم)."
    },
    {
      "image": "/formation-tours/graphiste/step-3.jpg",
      "route": "/clients",
      "titleFr": "3. Palette de couleurs par client",
      "titleTn": "3. ألوان الحريف مع التاريخ",
      "captionFr": "Mettez à jour la palette couleurs du client (historique automatique) visible en DTF & Presses.",
      "captionTn": "حدّث ألوان الحريف مع حفظ التاريخ أوتوماتيكيا."
    }
  ],
  "responsable_impression": [
    {
      "image": "/formation-tours/responsable_impression/step-1.jpg",
      "route": "/",
      "titleFr": "1. Accueil Responsable Impression (DTF)",
      "titleTn": "1. الصفحة الرئيسية لمسؤول الـ Impression",
      "captionFr": "Accès direct au poste Impression DTF, au suivi Machine DTF et au suivi des Presses 1/2/3.",
      "captionTn": "دخول مباشر للـ Impression، متابعة ماكينة الـ DTF ومتابعة الـ Presses 1/2/3."
    },
    {
      "image": "/formation-tours/responsable_impression/step-2.jpg",
      "route": "/etape/impression",
      "titleFr": "2. Réception pièces, Validation Test DTF & Répartition Presse",
      "titleTn": "2. استلام القطع، المصادقة على التيست وتوزيع الـ Presses",
      "captionFr": "Traitez P1 avant P2 : recevez la photo du test envoyé par Machine DTF, validez & lancez le tirage en 1 clic, puis répartissez sur Presse 1/2/3.",
      "captionTn": "ابدا بـ P1 قبل P2: استلم تصويرة التيست من ماكينة الـ DTF، صادق وأطلق الطباعة في نقرة وحدة ومن بعد وزّع على Presse 1/2/3."
    },
    {
      "image": "/formation-tours/responsable_impression/step-3.jpg",
      "route": "/etape/agent-impression",
      "titleFr": "3. Suivi & réaffectation des Presses 1, 2, 3",
      "titleTn": "3. متابعة وتحويل المهام بين Presses 1 و 2 و 3",
      "captionFr": "Visualisez la charge en direct et réaffectez une tâche entre Presse 1, 2 et 3 à tout moment.",
      "captionTn": "شوف الضغط مباشر وحوّل المهام بين Presse 1 و 2 و 3 في أي وقت."
    }
  ],
  "responsable_machine_dtf": [
    {
      "image": "/formation-tours/responsable_machine_dtf/step-1.jpg",
      "route": "/",
      "titleFr": "1. Accueil Responsable Machine DTF",
      "titleTn": "1. الصفحة الرئيسية لمسؤول ماكينة الـ DTF",
      "captionFr": "Vous recevez directement les commandes DTF (logos + photos articles) pour sortir le test logo puis le tirage validé.",
      "captionTn": "توصلك مباشرة طلبيات الـ DTF (اللوغو وتصاور الموديلات) باش تخرّج التيست ومن بعد الطباعة المصادق عليها."
    },
    {
      "image": "/formation-tours/responsable_machine_dtf/step-2.jpg",
      "route": "/etape/machine-dtf",
      "titleFr": "2. File Machine DTF : Test logo + photo → Tirage final",
      "titleTn": "2. ملفات ماكينة الـ DTF: تيست + تصويرة ← الطباعة النهائية",
      "captionFr": "Dès réception du logo, sortez le test + photo vers Resp. Impression ; dès validation & lancement, sortez tous les logos pour les Presses.",
      "captionTn": "أول ما يوصلك اللوغو، خرّج التيست مع تصويرة لمسؤول الـ Impression؛ وبعد المصادقة والإطلاق خرّج اللوغوات الكل للـ Presses."
    }
  ],
  "presse_1": [
    {
      "image": "/formation-tours/presse_1/step-1.jpg",
      "route": "/",
      "titleFr": "1. Accueil Presse 1 / 2 / 3",
      "titleTn": "1. الصفحة الرئيسية للـ Presse",
      "captionFr": "Ouvrez directement votre file Presse pour voir vos commandes affectées.",
      "captionTn": "افتح مباشرة قائمة الـ Presse متاعك باش تشوف المهام اللي عندك."
    },
    {
      "image": "/formation-tours/presse_1/step-2.jpg",
      "route": "/etape/agent-impression",
      "titleFr": "2. File Presse : Réception, Écart, Démarrer, Pause & Terminer",
      "titleTn": "2. قائمة الـ Presse: الاستلام، الفارق، البدء، الـ Pause والنهاية",
      "captionFr": "Notez les pièces reçues (Prévu/Reçu/Écart), vérifiez palette & logos, démarrez dès que les logos DTF sont sortis.",
      "captionTn": "سجّل القطع المستلمة، تثبّت من الألوان واللوغو، وابدا أول ما تخرج اللوغوات."
    }
  ],
  "responsable_stock": [
    {
      "image": "/formation-tours/responsable_stock/step-1.jpg",
      "route": "/reservations",
      "titleFr": "1. Réservations & Envoi Stock → DTF / Broderie",
      "titleTn": "1. الحجز وإرسال الستوك للـ DTF والطرز",
      "captionFr": "Réservez les pièces standards, signalez les ruptures et envoyez les ordres P2 vers Responsable Impression ou Broderie.",
      "captionTn": "احجز القطع الموجودة، بلّغ النواقص وابعث طلبيات الستوك للـ DTF ولا الطرز."
    },
    {
      "image": "/formation-tours/responsable_stock/step-2.jpg",
      "route": "/inventaire-journalier",
      "titleFr": "2. Inventaire journalier",
      "titleTn": "2. الجرد اليومي للستوك",
      "captionFr": "Mettez à jour les quantités disponibles en stock produits finis.",
      "captionTn": "حدّث الكميات المتوفرة في ستوك الـ produit fini."
    },
    {
      "image": "/formation-tours/responsable_stock/step-3.jpg",
      "route": "/a-expedier",
      "titleFr": "3. Commandes À expédier",
      "titleTn": "3. الطلبيات الحاضرة للتسليم",
      "captionFr": "Validez les expéditions dès que les articles sont prêts.",
      "captionTn": "أكّد التسليم أول ما تحضر القطع."
    }
  ],
  "responsable_broderie": [
    {
      "image": "/formation-tours/responsable_broderie/step-1.jpg",
      "route": "/etape/broderie",
      "titleFr": "1. File Machine Broderie (P1 Production → P2 Stock)",
      "titleTn": "1. قائمة ماكينة الطرز (P1 قبل P2)",
      "captionFr": "Suivez l’ordre P1 → P2, réceptionnez les pièces, téléchargez le fichier Wilcom et validez les 5 étapes.",
      "captionTn": "تبع الترتيب P1 قبل P2، استلم القطع، حمّل ملف Wilcom وأكّد الـ 5 مراحل."
    }
  ],
  "responsable_picage": [
    {
      "image": "/formation-tours/responsable_picage/step-1.jpg",
      "route": "/etape/picage",
      "titleFr": "1. File Responsable Picage (P1 → P2 & Wilcom)",
      "titleTn": "1. قائمة مسؤول البيكاج (P1 قبل P2 وملف Wilcom)",
      "captionFr": "Téléchargez les logos HD, validez Test → Validation → Fiche Wilcom (.EMB/.DST/.PES) et transmettez à Broderie.",
      "captionTn": "حمّل اللوغو، أكّد الـ 3 مراحل وزيد ملف Wilcom باش يتعدّى للطرز."
    }
  ],
  "ordo": [
    {
      "image": "/formation-tours/ordo/step-1.jpg",
      "route": "/plan-du-jour",
      "titleFr": "1. Ordres du jour & Dispatch atelier",
      "titleTn": "1. مهام اليوم وتوزيع الورشة",
      "captionFr": "Planifiez et dispatchez les tâches vers chaque poste, gérez les urgences et manques Stock.",
      "captionTn": "وزّع المهام على كل البوستات وتابع المستعجل ونواقص الستوك."
    },
    {
      "image": "/formation-tours/ordo/step-2.jpg",
      "route": "/suivi-commandes",
      "titleFr": "2. Suivi global des commandes & Historique",
      "titleTn": "2. المتابعة الشاملة للطلبيات والتاريخ",
      "captionFr": "Confirmez quantités à produire / surplus, modifiez les délais et suivez chaque étape en temps réel.",
      "captionTn": "أكّد الكميات، بدّل الآجال وتابع كل مرحلة مباشر."
    }
  ],
  "traceur": [
    {
      "image": "/formation-tours/traceur/step-1.jpg",
      "route": "/etape/traceur",
      "titleFr": "1. Fiche Tracé (déclenche P1 DTF & Broderie)",
      "titleTn": "1. بطاقة الـ Tracé (تفتح P1 في الـ DTF والطرز)",
      "captionFr": "Complétez le tracé et cliquez « Tracé terminé » : cela crée automatiquement les tâches P1 en DTF et Broderie.",
      "captionTn": "كمّل الـ Tracé وانزل « Tracé terminé » باش يتفتحو مهام P1 أوتوماتيكيا."
    }
  ],
  "matelassage": [
    {
      "image": "/formation-tours/matelassage/step-1.jpg",
      "route": "/etape/matelassage",
      "titleFr": "1. Poste Matelassage",
      "titleTn": "1. بوست الـ Matelassage",
      "captionFr": "Vérifiez tissu, couleur, longueur de matelas et nombre de plis avant de transmettre à la Coupe.",
      "captionTn": "تثبّت من القماش واللون وعدد الـ plis قبل ما تعدّي للقصّ."
    }
  ],
  "coupe": [
    {
      "image": "/formation-tours/coupe/step-1.jpg",
      "route": "/etape/coupe",
      "titleFr": "1. File Coupe",
      "titleTn": "1. قائمة القصّ (Coupe)",
      "captionFr": "Coupez selon les priorités et validez la fin pour alimenter Étiquetage et passer « Coupe OK » en DTF.",
      "captionTn": "قصّ حسب الأولوية وأكّد النهاية باش تتعدّى للـ Étiquetage والـ DTF."
    }
  ],
  "etiquetage": [
    {
      "image": "/formation-tours/etiquetage/step-1.jpg",
      "route": "/etape/etiquetage",
      "titleFr": "1. Poste Étiquetage & Répartition Perso",
      "titleTn": "1. بوست الـ Étiquetage وتوزيع التخصيص",
      "captionFr": "Répartissez Broderie / DTF / Les deux / Standard et suivez les retours « Prêt à coudre ».",
      "captionTn": "وزّع الكميات بالصحيح وتابع رجوع القطع الحاضرة للخياطة."
    },
    {
      "image": "/formation-tours/etiquetage/step-2.jpg",
      "route": "/etape/semi_fini",
      "titleFr": "2. Stock Semi-fini",
      "titleTn": "2. ستوك الـ Semi-fini",
      "captionFr": "Consultez et mettez à jour les paquets semi-finis disponibles.",
      "captionTn": "تابع وحدّث باكوات الـ semi-fini الموجودة."
    }
  ],
  "magasin": [
    {
      "image": "/formation-tours/magasin/step-1.jpg",
      "route": "/",
      "titleFr": "1. Accueil Magasin (Tissu & Matières Premières)",
      "titleTn": "1. الصفحة الرئيسية للمغازة (قماش ومواد أولية)",
      "captionFr": "Depuis l’accueil, accédez en un clic aux Sorties & Retours tissu, à l’Inventaire journalier Matières Premières, aux Achats et aux Alertes.",
      "captionTn": "من الصفحة الرئيسية تدخل بنقرة لخروج ورجوع القماش، الجرد اليومي للمواد الأولية، طلبات الشراء والتنبيهات."
    },
    {
      "image": "/formation-tours/magasin/step-2.jpg",
      "route": "/besoin",
      "titleFr": "2. Sorties & Retours Tissu",
      "titleTn": "2. خروج ورجوع القماش",
      "captionFr": "Préparez les sorties tissu demandées par le Traceur vers le Matelassage et enregistrez chaque retour de rouleau.",
      "captionTn": "حضّر القماش المطلوب من الـ Traceur للـ Matelassage وسجّل كل رجوع رولو."
    },
    {
      "image": "/formation-tours/magasin/step-3.jpg",
      "route": "/inventaire-magasin",
      "titleFr": "3. Inventaire journalier Matières Premières (Tissu, Mercerie, Emballage)",
      "titleTn": "3. الجرد اليومي للمواد الأولية (قماش، Mercerie وتغليف)",
      "captionFr": "Filtrez le référentiel par catégorie (Tissu, Mercerie, Emballage), recherchez par référence ou ajoutez une nouvelle matière.",
      "captionTn": "فلتر بالقماش، الـ Mercerie ولا التغليف، ابحث بالريفيرونس ولا زيد مادة أولية جديدة."
    },
    {
      "image": "/formation-tours/magasin/step-4.jpg",
      "route": "/inventaire-magasin",
      "titleFr": "4. Saisie journalière & calcul automatique du Stock final",
      "titleTn": "4. التسجيل اليومي وحساب الستوك النهائي أوتوماتيكيا",
      "captionFr": "Cliquez « Saisir », renseignez Stock initial, + Entrées et - Sorties : le Stock final est calculé et historisé automatiquement (export CSV disponible).",
      "captionTn": "انزل « Saisir »، دخّل الستوك الأولي، الدخول والخروج: الستوك النهائي يتحسب ويتحفظ في التاريخ أوتوماتيكيا (مع Export CSV)."
    },
    {
      "image": "/formation-tours/magasin/step-5.jpg",
      "route": "/demandes-achat",
      "titleFr": "5. Demandes d’achat (Réapprovisionnement MP)",
      "titleTn": "5. طلبات الشراء (تزويد المواد الأولية)",
      "captionFr": "Dès qu’un tissu, fil, bouton ou emballage approche du seuil bas, créez une demande d’achat directe vers la Finance.",
      "captionTn": "أول ما ينقص قماش، خيط، قفلة ولا تغليف، ابعث طلب شراء مباشر للـ Finance."
    }
  ],
  "chef_chaine_1": [
    {
      "image": "/formation-tours/chef_chaine_1/step-1.jpg",
      "route": "/chef-chaine",
      "titleFr": "1. Tableau Chef de Chaîne",
      "titleTn": "1. لوحة شيف الشان",
      "captionFr": "Vérifiez les séries reçues (référence, tailles, quantités) et déclarez les sorties chaque jour.",
      "captionTn": "تثبّت من السيريات المستلمة وسجّل خروج الشان كل يوم."
    }
  ],
  "finition": [
    {
      "image": "/formation-tours/finition/step-1.jpg",
      "route": "/finition",
      "titleFr": "1. Poste Contrôle Qualité",
      "titleTn": "1. بوست المراقبة (Contrôle)",
      "captionFr": "Réceptionnez les sorties chaîne, contrôlez la qualité et passez les lots conformes en Prêt Stock.",
      "captionTn": "استلم خروج الشان، راقب الجودة وعدّي الصافي للستوك."
    }
  ],
  "finance": [
    {
      "image": "/formation-tours/finance/step-1.jpg",
      "route": "/finance",
      "titleFr": "1. Module Finance & Bons d’achat",
      "titleTn": "1. قسم المالية وطلبات الشراء",
      "captionFr": "Validez les demandes d’achat, générez les Bons de commande PDF et suivez les fournisseurs.",
      "captionTn": "صادق على طلبات الشراء، خرّج الـ Bons d’achat وتابع المزوّدين."
    }
  ],
  "responsable_rd_express": [
    {
      "image": "/formation-tours/responsable_rd_express/step-1.jpg",
      "route": "/etape/rd-express",
      "titleFr": "1. Chaîne Express & Priorités",
      "titleTn": "1. الشان السريعة والأولويات",
      "captionFr": "Suivez la file Express, mettez à jour les pièces faites et gérez les pauses priorité.",
      "captionTn": "تابع قائمة الـ Express، حدّث المنجز وسجّل الـ Pause إذا فما مستعجل."
    }
  ],
  "rd": [
    {
      "image": "/formation-tours/rd/step-1.jpg",
      "route": "/rd-collections",
      "titleFr": "1. R&D Nouvelle Collection",
      "titleTn": "1. البحث والتطوير (R&D)",
      "captionFr": "Documentez chaque prototype et suivez les validations jusqu’au lancement.",
      "captionTn": "وثّق كل بروتوتيب وتابع المصادقة حتى الإطلاق."
    }
  ],
  "presse_2": [
    {
      "image": "/formation-tours/presse_1/step-1.jpg",
      "route": "/",
      "titleFr": "1. Accueil Presse 1 / 2 / 3",
      "titleTn": "1. الصفحة الرئيسية للـ Presse",
      "captionFr": "Ouvrez directement votre file Presse pour voir vos commandes affectées.",
      "captionTn": "افتح مباشرة قائمة الـ Presse متاعك باش تشوف المهام اللي عندك."
    },
    {
      "image": "/formation-tours/presse_1/step-2.jpg",
      "route": "/etape/agent-impression",
      "titleFr": "2. File Presse : Réception, Écart, Démarrer, Pause & Terminer",
      "titleTn": "2. قائمة الـ Presse: الاستلام، الفارق، البدء، الـ Pause والنهاية",
      "captionFr": "Notez les pièces reçues (Prévu/Reçu/Écart), vérifiez palette & logos, démarrez dès que les logos DTF sont sortis.",
      "captionTn": "سجّل القطع المستلمة، تثبّت من الألوان واللوغو، وابدا أول ما تخرج اللوغوات."
    }
  ],
  "presse_3": [
    {
      "image": "/formation-tours/presse_1/step-1.jpg",
      "route": "/",
      "titleFr": "1. Accueil Presse 1 / 2 / 3",
      "titleTn": "1. الصفحة الرئيسية للـ Presse",
      "captionFr": "Ouvrez directement votre file Presse pour voir vos commandes affectées.",
      "captionTn": "افتح مباشرة قائمة الـ Presse متاعك باش تشوف المهام اللي عندك."
    },
    {
      "image": "/formation-tours/presse_1/step-2.jpg",
      "route": "/etape/agent-impression",
      "titleFr": "2. File Presse : Réception, Écart, Démarrer, Pause & Terminer",
      "titleTn": "2. قائمة الـ Presse: الاستلام، الفارق، البدء، الـ Pause والنهاية",
      "captionFr": "Notez les pièces reçues (Prévu/Reçu/Écart), vérifiez palette & logos, démarrez dès que les logos DTF sont sortis.",
      "captionTn": "سجّل القطع المستلمة، تثبّت من الألوان واللوغو، وابدا أول ما تخرج اللوغوات."
    }
  ],
  "agent_impression": [
    {
      "image": "/formation-tours/presse_1/step-1.jpg",
      "route": "/",
      "titleFr": "1. Accueil Presse 1 / 2 / 3",
      "titleTn": "1. الصفحة الرئيسية للـ Presse",
      "captionFr": "Ouvrez directement votre file Presse pour voir vos commandes affectées.",
      "captionTn": "افتح مباشرة قائمة الـ Presse متاعك باش تشوف المهام اللي عندك."
    },
    {
      "image": "/formation-tours/presse_1/step-2.jpg",
      "route": "/etape/agent-impression",
      "titleFr": "2. File Presse : Réception, Écart, Démarrer, Pause & Terminer",
      "titleTn": "2. قائمة الـ Presse: الاستلام، الفارق، البدء، الـ Pause والنهاية",
      "captionFr": "Notez les pièces reçues (Prévu/Reçu/Écart), vérifiez palette & logos, démarrez dès que les logos DTF sont sortis.",
      "captionTn": "سجّل القطع المستلمة، تثبّت من الألوان واللوغو، وابدا أول ما تخرج اللوغوات."
    }
  ],
  "chef_chaine_2": [
    {
      "image": "/formation-tours/chef_chaine_1/step-1.jpg",
      "route": "/chef-chaine",
      "titleFr": "1. Tableau Chef de Chaîne",
      "titleTn": "1. لوحة شيف الشان",
      "captionFr": "Vérifiez les séries reçues (référence, tailles, quantités) et déclarez les sorties chaque jour.",
      "captionTn": "تثبّت من السيريات المستلمة وسجّل خروج الشان كل يوم."
    }
  ],
  "admin": [
    {
      "image": "/formation-tours/ordo/step-1.jpg",
      "route": "/plan-du-jour",
      "titleFr": "1. Ordres du jour & Dispatch atelier",
      "titleTn": "1. مهام اليوم وتوزيع الورشة",
      "captionFr": "Planifiez et dispatchez les tâches vers chaque poste, gérez les urgences et manques Stock.",
      "captionTn": "وزّع المهام على كل البوستات وتابع المستعجل ونواقص الستوك."
    },
    {
      "image": "/formation-tours/ordo/step-2.jpg",
      "route": "/suivi-commandes",
      "titleFr": "2. Suivi global des commandes & Historique",
      "titleTn": "2. المتابعة الشاملة للطلبيات والتاريخ",
      "captionFr": "Confirmez quantités à produire / surplus, modifiez les délais et suivez chaque étape en temps réel.",
      "captionTn": "أكّد الكميات، بدّل الآجال وتابع كل مرحلة مباشر."
    }
  ],
  "responsable": [
    {
      "image": "/formation-tours/ordo/step-1.jpg",
      "route": "/plan-du-jour",
      "titleFr": "1. Ordres du jour & Dispatch atelier",
      "titleTn": "1. مهام اليوم وتوزيع الورشة",
      "captionFr": "Planifiez et dispatchez les tâches vers chaque poste, gérez les urgences et manques Stock.",
      "captionTn": "وزّع المهام على كل البوستات وتابع المستعجل ونواقص الستوك."
    },
    {
      "image": "/formation-tours/ordo/step-2.jpg",
      "route": "/suivi-commandes",
      "titleFr": "2. Suivi global des commandes & Historique",
      "titleTn": "2. المتابعة الشاملة للطلبيات والتاريخ",
      "captionFr": "Confirmez quantités à produire / surplus, modifiez les délais et suivez chaque étape en temps réel.",
      "captionTn": "أكّد الكميات، بدّل الآجال وتابع كل مرحلة مباشر."
    }
  ],
  "semi_fini": [
    {
      "image": "/formation-tours/etiquetage/step-2.jpg",
      "route": "/etape/semi_fini",
      "titleFr": "2. Stock Semi-fini",
      "titleTn": "2. ستوك الـ Semi-fini",
      "captionFr": "Consultez et mettez à jour les paquets semi-finis disponibles.",
      "captionTn": "تابع وحدّث باكوات الـ semi-fini الموجودة."
    }
  ],
  "modeliste": [
    {
      "image": "/formation-tours/traceur/step-1.jpg",
      "route": "/etape/traceur",
      "titleFr": "1. Fiche Tracé (déclenche P1 DTF & Broderie)",
      "titleTn": "1. بطاقة الـ Tracé (تفتح P1 في الـ DTF والطرز)",
      "captionFr": "Complétez le tracé et cliquez « Tracé terminé » : cela crée automatiquement les tâches P1 en DTF et Broderie.",
      "captionTn": "كمّل الـ Tracé وانزل « Tracé terminé » باش يتفتحو مهام P1 أوتوماتيكيا."
    }
  ]
};
