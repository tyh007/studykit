// StudyKit v0.6 W0 one-off prototype. Not production code; AI answers are preset.
(() => {
  'use strict';

  // ---------- helpers ----------
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const uid = (p = 'c') => p + Math.random().toString(36).slice(2, 9);
  const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const clip = (t, n = 28) => (t.length > n ? t.slice(0, n) + '…' : t);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const KEY = 'studykit-w0-state-v2';
  const PREFS_KEY = 'studykit-w0-prefs';
  const LANGS = ['en-GB', 'zh-CN'];

  // ---------- preferences: language and layout (kept across resets) ----------
  const DEFAULT_LAYOUT = { dw: 220, cw: 340, rw: 260, drawerHidden: false, chatHidden: false };
  let prefs;
  try { prefs = JSON.parse(localStorage.getItem(PREFS_KEY)) || {}; } catch { prefs = {}; }
  prefs.lang ||= 'system';
  prefs.theme ||= 'system';
  prefs.layout = { ...DEFAULT_LAYOUT, ...(prefs.layout || {}) };
  const savePrefs = () => localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));

  // Follow the system: Chinese if the system prefers Chinese, otherwise British English.
  function systemLang() {
    const list = navigator.languages?.length ? navigator.languages : [navigator.language || 'en-GB'];
    for (const l of list) {
      if (/^zh/i.test(l)) return 'zh-CN';
      if (/^en/i.test(l)) return 'en-GB';
    }
    return 'en-GB';
  }
  let lang = prefs.lang === 'system' ? systemLang() : prefs.lang;
  const dict = () => window.W0_I18N[lang];
  function t(key, vars = {}) {
    const s = dict()[key] ?? window.W0_I18N['en-GB'][key] ?? key;
    if (typeof s !== 'string') return s;
    return s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
  }
  // patterns from every language, so typing Chinese in the English UI (or vice versa) still works
  const anyRe = (key) => new RegExp(LANGS.map((l) => window.W0_I18N[l][key]).join('|'), 'i');

  // ---------- state ----------
  function initial() {
    return {
      cards: {}, links: [], sources: {}, imported: [], messages: [], chips: [],
      view: { x: 60, y: 40, z: 1 }, lens: 'board', group: false, askedEarly: false,
      log: [], t0: Date.now(), actions: 0,
    };
  }
  let S;
  try { S = JSON.parse(localStorage.getItem(KEY)) || initial(); } catch { S = initial(); }
  let selected = null;
  let editing = null;
  let readerState = null; // { srcId, page }
  const save = () => localStorage.setItem(KEY, JSON.stringify(S));

  function log(type, detail = {}) {
    S.log.push({ ...detail, t: Math.round((Date.now() - S.t0) / 1000), type });
    save();
  }
  document.addEventListener('pointerdown', () => { S.actions++; }, true);
  document.addEventListener('keydown', (e) => { if (e.key.length === 1 || ['Enter', 'Escape', 'Backspace'].includes(e.key)) S.actions++; }, true);

  const memberName = (k) => t(k);
  const kindLabel = (k) => t('kind_' + k);
  const KIND_ICON = { idea: 'idea', question: 'question', point: 'point', source: 'source', excerpt: 'excerpt', decision: 'decision', task: 'task', quote: 'quote' };
  const relLabel = (r) => (r === 'from' || r === 'related' ? '' : t('rel_' + r));
  const SKILL_IDS = ['sceptic', 'methods', 'outsider', 'reviewer2', 'tidy', 'gaps'];
  function skillFromLabel(label) {
    const l = label.toLowerCase();
    return SKILL_IDS.find((id) => LANGS.some((lg) => window.W0_I18N[lg]['skill_' + id].toLowerCase() === l));
  }

  // sources: sample data in the current language + imported files
  const data = () => window.W0_DATA[lang];
  function allSources() { return [...data().sources, ...S.imported]; }
  function src(id) { return allSources().find((s) => s.id === id); }
  function srcState(id) { return (S.sources[id] ||= { excerpts: [], read: false }); }
  function sourceCardId(srcId) { return Object.values(S.cards).find((c) => c.type === 'source' && c.srcId === srcId)?.id; }

  // ---------- DOM refs ----------
  const app = $('#app'), board = $('#board'), layer = $('#layer'), cardsEl = $('#cards'), linksSvg = $('#links');

  // ---------- language ----------
  function applyIcons() { $$('i[data-ic]').forEach((el) => { el.outerHTML = ic(el.dataset.ic); }); }
  function applyStaticText() {
    document.documentElement.lang = lang;
    document.title = lang === 'zh-CN' ? 'StudyKit v0.6 · W0 原型' : 'StudyKit v0.6 · W0 prototype';
    $$('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
    $$('[data-i18n-html]').forEach((el) => { el.innerHTML = t(el.dataset.i18nHtml); });
    $$('[data-i18n-title]').forEach((el) => { el.title = t(el.dataset.i18nTitle); });
    $$('[data-i18n-placeholder]').forEach((el) => { el.placeholder = t(el.dataset.i18nPlaceholder); });
    $('#project-name').textContent = data().project;
    const sys = systemLang();
    $('#lang').innerHTML = [
      `<option value="system">${esc(t('langSystem', { lang: window.W0_I18N[sys].langName }))}</option>`,
      ...LANGS.map((l) => `<option value="${l}">${esc(window.W0_I18N[l].langName)}</option>`),
    ].join('');
    $('#lang').value = prefs.lang;
  }
  $('#lang').addEventListener('change', (e) => {
    prefs.lang = e.target.value; savePrefs();
    lang = prefs.lang === 'system' ? systemLang() : prefs.lang;
    log('language', { lang: prefs.lang });
    applyStaticText(); renderHeader(); render(); renderMessages(); renderChips();
    if (readerState) renderReader();
  });

  // ---------- theme (same tokens as the real app; follows the system until switched) ----------
  const darkQuery = matchMedia('(prefers-color-scheme: dark)');
  const isDark = () => (prefs.theme === 'system' ? darkQuery.matches : prefs.theme === 'dark');
  function applyTheme() {
    if (prefs.theme === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = prefs.theme;
    document.documentElement.classList.toggle('is-dark', isDark());
    $('#toggle-theme').innerHTML = ic(isDark() ? 'sun' : 'moon');
  }
  $('#toggle-theme').onclick = () => { prefs.theme = isDark() ? 'light' : 'dark'; savePrefs(); applyTheme(); log('theme', { theme: prefs.theme }); };
  darkQuery.addEventListener('change', applyTheme);

  // ---------- resizable panes ----------
  function applyLayout() {
    const L = prefs.layout;
    app.style.setProperty('--dw', (L.drawerHidden ? 0 : L.dw) + 'px');
    app.style.setProperty('--cw', (L.chatHidden ? 0 : L.cw) + 'px');
    app.style.setProperty('--rw', L.rw + 'px');
    app.classList.toggle('drawer-hidden', L.drawerHidden);
    app.classList.toggle('chat-hidden', L.chatHidden);
  }
  // side: 'left' (drawer), 'right' (chat), 'reader' (excerpt panel inside the reader)
  function startResize(side, e) {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const handle = e.currentTarget;
    try { handle.setPointerCapture(e.pointerId); } catch { /* synthetic events have no active pointer */ }
    handle.classList.add('dragging'); document.body.classList.add('resizing');
    const L = prefs.layout;
    const move = (ev) => {
      if (side === 'left') {
        const w = ev.clientX - app.getBoundingClientRect().left;
        if (w < 110) L.drawerHidden = true; else { L.drawerHidden = false; L.dw = clamp(w, 160, 460); }
      } else if (side === 'right') {
        const w = app.getBoundingClientRect().right - ev.clientX;
        if (w < 160) L.chatHidden = true; else { L.chatHidden = false; L.cw = clamp(w, 260, 680); }
      } else {
        const body = $('#reader .reader-body').getBoundingClientRect();
        L.rw = clamp(body.right - ev.clientX, 180, Math.max(200, body.width - 320));
      }
      applyLayout(); renderLinks();
    };
    const up = () => {
      handle.classList.remove('dragging'); document.body.classList.remove('resizing');
      handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); handle.removeEventListener('pointercancel', up);
      savePrefs(); log('resize', { side }); render();
    };
    handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', up); handle.addEventListener('pointercancel', up);
  }
  function resetSize(side) {
    const L = prefs.layout;
    if (side === 'left') { L.dw = DEFAULT_LAYOUT.dw; L.drawerHidden = false; }
    if (side === 'right') { L.cw = DEFAULT_LAYOUT.cw; L.chatHidden = false; }
    if (side === 'reader') L.rw = DEFAULT_LAYOUT.rw;
    savePrefs(); applyLayout(); render();
  }
  $('#split-left').addEventListener('pointerdown', (e) => startResize('left', e));
  $('#split-right').addEventListener('pointerdown', (e) => startResize('right', e));
  $('#split-left').addEventListener('dblclick', () => resetSize('left'));
  $('#split-right').addEventListener('dblclick', () => resetSize('right'));
  $('#toggle-drawer').onclick = () => { prefs.layout.drawerHidden = !prefs.layout.drawerHidden; savePrefs(); applyLayout(); render(); };
  $('#toggle-chat').onclick = () => { prefs.layout.chatHidden = !prefs.layout.chatHidden; savePrefs(); applyLayout(); unread = 0; renderUnread(); render(); };
  function showChat() { if (prefs.layout.chatHidden) { prefs.layout.chatHidden = false; savePrefs(); applyLayout(); unread = 0; renderUnread(); } }

  // ---------- coordinates ----------
  function toBoard(cx, cy) {
    const r = board.getBoundingClientRect();
    return { x: (cx - r.left - S.view.x) / S.view.z, y: (cy - r.top - S.view.y) / S.view.z };
  }
  function applyView() {
    layer.style.transform = `translate(${S.view.x}px, ${S.view.y}px) scale(${S.view.z})`;
    $('#zoom-label').textContent = Math.round(S.view.z * 100) + '%';
  }
  function viewportSpot() {
    const r = board.getBoundingClientRect();
    return toBoard(r.left + r.width / 2 - 100, r.top + r.height / 2 - 60);
  }
  // nearest top-left position (searching outward from `tl`, never above it) that does not overlap a card
  function freeSpot(tl, w = 240, h = 140) {
    const boxes = $$('.card', cardsEl).map((el) => ({ x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight }));
    const hit = (x, y) => boxes.some((b) => x < b.x + b.w + 16 && x + w + 16 > b.x && y < b.y + b.h + 16 && y + h + 16 > b.y);
    for (let r = 0; r < 25; r++) {
      const n = Math.max(1, r * 8);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const x = tl.x + Math.round(Math.cos(a) * r * 45), y = tl.y + Math.round(Math.sin(a) * r * 45);
        if (y >= tl.y - 10 && !hit(x, y)) return { x, y };
      }
    }
    return tl;
  }
  function cardWidth(id) { return cardsEl.querySelector(`[data-id="${id}"]`)?.offsetWidth || 230; }
  // pan so a newly placed card is fully visible
  function ensureVisible(id) {
    const el = cardsEl.querySelector(`[data-id="${id}"]`); if (!el) return;
    const r = board.getBoundingClientRect(), z = S.view.z, m = 24;
    const x = el.offsetLeft * z + S.view.x, y = el.offsetTop * z + S.view.y;
    const w = el.offsetWidth * z, h = el.offsetHeight * z;
    if (x + w > r.width - m) S.view.x -= x + w - (r.width - m);
    if (x < m) S.view.x += m - x;
    if (y + h > r.height - 70) S.view.y -= y + h - (r.height - 70);
    if (y < m) S.view.y += m - y;
    applyView(); save();
  }

  // ---------- cards ----------
  function addCard(type, props = {}) {
    const c = { id: uid(), type, x: 0, y: 0, text: '', ...props };
    S.cards[c.id] = c;
    save();
    return c;
  }
  function removeCard(id) {
    const c = S.cards[id];
    const removedLinks = S.links.filter((l) => l.from === id || l.to === id);
    delete S.cards[id];
    S.links = S.links.filter((l) => l.from !== id && l.to !== id);
    if (selected === id) selected = null;
    save(); render();
    toast(t('toastRemoved'), () => { S.cards[id] = c; S.links.push(...removedLinks); save(); render(); });
  }

  function pointStats(id) {
    const ls = S.links.filter((l) => l.to === id || l.from === id);
    const other = (l) => S.cards[l.from === id ? l.to : l.from];
    const by = (rel) => ls.filter((l) => l.rel === rel).map(other).filter(Boolean);
    const sup = by('supports'), con = by('contradicts'), lim = by('qualifies');
    const srcIds = new Set(sup.map((c) => c.srcId).filter(Boolean));
    const c = S.cards[id];
    const gaps = [];
    if (!sup.length) gaps.push(t('gapNoSupport'));
    else if (srcIds.size < 2) gaps.push(t('gapOneSource'));
    if (!c.reason) gaps.push(t('gapReason'));
    if (!con.length) gaps.push(t('gapNoCounter'));
    return { sup, con, lim, gaps };
  }
  function cardGaps(c) {
    if (c.type === 'point') return pointStats(c.id).gaps;
    if (c.type === 'question' && !S.links.some((l) => l.from === c.id || l.to === c.id)) return [t('gapQuestion')];
    if (c.type === 'task' && !c.done) return [t('gapTask')];
    return [];
  }
  function talkCount(id) { return S.messages.filter((m) => m.anchor === id || (m.refs || []).some((r) => r.kind === 'card' && r.id === id)).length; }
  function cardTitle(c) { return c.type === 'source' ? (src(c.srcId)?.title || '') : (c.text || kindLabel(c.type)); }

  function cardHtml(c) {
    const ai = c.fromAi ? `<span class="ai-tag">${ic('ai')}${esc(t('aiAdopted'))}</span>` : '';
    const talks = talkCount(c.id);
    const talk = talks ? `<span class="talk-count">${ic('chat')}${talks}</span>` : '';
    let body = `<div class="kind">${ic(KIND_ICON[c.type])}<span>${esc(kindLabel(c.type))}</span>${ai}${talk}</div>`;
    if (c.type === 'source') {
      const s = src(c.srcId); const st = srcState(c.srcId);
      body += `<div class="text">${esc(s?.title)}</div><div class="foot">${esc(s?.short)}${esc(t('dblRead'))}</div>`;
      body += `<button class="ex-toggle" data-act="toggle-ex">${esc(t('excerptsToggle', { n: st.excerpts.length }))}${ic(c.expanded ? 'chevDown' : 'chevRight')}</button>`;
      if (c.expanded && st.excerpts.length) {
        body += '<div class="ex-list">' + st.excerpts.map((e) => {
          const on = Object.values(S.cards).some((k) => k.exId === e.id);
          return `<div class="ex-row ${on ? 'on' : ''}" draggable="true" data-ex="${e.id}" data-src="${c.srcId}">“${esc(clip(e.text, 48))}”<br><small>${esc(t('pageShort', { n: e.page }))}${esc(on ? t('exOnBoard') : t('exPlace'))}</small></div>`;
        }).join('') + '</div>';
      }
    } else if (c.type === 'excerpt') {
      const s = src(c.srcId);
      body += `<div class="text">${esc(c.text)}</div><div class="foot">${esc(s?.short || '')} · ${esc(t('pageShort', { n: c.page }))}</div>`;
    } else {
      body += `<div class="text" data-edit="text" data-ph="${esc(t('textPh'))}">${esc(c.text)}</div>`;
      if (c.type === 'point') {
        const st = pointStats(c.id);
        body += `<div class="reason" contenteditable="true" data-reason="1" data-ph="${esc(t('reasonPh'))}">${esc(c.reason || '')}</div>`;
        body += `<div class="slots"><span class="sup ${st.sup.length ? 'n' : ''}">${esc(t('slotSup', { n: st.sup.length }))}</span><span class="con ${st.con.length ? 'n' : ''}">${esc(t('slotCon', { n: st.con.length }))}</span><span class="lim ${st.lim.length ? 'n' : ''}">${esc(t('slotLim', { n: st.lim.length }))}</span></div>`;
        if (st.gaps.length) body += '<div class="gaps">' + st.gaps.slice(0, 3).map((g) => `<span>${ic('gap')}${esc(g)}</span>`).join('') + '</div>';
      }
      if (c.author || c.fromMsgs) {
        const who = c.author ? t('saidIn', { who: memberName(c.author) }) : t('fromChat');
        body += `<div class="foot">${esc(who)}${c.fromMsgs ? ' · ' + esc(t('nMsgs', { n: c.fromMsgs.length })) : ''}</div>`;
      }
    }
    body += `<div class="handle" title="${esc(t('linkHandle'))}"></div>`;
    if (selected === c.id && editing !== c.id) {
      const btns = [];
      if (c.type === 'idea' || c.type === 'question') btns.push(`<button data-act="promote">${ic('point')}${esc(t('toolPromote'))}</button>`);
      btns.push(`<button data-act="discuss">${ic('chat')}${esc(t('toolDiscuss'))}</button>`);
      if (c.type === 'source') btns.push(`<button data-act="read">${ic('read')}${esc(t('toolRead'))}</button>`);
      btns.push(`<button data-act="remove">${ic('remove')}${esc(t('toolRemove'))}</button>`);
      body += `<div class="ctool">${btns.join('')}</div>`;
    }
    return body;
  }

  function render() {
    applyView();
    document.body.classList.toggle('lens-gaps', S.lens === 'gaps');
    cardsEl.innerHTML = '';
    for (const c of Object.values(S.cards)) {
      const el = document.createElement('div');
      el.className = `card ${c.type}${c.fromAi ? ' ai' : ''}${selected === c.id ? ' sel' : ''}${cardGaps(c).length ? ' gap' : ''}`;
      el.dataset.id = c.id;
      el.style.left = c.x + 'px'; el.style.top = c.y + 'px';
      el.innerHTML = cardHtml(c);
      cardsEl.appendChild(el);
    }
    $('#empty').hidden = Object.keys(S.cards).length > 0;
    renderLinks();
    renderDrawer();
    renderGapsPanel();
    $$('.lenses button').forEach((b) => b.classList.toggle('on', b.dataset.lens === S.lens));
    if (S.lens === 'outline') renderOutline(); else $('#outline').hidden = true;
    if (typeof renderDigest === 'function' && !$('#digest').contains(document.activeElement)) renderDigest();
  }

  function center(id) {
    const el = cardsEl.querySelector(`[data-id="${id}"]`);
    if (!el) return null;
    return { x: el.offsetLeft + el.offsetWidth / 2, y: el.offsetTop + el.offsetHeight / 2 };
  }
  function renderLinks(temp) {
    let html = '';
    for (const l of S.links) {
      const a = center(l.from), b = center(l.to);
      if (!a || !b) continue;
      const label = relLabel(l.rel);
      const dash = l.rel === 'from' || l.rel === 'related' ? 'stroke-dasharray="5 5"' : '';
      html += `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" class="ln-${l.rel}" stroke-width="${label ? 2.5 : 1.5}" stroke-linecap="round" ${dash} />`;
      if (label) {
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, w = Math.max(40, label.length * 8 + 16);
        html += `<g class="lbl ln-${l.rel}" data-link="${l.id}"><rect x="${mx - w / 2}" y="${my - 11}" width="${w}" height="22" rx="11" stroke-width="1.5" /><text x="${mx}" y="${my + 4}" text-anchor="middle" font-size="11.5">${esc(label)}</text></g>`;
      }
    }
    if (temp) html += `<line x1="${temp.a.x}" y1="${temp.a.y}" x2="${temp.b.x}" y2="${temp.b.y}" class="ln-temp" stroke-width="2" stroke-dasharray="4 4" />`;
    linksSvg.innerHTML = html;
  }

  // ---------- drawer ----------
  function renderDrawer() {
    $('#source-list').innerHTML = allSources().map((s) => {
      const st = srcState(s.id);
      const status = st.excerpts.length ? `<span class="status has">${esc(t('statusExcerpts', { n: st.excerpts.length }))}</span>` : `<span class="status">${esc(st.read ? t('statusRead') : t('statusNotRead'))}</span>`;
      const onBoard = sourceCardId(s.id) ? t('onBoard') : '';
      return `<div class="src-item" draggable="true" data-src="${s.id}"><div class="t">${esc(s.title)}</div><div class="m"><span>${esc(s.short + onBoard)}</span>${status}</div></div>`;
    }).join('');
  }
  $('#source-list').addEventListener('click', (e) => { const it = e.target.closest('.src-item'); if (it) openReader(it.dataset.src); });
  $('#source-list').addEventListener('dragstart', (e) => {
    const it = e.target.closest('.src-item'); if (!it) return;
    e.dataTransfer.setData('text/x-w0', JSON.stringify({ kind: 'source', id: it.dataset.src }));
  });
  $('#file-input').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) { const s = importFile(f); openReader(s.id); } e.target.value = ''; });
  function importFile(file) {
    const s = {
      id: uid('s'), title: file.name.replace(/\.pdf$/i, ''), short: file.name.slice(0, 16), authors: t('importAuthors'), year: '', imported: true,
      pages: [{ n: 1, paras: [t('importPara1'), t('importPara2')] }],
    };
    S.imported.push(s); save(); log('import'); renderDrawer();
    return s;
  }

  // ---------- placing things on the board ----------
  function placeSource(id, p) {
    const tl = p ? { x: p.x - 110, y: p.y - 30 } : freeSpot(viewportSpot());
    const existing = sourceCardId(id);
    if (existing) Object.assign(S.cards[existing], tl);
    else { addCard('source', { srcId: id, ...tl, expanded: srcState(id).excerpts.length > 0 }); log('source-on-board', { src: id }); }
    save(); render();
  }
  function placeExcerpt(srcId, exId, p) {
    const e2 = srcState(srcId).excerpts.find((x) => x.id === exId);
    if (!e2) return;
    const already = Object.values(S.cards).find((k) => k.exId === exId);
    if (already) { focusCard(already.id); return; }
    const sc = sourceCardId(srcId);
    let tl;
    if (p) tl = { x: p.x - 110, y: p.y - 30 };
    else { const s = S.cards[sc]; tl = freeSpot(s ? { x: s.x + cardWidth(sc) + 40, y: s.y } : viewportSpot()); }
    const c = addCard('excerpt', { srcId, exId, page: e2.page, text: e2.text, ...tl });
    if (sc) S.links.push({ id: uid('l'), from: sc, to: c.id, rel: 'from' });
    log('excerpt-on-board'); selected = c.id; save(); render(); ensureVisible(c.id);
  }

  // ---------- board: drop ----------
  board.addEventListener('dragover', (e) => {
    if (e.dataTransfer.types.includes('text/x-w0') || e.dataTransfer.types.includes('Files')) { e.preventDefault(); board.classList.add('drop-ok'); }
  });
  board.addEventListener('dragleave', (e) => { if (e.target === board) board.classList.remove('drop-ok'); });
  board.addEventListener('drop', (e) => {
    e.preventDefault(); board.classList.remove('drop-ok');
    const p = toBoard(e.clientX, e.clientY);
    if (e.dataTransfer.files.length) {
      const s = importFile(e.dataTransfer.files[0]);
      placeSource(s.id, p); return;
    }
    let d; try { d = JSON.parse(e.dataTransfer.getData('text/x-w0')); } catch { return; }
    if (d.kind === 'source') placeSource(d.id, p);
    else if (d.kind === 'excerpt') placeExcerpt(d.src, d.ex, p);
    else if (d.kind === 'message') {
      const m = S.messages.find((x) => x.id === d.id);
      if (!m) return;
      const c = addCard('quote', { text: messageText(m), author: m.author, fromMsgs: [m.id], x: p.x - 95, y: p.y - 30 });
      selected = c.id; log('message-to-board'); save(); render();
    }
  });

  // ---------- board: pointer ----------
  let drag = null;
  board.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('#bottom-bar, #reader, #outline, #gaps-panel, #rel-menu, #sel-pop')) return;
    hideRelMenu();
    const cardEl = e.target.closest('.card');
    if (e.target.closest('[contenteditable="true"], .ctool button, .ex-toggle, .ex-row')) return;
    if (e.target.closest('.lbl')) return;
    if (cardEl) {
      const id = cardEl.dataset.id;
      if (e.target.classList.contains('handle')) {
        drag = { mode: 'link', from: id, a: center(id) };
      } else {
        if (editing && editing !== id) commitEdit();
        if (selected !== id) { selected = id; render(); }
        const c = S.cards[id];
        drag = { mode: 'move', id, sx: e.clientX, sy: e.clientY, ox: c.x, oy: c.y, moved: false };
      }
      board.setPointerCapture(e.pointerId);
    } else {
      if (editing) commitEdit();
      if (selected) { selected = null; render(); }
      drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, vx: S.view.x, vy: S.view.y };
      board.classList.add('panning');
      board.setPointerCapture(e.pointerId);
    }
  });
  board.addEventListener('pointermove', (e) => {
    if (!drag) return;
    if (drag.mode === 'pan') {
      S.view.x = drag.vx + e.clientX - drag.sx; S.view.y = drag.vy + e.clientY - drag.sy; applyView();
    } else if (drag.mode === 'move') {
      const dx = (e.clientX - drag.sx) / S.view.z, dy = (e.clientY - drag.sy) / S.view.z;
      if (!drag.moved && Math.hypot(dx, dy) < 3) return;
      drag.moved = true;
      const c = S.cards[drag.id]; c.x = drag.ox + dx; c.y = drag.oy + dy;
      const el = cardsEl.querySelector(`[data-id="${drag.id}"]`); el.style.left = c.x + 'px'; el.style.top = c.y + 'px';
      renderLinks();
      const overChat = document.elementFromPoint(e.clientX, e.clientY)?.closest('#chat');
      $('#chat').classList.toggle('drop-ok', !!overChat);
    } else if (drag.mode === 'link') {
      renderLinks({ a: drag.a, b: toBoard(e.clientX, e.clientY) });
    }
  });
  board.addEventListener('pointerup', (e) => {
    if (!drag) return;
    const d = drag; drag = null;
    board.classList.remove('panning'); $('#chat').classList.remove('drop-ok');
    if (d.mode === 'move' && d.moved) {
      const overChat = document.elementFromPoint(e.clientX, e.clientY)?.closest('#chat');
      if (overChat) {
        const c = S.cards[d.id]; c.x = d.ox; c.y = d.oy;
        addChip({ kind: 'card', id: d.id }); log('card-to-chat');
        $('#input').focus();
      }
      save(); render();
    } else if (d.mode === 'pan') save();
    else if (d.mode === 'link') {
      renderLinks();
      const tEl = document.elementFromPoint(e.clientX, e.clientY)?.closest('.card');
      if (tEl && tEl.dataset.id !== d.from) connect(d.from, tEl.dataset.id, e.clientX, e.clientY);
    }
  });
  board.addEventListener('wheel', (e) => {
    if (e.target.closest('#reader, #outline, #gaps-panel')) return;
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      const r = board.getBoundingClientRect();
      const mx = e.clientX - r.left, my = e.clientY - r.top;
      const z = clamp(S.view.z * Math.exp(-e.deltaY * 0.01), 0.25, 2.5);
      S.view.x = mx - (mx - S.view.x) * (z / S.view.z); S.view.y = my - (my - S.view.y) * (z / S.view.z); S.view.z = z;
    } else { S.view.x -= e.deltaX; S.view.y -= e.deltaY; }
    applyView(); save();
  }, { passive: false });

  board.addEventListener('dblclick', (e) => {
    // pointer capture retargets click events to #board, so look up what is really under the pointer
    const hit = document.elementFromPoint(e.clientX, e.clientY) || e.target;
    if (hit.closest('#bottom-bar, #reader, #outline, #gaps-panel, .ctool')) return;
    const cardEl = hit.closest('.card');
    if (cardEl) {
      const c = S.cards[cardEl.dataset.id];
      if (c.type === 'source') openReader(c.srcId);
      else if (c.type === 'excerpt') openReader(c.srcId, c.page);
      else if (!hit.closest('.reason')) startEdit(c.id);
      return;
    }
    const p = toBoard(e.clientX, e.clientY);
    const c = addCard('idea', { x: p.x - 95, y: p.y - 20, mine: true });
    render(); startEdit(c.id);
  });

  // card toolbar / toggles
  cardsEl.addEventListener('click', (e) => {
    const row = e.target.closest('.ex-row');
    if (row) { placeExcerpt(row.dataset.src, row.dataset.ex); return; }
    const btn = e.target.closest('[data-act]'); if (!btn) return;
    const id = btn.closest('.card').dataset.id, c = S.cards[id];
    const act = btn.dataset.act;
    if (act === 'toggle-ex') { c.expanded = !c.expanded; save(); render(); }
    else if (act === 'promote') { c.type = 'point'; c.reason = c.reason || ''; log('promote'); save(); render(); toast(t('toastPromoted')); }
    else if (act === 'discuss') { addChip({ kind: 'card', id }); showChat(); $('#input').focus(); log('discuss'); }
    else if (act === 'read') openReader(c.srcId);
    else if (act === 'remove') removeCard(id);
  });
  cardsEl.addEventListener('dragstart', (e) => {
    const row = e.target.closest('.ex-row'); if (!row) return;
    e.dataTransfer.setData('text/x-w0', JSON.stringify({ kind: 'excerpt', ex: row.dataset.ex, src: row.dataset.src }));
  });
  cardsEl.addEventListener('focusout', (e) => {
    if (e.target.dataset.reason) {
      const id = e.target.closest('.card').dataset.id;
      S.cards[id].reason = e.target.textContent.trim(); save(); render();
    }
  });
  cardsEl.addEventListener('keydown', (e) => {
    if (e.target.dataset.reason && (e.key === 'Enter' || e.key === 'Escape')) { e.preventDefault(); e.target.blur(); }
  });

  // ---------- editing ----------
  function startEdit(id) {
    editing = id; selected = id; render();
    const el = cardsEl.querySelector(`[data-id="${id}"] [data-edit]`);
    if (!el) return;
    el.contentEditable = 'true'; el.focus();
    const r = document.createRange(); r.selectNodeContents(el); r.collapse(false);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    el.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        const c = S.cards[id];
        const next = (c.type === 'idea' || c.type === 'question') && el.textContent.trim();
        const h = el.closest('.card').offsetHeight;
        commitEdit();
        if (next && S.cards[id]) { const n = addCard('idea', { x: c.x, y: c.y + h + 14, mine: true }); render(); startEdit(n.id); }
      } else if (e.key === 'Escape') { e.preventDefault(); commitEdit(); }
    };
    el.onblur = () => { if (editing === id) commitEdit(); };
  }
  function commitEdit() {
    const id = editing; if (!id) return;
    editing = null;
    const el = cardsEl.querySelector(`[data-id="${id}"] [data-edit]`);
    const c = S.cards[id];
    if (!c) return;
    const text = (el ? el.textContent : c.text).trim();
    if (!text && (c.type === 'idea' || c.type === 'question')) { delete S.cards[id]; selected = null; save(); render(); return; }
    c.text = text;
    if (c.type === 'idea' && /[?？]$/.test(text)) c.type = 'question';
    if (c.type === 'question' && !/[?？]$/.test(text)) c.type = 'idea';
    if (c.mine) log('idea-written');
    save(); render();
  }

  // ---------- connecting ----------
  const EVIDENCE_TYPES = ['excerpt', 'idea', 'question', 'quote', 'decision', 'source'];
  function connect(a, b, cx, cy) {
    const A = S.cards[a], B = S.cards[b];
    const point = A.type === 'point' ? A : B.type === 'point' ? B : null;
    const other = point === A ? B : A;
    if (S.links.some((l) => (l.from === a && l.to === b) || (l.from === b && l.to === a))) { toast(t('toastAlreadyLinked')); return; }
    if (point && other.type !== 'point' && EVIDENCE_TYPES.includes(other.type)) {
      showRelMenu(cx, cy, other, point);
    } else {
      const l = { id: uid('l'), from: a, to: b, rel: 'related' };
      S.links.push(l); save(); render(); log('link', { rel: 'related' });
      toast(t('toastLinkedRelated'), () => { S.links = S.links.filter((x) => x.id !== l.id); save(); render(); });
    }
  }
  function showRelMenu(cx, cy, from, point) {
    const r = board.getBoundingClientRect();
    const m = $('#rel-menu');
    m.innerHTML = `<div class="q">${esc(t('relQ', { kind: t('plain_' + from.type) }))}</div>
      <button data-rel="supports"><span class="sw"></span>${esc(t('relSupports'))}</button>
      <button data-rel="contradicts"><span class="sw"></span>${esc(t('relContradicts'))}</button>
      <button data-rel="qualifies"><span class="sw"></span>${esc(t('relQualifies'))}</button>
      <button data-rel="related"><span class="sw"></span>${esc(t('relRelated'))}</button>`;
    m.style.left = cx - r.left + 'px'; m.style.top = cy - r.top + 'px'; m.hidden = false;
    m.onclick = (e) => {
      const rel = e.target.dataset.rel; if (!rel) return;
      const l = { id: uid('l'), from: from.id, to: point.id, rel };
      S.links.push(l); hideRelMenu(); save(); render(); log('link', { rel, fromType: from.type });
      toast(t('toastLinkedAs', { rel: relLabel(rel) || t('rel_related') }), () => { S.links = S.links.filter((x) => x.id !== l.id); save(); render(); log('undo-link'); });
      checkTaskDone();
    };
  }
  function hideRelMenu() { $('#rel-menu').hidden = true; }
  linksSvg.addEventListener('click', (e) => {
    const g = e.target.closest('.lbl'); if (!g) return;
    const l = S.links.find((x) => x.id === g.dataset.link);
    S.links = S.links.filter((x) => x !== l); save(); render();
    toast(t('toastLinkRemoved', { rel: relLabel(l.rel) }), () => { S.links.push(l); save(); render(); });
  });

  // ---------- reader ----------
  function openReader(srcId, page) {
    readerState = { srcId, page };
    const st = srcState(srcId);
    if (!st.read) { st.read = true; log('read', { src: srcId }); }
    save(); renderReader(); renderDrawer();
  }
  function closeReader() { readerState = null; $('#reader').hidden = true; $('#sel-pop').hidden = true; render(); }
  function renderReader() {
    const s = src(readerState.srcId), st = srcState(s.id);
    const highlight = (p, n) => {
      let h = esc(p);
      for (const e of st.excerpts.filter((x) => x.page === n)) h = h.split(esc(e.text)).join(`<mark>${esc(e.text)}</mark>`);
      return h;
    };
    const onBoard = !!sourceCardId(s.id);
    $('#reader').innerHTML = `
      <div class="ov-head">${ic('source')}<span class="t">${esc(s.title)}</span><span class="tip">${esc(s.authors)} ${s.year}</span>${onBoard ? '' : `<button id="place-src">${ic('board')}${esc(t('readerPlace'))}</button>`}<button id="close-reader">${ic('back')}${esc(t('readerBack'))}</button></div>
      <div class="reader-body">
        <div class="pages">${s.pages.map((pg) => `<div class="page" data-n="${pg.n}"><div class="pn">${esc(t('pageLabel', { n: pg.n }))}</div>${pg.paras.map((p) => `<p>${highlight(p, pg.n)}</p>`).join('')}</div>`).join('')}</div>
        <div class="splitter" id="split-reader" title="${esc(t('splitHint'))}"></div>
        <div class="side"><h4>${esc(t('readerSideTitle', { n: st.excerpts.length }))}</h4>
          ${st.excerpts.length ? st.excerpts.map((e) => `<div class="ex-row">“${esc(e.text)}”<br><small>${esc(t('pageShort', { n: e.page }))}</small></div>`).join('') : `<p class="tip">${t('readerSideTip')}</p>`}
          <p class="tip">${esc(onBoard ? t('readerOnBoard') : t('readerNotOnBoard'))}</p>
        </div>
      </div>`;
    $('#reader').hidden = false;
    $('#close-reader').onclick = closeReader;
    const ps = $('#place-src');
    if (ps) ps.onclick = () => { placeSource(s.id); renderReader(); toast(t('toastPlacedSource')); };
    $('#split-reader').addEventListener('pointerdown', (e) => startResize('reader', e));
    $('#split-reader').addEventListener('dblclick', () => resetSize('reader'));
    if (readerState.page) {
      const pg = $(`#reader .page[data-n="${readerState.page}"]`);
      if (pg) { pg.scrollIntoView({ block: 'start' }); pg.classList.add('flash'); }
      readerState.page = null;
    }
  }
  let pendingSel = null;
  $('#reader').addEventListener('mouseup', () => {
    setTimeout(() => {
      const sel = getSelection(); const text = sel.toString().trim().replace(/\s+/g, ' ');
      const pop = $('#sel-pop');
      if (!sel.rangeCount || text.length < 4) { pop.hidden = true; return; }
      const elOf = (n) => (n?.nodeType === 1 ? n : n?.parentElement);
      const pageEl = elOf(sel.anchorNode)?.closest('.page');
      const inPara = elOf(sel.anchorNode)?.closest('p') || elOf(sel.focusNode)?.closest('p');
      if (!pageEl || !inPara) { pop.hidden = true; return; }
      const rr = sel.getRangeAt(0).getBoundingClientRect(), br = board.getBoundingClientRect();
      pendingSel = { text, page: Number(pageEl.dataset.n) };
      pop.style.left = rr.left - br.left + 'px'; pop.style.top = rr.top - br.top - 36 + 'px'; pop.hidden = false;
    }, 0);
  });
  $('#sel-pop').addEventListener('mousedown', (e) => e.preventDefault());
  $('#sel-pop').addEventListener('click', (e) => {
    const act = e.target.dataset.act; if (!act || !pendingSel) return;
    const s = readerState.srcId;
    if (act === 'excerpt') {
      const st = srcState(s);
      st.excerpts.push({ id: uid('e'), text: pendingSel.text, page: pendingSel.page });
      log('excerpt', { n: st.excerpts.length });
      const sc = sourceCardId(s); if (sc) S.cards[sc].expanded = true;
      save();
      toast(t('toastExcerptSaved', { n: st.excerpts.length }));
    } else {
      addChip({ kind: 'quote', srcId: s, page: pendingSel.page, text: pendingSel.text }); log('quote-to-chat');
      showChat();
    }
    getSelection().removeAllRanges(); $('#sel-pop').hidden = true; pendingSel = null;
    renderReader(); renderDrawer();
  });

  // ---------- lenses ----------
  $$('.lenses button').forEach((b) => b.onclick = () => { S.lens = b.dataset.lens; log('lens', { lens: S.lens }); save(); render(); });
  function renderGapsPanel() {
    const p = $('#gaps-panel');
    if (S.lens !== 'gaps') { p.hidden = true; return; }
    const items = Object.values(S.cards).map((c) => ({ c, g: cardGaps(c) })).filter((x) => x.g.length);
    p.innerHTML = `<h4>${esc(t('gapsTitle', { n: items.length }))}</h4>` + (items.length ? items.map(({ c, g }) => `<div class="gap-item" data-id="${c.id}">${esc(clip(cardTitle(c), 30))}<small>${g.map(esc).join(' · ')}</small></div>`).join('') : `<p class="tip">${esc(t('noGaps'))}</p>`);
    p.hidden = false;
  }
  $('#gaps-panel').addEventListener('click', (e) => { const it = e.target.closest('.gap-item'); if (it) focusCard(it.dataset.id); });
  function renderOutline() {
    const cs = Object.values(S.cards);
    const pts = cs.filter((c) => c.type === 'point');
    const line = (c) => c.type === 'excerpt' ? `“${esc(c.text)}” <span class="ol-label">${esc(src(c.srcId)?.short)} ${esc(t('pageShort', { n: c.page }))}</span>` : esc(cardTitle(c));
    const section = (title, list) => list.length ? `<h3>${esc(title)}</h3><ul>${list.map((c) => `<li>${line(c)}</li>`).join('')}</ul>` : '';
    const empty = `<span class="ol-label">${esc(t('outlineEmpty'))}</span>`;
    let h = pts.map((p) => {
      const st = pointStats(p.id);
      const sub = (lbl, l) => `<div class="ol-label">${esc(lbl)}</div><ul>${l.length ? l.map((c) => `<li>${line(c)}</li>`).join('') : `<li>${empty}</li>`}</ul>`;
      return `<h3>${esc(t('outlinePoint', { t: p.text }))}</h3><div class="ol-label">${esc(t('outlineWhy'))}</div><ul><li>${p.reason ? esc(p.reason) : empty}</li></ul>${sub(t('rel_supports'), st.sup)}${sub(t('rel_contradicts'), st.con)}${sub(t('rel_qualifies'), st.lim)}`;
    }).join('');
    h += section(t('outlineDecisions'), cs.filter((c) => c.type === 'decision'));
    h += section(t('outlineQuestions'), cs.filter((c) => c.type === 'question'));
    h += section(t('outlineTasks'), cs.filter((c) => c.type === 'task'));
    h += section(t('outlineLoose'), cs.filter((c) => c.type === 'idea' && !S.links.some((l) => l.from === c.id || l.to === c.id)));
    $('#outline').innerHTML = `<div class="ov-head">${ic('outline')}<span class="t">${esc(t('outlineTitle'))}</span><span class="tip">${esc(t('outlineHint'))}</span><button id="close-outline">${ic('back')}${esc(t('outlineBack'))}</button></div><div class="outline-body">${h || `<p class="tip">${esc(t('outlineNone'))}</p>`}</div>`;
    $('#outline').hidden = false;
    $('#close-outline').onclick = () => { S.lens = 'board'; save(); render(); };
  }
  function focusCard(id) {
    const c = S.cards[id]; if (!c) return;
    const r = board.getBoundingClientRect();
    if (S.lens === 'outline') S.lens = 'board';
    S.view.x = r.width / 2 - (c.x + 110) * S.view.z; S.view.y = r.height / 2 - (c.y + 40) * S.view.z;
    selected = id; save(); render();
  }
  $('#fit').onclick = () => {
    const cs = Object.values(S.cards); if (!cs.length) return;
    const xs = cs.map((c) => c.x), ys = cs.map((c) => c.y);
    const minX = Math.min(...xs) - 40, minY = Math.min(...ys) - 40, maxX = Math.max(...xs) + 300, maxY = Math.max(...ys) + 220;
    const r = board.getBoundingClientRect();
    const z = clamp(Math.min(r.width / (maxX - minX), (r.height - 60) / (maxY - minY)), 0.25, 1.2);
    S.view = { z, x: -minX * z + (r.width - (maxX - minX) * z) / 2, y: -minY * z + 10 };
    save(); applyView();
  };

  // ---------- chat ----------
  let unread = 0;
  function renderUnread() { const u = $('#unread'); u.hidden = !unread; u.textContent = unread; }
  function addChip(ch) {
    if (S.chips.some((x) => JSON.stringify(x) === JSON.stringify(ch))) return;
    S.chips.push(ch); save(); renderChips();
  }
  function chipLabel(r) {
    if (r.kind === 'card') { const c = S.cards[r.id]; return c ? `${kindLabel(c.type)}: ${clip(cardTitle(c), 18)}` : '—'; }
    if (r.kind === 'quote') return `“${clip(r.text, 16)}” ${src(r.srcId)?.short || ''} ${t('pageShort', { n: r.page })}`;
    return '';
  }
  function renderChips() {
    $('#chips').innerHTML = S.chips.map((r, i) => `<span class="chip" data-i="${i}">${esc(chipLabel(r))}<span class="x" data-x="${i}">${ic('close')}</span></span>`).join('');
  }
  $('#chips').addEventListener('click', (e) => { if (e.target.dataset.x !== undefined) { S.chips.splice(Number(e.target.dataset.x), 1); save(); renderChips(); } });

  // Preset messages are stored as keys, so they follow the language; typed and AI-written text stays as written.
  function messageText(m) {
    if (m.sys === 'marked') return t('sysMarked', { me: memberName('me'), who: memberName(m.who), kind: t('plain_' + m.markType) });
    if (m.key) return t(m.key, m.vars || {});
    return m.text;
  }
  function post(m) {
    m.id = uid('m'); m.t = Date.now(); m.refs ||= [];
    S.messages.push(m); save(); renderMessages();
    if (m.author !== 'ai' && m.author !== 'sys') scheduleDigest();
    if (prefs.layout.chatHidden && m.author !== 'me' && m.author !== 'sys') { unread++; renderUnread(); }
    return m;
  }
  function renderMessages() {
    const box = $('#messages');
    box.innerHTML = S.messages.map((m) => {
      const text = messageText(m);
      if (m.author === 'sys') return `<div class="msg sys">${esc(text)}</div>`;
      const refs = m.refs.length ? `<div class="refs">${m.refs.map((r, i) => `<span class="chip" data-ref="${m.id}:${i}">${esc(chipLabel(r))}</span>`).join('')}</div>` : '';
      const ctx = m.ctx ? `<div class="ctx">${ic('ai')}${esc(m.ctx)}</div>` : '';
      const marked = m.marked ? `<div class="marked">${ic(KIND_ICON[m.marked] || 'check')}${esc(t('markedAs', { kind: t('plain_' + m.marked) }))}</div>` : '';
      let drafts = '';
      if (m.drafts?.length) {
        drafts = '<div class="drafts">' + m.drafts.map((d, i) => `<div class="draft ${d.status || ''}"><div class="dk">${ic(KIND_ICON[d.type])}${esc(t('draftOf', { kind: kindLabel(d.type) }))}${d.fromMsgs ? esc(t('fromNMsgs', { n: d.fromMsgs.length })) : ''}</div>${esc(d.text)}${d.status ? `<div class="dk">${esc(d.status === 'placed' ? t('draftPlaced') : t('draftIgnored'))}</div>` : `<div class="da"><button data-draft="${m.id}:${i}:place">${ic('board')}${esc(t('placeOnBoard'))}</button><button data-draft="${m.id}:${i}:ignore">${esc(t('ignore'))}</button></div>`}</div>`).join('') + '</div>';
        if (m.drafts.filter((d) => !d.status).length > 1) drafts += `<button class="all-btn" data-all="${m.id}">${esc(t('placeAll'))}</button>`;
      }
      const ask = m.ask && !m.askDone ? `<div class="ask"><button data-ask="${m.id}:self">${esc(t('askSelf'))}</button><button data-ask="${m.id}:now">${esc(t('askNow'))}</button></div>` : '';
      const acts = m.author !== 'ai' ? `<div class="acts"><button data-mark="${m.id}:decision">${ic('decision')}${esc(t('markDecision'))}</button><button data-mark="${m.id}:question">${ic('question')}${esc(t('markQuestion'))}</button><button data-mark="${m.id}:task">${ic('task')}${esc(t('markTask'))}</button></div>` : '';
      return `<div class="msg ${m.author === 'me' ? 'me' : m.author === 'ai' ? 'ai' : ''}" data-id="${m.id}">
        <span class="avatar m-${m.author}">${esc(memberName(m.author).slice(0, 1))}</span>
        <div class="body"><div class="who">${esc(memberName(m.author))}</div>${ctx}${text ? `<div class="bubble" draggable="true">${esc(text)}</div>` : ''}${refs}${drafts}${ask}${marked}</div>${acts}</div>`;
    }).join('');
    box.scrollTop = box.scrollHeight;
  }
  $('#messages').addEventListener('dragstart', (e) => {
    const b = e.target.closest('.bubble'); if (!b) return;
    e.dataTransfer.setData('text/x-w0', JSON.stringify({ kind: 'message', id: b.closest('.msg').dataset.id }));
  });
  $('#messages').addEventListener('click', (e) => {
    const tg = e.target;
    if (tg.dataset.mark) {
      const [mid, type] = tg.dataset.mark.split(':');
      const m = S.messages.find((x) => x.id === mid);
      markMessages([m], type, messageText(m));
      log('mark', { kind: type });
    } else if (tg.dataset.draft) {
      const [mid, i, act] = tg.dataset.draft.split(':');
      const m = S.messages.find((x) => x.id === mid);
      placeDraft(m, Number(i), act); renderMessages();
    } else if (tg.dataset.all) {
      const m = S.messages.find((x) => x.id === tg.dataset.all);
      m.drafts.forEach((d, i) => { if (!d.status) placeDraft(m, i, 'place'); });
      renderMessages();
    } else if (tg.dataset.ask) {
      const [mid, choice] = tg.dataset.ask.split(':');
      const m = S.messages.find((x) => x.id === mid); m.askDone = true;
      if (choice === 'self') { post({ author: 'ai', text: t('gapSelfReply') }); log('think-first-accepted'); }
      else { S.askedEarly = true; log('think-first-skipped'); aiGapDrafts(m.refs, t('gapNoteSkipped')); }
      save(); renderMessages();
    } else if (tg.closest('.chip[data-ref]')) {
      const [mid, i] = tg.closest('.chip').dataset.ref.split(':');
      const r = S.messages.find((x) => x.id === mid).refs[Number(i)];
      if (r.kind === 'card') focusCard(r.id); else openReader(r.srcId, r.page);
    }
  });
  // Turn one or more messages into a card on the board (a person's action, never the AI's).
  function markMessages(msgs, type, text, extra = {}) {
    const r = board.getBoundingClientRect();
    const p = freeSpot(toBoard(r.right - 300, r.top + 30));
    const c = addCard(type, { text, author: msgs.length === 1 ? msgs[0].author : undefined, fromMsgs: msgs.map((m) => m.id), ...extra, ...p });
    msgs.forEach((m) => { m.marked = type; (m.settled ||= []).push(type); });
    post({ author: 'sys', sys: 'marked', who: msgs[0].author, markType: type });
    selected = c.id; save(); render(); ensureVisible(c.id); renderDigest();
    return c;
  }

  function placeDraft(m, i, act) {
    const d = m.drafts[i];
    if (act === 'ignore') { d.status = 'ignored'; log('draft-ignored'); save(); return; }
    const near = S.cards[m.near];
    const p = freeSpot(near ? { x: near.x + cardWidth(near.id) + 40, y: near.y } : viewportSpot());
    const c = addCard(d.type, { text: d.text, fromAi: true, fromMsgs: d.fromMsgs, ...p });
    d.status = 'placed'; log('draft-placed', { kind: d.type });
    (d.fromMsgs || []).forEach((id) => { const x = S.messages.find((y) => y.id === id); if (x) { x.marked ||= d.type; (x.settled ||= []).push(d.type); } });
    selected = c.id; save(); render(); ensureVisible(c.id);
    checkTaskDone();
  }

  // composer
  const input = $('#input');
  function send() {
    const text = input.value.trim();
    if (!text && !S.chips.length) return;
    const refs = S.chips.slice(); S.chips = []; renderChips();
    input.value = ''; $('#skill-menu').hidden = true;
    const m = post({ author: 'me', text, refs });
    log('message', { ai: /@ai|^\//i.test(text) });
    const wantsAi = !S.group || /@ai/i.test(text) || /^\//.test(text);
    if (wantsAi) aiRespond(m);
  }
  $('#send').onclick = send;
  input.addEventListener('keydown', (e) => {
    const menu = $('#skill-menu');
    if (!menu.hidden && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault(); const items = $$('.skill', menu); const i = items.findIndex((x) => x.classList.contains('on'));
      items.forEach((x) => x.classList.remove('on'));
      items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].classList.add('on'); return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      if (!menu.hidden) { const on = $('.skill.on', menu) || $('.skill', menu); if (on) { pickSkill(on.dataset.skill); return; } }
      send();
    } else if (e.key === 'Escape') menu.hidden = true;
  });
  input.addEventListener('input', () => {
    const m = input.value.match(/(^|\s)\/([^\s]*)$/);
    const menu = $('#skill-menu');
    if (!m) { menu.hidden = true; return; }
    const q = m[2].toLowerCase();
    const list = SKILL_IDS.filter((id) => t('skill_' + id).toLowerCase().includes(q));
    if (!list.length) { menu.hidden = true; return; }
    menu.innerHTML = list.map((id, i) => `<div class="skill ${i === 0 ? 'on' : ''}" data-skill="${id}">/${esc(t('skill_' + id))}<small>${esc(t('skillDesc_' + id))}</small></div>`).join('');
    menu.hidden = false;
  });
  $('#skill-menu').addEventListener('mousedown', (e) => { e.preventDefault(); const s = e.target.closest('.skill'); if (s) pickSkill(s.dataset.skill); });
  function pickSkill(id) {
    input.value = input.value.replace(/(^|\s)\/[^\s]*$/, `$1/${t('skill_' + id)} `);
    $('#skill-menu').hidden = true; input.focus(); log('skill-picked', { skill: id });
  }

  // ---------- fake AI ----------
  function contextFor(refs) {
    const cards = refs.filter((r) => r.kind === 'card').map((r) => S.cards[r.id]).filter(Boolean);
    if (refs.length) return { cards, label: t('ctxRefs', { n: refs.length }) };
    const r = board.getBoundingClientRect();
    const visible = Object.values(S.cards).filter((c) => {
      const x = c.x * S.view.z + S.view.x, y = c.y * S.view.z + S.view.y;
      return x > -100 && y > -60 && x < r.width && y < r.height;
    });
    return { cards: visible, label: t('ctxVisible', { n: visible.length }) };
  }
  function aiRespond(m) {
    const typing = post({ author: 'ai', key: 'aiTyping' });
    setTimeout(() => {
      S.messages = S.messages.filter((x) => x !== typing);
      const text = m.text;
      const label = (text.match(/^\/(\S+)/) || [])[1];
      const skill = label ? skillFromLabel(label) : null;
      if (skill === 'tidy' || (!skill && anyRe('re_tidy').test(text))) return aiTidy(m);
      if (skill === 'gaps' || (!skill && anyRe('re_gaps').test(text))) return aiGap(m);
      if (skill) return aiCritique(m, skill);
      if (anyRe('re_critique').test(text)) return aiCritique(m, 'sceptic');
      const ctx = contextFor(m.refs);
      post({ author: 'ai', ctx: ctx.label, text: t('aiHelp') });
    }, 700);
  }
  function aiCritique(m, skill) {
    const ctx = contextFor(m.refs);
    const target = ctx.cards.find((c) => c.type === 'point') || ctx.cards[0];
    const name = target ? `“${clip(cardTitle(target), 22)}”` : t('thisPoint');
    const bank = dict()['critique_' + skill] || dict().critique_default;
    const s = t('skill_' + skill);
    post({
      author: 'ai', near: target?.id, ctx: ctx.label + t('usedSkill', { s }),
      text: t('critiqueIntro', { name, s }),
      drafts: bank.map((x) => ({ type: 'idea', text: x.replace(/\{name\}/g, name) })),
    });
    log('ai-critique', { skill });
  }
  function aiGap(m) {
    const mine = Object.values(S.cards).filter((c) => ['idea', 'question', 'point'].includes(c.type) && !c.fromAi).length;
    if (mine < 3 && !S.askedEarly) {
      post({ author: 'ai', text: t('gapAsk', { n: mine }), ask: true, refs: m.refs });
      return;
    }
    aiGapDrafts(m.refs, '');
  }
  function aiGapDrafts(refs, note) {
    const ctx = contextFor(refs || []);
    post({
      author: 'ai', ctx: ctx.label + t('usedSkill', { s: t('skill_gaps') }),
      text: t('gapIntro', { note }),
      drafts: dict().gapDrafts.map(([type, text]) => ({ type, text })),
    });
    log('ai-gap');
  }
  function aiTidy(m) {
    const recent = S.messages.filter((x) => !['ai', 'sys'].includes(x.author) && x !== m && !x.marked).slice(-12);
    const drafts = [];
    const dec = recent.filter((x) => anyRe('re_decision').test(messageText(x)));
    if (dec.length) drafts.push({ type: 'decision', text: t('decisionDraft'), fromMsgs: dec.map((x) => x.id) });
    for (const x of recent.filter((x) => /[?？]/.test(messageText(x)))) {
      const txt = messageText(x);
      drafts.push({ type: 'question', text: txt.split(/[。，,.;；]\s*/).find((s) => /[?？]/.test(s)) || txt, fromMsgs: [x.id] });
    }
    for (const x of recent.filter((x) => anyRe('re_task').test(messageText(x)))) drafts.push({ type: 'task', text: t('taskDraft', { who: memberName(x.author), text: messageText(x) }), fromMsgs: [x.id] });
    if (!drafts.length) { post({ author: 'ai', text: t('tidyNone') }); return; }
    post({ author: 'ai', ctx: t('tidyCtx', { n: recent.length }) + t('usedSkill', { s: t('skill_tidy') }), text: t('tidyIntro'), drafts });
    log('ai-tidy', { n: drafts.length });
  }

  // ---------- "Where we are": a running digest of the conversation (the facilitator) ----------
  // In the product an AI updates this after each burst of messages. Here it is derived by simple rules.
  S.digest ||= { open: true, focus: '', dismissed: {}, at: 0 };
  let digestBusy = false, digestTimer;
  function scheduleDigest() {
    digestBusy = true; renderDigest();
    clearTimeout(digestTimer);
    digestTimer = setTimeout(() => { digestBusy = false; S.digest.at = Date.now(); save(); renderDigest(); }, 900);
  }
  const human = () => S.messages.filter((m) => m.author !== 'ai' && m.author !== 'sys');
  const settled = (m, kind) => (m.settled || []).includes(kind) || (!m.settled && m.marked === kind);
  const live = (m, kind) => !settled(m, kind) && !S.digest.dismissed[m.id + ':' + kind] && !m.off;
  const cap = (x) => x.charAt(0).toUpperCase() + x.slice(1);
  const questionOf = (txt) => cap(txt.split(/[。，,.;；]\s*/).find((x) => /[?？]/.test(x)) || txt);
  function computeDigest() {
    const cards = Object.values(S.cards);
    const hs = human();
    const decided = cards.filter((c) => c.type === 'decision');
    const likelyMsgs = hs.filter((m) => live(m, 'decision') && anyRe('re_decision').test(messageText(m)));
    const likely = likelyMsgs.length ? [{ msgs: likelyMsgs, text: (() => { const x = messageText(likelyMsgs[0]); const after = x.split(/[:：]/).slice(1).join(':').trim(); return cap(after || x); })() }] : [];
    const open = [
      ...cards.filter((c) => c.type === 'question' && !S.links.some((l) => l.from === c.id || l.to === c.id)).map((c) => ({ card: c, text: c.text })),
      ...hs.filter((m) => live(m, 'question') && /[?？]/.test(messageText(m))).map((m) => ({ msgs: [m], text: questionOf(messageText(m)) })),
    ];
    const todos = [
      ...cards.filter((c) => c.type === 'task' && !c.done).map((c) => ({ card: c, text: c.text })),
      ...hs.filter((m) => live(m, 'task') && anyRe('re_task').test(messageText(m))).map((m) => ({ msgs: [m], text: t('taskDraft', { who: memberName(m.author), text: messageText(m) }) })),
    ];
    // drift: the latest human messages are off the focus (in the product, judged by the AI against the focus)
    const tail = [];
    for (let i = hs.length - 1; i >= 0 && hs[i].off && !hs[i].marked; i--) tail.unshift(hs[i]);
    const drift = tail.length >= 2 ? tail : null;
    return { decided, likely, open, todos, drift };
  }
  function renderDigest() {
    const box = $('#digest'); if (!box) return;
    const d = computeDigest();
    const focus = S.digest.focus || data().project;
    const mins = S.digest.at ? Math.floor((Date.now() - S.digest.at) / 60000) : null;
    const status = digestBusy ? t('digestUpdating') : mins === null ? '' : mins < 1 ? t('digestUpdated') : t('digestUpdatedMin', { n: mins });
    const counts = [
      d.decided.length ? `<span class="dg-n dec">${ic('decision')}${d.decided.length}</span>` : '',
      d.likely.length ? `<span class="dg-n lik">${ic('decision')}${d.likely.length}</span>` : '',
      d.open.length ? `<span class="dg-n opn">${ic('question')}${d.open.length}</span>` : '',
      d.todos.length ? `<span class="dg-n tdo">${ic('task')}${d.todos.length}</span>` : '',
      d.drift ? `<span class="dg-n drf">${ic('drift')}</span>` : '',
    ].join('');
    const src = (it) => it.card ? `data-card="${it.card.id}"` : `data-msgs="${it.msgs.map((m) => m.id).join(',')}"`;
    const from = (it) => it.msgs && it.msgs.length > 1 ? ` <small>${esc(t('digestFrom', { n: it.msgs.length }))}</small>` : '';
    const sec = (cls, title, items, extra = () => '') => items.length ? `<div class="dg-sec ${cls}"><div class="dg-h">${title}</div>${items.map((it, i) => `<div class="dg-item" ${src(it)}><span class="dg-t">${esc(clip(it.text, 90))}${from(it)}</span>${extra(it, i)}</div>`).join('')}</div>` : '';
    let body = '';
    if (S.digest.open) {
      body += `<div class="dg-focus"><span class="dg-h">${ic('focus')}${esc(t('digestFocus'))}</span><span class="dg-ftext" contenteditable="true" spellcheck="false" title="${esc(t('digestFocusHint'))}">${esc(focus)}</span></div>`;
      if (d.drift) body += `<div class="dg-drift">${ic('drift')}<span>${esc(t('digestDrift', { n: d.drift.length, topic: t('driftTopic') }))}</span><div class="dg-acts"><button data-dg="park">${ic('park')}${esc(t('digestPark'))}</button><button data-dg="keep">${esc(t('digestKeep'))}</button></div></div>`;
      body += sec('dec', ic('decision') + esc(t('digestDecided')), d.decided.map((c) => ({ card: c, text: c.text })));
      body += sec('lik', ic('decision') + esc(t('digestLikely')), d.likely, (it, i) => `<span class="dg-acts"><button data-dg="confirm:${i}">${ic('check')}${esc(t('digestConfirm'))}</button><button data-dg="notyet:${i}">${esc(t('digestNotYet'))}</button></span>`);
      body += sec('opn', ic('question') + esc(t('digestOpen')), d.open);
      body += sec('tdo', ic('task') + esc(t('digestTodo')), d.todos);
      if (!d.decided.length && !d.likely.length && !d.open.length && !d.todos.length && !d.drift) body += `<p class="dg-empty">${esc(t('digestEmpty'))}</p>`;
      body += `<p class="dg-note">${esc(status ? status + ' · ' : '')}${esc(t('digestNote'))}</p>`;
    }
    box.className = (S.digest.open ? 'open' : '') + (digestBusy ? ' busy' : '');
    box.innerHTML = `<button class="dg-bar" data-dg="toggle"><span class="dg-title">${ic('digest')}${esc(t('digestTitle'))}</span>${S.digest.open ? '' : `<span class="dg-mini">${esc(clip(focus, 34))}</span>`}<span class="dg-counts">${counts}</span><span class="dg-status">${digestBusy ? esc(t('digestUpdating')) : ''}</span><span class="dg-chev">${ic(S.digest.open ? 'chevUp' : 'chevDown')}</span></button><div class="dg-body">${body}</div>`;
    box._d = d;
  }
  $('#digest').addEventListener('click', (e) => {
    const b = e.target.closest('[data-dg]');
    const d = $('#digest')._d;
    if (b) {
      const [act, i] = b.dataset.dg.split(':');
      if (act === 'toggle') { S.digest.open = !S.digest.open; log('digest-toggle', { open: S.digest.open }); }
      else if (act === 'confirm') { const it = d.likely[Number(i)]; markMessages(it.msgs, 'decision', it.text); log('digest-confirm'); toast(t('toastConfirmed')); }
      else if (act === 'notyet') { d.likely[Number(i)].msgs.forEach((m) => { S.digest.dismissed[m.id + ':decision'] = true; }); log('digest-not-yet'); }
      else if (act === 'park') { const c = markMessages(d.drift, 'idea', t('parkedText', { text: t('driftTopic') })); c.parked = true; log('digest-park'); toast(t('toastParked')); }
      else if (act === 'keep') { d.drift.forEach((m) => { m.off = false; }); log('digest-keep'); }
      save(); renderDigest(); return;
    }
    const it = e.target.closest('.dg-item');
    if (it?.dataset.card) focusCard(it.dataset.card);
    else if (it?.dataset.msgs) {
      const ids = it.dataset.msgs.split(',');
      const els = ids.map((id) => $(`#messages .msg[data-id="${id}"]`)).filter(Boolean);
      els[0]?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      els.forEach((el) => { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); });
    }
  });
  $('#digest').addEventListener('keydown', (e) => {
    if (e.target.classList.contains('dg-ftext') && e.key === 'Enter') { e.preventDefault(); e.target.blur(); }
  });
  $('#digest').addEventListener('focusout', (e) => {
    if (!e.target.classList.contains('dg-ftext')) return;
    const v = e.target.textContent.trim();
    const cur = S.digest.focus || data().project;
    if (v && v !== cur) { S.digest.focus = v; save(); log('digest-focus'); toast(t('toastFocus')); }
    renderDigest();
  });
  setInterval(() => { if (!digestBusy) renderDigest(); }, 30000);

  // ---------- simulated group ----------
  $('#toggle-group').onclick = () => {
    if (S.group) return;
    S.group = true; log('group-on'); save(); renderHeader();
    post({ author: 'sys', key: 'groupJoined' });
    dict().group.forEach(([who, text, flag], i) => setTimeout(() => { post({ author: who, text, off: flag === 'off' }); }, 1200 * (i + 1)));
  };
  function renderHeader() {
    $('#chat-title').textContent = S.group ? t('titleGroup') : t('titleSolo');
    $('#toggle-group').hidden = S.group;
    const who = S.group ? ['me', 'm1', 'm2', 'ai'] : ['me', 'ai'];
    $('#members').innerHTML = who.map((k) => `<span class="avatar m-${k}" title="${esc(memberName(k))}">${esc(memberName(k).slice(0, 1))}</span>`).join('');
  }

  // ---------- test task ----------
  function checkTaskDone() {
    if (S.log.some((x) => x.type === 'task-complete')) return;
    const linked = S.links.some((l) => ['supports', 'contradicts', 'qualifies'].includes(l.rel) && S.cards[l.from]?.type === 'excerpt');
    const aiPlaced = Object.values(S.cards).some((c) => c.fromAi);
    if (linked && aiPlaced) log('task-complete', { actions: S.actions });
  }

  // ---------- toast ----------
  let toastTimer;
  function toast(text, undo) {
    const el = $('#toast');
    el.innerHTML = esc(text) + (undo ? ` <button id="undo">${ic('undo')}${esc(t('undo'))}</button>` : '');
    el.hidden = false;
    if (undo) $('#undo').onclick = () => { undo(); el.hidden = true; };
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, 5000);
  }

  // ---------- keyboard ----------
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'l') { e.preventDefault(); toggleDebug(); return; }
    const inField = e.target.closest('input, textarea, select, [contenteditable="true"]');
    if (e.key === 'Escape') {
      if (!$('#reader').hidden) closeReader();
      else if (S.lens !== 'board') { S.lens = 'board'; save(); render(); }
      hideRelMenu();
      return;
    }
    if (inField) return;
    if ((e.key === 'Backspace' || e.key === 'Delete') && selected) { removeCard(selected); }
    else if (e.key === 'Enter' && selected && S.cards[selected] && !['source', 'excerpt'].includes(S.cards[selected].type)) { e.preventDefault(); startEdit(selected); }
  });

  // ---------- facilitator log ----------
  const secs = (n) => (n === undefined ? '—' : t('seconds', { n }));
  function toggleDebug() {
    const d = $('#debug');
    if (!d.hidden) { d.hidden = true; return; }
    const first = (pred) => S.log.find(pred)?.t;
    const summary = [
      [t('dbgElapsed'), secs(Math.round((Date.now() - S.t0) / 1000))],
      [t('dbgActions'), S.actions],
      [t('dbgFirstExcerpt'), secs(first((l) => l.type === 'excerpt'))],
      [t('dbgFirstLink'), secs(first((l) => l.type === 'link' && l.rel !== 'related' && l.fromType === 'excerpt'))],
      [t('dbgFirstAi'), secs(first((l) => l.type === 'draft-placed'))],
      [t('dbgTaskDone'), secs(first((l) => l.type === 'task-complete'))],
      [t('dbgSkipped'), S.log.some((l) => l.type === 'think-first-skipped') ? t('yes') : t('no')],
    ];
    d.innerHTML = `<b>${esc(t('dbgTitle'))}</b><pre>${esc(summary.map(([k, v]) => k + ': ' + v).join('\n'))}</pre>
      <button id="dbg-copy">${esc(t('dbgCopy'))}</button><button id="dbg-reset">${esc(t('dbgReset'))}</button>
      <pre>${esc(S.log.slice(-40).map((l) => `${l.t}s ${l.type} ${Object.entries(l).filter(([k]) => !['t', 'type'].includes(k)).map(([k, v]) => k + '=' + v).join(' ')}`).join('\n'))}</pre>`;
    d.hidden = false;
    $('#dbg-copy').onclick = () => navigator.clipboard.writeText(JSON.stringify({ lang, layout: prefs.layout, summary: Object.fromEntries(summary), log: S.log }, null, 2)).then(() => toast(t('toastCopied')));
    $('#dbg-reset').onclick = () => { if (confirm(t('dbgConfirm'))) { localStorage.removeItem(KEY); location.reload(); } };
  }

  // ---------- boot ----------
  applyIcons();
  applyTheme();
  applyLayout();
  applyStaticText();
  if (!S.messages.length) post({ author: 'ai', key: 'welcome' });
  if (!S.log.length) log('start', { lang });
  renderHeader(); render(); renderMessages(); renderChips();
  window.addEventListener('resize', render);
})();
