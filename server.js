// Serveur de développement : sert l'app (dossier public/) sur http://localhost:3100.
// En production, l'app est un site statique hébergé sur GitHub Pages, les données sur Supabase.
// Sans configuration Supabase (public/config.js vide), l'app tourne en mode local : Postgres dans le navigateur.
import express from 'express';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3100;
const app = express();
app.disable('x-powered-by');
const noCache = { setHeaders: (res, path) => res.setHeader('Cache-Control', /[\\/](ex|icons)[\\/]/.test(path) ? 'public, max-age=604800' : 'no-cache') };
app.use('/vendor/pglite', express.static(join(root, 'node_modules', '@electric-sql', 'pglite', 'dist'), noCache));
app.use(express.static(join(root, 'public'), noCache));
app.listen(PORT, () => console.log(`Fonte (dev) sur http://localhost:${PORT}`));
