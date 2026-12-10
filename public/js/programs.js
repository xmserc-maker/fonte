// Modèles de séances prêts à l'emploi (on peut les copier dans « Mes séances types »)
// [exercice, séries, reps]
export const PROGRAMS = [
  { name: 'Push (pecs, épaules, triceps)', level: 'Intermédiaire', desc: 'Jour « pousser » du PPL', ex: [['Développé couché', 4, 8], ['Développé incliné haltères', 3, 10], ['Développé militaire', 3, 8], ['Élévations latérales', 3, 15], ['Extension poulie corde', 3, 12], ['Dips', 2, 10]] },
  { name: 'Pull (dos, biceps)', level: 'Intermédiaire', desc: 'Jour « tirer » du PPL', ex: [['Tractions', 4, 8], ['Rowing barre', 4, 8], ['Tirage horizontal', 3, 12], ['Face pull', 3, 15], ['Curl haltères', 3, 12], ['Curl marteau', 2, 12]] },
  { name: 'Jambes', level: 'Intermédiaire', desc: 'Jour jambes du PPL', ex: [['Squat', 4, 6], ['Soulevé de terre roumain', 3, 8], ['Presse à cuisses', 3, 12], ['Leg curl assis', 3, 12], ['Leg extension', 2, 15], ['Mollets debout', 4, 15]] },
  { name: 'Haut du corps', level: 'Tous niveaux', desc: 'Programme haut / bas, 4 séances par semaine', ex: [['Développé couché', 4, 6], ['Rowing barre', 4, 8], ['Développé haltères assis', 3, 10], ['Tirage vertical', 3, 10], ['Curl barre', 2, 12], ['Barre au front', 2, 12]] },
  { name: 'Bas du corps', level: 'Tous niveaux', desc: 'Programme haut / bas, 4 séances par semaine', ex: [['Squat', 4, 6], ['Soulevé de terre roumain', 3, 8], ['Fentes haltères', 3, 10], ['Leg curl allongé', 3, 12], ['Mollets assis', 4, 15], ['Gainage', 3, 0]] },
  { name: '5×5 — séance A', level: 'Débutant', desc: 'Force pure, 3 fois par semaine en alternant A et B. +2,5 kg à chaque séance réussie.', ex: [['Squat', 5, 5], ['Développé couché', 5, 5], ['Rowing barre', 5, 5]] },
  { name: '5×5 — séance B', level: 'Débutant', desc: 'À alterner avec la séance A.', ex: [['Squat', 5, 5], ['Développé militaire', 5, 5], ['Soulevé de terre', 1, 5]] },
  { name: 'Full body débutant', level: 'Débutant', desc: 'Tout le corps, 3 fois par semaine. Idéal pour démarrer.', ex: [['Goblet squat', 3, 10], ['Développé couché haltères', 3, 10], ['Tirage vertical', 3, 10], ['Presse épaules', 3, 12], ['Pont fessier', 3, 15], ['Gainage', 3, 0]] },
  { name: 'Full body machines', level: 'Débutant', desc: 'Uniquement des machines guidées : simple et sûr.', ex: [['Presse à cuisses', 3, 12], ['Presse pectoraux', 3, 12], ['Rowing machine', 3, 12], ['Presse épaules', 3, 12], ['Leg curl assis', 3, 12], ['Crunch poulie', 3, 15]] },
  { name: 'Bras', level: 'Tous niveaux', desc: 'Biceps et triceps en supersets.', ex: [['Curl barre', 3, 10], ['Barre au front', 3, 10], ['Curl incliné', 3, 12], ['Extension poulie corde', 3, 12], ['Curl marteau', 2, 15], ['Kickback', 2, 15]], supersets: true },
  { name: 'Fessiers', level: 'Tous niveaux', desc: 'Spécial fessiers et ischios.', ex: [['Hip thrust', 4, 10], ['Squat bulgare', 3, 10], ['Soulevé de terre roumain', 3, 10], ['Abducteurs machine', 3, 15], ['Kickback poulie', 3, 15]] },
  { name: 'Abdos express', level: 'Tous niveaux', desc: '15 minutes en fin de séance.', ex: [['Relevés de jambes suspendu', 3, 12], ['Crunch poulie', 3, 15], ['Gainage', 3, 0], ['Gainage latéral', 2, 0]] }
];
