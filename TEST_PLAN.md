# Plan de test manuel

Mot de passe des comptes démo : `Tenue2026!` (après `seed.sql`). Tester sur smartphone (ou mode mobile du navigateur).

## Connexion & rôles
- [ ] Page de connexion : bandeau rouge « Le détail qui fait toute la différence ✨ », mauvais mot de passe → message d'erreur.
- [ ] Chaque compte arrive sur un accueil adapté et une barre d'onglets propre à son rôle.
- [ ] Un compte inactif voit « en attente d'activation ».
- [ ] Taper manuellement `/equipe` avec un compte non admin → redirection vers l'accueil (et la RLS refuse de toute façon).

## Commercial (rôle commercial)
- [ ] Commandes : recherche, filtres client / statut / expédié / dates ; dates au format JJ/MM/AAAA.
- [ ] Détail commande : tique-tique « Expédié » → la ligne disparaît de **À expédier**.
- [ ] Import : fichier modèle → aperçu → importer ; ligne avec quantité 0 signalée en rouge ; ré-import = commandes ignorées.
- [ ] Impossible de modifier quantité/taille d'une ligne (message d'erreur) ; seul « expédié » est modifiable.

## À expédier (rôle magasin_expedition) – temps réel
- [ ] Ouvrir **À expédier** sur un téléphone et cocher une ligne sur un autre appareil → la liste se met à jour seule.
- [ ] Lignes en retard : encadré rouge + ⚠.

## Calcul besoin (rôles responsable / commercial)
- [ ] Commande 2026-001 : besoins affichés, matières en pénurie en rouge (« Manque x »).
- [ ] Correction manuelle avec note (responsable) ; « Retirer » restaure le calcul ; export CSV s'ouvre dans Excel.
- [ ] Matières : modifier le stock sous le seuil → notification « Rupture » reçue.

## Production
- [ ] Matelassage (démo) : Démarrer → plis (+/−) → « Terminer » inactif tant que plis = 0 → Terminer ; l'ordre apparaît dans la file de coupe.
- [ ] Coupe (démo) : voir la file ordonnée ; Démarrer / Terminer ses ordres ; ne peut pas agir sur ceux des autres.
- [ ] Responsable (démo) : ▲▼ et priorité Haute/Normale/Basse modifient l'ordre de la file.
- [ ] Étiquetage (démo) : Démarrer → « Générer les tickets » → Imprimer (QR) → Terminer → l'ordre passe au semi-fini.
- [ ] Semi-fini (démo) : changer le sous-statut d'un bundle ; scanner un QR (ou saisir `OP-0009-B02`) ; tous Terminé ⇒ ordre terminé.
- [ ] Sauts interdits : (SQL) `update ordres_production set stage='coupe' …` en tant qu'ouvrier → erreur.
- [ ] Historique d'un ordre (Suivi des ordres → Historique) : qui / quand / ancien → nouveau.

## Tâches & tableau de bord
- [ ] Étiquetage (démo) : « Mes tâches » = 7 tâches avec compteurs par statut.
- [ ] Responsable (démo) : assigner un ordre à un membre → il reçoit une notification et le voit dans « Mes tâches ».
- [ ] Tableau : cartes par membre, débit par étape, ordres en retard, goulot (étape avec le plus d'ordres en attente).
- [ ] Un ouvrier change un statut → le tableau du responsable se met à jour **sans rafraîchir**.

## Notifications
- [ ] Badge rouge sur « Alertes » ; tap = marqué lu ; « Tout lire ».
- [ ] Types : ordre arrivé à mon étape, ordre assigné, rupture de stock, retard d'expédition.

## Hors ligne / PWA
- [ ] Mode avion : bandeau « Hors ligne », dernières données visibles.
- [ ] Cocher un tique-tique hors ligne → « ⏳ en attente » ; au retour du réseau, synchronisé.
- [ ] Installation sur écran d'accueil (Android/iOS), lancement plein écran, icône rouge « T ».
- [ ] Lighthouse (onglet PWA / installable) ≥ 90 sur l'URL HTTPS déployée.

## Module « Plan du jour » (Traceur → Magasin)
- [ ] **Plan du jour** (admin / responsable) : choisir une date, créer une tâche **Traceur** avec tissu, laize, tailles, fichier PDF/image de tracé et image produit (Catalogue Tenue Pro ou caméra/galerie).
- [ ] Enregistrer la tâche comme modèle (« ★ Modèle ») puis la recharger ; tester « Dupliquer hier » et réordonner (glisser-déposer ou ▲ / ▼).
- [ ] **Catalogue Tenue Pro** : cliquer « ↻ Synchroniser » (après déploiement de `fetch-catalog`) ; vérifier la grille de recherche et le fallback propre vers l'upload manuel en cas d'indisponibilité.
- [ ] **Ma journée** (compte `traceur@tenuepro.tn`) : voir la tâche avec photo (zoom plein écran au clic), barre de progression, démarrer puis marquer **Terminé**.
- [ ] **Enchaînement automatique** : vérifier qu'une tâche **Matelassage** badgée « ⚡ Automatique » apparaît immédiatement en haut de la liste de `matelassage@tenuepro.tn` avec le même tissu, laize, images et référence du tracé.
- [ ] Marquer **Matelassage** Terminé (avec `nb_plis`) → vérifie la création auto de **Coupe**, puis **Étiquetage**, puis **Semi-fini**, puis **Magasin / Expédition**.
- [ ] **Blocage / Non fait** : marquer une tâche « Bloqué » avec motif obligatoire → vérifier qu'aucune tâche suivante n'est créée, et que l'alerte rouge apparaît immédiatement dans **Alertes** du responsable.
- [ ] **Règles d'enchaînement** (`/workflow`) : désactiver une règle ou changer l'assignataire par défaut → vérifier l'effet immédiat.
- [ ] **Bilan de la journée** (`/bilan`) : vérifier le taux de réalisation (%), les filtres (rôle, personne, commande), « Reporter à demain » (badge « ↻ Reporté »), et les exports **PDF**, **WhatsApp** et **CSV**.
- [ ] **Hors ligne (Ma journée)** : couper le réseau, valider une tâche + compte rendu → bandeau « en attente », puis synchronisation automatique au retour du réseau.

## Tests automatiques
- [ ] `npm test` : calcul besoin (perte, plusieurs modèles, override, pénurie, CSV), import (en-têtes, dates, validation) et enchaînement automatique / bilan (`planJour.test.ts`).
