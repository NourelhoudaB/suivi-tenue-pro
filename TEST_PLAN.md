# Plan de test manuel

Mot de passe des comptes démo : `Tenue2026!` (après `seed.sql`). Tester sur smartphone (ou mode mobile du navigateur).

## Connexion & rôles
- [ ] Page de connexion : bandeau rouge « Le détail qui fait toute la différence ✨ », mauvais mot de passe → message d'erreur.
- [ ] Chaque compte arrive sur un accueil adapté et une barre d'onglets propre à son rôle.
- [ ] Un compte inactif voit « en attente d'activation ».
- [ ] Taper manuellement `/equipe` avec un compte non admin → redirection vers l'accueil (et la RLS refuse de toute façon).

## Commercial (sonia)
- [ ] Commandes : recherche, filtres client / statut / expédié / dates ; dates au format JJ/MM/AAAA.
- [ ] Détail commande : tique-tique « Expédié » → la ligne disparaît de **À expédier**.
- [ ] Import : fichier modèle → aperçu → importer ; ligne avec quantité 0 signalée en rouge ; ré-import = commandes ignorées.
- [ ] Impossible de modifier quantité/taille d'une ligne (message d'erreur) ; seul « expédié » est modifiable.

## À expédier (nadia) – temps réel
- [ ] Ouvrir **À expédier** sur un téléphone et cocher une ligne sur un autre appareil → la liste se met à jour seule.
- [ ] Lignes en retard : encadré rouge + ⚠.

## Calcul besoin (mourad / sonia)
- [ ] Commande 2026-001 : besoins affichés, matières en pénurie en rouge (« Manque x »).
- [ ] Correction manuelle avec note (responsable) ; « Retirer » restaure le calcul ; export CSV s'ouvre dans Excel.
- [ ] Matières : modifier le stock sous le seuil → notification « Rupture » reçue.

## Production
- [ ] Karim (matelassage) : Démarrer → plis (+/−) → « Terminer » inactif tant que plis = 0 → Terminer ; l'ordre apparaît dans la file de coupe.
- [ ] Ali (coupe) : voir la file ordonnée ; Démarrer / Terminer ses ordres ; ne peut pas agir sur ceux des autres.
- [ ] Mourad : ▲▼ et priorité Haute/Normale/Basse modifient l'ordre de la file.
- [ ] Maryem (étiquetage) : Démarrer → « Générer les tickets » → Imprimer (QR) → Terminer → l'ordre passe au semi-fini.
- [ ] Hedi (semi-fini) : changer le sous-statut d'un bundle ; scanner un QR (ou saisir `OP-0009-B02`) ; tous Terminé ⇒ ordre terminé.
- [ ] Sauts interdits : (SQL) `update ordres_production set stage='coupe' …` en tant qu'ouvrier → erreur.
- [ ] Historique d'un ordre (Suivi des ordres → Historique) : qui / quand / ancien → nouveau.

## Tâches & tableau de bord
- [ ] Maryem : « Mes tâches » = 7 tâches avec compteurs par statut.
- [ ] Mourad : assigner un ordre à un membre → il reçoit une notification et le voit dans « Mes tâches ».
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

## Tests automatiques
- [ ] `npm test` : calcul besoin (perte, plusieurs modèles, override, pénurie, CSV) et import (en-têtes, dates, validation).
