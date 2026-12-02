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

L'IA est Claude (Anthropic). Il faut une clé API :

1. Compte sur console.anthropic.com, ajout de crédit, puis **API keys → Create key**.
2. Dans l'app : ⚙️ → colle la clé → Enregistrer.

La clé est stockée uniquement dans le navigateur de l'appareil (localStorage). Elle n'est **jamais** dans les fichiers GitHub : ne l'y écris pas.
Chaque analyse consomme un peu de crédit (de l'ordre de quelques centimes, à vérifier dans ta console).

## Limites à connaître

- Une photo floue, de travers ou mal éclairée donne une lecture fausse : photographie à plat, bien éclairé, texte net.
- Le contenu est généré par IA : un QCM peut contenir une erreur. Chaque réponse est accompagnée d'une explication tirée de la leçon pour pouvoir la vérifier.
- Les leçons sont enregistrées sur l'appareil (texte uniquement, pas les photos). Vider les données du navigateur les efface.
- Cette architecture convient à un usage personnel. Pour offrir l'app à d'autres personnes sans qu'ils aient leur propre clé, il faudrait un petit serveur intermédiaire (par exemple une Cloud Function Firebase) qui garde la clé secrète.
