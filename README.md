# Fonte — le Strava de la muscu

Application mobile (PWA installable sur iPhone et Android) pour noter ses séances de musculation, suivre ses progrès et se mesurer à ses amis.

- **Site** : statique, hébergé gratuitement sur **GitHub Pages** (dossier `public/`).
- **Données et comptes** : **Supabase** (Postgres + authentification, offre gratuite).
- **Aucune donnée d'exemple** : la base démarre vide, seuls les vrais utilisateurs la remplissent.

## Mise en ligne (une seule fois)

### 1. Supabase (données + comptes)
1. Crée un compte sur [supabase.com](https://supabase.com), puis **New project** (région Europe, ex. Paris ou Francfort).
2. **SQL Editor** → **New query** → colle tout le fichier [`supabase/setup.sql`](supabase/setup.sql) → **Run**.
3. **Project Settings → API** : copie la *Project URL* et la clé *anon public* dans [`public/config.js`](public/config.js).
4. **Authentication → URL Configuration** : *Site URL* = l'adresse GitHub Pages (ex. `https://xmserc-maker.github.io/fonte/`).
5. (Conseillé) **Authentication → Providers → Email** : décoche *Confirm email* pour que les comptes soient actifs tout de suite.
   Sinon, chaque inscription reçoit un e-mail de confirmation (le service d'e-mail gratuit de Supabase est limité à quelques envois par heure).

### 2. GitHub Pages (site)
1. Crée un dépôt **public** nommé `fonte` sur GitHub.
2. Pousse ce dossier : `git remote add origin https://github.com/<toi>/fonte.git && git push -u origin main`.
3. Dans le dépôt : **Settings → Pages → Source : GitHub Actions**. Le site se publie à chaque `git push`.

## Développement sur ton PC

```bash
npm install
npm start          # http://localhost:3100
npm test           # tests de la base (vrai Postgres en mémoire)
```

Tant que `public/config.js` est vide, l'app tourne en **mode local** : le même Postgres s'exécute dans le navigateur (PGlite), les comptes et séances restent dans ce navigateur. Pratique pour essayer sans rien casser en ligne.

Après une modification de `supabase/schema.sql` ou `src/exercises.js` : `npm run build:sql` regénère `supabase/setup.sql`, à recoller dans le SQL Editor de Supabase (le script est rejouable sans perte de données).

## Fonctionnalités

**Séances types** : définis une fois tes séances (exercices, séries, objectif de répétitions, temps de repos). Ensuite un tap pour lancer : les objectifs s'affichent en grisé, tu ne notes que tes charges et répétitions.

**Carnet en direct** : colonne « précédent », ✓ qui reprend les valeurs proposées, chrono de repos automatique (bip, vibration, notification), objectif du jour (surcharge progressive), échauffement auto, supersets, RPE, séance passée, mode hors-ligne.

**Bibliothèque** : 94 exercices avec photos, consignes, conseils et carte des muscles ; exercices personnalisés.

**Progrès** : records automatiques, courbes par exercice, muscles travaillés sur 7 jours, calendrier, poids et mensurations, export CSV, import Strong / Hevy.

**Social** : amis (demandes, acceptation), messagerie temps réel réservée aux amis (privé et groupes), envoi de séances en post, **battle cards** (défi entre deux séances, comparaison et vainqueur), partage en image, fil, respects, commentaires, classement, notifications.

## Sécurité

Toutes les tables sont fermées (RLS) ; l'app passe uniquement par des fonctions qui vérifient l'utilisateur connecté (`auth.uid()`), la visibilité des séances et l'appartenance aux discussions. Seules les lectures nécessaires au temps réel sont ouvertes, et uniquement à leurs destinataires. CSP stricte, contenu utilisateur échappé à l'affichage.

## Structure

```
public/                 le site (publié tel quel)
  config.js             URL + clé publique Supabase
  js/backend.js         Supabase ou Postgres local
  js/api.js             traduction des actions de l'app en fonctions de la base
supabase/schema.sql     tables, sécurité, fonctions
supabase/setup.sql      schéma + bibliothèque d'exercices (à coller dans Supabase)
src/exercises.js        bibliothèque d'exercices (source)
test/db.test.js         tests de la base
```

Photos d'exercices : [free-exercise-db](https://github.com/yuhonas/free-exercise-db) (domaine public).
