# RéviseIA

Photographie ta leçon → Claude la lit → résumé, fiches de révision et QCM.
Application 100 % statique (HTML/CSS/JS), sans serveur, hébergeable sur GitHub Pages.

## Fichiers

- `index.html` : l'interface
- `style.css` : le style (mobile d'abord, mode sombre automatique)
- `app.js` : toute la logique (photos, appel à l'API, fiches, QCM)
- `manifest.json`, `icon-192.png`, `icon-512.png`, `icon-180.png` : pour installer l'app sur l'écran d'accueil

## Mise en ligne (GitHub Pages)

1. Sur github.com : **New repository** (ex. `revise-ia`), public.
2. **Add file → Upload files** : envoie tous les fichiers de ce dossier, puis **Commit changes**.
3. **Settings → Pages** : *Source* = *Deploy from a branch*, branche `main`, dossier `/ (root)` → **Save**.
4. Après 1 à 2 minutes, l'app est sur `https://TON-PSEUDO.github.io/revise-ia/`.
5. Sur iPhone : Safari → Partager → **Sur l'écran d'accueil**.

## Clé API

L'IA est au choix : **Google Gemini** ou **Claude (Anthropic)**.

- Gemini : crée une clé sur aistudio.google.com/apikey (modèle par défaut `gemini-3.8-flash`).
- Claude : compte sur console.anthropic.com, ajout de crédit, puis *API keys → Create key* (modèle par défaut `claude-sonnet-5-5`).

Dans l'app : ⚙️ → choisis le fournisseur → colle la clé → Enregistrer.
La clé est stockée uniquement dans le navigateur de l'appareil (localStorage). Elle n'est **jamais** dans les fichiers GitHub : ne l'y écris pas.
Vérifie les quotas et tarifs de ton fournisseur dans sa console.

## Limites à connaître

- Une photo floue, de travers ou mal éclairée donne une lecture fausse : photographie à plat, bien éclairé, texte net.
- Le contenu est généré par IA : un QCM peut contenir une erreur. Chaque réponse est accompagnée d'une explication tirée de la leçon pour pouvoir la vérifier.
- Les leçons sont enregistrées sur l'appareil (texte uniquement, pas les photos). Vider les données du navigateur les efface.
- Cette architecture convient à un usage personnel. Pour offrir l'app à d'autres personnes sans qu'ils aient leur propre clé, il faudrait un petit serveur intermédiaire (par exemple une Cloud Function Firebase) qui garde la clé secrète.
