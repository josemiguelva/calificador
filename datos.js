/* =====================================================================
   datos.js — núcleo compartido por el Calificador, el Banco y el Generador
   (almacenamiento, catálogos, códigos de pregunta, texto enriquecido y notación química)
   Desarrollado por JMV
   ===================================================================== */
const CJ = {};
CJ.esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
CJ.uid = () => 'q_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
try { CJ.bc = new BroadcastChannel('calificador'); } catch (e) { CJ.bc = null; }
CJ.changed = () => { if (typeof syncSoon === 'function') syncSoon(); else if (CJ.bc) CJ.bc.postMessage({ t: 'changed' }); if (typeof autoPublishSoon === 'function') autoPublishSoon(); };

/* ---------------- almacenamiento (IndexedDB) ---------------- */
const DB = (() => {
  let db; const V = 3;
  const SYNCED = { exams: 'examId', courses: 'id', scans: 'id', bank: 'id' };
  const make = d => {
    const has = n => d.objectStoreNames.contains(n);
    if (!has('exams')) d.createObjectStore('exams', { keyPath: 'examId' });
    if (!has('courses')) d.createObjectStore('courses', { keyPath: 'id' });
    if (!has('scans')) { const s = d.createObjectStore('scans', { keyPath: 'id' }); s.createIndex('exam', 'examId'); }
    if (!has('blobs')) d.createObjectStore('blobs');
    if (!has('meta')) d.createObjectStore('meta');
    if (!has('bank')) d.createObjectStore('bank', { keyPath: 'id' });
  };
  const open = () => new Promise((res, rej) => {
    const r = indexedDB.open('calificador-jmv', V);
    r.onupgradeneeded = () => make(r.result);
    r.onblocked = () => alert('Cierra las otras pestañas del Calificador (o recárgalas) para actualizar los datos.');
    r.onsuccess = () => { db = r.result; db.onversionchange = () => { db.close(); location.reload(); }; res(); };
    r.onerror = () => rej(r.error);
  });
  const tx = (store, mode, fn) => new Promise((res, rej) => { const t = db.transaction(store, mode), s = t.objectStore(store); const r = fn(s); t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error); });
  const tomb = async (store, keys) => {
    const tb = (await tx('meta', 'readonly', s => s.get('tomb'))) || {}; tb[store] = tb[store] || {};
    for (const k of keys) {
      if (store === 'scans') { const old = await tx('scans', 'readonly', s => s.get(k)); tb[store][k] = { ts: Date.now(), ex: old ? old.examId : null }; }
      else tb[store][k] = Date.now();
    }
    await tx('meta', 'readwrite', s => s.put(tb, 'tomb'));
  };
  return {
    open,
    all: store => tx(store, 'readonly', s => s.getAll()),
    get: (store, k) => tx(store, 'readonly', s => s.get(k)),
    keys: store => tx(store, 'readonly', s => s.getAllKeys()),
    byExam: examId => tx('scans', 'readonly', s => s.index('exam').getAll(examId)),
    // put/del marcan el cambio para sincronizar; putRaw/delRaw no (los usa la sincronización)
    put: async (store, v, k) => { if (SYNCED[store]) v.upd = Date.now(); const r = await tx(store, 'readwrite', s => k === undefined ? s.put(v) : s.put(v, k)); if (SYNCED[store]) CJ.changed(); return r; },
    putMany: async (store, arr) => { const now = Date.now(); await tx(store, 'readwrite', s => { arr.forEach(v => { if (SYNCED[store]) v.upd = now; s.put(v); }); }); if (SYNCED[store]) CJ.changed(); },
    putRaw: (store, v, k) => tx(store, 'readwrite', s => k === undefined ? s.put(v) : s.put(v, k)),
    del: async (store, k) => { if (SYNCED[store]) await tomb(store, [k]); const r = await tx(store, 'readwrite', s => s.delete(k)); if (SYNCED[store]) CJ.changed(); return r; },
    delMany: async (store, ks) => { if (SYNCED[store]) await tomb(store, ks); await tx(store, 'readwrite', s => ks.forEach(k => s.delete(k))); if (SYNCED[store]) CJ.changed(); },
    delRaw: (store, k) => tx(store, 'readwrite', s => s.delete(k)),
  };
})();

/* ---------------- catálogos del banco (sincronizados) ---------------- */
CJ.DEF_CURSOS = [['BBA', 'Bioquímica Básica'], ['LPB', 'Lab. Principios de Bioquímica'], ['LBB', 'Lab. Bioquímica Básica'], ['PB', 'Principios de Bioquímica'],
  ['BQC', 'Bioquímica (Química y Farmacia)'], ['MIC', 'Microbiología'], ['BMM', 'Biología Molecular'], ['LBM', 'Lab. Biología Molecular'], ['LMB', 'Lab. Microbiología'],
  ['QVR', 'Química Verde'], ['QB', 'Química Básica'], ['PQB', 'Principios de Química'], ['LQB', 'Lab. Química Básica'], ['LPQ', 'Lab. Principios de Química']].map(([code, name]) => ({ code, name }));
CJ.DEF_FIELDS = [
  { key: 'practica', label: 'Práctica', type: 'texto' },
  { key: 'fuente', label: 'Fuente', type: 'texto' },
  { key: 'bloom', label: 'Nivel de Bloom', type: 'lista', options: ['Recordar', 'Comprender', 'Aplicar', 'Analizar', 'Evaluar', 'Crear'] },
  { key: 'profesora', label: 'Profesor(a)', type: 'lista', options: [] },
];
CJ.DIF = { '1': 'Fácil', '2': 'Media', '3': 'Difícil' };
CJ.ESTADOS = { lista: 'Lista', revisar: 'Para revisar', borrador: 'Borrador', retirada: 'Retirada' };
CJ.getBankMeta = async () => {
  const m = (await DB.get('meta', 'bankmeta')) || {};
  m.cursos = m.cursos || CJ.DEF_CURSOS.map(c => ({ ...c })); m.temas = m.temas || []; m.fields = m.fields || CJ.DEF_FIELDS.map(f => ({ ...f, options: f.options ? f.options.slice() : undefined }));
  m.views = m.views || []; m.specs = m.specs || []; m.upd = m.upd || 0; return m;
};
CJ.saveBankMeta = async m => { m.upd = Date.now(); await DB.putRaw('meta', m, 'bankmeta'); CJ.changed(); };
const _cj_deacc = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '');
CJ.deacc = _cj_deacc;
/* código de 3 letras para un tema nuevo (Enzimas → ENZ), sin repetir */
CJ.temaCode = (meta, name) => {
  name = String(name || '').trim(); if (!name) return 'GEN';
  const ex = meta.temas.find(t => t.name.toLowerCase() === name.toLowerCase()); if (ex) return ex.code;
  const used = new Set(meta.temas.map(t => t.code));
  const w = _cj_deacc(name).toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter(x => x && !['DE', 'LA', 'EL', 'LOS', 'LAS', 'Y', 'DEL', 'EN'].includes(x));
  const cands = [];
  if (w.length >= 3) cands.push(w[0][0] + w[1][0] + w[2][0]);
  if (w.length >= 2) cands.push(w[0].slice(0, 2) + w[1][0], w[0][0] + w[1].slice(0, 2));
  if (w[0]) { cands.push(w[0].slice(0, 3)); const cons = w[0][0] + w[0].slice(1).replace(/[AEIOU]/g, ''); if (cons.length >= 3) cands.push(cons.slice(0, 3)); }
  let code = cands.find(c => c.length >= 2 && !used.has(c));
  for (let i = 2; !code && i < 100; i++) { const c = (w[0] || 'TEM').slice(0, 2) + i; if (!used.has(c)) code = c; }
  meta.temas.push({ name, code }); return code;
};
CJ.cursoCode = (meta, v) => {   // acepta código o nombre; si no existe, lo crea
  v = String(v || '').trim(); if (!v) return '';
  const c = meta.cursos.find(x => x.code.toLowerCase() === v.toLowerCase() || x.name.toLowerCase() === v.toLowerCase() || _cj_deacc(x.name).toLowerCase() === _cj_deacc(v).toLowerCase());
  if (c) return c.code;
  const used = new Set(meta.cursos.map(x => x.code)), w = _cj_deacc(v).toUpperCase().replace(/[^A-Z ]/g, ' ').split(/\s+/).filter(x => x && !['DE', 'LA', 'Y', 'DEL', 'LAB'].includes(x));
  const lab = /^lab/i.test(v) ? 'L' : '';
  let code = (lab + w.map(x => x[0]).join('')).slice(0, 3);
  if (code.length < 2) code = _cj_deacc(v).toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3) || 'CUR';
  let k = code, i = 2; while (used.has(k)) k = code.slice(0, 2) + i++;
  meta.cursos.push({ code: k, name: v }); return k;
};
CJ.cursoName = (meta, code) => (meta.cursos.find(c => c.code === code) || {}).name || code || '';
/* código legible CURSO-TEMA-0001 (consecutivo por pareja curso-tema) */
CJ.isTempCode = c => !c || /^GEN-|-GEN-/.test(c);
CJ.assignCode = (meta, bank, q, force) => {
  const pre = `${q.curso || 'GEN'}-${q.tema ? CJ.temaCode(meta, q.tema) : 'GEN'}-`;
  if (!force && q.code && (!CJ.isTempCode(q.code) || q.code.startsWith(pre))) return false;   // el código es la identidad: no cambia
  meta.seq = meta.seq || {};
  let max = meta.seq[pre] || 0; bank.forEach(b => { if (b !== q && b.code && b.code.startsWith(pre)) { const n = parseInt(b.code.slice(pre.length), 10); if (n > max) max = n; } });
  (meta.deleted || []).forEach(x => { if (x.code && x.code.startsWith(pre)) { const n = parseInt(x.code.slice(pre.length), 10); if (n > max) max = n; } });
  if (q.code) { q.codes = q.codes || []; if (!q.codes.includes(q.code)) q.codes.push(q.code); }
  meta.seq[pre] = max + 1; q.code = pre + String(max + 1).padStart(4, '0'); return true;
};
/* una pregunta tiene un curso de origen (en su código) y puede compartirse con otros */
CJ.cursosOf = q => [...new Set([q.curso, ...(q.cursos || [])].filter(Boolean))];
CJ.inCurso = (q, c) => c === '∅' ? !q.curso && !(q.cursos || []).length : q.curso === c || (q.cursos || []).includes(c);
CJ.shareCurso = (q, c) => { if (!c) return; if (!q.curso) { q.curso = c; return; } if (q.curso !== c && !(q.cursos || []).includes(c)) q.cursos = [...(q.cursos || []), c]; };
CJ.unshareCurso = (q, c) => { q.cursos = (q.cursos || []).filter(x => x !== c); if (!q.cursos.length) delete q.cursos; };
/* normaliza una pregunta al modelo v2 */
CJ.LET = 'ABCDEFGHIJ';
CJ.normQ = (q, meta) => {
  if (!q || !String(q.question || '').trim()) return null;
  const alts = (q.alternatives || []).filter(a => a && String(a.text || '').trim());
  const cl = Array.isArray(q.corrects) && q.corrects.length ? q.corrects : (q.correctAnswer ? [q.correctAnswer] : []);
  const cT = cl.map(L => (q.alternatives.find(a => a && a.letter === L) || {}).text).filter(x => x != null).map(x => String(x).trim());
  const al = alts.map((a, i) => ({ letter: CJ.LET[i], text: String(a.text).trim() }));
  const corrects = al.filter(a => cT.includes(a.text)).map(a => a.letter);
  const n = { ...q, id: q.id || CJ.uid(), question: String(q.question).trim(), alternatives: al, corrects, correctAnswer: corrects[0] || null, fixed: !!q.fixed,
    estado: q.estado || 'lista', fields: q.fields || {}, tags: q.tags || [], created: q.created || new Date().toISOString() };
  if (meta && n.curso) n.curso = CJ.cursoCode(meta, n.curso);
  if (meta && n.cursos) { n.cursos = [...new Set((Array.isArray(n.cursos) ? n.cursos : String(n.cursos).split(/[,;\s]+/)).map(c => CJ.cursoCode(meta, c)).filter(c => c && c !== n.curso))]; if (!n.cursos.length) delete n.cursos; }
  if (n.dif) n.dif = CJ.difCode(n.dif);
  ['area', 'tema', 'banco'].forEach(k => { if (n[k] != null) n[k] = String(n[k]).trim(); if (!n[k]) delete n[k]; });
  return n;
};
CJ.difCode = v => { const s = _cj_deacc(v).toLowerCase(); return /^1|facil|baja|easy/.test(s) ? '1' : /^3|dificil|alta|hard/.test(s) ? '3' : /^2|media|medio|intermedia/.test(s) ? '2' : ''; };
/* el banco pasó de localStorage (versiones anteriores) a IndexedDB */
CJ.migrateBank = async () => {
  if (localStorage.getItem('cal_bank_mig')) return 0;
  let old = []; try { old = JSON.parse(localStorage.getItem('quizfusion_bank_v1') || '[]'); } catch (e) {}
  localStorage.setItem('cal_bank_mig', '1');
  if (!old.length) return 0;
  const meta = await CJ.getBankMeta(), have = new Set(await DB.keys('bank')), out = [];
  const bank = await DB.all('bank');
  for (const q of old) { if (have.has(q.id)) continue; const n = CJ.normQ(q, meta); if (!n) continue; n.upd = q.upd || Date.now(); bank.push(n); CJ.assignCode(meta, bank, n); out.push(n); }
  for (const n of out) await DB.putRaw('bank', n);
  await CJ.saveBankMeta(meta);
  localStorage.setItem('quizfusion_bank_v1_respaldo', localStorage.getItem('quizfusion_bank_v1')); localStorage.removeItem('quizfusion_bank_v1');
  CJ.changed(); return out.length;
};
CJ.usable = q => !q.trash && q.estado !== 'retirada' && q.estado !== 'borrador';
CJ.cart = { get: () => { try { return JSON.parse(localStorage.getItem('cal_cart') || '[]'); } catch (e) { return []; } }, set: a => { localStorage.setItem('cal_cart', JSON.stringify([...new Set(a)])); if (CJ.bc) CJ.bc.postMessage({ t: 'cart' }); } };

/* ---------------- imágenes de las preguntas ----------------
   Marcado: ![w50](img:ID) (w25, w50, w75, w100 = % del ancho). La imagen se guarda aparte (cifrada en Dropbox). */
CJ.IMG_RE = /!\[(w\d{2,3})?\]\(img:([\w-]+)\)/g;
CJ.imgURL = {};
CJ.imgIds = t => [...String(t || '').matchAll(CJ.IMG_RE)].map(m => m[2]);
CJ.qImgIds = q => [...new Set([q.question, ...(q.alternatives || []).map(a => a.text), q.explicacion].flatMap(CJ.imgIds))];
const _cj_sniff = u8 => u8[0] === 0x89 ? 'image/png' : u8[0] === 0xFF ? 'image/jpeg' : u8[8] === 0x57 && u8[9] === 0x45 ? 'image/webp' : u8[0] === 0x47 ? 'image/gif' : 'image/png';
CJ.imgBlob = async id => {
  let b = await DB.get('blobs', 'qimg:' + id); if (b) return b;
  try { if (window.top !== window && typeof window.top.fetchQImg === 'function') { b = await window.top.fetchQImg(id); if (b) return b; } } catch (e) {}
  if (typeof fetchQImg === 'function') return fetchQImg(id);
  if (!CJ.bc) return null;
  return new Promise(res => {   // otra pestaña con el Calificador abierto la trae de Dropbox
    const h = ev => { if (ev.data && ev.data.t === 'img' && ev.data.id === id) { CJ.bc.removeEventListener('message', h); DB.get('blobs', 'qimg:' + id).then(res); } };
    CJ.bc.addEventListener('message', h); CJ.bc.postMessage({ t: 'needimg', id }); setTimeout(() => { CJ.bc.removeEventListener('message', h); res(null); }, 8000);
  });
};
CJ.loadImgs = async ids => { for (const id of ids) { if (CJ.imgURL[id]) continue; const b = await CJ.imgBlob(id); if (b) CJ.imgURL[id] = URL.createObjectURL(b); } };
CJ.hydrate = async root => {
  const ims = [...root.querySelectorAll('img[data-img]')].filter(i => !i.getAttribute('src'));
  if (!ims.length) return; await CJ.loadImgs([...new Set(ims.map(i => i.dataset.img))]);
  ims.forEach(i => { if (CJ.imgURL[i.dataset.img]) i.src = CJ.imgURL[i.dataset.img]; else i.alt = '[imagen no disponible]'; });
  await Promise.all(ims.map(i => i.decode ? i.decode().catch(() => {}) : 0));
};
CJ.saveImage = async file => {   // reduce, guarda y deja en cola para subir; devuelve el ID
  const bmp = await createImageBitmap(file), sc = Math.min(1, 1400 / Math.max(bmp.width, bmp.height));
  const cv = document.createElement('canvas'); cv.width = Math.round(bmp.width * sc); cv.height = Math.round(bmp.height * sc);
  const cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(bmp, 0, 0, cv.width, cv.height);
  let blob = await new Promise(r => cv.toBlob(r, 'image/webp', 0.86)); if (!blob || blob.type !== 'image/webp') blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.88));
  const id = 'i' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  await DB.putRaw('blobs', blob, 'qimg:' + id); CJ.imgURL[id] = URL.createObjectURL(blob);
  const q = (await DB.get('meta', 'qimgq')) || []; q.push(id); await DB.putRaw('meta', q, 'qimgq'); CJ.changed();
  return id;
};
CJ.blobType = u8 => _cj_sniff(u8);
/* borra las imágenes que ya no usa ninguna pregunta del banco ni ningún examen */
CJ.gcImages = async () => {
  const keys = (await DB.keys('blobs')).filter(k => String(k).startsWith('qimg:')); if (!keys.length) return 0;
  const used = new Set(); (await DB.all('bank')).forEach(q => CJ.qImgIds(q).forEach(i => used.add(i)));
  (await DB.all('exams')).forEach(e => CJ.imgIds(JSON.stringify(e.pkg.questions || {})).forEach(i => used.add(i)));
  const dead = keys.filter(k => !used.has(k.slice(5)));
  if (!dead.length) return 0;
  for (const k of dead) await DB.delRaw('blobs', k);
  const dq = (await DB.get('meta', 'delq')) || []; dead.forEach(k => dq.push('imagenes/' + k.slice(5) + '.enc')); await DB.putRaw('meta', dq, 'delq'); CJ.changed();
  return dead.length;
};

/* ---------------- texto enriquecido ----------------
   **negrita**  *cursiva*  _{subíndice}  ^{superíndice}  $ecuación LaTeX$ (con \ce{} de química)  $$ecuación en bloque$$ */
const _cj_SUB = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉', '+': '₊', '-': '₋', '−': '₋', '=': '₌', '(': '₍', ')': '₎' };
const _cj_SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '+': '⁺', '-': '⁻', '−': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', n: 'ⁿ', i: 'ⁱ' };
CJ.toSub = s => [...String(s)].every(c => _cj_SUB[c]) ? [...String(s)].map(c => _cj_SUB[c]).join('') : null;
CJ.toSup = s => [...String(s)].every(c => _cj_SUP[c]) ? [...String(s)].map(c => _cj_SUP[c]).join('') : null;
CJ.splitMath = s => String(s ?? '').split(/(\$\$[\s\S]+?\$\$|(?<!\\)\$[^$\n]+?(?<!\\)\$)/);
const _cj_kcache = new Map();
CJ.tex = (tex, display) => {
  const k = (display ? 'D' : 'I') + tex; if (_cj_kcache.has(k)) return _cj_kcache.get(k);
  let h; try { h = window.katex ? katex.renderToString(tex, { throwOnError: false, displayMode: !!display, output: 'html', strict: 'ignore' }) : CJ.esc(tex); } catch (e) { h = `<span style="color:#b42318">${CJ.esc(tex)}</span>`; }
  if (_cj_kcache.size > 3000) _cj_kcache.clear(); _cj_kcache.set(k, h); return h;
};
CJ.inline = t => CJ.esc(t)
  .replace(CJ.IMG_RE, (m, w, id) => `<img class="qimg" data-img="${id}" ${CJ.imgURL[id] ? `src="${CJ.imgURL[id]}"` : ''} style="width:${w ? w.slice(1) : 50}%;max-width:100%;display:block;margin:3px 0" alt="">`)
  .replace(/\\\$/g, '$')
  .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
  .replace(/(?<![\w*])\*(?!\s)([^*\n]+?)(?<!\s)\*(?![\w*])/g, '<i>$1</i>')
  .replace(/_\{([^}]*)\}/g, '<sub>$1</sub>').replace(/\^\{([^}]*)\}/g, '<sup>$1</sup>')
  .replace(/\n/g, '<br>');
CJ.rich = s => CJ.splitMath(s).map((p, i) => i % 2 ? (p.startsWith('$$') ? CJ.tex(p.slice(2, -2), true) : CJ.tex(p.slice(1, -1), false)) : CJ.inline(p)).join('');
/* texto plano legible (listas, CSV, Aiken) */
CJ.texPlain = t => { let x = t, prev; do { prev = x; x = x.replace(/\\ce\{([^{}]*)\}/g, '$1').replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, '($1)/($2)').replace(/\{([^{}]*)\}_\{([^{}]*)\}/g, (m, a, b) => a + (CJ.toSub(b) || '_' + b)).replace(/_\{([^{}]*)\}/g, (m, b) => CJ.toSub(b) || '_' + b).replace(/\^\{([^{}]*)\}/g, (m, b) => CJ.toSup(b) || '^' + b).replace(/(?<!\\frac)(?<!\})\{([^{}]*)\}(?!\{)/g, '$1'); } while (x !== prev); return x; };
CJ.plain = s => CJ.splitMath(s).map((p, i) => i % 2 ? CJ.sciConvert(CJ.texPlain(p.replace(/^\$+|\$+$/g, '')).replace(/\\([a-zA-Z]+)/g, (m, w) => ({ alpha: 'α', beta: 'β', gamma: 'γ', Delta: 'Δ', delta: 'δ', mu: 'µ', pm: '±', times: '×', cdot: '·', to: '→', rightarrow: '→', rightleftharpoons: '⇌', leq: '≤', geq: '≥', infty: '∞', circ: '°' }[w] || m)).replace(/[{}]/g, '')) : p
  .replace(CJ.IMG_RE, '[imagen]').replace(/\*\*(.+?)\*\*/g, '$1').replace(/_\{([^}]*)\}/g, (m, x) => CJ.toSub(x) || '_' + x).replace(/\^\{([^}]*)\}/g, (m, x) => CJ.toSup(x) || '^' + x)).join('');

/* ---------------- conversor de notación química y científica ----------------
   Devuelve una lista de cambios propuestos (para revisar y aceptar) sin tocar lo que está entre $…$ */
const _cj_ELEM = new Set('H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am'.split(' '));
const _cj_NOT_BEFORE = /(vitamina|vitamin|complejo|grupo|tipo|clase|fase|forma|pregunta|tabla|figura|anexo|secci[oó]n|punto|[ií]tem|letra|opci[oó]n|columna|fila|v[ií]a|nivel|cepa|l[ií]nea|cap[ií]tulo|p[aá]gina|modelo|versi[oó]n|serie|lote|sala|aula|edificio)\s*$/i;
const _cj_SCI_RE = new RegExp([
  String.raw`(?<sci>(?<![\w.,])\d+(?:[.,]\d+)?\s*[xX×*·]\s*10\s*(?:\^|[eE])\s*\(?[-+−]?\d+\)?|(?<![\w.,])\d+(?:[.,]\d+)?[eE][-+−]?\d+(?![\w]))`,
  String.raw`(?<arr><=+>|<-+>|<-{1,2}(?![-=>])|(?<![<-])-{1,2}>|(?<![<=])={1,2}>)`,
  String.raw`(?<cmp>\+\/-|(?<![<=])>=|<=(?!>)|!=|~=)`,
  String.raw`(?<pow>\^\(?([-+−]?\d+[+\-−]?)\)?(?![\w{]))`,
  String.raw`(?<chem>(?<![A-Za-z0-9_^{])(\d*)((?:[A-Z][a-z]?\d*|\((?:[A-Z][a-z]?\d*)+\)\d*)+)(?![a-z])(?:\s(\d)([+\-−])(?![\w\d])|(\d*[+\-−]{1,3})(?![\w(>\-=]))?)`,
  String.raw`(?<mic>\bu(?=(?:L|M|mol|g|m|mL|mM|M)\b))`,
  String.raw`(?<deg>(?<=\d\s?)(?:º|o)C\b|\bdeg\s?C\b)`,
  String.raw`(?<gr>\b(?:[Dd]elta|alfa|alpha|beta|gamma|lambda)\b)`,
].join('|'), 'g');
const _cj_GR = { delta: 'Δ', Delta: 'Δ', alfa: 'α', alpha: 'α', beta: 'β', gamma: 'γ', lambda: 'λ' };
const _cj_ARR = s => /^<=+>$/.test(s) ? '⇌' : /^<-+>$/.test(s) ? '↔' : /^<-/.test(s) ? '←' : /^-+>$/.test(s) ? '→' : '⇒';
const _cj_sup = s => CJ.toSup(s.replace(/−/g, '-')) || ('^{' + s + '}');
const _cj_sub = s => CJ.toSub(s) || ('_{' + s + '}');
function _cj_chemFix(m, coef, body, spD, spS, att) {
  const els = body.match(/[A-Z][a-z]?/g) || [];
  if (!els.every(e => _cj_ELEM.has(e))) return null;
  const hasDigit = /\d/.test(body), charge = spD ? spD + spS : att;
  if (!hasDigit && !charge) return null;
  if (!hasDigit && charge && els.length > 1 && !/^\d*[+\-−]{1,3}$/.test(charge)) return null;
  if (charge && /^[+\-−]{1,3}$/.test(charge) && !spD && (body.match(/[A-Z]/g) || []).length > 1 && /[A-Z][a-z]?\d\d$/.test(body) && /O\d\d$|O\d\d$/.test(body)) {   // SO42- → SO₄²⁻ (oxianión escrito sin espacio)
    const d2 = body.match(/(\d)$/)[1]; body = body.slice(0, -1); return coef + body.replace(/(\d+)/g, x => _cj_sub(x)) + _cj_sup(d2 + charge.replace(/−/g, '-'));
  }
  const single = /^[A-Z][a-z]?\d+$/.test(body);
  let out;
  if (single && charge && /^[+\-−]{1,3}$/.test(charge) && !spD) {   // Fe3+ → Fe³⁺ (carga del ion)
    const [, el, d] = body.match(/^([A-Z][a-z]?)(\d+)$/); out = el + _cj_sup(d + charge.replace(/−/g, '-'));
  } else {
    out = body.replace(/(\d+)/g, d => _cj_sub(d));
    if (charge) out += _cj_sup(charge.replace(/−/g, '-'));
  }
  return coef + out;
}
CJ.sciChanges = text => {
  const parts = CJ.splitMath(text), changes = []; let off = 0;
  parts.forEach((p, i) => {
    if (i % 2 === 0) {
      p.replace(_cj_SCI_RE, (m, ...args) => {
        const g = args[args.length - 1], pos = args[args.length - 3];
        let to = null, rule = '';
        if (g.sci) { const mm = m.match(/^(\d+(?:[.,]\d+)?)\s*(?:[xX×*·]\s*10\s*(?:\^|[eE])|[eE])\s*\(?([-+−]?\d+)\)?$/); if (mm) { to = mm[1] + '×10' + _cj_sup(mm[2].replace(/^\+/, '')); rule = 'notación científica'; } }
        else if (g.arr) { to = _cj_ARR(m); rule = 'flecha'; }
        else if (g.cmp) { to = { '+/-': '±', '>=': '≥', '<=': '≤', '!=': '≠', '~=': '≈' }[m]; rule = 'símbolo'; }
        else if (g.pow) { to = _cj_sup(args[4]); rule = 'superíndice'; }
        else if (g.chem) {
          if (_cj_NOT_BEFORE.test(p.slice(Math.max(0, pos - 16), pos))) return m;
          to = _cj_chemFix(m, args[6] || '', args[7], args[8], args[9], args[10]); rule = 'fórmula o ion';
        }
        else if (g.mic) { to = 'µ'; rule = 'micro'; }
        else if (g.deg) { to = '°C'; rule = 'grados'; }
        else if (g.gr) { to = _cj_GR[m]; rule = 'letra griega'; }
        if (to != null && to !== m) changes.push({ at: off + pos, from: m, to, rule });
        return m;
      });
    }
    off += p.length;
  });
  return changes;
};
CJ.applyChanges = (text, changes, accept) => {
  let out = '', last = 0;
  changes.forEach((c, i) => { if (accept && !accept.has(i)) return; out += text.slice(last, c.at) + c.to; last = c.at + c.from.length; });
  return out + text.slice(last);
};
CJ.sciConvert = text => CJ.applyChanges(text, CJ.sciChanges(text));

/* similitud de enunciados para detectar duplicadas (trigramas) */
CJ.normTxt = s => _cj_deacc(CJ.plain(s)).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
CJ.grams = s => { const t = ' ' + CJ.normTxt(s) + ' ', g = new Set(); for (let i = 0; i < t.length - 2; i++) g.add(t.slice(i, i + 3)); return g; };
CJ.sim = (a, b) => { if (!a.size || !b.size) return 0; let n = 0; const [x, y] = a.size < b.size ? [a, b] : [b, a]; x.forEach(g => { if (y.has(g)) n++; }); return n / (a.size + b.size - n); };
CJ.qGrams = q => CJ.grams(q.question + ' ' + q.alternatives.map(a => a.text).join(' '));
