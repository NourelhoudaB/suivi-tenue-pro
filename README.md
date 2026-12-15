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
     | admin@tenuepro.tn | admin |
     | responsable@tenuepro.tn | responsable (Mourad) |
     | commercial@tenuepro.tn | commercial (Sonia) |
     | matelassage@tenuepro.tn | matelassage (Karim) |
     | coupe@tenuepro.tn | coupe (Ali) |
     | etiquetage@tenuepro.tn | etiquetage (Maryem, 7 tâches de démo) |
     | semi-fini@tenuepro.tn | semi_fini (Hedi) |
     | magasin@tenuepro.tn | magasin_expedition (Nadia) |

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
- Exemple Maryem : 7 tâches = 3 étiquetage + 2 matelassage terminés + 1 en file de coupe + 1 semi-fini « Prêt » (voir `seed.sql`).
- Le % de perte est défini **par modèle et par matière** (`besoins_matiere.perte_pct`).
- Le commercial et le magasin peuvent cocher « expédié » ; la commande passe à *terminé* quand toutes ses lignes sont expédiées.
- Alerte « retard d'expédition » : générée à l'ouverture de l'app (1 par commande, par jour, par personne) ; alerte stock : quand le stock passe sous le seuil.
- Réordonnancement de la file de coupe par boutons ▲▼ (plus fiable que le glisser-déposer sur mobile).
- Fuseau Africa/Tunis ; dates affichées JJ/MM/AAAA.
- Lighthouse PWA : manifest, service worker, icônes 192/512, thème, viewport fournis ; à mesurer sur votre URL HTTPS déployée.
- Police : Playfair Display (titres) + Poppins (texte) via Google Fonts, mises en cache par le service worker.

## Plan de test manuel
Voir [TEST_PLAN.md](TEST_PLAN.md).
