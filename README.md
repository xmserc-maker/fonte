# Fonte — le Strava de la muscu

Application mobile (PWA installable sur iPhone et Android) pour noter ses séances de musculation, suivre ses progrès et échanger avec les autres.

## Démarrer

```bash
npm install
npm run seed     # optionnel : 6 athlètes de démo, 8 semaines de séances, discussions
npm start        # http://localhost:3100
```

Comptes de démo (après `npm run seed`) : `demo`, `lea`, `karim`, `max`, `sofia`, `tom`, mot de passe `demo1234`.

Tests : `npm test` (API complète, base en mémoire, aucun service externe).

## Fonctionnalités

**Carnet de séance en direct**
- Séance vide, depuis une routine, depuis un programme prêt à l'emploi, ou « refaire » une séance passée
- Colonne « Précédent » : tes charges et reps de la dernière fois, un tap pour les reprendre
- ✓ sur une série vide = valeurs suggérées (la charge suit la série du dessus, les reps la dernière séance)
- Types de série : normale, échauffement (exclue du volume), dégressive, jusqu'à l'échec
- Chrono de repos automatique par exercice (±15 s, passer), bip + vibration à la fin
- Exercices à la charge, au poids du corps (lest optionnel) ou à la durée ; 80 exercices + les tiens
- Notes par exercice, remplacer / déplacer / retirer, calculateur de disques
- Écran maintenu allumé, séance sauvegardée en continu : fermer l'app ne perd rien
- Hors-ligne : la séance part dans une file d'envoi et se publie au retour du réseau

**Progrès**
- Records battus détectés automatiquement (charge max, 1RM estimé, reps, durée) avec célébration
- Fiche exercice : courbes 1RM estimé / charge max / volume / reps, historique complet, charges cibles par %
- Résumé : objectif hebdo, série de semaines, volume et séances par semaine, séries par muscle, carte de régularité
- Calendrier mensuel, suivi du poids de corps, export CSV, calculateurs 1RM et disques

**Social**
- Fil « Abonnements » et « Découvrir », chargement infini
- Respect 💪, commentaires, partage d'une séance (dans une discussion ou hors de l'app)
- Profils avec stats, abonnés / abonnements, recherche et suggestions d'athlètes
- Classement de la semaine / du mois (volume, séances, temps) entre toi et ceux que tu suis
- Messagerie temps réel : discussions privées et groupes, « en train d'écrire… », séances partagées, non-lus
- Notifications (respects, commentaires, nouveaux abonnés), badges
- Visibilité par séance : tout le monde, abonnés, moi uniquement

## Sur un téléphone

Le service worker, l'installation et le maintien d'écran exigent HTTPS (sauf sur `localhost`).
Pour un vrai usage, déploie derrière HTTPS (Render, Railway, Fly.io, un VPS avec Caddy…) :
`npm start` suffit, avec `PORT` et éventuellement `DB_FILE` (chemin de la base SQLite, à mettre sur un disque persistant).

Pour un essai rapide sur le Wi-Fi local : `http://<ip-du-pc>:3100` (fonctionne, mais sans installation ni mode hors-ligne).

## Technique

- Node ≥ 22.5, Express, `ws` pour le temps réel, SQLite intégré à Node (`node:sqlite`) — aucune base à installer
- Front sans build : modules ES natifs, SVG fait main pour les graphiques
- Sécurité : CSP stricte (aucun script inline), tout contenu utilisateur échappé, mots de passe scrypt, jetons de session hachés en base, limites de débit, contrôle de visibilité côté serveur, suppression de compte

```
server.js            HTTP + WebSocket
src/app.js           API REST
src/db.js            schéma SQLite
src/exercises.js     bibliothèque d'exercices
public/js/workout.js carnet de séance, chrono, routines
public/js/views-*.js écrans (social, progrès, messagerie, compte)
scripts/seed.js      données de démo
```
