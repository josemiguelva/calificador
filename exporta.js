/* =====================================================================
   exporta.js — importar y exportar preguntas (texto libre, Word, Excel/CSV, Aiken, GIFT, Moodle XML, JSON)
   y crear documentos de Word con ecuaciones editables. Desarrollado por JMV
   ===================================================================== */
const IO = {};

/* ---------------- ZIP (leer con deflate; escribir sin compresión) ---------------- */
const _cj_CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
IO.crc32 = u8 => { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = _cj_CRC_T[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
IO.zip = files => {   // files: [{name, data(Uint8Array|string)}]
  const enc = new TextEncoder(), parts = [], cen = []; let off = 0;
  files.forEach(f => {
    const name = enc.encode(f.name), data = typeof f.data === 'string' ? enc.encode(f.data) : f.data, crc = IO.crc32(data);
    const h = new DataView(new ArrayBuffer(30)); h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true);
    parts.push(new Uint8Array(h.buffer), name, data);
    const c = new DataView(new ArrayBuffer(46)); c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true); c.setUint32(42, off, true);
    cen.push(new Uint8Array(c.buffer), name); off += 30 + name.length + data.length;
  });
  const csz = cen.reduce((s, x) => s + x.length, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, csz, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...cen, new Uint8Array(e.buffer)]);
};
IO.unzip = async buf => {
  const u8 = new Uint8Array(buf), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), out = {};
  let eo = u8.length - 22; while (eo >= 0 && dv.getUint32(eo, true) !== 0x06054b50) eo--;
  if (eo < 0) throw new Error('no es un archivo comprimido válido');
  let p = dv.getUint32(eo + 16, true); const n = dv.getUint16(eo + 10, true), td = new TextDecoder();
  for (let i = 0; i < n; i++) {
    const meth = dv.getUint16(p + 10, true), csz = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
    const name = td.decode(u8.subarray(p + 46, p + 46 + nl)); p += 46 + nl + xl + cl;
    const ds = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true), raw = u8.subarray(ds, ds + csz);
    out[name] = meth === 0 ? raw : meth === 8 ? async () => new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()) : null;
  }
  for (const k of Object.keys(out)) if (typeof out[k] === 'function') out[k] = await out[k]();
  return out;
};
const _cj_xmlDoc = u8 => new DOMParser().parseFromString(new TextDecoder().decode(u8), 'application/xml');
const _cj_kids = (el, ln) => [...el.childNodes].filter(c => c.nodeType === 1 && (!ln || c.localName === ln));
const _cj_kid = (el, ln) => _cj_kids(el, ln)[0] || null;
const _cj_attr = (el, ln) => { if (!el) return null; for (const a of el.attributes) if (a.localName === ln) return a.value; return null; };

/* ---------------- TEXTO LIBRE ----------------
   Reconoce: preguntas numeradas o sin número, alternativas A) a. (a) A- • …, alternativas en una línea,
   correctas marcadas con RC: B, Respuesta:, ANSWER:, ##, *, ✓, (x), [x], clave al final (1-B 2-C…),
   y directivas #curso:, #tema:, #area:, #banco:, #dificultad:, #estado:, #<campo propio>: */
const _cj_ALT_RE = /^\s*[\(\[]?\s*([A-Ja-j])\s*(?:[\)\]]|\.(?=\s)|:(?=\s)|-(?=\s)|–(?=\s))\s*(.*)$/;
const _cj_BUL_RE = /^\s*[•▪◦●○■□➢►▶✓✔\-–]\s+(.*)$/;
const _cj_NUM_RE = /^\s*(?:(?:pregunta|preg\.?|ítem|item)\s*)?(?:n[°º.o]\s*)?(?:\(\s*(\d{1,4})\s*\)|(\d{1,4})\s*(?:[\)\.:\-–]|(?=\s+[¿¡A-ZÁÉÍÓÚÑ"“]))|([IVXLC]{1,6})\s*[\)\.\-–](?=\s))\s*(.*)$/i;
const _cj_ANS_RE = /^\s*(?:RC|R\s*\/\s*C|R\.\s*C\.|Rta|Rpta|Resp(?:uesta)?s?(?:\s+correctas?)?|Clave|Correctas?|ANSWER|Answer|Key)\s*[:=.\-–]?\s*([A-J](?:\s*(?:,|;|y|&|\/|\s)\s*[A-J])*)\s*\.?\s*$/i;
const _cj_EXP_RE = /^\s*(?:EXP|Explicaci[oó]n|Justificaci[oó]n|Retroalimentaci[oó]n|Feedback)\s*[:.=\-–]\s*(.*)$/i;
const _cj_KEYHDR_RE = /^\s*(?:clave(?:s)?(?:\s+de\s+respuestas)?|respuestas|hoja de respuestas|answer key|answers)\s*:?\s*$/i;
const _cj_PAIR_RE = /(\d{1,4})\s*[\-.:)=]\s*([A-J](?:\s*[,y&]\s*[A-J])*)\b/gi;
function _cj_stripMark(t) {
  let c = false, s = t;
  const pre = s.match(/^\s*(?:##|\*\*?(?!\*)|✓|✔|\(x\)|\[x\]|\(\*\))\s*/i); if (pre) { c = true; s = s.slice(pre[0].length); }
  const post = s.match(/\s*(?:\*|✓|✔|\(x\)|\[x\]|\(correcta\)|\[correcta\]|←\s*correcta|<-\s*correcta)\s*$/i); if (post && s.length > post[0].length) { c = true; s = s.slice(0, -post[0].length); }
  return { text: s.trim(), c };
}
function _cj_splitInline(line) {   // "1) ¿…? a) x b) y c) z" → varias líneas
  const re = /(^|\s)([\(\[]?)([a-jA-J])([\)\]])\s+/g, hits = []; let m;
  while ((m = re.exec(line))) hits.push({ i: m.index + m[1].length, L: m[3] });
  if (hits.length < 2) return [line];
  const seq = hits.filter((h, k) => k === 0 || h.L.toLowerCase().charCodeAt(0) === hits[k - 1].L.toLowerCase().charCodeAt(0) + 1);
  if (seq.length < 2 || seq[0].L.toLowerCase() !== 'a') return [line];
  const out = [], first = line.slice(0, seq[0].i).trim(); if (first) out.push(first);
  seq.forEach((h, k) => out.push(line.slice(h.i, k + 1 < seq.length ? seq[k + 1].i : undefined).trim()));
  return out;
}
IO.parseText = (input, opt = {}) => {
  const fieldMap = Object.fromEntries((opt.fields || []).map(f => [CJ.deacc(f.label).toLowerCase(), f.key]));
  let lines = (typeof input === 'string' ? input.replace(/\r/g, '').replace(/ /g, ' ').replace(/\t/g, ' ').split('\n').map(t => ({ t })) : input);
  lines = lines.flatMap(l => _cj_splitInline(l.t).map(t => ({ ...l, t })));
  /* clave al final */
  const key = {};
  let kStart = lines.findIndex(l => _cj_KEYHDR_RE.test(l.t));
  const pairLine = l => { const ps = [...l.t.matchAll(_cj_PAIR_RE)]; return ps.length >= 3 || (kStart >= 0 && ps.length >= 1 && l.t.replace(_cj_PAIR_RE, '').replace(/[\s,;|]/g, '') === '') ? ps : null; };
  lines = lines.filter((l, i) => { if (i === kStart) return false; const ps = (kStart >= 0 && i > kStart) || i > lines.length * 0.6 ? pairLine(l) : null; if (ps) { ps.forEach(p => key[+p[1]] = p[2].toUpperCase().match(/[A-J]/g)); return false; } return true; });
  const qs = []; let cur = null, blank = true; const meta = {};
  const newQ = (t, num) => { cur = { num, stem: t ? [t] : [], alts: [], ans: null, meta: { ...meta, fields: { ...(meta.fields || {}) } } }; qs.push(cur); };
  const nextAlt = i => { for (let j = i + 1; j < lines.length; j++) { const t = lines[j].t.replace(/^\s*(##|\*|✓|✔|\(x\)|\[x\])\s*/i, ''); if (!t.trim()) continue; const m = t.match(_cj_ALT_RE); return !!(m && /a/i.test(m[1])); } return false; };
  lines.forEach((l, i) => {
    const t = l.t;
    if (!t.trim()) { blank = true; return; }
    const d = t.match(/^\s*#\s*([^:#]{2,30})\s*:\s*(.*)$/);
    if (d) {
      const k0 = CJ.deacc(d[1]).toLowerCase().trim(), v = d[2].trim();
      const k = /^(curso|asignatura)$/.test(k0) ? 'curso' : /^tema$/.test(k0) ? 'tema' : /^area$/.test(k0) ? 'area' : /^(banco|coleccion)$/.test(k0) ? 'banco' : /^dificultad$/.test(k0) ? 'dif' : /^estado$/.test(k0) ? 'estado' : null;
      if (k) meta[k] = k === 'dif' ? CJ.difCode(v) : v; else if (fieldMap[k0]) { meta.fields = { ...(meta.fields || {}), [fieldMap[k0]]: v }; }
      blank = true; return;
    }
    const ex = t.match(_cj_EXP_RE);
    if (ex && cur) { cur.exp = (cur.exp ? cur.exp + '\n' : '') + ex[1].trim(); cur.expOpen = true; blank = false; return; }
    if (cur && cur.expOpen && !blank && !t.match(_cj_NUM_RE) && !t.match(_cj_ALT_RE)) { cur.exp += '\n' + t.trim(); return; }
    if (cur) cur.expOpen = false;
    const a = t.match(_cj_ANS_RE);
    if (a && cur && cur.alts.length) { cur.ans = a[1].toUpperCase().match(/[A-J]/g); blank = false; return; }
    const n = t.match(_cj_NUM_RE);
    if (n && !(cur && !cur.alts.length && !cur.stem.length)) {
      const num = n[1] || n[2] || n[3]; const rest = n[4] || '';
      const looksAlt = t.match(_cj_ALT_RE);
      if (!(looksAlt && cur && cur.alts.length)) { newQ(rest, /^\d+$/.test(num) ? +num : num); blank = false; return; }
    }
    const pm = t.match(/^\s*(##|\*|✓|✔|\(x\)|\[x\])\s*(?=[\(\[]?[A-Ja-j]\s*[\)\]\.:\-–])/i);
    const m = (pm ? t.slice(pm[0].length) : t).match(_cj_ALT_RE);
    if (m && cur && (cur.stem.length || cur.num != null)) {
      const L = m[1].toUpperCase(), exp = cur.alts.length ? String.fromCharCode(cur.alts[cur.alts.length - 1].src.charCodeAt(0) + 1) : 'A';
      if (L === exp) { const s = _cj_stripMark(m[2]); cur.alts.push({ src: L, text: s.text, c: s.c || !!pm, emph: l.emph }); blank = false; return; }
    }
    const b = t.match(_cj_BUL_RE);
    if (b && cur && cur.stem.length && (!cur.alts.length || cur.alts[cur.alts.length - 1].bul)) {
      const s = _cj_stripMark(b[1]); cur.alts.push({ src: CJ.LET[cur.alts.length], text: s.text, c: s.c, emph: l.emph, bul: true }); blank = false; return;
    }
    const s = t.trim();
    if (!cur) newQ(s, null);
    else if (!cur.alts.length) cur.stem.push(s);
    else if (blank || /[?:]\s*$/.test(s) || nextAlt(i)) newQ(s, null);
    else cur.alts[cur.alts.length - 1].text += ' ' + s;
    blank = false;
  });
  const out = [];
  qs.forEach((q, qi) => {
    let stem = q.stem.join('\n').trim(), fixed = false;
    if (/\[\s*FIJA\s*\]/i.test(stem)) { fixed = true; stem = stem.replace(/\[\s*FIJA\s*\]/ig, '').trim(); }
    const warn = [];
    let cs = q.alts.filter(a => a.c).map(a => a.src);
    if (!cs.length && q.ans) cs = q.ans;
    if (!cs.length && q.num != null && key[q.num]) cs = key[q.num];
    if (!cs.length && opt.emph !== false) { const e = q.alts.filter(a => a.emph); if (e.length && e.length < q.alts.length) cs = e.map(a => a.src); }
    const alternatives = q.alts.map((a, i) => ({ letter: CJ.LET[i], text: a.text }));
    const corrects = q.alts.map((a, i) => cs.includes(a.src) ? CJ.LET[i] : null).filter(Boolean);
    if (!stem) warn.push('sin enunciado');
    if (!alternatives.length) warn.push('sin alternativas'); else if (alternatives.length === 1) warn.push('una sola alternativa');
    if (alternatives.length > 5) warn.push(`${alternatives.length} alternativas (la hoja tiene 5)`);
    if (alternatives.length && !corrects.length) warn.push('sin respuesta correcta');
    if (cs.some(L => !q.alts.some(a => a.src === L))) warn.push('la respuesta indicada no existe');
    out.push({ question: stem, alternatives, corrects, correctAnswer: corrects[0] || null, fixed, srcNum: q.num, ...q.meta, fields: q.meta.fields || {}, ...(q.exp ? { explicacion: q.exp } : {}), _warn: warn });
  });
  return out.filter(q => q.question || q.alternatives.length);
};

/* ---------------- GIFT (Moodle) ---------------- */
IO.parseGIFT = text => {
  const out = []; let cat = '';
  const unesc = s => s.replace(/\\([~=#{}:])/g, '$1').replace(/\\n/g, '\n').trim();
  const html = s => s.replace(/^\[(?:html|moodle|markdown|plain)\]/i, '');
  text.replace(/\r/g, '').split(/\n\s*\n/).forEach(blk => {
    blk = blk.split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n').trim(); if (!blk) return;
    const c = blk.match(/^\$CATEGORY:\s*(.+)$/m); if (c) { cat = c[1].trim(); blk = blk.replace(c[0], '').trim(); if (!blk) return; }
    const m = blk.match(/^(?:::(.*?)::)?([\s\S]*?)(?<!\\)\{([\s\S]*)(?<!\\)\}([\s\S]*)$/); if (!m) return;
    const stem = IO.fromHTML(html(unesc((m[2] + ' ' + (m[4] || '')).trim())));
    let body = m[3], gfb = ''; const gi = body.search(/(?<!\\)####/); if (gi >= 0) { gfb = IO.fromHTML(html(unesc(body.slice(gi + 4)))); body = body.slice(0, gi); }
    const alts = []; const re = /(?<!\\)([=~])(%-?\d+(?:\.\d+)?%)?((?:\\.|[^=~#])*)(?:#((?:\\.|[^=~])*))?/g; let a;
    while ((a = re.exec(body))) { const w = a[2] ? parseFloat(a[2].slice(1)) : (a[1] === '=' ? 100 : 0); const t = IO.fromHTML(html(unesc(a[3]))); if (t) alts.push({ t, c: a[1] === '=' || w > 0 }); }
    if (!alts.length) return;
    const parts = cat.replace(/^\$\w+\$\/?/, '').split('/').filter(x => x && x !== 'top');
    out.push({ question: stem, alternatives: alts.map((x, i) => ({ letter: CJ.LET[i], text: x.t })), corrects: alts.map((x, i) => x.c ? CJ.LET[i] : null).filter(Boolean), tema: parts[parts.length - 1], banco: parts.length > 1 ? parts[0] : undefined, code: m[1] || undefined, ...(gfb ? { explicacion: gfb } : {}) });
  });
  return out;
};
/* ---------------- HTML (Moodle) → marcado propio ---------------- */
IO.fromHTML = h => String(h || '')
  .replace(/\\\(([\s\S]*?)\\\)/g, (m, x) => '$' + x + '$').replace(/\\\[([\s\S]*?)\\\]/g, (m, x) => '$$' + x + '$$')
  .replace(/<sub>(.*?)<\/sub>/gi, (m, x) => { const t = x.replace(/<[^>]+>/g, ''); return CJ.toSub(t) || '_{' + t + '}'; })
  .replace(/<sup>(.*?)<\/sup>/gi, (m, x) => { const t = x.replace(/<[^>]+>/g, ''); return CJ.toSup(t) || '^{' + t + '}'; })
  .replace(/<(b|strong)>(.*?)<\/\1>/gi, '**$2**').replace(/<(i|em)>(.*?)<\/\1>/gi, '*$2*')
  .replace(/<br\s*\/?>|<\/p>\s*<p[^>]*>/gi, '\n').replace(/<img[^>]*>/gi, '[imagen]').replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').trim();
/* ---------------- Moodle XML ---------------- */
IO.parseMoodle = text => {
  const doc = new DOMParser().parseFromString(text, 'text/xml'); if (doc.querySelector('parsererror')) throw new Error('XML inválido');
  const out = []; let cat = '';
  doc.querySelectorAll('question').forEach(q => {
    const type = q.getAttribute('type');
    if (type === 'category') { cat = (q.querySelector('category text') || {}).textContent || ''; return; }
    if (type !== 'multichoice' && type !== 'truefalse') return;
    const stem = IO.fromHTML(q.querySelector('questiontext text')?.textContent);
    const ans = [...q.querySelectorAll(':scope > answer')].map(a => ({ t: IO.fromHTML(a.querySelector('text')?.textContent), f: parseFloat(a.getAttribute('fraction') || '0') }));
    const parts = cat.replace(/^\$\w+\$\/?/, '').split('/').filter(x => x && x !== 'top');
    const gf = IO.fromHTML(q.querySelector(':scope > generalfeedback text')?.textContent);
    out.push({ question: stem, ...(gf ? { explicacion: gf } : {}), alternatives: ans.map((a, i) => ({ letter: CJ.LET[i], text: a.t })), corrects: ans.map((a, i) => a.f > 0 ? CJ.LET[i] : null).filter(Boolean),
      tema: parts[parts.length - 1], banco: parts.length > 1 ? parts[0] : undefined, code: q.querySelector('name text')?.textContent?.trim() || undefined, _warn: /\[imagen\]/.test(stem) ? ['tenía una imagen (no se importa)'] : [] });
  });
  return out;
};
/* ---------------- Tablas: CSV / Excel ---------------- */
IO.parseCSVText = text => {
  const t = text.replace(/^﻿/, ''), first = t.split('\n')[0] || '';
  const sep = (first.match(/\t/g) || []).length ? '\t' : (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ';' : ',';
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true; else if (c === sep) { row.push(cur); cur = ''; } else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; } else if (c !== '\r') cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(x => String(x).trim()));
};
IO.readXLSX = async buf => {
  const z = await IO.unzip(buf), ss = [];
  if (z['xl/sharedStrings.xml']) _cj_xmlDoc(z['xl/sharedStrings.xml']).querySelectorAll('si').forEach(si => ss.push([...si.getElementsByTagName('t')].map(t => t.textContent).join('')));
  const wb = z['xl/workbook.xml'] ? _cj_xmlDoc(z['xl/workbook.xml']) : null, sheets = Object.keys(z).filter(k => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort();
  if (!sheets.length) throw new Error('el Excel no tiene hojas');
  const col = r => { let n = 0; for (const ch of r.replace(/\d+/g, '')) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
  const rows = [];
  _cj_xmlDoc(z[sheets[0]]).querySelectorAll('sheetData row').forEach(r => {
    const a = [];
    r.querySelectorAll('c').forEach(c => {
      const t = c.getAttribute('t'), v = c.querySelector('v')?.textContent;
      a[col(c.getAttribute('r'))] = t === 's' ? ss[+v] : t === 'inlineStr' ? [...c.getElementsByTagName('t')].map(x => x.textContent).join('') : (v ?? '');
    });
    rows.push([...a].map(x => x ?? ''));
  });
  return rows.filter(r => r.some(x => String(x).trim()));
};
IO.fromTable = (rows, fields = []) => {
  if (!rows.length) return [];
  const N = s => CJ.deacc(String(s || '')).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const H = rows[0].map(N);
  const isHdr = H.some(h => /^(pregunta|enunciado|question|texto)$/.test(h));
  if (!isHdr) {   // formato del Gestor: Pregunta, A, B, …, Respuesta
    return rows.map(r => { const last = String(r[r.length - 1] || '').trim().toUpperCase(); const hasAns = /^[A-J](\s*[,;]\s*[A-J])*$/.test(last); const alts = r.slice(1, hasAns ? -1 : undefined).filter(x => String(x).trim());
      const cs = hasAns ? last.match(/[A-J]/g) : []; return { question: String(r[0]).trim(), alternatives: alts.map((t, i) => ({ letter: CJ.LET[i], text: String(t).trim() })), corrects: cs, _warn: cs.length ? [] : ['sin respuesta correcta'] }; }).filter(q => q.question);
  }
  const ix = re => H.findIndex(h => re.test(h));
  const iQ = ix(/^(pregunta|enunciado|question|texto)$/), iRC = ix(/^(rc|r c|respuesta|respuestas|respuesta correcta|respuesta_correcta|correcta|correctas|answer|clave)$/);
  const iAlt = CJ.LET.split('').map(L => ix(new RegExp(`^(${L.toLowerCase()}|opcion ${L.toLowerCase()}|alternativa ${L.toLowerCase()}|option ${L.toLowerCase()}|opcion_${L.toLowerCase()})$`)));
  const m = { code: ix(/^(codigo|code)$/), id: ix(/^id$/), curso: ix(/^(curso|asignatura)$/), area: ix(/^area$/), tema: ix(/^tema$/), banco: ix(/^(banco|coleccion)$/), dif: ix(/^dificultad$/), estado: ix(/^estado$/), fixed: ix(/^fija$/), tambien: ix(/^(tambien en|tambien_en|compartida con|otros cursos)$/), exp: ix(/^(explicacion|explicacion de la correcta|retroalimentacion|feedback|justificacion)$/), notas: ix(/^(notas|notas privadas)$/) };
  const fx = fields.map(f => [f.key, ix(new RegExp('^' + N(f.label) + '$'))]).filter(x => x[1] >= 0);
  return rows.slice(1).map(r => {
    const g = i => i >= 0 ? String(r[i] ?? '').trim() : '';
    const alts = iAlt.map((i, k) => ({ letter: CJ.LET[k], text: g(i) })).filter(a => a.text).map((a, k) => ({ letter: CJ.LET[k], text: a.text, src: a.letter }));
    const rc = (g(iRC).toUpperCase().match(/[A-J]/g) || []);
    const corrects = alts.filter(a => rc.includes(a.src)).map(a => a.letter);
    const q = { question: g(iQ), alternatives: alts.map(({ letter, text }) => ({ letter, text })), corrects, fields: Object.fromEntries(fx.map(([k, i]) => [k, g(i)]).filter(x => x[1])), _warn: [] };
    ['code', 'curso', 'area', 'tema', 'banco'].forEach(k => { if (g(m[k])) q[k] = g(m[k]); });
    if (g(m.tambien)) q.cursos = g(m.tambien).split(/[,;\s]+/).filter(Boolean);
    if (g(m.exp)) q.explicacion = g(m.exp); if (g(m.notas)) q.notas = g(m.notas);
    if (g(m.id)) q.id = g(m.id); if (g(m.dif)) q.dif = CJ.difCode(g(m.dif)); if (g(m.fixed)) q.fixed = /^(si|sí|x|1|true)$/i.test(g(m.fixed));
    if (g(m.estado)) { const e = CJ.deacc(g(m.estado)).toLowerCase(); q.estado = /revis/.test(e) ? 'revisar' : /borr/.test(e) ? 'borrador' : /retir/.test(e) ? 'retirada' : 'lista'; }
    if (!corrects.length) q._warn.push('sin respuesta correcta');
    return q;
  }).filter(q => q.question);
};

/* ---------------- Word (.docx) → líneas con formato ---------------- */
function _cj_ommlToTex(el) {
  const T = e => e ? _cj_kids(e).map(_cj_ommlToTex).join('') : '';
  const ln = el.localName, k = n => _cj_kid(el, n);
  switch (ln) {
    case 'r': return _cj_kids(el, 't').map(t => t.textContent).join('');
    case 'f': return `\\frac{${T(k('num'))}}{${T(k('den'))}}`;
    case 'sSub': return `{${T(k('e'))}}_{${T(k('sub'))}}`;
    case 'sSup': return `{${T(k('e'))}}^{${T(k('sup'))}}`;
    case 'sSubSup': return `{${T(k('e'))}}_{${T(k('sub'))}}^{${T(k('sup'))}}`;
    case 'sPre': return `{}_{${T(k('sub'))}}^{${T(k('sup'))}}{${T(k('e'))}}`;
    case 'rad': { const d = T(k('deg')); return d ? `\\sqrt[${d}]{${T(k('e'))}}` : `\\sqrt{${T(k('e'))}}`; }
    case 'd': { const pr = k('dPr'), b = _cj_attr(pr && _cj_kid(pr, 'begChr'), 'val') ?? '(', e = _cj_attr(pr && _cj_kid(pr, 'endChr'), 'val') ?? ')'; return `\\left${b === '{' ? '\\{' : b || '.'}${_cj_kids(el, 'e').map(T).join(',')}\\right${e === '}' ? '\\}' : e || '.'}`; }
    case 'nary': { const c = _cj_attr(k('naryPr') && _cj_kid(k('naryPr'), 'chr'), 'val') || '∫'; const op = { '∑': '\\sum', '∏': '\\prod', '∫': '\\int' }[c] || c; return `${op}_{${T(k('sub'))}}^{${T(k('sup'))}}{${T(k('e'))}}`; }
    case 'bar': return `\\overline{${T(k('e'))}}`;
    case 'acc': { const c = _cj_attr(k('accPr') && _cj_kid(k('accPr'), 'chr'), 'val'); return c === '→' || c === '⃗' ? `\\vec{${T(k('e'))}}` : `\\hat{${T(k('e'))}}`; }
    case 'func': return `${T(k('fName'))}\\,${T(k('e'))}`;
    case 'limLow': return `${T(k('e'))}_{${T(k('lim'))}}`;
    case 'limUpp': return `${T(k('e'))}^{${T(k('lim'))}}`;
    case 'groupChr': return T(k('e'));
    case 'eqArr': return _cj_kids(el, 'e').map(T).join('\\\\');
    case 'rPr': case 'ctrlPr': case 'fPr': case 'sSubPr': case 'sSupPr': case 'dPr': case 'naryPr': case 'radPr': case 'accPr': case 'barPr': case 'funcPr': case 'oMathParaPr': return '';
    default: return T(el);
  }
}
IO.readDocx = async buf => {
  const z = await IO.unzip(buf);
  if (!z['word/document.xml']) throw new Error('no es un documento de Word (.docx)');
  const doc = _cj_xmlDoc(z['word/document.xml']);
  const fmts = {};   // numId → ilvl → {fmt, start}
  if (z['word/numbering.xml']) {
    const nd = _cj_xmlDoc(z['word/numbering.xml']), abs = {};
    [...nd.getElementsByTagNameNS('*', 'abstractNum')].forEach(a => { const id = _cj_attr(a, 'abstractNumId'); abs[id] = {}; _cj_kids(a, 'lvl').forEach(l => { abs[id][_cj_attr(l, 'ilvl')] = { fmt: _cj_attr(_cj_kid(l, 'numFmt'), 'val'), start: +(_cj_attr(_cj_kid(l, 'start'), 'val') || 1) }; }); });
    [...nd.getElementsByTagNameNS('*', 'num')].forEach(n => { const a = _cj_attr(_cj_kid(n, 'abstractNumId'), 'val'); if (a != null) fmts[_cj_attr(n, 'numId')] = abs[a]; });
  }
  const styleNum = {};   // numeración heredada del estilo (p. ej. "Lista con números")
  if (z['word/styles.xml']) [..._cj_xmlDoc(z['word/styles.xml']).getElementsByTagNameNS('*', 'style')].forEach(st => { const pp = _cj_kid(st, 'pPr'), np = pp && _cj_kid(pp, 'numPr'); if (np) styleNum[_cj_attr(st, 'styleId')] = { id: _cj_attr(_cj_kid(np, 'numId'), 'val'), lv: _cj_attr(_cj_kid(np, 'ilvl'), 'val') || '0' }; });
  const counters = {}, lines = [];
  const on = el => el && _cj_attr(el, 'val') !== '0' && _cj_attr(el, 'val') !== 'false' && _cj_attr(el, 'val') !== 'none';
  const para = p => {
    let txt = '', mask = '', any = false;
    const pPr = _cj_kid(p, 'pPr'), np = pPr && _cj_kid(pPr, 'numPr'), sn = !np && pPr && styleNum[_cj_attr(_cj_kid(pPr, 'pStyle'), 'val')];
    if (np || sn) {
      const id = np ? _cj_attr(_cj_kid(np, 'numId'), 'val') : sn.id, lv = np ? (_cj_attr(_cj_kid(np, 'ilvl'), 'val') || (sn && sn.lv) || '0') : sn.lv, f = fmts[id] && fmts[id][lv];
      if (f && id !== '0') {
        const c = counters[id] = counters[id] || {}; c[lv] = (c[lv] ?? f.start - 1) + 1; Object.keys(c).forEach(k => { if (+k > +lv) delete c[k]; });
        const n = c[lv];
        txt = f.fmt === 'decimal' ? `${n}) ` : f.fmt === 'lowerLetter' ? `${'abcdefghij'[n - 1] || n}) ` : f.fmt === 'upperLetter' ? `${CJ.LET[n - 1] || n}) ` : f.fmt === 'bullet' ? '• ' : f.fmt === 'upperRoman' || f.fmt === 'lowerRoman' ? `${['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'][n - 1] || n}) ` : '';
      }
    }
    const walk = el => _cj_kids(el).forEach(c => {
      const ln = c.localName;
      if (ln === 'r') {
        const rp = _cj_kid(c, 'rPr'), va = rp && _cj_attr(_cj_kid(rp, 'vertAlign'), 'val');
        const emph = !!(rp && (on(_cj_kid(rp, 'b')) || on(_cj_kid(rp, 'highlight')) || (_cj_kid(rp, 'u') && _cj_attr(_cj_kid(rp, 'u'), 'val') !== 'none') || (_cj_kid(rp, 'shd') && !/^(auto|ffffff|FFFFFF)?$/.test(_cj_attr(_cj_kid(rp, 'shd'), 'fill') || ''))));
        const ital = !!(rp && on(_cj_kid(rp, 'i')));
        _cj_kids(c).forEach(x => {
          if (x.localName === 't') {
            let s = x.textContent; if (!s) return;
            if (s.trim()) any = true;
            if (va === 'subscript') s = CJ.toSub(s) || `_{${s}}`; else if (va === 'superscript') s = CJ.toSup(s) || `^{${s}}`; else if (ital && s.trim()) s = `*${s}*`;
            txt += s; mask += (emph ? '1' : '0').repeat(s.length);
          } else if (x.localName === 'tab') { txt += ' '; mask += '0'; } else if (x.localName === 'br' || x.localName === 'cr') { txt += '\n'; mask += '0'; }
        });
      } else if (ln === 'oMath') { const m = '$' + _cj_ommlToTex(c) + '$'; txt += m; mask += '0'.repeat(m.length); any = true; }
      else if (ln === 'oMathPara') { _cj_kids(c, 'oMath').forEach(o => { const m = '$' + _cj_ommlToTex(o) + '$'; txt += m; mask += '0'.repeat(m.length); }); any = true; }
      else if (ln === 'hyperlink' || ln === 'smartTag' || ln === 'sdt' || ln === 'sdtContent' || ln === 'ins' || ln === 'fldSimple') walk(c);
    });
    walk(p);
    mask = '0'.repeat(txt.length - mask.length) + mask;   // el prefijo de numeración automática no tiene formato
    let pos = 0;
    txt.split('\n').forEach(t => {
      const mk = mask.slice(pos, pos + t.length); pos += t.length + 1;
      const pre = (t.match(/^\s*[\(\[]?[A-Ja-j0-9]{1,3}\s*[\)\]\.:\-–]\s*/) || [''])[0].length;
      let e = false, n = 0; for (let i = pre; i < t.length; i++) if (t[i].trim()) { n++; if (mk[i] !== '1') { e = false; n = -1; break; } else e = true; }
      lines.push({ t, emph: any && e && n > 0 });
    });
  };
  const body = doc.getElementsByTagNameNS('*', 'body')[0];
  const block = el => _cj_kids(el).forEach(c => {
    if (c.localName === 'p') para(c);
    else if (c.localName === 'tbl') _cj_kids(c, 'tr').forEach(tr => { _cj_kids(tr, 'tc').forEach(tc => block(tc)); lines.push({ t: '' }); });
    else if (c.localName === 'sdt') block(_cj_kid(c, 'sdtContent') || c);
  });
  block(body);
  return lines;
};

/* ---------------- detector de formato ---------------- */
IO.importFile = async (file, opt) => {
  const name = file.name.toLowerCase();
  if (name.endsWith('.docx')) return IO.parseText(await IO.readDocx(await file.arrayBuffer()), opt);
  if (name.endsWith('.xlsx')) return IO.fromTable(await IO.readXLSX(await file.arrayBuffer()), opt.fields);
  const text = await file.text();
  return IO.importText(text, opt, name);
};
IO.importText = (text, opt = {}, name = '') => {
  const t = text.trim();
  if (/^\s*[\[{]/.test(t)) { try { const j = JSON.parse(t); const arr = Array.isArray(j) ? j : j.questions || j.preguntas || []; if (arr.length) { if (j.images) IO.storeImages(j.images); return arr.map(q => ({ ...q, _warn: [], _meta: j.meta })); } } catch (e) {} }
  if (/<quiz[\s>]/.test(t) || name.endsWith('.xml')) return IO.parseMoodle(t);
  if (/(^|\n)\s*(::[^:]+::)?[^\n{}]*\{\s*[\s\S]*?(^|\s)[=~][\s\S]*?\}/m.test(t) && /(?<!\\)[=~]/.test(t) && (name.endsWith('.gift') || /\$CATEGORY:|::.+::|\{\s*\n?\s*[=~]/.test(t))) { const g = IO.parseGIFT(t); if (g.length) return g; }
  if (name.endsWith('.csv') || name.endsWith('.tsv') || /^(pregunta|enunciado|c[oó]digo|id)[;,\t]/i.test(t)) { const rows = IO.parseCSVText(t); if (rows.length && rows[0].length >= 3) return IO.fromTable(rows, opt.fields); }
  return IO.parseText(t, opt);
};

/* ---------------- EXPORTAR ---------------- */
IO.download = (name, data, mime) => {
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime || 'application/octet-stream' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
};
const _cj_xesc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
IO.blobB64 = async b => { const u8 = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
IO.toJSON = async (qs, meta) => {
  const images = {}; for (const id of [...new Set(qs.flatMap(CJ.qImgIds))]) { const b = await CJ.imgBlob(id); if (b) images[id] = await IO.blobB64(b); }
  return JSON.stringify({ type: 'calificador/banco', version: 2, saved: new Date().toISOString(), meta: meta ? { cursos: meta.cursos, temas: meta.temas, fields: meta.fields } : undefined, questions: qs.map(q => { const { hist, ...r } = q; return r; }), images }, null, 1);
};
/* guarda las imágenes que traiga un respaldo JSON */
IO.storeImages = async images => {
  let n = 0; const qq = (await DB.get('meta', 'qimgq')) || [];
  for (const [id, b64] of Object.entries(images || {})) { if (await DB.get('blobs', 'qimg:' + id)) continue; const u8 = Uint8Array.from(atob(b64), c => c.charCodeAt(0)); await DB.putRaw('blobs', new Blob([u8], { type: CJ.blobType(u8) }), 'qimg:' + id); qq.push(id); n++; }
  if (n) { await DB.putRaw('meta', qq, 'qimgq'); CJ.changed(); } return n;
};
IO.toCSV = (qs, meta) => {
  const L = CJ.LET.slice(0, Math.max(5, ...qs.map(q => q.alternatives.length))).split('');
  const cell = v => { const s = String(v ?? ''); return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const rows = [['Codigo', 'Curso', 'Tambien_en', 'Area', 'Tema', 'Banco', 'Dificultad', 'Estado', 'Fija', ...meta.fields.map(f => f.label), 'Pregunta', ...L, 'RC', 'Explicacion', 'Notas', 'ID']];
  qs.forEach(q => rows.push([q.code || '', q.curso || '', (q.cursos || []).join(','), q.area || '', q.tema || '', q.banco || '', CJ.DIF[q.dif] || '', CJ.ESTADOS[q.estado] || '', q.fixed ? 'sí' : '', ...meta.fields.map(f => (q.fields || {})[f.key] || ''), q.question, ...L.map(x => (q.alternatives.find(a => a.letter === x) || {}).text || ''), (q.corrects || []).join(','), q.explicacion || '', q.notas || '', q.id]));
  return '﻿' + rows.map(r => r.map(cell).join(';')).join('\r\n');
};
IO.toMoodleHTML = s => CJ.splitMath(s).map((p, i) => i % 2 ? (p.startsWith('$$') ? '\\[' + _cj_xesc(p.slice(2, -2)) + '\\]' : '\\(' + _cj_xesc(p.slice(1, -1)) + '\\)') : _cj_xesc(p).replace(CJ.IMG_RE, (m, w, id) => `<img src="@@PLUGINFILE@@/${id}.png" style="width:${w ? w.slice(1) : 50}%" alt="">`).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(?<![\w*])\*(?!\s)([^*\n]+?)(?<!\s)\*(?![\w*])/g, '<i>$1</i>').replace(/_\{([^}]*)\}/g, '<sub>$1</sub>').replace(/\^\{([^}]*)\}/g, '<sup>$1</sup>').replace(/\n/g, '<br>')).join('');
IO.imgB64png = async id => { const b = await CJ.imgBlob(id); if (!b) return null; const png = await IO.toPNG(b); return { b64: await IO.blobB64(png.blob), w: png.w, h: png.h }; };
IO.toPNG = async b => { const bmp = await createImageBitmap(b); const cv = document.createElement('canvas'); cv.width = bmp.width; cv.height = bmp.height; cv.getContext('2d').drawImage(bmp, 0, 0); return { blob: await new Promise(r => cv.toBlob(r, 'image/png')), w: bmp.width, h: bmp.height }; };
IO.toMoodle = async (qs, meta) => {
  const IM = {}; for (const id of [...new Set(qs.flatMap(CJ.qImgIds))]) { const r = await IO.imgB64png(id); if (r) IM[id] = r; }
  const files = t => CJ.imgIds(t).filter(id => IM[id]).map(id => `<file name="${id}.png" path="/" encoding="base64">${IM[id].b64}</file>`).join('');
  let x = '<?xml version="1.0" encoding="UTF-8"?>\n<quiz>\n', lastCat = null;
  [...qs].sort((a, b) => ((a.curso || '') + (a.tema || '')).localeCompare((b.curso || '') + (b.tema || ''))).forEach(q => {
    const cat = `$course$/top/${CJ.cursoName(meta, q.curso) || 'Sin curso'}/${q.tema || 'Sin tema'}`;
    if (cat !== lastCat) { x += `  <question type="category"><category><text>${_cj_xesc(cat)}</text></category></question>\n`; lastCat = cat; }
    const cs = q.corrects || [], n = cs.length;
    x += `  <question type="multichoice">\n    <name><text>${_cj_xesc(q.code || CJ.plain(q.question).slice(0, 60))}</text></name>\n    <questiontext format="html"><text><![CDATA[${IO.toMoodleHTML(q.question)}]]></text>${files(q.question)}</questiontext>\n`;
    x += `    <defaultgrade>1</defaultgrade><penalty>0</penalty><hidden>0</hidden><single>${n > 1 ? 'false' : 'true'}</single><shuffleanswers>1</shuffleanswers><answernumbering>ABCD</answernumbering>\n`;
    q.alternatives.forEach(a => { const f = cs.includes(a.letter) ? (n > 1 ? +(100 / n).toFixed(5) : 100) : 0; x += `    <answer fraction="${f}" format="html"><text><![CDATA[${IO.toMoodleHTML(a.text)}]]></text>${files(a.text)}</answer>\n`; });
    if (q.explicacion) x += `    <generalfeedback format="html"><text><![CDATA[${IO.toMoodleHTML(q.explicacion)}]]></text></generalfeedback>\n`;
    x += `  </question>\n`;
  });
  return x + '</quiz>\n';
};
IO.toGIFT = (qs, meta) => {
  const g = s => IO.toMoodleHTML(s).replace(/([~=#{}:])/g, '\\$1');
  let out = '', lastCat = null;
  qs.forEach(q => {
    const cat = `$course$/top/${CJ.cursoName(meta, q.curso) || 'Sin curso'}/${q.tema || 'Sin tema'}`;
    if (cat !== lastCat) { out += `$CATEGORY: ${cat}\n\n`; lastCat = cat; }
    const n = (q.corrects || []).length;
    out += `::${(q.code || q.id).replace(/[:]/g, '-')}:: [html]${g(q.question)} {\n` + q.alternatives.map(a => (q.corrects || []).includes(a.letter) ? (n > 1 ? `~%${+(100 / n).toFixed(5)}%` : '=') + g(a.text) : (n > 1 ? `~%-100%${g(a.text)}` : `~${g(a.text)}`)).join('\n') + (q.explicacion ? `\n####${g(q.explicacion)}` : '') + '\n}\n\n';
  });
  return out;
};
IO.toAiken = qs => qs.filter(q => q.alternatives.length >= 2 && (q.corrects || []).length).map(q => CJ.plain(q.question).replace(/\n/g, ' ') + '\n' + q.alternatives.map(a => `${a.letter}. ${CJ.plain(a.text).replace(/\n/g, ' ')}`).join('\n') + `\nANSWER: ${q.corrects[0]}`).join('\n\n') + '\n';
IO.toText = qs => qs.map((q, i) => `${i + 1}) ${q.question}${q.fixed ? ' [FIJA]' : ''}\n` + q.alternatives.map(a => `${a.letter}) ${a.text}`).join('\n') + `\nRC: ${(q.corrects || []).join(', ')}` + (q.explicacion ? `\nEXP: ${q.explicacion}` : '')).join('\n\n') + '\n';

/* ---------------- Word (.docx) con ecuaciones editables ---------------- */
IO.texToOmml = tex => {
  try {
    if (!window.katex || !window.mml2omml) return null;
    let mml = katex.renderToString(tex, { output: 'mathml', throwOnError: false, strict: 'ignore' });
    mml = (mml.match(/<math[\s\S]*<\/math>/) || [''])[0].replace(/<annotation[\s\S]*?<\/annotation>/g, '').replace(/<mphantom>[\s\S]*?<\/mphantom>/g, '').replace(/<\/?mpadded[^>]*>/g, '').replace(/<\/?semantics>/g, '');
    const o = console.warn; console.warn = () => {}; let om; try { om = window.mml2omml(mml); } finally { console.warn = o; }
    return om.replace(/<m:sty m:val="undefined"\/>/g, '').replace(/ xmlns:m="[^"]*"| xmlns:w="[^"]*"/g, '');
  } catch (e) { return null; }
};
const _cj_wRun = (t, p = {}) => {
  if (!t) return '';
  const rp = (p.b ? '<w:b/>' : '') + (p.i ? '<w:i/>' : '') + (p.va ? `<w:vertAlign w:val="${p.va}"/>` : '') + (p.color ? `<w:color w:val="${p.color}"/>` : '') + (p.sz ? `<w:sz w:val="${p.sz}"/><w:szCs w:val="${p.sz}"/>` : '');
  return t.split('\n').map((s, i) => (i ? '<w:r><w:br/></w:r>' : '') + (s ? `<w:r>${rp ? '<w:rPr>' + rp + '</w:rPr>' : ''}<w:t xml:space="preserve">${_cj_xesc(s)}</w:t></w:r>` : '')).join('');
};
let _cj_DIMG = null;   // imágenes del documento en preparación
IO.wRuns = (s, base = {}) => CJ.splitMath(s).map((p, i) => {
  if (i % 2) { const tex = p.replace(/^\$+|\$+$/g, ''); const om = IO.texToOmml(tex); return om || _cj_wRun(CJ.plain(p), base); }
  let out = '', rest = p; const re = /!\[(w\d{2,3})?\]\(img:([\w-]+)\)|\*\*(.+?)\*\*|(?<![\w*])\*(?!\s)([^*\n]+?)(?<!\s)\*(?![\w*])|_\{([^}]*)\}|\^\{([^}]*)\}/g; let m, last = 0;
  while ((m = re.exec(rest))) {
    out += _cj_wRun(rest.slice(last, m.index), base);
    if (m[2] != null) { const im = _cj_DIMG && _cj_DIMG[m[2]]; if (im) { const wEmu = Math.round(6.9 * 914400 * (m[1] ? +m[1].slice(1) / 100 : 0.5)), hEmu = Math.round(wEmu * im.h / im.w); out += `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${wEmu}" cy="${hEmu}"/><wp:docPr id="${im.n}" name="img${im.n}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${im.n}" name="img${im.n}.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rImg${im.n}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${wEmu}" cy="${hEmu}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`; } else out += _cj_wRun('[imagen]', base); }
    else if (m[3] != null) out += _cj_wRun(m[3], { ...base, b: true }); else if (m[4] != null) out += _cj_wRun(m[4], { ...base, i: true }); else if (m[5] != null) out += _cj_wRun(m[5], { ...base, va: 'subscript' }); else out += _cj_wRun(m[6], { ...base, va: 'superscript' });
    last = re.lastIndex;
  }
  return out + _cj_wRun(rest.slice(last), base);
}).join('');
/* blocks: {p: texto, b, sz, color, ind (twips), after, keep, center} | {pb:true} | {h: texto, lvl} | {cols: n} (sección a n columnas) */
IO.docx = async (blocks, opt = {}) => {
  const ids = [...new Set(blocks.flatMap(k => CJ.imgIds((k.p || '') + ' ' + (k.h || ''))))], media = []; _cj_DIMG = {};
  for (const id of ids) { const b = await CJ.imgBlob(id); if (!b) continue; const png = await IO.toPNG(b); const n = media.length + 1; _cj_DIMG[id] = { n, w: png.w, h: png.h }; media.push({ n, data: new Uint8Array(await png.blob.arrayBuffer()) }); }
  const body = blocks.map(k => {
    if (k.pb) return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
    if (k.h != null) return `<w:p><w:pPr><w:pStyle w:val="Heading${k.lvl || 1}"/><w:keepNext/></w:pPr>${IO.wRuns(k.h)}</w:p>`;
    const pp = (k.keep ? '<w:keepNext/>' : '') + `<w:spacing w:after="${k.after ?? 80}" w:line="252" w:lineRule="auto"/>` + (k.ind ? `<w:ind w:left="${k.ind}" w:hanging="${k.hang || 0}"/>` : '') + (k.center ? '<w:jc w:val="center"/>' : '');
    return `<w:p><w:pPr>${pp}</w:pPr>${IO.wRuns(k.p, { b: k.b, sz: k.sz, color: k.color })}</w:p>`;
  }).join('');
  const sect = `<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1000" w:right="1000" w:bottom="1000" w:left="1000" w:header="500" w:footer="500" w:gutter="0"/>${opt.cols > 1 ? `<w:cols w:num="${opt.cols}" w:space="400"/>` : ''}</w:sectPr>`;
  _cj_DIMG = null;
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${body}${sect}</w:body></w:document>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="${opt.sz || 22}"/><w:szCs w:val="${opt.sz || 22}"/><w:lang w:val="es-CO"/></w:rPr></w:rPrDefault></w:docDefaults>`
    + `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>`
    + [1, 2].map(l => `<w:style w:type="paragraph" w:styleId="Heading${l}"><w:name w:val="heading ${l}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="${l === 1 ? 240 : 160}" w:after="80"/><w:outlineLvl w:val="${l - 1}"/></w:pPr><w:rPr><w:b/><w:color w:val="1F4E79"/><w:sz w:val="${l === 1 ? 30 : 25}"/></w:rPr></w:style>`).join('') + `</w:styles>`;
  return IO.zip([
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>' },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
    { name: 'word/_rels/document.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' + media.map(m => `<Relationship Id="rImg${m.n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/img${m.n}.png"/>`).join('') + '</Relationships>' },
    ...media.map(m => ({ name: `word/media/img${m.n}.png`, data: m.data })),
    { name: 'word/document.xml', data: doc }, { name: 'word/styles.xml', data: styles },
  ]);
};
/* banco o selección → Word: answers 'mark' (✓ en la correcta), 'key' (clave al final) o 'none' */
IO.bankDocx = async (qs, meta, opt = {}) => {
  const B = [{ h: opt.title || 'Banco de preguntas', lvl: 1 }, { p: `${qs.length} preguntas · ${new Date().toLocaleDateString('es-CO')} · Calificador (desarrollado por JMV)`, sz: 18, color: '667085', after: 200 }];
  let lastT = null;
  qs.forEach((q, i) => {
    const t = [CJ.cursoName(meta, q.curso), q.tema].filter(Boolean).join(' · ');
    if (opt.group && t !== lastT) { B.push({ h: t || 'Sin clasificar', lvl: 2 }); lastT = t; }
    if (opt.meta !== false) B.push({ p: [q.code, q.tema, CJ.DIF[q.dif], q.fixed ? '📌 fija' : ''].filter(Boolean).join(' · '), sz: 16, color: '808080', after: 0, keep: true });
    B.push({ p: `**${i + 1}.** ${q.question}`, keep: true, after: 40 });
    q.alternatives.forEach((a, k) => { const c = (q.corrects || []).includes(a.letter) && opt.answers === 'mark'; const last = k === q.alternatives.length - 1; B.push({ p: `${c ? '**' : ''}${a.letter})${c ? '**' : ''} ${a.text}${c ? '   ✓' : ''}`, ind: 360, after: last && !(opt.exp && q.explicacion) ? 160 : 20, keep: !last || (opt.exp && q.explicacion) }); });
    if (opt.exp && q.explicacion) B.push({ p: `*Explicación:* ${q.explicacion}`, ind: 360, sz: 19, color: '1F4E79', after: 160 });
  });
  if (opt.answers === 'key') { B.push({ pb: true }, { h: 'Clave de respuestas', lvl: 1 }); for (let i = 0; i < qs.length; i += 10) B.push({ p: qs.slice(i, i + 10).map((q, k) => `${i + k + 1}-${(q.corrects || []).join(',') || '?'}`).join('    ') }); }
  return await IO.docx(B);
};
/* vista para imprimir o guardar como PDF */
IO.printHTML = async (qs, meta, opt = {}) => {
  await CJ.loadImgs([...new Set(qs.flatMap(CJ.qImgIds))]);
  const w = window.open('', '_blank'); if (!w) { alert('Permite las ventanas emergentes para imprimir.'); return; }
  const base = location.href.replace(/[^/]*$/, '');
  w.document.write(`<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>${CJ.esc(opt.title || 'Banco de preguntas')}</title><link rel="stylesheet" href="${base}katex/katex.min.css">
  <style>body{font-family:Calibri,Arial,sans-serif;font-size:11pt;margin:18mm;color:#111} h1{font-size:16pt;color:#1F4E79;margin:0 0 4px} .m{color:#777;font-size:8.5pt} .q{break-inside:avoid;margin:0 0 10px} .s{margin:2px 0 3px} .a{margin:1px 0 1px 18px} .ok{font-weight:700} .ok:after{content:"  ✓"} h2{font-size:12.5pt;color:#1F4E79;margin:14px 0 6px} @page{size:letter;margin:14mm}</style></head><body>
  <h1>${CJ.esc(opt.title || 'Banco de preguntas')}</h1><div class="m">${qs.length} preguntas · ${new Date().toLocaleDateString('es-CO')} · Calificador (desarrollado por JMV)</div>
  ${qs.map((q, i) => `<div class="q">${opt.meta !== false ? `<div class="m">${CJ.esc([q.code, q.tema, CJ.DIF[q.dif]].filter(Boolean).join(' · '))}</div>` : ''}<div class="s"><b>${i + 1}.</b> ${CJ.rich(q.question)}</div>${q.alternatives.map(a => `<div class="a ${opt.answers === 'mark' && (q.corrects || []).includes(a.letter) ? 'ok' : ''}">${a.letter}) ${CJ.rich(a.text)}</div>`).join('')}${opt.exp && q.explicacion ? `<div class="a" style="color:#1F4E79;font-size:10pt"><i>Explicación:</i> ${CJ.rich(q.explicacion)}</div>` : ''}</div>`).join('')}
  ${opt.answers === 'key' ? `<h2>Clave</h2><div>${qs.map((q, i) => `${i + 1}-${(q.corrects || []).join(',')}`).join(' &nbsp; ')}</div>` : ''}
  <script>document.fonts.ready.then(()=>setTimeout(()=>print(),300))<\/script></body></html>`);
  w.document.close();
};
