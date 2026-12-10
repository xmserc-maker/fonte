// Connexion à Supabase (base de données + comptes).
// L'URL et la clé « anon » sont publiques par conception : la sécurité est assurée côté base
// (chaque fonction vérifie l'utilisateur connecté, les tables sont fermées).
// Laisse vide pour le mode local (essais sur ton PC, données dans le navigateur uniquement).
export const SUPABASE_URL = 'https://luudqatcyghszufwukmo.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_D8l6_14PYtk5JrwPythpHw_CPI01MMX';
