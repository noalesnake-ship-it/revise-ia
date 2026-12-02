'use strict';

/* =========================================================
   RéviseIA — photo de leçon -> résumé, fiches, QCM (Claude)
   Aucune dépendance. Fournisseur au choix (Claude ou Gemini). Clé API saisie par l'utilisateur et
   gardée dans le localStorage de son appareil.
   ========================================================= */

const API_URL = 'https://api.anthropic.com/v1/messages';
const DEFAULT_MODEL = 'claude-sonnet-5-5';
const MAX_LESSONS = 30;
const MAX_PHOTOS = 6;
const VERSION = '3';

const $ = (s) => document.querySelector(s);
const str = (x) => (typeof x === 'string' ? x : '');
const arr = (x) => (Array.isArray(x) ? x : []);

const store = {
  get(k, d) {
    try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; }
  },
  set(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); }
    catch { alert("Stockage plein : supprime d'anciennes leçons."); }
  },
};

/* Création de nœuds DOM : le texte est toujours inséré en tant que texte
   (jamais en innerHTML), donc la réponse de l'IA ne peut pas injecter de HTML. */
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const kid of kids.flat()) {
    if (kid !== null && kid !== undefined && kid !== false) e.append(kid);
  }
  return e;
}
const fill = (box, ...nodes) => box.replaceChildren(...nodes.flat().filter(Boolean));

function shuffle(a) {
  a = [...a];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/* ---------- État ---------- */
let photos = [];
let current = null;   // { id, date, subject, data }
let quiz = null;
let fc = { cards: [], i: 0, flipped: false };

/* ---------- Prompts ---------- */
const SYSTEM =
  "Tu es un professeur rigoureux et pédagogue. Tu travailles UNIQUEMENT à partir de ce qui figure dans la leçon fournie : " +
  "tu n'ajoutes aucune notion absente de la leçon. Si une partie est illisible ou ambiguë, tu le signales au lieu de deviner. " +
  "Tu réponds exclusivement par un objet JSON valide, sans texte avant ou après et sans balises markdown.";

const QCM_RULES =
  "Règles des QCM : 4 choix exactement, une seule bonne réponse, champ \"bonne\" = index (0 à 3) de la bonne réponse. " +
  "Varie les types : définition, application ou calcul, piège classique, reformulation vrai/faux. " +
  "Les mauvaises réponses doivent être plausibles (erreurs fréquentes d'élèves). Jamais de choix du type « toutes les réponses » ou « aucune ». " +
  "L'explication (1 à 2 phrases) justifie la bonne réponse en renvoyant à la leçon. " +
  "Pour tout calcul, vérifie le résultat deux fois avant de l'écrire.";

function buildPrompt(subject, n, nbPhotos) {
  return `Voici ${nbPhotos} photo(s) d'une leçon${subject ? ` (${subject})` : ''}. ` +
`Lis-la attentivement (schémas, cartes mentales et encadrés compris), puis renvoie UN objet JSON avec exactement ces clés :
{
  "lisible": true ou false,
  "probleme": "si la photo est illisible ou partielle : ce qui pose problème, sinon chaîne vide",
  "titre": "titre court de la leçon",
  "transcription": "texte fidèle et complet de la leçon (formules en texte brut)",
  "resume": "résumé en 5 à 8 phrases",
  "points_cles": ["5 à 8 points à retenir"],
  "definitions": [{"terme": "", "definition": ""}],
  "exemples": [{"enonce": "", "solution": ""}],
  "fiches": [{"recto": "question courte", "verso": "réponse courte"}],
  "qcm": [{"question": "", "choix": ["", "", "", ""], "bonne": 0, "explication": ""}]
}
Consignes :
- Base-toi uniquement sur la leçon. N'invente rien.
- "fiches" : 8 à 12 cartes de révision (définitions, formules, méthodes).
- "qcm" : exactement ${n} questions. ${QCM_RULES}
- Écris les maths en texte brut (×, ÷, ², √, fractions a/b).
- Réponds en français, JSON uniquement.`;
}

/* ---------- Appel API (Claude ou Gemini) ---------- */
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models/';
const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';

const getProvider = () => (store.get('provider', 'gemini') === 'claude' ? 'claude' : 'gemini');

/* parts = [{ image: <base64 jpeg> }, { text: '...' }] — format neutre, converti selon le fournisseur */
async function askAI(parts) {
  return getProvider() === 'gemini' ? askGemini(parts) : askClaude(parts);
}

function needKey(provider) {
  const key = str(store.get(provider === 'gemini' ? 'geminiKey' : 'apiKey', '')).trim();
  if (!key) { openSettings(); throw new Error('Ajoute ta clé API dans ⚙️ Réglages.'); }
  return key;
}

async function httpJSON(url, options) {
  let res;
  try { res = await fetch(url, options); }
  catch { throw new Error("Impossible de joindre l'API (réseau ?)."); }
  if (!res.ok) {
    let msg = '';
    try { msg = (await res.json()).error.message; } catch { /* ignore */ }
    if (res.status === 401 || (res.status === 400 && /api key/i.test(msg))) msg = 'Clé API refusée. Vérifie-la dans ⚙️ Réglages.';
    if (res.status === 429) msg = 'Quota atteint ou trop de requêtes. Attends un peu puis réessaie.';
    const err = new Error(`Erreur ${res.status}${msg ? ' : ' + msg : ''}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

async function askClaude(parts) {
  const key = needKey('claude');
  const model = str(store.get('model', '')).trim() || DEFAULT_MODEL;
  const content = parts.map((p) => p.image
    ? { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: p.image } }
    : { type: 'text', text: p.text });
  const data = await httpJSON(API_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify({ model, max_tokens: 8000, system: SYSTEM, messages: [{ role: 'user', content }] }),
  });
  if (data.stop_reason === 'max_tokens') {
    throw new Error('Réponse trop longue et coupée : réessaie avec moins de QCM ou moins de photos.');
  }
  return parseJSON(arr(data.content).filter((b) => b.type === 'text').map((b) => b.text).join(''));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const GEMINI_FALLBACKS = ['gemini-3.6-flash', 'gemini-3.5-flash-lite'];

function geminiText(data) {
  if (data.promptFeedback?.blockReason) throw new Error('Contenu bloqué par Gemini (' + data.promptFeedback.blockReason + ').');
  const cand = arr(data.candidates)[0];
  if (cand?.finishReason === 'MAX_TOKENS') {
    throw new Error('Réponse trop longue et coupée : réessaie avec moins de QCM ou moins de photos.');
  }
  const text = arr(cand?.content?.parts).map((p) => str(p.text)).join('');
  if (!text) throw new Error("Gemini n'a rien renvoyé. Réessaie.");
  return text;
}

/* Gemini renvoie parfois 503 (surcharge) ou 429 : on réessaie, puis on bascule sur un autre modèle. */
async function askGemini(parts) {
  const key = needKey('gemini');
  const chosen = str(store.get('geminiModel', '')).trim() || DEFAULT_GEMINI_MODEL;
  const models = [...new Set([chosen, ...GEMINI_FALLBACKS])];
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: SYSTEM }] },
    contents: [{ role: 'user', parts: parts.map((p) => p.image ? { inline_data: { mime_type: 'image/jpeg', data: p.image } } : { text: p.text }) }],
    generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 16000 },
  });
  let lastErr;
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const data = await httpJSON(`${GEMINI_URL}${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body,
        });
        return parseJSON(geminiText(data));
      } catch (e) {
        lastErr = e;
        if (![429, 500, 503].includes(e.status)) throw e;
        setStatus(`Gemini est surchargé… nouvel essai (${model})`);
        await sleep(2000 * (attempt + 1));
      }
    }
  }
  throw new Error(lastErr.message + ' — réessaie dans quelques minutes.');
}

function parseJSON(text) {
  const a = text.indexOf('{');
  const b = text.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error("Réponse de l'IA illisible. Réessaie.");
  try { return JSON.parse(text.slice(a, b + 1)); }
  catch { throw new Error("Réponse de l'IA mal formée. Réessaie."); }
}

function normQcm(list) {
  return arr(list)
    .map((q) => ({
      question: str(q?.question),
      choix: arr(q?.choix).map(str),
      bonne: Number.isInteger(q?.bonne) ? q.bonne : -1,
      explication: str(q?.explication),
    }))
    .filter((q) => q.question && q.choix.length === 4 && q.choix.every(Boolean) && q.bonne >= 0 && q.bonne < 4);
}

function normalize(d) {
  return {
    titre: str(d?.titre) || 'Leçon',
    lisible: d?.lisible !== false,
    probleme: str(d?.probleme),
    transcription: str(d?.transcription),
    resume: str(d?.resume),
    points_cles: arr(d?.points_cles).map(str).filter(Boolean),
    definitions: arr(d?.definitions).map((x) => ({ terme: str(x?.terme), definition: str(x?.definition) })).filter((x) => x.terme && x.definition),
    exemples: arr(d?.exemples).map((x) => ({ enonce: str(x?.enonce), solution: str(x?.solution) })).filter((x) => x.enonce),
    fiches: arr(d?.fiches).map((x) => ({ recto: str(x?.recto), verso: str(x?.verso) })).filter((x) => x.recto && x.verso),
    qcm: normQcm(d?.qcm),
  };
}

/* ---------- Photos ---------- */
function fileToDataUrl(file, max = 1800) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const r = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * r);
      c.height = Math.round(img.naturalHeight * r);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Image illisible (format non supporté ?).')); };
    img.src = url;
  });
}

async function addFiles(files) {
  for (const f of files) {
    if (photos.length >= MAX_PHOTOS) { setStatus(`Maximum ${MAX_PHOTOS} photos par leçon.`, true); break; }
    try { photos.push(await fileToDataUrl(f)); } catch (e) { setStatus(e.message, true); }
  }
  renderThumbs();
}

function renderThumbs() {
  fill($('#thumbs'), photos.map((p, i) =>
    h('div', { class: 'thumb' },
      h('img', { src: p, alt: `Photo ${i + 1}` }),
      h('button', { 'aria-label': 'Retirer', onclick: () => { photos.splice(i, 1); renderThumbs(); } }, '×'))));
  $('#btnGenerate').disabled = photos.length === 0;
}

function setStatus(msg, isErr = false) {
  const s = $('#status');
  s.textContent = msg;
  s.className = isErr ? 'error' : 'hint';
}

/* ---------- Stockage des leçons ---------- */
const getLessons = () => store.get('lessons', []);
function saveLesson(l) {
  const list = getLessons().filter((x) => x.id !== l.id);
  list.unshift(l);
  store.set('lessons', list.slice(0, MAX_LESSONS));
}
function deleteLesson(id) {
  store.set('lessons', getLessons().filter((x) => x.id !== id));
  renderHistory();
}

function renderHistory() {
  const box = $('#history');
  const list = getLessons();
  if (!list.length) { fill(box, h('p', { class: 'hint' }, "Aucune leçon pour l'instant.")); return; }
  fill(box, list.map((l) =>
    h('div', { class: 'item' },
      h('button', { class: 'link', onclick: () => openLesson(l) },
        h('strong', {}, l.data.titre),
        h('small', {}, `${l.subject ? l.subject + ' · ' : ''}${new Date(l.date).toLocaleDateString('fr-FR')} · ${l.data.qcm.length} QCM`)),
      h('button', { class: 'icon', 'aria-label': 'Supprimer', onclick: () => { if (confirm('Supprimer cette leçon ?')) deleteLesson(l.id); } }, '🗑️'))));
}

/* ---------- Navigation ---------- */
function showView(id) {
  ['viewHome', 'viewLesson'].forEach((v) => $('#' + v).classList.toggle('hidden', v !== id));
  window.scrollTo(0, 0);
}
function showTab(name) {
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.pane').forEach((p) => p.classList.toggle('hidden', p.id !== 'pane-' + name));
}

function openLesson(l) {
  current = l;
  quiz = null;
  fc = { cards: [...l.data.fiches], i: 0, flipped: false };
  renderSummary();
  renderCards();
  renderQuiz();
  showView('viewLesson');
  showTab('summary');
}

/* ---------- Résumé ---------- */
function renderSummary() {
  const d = current.data;
  fill($('#pane-summary'),
    h('h2', {}, d.titre),
    d.probleme && h('p', { class: 'warn' }, '⚠️ ' + d.probleme),
    d.resume && h('p', {}, d.resume),
    d.points_cles.length > 0 && h('h3', {}, 'À retenir'),
    d.points_cles.length > 0 && h('ul', {}, d.points_cles.map((p) => h('li', {}, p))),
    d.definitions.length > 0 && h('h3', {}, 'Définitions'),
    d.definitions.length > 0 && h('dl', {}, d.definitions.flatMap((x) => [h('dt', {}, x.terme), h('dd', {}, x.definition)])),
    d.exemples.length > 0 && h('h3', {}, 'Exemples'),
    d.exemples.map((x) => h('div', { class: 'ex' },
      h('p', {}, h('strong', {}, 'Énoncé : '), x.enonce),
      x.solution && h('p', {}, h('strong', {}, 'Solution : '), x.solution))),
    h('p', { class: 'hint' }, "Résumé généré par IA à partir de ta photo : compare-le avec ta leçon en cas de doute."));
}

/* ---------- Fiches ---------- */
function renderCards() {
  const box = $('#pane-cards');
  if (!fc.cards.length) { fill(box, h('p', { class: 'hint' }, 'Pas de fiche pour cette leçon.')); return; }
  const c = fc.cards[fc.i];
  const n = fc.cards.length;
  fill(box,
    h('p', { class: 'hint' }, `Fiche ${fc.i + 1} / ${n} · touche la carte pour la retourner`),
    h('div', { class: 'flash' + (fc.flipped ? ' flipped' : ''), onclick: () => { fc.flipped = !fc.flipped; renderCards(); } },
      h('small', {}, fc.flipped ? 'Réponse' : 'Question'),
      h('p', {}, fc.flipped ? c.verso : c.recto)),
    h('div', { class: 'row' },
      h('button', { class: 'btn alt', 'aria-label': 'Précédente', onclick: () => { fc.i = (fc.i - 1 + n) % n; fc.flipped = false; renderCards(); } }, '⬅︎'),
      h('button', { class: 'btn alt', 'aria-label': 'Mélanger', onclick: () => { fc.cards = shuffle(fc.cards); fc.i = 0; fc.flipped = false; renderCards(); } }, '🔀'),
      h('button', { class: 'btn', 'aria-label': 'Suivante', onclick: () => { fc.i = (fc.i + 1) % n; fc.flipped = false; renderCards(); } }, '➡︎')));
}

/* ---------- QCM ---------- */
function prepQuestion(q) {
  return { ...q, items: shuffle(q.choix.map((t, i) => ({ t, ok: i === q.bonne }))) };
}

function startQuiz(list) {
  quiz = { qs: shuffle(list).map(prepQuestion), i: 0, score: 0, wrong: [] };
  renderQuiz();
  showTab('quiz');
}

function renderQuiz() {
  const box = $('#pane-quiz');
  if (!quiz) { renderQuizIntro(); return; }
  if (quiz.i >= quiz.qs.length) { renderResult(); return; }

  const q = quiz.qs[quiz.i];
  const last = quiz.i + 1 >= quiz.qs.length;
  const fb = h('div', { class: 'feedback hidden' });
  const next = h('button', { class: 'primary hidden', onclick: () => { quiz.i++; renderQuiz(); } }, last ? 'Voir le résultat' : 'Suivant ➜');

  const btns = q.items.map((it) => {
    const b = h('button', { class: 'choice' }, it.t);
    b._it = it;
    b.addEventListener('click', () => {
      btns.forEach((x) => { x.disabled = true; if (x._it.ok) x.classList.add('right'); });
      if (it.ok) { quiz.score++; } else { b.classList.add('wrong'); quiz.wrong.push(q); }
      fb.textContent = (it.ok ? '✅ Bonne réponse. ' : '❌ Raté. ') + q.explication;
      fb.classList.remove('hidden');
      next.classList.remove('hidden');
    });
    return b;
  });

  fill(box,
    h('div', { class: 'bar' }, h('div', { style: `width:${(quiz.i / quiz.qs.length) * 100}%` })),
    h('p', { class: 'hint' }, `Question ${quiz.i + 1} / ${quiz.qs.length}`),
    h('p', { class: 'q' }, q.question),
    btns, fb, next);
}

function renderResult() {
  const box = $('#pane-quiz');
  const total = quiz.qs.length;
  const pct = Math.round((quiz.score / total) * 100);
  const msg = pct >= 80 ? 'Très bien, tu maîtrises !' : pct >= 50 ? 'Pas mal, revois les erreurs ci-dessous.' : 'À retravailler : relis le résumé puis recommence.';
  fill(box,
    h('div', { class: 'score' }, `${quiz.score} / ${total}`),
    h('p', { style: 'text-align:center' }, msg),
    quiz.wrong.length > 0 && h('h3', {}, 'Mes erreurs'),
    quiz.wrong.map((q) => h('div', { class: 'review' },
      h('p', {}, h('strong', {}, q.question)),
      h('p', {}, '✔︎ ' + q.choix[q.bonne]),
      h('p', { class: 'hint' }, q.explication))),
    quiz.wrong.length > 0 && h('button', { class: 'primary', onclick: () => startQuiz(quiz.wrong) }, '🔁 Refaire mes erreurs'),
    h('button', { class: 'primary', onclick: () => startQuiz(current.data.qcm) }, '↻ Recommencer tout le QCM'),
    h('button', { class: 'primary', onclick: () => { quiz = null; renderQuiz(); } }, 'Retour au menu QCM'));
}

function renderQuizIntro() {
  const box = $('#pane-quiz');
  const n = current.data.qcm.length;
  const status = h('p', { class: 'hint' });
  const more = h('button', { class: 'btn alt', style: 'width:100%;margin-top:10px' }, '➕ 10 nouvelles questions (IA)');
  more.addEventListener('click', async () => {
    more.disabled = true;
    status.className = 'hint';
    status.textContent = 'Génération en cours…';
    try {
      startQuiz(await generateMore(10));
    } catch (e) {
      status.className = 'error';
      status.textContent = e.message;
      more.disabled = false;
    }
  });
  fill(box,
    h('h2', {}, 'QCM'),
    h('p', {}, `${n} question${n > 1 ? 's' : ''} disponible${n > 1 ? 's' : ''}.`),
    n > 0 && h('button', { class: 'primary', onclick: () => startQuiz(current.data.qcm) }, '▶︎ Commencer'),
    more, status);
}

async function generateMore(n) {
  const d = current.data;
  const base = d.transcription ||
    [d.resume, ...d.points_cles, ...d.definitions.map((x) => `${x.terme} : ${x.definition}`)].join('\n');
  if (!base.trim()) throw new Error("Pas de texte de leçon enregistré pour générer d'autres questions.");
  const done = d.qcm.map((q) => '- ' + q.question).join('\n');
  const raw = await askAI([{
    text: `Texte de la leçon :\n"""\n${base}\n"""\n\nQuestions déjà posées (à ne pas répéter ni reformuler) :\n${done || '(aucune)'}\n\n` +
      `Crée ${n} nouvelles questions de QCM, différentes des précédentes, uniquement à partir du texte ci-dessus. ${QCM_RULES}\n` +
      `Réponds uniquement par : {"qcm":[{"question":"","choix":["","","",""],"bonne":0,"explication":""}]}`,
  }]);
  const fresh = normQcm(raw.qcm);
  if (!fresh.length) throw new Error("L'IA n'a pas renvoyé de question exploitable. Réessaie.");
  d.qcm.push(...fresh);
  setStatus('');
  saveLesson(current);
  renderHistory();
  return fresh;
}

/* ---------- Génération principale ---------- */
async function generate() {
  const btn = $('#btnGenerate');
  btn.disabled = true;
  setStatus('Analyse en cours… (10 à 60 secondes)');
  try {
    const subject = $('#subject').value.trim();
    const n = Number($('#nbQcm').value) || 10;
    const parts = photos.map((p) => ({ image: p.split(',')[1] }));
    parts.push({ text: buildPrompt(subject, n, photos.length) });

    const data = normalize(await askAI(parts));
    if (!data.resume && !data.qcm.length && !data.fiches.length) {
      throw new Error(data.probleme || "L'IA n'a rien pu lire. Refais une photo plus nette, bien éclairée, à plat.");
    }
    const lesson = { id: Date.now(), date: new Date().toISOString(), subject, data };
    saveLesson(lesson);
    photos = [];
    renderThumbs();
    renderHistory();
    setStatus('');
    openLesson(lesson);
  } catch (e) {
    setStatus(e.message, true);
  } finally {
    btn.disabled = photos.length === 0;
  }
}

/* ---------- Réglages ---------- */
function syncSettingsLabels() {
  const g = $('#provider').value === 'gemini';
  $('#keyLabel').firstChild.textContent = g ? 'Clé API Gemini' : 'Clé API Anthropic';
  $('#apiKey').placeholder = g ? 'AIza...' : 'sk-ant-...';
  $('#model').placeholder = g ? DEFAULT_GEMINI_MODEL : DEFAULT_MODEL;
  $('#keyHelp').textContent = g
    ? 'Crée la clé sur aistudio.google.com/apikey. Elle reste uniquement sur cet appareil.'
    : 'Crée la clé sur console.anthropic.com (compte avec crédit). Elle reste uniquement sur cet appareil.';
  $('#apiKey').value = str(store.get(g ? 'geminiKey' : 'apiKey', ''));
  $('#model').value = str(store.get(g ? 'geminiModel' : 'model', ''));
}

function openSettings() {
  $('#dlgSettings h2').textContent = 'Réglages · v' + VERSION;
  $('#provider').value = getProvider();
  syncSettingsLabels();
  const dlg = $('#dlgSettings');
  if (!dlg.open) dlg.showModal();
}

/* ---------- Initialisation ---------- */
['fileCam', 'fileGal'].forEach((id) =>
  $('#' + id).addEventListener('change', async (e) => {
    await addFiles([...e.target.files]);
    e.target.value = '';
  }));
$('#btnGenerate').addEventListener('click', generate);
$('#btnBack').addEventListener('click', () => { renderHistory(); showView('viewHome'); });
document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
$('#btnSettings').addEventListener('click', openSettings);
$('#provider').addEventListener('change', syncSettingsLabels);
$('#saveSettings').addEventListener('click', () => {
  const g = $('#provider').value === 'gemini';
  store.set('provider', g ? 'gemini' : 'claude');
  store.set(g ? 'geminiKey' : 'apiKey', $('#apiKey').value.trim());
  store.set(g ? 'geminiModel' : 'model', $('#model').value.trim());
});

renderHistory();
renderThumbs();
if (!str(store.get(getProvider() === 'gemini' ? 'geminiKey' : 'apiKey', '')).trim()) openSettings();
