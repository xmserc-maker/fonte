// Bibliothèque d'exercices de base. muscle = groupe principal, equipment = matériel.
// type : 'weight' (charge × reps), 'bodyweight' (reps, lest optionnel), 'time' (secondes)
export const MUSCLES = [
  'Pectoraux', 'Dos', 'Épaules', 'Biceps', 'Triceps', 'Avant-bras',
  'Quadriceps', 'Ischios', 'Fessiers', 'Mollets', 'Abdos', 'Cardio', 'Corps entier'
];

export const EQUIPMENT = ['Barre', 'Haltères', 'Machine', 'Poulie', 'Poids du corps', 'Kettlebell', 'Smith', 'Élastique', 'Autre'];

const E = (name, muscle, equipment, type = 'weight') => ({ name, muscle, equipment, type });

export const BASE_EXERCISES = [
  // Pectoraux
  E('Développé couché', 'Pectoraux', 'Barre'),
  E('Développé couché haltères', 'Pectoraux', 'Haltères'),
  E('Développé incliné', 'Pectoraux', 'Barre'),
  E('Développé incliné haltères', 'Pectoraux', 'Haltères'),
  E('Développé décliné', 'Pectoraux', 'Barre'),
  E('Écarté haltères', 'Pectoraux', 'Haltères'),
  E('Écarté poulie vis-à-vis', 'Pectoraux', 'Poulie'),
  E('Pec deck', 'Pectoraux', 'Machine'),
  E('Presse pectoraux', 'Pectoraux', 'Machine'),
  E('Pompes', 'Pectoraux', 'Poids du corps', 'bodyweight'),
  E('Dips', 'Pectoraux', 'Poids du corps', 'bodyweight'),
  // Dos
  E('Soulevé de terre', 'Dos', 'Barre'),
  E('Tractions', 'Dos', 'Poids du corps', 'bodyweight'),
  E('Tractions supination', 'Dos', 'Poids du corps', 'bodyweight'),
  E('Rowing barre', 'Dos', 'Barre'),
  E('Rowing haltère un bras', 'Dos', 'Haltères'),
  E('Tirage vertical', 'Dos', 'Poulie'),
  E('Tirage horizontal', 'Dos', 'Poulie'),
  E('Rowing T-bar', 'Dos', 'Barre'),
  E('Pull-over poulie', 'Dos', 'Poulie'),
  E('Rowing machine', 'Dos', 'Machine'),
  E('Hyperextensions', 'Dos', 'Poids du corps', 'bodyweight'),
  E('Shrugs', 'Dos', 'Haltères'),
  // Épaules
  E('Développé militaire', 'Épaules', 'Barre'),
  E('Développé haltères assis', 'Épaules', 'Haltères'),
  E('Élévations latérales', 'Épaules', 'Haltères'),
  E('Élévations latérales poulie', 'Épaules', 'Poulie'),
  E('Élévations frontales', 'Épaules', 'Haltères'),
  E('Oiseau', 'Épaules', 'Haltères'),
  E('Face pull', 'Épaules', 'Poulie'),
  E('Développé Arnold', 'Épaules', 'Haltères'),
  E('Rowing menton', 'Épaules', 'Barre'),
  E('Presse épaules', 'Épaules', 'Machine'),
  // Biceps
  E('Curl barre', 'Biceps', 'Barre'),
  E('Curl haltères', 'Biceps', 'Haltères'),
  E('Curl marteau', 'Biceps', 'Haltères'),
  E('Curl incliné', 'Biceps', 'Haltères'),
  E('Curl pupitre', 'Biceps', 'Barre'),
  E('Curl poulie', 'Biceps', 'Poulie'),
  E('Curl concentré', 'Biceps', 'Haltères'),
  // Triceps
  E('Barre au front', 'Triceps', 'Barre'),
  E('Extension poulie corde', 'Triceps', 'Poulie'),
  E('Pushdown barre', 'Triceps', 'Poulie'),
  E('Extension nuque haltère', 'Triceps', 'Haltères'),
  E('Développé couché prise serrée', 'Triceps', 'Barre'),
  E('Kickback', 'Triceps', 'Haltères'),
  E('Dips banc', 'Triceps', 'Poids du corps', 'bodyweight'),
  // Avant-bras
  E('Curl poignets', 'Avant-bras', 'Barre'),
  E('Marche du fermier', 'Avant-bras', 'Haltères'),
  // Jambes
  E('Squat', 'Quadriceps', 'Barre'),
  E('Squat avant', 'Quadriceps', 'Barre'),
  E('Presse à cuisses', 'Quadriceps', 'Machine'),
  E('Hack squat', 'Quadriceps', 'Machine'),
  E('Leg extension', 'Quadriceps', 'Machine'),
  E('Fentes haltères', 'Quadriceps', 'Haltères'),
  E('Squat bulgare', 'Quadriceps', 'Haltères'),
  E('Goblet squat', 'Quadriceps', 'Kettlebell'),
  E('Soulevé de terre roumain', 'Ischios', 'Barre'),
  E('Leg curl allongé', 'Ischios', 'Machine'),
  E('Leg curl assis', 'Ischios', 'Machine'),
  E('Good morning', 'Ischios', 'Barre'),
  E('Hip thrust', 'Fessiers', 'Barre'),
  E('Abducteurs machine', 'Fessiers', 'Machine'),
  E('Kickback poulie', 'Fessiers', 'Poulie'),
  E('Mollets debout', 'Mollets', 'Machine'),
  E('Mollets assis', 'Mollets', 'Machine'),
  E('Mollets presse', 'Mollets', 'Machine'),
  // Abdos
  E('Crunch', 'Abdos', 'Poids du corps', 'bodyweight'),
  E('Relevés de jambes suspendu', 'Abdos', 'Poids du corps', 'bodyweight'),
  E('Gainage', 'Abdos', 'Poids du corps', 'time'),
  E('Crunch poulie', 'Abdos', 'Poulie'),
  E('Roue abdominale', 'Abdos', 'Autre', 'bodyweight'),
  E('Russian twist', 'Abdos', 'Poids du corps', 'bodyweight'),
  // Corps entier / cardio
  E('Kettlebell swing', 'Corps entier', 'Kettlebell'),
  E('Épaulé-jeté', 'Corps entier', 'Barre'),
  E('Arraché', 'Corps entier', 'Barre'),
  E('Burpees', 'Cardio', 'Poids du corps', 'bodyweight'),
  E('Rameur', 'Cardio', 'Machine', 'time'),
  E('Vélo', 'Cardio', 'Machine', 'time'),
  E('Tapis de course', 'Cardio', 'Machine', 'time'),
  E('Corde à sauter', 'Cardio', 'Autre', 'time')
];
