# Suivi Tenue Pro – Chaîne de suivi (commande + production)

PWA mobile-first en français pour **Tenue Pro** : suivi des commandes, calcul du besoin matière et chaîne de production
(Matelassage → Coupe → Étiquetage → Semi-fini), avec tâches par personne et tableau de bord en temps réel.

**Stack 100 % gratuite** : React + Vite + TypeScript + Tailwind, TanStack Query, Recharts, `vite-plugin-pwa` ·
Supabase (Postgres, Auth, RLS, Realtime) · Render Static Site. Aucun serveur personnalisé.

```
supabase/migrations/001_schema.sql        tables, types, index
supabase/migrations/002_logic.sql         machine à états, audit, notifications, RPC
supabase/migrations/003_rls_vues_realtime.sql   RLS par rôle, vues, Realtime
supabase/seed.sql                         données de démonstration
src/                                      application (pages, composants, lib)
```

## 1. Créer le projet Supabase (gratuit) et préparer la base

1. Sur <https://supabase.com>, créez un projet gratuit (région proche : Europe).
2. **SQL Editor** → exécutez dans l'ordre le contenu de :
   `001_schema.sql`, `002_logic.sql`, `003_rls_vues_realtime.sql`.
   (ou avec la CLI : `supabase link` puis `supabase db push`).
3. **Authentication → Providers → Email** : gardez « Email » actif et **désactivez « Allow new users to sign up »**
   (les comptes sont créés par l'administrateur). Désactivez aussi « Confirm email » si vous créez les comptes à la main.
4. **Créer les utilisateurs** :
   - *Démo* : exécutez `supabase/seed.sql` dans le SQL Editor. Il crée 8 comptes (mot de passe **`Tenue2026!`**) :

     | E-mail | Rôle |
     |---|---|
     | admin@tenuepro.tn | Administrateur |
     | responsable@tenuepro.tn | Responsable |
     | commercial@tenuepro.tn | Commercial |
     | matelassage@tenuepro.tn | Matelassage |
     | coupe@tenuepro.tn | Coupe |
     | etiquetage@tenuepro.tn | Étiquetage (7 tâches de démo) |
     | semi-fini@tenuepro.tn | Semi-fini |
     | magasin@tenuepro.tn | Magasin / Expédition |

   - *Production réelle* : **Authentication → Users → Add user** (e-mail + mot de passe). Le profil est créé
     **inactif** avec le rôle `commercial`. Promouvez le premier administrateur dans le SQL Editor :
     ```sql
     update profiles set role = 'admin', actif = true where id = (select id from auth.users where email = 'vous@tenuepro.tn');
     ```
     Ensuite, l'admin gère rôles et activations dans l'app (**Accueil → Équipe & accès**).
   - ⚠️ Supprimez les comptes de démo avant la mise en production.
5. **Project Settings → API** : copiez l'**URL** et la clé **anon public**. Ne mettez **jamais** la clé `service_role` dans le frontend.
6. Realtime : activé par la migration 003 (`commande_lignes`, `ordres_production`, `bundles`, `notifications`, `taches`, `stock_matieres`).

### Développement local
```bash
cp .env.example .env      # puis renseignez les 2 variables
npm install
npm run dev               # http://localhost:5173
npm test                  # tests unitaires (calcul besoin, import)
npm run build
```
> Les icônes PWA (`public/icon-192.png`, `icon-512.png`) sont générées par `npm run icons`. Remplacez-les ainsi que
> `public/logo.png` et `public/hero.svg` (photo broderie/machine) par vos visuels.

## 2. Pousser le dépôt sur GitHub
```bash
git init && git add . && git commit -m "Suivi Tenue Pro"
git branch -M main
git remote add origin https://github.com/<vous>/suivi-tenue-pro.git
git push -u origin main
```
(`.env` est ignoré par `.gitignore`.)

## 3. Créer le Static Site sur Render
1. <https://render.com> → **New → Static Site** → choisissez le dépôt GitHub.
   (ou **New → Blueprint** : `render.yaml` est détecté automatiquement.)
2. **Build Command** : `npm install && npm run build` · **Publish Directory** : `dist`.
3. **Redirects/Rewrites** : `/*` → `/index.html` (**Rewrite**) – déjà dans `render.yaml` ; en manuel, ajoutez la règle dans l'onglet *Redirects/Rewrites*.

## 4. Variables d'environnement (Render → Environment)
| Clé | Valeur |
|---|---|
| `VITE_SUPABASE_URL` | URL du projet Supabase |
| `VITE_SUPABASE_ANON_KEY` | clé *anon public* |

Redéployez après toute modification (les variables `VITE_*` sont intégrées au build).
Dans Supabase → **Authentication → URL Configuration**, mettez l'URL Render dans *Site URL*.

## 5. Installer la PWA sur un téléphone
- **Android (Chrome)** : ouvrez l'URL → menu ⋮ → **Installer l'application** (ou bannière « Ajouter à l'écran d'accueil »).
- **iPhone (Safari)** : bouton Partager → **Sur l'écran d'accueil**.
L'app s'ouvre en plein écran. Hors ligne : les dernières données restent consultables et les changements simples
(tique-tique, statuts, plis, sous-statuts) sont mis en file puis synchronisés au retour du réseau (bandeau « Hors ligne »).

## 6. Importer le CSV commercial
**Accueil → Importer CSV/Excel** (commercial, responsable, admin).
1. Colonnes attendues : `Client; Référence commande; Date livraison; Modèle; Taille; Couleur; Quantité`
   (CSV avec « ; » ou « , », ou .xlsx/.xls ; les accents/variantes d'en-têtes comme « Réf commande », « Qté » sont reconnus).
   Un modèle est téléchargeable dans la page.
2. Dates : `JJ/MM/AAAA`, `AAAA-MM-JJ` ou dates Excel.
3. L'aperçu signale les lignes en erreur (ignorées). Cliquez **Importer** : clients et modèles manquants sont créés,
   les commandes dont la référence existe déjà sont ignorées (pas de doublon).

## Fonctionnement de la chaîne
| Étape | Qui | Règle (appliquée en base) |
|---|---|---|
| Matelassage | ouvrier assigné | Démarrer → saisir les **plis** → Terminer (plis > 0 obligatoire) |
| Coupe | ouvrier assigné | l'ordre entre **automatiquement** dans la file triée priorité → rang → échéance ; le responsable monte/descend ou change la priorité |
| Étiquetage | ouvrier assigné | « Générer les tickets » (bundles + QR imprimables) ; Terminer exige ≥ 1 bundle et **transfère** au semi-fini |
| Semi-fini | équipe semi-fini | sous-statut par bundle (Prêt / En sous-assemblage / En attente / Terminé) via boutons ou **scan QR** ; tous « Terminé » ⇒ ordre terminé |

Impossible de sauter une étape : le trigger `ordres_before` refuse tout changement manuel d'étape et toute transition de statut
invalide ; chaque changement (qui, quand, ancien → nouveau) est écrit dans `historique`.

## Sécurité
RLS activée sur **toutes** les tables ; rôle lu côté base (`my_role()`), jamais depuis le client.
Ouvriers : ne modifient que le statut (et les plis) des ordres **qui leur sont assignés à leur étape** ; commercial / magasin : seulement
`expedie` sur les lignes ; admin/responsable : accès complet. `taches` et `historique` ne sont alimentées que par triggers.
Les nouveaux comptes sont inactifs tant qu'un admin ne les active pas.

## Hypothèses retenues
- Un **ordre de production** = une commande × un modèle ; il parcourt les 4 étapes. Une **tâche** = une étape d'un ordre assignée à une personne.
- Un ordre est assigné par le responsable pour **l'étape courante** ; à chaque changement d'étape l'assignation est vidée et l'équipe est notifiée.
- Exemple **Étiquetage (démo)** : 7 tâches = 3 étiquetage + 2 matelassage terminés + 1 en file de coupe + 1 semi-fini « Prêt » (voir `seed.sql`).
- Le % de perte est défini **par modèle et par matière** (`besoins_matiere.perte_pct`).

---

## 7. Module additionnel : « Plan du jour » (Traceur → Magasin, comptes rendus, bilans)

### Migrations & données réelles
Exécutez dans le **SQL Editor** Supabase (après `001`..`004`) dans cet ordre :
1. `supabase/migrations/005_plan_du_jour.sql` (rôle `traceur` + tables Plan du jour)
2. `supabase/migrations/006_plan_du_jour_logic.sql` (triggers d'enchaînement auto, audit, alertes, RPC)
3. `supabase/migrations/007_plan_du_jour_rls.sql` (RLS, bucket Storage `task-images`, grants, Realtime)
4. `supabase/migrations/008_reclamations_user_roles.sql` (multi-rôles `user_roles`, `type_travail`, sous-traitants, restes, réclamations)
5. `supabase/migrations/009_reclamations_logic.sql` (alerte responsable, vérification Restes, découpage auto Magasin/Coupe, relance 24h)
6. `supabase/migrations/010_reclamations_rls.sql` (RLS, grants et Realtime pour Patch 2)
7. `supabase/seed.sql` : supprime les données de test et charge uniquement vos **données réelles** (fiche de coupe du 09/12/2026 + restes + réclamation Patte « 60 reçus / 60 restance ») ainsi que les 9 comptes par rôle (`Tenue2026!`).

### Déploiement des Edge Functions Supabase
```bash
# 1. Synchronisation du catalogue produits Tenue Pro (proxy Shopify anti-CORS)
supabase functions deploy fetch-catalog --no-verify-jwt

# 2. (Optionnel) Bilan automatique + envoi par e-mail via Resend
supabase secrets set RESEND_API_KEY=re_votre_cle_gratuite
supabase functions deploy send-daily-report --no-verify-jwt
```
> L'envoi d'e-mail est **totalement optionnel** : sans `RESEND_API_KEY`, le bilan reste archivé en base et notifié dans l'application, et peut être partagé en 1 tap en PDF, WhatsApp ou CSV.

### Planification automatique (`pg_cron` dans Supabase)
Activez les extensions `pg_cron` et `pg_net` (**Database → Extensions**), puis exécutez dans le SQL Editor (remplacez `<PROJECT_REF>` et `<SERVICE_ROLE_KEY>`) :

```sql
-- 1. Synchronisation quotidienne du catalogue Tenue Pro à 06:00 (Africa/Tunis = 05:00 UTC)
select cron.schedule(
  'sync-catalogue-tenuepro',
  '0 5 * * *',
  $$
  select net.http_post(
    url := 'https://<PROJECT_REF>.supabase.co/functions/v1/fetch-catalog',
    headers := '{"Content-Type":"application/json","Authorization":"Bearer <SERVICE_ROLE_KEY>"}'::jsonb,
    body := '{}'::jsonb
  );
  $$
);

-- 2. Génération automatique du bilan à 17:30 (Africa/Tunis = 16:30 UTC)
select cron.schedule(
  'bilan-journalier-17h30',
  '30 16 * * 1-6',
  $$
  select generer_rapport_jour(today_tn());
  $$
);
```
*(Si vous souhaitez aussi l'envoi par e-mail à 17h30, appelez l'Edge Function `send-daily-report` via `net.http_post` à la place de `generer_rapport_jour`.)*

### Limites des offres gratuites (Free Tier)
| Service | Limite gratuite | Bonnes pratiques dans l'app |
|---|---|---|
| **Supabase Database** | 500 Mo | Tables légères ; les photos sont stockées dans Storage, jamais en base. |
| **Supabase Storage** | 1 Go / 2 Go bande passante | Compression automatique côté client (~1200 px, JPEG 82 %) avant upload dans `task-images`. |
| **Supabase Edge Functions** | 500 000 invocations / mois | `fetch-catalog` tourne 1×/jour + synchro manuelle ; résultats mis en cache dans `catalogue_produits`. |
| **Supabase Realtime** | 200 connexions simultanées | Largement suffisant pour une équipe d'atelier (5 à 30 personnes). |
| **Supabase Pause** | Pause après 7 jours sans activité | Le cron quotidien ou l'usage atelier maintient le projet actif. |
| **Render Static Site** | 100 Go bande passante / mois | Build statique léger (`jsPDF` chargé à la demande uniquement lors de l'export PDF). |
| **Resend (optionnel)** | 100 e-mails/jour · 3 000/mois | 1 e-mail bilan/jour largement dans la limite gratuite. |
- Le commercial et le magasin peuvent cocher « expédié » ; la commande passe à *terminé* quand toutes ses lignes sont expédiées.
- Alerte « retard d'expédition » : générée à l'ouverture de l'app (1 par commande, par jour, par personne) ; alerte stock : quand le stock passe sous le seuil.
- Réordonnancement de la file de coupe par boutons ▲▼ (plus fiable que le glisser-déposer sur mobile).
- Fuseau Africa/Tunis ; dates affichées JJ/MM/AAAA.
- Lighthouse PWA : manifest, service worker, icônes 192/512, thème, viewport fournis ; à mesurer sur votre URL HTTPS déployée.
- Police : Playfair Display (titres) + Poppins (texte) via Google Fonts, mises en cache par le service worker.

## Plan de test manuel
Voir [TEST_PLAN.md](TEST_PLAN.md).
