(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  let api = null;
  let info = {};
  let cfg = {};
  let ys = { year: 0, years: [] }; // year_state
  let dataDir = ''; // 지금 쓰는 자료 폴더(시작 설정·오류 안내에 보여 줌)
  let dash = null;
  let panel = 'dashboard';
  let dashSel = null;
  let semester = 1;
  let semesterPicked = false; // 현황판에서 학기를 직접 고르기 전에는 2학기 과목이 있으면 2학기부터
  let rosterSel = null;
  let showInactive = true;
  let runCost = 0;

  const PANEL_TITLES = {
    dashboard: '현황판', inbox: '자료 Inbox', records: '항목별 기록', tagrec: '태그별 기록', export: '검토 / 내보내기',
    roster: '명렬 / 담당 관리', tags: '태그 관리', prompts: '프롬프트', standards: '성취기준 / 활동 개요', settings: '설정', notice: '유의 사항', guide: '사용 안내',
  };
  const HELP = { dashboard: 'g-dashboard', inbox: 'g-inbox', records: 'g-records', tagrec: 'g-tagrec', export: 'g-export',
    roster: 'g-roster', tags: 'g-settings', prompts: 'g-settings', standards: 'g-standards', settings: 'g-settings', notice: 'g-flow' };
  function openGuide(anchor) {
    showPanel('guide');
    const target = document.getElementById(anchor || 'g-flow');
    if (!target) return;
    const body = $('guideBody');
    body.scrollTop = target.offsetTop - body.offsetTop - 8;
    document.querySelectorAll('#guideToc a').forEach((a) => a.classList.toggle('on', a.getAttribute('href') === `#${anchor}`));
    target.classList.add('flash');
    setTimeout(() => target.classList.remove('flash'), 1400);
  }
  // 사용 안내 찾기: 맞는 장만 남기고 찾은 글자 강조(띄어쓰기 무시)
  function guideSections() {
    const body = $('guideBody');
    const secs = [];
    let cur = null, parent = null;
    [...body.children].forEach((n) => {
      if (n.classList.contains('guide-empty')) return;
      if (/^H[23]$/.test(n.tagName) && n.id) {
        cur = { id: n.id, head: n, els: [n], parent: n.tagName === 'H3' ? parent : null };
        if (n.tagName === 'H2') parent = cur;
        secs.push(cur);
      } else if (cur) cur.els.push(n);
    });
    return secs;
  }
  function guideUnmark() {
    document.querySelectorAll('#guideBody mark.gmark').forEach((m) => m.replaceWith(document.createTextNode(m.textContent)));
    $('guideBody').normalize();
  }
  function guideMark(root, rx) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (t) => (t.parentElement.closest('svg, mark') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    let n = 0;
    nodes.forEach((t) => {
      const s = t.textContent;
      rx.lastIndex = 0;
      if (!rx.test(s)) return;
      rx.lastIndex = 0;
      const frag = document.createDocumentFragment();
      let last = 0, m;
      while ((m = rx.exec(s))) {
        if (!m[0]) { rx.lastIndex++; continue; }
        frag.append(s.slice(last, m.index), el('mark', { class: 'gmark', text: m[0] }));
        last = m.index + m[0].length; n++;
      }
      frag.append(s.slice(last));
      t.replaceWith(frag);
    });
    return n;
  }
  function guideSearch(q) {
    const body = $('guideBody');
    guideUnmark();
    const key = (q || '').replace(/\s+/g, '').toLowerCase();
    const secs = guideSections();
    const toc = [...document.querySelectorAll('#guideToc a')];
    toc.forEach((a) => { a.hidden = false; a.querySelector('.gcount')?.remove(); });
    body.querySelector('.guide-empty')?.remove();
    secs.forEach((s) => s.els.forEach((e) => { e.hidden = false; }));
    if (!key) return;
    const rx = new RegExp([...key].map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*'), 'gi');
    const hits = {};
    secs.forEach((s) => {
      const text = s.els.map((e) => e.textContent).join(' ').replace(/\s+/g, '').toLowerCase();
      if (!text.includes(key)) return;
      hits[s.id] = s.els.reduce((a, e) => a + guideMark(e, rx), 0) || 1;
    });
    secs.forEach((s) => {
      const show = !!hits[s.id];
      s.els.forEach((e) => { e.hidden = !show; });
      if (!show && secs.some((c) => c.parent === s && hits[c.id])) s.head.hidden = false; // 하위 장만 맞으면 큰 제목은 보임
    });
    toc.forEach((a) => {
      const id = a.getAttribute('href').slice(1);
      a.hidden = !hits[id];
      if (hits[id]) a.append(el('span', { class: 'gcount', text: ` (${hits[id]})` }));
    });
    if (!Object.keys(hits).length) body.prepend(el('p', { class: 'guide-empty hint', text: `'${q.trim()}'에 맞는 내용이 없습니다. 다른 낱말로 찾아 보세요.` }));
    body.scrollTop = 0;
  }
  const ITEM_LABELS = { autonomy: '자율', career: '진로', behavior: '행특', subject: '세특', club: '동아리' };
  const ITEM_FULL = { autonomy: '자율활동', career: '진로활동', behavior: '행동특성 및 종합의견', subject: '과목 세특(기본)', club: '동아리활동(기본)' };
  const STATUS = {
    none: { icon: '⊘', text: '기록 없음', cls: 'st-none' },
    progress: { icon: '✎', text: '입력 중', cls: 'st-progress' },
    final: { icon: '✓', text: '최종안 있음', cls: 'st-final' },
    closed: { icon: '■', text: '마감', cls: 'st-closed' },
  };
  const KIND_LABEL = { homeroom: '담임반', subject: '과목', club: '동아리' };

  // ---------- 유틸 ----------
  // 다시 그려도 보던 자리 그대로(v1.1.10 제보: 원본 보기를 닫으면 맨 위로). 보는 대상(key)이 바뀌면 맨 위부터
  const scrollKeys = new WeakMap();
  function keepScrollAt(box, key, draw) {
    const old = box && scrollHolds.get(box);
    if (old) old(); // 앞 화면의 '자리 지키기'는 그리기 전에 끝냄(다른 화면에 옛 위치가 적용되지 않게, Codex 검토 10)
    const same = box && scrollKeys.get(box) === key;
    const top = same ? box.scrollTop : 0;
    const out = draw();
    if (box) { scrollKeys.set(box, key); box.scrollTop = top; if (top) holdScroll(box, top, key); }
    return out;
  }
  // 내용을 나중에 채우는 화면(페이지 묶기 등): 채워지는 동안 잠깐 그 자리를 지킴. 사용자가 움직이면 바로 그만
  const scrollHolds = new WeakMap();
  function holdScroll(box, top, key) {
    const prev = scrollHolds.get(box);
    if (prev) prev();
    const mo = new MutationObserver(() => { if (scrollKeys.get(box) !== key) { stop(); return; } if (box.scrollTop < top) box.scrollTop = top; });
    const stop = () => { mo.disconnect(); clearTimeout(t); ['wheel', 'pointerdown', 'keydown', 'touchstart'].forEach((ev) => box.removeEventListener(ev, stop)); scrollHolds.delete(box); };
    const t = setTimeout(stop, 3000);
    mo.observe(box, { childList: true, subtree: true });
    ['wheel', 'pointerdown', 'keydown', 'touchstart'].forEach((ev) => box.addEventListener(ev, stop, { passive: true }));
    scrollHolds.set(box, stop);
  }
  function el(tag, attrs, children) {
    const e = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => {
      if (k === 'class') e.className = v;
      else if (k === 'drop') { /* 아래에서 불러오기 상자를 쓰는 버튼으로 */ }
      else if (k === 'text') e.textContent = v;
      else if (k === 'stepText') numberedLabel(e, v);
      else if (k === 'html') e.innerHTML = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'value') e.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'selected') e[k] = !!v;
      else if (v !== false && v !== null && v !== undefined) e.setAttribute(k, v === true ? '' : v);
    });
    (children || []).forEach((c) => c !== null && c !== undefined && c !== false && e.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c));
    // 안내 문장 안의 원문자는 원래 글자를 보존하고 크기만 키운다(기록 본문·폼 값 제외).
    if (tag === 'p' || (tag === 'span' && e.classList.contains('muted'))) bigCircled(e);
    if (attrs && attrs.drop) dropZone(e, attrs.drop);
    if (attrs && typeof attrs.text === 'string' && (e.classList.contains('rcard-body') || e.classList.contains('cand-body')) && !e.classList.contains('rcard-empty')) banMark(e, attrs.text);
    return e;
  }
  // ---------- v0.31 기재 유의어: 찾기(app/banned.py find와 같은 규칙)·형광펜·최종안 보기/고치기 ----------
  let BAN = [];
  async function banLoad() { const r = await rawCall('banned_get'); BAN = (r && r.ok ? r.lib : []).map((e) => ({ ...e, re: e.terms.map(banRe) })); }
  function banRe(t) {
    const latin = /[A-Za-z]/.test(t) && !/[가-힣]/.test(t);
    if (!latin) return new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
    const body = [...t.replace(/ /g, '')].map((ch) => ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*');
    return new RegExp(`(?<![A-Za-z0-9])${body}(?![A-Za-z0-9])`, 'gi');
  }
  // 쓸 수 있는 글자 밖은 한 글자씩 형광펜(app/banned.py BAD_CHAR·char_repl과 같은 규칙)
  const BAN_CHAR = /[^가-힣A-Za-z0-9 \n\r.,'()\-~%:/?!]/gu;
  const banCharRepl = (ch) => ("‘’“”\"`´′″＇＂".includes(ch) ? "작은따옴표(')로" : '·ㆍ･・•∙'.includes(ch) ? "쉼표나 '와/과'로" : '빼거나 한글로');
  // 띄어쓰기(사용자 지정 2026-12-18): 줄 맨 앞 띄어쓰기(한 칸 포함)와 두 칸 이상 띄어쓰기를 한 덩어리로(app/banned.py BAD_SPACE·space_repl과 같은 규칙)
  const BAN_SPACE = /(?<![^\n\r]) +| {2,}/g;
  const banSpaceRepl = (t, a) => (a === 0 || '\n\r'.includes(t[a - 1]) ? '지우기' : '한 칸으로');
  function banFind(text) {
    const hits = [];
    if (!text) return hits;
    BAN_CHAR.lastIndex = 0;
    for (const m of text.matchAll(BAN_CHAR)) hits.push({ a: m.index, b: m.index + m[0].length, word: m[0], repl: banCharRepl(m[0]) });
    BAN_SPACE.lastIndex = 0;
    for (const m of text.matchAll(BAN_SPACE)) {
      const r = banSpaceRepl(text, m.index); // 띄어쓰기는 글자로 안 보이니 이름표(label)로 알림
      hits.push({ a: m.index, b: m.index + m[0].length, word: m[0], repl: r, label: r === '지우기' ? '줄 앞 띄어쓰기' : '두 칸 이상 띄어쓰기' });
    }
    BAN.forEach((e) => {
      const ex = [];
      e.except.forEach((w) => { let i = text.indexOf(w); while (i >= 0) { ex.push([i, i + w.length]); i = text.indexOf(w, i + 1); } });
      e.re.forEach((re) => { re.lastIndex = 0; let m; while ((m = re.exec(text))) { const a = m.index, b = a + m[0].length; if (!ex.some(([x, y]) => x <= a && b <= y)) hits.push({ a, b, word: m[0], repl: e.repl }); if (!m[0].length) re.lastIndex++; } });
    });
    hits.sort((x, y) => x.a - y.a || (y.b - y.a) - (x.b - x.a));
    const out = []; let end = -1;
    hits.forEach((h) => { if (h.a >= end) { out.push(h); end = h.b; } });
    return out;
  }
  // 보기 칸에서 누른 자리 → 글자 위치(보기 글 = 입력 글일 때). 못 구하면 -1 (사용자 지정 2026-11-25: 누른 곳에 커서)
  function caretOffsetAt(view, ev) {
    if (!ev || ev.clientX == null) return -1;
    let node = null, off = 0;
    if (document.caretRangeFromPoint) { const rg = document.caretRangeFromPoint(ev.clientX, ev.clientY); if (rg) { node = rg.startContainer; off = rg.startOffset; } }
    else if (document.caretPositionFromPoint) { const cp = document.caretPositionFromPoint(ev.clientX, ev.clientY); if (cp) { node = cp.offsetNode; off = cp.offset; } }
    if (!node || !view.contains(node)) return -1;
    const rg = document.createRange();
    rg.setStart(view, 0); rg.setEnd(node, off);
    return rg.toString().length;
  }
  // 입력 칸에 커서를 off에 두고, 그 줄이 화면 높이 clientY(누른 높이)에 오도록 칸 안 스크롤을 맞춘다. 바깥 화면은 움직이지 않음
  function placeCaret(ta, off, clientY) {
    off = Math.max(0, Math.min(off, ta.value.length));
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(off, off);
    const cs = getComputedStyle(ta);
    const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5 || 20;
    const m = document.createElement('div'); // 거울 칸: 커서 줄의 높이 재기
    ['boxSizing', 'width', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
      'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'wordSpacing', 'tabSize'].forEach((k) => { m.style[k] = cs[k]; });
    Object.assign(m.style, { position: 'absolute', visibility: 'hidden', top: '0', left: '-9999px', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', borderStyle: 'solid' });
    m.textContent = ta.value.slice(0, off);
    const mk = document.createElement('span'); mk.textContent = '​'; m.appendChild(mk);
    document.body.appendChild(m);
    const top = mk.offsetTop;
    m.remove();
    let want = clientY != null ? clientY - ta.getBoundingClientRect().top - lh / 2 : 0;
    want = Math.max(0, Math.min(want, ta.clientHeight - lh * 1.5));
    ta.scrollTop = Math.max(0, top - want);
  }
  function banNodes(text, hits) {
    const out = []; let i = 0;
    hits.forEach((h) => { if (h.a > i) out.push(text.slice(i, h.a)); out.push(el('mark', { class: 'ban', title: `기재 유의: ${h.label || h.word} → ${h.repl || '일반적인 말로'}`, text: text.slice(h.a, h.b) })); i = h.b; });
    if (i < text.length) out.push(text.slice(i));
    return out;
  }
  function banMark(node, text) { const hits = banFind(text); if (hits.length) node.replaceChildren(...banNodes(text, hits)); }
  const banSummary = (hits) => [...new Map(hits.map((h) => [h.label || h.word, `${h.label || h.word} → ${h.repl || '일반적인 말로'}`])).values()];
  // 입력 칸(최종안·태그별 기록): 칸을 벗어나 있으면 형광펜이 든 '보기'를 보여 주고, 누르면 입력 칸으로(고치는 동안은 표시 없음). 아래에 경고 줄
  // 맞춤법 검사(바른한글): 기본 브라우저로 검사기를 열고 원문 칸에 글을 채운다. [검사하기]는 교사가 누른다
  const SPELL_TIP = '기본 브라우저로 바른한글(부산대 맞춤법 검사기, 이전 버전 화면)에 이 글을 보내 검사 결과를 바로 엽니다(클립보드에도 복사). 글은 검사기 사이트로 가고 브라우저 방문 기록에 남습니다(글 속 이름도 함께 감).';
  function spellBtn(getText, small) {
    return el('button', { type: 'button', class: (small ? 'small ' : '') + 'spell-btn', title: SPELL_TIP, text: '맞춤법 검사', onclick: async () => {
      const t = String(getText() || '').trim();
      if (!t) { toast('검사할 글이 없습니다.'); return; }
      const cp = await rawCall('copy_text', t); // 원문 칸이 비어 있으면 붙여넣기(Ctrl+V)로 넣을 수 있게 미리 복사
      const r = await call('open_speller', t);
      const paste = cp && cp.ok !== false ? ' 글은 클립보드에도 복사해 두었습니다.' : '';
      if (r) toast((r.cut ? `글이 길어 앞 ${r.chars}자만 보냈습니다. ` : '') + '브라우저에서 맞춤법 검사 결과가 열립니다.' + paste, 6000);
    } });
  }
  function banWrap(ta) {
    const view = el('div', { class: 'ban-view', hidden: true, title: '눌러서 고치기' });
    const warn = el('div', { class: 'ban-warn', hidden: true });
    const wrap = el('div', { class: 'ban-wrap' }, [view, ta, warn]);
    const refresh = () => {
      const t = ta.value || '';
      const hits = banFind(t);
      warn.hidden = !hits.length;
      warn.textContent = hits.length ? `⚠ 기재 유의어 ${banSummary(hits).length}개: ${banSummary(hits).join(' / ')}` : '';
      const showView = hits.length && document.activeElement !== ta;
      if (showView) {
        if (ta.style.display !== 'none' && ta.offsetHeight) { // 보기 칸을 입력 칸과 같은 글꼴·여백·높이로
          const cs = getComputedStyle(ta);
          ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderRadius', 'backgroundColor'].forEach((k) => { view.style[k] = cs[k]; });
          view.style.minHeight = `${ta.offsetHeight}px`;
        }
        view.replaceChildren(...banNodes(t, hits));
        view.hidden = false; ta.style.display = 'none';
      } else { view.hidden = true; ta.style.display = ''; }
    };
    view.addEventListener('click', (e) => {
      if (window.getSelection && String(window.getSelection())) return; // 글을 끌어 고르는 중이면 그대로(복사용)
      const off = caretOffsetAt(view, e); // 보기 칸을 숨기기 전에 누른 자리 계산
      view.hidden = true; ta.style.display = '';
      if (!ta.disabled && !ta.readOnly) placeCaret(ta, off < 0 ? ta.value.length : off, off < 0 ? null : e.clientY); else setTimeout(refresh, 1500);
    });
    ta.addEventListener('blur', refresh);
    ta.addEventListener('input', () => { const hits = banFind(ta.value || ''); warn.hidden = !hits.length; warn.textContent = hits.length ? `⚠ 기재 유의어 ${banSummary(hits).length}개: ${banSummary(hits).join(' / ')}` : ''; });
    // 코드로 글을 넣을 때(이어 붙이기·최종안에 넣기 등)도 다시 표시
    const own = Object.getOwnPropertyDescriptor(ta, 'value') || Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
    Object.defineProperty(ta, 'value', { configurable: true, get() { return own.get.call(this); }, set(v) { own.set.call(this, v); requestAnimationFrame(refresh); } });
    requestAnimationFrame(refresh);
    ta._banRefresh = refresh;
    return wrap;
  }
  // 안내 글의 원문자(①…)를 글자 그대로 두고 크게만 보이게(입력칸·선택지는 건드리지 않음, textContent는 그대로)
  function bigCircled(root) {
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (/[①②③④⑤⑥⑦]/.test(n.textContent) && !n.parentElement.closest('textarea, option, select, .circled-num') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT) });
    const nodes = [];
    while (w.nextNode()) nodes.push(w.currentNode);
    nodes.forEach((n) => n.replaceWith(...n.textContent.split(/([①②③④⑤⑥⑦])/).filter((t) => t).map((t) => (/^[①②③④⑤⑥⑦]$/.test(t) ? el('span', { class: 'circled-num', text: t }) : document.createTextNode(t)))));
  }
  // 펼침·접힘 표시: V자 꺾쇠(펼침 = 아래 V, 접힘 = 오른쪽 >). 글자(▸▾) 대신 CSS로 그린다(사용자 지정 2026-11-22)
  const chev = (open, cls) => el('span', { class: `chev${open ? ' open' : ''}${cls ? ' ' + cls : ''}`, 'aria-hidden': 'true' });
  // 세모 화살표(▲▼◀▶▾)는 버튼·메뉴 안에서 크게 보이게 감싼다(줄 높이는 그대로). 새로 그린 화면도 따라가게 지켜본다
  // 마감 네모(■)도 같은 방식으로 크게(사용자 지정 2026-11-24) — 버튼만이 아니라 안내 줄·범례 등 모든 곳(입력 칸·사용 안내 본문·상태 아이콘 제외)
  const TRI_RE = /[▲▼◀▶▾■]/;
  function wrapTriText(n) {
    const p = n.parentElement;
    if (!p || !TRI_RE.test(n.nodeValue) || p.closest('.tri, .sq, .st-ico, textarea, option, select, .guide-body')) return;
    const inBtn = !!p.closest('button, summary');
    if (!inBtn && !n.nodeValue.includes('■')) return;
    n.replaceWith(...n.nodeValue.split(/([▲▼◀▶▾■])/).filter((t) => t).map((t) => (t === '■' ? el('span', { class: 'sq', text: t })
      : TRI_RE.test(t) && t.length === 1 && inBtn ? el('span', { class: 'tri', text: t }) : document.createTextNode(t))));
  }
  function bigTriangles(root) {
    if (root.nodeType === 3) { wrapTriText(root); return; }
    if (root.nodeType !== 1) return;
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (TRI_RE.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT) });
    const nodes = [];
    while (w.nextNode()) nodes.push(w.currentNode);
    nodes.forEach(wrapTriText);
  }
  function watchTriangles() {
    bigTriangles(document.body);
    if (!window.MutationObserver) return;
    new MutationObserver((muts) => muts.forEach((m) => {
      if (m.type === 'characterData') wrapTriText(m.target);
      else m.addedNodes.forEach(bigTriangles);
    })).observe(document.body, { childList: true, subtree: true, characterData: true });
  }
  // ---------- 그림 확대·이동(사용자 지정 2026-11-24) ----------
  // box 안의 img를 휠(마우스 자리 중심)·[＋][－]로 확대, 끌어서 이동, [처음 크기]로 되돌림. 그림은 칸 밖으로 빠지지 않게.
  // 끌지 않고 한 번 누르면 큰 보기 창(openBigView)으로 — 큰 보기 안의 그림은 opts.noBig
  function zoomBox(img, box, opts) {
    const o = opts || {};
    box = box || el('div', {});
    if (img.parentNode !== box) box.appendChild(img);
    box.classList.add('zoombox');
    if (!o.noBig) box.classList.add('zb-can-big');
    img.draggable = false;
    let z = 1, x = 0, y = 0;
    const W = () => box.clientWidth, H = () => box.clientHeight;
    const clamp = () => { // 그림이 칸보다 좁으면 가운데, 넓으면 칸을 벗어나지 않게(세로는 처음 크기면 제자리)
      const iw = img.offsetWidth * z, ih = img.offsetHeight * z, ox = img.offsetLeft, oy = img.offsetTop;
      x = iw <= W() ? (W() - iw) / 2 - ox : Math.min(-ox, Math.max(W() - iw - ox, x));
      y = ih <= H() ? (z === 1 ? 0 : (H() - ih) / 2 - oy) : Math.min(-oy, Math.max(H() - ih - oy, y));
    };
    const apply = () => { clamp(); img.style.transform = `translate(${x}px, ${y}px) scale(${z})`; box.classList.toggle('zoomed', z > 1); pct.textContent = `${Math.round(z * 100)}%`; };
    const zoomAt = (nz, mx, my) => { nz = Math.min(8, Math.max(1, nz)); mx -= img.offsetLeft; my -= img.offsetTop; x = mx - (mx - x) * (nz / z); y = my - (my - y) * (nz / z); z = nz; apply(); };
    const reset = () => { z = 1; x = 0; y = 0; apply(); };
    const stop = (e) => { e.preventDefault(); e.stopPropagation(); };
    const pct = el('span', { class: 'zb-pct', text: '100%' });
    const bar = el('div', { class: 'zb-bar' }, [
      el('button', { type: 'button', class: 'zb-btn zb-sym', text: '＋', title: '크게', onclick: (e) => { stop(e); zoomAt(z * 1.5, W() / 2, H() / 2); } }),
      el('button', { type: 'button', class: 'zb-btn zb-sym', text: '－', title: '작게', onclick: (e) => { stop(e); zoomAt(z / 1.5, W() / 2, H() / 2); } }),
      el('button', { type: 'button', class: 'zb-btn zb-reset', text: '처음 크기', title: '처음 크기로', onclick: (e) => { stop(e); reset(); } }),
      pct]);
    box.appendChild(bar);
    box.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = box.getBoundingClientRect();
      zoomAt(z * (e.deltaY < 0 ? 1.2 : 1 / 1.2), e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });
    let drag = null;
    box.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('.zb-bar')) return;
      drag = { px: e.clientX, py: e.clientY, x, y, moved: false };
      box.setPointerCapture(e.pointerId);
      box.classList.add('dragging');
    });
    box.addEventListener('pointermove', (e) => {
      if (!drag) return;
      if (Math.abs(e.clientX - drag.px) + Math.abs(e.clientY - drag.py) > 4) drag.moved = true;
      x = drag.x + e.clientX - drag.px; y = drag.y + e.clientY - drag.py; apply();
    });
    box.addEventListener('pointerup', () => {
      const d = drag;
      drag = null; box.classList.remove('dragging');
      if (d && !d.moved && !o.noBig && img.src) openBigView(img.src, img.alt, o.caption); // 끌지 않고 누름 → 큰 보기
    });
    box.addEventListener('pointercancel', () => { drag = null; box.classList.remove('dragging'); });
    img.addEventListener('load', reset);
    if (!o.noBig) box.title = `${box.title ? box.title + '\n' : ''}누르면 크게 보기 · 휠로 확대 · 끌어서 이동`;
    return box;
  }
  // 큰 보기 창: 앱 창의 약 90% 크기, 그림은 창에 맞춰 보이고 그 안에서도 확대·이동
  function openBigView(src, alt, caption) {
    const img = el('img', { src, alt: alt || '그림', class: 'zb-big-img' });
    const area = el('div', { class: 'zb-big-area' }, [img]);
    const close = () => { back.remove(); document.removeEventListener('keydown', onKey, true); };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    const back = el('div', { class: 'modal zb-big-modal' }, [el('div', { class: 'modal-box zb-big-box' }, [
      el('div', { class: 'zb-big-head' }, [el('b', { text: alt || '그림' }), caption ? el('span', { class: 'muted', text: caption }) : null, el('span', { class: 'spacer' }),
        el('button', { type: 'button', text: '닫기', onclick: close })]),
      area])]);
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(back);
    zoomBox(img, area, { noBig: true });
  }
  // ---------- 파일 불러오기 상자(사용자 지정 2026-11-24) ----------
  // 불러오기 버튼은 모양 그대로. 누르면 상자가 떠서 [파일 불러오기](파일 창) 또는 상자에 끌어 놓기로 고른다.
  // 끌어 놓으면 파이썬이 맡아 둔 경로 표(token)를 받아 그 버튼의 원래 동작을 실행하고, 불러오기 호출이 dropArg()로 표를 넘긴다.
  let DROP = null;
  let DROP_BYPASS = false; // 상자에서 고른 뒤 버튼의 원래 동작을 부를 때는 상자를 다시 띄우지 않음
  const dropArg = () => { const d = DROP; DROP = null; return d; };
  function dropZone(btn, exts, opts) {
    if (!btn || btn.dataset.drop) return btn;
    btn.dataset.drop = exts;
    if (opts && opts.multiple) btn.dataset.dropMulti = '1';
    return btn;
  }
  function runDropBtn(btn, token) {
    DROP = token;
    DROP_BYPASS = true;
    try { btn.click(); } finally { DROP_BYPASS = false; }
    if (token) setTimeout(() => { if (DROP === token) DROP = null; }, 30000);
  }
  function openDropBox(btn) {
    const exts = btn.dataset.drop;
    const multi = !!btn.dataset.dropMulti;
    const label = (btn.textContent || '').replace(/[…\s]+$/, '').trim() || '파일 불러오기';
    const icon = el('div', { class: 'drop-ov-icon', 'aria-hidden': 'true', text: '📥' });
    const over = el('div', { class: 'drop-ov' }, [icon, el('div', { class: 'drop-ov-text', text: '여기에 놓으세요' })]);
    let done = false;
    const close = () => { done = true; back.remove(); document.removeEventListener('keydown', onKey, true); };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    const pickBtn = el('button', { type: 'button', class: 'primary drop-pick', text: '파일 불러오기', onclick: () => { close(); runDropBtn(btn, null); } });
    const box = el('div', { class: 'modal-box drop-box' }, [
      el('h3', { class: 'drop-title', text: label }),
      el('p', { class: 'drop-guide', text: '드래그 앤 드롭으로 파일을 끌어오거나 버튼을 눌러 불러오기를 해주세요' }),
      el('div', { class: 'drop-center' }, [pickBtn]),
      el('p', { class: 'drop-types', text: `지원 파일: ${exts}${multi ? ' (여러 개 가능)' : ''}` }),
      el('div', { class: 'modal-actions' }, [el('button', { type: 'button', text: '닫기', onclick: close })]),
      over]);
    const back = el('div', { class: 'modal drop-modal' }, [box]);
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
    let depth = 0;
    box.addEventListener('dragenter', (e) => { e.preventDefault(); depth++; box.classList.add('drag-on'); });
    box.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) box.classList.remove('drag-on'); });
    box.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
    box.addEventListener('drop', async (e) => {
      e.preventDefault(); // 문서 쪽 처리기(파이썬이 경로를 맡는 곳)까지는 올라가게 stopPropagation은 하지 않음
      depth = 0; box.classList.remove('drag-on');
      const since = Date.now() / 1000;
      let r = null;
      for (let i = 0; i < 20 && !(r && r.token); i++) { r = await api.drop_take(since); if (!(r && r.token)) await new Promise((ok) => setTimeout(ok, 100)); }
      if (done) return;
      if (!r || !r.token) { toast('끌어 놓은 파일을 받지 못했습니다. [파일 불러오기]를 눌러 골라 주세요.', 5000); return; }
      close();
      runDropBtn(btn, r.token);
    });
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(back);
    pickBtn.focus();
  }
  function watchFileDrag() {
    // 불러오기 버튼을 직접 누르면(사람이 누른 클릭만) 원래 동작 대신 상자를 띄움 — 문서 단계에서 먼저 가로챔
    document.addEventListener('click', (e) => {
      const b = e.target.closest && e.target.closest('button[data-drop]');
      if (!b || DROP_BYPASS || !e.isTrusted || b.disabled) return;
      e.preventDefault(); e.stopImmediatePropagation();
      DROP = null;
      openDropBox(b);
    }, true);
    // 상자 밖에 놓으면 창이 파일을 열어 버리지 않게 막음
    const isFile = (e) => e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
    document.addEventListener('dragover', (e) => {
      if (!isFile(e) || (e.target.closest && e.target.closest('.drop-box'))) return;
      e.preventDefault(); e.dataTransfer.dropEffect = 'none';
    });
    document.addEventListener('drop', (e) => {
      if (!isFile(e) || (e.target.closest && e.target.closest('.drop-box'))) return;
      e.preventDefault();
      toast('파일은 불러오기 버튼을 눌러 나오는 상자에 끌어 놓아 주세요.', 4000);
    });
  }
  // 표시용 단계 번호만 원형 숫자 배지로 그린다. 원본 상수·입력값·기록 본문은 바꾸지 않는다.
  function numberedLabel(node, value) {
    const label = String(value || '');
    const match = label.match(/^([①②③④⑤⑥⑦]|[1-7])\s*(.*)$/);
    if (!match) { node.textContent = label; return; }
    const n = '①②③④⑤⑥⑦'.indexOf(match[1]);
    node.classList.add('num-label');
    // 버튼·탭은 전체 문구를 이름으로 주고 배지는 숨긴다. 일반 글자 칸은 aria-label이 읽히지 않을 수 있어 배지 숫자를 그대로 읽게 둔다
    const named = /^(BUTTON|A)$/.test(node.tagName) || node.getAttribute('role') === 'tab';
    if (named) node.setAttribute('aria-label', label);
    node.append(el('span', { class: 'num-badge', 'aria-hidden': named ? 'true' : false, text: n < 0 ? match[1] : n + 1 }), document.createTextNode(named ? match[2] : ` ${match[2]}`));
  }
  // append()는 null을 'null' 글자로 넣으므로 빈 값은 걸러 낸다
  function addTo(parent, ...xs) { parent.append(...xs.filter((x) => x !== null && x !== undefined && x !== false)); }
  // 태그 색: 태그 번호로 파스텔 6색 중 하나를 고정 배정(보라 계열·상태 색 회색·초록·파랑·노랑은 쓰지 않음)
  const tagC = (id) => (id ? ` tc tc${Math.abs(id) % 6}` : '');
  function debounce(fn, ms) {
    let t;
    return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  }
  // 대상별로 따로 미뤄 두는 저장(성취기준·프롬프트). 다른 대상의 저장을 취소하지 않고,
  // 화면·학년도를 바꾸거나 창을 닫기 전에 모두 마저 저장한다.
  const pendingSaves = new Map();
  function saveLater(key, fn, ms) {
    const old = pendingSaves.get(key);
    if (old) clearTimeout(old.t);
    pendingSaves.set(key, { fn, t: setTimeout(() => runPending(key), ms) });
  }
  // 같은 대상의 저장은 순서대로(앞 저장이 끝난 뒤 다음 저장). 실패하면 그 저장을 대기 목록에 남겨 둔다:
  // 화면·담당을 바꾸거나 창을 닫을 때 다시 시도하고, 그동안 이동을 막아 쓰던 글을 잃지 않게 한다.
  const savingByKey = new Map();
  async function runPending(key) {
    const prev = savingByKey.get(key);
    if (prev) await prev.catch(() => false);
    const job = pendingSaves.get(key);
    if (!job) return true;
    pendingSaves.delete(key);
    clearTimeout(job.t);
    saveInflight += 1;
    const p = Promise.resolve().then(() => job.fn());
    savingByKey.set(key, p);
    try {
      let r = false;
      try { r = !!(await p); } catch (e) { r = false; }
      if (!r) {
        markSaveFailed();
        if (!pendingSaves.has(key)) pendingSaves.set(key, { fn: job.fn, t: null, failed: true });
      }
      return r;
    } finally {
      if (savingByKey.get(key) === p) savingByKey.delete(key);
      saveInflight -= 1;
      refreshSaveState();
    }
  }
  function dropPending(key) {
    const job = pendingSaves.get(key);
    if (job) { clearTimeout(job.t); pendingSaves.delete(key); }
  }
  async function flushPending() {
    let ok = true;
    for (const key of [...pendingSaves.keys()]) ok = (await runPending(key)) && ok;
    return ok;
  }
  const SAVE_FAIL_MSG = '저장하지 못한 내용이 있어 화면을 그대로 두었습니다. 다시 시도하거나 내용을 복사해 두세요.';
  async function saveAllPending() {
    const a = await flushFinal();
    const b = await flushPending();
    const c = await flushCfg();
    const d = await flushTagView();
    return a && b && c && d;
  }
  // 학생·항목·학년도·화면을 바꾸기 전에: 저장에 실패하면 false(지금 화면을 그대로 둔다)
  async function leaveOk() {
    if (await saveAllPending()) return true;
    toast(SAVE_FAIL_MSG, 5000);
    return false;
  }
  function fmtCredit(v) {
    if (v === null || v === undefined || isNaN(v)) return '-';
    if (v === 0) return '0';
    return Math.abs(v) < 0.01 ? v.toFixed(5) : v.toFixed(4);
  }
  // 이 컴퓨터 시각(한국 시각)으로 'YYYY-MM-DD HH:MM:SS'. toISOString()은 세계 표준시(UTC)라 9시간 이르게 나온다(마법사 Chat 후보 시각 제보, v0.31)
  function localStamp(d) { d = d || new Date(); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; }
  function todayStr() { return info.today || localStamp().slice(0, 10); }
  function daysUntil(date) {
    const a = new Date(todayStr() + 'T00:00:00'), b = new Date(date + 'T00:00:00');
    return Math.round((b - a) / 86400000);
  }
  function md(date) { const [, m, d] = date.split('-'); return `${+m}/${+d}`; }
  function schoolYear() { const d = new Date(); return d.getMonth() + 1 >= 3 ? d.getFullYear() : d.getFullYear() - 1; }
  function colName(i) { let s = ''; i += 1; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
  // ---------- 저장 상태(상단 가운데) ----------
  // 저장됨(초록) / 저장 중…(남은 저장·진행 중) / 저장 안 됨(빨강, 실패) — 누르면 마지막 저장 시각
  let lastSaved = null;
  let saveFailed = false;
  let saveInflight = 0;
  function markSaved() {
    lastSaved = new Date();
    saveFailed = false;
    refreshSaveState();
  }
  function markSaveFailed() { saveFailed = true; refreshSaveState(); }
  function refreshSaveState() {
    const b = $('savedAt');
    if (!b) return;
    const busy = saveInflight > 0 || pendingSaves.size > 0 || Object.keys(cfgPending).length > 0 || draftDirty();
    const st = saveFailed ? 'fail' : busy ? 'busy' : 'ok';
    const text = st === 'fail' ? `저장 안 됨${lastSaved ? ` / 마지막 ${clock(lastSaved)}` : ''}` : st === 'busy' ? '저장 중…' : `저장됨${lastSaved ? ` / ${dayTime(lastSaved)}` : ''}`;
    if (b.textContent === text && b.dataset.st === st) return;
    b.dataset.st = st;
    b.className = `save-state ${st}`;
    b.textContent = text;
  }
  const pad2 = (n) => String(n).padStart(2, '0');
  const clock = (d) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  const dayTime = (d) => `${d.getMonth() + 1}월 ${d.getDate()}일(${'일월화수목금토'[d.getDay()]}) ${clock(d)}`;
  // 수동 저장: 남은 저장(최종안·성취기준·프롬프트·설정)을 마치고 자료 파일에 기록한다
  async function manualSave() {
    saveInflight += 1;
    refreshSaveState();
    try {
      const okAll = await saveAllPending();
      const r = okAll && await call('save_now');
      if (r) { markSaved(); toast('저장했습니다.'); } else markSaveFailed();
    } finally { saveInflight -= 1; refreshSaveState(); }
  }

  // 진단 정보용 최근 오류(이번 실행 중, 메모리에만, 5개)
  const ERRLOG = [];
  function logErr(where, msg) {
    const t = new Date();
    const hm = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
    ERRLOG.push(`${hm} [${where}] ${String(msg).slice(0, 300)}`);
    if (ERRLOG.length > 5) ERRLOG.shift();
  }
  window.addEventListener('error', (e) => logErr('화면', e.message));
  window.addEventListener('unhandledrejection', (e) => logErr('화면', (e.reason && e.reason.message) || e.reason));
  // 제안 설문지 주소: 받으면 여기만 바꾼다. {ver}·{os}는 미리 채울 값(구글 폼 미리 채우기 링크의 자리에 넣기)
  const SUGGEST_URL = 'https://docs.google.com/forms/d/e/1FAIpQLSdjPPhgpMdhHg-pheHEnaqD2UnKC77A9NSRJc1igP6Q5MRUjg/viewform?usp=dialog';
  function diagInfo() {
    return [`앱: ${info.name} v${info.version}`, `운영체제: ${info.os || navigator.userAgent}`,
      `최근 오류: ${ERRLOG.length ? '' : '없음'}`, ...ERRLOG.map((x) => `- ${x}`)].join('\n');
  }
  function toast(msg, ms) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { t.hidden = true; }, ms || 2600);
  }
  // 파이썬 호출: 실패하면 알림 창을 띄우고 null을 돌려준다.
  async function call(method, ...args) {
    let r;
    try { r = await api[method](...args); } catch (e) { r = { ok: false, error: String(e) }; }
    if (!r || r.ok === false) {
      if (r && r.cancelled) return null;
      logErr(method, (r && r.error) || '처리하지 못했습니다.');
      await alertBox((r && r.error) || '처리하지 못했습니다.');
      return null;
    }
    return r;
  }
  async function mutate(method, ...args) {
    const r = await call(method, ...args);
    if (r) markSaved();
    return r;
  }

  // ---------- 확인 창 ----------
  function modal(message, withCancel, html, okText, cancelText) {
    return new Promise((resolve) => {
      if (html) $('modalMsg').innerHTML = message;
      else $('modalMsg').textContent = message;
      bigCircled($('modalMsg'));
      $('modalCancel').hidden = !withCancel;
      $('modalOk').textContent = okText || '확인';
      $('modalOk').classList.toggle('btn-danger', /삭제|지우|초기화|비우|복원/.test(okText || ''));
      $('modalOk').classList.toggle('btn-ai', okText === '제안 받기' || okText === '조합하기'); // AI 실행 버튼은 보라 계열(앱의 AI 색)
      $('modalCancel').textContent = cancelText || '취소';
      $('modal').hidden = false;
      $('modal').setAttribute('aria-modal', 'true');
      const prevFocus = document.activeElement;
      setTimeout(() => (withCancel ? $('modalCancel') : $('modalOk')).focus(), 30);
      const done = (v) => {
        if (prevFocus && prevFocus.focus && prevFocus.isConnected) setTimeout(() => prevFocus.focus(), 0);
        $('modal').hidden = true;
        $('modalOk').onclick = $('modalCancel').onclick = null;
        resolve(v);
      };
      $('modalOk').onclick = () => done(true);
      $('modalCancel').onclick = () => done(false);
    });
  }
  const alertBox = (m) => modal(m, false);
  const confirmBox = (m, okText) => modal(m, true, false, okText);
  // 최종안에 글 넣기: 최종안이 있으면 '뒤에 이어 붙이기 / 지우고 넣기'를 묻는다. → 'append' | 'replace' | null(취소). 비어 있으면 'replace'
  const appendFinal = (prev, add) => `${String(prev || '').trimEnd()} ${String(add || '').trim()}`.trim();
  async function askFinalMode(prev, add, target, label, withCursor) {
    if (!String(prev || '').trim()) return 'replace';
    if (String(prev).trim() === String(add || '').trim()) return 'replace';
    const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const pb = bytesOf(String(prev).trim()), ab = bytesOf(String(add || '').trim()), sum = bytesOf(appendFinal(prev, add));
    const over = target && sum > target;
    const html = `<div class="fin-mode"><b>${label ? `${esc(label)}의 ` : ''}지금 최종안이 있습니다(${pb} Byte).</b> 새 글(${ab} Byte)을 어떻게 넣을까요?`
      + `<div class="fin-mode-btns"><button type="button" class="primary" id="finAppend">뒤에 이어 붙이기 → 합계 <span class="${over ? 'bytes over' : ''}">${sum} Byte${target ? ` / ${target} Byte` : ''}</span></button>`
      + (withCursor ? ` <button type="button" id="finCursor" title="최종안 칸에서 마지막으로 커서를 둔 자리(없으면 맨 끝)에 끼워 넣습니다">커서 자리에 넣기</button>` : '') + `</div>`
      + `<p class="hint">이어 붙이기는 지금 최종안 뒤에 띄어쓰기 한 칸으로 붙입니다(줄바꿈 없음). ${withCursor ? '넣은 뒤 최종안 칸에서 Ctrl+Z로 되돌릴 수 있습니다.' : '어느 쪽이든 넣은 직후 [되돌리기]로 원래 최종안을 돌려놓을 수 있습니다.'}</p></div>`;
    let mode = 'replace';
    const p = modal(html, true, true, '지우고 넣기', '취소');
    const b = $('finAppend');
    if (b) b.addEventListener('click', () => { mode = 'append'; $('modalOk').click(); });
    const bc = $('finCursor');
    if (bc) bc.addEventListener('click', () => { mode = 'cursor'; $('modalOk').click(); });
    return (await p) ? mode : null;
  }
  // 최종안 칸에 쓰던 글을 먼저 저장한 뒤, 서버에 저장된 지금 최종안 글을 읽는다(선택 창·바이트·되돌리기가 같은 글을 쓰게). 실패하면 null
  // noFlush: afterFinalSaved 안처럼 이미 저장을 끝낸 줄에서 부를 때(같은 줄에 또 저장을 세우면 서로 기다려 멈춤)
  async function savedFinal(ctx, noFlush) {
    if (!noFlush && !(await flushFinal())) return null;
    const v = await rawCall('student_view', ctx.gid, ctx.item, ctx.sno);
    return v && v.ok ? { text: v.final ? v.final.text || '' : '', target: v.target } : null;
  }
  // 안내 창 본문: 큰 제목 + 1·2·3 번호 + 굵은 소제목 / 다음 줄 설명(사용자 지정 2026-11-22). 글은 앱이 만든 HTML(바깥 값은 escHtml로)
  function stepsHtml(title, items, foot) {
    return `<div class="steps-msg"><div class="steps-title">${title}</div><ol class="steps-list">`
      + items.map(([t, d]) => `<li><b>${t}</b><span>${d}</span></li>`).join('')
      + `</ol>${foot ? `<p class="steps-foot">${foot}</p>` : ''}</div>`;
  }
  // 되돌릴 수 없는(치명적인) 작업: 안내를 읽고 '확인'을 직접 쳐야 [확인] 버튼이 눌린다.
  const TYPED_WORD = '확인';
  // 목적격 조사: 마지막 글자에 받침이 있으면 '을', 없으면 '를'(한글이 아니면 '를')
  function eulReul(w) {
    const c = String(w || '').trim().slice(-1).charCodeAt(0);
    return c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 ? '을' : '를';
  }
  function typedConfirm(msg, okText) {
    const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const html = `<div class="typed-conf"><div>${msg && msg.html ? msg.html : esc(msg).replace(/\n/g, '<br>')}</div>`
      + `<p class="typed-warn"><span class="typed-warn-ico">⚠</span><span>되돌릴 수 없는 작업입니다.<br>계속하려면 아래 칸에 '<b>${TYPED_WORD}</b>'${eulReul(TYPED_WORD)} 그대로 입력하세요.</span></p>`
      + `<input type="text" id="typedConfInp" autocomplete="off" placeholder="${TYPED_WORD}"></div>`;
    const p = modal(html, true, true, okText);
    const ok = $('modalOk');
    const inp = $('typedConfInp');
    ok.disabled = true;
    inp.addEventListener('input', () => { ok.disabled = inp.value.trim() !== TYPED_WORD; });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !ok.disabled) ok.click(); });
    setTimeout(() => inp.focus(), 60);
    return p.then((v) => { ok.disabled = false; return v && inp.value.trim() === TYPED_WORD; });
  }

  // 엑셀 시트 고르기: 내용 있는 시트가 여럿일 때. multi면 여러 개(명렬), 아니면 하나. 고른 시트 이름(배열) 또는 null.
  async function pickSheets(info, multi) {
    const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const firstFull = info.sheets.reduce((best, x, i) => (x.rows > (info.sheets[best] || { rows: 0 }).rows ? i : best), -1); // 줄이 가장 많은 시트
    const items = info.sheets.map((x, i) => `<label class="sheet-pick${x.rows ? '' : ' empty'}"><input type="${multi ? 'checkbox' : 'radio'}" name="shPick" value="${i}"${x.rows ? '' : ' disabled'}${(multi ? x.rows : i === firstFull) ? ' checked' : ''}>`
      + `<b>${esc(x.name)}</b> <span class="muted">${x.rows ? `${x.rows}줄` : '빈 시트'}</span>${x.first ? `<div class="sheet-first">${esc(x.first)}</div>` : ''}</label>`).join('');
    const html = `<div><b>${esc(info.file)}</b>에 시트가 여러 개 있습니다. ${multi ? '읽을 시트를 모두 고르세요(시트마다 명렬 하나로 읽습니다).' : '읽을 시트를 하나 고르세요.'}</div><div class="sheet-list">${items}</div>`;
    const ok = await modal(html, true, true, '읽기', '취소');
    const picked = [...document.querySelectorAll('input[name=shPick]:checked')].map((x) => info.sheets[+x.value].name);
    if (!ok || !picked.length) return null;
    return picked;
  }

  function openSheet(build) {
    const box = $('sheetBox');
    box.innerHTML = '';
    box.removeAttribute('style'); // 앞 창의 크기가 남지 않게
    box.classList.remove('wiz-sheet'); // 마법사 창 색은 그 창에서만
    build(box);
    markDismiss(box);
    watchDismiss();
    $('sheet').hidden = false;
  }
  // [닫기]는 늘 줄의 맨 오른쪽(CSS order). 창을 만든 뒤 글자가 '닫기'인 버튼에 표시를 붙인다
  function markDismiss(root) { root.querySelectorAll('button').forEach((b) => { if (b.textContent.trim() === '닫기') b.classList.add('btn-dismiss'); }); }
  let dismissWatch = null; // 창 안을 나중에 다시 그려도(닫기 버튼을 새로 만들어도) 표시가 붙게
  function watchDismiss() {
    if (dismissWatch || !window.MutationObserver) return;
    dismissWatch = new MutationObserver(() => markDismiss($('sheetBox')));
    dismissWatch.observe($('sheetBox'), { childList: true, subtree: true });
  }
  function closeSheet() { $('sheet').hidden = true; $('sheetBox').innerHTML = ''; }

  // Esc로 팝업 닫기(사용자 지정 2026-12-18): 창을 바로 닫지 않고 그 창의 [닫기]·[취소]를 대신 누른다
  // (저장 안 됨 확인·기다리는 동작이 그대로 돌게). 위에 뜬 것부터: 📋 상자 → 확인 창 → 시트.
  // 첫 실행·새 학년도 마법사(#wizard)와 AI 진행 중 창은 건드리지 않는다. 닫기 버튼이 없는 시트도 그대로.
  const DISMISS_TEXT = ['닫기', '취소', '나중에'];
  function shown(b) { return !b.disabled && !b.hidden && b.offsetParent !== null; }
  function sheetDismissBtn() {
    const cands = [...$('sheetBox').querySelectorAll('button')].filter((b) => DISMISS_TEXT.includes(b.textContent.trim()) && shown(b));
    return cands.find((b) => b.closest('.sheet-head, .sheet-foot')) || cands[cands.length - 1] || null;
  }
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return;
    if ($('aiProg') && !$('aiProg').hidden) return;
    if (!$('modal').hidden) {
      e.preventDefault();
      const hist = $('modal').querySelector('.extra-hist-btn[aria-expanded="true"]');
      if (hist) { hist.click(); return; }
      const b = !$('modalCancel').hidden ? $('modalCancel') : $('modalOk');
      if (!b.disabled) b.click();
      return;
    }
    if (!$('sheet').hidden) {
      const b = sheetDismissBtn();
      if (b) { e.preventDefault(); b.click(); }
    }
  });

  // ---------- 상단 바·메뉴 ----------
  // fromHistory: 마우스 뒤로·앞으로 버튼으로 온 경우(화면 기록을 새로 쌓지 않음)
  function showPanel(name, fromHistory) {
    if (draftDirty() || pendingSaves.size || tvDirty()) {
      saveAllPending().then(async (ok) => {
        if (ok) { showPanelNow(name, fromHistory); return; }
        if (fromHistory) history.pushState({ panel }, '');
        // 다시 시도해도 저장되지 않는 대기 저장(성취기준 / 활동 개요 등)이 있으면, 버리고 이동할 수 있게 묻는다(그대로 두면 화면을 못 떠남)
        const failed = [...pendingSaves.entries()].filter(([, j]) => j.failed);
        if (failed.length && !draftDirty() && !tvDirty() && await confirmBox(`${SAVE_FAIL_MSG}\n\n저장하지 못한 글을 버리고 이동할까요? 필요하면 [취소]를 누르고 편집칸의 글을 먼저 복사해 두세요.`, '버리고 이동')) {
          failed.forEach(([k]) => dropPending(k));
          saveFailed = false;
          refreshSaveState();
          showPanelNow(name, fromHistory);
          return;
        }
        toast(SAVE_FAIL_MSG, 5000);
      });
      return;
    }
    flushCfg();
    showPanelNow(name, fromHistory);
  }
  // 메뉴 강조: 항목별 기록의 하위 항목은 지금 고른 항목만
  function markNav() {
    const it = panel === 'records' && R.slot ? R.slot.item : null;
    $('recBody').dataset.item = it || '';
    $('main').dataset.item = it || ''; // 항목별 기록이면 오른쪽 작업 영역 바탕을 그 항목 색으로
    document.querySelectorAll('.nav').forEach((b) => b.classList.toggle('active', b.dataset.item ? b.dataset.item === it : (!!b.dataset.panel && b.dataset.panel === panel)));
    $('navRecFold').classList.toggle('open-parent', panel === 'records');
  }
  // 하위 항목을 누르면: 그 항목의 담당 중 마지막에 본 것(없으면 첫 담당)으로 연다
  function openRecItem(item) {
    const pick = async () => {
      if (panel === 'records' && !(R.slot && R.slot.item === item) && !(await leaveOk())) return;
      const list = R.slots.filter((s) => s.item === item);
      if (!list.length) { toast('이 항목의 담당이 없습니다. 명렬 / 담당 관리에서 먼저 추가하세요.'); return; }
      if (!(R.slot && R.slot.item === item)) { R.slot = list[0]; R.sno = null; R.selected.clear(); }
      if (panel === 'records') { renderRecordsPanel(); markNav(); } else showPanel('records');
    };
    if (R.slots.length) pick(); else loadSlots().then((ok) => ok && pick());
  }
  function showPanelNow(name, fromHistory) {
    $('actionToast').hidden = true;
    if (!fromHistory && name !== panel) history.pushState({ panel: name }, '');
    panel = name;
    markNav();
    document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.dataset.panelContent === name));
    $('crumb').textContent = `${ys.year ? ys.year + '학년도 › ' : ''}${PANEL_TITLES[name] || ''}`;
    $('main').scrollTop = 0;
    $('helpBtn').hidden = name === 'guide';
    if (name === 'guide') putSvg($('guideFlow'), 'ib_flow.svg');
    if (name === 'dashboard') loadDashboard();
    if (name === 'roster') renderRoster();
    if (name === 'settings') renderSettings();
    if (name === 'records') renderRecordsPanel();
    if (name === 'export') renderExport();
    if (name === 'tags') renderTags();
    if (name === 'prompts') { renderPrompts(); showPrTab(localStorage.getItem('sgb_prtab') === 'example' ? 'example' : 'prompt'); }
    if (name === 'tagrec') renderTagView(true);
    if (name === 'inbox') renderInbox();
    if (name === 'standards') renderStandards();
  }
  function setCollapsed(v) {
    $('app').classList.toggle('collapsed', v);
  }
  function fillSoon() {
    document.querySelectorAll('.soon').forEach((c) => {
      const [title, text] = c.dataset.soon.split('|');
      c.innerHTML = '';
      c.appendChild(el('h2', { text: title }));
      c.appendChild(el('span', { class: 'soon-badge', text: '준비 중' }));
      c.appendChild(el('p', { text }));
    });
  }
  function showAbout() {
    modal(`<div class="about-box"><img src="face.png" alt="" class="about-face"><div class="about-title">생기부 착즙기 <span class="about-en">(SGB-juicer)</span></div><div class="muted">v${info.version}</div>` +
      `<div class="about-tag">"${info.tagline}"</div><div class="about-maker">${info.maker}</div></div>`, false, true);
  }
  function renderYearSelect() {
    const s = $('yearSelect');
    s.innerHTML = '';
    (ys.years || []).slice().reverse().forEach((y) => s.appendChild(el('option', { value: y, text: `${y}학년도`, selected: y === ys.year })));
    s.hidden = !(ys.years || []).length;
    $('archivedBadge').hidden = !ys.archived;
    $('app').classList.toggle('archived', !!ys.archived);
  }
  async function reloadYear() {
    const r = await call('year_state');
    if (!r) return;
    ys = r;
    finalDraft = null; // 이전 학년도 화면의 초안은 끝(바꾸기 전에 저장을 마쳤다)
    R.slots = [];
    R.slot = null;
    renderYearSelect();
    $('crumb').textContent = `${ys.year ? ys.year + '학년도 › ' : ''}${PANEL_TITLES[panel] || ''}`;
    if (panel === 'dashboard') loadDashboard();
    if (panel === 'roster') renderRoster();
    if (panel === 'settings') renderSettings();
    if (panel === 'records') renderRecordsPanel();
    if (panel === 'export') renderExport();
    if (panel === 'tags') renderTags();
    if (panel === 'prompts') renderPrompts();
    if (panel === 'tagrec') renderTagView();
    if (panel === 'inbox') { IB.bid = null; renderInbox(); }
    if (panel === 'standards') { SD.gid = null; renderStandards(); }
    refreshInboxBadge();
  }
  function visibleGroups() {
    return (ys.groups || []).filter((g) => ys.role === 'homeroom' || g.kind !== 'homeroom');
  }
  async function refreshBalance() {
    const r = await api.balance();
    $('balance').textContent = r && r.ok ? fmtCredit(r.balance) : '확인 불가';
    if (r && r.ok && (r.balance === null || r.balance === undefined)) $('balance').textContent = cfg.openrouter_key ? '확인 불가' : '-';
  }

  // ---------- 현황판 ----------
  async function loadDashboard() {
    if (!ys.year) return;
    const r = await call('dashboard');
    if (!r) return;
    dash = r;
    renderSchedLine();
    renderDashboard();
  }
  function renderSchedLine() {
    const box = $('schedLine');
    box.innerHTML = '';
    box.appendChild(el('span', { text: '📅' }));
    const up = (dash.schedules || []).filter((s) => daysUntil(s.date) >= 0);
    if (!up.length) {
      box.appendChild(el('span', { class: 'muted', text: '다가오는 일정이 없습니다.' }));
    }
    const MAX = 4;
    up.slice(0, MAX).forEach((s, i) => {
      const d = daysUntil(s.date);
      const cls = d === 0 ? 'today' : d <= 7 ? 'soon' : '';
      if (i) box.appendChild(el('span', { class: 'muted', text: '·' }));
      box.appendChild(el('span', { class: `sched-item ${cls}` }, [el('b', { text: d === 0 ? 'D-Day' : `D-${d}` }), `${s.title} (${md(s.date)})`]));
    });
    if (up.length > MAX) {
      box.appendChild(el('button', { type: 'button', class: 'link', text: `+${up.length - MAX}개`, onclick: () => showAllSchedules(up) }));
    }
    box.appendChild(el('span', { class: 'spacer' }));
    box.appendChild(el('button', { type: 'button', class: 'link edit-only', text: up.length ? '관리' : '일정 추가', onclick: () => { showPanel('settings'); showSettingsTab('sched'); } }));
  }
  function showAllSchedules(list) {
    openSheet((box) => {
      box.style.height = 'auto';
      box.appendChild(el('div', { class: 'sheet-head' }, [el('h2', { text: '다가오는 일정' }), el('span', { class: 'spacer' }), el('button', { type: 'button', text: '닫기', onclick: closeSheet })]));
      const t = el('table', { class: 'tbl' });
      list.forEach((s) => {
        const d = daysUntil(s.date);
        t.appendChild(el('tr', {}, [el('td', { text: d === 0 ? 'D-Day' : `D-${d}` }), el('td', { text: s.date }), el('td', { text: s.title })]));
      });
      box.appendChild(t);
    });
  }
  function shownDashGroups() {
    const subjects = dash.groups.filter((g) => g.kind === 'subject');
    $('semesterSeg').hidden = !subjects.length;
    $('annualHint').hidden = !subjects.length;
    if (!semesterPicked && subjects.length) {
      const want = subjects.some((g) => g.semester === 2) ? 2 : 1;
      if (want !== semester) { semester = want; document.querySelectorAll('#semesterSeg .seg').forEach((x) => x.classList.toggle('active', +x.dataset.sem === semester)); }
    }
    return dash.groups.filter((g) => g.kind !== 'subject' || g.semester === semester);
  }
  function renderDashboard() {
    const groups = shownDashGroups();
    const cards = $('dashCards');
    cards.innerHTML = '';
    if (!groups.find((g) => g.id === dashSel)) dashSel = groups.length ? groups[0].id : null;
    groups.forEach((g) => {
      const s = g.summary;
      const sum = g.kind === 'homeroom'
        ? `${s.students}명 / 마감 ${s.closed}/${s.item_total}항목`
        : `${s.students}명 / 마감 ${s.closed}`;
      const pct = s.item_total ? Math.round((s.closed / s.item_total) * 100) : 0;
      cards.appendChild(el('button', { type: 'button', 'data-item': g.kind === 'homeroom' ? 'autonomy' : g.kind, class: 'gcard' + (g.id === dashSel ? ' active' : '') + (s.item_total && s.closed >= s.item_total ? ' is-closed' : ''), onclick: () => { dashSel = g.id; renderDashboard(); } }, [
        el('span', { class: 'g-kind', text: g.kind === 'homeroom' ? '담임반 / 연간' : g.kind === 'subject' ? `과목 세특 / ${g.semester}학기` : '동아리 / 연간' }),
        el('span', { class: 'g-name', text: g.kind === 'homeroom' ? g.name : g.name }),
        el('span', { class: 'g-sum', text: g.total ? sum : '명렬 미등록' }),
        el('div', { class: 'bar' }, [el('div', { class: 'bar-fill', style: `width:${pct}%` })]),
      ]));
    });
    // 다음 할 일
    const todo = $('todoLine');
    todo.innerHTML = '';
    if (dash.todo.length) {
      todo.appendChild(el('span', { class: 'todo-label', text: '다음 할 일:' }));
      dash.todo.forEach((t) => todo.appendChild(el('button', { type: 'button', text: t.label, 'data-todo': t.kind === 'inbox' ? (t.label.includes('보내기') ? 'inbox-send' : 'inbox-check') : t.kind, onclick: () => {
        if (t.kind === 'roster') { rosterSel = t.group_id; showPanel('roster'); return; }
        if (t.kind === 'inbox') { IB.bid = t.batch_id; showPanel('inbox'); return; }
        if (t.kind === 'tagwork') { goTagWork(t.tag_id, '', t.step); return; }
        openRecords(t.group_id, t.item, null, t.filter);
      } })));
    }
    renderDashTable(groups.find((g) => g.id === dashSel), groups.length);
  }
  // 상태 칩: 모든 화면에서 같은 모양(테두리·같은 폭). label을 주면 글자만 바꾼다. iconOnly면 아이콘만(좁은 칸)
  // 상태 아이콘: 고정 폭 칸 안에 가운데로, 아이콘마다 크기를 맞춰 뒤 글자 시작점이 같게(■는 글꼴에서 작게 나와 키움)
  function stIco(s, extra) { return el('span', { class: `st st-ico i-${s.cls}${extra ? ` ${extra}` : ''}`, 'aria-hidden': 'true', text: s.icon }); }
  function stBadge(key, label, iconOnly) {
    const s = STATUS[key] || STATUS.none;
    return el('span', { class: `status-badge ${s.cls}${iconOnly ? ' icon-only' : ''}`, title: label || s.text },
      iconOnly ? [stIco(s)] : [stIco(s), label || s.text]);
  }
  function stCell(key) {
    return el('td', { class: 'stcell' }, [stBadge(key)]);
  }
  const dashFold = new Set(); // 현황판에서 표를 접은 담당
  function renderDashTable(g, count) {
    const card = $('dashTableCard');
    card.innerHTML = '';
    if (!count) {
      card.appendChild(el('div', { class: 'empty-state' }, [
        el('p', { text: '아직 담당이 없습니다.\n담임반·과목·동아리를 추가하세요.' }),
        el('div', { class: 'steps-btns' }, [el('button', { type: 'button', class: 'primary', text: '명렬 / 담당 관리', onclick: () => showPanel('roster') })]),
      ]));
      return;
    }
    if (!g) return;
    if (!g.total) {
      card.appendChild(el('div', { class: 'empty-state' }, [
        el('h2', { text: g.label }),
        el('p', { text: '명렬이 아직 없습니다.\n아래 순서로 시작하세요.' }),
        el('div', { class: 'steps-btns' }, [
          el('button', { type: 'button', class: 'primary', stepText: '① 명렬 등록', onclick: () => { rosterSel = g.id; showPanel('roster'); } }),
          el('button', { type: 'button', stepText: '② 자료 가져오기', onclick: () => showPanel('inbox') }),
        ]),
      ]));
      return;
    }
    const target = g.kind === 'homeroom' ? null : (g.target_bytes || ys.targets[g.kind]);
    const labelOf = {};
    (dash.groups || []).forEach((x) => { labelOf[x.id] = x.kind === 'subject' ? x.name : x.kind === 'club' ? x.name : x.name; });

    // 제목 줄(담당 이름)을 누르면 아래 표가 접힌다. 제목 옆에는 항목별 마감 현황(활성 학생 기준).
    const shut = dashFold.has(g.id);
    const head = el('div', { class: 'card-head dash-tbl-head', title: shut ? '눌러서 펴기' : '눌러서 접기', onclick: (e) => {
      if (e.target.closest('select, button:not(.dash-fold), a')) return;
      if (dashFold.has(g.id)) dashFold.delete(g.id); else dashFold.add(g.id);
      renderDashTable(g, count);
    } }, [el('h2', {}, [chev(!shut, 'dash-fold'), g.label])]);
    card.appendChild(head);
    const act = g.rows.filter((r) => r.active);
    const its = g.kind === 'homeroom' ? g.items : [g.kind];
    its.forEach((it) => {
      const n = act.filter((r) => r.status[it] === 'closed').length;
      const pct = act.length ? Math.round((n / act.length) * 100) : 0;
      head.appendChild(el('span', { 'data-item': it, class: 'dg-sum' + (!act.length ? '' : n >= act.length ? ' all' : ' open'), title: `${g.kind === 'homeroom' ? ITEM_LABELS[it] : '이 담당'} 마감 ${n}명 / 활성 ${act.length}명` }, [
        `${g.kind === 'homeroom' ? `${ITEM_LABELS[it]} : ` : ''}마감 ${n}/${act.length}명`, el('span', { class: 'bar dg-bar' }, [el('span', { class: 'bar-fill', style: `width:${pct}%` })])]));
    });
    if (shut) return;
    let rows = g.rows.slice();
    if (g.kind !== 'homeroom') {
      const inactive = g.rows.filter((r) => !r.active).length;
      if (inactive) head.appendChild(el('span', { class: 'muted', text: `비활성 ${inactive}명 제외` }));
      // 필터
      const f = g._f || (g._f = { cls: '', grade: '', st: '' });
      const filters = el('div', { class: 'filters' });
      const classes = [...new Set(g.rows.map((r) => `${r.grade}-${r.class_no}`))].sort();
      const grades = [...new Set(g.rows.map((r) => r.grade))].sort();
      const sel = (label, key, opts) => {
        const s = el('select', { onchange: (e) => { f[key] = e.target.value; renderDashTable(g, count); } }, [el('option', { value: '', text: '전체' }), ...opts.map(([v, t]) => el('option', { value: v, text: t, selected: f[key] === String(v) }))]);
        filters.appendChild(el('label', { class: 'inline', style: 'margin:0' }, [label, s]));
      };
      if (g.kind === 'club' && grades.length > 1) sel('학년', 'grade', grades.map((x) => [String(x), `${x}학년`]));
      if (classes.length > 1) sel('반', 'cls', classes.map((x) => [x, x]));
      sel('상태', 'st', Object.entries(STATUS).map(([k, v]) => [k, v.text]));
      card.appendChild(filters);
      rows = rows.filter((r) => (!f.cls || `${r.grade}-${r.class_no}` === f.cls) && (!f.grade || String(r.grade) === f.grade) && (!f.st || r.status[g.kind] === f.st));
    }

    const wrap = el('div', { class: 'tbl-wrap' });
    const t = el('table', { class: 'tbl' });
    const th = (x) => el('th', { text: x });
    if (g.kind === 'homeroom') {
      t.appendChild(el('tr', {}, [th('학번'), th('이름'), th('자율(연간)'), th('진로(연간)'), th('행특(연간)'), th('내 과목·동아리'), th('확인 사항')]));
    } else {
      t.appendChild(el('tr', {}, [th('학번'), th('이름'), th('학년-반'), th('상태'), th('기록 수'), th(`최종안 (목표 ${target} Byte)`), th('확인 사항')]));
    }
    rows.sort((a, b) => (b.active - a.active) || a.student_no.localeCompare(b.student_no));
    rows.forEach((r) => {
      const notes = [];
      if (!r.active) notes.push(el('span', { class: 'tag', text: '비활성' }));
      if (r.senior_note) notes.push(el('span', { class: 'tag warn-tag', text: '3학년: 1학기 마감 대상' }));
      if (r.stale) notes.push(el('span', { class: 'tag warn-tag', text: '채택 후 기록 변경' }));
      const tr = el('tr', { class: 'clickable' + (r.active ? '' : ' inactive'), title: '눌러서 이 학생의 기록 열기', onclick: () => openRecords(g.id, g.items[0], r.student_no) });
      tr.appendChild(el('td', { text: r.student_no }));
      tr.appendChild(el('td', { text: r.name }));
      if (g.kind === 'homeroom') {
        g.items.forEach((it) => { const td = stCell(r.status[it]); td.title = `${ITEM_LABELS[it]} 열기`; td.addEventListener('click', (e) => { e.stopPropagation(); openRecords(g.id, it, r.student_no); }); tr.appendChild(td); });
        tr.appendChild(el('td', {}, r.others.filter((id) => labelOf[id]).map((id) => el('span', { class: 'tag', text: labelOf[id] }))));
      } else {
        tr.appendChild(el('td', { text: `${r.grade}-${r.class_no}` }));
        tr.appendChild(stCell(r.status[g.kind]));
        tr.appendChild(el('td', { text: String(r.records) }));
        tr.appendChild(el('td', { text: r.final_bytes === null ? '-' : `${r.final_bytes}/${target}` }));
      }
      tr.appendChild(el('td', {}, notes));
      t.appendChild(tr);
    });
    if (!rows.length) t.appendChild(el('tr', {}, [el('td', { colspan: 7, class: 'muted', text: '조건에 맞는 학생이 없습니다.' })]));
    wrap.appendChild(t);
    card.appendChild(wrap);
  }

  // ---------- 명렬 / 담당 관리 ----------
  function renderRoster() {
    const groups = visibleGroups();
    const tabs = $('groupTabs');
    tabs.innerHTML = '';
    if (!groups.find((g) => g.id === rosterSel)) rosterSel = groups.length ? groups[0].id : null;
    groups.forEach((g) => {
      tabs.appendChild(el('button', { type: 'button', 'data-item': g.kind === 'homeroom' ? 'autonomy' : g.kind, class: 'gtab' + (g.id === rosterSel ? ' active' : '') + (g.total ? ' is-done' : ' empty'), title: g.total ? '명렬 등록됨' : '명렬 미등록', onclick: () => { rosterSel = g.id; renderRoster(); } }, [
        g.label, el('span', { class: 'cnt', text: g.total ? `${g.active}명` : '미등록' }),
      ]));
    });
    const body = $('groupBody');
    body.innerHTML = '';
    if (!groups.length) {
      body.appendChild(el('div', { class: 'empty-state' }, [el('p', { text: '담당이 없습니다.\n[+ 담당 추가]로 담임반·과목·동아리를 만드세요.' })]));
      return;
    }
    const g = groups.find((x) => x.id === rosterSel);
    $('crumb').textContent = `${ys.year}학년도 › 명렬 / 담당 관리 › ${g.label}`;
    if (returnTo) {
      body.appendChild(el('div', { class: 'return-bar' }, ['📥 자료 Inbox에서 학생 매칭 중이었습니다. 명렬을 반영한 뒤 돌아가세요.', el('span', { class: 'spacer' }),
        el('button', { type: 'button', class: 'primary', text: '매칭으로 돌아가기', onclick: async () => {
          const back = returnTo;
          returnTo = null;
          await call('inbox_rematch', back.bid);
          IB.bid = back.bid;
          showPanel('inbox');
        } }),
        el('button', { type: 'button', class: 'link', text: '닫기', onclick: () => { returnTo = null; renderRoster(); } })]));
    }
    body.appendChild(groupEditor(g));
    loadMembers(g, body);
  }
  function groupEditor(g) {
    const box = el('div', { class: 'wsection edit-only', style: 'margin-top:0;margin-bottom:12px' });
    const row = el('div', { class: 'map-row' });
    const save = async (data) => {
      const r = await mutate('update_group', g.id, data);
      if (r) { ys.groups = r.groups; renderRoster(); if (r.unpaired) alertBox(`학기를 바꿔 1·2학기 합산 연결 ${r.unpaired}개를 풀었습니다. 합산은 2학기 과목에서 1학기 과목을 골라 다시 연결하세요.`); }
    };
    if (g.kind === 'homeroom') {
      const gr = el('input', { type: 'number', class: 'num', value: g.grade, min: 1, max: 6 });
      const cl = el('input', { type: 'number', class: 'num', value: g.class_no, min: 1, max: 30 });
      row.append(el('label', {}, ['학년', gr]), el('label', {}, ['반', cl]),
        el('button', { type: 'button', text: '저장', onclick: () => save({ grade: gr.value, class_no: cl.value }) }));
    } else {
      const nm = el('input', { type: 'text', value: g.name, style: 'width:200px' });
      row.appendChild(el('label', {}, ['이름', nm]));
      let sem = null, sc = null;
      if (g.kind === 'subject') {
        sem = el('select', {}, [1, 2].map((s) => el('option', { value: s, text: `${s}학기`, selected: g.semester === s })));
        sc = el('select', {}, [3, 5].map((s) => el('option', { value: s, text: `${s}단계`, selected: g.level_scale === s })));
        row.append(el('label', {}, ['학기', sem]), el('label', {}, ['성취수준', sc]));
      }
      const paired = g.kind === 'subject' && g.pair_id;
      const tg = el('input', { type: 'number', class: 'num', value: g.target_bytes || '', placeholder: String(ys.targets[g.kind]), disabled: !!paired,
        title: paired ? '1·2학기 합산 연결 중에는 학생별 목표(합산 − 1학기 최종안)를 씁니다. 아래 합산 칸을 고치세요.' : '' });
      row.append(el('label', {}, ['목표 분량', tg, 'B', paired ? el('span', { class: 'muted', text: ' (합산 연결 중 — 사용 안 함)' }) : null]),
        el('button', { type: 'button', text: '저장', onclick: () => save({ name: nm.value, semester: sem && sem.value, level_scale: sc && sc.value, target_bytes: tg.value }) }));
    }
    row.appendChild(el('span', { class: 'spacer' }));
    row.appendChild(el('button', { type: 'button', class: 'link danger-text', text: '담당 삭제', onclick: async () => {
      const im = await call('group_impact', g.id);
      if (!im) return;
      const parts = [`명렬 ${im.members}명`, im.records && `학생관찰기록 ${im.records}건`, im.finals && `최종안 ${im.finals}건(마감 ${im.closed})`,
        im.results && `AI 후보 ${im.results}건`, im.batches && `Inbox 묶음 ${im.batches}개`, im.standards && '성취기준', im.outlines && `활동 개요 ${im.outlines}개`].filter(Boolean).join(', ');
      if (!(await typedConfirm(`'${g.label}' 담당을 지우면 함께 지워집니다:\n${parts}\n\n지우기 전에 자동으로 백업합니다(설정 > 백업·자료에서 그 백업으로 복원하는 방법만 있음).`, '삭제'))) return;
      const r = await mutate('delete_group', g.id);
      if (r) { ys.groups = r.groups; rosterSel = null; renderRoster(); toast(`지웠습니다. 백업: ${r.backup}`); }
    } }));
    box.appendChild(row);
    if (g.kind === 'subject') box.appendChild(pairEditor(g, save));
    return box;
  }
  // 1·2학기 합산 과목: 2학기 과목에서 1학기 과목과 합산 목표를 고른다. 2학기 목표 = 합산 − 1학기 최종안(학생별)
  function pairEditor(g, save) {
    const row = el('div', { class: 'map-row pair-row' });
    const firsts = (ys.groups || []).filter((x) => x.kind === 'subject' && x.semester === 1);
    const partnerOf = (ys.groups || []).find((x) => x.pair_id === g.id);
    if (g.semester !== 2) {
      row.append(el('b', { text: '1·2학기 합산' }), partnerOf
        ? el('span', {}, [`2학기 ${partnerOf.label}와 세특 합산 ${partnerOf.pair_total} Byte. 1학기를 먼저 쓰면 2학기에 남은 바이트가 학생별로 자동 계산됩니다.`])
        : el('span', { class: 'muted', text: '1학기와 2학기가 세특 바이트를 함께 쓰는 과목이면, 2학기 과목 설정에서 이 과목을 고르세요.' }));
      return row;
    }
    const sel = el('select', {}, [el('option', { value: '', text: '(합산 안 함)' }), ...firsts.map((x) => el('option', { value: x.id, text: x.label, selected: x.id === g.pair_id }))]);
    const tot = el('input', { type: 'number', class: 'num', min: 1, value: g.pair_total || 1500 });
    row.append(el('b', { text: '1·2학기 합산' }), el('label', {}, ['1학기 과목', sel]), el('label', {}, ['합산', tot, 'B']),
      el('button', { type: 'button', text: g.pair_id ? '바꾸기' : '연결', onclick: () => save({ pair_id: sel.value || null, pair_total: tot.value }) }));
    if (g.pair_id) row.appendChild(el('button', { type: 'button', class: 'link', text: '연결 풀기', onclick: () => save({ pair_id: null }) }));
    const sug = !g.pair_id && g.pair_suggest && firsts.find((x) => x.id === g.pair_suggest);
    if (sug) row.appendChild(el('span', { class: 'pair-suggest' }, [`${sug.label}과 세특 바이트를 합산하나요? `,
      el('button', { type: 'button', class: 'small primary wrap-text', text: `${sug.name}와 합산 연결`, onclick: () => save({ pair_id: sug.id, pair_total: tot.value }) })]));
    row.appendChild(el('div', { class: 'hint', style: 'margin:4px 0 0;flex-basis:100%', text: g.pair_id
      ? '이 과목 목표 = 합산 − 1학기 최종안 바이트(학생별). 1학기 최종안이 아직 없으면 합산의 절반을 씁니다. AI 종합도 이 목표에 맞춰 씁니다.'
      : '1학기와 세특 바이트를 함께 쓰는 과목이면 1학기 과목과 합산 바이트를 골라 연결하세요.' }));
    return row;
  }
  async function loadMembers(g, body) {
    const r = await call('members', g.id);
    if (!r || rosterSel !== g.id) return;
    const members = r.members;
    const toolbar = el('div', { class: 'toolbar' });
    toolbar.append(
      el('button', { type: 'button', class: 'primary edit-only', text: '📋 클립보드에서 추가', onclick: () => importFromClipboard(g) }),
      el('button', { type: 'button', class: 'edit-only', text: '📂 파일 추가(여러 개)', onclick: () => importFromXlsx(g) }),
      el('button', { type: 'button', class: 'edit-only', text: '👥 다른 담당 명렬 가져오기', onclick: () => openRosterInput(g, null, 'copy') }),
      el('button', { type: 'button', class: 'edit-only', text: '✍️ 직접 입력', onclick: () => openRosterInput(g, null, 'direct') }),
      el('button', { type: 'button', class: 'edit-only', text: '+ 학생 한 명 추가(전입)', onclick: () => openRosterInput(g, null, 'line') }),
    );
    if (!members.length) {
      body.appendChild(toolbar);
      body.appendChild(el('div', { class: 'empty-state' }, [
        el('p', { text: '명렬이 비어 있습니다.' }),
        el('p', { class: 'hint', text: '엑셀에서 학번·이름 칸(또는 학년·반·번호·이름 칸)을 드래그해 복사한 뒤 [클립보드에서 추가]를 누르세요. 반마다 파일이 따로 있으면 [파일 추가]에서 여러 개를 한꺼번에 고르면 됩니다. 붙여넣기와 파일을 섞어 계속 이어서 넣을 수 있습니다.' }),
      ]));
      return;
    }
    const allAct = el('input', { type: 'checkbox' });
    toolbar.append(
      el('span', { class: 'spacer' }),
      el('label', { class: 'inline', style: 'margin:0' }, [el('input', { type: 'checkbox', checked: showInactive, onchange: (e) => { showInactive = e.target.checked; renderRoster(); } }), '비활성 학생 보기']),
      el('span', { class: 'edit-only muted', text: '|' }),
      el('button', { type: 'button', class: 'edit-only', title: '체크한 학생의 이름·학년·반·번호·학번을 고칩니다(행을 더블클릭해도 됩니다)', text: '✏️ 선택 학생 고치기', onclick: () => editChecked() }),
      el('button', { type: 'button', class: 'edit-only', text: '선택 학생 전출·빼기', onclick: () => transferOut() }),
      el('button', { type: 'button', class: 'edit-only', text: '다시 활성화', onclick: () => changeActive(true, false) }),
      ...(g.kind === 'subject' ? [el('button', { type: 'button', class: 'edit-only', title: '선택과목: 같은 수업끼리 묶어 보입니다', text: '수업 지정', onclick: () => setSection() })] : []),
    );
    body.appendChild(toolbar);
    const list = members.filter((m) => showInactive || m.active);
    const inactiveCount = members.length - members.filter((m) => m.active).length;
    body.appendChild(el('div', { class: 'hint', text: `활성 ${members.length - inactiveCount}명${inactiveCount ? ` / 비활성 ${inactiveCount}명${showInactive ? '' : '(숨김)'}` : ''}. 비활성 학생은 매칭 후보·일괄 처리·내보내기에서 빠지며, 기록은 지우지 않습니다.` }));
    const wrap = el('div', { class: 'tbl-wrap' });
    const t = el('table', { class: 'tbl roster-tbl' });
    const checkAll = el('input', { type: 'checkbox', onchange: (e) => t.querySelectorAll('.rowcheck').forEach((c) => { c.checked = e.target.checked; }) });
    const subj = g.kind === 'subject';
    t.appendChild(el('tr', {}, [el('th', {}, [checkAll]), ...['학년', '반', '번호', '이름', '학번', ...(subj ? ['수업'] : []), '상태'].map((h) => el('th', { text: h }))]));
    list.forEach((m) => {
      const tr = el('tr', { class: m.active ? '' : 'inactive', title: ys.archived ? '' : '더블클릭하면 이 학생 정보를 고칩니다', ondblclick: (e) => { if (ys.archived || e.target.closest('input')) return; openRosterEdit(g, members, [m.student_no]); } });
      tr.appendChild(el('td', {}, [el('input', { type: 'checkbox', class: 'rowcheck', 'data-no': m.student_no })]));
      tr.append(el('td', { text: m.grade ?? '' }), el('td', { text: m.class_no ?? '' }), el('td', { text: m.number ?? '' }), el('td', { text: m.name }), el('td', { class: 'muted', text: m.student_no }),
        ...(subj ? [el('td', { text: m.section || '' })] : []),
        el('td', {}, [m.active ? '활성' : el('span', { class: 'inactive-badge', text: '비활성' })]));
      t.appendChild(tr);
    });
    wrap.appendChild(t);
    body.appendChild(wrap);

    // 선택과목 수업 지정: 같은 수업끼리 묶어 보인다(비우면 학년-반으로)
    async function setSection() {
      const nos = [...t.querySelectorAll('.rowcheck:checked')].map((c) => c.dataset.no);
      if (!nos.length) { toast('학생을 먼저 체크하세요.'); return; }
      const known = [...new Set(members.map((m) => m.section).filter(Boolean))];
      const name = await new Promise((resolve) => openSheet((box) => {
        box.style.height = 'auto'; box.style.width = 'min(520px, 92vw)';
        const inp = el('input', { type: 'text', list: 'secList', placeholder: '예: 물리학 A반 (비우면 학년-반으로 묶음)' });
        addTo(box, el('div', { class: 'sheet-head' }, [el('h2', { text: `${nos.length}명 수업 지정` })]),
          el('p', { class: 'hint', text: '선택과목은 여러 반 학생이 섞여 있으므로, 같은 수업끼리 묶어 항목별 기록의 학생 목록에 보여 줍니다. 한 명이라도 수업이 지정되면 학년-반 대신 수업으로 묶고, 미지정 학생은 \'수업 미지정\' 한 묶음으로 모읍니다.' }),
          inp, el('datalist', { id: 'secList' }, known.map((k) => el('option', { value: k }))),
          known.length ? el('div', { class: 'toolbar', style: 'margin-top:8px' }, known.map((k) => el('button', { type: 'button', class: 'small', text: k, onclick: () => { inp.value = k; } }))) : null,
          el('div', { class: 'sheet-foot' }, [
            el('button', { type: 'button', class: 'link danger-text', text: '수업 지정 해제', onclick: async () => {
              if (!(await confirmBox(`${nos.length}명의 수업 지정을 풉니다(학생·기록은 그대로).`, '해제'))) return;
              closeSheet(); resolve('');
            } }),
            el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: () => { closeSheet(); resolve(null); } }),
            el('button', { type: 'button', class: 'primary', text: '지정', onclick: () => { if (!inp.value.trim()) { toast('수업 이름을 넣어 주세요. 지정을 풀려면 [수업 지정 해제]를 누르세요.'); return; } closeSheet(); resolve(inp.value.trim()); } })]));
        setTimeout(() => inp.focus(), 50);
      }));
      if (name === null) return;
      const r = await mutate('set_section', g.id, nos, name);
      if (r) { toast(name ? `${r.changed}명을 '${name}' 수업으로 지정했습니다.` : `${r.changed}명의 수업 지정을 풀었습니다.`); renderRoster(); }
    }
    function editChecked() {
      const nos = [...t.querySelectorAll('.rowcheck:checked')].map((c) => c.dataset.no);
      if (!nos.length) { toast('고칠 학생을 먼저 체크하세요(행을 더블클릭하면 한 명만 바로 엽니다).'); return; }
      openRosterEdit(g, members, nos);
    }
    // 전출·빼기: 비활성화(기록 보존) 또는 삭제(기록도 지움, 먼저 백업)
    async function transferOut() {
      const nos = [...t.querySelectorAll('.rowcheck:checked')].map((c) => c.dataset.no);
      if (!nos.length) { toast('학생을 먼저 체크하세요.'); return; }
      const names = members.filter((m) => nos.includes(m.student_no)).map((m) => `${m.student_no} ${m.name}`);
      const choice = await new Promise((resolve) => openSheet((box) => {
        box.style.height = 'auto'; box.style.width = 'min(560px, 92vw)';
        const all = el('input', { type: 'checkbox', checked: g.kind === 'homeroom' });
        box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: `${nos.length}명 전출·빼기` })]),
          el('p', { text: names.slice(0, 8).join(', ') + (names.length > 8 ? ` 외 ${names.length - 8}명` : '') }),
          el('label', { class: 'inline' }, [all, '이 학년도의 모든 소속(담임반·과목·동아리)에서 함께 처리(전출)']),
          el('div', { class: 'two-col', style: 'margin-top:10px' }, [
            el('div', { class: 'choice-card' }, [el('b', { text: '비활성화' }), el('p', { class: 'hint', text: '명렬에 남기되 붉은 글씨로 표시합니다. 기록·최종안은 그대로 두고, 매칭·일괄 처리·내보내기에서만 빠집니다. 나중에 다시 활성화할 수 있습니다.' }),
              el('button', { type: 'button', class: 'primary', text: '비활성화', onclick: () => { closeSheet(); resolve({ how: 'deactivate', all: all.checked }); } })]),
            el('div', { class: 'choice-card' }, [el('b', { class: 'danger-text', text: '삭제' }), el('p', { class: 'hint', text: '명렬에서 지우고 그 소속의 학생관찰기록·후보·최종안도 함께 지웁니다. 지우기 전에 자동으로 백업합니다.' }),
              el('button', { type: 'button', class: 'btn-danger', text: '삭제', onclick: () => { closeSheet(); resolve({ how: 'delete', all: all.checked }); } })]),
          ]),
          el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: () => { closeSheet(); resolve(null); } })]));
      }));
      if (!choice) return;
      if (choice.how === 'deactivate') {
        const r = await mutate('set_active', g.id, nos, false, choice.all);
        if (r) { ys.groups = r.groups; toast(`${nos.length}명을 비활성화했습니다.`); renderRoster(); }
        return;
      }
      const im = await call('member_impact', g.id, nos, choice.all);
      if (!im) return;
      const parts = [im.records && `학생관찰기록 ${im.records}건`, im.finals && `최종안 ${im.finals}건`, im.results && `AI 후보 ${im.results}건`, im.inbox && `Inbox 연결 ${im.inbox}건(연결만 풂)`].filter(Boolean).join(', ');
      if (!(await typedConfirm(`${nos.length}명을 ${choice.all ? '모든 소속' : `'${g.label}'`}에서 지웁니다.${parts ? `\n함께 지워지는 자료: ${parts}` : '\n함께 지워지는 기록은 없습니다.'}\n\n지우기 전에 자동으로 백업합니다(되돌리려면 그 백업으로 복원).`, '삭제'))) return;
      const r = await mutate('remove_members', g.id, nos, choice.all);
      if (r) { ys.groups = r.groups; toast(`${nos.length}명을 지웠습니다. 백업: ${r.backup}`); renderRoster(); }
    }
    async function changeActive(active, all) {
      const nos = [...t.querySelectorAll('.rowcheck:checked')].map((c) => c.dataset.no);
      if (!nos.length) { toast('학생을 먼저 체크하세요.'); return; }
      if (!active) {
        const msg = all
          ? `${nos.length}명을 이 학년도의 모든 소속(담임반·과목·동아리)에서 비활성화합니다(전출). 기록은 지우지 않습니다.`
          : `${nos.length}명을 '${g.label}'에서만 비활성화합니다. 기록은 지우지 않습니다.`;
        if (!(await confirmBox(msg + '\n\n비활성 학생은 매칭 후보, 일괄 보내기·종합, 내보내기에서 빠집니다.', '비활성화'))) return;
      }
      const r = await mutate('set_active', g.id, nos, active, all);
      if (r) { ys.groups = r.groups; toast(`${r.changed}건 ${active ? '활성화' : '비활성화'}했습니다.`); renderRoster(); }
    }
  }

  // 학년·반·번호로 만든 학번(roster_validate와 같은 규칙)
  function autoNo(r) {
    const gr = parseInt(r.grade, 10), c = parseInt(r.class_no, 10), n = parseInt(r.number, 10);
    return gr && c && n ? `${gr}${String(c).padStart(2, '0')}${String(n).padStart(2, '0')}` : '';
  }
  // 칸 고치기: 학년·반·번호가 바뀌면, 학번이 비었거나 그 칸들로 만든 학번이었을 때만 학번도 따라 바꾼다
  function setRosterCell(row, key, val) {
    const before = autoNo(row);
    row[key] = val;
    if (['grade', 'class_no', 'number'].includes(key) && (!row.student_no || row.student_no === before)) row.student_no = autoNo(row) || row.student_no;
  }
  // 표 일괄 입력: 체크한 줄(없으면 표에 보이는 줄 전체)의 학년·반·번호(·수업)에 같은 값, 또는 번호를 차례로
  function rosterBulkBar(isSub, targets, after) {
    const fields = [['grade', '학년'], ['class_no', '반'], ['number', '번호'], ...(isSub ? [['section', '수업']] : [])];
    const fsel = el('select', {}, fields.map(([k, t]) => el('option', { value: k, text: t })));
    const val = el('input', { type: 'text', class: 'bulk-val', placeholder: '넣을 값' });
    const who = el('span', { class: 'muted' });
    let box;
    const refresh = () => { const t = targets(); box.hidden = t.total < 2; who.textContent = t.checked ? `체크한 ${t.rows.length}명` : `전체 ${t.rows.length}명`; };
    const put = () => {
      const t = targets();
      if (!t.rows.length) { toast('넣을 학생이 없습니다.'); return; }
      const k = fsel.value, v = val.value.trim();
      if (k !== 'section' && !/^\d+$/.test(v)) { toast('숫자를 넣어 주세요.'); val.focus(); return; }
      t.rows.forEach((r) => setRosterCell(r, k, k === 'section' ? v : String(parseInt(v, 10))));
      toast(`${t.checked ? '체크한' : '전체'} ${t.rows.length}명의 ${fields.find((x) => x[0] === k)[1]}을(를) '${v || '(비움)'}'(으)로 넣었습니다.`);
      after();
    };
    const seq = () => {
      const t = targets();
      if (!t.rows.length) { toast('넣을 학생이 없습니다.'); return; }
      const v = fsel.value === 'number' && /^\d+$/.test(val.value.trim()) ? parseInt(val.value.trim(), 10) : 1;
      t.rows.forEach((r, i) => setRosterCell(r, 'number', String(v + i)));
      toast(`${t.checked ? '체크한' : '전체'} ${t.rows.length}명의 번호를 표 순서대로 ${v}부터 매겼습니다.`);
      after();
    };
    val.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); put(); } });
    box = el('div', { class: 'bulk-bar' }, [el('b', { text: '일괄 입력' }), who, fsel, '칸에', val,
      el('button', { type: 'button', class: 'small', text: '넣기', onclick: put }),
      el('span', { class: 'muted', text: '|' }),
      el('button', { type: 'button', class: 'small', title: '표 순서대로 번호를 매깁니다. [번호] 칸을 고르고 값을 넣으면 그 수부터, 아니면 1부터', text: '번호 차례로 매기기', onclick: seq })]);
    box.refresh = refresh;
    refresh();
    return box;
  }

  // 등록된 학생 고치기: 이름·학년·반·번호·(수업)·학번. 학번이 바뀌면 모든 담당의 자료를 새 학번으로 옮긴다(먼저 백업).
  function openRosterEdit(g, members, nos) {
    const isSub = g.kind === 'subject';
    const rows = members.filter((m) => nos.includes(m.student_no)).map((m) => ({ orig_no: m.student_no, orig_name: m.name, student_no: m.student_no, name: m.name,
      grade: m.grade == null ? '' : String(m.grade), class_no: m.class_no == null ? '' : String(m.class_no), number: m.number == null ? '' : String(m.number),
      section: m.section || '', issues: [], notes: [] }));
    if (!rows.length) return;
    let tableBox, summary, saveBtn, bulk, dirty = false;
    const plain = (r) => ({ orig_no: r.orig_no, student_no: r.student_no, name: r.name, grade: r.grade, class_no: r.class_no, number: r.number, section: r.section });
    const revalidate = debounce(async () => {
      const r = await rawCall('roster_edit_validate', g.id, rows.map(plain));
      if (!r || r.ok === false) return;
      r.rows.forEach((x, i) => { rows[i].issues = x.issues; rows[i].notes = x.notes; });
      rows.forEach(check);
      sum();
    }, 300);
    const check = (row) => {
      if (!row._tr) return;
      row._tr.classList.toggle('bad', !!row.issues.length);
      row._check.innerHTML = '';
      row.issues.forEach((x) => row._check.appendChild(el('div', { class: 'issue', text: '! ' + x })));
      row.notes.forEach((x) => row._check.appendChild(el('div', { class: 'note', text: x })));
      if (!row.issues.length && !row.notes.length) row._check.appendChild(el('span', { class: 'muted', text: '✔' }));
    };
    const sum = () => {
      const bad = rows.filter((r) => r.issues.length).length;
      const moves = rows.filter((r) => r.student_no !== r.orig_no).length;
      summary.textContent = `${rows.length}명${moves ? ` / 학번 바꿈 ${moves}명` : ''}${bad ? ` / 확인 필요 ${bad}` : ''}`;
      summary.className = bad ? 'danger-text' : '';
      saveBtn.disabled = bad > 0;
      if (bulk) bulk.refresh();
    };
    const draw = () => {
      tableBox.innerHTML = '';
      const t = el('table', { class: 'tbl roster-tbl' });
      const all = el('input', { type: 'checkbox', checked: rows.every((r) => r._sel), onchange: (e) => { rows.forEach((r) => { r._sel = e.target.checked; }); draw(); } });
      t.appendChild(el('tr', {}, [el('th', {}, [all]), ...['학년', '반', '번호', '이름', '학번', ...(isSub ? ['수업'] : []), '확인'].map((h) => el('th', { text: h }))]));
      rows.forEach((row) => {
        const tr = el('tr', {});
        const inp = (key, cls) => el('td', {}, [el('input', { type: 'text', class: cls || '', 'data-k': key, value: row[key] || '', oninput: (e) => {
          setRosterCell(row, key, e.target.value.trim());
          dirty = true;
          const no = tr.querySelector('[data-k="student_no"]');
          if (key !== 'student_no' && no && no.value !== row.student_no) no.value = row.student_no;
          revalidate();
        } })]);
        tr.append(el('td', {}, [el('input', { type: 'checkbox', checked: !!row._sel, onchange: (e) => { row._sel = e.target.checked; bulk.refresh(); } })]),
          inp('grade', 'narrow'), inp('class_no', 'narrow'), inp('number', 'narrow'), inp('name'), inp('student_no'), ...(isSub ? [inp('section', 'sec-in')] : []));
        row._check = el('td', {});
        tr.appendChild(row._check);
        row._tr = tr;
        check(row);
        t.appendChild(tr);
      });
      tableBox.appendChild(t);
      sum();
    };
    const save = async () => {
      const moves = rows.filter((r) => r.student_no !== r.orig_no);
      if (moves.length) {
        const list = moves.slice(0, 8).map((r) => `${r.orig_no} ${r.orig_name} → ${r.student_no}`).join('\n') + (moves.length > 8 ? `\n외 ${moves.length - 8}명` : '');
        if (!(await modal(stepsHtml(`학번을 바꿉니다(${moves.length}명)`, [['바뀌는 학번', escHtml(list).replace(/\n/g, '<br>')], ['함께 옮겨지는 것', '이 학년도의 모든 담당(담임반·과목·동아리)에서 기록·AI 결과·최종안·Inbox 연결을 새 학번으로 옮깁니다.'], ['백업', '바꾸기 전에 자동으로 백업합니다.']]), true, true, '학번 바꾸기'))) return;
      }
      const r = await mutate('roster_edit_apply', g.id, rows.map(plain));
      if (!r) return;
      closeSheet();
      ys.groups = r.groups;
      toast(`${r.count}명의 정보를 고쳤습니다.${r.moved ? ` 학번 ${r.moved}명 옮김 / 백업: ${r.backup}` : ''}`, 5000);
      renderRoster();
    };
    openSheet((box) => {
      box.style.height = 'auto';
      tableBox = el('div', { class: 'sheet-body' });
      summary = el('span', {});
      saveBtn = el('button', { type: 'button', class: 'primary', text: '저장', onclick: save });
      bulk = rosterBulkBar(isSub, () => { const c = rows.filter((r) => r._sel); return { rows: c.length ? c : rows, checked: !!c.length, total: rows.length }; }, () => { dirty = true; draw(); revalidate(); });
      box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: `학생 정보 고치기 / ${g.label}` })]),
        el('div', { class: 'hint', text: '칸을 눌러 바로 고칩니다. 이름·학년·반·번호는 이 학생이 속한 모든 담당에 함께 반영됩니다. 학번을 바꾸면 모든 담당의 기록·AI 결과·최종안·Inbox 연결을 새 학번으로 옮깁니다(바꾸기 전에 자동 백업).' }),
        bulk, tableBox,
        el('div', { class: 'sheet-foot' }, [summary, el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: async () => {
          if (dirty && !(await confirmBox('고친 내용을 버리고 닫습니다.', '닫기'))) return;
          closeSheet();
        } }), saveBtn]));
      draw();
      revalidate();
    });
  }

  // 명렬 입력: 클립보드·파일(여러 개)·한 줄 입력을 섞어 계속 쌓은 뒤 한 번에 명렬에 더한다.
  // 추가할 때마다 한 묶음으로 기억해 [마지막 추가 취소]로 그 묶음만 뺄 수 있다.
  function importFromClipboard(g, onDone) { openRosterInput(g, onDone, 'clip'); }
  function importFromXlsx(g, onDone) { openRosterInput(g, onDone, 'file'); }
  function openRosterInput(g, onDone, first) {
    const st = { rows: [], batches: [], seq: 0, onlyBad: false, pendingMap: null };
    const roles = [['grade', '학년'], ['class_no', '반'], ['number', '번호'], ['name', '이름'], ['student_no', '학번']];
    let tableBox, summary, applyBtn, undoBtn, mapBox, logBox, bulkBox;

    openSheet((box) => {
      box.style.height = '';
      tableBox = el('div', { class: 'sheet-body' });
      mapBox = el('div', {});
      logBox = el('div', { class: 'muted roster-log' });
      summary = el('span', {});
      applyBtn = el('button', { type: 'button', class: 'primary', text: '명렬에 추가', onclick: apply });
      undoBtn = el('button', { type: 'button', text: '↶ 마지막 추가 취소', disabled: true, onclick: undoLast });
      const onlyBad = el('label', { class: 'inline', style: 'margin:0' }, [el('input', { type: 'checkbox', onchange: (e) => { st.onlyBad = e.target.checked; renderRows(); } }), '확인 필요만 보기']);
      box.append(
        el('div', { class: 'sheet-head' }, [el('h2', { text: `명렬 입력 / ${g.label}` })]),
        el('div', { class: 'hint', text: '엑셀에서 학년·반·번호·이름(또는 학번·이름) 칸을 드래그해 복사한 뒤 [클립보드에서 추가]를 누르세요(이 창에서 Ctrl+V도 됩니다). 다른 범위를 복사해 또 누르면 아래에 이어 붙습니다. 파일 여러 개, 다른 담당의 명렬도 섞어 계속 이어서 넣을 수 있습니다.' }),
        directBox(),
        el('div', { class: 'toolbar' }, [
          el('button', { type: 'button', class: 'primary', text: '📋 클립보드에서 추가', onclick: addClip }),
          dropZone(el('button', { type: 'button', text: '📂 파일 추가(여러 개)', onclick: addFiles }), 'xlsx·csv', { multiple: true }),
          el('button', { type: 'button', text: '👥 다른 담당 명렬 가져오기', onclick: addCopy }),
          el('button', { type: 'button', text: '+ 한 줄 추가', onclick: () => addLine() }),
          undoBtn, el('span', { class: 'spacer' }), logBox]),
        mapBox,
        bulkBox = rosterBulkBar(g.kind === 'subject', bulkTargets, () => { log(); renderRows(); revalidate(); }),
        tableBox,
        el('div', { class: 'sheet-foot' }, [summary, onlyBad, el('span', { class: 'spacer' }), el('button', { type: 'button', text: '닫기', onclick: closeAsk }), applyBtn]),
      );
      // 창 안에서 Ctrl+V: 입력칸 밖이면 클립보드 내용을 추가
      box.addEventListener('paste', (e) => {
        if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
        const text = e.clipboardData && e.clipboardData.getData('text');
        if (text && text.trim()) { e.preventDefault(); addText(text, '붙여넣기'); }
      });
      box.tabIndex = -1;
      setTimeout(() => box.focus(), 50);
    });
    renderRows();
    if (first === 'direct') setTimeout(() => { const ta = $('rosterDirect'); if (ta) ta.focus(); }, 80);
    if (first === 'clip') addClip();
    else if (first === 'file') addFiles();
    else if (first === 'line') addLine();
    else if (first === 'copy') addCopy();

    // 직접 입력: 한 줄에 한 명을 적으면 바로 읽어 아래 표에 보여 주고, 표에서 칸을 고친 뒤 [아래 목록에 추가]
    function directBox() {
      const D = { rows: [], edited: false, seq: 0 };
      const ta = el('textarea', { id: 'rosterDirect', class: 'roster-direct', rows: 4, placeholder: '직접 입력 — 한 줄에 한 명\n20301 김철수\n2 3 2 이영희\n2학년 3반 3번 박민수' });
      const note = el('div', { class: 'muted small-note' });
      const prev = el('div', { class: 'direct-prev' });
      const addBtn = el('button', { type: 'button', class: 'primary', text: '아래 목록에 추가', disabled: true });
      const reread = el('button', { type: 'button', class: 'small', text: '글로 다시 읽기', hidden: true, onclick: () => { D.edited = false; read(); } });
      const draw = () => {
        prev.innerHTML = '';
        reread.hidden = !D.edited;
        addBtn.disabled = !D.rows.length;
        if (!D.rows.length) { note.textContent = ta.value.trim() ? '읽은 학생이 없습니다. 한 줄에 학번과 이름(또는 학년 반 번호 이름)을 적어 주세요.' : ''; return; }
        const bad = D.rows.filter((r) => r.issues && r.issues.length).length;
        note.textContent = `읽은 학생 ${D.rows.length}명${bad ? ` / 확인 필요 ${bad}명(빨간 줄)` : ''} / 칸을 눌러 직접 고칠 수 있습니다.${D.edited ? ' 직접 고친 칸이 있어 위 글을 고쳐도 다시 읽지 않습니다([글로 다시 읽기]를 누르면 고친 칸은 사라집니다).' : ''}`;
        const t = el('table', { class: 'tbl direct-tbl roster-tbl' });
        t.appendChild(el('tr', {}, ['줄', '학년', '반', '번호', '이름', '학번', '확인'].map((h) => el('th', { text: h }))));
        D.rows.forEach((r) => {
          const cell = (k, w) => el('td', {}, [el('input', { type: 'text', value: r[k] || '', style: `width:${w}`, oninput: (e) => { r[k] = e.target.value.trim(); D.edited = true; revalidateDirect(); } })]);
          t.appendChild(el('tr', { class: r.issues && r.issues.length ? 'row-bad' : '' }, [el('td', { class: 'muted', text: r.line || '' }), cell('grade', '3em'), cell('class_no', '3em'), cell('number', '3em'), cell('name', '8em'), cell('student_no', '6em'),
            el('td', { class: r.issues && r.issues.length ? 'danger-text' : 'muted', text: (r.issues || []).concat(r.notes || []).join(', ') || '✔' })]));
        });
        prev.appendChild(t);
      };
      const read = debounce(async () => {
        if (D.edited) { draw(); return; }
        const seq = ++D.seq;
        const text = ta.value;
        if (!text.trim()) { D.rows = []; draw(); return; }
        const r = await rawCall('roster_direct', g.id, text);
        if (seq !== D.seq || !r || r.ok === false) return;
        D.rows = r.rows;
        draw();
      }, 300);
      const revalidateDirect = debounce(async () => {
        const seq = ++D.seq;
        const r = await rawCall('roster_validate', g.id, D.rows.map((x) => ({ ...plainRow(x), line: x.line })), true);
        if (seq !== D.seq || !r || r.ok === false) return;
        r.rows.forEach((x, i) => { x.line = D.rows[i] && D.rows[i].line; });
        const focus = document.activeElement, pos = focus && focus.closest ? [...prev.querySelectorAll('input')].indexOf(focus) : -1;
        D.rows = r.rows;
        draw();
        if (pos >= 0) { const ins = prev.querySelectorAll('input'); if (ins[pos]) { ins[pos].focus(); const v = ins[pos].value; ins[pos].setSelectionRange(v.length, v.length); } }
      }, 400);
      const add = () => {
        if (!D.rows.length) return;
        pushBatch(D.rows.map((x) => ({ ...x, section: '' })), '직접 입력');
        D.rows = []; D.edited = false; ta.value = ''; draw();
        ta.focus();
      };
      addBtn.addEventListener('click', add);
      ta.addEventListener('input', read);
      ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); add(); } });
      return el('div', { class: 'direct-box' }, [el('div', { class: 'col-label', text: '✍️ 직접 입력 (한 줄에 한 명 / 학번 이름 / 학년 반 번호 이름)' }), ta, note, prev,
        el('div', { class: 'toolbar' }, [reread, el('span', { class: 'spacer' }), el('span', { class: 'muted', text: 'Ctrl+Enter' }), addBtn])]);
    }
    function plainRow(r) { return { student_no: r.student_no, name: r.name, grade: r.grade, class_no: r.class_no, number: r.number, level: '', section: r.section || '', rename_ok: !!r.rename_ok }; }
    // 선택과목: 묶음(파일·붙여넣기)마다 수업 이름. 파일은 파일 이름이 기본, 비우면 학년-반으로 묶는다.
    const isSub = g.kind === 'subject';
    function log() {
      logBox.innerHTML = '';
      if (st.batches.length) {
        logBox.append(`추가 ${st.batches.length}번: `);
        st.batches.forEach((b, i) => {
          const rows = st.rows.filter((r) => r._batch === b.id);
          const secs = [...new Set(rows.map((r) => r.section || ''))];
          logBox.append(i ? ' / ' : '', `${b.label} ${b.count}명`);
          if (isSub) {
            logBox.append(' ', el('input', { type: 'text', class: 'sec-in', placeholder: secs.length > 1 ? '(여러 수업)' : '수업 이름', title: '이 묶음 학생의 수업 이름(예: 물리학 A반). 비우면 새 학생은 수업 미지정, 이미 명렬에 있는 학생은 기존 수업을 그대로 둡니다. 수업을 지우려면 명렬 화면의 [수업 지정] > [수업 지정 해제]를 쓰세요.',
              value: secs.length === 1 ? secs[0] : '', onchange: (e) => { rows.forEach((r) => { r.section = e.target.value.trim(); }); renderRows(); } }));
          }
        });
      }
      undoBtn.disabled = !st.batches.length;
      undoBtn.textContent = st.batches.length ? `↶ 마지막 추가 취소(${st.batches[st.batches.length - 1].label})` : '↶ 마지막 추가 취소';
    }
    async function addClip() {
      const c = await api.read_clipboard();
      const text = c && c.ok ? (c.text || '') : '';
      if (!text.trim()) { toast('클립보드가 비어 있습니다. 엑셀에서 칸을 복사한 뒤 다시 누르세요.', 4000); return; }
      addText(text, '클립보드');
    }
    async function addText(text, label) {
      const r = await call('roster_from_text', text);
      if (r) await addParsed([{ ...r, file: label }], label, true);
    }
    async function addFiles() {
      const r = await call('roster_from_xlsx', null, null, dropArg());
      if (!r) return;
      const files = [...r.files];
      const errors = [...(r.errors || [])];
      for (const a of r.ask || []) { // 시트가 여러 개인 파일: 시트를 골라 다시 읽기
        const sheets = await pickSheets(a, true);
        if (!sheets) continue;
        const x = await call('roster_from_xlsx', a.token, sheets);
        if (x) { files.push(...x.files); errors.push(...(x.errors || [])); }
      }
      if (errors.length) alertBox('읽지 못한 파일이 있습니다.\n' + errors.join('\n'));
      if (!files.length) return;
      await addParsed(files, files.length === 1 ? files[0].file : `파일 ${files.length}개`, false);
    }
    // 다른 담당의 명렬(활성 학생만, 전출 등 비활성 학생은 빼고)을 한 묶음으로
    async function addCopy() {
      const others = (ys.groups || []).filter((x) => x.id !== g.id && x.total);
      if (!others.length) { toast('명렬이 있는 다른 담당이 없습니다.'); return; }
      const sel = el('select', {}, others.map((x) => el('option', { value: x.id, text: `${x.label} (${x.active}명)` })));
      const gid = await new Promise((resolve) => {
        const done = (v) => { mapBox.innerHTML = ''; resolve(v); };
        mapBox.innerHTML = '';
        mapBox.appendChild(el('div', { class: 'map-ask' }, [
          el('b', { text: '어느 담당의 명렬을 가져올까요? 비활성(전출) 학생은 빼고 가져옵니다.' }),
          el('div', { class: 'toolbar' }, [sel, el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: () => done(null) }),
            el('button', { type: 'button', class: 'primary', text: '가져오기', onclick: () => done(+sel.value) })]),
        ]));
      });
      if (!gid) return;
      const r = await call('roster_copy_source', gid);
      if (!r) return;
      if (!r.rows.length) { toast('가져올 활성 학생이 없습니다.'); return; }
      pushBatch(r.rows.map((x) => ({ ...x, issues: [], notes: [] })), `${r.label} 명렬`);
    }
    function pushBatch(rows, label) {
      const id = ++st.seq;
      rows.forEach((row) => { row._batch = id; st.rows.push(row); });
      st.batches.push({ id, label, count: rows.length });
      log();
      renderRows();
      revalidate();
      toast(`${label}에서 ${rows.length}명을 추가했습니다.`);
    }
    const has = (v) => v !== null && v !== undefined && v !== '';
    function usable(cols) { return has(cols.name) && (has(cols.student_no) || (has(cols.class_no) && has(cols.number) && (has(cols.grade) || has(cols.grade_value)))); }
    // 여러 원본을 한 묶음으로 추가. 붙여넣기는 형태를 먼저 묻고, 파일은 머리글로 알아보면 바로 넣는다.
    async function addParsed(list, label, isPaste) {
      const all = [];
      for (const src of list) {
        const cols = { ...src.columns, level: null };
        const pick = (!isPaste && src.header && usable(cols)) ? { columns: cols, header: true } : await askFormat(src);
        if (!pick) continue;
        const r = await call('roster_build', g.id, src.raw, pick.header, pick.columns, true);
        if (r) all.push(...r.rows.map((x) => ({ ...x, section: isSub && !isPaste && src.file ? src.file.replace(/\.[^.]+$/, '') : '' })));
        if (r && isSub && !isPaste && src.file) toast(`파일 이름 '${src.file.replace(/\.[^.]+$/, '')}'을 수업 이름으로 넣었습니다. 위쪽 추가 기록에서 맞는지 확인하고 고치세요.`, 6000);
      }
      if (all.length) pushBatch(all, label);
    }
    // 명렬 형태 묻기: 학년·반·번호·이름(3열이면 반·번호·이름) / 학번·이름
    function askFormat(src) {
      return new Promise((resolve) => {
        const done = (v) => { mapBox.innerHTML = ''; resolve(v); };
        const width = src.raw[0].length;
        const digit = (v) => /^\d+$/.test((v || '').trim());
        const header = src.header || !src.raw[0].some(digit); // 첫 줄에 숫자 칸이 없으면 머리글
        const body = src.raw.slice(header ? 1 : 0);
        const title = `${src.file || '붙여넣은 내용'}(${body.length}줄)`;
        const ask = (content) => { mapBox.innerHTML = ''; mapBox.appendChild(el('div', { class: 'map-ask' }, content)); };
        const skip = () => el('button', { type: 'button', text: '이 원본 빼기', onclick: () => done(null) });
        const gradeBox = () => {
          if (g.kind === 'homeroom') return { el: el('div', { class: 'muted', text: `학년 열이 없으면 담임반 학년(${g.grade}학년)으로 넣습니다.` }), value: () => g.grade };
          const inp = el('input', { type: 'number', class: 'num', min: 1, max: 6, placeholder: '학년' });
          return { el: el('label', { class: 'inline' }, ['학년 열이 없습니다. 학년: ', inp]), value: () => inp.value };
        };
        const preview = (cols, gb) => {
          const t = el('table', { class: 'tbl mini roster-tbl' });
          t.appendChild(el('tr', {}, ['학년', '반', '번호', '이름'].map((h) => el('th', { text: h }))));
          body.slice(0, 3).forEach((r) => t.appendChild(el('tr', {}, [
            el('td', { text: has(cols.grade) ? r[cols.grade] || '' : '(입력한 학년)' }), el('td', { text: r[cols.class_no] || '' }),
            el('td', { text: r[cols.number] || '' }), el('td', { text: r[cols.name] || '' })])));
          return t;
        };
        const pickColumns = (list, c0, gb) => {
          const c = { ...c0 };
          const row = el('div', { class: 'map-row' });
          list.forEach(([key, label]) => {
            const sel = el('select', { onchange: (e) => { c[key] = e.target.value === '' ? null : +e.target.value; } },
              [el('option', { value: '', text: '(없음)' }), ...Array.from({ length: width }, (_, i) => el('option', { value: i, text: `${colName(i)}열: ${((body[0] || [])[i] || '').slice(0, 8)}`, selected: c[key] === i }))]);
            row.appendChild(el('label', {}, [label, sel]));
          });
          ask([el('b', { text: `${title}: 각 칸이 몇 번째 열인지 골라 주세요.` }), row, gb ? gb.el : null,
            el('div', { class: 'toolbar' }, [el('span', { class: 'spacer' }), skip(),
              el('button', { type: 'button', class: 'primary', text: '이대로 추가', onclick: () => {
                if (gb && !has(c.grade) && !has(c.student_no)) { if (!gb.value()) { toast('학년 열을 고르거나 학년을 넣어 주세요.'); return; } c.grade_value = gb.value(); }
                if (!usable(c)) { toast('이름 열과, 학번 열(또는 반·번호 열)을 골라 주세요.'); return; }
                done({ columns: c, header });
              } })])]);
        };
        const byNo = () => {
          const c = { student_no: src.columns.student_no, name: src.columns.name };
          if (has(c.student_no) && has(c.name)) done({ columns: c, header });
          else pickColumns([['student_no', '학번'], ['name', '이름']], c, null);
        };
        const byClass = () => {
          let c, gb = null;
          if (width >= 4) c = { grade: 0, class_no: 1, number: 2, name: 3 };
          else if (width === 3) { c = { class_no: 0, number: 1, name: 2 }; gb = gradeBox(); }
          else { pickColumns(roles.slice(0, 4), {}, gradeBox()); return; }
          ask([el('b', { text: `${title}: 이 순서가 맞나요?` }), preview(c, gb), gb ? gb.el : null,
            el('div', { class: 'toolbar' }, [el('span', { class: 'spacer' }), skip(),
              el('button', { type: 'button', text: '아니요, 열 직접 고르기', onclick: () => pickColumns(roles.slice(0, 4), c, gb || gradeBox()) }),
              el('button', { type: 'button', class: 'primary', text: '맞음', onclick: () => {
                if (gb) { if (!gb.value()) { toast('학년을 넣어 주세요.'); return; } c.grade_value = gb.value(); }
                done({ columns: c, header });
              } })])]);
        };
        ask([el('b', { text: `${title}: 복사한 명렬은 어떤 형태인가요?` }),
          el('div', { class: 'toolbar' }, [
            el('button', { type: 'button', class: 'primary', text: '학년 / 반 / 번호 / 이름', onclick: byClass }),
            el('button', { type: 'button', class: 'primary', text: '학번(5자리) / 이름', onclick: byNo }),
            el('span', { class: 'spacer' }), skip()]),
          el('div', { class: 'hint', text: '학년 칸이 없는 명렬(반·번호·이름)도 [학년 / 반 / 번호 / 이름]을 고르세요.' })]);
      });
    }
    function addLine() {
      const id = ++st.seq;
      st.rows.push({ _batch: id, student_no: '', name: '', grade: '', class_no: '', number: '', issues: ['학번 없음', '이름 없음'], notes: [] });
      st.batches.push({ id, label: '한 줄', count: 1 });
      log();
      renderRows();
      const inp = tableBox.querySelector('tr:last-child input[data-k="grade"]');
      if (inp) inp.focus();
    }
    function undoLast() {
      const b = st.batches.pop();
      if (!b) return;
      st.rows = st.rows.filter((r) => r._batch !== b.id);
      log();
      renderRows();
      revalidate();
      toast(`${b.label}에서 추가한 ${b.count}명을 뺐습니다.`);
    }
    const revalidate = debounce(async () => {
      if (!st.rows.length) { updateSummary(); return; }
      const r = await call('roster_validate', g.id, st.rows.map(plainRow), true);
      if (!r) return;
      r.rows.forEach((nr, i) => {
        const row = st.rows[i];
        if (!row) return;
        row.issues = nr.issues; row.notes = nr.notes; row.rename = !!nr.rename;
        ['grade', 'class_no', 'number', 'student_no'].forEach((k) => { if (!row[k] && nr[k]) { row[k] = nr[k]; const inp = row._tr && row._tr.querySelector(`[data-k="${k}"]`); if (inp) inp.value = nr[k]; } });
      });
      st.rows.forEach((row) => updateCheck(row));
      updateSummary();
    }, 350);
    function updateCheck(row) {
      if (!row._tr) return;
      row._tr.classList.toggle('bad', !!(row.issues && row.issues.length));
      const td = row._check;
      td.innerHTML = '';
      (row.issues || []).forEach((x) => td.appendChild(el('div', { class: 'issue', text: '! ' + x })));
      if (row.rename) td.appendChild(el('label', { class: 'inline', style: 'margin:2px 0 0;font-size:12.5px' }, [el('input', { type: 'checkbox', checked: !!row.rename_ok, onchange: (e) => { row.rename_ok = e.target.checked; revalidate(); } }), '이름 바꾸기 확인']));
      (row.notes || []).forEach((x) => td.appendChild(el('div', { class: 'note', text: x })));
      if (!(row.issues || []).length && !(row.notes || []).length) td.appendChild(el('span', { class: 'st st-closed', text: '✔ 정상' }));
    }
    function updateSummary() {
      const bad = st.rows.filter((r) => r.issues && r.issues.length).length;
      summary.innerHTML = '';
      summary.append(el('b', { text: `추가할 학생 ${st.rows.length}명` }), ' / ', el('b', { text: `정상 ${st.rows.length - bad}` }), ' / ', el('b', { class: bad ? 'danger-text' : '', text: `확인 필요 ${bad}` }));
      applyBtn.disabled = bad > 0 || !st.rows.length;
      applyBtn.textContent = `명렬에 추가 (${st.rows.length}명)`;
      if (bulkBox) bulkBox.refresh();
    }
    function renderRows() {
      tableBox.innerHTML = '';
      if (!st.rows.length) {
        tableBox.appendChild(el('div', { class: 'empty-state' }, [el('p', { text: '아직 추가한 학생이 없습니다.\n위 버튼으로 클립보드·파일·한 줄 입력을 섞어서 넣을 수 있습니다.' })]));
        updateSummary();
        return;
      }
      const t = el('table', { class: 'tbl roster-tbl' });
      const vis = visibleRows();
      const all = el('input', { type: 'checkbox', checked: vis.length > 0 && vis.every((r) => r._sel), title: '보이는 줄 모두 체크', onchange: (e) => { vis.forEach((r) => { r._sel = e.target.checked; }); renderRows(); } });
      t.appendChild(el('tr', {}, [el('th', {}, [all]), ...['#', '학년', '반', '번호', '이름', '학번', ...(isSub ? ['수업'] : []), '확인', ''].map((h) => el('th', { text: h }))]));
      st.rows.forEach((row, idx) => {
        if (st.onlyBad && !(row.issues && row.issues.length)) return;
        const tr = el('tr', {});
        const inp = (key, cls) => el('td', {}, [el('input', { type: 'text', class: cls || '', 'data-k': key, value: row[key] || '', oninput: (e) => {
          setRosterCell(row, key, e.target.value.trim());
          const no = tr.querySelector('[data-k="student_no"]');
          if (key !== 'student_no' && no && no.value !== (row.student_no || '')) no.value = row.student_no || '';
          revalidate();
        } })]);
        tr.append(el('td', {}, [el('input', { type: 'checkbox', checked: !!row._sel, onchange: (e) => { row._sel = e.target.checked; bulkBox.refresh(); } })]), el('td', { class: 'muted', text: String(idx + 1) }), inp('grade', 'narrow'), inp('class_no', 'narrow'), inp('number', 'narrow'), inp('name'), inp('student_no'));
        if (isSub) tr.appendChild(el('td', {}, [el('input', { type: 'text', class: 'sec-in', value: row.section || '', placeholder: '(미지정)', title: '비우면 새 학생은 수업 미지정, 이미 있는 학생은 기존 수업 유지', onchange: (e) => { row.section = e.target.value.trim(); log(); } })]));
        row._check = el('td', {});
        tr.appendChild(row._check);
        tr.appendChild(el('td', {}, [el('button', { type: 'button', class: 'link', title: '행 빼기', text: '✕', onclick: () => { st.rows.splice(idx, 1); renderRows(); revalidate(); } })]));
        row._tr = tr;
        updateCheck(row);
        t.appendChild(tr);
      });
      tableBox.appendChild(t);
      updateSummary();
    }
    function visibleRows() { return st.rows.filter((r) => !st.onlyBad || (r.issues && r.issues.length)); }
    function bulkTargets() { const v = visibleRows(); const c = v.filter((r) => r._sel); return { rows: c.length ? c : v, checked: !!c.length, total: st.rows.length }; }
    async function closeAsk() {
      if (st.rows.length && !(await confirmBox(`명렬에 아직 넣지 않은 ${st.rows.length}명이 있습니다. 닫으면 버립니다.`, '닫기'))) return;
      closeSheet();
    }
    async function apply() {
      const r = await mutate('roster_apply', g.id, st.rows.map(plainRow), 'add');
      if (!r) return;
      closeSheet();
      ys.groups = r.groups;
      toast(`${r.count}명을 명렬에 넣었습니다.`);
      if (onDone) onDone();
      else renderRoster();
    }
  }

  function openGroupForm(onDone) {
    const hasHomeroom = (ys.groups || []).some((g) => g.kind === 'homeroom');
    const kinds = [];
    if (ys.role === 'homeroom' && !hasHomeroom) kinds.push('homeroom');
    kinds.push('subject', 'club');
    let kind = kinds.includes('subject') ? 'subject' : kinds[0];
    openSheet((box) => {
      box.style.height = 'auto';
      box.style.width = 'min(560px, 92vw)';
      const form = el('div', {});
      const seg = el('div', { class: 'segmented' });
      const render = () => {
        seg.querySelectorAll('.seg').forEach((b) => b.classList.toggle('active', b.dataset.kind === kind));
        form.innerHTML = '';
        form.appendChild(groupFields(kind));
      };
      kinds.forEach((k) => seg.appendChild(el('button', { type: 'button', class: 'seg', 'data-kind': k, text: KIND_LABEL[k], onclick: () => { kind = k; render(); } })));
      box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: '담당 추가' })]), seg, form,
        el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: closeSheet }),
          el('button', { type: 'button', class: 'primary', text: '추가', onclick: async () => {
            const data = readGroupFields(form, kind);
            const r = await mutate('add_group', data);
            if (r) { ys.groups = r.groups; rosterSel = r.id; closeSheet(); toast('추가했습니다. 이어서 명렬을 등록하세요.'); (onDone || renderRoster)(); }
          } })]));
      render();
    });
  }
  function groupFields(kind) {
    const f = el('div', { class: 'map-row', style: 'margin-top:12px' });
    if (kind === 'homeroom') {
      f.append(el('label', {}, ['학년', el('input', { type: 'number', class: 'num', 'data-f': 'grade', min: 1, max: 6 })]),
        el('label', {}, ['반', el('input', { type: 'number', class: 'num', 'data-f': 'class_no', min: 1, max: 30 })]));
    } else if (kind === 'subject') {
      f.append(el('label', {}, ['과목 이름', el('input', { type: 'text', 'data-f': 'name', placeholder: '예: 공통수학1', style: 'width:200px' })]),
        el('label', {}, ['학기', el('select', { 'data-f': 'semester' }, [el('option', { value: 1, text: '1학기' }), el('option', { value: 2, text: '2학기' })])]),
        el('label', {}, ['성취수준', el('select', { 'data-f': 'level_scale' }, [el('option', { value: 5, text: '5단계(A~E)' }), el('option', { value: 3, text: '3단계(A~C)' })])]));
    } else {
      f.append(el('label', {}, ['동아리 이름', el('input', { type: 'text', 'data-f': 'name', placeholder: '예: 과학탐구반', style: 'width:220px' })]));
    }
    return f;
  }
  function readGroupFields(form, kind) {
    const data = { kind };
    form.querySelectorAll('[data-f]').forEach((i) => { data[i.dataset.f] = i.value; });
    return data;
  }

  // ---------- 설정 꾸러미(v0.33): 골라 담아 파일로 / 받은 파일에서 골라 넣기 ----------
  const SHARE_SEC = [['prompts', '프롬프트'], ['examples', '예시 목록'], ['tags', '태그 프롬프트'], ['vocab', '세특 어휘'], ['banned', '기재 유의어'], ['trait_dict', '행특 설계 사전']];
  async function shareExportSheet() {
    const r = await call('share_catalog');
    if (!r) return;
    const c = r.catalog;
    const boxes = {};
    openSheet((box) => {
      const body = el('div', { class: 'sheet-body share-body' });
      let any = false;
      SHARE_SEC.forEach(([sec, label]) => {
        const v = c[sec];
        if (Array.isArray(v)) {
          if (!v.length) return;
          any = true;
          boxes[sec] = v.map((x) => ({ key: x.key, cb: el('input', { type: 'checkbox', checked: !x.warn.length }) }));
          const all = el('input', { type: 'checkbox', checked: v.every((x) => !x.warn.length), onchange: (e) => boxes[sec].forEach((b) => { b.cb.checked = e.target.checked; }) });
          body.appendChild(el('details', { class: 'share-sec', open: true }, [el('summary', {}, [el('b', { text: `${label} (${v.length})` }),
            sec === 'tags' ? el('span', { class: 'muted', text: ` ${r.year}학년도 태그별 기록에서 확정한 설정` }) : null]),
            el('label', { class: 'share-row share-all' }, [all, el('span', { class: 'muted', text: '모두 고르기 / 모두 빼기' })]),
            ...v.map((x, i) => el('label', { class: 'share-row' + (x.warn.length ? ' warn' : '') }, [boxes[sec][i].cb, el('span', { text: x.name }), x.builtin ? el('span', { class: 'tag', text: '고친 기본' }) : null,
              x.warn.length ? el('span', { class: 'danger-text share-warn', text: `⚠ 학생 정보처럼 보이는 말: ${x.warn.join(', ')} — 확인 후 담으세요` }) : null]))]));
        } else if (v && v.available) {
          any = true;
          boxes[sec] = el('input', { type: 'checkbox', checked: true });
          body.appendChild(el('label', { class: 'share-row share-one' }, [boxes[sec], el('b', { text: label }), el('span', { class: 'muted', text: ` 내가 고친 목록 통째로 (${v.count}개)` })]));
        }
      });
      if (!any) body.appendChild(el('p', { class: 'muted', text: '담을 것이 없습니다. 직접 만들거나 고친 프롬프트·예시·어휘·유의어·사전, 확정한 태그 프롬프트가 있어야 합니다(고치지 않은 기본값은 받는 쪽에도 있습니다).' }));
      body.appendChild(el('p', { class: 'hint', text: 'API 키·스캔(CLOVA) 설정·모델, 명렬·학번·이름·기록·최종안, 일정·분량 목표는 담지 않습니다. ⚠ 표시는 지금 명렬의 학생 이름이나 학번처럼 보이는 말이 글 속에 있다는 뜻이라 처음엔 빼 두었습니다.' }));
      const nick = el('input', { type: 'text', maxlength: 20, placeholder: '예: 김쌤, 3학년부', value: localStorage.getItem('sgb_share_nick') || '' });
      const fname = el('span', { class: 'muted' });
      const showName = () => { const n = nick.value.replace(/[\\/:*?"<>|]/g, '').trim(); const day = new Date().toLocaleDateString('sv').replace(/-/g, '').slice(2); fname.textContent = `→ 파일 이름: ${n ? `${n}의 꾸러미` : '착즙기 꾸러미'}_${day}.sgbset`; };
      nick.addEventListener('input', showName);
      showName();
      body.prepend(el('label', { class: 'share-nick' }, [el('b', { text: '누구의 꾸러미' }), nick, fname]));
      const go = el('button', { type: 'button', class: 'primary', disabled: !any, text: '파일로 저장…', onclick: async () => {
        const sel = {};
        Object.entries(boxes).forEach(([sec, b]) => { sel[sec] = Array.isArray(b) ? b.filter((x) => x.cb.checked).map((x) => x.key) : b.checked; });
        try { localStorage.setItem('sgb_share_nick', nick.value.trim()); } catch (e) { /* 무시 */ }
        const out = await call('share_export', sel, nick.value.trim());
        if (out && out.path) { closeSheet(); alertBox(`설정 꾸러미를 저장했습니다.\n${out.path}\n\n이 파일을 받은 선생님은 설정 › 백업·자료 › [꾸러미 가져오기]로 넣습니다.`); }
      } });
      box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: '🎁 설정 꾸러미 만들기' }), el('span', { class: 'muted', text: '건넬 것만 고르세요' })]), body,
        el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: closeSheet }), go]));
    });
  }
  async function shareImportSheet() {
    const r = await call('share_open', null, dropArg());
    if (!r || !r.preview) return;
    const pv = r.preview;
    const pick = {};
    const POL = { new: '새 이름으로 추가', overwrite: '덮어쓰기', skip: '건너뛰기' };
    openSheet((box) => {
      const body = el('div', { class: 'sheet-body share-body' });
      SHARE_SEC.forEach(([sec, label]) => {
        const v = pv[sec];
        if (Array.isArray(v)) {
          if (!v.length) return;
          const tagsOff = sec === 'tags' && pv.tags_need_year;
          pick[sec] = {};
          const rows = v.map((x) => {
            const opts = sec === 'tags' ? (x.has_conf ? ['skip', 'overwrite'] : ['overwrite', 'skip']) : x.exists ? (x.builtin && sec === 'prompts' ? ['skip', 'overwrite', 'new'] : ['new', 'overwrite', 'skip']) : ['new', 'skip'];
            const s1 = el('select', { disabled: tagsOff }, opts.map((o) => el('option', { value: o, text: sec === 'tags' && o === 'overwrite' ? (x.has_conf ? '덮어쓰기' : x.exists ? '이 태그에 넣기' : '태그 새로 만들어 넣기') : POL[o] })));
            if (tagsOff) s1.value = 'skip';
            pick[sec][x.i] = s1;
            return el('div', { class: 'share-row' }, [el('span', { text: x.name }), x.builtin ? el('span', { class: 'tag', text: '기본 항목' }) : null,
              x.exists ? el('span', { class: 'muted', text: sec === 'tags' ? (x.has_conf ? ' / 이미 확정한 설정 있음' : ' / 같은 태그 있음') : ' / 같은 이름 있음' }) : null, el('span', { class: 'spacer' }), s1]);
          });
          body.appendChild(el('details', { class: 'share-sec', open: true }, [el('summary', {}, [el('b', { text: `${label} (${v.length})` }),
            tagsOff ? el('span', { class: 'muted', text: ' 지금 학년도가 없거나 보관 학년도라 넣을 수 없습니다' }) : null]), ...rows]));
        } else if (v) {
          const s1 = el('select', {}, [['merge', '내 목록에 합치기'], ['replace', '통째로 바꾸기'], ['skip', '건너뛰기']].map(([k, t]) => el('option', { value: k, text: t })));
          pick[sec] = s1;
          body.appendChild(el('div', { class: 'share-row share-one' }, [el('b', { text: label }), el('span', { class: 'muted', text: ` ${v.count}개` }), el('span', { class: 'spacer' }), s1]));
        }
      });
      body.appendChild(el('p', { class: 'hint', text: '가져오기 직전에 지금 설정 파일을 자료 폴더의 backups에 복사해 둡니다(문제가 생기면 그 파일로 되돌릴 수 있음).' }));
      const go = el('button', { type: 'button', class: 'primary', text: '가져오기', onclick: async () => {
        const choice = {};
        Object.entries(pick).forEach(([sec, v]) => { choice[sec] = v instanceof HTMLElement ? v.value : Object.fromEntries(Object.entries(v).map(([i, s1]) => [i, s1.value])); });
        go.disabled = true; // 두 번 눌러 두 번 들어가지 않게
        const out = await call('share_import', choice);
        go.disabled = false;
        if (!out) return;
        if (out.done.banned) await banLoad(); // 형광펜·경고가 새 유의어 목록을 쓰게
        closeSheet();
        const d = out.done;
        const said = SHARE_SEC.filter(([k]) => d[k]).map(([k, t]) => `${t} ${typeof d[k] === 'number' ? `${d[k]}개` : d[k] === 'merge' ? '합침' : '바꿈'}`);
        alertBox(said.length ? `가져왔습니다: ${said.join(' / ')}${out.backup ? `\n\n가져오기 전 설정은 backups/${out.backup}에 있습니다.` : ''}` : '바뀐 것이 없습니다.');
        if (panel === 'settings') renderSettings();
      } });
      box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: '🎁 설정 꾸러미 가져오기' }), el('span', { class: 'muted', text: `${pv.author ? `${pv.author}의 꾸러미 / ` : ''}${r.name}${pv.made_at ? ` / ${pv.made_at} 만듦` : ''}${pv.app_version ? ` / v${pv.app_version}` : ''}` })]), body,
        el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: closeSheet }), go]));
    });
  }

  // ---------- 설정 ----------
  function showSettingsTab(name) {
    document.querySelectorAll('#settingsTabs .tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.stab === name));
    document.querySelectorAll('.stab').forEach((s) => { s.hidden = s.dataset.stabContent !== name; });
    if (name === 'data') loadBackups();
    if (name === 'year') renderRoleCards($('roleCardsSettings'), ys.role, changeRole);
    if (name === 'sched') { renderTargets(); renderSchedTable(); }
    if (name === 'trait') renderTraitDictSettings();
    if (name === 'vocab') renderVocabSettings();
    if (name === 'banned') renderBannedSettings();
    if (name === 'font') { renderThemeSettings(); renderFontSettings(); }
    if (name === 'suggest') $('diagText').value = diagInfo();
  }
  function renderSettings() {
    $('cfgPath').textContent = info.config_path;
    $('dataDir').textContent = info.data_dir;
    $('delYearHint').textContent = `${ys.year}학년도`;
    $('delYearText').placeholder = `${ys.year}학년도`;
    $('newYear').value = Math.max(schoolYear(), (ys.year || 0) + 1);
    $('aboutName').textContent = info.name;
    $('aboutVer').textContent = 'v' + info.version;
    $('aboutMaker').textContent = info.maker;
    const active = document.querySelector('#settingsTabs .tab-btn.active');
    showSettingsTab(active ? active.dataset.stab : 'conn');
  }
  function fillConfigInputs() {
    document.querySelectorAll('[data-cfg]').forEach((inp) => {
      const v = cfg[inp.dataset.cfg];
      if (inp.type === 'checkbox') inp.checked = !!v;
      else inp.value = v === undefined || v === null ? '' : v;
    });
    if ($('ocrMask')) $('ocrMask').value = Math.round((cfg.ocr_mask ?? 0.12) * 100);
    renderModelSlots();
  }
  // 여러 칸을 연달아 바꿔도 모두 저장되도록 대기 중 변경을 합친다
  let cfgPending = {};
  let cfgTimer = null;
  // ---------- 본문 글자 크기(v0.31.2): 기록·결과·입력 칸 글만 --bs 배율로 ----------
  function applyBodyScale(v) {
    const n = Math.min(150, Math.max(80, Math.round((Number(v) || 100) / 5) * 5));
    document.documentElement.style.setProperty('--bs', String(n / 100));
    window.dispatchEvent(new Event('sgb-fs'));
    return n;
  }
  // ---------- 화면 모드(v1.1.8, 밝게/어둡게): <html data-theme>, 다음 켤 때 깜빡이지 않게 localStorage에도 ----------
  function applyTheme(t) {
    const v = t === 'dark' ? 'dark' : 'light';
    if (v === 'dark') document.documentElement.dataset.theme = 'dark'; else delete document.documentElement.dataset.theme;
    try { localStorage.setItem('sgb-theme', v); } catch (e) { /* 저장소를 못 쓰면 설정 파일만 */ }
    return v;
  }
  function renderThemeSettings() {
    const box = $('themeModes');
    if (!box) return;
    box.querySelectorAll('input[name="theme"]').forEach((i) => { i.checked = i.value === (cfg.theme || 'light'); });
    if (box.dataset.bound) return;
    box.dataset.bound = '1';
    box.addEventListener('change', (e) => {
      if (e.target.name !== 'theme') return;
      cfg.theme = applyTheme(e.target.value);
      saveCfg({ theme: cfg.theme });
    });
  }
  function renderFontSettings() {
    const r = $('fsRange');
    const show = (n) => { r.value = n; $('fsVal').textContent = `${n}%`; $('fsDown').disabled = n <= 80; $('fsUp').disabled = n >= 150; };
    const set = (v) => { const n = applyBodyScale(v); cfg.body_scale = n; show(n); saveCfg({ body_scale: n }); };
    show(cfg.body_scale || 100);
    if (r.dataset.bound) return;
    r.dataset.bound = '1';
    r.addEventListener('input', () => set(r.value));
    $('fsDown').addEventListener('click', () => set(Number(r.value) - 5));
    $('fsUp').addEventListener('click', () => set(Number(r.value) + 5));
    $('fsReset').addEventListener('click', () => set(100));
  }
  function saveCfg(patch) {
    Object.assign(cfgPending, patch || {});
    clearTimeout(cfgTimer);
    cfgTimer = setTimeout(flushCfg, 400);
  }
  async function flushCfg() {
    clearTimeout(cfgTimer);
    const p = cfgPending;
    cfgPending = {};
    if (!Object.keys(p).length) return true;
    saveInflight += 1;
    try {
      const r = await call('save_config', p);
      if (r) markSaved(); else markSaveFailed();
      return !!r;
    } finally { saveInflight -= 1; refreshSaveState(); }
  }
  function bindConfigInputs() {
    document.querySelectorAll('[data-cfg]').forEach((inp) => {
      const handler = () => {
        const key = inp.dataset.cfg;
        const v = inp.type === 'checkbox' ? inp.checked : inp.value.trim();
        cfg[key] = v;
        saveCfg({ [key]: v });
        if (key === 'openrouter_key') { $('keyResult').textContent = ''; refreshBalanceSoon(); }
      };
      inp.addEventListener(inp.type === 'checkbox' || inp.tagName === 'SELECT' ? 'change' : 'input', handler);
    });
    document.querySelectorAll('.pw-toggle').forEach((b) => b.addEventListener('click', () => {
      const t = $(b.dataset.target);
      t.type = t.type === 'password' ? 'text' : 'password';
      b.textContent = t.type === 'password' ? '표시' : '숨김';
    }));
    $('ocrMask').addEventListener('change', () => {
      const n = Math.min(40, Math.max(0, Math.round(+$('ocrMask').value || 0)));
      $('ocrMask').value = n; cfg.ocr_mask = n / 100; saveCfg({ ocr_mask: n / 100 }); SC.mask = null;
    });
    $('checkKeyBtn').addEventListener('click', () => checkKey($('orKey').value, $('keyResult')));
    $('resetKeysBtn').addEventListener('click', async () => {
      if (!(await typedConfirm('OpenRouter·CLOVA 키를 모두 지웁니다. 학생 자료와 다른 설정은 그대로 둡니다. 지운 키는 백업에도 없어 다시 입력해야 합니다.', '키 초기화'))) return;
      cfgPending = {};
      clearTimeout(cfgTimer);
      if (await mutate('reset_keys')) {
        ['openrouter_key', 'clova_url', 'clova_secret'].forEach((k) => { cfg[k] = ''; });
        fillConfigInputs();
        $('balance').textContent = '-';
        toast('키를 지웠습니다.');
      }
    });
  }
  const refreshBalanceSoon = debounce(refreshBalance, 1200);
  async function checkKey(key, out) {
    out.className = 'check-result';
    out.textContent = '확인 중…';
    const r = await api.check_key(key.trim());
    if (r && r.ok) {
      out.classList.add('ok');
      out.textContent = `✔ 연결됨 / 잔액 ${r.balance === null || r.balance === undefined ? '확인 불가' : fmtCredit(r.balance) + ' 크레딧'}`;
      $('balance').textContent = r.balance === null || r.balance === undefined ? '확인 불가' : fmtCredit(r.balance);
      return true;
    }
    out.classList.add('err');
    out.textContent = '✕ ' + ((r && r.error) || '확인하지 못했습니다.');
    return false;
  }
  function renderModelSlots() {
    const box = $('modelSlots');
    box.innerHTML = '';
    cfg.models.forEach((m, i) => {
      const price = el('div', { class: 'price' }, [el('div', { class: 'price-main', text: m ? '확인 중…' : '비어 있음' }), el('div', { class: 'price-sub' })]);
      const input = el('input', { type: 'text', value: m, placeholder: i === 0 ? 'OpenRouter 모델 ID (예: google/gemini-3.6-flash)' : '모델 ID', class: 'grow' });
      const setModel = (v) => {
        cfg.models[i] = v.trim();
        saveCfg({ models: cfg.models.slice() });
        lookupPrice(cfg.models[i], price);
      };
      const lookupDebounced = debounce(setModel, 700);
      input.addEventListener('input', () => lookupDebounced(input.value));
      const radio = el('input', { type: 'radio', name: 'defaultModel', checked: cfg.default_model === i, onchange: () => { cfg.default_model = i; saveCfg({ default_model: i }); } });
      box.appendChild(el('div', { class: 'model-row' }, [
        el('div', { class: 'model-no', text: String(i + 1) }),
        el('div', { class: 'model-left' }, [
          el('label', { class: 'default-pick' }, [radio, '기본으로 사용']),
          el('div', { class: 'inline' }, [input,
            el('button', { type: 'button', 'data-url': 'https://openrouter.ai/models', text: '모델 페이지' }),
            el('button', { type: 'button', text: '붙여넣기', onclick: async () => { const c = await api.read_clipboard(); if (c && c.ok && c.text.trim()) { input.value = c.text.trim(); setModel(input.value); } else toast('클립보드가 비어 있습니다.'); } })]),
        ]),
        price,
      ]));
      if (m) lookupPrice(m, price);
    });
  }
  async function lookupPrice(id, box) {
    const main = box.querySelector('.price-main'), sub = box.querySelector('.price-sub');
    box.classList.remove('error');
    if (!id) { main.textContent = '비어 있음'; sub.textContent = ''; return; }
    main.textContent = '확인 중…';
    const r = await api.model_info(id);
    if (r && r.ok) {
      const f = (v) => (v === null || v === undefined ? '?' : v === 0 ? '무료' : v.toFixed(2));
      main.textContent = shortModelName(r.name);
      main.title = r.name;
      rememberModelName(id, r.name);
      sub.textContent = `100만 토큰당 입력 ${f(r.prompt_per_m)} / 출력 ${f(r.completion_per_m)} 크레딧`;
    } else {
      box.classList.add('error');
      main.textContent = '모델을 찾지 못했습니다';
      sub.textContent = (r && r.error) || '';
    }
  }
  async function loadClovaGuide() {
    const html = await api.guide_html();
    const body = $('clovaGuideBody');
    body.innerHTML = html;
    const tabs = document.querySelectorAll('#clovaGuide [data-gtab]');
    const show = (name) => {
      tabs.forEach((t) => t.classList.toggle('active', t.dataset.gtab === name));
      body.querySelectorAll('.tab-content').forEach((c) => c.classList.toggle('active', c.dataset.tabContent === name));
    };
    tabs.forEach((t) => t.addEventListener('click', () => show(t.dataset.gtab)));
    show('signup');
  }

  function renderRoleCards(box, current, onPick) {
    box.innerHTML = '';
    const card = (role, title, items) => el('button', { type: 'button', class: 'role-card' + (current === role ? ' active' : ''), onclick: () => onPick(role) }, [
      el('h3', { text: title }), el('div', { class: 'muted', text: '쓰는 항목' }), el('ul', {}, items.map((x) => el('li', { text: x }))),
    ]);
    box.append(
      card('homeroom', '담임', ['자율활동 / 진로활동 / 행동특성 및 종합의견 (담임반, 연간)', '과목별 세특 (학기별)', '동아리활동 (연간)']),
      card('subject', '비담임', ['과목별 세특 (학기별)', '동아리활동 (연간)']),
    );
  }
  async function changeRole(role) {
    if (ys.archived) { toast('보관 학년도는 바꿀 수 없습니다.'); return; }
    if (role === ys.role) return;
    const p = await call('role_change_preview', role);
    if (!p) return;
    if (!(await confirmBox(p.message, '바꾸기'))) return;
    if (await mutate('set_role', role)) { await reloadYear(); showSettingsTab('year'); toast('역할을 바꿨습니다.'); }
  }
  function renderTargets() {
    const box = $('targetGrid');
    box.innerHTML = '';
    const items = ys.role === 'homeroom' ? ['autonomy', 'career', 'behavior', 'subject', 'club'] : ['subject', 'club'];
    items.forEach((k) => {
      const inp = el('input', { type: 'number', class: 'num', value: ys.targets[k], min: 1, step: 100, disabled: !!ys.archived });
      inp.addEventListener('change', async () => {
        const r = await mutate('set_target', k, inp.value);
        if (r) ys.targets = r.targets; else inp.value = ys.targets[k];
      });
      box.appendChild(el('div', {}, [el('label', { text: ITEM_FULL[k] }), el('div', { class: 'inline' }, [inp, `바이트 (한글 약 ${Math.round(ys.targets[k] / 3)}자)`])]));
    });
  }
  function renderSchedTable() {
    const t = $('schedTable');
    t.innerHTML = '';
    t.appendChild(el('tr', {}, ['날짜', '내용', 'D-day', ''].map((h) => el('th', { text: h }))));
    const list = ys.schedules || [];
    if (!list.length) t.appendChild(el('tr', {}, [el('td', { colspan: 4, class: 'muted', text: '등록된 일정이 없습니다.' })]));
    list.forEach((s) => {
      const d = daysUntil(s.date);
      const date = el('input', { type: 'date', value: s.date, disabled: !!ys.archived });
      const title = el('input', { type: 'text', value: s.title, disabled: !!ys.archived });
      const save = async () => { const r = await mutate('update_schedule', s.id, date.value, title.value); if (r) { ys.schedules = r.schedules; renderSchedTable(); } };
      date.addEventListener('change', save);
      title.addEventListener('change', save);
      t.appendChild(el('tr', { class: d < 0 ? 'past' : '' }, [el('td', {}, [date]), el('td', {}, [title]),
        el('td', { text: d < 0 ? '지남' : d === 0 ? 'D-Day' : `D-${d}` }),
        el('td', {}, [el('button', { type: 'button', class: 'link danger-text edit-only', text: '삭제', onclick: async () => { const r = await mutate('delete_schedule', s.id); if (r) { ys.schedules = r.schedules; renderSchedTable(); } } })])]));
    });
  }
  async function addSchedule(dateInp, titleInp, after) {
    const r = await mutate('add_schedule', dateInp.value, titleInp.value);
    if (!r) return;
    ys.schedules = r.schedules;
    titleInp.value = '';
    after();
  }
  // 백업 이름(YYYY-MM-DD_HHMMSS[_사유][_n])을 읽기 쉽게: 백업 시점 / 마지막 작업(왜 만들었나) / 내용
  const BACKUP_WHY = {
    '': ['하루 자동 백업', '앱을 켤 때 하루 한 번'],
    수동: ['직접 백업', '[지금 백업]을 누름'],
    업데이트전: ['업데이트 직전', '새 버전으로 바꾸기 전 / 따로 보관'],
    형식변경전: ['자료 형식 변경 직전', '새 버전을 처음 켤 때 / 따로 보관'],
    복원전: ['다른 백업으로 복원하기 직전', '복원을 되돌릴 때 이 백업으로'],
    엑셀복구: ['엑셀 파일로 복구한 자료', '[엑셀 파일로 복구]로 만든 자료(복구에 쓴 내용)'],
    담당삭제전: ['담당 삭제 직전', ''],
    학생삭제전: ['학생 삭제 직전', ''],
    삭제전: ['학년도 자료 삭제 직전', ''],
  };
  function backupMeta(name) {
    const m = /^(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})(\d{2})(?:_([^_]+))?(?:_(\d+))?$/.exec(name);
    if (!m) return { when: name, why: ['알 수 없음', ''], reason: '' };
    const d = new Date(+m[1], +m[2] - 1, +m[3]);
    const wd = '일월화수목금토'[d.getDay()];
    const why = BACKUP_WHY[m[7] || ''] || [m[7], ''];
    return { when: `${m[1]}. ${+m[2]}. ${+m[3]}.(${wd}) ${m[4]}:${m[5]}:${m[6]}`, why, reason: m[7] || '' };
  }
  async function restoreBackup(name, label) {
    if (!(await leaveOk())) return;
    if (!(await typedConfirm({ html: stepsHtml(`'${escHtml(label)}' 백업으로 복원합니다`, [['바뀌는 것', '지금 자료를 이 백업의 자료로 모두 바꿉니다.'], ['되돌리기', "바꾸기 전 상태를 '복원하기 직전' 백업으로 먼저 남깁니다. 잘못 복원했으면 [복원 되돌리기]나 그 백업으로 되돌릴 수 있습니다."], ['주의', '복원한 뒤 새로 입력한 내용은 되돌릴 때 사라집니다.']]) }, '복원'))) return;
    const x = await mutate('restore_backup', name);
    if (!x) return;
    await reloadYear();
    loadBackups();
    const safety = x.safety;
    if (safety) {
      actionToast('복원했습니다. 복원 전 상태로 되돌리려면 [복원 되돌리기]를 누르세요(설정 > 백업에도 남아 있음).', '복원 되돌리기', async () => {
        if (!(await typedConfirm(`복원하기 직전 상태(${backupMeta(safety).when})로 되돌립니다. 복원한 뒤 새로 입력한 내용은 사라집니다.`, '되돌리기'))) return;
        const y = await mutate('restore_backup', safety);
        if (y) { toast('복원 전 상태로 되돌렸습니다.'); await reloadYear(); loadBackups(); }
      }, 60000);
    } else toast('복원했습니다.');
  }
  async function loadBackups() {
    const r = await call('backups');
    const t = $('backupTable');
    t.innerHTML = '';
    t.appendChild(el('tr', {}, ['백업 시점', '마지막 작업', '내용', ''].map((h) => el('th', { text: h }))));
    if (!r || !r.backups.length) { t.appendChild(el('tr', {}, [el('td', { colspan: 4, class: 'muted', text: '아직 백업이 없습니다.' })])); return; }
    r.backups.forEach((b) => {
      const meta = backupMeta(b.name);
      const years = b.files.map((f) => f.replace('.sqlite', '')).join(', ');
      addTo(t, el('tr', { class: meta.reason === '업데이트전' || meta.reason === '형식변경전' ? 'bk-special' : '' }, [
        el('td', { class: 'bk-when', title: b.name, text: meta.when }),
        el('td', {}, [el('b', { text: meta.why[0] }), meta.why[1] ? el('div', { class: 'muted small-note', text: meta.why[1] }) : null]),
        el('td', {}, [years, b.legacy ? el('div', { class: 'muted small-note', text: '이전 형식(스캔 원본 미포함) — 복원해도 지금 스캔 원본은 그대로 둡니다.' }) : (b.scans ? el('div', { class: 'muted small-note', text: `스캔 원본 ${b.scans}개 포함` }) : null)]),
        el('td', { class: 'bk-act' }, [el('button', { type: 'button', text: '이 백업으로 복원', onclick: () => restoreBackup(b.name, `${meta.when} / ${meta.why[0]}`) })]),
      ]));
    });
  }

  // ---------- 업데이트 ----------
  let updateInfo = null;
  // 릴리스 노트 마크다운 일부(## 제목, - 목록, **굵게**, `코드`)를 화면 글로(v1.1.10). 다른 HTML은 글자로 보임
  function notesHtml(text) {
    const inline = (t) => escHtml(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
    const out = [];
    let list = false;
    (text || '').split('\n').forEach((ln) => {
      const m = ln.match(/^(#{1,6})\s+(.*)$/), li = ln.match(/^\s*[-*]\s+(.*)$/);
      if (!li && list) { out.push('</ul>'); list = false; }
      if (m) out.push(`<div class="note-h${Math.min(m[1].length, 3)}">${inline(m[2])}</div>`);
      else if (li) { if (!list) { out.push('<ul>'); list = true; } out.push(`<li>${inline(li[1])}</li>`); }
      else if (ln.trim()) out.push(`<p>${inline(ln)}</p>`);
    });
    if (list) out.push('</ul>');
    return out.join('');
  }
  // 버전마다 바뀐 점(최신 것부터) 상자
  function notesBlock(list) {
    return el('div', { class: 'upd-notes' }, (list || []).map((x) => el('div', { class: 'upd-note' }, [el('div', { class: 'upd-note-ver', text: `v${x.version}` }), el('div', { class: 'upd-note-body', html: notesHtml(x.notes) })])));
  }
  // 왼쪽 메뉴 맨 아래 [업데이트 노트](v1.1.10, 사용자 지정 2026-12-03): 앱에 함께 넣은 지금 버전의 바뀐 점(인터넷 없이)
  async function showReleaseNotes() {
    let text = '';
    try { const r = await fetch('release_notes.md', { cache: 'no-store' }); if (r.ok) text = await r.text(); } catch (e) { /* 아래 안내 */ }
    openSheet((box) => {
      box.style.width = 'min(760px, 95vw)';
      box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: `업데이트 노트 — v${info.version}` }), el('span', { class: 'spacer' }),
        el('button', { type: 'button', class: 'small', text: '지난 버전 보기', title: 'GitHub 릴리스 페이지(기본 브라우저)', onclick: () => api.open_url('https://github.com/kkchori511/sgb-juicer/releases') }),
        el('button', { type: 'button', text: '닫기', onclick: closeSheet })]),
        el('div', { class: 'sheet-body' }, [text.trim() ? notesBlock([{ version: info.version, notes: text }]) : el('p', { class: 'hint', text: '업데이트 노트를 읽지 못했습니다.' })]));
    });
  }
  // 업데이트 창(v1.1.10, 사용자 지정 2026-12-03): 진행 상황 위, 건너뛴 버전까지 바뀐 점 아래. 다 되면 같은 창에서 종료/나중에
  const UPD = { box: null, stage: null };
  function openUpdateSheet(info) {
    openSheet((box) => {
      box.style.width = 'min(760px, 95vw)';
      const stage = el('div', { class: 'upd-stage' }, [el('b', { text: '업데이트 준비 중…' })]);
      const bar = el('div', { class: 'upd-bar' }, [el('div', { class: 'upd-bar-fill' })]);
      const foot = el('div', { class: 'sheet-foot' }, [el('span', { class: 'muted', text: '내려받는 동안 바뀐 점을 읽어 보세요. 작업은 잠시 멈춰 둡니다.' })]);
      const list = info.notes_list && info.notes_list.length ? info.notes_list : [{ version: info.version, notes: info.notes || '' }];
      box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: `v${info.version} 업데이트` }), el('span', { class: 'muted', text: list.length > 1 ? `건너뛴 버전 포함 ${list.length}개 버전의 바뀐 점` : '' })]),
        el('div', { class: 'sheet-body' }, [stage, bar, el('h3', { style: 'margin-top:14px', text: '바뀐 점' }), notesBlock(list),
          info.notes_complete === false ? el('p', { class: 'hint', text: '일부 버전의 노트를 불러오지 못했습니다. 릴리스 페이지에서 모두 볼 수 있습니다.' }) : '']),
        foot);
      UPD.box = box; UPD.stage = stage; UPD.bar = bar; UPD.foot = foot;
    });
  }
  function updateSheetProgress(ev) {
    if (!UPD.stage || !UPD.stage.isConnected) return;
    const pct = ev.stage === 'download' && ev.total ? Math.round((ev.done / ev.total) * 100) : 0;
    UPD.stage.replaceChildren(el('b', { text: ev.stage === 'backup' ? '1/2 자료를 백업하는 중…' : `2/2 새 버전을 내려받는 중… ${pct}%` }));
    UPD.bar.firstChild.style.width = `${ev.stage === 'backup' ? 5 : Math.max(5, pct)}%`;
  }
  function updateSheetDone(version, error) {
    if (!UPD.stage || !UPD.stage.isConnected) return false;
    UPD.bar.firstChild.style.width = error ? '0%' : '100%';
    if (error) {
      UPD.stage.replaceChildren(el('div', { class: 'warn', text: `업데이트 실패: ${error} (자세한 기록: 자료 폴더의 업데이트_기록.txt)` }));
      UPD.foot.replaceChildren(el('button', { type: 'button', class: 'link', text: '릴리스 페이지 열기', onclick: () => api.open_url('https://github.com/kkchori511/sgb-juicer/releases/latest') }), el('span', { class: 'spacer' }), el('button', { type: 'button', text: '닫기', onclick: closeSheet }));
      return true;
    }
    UPD.stage.replaceChildren(el('div', { class: 'st st-closed', html: `<b>새 버전(v${escHtml(version)})으로 바꿨습니다.</b> 앱을 종료한 뒤 다시 시작해 주세요.` }),
      el('div', { class: 'muted', html: '학교 보안 프로그램이 새 파일 실행을 막으면, 보안 프로그램에서 <b>생기부착즙기.exe</b>를 예외(허용)로 등록해 주세요.' }));
    UPD.foot.replaceChildren(el('span', { class: 'spacer' }), el('button', { type: 'button', text: '나중에', onclick: closeSheet }), el('button', { type: 'button', class: 'primary', text: '지금 종료', onclick: () => { closeSheet(); window.__beforeClose(); } }));
    return true;
  }
  // 새 버전 exe로 바꿔 두었다. 학교 보안 프로그램 때문에 자동으로 켜지 않고 다시 시작을 안내한다.
  async function updateReady(version) {
    $('updateBar').hidden = false;
    $('updateText').textContent = `v${version}로 바꿔 두었습니다. 앱을 종료한 뒤 다시 시작하면 새 버전이 적용됩니다.`;
    $('updateNowBtn').hidden = true;
    $('updateNotesBtn').hidden = true;
    $('updateLaterBtn').textContent = '닫기';
    if (updateSheetDone(version)) return;
    const quit = await modal(`<b>새 버전(v${version})으로 바꿨습니다.</b><br>앱을 종료한 뒤 다시 시작해 주세요.<br><br>` +
      `<span class="muted">학교 보안 프로그램이 새 파일 실행을 막으면, 보안 프로그램에서 <b>생기부착즙기.exe</b>를 예외(허용)로 등록해 주세요.</span>`, true, true, '지금 종료', '나중에');
    if (quit) window.__beforeClose();
  }
  // 화면을 없애거나 합쳐 자료 위치가 바뀌는 업데이트: 안내를 읽고 '확인'을 직접 쳐야 [업데이트]가 눌린다.
  function updateWarnSheet(info) {
    const word = info.confirm_word || '확인';
    return new Promise((resolve) => openSheet((box) => {
      box.style.height = 'auto'; box.style.width = 'min(640px, 94vw)';
      const inp = el('input', { type: 'text', placeholder: word, autocomplete: 'off' });
      const go = el('button', { type: 'button', class: 'primary', disabled: true, text: '업데이트' });
      inp.addEventListener('input', () => { go.disabled = inp.value.trim() !== word; });
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !go.disabled) go.click(); });
      const done = (v) => { closeSheet(); resolve(v); };
      go.addEventListener('click', () => done(inp.value.trim()));
      box.append(
        el('div', { class: 'sheet-head' }, [el('h2', { text: `⚠ v${info.version} 업데이트 전 꼭 읽어 주세요` })]),
        el('div', { class: 'sheet-body' }, [
          el('div', { class: 'warn upd-warn', text: info.warning }),
          el('p', { class: 'hint', text: '업데이트 직전에 자료 전체를 백업합니다(설정 > 백업에서 복원 가능). 이 백업은 하루 백업에 밀려 지워지지 않게 따로 보관합니다.' }),
          el('p', { class: 'typed-warn' }, [el('span', { class: 'typed-warn-ico', text: '⚠' }), el('span', {}, ['업데이트 전에 꼭 읽어야 하는 내용입니다.', el('br'), `내용을 확인했으면 아래 칸에 '`, el('b', { text: word }), `'${eulReul(word)} 그대로 입력하세요.`])]), inp,
        ]),
        el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: () => done(null) }), go]),
      );
      setTimeout(() => inp.focus(), 50);
    }));
  }
  function showUpdate(ev) {
    updateInfo = ev;
    $('updateText').textContent = `새 버전 v${ev.version}이(가) 있습니다.`;
    $('updateNowBtn').textContent = ev.can_apply ? '지금 업데이트' : '내려받기 페이지';
    $('updateBar').hidden = false;
  }

  // ---------- 마법사 ----------
  const W = { step: 1, mode: 'first', year: 0, role: '', grade: '', class_no: '', pending: [], keyChecked: null };
  function openWizard(mode, startStep, year) {
    W.mode = mode;
    W.step = startStep;
    W.year = year || ys.year || schoolYear();
    W.role = mode === 'first' ? (ys.role || '') : '';
    W.pending = [];
    $('wizard').hidden = false;
    renderWizard();
  }
  function renderWizard() {
    document.querySelectorAll('#wsteps li').forEach((li) => {
      const n = +li.dataset.w;
      li.classList.toggle('active', n === W.step);
      li.classList.toggle('done', n < W.step);
      li.hidden = W.mode === 'newyear' && n === 1;
    });
    const body = $('wizardBody');
    body.innerHTML = '';
    $('wHint').textContent = '';
    const first = W.mode === 'newyear' ? 2 : 1;
    $('wPrev').textContent = W.step === first && W.mode === 'newyear' ? '취소' : '이전';
    $('wPrev').hidden = W.step === first && W.mode === 'first';
    $('wNext').textContent = W.step === 4 ? '시작하기' : '다음';
    if (W.mode === 'first' && dataDir) {
      body.appendChild(el('div', { class: 'wiz-dir' }, [el('b', { text: '자료 폴더: ' }), dataDir,
        ys.years && ys.years.length ? null : el('div', { class: 'muted', text: '이 폴더에는 아직 자료가 없습니다. 쓰던 자료가 있다면 다른 폴더의 exe를 실행한 것일 수 있습니다. 앱을 끄고 원래 폴더의 exe를 실행하세요.' })]));
    }
    [null, wStep1, wStep2, wStep3, wStep4][W.step](body);
  }
  function wStep1(body) {
    const key = el('input', { type: 'password', value: cfg.openrouter_key || '', placeholder: 'sk-or-...', autocomplete: 'off' });
    const res = el('span', { class: 'check-result' });
    key.addEventListener('input', () => { cfg.openrouter_key = key.value.trim(); saveCfg({ openrouter_key: cfg.openrouter_key }); W.keyChecked = null; res.textContent = ''; });
    const priv = el('input', { type: 'checkbox', checked: cfg.privacy_block, onchange: (e) => { cfg.privacy_block = e.target.checked; saveCfg({ privacy_block: cfg.privacy_block }); } });
    body.append(
      el('h3', { text: 'OpenRouter 연결 (AI 기능에 필수)' }),
      el('p', { class: 'hint', text: 'AI 변환·정제·그림 AI 스캔 읽기에 필요합니다. 키가 아직 없으면 비워 두고 [다음]으로 넘어가 담당·명렬 같은 기본 설정부터 해도 됩니다(나중에 설정 › 연결·모델에서 넣음).' }),
      el('details', { class: 'guide-box', open: !cfg.openrouter_key }, [el('summary', { text: '처음 사용하시나요? 가입 - 키 발급 안내' }), el('ol', { html: $('orGuide').querySelector('ol').innerHTML })]),
      el('label', { text: 'OpenRouter API 키' }),
      el('div', { class: 'inline' }, [el('div', { class: 'pw-wrap grow' }, [key, el('button', { type: 'button', class: 'pw-toggle', text: '표시', onclick: (e) => { key.type = key.type === 'password' ? 'text' : 'password'; e.target.textContent = key.type === 'password' ? '표시' : '숨김'; } })]),
        el('button', { type: 'button', text: '연결 확인', onclick: async () => { W.keyChecked = await checkKey(key.value, res); } })]),
      res,
      el('div', { class: 'wsection' }, [
        el('label', { text: 'AI 모델 (1번 칸) — OpenRouter 모델 ID' }),
        (() => { const mi = el('input', { type: 'text', value: cfg.models[0] || '', placeholder: '예: google/gemini-3.6-flash', autocomplete: 'off' }); mi.addEventListener('change', () => { cfg.models[0] = mi.value.trim(); saveCfg({ models: cfg.models.slice() }); }); return mi; })(),
        el('div', { class: 'hint', text: 'OpenRouter의 유료 모델을 넣어 주세요(크레딧 충전 필요). 모델 페이지에서 ID를 복사해 붙여넣고, 나중에 설정 › 연결·모델에서 더 등록할 수 있습니다.' }),
        el('label', { class: 'check-line' }, [priv, 'OpenRouter 학습 차단 켜기 (기본 꺼짐)']),
        el('div', { class: 'hint', text: '켜면 데이터를 수집·보관하지 않는 제공자에게만 보냅니다. 무료 모델과 일부 모델은 쓸 수 없게 됩니다.' }),
      ]),
      el('div', { class: 'wsection' }, [el('b', { text: 'CLOVA OCR (선택)' }), ' — 스캔 PDF를 CLOVA로 읽을 때만 필요합니다(네이버 클라우드 플랫폼 가입). 여기서는 넣지 않고, 나중에 ', el('b', { text: '설정 › 연결·모델' }), '에서 넣으세요. 키가 없으면 스캔은 그림 AI(Gemini·Qwen)로 읽습니다.']),
      el('div', { class: 'notice', style: 'margin-top:12px', html: '키는 프로그램 폴더의 설정 파일에 <b>평문</b>으로 저장됩니다. 공용 PC에서는 사용 후 설정의 [키 초기화]를 눌러 주세요. <b>본인이 발급받은 키만</b> 사용하세요.' }),
    );
  }
  function wStep2(body) {
    const yearInp = el('input', { type: 'number', class: 'num', value: W.year, min: 2000, max: 2100, onchange: (e) => { W.year = +e.target.value; } });
    const roleBox = el('div', { class: 'role-cards' });
    const detail = el('div', {});
    const draw = () => {
      renderRoleCards(roleBox, W.role, (r) => { W.role = r; $('wHint').textContent = ''; draw(); });
      detail.innerHTML = '';
      if (!W.role) return;
      const existing = ys.year === W.year ? (ys.groups || []) : [];
      const hr = existing.find((g) => g.kind === 'homeroom');
      if (W.role === 'homeroom') {
        if (hr && !W.grade) { W.grade = hr.grade; W.class_no = hr.class_no; }
        detail.appendChild(el('div', { class: 'wsection' }, [el('h3', { text: '담임반' }), el('div', { class: 'map-row' }, [
          el('label', {}, ['학년', el('input', { type: 'number', class: 'num', value: W.grade, min: 1, max: 6, oninput: (e) => { W.grade = e.target.value; } })]),
          el('label', {}, ['반', el('input', { type: 'number', class: 'num', value: W.class_no, min: 1, max: 30, oninput: (e) => { W.class_no = e.target.value; } })]),
          el('span', { class: 'muted', text: '담임 항목은 연간 기록입니다. 3학년 담임반은 1학기 말 마감 대상으로 표시됩니다.' }),
        ])]));
      }
      const listBox = el('div', { class: 'pending-list' });
      const drawList = () => {
        listBox.innerHTML = '';
        existing.filter((g) => g.kind !== 'homeroom').forEach((g) => listBox.appendChild(el('span', { class: 'tag', text: `✔ ${g.label}` })));
        W.pending.forEach((p, i) => listBox.appendChild(el('span', { class: 'tag' }, [p.kind === 'subject' ? `${p.name}·${p.semester}학기` : `${p.name}·동아리`,
          el('button', { type: 'button', class: 'link', text: '✕', onclick: () => { W.pending.splice(i, 1); drawList(); } })])));
        if (!listBox.children.length) listBox.appendChild(el('span', { class: 'muted', text: '아직 추가한 과목·동아리가 없습니다.' }));
      };
      const sName = el('input', { type: 'text', placeholder: '예: 공통수학1', style: 'width:200px', 'data-w': 'subject' });
      const sSem = el('select', {}, [el('option', { value: 1, text: '1학기' }), el('option', { value: 2, text: '2학기' })]);
      const sScale = el('select', {}, [el('option', { value: 5, text: '5단계(A~E)' }), el('option', { value: 3, text: '3단계(A~C)' })]);
      const cName = el('input', { type: 'text', placeholder: '예: 과학탐구반', style: 'width:200px', 'data-w': 'club' });
      const addS = () => { if (!sName.value.trim()) return; W.pending.push({ kind: 'subject', name: sName.value.trim(), semester: +sSem.value, level_scale: +sScale.value }); sName.value = ''; drawList(); };
      const addC = () => { if (!cName.value.trim()) return; W.pending.push({ kind: 'club', name: cName.value.trim() }); cName.value = ''; drawList(); };
      sName.addEventListener('keydown', (e) => { if (e.key === 'Enter') addS(); });
      cName.addEventListener('keydown', (e) => { if (e.key === 'Enter') addC(); });
      W._flush = () => { addS(); addC(); };
      detail.appendChild(el('div', { class: 'wsection' }, [
        el('h3', { text: '내가 맡은 과목·동아리' }),
        el('div', { class: 'map-row' }, [el('label', {}, ['과목', sName]), sSem, sScale, el('button', { type: 'button', text: '과목 추가', onclick: addS })]),
        el('div', { class: 'hint', text: '과목은 학기마다 따로 등록합니다(예: 공통수학1은 1학기, 공통수학2는 2학기).' }),
        el('div', { class: 'map-row' }, [el('label', {}, ['동아리', cName]), el('button', { type: 'button', text: '동아리 추가', onclick: addC })]),
        listBox,
      ]));
      drawList();
    };
    body.append(
      el('h3', { text: '학년도와 역할' }),
      el('div', { class: 'inline' }, [yearInp, '학년도', W.mode === 'newyear' ? el('span', { class: 'muted', text: '새 학년도를 시작하면 이전 학년도는 보관·조회 전용이 됩니다.' }) : null]),
      el('div', { style: 'height:10px' }),
      roleBox, detail,
    );
    draw();
  }
  function wStep3(body) {
    const groups = visibleGroups();
    const done = groups.filter((g) => g.total).length;
    body.append(el('h3', { text: '명렬 등록' }),
      el('p', { class: 'hint', text: `엑셀에서 학번·이름 칸을 복사해 붙여넣거나 xlsx를 불러오세요. 지금 하지 않아도 되지만, 자료를 학생에게 연결하려면 명렬이 필요합니다. (등록 ${done}/${groups.length})` }));
    const t = el('table', { class: 'tbl' });
    t.appendChild(el('tr', {}, ['담당', '상태', ''].map((h) => el('th', { text: h }))));
    groups.forEach((g) => t.appendChild(el('tr', {}, [el('td', { text: g.label }),
      el('td', {}, [g.total ? el('span', { class: 'st st-closed', text: `✔ ${g.active}명 등록됨` }) : el('span', { class: 'muted', text: '미등록' })]),
      el('td', {}, [el('div', { class: 'inline' }, [
        el('button', { type: 'button', class: g.total ? '' : 'primary', text: '📋 클립보드에서 추가', onclick: () => importFromClipboard(g, wizardAfterRoster) }),
        el('button', { type: 'button', text: '📂 파일 추가', onclick: () => importFromXlsx(g, wizardAfterRoster) }),
      ])])])));
    body.appendChild(t);
  }
  async function wizardAfterRoster() { await reloadYear(); renderWizard(); }
  function wStep4(body) {
    const date = el('input', { type: 'date' });
    const title = el('input', { type: 'text', class: 'grow', placeholder: '예: 1학기 세특 입력 마감' });
    const list = el('div', {});
    const drawList = () => {
      list.innerHTML = '';
      const t = el('table', { class: 'tbl', style: 'margin-top:8px' });
      (ys.schedules || []).forEach((s) => t.appendChild(el('tr', {}, [el('td', { text: s.date }), el('td', { text: s.title }),
        el('td', {}, [el('button', { type: 'button', class: 'link danger-text', text: '삭제', onclick: async () => { const r = await mutate('delete_schedule', s.id); if (r) { ys.schedules = r.schedules; drawList(); } } })])])));
      if ((ys.schedules || []).length) list.appendChild(t);
    };
    const missing = visibleGroups().filter((g) => !g.total);
    body.append(
      el('h3', { text: '생기부 일정 (건너뛰어도 됩니다)' }),
      el('p', { class: 'hint', text: '학교 생기부 마감 일정을 넣으면 현황판 맨 위에 D-day로 보입니다. 나중에 설정 > 분량·일정에서도 넣을 수 있습니다.' }),
      el('div', { class: 'inline' }, [date, title, el('button', { type: 'button', text: '추가', onclick: () => addSchedule(date, title, drawList) })]),
      list,
      el('div', { class: 'wsection' }, [
        el('h3', { text: '준비 상태' }),
        el('div', {}, visibleGroups().map((g) => el('span', { class: 'tag' + (g.total ? '' : ' warn-tag'), text: `${g.label}: ${g.total ? g.active + '명' : '명렬 미등록'}` }))),
        missing.length ? el('p', { class: 'warn' }, [`명렬이 없는 담당 ${missing.length}곳: 자료를 학생에게 연결하기 전에 명렬이 필요합니다. `,
          el('button', { type: 'button', class: 'link', text: '명렬 등록하러 가기', onclick: async () => { await finishWizard(); rosterSel = missing[0].id; showPanel('roster'); } })]) : el('p', { class: 'st st-closed', text: '✔ 모든 담당의 명렬이 준비됐습니다.' }),
      ]),
    );
    drawList();
  }
  async function wizardNext() {
    if (W.step === 1) {
      // 키 없이도 기본 설정은 하게(v1.1.10, 사용자 지정 2026-12-03): 필수라고 한 번 알리고 넘어감
      if (!(cfg.openrouter_key || '').trim()) {
        if (!(await confirmBox('OpenRouter API 키가 없으면 AI 기능(AI 변환·정제·그림 AI 스캔 읽기)을 쓸 수 없습니다.\n\n담당·명렬 같은 기본 설정은 지금 하고, 키는 나중에 설정 › 연결·모델에서 넣을 수 있습니다. 키 없이 넘어갈까요?', '키 없이 넘어가기'))) return;
        W.step = 2;
        renderWizard();
        return;
      }
      if (W.keyChecked === false && !(await confirmBox('연결 확인에 실패했습니다. 그래도 계속할까요? 나중에 설정에서 다시 확인할 수 있습니다.', '계속'))) return;
      if (W.keyChecked === null) checkKey(cfg.openrouter_key, el('span', {}));
      W.step = 2;
    } else if (W.step === 2) {
      if (W._flush) W._flush();
      if (!W.year || W.year < 2000) { $('wHint').textContent = '학년도를 입력해 주세요.'; return; }
      if (!W.role) { $('wHint').textContent = '담임 또는 비담임을 골라 주세요.'; return; }
      if (W.mode === 'newyear' && (ys.years || []).includes(W.year)) { $('wHint').textContent = `${W.year}학년도는 이미 있습니다. 상단에서 학년도를 바꿔 주세요.`; return; }
      if (W.role === 'homeroom' && (!W.grade || !W.class_no)) { $('wHint').textContent = '담임반의 학년과 반을 입력해 주세요.'; return; }
      const existing = ys.year === W.year ? (ys.groups || []) : [];
      if (W.role === 'subject' && !W.pending.length && !existing.some((g) => g.kind !== 'homeroom')) { $('wHint').textContent = '과목이나 동아리를 하나 이상 추가해 주세요.'; return; }
      if (!(await mutate('create_year', W.year, W.role))) return;
      await reloadYear();
      const hr = (ys.groups || []).find((g) => g.kind === 'homeroom');
      if (W.role === 'homeroom') {
        const ok = hr ? await mutate('update_group', hr.id, { grade: W.grade, class_no: W.class_no }) : await mutate('add_group', { kind: 'homeroom', grade: W.grade, class_no: W.class_no });
        if (!ok) return;
      }
      const left = [];
      for (const p of W.pending) {
        const r = await api.add_group(p);
        if (!r || !r.ok) left.push([p, r && r.error]);
      }
      W.pending = left.map((x) => x[0]);
      await reloadYear();
      if (left.length) { await alertBox('추가하지 못한 항목:\n' + left.map(([p, e]) => `${p.name}: ${e}`).join('\n')); renderWizard(); return; }
      W.step = 3;
    } else if (W.step === 3) {
      W.step = 4;
    } else {
      await finishWizard();
      showPanel('dashboard');
      actionToast('설정을 마쳤습니다. 처음이시면 사용 안내를 한 번 훑어보세요.', '사용 안내 열기', () => openGuide('g-flow'), 12000);
      return;
    }
    renderWizard();
  }
  function wizardPrev() {
    const first = W.mode === 'newyear' ? 2 : 1;
    if (W.step === first) { if (W.mode === 'newyear') $('wizard').hidden = true; return; }
    W.step -= 1;
    renderWizard();
  }
  async function finishWizard() {
    await mutate('finish_setup');
    cfg.setup_done = true;
    $('wizard').hidden = true;
    await reloadYear();
    fillConfigInputs();
  }

  // =====================================================================
  // v0.2: 항목별 기록 · 정제/종합 · 최종안 · 마감 · 태그 · 내보내기 · 프롬프트
  // =====================================================================
  const R = { slots: [], slot: null, students: [], sno: null, view: null, filter: '', search: '', selected: new Set(), busy: new Set() };
  const slotKey = (s) => `${s.group_id}:${s.item}`;
  const OP_LABEL = { refine: '정제', polish: '다듬기', synth: '종합', trait: '행특 생성' };

  function setCredits(r) {
    if (!r) return;
    if (r.run_cost !== undefined) { if (r.run_cost > runCost) creditGlow(); runCost = r.run_cost; $('runCost').textContent = fmtCredit(runCost); }
    if (r.balance !== undefined) $('balance').textContent = r.balance === null ? '확인 불가' : fmtCredit(r.balance);
  }
  // 크레딧을 쓸 때마다 상단 크레딧 칸 가장자리를 무지개 빛이 세 바퀴 돈다
  function creditGlow() {
    const c = document.querySelector('.topbar .credit') || document.querySelector('.credit');
    if (!c) return; // 움직임 줄이기 설정이어도 보인다(사용자 지정 2026-11-22)
    c.classList.remove('glow');
    void c.offsetWidth;
    c.classList.add('glow');
    clearTimeout(c._glowT);
    c._glowT = setTimeout(() => c.classList.remove('glow'), 3200);
  }
  const UTF8 = new TextEncoder();
  function bytesOf(t) {
    // app/textutil.py count_bytes와 같은 규칙: UTF-8 바이트 + 줄바꿈 2
    const s = (t || '').replace(/\r\n?/g, '\n');
    return UTF8.encode(s).length + (s.match(/\n/g) || []).length;
  }
  // 바이트 칩: 2줄 고정 크기(윗줄 'Byte', 아랫줄 '0000/1500'). 앞 숫자 4자리 기준 폭이라 숫자가 바뀌어도 줄이 밀리지 않는다. 넘으면 빨강(넘은 양은 마우스 오버)
  function bytesEl(n, target) {
    const node = el('span', {});
    setBytes(node, n, target);
    return node;
  }
  function setBytes(node, n, target) {
    const over = !!target && n > target;
    node.classList.add('bytes', 'b2');
    node.classList.toggle('over', over);
    node.title = target ? `${n} / 목표 ${target} Byte${over ? ` / ${n - target} Byte 초과` : ''}` : `${n} Byte`;
    node.replaceChildren(el('span', { class: 'b-unit', text: 'Byte' }), el('span', { class: 'b-num' }, target ? [String(n), el('span', { class: 'b-slash', text: '/' }), String(target)] : [String(n)]));
  }
  // 모델 이름: 회사 이름('OpenAI: ' 등)은 빼고 모델 이름만. OpenRouter에서 찾은 이름을 기억해 두고, 모르면 ID의 '/' 뒤만 보인다
  const MODEL_NAMES = (() => { try { return JSON.parse(localStorage.getItem('sgb.modelNames') || '{}') || {}; } catch (e) { return {}; } })();
  const shortModelName = (name) => String(name || '').replace(/^[^:/]{1,40}:\s*/, '');
  const modelLabel = (id) => MODEL_NAMES[id] || String(id).split('/').pop();
  function rememberModelName(id, name) {
    const nm = shortModelName(name);
    if (!id || !nm || MODEL_NAMES[id] === nm) return;
    MODEL_NAMES[id] = nm;
    try { localStorage.setItem('sgb.modelNames', JSON.stringify(MODEL_NAMES)); } catch (e) { /* 저장 못 해도 이번 실행에는 씀 */ }
    document.querySelectorAll('select[data-models]').forEach(fillModelSelect);
    if (typeof TV !== 'undefined' && TV.modelSel) fillModelSelect(TV.modelSel);
  }
  async function prefetchModelNames() { // 시작할 때 이름을 모르는 모델만 조용히 찾아 둔다
    for (const id of (cfg.models || []).filter((m) => m && !MODEL_NAMES[m])) {
      try { const r = await api.model_info(id); if (r && r.ok) rememberModelName(id, r.name); } catch (e) { /* 인터넷이 없으면 ID로 보임 */ }
    }
  }
  function fillModelSelect(sel) {
    const prev = sel.value;
    sel.innerHTML = '';
    sel.dataset.models = '1';
    cfg.models.forEach((m, i) => { if (m) sel.appendChild(el('option', { value: i, title: m, text: `${i + 1}번 / ${modelLabel(m)}`, selected: prev === '' ? i === cfg.default_model : String(i) === prev })); });
    if (!sel.options.length) sel.appendChild(el('option', { value: '', text: '모델 없음(설정에서 등록)' }));
  }
  // ---------- AI 작업: 확인 창 → 진행 창 → 결과 ----------
  // 모든 AI 버튼은 바로 실행하지 않고 확인을 한 번 받는다. 실행 중에는 진행 창(건수·경과 시간·여러 건이면 중지)을 띄운다.
  const escHtml = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function modelName(sel) { const o = sel && sel.selectedOptions && sel.selectedOptions[0]; return o ? o.textContent : '-'; }
  // 확인 창 표의 줄: 값이 모델 고르기 칸(select)이면 그 자리에서 바꿀 수 있는 드롭다운(v1.1.10, 사용자 지정 2026-12-03 — AI 쓰는 모든 곳에서 모델 고르기)
  const confRowsHtml = (rows) => rows.filter(Boolean).map(([k, v], i) => `<tr><th>${escHtml(k)}</th><td>${v instanceof HTMLSelectElement ? `<span id="aiRowSel${i}"></span>` : escHtml(v)}</td></tr>`).join('');
  function confRowsMount(rows) {
    rows.filter(Boolean).forEach(([, v], i) => {
      if (!(v instanceof HTMLSelectElement)) return;
      const slot = $(`aiRowSel${i}`);
      if (!slot) return;
      const sel = el('select', { 'aria-label': '모델', title: '이번 실행에 쓸 모델(바꾸면 화면의 모델 칸도 같이 바뀜)' });
      [...v.options].forEach((o) => sel.appendChild(el('option', { value: o.value, title: o.title, text: o.textContent })));
      sel.value = v.value;
      sel.addEventListener('change', () => { v.value = sel.value; v.dispatchEvent(new Event('change')); });
      slot.replaceWith(sel);
    });
  }
  // kind: 프롬프트를 고르는 작업이면 'synth'(종합·생성) / 'refine'(기록 정제) / 'polish'(다듬기). 없으면 고정 프롬프트 작업.
  // prefer: 이 실행의 처음 고르기 값(예: 스캔 묶음은 '스캔 내용 정리'). 목록에 없으면 작업별 기억값.
  // 확인 없이 바로 실행되던 AI 버튼용 확인 창. scope를 주면 '이 창을 닫을 때까지 다시 묻지 않기'(대화·시험처럼 연달아 누르는 곳)
  const AI_ASK_SKIP = new Set();
  async function aiAsk(title, rows, scope) {
    if (scope && AI_ASK_SKIP.has(scope)) return true;
    const html = `<div class="ai-conf"><b>${escHtml(title)}</b> — AI로 실행할까요?<table>${confRowsHtml(rows)}</table>`
      + `<p class="hint">실행하면 크레딧이 듭니다.</p>`
      + (scope ? '<label class="inline" style="margin:0"><input type="checkbox" id="aiAskSkip"> 이 창을 닫을 때까지 다시 묻지 않기</label>' : '') + '</div>';
    $('modalOk').classList.add('ai-btn');
    const p = modal(html, true, true, 'AI 실행', '취소');
    confRowsMount(rows);
    let skip = false;
    const cb = $('aiAskSkip');
    if (cb) cb.addEventListener('change', () => { skip = cb.checked; });
    const ok = await p.finally(() => $('modalOk').classList.remove('ai-btn'));
    if (ok && skip && scope) AI_ASK_SKIP.add(scope);
    return !!ok;
  }
  // 프롬프트 고르는 칸: 직접 만든 것(이 태그에서 쓴 것 먼저)을 위에, 기본 프롬프트는 맨 아래 묶음(옅은 색)으로
  function promptOpts(list, { tagName, label, selected } = {}) {
    const lab = label || ((p) => p.name);
    const used = (p) => (tagName && (p.tags || []).includes(tagName) ? 1 : 0);
    const mine = (list || []).filter((p) => !p.builtin).map((p, i) => [p, i]).sort((a, b) => used(b[0]) - used(a[0]) || a[1] - b[1]).map((x) => x[0]);
    const base = (list || []).filter((p) => p.builtin);
    const opt = (p) => el('option', { value: p.id, class: p.builtin ? 'opt-builtin' : '', text: lab(p), selected: selected === p.id });
    return [...mine.map(opt), base.length ? el('optgroup', { label: '📦 기본 프롬프트', class: 'opt-builtin' }, base.map(opt)) : null].filter(Boolean);
  }
  // wiz: 있으면 버튼 줄 맨 왼쪽에 [🪄 프롬프트 마법사](누르면 이 창을 닫고 wiz())
  // v0.31.2 제목 넣어 시작: 기록 제목을 결과 글 앞쪽에(예: '방정식의 재구조화 활동을 통해 ~'). 마지막 선택을 기억
  const titleLeadGet = () => localStorage.getItem('sgb_title_lead') === '1';
  const titleLeadSet = (v) => { try { localStorage.setItem('sgb_title_lead', v ? '1' : '0'); } catch (e) { /* 무시 */ } };
  const TITLE_LEAD_TIP = "기록 제목을 결과 글 앞쪽에 넣어 시작합니다. 예: 제목이 '방정식의 재구조화'면 '방정식의 재구조화 활동을 통해 ~'. 이어 주는 말은 AI가 문맥에 맞게 고릅니다. 제목이 없는 기록은 그대로입니다.";
  async function aiConfirm(title, rows, warn, kind, prefer, wiz) {
    let pick = '';
    let opts = '';
    if (kind) {
      const r = await loadPromptList();
      if (r) {
        pick = prefer && r.prompts.some((x) => x.id === prefer) ? prefer : r.picks[kind] || '';
        const o1 = (x) => `<option value="${escHtml(x.id)}"${x.builtin ? ' class="opt-builtin"' : ''}${x.id === pick ? ' selected' : ''}>${escHtml(x.name)}</option>`;
        const base = r.prompts.filter((x) => x.builtin);
        opts = r.prompts.filter((x) => !x.builtin).map(o1).join('') + (base.length ? `<optgroup label="📦 기본 프롬프트" class="opt-builtin">${base.map(o1).join('')}</optgroup>` : '');
      }
    }
    // v0.31 예시 하나 고르기: '' = 프롬프트에 든 예시 그대로, 'none' = 예시 없이, 그 밖 = 예시 목록의 id. 지금 담당 과목과 같은 예시를 맨 위에
    let exOpts = '', exList = [];
    const exKey = `${kind || ''}:${R.slot ? slotKey(R.slot) : ''}`; // 고른 예시는 설정 파일 example_pick에(localStorage는 앱을 끄면 지워짐)
    if (opts) {
      const er = await rawCall('examples_list');
      exList = er && er.ok ? er.examples : [];
      const exPick = (cfg.example_pick && cfg.example_pick[exKey]) || '';
      const here = R.slot ? String(R.slot.label || '').replace(/\s+/g, '') : '';
      const item = R.slot ? R.slot.item : '';
      const sameSubj = (e) => here && e.subject && here.includes(e.subject.replace(/\s+/g, ''));
      const o = (e) => `<option value="${escHtml(e.id)}"${e.builtin ? '' : ' class="ex-mine"'}${e.id === exPick ? ' selected' : ''}>${escHtml(e.label)}</option>`;
      const top = exList.filter(sameSubj), mine = exList.filter((e) => !e.builtin && !sameSubj(e));
      const rest = exList.filter((e) => e.builtin && !sameSubj(e) && (!item || e.item === item));
      const areas = [...new Set(rest.map((e) => e.area || '기타'))];
      exOpts = `<option value=""${!exPick ? ' selected' : ''}>프롬프트에 든 예시 그대로</option><option value="none"${exPick === 'none' ? ' selected' : ''}>예시 없이</option>`
        + (top.length ? `<optgroup label="이 과목 예시">${top.map(o).join('')}</optgroup>` : '')
        + (mine.length ? `<optgroup label="직접 만든 예시">${mine.map(o).join('')}</optgroup>` : '')
        + areas.map((a) => `<optgroup label="📦 ${escHtml(a)}">${rest.filter((e) => (e.area || '기타') === a).map(o).join('')}</optgroup>`).join('');
    }
    const html = `<div class="ai-conf"><div class="ai-drag" title="끌어서 창을 옮깁니다" aria-hidden="true">⠿</div><div class="ai-conf-title" title="끌어서 창을 옮깁니다"><b>${escHtml(title)}</b> — AI로 실행할까요?</div><table>${confRowsHtml(rows)}`
      + (opts ? `<tr><th>프롬프트</th><td><select id="aiPrompt">${opts}</select></td></tr>` : '')
      + (exOpts ? `<tr><th>예시</th><td><select id="aiExample">${exOpts}</select><div class="muted ai-ex-prev" id="aiExPrev"></div></td></tr>` : '') + '</table>'
      + (['refine', 'polish'].includes(kind) ? `<label class="inline ai-title-lead" title="${escHtml(TITLE_LEAD_TIP)}"><input type="checkbox" id="aiTitleLead"${titleLeadGet() ? ' checked' : ''}> 기록 제목을 넣어 시작 <span class="muted">(예: '방정식의 재구조화 활동을 통해 ~')</span></label>` : '')
      + `<div class="ai-extra-head"><label class="ai-extra-label" for="aiExtra">이번 추가 요구 사항 <span class="muted">(선택 / 이번 실행에만 / 저장된 지침은 그대로)</span></label><span class="spacer"></span><span id="aiExtraHist"></span></div>`
      + `<textarea id="aiExtra" rows="2" maxlength="1000" placeholder="예: 숫자는 빼 줘 / 탐구 과정을 더 강조 / 두 문장으로 짧게"></textarea>`
      + `<p class="hint">${warn ? `${escHtml(warn)}<br>` : ''}AI에는 글과 프롬프트만 보냅니다(명렬의 학번·이름은 보내지 않음). 글 속에 적힌 이름은 그대로 가니 확인하세요. 원문에 없는 활동·결과물은 지어내지 않게 합니다. 실행하면 크레딧이 듭니다.${wiz ? '<br>결과를 보며 대화로 고치고 싶으면 왼쪽 아래 [<i class="ico-hat"></i>프롬프트 마법사]를 누르세요.' : ''}</p></div>`;
    $('modalOk').classList.add('ai-btn');
    let goWiz = false;
    const wb = wiz ? el('button', { type: 'button', class: 'wiz-btn modal-wiz', title: '이 원문으로 AI와 대화하며 결과를 고치고, 마음에 들면 스킬화해 프롬프트로 저장한 뒤 다른 학생에게도 적용합니다', text: '프롬프트 마법사',
      onclick: () => { goWiz = true; $('modalCancel').click(); } }) : null;
    if (wb) $('modalCancel').before(wb);
    // 반환: 취소면 null, 실행이면 { extra(추가 요구 사항), prompt(고른 프롬프트 id), kind }
    const shown = modal(html, true, true, 'AI 실행', '취소');
    confRowsMount(rows);
    const undrag = modalDrag($('modalBox'), [document.querySelector('#modalMsg .ai-drag'), document.querySelector('#modalMsg .ai-conf-title')]);
    const unhist = extraHistMount($('aiExtraHist'), $('aiExtra'));
    const exSel = $('aiExample');
    if (exSel) {
      const prev = () => { const e = exList.find((x) => x.id === exSel.value); $('aiExPrev').textContent = e ? `${e.text.slice(0, 110)}${e.text.length > 110 ? '…' : ''}` : exSel.value === 'none' ? '예시를 보내지 않습니다.' : '고른 프롬프트에 저장된 예시를 씁니다.'; };
      exSel.addEventListener('change', prev);
      prev();
    }
    const out = await shown.then((ok) => {
      if (!ok) return null;
      const example = $('aiExample') ? $('aiExample').value : '';
      if ($('aiExample') && ((cfg.example_pick || {})[exKey] || '') !== example) {
        cfg.example_pick = { ...(cfg.example_pick || {}), [exKey]: example };
        saveCfg({ example_pick: cfg.example_pick });
      }
      const tl = $('aiTitleLead');
      if (tl) titleLeadSet(tl.checked);
      extraHistAdd($('aiExtra') ? $('aiExtra').value : '');
      return { extra: ($('aiExtra') ? $('aiExtra').value : '').trim(), prompt: $('aiPrompt') ? $('aiPrompt').value : '', kind: kind || '', example, titleLead: !!(tl && tl.checked) };
    })
      .finally(() => { $('modalOk').classList.remove('ai-btn'); if (wb) wb.remove(); unhist(); undrag(); });
    if (goWiz) setTimeout(() => wiz(), 0);
    return out;
  }
  // '이번 추가 요구 사항' 최근 3개(사용자 지정 2026-12-15): 모든 AI 실행이 함께 씀, [AI 실행]을 누를 때만 남김(같은 글은 맨 앞으로).
  // 설정 파일(cfg.extra_hist)에 둔다 — 화면 저장소(localStorage)는 앱을 끄면 지워짐
  const extraHist = () => (Array.isArray(cfg.extra_hist) ? cfg.extra_hist.filter((x) => typeof x === 'string' && x.trim()).slice(0, 3) : []);
  function extraHistAdd(text) {
    const t = String(text || '').trim();
    if (!t) return;
    cfg.extra_hist = [t, ...extraHist().filter((x) => x !== t)].slice(0, 3);
    saveCfg({ extra_hist: cfg.extra_hist });
  }
  // 제목 줄 오른쪽 📋: 누르면 AI 실행 창 옆(오른쪽, 자리 없으면 왼쪽)에 최근 목록 상자. 글은 줄이지 않고 다 보이고, 고르면 칸을 그 글로 바꿈.
  // 기록이 없으면 흐린 버튼(누를 수 없음). 반환: 창을 닫을 때 부를 정리 함수
  function extraHistMount(slot, ta) {
    if (!slot || !ta) return () => {};
    const list = extraHist();
    const btn = el('button', { type: 'button', class: 'small extra-hist-btn', disabled: !list.length, 'aria-label': '최근 추가 요구 사항', 'aria-expanded': 'false',
      title: list.length ? `최근 추가 요구 사항 ${list.length}개에서 고르기` : '아직 쓴 추가 요구 사항이 없습니다', text: '📋' });
    slot.appendChild(btn);
    let pop = null;
    const place = () => {
      if (!pop) return;
      const b = $('modalBox').getBoundingClientRect(), gap = 12, MIN = 220;
      const rightRoom = window.innerWidth - 8 - b.right - gap, leftRoom = b.left - gap - 8;
      let W, left;
      if (rightRoom >= MIN) { W = Math.min(340, rightRoom); left = b.right + gap; } // 오른쪽 옆(자리만큼 줄여서)
      else if (leftRoom >= MIN) { W = Math.min(340, leftRoom); left = b.left - gap - W; } // 왼쪽 옆
      else { W = Math.min(340, window.innerWidth - 16); left = Math.max(8, window.innerWidth - 8 - W); } // 옆자리가 없으면 오른쪽 끝에 겹쳐서
      pop.style.left = `${left}px`; pop.style.width = `${W}px`;
      // 높이: '이번 추가 요구 사항' 줄 바로 옆(상자 제목이 그 줄과 같은 높이). 아래가 모자라면 위로 올림
      pop.style.maxHeight = `${window.innerHeight - 16}px`;
      const rowTop = btn.closest('.ai-extra-head').getBoundingClientRect().top;
      const top = Math.min(rowTop - 12, window.innerHeight - 8 - pop.offsetHeight);
      pop.style.top = `${Math.max(8, top)}px`;
    };
    const outside = (e) => { if (pop && !pop.contains(e.target) && e.target !== btn) close(); };
    function close() {
      if (!pop) return;
      pop.remove(); pop = null;
      btn.setAttribute('aria-expanded', 'false');
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('resize', place);
      window.removeEventListener('sgb-modal-move', place);
    }
    const pick = (t) => { ta.value = t; ta.dispatchEvent(new Event('input')); close(); ta.focus(); };
    btn.addEventListener('click', () => {
      if (pop) { close(); return; }
      pop = el('div', { class: 'extra-hist-pop', role: 'dialog', 'aria-label': '최근 추가 요구 사항' }, [el('div', { class: 'extra-hist-title', text: `최근 추가 요구 사항 ${list.length}개` }),
        ...list.map((t) => el('button', { type: 'button', class: 'extra-hist-item', text: t, onclick: () => pick(t) }))]);
      $('modal').appendChild(pop);
      place();
      btn.setAttribute('aria-expanded', 'true');
      document.addEventListener('pointerdown', outside, true);
      window.addEventListener('resize', place);
      window.addEventListener('sgb-modal-move', place);
    });
    return close;
  }
  // 확인 창 끌어서 옮기기(AI 실행 창, 사용자 지정 2026-12-15): handles를 잡고 끌면 box가 움직임. 화면 밖으로 다 나가지 않게, 닫으면 가운데로
  function modalDrag(box, handles) {
    let dx = 0, dy = 0;
    const hs = handles.filter(Boolean);
    const down = (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const sx = e.clientX - dx, sy = e.clientY - dy;
      const r0 = box.getBoundingClientRect(), bx = r0.left - dx, by = r0.top - dy; // 옮기기 전 자리
      const move = (ev) => {
        const keep = 60; // 창이 화면에 이만큼은 남게
        dx = Math.min(window.innerWidth - keep - bx, Math.max(keep - r0.width - bx, ev.clientX - sx));
        dy = Math.min(window.innerHeight - keep - by, Math.max(-by, ev.clientY - sy));
        box.style.transform = `translate(${dx}px, ${dy}px)`;
        window.dispatchEvent(new Event('sgb-modal-move'));
      };
      const up = () => { document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up); document.body.classList.remove('modal-dragging'); };
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
      document.body.classList.add('modal-dragging');
    };
    hs.forEach((h) => { h.classList.add('drag-handle'); h.addEventListener('pointerdown', down); });
    return () => { hs.forEach((h) => h.removeEventListener('pointerdown', down)); box.style.transform = ''; };
  }
  // onStop: [다음 건부터 중지](여러 건일 때), onCancel: [바로 중지](언제나)
  // o: { stopText, stopTitle, stopDone, wait, first } — OCR처럼 다른 문구가 필요할 때
  function aiProgress(title, total, onStop, onCancel, o) {
    o = o || {};
    let box = $('aiProg');
    if (!box) { box = el('div', { id: 'aiProg', class: 'ai-prog', hidden: true }); document.body.appendChild(box); }
    box.innerHTML = '';
    const t0 = Date.now();
    const count = el('div', { class: 'ai-prog-count', text: o.first || 'AI에 보내는 중…' });
    const time = el('b', { text: '0:00' });
    // 막대: 끝난 건(파랑)·실패(빨강)·지금 처리 중(빗금이 흐름). 위에 '처리 중 n건 / 전체 N'
    const segDone = el('span', { class: 'seg-done' }), segFail = el('span', { class: 'seg-fail' }), segCur = el('span', { class: 'seg-cur' });
    const bar = el('div', { class: 'ai-bar2' }, [segDone, segFail, segCur]);
    const barLabel = el('div', { class: 'ai-bar-label', text: `지금 처리 중 1 / 전체 ${total}` });
    const stopBtn = onStop ? el('button', { type: 'button', title: o.stopTitle || '지금 처리 중인 건은 끝까지 처리되고(결과·비용 유지), 남은 건은 실행하지 않습니다', text: o.stopText || '다음 건부터 중지',
      onclick: () => { stopBtn.disabled = true; stopBtn.textContent = o.stopDone || '중지 예약됨 — 처리 중인 건이 끝나면 멈춥니다'; onStop(); } }) : null;
    const cancelBtn = onCancel ? el('button', { type: 'button', class: 'btn-danger', title: '처리 중인 건도 바로 끊고 결과를 버립니다(저장하지 않음). 이미 나간 비용은 돌아오지 않습니다', text: '⏹ 바로 중지',
      onclick: () => { cancelBtn.disabled = true; if (stopBtn) stopBtn.disabled = true; cancelBtn.textContent = '중지하는 중…'; onCancel(); } }) : null;
    const result = el('div', { class: 'ai-prog-result' });
    const foot = el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), stopBtn, cancelBtn].filter(Boolean));
    const spin = el('div', { class: 'ai-spin' });
    // 도는 원 옆에 걸린 시간, 아래 안내는 노란 상자(사용자 지정 2026-11-25)
    const spinRow = el('div', { class: 'ai-spin-row' }, [spin, el('span', { class: 'ai-spin-time' }, ['걸린 시간 ', time])]);
    const wait = el('div', { class: 'ai-prog-wait' }, [o.wait || '멈춘 것이 아니니 기다려 주세요. AI 응답은 보통 수십 초, 느리면 몇 분 걸릴 수 있습니다.']);
    box.appendChild(el('div', { class: 'ai-prog-card', role: 'dialog', 'aria-live': 'polite' }, [el('h2', { text: title }), spinRow, count, barLabel, bar, wait, result, foot]));
    box.hidden = false;
    box.setAttribute('aria-modal', 'true');
    $('app').inert = true; $('sheet').inert = true; $('modal').inert = true; // 진행 중 배경 조작·단축키 막기
    box.tabIndex = -1;
    setTimeout(() => (stopBtn || cancelBtn || box).focus(), 30);
    const unblock = () => { $('app').inert = false; $('sheet').inert = false; $('modal').inert = false; };
    const tick = () => { const x = Math.floor((Date.now() - t0) / 1000); time.textContent = `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`; };
    const timer = setInterval(tick, 500);
    return {
      setTotal(n) { total = Math.max(1, n); },
      set(done, fail, label, running) {
        const run = running === undefined ? (done + fail < total ? 1 : 0) : running;
        count.textContent = total > 1 ? `완료 ${done}${fail ? ` / 실패 ${fail}` : ''}${label ? `\n지금: ${label}` : ''}` : `${o.first || 'AI에 보내는 중…'}${label ? ` (${label})` : ''}`;
        barLabel.textContent = total > 1 && run > 1 ? `동시에 ${run}건 처리 중 / 끝난 건 ${done + fail} / 전체 ${total}` : `지금 처리 중 ${Math.min(done + fail + 1, total)} / 전체 ${total}`;
        segDone.style.width = `${(done / total) * 100}%`;
        segFail.style.width = `${(fail / total) * 100}%`;
        segCur.style.width = `${(run / total) * 100}%`;
      },
      // 실패가 있거나 요약을 보여야 하면 창을 남기고 [확인]을 기다린다. 아니면 바로 닫는다.
      finish(errors, summary, ratio) {
        clearInterval(timer);
        tick();
        if (!errors.length && !summary) { box.hidden = true; unblock(); return Promise.resolve(); }
        spin.remove(); wait.remove();
        const handled = Math.round((ratio !== undefined ? ratio : 1) * total);
        segCur.style.width = '0';
        segFail.style.width = `${(errors.length / total) * 100}%`;
        segDone.style.width = `${(Math.max(handled - errors.length, 0) / total) * 100}%`;
        barLabel.textContent = `처리 ${handled} / 전체 ${total}`;
        count.textContent = summary || '끝났습니다.';
        if (errors.length) result.appendChild(el('div', { class: 'danger-text', text: `실패 ${errors.length}건\n${errors.join('\n')}` }));
        foot.innerHTML = '';
        return new Promise((resolve) => {
          const ok = el('button', { type: 'button', class: 'primary', text: '확인', onclick: () => { box.hidden = true; unblock(); resolve(); } });
          foot.append(el('span', { class: 'spacer' }), ok);
          setTimeout(() => ok.focus(), 50);
        });
      },
    };
  }
  // jobs: [{ label, run: () => api 결과 }] — api를 직접 불러 오류도 진행 창에서 모아 보여 준다.
  // remember=false: 고른 프롬프트를 작업별 기억값으로 저장하지 않는다(묶음마다 따로 기억하는 경우)
  async function aiRun({ title, rows, warn, jobs, summary, skipConfirm, before, after, extra, kind, prompt, remember, concurrency, wiz, example, titleLead }) {
    if (!skipConfirm) {
      const conf = await aiConfirm(title, rows, warn, kind, prompt, wiz);
      if (!conf) return null;
      extra = conf.extra;
      prompt = conf.prompt;
      example = conf.example;
      titleLead = conf.titleLead;
    }
    if (before && !(await before())) return null; // [AI 실행]을 누른 뒤에만 설정을 저장(취소하면 아무것도 바뀌지 않음)
    await api.ai_extra_set(extra || '', prompt || '', remember === false ? '' : kind || '', example || '', !!titleLead); // 이번 실행에만: 추가 요구 사항·고른 프롬프트·고른 예시·제목 넣어 시작(끝나면 지움)
    try { return await aiRunJobs({ title, jobs, summary, after, concurrency }); } finally { await api.ai_extra_set('', '', '', '', false); }
  }
  // 여러 건은 동시에 AI_PARALLEL건씩 보낸다(concurrency로 바꿈: 앞 결과를 보고 쓰는 작업은 1).
  // out.notRun: 끝내지 못한 건의 번호(중지·장애로 보내지 않았거나 바로 중지로 버린 건) — 이어서 돌릴 때 쓴다.
  const AI_PARALLEL = 8;
  async function aiRunJobs({ title, jobs, summary, after, concurrency }) {
    let stop = false, cancelled = false, cancelNow = null;
    const cancelWait = new Promise((res) => { cancelNow = res; });
    await api.ai_cancel_reset();
    const pg = aiProgress(title, jobs.length, jobs.length > 1 ? () => { stop = true; } : null,
      () => { stop = true; cancelled = true; api.ai_cancel(); cancelNow(); });
    const results = [];
    const errors = [];
    const state = jobs.map(() => 'wait'); // wait → run → ok / fail
    let done = 0, fail = 0, down = null, next = 0;
    const running = new Set();
    const show = () => pg.set(done, fail, jobs.length > 1 ? [...running].map((i) => jobs[i].label).filter(Boolean).slice(0, 3).join(', ') + (running.size > 3 ? ` 외 ${running.size - 3}건` : '') : jobs[0].label, running.size);
    const worker = async () => {
      while (!stop && next < jobs.length) {
        const i = next++;
        const j = jobs[i];
        state[i] = 'run'; running.add(i); show();
        let r;
        try { r = await j.run(); } catch (e) { r = { ok: false, error: String(e) }; }
        running.delete(i);
        if (cancelled) { state[i] = 'wait'; return; } // 바로 중지 뒤에 온 답은 세지 않는다(서버도 저장하지 않음)
        if (r && r.ok !== false) { state[i] = 'ok'; done += 1; results.push(r); setCredits(r); if (j.onDone) j.onDone(r); }
        else {
          state[i] = 'fail'; fail += 1; errors.push(`${j.label ? `${j.label}: ` : ''}${(r && r.error) || '처리하지 못했습니다.'}`); if (j.onFail) j.onFail(r);
          if (r && (r.code === 'service_down' || r.code === 'rate_limited')) { down = r.code; stop = true; } // 장애·속도 제한: 남은 건은 보내지 않는다
        }
        show();
      }
    };
    const n = Math.max(1, Math.min(concurrency || AI_PARALLEL, jobs.length));
    await Promise.race([Promise.all(Array.from({ length: n }, worker)), cancelWait]);
    const notRun = state.map((x, i) => (x === 'wait' || x === 'run' ? i : -1)).filter((i) => i >= 0);
    const out = { done, fail, stopped: stop, cancelled, skipped: notRun.length, notRun, results, errors };
    if (after) after(out);
    const msg = summary ? summary(out) : (cancelled ? `바로 중지했습니다. 완료 ${done}건${fail ? ` / 실패 ${fail}건` : ''}${notRun.length ? ` / 처리하지 않음 ${notRun.length}건(처리 중이던 건은 저장하지 않음)` : ''}`
      : jobs.length > 1 && (fail || stop) ? `완료 ${done}건 / 실패 ${fail}건${out.skipped ? ` / 중지로 건너뜀 ${out.skipped}건` : ''}` : '');
    await pg.finish(errors, msg, (done + fail) / jobs.length);
    if (down && !cancelled) await aiDownBox(down, out.skipped);
    return out;
  }
  // OpenRouter 장애(연결 실패·서버 오류)나 계속되는 속도 제한: 남은 건을 멈췄다고 알리고 상태 페이지를 열 수 있게
  async function aiDownBox(code, skipped) {
    const rest = skipped ? `<br>남은 ${skipped}건은 보내지 않았습니다(크레딧 쓰지 않음). 나중에 다시 실행하세요.` : '';
    const html = code === 'rate_limited'
      ? `<b>⚠ AI 요청이 너무 많아 잠시 막혔습니다(속도 제한).</b><br>잠시 뒤 다시 시도하거나, 위쪽 모델 선택에서 다른 모델(유료 모델 등)을 고르세요. 무료 모델은 제한이 큽니다.${rest}`
      : `<b>⚠ 지금 OpenRouter(AI 서비스)에 연결되지 않습니다.</b><br>OpenRouter 사이트에 장애가 있거나 학교 인터넷 연결이 끊겼을 수 있습니다. 인터넷이 되는지 확인하고, 아래 [OpenRouter 상태 보기]로 사이트 상태를 확인해 보세요.${rest}`;
    if (await modal(html, true, true, 'OpenRouter 상태 보기', '확인')) api.open_url('https://status.openrouter.ai');
  }
  const DROP_WARN = '후보가 3개 차 있으면 잠기지 않은 가장 오래된 후보가 지워집니다.';

  async function busyRun(btn, key, fn) {
    if (R.busy.has(key)) return null;
    R.busy.add(key);
    const old = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.classList.add('busy-btn'); btn.textContent = 'AI 작업 중'; }
    try { return await fn(); } finally {
      R.busy.delete(key);
      if (btn && btn.isConnected) { btn.disabled = false; btn.classList.remove('busy-btn'); btn.textContent = old; }
    }
  }

  async function loadSlots() {
    const r = await call('slots');
    if (!r) return false;
    // 세특은 1·2학기가 함께 있으면 2학기 과목이 먼저(다른 항목 자리는 그대로)
    const subj = r.slots.filter((x) => x.kind === 'subject');
    const ordered = [...subj.filter((x) => x.semester === 2), ...subj.filter((x) => x.semester !== 2)];
    R.slots = r.slots.map((x) => (x.kind === 'subject' ? ordered.shift() : x));
    return true;
  }
  function fillSlotSelect(sel, current, item) {
    sel.innerHTML = '';
    let lastSem = null;
    R.slots.filter((s) => !item || s.item === item).forEach((s) => sel.appendChild(el('option', { value: slotKey(s), text: s.label + (s.total ? '' : ' (명렬 없음)'), selected: current && slotKey(s) === current })));
    return lastSem;
  }

  // 현황판·다른 화면에서 들어올 때
  async function openRecords(gid, item, sno, filter) {
    if (!(await loadSlots())) return;
    const key = gid ? `${gid}:${item}` : (R.slot ? slotKey(R.slot) : (localStorage.getItem(recSlotKey()) || (R.slots[0] && slotKey(R.slots[0]))));
    R.slot = R.slots.find((s) => slotKey(s) === key) || R.slots[0] || null;
    R.sno = sno || null;
    R.filter = filter || '';
    R.selected.clear();
    showPanel('records');
  }
  const recSlotKey = () => `sgb_rec_slot_${ys.year}`;
  async function renderRecordsPanel() {
    if (!R.slots.length && !(await loadSlots())) return;
    if (!R.slot) { const k = localStorage.getItem(recSlotKey()); R.slot = R.slots.find((s) => slotKey(s) === k) || R.slots[0] || null; }
    if (R.slot) localStorage.setItem(recSlotKey(), slotKey(R.slot));
    // 항목 콤보박스: 메뉴에서 고른 항목(세특·동아리)의 담당만. 담임 항목은 고를 것이 없어 숨김
    fillSlotSelect($('recSlot'), R.slot && slotKey(R.slot), R.slot && R.slot.item);
    $('recSlot').parentElement.hidden = !R.slot || !['subject', 'club'].includes(R.slot.item);
    markNav();
    fillModelSelect($('recModel'));
    if (!R.slot) {
      $('recList').innerHTML = ''; $('recFinal').innerHTML = '';
      $('recRecords').innerHTML = '';
      unfoldEmpty();
      updateRecTools();
      $('recRecords').appendChild(el('div', { class: 'empty-state' }, [el('p', { text: '담당이 없습니다.\n명렬 / 담당 관리에서 먼저 추가하세요.' }), el('button', { type: 'button', class: 'primary', text: '명렬 / 담당 관리', onclick: () => showPanel('roster') })]));
      return;
    }
    await loadSlotStudents();
  }
  // 공통 일괄 버튼(이 항목 전체)
  function updateRecTools() {
    const off = !R.slot || !!ys.archived || !(R.students || []).length;
    $('recToolsLabel').textContent = R.slot ? `${String(R.slot.label).replace(/\s*·\s*/g, ' / ')} 전체 작업` : '이 항목 전체 작업'; // 이 줄은 가운데 점 대신 슬래시
    ['recBulkRecord', 'recBulkExisting', 'recBulkFinal', 'recBasisGen', 'recBulkClose', 'recJoinBulk', 'recTraitBulk', 'recTraitTpl', 'recTraitImp'].forEach((id) => { $(id).disabled = off; });
    ['recTraitBulk', 'recTraitTpl', 'recTraitImp'].forEach((id) => { $(id).hidden = !R.slot || R.slot.item !== 'behavior'; });
    const bg = $('recBasisGen');
    bg.hidden = !R.slot || !BASIS_ITEMS.includes(R.slot.item);
    if (R.slot) { bg.textContent = `${basisRo(R.slot.item)} 여러 명 생성`; bg.title = `미입력자를 모으거나 체크한 학생만, 학생관찰기록 없이 ${basisWord(R.slot.item)}만으로 후보를 만듭니다`; }
  }
  let slotReq = 0;
  async function loadSlotStudents() {
    const req = ++slotReq;
    const key = slotKey(R.slot);
    const r = await call('slot_view', R.slot.group_id, R.slot.item);
    if (!r || req !== slotReq || !R.slot || slotKey(R.slot) !== key) return;
    R.students = r.students;
    R.target = r.target;
    updateRecTools();
    if (!R.students.length) {
      R.sno = null;
      renderStudentList();
      $('recStudentHead').textContent = '';
      $('recFinal').innerHTML = '';
      $('recRecords').innerHTML = '';
      unfoldEmpty();
      updateRecTools();
      $('recRecords').appendChild(el('div', { class: 'empty-state' }, [el('p', { text: '이 담당의 명렬이 없습니다.' }), el('button', { type: 'button', class: 'primary', text: '명렬 등록', onclick: () => { rosterSel = R.slot.group_id; showPanel('roster'); } })]));
      return;
    }
    const visible = filteredStudents();
    if (!R.sno || !R.students.find((s) => s.student_no === R.sno)) R.sno = (visible[0] || R.students[0]).student_no;
    renderStudentList();
    await loadStudent();
  }
  // 학생 묶음: 선택과목에 수업이 지정돼 있으면 수업끼리, 아니면 학년-반끼리
  function bySection() { return R.slot && R.slot.kind === 'subject' && R.students.some((s) => s.section); }
  function groupOf(s) {
    if (bySection()) return { key: `s:${s.section || ''}`, label: s.section || '수업 미지정', order: s.section ? `0${s.section}` : '1' };
    if (!s.grade || !s.class_no) return { key: 'c:-', label: '반 정보 없음', order: '9' };
    return { key: `c:${s.grade}-${s.class_no}`, label: `${s.grade}학년 ${s.class_no}반`, order: `0${String(s.grade).padStart(2, '0')}${String(s.class_no).padStart(3, '0')}` };
  }
  function filteredStudents() {
    const q = R.search.trim();
    return R.students.filter((s) => (!R.filter || s.status === R.filter || (R.filter === 'stale' && s.stale)) && (!q || s.name.includes(q) || s.student_no.includes(q) || (s.section || '').includes(q) || groupOf(s).label.includes(q)))
      .sort((a, b) => groupOf(a).order.localeCompare(groupOf(b).order, 'ko', { numeric: true }) || (b.active - a.active) || a.student_no.localeCompare(b.student_no));
  }
  function renderStudentList() {
    const out = $('recList');
    const keepTop = out.scrollTop; // 다시 그려도 보던 자리 그대로(최종안 수정·버튼마다 목록이 아래로 밀린다는 제보, v0.31)
    // 비우지 않고 조각에 쌓아 한 번에 바꿈: 비우는 순간 높이가 0이 되어 맨 아래에서 한 칸 밀리던 것(v1.1.9 제보)
    const box = document.createDocumentFragment();
    const search = el('input', { type: 'text', class: 'search', placeholder: '이름·학번 찾기', value: R.search, oninput: debounce((e) => { R.search = e.target.value; renderStudentList(); }, 200) });
    const filter = el('select', { onchange: (e) => { R.filter = e.target.value; renderStudentList(); } }, [
      el('option', { value: '', text: '전체 상태' }),
      ...Object.entries(STATUS).map(([k, v]) => el('option', { value: k, text: `${v.icon} ${v.text}`, selected: R.filter === k })),
      el('option', { value: 'stale', text: '! 채택 후 기록 변경', selected: R.filter === 'stale' }),
    ]);
    box.append(statBox(), search, filter);
    const list = filteredStudents();
    // 묶음마다 제목(접기). 검색·필터 중에는 맞는 학생이 있는 묶음을 펼쳐 보인다.
    const narrowing = !!(R.search.trim() || R.filter);
    const groups = [];
    list.forEach((s) => {
      const gk = groupOf(s);
      let gr = groups.find((x) => x.key === gk.key);
      if (!gr) { gr = { ...gk, items: [] }; groups.push(gr); }
      gr.items.push(s);
    });
    groups.forEach((gr) => {
      const fk = `stu:${R.slot.group_id}:${gr.key}`;
      const folded = !narrowing && !!fold[fk];
      const all = R.students.filter((s) => groupOf(s).key === gr.key && s.active);
      const done = all.filter((s) => s.status === 'closed').length;
      const holder = el('div', { class: 'stu-group' + (folded ? ' folded' : ''), style: `--gc:${groupColor(gr.key)}` });
      const head = el('button', { type: 'button', class: 'stu-group-head', 'aria-expanded': folded ? 'false' : 'true', disabled: narrowing,
        title: narrowing ? '검색·필터 중에는 모두 펼쳐 보입니다' : folded ? '펼치기' : '접기',
        onclick: () => { setFold(fk, !folded); renderStudentList(); } }, [el('span', { class: 'g-name' }, [narrowing ? '• ' : chev(!folded), gr.label]), el('span', { class: 'cnt', text: `전체 ${all.length}명 / 마감 ${done}명` })]);
      holder.appendChild(head);
      box.appendChild(holder);
      if (folded) return;
      gr.items.forEach((s) => renderStu(holder, s));
    });
    function renderStu(parent, s) {
      const st = STATUS[s.status] || STATUS.none;
      parent.appendChild(el('button', { type: 'button', class: 'stu' + (s.student_no === R.sno ? ' active' : '') + (s.active ? '' : ' inactive'), 'data-sno': s.student_no, title: st.text, onclick: async () => { if (s.student_no !== R.sno && !(await leaveOk())) return; R.sno = s.student_no; R.selected.clear(); markActiveStudent(); loadStudent(); } }, [
        stIco(st, st.cls), el('span', { class: 'no', text: s.student_no }), el('span', { class: 'nm', text: s.name, title: s.name }),
        el('span', { class: 'cnt', title: `확정 기록 ${s.confirmed || 0}건 / 전체 기록 ${s.records || 0}건`, text: (s.stale ? '! ' : '') + (s.records ? `${s.confirmed || 0}/${s.records}` : '') + (s.active ? '' : ' 비활성') }),
      ]));
    }
    if (!list.length) box.appendChild(el('p', { class: 'muted', text: '조건에 맞는 학생이 없습니다.' }));
    out.replaceChildren(box);
    out.scrollTop = keepTop;
  }
  // 학생을 고를 때는 목록을 다시 그리지 않고 고른 표시만 옮김(맨 아래에서 누르면 한 칸 밀리던 것, v1.1.9 제보)
  function markActiveStudent() {
    $('recList').querySelectorAll('.stu').forEach((b) => b.classList.toggle('active', b.dataset.sno === R.sno));
  }
  // 묶음 색: 반·수업 이름으로 정해 화면이 바뀌어도 같은 색
  // 원색 계열(진하게). 머리 칸은 이 색으로 채우고 흰 글자를 쓰므로 흰 글자가 잘 읽히는 진하기로 둔다
  const GROUP_COLORS = ['#e03131', '#1c7ed6', '#2f9e44', '#e8590c', '#c2255c', '#0c8599']; // 보라는 AI 전용이라 쓰지 않음
  function groupColor(key) { let h = 0; for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return GROUP_COLORS[h % GROUP_COLORS.length]; }
  // 맨 위 통계 상자: 담당 전체(검색·필터와 관계없이). 숫자를 누르면 그 상태로 거른다.
  function statBox() {
    const act = R.students.filter((s) => s.active);
    const n = (k) => act.filter((s) => s.status === k).length;
    const done = n('closed');
    const pct = act.length ? Math.round((done / act.length) * 100) : 0;
    const chip = (k, label) => el('button', { type: 'button', class: `stat-chip ${STATUS[k].cls}${R.filter === k ? ' on' : ''}`, title: `${label}만 보기`,
      onclick: () => { R.filter = R.filter === k ? '' : k; renderStudentList(); } }, [el('span', { class: 'st-lbl' }, [stIco(STATUS[k]), label]), el('b', { text: String(n(k)) })]);
    return el('div', { class: 'stat-box' }, [
      el('div', { class: 'stat-count', title: `마감 ${pct}%` }, [el('span', { class: 'stat-label', text: '마감' }), el('b', { class: 'stat-big', text: `${done}` }), el('span', { class: 'stat-unit', text: '명' }),
        el('span', { class: 'stat-sep', text: '/' }), el('b', { class: 'stat-big stat-all', text: `${act.length}` }), el('span', { class: 'stat-unit', text: '명' })]),
      el('div', { class: 'stat-bar' }, [el('span', { style: `width:${pct}%` })]),
      el('div', { class: 'stat-chips' }, [chip('closed', '마감'), chip('final', '최종안'), chip('progress', '입력 중'), chip('none', '기록 없음')]),
      el('div', { class: 'stat-scope', text: `담당 전체 기준${R.students.length > act.length ? ` / 비활성 ${R.students.length - act.length}명 제외` : ''}${R.search.trim() ? ` / 검색어 '${R.search.trim()}' 적용 중(아래 목록 ${filteredStudents().length}명)` : ''}` }),
    ]);
  }
  async function moveStudent(step) {
    const list = filteredStudents();
    const i = list.findIndex((s) => s.student_no === R.sno);
    const next = list[i + step];
    if (!next) { toast(step > 0 ? '마지막 학생입니다.' : '첫 학생입니다.'); return; }
    if (!(await leaveOk())) return;
    R.sno = next.student_no;
    R.selected.clear();
    markActiveStudent();
    loadStudent();
  }
  let studentReq = 0;
  async function loadStudent(keepScroll) {
    if (!R.sno) return;
    if (!(await flushFinal())) { toast(SAVE_FAIL_MSG, 5000); return; }
    const scroll = [$('recRecords').scrollTop, $('recFinal').scrollTop, $('recMain').scrollTop];
    const req = ++studentReq;
    const ctx = { year: ys.year, gid: R.slot.group_id, item: R.slot.item, sno: R.sno };
    const r = await call('student_view', ctx.gid, ctx.item, ctx.sno);
    if (!r || req !== studentReq || ctx.year !== ys.year || !R.slot || ctx.gid !== R.slot.group_id || ctx.item !== R.slot.item || ctx.sno !== R.sno) return;
    R.view = r;
    R.viewCtx = ctx;
    R.target = r.target; // 1·2학기 합산 과목은 학생마다 목표가 다르다
    const st = R.students.find((s) => s.student_no === R.sno);
    const before = st ? `${st.status}|${st.records}|${st.confirmed}` : '';
    const stInfo = STATUS[(r.final && r.final.closed) ? 'closed' : r.final ? 'final' : (r.records.length || r.results.length) ? 'progress' : 'none'];
    if (st) {
      st.status = (r.final && r.final.closed) ? 'closed' : r.final ? 'final' : (r.records.length || r.results.length) ? 'progress' : 'none';
      st.records = r.records.length; // 목록의 '확정/전체' 건수도 새로 읽은 기록으로
      st.confirmed = r.records.filter((x) => x.confirmed).length;
    }
    $('recStudentHead').innerHTML = '';
    $('recStudentHead').append(`${r.student.student_no} ${r.student.name} `, stBadge(Object.keys(STATUS).find((k) => STATUS[k] === stInfo)),
      r.student.active ? '' : el('span', { class: 'tag', text: '비활성' }), r.student.level ? el('span', { class: 'tag', text: `성취수준 ${r.student.level}` }) : '');
    $('crumb').textContent = `${ys.year}학년도 › 항목별 기록 › ${R.slot.label} › ${r.student.name}`;
    if (R.slot.item === 'behavior' && !TD) await traitDict();
    renderRecords();
    renderFinal();
    // 좁은 창 탭: 학생을 새로 열면 다음 단계가 있는 쪽을 보여 주고, 같은 학생을 다시 그릴 때는 보던 탭을 둔다
    if (!keepScroll) setRecTab(['join', 'close'].includes(recNext()) ? 'final' : 'records');
    else setRecTab($('recMain').dataset.tab);
    if (keepScroll) { $('recRecords').scrollTop = scroll[0]; $('recFinal').scrollTop = scroll[1]; $('recMain').scrollTop = scroll[2]; }
    // 목록은 상태·건수가 바뀐 때만 다시 그림(그대로면 고른 표시만)
    if (!st || before !== `${st.status}|${st.records}|${st.confirmed}`) renderStudentList(); else markActiveStudent();
  }
  // 최종안 직접 수정: 쉬면 자동 저장, 학생·화면을 바꾸기 전에도 저장
  // 저장은 한 줄로 세워 차례대로 한다(늦게 끝난 저장이 새 글을 덮어쓰지 않게).
  // 채택·마감도 같은 줄에서 앞선 저장이 끝난 뒤에 한다.
  let finalDraft = null;
  let finalChain = Promise.resolve();
  let finalBusy = 0;
  const finalAutoSave = debounce(() => flushFinal(), 900);
  function finalSerial(fn) {
    finalBusy += 1;
    const p = finalChain.then(fn);
    finalChain = p.then(() => {}, () => {}).then(() => { finalBusy -= 1; });
    return p;
  }
  function draftDirty() {
    const d = finalDraft;
    return finalBusy > 0 || !!(d && !d.dead && d.ta.value.trim() !== (d.saved || '').trim());
  }
  async function doFlushFinal() {
    const d = finalDraft;
    if (!d || d.dead) return true;
    const text = d.ta.value;
    if (text.trim() === (d.saved || '').trim()) { if (d.state && d.state.textContent === '저장 중…') d.state.textContent = ''; return true; }
    const r = await call('edit_final', d.ctx.gid, d.ctx.item, d.ctx.sno, text, d.ctx.year);
    if (!r) { if (d.state) d.state.textContent = '저장 안 됨'; markSaveFailed(); return false; }
    d.saved = text;
    markSaved();
    if (d.state && d.state.isConnected) d.state.textContent = d.ta.value === text ? '저장됨' : '저장 중…';
    if (d.onSaved) d.onSaved(text);
    return true;
  }
  function flushFinal() { return finalSerial(doFlushFinal); }
  // 최종안을 먼저 저장하고, 같은 줄에서 최종안을 바꾸는 작업(채택·마감)을 한다. 성공하면 이 초안은 끝.
  function afterFinalSaved(fn) {
    return finalSerial(async () => {
      if (!(await doFlushFinal())) return null;
      const d = finalDraft;
      if (d) d.ta.disabled = true;
      const r = await fn();
      if (d) { if (r) d.dead = true; else d.ta.disabled = d.ro; }
      return r;
    });
  }
  // 칸 접기(학생관찰기록·최종안·후보): 접은 상태는 기억해 둔다
  const FOLD_KEY = 'sgb.fold';
  const fold = (() => { try { return JSON.parse(localStorage.getItem(FOLD_KEY) || '{}') || {}; } catch (e) { return {}; } })();
  // 최종안 칸은 '최종안'과 '후보'를 따로 접는다. 둘 다 접으면 칸 전체가 막대(제목은 늘 보임).
  // 최종안 칸 전체 접기는 오른쪽 위 «로만. 안쪽 구역(최종안·확정 기록·후보) ▾는 그 구역만 접는다
  const syncFinalCol = () => $('recFinal').classList.remove('folded-all');
  function setFold(key, v) {
    fold[key] = v;
    try { localStorage.setItem(FOLD_KEY, JSON.stringify(fold)); } catch (e) { /* 무시 */ }
  }
  function foldBtn(key, target, label) {
    const txt = () => [chev(!fold[key]), label];
    const b = el('button', { type: 'button', class: 'fold-btn', title: fold[key] ? '펼치기' : '접기', 'aria-expanded': fold[key] ? 'false' : 'true' }, txt());
    const apply = () => {
      target.classList.toggle('folded', !!fold[key]);
      b.replaceChildren(...txt());
      b.title = fold[key] ? '펼치기' : '접기';
      b.setAttribute('aria-expanded', fold[key] ? 'false' : 'true');
      syncFinalCol();
    };
    apply();
    b.addEventListener('click', () => { setFold(key, !fold[key]); apply(); });
    return b;
  }
  // 항목별 기록 세 칸(학생 목록·기록·최종안) 접기: 칸 오른쪽 위 «로 접으면 얇은 세로 띠, 띠를 누르면 다시 펼침. 상태는 기억.
  // 좁은 창(기록·최종안이 탭)에서는 기록·최종안 접기는 쓰지 않는다(탭이 대신함)
  const COLS = { list: ['recList', '학생 목록'], rec: ['recRecords', '기록'], final: ['recFinal', '최종안'] };
  const NARROW_MQ = window.matchMedia('(max-aspect-ratio: 1/1), (max-width: 1180px)');
  const colOff = (k) => !!fold['col_' + k];
  function applyCols() {
    const b = $('recBody');
    b.classList.toggle('col-list-off', colOff('list'));
    ['rec', 'final'].forEach((k) => b.classList.toggle(`col-${k}-off`, colOff(k) && !NARROW_MQ.matches));
  }
  function toggleCol(k) {
    if (!colOff(k) && k !== 'list' && colOff(k === 'rec' ? 'final' : 'rec')) { toast('기록과 최종안 중 한 칸은 펼쳐 둡니다.'); return; }
    setFold('col_' + k, !colOff(k));
    applyCols();
  }
  function ensureColCtl(k) {
    const [id, label] = COLS[k];
    const box = $(id);
    if (!box.querySelector(':scope > .col-strip')) {
      box.appendChild(el('button', { type: 'button', class: 'col-strip', title: `${label} 칸 펼치기`, onclick: () => toggleCol(k) }, [el('span', { text: label }), el('b', { text: '»' })]));
    }
    if (!box.querySelector('.col-fold')) {
      const btn = el('button', { type: 'button', class: 'col-fold', title: `${label} 칸 접기(화면을 넓게)`, 'aria-label': `${label} 칸 접기`, text: '«', onclick: () => toggleCol(k) });
      const t = k === 'list' ? null : box.querySelector('.sec-title');
      if (t) t.appendChild(btn);
      else box.prepend(el('div', { class: 'col-head' }, [el('b', { text: k === 'list' ? label : '' }), el('span', { class: 'spacer' }), btn]));
    }
  }
  Object.keys(COLS).forEach((k) => {
    let q = 0;
    new MutationObserver(() => { if (!q) q = requestAnimationFrame(() => { q = 0; ensureColCtl(k); }); }).observe($(COLS[k][0]), { childList: true });
  });
  NARROW_MQ.addEventListener('change', applyCols);
  applyCols();
  // 새 후보가 생기면 후보 칸을 펼쳐 보이게
  // 좁은 창(기록·최종안이 위아래로 쌓일 때)에서 한 번에 한 영역만 크게 보이는 탭. 넓은 창에서는 탭이 숨고 두 영역이 함께 보인다
  function setRecTab(tab) {
    const t = tab === 'final' ? 'final' : 'records';
    $('recMain').dataset.tab = t;
    const nx = recNext();
    $('recTabs').querySelectorAll('[data-rtab]').forEach((b) => {
      const on = b.dataset.rtab === t;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.classList.toggle('has-next', b.dataset.rtab === (['join', 'close'].includes(nx) ? 'final' : nx === 'ai' ? 'records' : ''));
    });
  }
  $('recTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-rtab]'); if (b) setRecTab(b.dataset.rtab); });
  function revealResults() { if (fold.results) setFold('results', false); }
  function unfoldEmpty() { ['recRecords', 'recFinal'].forEach((id) => $(id).classList.remove('folded', 'folded-all')); }
  const closedNow = () => !!(R.view && R.view.final && R.view.final.closed) || !!ys.archived;
  // 2학기 합산 과목에서 1학기가 합산을 다 쓰면 AI 종합·다듬기·생성을 미리 막는다
  const pairFull = () => { const p = R.view && R.view.pair; return !!(p && p.role === 'second' && p.remain !== null && p.remain !== undefined && p.remain <= 0); };
  const PAIR_FULL_TIP = '1학기 최종안이 합산 바이트를 이미 다 써서 AI로 쓸 수 없습니다. 1학기 최종안을 줄이거나 합산을 바꾸세요.';

  // 이 학생에서 지금 누를 단계(보라 채움 버튼 하나): 'ai' 확정 기록·최종안 없음 → 'join' 확정 기록 있음 → 'close' 최종안 있음 → '' 마감
  function recNext() {
    const v = R.view;
    if (!v) return '';
    const f = v.final;
    if (f && f.closed) return '';
    if (f && String(f.text || '').trim()) return 'close';
    return v.records.some((r) => r.confirmed) ? 'join' : 'ai';
  }
  // 'ai' 단계에서 채울 AI 변환 버튼: 행특은 설계 카드, 나머지는 확정 안 된 첫 기록
  function recNextAiId() {
    if (recNext() !== 'ai') return null;
    if (R.slot.item === 'behavior') return 'trait';
    const r = R.view.records.find((x) => x.kind !== 'trait' && !x.confirmed && String(x.orig || '').trim());
    return r ? r.id : null;
  }
  function renderRecords() {
    const box = $('recRecords');
    box.innerHTML = '';
    const v0 = R.view;
    const trait = v0.records.find((r) => r.kind === 'trait') || null;
    const v = { ...v0, records: v0.records.filter((r) => r.kind !== 'trait') }; // 행특 설계 카드는 따로(맨 위)
    const locked = closedNow();
    const nConf = v.records.filter((r) => r.confirmed).length;
    box.classList.remove('folded'); // 기록 칸 접기는 오른쪽 위 «로만(예전 ▾ 접기 상태가 남아 있어도 펼침)
    const head = el('div', { class: 'sec-title' }, [el('span', { class: 'sec-label', text: `${v.student.name} 기록 ${v.records.length}건 / 확정 ${nConf}건` }), el('span', { class: 'spacer' }),
      (() => { const m = menuBox('+ 기록 ▾', [
        el('button', { type: 'button', class: 'primary', disabled: locked, text: '+ 학생관찰기록', onclick: () => recordForm(null, 'record') }),
        el('button', { type: 'button', disabled: locked, text: '이미 쓴 생기부 넣기', onclick: () => recordForm(null, 'existing') }),
        BASIS_ITEMS.includes(R.slot.item) ? el('button', { type: 'button', disabled: locked, class: 'ai-btn', title: `학생관찰기록 없이 ${basisWord(R.slot.item)}만으로 이 학생의 후보를 만듭니다`, text: `${basisWord(R.slot.item)}만으로 생성`, onclick: () => openBasisGen(R.sno) }) : null,
      ], '학생관찰기록·이미 쓴 생기부·기준 자료로 생성'); m.classList.add('add-menu'); return m; })(),
    ]);
    box.appendChild(head);
    if (locked && !ys.archived) box.appendChild(el('div', { class: 'stale', text: '■ 마감된 항목입니다. 고치려면 오른쪽 [마감 해제]를 누르세요.' }));
    if (R.slot.item === 'behavior') box.appendChild(traitCard(trait, locked || !!ys.archived));
    const sel = [...R.selected].filter((id) => v.records.some((r) => r.id === id));
    R.selected = new Set(sel);
    box.appendChild(el('div', { class: 'toolbar' }, [
      el('label', { class: 'inline', style: 'margin:0' }, [el('input', { type: 'checkbox', checked: sel.length && sel.length === v.records.length, onchange: (e) => { R.selected = new Set(e.target.checked ? v.records.map((r) => r.id) : []); renderRecords(); } }), '전체 선택']),
      el('span', { class: 'muted', text: `선택 ${sel.length}건` }),
      (() => { const recs = v.records.filter((r) => R.selected.has(r.id) && r.kind !== 'existing'); return el('button', { type: 'button', class: 'ai-btn', disabled: locked || !recs.length, title: '고른 학생관찰기록의 원문을 한꺼번에 AI로 변환해 각 기록의 결과 묶음에 더합니다(기존 완성문은 카드에서 한 건씩)', text: `선택 기록 AI 변환 (${recs.length})`, onclick: (e) => aiRecords(recs, e.currentTarget) }); })(),
      (() => { const yet = v.records.filter((r) => !r.confirmed && !r.bundle.length); return menuBox('일괄 작업 ▾', [
        el('button', { type: 'button', class: 'small', disabled: !yet.length, title: '확정 전이고 변환 결과도 없는 기록만 고릅니다', text: `변환 안 한 기록만 고르기 (${yet.length})`, onclick: () => { R.selected = new Set(yet.map((r) => r.id)); renderRecords(); } }),
        el('button', { type: 'button', class: 'small', disabled: locked || !sel.length, text: '태그 일괄 지정', onclick: bulkTag }),
        el('button', { type: 'button', class: 'small', disabled: locked || !sel.length, text: '다른 항목으로 이동', onclick: () => openMove(v.records.filter((r) => R.selected.has(r.id))) }),
      ], '고르기·태그·이동'); })(),
    ]));
    if (!v.records.length) {
      box.appendChild(el('div', { class: 'empty-state' }, [el('p', { text: R.slot.item === 'behavior' ? '관찰기록은 아직 없습니다.\n위 🧩 행특 설계 카드만으로도 만들 수 있습니다.' : '아직 기록이 없습니다.' }), BASIS_ITEMS.includes(R.slot.item) ? el('button', { type: 'button', class: 'primary ai-btn', disabled: locked, text: `기록 없이 ${basisWord(R.slot.item)}만으로 생성`, onclick: () => openBasisGen(R.sno) }) : null, el('p', { class: 'hint', text: '[+ 학생관찰기록]으로 활동을 하나씩 쌓거나, 이미 쓴 생기부를 넣어 다듬을 수 있습니다. 여러 학생의 엑셀 자료는 자료 Inbox에서 학생별로 나눠 한 번에 보낼 수 있습니다.' })]));
      return;
    }
    // 기록 순서: ⠿ 끌기·▲▼ (종합할 때 AI에 보내는 순서)
    const cards = v.records.map((r) => ({ id: r.id, el: recordCard(r, locked) }));
    const ctx = { gid: R.slot.group_id, item: R.slot.item, sno: R.sno };
    const handle = sortable(cards, async (ids) => { if (await mutate('reorder_records', ctx.gid, ctx.item, ctx.sno, ids)) loadStudent(true); }, locked || v.records.length < 2);
    cards.forEach((c) => { c.el.querySelector('.rcard-head').prepend(handle(c.id)); box.appendChild(c.el); });
  }
  function sourceLabel(src) {
    src = src || '';
    if (src.startsWith('inbox:')) return 'Inbox에서';
    if (src.startsWith('moved:')) return `${ITEM_LABELS[src.split(':')[1]] || '다른 항목'}에서 이동`;
    return { manual: '직접 입력', existing: '이미 쓴 생기부', 'existing-bulk': '일괄 넣기', 'record-bulk': '일괄 입력' }[src] || '직접 입력';
  }
  function candInfo(cd) {
    alertBox(`작업: ${OP_LABEL[cd.op] || (typeof BUNDLE_OP !== 'undefined' && BUNDLE_OP[cd.op]) || cd.op}\n모델: ${cd.meta.model || '-'}${cd.meta.prompt_name ? `\n프롬프트: ${cd.meta.prompt_name}` : ''}${cd.meta.extra ? `\n추가 요구 사항: ${cd.meta.extra}` : ''}${cd.meta.title_lead ? '\n제목 넣어 시작: 예' : ''}\n만든 때: ${cd.created_at}\n비용: ${fmtCredit(cd.cost)} 크레딧${cd.meta.ratios ? `\n비율: ${cd.meta.ratios.join(' / ')}%` : ''}${cd.meta.record_ids ? `\n근거 기록: ${cd.meta.record_ids.length}건` : ''}${cd.meta.level ? `\n성취수준: ${cd.meta.level}` : ''}\n\n[지침]\n${cd.meta.prompt || '-'}${cd.meta.example ? `\n\n[예시]\n${cd.meta.example}` : ''}${cd.meta.standards_text ? `\n\n[쓴 성취기준]\n${cd.meta.standards_text}` : ''}`);
  }
  // 버튼 묶음 메뉴(▾·⋯): 펼치면 아래로. 안의 버튼을 누르거나 바깥을 누르면 닫힌다(bind의 문서 클릭)
  function menuBox(label, items, title) {
    const list = items.filter(Boolean);
    if (!list.length) return null;
    return el('details', { class: 'opt-menu menu-down' + (label === '⋯' ? ' dots-menu' : '') }, [el('summary', { text: label, title: title || '' }), el('div', { class: 'opt-list' }, list)]); // ⋯ 메뉴는 옆의 작은 버튼([수정] 등)과 같은 크기
  }
  // 태그 색 칩 메뉴: 지금 태그를 색 칩으로 보여 주고, 누르면 색 칩 목록에서 하나를 고른다(태그 = 한 묶음)
  function tagChipMenu(cur, tags, onPick, opt) {
    opt = opt || {};
    const names = new Map((tags || []).map((t) => [t.id, t.name]));
    const face = opt.label ? el('span', { class: opt.button ? 'btn-face' : 'tag tag-face', text: opt.label })
      : cur ? el('span', { class: 'tag tag-face' + tagC(cur), text: `● ${names.get(cur) || '(지운 태그)'} ▾` }) : el('span', { class: 'tag tag-face', text: '태그 없음 ▾' });
    const list = (tags || []).map((t) => el('button', { type: 'button', class: 'tag tag-pick' + tagC(t.id) + (t.id === cur ? ' cur' : ''), text: `● ${t.name}${t.id === cur ? ' ✔' : ''}`, onclick: () => onPick(t.id, t.name) }));
    if (opt.none) list.push(el('button', { type: 'button', class: 'tag tag-pick' + (!cur ? ' cur' : ''), text: `태그 없음${!cur ? ' ✔' : ''}`, onclick: () => onPick(0, '태그 없음') }));
    const d = el('details', { class: 'opt-menu menu-down tag-menu' + (opt.button ? ' btn-menu' : '') }, [el('summary', { title: opt.title || '눌러서 태그 고르기' }, [face]), el('div', { class: 'opt-list tag-list' }, list)]);
    if (opt.disabled) d.addEventListener('toggle', () => { d.open = false; });
    return d;
  }
  // ---------- v0.19: 기록 = 원문 + 결과 묶음(항목별·태그 변환 공유), 기록 확정 ----------
  // BO.open: 결과 묶음을 펼친 기록, BO.more: '이전 n개 더 보기'를 연 기록, BO.drafts: [직접 작성] 칸
  const BO = { open: new Set(), more: new Set(), drafts: {} };
  let activeDraft = null; // 고른 글을 넣을 [직접 작성] 칸(없으면 최종안)
  const BUNDLE_OP = { trait: '🧩 행특 생성', chat: '💬 대화 결과', refine: '📝 AI 정제', polish: '📝 AI 다듬기', draft: '✍ 직접 작성', prev: '↩ 이전 확정본', prev_applied: '↩ 이전 반영본', tag_trial: '🔖 태그 시험', tag_bulk: '🔖 태그 일괄', orig: '📄 원문' };
  const bundleLabel = (b) => (b.label && b.op !== 'draft' ? `↩ ${b.label}` : BUNDLE_OP[b.op] || b.op) + (b.src === 'tag' && b.meta && b.meta.tag_name ? ` / ${b.meta.tag_name}` : '');
  const recText = (r) => (r.confirmed ? r.content : r.orig); // 지금 이 기록을 대표하는 글
  // AI 결과 아래 작은 글씨: 쓴 모델(짧게)·프롬프트 이름
  const modelShort = (m) => String(m || '').replace(/^\d+번\s*·\s*/, '').split('/').pop().replace(/:(free|beta|online|nitro|floor|extended)$/, '');
  function aiSrcLine(b) {
    const m = (b && b.meta) || {};
    if (!m.model) return null;
    const pn = m.prompt_name || (b.op === 'chat' ? '💬 마법사 Chat' : b.src === 'tag' ? `예전 태그 '${m.tag_name || ''}' 설정` : '');
    return el('div', { class: 'ai-src', title: `모델: ${m.model}${pn ? `\n프롬프트: ${pn}` : ''}${m.extra ? `\n추가 요구: ${m.extra}` : ''}`,
      text: `🤖 ${modelShort(m.model)}${pn ? ` / 📝 ${pn}` : ''}${m.extra ? ' / ➕ 추가 요구' : ''}` });
  }
  async function confirmText(r, text) {
    if (!(await mutate('confirm_record', r.id, text))) return;
    delete BO.drafts[r.id];
    BO.open.delete(r.id);
    toast('기록을 확정했습니다. 오른쪽 [확정 기록]에 들어갔습니다.');
    loadStudent(true);
  }
  // [직접 작성] 칸 자리: [고쳐서 확정]은 누른 결과 바로 아래(at = 결과 키), [✍ 직접 작성]은 원문 바로 아래(결과 묶음 위)
  const draftKey = (b) => `${b.src}:${b.id}:${b.op}`;
  function openDraft(r, text, b) {
    BO.drafts[r.id] = { text: text || '', rid: r.id, at: b ? draftKey(b) : '', from: b ? bundleLabel(b).replace(/^[^\p{L}\p{N}]+/u, '') : '' }; // from: 고치는 결과 제목(앞 그림 글자 뺌)
    BO.open.add(r.id);
    renderRecords();
    const d = BO.drafts[r.id];
    if (d && d.ta) setTimeout(() => { d.ta.focus({ preventScroll: true }); d.ta.closest('.draft-box').scrollIntoView({ block: 'nearest' }); }, 30);
  }
  // 결과 상자 모양: AI가 만든 결과는 보라 점선, 원문·직접 작성·이전 확정본은 회색 실선, 확정된 결과는 초록 실선 + '✔ 확정됨'
  const AI_OPS = new Set(['trait', 'chat', 'refine', 'polish', 'synth', 'tag_trial', 'tag_bulk']);
  const candKind = (op, conf) => (conf ? ' is-conf' : AI_OPS.has(op) ? ' is-ai' : ' is-plain');
  const confBadge = (conf) => (conf ? el('span', { class: 'conf-badge', text: '✔ 확정됨' }) : null);
  // 결과 후보 하나 지우기(보이는 버튼). 기록의 AI 결과와 태그 시험 변환 후보만(태그 일괄 변환 결과·이전 반영본은 못 지움)
  function candDelBtn(b, disabled, done, wrap = (fn) => fn()) {
    const can = b.src === 'rec' || (b.src === 'tag' && b.op === 'tag_trial');
    if (!can) return null;
    return el('button', { type: 'button', class: 'small danger-text cand-del', disabled, title: '이 결과 후보 하나만 지웁니다', text: '🗑 삭제', onclick: async () => {
      if (!(await modal(`${escHtml(`'${bundleLabel(b)}' 결과를 지웁니다.`)}<p class="typed-warn"><span class="typed-warn-ico">⚠</span><span>되돌릴 수 없는 작업입니다.</span></p>`, true, true, '삭제'))) return;
      const ok = await wrap(() => (b.src === 'rec' ? mutate('delete_result', b.id) : mutate('tag_cand_delete', b.id)));
      if (ok) { toast('결과를 지웠습니다.'); done(); }
    } });
  }
  function bundleItem(r, b, locked) {
    const cd = b.src === 'rec' ? r.candidates.find((x) => x.id === b.id) : null;
    const isConf = !!(r.confirmed && b.text === r.content);
    return el('div', { class: 'cand bcand' + (b.src === 'tag' ? ' from-tag' : '') + candKind(b.op, isConf) }, [
      el('div', { class: 'cand-head' }, [el('b', { text: bundleLabel(b) }), (b.created_at || '').slice(5, 16), confBadge(isConf),
        el('span', { class: 'spacer' }), bytesEl(b.bytes, R.target)]),
      el('div', { class: 'cand-body', title: '필요한 부분을 마우스로 끌어 고르면 [⤵ 넣기]가 뜹니다. Ctrl+C로 복사도 됩니다.', text: b.text }),
      aiSrcLine(b),
      el('div', { class: 'rcard-foot' }, [
        el('button', { type: 'button', class: "small btn-confirm", disabled: locked || (r.confirmed && b.text === r.content), text: '✔ 이걸로 확정', onclick: () => confirmText(r, b.text) }),
        el('button', { type: 'button', class: 'small', disabled: locked, text: '고쳐서 확정', title: '이 글을 [직접 작성] 칸에 불러와 고친 뒤 확정합니다', onclick: () => openDraft(r, b.text, b) }),
        el('span', { class: 'spacer' }),
        candDelBtn(b, locked, () => loadStudent(true)),
        menuBox('⋯', [
          b.meta && b.meta.model ? el('button', { type: 'button', class: 'small', text: '정보', onclick: () => candInfo(cd || { op: b.op, meta: b.meta, created_at: b.created_at || '' }) }) : null,
        ], '정보'),
      ]),
    ]);
  }
  // 결과 묶음: 기본은 접힘(최신 한 줄 요약), 펼치면 최신 3개 + '이전 n개 더 보기'
  function bundleBox(r, list, title, locked) {
    if (!list.length) return null;
    const wrap = el('div', { class: 'bundle' });
    const items = el('div', { class: 'bundle-list' });
    // '최신'은 원문(확정한 기록은 목록 맨 앞에 붙임)을 빼고 고른다(Windows 시험 W5)
    const latest = list.find((x) => x.op !== 'orig');
    const tgl = el('button', { type: 'button', class: 'bundle-tgl' });
    const draw = () => {
      const open = BO.open.has(r.id);
      tgl.replaceChildren(chev(open), `${title} ${list.length}개${open || !latest ? '' : ` / 최신: ${bundleLabel(latest)} ${(latest.created_at || '').slice(5, 16)}`}`);
      items.hidden = !open;
      items.innerHTML = '';
      if (!open) return;
      const more = BO.more.has(r.id);
      const d = BO.drafts[r.id];
      list.slice(0, more ? list.length : 3).forEach((b) => {
        // [고쳐서 확정] 작성 칸은 그 결과 바로 위, 왼쪽 선(아래 결과 → 위 작성 칸 화살표, 열 때 한 번 그어짐)으로 잇고 두 상자 테두리를 맞춤(사용자 지정 2026-12-15)
        const dbx = d && d.at && d.at === draftKey(b) ? draftBox(r, locked) : null;
        if (dbx) {
          items.appendChild(el('div', { class: 'draft-pair' + (d.drawn ? ' drawn' : '') }, [dbx,
            bundleItem(r, b, locked), draftArrow()]));
          d.placed = true;
          d.drawn = true; // 선이 그어지는 움직임은 처음 열 때 한 번만(다시 그려도 반복하지 않음)
        } else items.appendChild(bundleItem(r, b, locked));
      });
      if (list.length > 3) items.appendChild(el('button', { type: 'button', class: 'small link', text: more ? '이전 결과 접기' : `이전 ${list.length - 3}개 더 보기`, onclick: () => { if (more) BO.more.delete(r.id); else BO.more.add(r.id); redraw(); } }));
    };
    const redraw = () => (BO.drafts[r.id] ? renderRecords() : draw()); // 작성 칸이 열려 있으면 자리를 다시 정함(글은 BO.drafts에 남음)
    tgl.addEventListener('click', () => { if (BO.open.has(r.id)) BO.open.delete(r.id); else BO.open.add(r.id); redraw(); });
    draw();
    wrap.append(tgl, items);
    return wrap;
  }
  // [고쳐서 확정] 연결 선: 아래 결과 → 위 작성 칸. 양 끝은 곧은 선, 가운데는 스프링 고리, 위 끝 화살표. 높이가 바뀌면 다시 그림
  function draftArrow() {
    const box = el('span', { class: 'draft-arrow', 'aria-hidden': 'true' });
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    const line = document.createElementNS(NS, 'path');
    const head = document.createElementNS(NS, 'path');
    line.setAttribute('fill', 'none'); line.setAttribute('stroke', 'currentColor'); line.setAttribute('stroke-width', '1.9');
    line.setAttribute('stroke-linecap', 'round'); line.setAttribute('stroke-linejoin', 'round');
    head.setAttribute('fill', 'currentColor');
    svg.append(line, head);
    box.appendChild(svg);
    let lastH = -1;
    const draw = () => {
      const h = box.clientHeight;
      if (!h || h === lastH) return;
      lastH = h;
      // 모든 선이 상자 안(0~28, 0~h)에 들어오게 그린다(WebKit은 상자 밖으로 넓힌 clip-path를 따르지 않아 밖으로 나간 선이 잘림)
      const x = 12, S = 12, R = 6, A = 7; // 세로선 자리, 곧은 선 길이, 고리 세로 크기, 고리 가로 폭(작으면 고리 속이 메워져 점처럼 보임)
      const top = 6, bot = h - 6, yb = bot - S, yt = top + S, L = yb - yt;
      const d = [`M28 ${bot}`, `L${x} ${bot}`, `L${x} ${yb}`];
      if (L > 18) {
        const n = Math.max(1, Math.round(L / 16)), c = L / (2 * Math.PI * n), steps = n * 32;
        for (let k = 1; k <= steps; k++) {
          const t = (2 * Math.PI * n * k) / steps;
          d.push(`L${(x + A * Math.sin(t)).toFixed(2)} ${(yb - (c * t + R * Math.cos(t) - R)).toFixed(2)}`);
        }
      }
      d.push(`L${x} ${top}`, `L20 ${top}`);
      line.setAttribute('d', d.join(' '));
      head.setAttribute('d', `M19 ${top - 5.5} L28 ${top} L19 ${top + 5.5} Z`);
    };
    if (window.ResizeObserver) new ResizeObserver(draw).observe(box);
    requestAnimationFrame(draw);
    return box;
  }
  // [직접 작성] 칸: 원문·결과에서 문장을 끌어 골라 넣거나 직접 써서 확정·후보 저장·새 기록
  function draftBox(r, locked) {
    const d = BO.drafts[r.id];
    if (!d) return null;
    const ta = el('textarea', { rows: 5, value: d.text, placeholder: '원문이나 결과에서 쓸 문장을 마우스로 끌어 고른 뒤 [⤵ 작성 칸에 넣기]를 누르거나, 여기에 직접 쓰세요.' });
    const bc = el('span', {});
    const upd = () => { d.text = ta.value; bc.innerHTML = ''; bc.appendChild(bytesEl(bytesOf(ta.value), 0)); };
    ta.addEventListener('input', upd);
    const keep = () => { ta._sel = [ta.selectionStart, ta.selectionEnd]; activeDraft = d; };
    ['keyup', 'click', 'select', 'blur', 'focus'].forEach((ev) => ta.addEventListener(ev, keep));
    d.ta = ta;
    activeDraft = d;
    upd();
    fitFinalTa(ta, 120); // 글 높이 + 한 줄로(칸 안 스크롤 없게, [⤵ 넣기]로 들어온 글도)
    const close = () => { delete BO.drafts[r.id]; if (activeDraft === d) activeDraft = null; renderRecords(); };
    const need = () => { if (!ta.value.trim()) { toast('작성한 글이 비어 있습니다.'); return false; } return true; };
    return el('div', { class: 'draft-box' }, [
      el('div', { class: 'draft-head' }, [el('b', { text: d.from ? `✍ ${d.from} 내용을 고치는 중` : '✍ 직접 작성' }), el('span', { class: 'spacer' }), bc]),
      ta,
      el('div', { class: 'rcard-foot' }, [
        el('button', { type: 'button', class: "small btn-confirm", disabled: locked, text: '✔ 확정', onclick: () => { if (need()) confirmText(r, ta.value); } }),
        el('button', { type: 'button', class: 'small', disabled: locked, text: '후보로 저장', title: '확정하지 않고 결과 묶음 맨 위에 ✍ 직접 작성으로 남깁니다', onclick: async () => { if (need() && await mutate('save_draft', r.id, ta.value)) { delete BO.drafts[r.id]; toast('후보로 저장했습니다.'); loadStudent(true); } } }),
        el('button', { type: 'button', class: 'small', disabled: locked, text: '새 기록으로 저장', title: '같은 활동명·날짜·태그로 새 기록(확정된 상태)을 만듭니다', onclick: async () => { if (need() && await mutate('new_record_from', r.id, ta.value)) { delete BO.drafts[r.id]; toast('새 기록으로 저장해 확정했습니다.'); loadStudent(true); } } }),
        el('span', { class: 'spacer' }),
        el('button', { type: 'button', class: 'small link', text: '닫기', onclick: async () => { if (ta.value.trim() && !(await confirmBox('작성한 글을 버리고 닫을까요?', '버리기'))) return; close(); } }),
      ]),
    ]);
  }
  function recordCard(r, locked) {
    const isSel = R.selected.has(r.id);
    const card = el('div', { class: 'rcard' + (isSel ? ' sel' : '') + (r.confirmed ? ' confirmed' : '') });
    if (R.highlight === r.id) { // 태그별 기록에서 [이 항목에서 열기]로 온 기록
      R.highlight = null;
      card.classList.add('flash');
      requestAnimationFrame(() => card.scrollIntoView({ block: 'center' }));
    }
    const label = r.kind === 'existing' ? el('span', { class: 'badge existing', text: '기존 완성문' }) : el('span', { class: 'seq', text: `${r.seq}회` });
    card.appendChild(el('div', { class: 'rcard-head' }, [
      el('input', { type: 'checkbox', checked: isSel, onchange: (e) => { if (e.target.checked) R.selected.add(r.id); else R.selected.delete(r.id); renderRecords(); } }),
      label, r.date ? el('span', { text: md(r.date) }) : null, r.title ? el('b', { text: r.title }) : null,
      ...r.tags.map((t) => el('span', { class: 'tag' + tagC(t.id), text: t.name })),
      r.weight !== null && r.weight !== undefined ? el('span', { class: 'badge', text: `비중 ${r.weight}%` }) : null,
      r.confirmed ? el('span', { class: 'badge conf-badge', text: '✔ 확정' }) : null,
      el('span', { class: 'badge src', text: sourceLabel(r.source) }),
      el('span', { class: 'rcard-acts' }, [
        el('button', { type: 'button', class: 'small', disabled: locked, title: r.confirmed ? '확정본·활동명·날짜·태그를 고칩니다(확정은 그대로)' : '원문·활동명·날짜·태그를 고칩니다', text: '수정', onclick: () => recordForm(r, r.kind) }),
        menuBox('⋯', [
          el('button', { type: 'button', class: 'small', disabled: locked, title: '확정과 관계없이 이 기록 글을 그대로 최종안으로 넣습니다(완성된 자료일 때)', text: '그대로 최종안으로', onclick: () => adoptRecordFinal(r) }),
          el('button', { type: 'button', class: 'small', disabled: locked, title: '이 기록(또는 문단)을 다른 항목으로', text: '이동', onclick: () => openMove([r]) }),
          ...hrQuickMoves(r, locked),
          el('button', { type: 'button', class: 'small danger-text', disabled: locked, text: '삭제', onclick: async () => {
            if (!(await confirmBox(`이 기록을 지웁니다.${r.candidates.length ? ` 항목별 결과 ${r.candidates.length}개도 함께 지워집니다.` : ''}`, '삭제'))) return;
            if (await mutate('delete_record', r.id)) loadStudent(true);
          } })], '그대로 최종안으로·이동·삭제')]),
    ]));
    if (r.confirmed) {
      card.appendChild(el('div', { class: 'rcard-label conf', text: '✔ 확정본' }));
      card.appendChild(el('div', { class: 'rcard-body', text: r.content }));
      card.appendChild(el('div', { class: 'rcard-foot' }, [
        el('button', { type: 'button', disabled: locked, title: '확정을 풀고 원문·결과 묶음으로 돌아갑니다(확정본은 결과로 남습니다)', text: '확정 풀기', onclick: async () => { if (await mutate('unconfirm_record', r.id)) { toast('확정을 풀었습니다. 확정본은 결과 묶음에 남겨 두었습니다.'); loadStudent(true); } } }),
        el('button', { type: 'button', disabled: locked, text: '✍ 직접 작성', title: '원문·결과에서 문장을 골라 새로 쓴 뒤 다시 확정합니다', onclick: () => openDraft(r, '') }),
        el('span', { class: 'spacer' }), bytesEl(r.bytes, r.kind === 'existing' ? R.target : 0),
      ]));
      const hidden = (r.orig !== r.content ? [{ src: 'orig', id: 0, op: 'orig', text: r.orig, bytes: bytesOf(r.orig), created_at: '', meta: {}, label: '' }] : []).concat(r.bundle);
      const bx = bundleBox(r, hidden, '원문·변환 결과 보기', locked);
      if (bx) card.appendChild(bx);
    } else {
      card.appendChild(el('div', { class: 'rcard-label', text: r.kind === 'existing' ? '기존 완성문' : '원문' }));
      card.appendChild(el('div', { class: 'rcard-body', text: r.orig }));
      const blocked = r.kind === 'existing' && pairFull();
      const aiBtn = el('button', { type: 'button', class: 'ai-btn' + (recNextAiId() === r.id ? ' is-next' : ''), disabled: locked || blocked, title: blocked ? PAIR_FULL_TIP : '원문을 AI로 변환해 아래 결과 묶음 맨 위에 더합니다(확정은 따로)', text: 'AI 변환' });
      aiBtn.addEventListener('click', () => aiRecord(r, aiBtn));
      card.appendChild(el('div', { class: 'rcard-foot' }, [
        aiBtn,
        el('button', { class: 'btn-confirm', type: 'button', disabled: locked, text: '원문 그대로 확정', onclick: () => confirmText(r, r.orig) }),
        el('button', { type: 'button', disabled: locked, text: '✍ 직접 작성', title: '원문·결과에서 쓸 문장을 모아 새 글을 만들고 확정합니다', onclick: () => openDraft(r, '') }),
        el('span', { class: 'spacer' }), bytesEl(bytesOf(r.orig), r.kind === 'existing' ? R.target : 0),
      ]));
      const bx = bundleBox(r, r.bundle, '변환 결과', locked);
      if (bx) card.appendChild(bx);
    }
    placeDraft(card, r, locked);
    return card;
  }
  // 작성 칸이 고른 결과 아래에 들어가지 못했으면(빈 칸으로 열었거나 그 결과가 접혀 숨음) 원문 바로 아래, 결과 묶음 위에
  function placeDraft(card, r, locked) {
    const d = BO.drafts[r.id];
    if (!d) return;
    if (d.placed) { d.placed = false; return; }
    const dbx = draftBox(r, locked);
    if (!dbx) return;
    const bx = [...card.children].find((x) => x.classList.contains('bundle'));
    if (bx) card.insertBefore(dbx, bx); else card.appendChild(dbx);
  }
  // ---------- v0.22 행특 설계 카드(행동특성 및 종합의견) ----------
  // 성격유형 → 성격 설명 → 영역(학업 역량·학업 태도·인성 및 학업 외 소양)마다 키워드 0~3개·실제 사례(선택) → [AI 변환] → 결과 묶음 → 확정
  const TRAIT_AREAS = [['academic', '학업 역량'], ['attitude', '학업 태도'], ['social', '인성 및 학업 외 소양']];
  const TRAIT_PII = '⚠ 학생 이름·학번·연락처·가족·건강 등 인적사항은 적지 마세요. 적은 글은 AI에 그대로 보내집니다.';
  let TD = null; // 사전 캐시
  async function traitDict(force) {
    if (!TD || force) { const r = await rawCall('trait_dict_get'); if (r && r.ok) TD = r; }
    return TD;
  }
  const traitBlank = () => ({ type: '', desc: '', areas: Object.fromEntries(TRAIT_AREAS.map(([a]) => [a, { kws: [], case: '', off: false }])) });
  const traitCopy = (d) => JSON.parse(JSON.stringify(d || traitBlank()));
  const TRS = { key: '', design: null, warnings: [] }; // 지금 학생의 설계(화면 값)
  function traitSaveKey() { return `trait:${R.slot.group_id}:${R.sno}`; }
  function traitSave(stateEl) {
    const ctx = { gid: R.slot.group_id, sno: R.sno };
    const d = traitCopy(TRS.design);
    if (stateEl) stateEl.textContent = '저장 중…';
    saveLater(traitSaveKey(), async () => {
      const r = await rawCall('trait_save', ctx.gid, ctx.sno, d);
      if (!r || r.ok === false) { if (stateEl) stateEl.textContent = `저장하지 못함: ${(r && r.error) || ''}`; return false; }
      if (R.slot && R.slot.group_id === ctx.gid && R.sno === ctx.sno) {
        TRS.warnings = r.warnings || []; TRS.rid = r.id || TRS.rid;
        if (stateEl && stateEl.isConnected) stateEl.textContent = '저장됨';
        const w = document.querySelector('.tr-warn-list');
        if (w) { w.innerHTML = ''; TRS.warnings.forEach((x) => w.appendChild(el('div', { text: `⚠ ${x}` }))); w.hidden = !TRS.warnings.length; }
        if (!TRS.recExists && r.id) TRS.recExists = true; // 처음 만든 기록: 다시 그리지 않음(쓰던 칸 유지). AI 변환 때 새로 읽음
      }
      markSaved();
      return true;
    }, 700);
  }
  function traitCard(r, locked) {
    const key = `${R.slot.group_id}:${R.sno}`;
    if (TRS.key !== key || !TRS.design) { TRS.key = key; TRS.design = traitCopy(r && r.design); TRS.warnings = []; }
    TRS.rid = r ? r.id : null; TRS.recExists = !!r;
    const d = TRS.design;
    const card = el('div', { class: 'rcard trait-card' + (r && r.confirmed ? ' confirmed' : '') });
    const state = el('span', { class: 'muted', text: pendingSaves.has(traitSaveKey()) ? '저장 중…' : '' });
    const changed = () => { traitSave(state); };
    const dic = TD ? TD.dict : { types: [], areas: { academic: [], attitude: [], social: [] } };
    // ① 성격유형 ② 성격 설명
    const typeSel = el('select', { disabled: locked, 'aria-label': '성격유형' }, [el('option', { value: '', text: '— 성격유형 고르기 —' }),
      ...dic.types.map((t) => el('option', { value: t.name, text: t.name, selected: t.name === d.type })),
      d.type && !dic.types.some((t) => t.name === d.type) ? el('option', { value: d.type, text: `${d.type} (사전에 없음)`, selected: true }) : null].filter(Boolean));
    const tdef = () => dic.types.find((t) => t.name === d.type);
    const descSel = el('select', { disabled: locked, 'aria-label': '성격 설명 고르기' });
    const descIn = el('input', { type: 'text', maxlength: 200, disabled: locked, value: d.desc, placeholder: '성격 설명(고르거나 직접 쓰기)', 'aria-label': '성격 설명' });
    const descAdd = el('button', { type: 'button', class: 'small link', hidden: true, text: '+ 사전에 추가', title: '이 설명을 이 성격유형의 설명 목록에 더합니다' });
    const drawDesc = () => {
      descSel.innerHTML = '';
      const t = tdef();
      descSel.append(el('option', { value: '', text: t ? '— 설명 고르기 —' : '(성격유형을 먼저 고르세요)' }), ...(t ? t.descs : []).map((x) => el('option', { value: x, text: x, selected: x === d.desc })));
      descSel.disabled = locked || !t;
      descAdd.hidden = locked || !d.type || !d.desc || !!(t && t.descs.includes(d.desc));
    };
    typeSel.addEventListener('change', () => { d.type = typeSel.value; const t = tdef(); if (t && d.desc && !t.descs.includes(d.desc)) { /* 직접 쓴 설명은 그대로 */ } drawDesc(); changed(); });
    descSel.addEventListener('change', () => { if (descSel.value) { d.desc = descSel.value; descIn.value = d.desc; } drawDesc(); changed(); });
    descIn.addEventListener('input', () => { d.desc = descIn.value; drawDesc(); changed(); });
    descAdd.addEventListener('click', async () => { if (await mutate('trait_dict_add', 'type', d.type, d.desc)) { await traitDict(true); toast('사전에 더했습니다.'); renderRecords(); } });
    drawDesc();
    // ③④⑤ 영역
    const areas = TRAIT_AREAS.map(([a, label], i) => {
      const x = d.areas[a];
      const box = el('div', { class: 'tr-area' + (x.off ? ' off' : '') });
      const chips = el('div', { class: 'tr-chips' });
      const drawChips = () => {
        chips.innerHTML = '';
        x.kws.forEach((k) => { const e = (dic.areas[a] || []).find((y) => y.kw === k); chips.appendChild(el('span', { class: 'tr-chip', title: e ? e.desc : '사전에 없는 키워드' }, [k,
          locked ? null : el('button', { type: 'button', class: 'tr-x', 'aria-label': `${k} 빼기`, text: '×', onclick: () => { x.kws = x.kws.filter((y) => y !== k); drawChips(); changed(); } })].filter(Boolean))); });
        if (!locked) chips.appendChild(el('button', { type: 'button', class: 'small', disabled: x.kws.length >= 3, title: x.kws.length >= 3 ? '키워드는 3개까지' : '사전에서 고르거나 직접 씁니다', text: x.kws.length >= 3 ? '3개 다 고름' : '+ 키워드 고르기',
          onclick: () => openTraitKw(a, label, d, () => { drawChips(); changed(); }) }));
      };
      drawChips();
      const ta = el('textarea', { rows: 2, class: 'tr-case', disabled: locked, maxlength: 3000, placeholder: '실제 사례·기록(선택) — 예: 1인 1역할 수행평가 알림이를 맡아 매주 일정을 안내함', 'aria-label': `${label} 실제 사례` });
      ta.value = x.case;
      const fit = () => { ta.style.height = 'auto'; ta.style.height = `${Math.max(ta.scrollHeight + 2, 52)}px`; };
      ta.addEventListener('input', () => { x.case = ta.value; fit(); changed(); });
      requestAnimationFrame(fit);
      const others = traitPullSrc();
      const pull = others.length && !locked ? el('button', { type: 'button', class: 'small', title: '이 학생 행특의 누가기록·다른 기록을 골라(여러 건) 사례 칸 끝에 붙입니다',
        text: '📋 누가기록에서 불러오기', onclick: () => openTraitPull(a, label, d, () => { ta.value = x.case; fit(); changed(); }) }) : null;
      const off = el('input', { type: 'checkbox', checked: x.off, disabled: locked });
      off.addEventListener('change', () => { x.off = off.checked; box.classList.toggle('off', x.off); changed(); });
      box.append(el('div', { class: 'tr-area-head' }, [el('b', { class: 'num-label', stepText: `${'③④⑤'[i]} ${label}` }), el('span', { class: 'muted', text: '키워드 0~3개 / 사례 선택' }), el('span', { class: 'spacer' }), pull,
        el('label', { class: 'inline', style: 'margin:0', title: '이 영역은 생성에 쓰지 않습니다' }, [off, '이 영역 빼기'])].filter(Boolean)), chips, ta);
      return box;
    });
    const warnList = el('div', { class: 'tr-warn-list', hidden: !TRS.warnings.length }, TRS.warnings.map((w) => el('div', { text: `⚠ ${w}` })));
    const aiBtn = el('button', { type: 'button', class: 'ai-btn' + (recNextAiId() === 'trait' ? ' is-next' : ''), disabled: locked, title: '고른 성격·키워드와 사례로 행동특성 및 종합의견을 만들어 아래 결과 묶음에 더합니다(확정은 따로)', text: 'AI 변환' });
    aiBtn.addEventListener('click', () => traitAi(aiBtn));
    card.append(
      el('div', { class: 'rcard-head' }, [el('b', { text: '🧩 행특 설계' }), r && r.confirmed ? el('span', { class: 'badge conf-badge', text: '✔ 확정' }) : null, el('span', { class: 'muted', text: '성격유형 → 설명 → 영역별 키워드·사례 → AI 변환' }), el('span', { class: 'spacer' }), state, el('span', { class: 'muted', text: `목표 ${R.target} Byte` })].filter(Boolean)),
      el('div', { class: 'tr-pii', text: TRAIT_PII }),
      el('div', { class: 'tr-row' }, [el('b', { stepText: '① 성격유형' }), typeSel, el('span', { class: 'muted', text: TD && !TD.is_default ? '(내 사전)' : '' })]),
      el('div', { class: 'tr-row' }, [el('b', { stepText: '② 성격 설명' }), descSel]),
      el('div', { class: 'tr-row' }, [el('span', { class: 'muted', text: '직접 고치기' }), descIn, descAdd]),
      ...areas, warnList,
      el('div', { class: 'rcard-foot' }, [aiBtn, el('span', { class: 'muted', text: '키워드도 사례도 없는 영역은 생성에서 빠집니다. 사례가 없는 영역은 성향·태도로만 쓰고 활동을 지어내지 않습니다.' })]));
    if (r && r.confirmed) {
      card.append(el('div', { class: 'rcard-label conf', text: '✔ 확정본(오른쪽 확정 기록에 들어감)' }), el('div', { class: 'rcard-body', text: r.content }),
        el('div', { class: 'rcard-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', disabled: locked, text: '확정 풀기', onclick: async () => { if (await mutate('unconfirm_record', r.id)) { toast('확정을 풀었습니다. 확정본은 결과 묶음에 남겨 두었습니다.'); loadStudent(true); } } })]));
    }
    if (r) {
      const bx = bundleBox(r, (r.bundle || []).filter((b) => b.op !== 'prev_applied'), '변환 결과', locked);
      if (bx) card.appendChild(bx);
      placeDraft(card, r, locked);
    }
    return card;
  }
  // 행특 설계 사례: 이 학생 행특의 다른 기록(누가기록 등)을 골라 사례 칸 끝에 한 줄씩 붙인다(v0.23)
  const traitPullText = (y) => String((y.confirmed ? y.content : y.orig) || y.content || '').trim();
  function traitPullSrc() {
    return R.view.records.filter((y) => y.kind !== 'trait' && traitPullText(y))
      .sort((p, q) => String(p.date || '9999').localeCompare(String(q.date || '9999')) || (p.seq || 0) - (q.seq || 0));
  }
  const traitPullLine = (y) => { const m = /^\d{4}-(\d{2})-(\d{2})/.exec(y.date || ''); return `${m ? `(${+m[1]}/${+m[2]}) ` : ''}${traitPullText(y).replace(/\s+/g, ' ')}`; };
  function openTraitPull(area, label, d, after) {
    const src = traitPullSrc();
    const picked = new Set();
    const usedIn = (y) => { const t = traitPullText(y).replace(/\s+/g, ' '); return TRAIT_AREAS.filter(([a]) => (d.areas[a].case || '').replace(/\s+/g, ' ').includes(t)).map(([, l]) => l); };
    openSheet((box) => {
      box.style.height = 'auto'; box.style.width = 'min(760px, 94vw)';
      const q = el('input', { type: 'search', placeholder: '🔎 낱말로 찾기(예: 청소 친구 — 하나라도 들어 있으면)', 'aria-label': '기록 찾기' });
      const list = el('div', { class: 'tp-list' });
      const info = el('span', { class: 'muted' });
      const go = el('button', { type: 'button', class: 'primary', text: '넣기' });
      const sum = () => {
        const add = src.filter((y) => picked.has(y.id)).map(traitPullLine).join('\n');
        const len = (d.areas[area].case.trim() ? d.areas[area].case.trim().length + 1 : 0) + add.length;
        info.textContent = `고른 기록 ${picked.size}건${picked.size ? ` / 넣으면 사례 ${len}자` : ''}${len > 3000 ? ' — 3000자를 넘습니다' : ''}`;
        info.className = len > 3000 ? 'danger-text' : 'muted';
        go.disabled = !picked.size || len > 3000;
      };
      const draw = () => {
        list.innerHTML = '';
        const terms = q.value.trim().split(/\s+/).filter(Boolean);
        const vis = src.filter((y) => !terms.length || terms.some((t) => traitPullText(y).includes(t)));
        if (!vis.length) list.appendChild(el('p', { class: 'muted', text: '맞는 기록이 없습니다.' }));
        vis.forEach((y) => {
          const used = usedIn(y);
          list.appendChild(el('label', { class: 'tp-row' + (picked.has(y.id) ? ' on' : '') }, [
            el('input', { type: 'checkbox', checked: picked.has(y.id), onchange: (e) => { if (e.target.checked) picked.add(y.id); else picked.delete(y.id); e.target.closest('.tp-row').classList.toggle('on', e.target.checked); sum(); } }),
            el('span', { class: 'tp-date', text: y.date ? y.date.slice(5).replace('-', '/') : '-' }),
            el('span', { class: 'tp-text', text: traitPullText(y) }),
            used.length ? el('span', { class: 'badge', text: `${used.join('·')}에 넣음` }) : null].filter(Boolean)));
        });
        sum();
      };
      q.addEventListener('input', draw);
      go.addEventListener('click', () => {
        const x = d.areas[area];
        const add = src.filter((y) => picked.has(y.id)).map(traitPullLine).join('\n');
        x.case = `${x.case.trim()}${x.case.trim() ? '\n' : ''}${add}`;
        closeSheet(); after();
        toast(`${label} 사례에 ${picked.size}건을 붙였습니다. 사례 칸에서 고칠 수 있습니다.`);
      });
      box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: `${label} 사례 — 누가기록에서 불러오기` })]),
        el('p', { class: 'hint', text: '이 학생 행특의 기록(자료 Inbox로 들인 누가기록 포함)을 날짜순으로 보여 줍니다. 여러 건을 골라 사례 칸 끝에 한 줄씩 붙입니다(날짜는 시기 참고용, 결과 글에는 쓰지 않음). 사례 글은 AI에 그대로 가니 인적사항·민감 정보가 없는지 확인하세요.' }),
        q, list, el('div', { class: 'sheet-foot' }, [info, el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: closeSheet }), go]));
      draw();
      setTimeout(() => q.focus(), 50);
    });
  }
  async function traitAi(btn) {
    if (!(await runPending(traitSaveKey()))) { toast('설계를 저장하지 못했습니다. 잠시 뒤 다시 시도하세요.'); return; }
    const v = await call('student_view', R.slot.group_id, 'behavior', R.sno);
    const r = v && v.records.find((x) => x.kind === 'trait');
    if (!r) { toast('성격유형이나 영역 키워드·사례를 하나 이상 넣어 주세요.'); return; }
    const used = TRAIT_AREAS.filter(([a]) => !r.design.areas[a].off && (r.design.areas[a].kws.length || r.design.areas[a].case.trim())).map(([, l]) => l);
    const out = await busyRun(btn, `trait${r.id}`, () => aiRun({
      title: '행특 생성', kind: 'trait',
      rows: [['학생', `${R.view.student.name} / ${R.slot.label}`], ['자료', `성격 ${r.design.type || '-'} / 영역 ${used.join('·') || '없음'}`], ['목표', `${R.target} Byte`], ['모델', $('recModel')]],
      warn: '결과는 설계 카드의 결과 묶음 맨 위에 더해집니다(설계는 그대로). 확정은 따로 합니다.',
      wiz: async () => { if (await flushFinal()) openWizardMenu(recWizCtx('trait', r.content || r.orig, r.id)); },
      jobs: [{ run: () => api.ai_record(r.id, $('recModel').value) }],
    }));
    if (!out || !out.done) return;
    BO.open.add(r.id);
    toast('행특을 만들었습니다. 설계 카드 아래 결과 묶음 맨 위에 있습니다.');
    loadStudent(true);
  }
  // 키워드 찾기: 띄어쓰기 무시, 여러 단어는 하나라도 맞으면. 기본은 키워드 이름만(withDesc면 설명도)
  const kwTerms = (q) => String(q || '').trim().split(/\s+/).map((t) => t.replace(/\s/g, '')).filter(Boolean);
  // 맞은 정도: 띄어쓰기 뺀 전체가 키워드에 들어 있으면 가장 위, 그다음 맞은 단어 수
  const kwScore = (e, terms) => { const k = e.kw.replace(/\s/g, ''); return (terms.length > 1 && k.includes(terms.join('')) ? 100 : 0) + terms.filter((t) => k.includes(t)).length; };
  const kwSort = (arr, terms) => (terms.length ? arr.map((e, i) => [e, i]).sort((x, y) => kwScore(y[0], terms) - kwScore(x[0], terms) || x[1] - y[1]).map((x) => x[0]) : arr);
  const kwHit = (e, terms, withDesc) => !terms.length || terms.some((t) => e.kw.replace(/\s/g, '').includes(t) || (withDesc && String(e.desc || '').replace(/\s/g, '').includes(t)));
  function kwMark(kw, terms) { // 키워드 안에서 찾은 글자를 강조
    const idx = new Array(kw.length).fill(false);
    terms.forEach((t) => { let from = 0; let i; while (t && (i = kw.indexOf(t, from)) >= 0) { for (let k = i; k < i + t.length; k += 1) idx[k] = true; from = i + 1; } });
    const out = []; let buf = '', on = false;
    [...kw].forEach((ch, i) => { if (idx[i] !== on && buf) { out.push(on ? el('mark', { text: buf }) : buf); buf = ''; } on = idx[i]; buf += ch; });
    if (buf) out.push(on ? el('mark', { text: buf }) : buf);
    return out;
  }
  // 키워드 고르기: 고른 키워드 → 이 성격유형 추천 → 그 밖, 찾기(키워드 이름 위주), 설명, 직접 쓰기(+ 사전에 추가)
  function openTraitKw(a, label, d, done) {
    const x = d.areas[a];
    const list = (TD ? TD.dict.areas[a] : []) || [];
    openSheet((box) => {
      box.style.width = 'min(720px, 94vw)'; box.style.height = 'min(80vh, 760px)';
      const find = el('input', { type: 'search', placeholder: '🔎 키워드 찾기 — 단어로 (예: 집중, 문제 해결, 협력 배려)', 'aria-label': '키워드 찾기' });
      const clear = el('button', { type: 'button', class: 'tr-clear', title: '찾기 지우기', 'aria-label': '찾기 지우기', text: '✕', hidden: true });
      const withDesc = el('input', { type: 'checkbox' });
      const found = el('span', { class: 'muted' });
      const body = el('div', { class: 'tr-kw-list' });
      const count = el('b', {});
      const pick = new Set(x.kws);
      const upd = () => { count.textContent = `${pick.size}/3 고름`; };
      let terms = [];
      const row = (e) => {
        const cb = el('input', { type: 'checkbox', checked: pick.has(e.kw) });
        cb.addEventListener('change', () => { if (cb.checked && pick.size >= 3) { cb.checked = false; toast('키워드는 3개까지 고를 수 있습니다.'); return; } cb.checked ? pick.add(e.kw) : pick.delete(e.kw); upd(); draw(); });
        return el('label', { class: 'tr-kw' }, [cb, el('b', {}, kwMark(e.kw, terms)), el('span', { class: 'muted', text: e.desc || '' })]);
      };
      const draw = () => {
        terms = kwTerms(find.value);
        clear.hidden = !find.value;
        const hit = (e) => kwHit(e, terms, withDesc.checked);
        body.innerHTML = '';
        const chosen = [...pick].map((k) => list.find((e) => e.kw === k) || { kw: k, desc: '(직접 쓴 키워드)' });
        const rec = kwSort(d.type ? list.filter((e) => !pick.has(e.kw) && (e.types || []).includes(d.type) && hit(e)) : [], terms);
        const rest = kwSort(list.filter((e) => !pick.has(e.kw) && !rec.includes(e) && hit(e)), terms);
        found.textContent = terms.length ? `찾은 키워드 ${rec.length + rest.length}개` : `키워드 ${list.length}개`;
        if (chosen.length) body.append(el('div', { class: 'tr-kw-sec', text: '고른 키워드' }), ...chosen.map(row));
        if (rec.length) body.append(el('div', { class: 'tr-kw-sec', text: `'${d.type}' 추천` }), ...rec.map(row));
        if (rest.length) body.append(el('div', { class: 'tr-kw-sec', text: rec.length ? '그 밖의 키워드' : '키워드' }), ...rest.map(row));
        if (!rec.length && !rest.length) body.appendChild(el('p', { class: 'muted', text: `찾는 키워드가 없습니다.${withDesc.checked ? '' : ' [설명까지 찾기]를 켜거나'} 아래에서 직접 쓰세요.` }));
      };
      find.addEventListener('input', draw);
      clear.addEventListener('click', () => { find.value = ''; draw(); find.focus(); });
      withDesc.addEventListener('change', draw);
      const own = el('input', { type: 'text', maxlength: 30, placeholder: '직접 쓰기(예: 나눔실천)', 'aria-label': '키워드 직접 쓰기' });
      const ownDesc = el('input', { type: 'text', maxlength: 200, placeholder: '(선택) 설명', 'aria-label': '키워드 설명' });
      const toDict = el('input', { type: 'checkbox' });
      const addOwn = async () => {
        const k = own.value.trim();
        if (!k) return;
        if (pick.size >= 3 && !pick.has(k)) { toast('키워드는 3개까지 고를 수 있습니다.'); return; }
        if (toDict.checked && !list.some((e) => e.kw === k)) { if (await mutate('trait_dict_add', a, k, ownDesc.value.trim(), d.type || '')) { await traitDict(true); list.splice(0, list.length, ...TD.dict.areas[a]); toast('사전에 더했습니다.'); } }
        pick.add(k); own.value = ''; ownDesc.value = ''; upd(); draw();
      };
      own.addEventListener('keydown', (e) => { if (e.key === 'Enter') addOwn(); });
      box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: `${label} 키워드` }), el('span', { class: 'muted', text: '3개까지 / 설명은 AI에 함께 보냅니다' }), el('span', { class: 'spacer' }), count]),
        el('div', { class: 'tr-findbar' }, [el('div', { class: 'tr-find-in' }, [find, clear]), el('label', { class: 'inline', style: 'margin:0', title: '키워드 설명 글까지 찾습니다' }, [withDesc, '설명까지 찾기']), found]),
        el('div', { class: 'sheet-body' }, [body]),
        el('div', { class: 'tw-row tr-own' }, [own, ownDesc, el('label', { class: 'inline', style: 'margin:0' }, [toDict, '사전에 추가']), el('button', { type: 'button', class: 'small', text: '넣기', onclick: addOwn })]),
        el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: closeSheet }),
          el('button', { type: 'button', class: 'primary', text: '고르기', onclick: () => { x.kws = [...pick].slice(0, 3); closeSheet(); done(); } })]));
      upd(); draw();
      setTimeout(() => find.focus(), 30);
    });
  }
  // [🧩 행특 설계 일괄 변환]: 설계한 학생(확정 전)을 골라 한꺼번에 — 대상 고르기 창(공용)
  async function openTraitBulk(pid, pname) {
    if (!R.slot || R.slot.item !== 'behavior') return;
    if (R.sno && !(await runPending(traitSaveKey()))) return;
    const r = await call('trait_targets', R.slot.group_id);
    if (!r) return;
    const st = r.students || [];
    const recs = st.filter((x) => x.rid && x.filled && !x.confirmed).map((x) => ({ id: x.rid, student_no: x.student_no, name: x.name, title: '', text: x.summary, results: x.results, kind: 'trait' }));
    const none = st.filter((x) => !x.filled).length, conf = st.filter((x) => x.confirmed).length;
    const skipped = [none ? `설계 안 한 ${none}명` : '', conf ? `확정한 ${conf}명` : '', r.skipped_closed ? `마감 ${r.skipped_closed}명` : '', r.skipped_inactive ? `비활성 ${r.skipped_inactive}명` : ''].filter(Boolean).join(' / ');
    openAiTargets({ title: pid ? '🤖 다른 학생에게도 적용' : '🧩 행특 설계 일괄 변환', sub: `${R.slot.label} / 행특 설계${pname ? ` / '${pname}'` : ''}`, recs, me: null, pid: pid || '', kind: 'trait',
      hint: `설계 카드를 채운 학생을 골라 한꺼번에 행특을 만듭니다. 결과는 학생마다 설계 카드의 결과 묶음에 더해지고, 확정은 학생마다 합니다.${skipped ? ` (${skipped}은 빼고 보여 줍니다)` : ''}`,
      runTitle: pid ? `다른 학생에게도 적용 / ${pname}` : '행특 설계 일괄 변환', where: `${R.slot.label} 행특 설계`,
      done: () => { if (R.sno) loadStudent(true); } });
  }
  // ---------- 설정 › 행특 사전 ----------
  // ---------- v0.31 기재 유의어(설정 › 기재 유의어) ----------
  const BN = { rows: [], q: '', dirty: false };
  async function renderBannedSettings() {
    const r = await call('banned_get');
    if (!r) return;
    BN.rows = r.lib.map((e) => ({ terms: e.terms.join(', '), repl: e.repl, except: e.except.join(', ') }));
    BN.dirty = false;
    $('bnState').textContent = r.is_default ? '기본 목록' : '직접 고친 목록';
    bnDraw();
  }
  function bnDraw() {
    const t = $('bnTable');
    t.innerHTML = '';
    t.appendChild(el('tr', {}, ['표기(쉼표로 여러 개)', '대체 표현', '제외할 말', ''].map((h) => el('th', { text: h }))));
    const q = BN.q.replace(/\s+/g, '').toLowerCase();
    let shown = 0;
    BN.rows.forEach((row, i) => {
      if (q && !`${row.terms}${row.repl}${row.except}`.replace(/\s+/g, '').toLowerCase().includes(q)) return;
      shown++;
      const inp = (k, ph) => { const x = el('input', { type: 'text', value: row[k], placeholder: ph }); x.addEventListener('input', () => { row[k] = x.value; bnMarkDirty(); }); return x; };
      t.appendChild(el('tr', {}, [el('td', {}, [inp('terms', '예: YouTube, 유튜브')]), el('td', {}, [inp('repl', '예: 동영상 플랫폼')]), el('td', {}, [inp('except', '(선택)')]),
        el('td', {}, [el('button', { type: 'button', class: 'o-delbtn', title: '이 줄 지우기', text: '✕', onclick: () => { BN.rows.splice(i, 1); bnMarkDirty(); bnDraw(); } })])]));
    });
    $('bnCount').textContent = `${BN.rows.length}개${q ? ` 중 ${shown}개 보임` : ''}${BN.dirty ? ' / 저장 안 됨' : ''}`;
  }
  function bnMarkDirty() { BN.dirty = true; $('bnCount').textContent = `${BN.rows.length}개 / 저장 안 됨`; }
  const bnLib = () => BN.rows.map((r) => ({ terms: r.terms.split(','), repl: r.repl, except: r.except.split(',') })).filter((e) => e.terms.some((x) => x.trim()));
  async function bnAfter(lib, msg, prevLib) {
    await banLoad();
    await renderBannedSettings();
    if (prevLib) actionToast(msg, '되돌리기', async () => { if (await mutate('banned_save', prevLib)) { await banLoad(); await renderBannedSettings(); toast('앞 목록으로 되돌렸습니다.'); } }, 20000);
    else toast(msg);
  }
  // ---------- v0.31 세특 어휘(설정 › 세특 어휘) ----------
  const vcWords = (t) => [...new Set(String(t || '').split(/[\n,]/).map((w) => w.replace(/\s+/g, ' ').trim()).filter(Boolean))];
  function vcShow(v, isDefault) {
    $('vcOn').checked = !!v.on;
    $('vcVerbs').value = v.verbs.join('\n');
    $('vcEvals').value = v.evals.join('\n');
    $('vcVerbsN').textContent = `${v.verbs.length}개`;
    $('vcEvalsN').textContent = `${v.evals.length}개`;
    $('vcState').textContent = isDefault ? '기본 목록' : '직접 고친 목록';
  }
  async function renderVocabSettings() {
    const r = await call('vocab_get');
    if (r) vcShow(r.vocab, r.is_default);
  }
  async function vocabSave(msg) {
    const prev = await call('vocab_get');
    const r = await mutate('vocab_save', { on: $('vcOn').checked, verbs: vcWords($('vcVerbs').value), evals: vcWords($('vcEvals').value) });
    if (!r) return;
    vcShow(r.vocab, false);
    if (msg && prev) actionToast(msg, '되돌리기', async () => { const u = await mutate('vocab_save', prev.vocab); if (u) { vcShow(u.vocab, false); toast('앞 목록으로 되돌렸습니다.'); } }, 20000);
  }
  async function renderTraitDictSettings() {
    const r = await traitDict(true);
    if (!r) return;
    $('tdState').textContent = r.is_default ? '기본 사전' : '내 사전(고친 사전)';
    $('tdUndoBtn').disabled = !r.has_prev;
    $('tdResetBtn').disabled = r.is_default;
    const d = r.dict;
    $('tdSummary').innerHTML = '';
    $('tdSummary').appendChild(el('p', { class: 'muted', text: `성격유형 ${d.types.length}개(설명 ${d.types.reduce((n, t) => n + t.descs.length, 0)}개) / 학업 역량 키워드 ${d.areas.academic.length}개 / 학업 태도 ${d.areas.attitude.length}개 / 인성 및 학업 외 소양 ${d.areas.social.length}개` }));
  }
  const tdAfter = async (msg) => { TD = null; await renderTraitDictSettings(); if (msg) toast(msg); if (R.sno && R.slot && R.slot.item === 'behavior' && document.querySelector('[data-panel-content=records]:not([hidden])')) { await traitDict(); renderRecords(); } };
  async function tdImport() {
    const r = await call('trait_dict_import_check', null, dropArg());
    if (!r || !r.diff) return;
    const f = (x) => `추가 ${x.add} / 바뀜 ${x.change} / 빠짐 ${x.gone}`;
    const html = `<div class="ai-conf"><b>${escHtml(r.name)}</b>로 사전을 바꿀까요?<table>`
      + `<tr><th>성격유형</th><td>${r.types}개 (${f(r.diff.types)})</td></tr>`
      + TRAIT_AREAS.map(([a, l]) => `<tr><th>${l}</th><td>키워드 ${r.kws[a]}개 (${f(r.diff.areas[a])})</td></tr>`).join('')
      + '</table><p class="hint">바꾼 뒤에도 [↩ 앞 사전으로]로 한 번 되돌릴 수 있습니다. 이미 고른 설계 카드의 키워드는 그대로 남습니다.</p></div>';
    if (!(await modal(html, true, true, '바꾸기', '취소'))) return;
    if (await mutate('trait_dict_import_apply')) tdAfter('사전을 바꿨습니다.');
  }
  // 사전 편집: 성격유형(설명 목록) · 영역별 키워드(설명·추천 유형). [저장]을 눌러야 반영
  async function openTraitDictEditor() {
    const r = await traitDict(true);
    if (!r) return;
    const d = JSON.parse(JSON.stringify(r.dict));
    let tab = 'types', cur = d.types.length ? d.types[0].name : '';
    let dirty = false;
    openSheet((box) => {
      box.style.width = 'min(1100px, 96vw)'; box.style.height = 'min(88vh, 860px)';
      const tabs = el('div', { class: 'tw-tabs' });
      const body = el('div', { class: 'sheet-body td-body' });
      const mark = () => { dirty = true; };
      const draw = () => {
        tabs.innerHTML = '';
        [['types', '성격유형·설명'], ...TRAIT_AREAS].forEach(([k, l]) => tabs.appendChild(el('button', { type: 'button', class: 'tw-tab' + (tab === k ? ' on' : ''), text: k === 'types' ? l : `${l} 키워드 (${d.areas[k].length})`, onclick: () => { tab = k; draw(); } })));
        body.innerHTML = '';
        if (tab === 'types') {
          const left = el('div', { class: 'td-types' });
          d.types.forEach((t, i) => left.appendChild(el('div', { class: 'td-type' + (t.name === cur ? ' on' : '') }, [
            el('button', { type: 'button', class: 'td-type-name', text: `${t.name} (${t.descs.length})`, onclick: () => { cur = t.name; draw(); } }),
            el('button', { type: 'button', class: 'small', title: '위로', disabled: !i, text: '▲', onclick: () => { d.types.splice(i - 1, 0, d.types.splice(i, 1)[0]); mark(); draw(); } }),
            el('button', { type: 'button', class: 'small danger-text', title: '이 성격유형 지우기', text: '×', onclick: async () => { if (!(await confirmBox(`'${t.name}' 성격유형과 설명 ${t.descs.length}개를 사전에서 뺍니다(저장해야 반영).`, '빼기'))) return; d.types.splice(i, 1); cur = d.types[0] ? d.types[0].name : ''; mark(); draw(); } })])));
          const nin = el('input', { type: 'text', maxlength: 30, placeholder: '새 성격유형 이름' });
          left.appendChild(el('div', { class: 'tw-row' }, [nin, el('button', { type: 'button', class: 'small', text: '+ 추가', onclick: () => { const n = nin.value.trim(); if (!n) return; if (d.types.some((t) => t.name === n)) { toast('이미 있는 이름입니다.'); return; } d.types.push({ name: n, descs: [] }); cur = n; mark(); draw(); } })]));
          const right = el('div', { class: 'td-descs' });
          const t = d.types.find((x) => x.name === cur);
          if (t) {
            const ren = el('input', { type: 'text', maxlength: 30, value: t.name, 'aria-label': '성격유형 이름' });
            ren.addEventListener('change', () => { const n = ren.value.trim(); if (!n || (n !== t.name && d.types.some((x) => x.name === n))) { ren.value = t.name; toast('이름이 비었거나 겹칩니다.'); return; }
              Object.values(d.areas).forEach((lst) => lst.forEach((e) => { e.types = e.types.map((y) => (y === t.name ? n : y)); })); t.name = n; cur = n; mark(); draw(); });
            right.appendChild(el('div', { class: 'tw-row' }, [el('b', { text: '이름' }), ren]));
            t.descs.forEach((x, j) => {
              const inp = el('input', { type: 'text', maxlength: 120, value: x, 'aria-label': `설명 ${j + 1}` });
              inp.addEventListener('input', () => { t.descs[j] = inp.value; mark(); });
              right.appendChild(el('div', { class: 'tw-row td-line' }, [el('span', { class: 'muted', text: `${j + 1}` }), inp,
                el('button', { type: 'button', class: 'small danger-text', text: '×', title: '이 설명 빼기', onclick: () => { t.descs.splice(j, 1); mark(); draw(); } })]));
            });
            right.appendChild(el('button', { type: 'button', class: 'small', text: '+ 설명 추가', onclick: () => { t.descs.push(''); mark(); draw(); setTimeout(() => { const all = right.querySelectorAll('.td-line input'); if (all.length) all[all.length - 1].focus(); }, 30); } }));
          } else right.appendChild(el('p', { class: 'muted', text: '왼쪽에서 성격유형을 고르거나 추가하세요.' }));
          body.appendChild(el('div', { class: 'td-cols' }, [left, right]));
          return;
        }
        const lst = d.areas[tab];
        const find = el('input', { type: 'search', placeholder: '🔎 키워드 찾기(단어)', 'aria-label': '키워드 찾기' });
        const withDesc = el('input', { type: 'checkbox' });
        const table = el('div', { class: 'td-kws' });
        const drawRows = () => {
          table.innerHTML = '';
          table.appendChild(el('div', { class: 'td-kw head' }, ['키워드', '설명(AI에 함께 보냄)', '추천 성격유형', ''].map((h) => el('b', { text: h }))));
          const terms = kwTerms(find.value);
          lst.forEach((e, i) => {
            if (!kwHit(e, terms, withDesc.checked)) return;
            const k = el('input', { type: 'text', maxlength: 30, value: e.kw, 'aria-label': '키워드' });
            k.addEventListener('change', () => { const n = k.value.trim(); if (!n || (n !== e.kw && lst.some((y) => y.kw === n))) { k.value = e.kw; toast('키워드가 비었거나 겹칩니다.'); return; } e.kw = n; mark(); });
            const ds = el('input', { type: 'text', maxlength: 200, value: e.desc || '', 'aria-label': '설명' });
            ds.addEventListener('input', () => { e.desc = ds.value; mark(); });
            const sum = el('summary', { text: e.types.length ? e.types.join(', ') : '(없음)', title: '이 키워드를 맨 위에 추천할 성격유형' });
            const ty = el('details', { class: 'opt-menu menu-down td-ty' }, [sum, el('div', { class: 'opt-list' }, d.types.map((t) => {
              const cb = el('input', { type: 'checkbox', checked: e.types.includes(t.name) });
              cb.addEventListener('change', () => { e.types = cb.checked ? [...e.types, t.name] : e.types.filter((y) => y !== t.name); sum.textContent = e.types.length ? e.types.join(', ') : '(없음)'; mark(); });
              return el('label', { class: 'inline', style: 'margin:0' }, [cb, t.name]);
            }))]);
            table.appendChild(el('div', { class: 'td-kw' }, [k, ds, ty, el('button', { type: 'button', class: 'small danger-text', text: '×', title: '이 키워드 빼기', onclick: () => { lst.splice(i, 1); mark(); drawRows(); } })]));
          });
        };
        find.addEventListener('input', drawRows);
        withDesc.addEventListener('change', drawRows);
        const nk = el('input', { type: 'text', maxlength: 30, placeholder: '새 키워드' });
        const nd = el('input', { type: 'text', maxlength: 200, placeholder: '설명(선택)' });
        body.append(el('div', { class: 'tr-findbar' }, [el('div', { class: 'tr-find-in' }, [find]), el('label', { class: 'inline', style: 'margin:0' }, [withDesc, '설명까지 찾기'])]),
          el('div', { class: 'td-add' }, [nk, nd, el('button', { type: 'button', class: 'small', text: '+ 추가', onclick: () => {
          const n = nk.value.trim(); if (!n) return; if (lst.some((y) => y.kw === n)) { toast('이미 있는 키워드입니다.'); return; }
          lst.unshift({ kw: n, desc: nd.value.trim(), types: [] }); nk.value = ''; nd.value = ''; mark(); drawRows(); } })]), table);
        drawRows();
      };
      box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: '✏️ 행특 설계 사전 편집' }), el('span', { class: 'muted', text: '[저장]을 눌러야 반영 / 저장 뒤에도 [↩ 앞 사전으로] 한 번' })]),
        tabs, body,
        el('div', { class: 'sheet-foot' }, [el('span', { class: 'muted', text: '⚠ 인적사항은 넣지 마세요.' }), el('span', { class: 'spacer' }),
          el('button', { type: 'button', text: '닫기', onclick: async () => { if (dirty && !(await confirmBox('저장하지 않은 고침이 있습니다. 버리고 닫을까요?', '버리고 닫기'))) return; closeSheet(); } }),
          el('button', { type: 'button', class: 'primary', text: '저장', onclick: async () => {
            d.types.forEach((t) => { t.descs = t.descs.map((x) => x.trim()).filter(Boolean); });
            if (await mutate('trait_dict_save', d)) { dirty = false; closeSheet(); tdAfter('사전을 저장했습니다.'); }
          } })]));
      draw();
    });
  }
  // 설계 엑셀: 양식 내려받기 / 채운 파일 올리기(학생 찾기 확인 → 고른 줄만 넣기)
  async function traitTemplate() {
    if (!R.slot || R.slot.item !== 'behavior') return;
    if (R.sno && !(await runPending(traitSaveKey()))) return;
    const r = await call('trait_template', R.slot.group_id);
    if (r && r.path) toast(`설계 엑셀 양식을 저장했습니다: ${r.path}`, 6000);
  }
  async function traitImport() {
    if (!R.slot || R.slot.item !== 'behavior') return;
    if (R.sno && !(await runPending(traitSaveKey()))) return;
    const r = await call('trait_import_check', R.slot.group_id, null, dropArg());
    if (!r || !r.rows) return;
    const ok = r.rows.filter((x) => x.state !== 'error');
    openSheet((box) => {
      box.style.width = 'min(980px, 95vw)'; box.style.height = 'auto';
      const cbs = [];
      const t = el('table', { class: 'tbl tr-imp' }, [el('tr', {}, ['', '엑셀 행', '학생', '상태', '설계 내용', '확인'].map((h) => el('th', { text: h })))]);
      r.rows.forEach((x) => {
        const cb = x.state === 'error' ? null : el('input', { type: 'checkbox', checked: true });
        if (cb) cbs.push([cb, x]);
        t.appendChild(el('tr', { class: x.state === 'error' ? 'off' : '' }, [el('td', {}, cb ? [cb] : []), el('td', { text: `${x.row}` }), el('td', { text: `${x.sno} ${x.name}` }),
          el('td', { text: x.state === 'new' ? '새로 넣음' : x.state === 'over' ? '지금 설계를 바꿈' : `넣지 않음: ${x.why}` }),
          el('td', { class: 'tr-imp-sum', text: x.summary || '' }), el('td', { class: 'warn-text', text: (x.warnings || []).map((w) => `⚠ ${w}`).join('\n') })]));
      });
      box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: '엑셀로 설계 입력' }), el('span', { class: 'muted', text: `${r.name} / ${R.slot.label}` })]),
        el('div', { class: 'sheet-body' }, [el('div', { class: 'tr-pii', text: TRAIT_PII }),
          el('p', { class: 'hint', text: `읽은 줄 ${r.rows.length}개 / 넣을 수 있는 줄 ${ok.length}개. 체크한 줄만 넣습니다. 이미 설계가 있는 학생은 엑셀 내용으로 바뀝니다(확정한 행특은 그대로).` }), t]),
        el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: closeSheet }),
          el('button', { type: 'button', class: 'primary', disabled: !ok.length, text: '체크한 줄 넣기', onclick: async () => {
            const rows = cbs.filter(([c]) => c.checked).map(([, x]) => x.row);
            if (!rows.length) { toast('넣을 줄을 고르세요.'); return; }
            const o = await mutate('trait_import_apply', R.slot.group_id, rows);
            if (!o) return;
            closeSheet();
            TRS.key = '';
            if (o.failed.length) await alertBox(`${o.done}명 넣었습니다.\n넣지 못한 줄:\n${o.failed.join('\n')}`);
            else toast(`${o.done}명의 설계를 넣었습니다. [🧩 행특 설계 일괄 변환]으로 한꺼번에 만들 수 있습니다.`, 6000);
            await loadSlotStudents();
            if (R.sno) loadStudent(true);
          } })]));
    });
  }
  // ---------- 항목별 기록 › 🪄 프롬프트 마법사 ----------
  const KIND_NAMES = { refine: '정제', polish: '다듬기', synth: '종합', trait: '행특 생성' };
  function recWizCtx(kind, text, rid) {
    return { rec: { gid: R.slot.group_id, item: R.slot.item, sno: R.sno, kind, rid: rid || null, text: text || '', label: `${R.view.student.name} / ${R.slot.label}`, year: ys.year } };
  }
  // AI 버튼과 그 마법사 버튼을 한 덩어리로(보라 꽉 찬 버튼 + 보라 테두리 버튼)
  const aiPair = (aiBtn, wiz) => el('span', { class: 'ai-pair' }, [aiBtn, wiz]);
  function recWizBtn(kind, text, locked) {
    return el('button', { type: 'button', class: 'wiz-btn', disabled: locked, title: `대화하며 다듬거나 양식을 채워 ${KIND_NAMES[kind]} 프롬프트를 만듭니다`, text: '마법사',
      onclick: async () => { if (await flushFinal()) openWizardMenu(recWizCtx(kind, typeof text === 'function' ? text() : text)); } });
  }
  // 마법사로 저장한 프롬프트를 다른 학생 기록에도 적용(각 기록 결과 묶음에 더함, 확정은 학생마다)
  // rc.tag가 있으면(태그별 기록에서 연 대화) 그 태그의 확정 전 기록, 없으면 같은 담당·항목의 확정 전 기록
  async function openRecBulk(rc, pid, pname) {
    let name = pname;
    if (!name) { const l = await rawCall('prompt_list'); const f = l && l.ok ? l.prompts.find((x) => x.id === pid) : null; name = f ? f.name : '저장한 프롬프트'; }
    if (rc.tag) { await openTagTargets(rc.tag, rc.tagName, {}, { pid, pname: name, me: rc.rid, title: '🤖 다른 학생에게도 적용' }); return; }
    if (rc.kind === 'trait') { await openTraitBulk(pid, name); return; }
    const r = await call('rec_ai_targets', rc.gid, rc.item, rc.kind === 'polish' ? 'existing' : 'record');
    if (!r) return;
    const what = rc.kind === 'polish' ? '기존 완성문' : '학생관찰기록';
    const where = rc.label.split(' / ').slice(1).join(' / ') || rc.label;
    const skipped = [r.skipped_closed ? `마감 ${r.skipped_closed}명` : '', r.skipped_inactive ? `비활성 ${r.skipped_inactive}명` : ''].filter(Boolean).join(' / ');
    openAiTargets({ title: '🤖 다른 학생에게도 적용', sub: `'${name}' / ${where} / 확정 전 ${what}`, recs: r.records || [], me: rc.rid, pid, kind: rc.kind,
      hint: `방금 저장한 프롬프트로 고른 기록을 한꺼번에 변환합니다. 결과는 각 기록의 결과 묶음 맨 위에 더해지고, 원문·확정본은 바뀌지 않습니다.${skipped ? ` (${skipped}은 빼고 보여 줍니다)` : ''}`,
      runTitle: `다른 학생에게도 적용 / ${name}`, where: `${where} / ${what}`,
      done: () => { if (R.sno) loadStudent(true); } });
  }
  // 태그 기록 대상 고르기: 이 태그의 확정 전 기록(마감·비활성 제외). opt.pid: 미리 고를 프롬프트, opt.me: 대화한 기록
  async function openTagTargets(tag, tagName, flt, opt) {
    opt = opt || {};
    const d = await call('tag_view', tag, { ...(flt || {}) });
    if (!d) return;
    const all = d.records.filter((x) => !x.confirmed && tvEditable(x) && String(x.orig || '').trim());
    const left = d.records.filter((x) => !tvEditable(x)).length;
    const conf = d.records.filter((x) => x.confirmed).length;
    const recs = all.map((x) => ({ id: x.id, student_no: x.student_no, name: x.name, seq: x.seq, title: `${x.title || ''}${x.title ? ' / ' : ''}${ITEM_LABELS[x.item] || ''}`, text: x.orig, kind: x.kind,
      results: (x.bundle || []).filter((b) => !['prev', 'prev_applied', 'orig'].includes(b.op)).length, raw: x }));
    const kinds = new Set(recs.map((x) => x.kind));
    openAiTargets({ title: opt.title || `🤖 '${tagName}' AI 변환`, sub: `'${tagName}' 태그 / 확정 전 기록${flt && Object.values(flt).some(Boolean) ? ' / 지금 필터 조건' : ''}`, recs, me: opt.me || null, pid: opt.pid || '',
      kind: kinds.size === 1 && kinds.has('existing') ? 'polish' : 'refine',
      hint: `${opt.pid ? '방금 저장한 프롬프트로' : '고른 프롬프트로'} 고른 기록을 한꺼번에 변환합니다. 결과는 각 기록의 결과 묶음 맨 위에 더해지고 원문은 그대로입니다. 확정은 기록마다(또는 선택 줄 [최신 결과로 확정]).${conf ? ` 이미 확정한 ${conf}건` : ''}${left ? `${conf ? ',' : ''} 마감·비활성 ${left}건` : ''}${conf || left ? '은 빼고 보여 줍니다.' : ''}`,
      tip: opt.pid ? null : { text: '💡 처음이라면 한 명으로 먼저 [프롬프트 마법사]에서 대화해 원하는 결과를 만들고, 스킬화해 저장한 뒤 나머지에 적용하세요.',
        btn: '한 명으로 먼저 대화하기', run: (picked) => { const x = (picked[0] || recs[0] || {}).raw; if (x) { closeSheet(); tvWizard(x); } } },
      runTitle: opt.pid ? `다른 학생에게도 적용 / ${opt.pname}` : `'${tagName}' 태그 AI 변환`, where: `'${tagName}' 태그`,
      wiz: (picked) => { const x = (picked[0] || recs[0] || {}).raw; if (x) tvWizard(x); },
      done: () => { if (TV.tag) renderTagView(true); } });
  }
  // 대상 고르기 창(공용): 학생별 기록 목록 → 확인 창(프롬프트·추가 요구·🪄 마법사) → ai_record로 각 기록 결과 묶음에
  function openAiTargets(o) {
    const recs = o.recs || [];
    openSheet((box) => {
      box.style.width = 'min(900px, 94vw)'; box.style.height = 'auto';
      const cbs = [];
      const count = el('b', {});
      const runBtn = el('button', { type: 'button', class: 'primary ai-btn' });
      const picked = () => cbs.filter((x) => x.cb.checked).map((x) => x.x);
      const upd = () => { const n = picked().length; count.textContent = `${n}건 선택`; runBtn.textContent = `🤖 고른 ${n}건 변환`; runBtn.disabled = !n; };
      const list = el('div', { class: 'rb-list' });
      let last = '';
      const dflt = (x) => !x.results && x.id !== o.me;
      recs.forEach((x) => {
        if (x.student_no !== last) { last = x.student_no; list.appendChild(el('div', { class: 'rb-stu', text: `${x.student_no} ${x.name}` })); }
        const cb = el('input', { type: 'checkbox', checked: dflt(x), onchange: upd });
        cbs.push({ cb, x });
        list.appendChild(el('label', { class: 'rb-row' + (x.id === o.me ? ' me' : '') }, [cb,
          el('span', { class: 'rb-meta', text: `${x.seq ? `${x.seq}회` : x.kind === 'existing' ? '기존 완성문' : ''}${x.title ? ` ${x.title}` : ''}${x.id === o.me ? ' (대화한 기록)' : ''}` }),
          el('span', { class: 'rb-text', text: twShort(x.text, 90) }),
          x.results ? el('span', { class: 'badge', text: `결과 ${x.results}개 있음` }) : null]));
      });
      const setAll = (f) => { cbs.forEach((c) => { c.cb.checked = f(c.x); }); upd(); };
      const model = el('select', { 'aria-label': '모델' }); fillModelSelect(model);
      runBtn.addEventListener('click', async () => {
        const pick = picked();
        if (!pick.length) return;
        const out = await aiRun({ title: o.runTitle, kind: o.kind, prompt: o.pid || undefined, remember: false,
          rows: [['대상', `${o.where} / ${pick.length}건 (${new Set(pick.map((x) => x.student_no)).size}명)`], ['모델', model], ['AI 호출', `${pick.length}번`]],
          warn: '기록마다 결과 묶음 맨 위에 더합니다(원문·확정본은 그대로). 확정은 기록마다 합니다.',
          wiz: o.wiz ? () => { closeSheet(); o.wiz(pick); } : null,
          jobs: pick.map((x) => ({ label: `${x.student_no} ${x.name}${x.seq ? ` ${x.seq}회` : ''}`, run: () => api.ai_record(x.id, model.value) })) });
        if (!out) return;
        closeSheet();
        if (out.done) toast(`${out.done}건 변환했습니다. 각 기록의 결과 묶음에서 확인하고 확정하세요.`, 6000);
        if (o.done) o.done();
      });
      box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: o.title }), el('span', { class: 'muted', text: o.sub })]),
        el('div', { class: 'sheet-body' }, [
          o.tip ? el('div', { class: 'cw-tip rb-tip' }, [o.tip.text, ' ', el('button', { type: 'button', class: 'wiz-btn small', text: o.tip.btn, onclick: () => o.tip.run(picked()) })]) : null,
          el('p', { class: 'hint', text: o.hint }),
          el('div', { class: 'tw-row' }, [el('button', { type: 'button', class: 'small', text: '결과 없는 기록만', onclick: () => setAll(dflt) }),
            el('button', { type: 'button', class: 'small', text: '모두 고르기', onclick: () => setAll(() => true) }),
            el('button', { type: 'button', class: 'small', text: '모두 풀기', onclick: () => setAll(() => false) }), el('span', { class: 'spacer' }), count]),
          recs.length ? list : el('p', { class: 'muted', text: '변환할 확정 전 기록이 없습니다.' })]),
        el('div', { class: 'sheet-foot' }, [el('label', { class: 'inline', style: 'margin:0' }, ['모델', model]), el('span', { class: 'spacer' }),
          el('button', { type: 'button', text: '닫기', onclick: () => { closeSheet(); if (o.done) o.done(); } }), runBtn]));
      upd();
    });
  }
  function recUseFor(rc) {
    return { label: `이 항목 ${KIND_NAMES[rc.kind]}의 기본 프롬프트로 바로 쓰기`, done: `다음 ${KIND_NAMES[rc.kind]}부터 이 프롬프트가 기본으로 골라집니다.`,
      apply: async (id) => { await mutate('prompt_pick_set', rc.kind, id); } };
  }
  // 최종안에 글 전체 넣기(덮어쓸 때 확인, [되돌리기]로 원래 최종안)
  async function putFinalText(rc, text) {
    const fin = await savedFinal(rc);
    if (!fin) return;
    const mode = await askFinalMode(fin.text, text, fin.target, rc.label);
    if (!mode) return;
    let prev = fin.text;
    const res = await afterFinalSaved(async () => {
      if (mode === 'append') return mutate('final_append', rc.gid, rc.item, rc.sno, text, rc.year);
      const now = await savedFinal(rc, true);
      if (now) prev = now.text;
      return mutate('edit_final', rc.gid, rc.item, rc.sno, text, rc.year);
    });
    if (!res) return;
    if (mode === 'append') prev = res.prev || '';
    actionToast(mode === 'append' ? '최종안 뒤에 이어 붙였습니다.' : '최종안에 넣었습니다.', '되돌리기', async () => { if (await mutate('edit_final', rc.gid, rc.item, rc.sno, prev || '', rc.year)) { toast('원래 최종안으로 되돌렸습니다.'); if (R.sno === rc.sno) loadStudent(true); } }, 20000);
    if (R.sno === rc.sno && panel === 'records') loadStudent(true);
  }
  // 기록 그대로 최종안으로(학생관찰기록·기존 완성문): 덮어쓸 때 확인, [되돌리기]
  async function adoptRecordFinal(r) {
    const ctx = { gid: R.slot.group_id, item: R.slot.item, sno: R.sno, year: ys.year };
    const add = r.confirmed || r.content === r.orig ? r.content : r.orig;
    const fin = await savedFinal(ctx);
    if (!fin) return;
    const mode = await askFinalMode(fin.text, add, fin.target);
    if (!mode) return;
    let prev = fin.text;
    const res = await afterFinalSaved(async () => {
      if (mode === 'append') return mutate('final_append', ctx.gid, ctx.item, ctx.sno, add, ctx.year);
      const now = await savedFinal(ctx, true); // 창이 떠 있는 동안 고친 글까지(되돌리기 기준)
      if (now) prev = now.text;
      return r.confirmed || r.content === r.orig ? mutate('adopt_record', r.id) : mutate('edit_final', ctx.gid, ctx.item, ctx.sno, r.orig, ctx.year);
    });
    if (!res) return;
    if (mode === 'append') prev = res.prev || '';
    if (!r.confirmed) await mutate('mark_record_confirmed', r.id); // 최종안에 그대로 쓴 기록은 확정으로(목록 '확정/전체')
    loadStudent(true);
    actionToast(mode === 'append' ? '최종안 뒤에 이어 붙였습니다.' : '최종안으로 채택했습니다.', '되돌리기', async () => { if (await mutate('edit_final', ctx.gid, ctx.item, ctx.sno, prev, ctx.year)) { toast('원래 최종안으로 되돌렸습니다.'); if (R.sno === ctx.sno) loadStudent(true); } }, 20000);
  }
  // ---------- 끝 너머 스크롤(사용자 지정 2026-12-15) ----------
  // 긴 글을 쓰는 칸은 끝에 여백(::after 높이 --tail)을 두어 마지막 상자가 스크롤 칸 맨 위에 딱 붙을 때까지만 올라가게 한다.
  // 세로로 긴 화면에서는 기록 칸이 스스로 스크롤하지 않고 바깥(.rec-main)이 스크롤하므로, 가장 가까운 스크롤 칸을 찾아 잰다.
  function tailRoom(host, sel) {
    if (!host || !window.ResizeObserver) return;
    let raf = 0, watched = null;
    const ro = new ResizeObserver(() => sched());
    const scroller = () => { let x = host; while (x && x !== document.body) { const o = getComputedStyle(x).overflowY; if (o === 'auto' || o === 'scroll') return x; x = x.parentElement; } return null; };
    const fit = () => {
      raf = 0;
      if (getComputedStyle(host, '::after').display === 'none') { host.style.setProperty('--tail', '0px'); return; }
      const sc = scroller();
      const boxes = [...host.querySelectorAll(sel)].filter((b) => b.getClientRects().length);
      const box = boxes[boxes.length - 1];
      if (box !== watched) { if (watched) ro.unobserve(watched); watched = box || null; if (box) ro.observe(box); }
      if (!sc || !box) { host.style.setProperty('--tail', '0px'); return; }
      const cur = parseFloat(host.style.getPropertyValue('--tail')) || 0;
      const top = box.getBoundingClientRect().top - sc.getBoundingClientRect().top - sc.clientTop + sc.scrollTop; // 스크롤 안 좌표
      const pad = parseFloat(getComputedStyle(sc).paddingTop) || 0;
      const need = Math.max(0, Math.ceil(top - pad + sc.clientHeight - (sc.scrollHeight - cur)));
      if (Math.abs(need - cur) > 1) host.style.setProperty('--tail', `${need}px`);
    };
    const sched = () => { if (!raf) raf = requestAnimationFrame(fit); };
    new MutationObserver(sched).observe(host, { childList: true, subtree: true });
    ro.observe(host);
    if (host.parentElement) ro.observe(host.parentElement);
    window.addEventListener('resize', sched);
    sched();
  }
  tailRoom($('recRecords'), '.rcard');
  tailRoom($('recFinal'), '.final-sec, .conf-sec, .res-sec');
  tailRoom($('tvMain'), '.tv-rec');
  // ---------- 후보 문장을 최종안에 넣기 ----------
  // 글 칸 높이를 글에 맞춘다(스크롤 없이 한눈에, 한 줄 여유, 최소 min px · 최대 없음). 입력·코드로 넣기·폭 바뀜·접었다 펼침 때 다시 맞춘다.
  // 최종안 칸, 그리고 글을 눌러 고치는 칸 모두(v1.1.10, 사용자 지정 2026-12-03: 확정 기록 등 눌러 고칠 때 칸 안 스크롤이 생기지 않게)
  function fitFinalTa(ta, min = 170) {
    const fit = () => {
      if (!ta.isConnected || !ta.offsetWidth) return;
      const cs = getComputedStyle(ta);
      const edge = parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);
      const line = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.6 || 24; // 마지막 줄이 잘리지 않게 한 줄 여유
      ta.style.height = 'auto';
      ta.style.height = `${Math.max(min, Math.ceil(ta.scrollHeight + edge + line))}px`;
    };
    ta.addEventListener('input', fit);
    const onFs = () => { if (!ta.isConnected) { window.removeEventListener('sgb-fs', onFs); return; } requestAnimationFrame(fit); }; // 다시 그려 사라진 칸은 떼어 냄
    window.addEventListener('sgb-fs', onFs);
    const proto = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
    Object.defineProperty(ta, 'value', { configurable: true, get() { return proto.get.call(this); }, set(v) { proto.set.call(this, v); fit(); } });
    let w = 0;
    if (window.ResizeObserver) new ResizeObserver(() => { if (ta.offsetWidth !== w) { w = ta.offsetWidth; fit(); } }).observe(ta);
    requestAnimationFrame(fit);
  }
  // 최종안의 커서 자리(없으면 맨 끝)에 넣는다. 브라우저 되돌리기(Ctrl+Z)가 되도록 insertText를 쓴다.
  const draftOpen = () => !!(activeDraft && activeDraft.ta && activeDraft.ta.isConnected);
  // 고른 글 넣기: 작성 칸이 열려 있으면 커서 자리에. 최종안이 있으면 [뒤에 이어 붙이기 / 지우고 넣기 / 커서 자리에 넣기]를 묻는다(최종안 칸에서 바꾸므로 Ctrl+Z 됨)
  async function insertSelected(t, done) {
    if (draftOpen()) { if (insertToFinal(t)) { if (done) done(); toast('고른 부분을 작성 칸에 넣었습니다. Ctrl+Z로 되돌릴 수 있습니다.'); } return; }
    const fd = finalDraft;
    if (!fd || !fd.ta || !fd.ta.isConnected) { toast('최종안 칸이 보이는 화면에서 쓸 수 있습니다.'); return; }
    if (fd.ro || fd.ta.disabled) { toast('마감되었거나 읽기 전용이라 최종안에 넣을 수 없습니다.'); return; }
    const ta = fd.ta;
    const mode = await askFinalMode(ta.value, t, R.target, null, true);
    if (!mode) return;
    if (mode === 'append') ta._sel = [ta.value.length, ta.value.length];
    if (mode === 'replace') ta._sel = [0, ta.value.length];
    if (!insertInto(ta, t)) return;
    if (done) done();
    toast(`고른 부분을 최종안${mode === 'append' ? ' 뒤에 붙였습니다' : mode === 'replace' ? '으로 바꿨습니다' : '의 커서 자리에 넣었습니다'}. Ctrl+Z로 되돌릴 수 있습니다.`);
  }
  function insertToFinal(text) {
    if (draftOpen()) return insertInto(activeDraft.ta, text);
    const fd = finalDraft;
    if (!fd || !fd.ta || !fd.ta.isConnected) { toast('최종안 칸이 보이는 화면에서 쓸 수 있습니다.'); return false; }
    if (fd.ro || fd.ta.disabled) { toast('마감되었거나 읽기 전용이라 최종안에 넣을 수 없습니다.'); return false; }
    return insertInto(fd.ta, text);
  }
  function insertInto(ta, text) {
    const [a, b] = ta._sel || [ta.value.length, ta.value.length];
    ta.focus();
    ta.setSelectionRange(a, b);
    let ins = String(text).trim();
    if (!ins) return false;
    if (ta.value.slice(0, a) && !/\s$/.test(ta.value.slice(0, a))) ins = ' ' + ins;
    if (ta.value.slice(b) && !/^\s/.test(ta.value.slice(b))) ins += ' ';
    if (!document.execCommand('insertText', false, ins)) { ta.setRangeText(ins, a, b, 'end'); ta.dispatchEvent(new Event('input')); }
    ta._sel = [ta.selectionStart, ta.selectionEnd];
    return true;
  }
  // 후보 글: 끌어 고르면 [⤵ 최종안에 넣기], 누르면 그 자리에서 고치기(저장·취소, Ctrl+S 저장, Esc 취소)
  function candBody(cd, locked) {
    const body = el('div', { class: 'cand-body' + (locked ? '' : ' editable'), title: locked ? '필요한 부분을 마우스로 끌어 고른 뒤 Ctrl+C로 복사하거나 [⤵ 최종안에 넣기]' : '눌러서 고치기 / 끌어 고르면 [⤵ 최종안에 넣기]', text: cd.text });
    if (locked) return body;
    body.addEventListener('click', () => {
      if (String(window.getSelection() || '').trim()) return; // 끌어 고르는 중이면 편집으로 바꾸지 않음
      const ta = el('textarea', { rows: 2, class: 'cand-edit-ta', 'aria-label': '후보 글 고치기' });
      ta.value = cd.text;
      fitFinalTa(ta, 60);
      const bc = el('span', {}, [bytesEl(bytesOf(cd.text), R.target)]);
      ta.addEventListener('input', () => { bc.replaceChildren(bytesEl(bytesOf(ta.value), R.target)); });
      const save = async () => {
        if (ta.value.trim() === cd.text.trim()) { loadStudent(true); return; }
        if (await mutate('edit_result', cd.id, ta.value)) { toast('후보 글을 고쳤습니다.'); loadStudent(true); }
      };
      const pick = el('button', { type: 'button', class: 'small', text: '⤵ 고른 부분 최종안에', title: '편집 칸에서 고른 부분만 최종안에 넣습니다', onclick: () => {
        const t = ta.value.slice(ta.selectionStart, ta.selectionEnd).trim();
        if (!t) { toast('편집 칸에서 넣을 부분을 먼저 고르세요.'); return; }
        insertSelected(t);
      } });
      pick.addEventListener('mousedown', (e) => e.preventDefault());
      ta.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); e.stopPropagation(); save(); }
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); loadStudent(true); }
      });
      body.replaceWith(el('div', { class: 'cand-edit' }, [ta, el('div', { class: 'rcard-foot' }, [el('button', { type: 'button', class: 'small primary', text: '저장', onclick: save }),
        el('button', { type: 'button', class: 'small', text: '취소', onclick: () => loadStudent(true) }), pick, el('span', { class: 'spacer' }), bc])]));
      setTimeout(() => ta.focus(), 30);
    });
    return body;
  }
  function candEl(cd, locked, extra, isConf) {
    return el('div', { class: 'cand' + (cd.locked ? ' locked' : '') + candKind('synth', !!isConf) }, [
      el('div', { class: 'cand-head' }, [el('b', { text: OP_LABEL[cd.op] || cd.op }), confBadge(!!isConf), cd.meta && cd.meta.edited ? el('span', { class: 'badge', title: 'AI가 만든 뒤 직접 고친 후보', text: '✏️ 고침' }) : null, stdBadge(cd.meta), cd.meta.extra ? el('span', { class: 'badge extra-badge', title: cd.meta.extra, text: `추가 요구: ${cd.meta.extra.length > 24 ? cd.meta.extra.slice(0, 24) + '…' : cd.meta.extra}` }) : null, cd.created_at.slice(5, 16),
        cd.meta.ratios ? `/ 비율 ${cd.meta.ratios.join('/')}%` : '', el('span', { class: 'spacer' }), bytesEl(cd.bytes, R.target)]),
      candBody(cd, locked),
      aiSrcLine(cd),
      el('div', { class: 'rcard-foot' }, [...(extra || []), el('span', { class: 'spacer' }),
        el('button', { type: 'button', class: 'small', title: '새 결과가 생겨도 지우지 않음', text: cd.locked ? '🔒 보관 잠금됨' : '🔓 보관 잠금', onclick: async () => { if (await mutate('lock_result', cd.id, !cd.locked)) loadStudent(true); } }),
        el('button', { type: 'button', class: 'small link danger-text', disabled: locked, text: '삭제', onclick: async () => { if (await mutate('delete_result', cd.id)) loadStudent(true); } })]),
    ]);
  }
  async function aiRecord(r, btn) {
    const what = r.kind === 'existing' ? '기존 완성문 AI 변환(다듬기)' : '원문 AI 변환(정제)';
    const out = await busyRun(btn, `rec${r.id}`, () => aiRun({
      title: what, kind: r.kind === 'existing' ? 'polish' : 'refine',
      rows: [['학생', `${R.view.student.name} / ${R.slot.label}`], ['대상', `${r.kind === 'existing' ? '기존 완성문' : `${r.seq}회 기록 원문`}${r.title ? ` / ${r.title}` : ''} (${bytesOf(r.orig)} Byte)`], ['모델', $('recModel')]],
      warn: '결과는 이 기록의 결과 묶음 맨 위에 더해집니다(원문·이전 결과는 그대로). 확정은 따로 합니다.',
      wiz: async () => { if (await flushFinal()) openWizardMenu(recWizCtx(r.kind === 'existing' ? 'polish' : 'refine', r.orig, r.id)); },
      jobs: [{ run: () => api.ai_record(r.id, $('recModel').value) }],
    }));
    if (!out || !out.done) return;
    BO.open.add(r.id);
    toast('변환 결과를 만들었습니다. 기록 아래 결과 묶음 맨 위에 있습니다.');
    loadStudent(true);
  }

  // 고른 학생관찰기록 여러 건 정제(동시에 보냄). 기존 완성문은 빼고 한다.
  async function aiRecords(recs, btn) {
    if (!recs.length) return;
    const out = await busyRun(btn, `recs${R.sno}`, () => aiRun({
      title: '선택 기록 AI 변환(정제)', kind: 'refine',
      rows: [['학생', `${R.view.student.name} / ${R.slot.label}`], ['대상', `기록 ${recs.length}건 (${recs.map((r) => `${r.seq}회`).join(', ')})`], ['모델', $('recModel')]],
      warn: '기록마다 원문 변환 결과를 하나씩 결과 묶음에 더합니다. 확정은 기록마다 따로 합니다.',
      jobs: recs.map((r) => ({ label: `${r.seq}회${r.title ? ` ${r.title}` : ''}`, run: () => api.ai_record(r.id, $('recModel').value) })),
    }));
    if (!out) return;
    recs.forEach((r) => BO.open.add(r.id));
    if (out.done) toast(`${out.done}건의 변환 결과를 만들었습니다. 각 기록 아래 결과 묶음에 있습니다.`);
    loadStudent(true);
  }

  // list: 태그 목록(없으면 항목별 기록 화면의 목록)
  function tagPicker(selected, list) {
    const box = el('div', { class: 'tagpick' });
    const set = new Set((selected || []).slice(0, 1));
    const all = () => list || (R.view && R.view.tags) || [];
    const draw = () => {
      box.innerHTML = '';
      // 자료 하나에 태그 하나(태그 = 생기부에 넣을 한 묶음): 다른 태그를 누르면 바뀌고, 다시 누르면 해제
      all().forEach((t) => box.appendChild(el('button', { type: 'button', class: (set.has(t.id) ? 'on' : '') + tagC(t.id), text: t.name, onclick: () => { const on = set.has(t.id); set.clear(); if (!on) set.add(t.id); draw(); } })));
      if (!all().length) box.appendChild(el('span', { class: 'muted', text: '태그가 없습니다. 메뉴의 [태그]에서 만드세요.' }));
      else box.appendChild(el('span', { class: 'muted small-note', text: '태그는 하나만(태그 = 한 묶음)' }));
    };
    draw();
    box.value = () => [...set];
    return box;
  }
  function recordForm(r, kind) {
    const existing = kind === 'existing';
    openSheet((box) => {
      box.style.height = 'auto';
      box.style.width = 'min(860px, 94vw)';
      // 날짜는 선택: 기본은 넣지 않음. 날짜가 있는 기록을 고칠 때는 켜진 채로 연다.
      // 꺼져 있으면 날짜 칸을 숨기고 '날짜 없이 저장'. 켜는 순간 오늘(또는 원래 날짜)을 채운다.
      const had = !!(r && r.date);
      const date = el('input', { type: 'date', value: had ? r.date : '', hidden: !had });
      const dateNote = el('span', { class: 'muted' });
      const syncDate = () => {
        date.hidden = !useDate.checked;
        if (useDate.checked && !date.value) date.value = had ? r.date : todayStr();
        dateNote.textContent = useDate.checked ? '' : had ? `저장하면 원래 날짜(${md(r.date)})를 지웁니다` : '날짜 없이 저장';
        dateNote.className = !useDate.checked && had ? 'danger-text' : 'muted';
      };
      const useDate = el('input', { type: 'checkbox', checked: had, onchange: () => syncDate() });
      syncDate();
      const title = el('input', { type: 'text', class: 'grow', placeholder: existing ? '예: 1학기 작성본' : '예: 진로 독서 감상문', value: r ? r.title : (existing ? '이미 쓴 생기부' : '') });
      const content = el('textarea', { rows: 12, placeholder: existing ? '이미 작성한 생기부 문장을 붙여넣으세요.' : '활동 내용, 학생 글, 관찰 메모 등을 적으세요. 학번·이름은 적지 않아도 됩니다.', value: r ? recText(r) : '' });
      const bc = el('span', { class: 'bytes' });
      const upd = () => { setBytes(bc, bytesOf(content.value)); };
      content.addEventListener('input', upd);
      upd();
      const tags = tagPicker(r ? r.tags.map((t) => t.id) : []);
      addTo(box, 
        el('div', { class: 'sheet-head' }, [el('h2', { text: `${r ? '기록 수정' : existing ? '이미 쓴 생기부 넣기' : '학생관찰기록 추가'} / ${R.view.student.name}` }), el('span', { class: 'muted', text: R.slot.label })]),
        existing ? null : el('div', { class: 'inline' }, [el('label', { class: 'date-opt' }, [useDate, '날짜 넣기']), date, dateNote, el('label', { style: 'margin:0' }, ['활동명']), title]),
        existing ? el('div', { class: 'inline' }, [el('label', { style: 'margin:0' }, ['제목']), title]) : null,
        el('label', { text: '태그' }), tags,
        el('label', {}, [r && r.confirmed ? '✔ 확정본 ' : r ? '원문 ' : '내용 ', bc]), content,
        r && r.confirmed && r.orig !== r.content ? el('details', { style: 'margin-top:8px' }, [el('summary', { text: '원문 보기' }), el('div', { class: 'rcard-body', text: r.orig })]) : null,
        el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: closeSheet }),
          el('button', { type: 'button', class: 'primary', text: '저장', onclick: async () => {
            const data = { date: existing || !useDate.checked ? '' : date.value, title: title.value, tag_ids: tags.value(), kind };
            if (r && !r.confirmed) data.orig = content.value; else data.content = content.value;
            const res = r ? await mutate('update_record', r.id, data) : await mutate('add_record', R.slot.group_id, R.slot.item, R.sno, data);
            if (!res) return;
            closeSheet();
            const bh = banSummary(banFind(content.value));
            if (bh.length) toast(`${r ? '고쳤습니다' : '추가했습니다'}. 기재 유의어 ${bh.length}개가 있습니다: ${bh.join(' / ')}`, 7000);
            else toast(r ? '고쳤습니다.' : '추가했습니다.');
            const s = R.students.find((x) => x.student_no === R.sno);
            if (s && !r) s.records += 1;
            loadStudent(true);
          } })]),
      );
      setTimeout(() => content.focus(), 50);
    });
  }
  function bulkTag() {
    const ids = [...R.selected];
    openSheet((box) => {
      box.style.height = 'auto';
      box.style.width = 'min(560px, 92vw)';
      const tags = tagPicker([]);
      box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: `태그 일괄 지정 / ${ids.length}건` })]), el('p', { class: 'hint', text: '고른 기록을 그 태그 하나로 바꿉니다(자료 하나에 태그 하나).' }), tags,
        el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: closeSheet }),
          el('button', { type: 'button', text: '고른 태그 빼기', onclick: async () => { if (await mutate('tag_records', ids, tags.value(), 'remove')) { closeSheet(); loadStudent(true); } } }),
          el('button', { type: 'button', class: 'primary', text: '이 태그로 바꾸기', onclick: async () => { if (!tags.value().length) { toast('태그를 고르세요.'); return; } if (await mutate('tag_records', ids, tags.value(), 'add')) { closeSheet(); toast('태그를 바꿨습니다.'); loadStudent(true); } } })]));
    });
  }

  // 비중 계산(app/weights.py와 같은 규칙) — 화면 미리보기용
  function computeWeights(items, sumCheck) {
    const ws = items.map((it) => (it.weight === '' || it.weight === null || it.weight === undefined ? null : Number(it.weight)));
    if (ws.some((w) => w !== null && (!isFinite(w) || w < 0))) return { error: '비중은 0 이상의 숫자로 입력하세요.' };
    const bs = items.map((it) => Math.max(1, it.bytes || 0));
    const given = ws.reduce((a, w) => a + (w === null ? 0 : w), 0);
    const free = ws.map((w, i) => (w === null ? i : -1)).filter((i) => i >= 0);
    const fb = free.reduce((a, i) => a + bs[i], 0);
    const raw = ws.slice();
    if (sumCheck) {
      if (given > 100 + 1e-9) return { error: `지정한 비중의 합이 ${given}%로 100%를 넘습니다.` };
      const rest = 100 - given;
      if (free.length) { if (rest <= 1e-9) return { error: '비워 둔 기록에 나눠 줄 비율이 남지 않았습니다.' }; free.forEach((i) => { raw[i] = (rest * bs[i]) / fb; }); }
      else if (Math.abs(given - 100) > 1e-6) return { error: `비중의 합이 ${given}%입니다. 100%가 되도록 맞춰 주세요.` };
    } else if (free.length) {
      const rest = 100 - given;
      const base = rest <= 0 ? (given / (ws.length - free.length)) * free.length : rest;
      free.forEach((i) => { raw[i] = (base * bs[i]) / fb; });
    }
    const total = raw.reduce((a, b) => a + b, 0);
    if (total <= 0) return { error: '비중이 모두 0입니다.' };
    return { ratios: raw.map((x) => x / total) };
  }
  // 최종안 [옵션 ▾ › 비중으로 분량 맞추기]: 확정 기록만, 확정 기록 칸 순서대로
  async function openSynth(recs) {
    recs = recs || R.view.records.filter((r) => r.confirmed);
    if (!recs.length) { alertBox('확정 기록이 없습니다. 왼쪽 기록에서 먼저 확정하세요.'); return; }
    openSheet((box) => {
      const inputs = {};
      let sumCheck = !!R.view.weight_sum_check;
      const t = el('table', { class: 'tbl wtbl' });
      const sumLine = el('div', { class: 'sum-line' });
      const runBtn = el('button', { type: 'button', class: 'primary ai-btn', text: 'AI로 분량 맞추기' });
      const redraw = () => {
        const items = recs.map((r) => ({ bytes: r.bytes, weight: inputs[r.id].value }));
        const res = computeWeights(items, sumCheck);
        recs.forEach((r, i) => {
          const cell = t.querySelector(`[data-applied="${r.id}"]`);
          cell.textContent = res.ratios ? `${(res.ratios[i] * 100).toFixed(1)}% / 약 ${Math.round(res.ratios[i] * R.target)} Byte` : '-';
          inputs[r.id].placeholder = res.ratios && inputs[r.id].value === '' ? `자동 ${(res.ratios[i] * 100).toFixed(0)}` : '';
        });
        sumLine.className = 'sum-line' + (res.error ? ' bad' : '');
        sumLine.textContent = res.error ? '✕ ' + res.error : `✔ 적용 비율 합계 100% / 목표 ${R.target}바이트`;
        runBtn.disabled = !!res.error;
      };
      t.appendChild(el('tr', {}, ['기록', '길이', '비중(%)', '적용 비율 / 예상 분량'].map((h) => el('th', { text: h }))));
      recs.forEach((r) => {
        inputs[r.id] = el('input', { type: 'number', min: 0, step: 5, value: r.weight === null || r.weight === undefined ? '' : r.weight, oninput: redraw });
        t.appendChild(el('tr', {}, [el('td', { text: `${r.kind === 'existing' ? '기존 완성문' : r.seq + '회'} ${r.title || ''}`.trim() }), el('td', { text: `${r.bytes} Byte` }), el('td', {}, [inputs[r.id]]), el('td', { 'data-applied': r.id, class: 'auto-w' })]));
      });
      const chk = el('input', { type: 'checkbox', checked: sumCheck, onchange: (e) => { sumCheck = e.target.checked; redraw(); } });
      const lead = el('input', { type: 'checkbox', checked: titleLeadGet(), onchange: (e) => titleLeadSet(e.target.checked) });
      const titled = recs.filter((r) => (r.title || '').trim()).length;
      const model = el('select', {});
      fillModelSelect(model);
      model.value = $('recModel').value;
      runBtn.addEventListener('click', async () => {
        const wm = {};
        recs.forEach((r) => { wm[r.id] = inputs[r.id].value; });
        const out = await busyRun(runBtn, `synth${R.sno}`, () => aiRun({
          title: '비중으로 분량 맞추기', skipConfirm: true, remember: false, titleLead: lead.checked,
          jobs: [{ label: `${R.view.student.name} / ${modelName(model)}`, run: () => api.ai_synth(R.slot.group_id, R.slot.item, R.sno, recs.map((r) => r.id), wm, model.value, sumCheck, null) }],
        }));
        if (!out || !out.done) return;
        const res = out.results[0];
        closeSheet();
        revealResults();
        const size = res.bytes ? ` (${res.bytes} Byte / 목표 ${res.target} Byte)` : '';
        toast((res.dropped ? 'AI 분량 맞춤 후보를 만들고 가장 오래된 후보를 지웠습니다.' : 'AI 분량 맞춤 후보를 만들었습니다. 오른쪽 아래 [AI 분량 맞춤 후보]에서 확인하세요.') + size, 5000);
        loadStudent(true);
      });
      box.append(
        el('div', { class: 'sheet-head' }, [el('h2', { text: `비중으로 분량 맞추기 / ${R.view.student.name}` }), el('span', { class: 'muted', text: `${R.slot.label} / 확정 기록 ${recs.length}건 / 목표 ${R.target} Byte` })]),
        el('div', { class: 'sheet-body' }, [
          el('p', { class: 'hint', text: '확정 기록마다 비중만큼의 분량으로 원문을 덜어내 한 글로 잇습니다. 새로 쓰지 않고, 덜 중요한 문장·문단을 빼거나 문장을 짧게 하며, 뺀 자리가 어색한 곳만 조금 다듬습니다. 이미 자기 몫보다 짧은 기록은 그대로 둡니다. 결과가 목표를 넘으면 자동으로 한두 번 더 줄입니다. 결과는 최종안에 바로 들어가지 않고 [AI 분량 맞춤 후보]에 쌓입니다. 비중을 비워 두면 기록 길이에 비례해 나눕니다. 입력한 비중은 기록에 저장됩니다.' }),
          t, sumLine,
          el('div', { class: 'map-row' }, [el('label', {}, [chk, '비중 합계 100% 검사']),
            el('label', { title: TITLE_LEAD_TIP }, [lead, '기록 제목을 넣어 시작', el('span', { class: 'muted', text: titled ? ` (제목 있는 기록 ${titled}건)` : ' (제목 있는 기록 없음)' })]), el('label', {}, ['모델', model])]),
          el('p', { class: 'hint', text: '[AI로 분량 맞추기]를 누르면 확인 창 없이 바로 실행합니다(고정 지침 / 프롬프트 목록과 상관없음). AI에는 명렬의 학번·이름 없이 기록 내용과 비율만 보냅니다(본문에 적힌 이름은 그대로 갑니다). 후보가 가득 차 있으면 잠그지 않은 가장 오래된 후보가 지워집니다.' }),
        ]),
        el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: closeSheet }), runBtn]),
      );
      redraw();
    });
  }

  function renderFinal() {
    const box = $('recFinal');
    box.innerHTML = '';
    const v = R.view;
    const f = v.final;
    const closed = !!(f && f.closed);
    const ro = closed || !!ys.archived;
    let fmeta = {};
    try { fmeta = f ? JSON.parse(f.meta || '{}') : {}; } catch (e) { fmeta = {}; }
    const finSec = el('div', { class: 'final-sec' });
    box.appendChild(finSec);
    finSec.appendChild(el('div', { class: 'sec-title' }, [foldBtn('final', finSec, '최종안'), el('span', { class: 'muted', text: `목표 ${R.target} Byte` }), stdBadge(fmeta)]));
    const pairBox = pairInfo(v.pair);
    if (pairBox) finSec.appendChild(pairBox);
    const fb = el('div', { class: 'final-box' + (f ? ' has' : '') + (closed ? ' closed' : '') });
    if (f && f.stale && !closed) {
      fb.appendChild(f.source === 'join'
        ? el('div', { class: 'stale' }, ['! 이어 붙인 뒤 확정 기록이 바뀌었습니다. ', el('button', { type: 'button', class: 'small', disabled: ro, text: '다시 이어 붙이기', onclick: () => openJoin() })])
        : el('div', { class: 'stale', text: '! 최종안을 넣은 뒤 기록이 바뀌었습니다. 내용을 확인하세요.' }));
    }
    const ta = el('textarea', { value: f ? f.text : '', placeholder: '아직 최종안이 없습니다. 아래 확정 기록을 [이어 붙이기]하거나 여기에 직접 쓰세요.', disabled: ro });
    const bc = el('span', {});
    const upd = () => { bc.innerHTML = ''; bc.appendChild(bytesEl(bytesOf(ta.value), R.target)); };
    ta.addEventListener('input', () => { upd(); saveState.textContent = '저장 중…'; finalAutoSave(); });
    fitFinalTa(ta);
    // 후보 문장을 넣을 자리: 마지막 커서 위치를 기억(없으면 맨 끝)
    const keepSel = () => { ta._sel = [ta.selectionStart, ta.selectionEnd]; };
    ['keyup', 'click', 'select', 'blur'].forEach((ev) => ta.addEventListener(ev, keepSel));
    const saveState = el('span', { class: 'muted' });
    const ctx = R.viewCtx;
    finalDraft = { ctx, saved: f ? f.text : '', ta, state: saveState, ro };
    const saveBtn = el('button', { type: 'button', hidden: true, text: '저장' });
    const polishBtn = el('button', { type: 'button', class: 'ai-btn', disabled: ro || !f || pairFull(), title: pairFull() ? PAIR_FULL_TIP : '최종안을 AI로 다듬어 후보로 만듭니다', text: '다듬기(AI)' });
    const polishWiz = recWizBtn('polish', () => ta.value, ro || !f);
    polishBtn.addEventListener('click', async () => {
      if (!(await flushFinal())) return;
      const out = await busyRun(polishBtn, `synth${R.sno}`, () => aiRun({
        title: '최종안 다듬기', kind: 'polish',
        rows: [['학생', `${R.view.student.name} / ${R.slot.label}`], ['최종안', `${bytesOf(ta.value)} Byte → 목표 ${R.target} Byte`], ['모델', $('recModel')]],
        warn: `${DROP_WARN} 최종안 자체는 바뀌지 않고 후보로 만듭니다.`,
        jobs: [{ run: () => api.ai_polish_final(R.slot.group_id, R.slot.item, R.sno, $('recModel').value) }],
      }));
      if (out && out.done) { revealResults(); toast('다듬기 후보를 만들었습니다. 최종안 아래 후보에서 확인하세요.'); loadStudent(true); }
    });
    const closeBtn = closed
      ? el('button', { type: 'button', class: 'btn-close', disabled: !!ys.archived, text: '마감 해제', onclick: async () => { if (await mutate('set_closed', R.slot.group_id, R.slot.item, R.sno, false)) { toast('마감을 해제했습니다.'); loadStudent(true); } } })
      : el('button', { type: 'button', class: 'btn-close' + (recNext() === 'close' ? ' is-next' : ''), disabled: !f || !!ys.archived, text: '■ 마감', title: f ? '검토를 끝내고 편집을 잠급니다' : '최종안이 있어야 마감할 수 있습니다', onclick: async () => {
        const c = ctx;
        if (await afterFinalSaved(() => mutate('set_closed', c.gid, c.item, c.sno, true))) { toast('마감했습니다. 다음 학생으로 넘어가세요.'); loadStudent(true); }
      } });
    // 직접 쓴 글이 저장되면 마감·다듬기 버튼과 학생 상태를 바로 맞춘다
    finalDraft.onSaved = (text) => {
      const has = !!text.trim();
      if (!closed) {
        closeBtn.disabled = !has || !!ys.archived;
        closeBtn.title = has ? '검토를 끝내고 편집을 잠급니다' : '최종안이 있어야 마감할 수 있습니다';
        polishBtn.disabled = ro || !has || pairFull();
        polishWiz.disabled = ro || !has;
      }
      if (R.view !== v) return;
      v.final = has ? { ...(v.final || {}), text, closed: false, stale: false } : null;
      const st = R.students.find((s) => s.student_no === ctx.sno);
      if (st && R.sno === ctx.sno && st.status !== 'closed') {
        st.status = has ? 'final' : (v.records.length || v.results.length) ? 'progress' : 'none';
        renderStudentList();
      }
    };
    upd();
    // [옵션 ▾]: 최종안 다듬기(AI) · 🪄 마법사
    const conf = v.records.filter((r) => r.confirmed);
    const optMenu = el('details', { class: 'opt-menu' }, [el('summary', { text: '옵션 ▾' }), el('div', { class: 'opt-list' }, [polishBtn, polishWiz])]);
    fb.append(banWrap(ta), el('div', { class: 'final-actions' }, [bc, saveState, el('span', { class: 'spacer' }), spellBtn(() => ta.value), saveBtn, optMenu, closeBtn]));
    if (closed) fb.appendChild(el('div', { class: 'hint', text: `■ ${f.closed_at || ''} 마감 — 기록·AI·최종안 편집이 잠겼습니다. 조회·복사·내보내기는 됩니다.` }));
    finSec.appendChild(fb);

    // 확정 기록: 왼쪽에서 확정한 기록이 여기 쌓인다. 끌어서 순서, 눌러서 바로 고치기(왼쪽과 같은 자료)
    const confSec = el('div', { class: 'conf-sec' });
    box.appendChild(confSec);
    const unc = v.records.filter((r) => !r.confirmed);
    confSec.appendChild(el('div', { class: 'sec-title' }, [foldBtn('confirmed', confSec, `확정 기록 ${conf.length}건`), el('span', { class: 'spacer' }),
      el('button', { type: 'button', class: 'btn-join' + (recNext() === 'join' ? ' is-next' : ''), disabled: ro || !conf.length, title: '확정 기록을 이 순서대로 내용 그대로 이어 최종안에 넣습니다', text: '이어 붙이기 → 최종안', onclick: () => openJoin() }),
      el('button', { type: 'button', class: 'ai-btn', disabled: ro || !conf.length || pairFull(), title: pairFull() ? PAIR_FULL_TIP : '확정 기록을 비중대로 AI가 목표 분량에 맞춰 한 글로 씁니다(결과는 아래 후보로)', text: '비중으로 분량 맞추기', onclick: () => openSynth(conf) })]));
    if (!conf.length) confSec.appendChild(el('p', { class: 'hint', text: '왼쪽 기록에서 [원문 그대로 확정]·[✔ 이걸로 확정]·[✍ 직접 작성]으로 확정하면 여기에 쌓입니다.' }));
    const rows = conf.map((r, i) => ({ id: r.id, el: confRow(r, i, ro) }));
    const handle = sortable(rows, async (ids) => {
      const all = v.records.map((r) => r.id);
      const slots = all.map((id, k) => (ids.includes(id) ? k : -1)).filter((k) => k >= 0);
      slots.forEach((k, j) => { all[k] = ids[j]; });
      if (await mutate('reorder_records', ctx.gid, ctx.item, ctx.sno, all)) loadStudent(true);
    }, ro || conf.length < 2);
    rows.forEach((x) => { x.el.querySelector('.conf-head').prepend(handle(x.id)); confSec.appendChild(x.el); });
    if (conf.length && unc.length) confSec.appendChild(el('p', { class: 'muted small-note', text: `확정 안 된 기록 ${unc.length}건은 빠집니다: ${unc.map(recName).join(', ')}` }));

    const resSec = el('div', { class: 'res-sec' });
    box.appendChild(resSec);
    const resFold = foldBtn('results', resSec, `AI 분량 맞춤 후보 ${v.results.length}/3`);
    resFold.classList.add('ai-title');
    resSec.appendChild(el('div', { class: 'sec-title' }, [resFold, el('span', { class: 'muted', text: '잠금 포함 최근 3개 보관' })]));
    if (!v.results.length) resSec.appendChild(el('p', { class: 'hint', text: '확정 기록의 [비중으로 분량 맞추기]나 최종안 [옵션 ▾ › 다듬기(AI)]를 하면 여기에 후보가 생깁니다.' }));
    v.results.slice().reverse().forEach((cd) => resSec.appendChild(candEl(cd, ro, [
      el('button', { type: 'button', class: 'small btn-confirm', disabled: ro, text: '✔ 최종안으로', onclick: async () => {
        const fin = await savedFinal(ctx);
        if (!fin) return;
        const mode = await askFinalMode(fin.text, cd.text, fin.target);
        if (!mode) return;
        let prev = fin.text;
        const res = await afterFinalSaved(async () => {
          if (mode === 'append') return mutate('final_append', ctx.gid, ctx.item, ctx.sno, cd.text, ctx.year);
          const now = await savedFinal(ctx, true);
          if (now) prev = now.text;
          return mutate('adopt_result', cd.id);
        });
        if (res) {
          if (mode === 'append') prev = res.prev || '';
          loadStudent(true);
          actionToast(mode === 'append' ? '최종안 뒤에 이어 붙였습니다.' : '최종안으로 넣었습니다.', '되돌리기', async () => { if (await mutate('edit_final', ctx.gid, ctx.item, ctx.sno, prev, ctx.year)) { toast('원래 최종안으로 되돌렸습니다.'); if (R.sno === ctx.sno) loadStudent(true); } }, 20000);
        }
      } }),
      el('button', { type: 'button', class: 'small', text: '정보', onclick: () => candInfo(cd) }),
    ], !!(v.final && (v.final.text || '').trim() && v.final.text.trim() === (cd.text || '').trim()))));
  }
  const recName = (r) => (r.kind === 'trait' ? '🧩 행특 설계' : `${r.kind === 'existing' ? '기존 완성문' : r.seq + '회'}${r.title ? ' ' + r.title : ''}`);
  // 확정 기록 한 줄: 누르면 그 자리에서 고치기(왼쪽 카드의 확정본과 같은 자료)
  function confRow(r, i, ro) {
    const row = el('div', { class: 'conf-row' });
    const text = el('div', { class: 'conf-text', title: ro ? '' : '눌러서 고치기', text: r.content });
    const head = el('div', { class: 'conf-head' }, [el('b', { text: `${i + 1}. ${recName(r)}` }), ...r.tags.map((t) => el('span', { class: 'tag' + tagC(t.id), text: t.name })), el('span', { class: 'spacer' }), bytesEl(r.bytes, 0)]);
    row.append(head, text);
    if (!ro) text.addEventListener('click', () => {
      if (String(window.getSelection() || '').trim()) return; // 끌어 고르는 중이면 편집으로 바꾸지 않음
      const ta = el('textarea', { rows: 2, value: r.content });
      fitFinalTa(ta, 60);
      const save = el('button', { type: 'button', class: 'small primary', text: '저장', onclick: async () => {
        if (ta.value.trim() === r.content.trim()) { loadStudent(true); return; }
        if (await mutate('update_record', r.id, { content: ta.value })) { toast('확정본을 고쳤습니다(왼쪽 기록도 같이 바뀝니다).'); loadStudent(true); }
      } });
      text.replaceWith(el('div', { class: 'conf-edit' }, [ta, el('div', { class: 'rcard-foot' }, [save, el('button', { type: 'button', class: 'small', text: '취소', onclick: () => loadStudent(true) })])]));
      setTimeout(() => ta.focus(), 30);
    });
    return row;
  }
  const joinText = (texts) => texts.map((t) => String(t || '').split(/\s+/).filter(Boolean).join(' ')).filter(Boolean).join(' ');
  // [이어 붙이기 → 최종안]: 순서를 한 번 더 보여 주고 묻는다. 내용은 그대로, 띄어쓰기 한 칸으로 잇는다.
  function openJoin() {
    const v = R.view;
    const ctx = { ...R.viewCtx };
    let order = v.records.filter((r) => r.confirmed);
    if (!order.length) { alertBox('확정 기록이 없습니다.'); return; }
    const off = new Set(); // 이번 최종안에서 뺀 기록(확정은 그대로)
    const use = () => order.filter((r) => !off.has(r.id));
    openSheet((box) => {
      box.style.height = 'auto';
      box.style.width = 'min(760px, 94vw)';
      const list = el('div', { class: 'join-list' });
      const pv = el('div', { class: 'cmp-text join-preview' });
      const bc = el('div', {});
      const draw = () => {
        list.innerHTML = '';
        let no = 0;
        const rows = order.map((r) => {
          const on = !off.has(r.id);
          if (on) no += 1;
          const cb = el('input', { type: 'checkbox', checked: on, 'aria-label': `${recName(r)} 넣기`, title: '끄면 이번 최종안에서 뺍니다(확정은 그대로)',
            onchange: (e) => { if (e.target.checked) off.delete(r.id); else off.add(r.id); draw(); } });
          return { id: r.id, el: el('div', { class: 'join-row' + (on ? '' : ' off') }, [cb, el('b', { text: on ? `${no}. ${recName(r)}` : `빼기 / ${recName(r)}` }), el('span', { class: 'muted', text: `${r.bytes} Byte` }),
            el('span', { class: 'spacer' })]) };
        });
        const handle = sortable(rows, (ids) => { order = ids.map((id) => order.find((r) => r.id === id)); draw(); }, order.length < 2);
        rows.forEach((x) => { x.el.prepend(handle(x.id)); list.appendChild(x.el); });
        const t = joinText(use().map((r) => r.content));
        pv.textContent = t || '(넣을 기록을 하나 이상 고르세요)';
        bc.innerHTML = '';
        bc.appendChild(bytesEl(bytesOf(t), R.target));
        go.disabled = !use().length;
      };
      const unc = v.records.filter((r) => !r.confirmed);
      const go = el('button', { type: 'button', class: 'primary', text: '최종안으로 넣기' });
      go.disabled = true;
      go.addEventListener('click', async () => {
        const pick = use();
        if (!pick.length) return;
        const fin = await savedFinal(ctx);
        if (!fin) return;
        const mode = await askFinalMode(fin.text, joinText(pick.map((r) => r.content)), fin.target);
        if (!mode) return;
        // 넣을 기록과 함께 화면 순서 전체(뺀 기록 포함)를 보내 기록 순서로 저장한다
        const res = await afterFinalSaved(() => mutate('join_confirmed', ctx.gid, ctx.item, ctx.sno, pick.map((r) => r.id), mode === 'append', order.map((r) => r.id)));
        if (!res) return;
        closeSheet();
        loadStudent(true);
        actionToast(`${pick.length < order.length ? `확정 기록 ${order.length}건 중 ${pick.length}건을` : `확정 기록 ${order.length}건을`} 이어 최종안${mode === 'append' ? ' 뒤에 붙였습니다' : '에 넣었습니다'}.`, '되돌리기', async () => { if (await mutate('edit_final', ctx.gid, ctx.item, ctx.sno, res.prev || '', ctx.year)) { toast('원래 최종안으로 되돌렸습니다.'); if (R.sno === ctx.sno) loadStudent(true); } }, 20000);
      });
      addTo(box,
        el('div', { class: 'sheet-head' }, [el('h2', { text: `확정 기록 이어 붙이기 / ${v.student.name}` }), el('span', { class: 'muted', text: `${R.slot.label} / 목표 ${R.target} Byte` })]),
        el('p', { class: 'hint', text: '이 순서대로 확정본을 내용 그대로 이어 최종안에 넣습니다(띄어쓰기 한 칸, 줄바꿈 없음). 체크를 끄면 이번 최종안에서만 빠집니다(확정은 그대로). 바꾼 순서는 기록 순서에도 저장됩니다.' }),
        list,
        unc.length ? el('p', { class: 'muted small-note', text: `확정 안 된 기록 ${unc.length}건은 빠집니다: ${unc.map(recName).join(', ')}` }) : null,
        el('div', { class: 'col-label' }, ['미리보기 ', bc]), pv,
        el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: closeSheet }), go]));
      draw();
    });
  }

  // 위쪽 [⛓ 전체 학생 이어 붙이기]: 활동(태그) 순서를 한 번 정해 모든 학생에게. 없는 활동은 건너뛴다.
  async function openJoinBulk() {
    if (!(await leaveOk())) return;
    const s = R.slot;
    const v = await call('join_bulk_view', s.group_id, s.item);
    if (!v) return;
    if (!v.activities.length) { alertBox('이 항목에 확정 기록이 있는 학생이 없습니다. 학생마다 기록을 먼저 확정하세요.'); return; }
    let order = v.activities.slice();
    const st = v.students;
    const eligible = st.filter((x) => x.active && !x.closed && x.has_confirmed);
    const withFinal = eligible.filter((x) => x.has_final);
    openSheet((box) => {
      box.style.height = 'auto';
      box.style.width = 'min(820px, 94vw)';
      const list = el('div', { class: 'join-list' });
      const over = el('input', { type: 'radio', name: 'jbScope' });
      const onlyNew = el('input', { type: 'radio', name: 'jbScope', checked: true });
      const pick = el('select', {}, eligible.map((x) => el('option', { value: x.student_no, text: `${x.student_no} ${x.name}${x.has_final ? ' (최종안 있음)' : ''}` })));
      const pv = el('div', { class: 'cmp-text join-preview' });
      const pvb = el('span', {});
      const count = el('span', { class: 'muted' });
      const go = el('button', { type: 'button', class: 'primary' });
      let plan = {};
      let req = 0;
      const refresh = async () => {
        const my = ++req;
        const r = await call('join_bulk_preview', s.group_id, s.item, order.map((a) => a.tag_id));
        if (!r || my !== req) return;
        plan = r.plan;
        const x = plan[pick.value];
        pv.textContent = x ? x.text : '(이 학생은 이어 붙일 확정 기록이 없습니다)';
        pvb.innerHTML = '';
        if (x) pvb.appendChild(bytesEl(x.bytes, R.target));
      };
      const sync = () => {
        const n = over.checked ? eligible.length : eligible.length - withFinal.length;
        go.textContent = `${n}명 이어 붙이기`;
        go.disabled = !n;
        const sk = [];
        const closed = st.filter((x) => x.closed).length, none = st.filter((x) => x.active && !x.closed && !x.has_confirmed).length, inact = st.filter((x) => !x.active).length;
        if (!over.checked && withFinal.length) sk.push(`최종안 있음 ${withFinal.length}명`);
        if (closed) sk.push(`마감 ${closed}명`);
        if (none) sk.push(`확정 기록 없음 ${none}명`);
        if (inact) sk.push(`비활성 ${inact}명`);
        count.textContent = sk.length ? `빠짐: ${sk.join(' / ')}` : '';
      };
      const draw = () => {
        list.innerHTML = '';
        const rows = order.map((a, i) => ({ id: a.tag_id, el: el('div', { class: 'join-row' }, [el('b', { text: `${i + 1}. ${a.name}` }), el('span', { class: 'muted', text: `확정 ${a.students}명` }), el('span', { class: 'spacer' })]) }));
        const handle = sortable(rows, (ids) => { order = ids.map((id) => order.find((a) => a.tag_id === id)); draw(); refresh(); }, order.length < 2);
        rows.forEach((x) => { x.el.prepend(handle(x.id)); list.appendChild(x.el); });
      };
      [over, onlyNew].forEach((x) => x.addEventListener('change', sync));
      pick.addEventListener('change', refresh);
      go.addEventListener('click', async () => {
        if (over.checked && withFinal.length && !(await confirmBox(`최종안이 있는 ${withFinal.length}명의 최종안도 이어 붙인 글로 바꿉니다. 끝난 직후 [되돌리기]로 한꺼번에 돌려놓을 수 있습니다.`, '바꾸기'))) return;
        const r = await mutate('join_bulk', s.group_id, s.item, order.map((a) => a.tag_id), over.checked, null);
        if (!r) return;
        closeSheet();
        const sk = Object.entries(r.skipped || {}).map(([k, n]) => `${k} ${n}명`).join(' / ');
        actionToast(`${r.count}명의 최종안을 이어 붙였습니다.${sk ? ` (빠짐: ${sk})` : ''}`, '되돌리기', async () => {
          const u = await mutate('finals_bulk_undo');
          if (u) { toast(`${u.count}명을 되돌렸습니다.${u.skipped ? ` 그 뒤 고쳤거나 마감한 ${u.skipped}명은 그대로 둡니다.` : ''}`); loadSlotStudents(); }
        }, 30000);
        loadSlotStudents();
      });
      addTo(box,
        el('div', { class: 'sheet-head' }, [el('h2', { text: `전체 학생 이어 붙이기 / ${s.label}` }), el('span', { class: 'muted', text: `목표 ${R.target} Byte` })]),
        el('p', { class: 'hint', text: '학생마다 확정 기록을 아래 활동(태그) 순서로 내용 그대로 이어 최종안에 넣습니다. 그 학생에게 없는 활동은 건너뜁니다. 같은 활동(태그) 안에서는 학생별 기록 순서를 따릅니다.' }),
        el('div', { class: 'col-label', text: '활동 순서 (끌거나 ▲▼)' }), list,
        el('div', { class: 'map-row' }, [el('label', {}, [onlyNew, ` 최종안 없는 학생만 (${eligible.length - withFinal.length}명)`]), el('label', {}, [over, ` 최종안 있는 학생도 바꾸기 (+${withFinal.length}명)`])]),
        count,
        el('div', { class: 'col-label' }, ['미리보기 ', pick, ' ', pvb]), pv,
        el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: closeSheet }), go]));
      draw();
      sync();
      refresh();
    });
  }

  // 1·2학기 합산 안내(최종안 칸 위)
  function pairInfo(p) {
    if (!p) return null;
    if (p.role === 'first') {
      return el('div', { class: 'pair-box' + (p.over ? ' over' : '') }, [el('b', { text: `1·2학기 합산 ${p.total} Byte` }),
        ` / 2학기 ${p.other}${p.second_bytes !== null && p.second_bytes !== undefined ? ` 최종안 ${p.second_bytes} Byte` : ''}`,
        el('div', { class: 'muted', text: '여기(1학기)에서 쓴 바이트만큼 2학기 목표가 줄어듭니다.' }),
        p.over ? el('div', { class: 'danger-text', text: `1학기 ${p.first_bytes} Byte + 2학기 최종안이 합산 ${p.total} Byte를 넘습니다. 2학기${(p.others || []).some((x) => x.second_closed) ? '(마감됨)' : ''}를 다시 확인하세요.` }) : null]);
    }
    const over = p.remain !== null && p.remain !== undefined && p.remain <= 0;
    const box = el('div', { class: 'pair-box' + (over ? ' over' : '') });
    const add = (...xs) => box.append(...xs.filter((x) => x !== null && x !== undefined));
    if (p.first_bytes === null || p.first_bytes === undefined) {
      add(el('b', { text: `1학기 ${p.other} 최종안 없음` }), ` / 합산 ${p.total} Byte → 우선 절반 `, el('b', { text: `${p.target} Byte` }), '를 목표로 씁니다.',
        p.member ? null : el('div', { class: 'muted', text: '이 학생은 1학기 명렬에 없습니다.' }));
      return box;
    }
    add(p.over ? el('div', { class: 'danger-text', style: 'font-weight:800', text: `⚠ 합산 초과: 1학기 ${p.first_bytes} Byte + 이번 학기 ${p.second_bytes} Byte = ${p.first_bytes + p.second_bytes} Byte > ${p.total} Byte${p.second_closed ? ' — 마감했지만 다시 확인이 필요합니다' : ''}` }) : null);
    add(el('b', { text: `1학기 ${p.other} 최종안 ${p.first_bytes} Byte${p.first_closed ? ' (마감)' : ''}` }), ` / 합산 ${p.total} Byte → 이번 학기 남은 `,
      el('b', { class: over ? 'danger-text' : '', text: `${p.remain} Byte` }),
      over ? el('div', { class: 'danger-text', text: '1학기가 합산을 이미 채워 AI 종합·다듬기를 할 수 없습니다. 1학기 최종안을 줄이거나 합산 목표를 바꾸세요.' }) : null,
      el('details', {}, [el('summary', { text: '1학기 최종안 보기' }), el('div', { class: 'cmp-text', text: p.first_text })]));
    return box;
  }

  // 줄 순서 바꾸기: ⠿ 손잡이를 끌거나 ▲▼ 버튼. items: 화면 순서의 [{ id, el }].
  // 돌려주는 함수로 줄마다 손잡이를 만든다. onSave(새 id 순서)
  function sortable(items, onSave, disabled) {
    const ids = items.map((x) => x.id);
    let dragId = null;
    const clear = () => items.forEach((x) => x.el.classList.remove('drop-before', 'drop-after', 'dragging'));
    const move = (from, to) => { const n = ids.slice(); const [v] = n.splice(from, 1); n.splice(to, 0, v); return n; };
    items.forEach((it, idx) => {
      it.el.addEventListener('dragover', (e) => {
        if (dragId === null) return;
        e.preventDefault();
        const r = it.el.getBoundingClientRect();
        const before = e.clientY < r.top + r.height / 2;
        items.forEach((x) => x.el.classList.remove('drop-before', 'drop-after'));
        it.el.classList.add(before ? 'drop-before' : 'drop-after');
      });
      it.el.addEventListener('drop', (e) => {
        if (dragId === null) return;
        e.preventDefault();
        const before = it.el.classList.contains('drop-before');
        const from = ids.indexOf(dragId);
        let to = idx + (before ? 0 : 1);
        if (from < to) to -= 1;
        dragId = null;
        clear();
        if (from !== to) onSave(move(from, to));
      });
    });
    return (id) => {
      const i = ids.indexOf(id);
      const h = el('span', { class: 'drag-handle' + (disabled ? ' off' : ''), draggable: disabled ? null : 'true', title: disabled ? '' : '끌어서 순서 바꾸기', text: '⠿' });
      h.addEventListener('dragstart', (e) => {
        dragId = id;
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(id));
        items[i].el.classList.add('dragging');
        try { e.dataTransfer.setDragImage(items[i].el, 12, 12); } catch (x) { /* 무시 */ }
      });
      h.addEventListener('dragend', () => { dragId = null; clear(); });
      return el('span', { class: 'sort-ctl' }, [h,
        el('button', { type: 'button', class: 'mini', disabled: disabled || i === 0, title: '한 칸 위로', text: '▲', onclick: () => onSave(move(i, i - 1)) }),
        el('button', { type: 'button', class: 'mini', disabled: disabled || i === ids.length - 1, title: '한 칸 아래로', text: '▼', onclick: () => onSave(move(i, i + 1)) })]);
    };
  }

  // 실행 버튼은 한 번만: 누르면 바로 잠그고 '… 중'으로. 요청 번호도 함께 보내 서버에서도 한 번만 적용한다.
  async function runOnce(btn, busyText, fn) {
    if (btn.dataset.running) return null;
    btn.dataset.running = '1';
    const old = btn.textContent;
    btn.disabled = true;
    btn.textContent = busyText;
    const reqId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    try { return await fn(reqId); } finally {
      delete btn.dataset.running;
      if (btn.isConnected) { btn.textContent = old; btn.disabled = false; if (btn._refresh) btn._refresh(); }
    }
  }
  const stepBar = (n) => el('div', { class: 'steps' }, ['① 자료 붙여넣기', '② 열·학생 연결 확인', '③ 입력'].map((t, i) => el('span', { class: i + 1 === n ? 'on' : '', stepText: t })));

  // 여러 학생 일괄 입력: kind='existing'(이미 쓴 생기부 → 기존 완성문, 학생당 한 줄) / 'record'(학생관찰기록, 한 학생 여러 줄, 활동명·날짜 선택).
  // 파일마다 다른 형식. 이름·내용만 있으면 이름으로 연결한다. NEIS 업로드 파일(반/번호·성명·내용)도 알아본다.
  // 표에서 고친 것(내용·학생·확정·빼기·순서)은 원본 행 번호로 기억해, 열을 다시 골라도 그대로 둔다.
  async function openExistingBulk(kind) {
    if (!R.slot) return;
    const isRec = kind === 'record';
    const what = isRec ? '학생관찰기록' : '이미 쓴 생기부';
    const c = await api.read_clipboard();
    const clip = c && c.ok && (c.text || '').includes('\t') ? c.text : '';
    const gid = R.slot.group_id, item = R.slot.item, slotLabel = R.slot.label;
    const intro = isRec
      ? '학생별 학생관찰기록으로 추가합니다. 한 학생이 여러 줄이면 줄마다 한 건씩 들어가고 회차는 이어 붙습니다. 이미 있는 기록은 바꾸지 않습니다. 이름과 기록 내용 칸만 있으면 되고, 활동명·날짜 칸은 고를 때만 넣습니다.'
      : "작성해 둔 문장을 학생별 '기존 완성문' 기록으로 추가합니다. 아직 최종안은 아닙니다 — 최종안 반영은 다음 단계([✔ 기존 완성문 → 최종안 일괄])입니다. 이미 있는 기록은 바꾸지 않습니다. 이름과 생기부 내용 칸만 있으면 되고, NEIS 업로드 파일(학년도·학기·…·반/번호·성명·학적변동 구분·내용)도 그대로 읽습니다.";
    let lastText = clip;
    openSheet((box) => {
      const body = el('div', { class: 'sheet-body' });
      const foot = el('div', { class: 'sheet-foot' });
      box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: `${what} 일괄 입력` }), el('span', { class: 'muted', text: `${slotLabel} / 학생 목록의 검색·필터와 관계없이 이 담당 명렬 전체` })]), body, foot);
      const start = (prefill, fromClip) => {
        body.innerHTML = '';
        foot.innerHTML = '';
        const ta = el('textarea', { rows: 10, value: prefill || '', placeholder: `엑셀에서 이름·내용 칸(있으면 반/번호·학번${isRec ? '·활동명·날짜' : ''}도)을 함께 복사해 여기에 붙여넣으세요.` });
        const lines = (prefill || '').split('\n').filter((l) => l.trim()).length;
        addTo(body, stepBar(1), el('p', { class: 'hint', text: intro }),
          fromClip ? el('div', { class: 'warn', text: `클립보드에 있던 표 ${lines}줄을 넣어 두었습니다(아직 저장 전). 이번에 넣을 자료가 맞는지 확인하고, 아니면 지우고 다시 붙여넣으세요.` }) : null, ta);
        const readBtn = el('button', { type: 'button', class: 'primary', text: '열·학생 연결 확인 →' });
        readBtn.addEventListener('click', async () => { lastText = ta.value; const r = await call('existing_parse', gid, item, ta.value, false); if (r) preview(r); });
        foot.append(el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: closeSheet }),
          dropZone(el('button', { type: 'button', class: 'file-xlsx', text: 'xlsx·csv 불러오기', onclick: async () => {
            let r = await call('existing_parse', gid, item, null, true, null, null, dropArg());
            if (r && r.sheets) { const sh = await pickSheets(r, false); r = sh ? await call('existing_parse', gid, item, null, true, r.token, sh[0]) : null; }
            if (r) { lastText = ''; preview(r); }
          } }), 'xlsx·csv'), readBtn);
        setTimeout(() => ta.focus(), 50);
      };
      const preview = async (pz) => {
        const st = { raw: pz.raw, header: pz.header, cols: { ...pz.columns }, rows: [], members: [], onlyBad: false, building: false };
        // 표에서 고친 것: 원본 행(raw 번호) → { content:{col,text}, sno:{v,state,note}, confirm, date:{col,v}, dateSkip }
        const edits = new Map();
        const removed = new Set();
        let order = null; // 끌어서 바꾼 순서(원본 행 번호)
        const ed = (r) => { if (!edits.has(r.key)) edits.set(r.key, {}); return edits.get(r.key); };
        const dirty = () => edits.size > 0 || removed.size > 0 || !!order;
        body.innerHTML = '';
        foot.innerHTML = '';
        const width = Math.max(...st.raw.map((r) => r.length));
        const bodyRows = () => st.raw.slice(st.header ? 1 : 0);
        const optText = (i) => {
          const ex = bodyRows().map((r) => (r[i] || '').trim()).filter(Boolean).slice(0, 2).map((v) => `“${v.slice(0, 12)}${v.length > 12 ? '…' : ''}”`);
          const hd = st.header ? (st.raw[0][i] || '').trim() : '';
          return [`${colName(i)}열`, hd, ex.join(' / ')].filter(Boolean).join(' · ');
        };
        const clsRole = () => ['clsnum', 'gradecls', 'clsany'].find((k) => st.cols[k] !== null && st.cols[k] !== undefined);
        const selects = [];
        const colSel = (label, get, set, required) => {
          const s = el('select', { onchange: (e) => { set(e.target.value === '' ? null : +e.target.value); build(); } });
          const fill = () => {
            s.innerHTML = '';
            s.append(el('option', { value: '', text: required ? '(고르세요)' : '(사용 안 함)' }),
              ...Array.from({ length: width }, (_, i) => el('option', { value: i, text: optText(i), selected: get() === i })));
          };
          fill();
          selects.push(fill);
          return el('label', {}, [label, s]);
        };
        const role = (k) => [() => st.cols[k], (v) => { st.cols[k] = v; }];
        const clsSel = colSel('반/번호(선택)', () => { const k = clsRole(); return k ? st.cols[k] : null; }, (v) => { st.cols.clsnum = null; st.cols.gradecls = null; st.cols.clsany = v; });
        const tableBox = el('div', {});
        const summary = el('span', {});
        const confirmAll = el('button', { type: 'button', class: 'btn-confirm', text: '추천 모두 확정' });
        const skipDates = el('button', { type: 'button', hidden: true });
        const applyBtn = el('button', { type: 'button', class: 'primary', text: '입력' });
        const headChk = el('input', { type: 'checkbox', checked: st.header, onchange: (e) => { st.header = e.target.checked; selects.forEach((f) => f()); build(); } });
        body.append(stepBar(2),
          el('div', { class: 'map-row' }, [el('label', {}, [headChk, '첫 줄은 머리글']),
            colSel('이름 열', ...role('name'), true), colSel(isRec ? '기록 내용 열' : '생기부 내용 열', ...role('content'), true), clsSel, colSel('학번(선택)', ...role('student_no')),
            isRec ? colSel('활동명(선택)', ...role('title')) : null, isRec ? colSel('날짜(선택)', ...role('date')) : null]),
          el('div', { class: 'toolbar' }, [summary, el('span', { class: 'spacer' }),
            el('label', { class: 'inline', style: 'margin:0' }, [el('input', { type: 'checkbox', onchange: (e) => { st.onlyBad = e.target.checked; draw(); } }), '확인 필요만 보기']), skipDates, confirmAll]),
          tableBox);
        foot.append(el('span', { class: 'muted', text: '추천(노랑)은 확정해야 넣고, 확인 필요(빨강)는 학생을 고르거나 ✕로 빼세요.' }), el('span', { class: 'spacer' }),
          el('button', { type: 'button', text: '← 자료 다시 붙여넣기', onclick: async () => { if (dirty() && !(await confirmBox('표에서 고친 내용은 사라집니다. 자료 붙여넣기로 돌아갈까요?', '돌아가기'))) return; start(lastText, false); } }),
          el('button', { type: 'button', text: '취소', onclick: closeSheet }), applyBtn);
        const mOf = (sno) => st.members.find((m) => m.student_no === sno);
        const dateCol = () => isRec && st.cols.date !== null && st.cols.date !== undefined;
        const badDate = (r) => dateCol() && r.date_raw && !r.date && !r.dateSkip;
        const issues = (r) => {
          const out = [];
          const m = mOf(r.student_no);
          if (!r.student_no) out.push(r.note || '학생을 골라 주세요');
          else if (!m) out.push('명렬에 없는 학생');
          else if (!m.active) out.push('비활성 학생');
          else if (m.closed) out.push('마감된 학생');
          if (!(r.content || '').trim()) out.push('내용 없음');
          if (!isRec && r.student_no && st.rows.filter((x) => x.student_no === r.student_no).length > 1) out.push('같은 학생이 다른 줄에도 있음');
          if (badDate(r)) out.push(`날짜를 읽지 못함(원본 “${r.date_raw}”) — 날짜를 고치거나 [날짜 없이]`);
          return out;
        };
        const draw = () => {
          tableBox.innerHTML = '';
          const t = el('table', { class: 'tbl' });
          t.appendChild(el('tr', {}, ['순서', '원본 행', '원본 학번·반/번호·이름', '연결할 학생', '상태', isRec ? '날짜·활동명 / 내용' : '내용', ''].map((h) => el('th', { text: h }))));
          const items = [];
          const holders = [];
          st.rows.forEach((r, i) => {
            const iss = issues(r);
            r._bad = iss.length > 0;
            if (st.onlyBad && !iss.length && r.state === 'confirmed') return;
            const opts = [el('option', { value: '', text: '학생 고르기' }), ...st.members.map((m) => el('option', { value: m.student_no, text: `${m.grade}-${m.class_no}-${m.number} ${m.name}${m.closed ? ' (마감)' : ''}${m.active ? '' : ' (비활성)'}`, selected: m.student_no === r.student_no }))];
            const sel = el('select', { onchange: (e) => {
              r.student_no = e.target.value || null; r.state = r.student_no ? 'confirmed' : 'none'; r.note = r.student_no ? '직접 고름' : '';
              ed(r).sno = { v: r.student_no, state: r.state, note: r.note };
              draw();
            } }, opts);
            const ta = el('textarea', { class: 'cell-edit', rows: 2, value: r.content, oninput: (e) => { r.content = e.target.value; ed(r).content = { col: st.cols.content, text: r.content }; }, onchange: () => draw() });
            const holder = el('td', {});
            const stateTd = el('td', {}, [
              el('div', { class: `st-chip ${iss.length ? 'none' : r.state}`, text: iss.length ? '! 확인 필요' : ST_CHIP[r.state] }),
              ...(iss.length ? iss : (r.note && r.state !== 'confirmed' ? [r.note] : [])).map((x) => el('div', { class: 'note', text: x })),
              r.change ? el('div', { class: 'note', text: `학적변동: ${r.change}` }) : null,
              r.state === 'suggested' && r.student_no && !iss.length ? el('button', { type: 'button', class: "small btn-confirm", text: '확정', onclick: () => { r.state = 'confirmed'; ed(r).confirm = r.student_no; draw(); } }) : null,
              badDate(r) ? el('button', { type: 'button', class: 'small', text: '날짜 없이', onclick: () => { r.dateSkip = true; ed(r).dateSkip = true; draw(); } }) : null]);
            const dateIn = dateCol() ? el('input', { type: 'date', value: r.date || '', onchange: (e) => { r.date = e.target.value; r.dateSkip = !r.date; ed(r).date = { col: st.cols.date, v: r.date }; ed(r).dateSkip = r.dateSkip; draw(); } }) : null;
            const meta = isRec ? el('div', { class: 'inline', style: 'gap:6px;margin-bottom:4px' }, [dateIn, dateCol() && r.date_raw ? el('span', { class: 'note', text: `원본 ${r.date_raw}` }) : null, r.title ? el('span', { class: 'note', text: r.title }) : null]) : null;
            const tr = el('tr', { class: iss.length ? 'row-pending bad' : r.state === 'suggested' ? 'row-pending' : '' }, [holder, el('td', { class: 'muted', text: String(r.key + 1) }),
              el('td', { text: [r.ext_no, r.ext_cls, r.ext_name].filter(Boolean).join(' ') || '-' }), el('td', {}, [sel]), stateTd,
              el('td', {}, [meta, ta]),
              el('td', {}, [el('button', { type: 'button', class: 'link', title: '이 줄 빼기', text: '✕', onclick: () => { removed.add(r.key); st.rows.splice(i, 1); draw(); } })])]);
            items.push({ id: i, el: tr });
            holders.push([holder, i]);
            t.appendChild(tr);
          });
          const handle = sortable(items, (ord) => { st.rows = ord.map((k) => st.rows[k]); order = st.rows.map((r) => r.key); draw(); }, st.onlyBad);
          holders.forEach(([h, i]) => h.appendChild(handle(i)));
          tableBox.appendChild(t);
          const bad = st.rows.filter((r) => r._bad).length;
          const sug = st.rows.filter((r) => !r._bad && r.state === 'suggested').length;
          const conf = st.rows.length - bad - sug;
          const nBadDate = st.rows.filter(badDate).length;
          summary.innerHTML = '';
          summary.append(el('b', { text: `확정 ${conf}` }), ' / ', el('b', { style: 'color:var(--warn-text)', text: `추천 ${sug}` }), ' / ', el('b', { class: bad ? 'danger-text' : '', text: `확인 필요 ${bad}` }),
            removed.size ? el('span', { class: 'muted', text: ` / 뺀 줄 ${removed.size}` }) : '');
          confirmAll.disabled = !sug;
          confirmAll.textContent = `추천 ${sug}건 모두 확정`;
          skipDates.hidden = !nBadDate;
          skipDates.textContent = `못 읽은 날짜 ${nBadDate}건 날짜 없이 넣기`;
          const nStu = new Set(st.rows.map((r) => r.student_no).filter(Boolean)).size;
          applyBtn.textContent = isRec ? `${nStu}명 ${st.rows.length}건 입력` : `${st.rows.length}명 내용 입력`;
          applyBtn.disabled = st.building || !st.rows.length || bad > 0 || sug > 0;
        };
        applyBtn._refresh = draw;
        skipDates.addEventListener('click', () => { st.rows.forEach((r) => { if (badDate(r)) { r.dateSkip = true; ed(r).dateSkip = true; } }); draw(); });
        confirmAll.addEventListener('click', async () => {
          if (!(await confirmBox('추천은 이름이 비슷하거나 학번·반·번호가 달라 앱이 짐작한 연결입니다. 원본과 대조해 보셨나요? 추천 모두를 확정합니다.', '확정'))) return;
          st.rows.forEach((r) => { if (!r._bad && r.state === 'suggested') { r.state = 'confirmed'; ed(r).confirm = r.student_no; } });
          draw();
        });
        // 열을 바꾸면 다시 연결하되, 표에서 고친 것은 원본 행 번호로 다시 입힌다. 늦게 온 응답은 버린다.
        let buildReq = 0;
        const build = async () => {
          const req = ++buildReq;
          st.building = true;
          applyBtn.disabled = true;
          const r = await call('existing_build', gid, item, st.raw, st.header, st.cols);
          if (req !== buildReq) return;
          st.building = false;
          if (!r) { draw(); return; }
          st.members = r.members.slice().sort((a, b) => (a.grade - b.grade) || (a.class_no - b.class_no) || (a.number - b.number));
          let kept = 0, lost = 0;
          let rows = r.rows.map((x) => ({ ...x, key: st.header ? x.row : x.row - 1 })).filter((x) => !removed.has(x.key));
          rows.forEach((x) => {
            const e = edits.get(x.key);
            if (!e) return;
            if (e.content) { if (e.content.col === st.cols.content) { x.content = e.content.text; kept += 1; } else lost += 1; }
            if (e.sno) { x.student_no = e.sno.v; x.state = e.sno.state; x.note = e.sno.note; kept += 1; }
            if (e.confirm && x.student_no === e.confirm && x.state === 'suggested') { x.state = 'confirmed'; kept += 1; }
            if (e.date && e.date.col === st.cols.date) { x.date = e.date.v; kept += 1; }
            if (e.dateSkip && st.cols.date !== null) x.dateSkip = true;
          });
          if (order) { const pos = new Map(order.map((k, i) => [k, i])); rows = rows.slice().sort((a, b) => (pos.has(a.key) ? pos.get(a.key) : 1e9 + a.key) - (pos.has(b.key) ? pos.get(b.key) : 1e9 + b.key)); }
          st.rows = rows;
          draw();
          if (lost) toast(`내용 열을 바꿔, 표에서 고친 내용 ${lost}건은 새 열의 내용으로 바뀌었습니다.`, 5000);
          else if (kept || removed.size || order) toast('열을 다시 연결했습니다. 표에서 고친 것(학생·확정·빼기·순서)은 그대로 두었습니다.', 4000);
        };
        applyBtn.addEventListener('click', () => runOnce(applyBtn, '입력 중…', async (reqId) => {
          const send = st.rows.map((x) => ({ student_no: x.student_no, content: x.content, title: x.title || '', date: dateCol() ? (x.date || '') : '' }));
          const r = await mutate('existing_apply', gid, item, send, kind, reqId);
          if (!r) return;
          closeSheet();
          loadSlotStudents();
          if (isRec) { toast(`${r.students}명 ${r.count}건 입력했습니다.`); return; }
          if (await modal(`${r.count}명 내용 입력했습니다.\n\n학생마다 '기존 완성문' 기록으로 추가했고, 아직 최종안은 아닙니다. 이어서 기존 완성문을 최종안으로 보낼까요?`, true, false, '최종안 일괄 보내기 열기', '나중에')) openFinalBulk();
        }));
        await build();
      };
      start(clip, !!clip);
    });
  }

  // 기존 완성문 → 최종안 일괄(이 반·과목 전체). 최종안이 빈 학생은 새로 반영, 이미 있으면 덮어쓰기를 직접 체크한다.
  // 기존 완성문이 여러 개인 학생: 마지막으로 추가한 것으로 미리 고르기 / 직접 고르기(고르기 전에는 제외). 줄에서 버전을 바꿀 수 있다.
  async function openFinalBulk() {
    if (!R.slot) return;
    const gid = R.slot.group_id, item = R.slot.item, slotLabel = R.slot.label;
    if (!(await flushFinal())) { toast(SAVE_FAIL_MSG, 5000); return; }
    const v = await call('finals_bulk_view', gid, item);
    if (!v) return;
    const studs = v.students.slice().sort((a, b) => (b.active - a.active) || (a.grade - b.grade) || (a.class_no - b.class_no) || (a.number - b.number));
    const isMulti = (x) => x.active && !x.closed && x.existing.length > 1;
    const nMulti = studs.filter(isMulti).length;
    let multi = 'latest';
    const pick = new Map(); // 직접 바꾼 체크
    const choice = new Map(); // 여러 개인 학생에서 직접 고른 기록 id
    const open = new Set(); // 전문 비교를 펼친 학생
    const when = (s) => (s || '').slice(5, 16).replace(' ', ' ');
    const recInfo = (r) => `${r.title || '제목 없음'} / 추가 ${when(r.created_at)}${r.updated_at && r.updated_at !== r.created_at ? ` / 수정 ${when(r.updated_at)}` : ''} / ${r.bytes} Byte`;
    const clip = (t) => el('div', { class: 'clip', text: t || '-' });
    openSheet((box) => {
      const body = el('div', { class: 'sheet-body' });
      const summary = el('span', {});
      const tbox = el('div', {});
      const sendBtn = el('button', { type: 'button', class: 'primary' });
      const recOf = (x) => {
        const n = x.existing.length;
        if (n === 1) return x.existing[0];
        if (choice.has(x.student_no)) return x.existing.find((e) => e.id === choice.get(x.student_no)) || null;
        return multi === 'latest' ? x.existing[n - 1] : null;
      };
      // kind: off(이번 일괄 대상 아님) / need(버전 고르기 필요) / new(최종안 없음) / over(최종안 있음)
      const classify = (x) => {
        if (!x.active) return { kind: 'off', why: '비활성' };
        if (x.closed) return { kind: 'off', why: '마감' };
        if (!x.existing.length) return { kind: 'off', why: '기존 완성문 없음' };
        const rec = recOf(x);
        if (!rec) return { kind: 'need', why: `기존 완성문 ${x.existing.length}개 — 보낼 것을 고르세요` };
        if (x.final.trim() && x.final.trim() === rec.content.trim()) return { kind: 'off', rec, why: '이미 같은 최종안' };
        return { kind: x.final.trim() ? 'over' : 'new', rec, why: x.final.trim() ? '최종안 있음' : '최종안 없음' };
      };
      const isOn = (x, c) => (c.kind === 'new' || c.kind === 'over') && (pick.has(x.student_no) ? pick.get(x.student_no) : c.kind === 'new');
      const draw = () => {
        tbox.innerHTML = '';
        const t = el('table', { class: 'tbl final-bulk' });
        t.appendChild(el('tr', {}, ['', '학생', '처리', '보낼 기존 완성문', '지금 최종안', ''].map((h) => el('th', { text: h }))));
        let nNew = 0, nOver = 0, nOff = 0, nNeed = 0;
        studs.forEach((x) => {
          const c = classify(x);
          const on = isOn(x, c);
          if (on) { if (c.kind === 'new') nNew += 1; else nOver += 1; } else { nOff += 1; if (c.kind === 'need') nNeed += 1; }
          const can = c.kind === 'new' || c.kind === 'over';
          const chk = el('input', { type: 'checkbox', checked: on, disabled: !can, onchange: (e) => { pick.set(x.student_no, e.target.checked); draw(); } });
          const chip = on ? (c.kind === 'new' ? ['confirmed', '새로 반영'] : ['suggested', '덮어쓰기']) : ['excluded', can ? '이번에는 제외' : '제외'];
          const verSel = isMulti(x) ? el('select', { class: 'ver-sel', onchange: (e) => { if (e.target.value) choice.set(x.student_no, +e.target.value); else choice.delete(x.student_no); draw(); } }, [
            el('option', { value: '', text: multi === 'latest' ? '(마지막으로 추가한 것)' : '보낼 것 고르기' }),
            ...x.existing.map((r, i) => el('option', { value: r.id, selected: choice.get(x.student_no) === r.id, text: `${i + 1}번째 추가 / ${when(r.created_at)} / ${r.bytes} Byte${i === x.existing.length - 1 ? ' (마지막)' : ''}` }))]) : null;
          t.appendChild(el('tr', { class: !on ? 'off' : c.kind === 'over' ? 'row-pending' : '' }, [
            el('td', {}, [chk]),
            el('td', { text: `${x.grade}-${x.class_no}-${x.number} ${x.name}` }),
            el('td', {}, [el('div', { class: `st-chip ${chip[0]}`, text: chip[1] }), el('div', { class: 'note', text: c.why })]),
            el('td', {}, [verSel, c.rec ? clip(c.rec.content) : null, c.rec ? el('div', { class: 'note', text: recInfo(c.rec) }) : (verSel ? null : clip(''))]),
            el('td', {}, [clip(x.final)]),
            el('td', {}, [c.rec ? el('button', { type: 'button', class: 'small', text: open.has(x.student_no) ? '비교 닫기' : '전문 비교', onclick: () => { if (open.has(x.student_no)) open.delete(x.student_no); else open.add(x.student_no); draw(); } }) : null]),
          ]));
          if (c.rec && open.has(x.student_no)) {
            t.appendChild(el('tr', { class: 'cmp-row' }, [el('td', {}), el('td', { colspan: 5 }, [el('div', { class: 'cmp' }, [
              el('div', {}, [el('div', { class: 'col-label', text: `지금 최종안${x.final ? ` / ${bytesOf(x.final)} Byte` : ''}` }), el('div', { class: 'cmp-text', text: x.final || '(없음)' })]),
              el('div', {}, [el('div', { class: 'col-label', text: `보낼 기존 완성문 / ${recInfo(c.rec)}` }), el('div', { class: 'cmp-text', text: c.rec.content })]),
            ])])]));
          }
        });
        tbox.appendChild(t);
        summary.innerHTML = '';
        summary.append(el('b', { text: `반영 ${nNew + nOver}명` }), ` (새로 ${nNew} / `, el('b', { style: 'color:var(--warn-text)', text: `덮어쓰기 ${nOver}` }), ') / ',
          el('b', { class: 'muted', text: `제외 ${nOff}명` }), nNeed ? el('span', { class: 'danger-text', text: ` (그중 고르기 필요 ${nNeed})` }) : '', el('span', { class: 'muted', text: ` / 전체 ${studs.length}명` }));
        sendBtn.textContent = `${nNew + nOver}명 최종안으로 보내기${nOver ? ` (덮어쓰기 ${nOver}명)` : ''}`;
        sendBtn.disabled = !(nNew + nOver);
      };
      sendBtn._refresh = draw;
      const radio = (val, label) => el('label', { class: 'inline', style: 'margin:0' }, [el('input', { type: 'radio', name: 'fbMulti', checked: multi === val, onchange: () => { multi = val; draw(); } }), label]);
      addTo(body, 
        el('p', { class: 'hint', text: '학생마다 기존 완성문을 그대로 최종안으로 보냅니다. 최종안이 없는 학생은 미리 체크되어 있고, 최종안이 있는 학생은 [전문 비교]로 확인한 뒤 덮어쓸 학생만 체크하세요. 마감·비활성 학생과 기존 완성문이 없는 학생은 제외됩니다. 학생 목록의 검색·필터와 관계없이 이 담당 명렬 전체가 대상입니다. 보낸 직후에는 [되돌리기]로 원래 최종안을 돌려놓을 수 있습니다.' }),
        nMulti ? el('div', { class: 'map-row' }, [el('b', { text: `기존 완성문이 여러 개인 학생 ${nMulti}명:` }), radio('latest', '마지막으로 추가한 것으로 미리 고르기'), radio('skip', '직접 고르기(고르기 전에는 제외)'),
          el('span', { class: 'hint', style: 'margin:0', text: '줄마다 보낼 것을 바꿀 수 있습니다.' })]) : null,
        el('div', { class: 'toolbar' }, [summary, el('span', { class: 'spacer' }),
          el('button', { type: 'button', class: 'small', title: '최종안이 아직 없는 학생만 체크합니다(덮어쓰기 없음)', text: '최종안 없는 학생만 선택', onclick: () => { studs.forEach((x) => { const c = classify(x); if (c.kind === 'new' || c.kind === 'over') pick.set(x.student_no, c.kind === 'new'); }); draw(); } }),
          el('button', { type: 'button', class: 'small', title: '보낼 수 있는 학생을 모두 체크합니다(최종안 있는 학생은 덮어씀)', text: '전체 선택', onclick: () => { studs.forEach((x) => { const c = classify(x); if (c.kind === 'new' || c.kind === 'over') pick.set(x.student_no, true); }); draw(); } }),
          el('button', { type: 'button', class: 'small', text: '선택 해제', onclick: () => { studs.forEach((x) => pick.set(x.student_no, false)); draw(); } })]),
        tbox,
      );
      sendBtn.addEventListener('click', () => runOnce(sendBtn, '보내는 중…', async (reqId) => {
        const picks = [];
        const overNames = [];
        studs.forEach((x) => { const c = classify(x); if (isOn(x, c)) { picks.push({ student_no: x.student_no, record_id: c.rec.id }); if (c.kind === 'over') overNames.push(x.name); } });
        if (!picks.length) return;
        if (overNames.length && !(await confirmBox(`${overNames.length}명의 지금 최종안을 기존 완성문으로 바꿉니다.\n${overNames.slice(0, 10).join(', ')}${overNames.length > 10 ? ` 외 ${overNames.length - 10}명` : ''}\n\n보낸 직후 [되돌리기]로 원래 최종안을 돌려놓을 수 있습니다. 계속할까요?`, '덮어쓰고 보내기'))) return;
        const r = await afterFinalSaved(() => mutate('finals_from_existing', gid, item, picks, reqId));
        if (!r) return;
        closeSheet();
        loadSlotStudents();
        actionToast(`${r.count}명 최종안으로 보냈습니다.`, '되돌리기', async () => {
          const u = await mutate('finals_bulk_undo');
          if (!u) return;
          toast(`${u.count}명 되돌렸습니다.${u.skipped ? ` 그 뒤 고치거나 마감한 ${u.skipped}명은 그대로 두었습니다.` : ''}`, 5000);
          loadSlotStudents();
        }, 30000);
      }));
      box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: '기존 완성문 → 최종안 일괄' }), el('span', { class: 'muted', text: `${slotLabel} / 이 담당 명렬 전체` })]), body,
        el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: closeSheet }), sendBtn]));
      draw();
    });
  }

  // ---------- 검토 / 내보내기 ----------
  const E = { slotKey: null, rows: [] };
  async function renderExport() {
    if (!(await loadSlots())) return;
    const sel = $('expSlot');
    if (!E.slotKey || !R.slots.find((s) => slotKey(s) === E.slotKey)) E.slotKey = R.slot ? slotKey(R.slot) : (R.slots[0] && slotKey(R.slots[0]));
    fillSlotSelect(sel, E.slotKey);
    await loadExport();
  }
  // 검토 / 내보내기 표 열 너비: 기본은 글자 길이에 맞추고(남는 너비는 최종안), 머리 칸 오른쪽 끝을 끌어 바꿀 수 있다. 바꾼 너비는 기억한다.
  const EXP_COLW = 'sgb.expColW';
  const expColW = () => { try { return JSON.parse(localStorage.getItem(EXP_COLW) || '{}') || {}; } catch (e) { return {}; } };
  function expColResize(t) {
    const saved = expColW();
    t.querySelectorAll('th').forEach((th) => {
      const key = th.dataset.col;
      if (saved[key]) { th.style.width = `${saved[key]}px`; th.style.minWidth = `${saved[key]}px`; th.classList.add('sized'); }
      const grip = el('span', { class: 'col-grip', title: '끌어서 열 너비 바꾸기 / 두 번 누르면 원래대로' });
      grip.addEventListener('mousedown', (e) => {
        e.preventDefault();
        const x0 = e.clientX, w0 = th.getBoundingClientRect().width;
        document.body.classList.add('col-resizing');
        const move = (ev) => { const w = Math.max(36, Math.round(w0 + ev.clientX - x0)); th.style.width = `${w}px`; th.style.minWidth = `${w}px`; th.classList.add('sized'); };
        const up = () => {
          document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up);
          document.body.classList.remove('col-resizing');
          const all = expColW(); all[key] = Math.round(th.getBoundingClientRect().width);
          try { localStorage.setItem(EXP_COLW, JSON.stringify(all)); } catch (er) { /* 무시 */ }
        };
        document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
      });
      grip.addEventListener('dblclick', () => {
        th.style.width = ''; th.style.minWidth = ''; th.classList.remove('sized');
        const all = expColW(); delete all[key];
        try { localStorage.setItem(EXP_COLW, JSON.stringify(all)); } catch (er) { /* 무시 */ }
      });
      th.appendChild(grip);
    });
  }
  // 1·2학기 합산 과목 합쳐 보기: 생기부 조회 화면처럼 1학기 최종안, 빈 줄 하나, 2학기 최종안. 바이트는 두 학기 합(빈 줄 제외) / 합산.
  async function renderExportCombined(s, box) {
    const r = await call('export_combined', s.group_id, $('expScopeRows').value === 'closed', $('expOrder').value);
    if (!r) return;
    E.rows = [];
    const both = r.rows.filter((x) => x.closed).length;
    const over = r.rows.filter((x) => x.bytes > r.total).length;
    $('expSummary').textContent = `${r.first} + ${r.second} / ${r.rows.length}명 / 두 학기 모두 마감 ${both}${over ? ` / 합산 초과 ${over}` : ''} / 비활성 학생 제외`;
    const t = el('table', { class: 'tbl exp-tbl' });
    const cols = ['학년', '반', '번호', '이름', '상태', '최종안 (1학기 / 빈 줄 / 2학기)', '바이트'];
    t.appendChild(el('tr', {}, cols.map((h) => el('th', { class: h.startsWith('최종안') ? 'exp-main' : 'exp-fit', 'data-col': h.startsWith('최종안') ? '최종안' : h, text: h }))));
    expColResize(t);
    const stOf = (closed, text) => stBadge(closed ? 'closed' : text ? 'final' : 'none', null, true);
    r.rows.forEach((x) => t.appendChild(el('tr', { class: x.closed ? '' : 'bad' }, [el('td', { text: x.grade ?? '' }), el('td', { text: x.class_no ?? '' }), el('td', { text: x.number ?? '' }), el('td', { text: x.name }),
      el('td', { title: `1학기 ${x.closed1 ? '마감' : x.text1 ? '미마감' : '최종안 없음'} / 2학기 ${x.closed2 ? '마감' : x.text2 ? '미마감' : '최종안 없음'}` }, ['1 ', stOf(x.closed1, x.text1), '  2 ', stOf(x.closed2, x.text2)]),
      el('td', {}, [el('div', { class: 'exp-text', text: x.text })]),
      el('td', { class: 'byte-cell' + (x.bytes > r.total ? ' danger-text' : ''), title: `1학기 ${x.bytes1} Byte + 2학기 ${x.bytes2} Byte`, text: `${x.bytes}/${r.total} Byte` })])));
    if (!r.rows.length) t.appendChild(el('tr', {}, [el('td', { colspan: 7, class: 'muted', text: '보여 줄 학생이 없습니다.' })]));
    box.appendChild(t);
    $('expCopyBtn').textContent = '클립보드 복사';
    $('expXlsxBtn').textContent = 'xlsx 저장';
  }
  // 🧹 자동 고치기(사용자 지정 2026-12-18): 지금 항목 최종안의 띄어쓰기·Tab·따옴표를 한꺼번에 정리(app/textutil.py tidy_text).
  // 마감한 학생도 고치고 마감 표시는 그대로. 바뀔 학생을 먼저 보여 주고, 고친 직후 [되돌리기] 한 번.
  async function openTidy() {
    const s = R.slots.find((x) => slotKey(x) === E.slotKey);
    if (!s) return;
    const r = await call('finals_tidy_view', s.group_id, s.item);
    if (!r) return;
    const studs = r.students;
    if (!studs.length) { alertBox('고칠 곳이 있는 최종안이 없습니다.'); return; }
    // 지금 글에서 고칠 곳(형광펜 규칙 중 띄어쓰기·따옴표·Tab)만 칠한다. 줄 끝 한 칸·문장부호 앞 띄어쓰기는 칠하지 않음
    const mark = (text) => { const n = el('div', { class: 'tidy-txt' }); n.textContent = text; const hits = banFind(text).filter((h) => h.label || h.word === '\t' || h.repl === "작은따옴표(')로"); if (hits.length) n.replaceChildren(...banNodes(text, hits)); return n; };
    openSheet((box) => {
      box.style.width = 'min(1100px, 96vw)';
      const nClosed = studs.filter((x) => x.closed).length;
      const t = el('table', { class: 'tbl tidy-tbl' });
      t.appendChild(el('tr', {}, ['학번', '이름', '고칠 곳', '바이트', '지금 최종안', '고친 뒤'].map((h) => el('th', { text: h }))));
      studs.forEach((x) => t.appendChild(el('tr', {}, [
        el('td', { text: x.student_no }),
        el('td', {}, [x.name, x.closed ? el('span', { class: 'muted', text: ' (마감)' }) : null]),
        el('td', { text: `${x.count}곳` }),
        el('td', { text: `${x.bytes_before} → ${x.bytes_after}` }),
        el('td', {}, [mark(x.before)]),
        el('td', {}, [el('div', { class: 'tidy-txt', text: x.after })])])));
      const goBtn = el('button', { type: 'button', class: 'primary', text: `${studs.length}명 고치기` });
      goBtn.addEventListener('click', () => runOnce(goBtn, '고치는 중…', async (reqId) => {
        const picks = studs.map((x) => ({ student_no: x.student_no, before: x.before }));
        const res = await afterFinalSaved(() => mutate('finals_tidy', s.group_id, s.item, picks, reqId));
        if (!res) return;
        closeSheet();
        loadExport();
        actionToast(`${res.count}명 최종안을 고쳤습니다.`, '되돌리기', async () => {
          const u = await mutate('finals_tidy_undo');
          if (!u) return;
          toast(`${u.count}명 되돌렸습니다.${u.skipped ? ` 그 뒤 고친 ${u.skipped}명은 그대로 두었습니다.` : ''}`, 5000);
          loadExport();
        }, 30000);
      }));
      box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: '🧹 자동 고치기' }), el('span', { class: 'muted', text: `${s.label} / 고칠 곳이 있는 학생 ${studs.length}명${nClosed ? `(마감 ${nClosed}명 포함)` : ''}` })]),
        el('div', { class: 'sheet-body' }, [
          el('p', { class: 'hint', text: '뜻이 바뀌지 않는 정리만 합니다: Tab → 한 칸, 큰따옴표·둥근 따옴표 → 작은따옴표(\'), 줄 맨 앞·맨 끝 띄어쓰기와 문장부호(. , ? ! )) 앞 띄어쓰기 지우기, 두 칸 이상 띄어쓰기 → 한 칸. 마감한 학생도 고치며 마감은 그대로입니다. 고친 직후 [되돌리기]로 원래대로 돌릴 수 있습니다.' }),
          el('div', { class: 'tbl-wrap' }, [t])]),
        el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: closeSheet }), goBtn]));
    });
  }
  async function loadExport() {
    const s = R.slots.find((x) => slotKey(x) === E.slotKey);
    const box = $('expTable');
    box.innerHTML = '';
    if (!s) { box.appendChild(el('p', { class: 'muted', text: '담당이 없습니다.' })); return; }
    const r = await call('export_preview', s.group_id, s.item, $('expScopeRows').value === 'closed', $('expOrder').value);
    if (!r) return;
    $('expCombineWrap').hidden = !r.paired;
    const combine = r.paired && $('expCombine').checked;
    ['expCopyBtn', 'expXlsxBtn'].forEach((id) => { $(id).disabled = combine; $(id).title = combine ? '합쳐 보기는 확인용입니다. 내보내기는 합쳐 보기를 끄고 학기별로 하세요.' : ''; });
    if (combine) { renderExportCombined(s, box); return; }
    E.rows = r.rows;
    // 세특: 엑셀 시트를 반별로 나눌지(반이 둘 이상일 때만 보임). 고른 값은 기억
    const nClass = new Set(r.rows.map((x) => `${x.grade ?? ''}-${x.class_no ?? ''}`)).size;
    $('expSplitWrap').hidden = !(s.item === 'subject' && nClass > 1);
    $('expSplit').value = localStorage.getItem('sgb_exp_split') === 'class' ? 'class' : 'one';
    $('expSplit').options[1].textContent = `반별로 나누기(${nClass}개 시트)`;
    const closed = r.rows.filter((x) => x.closed).length;
    const empty = r.rows.filter((x) => !x.text).length;
    $('expSummary').textContent = `${r.rows.length}명 / 마감 ${closed} / 미마감 ${r.rows.length - closed} / 최종안 없음 ${empty}(빈칸) / 비활성 학생 제외`;
    const t = el('table', { class: 'tbl exp-tbl' });
    const paired = r.rows.some((x) => x.pair_total);
    const cols = ['학년', '반', '번호', '이름', '상태', '최종안', '바이트', ...(paired ? ['1학기 / 합계'] : [])];
    t.appendChild(el('tr', {}, cols.map((h) => el('th', { class: h === '최종안' ? 'exp-main' : 'exp-fit', 'data-col': h, text: h }))));
    expColResize(t);
    r.rows.forEach((x) => t.appendChild(el('tr', { class: x.closed ? '' : 'bad' }, [el('td', { text: x.grade ?? '' }), el('td', { text: x.class_no ?? '' }), el('td', { text: x.number ?? '' }), el('td', { text: x.name }),
      el('td', {}, [stBadge(x.closed ? 'closed' : x.text ? 'final' : 'none', x.closed ? '마감' : x.text ? '최종안 있음' : '최종안 없음')]),
      el('td', {}, [el('div', { class: 'exp-text', text: x.text || '' })]), el('td', {}, [x.text ? bytesEl(x.bytes, x.target ?? r.target) : el('span', { class: 'muted', text: '-' })]),
      ...(paired ? [el('td', { class: 'byte-cell' + ((x.first_bytes || 0) + x.bytes > x.pair_total ? ' danger-text' : ''), text: x.pair_total ? `${x.first_bytes ?? 0} Byte / ${(x.first_bytes || 0) + x.bytes}/${x.pair_total} Byte` : '' })] : [])])));
    if (!r.rows.length) t.appendChild(el('tr', {}, [el('td', { colspan: 7, class: 'muted', text: '내보낼 학생이 없습니다.' })]));
    box.appendChild(t);
    $('expCopyBtn').textContent = `클립보드 복사: ${r.rows.length}명`;
    $('expXlsxBtn').textContent = `xlsx 저장: ${r.rows.length}명`;
  }
  async function doExport(kind) {
    const s = R.slots.find((x) => slotKey(x) === E.slotKey);
    if (!s || !E.rows.length) { toast('내보낼 학생이 없습니다.'); return; }
    const onlyClosed = $('expScopeRows').value === 'closed';
    const open = E.rows.filter((x) => !x.closed).length;
    const over = E.rows.filter((x) => x.pair_total && x.text && (x.first_bytes || 0) + x.bytes > x.pair_total && (!onlyClosed || x.closed));
    if (over.length && !(await confirmBox(`1·2학기 합산 바이트를 넘는 학생이 ${over.length}명 있습니다.\n${over.slice(0, 10).map((x) => `${x.name} ${(x.first_bytes || 0) + x.bytes}/${x.pair_total} Byte`).join(', ')}${over.length > 10 ? ` 외 ${over.length - 10}명` : ''}\n\n그래도 내보낼까요?`, '그래도 내보내기'))) return;
    if (kind === 'copy') {
      const r = await call('export_copy', s.group_id, s.item, onlyClosed, $('expOrder').value, $('expCols').value, $('expHeader').checked);
      if (r) toast(`${r.count}명 최종안을 복사했습니다.${open ? ` (미마감 ${open}명 포함)` : ''}`);
    } else {
      const name = `${ys.year}_${s.label.replace(/[\\/:*?"<>|·]/g, ' ').replace(/\s+/g, '_')}.xlsx`;
      const split = !$('expSplitWrap').hidden && $('expSplit').value === 'class';
      const r = await call('export_xlsx', s.group_id, s.item, onlyClosed, $('expOrder').value, $('expCols').value, name, split);
      if (r) alertBox(`저장했습니다. (${r.count}명${r.sheets > 1 ? ` / 반별 시트 ${r.sheets}개` : ''}${open ? `, 미마감 ${open}명은 노란색` : ''})\n${r.path}`);
    }
  }

  // ---------- 태그별 기록 ----------
  // 태그 하나를 고르면 그 태그가 붙은 기록을 학생 전부 한 화면에 모아 바로 고친다.
  // 저장: 칸을 벗어나거나 Ctrl+S. 기록마다 순서대로(앞 저장이 끝나야 다음). 화면을 연 뒤 다른 곳에서 바뀐 기록은 덮지 않는다(expect).
  // 되돌리기: 이 학년도에서 이 화면으로 고치기 전 값(undo.before)으로. 서버가 그 뒤 바뀌었거나 마감됐으면 거절한다.
  // 상태(기록 줄): 되돌리는 중 > 저장 중 > 저장 실패 > 저장 전 > 저장됨(되돌리기) — tvRowState로 매번 계산한다.
  const TV_ITEM_ICON = { autonomy: '🏫', career: '🧭', behavior: '💬', subject: '📘', club: '🎭' };
  const TV_FLT0 = () => ({ scope: '', slot: '', status: 'all', q: '', inactive: false });
  const TV = { tag: null, flt: TV_FLT0(), data: null, limit: 100, rec: new Map(), sel: new Set(), out: new Set(), queue: new Map(),
    undo: new Map(), ops: new Set(), slotUI: new Map(), seq: 0, cseq: 0, loading: false, year: null, anchor: null, bulk: null };
  const tvTagKey = () => `sgb.tv.tag.${ys.year}`;
  async function rawCall(method, ...args) {
    try { return await api[method](...args); } catch (e) { return { ok: false, error: String(e) }; }
  }
  const tvFields = (r) => ({ content: r.content, date: r.date || '', title: r.title || '', tag_ids: [...(r.tag_ids || r.tags || [])].sort((a, b) => a - b) });
  const sameVal = (k, a, b) => (k === 'tag_ids' ? JSON.stringify([...(a || [])].sort((x, y) => x - y)) === JSON.stringify([...(b || [])].sort((x, y) => x - y)) : (a || '').trim() === (b || '').trim());
  const sameAll = (cur, want) => Object.keys(want || {}).every((k) => sameVal(k, cur[k], want[k]));
  const slotKeyOf = (r) => `${r.group_id}:${r.item}:${r.student_no}`;
  function tvDiff(st) {
    const d = {};
    ['content', 'date', 'title', 'tag_ids'].forEach((k) => { if (!sameVal(k, st.draft[k], st.saved[k])) d[k] = st.draft[k]; });
    return d;
  }
  const tvHasDiff = (st) => Object.keys(tvDiff(st)).length > 0;
  function tvDirty() {
    if (TV.queue.size || TV.ops.size || twDirty()) return true;
    for (const st of TV.rec.values()) if (tvHasDiff(st)) return true;
    return false;
  }
  // 저장 대기·진행 중인 것과 되돌리기·일괄 작업을 모두 끝낸다. 남은 글이 있으면 false(화면을 바꾸지 않는다)
  async function flushTagView() {
    const twOk = await twFlush(); // 태그 AI 변환: 프롬프트 초안·고친 결과 저장
    const jobs = [...TV.ops];
    for (const [rid, st] of TV.rec) if (tvHasDiff(st) && !(st.err && st.err.code)) jobs.push(tvSave(rid));
    jobs.push(...TV.queue.values());
    await Promise.all(jobs);
    tvSaveSummary();
    for (const st of TV.rec.values()) if (tvHasDiff(st)) return false;
    return twOk;
  }
  // 기록 하나의 작업 줄(저장·되돌리기)에 이어 붙인다
  function tvEnqueue(rid, fn) {
    const prev = TV.queue.get(rid) || Promise.resolve();
    const p = prev.then(fn, fn);
    TV.queue.set(rid, p);
    p.finally(() => { if (TV.queue.get(rid) === p) TV.queue.delete(rid); const st = TV.rec.get(rid); if (st) tvMark(st); tvSaveSummary(); });
    return p;
  }
  function tvSave(rid) {
    const st = TV.rec.get(rid);
    if (st) { st.pending = true; tvMark(st); }
    return tvEnqueue(rid, () => tvSaveNow(rid));
  }
  async function tvSaveNow(rid) {
    const st = TV.rec.get(rid);
    if (!st) return;
    st.pending = false;
    const diff = tvDiff(st);
    if (!Object.keys(diff).length) return;
    const expect = {};
    Object.keys(diff).forEach((k) => { expect[k] = st.saved[k]; });
    const before = { ...st.saved };
    st.saving = true; tvMark(st); tvSaveSummary();
    const r = await rawCall('update_record', rid, { ...diff, expect, year: TV.year });
    st.saving = false;
    if (!r || r.ok === false) {
      st.err = { msg: (r && r.error) || '저장하지 못했습니다.', code: r && r.code };
      tvMark(st);
      return;
    }
    st.err = null;
    markSaved();
    const now = tvFields(r.record);
    // 칸마다 맞춘다: 저장하는 동안 손대지 않은 칸은 서버 값으로, 더 고친 칸은 고친 글을 그대로 둔다
    ['content', 'date', 'title', 'tag_ids'].forEach((k) => {
      const untouched = k in diff ? sameVal(k, st.draft[k], diff[k]) : sameVal(k, st.draft[k], before[k]);
      if (untouched) st.draft[k] = now[k];
    });
    // 되돌리기 기준: 처음 고치기 전 값(before)과 지금 저장된 값(after)
    const u = st.undo || { before: {}, after: {} };
    Object.keys(diff).forEach((k) => { if (!(k in u.before)) u.before[k] = before[k]; });
    Object.keys(u.before).forEach((k) => { if (sameVal(k, u.before[k], now[k])) delete u.before[k]; });
    u.after = {};
    Object.keys(u.before).forEach((k) => { u.after[k] = now[k]; });
    st.undo = Object.keys(u.before).length ? u : null;
    if (st.undo) TV.undo.set(rid, st.undo); else TV.undo.delete(rid);
    tvSyncOrig(st, r.record);
    st.saved = now;
    tvApplyState(st, r.record);
  }
  // 저장·되돌리기 뒤 화면이 들고 있는 원문(r.orig)도 새 글로: [AI 변환] 확인 창 바이트·프롬프트 마법사가 옛 글을 쓰지 않게(W3).
  // 원문을 고친 경우(원문 = 저장 전 내용)만 바꾼다. 확정본을 고친 경우 원문은 그대로.
  // 서버가 돌려준 실제 원문·확정 상태를 쓴다(문자열 비교로 추측하지 않음, Codex v1 F4)
  function tvSyncOrig(st, rec) {
    if (!st || !st.r || !rec) return;
    if (typeof rec.orig === 'string') st.r.orig = rec.orig;
    if ('confirmed' in rec) st.r.confirmed = !!rec.confirmed;
  }
  // 서버의 기록 상태를 화면에 반영(태그·제외 예정·최종안 확인 필요)
  function tvApplyState(st, rec) {
    st.r.tags = [...st.saved.tag_ids];
    st.r.closed = !!rec.closed;
    tvSetSlotStale(slotKeyOf(st.r), !!rec.stale);
    tvOutCheck(st);
    if (st.sync) st.sync();
    tvMark(st);
    tvSaveSummary();
    tvRefreshCounts();
  }
  function tvOutCheck(st) {
    const id = st.r.id, tags = st.saved.tag_ids;
    const out = TV.tag === 0 ? tags.length > 0 : TV.tag ? !tags.includes(TV.tag) : false;
    if (out) TV.out.add(id); else TV.out.delete(id);
  }
  function tvSetSlotStale(key, stale) {
    for (const st of TV.rec.values()) if (slotKeyOf(st.r) === key) st.r.stale = stale;
    const ui = TV.slotUI.get(key);
    if (ui) ui.stale.hidden = !stale || ui.closed;
  }
  function tvUndo(rid) {
    const st = TV.rec.get(rid);
    if (!st || !st.undo || st.busy) return;
    st.busy = true; tvMark(st);
    return tvEnqueue(rid, async () => {
      const u = st.undo;
      const r = await rawCall('revert_record', rid, u.before, u.after, TV.year);
      st.busy = false;
      if (!r || r.ok === false) { tvMark(st); await alertBox((r && r.error) || '되돌리지 못했습니다.'); return; }
      markSaved();
      st.saved = tvFields(r.record); st.draft = { ...st.saved }; st.undo = null; st.err = null;
      tvSyncOrig(st, r.record);
      TV.undo.delete(rid);
      tvApplyState(st, r.record);
      toast('이 화면에서 고치기 전 내용으로 되돌렸습니다.');
    });
  }
  // 충돌·마감으로 저장하지 못한 기록: 내 글을 복사해 두고 지금 저장된 내용을 불러온다
  async function tvDiscard(rid, copy) {
    const st = TV.rec.get(rid);
    if (!st) return;
    if (copy && !(await tvCopy(st.draft.content))) return;
    const r = await call('record_state', rid);
    if (!r) return;
    st.saved = tvFields(r.record); st.draft = { ...st.saved }; st.err = null; st.undo = null; TV.undo.delete(rid);
    tvSyncOrig(st, r.record);
    st.r.closed = !!r.record.closed;
    const old = st.ui && st.ui.card;
    if (old && old.isConnected) old.replaceWith(tvRecordCard(st.r));
    tvApplyState(st, r.record);
  }
  async function tvCopy(text) {
    const r = await rawCall('copy_text', text);
    if (r && r.ok !== false) { toast('내 글을 클립보드에 복사했습니다.'); return true; }
    await alertBox('클립보드에 복사하지 못했습니다. 글상자의 내용을 직접 복사해 두세요.');
    return false;
  }
  function tvSaveSummary() {
    const box = $('tvSave');
    if (!box) return;
    let dirty = 0, fail = 0, busy = 0;
    for (const st of TV.rec.values()) {
      if (st.err) fail++;
      else if (st.saving || st.busy || st.pending) busy++;
      else if (tvHasDiff(st)) dirty++;
    }
    box.className = 'tv-save' + (fail ? ' bad' : busy || dirty || TV.ops.size ? ' busy' : '');
    box.textContent = fail ? `저장 실패 ${fail}건 — 빨간 기록을 확인하세요` : busy || TV.ops.size ? `저장 중 ${busy || ''}…` : dirty ? `저장 전 ${dirty}건 (칸을 벗어나거나 Ctrl+S)` : (TV.data ? '모두 저장됨' : '');
  }
  function tvRowState(st) {
    if (st.busy) return 'undoing';
    if (st.saving || st.pending) return 'saving';
    if (st.err) return 'fail';
    if (tvHasDiff(st)) return 'dirty';
    if (st.undo) return 'saved';
    return 'none';
  }
  function tvMark(st) {
    if (!st.ui) return;
    const state = tvRowState(st);
    const s = st.ui.state;
    s.innerHTML = '';
    st.ui.card.classList.toggle('save-fail', state === 'fail');
    const lockEdit = state === 'undoing';
    st.ui.ta.readOnly = !st.ui.can || lockEdit;
    if (state === 'undoing') s.append(el('span', { class: 'tv-st saving', text: '되돌리는 중…' }));
    else if (state === 'saving') s.append(el('span', { class: 'tv-st saving', text: '저장 중…' }));
    else if (state === 'fail') {
      const hard = st.err.code === 'conflict' || st.err.code === 'closed';
      s.append(el('span', { class: 'tv-st fail', text: `저장 못 함: ${st.err.msg}` }));
      if (hard) {
        s.append(el('button', { type: 'button', class: 'small', text: '내 글 복사', onclick: () => tvCopy(st.draft.content) }),
          el('button', { type: 'button', class: 'small', text: '내 글 복사 후 지금 내용 불러오기', onclick: () => tvDiscard(st.r.id, true) }));
      } else {
        s.append(el('button', { type: 'button', class: 'small', text: '다시 저장', onclick: () => { st.err = null; tvSave(st.r.id); } }),
          el('button', { type: 'button', class: 'small', text: '내 글 복사', onclick: () => tvCopy(st.draft.content) }));
      }
    } else if (state === 'dirty') s.append(el('span', { class: 'tv-st dirty', text: '저장 전' }));
    else if (state === 'saved') {
      s.append(el('span', { class: 'tv-st ok', text: '저장됨' }),
        el('button', { type: 'button', class: 'link', text: '되돌리기', title: '이 화면에서 고치기 전 내용으로 돌아갑니다(그 뒤 다른 곳에서 바뀌었거나 마감했으면 되돌리지 않습니다)', onclick: () => tvUndo(st.r.id) }));
    }
    const b = st.ui.badges;
    b.innerHTML = '';
    if (TV.out.has(st.r.id)) b.append(el('span', { class: 'badge tv-out', text: TV.tag === 0 ? '태그를 붙임 / 다음 조회 때 목록에서 빠짐' : '이 태그를 뺌 / 다음 조회 때 목록에서 빠짐' }));
    setBytes(st.ui.bytes, bytesOf(st.draft.content));
  }
  function tvEditable(r) { return !ys.archived && !r.closed && r.active && !r.gone; }
  // 태그만은 마감된 기록도 바꿀 수 있다(글이 아니므로). 보관 학년도·비활성·지운 기록은 제외
  function tvTaggable(r) { return !ys.archived && r.active && !r.gone; }
  function tvLock(r) {
    if (r.closed) return { cls: 'closed', text: '■ 마감됨 / 읽기 전용' };
    if (ys.archived) return { cls: 'other', text: '🔒 보관 학년도 / 읽기 전용' };
    if (!r.active || r.gone) return { cls: 'other', text: '🔒 비활성 학생 / 읽기 전용' };
    return null;
  }
  const tvAnyFilter = () => !!(TV.flt.scope || TV.flt.slot || TV.flt.status !== 'all' || TV.flt.q || TV.flt.inactive);
  // 조회: 가장 최근 요청의 응답만 반영한다. 조회하는 동안 목록은 고칠 수 없다. 실패하면 false
  async function renderTagView(keepScroll) {
    if (TV.year !== ys.year) {
      TV.year = ys.year; TV.data = null; TV.rec.clear(); TV.sel.clear(); TV.out.clear(); TV.undo.clear(); TV.flt = TV_FLT0(); TV.bulk = null; TV.anchor = null;
      if (TW.year !== ys.year) twReset();
      const saved = localStorage.getItem(tvTagKey()); TV.tag = saved === null || saved === '' ? null : +saved;
    }
    const seq = ++TV.seq, year = ys.year;
    const main = $('tvMain');
    const top = main.scrollTop;
    TV.loading = true; main.inert = true; main.classList.add('loading');
    const r = await rawCall('tag_view', TV.tag, { ...TV.flt });
    if (seq !== TV.seq || year !== ys.year) return false; // 더 새 조회가 있거나 학년도가 바뀜
    TV.loading = false; main.inert = false; main.classList.remove('loading');
    if (!r || r.ok === false) { await alertBox((r && r.error) || '불러오지 못했습니다.'); return false; }
    if (TV.tag && !r.tags.some((t) => t.id === TV.tag)) { TV.tag = null; return renderTagView(); }
    TV.data = r;
    TV.rec.clear(); TV.out.clear(); TV.slotUI.clear();
    const live = new Set(r.records.filter(tvEditable).map((x) => x.id));
    for (const id of [...TV.sel]) if (!live.has(id)) TV.sel.delete(id);
    r.records.forEach((x) => {
      const f = tvFields(x);
      const u = TV.undo.get(x.id);
      const undo = u && sameAll(f, u.after) ? u : null; // 다시 불러와도 되돌리기를 남긴다(그 뒤 바뀌었으면 버림)
      if (u && !undo) TV.undo.delete(x.id);
      TV.rec.set(x.id, { r: x, saved: f, draft: { ...f }, undo, err: null, ui: null });
    });
    tvRenderFilters();
    tvRenderTags();
    tvRenderMain();
    tvSaveSummary();
    if (keepScroll) main.scrollTop = top;
    if (TV.anchor) {
      const st = TV.rec.get(TV.anchor);
      TV.anchor = null;
      if (st && st.ui) { st.ui.card.scrollIntoView({ block: 'center' }); st.ui.card.classList.add('flash'); }
    }
    return true;
  }
  // 항목 보기 칸은 고른 항목의 색으로(전체면 기본색)
  function tvTintSlot() {
    const v = $('tvSlot').value || '';
    const it = v.startsWith('i:') ? v.slice(2) : v.startsWith('g:') ? v.split(':')[2] : '';
    if (it) $('tvSlot').dataset.item = it; else delete $('tvSlot').dataset.item;
    tvRenderSlotPick();
  }
  // 항목 보기: 숨긴 select 대신 버튼을 누르면 카테고리를 항목 색 둥근 버튼으로 펼친다
  function tvSlotItem(key) { return key.startsWith('i:') ? key.slice(2) : key.startsWith('g:') ? key.split(':')[2] : ''; }
  function tvRenderSlotPick() {
    const sel = $('tvSlot'), btn = $('tvSlotBtn'), pop = $('tvSlotPop');
    const cur = sel.value || '';
    const opt = sel.selectedOptions[0];
    btn.textContent = (opt ? opt.textContent : '전체') + ' ▾';
    if (sel.dataset.item) btn.dataset.item = sel.dataset.item; else delete btn.dataset.item;
    pop.innerHTML = '';
    const chip = (key, label) => {
      const b = el('button', { type: 'button', class: 'tv-cat' + (key === cur ? ' active' : ''), text: label, 'aria-pressed': key === cur ? 'true' : 'false' });
      const it = tvSlotItem(key);
      if (it) b.dataset.item = it;
      b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); tvSlotPopClose(); if (sel.value !== key) { sel.value = key; sel.dispatchEvent(new Event('change')); } });
      return b;
    };
    [...sel.children].forEach((c) => {
      if (c.tagName === 'OPTION') { pop.appendChild(el('div', { class: 'tv-cat-row' }, [chip(c.value, c.textContent)])); return; }
      pop.appendChild(el('div', { class: 'tv-cat-group' }, [el('div', { class: 'tv-cat-title', text: c.label }), el('div', { class: 'tv-cat-row' }, [...c.children].map((o) => chip(o.value, o.textContent)))]));
    });
  }
  function tvSlotPopClose() { $('tvSlotPop').hidden = true; $('tvSlotBtn').setAttribute('aria-expanded', 'false'); }
  function tvSlotPopToggle(e) {
    e.preventDefault(); e.stopPropagation();
    const pop = $('tvSlotPop');
    if (!pop.hidden) { tvSlotPopClose(); return; }
    pop.hidden = false; $('tvSlotBtn').setAttribute('aria-expanded', 'true');
    const a = pop.querySelector('.tv-cat.active') || pop.querySelector('.tv-cat');
    if (a) a.focus();
  }
  function tvRenderFilters() {
    const o = TV.data.options;
    const sl = (t) => String(t || '').replace(/\s*·\s*/g, ' / '); // 이 화면 보기(필터) 글자는 가운데 점 대신 슬래시
    const fill = (sel, groups, cur) => {
      sel.innerHTML = '';
      groups.forEach(([label, opts]) => {
        if (!label) { opts.forEach((x) => sel.appendChild(el('option', { value: x.key, text: sl(x.label), selected: x.key === cur }))); return; }
        if (!opts.length) return;
        sel.appendChild(el('optgroup', { label: sl(label) }, opts.map((x) => el('option', { value: x.key, text: sl(x.label), selected: x.key === cur }))));
      });
    };
    fill($('tvScope'), [['', [{ key: '', label: '전체' }]], ['학년-반 (그 반 학생의 모든 기록)', o.classes], ['수업 (그 과목·수업 기록만)', o.sections]], TV.flt.scope);
    fill($('tvSlot'), [['', [{ key: '', label: '전체' }]], ['항목', o.items], ['과목·동아리', o.slots]], TV.flt.slot);
    tvTintSlot();
    $('tvStatus').value = TV.flt.status;
    if (document.activeElement !== $('tvQ')) $('tvQ').value = TV.flt.q;
    $('tvInactive').checked = !!TV.flt.inactive;
    $('tvClear').hidden = !tvAnyFilter();
    const ts = $('tvTagSel');
    ts.innerHTML = '';
    ts.appendChild(el('option', { value: '', text: '태그 고르기', selected: TV.tag === null }));
    TV.data.tags.forEach((t) => ts.appendChild(el('option', { value: t.id, text: `${t.name} (${t.count}건)`, selected: t.id === TV.tag })));
    ts.appendChild(el('option', { value: '0', text: `태그 없음 (${TV.data.untagged}건)`, selected: TV.tag === 0 }));
  }
  function tvRenderTags() {
    return keepScrollAt($('tvTags'), `${ys.year}`, tvRenderTagsNow);
  }
  function tvRenderTagsNow() {
    const box = $('tvTags');
    const q0 = box.querySelector('input.search');
    const keepQ = q0 ? q0.value : '';
    box.innerHTML = '';
    const d = TV.data;
    const find = el('input', { type: 'search', class: 'search', placeholder: '태그 찾기', 'aria-label': '태그 찾기', value: keepQ });
    const list = el('div', { class: 'tv-taglist' });
    const draw = () => {
      list.innerHTML = '';
      const q = find.value.trim();
      d.tags.filter((t) => !q || t.name.includes(q)).forEach((t) => list.appendChild(el('button', { type: 'button', class: 'tv-tag' + (t.id ? ` tc${Math.abs(t.id) % 6}` : '') + (t.id === TV.tag ? ' active' : '') + (t.count ? '' : ' zero'), 'aria-pressed': t.id === TV.tag ? 'true' : 'false',
        onclick: () => tvPickTag(t.id) }, [el('span', { class: 'tdot' + tagC(t.id) }), el('span', { class: 'nm', text: t.name }), el('span', { class: 'cnt', text: `${t.count}건` })])));
      if (!d.tags.length) list.appendChild(el('p', { class: 'muted', text: '태그가 없습니다.' }));
    };
    find.addEventListener('input', draw);
    draw();
    box.append(el('div', { class: 'tv-tags-title', text: '태그' }), find, list,
      el('div', { class: 'tv-sep' }),
      el('button', { type: 'button', class: 'tv-tag untag' + (TV.tag === 0 ? ' active' : ''), 'aria-pressed': TV.tag === 0 ? 'true' : 'false', onclick: () => tvPickTag(0) }, [el('span', { class: 'nm', text: '태그 없음' }), el('span', { class: 'cnt', text: `${d.untagged}건` })]),
      el('p', { class: 'hint', text: '숫자는 위 필터를 적용한 기록 수입니다. 한 기록에 태그가 여럿이면 각각 셉니다.' }),
      el('button', { type: 'button', class: 'link', text: '태그 관리로 →', onclick: () => showPanel('tags') }));
    rawCall('tag_legacy', ys.year).then((o) => {
      if (!o || !o.ok || !o.works.length || !box.isConnected) return;
      box.append(el('div', { class: 'tv-sep' }), el('button', { type: 'button', class: 'link', text: '📜 예전 AI 반영 되돌리기', title: '예전 방식(③ 검토·반영)으로 기록 내용을 바꾼 이력을 보고 반영 한 번 단위로 되돌립니다', onclick: () => twLegacySheet(o.works) }));
    });
  }
  async function tvPickTag(id) {
    if (id === TV.tag) return;
    if (!(await leaveOk())) { if (TV.data) tvRenderFilters(); return; }
    const prev = TV.tag;
    TV.tag = id; TV.limit = 100; TW.plan = null; TW.review = null; TW.seq += 1;
    if (await renderTagView()) {
      if (TV.sel.size) toast('태그를 바꿔 선택을 풀었습니다.');
      TV.sel.clear(); TV.bulk = null; tvRenderBulk(); tvRenderSum();
      try { localStorage.setItem(tvTagKey(), String(id)); } catch (e) { /* 무시 */ }
    } else if (TV.seq && TV.tag === id) { TV.tag = prev; if (TV.data) { tvRenderFilters(); tvRenderTags(); } }
  }
  async function tvSetFilter(patch) {
    if (!(await leaveOk())) { if (TV.data) tvRenderFilters(); return; }
    const prev = { ...TV.flt };
    Object.assign(TV.flt, patch); TV.limit = 100; TW.plan = null; TW.seq += 1;
    if (await renderTagView()) {
      if (TV.sel.size) toast('조건을 바꿔 선택을 풀었습니다.');
      TV.sel.clear(); TV.bulk = null; tvRenderBulk(); tvRenderSum();
    } else if (JSON.stringify(TV.flt) === JSON.stringify({ ...prev, ...patch })) { TV.flt = prev; if (TV.data) tvRenderFilters(); }
  }
  async function tvRefreshCounts() {
    const seq = ++TV.cseq, year = ys.year;
    const r = await rawCall('tag_view', null, { ...TV.flt });
    if (seq !== TV.cseq || year !== ys.year || !r || r.ok === false || !TV.data) return;
    TV.data.tags = r.tags; TV.data.untagged = r.untagged;
    tvRenderTags();
    tvRenderFilters();
  }
  function tvRenderSum() {
    const d = TV.data, sum = $('tvSum');
    sum.innerHTML = '';
    if (!d || TV.tag === null) return;
    const name = TV.tag === 0 ? '태그 없음' : (d.tags.find((t) => t.id === TV.tag) || {}).name;
    const editable = d.records.filter(tvEditable).length;
    const shown = Math.min(TV.limit, d.records.length);
    if (TV.tag > 0) sum.appendChild(el('button', { type: 'button', class: 'primary ai-btn', title: '이 태그의 확정 전 기록(지금 필터 조건)을 골라 한꺼번에 AI로 변환합니다. 결과는 각 기록의 결과 묶음에 더해집니다', text: '🤖 이 태그 AI 변환',
      onclick: async () => { if (await leaveOk()) openTagTargets(TV.tag, name, { ...TV.flt }); } }));
    if (TV.tag > 0) sum.appendChild(el('span', { class: 'tv-model', title: 'AI 변환에 쓸 모델' }, ['모델', tvModel()]));
    addTo(sum, el('b', { text: name }), ` / ${d.students}명 ${d.records.length}건`,
      el('span', { class: 'muted', text: ` (고칠 수 있음 ${editable}건 / 읽기 전용 ${d.records.length - editable}건) / ${shown}/${d.records.length}건 표시` }),
      (() => { const yet = d.records.filter((r) => tvEditable(r) && !r.has_final).length; return editable ? menuBox('선택 ▾', [
        el('button', { type: 'button', class: 'small', text: `이 조건 모두 선택 (${editable}건)`, title: '지금 필터에 맞는 기록 중 고칠 수 있는 것을 모두 고릅니다(더 보기 아래 기록 포함)', onclick: () => tvSelectAll(true) }),
        el('button', { type: 'button', class: 'small', disabled: !yet, title: '최종안이 아직 없는 학생(항목)의 기록만 고릅니다', text: `최종안 없는 학생 기록만 선택 (${yet}건)`, onclick: () => tvSelectAll(true, (r) => !r.has_final) })], '여러 기록 고르기') : null; })());
    // 필터된 기록 태그 한꺼번에 바꾸기: 확정·마감된 기록도 포함(태그만 바뀌고 글은 그대로). 비활성 학생·보관 학년도는 제외
    const taggable = d.records.filter(tvTaggable);
    if (taggable.length) sum.appendChild(tagChipMenu(0, d.tags || [], (tid, tname) => tvTagFiltered(taggable, tid, tname),
      { label: `🏷️ 필터된 ${taggable.length}건 태그 바꾸기 ▾`, title: '지금 필터에 맞는 기록(확정·마감 포함)의 태그를 한꺼번에 바꿉니다. 기록 글은 그대로입니다', none: true, button: true }));
    if (TV.bulk) {
      const b = TV.bulk;
      sum.append(el('span', { class: 'tv-bulk-note' }, [`최근 일괄 작업: ${b.text} `, el('button', { type: 'button', class: 'link', text: '되돌리기', onclick: () => tvBulkUndo() })]));
    }
    if (TV.tag > 0) sum.append(el('div', { class: 'cw-tip tv-ai-tip' }, ['💡 한 명을 먼저 [AI 변환] › ', el('b', {}, ['[', el('i', { class: 'ico-hat' }), '프롬프트 마법사]']), '로 다듬어 ', el('b', { text: '[🧪 대화 내용 스킬화]' }),
      '로 저장하면, 나머지 기록에 한꺼번에 적용됩니다.']));
  }
  function tvClassOf(r) {
    if (!r.grade || !r.class_no) return { key: 'c:-', label: '반 정보 없음' };
    return { key: `c:${r.grade}-${r.class_no}`, label: `${r.grade}학년 ${r.class_no}반` };
  }
  function tvSrcLabel(r) {
    const it = ITEM_LABELS[r.item];
    if (r.gkind === 'subject') return `${it} / ${r.group_name}${r.semester ? `(${r.semester}학기)` : ''}`;
    return `${it} / ${r.group_name}`;
  }
  function tvRenderMain(focusFrom) {
    if (focusFrom !== undefined) return tvRenderMainNow(focusFrom); // 고친 기록으로 옮겨 가는 경우는 그 자리로
    return keepScrollAt($('tvMain'), `${ys.year}:${TV.tag}:${JSON.stringify(TV.flt)}`, () => tvRenderMainNow(focusFrom));
  }
  function tvRenderMainNow(focusFrom) {
    const main = $('tvMain');
    main.innerHTML = '';
    TV.slotUI.clear();
    const d = TV.data;
    tvRenderSum();
    TW.open = false; // v0.21: 옛 ①②③ 작업 화면은 쓰지 않음(AI 변환은 결과 묶음 방식)
    if (TV.tag === null) {
      main.appendChild(el('div', { class: 'empty-state' }, [el('p', { text: d.tags.length ? '태그를 고르세요.\n그 태그가 붙은 기록이 학생 전부 한 화면에 모입니다.' : '아직 태그가 없습니다.\n태그 관리에서 먼저 만드세요.' }),
        d.tags.length ? null : el('button', { type: 'button', class: 'primary', text: '태그 관리', onclick: () => showPanel('tags') })]));
      tvRenderBulk();
      return;
    }
    const recs = d.records.slice(0, TV.limit);
    if (!d.records.length) {
      const total = TV.tag === 0 ? d.untagged : ((d.tags.find((t) => t.id === TV.tag) || {}).count || 0);
      main.appendChild(el('div', { class: 'empty-state' }, [
        el('p', { text: tvAnyFilter() ? '필터 조건에 맞는 기록이 없습니다.' : total === 0 && TV.tag !== 0 ? '이 태그가 붙은 기록이 아직 없습니다.\n기록에 태그를 붙이면 여기에 모입니다.' : '기록이 없습니다.' }),
        tvAnyFilter() ? el('button', { type: 'button', text: '필터 지우기', onclick: () => tvSetFilter(TV_FLT0()) }) : null,
        !TV.flt.inactive ? el('p', { class: 'hint', text: '비활성 학생의 기록은 [비활성 포함]을 켜야 보입니다.' }) : null]));
      tvRenderBulk();
      return;
    }
    // 학년-반 → 학생 → 담당(항목) → 기록
    const total = {}, shownPer = {}, clsCount = {};
    d.records.forEach((r) => { total[r.student_no] = (total[r.student_no] || 0) + 1; const k = tvClassOf(r).key; clsCount[k] = clsCount[k] || { n: 0, s: new Set() }; clsCount[k].n++; clsCount[k].s.add(r.student_no); });
    recs.forEach((r) => { shownPer[r.student_no] = (shownPer[r.student_no] || 0) + 1; });
    let cls = null, stu = null, slot = null, clsBox = null, stuBox = null, slotBox = null;
    let focusEl = null;
    recs.forEach((r, i) => {
      const c = tvClassOf(r);
      if (c.key !== cls) {
        cls = c.key; stu = null;
        const fk = `tv:${c.key}`;
        const box = el('div', { class: 'tv-class' + (fold[fk] ? ' folded' : ''), style: `--gc:${groupColor(c.key)}` });
        const cc = clsCount[c.key];
        const arrow = el('span', {}, [chev(!fold[fk]), c.label]);
        const head = el('button', { type: 'button', class: 'tv-class-head', 'aria-expanded': fold[fk] ? 'false' : 'true', title: fold[fk] ? '펼치기' : '접기' },
          [arrow, el('span', { class: 'cnt', text: `학생 ${cc.s.size}명 / 기록 ${cc.n}건` })]);
        head.addEventListener('click', () => {
          setFold(fk, !fold[fk]);
          box.classList.toggle('folded', !!fold[fk]);
          arrow.replaceChildren(chev(!fold[fk]), c.label);
          head.setAttribute('aria-expanded', fold[fk] ? 'false' : 'true');
          head.title = fold[fk] ? '펼치기' : '접기';
        });
        box.appendChild(head);
        main.appendChild(box);
        clsBox = box;
      }
      if (r.student_no !== stu) {
        stu = r.student_no; slot = null;
        const part = shownPer[r.student_no] < total[r.student_no] ? ` (표시 ${shownPer[r.student_no]}/${total[r.student_no]}건 — 나머지는 아래 [다음 100건 보기])` : '';
        stuBox = el('div', { class: 'tv-stu' }, [el('div', { class: 'tv-stu-head' }, [
          el('b', { text: `${r.student_no} ${r.name}` }), r.active && !r.gone ? null : el('span', { class: 'badge', text: '비활성' }),
          el('span', { class: 'muted', text: `이 태그 기록 ${total[r.student_no]}건${part}` })])]);
        clsBox.appendChild(stuBox);
      }
      const sk = `${r.group_id}:${r.item}`;
      if (sk !== slot) {
        slot = sk;
        const st = STATUS[r.status] || STATUS.none;
        const stale = el('span', { class: 'badge tv-stale', text: '최종안 확인 필요', title: '기록이 바뀌었습니다. 이 항목에서 열어 최종안을 확인하세요.', hidden: !(r.stale && !r.closed) });
        TV.slotUI.set(slotKeyOf(r), { stale, closed: r.closed });
        slotBox = el('div', { 'data-item': r.item, class: 'tv-slot' + (r.closed ? ' is-closed' : '') }, [el('div', { class: 'tv-slot-head' }, [
          el('span', { class: `tv-src it-${r.item}`, text: `${TV_ITEM_ICON[r.item] || ''} ${tvSrcLabel(r)}` }),
          r.gkind === 'subject' && r.section ? el('span', { class: 'muted', text: `수업: ${r.section}` }) : null,
          stBadge(r.status),
          stale,
          el('span', { class: 'spacer' }),
          el('button', { type: 'button', class: 'link', text: '이 항목에서 열기 ↗', title: '항목별 기록에서 이 학생의 이 항목을 엽니다. 돌아오면 이 자리로 옵니다.',
            onclick: () => { TV.anchor = r.id; R.highlight = r.id; openRecords(r.group_id, r.item, r.student_no); } })])]);
        stuBox.appendChild(slotBox);
      }
      const card = tvRecordCard(r);
      slotBox.appendChild(card);
      if (focusFrom !== undefined && i === focusFrom) focusEl = card;
    });
    if (d.records.length > recs.length) {
      const from = recs.length;
      main.appendChild(el('button', { type: 'button', class: 'tv-more', text: `전체 결과 중 다음 100건 보기 (남은 ${d.records.length - recs.length}건)`,
        onclick: async () => { if (!(await leaveOk())) return; TV.limit += 100; tvRenderMain(from); } }));
    }
    if (focusEl) { focusEl.scrollIntoView({ block: 'start' }); const ta = focusEl.querySelector('textarea'); if (ta) ta.focus({ preventScroll: true }); }
    tvRenderBulk();
  }
  function tvRecordCard(r) {
    const st = TV.rec.get(r.id);
    const can = tvEditable(r);
    const who = `${r.name} / ${tvSrcLabel(r)}${r.seq ? ` / ${r.seq}회` : r.kind === 'existing' ? ' / 기존 완성문' : ''}`;
    const card = el('div', { class: 'tv-rec' + (can ? '' : ' locked') + (TV.sel.has(r.id) ? ' sel' : ''), 'data-rid': r.id });
    const cb = can ? el('input', { type: 'checkbox', class: 'tv-pick', checked: TV.sel.has(r.id), title: '여러 기록 태그 작업에 고르기', 'aria-label': `${who} 기록 고르기` }) : null;
    if (cb) cb.addEventListener('change', () => { cb.checked ? TV.sel.add(r.id) : TV.sel.delete(r.id); card.classList.toggle('sel', cb.checked); tvRenderBulk(); });
    const metaStr = () => [r.kind === 'existing' ? '기존 완성문' : (r.seq ? `${r.seq}회` : ''), st.draft.date, st.draft.title].filter(Boolean).join(' / ') || '(활동명·날짜 없음)';
    const metaText = el('span', { class: 'tv-meta', text: metaStr() });
    const ta = el('textarea', { class: 'tv-ta', rows: 2, 'aria-label': `${who} 내용` });
    ta.value = st.draft.content;
    ta.readOnly = !can;
    fitFinalTa(ta, 48);
    ta.addEventListener('input', () => { if (ta.readOnly) return; st.draft.content = ta.value; tvMark(st); tvSaveSummary(); });
    ta.addEventListener('blur', () => { if (tvHasDiff(st) && !(st.err && st.err.code)) tvSave(r.id); });
    // 날짜·활동명: 펼쳐서 고친다
    const metaEdit = el('div', { class: 'tv-meta-edit', hidden: true });
    let di = null, ti = null;
    if (can && r.kind !== 'existing') {
      di = el('input', { type: 'date', value: st.draft.date || '', 'aria-label': `${who} 날짜` });
      ti = el('input', { type: 'text', value: st.draft.title || '', placeholder: '활동명', 'aria-label': `${who} 활동명` });
      di.addEventListener('change', () => { st.draft.date = di.value; metaText.textContent = metaStr(); tvMark(st); tvSave(r.id); });
      ti.addEventListener('input', () => { st.draft.title = ti.value; metaText.textContent = metaStr(); tvMark(st); tvSaveSummary(); });
      ti.addEventListener('blur', () => { if (tvHasDiff(st) && !(st.err && st.err.code)) tvSave(r.id); });
      metaEdit.append(el('label', { class: 'inline' }, ['날짜 ', di]), el('label', { class: 'inline grow' }, ['활동명 ', ti]));
    }
    // 태그 칩
    const chips = el('div', { class: 'tv-chips' });
    // 태그는 하나(태그 = 한 묶음): [태그 ▾]에서 바꾸면 그 묶음으로 옮겨 간다
    const drawChips = () => {
      chips.innerHTML = '';
      const names = new Map((TV.data.tags || []).map((t) => [t.id, t.name]));
      const cur = st.draft.tag_ids[0] || 0;
      if (!can || st.busy) { chips.appendChild(cur ? el('span', { class: 'tag' + tagC(cur) + (cur === TV.tag ? ' cur' : ''), text: names.get(cur) || '(지운 태그)' }) : el('span', { class: 'muted', text: '태그 없음' })); return; }
      chips.appendChild(tagChipMenu(cur, TV.data.tags || [], (v) => { if (v === cur) return; st.draft.tag_ids = v ? [v] : []; drawChips(); tvSave(r.id); },
        { none: true, title: `${who} 태그 바꾸기(바꾸면 그 묶음으로 옮겨 갑니다)` }));
    };
    drawChips();
    const state = el('span', { class: 'tv-state', 'aria-live': 'polite' });
    const badges = el('span', { class: 'tv-badges' });
    const bytes = el('span', { class: 'muted tv-bytes' });
    const lock = tvLock(r);
    card.append(el('div', { class: 'tv-rec-head' }, [cb, metaText,
      can && r.kind !== 'existing' ? el('button', { type: 'button', class: 'link', text: '날짜·활동명 수정', 'aria-label': `${who} 날짜·활동명 수정`, onclick: () => { metaEdit.hidden = !metaEdit.hidden; if (!metaEdit.hidden) ti.focus(); } }) : null,
      lock ? el('span', { class: `tv-lock ${lock.cls}`, text: lock.text }) : null, el('span', { class: 'spacer' }), badges, bytes]),
    metaEdit, el('div', { class: 'rcard-label' + (r.confirmed ? ' conf' : '') , text: r.confirmed ? '✔ 확정본' : r.orig !== r.content ? '↩ 이전 반영본(확정 전) — 원문은 아래 결과에' : (r.kind === 'existing' ? '기존 완성문' : '원문') }), banWrap(ta),
    el('div', { class: 'tv-rec-foot' }, [chips, el('span', { class: 'spacer' }), state, spellBtn(() => ta.value, true),
      can && !r.confirmed && String(r.orig || '').trim() ? (() => { const b = el('button', { type: 'button', class: 'ai-btn small', title: '원문을 AI로 변환해 아래 결과 묶음 맨 위에 더합니다(확정은 따로). 확인 창에서 프롬프트 마법사로 대화할 수도 있습니다', text: 'AI 변환' }); b.addEventListener('click', () => tvAiRecord(r, b)); return b; })() : null]),
    tvBundle(r, can));
    if (r.confirmed) card.classList.add('confirmed');
    st.ui = { card, state, badges, bytes, ta, can };
    // 저장 응답·되돌리기·일괄 작업 뒤 화면을 고친 글(draft)에 맞춘다. 지금 쓰고 있는 칸은 건드리지 않는다
    st.sync = () => {
      if (document.activeElement !== ta && ta.value !== st.draft.content) { ta.value = st.draft.content; fit(); }
      if (di && document.activeElement !== di && di.value !== (st.draft.date || '')) di.value = st.draft.date || '';
      if (ti && document.activeElement !== ti && ti.value !== (st.draft.title || '')) ti.value = st.draft.title || '';
      metaText.textContent = metaStr();
      if (!chips.contains(document.activeElement)) drawChips();
    };
    tvMark(st);
    return card;
  }
  // 태그별 기록의 결과 묶음(항목별 기록과 같은 자료): 접어 두고, 펼치면 결과마다 [✔ 이걸로 확정]
  const TVB = new Set();
  // ---------- v0.21 태그별 기록 AI 변환(항목별과 같은 결과 묶음 방식) ----------
  function tvModel() { if (!TV.modelSel) { TV.modelSel = el('select', { 'aria-label': '모델' }); fillModelSelect(TV.modelSel); } return TV.modelSel; }
  // 결과 묶음 맨 위의 AI·작성 결과(이전 확정본·이전 반영본·원문은 뺌)
  const tvLatest = (r) => (r.bundle || []).find((b) => !['prev', 'prev_applied', 'orig'].includes(b.op)) || null;
  const tvKind = (r) => (r.kind === 'existing' ? 'polish' : 'refine');
  function tvWizCtx(r) {
    const t = (TV.data && TV.data.tags || []).find((x) => x.id === TV.tag);
    return { rec: { gid: r.group_id, item: r.item, sno: r.student_no, kind: tvKind(r), rid: r.id, text: r.orig, label: `${r.name} / ${tvSrcLabel(r)}`, year: ys.year, tag: TV.tag, tagName: t ? t.name : '' } };
  }
  async function tvWizard(r) { if (await leaveOk()) openWizardMenu(tvWizCtx(r)); }
  async function tvAiRecord(r, btn) {
    if (!(await leaveOk())) return;
    const out = await busyRun(btn, `tvrec${r.id}`, () => aiRun({
      title: r.kind === 'existing' ? '기존 완성문 AI 변환(다듬기)' : '원문 AI 변환(정제)', kind: tvKind(r),
      rows: [['학생', `${r.name} / ${tvSrcLabel(r)}`], ['대상', `${r.kind === 'existing' ? '기존 완성문' : `${r.seq || ''}회 기록 원문`}${r.title ? ` / ${r.title}` : ''} (${bytesOf(r.orig)} Byte)`], ['모델', tvModel()]],
      warn: '결과는 이 기록의 결과 묶음 맨 위에 더해집니다(원문·이전 결과는 그대로). 확정은 따로 합니다.',
      wiz: () => tvWizard(r),
      jobs: [{ run: () => api.ai_record(r.id, tvModel().value) }],
    }));
    if (!out || !out.done) return;
    TVB.add(r.id);
    toast('변환 결과를 만들었습니다. 기록 아래 결과 묶음 맨 위에 있습니다.');
    renderTagView(true);
  }
  async function tvAiRecords(recs, btn) {
    if (!recs.length || !(await leaveOk())) return;
    const kinds = new Set(recs.map((r) => r.kind));
    const out = await busyRun(btn, 'tvrecs', () => aiRun({
      title: '선택 기록 AI 변환', kind: kinds.size === 1 && kinds.has('existing') ? 'polish' : 'refine',
      rows: [['대상', `${new Set(recs.map((r) => r.student_no)).size}명 ${recs.length}건`], ['모델', tvModel()], ['AI 호출', `${recs.length}번`]],
      warn: '기록마다 결과 묶음 맨 위에 더합니다(원문·확정본은 그대로). 확정은 기록마다 합니다.',
      wiz: () => tvWizard(recs[0]),
      jobs: recs.map((r) => ({ label: `${r.student_no} ${r.name}`, run: () => api.ai_record(r.id, tvModel().value) })),
    }));
    if (!out) return;
    recs.forEach((r) => TVB.add(r.id));
    if (out.done) toast(`${out.done}건의 변환 결과를 만들었습니다. 각 기록 아래 결과 묶음에 있습니다.`);
    renderTagView(true);
  }
  // [최신 결과로 확정]: 고른 기록마다 결과 묶음 맨 위 결과로. 바로 [되돌리기] 가능
  async function tvConfirmLatest(list) {
    if (!(await leaveOk())) return;
    if (!(await confirmBox(`고른 기록 ${list.length}건을 각 결과 묶음의 맨 위(최신) 결과로 확정합니다.\n확정하면 항목별 기록의 확정 기록에도 들어갑니다. 바로 뒤 [되돌리기]로 한꺼번에 풀 수 있습니다.`, `${list.length}건 확정`))) return;
    const r = await tvOp(() => mutate('confirm_many', list.map(([x, b]) => [x.id, b.text]), TV.year));
    if (!r) return;
    TV.sel.clear();
    await renderTagView(true);
    tvRenderBulk();
    const msg = `${r.done}건을 확정했습니다.${r.skipped.length ? ` ${r.skipped.length}건은 건너뜀(${[...new Set(r.skipped.map((x) => x.why))].join(', ')}).` : ''}`;
    if (r.token) actionToast(msg, '되돌리기', async () => { const u = await mutate('undo_confirm_many', r.token, TV.year); if (u) { toast(`${u.done}건 확정을 풀었습니다.${u.skipped ? ` ${u.skipped}건은 그 뒤 바뀌어 그대로 둠.` : ''}`); renderTagView(true); } }, 15000);
    else toast(msg, 5000);
  }
  function tvBundle(r, can) {
    const list = (r.confirmed && r.orig !== r.content ? [{ src: 'orig', id: 0, op: 'orig', text: r.orig, bytes: bytesOf(r.orig), created_at: '', meta: {}, label: '' }] : []).concat(r.bundle || []);
    const wrap = el('div', { class: 'bundle' });
    const items = el('div', { class: 'bundle-list' });
    const tgl = el('button', { type: 'button', class: 'bundle-tgl' });
    const act = async (fn, msg) => {
      if (!(await leaveOk())) return;
      if (await tvOp(fn)) { toast(msg); renderTagView(true); }
    };
    const draw = () => {
      const open = TVB.has(r.id);
      const latest = list.find((x) => x.op !== 'orig'); // 원문은 '최신'으로 치지 않음(W5)
      if (list.length) tgl.replaceChildren(chev(open), `${r.confirmed ? '원문·변환 결과' : '변환 결과'} ${list.length}개${open || !latest ? '' : ` / 최신: ${bundleLabel(latest)} ${(latest.created_at || '').slice(5, 16)}`}`); else tgl.textContent = '';
      tgl.hidden = !list.length;
      items.hidden = !open;
      items.innerHTML = '';
      if (!open) return;
      list.forEach((b) => {
        const body = el('div', { class: 'cand-body', text: b.text });
        const foot = el('div', { class: 'rcard-foot' });
        const editBox = el('div', { class: 'cand-edit', hidden: true });
        const ta = el('textarea', { class: 'cand-edit-ta', rows: 2, 'aria-label': '고쳐서 확정할 글' });
        fitFinalTa(ta, 90);
        editBox.append(ta, el('div', { class: 'cand-edit-foot' }, [el('span', { class: 'muted', text: '고친 뒤 [확정]을 누르세요. 원래 결과는 그대로 남습니다.' }), el('span', { class: 'spacer' }),
          el('button', { type: 'button', class: 'small', text: '취소', onclick: () => { editBox.hidden = true; body.hidden = false; foot.hidden = false; } }),
          el('button', { type: 'button', class: "small btn-confirm", text: '✔ 확정', onclick: () => { if (!ta.value.trim()) { toast('확정할 글이 비어 있습니다.'); return; } act(() => mutate('confirm_record', r.id, ta.value.trim()), '고친 글로 확정했습니다. 항목별 기록의 확정 기록에도 들어갔습니다.'); } })]));
        foot.append(
          el('button', { type: 'button', class: "small btn-confirm", disabled: !can || (r.confirmed && b.text === r.content), text: '✔ 이걸로 확정',
            onclick: () => act(() => mutate('confirm_record', r.id, b.text), '기록을 확정했습니다. 항목별 기록의 확정 기록에도 들어갔습니다.') }),
          el('button', { type: 'button', class: 'small', disabled: !can, text: '고쳐서 확정', title: '이 글을 이 자리에서 고친 뒤 확정합니다',
            onclick: () => { editBox.hidden = false; body.hidden = true; foot.hidden = true; ta.value = b.text; ta.focus(); } }),
          el('span', { class: 'spacer' }),
          candDelBtn(b, !can, () => renderTagView(true), tvOp) || '',
          menuBox('⋯', [
            b.meta && b.meta.model ? el('button', { type: 'button', class: 'small', text: '정보', onclick: () => candInfo({ op: b.op, meta: b.meta, created_at: b.created_at || '' }) }) : null,
          ], '정보') || '');
        const isConf = !!(r.confirmed && b.text === r.content);
        items.appendChild(el('div', { class: 'cand bcand' + (b.src === 'tag' ? ' from-tag' : '') + candKind(b.op, isConf) }, [
          el('div', { class: 'cand-head' }, [el('b', { text: bundleLabel(b) }), (b.created_at || '').slice(5, 16), confBadge(isConf), el('span', { class: 'spacer' }), bytesEl(b.bytes, 0)]),
          body, aiSrcLine(b), editBox, foot]));
      });
    };
    tgl.addEventListener('click', () => { if (TVB.has(r.id)) TVB.delete(r.id); else TVB.add(r.id); draw(); });
    draw();
    wrap.append(el('div', { class: 'tv-bundle-bar' }, [tgl, el('span', { class: 'spacer' }),
      r.confirmed
        ? el('button', { type: 'button', class: 'small', disabled: !can, text: '확정 풀기', onclick: () => act(() => mutate('unconfirm_record', r.id), '확정을 풀었습니다. 확정본은 결과 묶음에 남겨 두었습니다.') })
        : el('button', { type: 'button', class: "small btn-confirm", disabled: !can, text: '원문 그대로 확정', onclick: () => act(() => mutate('confirm_record', r.id, r.orig), '원문 그대로 확정했습니다.') })]), items);
    return wrap;
  }
  function tvRenderBulk() {
    const bar = $('tvBulk');
    bar.innerHTML = '';
    if (!TV.sel.size || !TV.data) { bar.hidden = true; return; }
    bar.hidden = false;
    const recs = TV.data.records.filter((r) => TV.sel.has(r.id));
    const n = new Set(recs.map((r) => r.student_no)).size;
    const addSel = tagChipMenu(0, TV.data.tags || [], (tid, tname) => tvBulkRun([tid], tname, 'add', n), { label: '태그 바꾸기 ▾', title: '고른 기록을 그 태그 하나로 바꿉니다', button: true });
    const rmSel = el('button', { type: 'button', title: '고른 기록의 태그를 떼어 태그 없음으로', text: '태그 빼기', onclick: () => tvBulkRun((TV.data.tags || []).map((t) => t.id), '태그', 'remove', n) });
    const titleIn = el('input', { type: 'text', class: 'tv-bulk-in', placeholder: '활동명', 'aria-label': '고른 기록에 넣을 활동명' });
    const dateIn = el('input', { type: 'date', class: 'tv-bulk-in', 'aria-label': '고른 기록에 넣을 날짜' });
    const setTitle = el('button', { type: 'button', text: '활동명 바꾸기', onclick: () => tvBulkField('title', titleIn.value, n) });
    titleIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') setTitle.click(); });
    const aiRecs = recs.filter((r) => !r.confirmed && String(r.orig || '').trim());
    const latest = recs.filter((r) => !r.confirmed).map((r) => [r, tvLatest(r)]).filter((x) => x[1]);
    bar.append(el('b', { text: `선택 ${n}명 ${recs.length}건` }), el('span', { class: 'muted', text: '(고칠 수 있는 기록만 고를 수 있습니다)' }),
      el('button', { type: 'button', class: 'ai-btn', disabled: !aiRecs.length, title: '고른 기록(확정 전)의 원문을 한꺼번에 AI로 변환해 각 기록의 결과 묶음에 더합니다', text: `선택 기록 AI 변환 (${aiRecs.length})`, onclick: (e) => tvAiRecords(aiRecs, e.currentTarget) }),
      el('button', { type: 'button', class: 'primary btn-confirm', disabled: !latest.length, title: '고른 기록(확정 전)마다 결과 묶음 맨 위 결과로 확정합니다. 결과가 없는 기록은 건너뜁니다', text: `최신 결과로 확정 (${latest.length})`, onclick: () => tvConfirmLatest(latest) }),
      addSel, rmSel,
      menuBox('활동명·날짜 ▾', [
        el('span', { class: 'tv-bulk-grp' }, [titleIn, setTitle]),
        el('span', { class: 'tv-bulk-grp' }, [dateIn, el('button', { type: 'button', text: '날짜 바꾸기', onclick: () => tvBulkField('date', dateIn.value, n) }),
          el('button', { type: 'button', class: 'link', text: '날짜 비우기', onclick: () => tvBulkField('date', '', n) })])], '고른 기록의 활동명·날짜를 한꺼번에'),
      el('button', { type: 'button', text: '선택 해제', onclick: () => tvSelectAll(false) }),
      menuBox('⋯', [el('button', { type: 'button', class: 'danger-text', text: '선택 기록 삭제', onclick: () => tvBulkDelete(recs, n) })], '선택 기록 삭제'));
  }
  // 이 조건(태그·필터)의 고칠 수 있는 기록 모두 고르기 / 모두 풀기 — 아직 그리지 않은(더 보기 아래) 기록도 포함
  function tvSelectAll(on, only) {
    TV.sel.clear();
    if (on) TV.data.records.filter((r) => tvEditable(r) && (!only || only(r))).forEach((r) => TV.sel.add(r.id));
    document.querySelectorAll('#tvMain .tv-rec').forEach((c) => {
      const pick = TV.sel.has(+c.dataset.rid);
      c.classList.toggle('sel', pick);
      const x = c.querySelector('input.tv-pick');
      if (x) x.checked = pick;
    });
    tvRenderBulk();
    if (on) toast(`${TV.sel.size}건을 골랐습니다. 아래 줄에서 태그를 더하거나 빼거나 지울 수 있습니다.`);
  }
  // 고른 기록 지우기(되돌릴 수 없음 → '확인')
  async function tvBulkDelete(recs, n) {
    if (!(await leaveOk())) return;
    const msg = [`고른 기록 ${n}명 ${recs.length}건을 지웁니다.`,
      '· 기록에 딸린 정제 후보도 함께 지워집니다.',
      '· 이미 만든 최종안 문장은 자동으로 바뀌지 않습니다(다시 만들기 표시가 붙습니다).'].join('\n');
    if (!(await typedConfirm(msg, '선택 기록 삭제'))) return;
    const r = await tvOp(() => mutate('delete_records', recs.map((x) => x.id), TYPED_WORD, TV.year));
    if (!r) return;
    TV.sel.clear(); TV.bulk = null;
    toast(`${r.students}명 ${r.deleted}건을 지웠습니다.`);
    await renderTagView(true);
  }
  // 일괄 태그: 목록을 다시 불러오지 않고 바뀐 기록만 고친다(개별 되돌리기·제외 예정 표시 유지)
  function tvApplyStates(states, keys) {
    Object.entries(states || {}).forEach(([rid, rec]) => {
      const st = TV.rec.get(+rid);
      if (!st) return;
      const now = tvFields(rec);
      (keys || ['tag_ids']).forEach((k) => {
        if (sameVal(k, st.draft[k], st.saved[k])) st.draft[k] = now[k];
        st.saved[k] = now[k];
        if (st.undo && k in st.undo.after) st.undo.after[k] = now[k];
        if (k === 'title' || k === 'date') st.r[k] = now[k];
      });
      tvApplyState(st, rec);
    });
  }
  async function tvOp(fn) {
    const main = $('tvMain');
    const p = (async () => { main.inert = true; try { return await fn(); } finally { main.inert = false; } })();
    TV.ops.add(p);
    tvSaveSummary();
    try { return await p; } finally { TV.ops.delete(p); tvSaveSummary(); }
  }
  async function tvTagFiltered(recs, tid, tname) {
    const n = new Set(recs.map((r) => r.student_no)).size;
    const closed = recs.filter((r) => r.closed).length;
    const what = tid ? `'${tname}' 태그로 바꿉니다` : '태그를 떼어 태그 없음으로 둡니다';
    if (!(await confirmBox(`지금 필터에 맞는 ${n}명 ${recs.length}건의 ${what}.${closed ? ` 마감된 기록 ${closed}건도 태그만 바뀝니다(글·확정본·최종안은 그대로).` : ''} 바꾼 뒤 위 요약 줄의 [되돌리기]로 취소할 수 있습니다.`, '바꾸기'))) return;
    if (!(await leaveOk())) return;
    const ids = recs.map((r) => r.id);
    const tids = tid ? [tid] : (TV.data.tags || []).map((t) => t.id);
    const mode = tid ? 'add' : 'remove';
    const r = await tvOp(() => mutate('tag_records_undoable', ids, tids, mode, TV.year, true));
    if (!r) return;
    tvApplyStates(r.states);
    TV.bulk = { text: `필터된 ${n}명 ${ids.length}건 중 ${mode === 'add' ? r.pairs.length : new Set(r.pairs.map((p) => p[0])).size}건 ${tid ? `'${tname}' 태그로 바꿈` : '태그 뺌'}`, pairs: r.pairs, mode, allowClosed: true };
    tvRenderSum();
    toast(`${TV.bulk.text}. 위 요약 줄의 [되돌리기]로 취소할 수 있습니다.`, 5000);
    renderTagView(true);
  }
  async function tvBulkRun(tids, tname, mode, n) {
    if (!tids.length) return;
    if (!(await leaveOk())) return;
    const ids = [...TV.sel];
    const r = await tvOp(() => mutate('tag_records_undoable', ids, tids, mode, TV.year));
    if (!r) return;
    tvApplyStates(r.states);
    TV.bulk = { text: `${n}명 ${ids.length}건 중 ${r.pairs.length}건 '${tname}' 태그${mode === 'add' ? '로 바꿈' : ' 뺌'}`, pairs: r.pairs, mode };
    tvRenderSum();
    toast(`${TV.bulk.text}. 위 요약 줄의 [되돌리기]로 취소할 수 있습니다.`);
  }
  // 고른 기록의 활동명·날짜를 한꺼번에 같은 값으로(되돌리기 가능)
  async function tvBulkField(field, value, n) {
    const v = (value || '').trim();
    const name = field === 'title' ? '활동명' : '날짜';
    if (field === 'title' && !v && !(await confirmBox('활동명을 비웁니다. 고른 기록의 활동명이 모두 지워집니다.', '비우기'))) return;
    if (!(await leaveOk())) return;
    const ids = [...TV.sel];
    const r = await tvOp(() => mutate('records_set_field', ids, field, v, TV.year));
    if (!r) return;
    tvApplyStates(r.states, [field]);
    const shown = field === 'date' && v ? md(v) : v;
    TV.bulk = { text: `${n}명 ${ids.length}건 중 ${r.pairs.length}건 ${name} ${v ? `'${shown}'(으)로 바꿈` : '비움'}`, pairs: r.pairs, mode: 'field', field };
    tvRenderSum();
    toast(r.pairs.length ? `${TV.bulk.text}. 위 요약 줄의 [되돌리기]로 취소할 수 있습니다.` : `바뀐 기록이 없습니다(이미 같은 ${name}이거나 마감·비활성).`, 5000);
  }
  async function tvBulkUndo() {
    const b = TV.bulk;
    if (!b) return;
    if (!(await leaveOk())) return;
    if (b.mode === 'field') {
      const u = await tvOp(() => mutate('undo_records_field', b.pairs, b.field, TV.year));
      if (!u) return;
      tvApplyStates(u.states, [b.field]);
      TV.bulk = null;
      tvRenderSum();
      const why = [u.changed ? `${u.changed}건은 그 뒤 다시 바뀌어` : '', u.skipped - u.changed ? `${u.skipped - u.changed}건은 마감·삭제되어` : ''].filter(Boolean).join(', ');
      toast(why ? `${u.done}건을 되돌렸습니다. ${why} 건너뛰었습니다.` : `${u.done}건을 되돌렸습니다.`, why ? 6000 : 3000);
      return;
    }
    const u = await tvOp(() => mutate('undo_tag_records', b.pairs, b.mode, TV.year, !!b.allowClosed));
    if (!u) return;
    tvApplyStates(u.states);
    TV.bulk = null;
    tvRenderSum();
    const why = [u.changed ? `${u.changed}건은 그 뒤 태그가 다시 바뀌어` : '', u.skipped - u.changed ? `${u.skipped - u.changed}건은 마감·삭제되어` : ''].filter(Boolean).join(', ');
    toast(why ? `${u.done}건을 되돌렸습니다. ${why} 건너뛰었습니다.` : `${u.done}건을 되돌렸습니다.`, why ? 6000 : 3000);
  }

  // ---------- 태그 AI 변환(태그별 기록 › [이 태그 AI 변환]) — docs/plan/tag-flow.md ----------
  // ① 프롬프트 적용 시험: 기록 한 건으로 프롬프트를 바꿔 가며 후보 3칸 → ✔ 설정 확정(단계가 태그 설정, 기록은 그대로)
  // ② 나머지 변환: 확정 단계를 대상마다 그대로 재현(결과는 후보, 기록은 아직 안 바뀜)
  // ③ 검토·반영: 체크한 것만 기록에 반영, 반영 묶음 되돌리기
  const TW = { open: false, tag: null, year: null, seq: 0, step: 'trial', work: null, trials: [], batches: [], runs: [], rid: null, src: 'original', req: '',
    lib: null, plan: null, planFlt: null, pick: new Set(), review: null, reviewRun: null, rfilter: 'all', saving: new Set(), draftTimer: null, draftDirty: false, cont: null,
    edits: new Map(), editTimers: new Map(), editChain: new Map(), lastApplied: [] };
  // 학년도가 바뀌면 태그 변환 상태를 모두 버린다(학년도마다 id가 겹침)
  function twReset() {
    TW.draftTimer && clearTimeout(TW.draftTimer);
    TW.editTimers.forEach((t) => clearTimeout(t));
    Object.assign(TW, { open: false, tag: null, year: null, work: null, trials: [], batches: [], runs: [], rid: null, plan: null, planFlt: null, review: null, reviewRun: null,
      draftTimer: null, draftDirty: false, draftVer: 0, draftChain: null, cont: null, lastApplied: [] });
    TW.edits.clear(); TW.editTimers.clear(); TW.editChain.clear(); TW.pick.clear(); TW.seq += 1;
  }
  const twDirty = () => TW.draftDirty || TW.edits.size > 0;
  const TW_STEPS = [['trial', '① 프롬프트 적용 시험'], ['bulk', '② 나머지 변환'], ['review', '③ 검토·반영']];
  function twTrack(p) { TW.saving.add(p); p.finally(() => TW.saving.delete(p)); return p; }
  // 프롬프트 초안·고친 결과를 저장한다. 하나라도 저장하지 못했으면 false(이동·반영·종료를 막음, 글은 화면에 남김)
  async function twFlush() {
    if (TW.draftTimer) { clearTimeout(TW.draftTimer); TW.draftTimer = null; }
    if (TW.draftDirty) twTrack(twSaveDraft());
    TW.editTimers.forEach((t) => clearTimeout(t)); TW.editTimers.clear();
    [...TW.edits.keys()].forEach((cid) => twTrack(twSaveEdit(cid)));
    await Promise.all([...TW.saving]);
    return !twDirty();
  }
  // 고친 결과 저장: 후보마다 순서대로(늦게 온 응답이 새 글을 덮지 않게)
  function twSaveEdit(cid) {
    const prev = TW.editChain.get(cid) || Promise.resolve();
    const p = prev.then(async () => {
      if (!TW.edits.has(cid)) return;
      const text = TW.edits.get(cid), year = TW.year;
      const r = await rawCall('tag_cand_edit', cid, text, year);
      if (r && r.ok) { if (TW.edits.get(cid) === text) TW.edits.delete(cid); const c = twFindCand(cid); if (c) c.edited = text.trim() === (c.text || '').trim() ? null : text; }
      else toast(`고친 결과를 저장하지 못했습니다: ${(r && r.error) || '알 수 없는 오류'}. 글은 화면에 남아 있으니 다시 시도하세요.`, 7000);
    });
    TW.editChain.set(cid, p);
    return p;
  }
  function twFindCand(cid) { const rows = TW.review ? TW.review.rows : []; const x = rows.find((y) => y.cand && y.cand.id === cid); return x ? x.cand : null; }
  async function twFlushOrWarn() {
    if (await twFlush()) return true;
    await alertBox('프롬프트 초안이나 고친 결과를 저장하지 못했습니다. 글은 화면에 남아 있습니다.\n잠시 뒤 다시 시도하거나, 필요하면 글을 복사해 두세요.');
    return false;
  }
  // 다른 화면에서 태그 AI 변환으로 바로 가기(Inbox 보내기 뒤·현황판)
  async function goTagWork(tagId, slot, step, scope) {
    if (!(await leaveOk())) return;
    if (TV.year !== ys.year) { TV.year = ys.year; TV.data = null; TV.rec.clear(); TV.sel.clear(); TV.out.clear(); TV.undo.clear(); TV.bulk = null; TV.anchor = null; }
    if (TW.year !== ys.year) twReset();
    TV.tag = tagId; TV.flt = { ...TV_FLT0(), slot: slot || '', scope: scope || '' }; TV.limit = 100;
    try { localStorage.setItem(tvTagKey(), String(tagId)); } catch (e) { /* 무시 */ }
    TW.open = false;
    showPanel('tagrec');
    // v0.21: 그 태그 화면을 연 뒤 대상 고르기 창(결과 묶음 방식)
    const go = async (n) => { if (TV.data && TV.tag === tagId && document.querySelector('[data-panel-content=tagrec]:not([hidden])')) { const t = (TV.data.tags || []).find((x) => x.id === tagId); openTagTargets(tagId, t ? t.name : '', { ...TV.flt }); } else if (n < 40) setTimeout(() => go(n + 1), 150); };
    go(0);
  }
  async function twOpen(step) {
    if (!TV.tag) return;
    if (!(await leaveOk())) return;
    TW.open = true; TW.step = step || 'trial';
    await twLoad();
    tvRenderMain();
  }
  async function twClose() {
    if (!(await twFlushOrWarn())) return;
    TW.open = false; TW.plan = null; TW.review = null;
    AI_ASK_SKIP.delete('tw');
    tvRenderMain();
  }
  async function twLoad() {
    if (TW.year !== ys.year) { twReset(); TW.open = true; }
    const seq = ++TW.seq, tag = TV.tag, year = ys.year;
    const r = await rawCall('tag_work', tag, year);
    if (seq !== TW.seq || tag !== TV.tag || year !== ys.year) return false; // 더 새 요청이 있음
    if (!r || r.ok === false) { await alertBox((r && r.error) || '불러오지 못했습니다.'); TW.open = false; return false; }
    if (!r.work) { await alertBox('보관 학년도에서는 새 태그 변환을 시작할 수 없습니다(조회만 가능).'); TW.open = false; return false; }
    if (TW.tag !== tag) { TW.rid = null; TW.plan = null; TW.review = null; TW.reviewRun = null; TW.cont = null; TW.req = ''; TW.lastApplied = []; }
    const keepDraft = TW.draftDirty && TW.work && TW.work.id === r.work.id ? TW.work.draft : null; // 아직 저장 못 한 초안은 덮지 않음
    TW.year = year; TW.tag = tag; TW.work = r.work; TW.progress = r.progress;
    if (keepDraft) TW.work.draft = keepDraft; TW.trials = r.trials; TW.batches = r.batches; TW.runs = r.runs;
    if (!TW.lib) { const l = await rawCall('prompt_list'); TW.lib = l && l.ok ? l.prompts : []; }
    if (!TW.work.draft || !TW.work.draft.prompt) { // 처음: 기본 프롬프트에서 시작
      const base = TW.lib.find((p) => p.id === 'default') || TW.lib[0];
      if (base) TW.work.draft = { prompt: base.prompt, example: base.example || '', lib_id: base.id, lib_name: base.name };
    }
    const recs = TV.data ? TV.data.records : [];
    if (!recs.some((x) => x.id === TW.rid)) {
      const withTrial = TW.trials.length ? TW.trials[TW.trials.length - 1].record_id : null;
      const first = recs.find((x) => x.id === withTrial) || recs.find((x) => tvEditable(x) && x.kind === 'record') || null;
      TW.rid = first ? first.id : null;
    }
    return true;
  }
  // 프롬프트 초안 저장: 차례대로(늦게 끝난 옛 저장이 새 글을 덮지 않게), 마지막 고친 글이 저장돼야 깨끗함
  function twSaveDraft() {
    TW.draftChain = (TW.draftChain || Promise.resolve()).then(async () => {
      if (!TW.work || !TW.draftDirty) return;
      const ver = TW.draftVer || 0, draft = TW.work.draft, wid = TW.work.id, year = TW.year;
      const r = await rawCall('tag_draft_save', wid, draft, year);
      if (r && r.ok) { if ((TW.draftVer || 0) === ver) TW.draftDirty = false; }
      else toast(`프롬프트 초안을 저장하지 못했습니다: ${(r && r.error) || '알 수 없는 오류'}. 글은 화면에 남아 있습니다.`, 7000);
    });
    return TW.draftChain;
  }
  function twDraftChanged() {
    TW.draftDirty = true; TW.draftVer = (TW.draftVer || 0) + 1;
    if (TW.draftTimer) clearTimeout(TW.draftTimer);
    TW.draftTimer = setTimeout(() => { TW.draftTimer = null; twTrack(twSaveDraft()); }, 700);
  }
  const twShort = (t, n) => { const s = String(t || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n)}…` : s; };
  function twChainText(chain) {
    if (!chain || !chain.steps) return '';
    const parts = [chain.src === 'current' ? '지금 기록 내용' : '처음 원문'];
    chain.steps.forEach((s, i) => parts.push(i === 0 ? `${s.prompt ? `지침 '${twShort(s.prompt, 24)}'` : '빈 지침'}${s.request ? ` + 요청 '${twShort(s.request, 20)}'` : ''}`
      : `요청 '${twShort(s.request || '(전체 프롬프트 고침)', 24)}'`));
    return parts.join(' → ');
  }
  function twChainInfo(chain, title) {
    const lines = [`보낸 글: ${chain.src === 'current' ? '지금 기록 내용' : '처음 원문'}`];
    chain.steps.forEach((s, i) => {
      lines.push(`\n[${i + 1}단계]`);
      if (s.prompt) lines.push(`지침:\n${s.prompt}`);
      if (s.example) lines.push(`예시:\n${s.example}`);
      if (s.request) lines.push(`${i === 0 ? '추가 요청' : '이어서 고칠 요청'}: ${s.request}`);
      if (i > 0 && !s.prompt) lines.push('(지침은 앞 단계에서 마지막으로 쓴 것 그대로)');
      if (s.only_here) lines.push('📌 원문에서 고른 부분을 넣은 요청(스킬화할 때 AI가 일반화하거나 제외)');
    });
    alertBox(`${title || '이 후보를 만든 단계'}\n\n${lines.join('\n')}`);
  }
  // 나머지 변환에서 실제로 거치는 단계(그 기록에만 맞는 단계는 뺌) — 서버 replay_chain과 같게
  const twReplaySteps = (chain) => chain.steps.slice(); // v0.20: 대화는 빼지 않음
  // 이어 고치기 칸 도구: 원문에서 고른 부분을 넣는 요청을 쉽게 쓰기. 대화는 처음부터 모두 쌓아 보내고(v0.20), 학생 특이 요구는 스킬화가 분석한다
  function contSrcTools(rq, srcEls) {
    const pickBtn = el('button', { type: 'button', class: 'small', text: '➕ 원문에서 고른 부분 넣기', title: '원문 칸에서 넣을 문장을 마우스로 끌어 고른 뒤 누르세요',
      onclick: () => {
        const sel = window.getSelection();
        const t = sel ? String(sel).replace(/\s+/g, ' ').trim() : '';
        const inSrc = sel && sel.rangeCount && srcEls().some((x) => x.contains(sel.anchorNode));
        if (!t || !inSrc) { toast('먼저 원문 칸에서 넣을 부분을 마우스로 끌어 고르세요.'); return; }
        const q = t.length > 300 ? `${t.slice(0, 300)}…` : t;
        rq.value = `${rq.value.trim() ? `${rq.value.trim()} / ` : ''}원문의 "${q}" 내용을 알맞은 자리에 넣어 줘`;
        rq.focus();
      } });
    pickBtn.addEventListener('mousedown', (e) => e.preventDefault()); // 누를 때 고른 글이 풀리지 않게
    const box = el('div', { class: 'tw-src-tools' }, [el('div', { class: 'tw-row' }, [
      el('span', { class: 'muted small-note', title: '처음 원문부터 지금까지 주고받은 대화를 모두 AI에 보냅니다(앞 요청도 계속 지킴)', text: '💬 대화 전체(원문·앞 요청 포함)를 이어서 보냅니다 — 길어질수록 토큰(비용)이 크게 늘어남' }), pickBtn])]);
    return { el: box, flags: () => ({}) };
  }
  function twRec(id) { return TV.data ? TV.data.records.find((x) => x.id === id) : null; }
  function twRecLabel(x) { return `${x.name || x.student_no}${x.seq ? ` / ${x.seq}회` : x.kind === 'existing' ? ' / 기존 완성문' : ''}${x.title ? ` / ${x.title}` : ''}`; }

  function twRender() {
    const main = $('tvMain');
    main.innerHTML = '';
    const tagName = (TV.data.tags.find((t) => t.id === TV.tag) || {}).name || '';
    const tabs = el('div', { class: 'tw-tabs', role: 'tablist' }, TW_STEPS.map(([k, label]) => el('button', { type: 'button', role: 'tab', class: 'tw-tab' + (TW.step === k ? ' on' : ''), 'aria-selected': TW.step === k ? 'true' : 'false', stepText: label,
      onclick: async () => { if (!(await twFlushOrWarn())) return; TW.step = k; if (k === 'review') TW.review = null; if (k === 'bulk') TW.plan = null; twRender(); } })));
    main.appendChild(el('div', { class: 'tw-head' }, [el('b', { text: `🤖 '${tagName}' AI 변환` }), tabs, el('span', { class: 'spacer' }),
      el('button', { type: 'button', class: 'small', text: '← 기록 목록으로', onclick: () => twClose() })]));
    const body = el('div', { class: 'tw-body' });
    main.appendChild(body);
    if (TW.step === 'trial') twTrial(body);
    else if (TW.step === 'bulk') twBulk(body);
    else twReview(body);
  }

  // ① 프롬프트 적용 시험
  function twTrial(body) {
    const recs = TV.data.records;
    const w = TW.work;
    if (!recs.length) { body.appendChild(el('p', { class: 'muted', text: '지금 조건에 맞는 기록이 없습니다. 필터를 바꿔 보세요.' })); return; }
    body.appendChild(el('p', { class: 'hint', text: '기록 한 건으로 프롬프트를 고쳐 가며 변환해 보세요. 후보는 3칸까지 쌓이고(잠근 것은 남음), 마음에 드는 후보를 [✔ 설정 확정]하면 그 후보를 만든 단계로 ② 나머지 기록을 변환합니다. 이 기록의 확정은 기록 목록의 결과 묶음에서 따로 합니다.' }));
    if (w.confirmed) body.appendChild(el('div', { class: 'tw-confirmed' }, [el('b', { text: '확정한 설정: ' }), `${twConfLabel(w)} `]));
    // 시험할 기록
    const sel = el('select', { 'aria-label': '시험할 기록', onchange: (e) => { TW.rid = +e.target.value; TW.cont = null; twRender(); } });
    const groups = [['학생관찰기록', recs.filter((x) => x.kind === 'record')], ['기존 완성문', recs.filter((x) => x.kind !== 'record')]];
    groups.forEach(([label, list]) => { if (list.length) sel.appendChild(el('optgroup', { label }, list.map((x) => el('option', { value: x.id, selected: x.id === TW.rid, disabled: !tvEditable(x), text: `${twRecLabel(x)} — ${twShort(x.content, 30)}${tvEditable(x) ? '' : ' (읽기 전용)'}` })))); });
    const rec = twRec(TW.rid);
    body.appendChild(el('div', { class: 'tw-row' }, [el('label', { class: 'inline' }, ['시험할 기록', sel]), rec ? el('span', { class: 'muted', text: `${tvSrcLabel(rec)} / ${rec.bytes} Byte` }) : null]));
    if (!rec) return;
    const trials = TW.trials.filter((t) => t.record_id === rec.id);
    const hasOrig = !!(rec.original && rec.original !== rec.content);
    const grid = el('div', { class: 'tw-grid' });
    // 왼쪽: 원문·프롬프트
    const left = el('div', { class: 'tw-left' });
    const srcCard = el('div', { class: 'tw-box tw-box-src' }, [el('div', { class: 'tw-box-title', text: '📄 원문' })]);
    srcCard.append(el('div', { class: 'col-label', text: hasOrig ? '처음 원문' : '원문(지금 기록 내용)' }), el('div', { class: 'cmp-text tw-src', text: hasOrig ? rec.original : rec.content }));
    if (hasOrig) srcCard.append(el('div', { class: 'col-label', text: '지금 기록 내용(앞서 반영한 글)' }), el('div', { class: 'cmp-text tw-src', text: rec.content }));
    left.appendChild(srcCard);
    const prCard = el('div', { class: 'tw-box tw-box-pr' });
    const libOf = () => (TW.lib || []).find((p) => p.id === (w.draft && w.draft.lib_id));
    const libName = () => { const p = libOf(); if (!p) return ''; const same = (w.draft.prompt || '').trim() === (p.prompt || '').trim() && (w.draft.example || '').trim() === (p.example || '').trim(); return same ? p.name : `${p.name} (고침)`; };
    const libSel = el('select', { 'aria-label': '프롬프트 불러오기', class: 'tw-libsel' });
    const fillLib = () => {
      libSel.innerHTML = '';
      const cur = libOf();
      libSel.appendChild(el('option', { value: '', text: cur ? libName() : '프롬프트 목록에서 불러오기…', selected: true }));
      promptOpts(TW.lib, { tagName: (TV.data.tags.find((x) => x.id === TV.tag) || {}).name, label: (p) => `${p.name}${p.tags && p.tags.length ? ` / ${p.tags.join('·')}에서 사용` : ''}` }).forEach((o) => libSel.appendChild(o));
    };
    fillLib();
    const pr = el('textarea', { class: 'tw-prompt', rows: 12, 'aria-label': '프롬프트(지침)' }); pr.value = (w.draft && w.draft.prompt) || '';
    const ex = el('textarea', { rows: 3, 'aria-label': '예시', placeholder: '예시(선택): 문체·형식만 따라 합니다' }); ex.value = (w.draft && w.draft.example) || '';
    libSel.addEventListener('change', async () => {
      const p = (TW.lib || []).find((x) => x.id === libSel.value);
      if (!p) return;
      if ((pr.value.trim() && pr.value.trim() !== p.prompt.trim()) && !(await confirmBox(`지금 고치던 프롬프트를 '${p.name}'으로 바꿉니다. 이미 만든 후보에는 영향이 없습니다.`, '불러오기'))) { libSel.value = ''; return; }
      pr.value = p.prompt; ex.value = p.example || '';
      w.draft = { prompt: p.prompt, example: p.example || '', lib_id: p.id, lib_name: p.name };
      twDraftChanged(); fillLib(); fromLine.textContent = fromText();
    });
    const fromText = () => (w.draft && w.draft.lib_name ? `'${w.draft.lib_name}'에서 시작${libName().endsWith('(고침)') ? ' / 고친 내용 있음' : ''}` : '직접 쓴 프롬프트');
    const fromLine = el('div', { class: 'tw-from muted', text: fromText() });
    const onEdit = () => { w.draft = { ...(w.draft || {}), prompt: pr.value, example: ex.value }; twDraftChanged(); fromLine.textContent = fromText(); if (libSel.options[0]) libSel.options[0].textContent = libOf() ? libName() : '프롬프트 목록에서 불러오기…'; };
    pr.addEventListener('input', onEdit); ex.addEventListener('input', onEdit);
    const tagNm = (TV.data.tags.find((x) => x.id === TV.tag) || {}).name || '';
    prCard.append(el('div', { class: 'tw-row' }, [el('div', { class: 'tw-box-title', text: '✍️ 프롬프트(지침)' }), el('span', { class: 'spacer' }),
      menuBox('⋯', [
        el('button', { type: 'button', class: 'wiz-btn', title: '대화하며 다듬거나 양식을 채워 프롬프트를 만듭니다', text: '프롬프트 마법사', onclick: async () => { if (await twFlushOrWarn()) openWizardMenu({ tag: TV.tag, tagName: tagNm, rid: rec.id }); } }),
        w.confirmed ? el('button', { type: 'button', class: 'small', text: '확정한 설정 자세히', onclick: () => twChainInfo(w.confirmed.chain, '확정한 설정') }) : null,
        el('button', { type: 'button', class: 'small', text: '이 학생 항목별 기록 ↗', onclick: () => openRecords(rec.group_id, rec.item, rec.student_no) })], '마법사·설정 자세히·항목별 기록')]),
      el('label', { class: 'tw-libline' }, [el('span', { class: 'muted', text: '불러온 프롬프트' }), libSel]), fromLine, pr,
      el('details', { open: !!ex.value }, [el('summary', { text: '예시(선택)' }), ex]));
    const model = el('select', { 'aria-label': '모델' }); fillModelSelect(model);
    const srcBox = el('div', { class: 'tw-src-pick' }, [el('span', { class: 'muted', text: '보낼 글:' }),
      ...[['original', '처음 원문'], ['current', '지금 기록 내용']].map(([v, label]) => el('label', { class: 'inline', style: 'margin:0' }, [el('input', { type: 'radio', name: 'twSrc', checked: TW.src === v, onchange: () => { TW.src = v; } }), label]))]);
    const req = el('input', { type: 'text', placeholder: '이번 추가 요청(선택): 예) 탐구 과정을 더 살려서', value: TW.req, oninput: (e) => { TW.req = e.target.value; } });
    const full = trials.length >= 3 && trials.every((t) => t.locked);
    const go = el('button', { type: 'button', class: 'primary ai-btn', disabled: !tvEditable(rec) || full, title: full ? '후보 3칸이 모두 잠겨 있습니다' : '', text: '이 프롬프트로 변환' });
    go.addEventListener('click', () => twRunTrial(rec, { src: TW.src, steps: [{ prompt: pr.value, example: ex.value, request: TW.req.trim() }] }, null, model, go));
    prCard.append(srcBox, req, el('div', { class: 'tw-row' }, [el('label', { class: 'inline', style: 'margin:0' }, ['모델', model]), el('span', { class: 'spacer' }), go]));
    if (!tvEditable(rec)) prCard.appendChild(el('p', { class: 'warn-text', text: '마감·비활성·보관 학년도 기록은 변환할 수 없습니다.' }));
    left.appendChild(prCard);
    // 오른쪽: 후보 3칸
    const right = el('div', { class: 'tw-cands' });
    if (!trials.length) right.appendChild(el('div', { class: 'tw-empty', text: '아직 후보가 없습니다. 왼쪽에서 [✧ 이 프롬프트로 변환]을 누르세요.' }));
    trials.forEach((t) => right.appendChild(twCandCard(t, rec, model)));
    grid.append(left, right);
    body.appendChild(grid);
  }
  function twCandCard(t, rec, model) {
    const conf = TW.work.confirmed && TW.work.confirmed.cand_id === t.id;
    const steps = t.chain.steps.length;
    const card = el('div', { class: 'tw-cand' + (conf ? ' conf' : '') + (t.locked ? ' locked' : '') });
    card.appendChild(el('div', { class: 'tw-cand-head' }, [
      el('b', { text: `프롬프트 ${t.ver_no || '?'}번` }), steps > 1 ? el('span', { class: 'badge', text: `이어 고침 ${steps - 1}번` }) : null,
      t.chain.src === 'current' ? el('span', { class: 'badge', text: '지금 내용에서' }) : null,
      conf ? el('span', { class: 'badge ok', text: '✔ 확정' }) : null,
      t.locked ? el('span', { class: 'badge', text: '🔒 잠김' }) : null]));
    card.appendChild(el('div', { class: 'tw-cand-text', text: t.text }));
    card.appendChild(el('div', { class: 'muted tw-cand-meta', text: `${bytesOf(t.text)} Byte / ${t.model || ''} / ${fmtCredit(t.cost)} 크레딧 / ${t.created_at.slice(5, 16)}` }));
    const foot = el('div', { class: 'tw-cand-foot' });
    if (TW.cont === t.id) {
      const rq = el('input', { type: 'text', placeholder: '이어서 고칠 요청: 예) 조금 더 짧게, 마지막 문장은 빼고', 'aria-label': '이어서 고칠 요청' });
      const eff = [...t.chain.steps].reverse().find((x) => x.prompt) || t.chain.steps[0];
      const fp = el('textarea', { rows: 8, 'aria-label': '이 단계의 전체 프롬프트' }); fp.value = eff.prompt;
      const det = el('details', {}, [el('summary', { text: '전체 프롬프트 고치기(선택)' }), el('p', { class: 'hint', text: '그대로 두면 지금까지의 지침을 그대로 지키며 요청만 반영합니다. 고치면 이 단계부터 고친 지침을 씁니다.' }), fp]);
      const run = el('button', { type: 'button', class: 'primary ai-btn small', text: '이어서 고치기' });
      const tools = contSrcTools(rq, () => [...document.querySelectorAll('#tvMain .tw-src')]);
      run.addEventListener('click', () => {
        const changed = fp.value.trim() && fp.value.trim() !== eff.prompt.trim();
        if (!rq.value.trim() && !changed) { toast('고칠 요청을 적어 주세요.'); rq.focus(); return; }
        twRunTrial(rec, { src: t.chain.src, steps: [...t.chain.steps, { prompt: changed ? fp.value : '', example: '', request: rq.value.trim(), ...tools.flags() }] }, t.id, model, run);
      });
      rq.addEventListener('keydown', (e) => { if (e.key === 'Enter') run.click(); });
      foot.append(rq, tools.el, det, el('div', { class: 'tw-row' }, [el('button', { type: 'button', class: 'small', text: '취소', onclick: () => { TW.cont = null; twRender(); } }), el('span', { class: 'spacer' }), run]));
      setTimeout(() => rq.focus(), 30);
    } else {
      foot.append(
        el('button', { type: 'button', class: 'small', disabled: !tvEditable(rec), text: '이 후보를 더 고치기', onclick: () => { TW.cont = t.id; twRender(); } }),
        el('span', { class: 'spacer' }),
        menuBox('⋯', [
          el('button', { type: 'button', class: 'small', text: '단계 보기', title: '이 후보를 만든 프롬프트·요청 보기', onclick: () => twChainInfo(t.chain) }),
          el('button', { type: 'button', class: 'small', title: '잠그면 새 후보가 생겨도 지워지지 않습니다', text: t.locked ? '🔒 잠금 풀기' : '🔓 잠그기', onclick: async () => { if (await mutate('tag_cand_lock', t.id, !t.locked, TW.year)) { t.locked = !t.locked; twRender(); } } }),
          el('button', { type: 'button', class: 'small danger-text', text: '지우기', onclick: async () => { if (await mutate('tag_cand_delete', t.id, TW.year)) { TW.trials = TW.trials.filter((x) => x.id !== t.id); twRender(); } } })], '단계 보기·잠금·지우기'),
        el('button', { type: 'button', class: 'small primary btn-confirm', disabled: !tvEditable(rec), title: '이 후보를 만든 프롬프트를 이 태그 설정으로 정합니다(기록은 바꾸지 않음)', text: '✔ 설정 확정', onclick: () => twConfirm(t, rec) }));
    }
    card.appendChild(foot);
    return card;
  }
  async function twRunTrial(rec, chain, parentId, model, btn) {
    if (!(chain.steps[0].prompt || '').trim()) { toast('프롬프트(지침)를 입력해 주세요.'); return; }
    if (!(await aiAsk(parentId ? '이어서 고치기' : '시험 변환', [['기록', twRecLabel(rec)], ['모델', model], ['AI 호출', '1번'],
      ...(parentId ? [['보내는 글', `처음부터 대화 ${chain.steps.length}단계 전체(길어질수록 토큰이 크게 늘어남)`]] : [])], 'tw'))) return;
    if (!(await twFlushOrWarn())) return;
    const out = await busyRun(btn, `tw${rec.id}`, () => aiRun({ title: parentId ? '이어서 고치기' : '시험 변환', skipConfirm: true,
      jobs: [{ label: twRecLabel(rec), run: () => api.tag_trial_run(TW.work.id, rec.id, chain, parentId, model.value, TW.year) }] }));
    if (!out || !out.done) return;
    TW.cont = null;
    if (out.results[0].dropped) toast('새 후보를 만들고 잠기지 않은 가장 오래된 후보를 지웠습니다.');
    await twLoad();
    twRender();
  }
  const twConfLabel = (w) => {
    const sk = w.confirmed.skill, ed = w.confirmed.edit;
    const head = ed ? (ed.by === '목록' ? `📚 '${ed.lib_name}' 프롬프트` : ed.by === '가져오기' ? '🎁 설정 꾸러미에서 가져온 설정' : '✏️ 고친 설정')
      : sk ? `🧪 스킬화 프롬프트${sk.scores && sk.scores.length ? `(검증 ${sk.scores.join('·')}점)` : ''}` : `프롬프트 ${w.confirmed.ver_no || ''}번`;
    return `${head} / ${twChainText(w.confirmed.chain)}`;
  };
  async function twAfterConfirm(r, tagId) {
    const sk = r.applied && r.applied.skipped && r.applied.skipped[0];
    if (sk) await alertBox(`설정은 확정했지만 기록은 바꾸지 않았습니다: ${sk.why}`);
    if (TW.open && (!tagId || TV.tag === tagId)) {
      await renderTagView(true);
      await twLoad();
      TW.step = 'bulk'; TW.plan = null;
      twRender();
    }
    if (!sk) toast('설정을 확정했습니다. 이 설정으로 나머지 기록을 변환할 수 있습니다(시험한 기록도 ②에서 함께 변환됩니다).');
  }
  async function twConfirm(t, rec, plain) {
    if (!plain && twReplaySteps(t.chain).length > 1) { // 이어 고친 단계가 있으면 스킬화(한 프롬프트로 종합 + 검증)
      if (!(await twFlushOrWarn())) return;
      openSkillSheet({ cid: t.id, year: TW.year, tagId: TV.tag, tagName: (TV.data.tags.find((x) => x.id === TV.tag) || {}).name || '',
        label: twRecLabel(rec), target: t.edited !== null && t.edited !== undefined ? t.edited : t.text, chainText: twChainText(t.chain),
        after: (r) => twAfterConfirm(r, TV.tag) });
      return;
    }
    const steps = twReplaySteps(t.chain).length, only = t.chain.steps.length - steps;
    const html = `<b>이 후보의 설정을 확정합니다.</b><br>· '${escHtml(twRecLabel(rec))}' 기록은 바꾸지 않습니다. 이 결과는 그 기록의 결과 묶음에 남으니, 기록 확정은 기록 목록에서 따로 하세요.<br>`
      + `· 이 후보를 만든 단계(${t.chain.steps.length}단계: ${escHtml(twChainText(t.chain))})로 ② 나머지 기록을 변환합니다.${steps > 1 ? ' 나머지 기록도 같은 단계를 차례로 거치므로 AI를 기록마다 ' + steps + '번 부릅니다.' : ''}<br>`
      + (only ? `· 📌 이 기록에만 적용한 단계 ${only}개(원문에서 고른 부분 넣기)는 나머지 변환에서 뺍니다.<br>` : '')
      + `· 최종안은 바뀌지 않습니다(학생별로 종합할 때 씁니다).<br><br>`
      + `<label class="inline" style="margin:0"><input type="checkbox" id="twSaveLib"> 프롬프트 목록에도 저장</label> <input type="text" id="twLibName" placeholder="이름" style="width:220px" value="${escHtml(`${(TV.data.tags.find((x) => x.id === TV.tag) || {}).name || '태그'} 변환`)}">`
      + (steps > 1 ? '<br><span class="muted">목록에는 1단계 지침과 예시만 저장됩니다(이어 고친 요청은 이 태그 작업에만 남음).</span>' : '');
    const p = modal(html, true, true, '설정 확정');
    let save = false, name = '';
    const cbx = $('twSaveLib'), nm = $('twLibName');
    name = nm ? nm.value.trim() : '';
    if (cbx) cbx.addEventListener('change', () => { save = cbx.checked; });
    if (nm) nm.addEventListener('input', () => { name = nm.value.trim(); });
    const ok = await p;
    if (!ok) return;
    if (!(await twFlushOrWarn())) return;
    const r = await call('tag_confirm', t.id, false, TW.year);
    if (!r) return;
    if (save) {
      const s = await rawCall('prompt_save', { name: name || '태그 변환', prompt: t.chain.steps[0].prompt, example: t.chain.steps[0].example || '' });
      if (s && s.ok) { TW.lib = null; toast(`프롬프트 목록에 '${name}'으로 저장했습니다.`); } else toast((s && s.error) || '프롬프트 목록에 저장하지 못했습니다.', 5000);
    }
    await twAfterConfirm(r);
  }
  // ---------- 스킬화: 이어 고친 단계를 한 프롬프트로 종합 → 같은 원문으로 2번 다시 돌려 확정할 결과와 비교(둘 다 90점 이상이면 통과) ----------
  const SKILL_PASS = 90, SKILL_TRIES = 3;
  function openSkillSheet(o) {
    const SK = { tries: [], sel: -1, running: false };
    openSheet((box) => {
      box.style.width = 'min(1200px, 96vw)';
      const model = el('select', { 'aria-label': '모델' }); fillModelSelect(model);
      const body = el('div', { class: 'sheet-body sk-body' });
      const nameIn = el('input', { type: 'text', maxlength: 60, value: `${o.tagName || (o.free ? '대화' : '태그')} 스킬` });
      const saveCb = el('input', { type: 'checkbox', checked: true });
      const startBtn = el('button', { type: 'button', class: 'primary ai-btn' });
      const okBtn = el('button', { type: 'button', class: 'primary' });
      const saveOnly = el('button', { type: 'button', text: '목록에 저장만', title: '확정하지 않고 프롬프트 목록에만 저장합니다' });
      const plainBtn = o.plain ? el('button', { type: 'button', text: o.plainLabel, title: o.plainTitle || '' }) : null;
      // 마지막 결과를 예시(문체·형식 참고)로 함께 — 기본 꺼짐(이 학생 표현이 섞일 위험)
      const exCb = el('input', { type: 'checkbox', onchange: () => draw() });
      const exOf = (a) => (exCb.checked ? (o.target || '') : a.example);
      const cur = () => SK.tries[SK.sel];
      let editTa = null; // 지금 화면의 프롬프트 칸(고친 글 저장·확정 판단에 씀)
      const edited = (a) => !!(editTa && a && editTa.value.trim() !== a.prompt.trim());
      // 확정 가능: 실행 중 아님 + 검증함 + 검증한 예시 설정 그대로 + 프롬프트를 고치지 않음(고쳤으면 다시 검증)
      const canConfirm = (a) => !SK.running && !!a && a.checks.length > 0 && !!a.exFinal === exCb.checked && !edited(a);
      const prevOf = (a) => {
        const w = a.checks.slice().sort((x, y) => x.score - y.score)[0];
        return w ? { prompt: a.prompt, out: w.text, diff: w.diff || `유사도 ${w.score}점(내용 ${w.content}·문체 ${w.style}·길이 ${w.length})` } : null;
      };
      const pickBest = () => {
        let b = -1;
        SK.tries.forEach((a, i) => { if (b < 0 || (a.pass && !SK.tries[b].pass) || (a.pass === SK.tries[b].pass && (a.min || 0) > (SK.tries[b].min || 0))) b = i; });
        SK.sel = b;
      };
      const verify = async (a) => {
        const ex = exOf(a);
        a.exUsed = ex; a.exFinal = exCb.checked;
        const out = await aiRun({ title: `스킬화 ${a.no}번째 — 같은 원문으로 2번 변환해 비교`, skipConfirm: true, concurrency: 2,
          jobs: [1, 2].map((k) => ({ label: `검증 ${k}`, run: () => (o.free ? api.skill_check_free(o.free.chain, o.free.src, o.target, a.prompt, ex, model.value, a.excluded || [])
            : api.tag_skill_check(o.cid, a.prompt, ex, model.value, o.year, a.excluded || [])) })) });
        if (!out) return false;
        a.checks = out.results.map((r) => ({ text: r.text, score: r.score, content: r.content, style: r.style, length: r.length, lenOn: r.length_scored !== false, diff: r.diff }));
        a.min = a.checks.length ? Math.min(...a.checks.map((c) => c.score)) : 0;
        a.pass = a.checks.length === 2 && a.min >= SKILL_PASS;
        return out.done === 2;
      };
      const run = async () => {
        if (SK.running) return;
        if (!(await aiAsk('스킬화', [['기록', o.label], ['모델', model], ['AI 호출', `최대 ${SKILL_TRIES * 6}번(시도마다 5번, 요청 분석이 빠지면 6번 / 통과하면 멈춤)`]]))) return;
        SK.running = true; draw();
        try {
          let prev = SK.tries.length ? prevOf(SK.tries[SK.tries.length - 1]) : null;
          for (let i = 0; i < SKILL_TRIES; i += 1) {
            const c = await aiRun({ title: `스킬화 ${SK.tries.length + 1}번째 — 프롬프트 만들기`, skipConfirm: true,
              jobs: [{ label: o.label, run: () => (o.free ? api.skill_compose_free(o.free.chain, o.free.src, o.target, prev, model.value, o.free.turns || null)
                : api.tag_skill_compose(o.cid, prev, model.value, o.year)) }] });
            if (!c || !c.done) break;
            const a = { no: SK.tries.length + 1, prompt: c.results[0].prompt, example: c.results[0].example || '', checks: [], pass: false, copied: !!c.results[0].copied,
              analysis: c.results[0].analysis || [], excluded: c.results[0].excluded || [] };
            SK.tries.push(a); SK.sel = SK.tries.length - 1; draw();
            const full = await verify(a);
            if (!full || a.pass) break;
            prev = prevOf(a);
          }
        } finally { SK.running = false; pickBest(); draw(); }
      };
      const reverify = async (text) => {
        if (!(await aiAsk('고친 프롬프트 검증', [['기록', o.label], ['모델', model], ['AI 호출', '4번(변환 2 + 채점 2)']]))) return;
        const base = cur();
        const a = { no: SK.tries.length + 1, prompt: text, example: base ? base.example : '', checks: [], pass: false, edited: true, exRe: base && base.prompt === text,
          analysis: base ? base.analysis : [], excluded: base ? base.excluded : [] };
        SK.running = true; SK.tries.push(a); SK.sel = SK.tries.length - 1; draw();
        try { await verify(a); } finally { SK.running = false; draw(); }
      };
      const draw = () => {
        body.innerHTML = '';
        body.appendChild(el('p', { class: 'hint', text: `이어 고친 단계(${o.chainText || ''})를 AI가 한 프롬프트로 종합하고, 그 프롬프트로 같은 원문을 2번 변환해 아래 '확정할 결과'와 비교합니다. 두 번 모두 ${SKILL_PASS}점 이상이면 통과입니다(내용 50·문체 30·길이 20). 못 넘으면 차이를 알려 고치기를 ${SKILL_TRIES}번까지 합니다. 한 번 시도에 AI를 5번 부릅니다(프롬프트 1 + 변환 2 + 채점 2, 요청 분석이 빠지면 1번 더). ${o.free ? (o.saved ? '목록에 저장하면 [다른 학생에게도 적용] 창이 열립니다.' : '저장한 프롬프트는 [AI 변환] 확인 창에서 골라 다른 학생에게 적용하세요.') : '확정하면 ② 나머지 변환은 기록마다 이 프롬프트로 한 번만 변환합니다.'}` }));
        const a = cur();
        if (SK.tries.length) {
          body.appendChild(el('div', { class: 'sk-tries' }, SK.tries.map((t, i) => el('button', { type: 'button', class: 'small' + (i === SK.sel ? ' primary' : ''),
            text: `${t.exRe ? '예시 바꿔 검증' : t.edited ? '고친 프롬프트' : `시도 ${t.no}`}${t.exFinal ? '(예시)' : ''} / ${t.checks.length ? `${t.checks.map((c) => c.score).join('·')}점 ${t.pass ? '✔' : '✖'}` : '검증 안 됨'}`, onclick: () => { SK.sel = i; draw(); } }))));
        }
        const cols = el('div', { class: 'sk-cols' });
        cols.appendChild(el('div', { class: 'sk-col' }, [el('div', { class: 'col-label', text: `확정할 결과(목표) / ${(o.target || '').length}자` }), el('div', { class: 'cmp-text sk-text', text: o.target || '' })]));
        if (a) a.checks.forEach((c, k) => cols.appendChild(el('div', { class: 'sk-col' }, [
          el('div', { class: 'col-label' }, [el('b', { class: c.score >= SKILL_PASS ? 'sk-ok' : 'sk-no', text: `검증 ${k + 1} / ${c.score}점` }), c.lenOn ? ` (내용 ${c.content}·문체 ${c.style}·길이 ${c.length}) / ${c.text.length}자` : ` (내용 ${c.content}·문체 ${c.style} / 제외 요청이 있어 길이는 채점 안 함) / ${c.text.length}자`]),
          c.diff ? el('div', { class: 'muted small-note', text: `차이: ${c.diff}` }) : null,
          el('div', { class: 'cmp-text sk-text', text: c.text })])));
        body.appendChild(cols);
        if (a && a.analysis && a.analysis.length) { // 요청 분석(보기만): 반영 / 일반화 / 제외
          const tbl = el('table', { class: 'sk-anal' }, [el('tr', {}, [el('th', { text: '대화 속 요청' }), el('th', { text: '분류' }), el('th', { text: '프롬프트에 넣은 규칙 / 제외한 이유' })])]);
          a.analysis.forEach((x) => tbl.appendChild(el('tr', { class: `k-${x.kind}` }, [el('td', { text: x.req }), el('td', { class: 'sk-kind', text: x.kind }), el('td', { text: x.rule })])));
          const nNo = a.analysis.filter((x) => x.kind === '미분석').length;
          body.appendChild(el('details', { class: 'sk-anal-box', open: true }, [el('summary', { text: `🔎 요청 분석 — 반영 ${a.analysis.filter((x) => x.kind === '반영').length} / 일반화 ${a.analysis.filter((x) => x.kind === '일반화').length} / 제외 ${a.excluded.length}${nNo ? ` / ⚠ 미분석 ${nNo}` : ''}` }), tbl,
            nNo ? el('div', { class: 'warn', text: `⚠ AI가 분석하지 못한 요청이 ${nNo}개 있습니다. 프롬프트에 반영됐는지 직접 확인하거나 [▶ 더 시도]하세요.` }) : null,
            a.excluded.length ? el('div', { class: 'muted small-note', text: '제외한 요청 때문에 생긴 차이는 검증 점수에서 깎지 않습니다(길이는 채점하지 않고 내용·문체로만).' }) : null]));
        }
        if (a) {
          const ta = el('textarea', { class: 'sk-prompt', rows: 10, 'aria-label': '스킬화한 프롬프트' }); ta.value = a.prompt;
          const again = el('button', { type: 'button', class: 'small ai-btn', text: '고친 프롬프트로 다시 검증', disabled: true, onclick: () => reverify(ta.value.trim()) });
          editTa = ta;
          ta.addEventListener('input', () => { again.disabled = SK.running || !ta.value.trim() || ta.value.trim() === a.prompt.trim(); okBtn.disabled = !canConfirm(a); saveOnly.disabled = SK.running || !ta.value.trim(); });
          body.appendChild(el('div', { class: 'tw-row' }, [el('b', { text: '스킬화한 프롬프트' }), el('span', { class: 'muted', text: a.pass ? ` ✔ 통과(${a.min}점 이상)` : a.checks.length ? ` ✖ 90점 미만(가장 낮은 점수 ${a.min}점)` : ' 검증 전' }), el('span', { class: 'spacer' }), again]));
          if (a.checks.length && !!a.exFinal !== exCb.checked) body.appendChild(el('div', { class: 'warn' }, [`⚠ 예시 설정을 바꿨습니다(검증은 ${a.exFinal ? '최종 결과 예시 있음' : '예시 없음'}으로 했음). `,
            el('button', { type: 'button', class: 'small ai-btn', text: '이 예시 설정으로 다시 검증', disabled: SK.running, onclick: () => reverify(a.prompt) })]));
          if (a.copied && ta.value === a.prompt) body.appendChild(el('div', { class: 'warn', text: '⚠ 이 프롬프트에 이 학생의 원문·결과 문장이 그대로 들어 있습니다. 다른 학생 결과에 이 학생의 표현이 섞일 수 있으니, 그 부분(주로 예시)을 일반적인 문장으로 고친 뒤 [고친 프롬프트로 다시 검증]하세요.' }));
          body.appendChild(ta);
        } else { editTa = null; if (!SK.running) body.appendChild(el('div', { class: 'empty-state' }, [el('p', { text: '[▶ 스킬화 시작]을 누르세요.' })])); }
        startBtn.textContent = SK.tries.length ? `▶ ${SKILL_TRIES}번 더 시도` : '▶ 스킬화 시작';
        startBtn.disabled = SK.running || (a && a.pass);
        okBtn.textContent = a && !a.pass ? '그래도 이 프롬프트로 확정' : '이 프롬프트로 확정';
        okBtn.disabled = !canConfirm(a);
        okBtn.hidden = !!o.free; // 붙여넣은 글은 태그 설정이 없어 목록 저장만
        if (o.free) { saveOnly.classList.add('primary'); saveOnly.textContent = '프롬프트 목록에 저장'; saveCb.parentNode.hidden = true; }
        saveOnly.disabled = SK.running || !a;
        if (plainBtn) plainBtn.disabled = SK.running;
      };
      startBtn.addEventListener('click', run);
      okBtn.addEventListener('click', async () => {
        const a = cur();
        if (!canConfirm(a)) { toast(edited(a) ? '프롬프트를 고쳤습니다. [고친 프롬프트로 다시 검증]한 뒤 확정하세요.' : '예시 설정을 바꿨습니다. 다시 검증한 뒤 확정하세요.'); return; }
        if (!a.pass && !(await confirmBox(`이 프롬프트의 검증 점수는 ${a.min}점으로 ${SKILL_PASS}점에 못 미칩니다. 나머지 기록의 결과가 이 기록과 다르게 나올 수 있습니다. 그래도 확정할까요?`, '그래도 확정'))) return;
        const name = saveCb.checked ? nameIn.value.trim() : '';
        if (saveCb.checked && !name) { toast('저장할 이름을 적어 주세요.'); nameIn.focus(); return; }
        const r = await call('tag_confirm_skill', o.cid, a.prompt, a.exUsed !== undefined ? a.exUsed : a.example, { scores: a.checks.map((c) => c.score), tries: SK.tries.length }, name, o.year);
        if (!r) return;
        closeSheet(); TW.lib = null;
        if (name) toast(`프롬프트 목록에 '${name}'으로 저장했습니다.`);
        await o.after(r);
      });
      saveOnly.addEventListener('click', async () => {
        const a = cur();
        const name = nameIn.value.trim();
        if (!a) return;
        if (!name) { toast('저장할 이름을 적어 주세요.'); nameIn.focus(); return; }
        // 저장은 지금 화면의 프롬프트 칸 글로(고친 글이면 검증 전임을 알리고 묻는다)
        const text = editTa ? editTa.value.trim() : a.prompt;
        if (!text) { toast('프롬프트가 비어 있습니다.'); return; }
        if (edited(a) && !(await confirmBox('고친 프롬프트는 아직 검증하지 않았습니다. 그대로 목록에 저장할까요?', '검증 없이 저장'))) return;
        const r = await mutate('prompt_save', { name, prompt: text, example: exOf(a), made: '스킬화', tags: o.tagName ? [o.tagName] : [] });
        if (r) {
          TW.lib = null;
          toast(o.free ? `프롬프트 목록에 '${name}'으로 저장했습니다.${o.saved ? '' : ' 다른 학생에게는 이 프롬프트를 골라 적용하세요.'}` : `프롬프트 목록에 '${name}'으로 저장했습니다(확정은 하지 않음).`);
          if (o.free) { closeSheet(); if (o.saved) o.saved(r.id, name); }
        }
      });
      if (plainBtn) plainBtn.addEventListener('click', () => { if (SK.running) return; closeSheet(); o.plain(); });
      addTo(box, el('div', { class: 'sheet-head' }, [el('h2', { text: '🧪 스킬화 — 이어 고친 단계를 하나의 프롬프트로' }), el('span', { class: 'muted', text: o.label })]),
        el('div', { class: 'tw-row sk-ctrl' }, [el('label', { class: 'inline', style: 'margin:0' }, ['모델', model]), startBtn,
          el('label', { class: 'inline', style: 'margin:0', title: '켜면 대화로 만든 이 학생의 최종 결과를 프롬프트의 예시 칸에 넣습니다. 다른 학생 변환 때 문체·문장 구성·형식은 따르고 내용(사실)은 베끼지 않게 하지만, 이 학생의 표현이 섞일 위험이 조금 있습니다.' },
            [exCb, '이 학생의 최종 결과를 예시로 함께 저장(문체·형식 참고용)'])]),
        body,
        el('div', { class: 'sheet-foot sk-foot' }, [el('label', { class: 'inline', style: 'margin:0' }, [saveCb, '목록에 저장']), nameIn, saveOnly, el('span', { class: 'spacer' }),
          el('button', { type: 'button', text: '닫기', onclick: () => { if (!SK.running) closeSheet(); } }), plainBtn, okBtn]));
      draw();
    });
  }

  // ② 나머지 변환
  // ② 확정 설정 [✏️ 수정]: 지침·예시·단계별 요청을 고쳐 바로 적용(시험 없이)
  function twEditConfirmed(w) {
    const chain = JSON.parse(JSON.stringify(w.confirmed.chain));
    openSheet((box) => {
      box.style.width = 'min(980px, 94vw)';
      const body = el('div', { class: 'sheet-body' });
      body.appendChild(el('p', { class: 'hint', text: `보낼 글: ${chain.src === 'current' ? '지금 기록 내용' : '처음 원문'} / 고친 설정은 ② 나머지 변환에 바로 쓰입니다(이미 만든 결과는 그대로).` }));
      chain.steps.forEach((s, i) => {
        const sec = el('div', { class: 'tw-box' }, [el('div', { class: 'tw-box-title', text: i === 0 ? '1단계 / 지침' : `${i + 1}단계 / 이어서 고칠 요청` })]);
        if (i === 0 || s.prompt) {
          const pr = el('textarea', { rows: i === 0 ? 14 : 6, 'aria-label': `${i + 1}단계 지침` }); pr.value = s.prompt || '';
          pr.addEventListener('input', () => { s.prompt = pr.value; });
          sec.appendChild(pr);
        }
        if (i === 0) {
          const ex = el('textarea', { rows: 5, placeholder: '예시(선택): 직접 붙여넣거나 [📥 예시 불러오기]로 고르세요. 문체·형식만 따르고 내용은 참고하지 않습니다.', 'aria-label': '예시' }); ex.value = s.example || '';
          ex.addEventListener('input', () => { s.example = ex.value; });
          const exSel = el('select', { 'aria-label': '예시 불러오기' }, [el('option', { value: '', text: '📥 예시 불러오기…' })]);
          rawCall('tag_examples', w.id, TW.year).then((r) => {
            const xs = r && r.ok ? r.examples : [];
            if (!xs.length) exSel.appendChild(el('option', { value: '', disabled: true, text: '(불러올 결과가 아직 없습니다)' }));
            xs.forEach((x, k) => exSel.appendChild(el('option', { value: String(k), text: `${x.label} — ${twShort(x.text, 40)}` })));
            exSel._xs = xs;
          });
          exSel.addEventListener('change', async () => {
            const x = (exSel._xs || [])[+exSel.value];
            exSel.value = '';
            if (!x) return;
            if (ex.value.trim() && ex.value.trim() !== x.text.trim() && !(await confirmBox('지금 예시 칸의 글을 고른 결과로 바꿀까요?', '바꾸기'))) return;
            ex.value = x.text; s.example = x.text;
          });
          sec.append(el('div', { class: 'tw-row' }, [el('div', { class: 'col-label', text: '예시(선택)' }), el('span', { class: 'spacer' }), exSel]), ex);
        }
        const rq = el('input', { type: 'text', value: s.request || '', placeholder: i === 0 ? '추가 요청(선택)' : '이어서 고칠 요청', 'aria-label': `${i + 1}단계 요청` });
        rq.addEventListener('input', () => { s.request = rq.value; });
        sec.appendChild(rq);
        if (i > 0) sec.appendChild(el('button', { type: 'button', class: 'small link danger-text', text: '이 단계 빼기', onclick: () => { chain.steps.splice(i, 1); closeSheet(); twEditConfirmed({ ...w, confirmed: { ...w.confirmed, chain } }); } }));
        body.appendChild(sec);
      });
      box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: '✏️ 확정한 설정 수정' })]), body,
        el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: closeSheet }),
          el('button', { type: 'button', class: 'primary', text: '이 설정으로 적용', onclick: async () => {
            const r = await call('tag_confirm_set', w.id, chain, null, TW.year);
            if (!r) return;
            closeSheet();
            TW.work.confirmed = r.confirmed;
            toast('확정 설정을 고쳐 적용했습니다.');
            twRender();
          } })]));
    });
  }
  async function twBulk(body) {
    const w = TW.work;
    if (!w.confirmed) {
      body.appendChild(el('div', { class: 'empty-state' }, [el('p', { text: '먼저 ① 프롬프트 적용 시험에서 마음에 드는 후보를 [✔ 확정]하세요.\n그 후보를 만든 단계로 나머지 기록을 변환합니다.' }),
        el('button', { type: 'button', class: 'primary', stepText: '① 프롬프트 적용 시험으로', onclick: () => { TW.step = 'trial'; twRender(); } })]));
      return;
    }
    if (!TW.lib) { const l = await rawCall('prompt_list'); TW.lib = l && l.ok ? l.prompts : []; }
    const swap = el('select', { class: 'tw-swap', 'aria-label': '프롬프트 목록에서 바꾸기', title: '1단계에서 목록에 저장한 프롬프트(또는 다른 프롬프트)로 확정 설정을 바꿉니다' },
      [el('option', { value: '', text: '📚 목록 프롬프트로 바꾸기…' }), ...promptOpts(TW.lib, { tagName: w.tag_name, label: (p) => `${p.name}${p.tags && p.tags.length ? ` / ${p.tags.join('·')}에서 사용` : ''}` })]);
    swap.addEventListener('change', async () => {
      const id = swap.value;
      if (!id) return;
      const r = await call('tag_confirm_set', w.id, null, id, TW.year);
      if (!r) { swap.value = ''; return; }
      w.confirmed = r.confirmed; TW.lib = null;
      toast('확정 설정을 고른 프롬프트로 바꿨습니다.');
      twRender();
    });
    body.appendChild(el('div', { class: 'tw-confirmed' }, [el('b', { text: '확정한 설정: ' }), `${twConfLabel(w)} `,
      el('button', { type: 'button', class: 'small', text: '✏️ 수정', title: '확정한 설정의 지침·예시·요청을 마지막으로 고쳐 바로 적용합니다', onclick: () => twEditConfirmed(w) }), swap]));
    if (!TW.plan) {
      body.appendChild(el('p', { class: 'muted', text: '대상을 불러오는 중…' }));
      const seq = TW.seq, flt = { ...TV.flt };
      const label = [flt.scope ? $('tvScope').selectedOptions[0].textContent : '', flt.slot ? $('tvSlot').selectedOptions[0].textContent : '', flt.status !== 'all' ? $('tvStatus').selectedOptions[0].textContent : '', flt.q ? `'${flt.q}' 찾기` : ''].filter(Boolean);
      const r = await call('tag_plan', w.id, flt, TW.year);
      if (!r || seq !== TW.seq || TW.step !== 'bulk') return;
      TW.plan = r; TW.planFlt = { flt, label }; TW.pick = new Set(r.targets.filter((x) => x.default).map((x) => x.id));
      twRender();
      return;
    }
    const pl = TW.plan, ts = pl.targets;
    const can = (x) => !x.blocked;
    const steps = twReplaySteps(w.confirmed.chain).length;
    const flt = TW.planFlt.label;
    if (steps < w.confirmed.chain.steps.length) body.appendChild(el('p', { class: 'hint', text: `📌 이 기록에만 적용한 단계 ${w.confirmed.chain.steps.length - steps}개는 빼고, ${steps}단계로 변환합니다.` }));
    body.appendChild(el('p', { class: 'hint', text: `지금 화면 조건(${flt.join(' / ') || '조건 없음: 이 학년도의 이 태그 전체'})의 기록입니다. 체크를 풀면 뺍니다. 이미 반영한 기록과 기존 완성문은 체크가 풀린 채 시작합니다. 변환 결과는 바로 반영되지 않고 ③에서 검토합니다.` }));
    const items = Object.entries(pl.items);
    if (items.length > 1) body.appendChild(el('div', { class: 'warn', text: `다른 항목(담당) 기록이 섞여 있습니다: ${items.map(([k, n]) => `${k} ${n}건`).join(' / ')}. 한 번에 한 항목만 변환할 수 있으니 위 항목 필터로 하나를 고르세요.` }));
    const nPick = () => ts.filter((x) => TW.pick.has(x.id) && can(x)).length;
    const est = el('div', { class: 'tw-est' });
    const goBtn = el('button', { type: 'button', class: 'primary ai-btn' });
    const model = el('select', { 'aria-label': '모델' }); fillModelSelect(model);
    const tbl = el('table', { class: 'tbl tw-plan' });
    const drawEst = () => {
      const n = nPick(), calls = n * steps;
      const per = pl.cost_per_call;
      const kinds = new Set(ts.filter((x) => TW.pick.has(x.id) && can(x)).map((x) => `${x.group_id}:${x.item}`));
      est.textContent = kinds.size > 1 ? `서로 다른 항목(담당) ${kinds.size}곳의 기록이 골라져 있습니다. 위 항목 필터로 하나만 골라 나눠 실행하세요.`
        : `${n}건 / 단계 ${steps}개 → AI ${calls}회${per ? ` / 예상 약 ${fmtCredit(per * calls * 0.7)}~${fmtCredit(per * calls * 1.5)} 크레딧(시험 비용 기준, 모델을 바꾸면 달라짐)` : ''}`;
      est.classList.toggle('danger-text', kinds.size > 1);
      goBtn.textContent = `${n}건 변환 시작`; goBtn.disabled = !n || kinds.size > 1;
    };
    const drawTbl = () => {
      tbl.innerHTML = '';
      tbl.appendChild(el('tr', {}, ['', '학생', '항목', '기록', '내용', '상태'].map((h) => el('th', { text: h }))));
      ts.forEach((x) => {
        const cb = el('input', { type: 'checkbox', disabled: !can(x), checked: TW.pick.has(x.id) && can(x), 'aria-label': `${x.name} 기록 고르기`, onchange: (e) => { if (e.target.checked) TW.pick.add(x.id); else TW.pick.delete(x.id); drawEst(); } });
        const st = x.blocked ? x.blocked : x.applied ? '반영함' : x.kind !== 'record' ? '기존 완성문' : x.has_bulk ? '변환 결과 있음' : '';
        tbl.appendChild(el('tr', { class: can(x) ? '' : 'off' }, [el('td', {}, [cb]), el('td', { text: `${x.grade || ''}-${x.class_no || ''}-${x.number || ''} ${x.name}` }), el('td', { text: x.slot_label }),
          el('td', { text: x.kind === 'record' ? `${x.seq ? `${x.seq}회` : ''}${x.title ? ` ${x.title}` : ''}` : '기존 완성문' }), el('td', { class: 'tw-snip', text: twShort(x.content, 60) }), el('td', { text: st })]));
      });
      drawEst();
    };
    const setAll = (fn) => { TW.pick = new Set(ts.filter((x) => can(x) && fn(x)).map((x) => x.id)); drawTbl(); };
    body.appendChild(el('div', { class: 'tw-row' }, [
      menuBox('선택 ▾', [
        el('button', { type: 'button', class: 'small', text: '모두 선택', onclick: () => setAll(() => true) }),
        el('button', { type: 'button', class: 'small', text: '선택 해제', onclick: () => setAll(() => false) }),
        el('button', { type: 'button', class: 'small', text: '변환 안 한 것만 선택', onclick: () => setAll((x) => !x.applied && !x.has_bulk && x.kind === 'record') }),
        el('button', { type: 'button', class: 'small', text: '↻ 대상 다시 불러오기', onclick: () => { TW.plan = null; twRender(); } })], '대상 고르기')]));
    body.appendChild(el('div', { class: 'tw-plan-wrap' }, [tbl]));
    body.appendChild(el('div', { class: 'tw-row tw-go' }, [est, el('span', { class: 'spacer' }), el('label', { class: 'inline', style: 'margin:0' }, ['모델', model]), goBtn]));
    goBtn.addEventListener('click', () => twStartBulk(ts.filter((x) => TW.pick.has(x.id) && can(x)), model, steps, flt));
    drawTbl();
  }
  async function twStartBulk(list, model, steps, flt) {
    if (!list.length) return;
    const bal = await rawCall('balance');
    const per = TW.plan.cost_per_call;
    const estHi = per ? per * list.length * steps * 1.5 : null;
    const low = bal && bal.ok && typeof bal.balance === 'number' && estHi && estHi > bal.balance;
    const msg = `${list.length}건을 확정한 단계로 변환합니다(AI ${list.length * steps}회${per ? `, 예상 약 ${fmtCredit(per * list.length * steps * 0.7)}~${fmtCredit(estHi)} 크레딧` : ''}).\n대상 조건: ${flt.join(' / ') || '이 태그 전체'}\n결과는 ③ 검토·반영에서 확인한 뒤 반영합니다(기록은 아직 바뀌지 않음).${low ? `\n\n⚠ 남은 크레딧(${fmtCredit(bal.balance)})보다 많이 들 수 있습니다.` : ''}`;
    if (!(await confirmBox(msg, '변환 시작'))) return;
    if (!(await twFlushOrWarn())) return;
    const r = await call('tag_run_create', TW.work.id, list.map((x) => x.id), TW.planFlt.flt, TW.year);
    if (!r) { TW.plan = null; twRender(); return; }
    await twRunItems(r.run.id, list.map((x) => ({ id: x.id, label: `${x.name} ${x.seq ? `${x.seq}회` : ''}`.trim() })), model.value);
  }
  async function twRunItems(runId, list, modelValue) {
    await jobStart();
    let out;
    try {
      out = await aiRun({ title: '태그 변환', skipConfirm: true,
        jobs: list.map((x) => ({ label: x.label, run: () => api.tag_run_item(runId, x.id, modelValue, TW.year) })),
        summary: (o) => `${o.cancelled ? '바로 중지했습니다(처리 중이던 건은 저장하지 않음). ' : ''}완료 ${o.done}건 / 실패 ${o.fail}건${o.skipped ? ` / 처리하지 않음 ${o.skipped}건` : ''}\n③ 검토·반영에서 결과를 확인하고 체크한 것만 반영하세요.` });
    } finally { await jobEnd(); }
    await rawCall('tag_run_finish', runId, out && (out.stopped || out.cancelled) ? 'stopped' : 'done', TW.year);
    refreshBalance();
    await twLoad();
    TW.step = 'review'; TW.review = null; TW.plan = null; TW.reviewRun = runId;
    twRender();
  }

  // ③ 검토·반영
  async function twReview(body) {
    const w = TW.work;
    if (!TW.review) {
      body.appendChild(el('p', { class: 'muted', text: '불러오는 중…' }));
      const seq = TW.seq, want = TW.reviewRun || null;
      const r = await call('tag_review', w.id, want, TW.year);
      if (!r || seq !== TW.seq || TW.step !== 'review' || (TW.reviewRun || null) !== want) return;
      TW.review = r;
      twRender();
      return;
    }
    const rv = TW.review;
    twBatches(body, rv.batches);
    if (!rv.run) {
      body.appendChild(el('div', { class: 'empty-state' }, [el('p', { text: '아직 나머지 변환을 하지 않았습니다.' }), el('button', { type: 'button', class: 'primary', stepText: '② 나머지 변환으로', onclick: () => { TW.step = 'bulk'; TW.plan = null; twRender(); } })]));
      return;
    }
    const rows = rv.rows;
    const stOf = (x) => (x.state === 'missing' ? '기록 없음' : x.state === 'none' ? '결과 없음' : x.state === 'failed' ? '실패' : x.applied ? '반영함' : x.changed ? '원문 바뀜' : x.closed ? '마감' : !x.active ? '비활성' : '반영 전');
    const canApply = (x) => x.state === 'ok' && !x.applied && !x.changed && !x.closed && x.active;
    const cnt = (f) => rows.filter(f).length;
    const runSel = el('select', { 'aria-label': '변환 실행', onchange: (e) => { TW.reviewRun = +e.target.value; TW.review = null; TW.seq += 1; twRender(); } },
      rv.runs.map((x) => el('option', { value: x.id, selected: x.id === rv.run.id, text: `${x.created_at.slice(5, 16)} / ${x.total}건(성공 ${x.ok} / 실패 ${x.failed})${x.status === 'stopped' ? ' / 중지됨' : ''}` })));
    const retry = rows.filter((x) => x.state === 'failed' || x.state === 'none');
    const model = el('select', { 'aria-label': '모델' }); fillModelSelect(model);
    body.appendChild(el('div', { class: 'tw-row' }, [el('label', { class: 'inline', style: 'margin:0' }, ['변환 실행', runSel]),
      el('span', { class: 'muted', text: `반영 전 ${cnt((x) => canApply(x))} / 반영함 ${cnt((x) => x.applied)} / 실패 ${cnt((x) => x.state === 'failed')} / 결과 없음 ${cnt((x) => x.state === 'none')} / 원문 바뀜 ${cnt((x) => x.state === 'ok' && x.changed && !x.applied)}` }),
      el('span', { class: 'spacer' }),
      retry.length ? el('label', { class: 'inline', style: 'margin:0' }, ['모델', model]) : null,
      retry.length ? el('button', { type: 'button', class: 'ai-btn small', text: `실패·결과 없음 ${retry.length}건 다시 변환`, onclick: () => twRunItems(rv.run.id, retry.map((x) => ({ id: x.record_id, label: x.name })), model.value) }) : null]));
    const fsel = el('div', { class: 'tw-filter' }, [['all', '전체'], ['todo', '반영 전'], ['failed', '실패'], ['changed', '원문 바뀜'], ['applied', '반영함']].map(([k, label]) => el('button', { type: 'button', class: 'small' + (TW.rfilter === k ? ' on' : ''), text: label, onclick: () => { TW.rfilter = k; twRender(); } })));
    const show = rows.filter((x) => TW.rfilter === 'all' || (TW.rfilter === 'todo' && canApply(x)) || (TW.rfilter === 'failed' && x.state === 'failed') || (TW.rfilter === 'changed' && x.changed && !x.applied) || (TW.rfilter === 'applied' && x.applied));
    const checked = () => rows.filter((x) => canApply(x) && x.cand.checked);
    const applyBtn = el('button', { type: 'button', class: 'primary' });
    const drawApply = () => { const n = checked().length; applyBtn.textContent = `체크한 ${n}건 기록 확정`; applyBtn.disabled = !n; };
    const setCheck = async (list, on) => {
      const ids = list.filter(canApply).map((x) => x.cand.id);
      if (!ids.length) return;
      if (!(await mutate('tag_cand_check', ids, on, TW.year))) return;
      list.forEach((x) => { if (canApply(x)) x.cand.checked = on ? 1 : 0; });
      twRender();
    };
    body.appendChild(el('div', { class: 'tw-row' }, [fsel, el('span', { class: 'spacer' }),
      menuBox('선택 ▾', [
        el('button', { type: 'button', class: 'small', text: '보이는 것 모두 체크', onclick: () => setCheck(show, true) }),
        el('button', { type: 'button', class: 'small', text: '체크 해제', onclick: () => setCheck(rows, false) })], '체크 고르기'),
      TW.lastApplied && TW.lastApplied.length ? menuBox('⋯', [el('button', { type: 'button', class: 'small', text: `바뀐 학생 목록(${TW.lastApplied.length}건) — 항목별 기록에서 하나씩 보기`, onclick: () => twAppliedSheet() })], '바뀐 학생 목록') : null]));
    const list = el('div', { class: 'tw-review' });
    show.forEach((x) => list.appendChild(twReviewRow(x, canApply(x), stOf(x), drawApply)));
    if (!show.length) list.appendChild(el('p', { class: 'muted', text: '이 조건의 결과가 없습니다.' }));
    body.appendChild(list);
    applyBtn.addEventListener('click', () => twApply(checked()));
    body.appendChild(el('div', { class: 'tw-row tw-go' }, [el('span', { class: 'muted', text: '체크한 결과로 기록을 바꾸고 기록 확정합니다(처음 원문은 남음). 최종안은 바뀌지 않습니다.' }), el('span', { class: 'spacer' }), applyBtn]));
    drawApply();
  }
  function twReviewRow(x, can, st, onCheck) {
    const c = x.cand;
    const row = el('div', { class: 'tw-rv' + (can ? '' : ' off') });
    const cb = el('input', { type: 'checkbox', disabled: !can, checked: !!(c && c.checked && can), 'aria-label': `${x.name} 결과 반영 체크` });
    cb.addEventListener('change', async () => { if (await mutate('tag_cand_check', [c.id], cb.checked, TW.year)) { c.checked = cb.checked ? 1 : 0; onCheck(); } else cb.checked = !cb.checked; });
    const who = el('div', { class: 'tw-rv-who' }, [cb, el('b', { text: `${x.grade || ''}-${x.class_no || ''}-${x.number || ''} ${x.name}` }),
      el('span', { class: `tw-chip ${x.applied ? 'tw-applied' : x.closed ? 'tw-closed' : can ? 'tw-todo' : 'tw-off'}`, text: st }),
      x.applied && x.closed ? el('span', { class: 'tw-chip tw-closed', text: '마감' }) : null,
      x.state !== 'missing' && !x.active && st !== '비활성' ? el('span', { class: 'tw-chip tw-off', text: '비활성' }) : null,
      el('span', { class: 'muted', text: [ITEM_LABELS[x.item] || '', x.kind === 'existing' ? '기존 완성문' : x.seq ? `${x.seq}회` : '', x.title, x.date ? md(x.date) : ''].filter(Boolean).join(' / ') }),
      x.group_id ? el('button', { type: 'button', class: 'link', text: '항목별 기록 ↗', onclick: () => openRecords(x.group_id, x.item, x.student_no) }) : null]);
    row.appendChild(who);
    if (!c) { row.appendChild(el('div', { class: 'muted', text: x.state === 'missing' ? '기록이 지워졌습니다.' : '결과가 없습니다(중지됐거나 아직 변환하지 않음).' })); return row; }
    if (c.status === 'failed') { row.appendChild(el('div', { class: 'danger-text', text: c.error || '실패' })); return row; }
    const ta = el('textarea', { rows: 5, disabled: !!x.applied, 'aria-label': `${x.name} 변환 결과` });
    ta.value = TW.edits.has(c.id) ? TW.edits.get(c.id) : c.edited !== null && c.edited !== undefined ? c.edited : c.text;
    const save = () => { const t = TW.editTimers.get(c.id); if (t) clearTimeout(t); TW.editTimers.delete(c.id); twTrack(twSaveEdit(c.id)); };
    ta.addEventListener('input', () => { TW.edits.set(c.id, ta.value); const t = TW.editTimers.get(c.id); if (t) clearTimeout(t); TW.editTimers.set(c.id, setTimeout(save, 600)); });
    ta.addEventListener('blur', () => { if (TW.editTimers.has(c.id)) save(); });
    row.appendChild(el('div', { class: 'tw-rv-cols' }, [
      el('div', {}, [el('div', { class: 'col-label', text: x.changed && !x.applied ? '보낸 원문 (그 뒤 기록이 바뀜)' : '보낸 원문' }), el('div', { class: 'cmp-text', text: c.input_text })]),
      el('div', {}, [el('div', { class: 'col-label', text: `변환 결과${c.edited !== null && c.edited !== undefined ? ' (고침)' : ''} / ${fmtCredit(c.cost)} 크레딧` }), ta])]));
    return row;
  }
  async function twApply(list) {
    if (!list.length) return;
    if (!(await twFlushOrWarn())) return;
    if (!(await modal(stepsHtml(`${list.length}건의 기록을 변환 결과로 바꿉니다`, [['원문', '처음 원문은 남습니다.'], ['되돌리기', "아래 '반영 기록'의 [되돌리기]로 이번 반영을 되돌릴 수 있습니다(앱을 껐다 켜도 가능)."], ['최종안', "최종안은 바뀌지 않고 '확인 필요'로 표시됩니다."]]), true, true, '반영'))) return;
    const r = await mutate('tag_apply', TW.work.id, list.map((x) => x.cand.id), TW.year);
    if (!r) return;
    if (r.skipped.length) await alertBox(`${r.applied.length}건을 반영했습니다.\n반영하지 않은 ${r.skipped.length}건:\n${r.skipped.map((s) => `· ${(list.find((x) => x.record_id === s.record_id) || {}).name || s.record_id}: ${s.why}`).join('\n')}`);
    TW.review = null;
    await renderTagView(true);
    TW.lastApplied = r.applied;
    if (r.applied.length) actionToast(`${r.applied.length}건을 기록에 반영해 확정했습니다.`, '바뀐 학생 목록 보기', () => twAppliedSheet(), 15000);
  }
  // 예전 [반영] 이력(태그별): 작업을 고르면 반영 기록 보기·되돌리기
  function twLegacySheet(works) {
    openSheet((box) => {
      box.style.height = 'auto'; box.style.width = 'min(560px, 92vw)';
      box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: '📜 예전 AI 반영 되돌리기' })]),
        el('p', { class: 'hint', text: '예전 방식(태그 AI 변환 ③ 검토·반영)은 기록 내용을 AI 결과로 바꿔 썼습니다. 지금은 결과 묶음에서 골라 확정합니다. 예전에 바꾼 것을 되돌리려면 태그를 고르세요.' }),
        el('div', { class: 'tw-applied-list' }, works.map((w) => el('button', { type: 'button', text: `${w.tag_name}${w.gone ? '(지운 태그)' : ''} / 반영 ${w.applies}번(되돌리지 않은 것 ${w.live}번)`, onclick: () => twOrphanSheet(w) }))),
        el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '닫기', onclick: closeSheet })]));
    });
  }
  // 지운 태그의 작업: 반영 기록 보기·되돌리기
  async function twOrphanSheet(w) {
    const r = await call('tag_batches', w.work_id, ys.year);
    if (!r) return;
    openSheet((box) => {
      box.style.height = 'auto'; box.style.width = 'min(560px, 92vw)';
      box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: `'${w.tag_name}' 태그${w.gone === false ? '' : '(지움)'}의 반영 기록` })]),
        el('p', { class: 'hint', text: '예전 AI 변환으로 기록을 바꾼 이력입니다. 반영 한 번 단위로 되돌릴 수 있습니다.' }));
      const body = el('div', {});
      twBatches(body, r.batches, w.work_id);
      box.append(body, el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '닫기', onclick: closeSheet })]));
    });
  }
  // 반영한 학생 목록: 하나씩 항목별 기록으로 열기
  function twAppliedSheet() {
    const list = TW.lastApplied || [];
    if (!list.length) return;
    const recs = new Map((TV.data ? TV.data.records : []).map((x) => [x.id, x]));
    openSheet((box) => {
      box.style.height = 'auto'; box.style.width = 'min(560px, 92vw)';
      const seen = new Set();
      const rows = list.filter((a) => { const k = `${a.group_id}:${a.item}:${a.student_no}`; if (seen.has(k)) return false; seen.add(k); return true; });
      box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: `이번에 반영한 학생 ${rows.length}명` })]),
        el('p', { class: 'hint', text: '학생을 누르면 항목별 기록에서 그 학생을 엽니다. 이 목록은 [바뀐 학생 목록] 버튼(③ 위)으로 다시 볼 수 있습니다.' }),
        el('div', { class: 'tw-applied-list' }, rows.map((a) => { const x = recs.get(a.record_id) || {}; return el('button', { type: 'button', text: `${x.name || a.student_no} / ${ITEM_LABELS[a.item] || a.item}`, onclick: () => { closeSheet(); openRecords(a.group_id, a.item, a.student_no); } }); })),
        el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '닫기', onclick: closeSheet })]));
    });
  }
  function twBatches(body, batches, wid) {
    if (!batches || !batches.length) return;
    const live = batches.filter((b) => b.undone < b.count);
    const box = el('details', { class: 'tw-batches', open: !!wid }, [el('summary', { text: `반영 기록 ${batches.length}번${live.length ? ` (아직 되돌리지 않은 반영 ${live.length}번)` : ''}` })]);
    batches.forEach((b) => box.appendChild(el('div', { class: 'tw-row' }, [el('span', { text: `${b.at.slice(5, 16)} / ${b.count}건${b.undone ? ` (되돌림 ${b.undone}건)` : ''}` }),
      b.undone < b.count ? el('button', { type: 'button', class: 'small', text: '이 반영 되돌리기', onclick: () => twUndo(b, wid) }) : el('span', { class: 'muted', text: '되돌림' })])));
    body.appendChild(box);
  }
  async function twUndo(b, wid) {
    if (!(await confirmBox(`${b.at.slice(5, 16)}에 반영한 ${b.count - b.undone}건을 반영 전 내용으로 되돌립니다.\n반영 뒤 직접 고쳤거나 마감한 기록은 그대로 두고 알려 드립니다.`, '되돌리기'))) return;
    const r = await mutate('tag_undo', wid || TW.work.id, b.batch, TW.year || ys.year);
    if (!r) return;
    await alertBox(`${r.undone.length}건을 되돌렸습니다.${r.skipped.length ? `\n그대로 둔 ${r.skipped.length}건: ${[...new Set(r.skipped.map((s) => s.why))].join(', ')}` : ''}`);
    if (wid) { closeSheet(); toast('되돌렸습니다.'); await renderTagView(true); return; }
    TW.review = null;
    await renderTagView(true);
    await twLoad();
    twRender();
  }

  // ---------- 태그 관리 ----------
  async function renderTags() {
    const r = await call('tags');
    if (!r) return;
    const t = $('tagTable');
    t.innerHTML = '';
    t.appendChild(el('tr', {}, ['태그', '쓰인 기록', ''].map((h) => el('th', { text: h }))));
    if (!r.tags.length) t.appendChild(el('tr', {}, [el('td', { colspan: 3, class: 'muted', text: '아직 태그가 없습니다.' })]));
    r.tags.forEach((tg) => {
      const name = el('input', { type: 'text', value: tg.name, disabled: !!ys.archived });
      name.addEventListener('change', async () => { if (await mutate('rename_tag', tg.id, name.value)) { toast('이름을 바꿨습니다. 모든 기록에 반영됩니다.'); renderTags(); } else name.value = tg.name; });
      t.appendChild(el('tr', {}, [el('td', { class: 'tag-name-cell' }, [el('span', { class: 'tdot' + tagC(tg.id) }), name]), el('td', { text: `${tg.used}건${tg.used_closed ? ` (마감 ${tg.used_closed})` : ''}${tg.used_inbox ? ` / Inbox ${tg.used_inbox}` : ''}` }), el('td', {}, [el('button', { type: 'button', class: 'link danger-text edit-only', text: '삭제', onclick: async () => {
        if ((tg.used || tg.used_inbox) && !(await typedConfirm(`'${tg.name}' 태그를 지우면 기록 ${tg.used}건${tg.used_closed ? `(마감된 기록 ${tg.used_closed}건 포함)` : ''}${tg.used_inbox ? `과 보내기 전 Inbox 묶음 ${tg.used_inbox}개` : ''}에서 빠집니다. 태그 정리는 마감과 관계없이 반영됩니다. 이 태그로 한 AI 변환의 반영 기록은 남고, 태그별 기록 왼쪽 '지운 태그의 AI 변환'에서 되돌릴 수 있습니다.`, '삭제'))) return;
        if (await mutate('delete_tag', tg.id)) renderTags();
      } })])]));
    });
  }

  // Inbox 묶음 이름 → 태그. 만든 태그는 같은 이름의 보내기 전 묶음에도 붙인다.
  async function tagsFromInbox() {
    const r = await call('inbox_tag_names');
    if (!r) return;
    if (!r.names.length) { alertBox('자료 Inbox에 묶음이 없습니다.'); return; }
    const picks = new Set();
    openSheet((box) => {
      const okBtn = el('button', { type: 'button', class: 'primary', disabled: true, text: '태그로 만들기' });
      const upd = () => { okBtn.disabled = !picks.size; okBtn.textContent = picks.size ? `태그 ${picks.size}개 만들기` : '태그로 만들기'; };
      const list = el('div', { class: 'tag-inbox-list' }, r.names.map((n) => {
        const cb = el('input', { type: 'checkbox', disabled: n.exists, checked: n.exists });
        cb.addEventListener('change', () => { cb.checked ? picks.add(n.name) : picks.delete(n.name); upd(); });
        const note = n.exists ? '이미 태그 있음' : n.open ? `보내기 전 묶음 ${n.open}개에 붙임` : '보낸 묶음 — 태그만 만듦';
        return el('label', { class: 'tag-inbox-row' + (n.exists ? ' is-done' : '') }, [cb, el('b', { text: n.name }), el('span', { class: 'muted', text: note })]);
      }));
      okBtn.onclick = async () => {
        const res = await mutate('tags_from_inbox', [...picks]);
        if (!res) return;
        closeSheet(); renderTags();
        toast(`태그 ${res.made}개를 만들었습니다${res.attached ? ` / Inbox 묶음 ${res.attached}개에 붙임` : ''}.`);
      };
      box.append(
        el('div', { class: 'sheet-head' }, [el('h2', { text: 'Inbox 묶음 이름을 태그로' })]),
        el('p', { class: 'hint', text: '고른 이름으로 태그를 만듭니다. 보내기 전 묶음에는 그 태그를 바로 붙여, 보낼 때 기록에 함께 붙습니다. 이미 보낸 묶음은 바꾸지 않습니다.' }),
        list,
        el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: closeSheet }), okBtn]));
    });
  }

  // ---------- 프롬프트 목록(메뉴 › 프롬프트) ----------
  const P = { data: null, id: 'default' };
  async function loadPromptList() {
    const r = await call('prompt_list');
    if (r) P.data = r;
    return r;
  }
  // ---------- v0.31 예시 목록(프롬프트 메뉴 › 📚 예시) ----------
  const EX = { id: null, list: [], q: '' };
  const EX_ITEM = { subject: '세특', autonomy: '자율', career: '진로', club: '동아리', behavior: '행특' };
  function showPrTab(tab) {
    document.querySelectorAll('#prTabs .tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.prtab === tab));
    document.querySelectorAll('[data-prtab-content]').forEach((c) => { c.hidden = c.dataset.prtabContent !== tab; });
    try { localStorage.setItem('sgb_prtab', tab); } catch (e) { /* 무시 */ }
    if (tab === 'example') renderExamples();
  }
  async function renderExamples(keepId) {
    const r = await call('examples_list');
    if (!r) return;
    EX.list = r.examples;
    if (keepId !== undefined) EX.id = keepId;
    if (EX.id && !EX.list.some((e) => e.id === EX.id)) EX.id = null;
    if (EX.id === null && EX.list.length && keepId === undefined) EX.id = EX.list[0].id;
    exDrawList();
    exFill();
  }
  function exDrawList() {
    const box = $('exList');
    box.innerHTML = '';
    const q = EX.q.replace(/\s+/g, '');
    const hit = (e) => !q || `${e.label}${e.area}${e.subject}${e.text}`.replace(/\s+/g, '').includes(q);
    const item = (e) => el('button', { type: 'button', class: 'pr-item ex-item' + (e.id === EX.id ? ' active' : ''), title: e.text.slice(0, 200), onclick: () => { EX.id = e.id; exDrawList(); exFill(); } },
      [e.item !== 'subject' ? el('span', { class: 'tag' }, [EX_ITEM[e.item]]) : null, el('span', { class: 'ex-name' + (e.builtin ? '' : ' ex-mine'), text: e.label })]);
    const mine = EX.list.filter((e) => !e.builtin && hit(e));
    mine.forEach((e) => box.appendChild(item(e)));
    const base = EX.list.filter((e) => e.builtin && hit(e));
    const areas = [...new Set(base.map((e) => e.area || '기타'))];
    areas.forEach((a) => {
      const list = base.filter((e) => (e.area || '기타') === a);
      const k = `sgb_ex_open:${a}`;
      const open = !!q || list.some((e) => e.id === EX.id) || localStorage.getItem(k) === '1';
      const d = el('details', { class: 'pr-group', open }, [el('summary', {}, [el('b', { text: `📦 ${a} (${list.length})` })]), ...list.map(item)]);
      d.addEventListener('toggle', () => { try { localStorage.setItem(k, d.open ? '1' : '0'); } catch (e) { /* 무시 */ } });
      box.appendChild(d);
    });
    if (!mine.length && !base.length) box.appendChild(el('p', { class: 'hint', text: q ? '찾는 예시가 없습니다.' : '예시가 없습니다. [+ 새 예시]로 더하세요.' }));
  }
  function exFill() {
    const e = EX.list.find((x) => x.id === EX.id) || null;
    $('exName').value = e ? e.name : '';
    $('exName').placeholder = e ? e.label : "비우면 '[과목] 첫 구절'";
    $('exItem').value = e ? e.item : 'subject';
    $('exArea').value = e ? e.area : '';
    $('exSubject').value = e ? e.subject : '';
    $('exText').value = e ? e.text : '';
    $('exSource').textContent = e && e.source ? `출처: ${e.source}` : '';
    $('exState').textContent = e ? (e.builtin ? '기본 예시' : '직접 만든 예시') : '새 예시';
    $('exDelBtn').hidden = !e;
    $('exBytes').textContent = `${bytesOf($('exText').value)} Byte`;
  }
  async function exSave() {
    const cur = EX.list.find((x) => x.id === EX.id) || null;
    const r = await mutate('example_save', { id: cur ? cur.id : '', name: $('exName').value, item: $('exItem').value, area: $('exArea').value, subject: $('exSubject').value, text: $('exText').value, source: cur ? cur.source : '' });
    if (!r) return;
    toast(cur ? '예시를 저장했습니다.' : '새 예시를 만들었습니다.');
    renderExamples(r.example.id);
  }
  // 프롬프트 편집의 예시 칸: 📚 예시 목록에서 골라 넣기(칸에 글이 있으면 바꿀지 뒤에 붙일지 묻는다)
  async function pickExampleIntoPrompt() {
    const r = await call('examples_list');
    if (!r) return;
    const all = r.examples;
    const picked = await new Promise((resolve) => openSheet((box) => {
      box.style.height = 'min(640px, 86vh)'; box.style.width = 'min(720px, 94vw)';
      const q = el('input', { type: 'search', placeholder: '과목 / 글 찾기' });
      const list = el('div', { class: 'ex-pick-list' });
      const draw = () => {
        list.innerHTML = '';
        const k = q.value.replace(/\s+/g, '');
        const hit = (e) => !k || `${e.label}${e.area}${e.subject}${e.text}`.replace(/\s+/g, '').includes(k);
        const row = (e) => el('button', { type: 'button', class: 'ex-pick', onclick: () => { closeSheet(); resolve(e); } }, [el('span', { class: 'ex-name' + (e.builtin ? '' : ' ex-mine'), text: e.label }), el('span', { class: 'muted', text: `${e.text.slice(0, 90)}${e.text.length > 90 ? '…' : ''}` })]);
        const mine = all.filter((e) => !e.builtin && hit(e));
        if (mine.length) list.append(el('div', { class: 'col-label', text: `직접 만든 예시 (${mine.length})` }), ...mine.map(row));
        const base = all.filter((e) => e.builtin && hit(e));
        [...new Set(base.map((e) => e.area || '기타'))].forEach((a) => {
          const g = base.filter((e) => (e.area || '기타') === a);
          list.appendChild(el('details', { class: 'pr-group', open: !!k }, [el('summary', {}, [el('b', { text: `📦 ${a} (${g.length})` })]), ...g.map(row)]));
        });
        if (!mine.length && !base.length) list.appendChild(el('p', { class: 'hint', text: '찾는 예시가 없습니다.' }));
      };
      q.addEventListener('input', draw);
      box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: '📚 예시 목록에서 불러오기' })]), q, list,
        el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '닫기', onclick: () => { closeSheet(); resolve(null); } })]));
      draw();
      setTimeout(() => q.focus(), 50);
    }));
    if (!picked) return;
    const ta = $('prExample');
    let text = picked.text;
    if (ta.value.trim()) {
      const mode = await new Promise((resolve) => openSheet((box) => {
        box.style.height = 'auto'; box.style.width = 'min(480px, 92vw)';
        box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: '예시 칸에 이미 글이 있습니다' })]), el('p', { text: `'${picked.label}'을(를) 어떻게 넣을까요?` }),
          el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: () => { closeSheet(); resolve(null); } }),
            el('button', { type: 'button', text: '뒤에 붙이기', onclick: () => { closeSheet(); resolve('append'); } }),
            el('button', { type: 'button', class: 'primary', text: '바꾸기', onclick: () => { closeSheet(); resolve('replace'); } })]));
      }));
      if (!mode) return;
      if (mode === 'append') text = `${ta.value.replace(/\s+$/, '')}\n\n${picked.text}`;
    }
    ta.value = text;
    ta.dispatchEvent(new Event('input'));
    toast(`'${picked.label}' 예시를 넣었습니다.`);
  }
  async function renderPrompts() {
    const r = await loadPromptList();
    if (!r) return;
    if (!r.prompts.some((x) => x.id === P.id)) P.id = r.prompts[0].id;
    const list = $('prList');
    list.innerHTML = '';
    const usedBy = (id) => Object.entries(r.picks).filter(([, v]) => v === id).map(([k]) => r.kinds[k]);
    const item = (x) => {
      const uses = usedBy(x.id);
      return el('button', { type: 'button', class: 'pr-item' + (x.id === P.id ? ' active' : ''), onclick: async () => { await flushPending(); P.id = x.id; P.openGroup = !!x.builtin; renderPrompts(); } },
        [x.made ? el('span', { class: x.made === '스킬화' ? 'tag' : 'tag wiz-tag', text: x.made === '스킬화' ? '🧪 스킬화' : `마법사 ${({ 대화: 'Chat', 양식: 'Form' })[x.made] || x.made}` }) : null, x.builtin ? el('span', { class: 'tag', text: '기본' }) : null, el('b', { text: x.name }),
          x.tags && x.tags.length ? el('div', { class: 'muted small-note', text: `🏷 ${x.tags.join('·')}에서 사용` }) : null,
          uses.length ? el('div', { class: 'muted small-note', text: `선택된 항목: ${uses.join(', ')}` }) : null]);
    };
    // 기본 프롬프트는 한 묶음으로 접어 둔다(마지막 상태 기억, 고른 것이 기본이면 펼침)
    const builtins = r.prompts.filter((x) => x.builtin), mine = r.prompts.filter((x) => !x.builtin);
    const curBuiltin = builtins.some((x) => x.id === P.id);
    const open = localStorage.getItem('sgb_pr_builtin_open') === '1' || (curBuiltin && P.openGroup);
    const grp = el('details', { class: 'pr-group', open }, [el('summary', {}, [el('b', { text: `📦 기본 프롬프트 (${builtins.length})` }),
      el('div', { class: 'muted small-note', text: '지울 수 없고, 고친 뒤 [기본값으로 되돌리기] 가능' })]), ...builtins.map(item)]);
    grp.addEventListener('toggle', () => { try { localStorage.setItem('sgb_pr_builtin_open', grp.open ? '1' : '0'); } catch (e) { /* 무시 */ } });
    list.appendChild(grp);
    if (mine.length) list.appendChild(el('div', { class: 'pr-mine-title', text: `직접 만든 프롬프트 (${mine.length})` }));
    mine.forEach((x) => list.appendChild(item(x)));
    const cur = r.prompts.find((x) => x.id === P.id);
    $('prName').value = cur.name;
    $('prName').disabled = !!cur.builtin;
    $('prName').title = cur.builtin ? '기본 프롬프트는 이름을 바꿀 수 없습니다(복사해서 새로 만들면 바꿀 수 있음)' : '';
    $('prPrompt').value = cur.prompt;
    $('prExample').value = cur.example;
    $('prResetBtn').hidden = !cur.builtin;
    $('prDelBtn').hidden = !!cur.builtin;
    $('prState').textContent = cur.builtin ? (cur.prompt === r.defaults[cur.id] && !cur.example ? '기본값 사용 중' : '기본에서 고침') : '';
  }
  function savePrompt() {
    $('prState').textContent = '저장 중…';
    const entry = { id: P.id, name: $('prName').value, prompt: $('prPrompt').value, example: $('prExample').value };
    saveLater(`prompt:${entry.id}`, async () => {
      const r = await mutate('prompt_save', entry);
      if (r && P.id === entry.id) {
        $('prState').textContent = '저장됨';
        const it = P.data && P.data.prompts.find((x) => x.id === entry.id);
        if (it) { Object.assign(it, { name: it.builtin ? it.name : entry.name, prompt: entry.prompt, example: entry.example }); }
        const btn = document.querySelector('#prList .pr-item.active b');
        if (btn && it) btn.textContent = it.name;
      }
      return r;
    }, 600);
  }
  // 프롬프트 생성 마법사: 큰 틀(역할·입력 자료·시점과 문체·내용·쓰지 않는 것·틀린/옳은 예시·출력 형태·마지막 점검)을 채우면
  // 오른쪽에 완성된 프롬프트가 보이고 [목록에 저장]으로 새 프롬프트가 된다. 기본값 그대로면 기본 프롬프트와 같은 글.

  // ---------- 🪄 프롬프트 마법사: 💬 Chat / 📋 Form ----------
  // ctx: 태그 AI 변환 화면에서 열면 { tag, tagName, rid } — 대화는 그 태그 작업의 시험 후보 3칸을 함께 쓴다.
  async function openWizardMenu(ctx) {
    const pick = await new Promise((resolve) => openSheet((box) => { box.classList.add('wiz-sheet');
      box.style.height = 'auto'; box.style.width = 'min(560px, 92vw)';
      const card = (key, icon, title, desc) => el('button', { type: 'button', class: 'wiz-pick', onclick: () => { closeSheet(); resolve(key); } }, [el('div', { class: 'wiz-pick-t', text: `${icon} ${title}` }), el('div', { class: 'muted', text: desc })]);
      box.append(el('div', { class: 'sheet-head' }, [el('h2', {}, [el('i', { class: 'ico-hat' }), '프롬프트 마법사'])]),
        el('div', { class: 'wiz-picks' }, [
          card('chat', '💬', 'Chat', '기록 한 건을 놓고 AI와 대화하듯 결과를 보며 고쳐 갑니다. 마음에 들면 [프롬프트 제작]으로 대화를 종합한 프롬프트를 만듭니다.'),
          card('form', '📋', 'Form', '역할·문체·쓰지 않는 것·예시 같은 칸을 채우면, 기본 프롬프트를 참고해 AI가 정교한 프롬프트로 써 줍니다.')]),
        el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: () => { closeSheet(); resolve(null); } })]));
    }));
    if (pick === 'chat') openChatWizard(ctx);
    else if (pick === 'form') openPromptWizard(ctx);
  }

  // 대화 마법사 상태: 기록 모드(태그 작업의 시험 후보) / 붙여넣기 모드(메모리)
  const CW = { ctx: null, mode: 'record', tag: null, tagName: '', work: null, rid: null, recs: [], trials: [], cur: null, paste: '', local: [], seq: 0, year: null };
  async function openChatWizard(ctx) {
    if (!(await leaveOk())) return;
    AI_ASK_SKIP.delete('cw');
    const recCtx = ctx && ctx.rec ? ctx.rec : null; // 항목별 기록에서 연 경우: 그 기록 글을 붙여넣기로 시작
    Object.assign(CW, { ctx: ctx || null, mode: recCtx ? 'paste' : 'record', tag: ctx && !recCtx ? ctx.tag : null, tagName: ctx && !recCtx ? ctx.tagName : '', work: null, rid: ctx && !recCtx ? ctx.rid : null, recs: [], trials: [], cur: null, paste: recCtx ? recCtx.text || '' : '', local: [], year: ys.year,
      firstPrompt: null, firstMsg: '', firstEx: '', useCurrent: false });
    const [tags, lib] = await Promise.all([call('tags'), rawCall('prompt_list')]);
    CW.allTags = (tags && tags.tags) || [];
    CW.lib = lib && lib.ok ? lib.prompts : [];
    // v0.20: 일반 AI 채팅처럼 빈 지침으로 시작(기본 프롬프트는 ⚙ 시작 지침에서 불러옴)
    if (!CW.tag && CW.allTags.length) { CW.tag = CW.allTags[0].id; CW.tagName = CW.allTags[0].name; }
    CW.mode = 'paste'; // v0.21: 기록 대화는 항목별·태그별 [AI 변환]에서(그 기록 원문으로), 프롬프트 메뉴에서는 글 붙여넣기
    openSheet((box) => { box.classList.add('wiz-sheet');
      box.style.width = 'min(1280px, 96vw)';
      CW.box = box;
      cwLoad().then(() => cwRender());
    });
  }
  async function cwLoad() {
    if (CW.mode !== 'record' || !CW.tag) return;
    const seq = ++CW.seq;
    const [w, v] = await Promise.all([rawCall('tag_work', CW.tag, CW.year), rawCall('tag_view', CW.tag, {})]);
    if (seq !== CW.seq) return;
    if (!w || !w.ok || !w.work) { toast((w && w.error) || '태그 작업을 열지 못했습니다(보관 학년도는 붙여넣기만 됩니다).', 6000); CW.mode = 'paste'; return; }
    CW.work = w.work; CW.trials = w.trials;
    CW.recs = (v && v.ok ? v.records : []).filter((x) => !x.closed && x.active && !x.gone);
    if (!CW.recs.some((x) => x.id === CW.rid)) CW.rid = (CW.recs.find((x) => x.kind === 'record') || CW.recs[0] || {}).id || null;
    const mine = CW.trials.filter((t) => t.record_id === CW.rid);
    if (!mine.some((t) => t.id === (CW.cur && CW.cur.id))) CW.cur = mine.length ? mine[mine.length - 1] : null;
  }
  const cwCands = () => (CW.mode === 'paste' ? CW.local : CW.trials.filter((t) => t.record_id === CW.rid));
  function cwRender() {
    const box = CW.box;
    if (!box || !box.isConnected) return;
    box.innerHTML = '';
    // 자료 고르기
    const modeSel = null; // v0.21: '태그 기록으로' 모드 없앰(글 붙여넣기만)
    const src = el('div', { class: 'cw-src' });
    if (CW.mode === 'record') {
      const tagSel = el('select', { 'aria-label': '태그', disabled: !!(CW.ctx && CW.ctx.tag), onchange: async (e) => { CW.tag = +e.target.value; CW.tagName = e.target.selectedOptions[0].textContent; CW.rid = null; CW.cur = null; await cwLoad(); cwRender(); } },
        CW.allTags.map((t) => el('option', { value: t.id, selected: t.id === CW.tag, text: t.name })));
      const recSel = el('select', { 'aria-label': '기록', onchange: (e) => { CW.rid = +e.target.value; const m = cwCands(); CW.cur = m.length ? m[m.length - 1] : null; cwRender(); } },
        CW.recs.map((x) => el('option', { value: x.id, selected: x.id === CW.rid, text: `${x.name}${x.seq ? ` / ${x.seq}회` : x.kind === 'existing' ? ' / 기존 완성문' : ''}${x.title ? ` / ${x.title}` : ''} — ${twShort(x.content, 28)}` })));
      src.append(el('label', { class: 'inline', style: 'margin:0' }, ['태그', tagSel]), el('label', { class: 'inline', style: 'margin:0' }, ['기록', recSel]));
      if (!CW.recs.length) src.appendChild(el('span', { class: 'warn-text', text: '이 태그에 고칠 수 있는 기록이 없습니다.' }));
    } else {
      const ta = el('textarea', { rows: 3, placeholder: '변환해 볼 학생 활동 글을 붙여넣으세요(저장하지 않음, 창을 닫으면 대화도 사라짐)', 'aria-label': '붙여넣을 글' });
      // 대화를 시작한 뒤에는 원문을 잠근다(보이는 원문 = AI에 가는 원문). 바꾸려면 [처음부터 새로]
      ta.value = CW.cur ? (CW.cur.orig || CW.paste) : CW.paste;
      ta.readOnly = !!CW.cur;
      if (CW.cur) ta.title = '대화 중에는 원문을 바꿀 수 없습니다. 다른 글로 하려면 아래 [처음부터 새로]를 누르세요.';
      ta.addEventListener('input', () => { CW.paste = ta.value; const b = CW.box && CW.box.querySelector('.cw-msg.src .cw-text'); if (b && !CW.cur) b.textContent = ta.value || '(아직 붙여 넣은 글이 없습니다)'; });
      src.appendChild(ta);
      if (CW.cur) src.appendChild(el('span', { class: 'muted small-note', text: '🔒 대화 중에는 원문을 바꿀 수 없습니다 — 다른 글로 하려면 [처음부터 새로]' }));
    }
    const rec = CW.mode === 'record' ? CW.recs.find((x) => x.id === CW.rid) : null;
    const original = rec ? (rec.original && rec.original !== rec.content ? rec.original : rec.content) : (CW.cur && CW.cur.orig) || CW.paste;
    // 대화(지금 고른 후보까지의 흐름)
    const chat = el('div', { class: 'cw-chat', role: 'log', 'aria-live': 'polite' });
    const bubble = (who, text, extra) => el('div', { class: `cw-msg ${who}` }, [who === 'me' ? null : el('div', { class: 'cw-who', text: who === 'ai' ? '🤖 AI' : '📄 보낸 자료(원문)' }), el('div', { class: 'cw-text', text }), extra || null]);
    chat.appendChild(bubble('src', original || (CW.mode === 'paste' ? '(아직 붙여 넣은 글이 없습니다)' : '(원문 없음)')));
    const cur = CW.cur;
    if (cur) {
      const all = cwCands();
      const byId = new Map(all.map((t) => [t.id, t]));
      const path = [];
      for (let t = cur; t; t = t.parent_id ? byId.get(t.parent_id) : null) path.unshift(t);
      const steps = cur.chain.steps;
      steps.forEach((s, i) => {
        const msg = i === 0 ? (s.request || '(시작 지침대로 써 줘)') : (s.request || '(지침을 고쳐 다시 써 줘)');
        const note = i === 0 && s.prompt ? el('div', { class: 'cw-note', text: `⚙ 시작 지침 사용: ${twShort(s.prompt, 60)}${s.example ? ' / 예시 있음' : ''}` })
          : i > 0 && s.prompt ? el('div', { class: 'cw-note', text: `⚙ 지침 전체를 고침: ${twShort(s.prompt, 60)}` }) : null;
        chat.appendChild(bubble('me', msg, note));
        const t = path.find((x) => x.chain.steps.length === i + 1);
        const turns = (cur.meta && cur.meta.turns) || cur.turns || [];
        const old = i < steps.length - 1 && turns.length === steps.length - 1 ? turns[i] : null; // 후보마다 저장한 앞 대화
        chat.appendChild(bubble('ai', t ? t.text : old || '(이 단계 결과는 후보 3칸에서 밀려나 보이지 않습니다)'));
      });
    } else {
      chat.appendChild(el('div', { class: 'cw-empty muted', text: '아래 칸에 하고 싶은 말을 쓰고 [보내기]를 누르면 대화가 시작됩니다. 결과를 보고 "더 짧게"처럼 이어서 말하면 됩니다. 정해 둔 프롬프트로 시작하려면 ⚙ 시작 지침에서 불러오세요.' }));
    }
    // 입력
    const model = el('select', { 'aria-label': '모델' }); fillModelSelect(model);
    const input = el('div', { class: 'cw-input' });
    const send = el('button', { type: 'button', class: 'primary ai-btn', text: '보내기' });
    if (!cur) {
      // 일반 AI 채팅처럼: 첫 메시지만 써서 시작(지침은 비어 있음). 필요하면 ⚙ 시작 지침에 기본 프롬프트 등을 불러옴
      const lib = el('select', { 'aria-label': '프롬프트 불러오기' }, [el('option', { value: '', text: '시작 프롬프트 불러오기…' }), ...promptOpts(CW.lib, { tagName: CW.tagName })]);
      const pr = el('textarea', { rows: 7, placeholder: '비워 두면 일반 대화처럼 시작합니다. 위에서 기본 프롬프트 등을 불러올 수 있습니다.', 'aria-label': '시작 지침' });
      pr.value = CW.firstPrompt != null ? CW.firstPrompt : '';
      pr.addEventListener('input', () => { CW.firstPrompt = pr.value; sysSum.textContent = sysLabel(); });
      const sysLabel = () => (pr.value.trim() ? `⚙ 시작 지침 사용 중(${pr.value.trim().length}자)` : '⚙ 시작 지침(선택) — 지금은 비어 있음');
      const sysSum = el('summary', { text: sysLabel() });
      lib.addEventListener('change', () => { const p = (CW.lib || []).find((x) => x.id === lib.value); if (p) { pr.value = p.prompt; CW.firstPrompt = p.prompt; CW.firstEx = p.example || ''; sysSum.textContent = sysLabel(); sys.open = true; } lib.value = ''; });
      const sys = el('details', { class: 'cw-sys', open: !!(CW.firstPrompt || '').trim() }, [sysSum, el('div', { class: 'tw-row' }, [el('span', { class: 'spacer' }), lib]), pr]);
      const rq = el('textarea', { rows: 3, class: 'cw-compose', placeholder: CW.mode === 'record' ? '메시지를 입력하세요. 예) 이 기록을 과목 세특 문장으로 바꿔 줘' : '메시지를 입력하세요. 예) 위에 붙여넣은 글을 생기부 문장으로 바꿔 줘', 'aria-label': '첫 메시지' });
      rq.value = CW.firstMsg || '';
      rq.addEventListener('input', () => { CW.firstMsg = rq.value; });
      rq.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send.click(); });
      const srcPick = CW.mode === 'record' && rec && rec.original && rec.original !== rec.content
        ? el('label', { class: 'inline', style: 'margin:0' }, [el('input', { type: 'checkbox', checked: CW.useCurrent, onchange: (e) => { CW.useCurrent = e.target.checked; } }), '처음 원문 대신 지금 기록 내용 보내기']) : null;
      addTo(input, sys, rq, srcPick);
      send.addEventListener('click', () => {
        if (!pr.value.trim() && !rq.value.trim()) { toast('메시지를 입력하세요.'); rq.focus(); return; }
        cwSend({ src: CW.useCurrent ? 'current' : 'original', steps: [{ prompt: pr.value, example: CW.firstEx || '', request: rq.value.trim() }] }, null, model, send);
      });
      setTimeout(() => rq.focus(), 30);
    } else {
      const rq = el('textarea', { rows: 2, placeholder: '결과를 보고 요구할 것을 쓰세요. 예) 더 짧게, 탐구 과정을 더 살리고 마지막 문장은 빼기', 'aria-label': '이어서 요구' });
      const eff = [...cur.chain.steps].reverse().find((x) => x.prompt) || cur.chain.steps[0];
      const fp = el('textarea', { rows: 6 }); fp.value = eff.prompt;
      const tools = contSrcTools(rq, () => [...box.querySelectorAll('.cw-msg.src .cw-text')]);
      rq.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send.click(); });
      input.append(rq, tools.el, el('details', {}, [el('summary', { text: '지침 전체 고치기(선택)' }), fp]));
      send.addEventListener('click', () => {
        const changed = fp.value.trim() && fp.value.trim() !== eff.prompt.trim();
        if (!rq.value.trim() && !changed) { toast('요구할 것을 적어 주세요.'); rq.focus(); return; }
        cwSend({ src: cur.chain.src, steps: [...cur.chain.steps, { prompt: changed ? fp.value : '', example: '', request: rq.value.trim(), ...tools.flags() }] }, cur, model, send);
      });
      setTimeout(() => rq.focus(), 30);
    }
    input.appendChild(el('div', { class: 'tw-row' }, [el('label', { class: 'inline', style: 'margin:0' }, ['모델', model]),
      cur ? el('button', { type: 'button', class: 'small', text: '처음부터 새로', title: '지침부터 다시 시작합니다(지금 후보는 남아 있음)', onclick: () => { CW.cur = null; cwRender(); } }) : null,
      el('span', { class: 'spacer' }), el('span', { class: 'muted', text: cur ? 'Ctrl+Enter로 보내기' : '' }), send]));
    // 후보 3칸
    const cands = el('div', { class: 'cw-cands' }, [el('div', { class: 'col-label ai-title', text: `결과 후보 ${cwCands().length}/3 — 골라서 그 지점부터 이어 갑니다` })]);
    cwCands().slice().reverse().forEach((t) => cands.appendChild(el('div', { class: 'cw-cand' + (cur && cur.id === t.id ? ' on' : '') + (t.locked ? ' locked' : '') }, [
      el('div', { class: 'tw-row' }, [el('b', { text: `${t.chain.steps.length}단계` }), el('span', { class: 'muted', text: t.created_at ? t.created_at.slice(5, 16) : '' }), el('span', { class: 'spacer' }),
        CW.mode === 'record' ? el('button', { type: 'button', class: 'small', text: t.locked ? '🔒' : '🔓', title: '잠그면 새 결과가 생겨도 지워지지 않습니다', onclick: async () => { if (await mutate('tag_cand_lock', t.id, !t.locked, CW.year)) { t.locked = !t.locked; cwRender(); } } })
          : el('button', { type: 'button', class: 'small', text: t.locked ? '🔒' : '🔓', onclick: () => { t.locked = !t.locked; cwRender(); } })]),
      el('div', { class: 'cw-cand-text', text: twShort(t.text, 160) }),
      CW.ctx && CW.ctx.rec && CW.ctx.rec.rid ? el('button', { type: 'button', class: 'small', disabled: !!t.putRec, text: t.putRec ? '✔ 기록 결과에 넣음' : '이 기록 결과에 넣기', title: `${CW.ctx.rec.label} 기록의 결과 묶음 맨 위에 이 결과를 더합니다(확정은 따로)`,
        onclick: async (e) => { const btn = e.currentTarget; btn.disabled = true; if (await mutate('save_chat_result', CW.ctx.rec.rid, t.text, { model: t.model || '', prompt_name: '💬 대화(마법사)' })) { t.putRec = true; btn.textContent = '✔ 기록 결과에 넣음'; toast('기록의 결과 묶음 맨 위에 넣었습니다. 확정은 항목별 기록에서 합니다.'); } else btn.disabled = false; } }) : null,
      CW.ctx && CW.ctx.rec && !CW.ctx.rec.tag ? el('button', { type: 'button', class: 'small', text: '이 결과를 최종안으로', title: `${CW.ctx.rec.label}의 최종안에 이 결과 전체를 넣습니다`, onclick: () => putFinalText(CW.ctx.rec, t.text) }) : null,
      el('button', { type: 'button', class: 'small' + (cur && cur.id === t.id ? ' primary' : ''), text: cur && cur.id === t.id ? '지금 이어 가는 중' : '여기서 이어 가기', onclick: () => { CW.cur = t; cwRender(); } })])));
    box.append(
      el('div', { class: 'sheet-head' }, [el('h2', { text: '💬 프롬프트 마법사 Chat' }), modeSel, el('span', { class: 'spacer' }),
        el('button', { type: 'button', class: 'primary', disabled: !cur, title: cur ? '지금 이어 가는 후보까지의 대화를 프롬프트 하나로 정리하고, 같은 원문으로 다시 변환해 같은 결과가 나오는지 검증합니다' : '먼저 대화를 시작하세요', text: '🧪 대화 내용 스킬화', onclick: () => cwCompose(model) })]),
      el('div', { class: 'cw-tip' }, ['💡 원하는 결과가 나올 때까지 대화로 고치세요. 마음에 들면 ', el('b', { text: '[🧪 대화 내용 스킬화]' }),
        '로 지금까지의 대화를 프롬프트 하나로 정리해 저장하세요. ', CW.ctx && CW.ctx.rec ? '저장하면 [다른 학생에게도 적용] 창이 열려 나머지 기록에 한꺼번에 적용할 수 있습니다.' : '저장한 프롬프트는 [AI 변환] 확인 창에서 골라 다른 학생에게 적용합니다.',
        el('div', { class: 'cw-tip-warn', text: '⚠ 이어 고칠 때마다 처음부터 지금까지의 대화 전체를 AI에 다시 보냅니다. 대화가 길어질수록 한 번에 쓰는 토큰(비용)이 큰 폭으로 늘어나니, 몇 번 고쳐 방향이 잡히면 스킬화하세요.' })]),
      el('div', { class: 'sheet-body cw-body' }, [el('div', { class: 'cw-main' }, [src, chat, input]), cands]),
      el('div', { class: 'sheet-foot' }, [el('span', { class: 'muted', text: CW.mode === 'record' ? '이 대화의 결과는 태그 AI 변환 ① 프롬프트 적용 시험의 후보와 같습니다(거기서 [✔ 확정] 가능).' : '붙여넣은 글로 한 대화는 저장하지 않습니다.' }),
        el('span', { class: 'spacer' }), el('button', { type: 'button', text: '닫기', onclick: () => cwClose() })]));
    chat.scrollTop = chat.scrollHeight;
  }
  async function cwClose() {
    closeSheet();
    if (CW.ctx && CW.ctx.tag && TW.open) { await twLoad(); twRender(); }
    if (CW.ctx && CW.ctx.rec && CW.ctx.rec.tag) { if (TV.tag) renderTagView(true); } else if (CW.ctx && CW.ctx.rec && R.sno) loadStudent(true);
  }
  async function cwSend(chain, parent, model, btn) {
    if (!(chain.steps[0].prompt || '').trim() && !(chain.steps[0].request || '').trim()) { toast('메시지를 입력하세요.'); return; }
    if (!(await aiAsk(parent ? '이어서 고치기' : '대화 시작', [['자료', CW.mode === 'record' ? `'${CW.tagName}' 태그 기록` : '붙여넣은 글'], ['모델', model], ['AI 호출', '1번'],
      ...(parent ? [['보내는 글', `처음부터 대화 ${chain.steps.length}단계 전체(길어질수록 토큰이 크게 늘어남)`]] : [])], 'cw'))) return;
    if (CW.mode === 'record') {
      if (!CW.rid) { toast('기록을 고르세요.'); return; }
      const out = await busyRun(btn, `cw${CW.rid}`, () => aiRun({ title: parent ? '이어서 고치기' : '대화 시작', skipConfirm: true,
        jobs: [{ label: CW.tagName, run: () => api.tag_trial_run(CW.work.id, CW.rid, chain, parent ? parent.id : null, model.value, CW.year) }] }));
      if (!out || !out.done) return;
      if (out.results[0].dropped) toast('잠기지 않은 가장 오래된 후보를 지웠습니다.');
      await cwLoad();
      const nid = out.results[0].id;
      CW.cur = CW.trials.find((t) => t.id === nid) || CW.cur;
      cwRender();
      return;
    }
    const text = parent ? parent.text : CW.paste;
    if (!text.trim()) { toast('변환해 볼 글을 붙여넣으세요.'); return; }
    if (!parent && CW.local.length >= 3 && CW.local.every((t) => t.locked)) { toast('후보 3칸이 모두 잠겨 있습니다.'); return; }
    const turns = parent ? [...(parent.turns || []), parent.text] : []; // 대화 누적: 앞 결과들을 차례대로
    const out = await busyRun(btn, 'cwpaste', () => aiRun({ title: parent ? '이어서 고치기' : '대화 시작', skipConfirm: true,
      jobs: [{ label: '붙여넣은 글', run: () => api.prompt_chat_free(chain, text, model.value, parent ? parent.orig : CW.paste, turns) }] }));
    if (!out || !out.done) return;
    const t = { id: `L${Date.now()}`, parent_id: parent ? parent.id : null, orig: parent ? parent.orig : CW.paste, turns, chain, text: out.results[0].text, model: modelName(model), locked: false, created_at: localStamp() };
    CW.local.push(t);
    while (CW.local.length > 3) { const i = CW.local.findIndex((x) => !x.locked && x !== t); if (i < 0) break; CW.local.splice(i, 1); }
    CW.cur = t;
    cwRender();
  }
  // [프롬프트 제작]: 대화를 종합한 프롬프트 → 확인·고치기 → 이름 정해 저장
  async function cwCompose(model) {
    const cur = CW.cur;
    if (!cur) return;
    if (CW.mode === 'paste' && cur.chain.steps.length > 1 && !CW.plainCompose) { // 붙여넣은 글 대화도 스킬화 + 같은 원문 검증(목록에 저장)
      openSkillSheet({ free: { chain: cur.chain, src: cur.orig || CW.paste, turns: cur.turns || null }, label: CW.ctx && CW.ctx.rec ? CW.ctx.rec.label : '붙여넣은 글',
        saved: CW.ctx && CW.ctx.rec ? (id, name) => openRecBulk(CW.ctx.rec, id, name) : null, target: cur.text, chainText: twChainText(cur.chain),
        plainLabel: '검증 없이 프롬프트만 만들기', plainTitle: '대화 과정만 종합해 프롬프트를 만듭니다(같은 원문 검증 없음)',
        plain: async () => { CW.plainCompose = true; try { await cwCompose(model); } finally { CW.plainCompose = false; } } });
      return;
    }
    if (CW.mode === 'record' && twReplaySteps(cur.chain).length > 1 && !CW.plainCompose) { // 태그 기록 대화: 스킬화 + 같은 원문 검증
      const rec = CW.recs.find((x) => x.id === CW.rid);
      openSkillSheet({ cid: cur.id, year: CW.year, tagId: CW.tag, tagName: CW.tagName, label: rec ? twRecLabel(rec) : CW.tagName,
        target: cur.edited !== null && cur.edited !== undefined ? cur.edited : cur.text, chainText: twChainText(cur.chain),
        plainLabel: '검증 없이 프롬프트만 만들기', plainTitle: '예전처럼 대화 과정만 종합해 프롬프트를 만듭니다(같은 원문 검증 없음)',
        plain: async () => { CW.plainCompose = true; try { await cwCompose(model); } finally { CW.plainCompose = false; } },
        after: (r) => twAfterConfirm(r, CW.tag) });
      return;
    }
    if (!(await aiAsk('프롬프트 제작', [['재료', `대화 ${cur.chain.steps.length}단계`], ['모델', model], ['AI 호출', '1번']]))) return;
    const out = await aiRun({ title: '프롬프트 제작', skipConfirm: true, jobs: [{ label: '대화 종합', run: () => api.prompt_compose(cur.chain, model.value) }] });
    if (!out || !out.done) return;
    const rc = CW.mode === 'paste' && CW.ctx && CW.ctx.rec ? CW.ctx.rec : null;
    const pid = await promptSaveSheet(out.results[0].text, cur.chain.steps[0].example || '', '대화', CW.mode === 'record' ? CW.tagName : '',
      `${CW.tagName || (CW.ctx && CW.ctx.rec ? CW.ctx.rec.label : '대화')} 프롬프트`, CW.ctx && CW.ctx.rec ? recUseFor(CW.ctx.rec) : (CW.ctx && TW.open));
    if (pid && rc) openRecBulk(rc, pid, '');
  }
  // 마법사 결과 저장 창(대화·양식 공용): 내용 고치기, 이름, 쓴 태그 기록, 태그 화면이면 바로 쓰기
  function promptSaveSheet(text, example, made, tagName, defName, canUse, alt) {
    return new Promise((resolve) => openSheet((box) => { box.classList.add('wiz-sheet');
      box.style.width = 'min(980px, 94vw)';
      const ta = el('textarea', { class: 'wiz-preview', 'aria-label': '만든 프롬프트' }); ta.value = text;
      const ex = el('textarea', { rows: 3, placeholder: '(선택) 예시' }); ex.value = example || '';
      const nameIn = el('input', { type: 'text', maxlength: 60, value: defName || '' });
      const use = canUse ? el('input', { type: 'checkbox', checked: true }) : null;
      const useLabel = canUse && canUse.label ? canUse.label : '이 태그 AI 변환 프롬프트로 바로 쓰기';
      const altBox = alt ? el('details', {}, [el('summary', { text: alt.label }), el('div', { class: 'cmp-text', style: 'max-height:30vh;overflow:auto', text: alt.text }),
        el('button', { type: 'button', class: 'small', text: '이 글로 바꾸기', onclick: () => { ta.value = alt.text; } })]) : null;
      box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: `🧩 완성된 프롬프트 (${made})` }), el('span', { class: 'muted', text: '저장 전에 고칠 수 있습니다.' })]),
        el('div', { class: 'sheet-body' }, [ta, altBox, el('div', { class: 'col-label', text: '예시 (선택)' }), ex,
          tagName ? el('p', { class: 'hint', text: `저장하면 '${tagName}' 태그에서 쓴 프롬프트로 표시됩니다.` }) : null]),
        el('div', { class: 'sheet-foot' }, [el('label', { class: 'inline', style: 'margin:0' }, ['이름', nameIn]),
          use ? el('label', { class: 'inline', style: 'margin:0' }, [use, useLabel]) : null,
          el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: () => { closeSheet(); resolve(null); } }),
          el('button', { type: 'button', class: 'primary', text: '프롬프트 목록에 저장', onclick: async () => {
            const name = nameIn.value.trim();
            if (!name) { toast('이름을 적어 주세요.'); nameIn.focus(); return; }
            if (!ta.value.trim()) { toast('프롬프트가 비어 있습니다.'); return; }
            const r = await mutate('prompt_save', { name, prompt: ta.value, example: ex.value, made, tags: tagName ? [tagName] : [] });
            if (!r) return;
            closeSheet();
            TW.lib = null; P.id = r.id;
            if (use && use.checked && canUse.apply) await canUse.apply(r.id, name);
            else if (use && use.checked && TW.work) {
              TW.work.draft = { prompt: ta.value, example: ex.value, lib_id: r.id, lib_name: name };
              twDraftChanged(); await twFlush();
              const l = await rawCall('prompt_list'); TW.lib = l && l.ok ? l.prompts : null;
              TW.step = 'trial'; await twLoad(); twRender();
            }
            if ($('prList') && document.querySelector('[data-panel-content=prompts]:not([hidden])')) renderPrompts();
            toast(`'${name}' 프롬프트를 저장했습니다.${use && use.checked ? (canUse.apply ? ` ${canUse.done || '바로 쓰도록 골라 두었습니다.'}` : ' 이 태그 AI 변환의 시작 프롬프트로 넣었습니다.') : ''}`, 5000);
            resolve(r.id);
          } })]));
      setTimeout(() => nameIn.select(), 50);
    }));
  }

  async function openPromptWizard(ctx) {
    const r0 = await call('prompt_wizard_spec');
    if (!r0) return;
    const spec = r0.spec;
    openSheet((box) => { box.classList.add('wiz-sheet');
      box.style.width = 'min(1280px, 96vw)';
      const preview = el('textarea', { class: 'wiz-preview', readonly: true });
      const nameIn = el('input', { type: 'text', maxlength: 60, placeholder: '예: 수학 세특 / 짧게', value: '' });
      const exIn = el('textarea', { rows: 3, placeholder: '(선택) 원하는 결과 모양의 생기부 문장. AI가 문체·형식을 따릅니다.' });
      const wizModel = el('select', { 'aria-label': '모델' }); fillModelSelect(wizModel);
      const refresh = debounce(async () => { const r = await call('prompt_wizard_build', spec); if (r) preview.value = r.text; }, 250);
      const txt = (key, ph) => el('input', { type: 'text', value: spec[key] || '', placeholder: ph || '', oninput: (e) => { spec[key] = e.target.value; refresh(); } });
      const chk = (key, label) => el('label', { class: 'wiz-chk' }, [el('input', { type: 'checkbox', checked: !!spec[key], onchange: (e) => { spec[key] = e.target.checked; refresh(); } }), label]);
      const lineList = (key) => {
        const wrap = el('div', { class: 'wiz-lines' });
        const draw = () => {
          wrap.innerHTML = '';
          spec[key].forEach((x, i) => wrap.appendChild(el('div', { class: 'wiz-line' + (x.on ? '' : ' off') }, [
            el('input', { type: 'checkbox', checked: !!x.on, title: '넣기/빼기', onchange: (e) => { x.on = e.target.checked; draw(); refresh(); } }),
            el('input', { type: 'text', value: x.text, oninput: (e) => { x.text = e.target.value; refresh(); } }),
            el('button', { type: 'button', class: 'link danger-text', text: '지우기', onclick: () => { spec[key].splice(i, 1); draw(); refresh(); } })])));
          wrap.appendChild(el('button', { type: 'button', class: 'small', text: '+ 줄 추가', onclick: () => { spec[key].push({ text: '', on: true }); draw(); refresh(); const ins = wrap.querySelectorAll('.wiz-line input[type=text]'); if (ins.length) ins[ins.length - 1].focus(); } }));
        };
        draw();
        return wrap;
      };
      const pairBox = el('div', { class: 'wiz-lines' });
      const drawPairs = () => {
        pairBox.innerHTML = '';
        spec.pairs.forEach((p, i) => pairBox.appendChild(el('div', { class: 'wiz-pair' }, [
          el('label', {}, ['틀린 예', el('input', { type: 'text', value: p.wrong, oninput: (e) => { p.wrong = e.target.value; refresh(); } })]),
          el('label', {}, ['옳은 예', el('input', { type: 'text', value: p.right, oninput: (e) => { p.right = e.target.value; refresh(); } })]),
          el('button', { type: 'button', class: 'link danger-text', text: '지우기', onclick: () => { spec.pairs.splice(i, 1); drawPairs(); refresh(); } })])));
        pairBox.appendChild(el('button', { type: 'button', class: 'small', text: '+ 예시 쌍 추가', onclick: () => { spec.pairs.push({ wrong: '', right: '' }); drawPairs(); refresh(); } }));
      };
      drawPairs();
      const sec = (n, title, hint, ...kids) => el('details', { class: 'wiz-sec', open: n <= 2 }, [el('summary', {}, [el('b', { text: `${n}. ${title}` }), hint ? el('span', { class: 'muted', text: ` — ${hint}` }) : null]), ...kids]);
      const itemSel = el('select', { onchange: (e) => { spec.item = e.target.value; refresh(); } }, [el('option', { value: '', text: '(항목 지정 안 함)' }), ...r0.items.map((x) => el('option', { value: x, text: x }))]);
      const outSel = el('div', { class: 'segmented' });
      const drawOut = () => {
        outSel.innerHTML = '';
        [['opinion', '본문 + 교사 의견(이어서 한 문단)'], ['single', '본문 한 문단만']].forEach(([v, t]) => outSel.appendChild(el('button', { type: 'button', class: 'seg' + (spec.output === v ? ' active' : ''), text: t, onclick: () => { spec.output = v; drawOut(); refresh(); } })));
      };
      drawOut();
      const left = el('div', { class: 'wiz-form' }, [
        sec(1, '역할', '누가 무엇을 쓰는지', el('div', { class: 'map-row' }, [el('label', {}, ['학교급', txt('school', '고등학교')]), el('label', {}, ['과목', txt('subject', '(선택) 예: 수학')]), el('label', {}, ['항목', itemSel])])),
        sec(2, '입력 자료', 'AI에 주는 학생 자료가 무엇인지', el('label', {}, ['자료 설명', txt('material', '예: 수행평가 자료 및 교사 의견')])),
        sec(3, '시점과 문체', '체크를 끄면 빠집니다', lineList('style')),
        sec(4, '내용', '무엇을 중심으로 쓸지', lineList('content')),
        sec(5, '쓰지 않는 것', '', chk('banned_personal', '학생 이름·번호 등 개인정보'), el('label', {}, ['쓰지 않을 단어(쉼표로 구분)', txt('banned_words')]), lineList('banned_extra'), chk('no_preface', '글 앞뒤 머리말·설명 쓰지 않기')),
        sec(6, '틀린/옳은 예시', '관찰자 시점으로 끝맺는 예', pairBox, chk('pair_note', '예시 뒤에 "학생이 한 일로 끝나게" 설명 넣기')),
        sec(7, '출력 형태', '', outSel, el('label', {}, ['교사 의견 문장 수', txt('opinion_n', '2~3')])),
        sec(8, '마지막 점검', '', chk('recheck', '최종 재검토 단계'), chk('compare', '예시와 비교(점수는 출력하지 않음)')),
        sec(9, '그 밖의 지침', '(선택) 직접 더할 규칙', lineList('extra')),
      ]);
      box.append(
        el('div', { class: 'sheet-head' }, [el('h2', { text: '📋 프롬프트 마법사 Form' }), el('span', { class: 'muted', text: '왼쪽 칸을 채우고 [✧ AI로 정교하게 만들기]를 누르면, 기본 프롬프트를 참고해 AI가 완성된 프롬프트로 씁니다. 오른쪽은 칸을 이어 붙인 미리보기입니다.' })]),
        el('div', { class: 'sheet-body wiz-body' }, [left, el('div', { class: 'wiz-right' }, [el('div', { class: 'col-label', text: '칸을 이어 붙인 미리보기(AI가 이것을 바탕으로 다듬음)' }), preview,
          el('div', { class: 'col-label', text: '예시 (선택)' }), exIn, el('p', { class: 'hint', text: r0.note })])]),
        el('div', { class: 'sheet-foot' }, [el('label', { class: 'inline foot-field' }, ['이름', nameIn]), el('label', { class: 'inline foot-field foot-gap' }, ['모델', wizModel]), el('span', { class: 'spacer' }),
          el('button', { type: 'button', text: '취소', onclick: closeSheet }),
          el('button', { type: 'button', class: 'primary ai-btn', text: 'AI로 정교하게 만들기', onclick: async () => {
            const name = nameIn.value.trim() || `${ctx && ctx.tagName ? ctx.tagName : spec.subject || '양식'} 프롬프트`;
            const ex = exIn.value;
            if (!(await aiAsk('프롬프트 만들기(양식)', [['재료', '양식 칸 내용'], ['모델', wizModel], ['AI 호출', '1번']]))) return;
            const out = await aiRun({ title: '프롬프트 만들기(양식)', skipConfirm: true, jobs: [{ label: '양식 → 프롬프트', run: () => api.prompt_form_ai(spec, wizModel.value) }] });
            if (!out || !out.done) return;
            const res = out.results[0];
            closeSheet();
            const id = await promptSaveSheet(res.text, ex, '양식', ctx && ctx.tag ? ctx.tagName : '', name, ctx && ctx.rec ? recUseFor(ctx.rec) : !!(ctx && ctx.tag && TW.open), { label: '칸만 이어 붙인 글 보기(AI 다듬기 전)', text: res.assembled });
            if (id && !ctx) { P.id = id; await renderPrompts(); }
            if (id && ctx && ctx.rec) openRecBulk(ctx.rec, id, name);
          } })]));
      refresh();
    });
  }
  async function newPrompt(copyOf) {
    await flushPending();
    const src = copyOf ? P.data.prompts.find((x) => x.id === copyOf) : null;
    const r = await mutate('prompt_save', src ? { name: `${src.name} 복사본`.slice(0, 60), prompt: src.prompt, example: src.example } : { name: '새 프롬프트', prompt: '', example: '' });
    if (!r) return;
    P.id = r.id;
    await renderPrompts();
    $('prName').focus(); $('prName').select();
  }

  // =====================================================================
  // v0.3: 자료 Inbox — ① 가져오기 → ② 학생 매칭 → ③ AI 정제(선택) → ④ 보내기 검토
  // =====================================================================
  const IB = { list: [], bid: null, view: null, raw: null, opts: null, preview: [], onlyPending: false, sel: new Set(), stop: false };
  const STAGE_NAME = { import: '① 가져오기', match: '② 매칭 대기', refine: '③ 정제', review: '④ 보내기 대기', sent: '✔ 보냄' };
  const ST_CHIP = { confirmed: '✔ 확정', suggested: '추천', none: '! 확인 필요', excluded: '제외' };
  let returnTo = null; // 명렬 등록하러 갔다가 돌아올 곳

  async function refreshInboxBadge() {
    if (!ys.year) return;
    const r = await api.inbox_list();
    if (!r || !r.ok) return;
    IB.list = r.batches;
    const n = r.batches.filter((b) => b.stage !== 'sent').length;
    $('ibBadge').hidden = !n;
    $('ibBadge').textContent = n;
  }
  async function renderInbox() {
    if (!(await loadSlots())) return;
    await refreshInboxBadge();
    renderInboxList();
    if (IB.bid && IB.list.find((b) => b.id === IB.bid)) await loadBatch();
    else { IB.bid = null; renderInboxEmpty(); }
  }
  function slotLabel(gid, item) {
    const s = R.slots.find((x) => x.group_id === gid && x.item === item);
    return s ? s.label : '(담당 없음)';
  }
  function renderInboxList() {
    return keepScrollAt($('ibList'), 'list', renderInboxListNow);
  }
  function renderInboxListNow() {
    const box = $('ibList');
    box.innerHTML = '';
    box.appendChild(el('button', { type: 'button', class: 'primary edit-only', style: 'width:100%;margin-bottom:10px', text: '+ 새 자료 묶음', onclick: newBatch }));
    const item = (b) => el('button', { type: 'button', class: 'ib-item' + (b.id === IB.bid ? ' active' : ''), ...(b.item ? { 'data-item': b.item } : {}), onclick: () => { IB.bid = b.id; IB.raw = null; IB.sel.clear(); renderInboxList(); loadBatch(); } }, [
      el('span', { class: 't', text: b.title }),
      el('span', { class: 's', text: slotLabel(b.group_id, b.item) }),
      el('span', { class: 's' }, [el('span', { class: 'stage-chip' + (b.stage === 'sent' ? ' sent' : ''), 'data-stage': b.stage, stepText: b.stage === 'sent' ? (b.rounds > 1 ? `5 ✔ 보냄 ${b.rounds}회` : '5 ✔ 보냄') : STAGE_NAME[b.stage] }),
        b.stage === 'sent' ? ` ${b.sent_summary}` : `${b.n ? ` 새 자료 ${b.n}건${b.pending ? ` / 확인 필요 ${b.pending}` : ''}` : ''}${b.n_sent ? ` / 보낸 ${b.n_sent}건` : ''}`]),
      b.sent_at ? el('span', { class: 's when', text: b.sent_at }) : null,
    ]);
    if (!IB.list.length) box.appendChild(el('p', { class: 'hint', text: '묶음이 없습니다. 학습지·엑셀 자료를 [+ 새 자료 묶음]으로 가져오세요.' }));
    IB.list.forEach((b) => box.appendChild(item(b)));
  }
  // 어디서 하면 좋을까요? — Inbox·항목별 기록·태그별 기록의 역할 안내(메인은 펼침, 묶음 화면은 접힌 한 줄)
  function ibGuide(folded) {
    const goRec = () => { if (!R.slot && R.slots.length) R.slot = R.slots[0]; showPanel('records'); };
    const t = (icon, title) => el('div', { class: 'ib-guide-t' }, [el('span', { class: 'ib-ico', text: icon }), el('span', { text: title })]);
    const recBtn = el('button', { type: 'button', text: '항목별 기록 ↗', onclick: goRec });
    const tagBtn = el('button', { type: 'button', text: '태그별 기록 ↗', onclick: () => showPanel('tagrec') });
    if (folded) {
      const card = (icon, title, desc, btn) => el('div', { class: 'ib-guide-card' }, [t(icon, title), el('p', { text: desc }), btn]);
      const cards = el('div', { class: 'ib-guide-cards' }, [
        card('📥', '여러 학생 자료 나눠 넣기', '여러 학생 자료를 받아 학생별 / 항목별로 나눠 보냅니다. 한 학생의 한 항목만 넣어도 됩니다.',
          el('button', { type: 'button', class: 'primary edit-only', text: '+ 새 자료 묶음', onclick: newBatch })),
        card('📝', '한 학생씩 기록', '한 학생의 기록을 넣고 다듬을 때는 항목별 기록에서 합니다.', recBtn),
        card('🏷️', '같은 종류 자료를 한 번에 AI 변환', '여러 학생의 같은 종류 자료에 태그를 달면, 태그별 기록에서 한 번에 AI로 변환합니다.', tagBtn),
      ]);
      const d = el('details', { class: 'ib-guide folded', open: localStorage.getItem('sgb_ib_guide_open') === '1' },
        [el('summary', { text: '💡 어디서 하면 좋을까요? — Inbox는 여러 학생 자료 나눠 넣기, 한 학생씩은 항목별 기록, 같은 종류 일괄 AI 변환은 태그별 기록' }), cards]);
      d.addEventListener('toggle', () => { try { localStorage.setItem('sgb_ib_guide_open', d.open ? '1' : '0'); } catch (e) { /* 무시 */ } });
      return d;
    }
    // 첫 화면: Inbox 카드는 가로 전체(여기서 할 수 있는 일), 다른 두 곳은 아래 반반으로 짧게
    const can = [['📋', '엑셀 붙여넣기 / xlsx 가져오기'], ['📠', '스캔 PDF 글자 읽기(OCR)'], ['📑', '나이스 파일 / 행발 누가기록 자동 인식'], ['📄', '한 문서 → 여러 학생(모둠 보고서)'],
      ['👥', '학생 자동 매칭'], ['✨', 'AI 정제(선택)'], ['🏷️', '태그 붙여 항목에 보내기'], ['➕', '같은 묶음에 더 넣기(회차)']];
    const main = el('div', { class: 'ib-guide-card ib-guide-main' }, [
      el('div', { class: 'ib-guide-main-head' }, [t('📥', '여러 학생 자료 나눠 넣기'), el('span', { class: 'spacer' }),
        el('button', { type: 'button', class: 'primary edit-only', text: '+ 새 자료 묶음', onclick: newBatch })]),
      el('p', { text: '여러 학생 자료를 받아 학생별 / 항목별로 나눠 보냅니다. 한 학생의 한 항목만 넣어도 됩니다.' }),
      el('ul', { class: 'ib-can' }, can.map(([i, x]) => el('li', {}, [el('span', { class: 'ib-ico', text: i }), el('span', { text: x })])))]);
    const side = (icon, title, desc, btn) => el('div', { class: 'ib-guide-card ib-guide-side' }, [el('div', { class: 'ib-side-text' }, [t(icon, title), el('p', { text: desc })]), btn]);
    return el('div', { class: 'ib-guide' }, [main, el('div', { class: 'ib-guide-sides' }, [
      side('📝', '한 학생씩 기록', '한 학생의 기록을 넣고 다듬을 때', recBtn),
      side('🏷️', '같은 종류 자료를 한 번에 AI 변환', '태그를 단 여러 학생 자료를 한 번에', tagBtn)])]);
  }
  function renderInboxEmpty() {
    const m = $('ibMain');
    m.innerHTML = '';
    m.append(el('div', { class: 'ib-home' }, [
      el('div', { class: 'ib-home-head' }, [el('h2', { text: '📥 자료 Inbox' })]),
      ibGuide(false),
      el('div', { class: 'ib-flow', id: 'ibFlow' }, [el('h3', { text: '전체 흐름 — 자료 넣기부터 내보내기까지' })])]));
    putSvg($('ibFlow'), 'ib_flow.svg');
  }
  // 순서도(Codex 그림)는 글꼴·색 변수를 받도록 SVG를 그대로 붙인다(앱 안 파일이라 믿을 수 있음)
  const svgCache = {};
  function putSvg(box, file) {
    if (!box || box.querySelector('svg')) return;
    (svgCache[file] ? Promise.resolve(svgCache[file]) : fetch(file).then((r) => (r.ok ? r.text() : '')).catch(() => ''))
      .then((t) => { svgCache[file] = t; if (t && box.isConnected && !box.querySelector('svg')) box.insertAdjacentHTML('beforeend', t); });
  }
  function slotSelect(current, onlyGroup) {
    const s = el('select', {});
    R.slots.filter((x) => !onlyGroup || x.group_id === onlyGroup).forEach((x) => s.appendChild(el('option', { value: slotKey(x), text: x.label + (x.total ? '' : ' (명렬 없음)'), selected: current === slotKey(x) })));
    return s;
  }
  function newBatch() {
    if (!R.slots.length) { alertBox('담당이 없습니다. 명렬 / 담당 관리에서 먼저 추가하세요.'); return; }
    openSheet((box) => {
      box.style.height = 'auto';
      box.style.width = 'min(560px, 92vw)';
      const title = el('input', { type: 'text', placeholder: '예: 1학기 진로 학습지, 독서 기록' });
      const slot = slotSelect(R.slot ? slotKey(R.slot) : null);
      box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: '새 자료 묶음' })]),
        el('label', { text: '묶음 이름' }), title,
        el('label', { text: '대상 명렬 / 보낼 항목' }), slot,
        el('p', { class: 'hint', text: '먼저 정해 두면 매칭 후보가 그 명렬로 좁혀지고, 정제 지침도 그 항목의 지침을 씁니다. 보내기 전에 바꿀 수 있습니다.' }),
        el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: closeSheet }),
          el('button', { type: 'button', class: 'primary', text: '만들기', onclick: async () => {
            const [gid, item] = slot.value.split(':');
            const r = await mutate('inbox_create', title.value, +gid, item);
            if (!r) return;
            closeSheet();
            IB.bid = r.id;
            IB.raw = null;
            await renderInbox();
          } })]));
      setTimeout(() => title.focus(), 50);
    });
  }
  let batchReq = 0;
  async function loadBatch() {
    const req = ++batchReq;
    const bid = IB.bid;
    const r = await call('inbox_view', bid);
    if (!r || req !== batchReq || bid !== IB.bid) return;
    r.sentRows = r.rows.filter((x) => x.state === 'sent');
    r.rows = r.rows.filter((x) => x.state !== 'sent');
    IB.view = r;
    { const t = await rawCall('tags'); IB.tags = t && t.ok ? t.tags : IB.tags || []; }
    refreshInboxBadge().then(renderInboxList);
    const b = r.batch;
    if (b.meta && b.meta.raw && !IB.raw) { IB.raw = b.meta.raw; IB.opts = Object.assign({ structure: b.structure }, b.meta.opts || {}); }
    renderBatch();
  }
  function stepsBar(stage) {
    const order = ['import', 'match', 'refine', 'review'];
    const idx = stage === 'sent' ? 4 : order.indexOf(stage);
    const refined = !!(IB.view && [...(IB.view.rows || []), ...(IB.view.sentRows || [])].some((r) => r.cands && r.cands.length));
    return el('div', { class: 'steps-bar' }, ['1 가져오기', '2 학생 매칭', '3 AI 정제(선택)', '4 보내기 검토', '5 보냄'].map((t, i) => el('span', {
      class: i === idx ? 'active' : i < idx ? (i === 2 && !refined ? 'skipped' : 'done') : '', 'data-stage': ['import', 'match', 'refine', 'review', 'sent'][i], stepText: t })));
  }
  function renderBatch() {
    return keepScrollAt($('ibMain'), `${IB.bid}:${IB.view && IB.view.batch.stage}`, renderBatchNow);
  }
  function renderBatchNow() {
    const m = $('ibMain');
    m.innerHTML = '';
    m.appendChild(ibGuide(true));
    const b = IB.view.batch;
    const sent = b.stage === 'sent';
    const hasSent = IB.view.sentRows.length > 0;
    const title = el('input', { type: 'text', value: b.title });
    title.addEventListener('change', async () => { if (await mutate('inbox_update', b.id, { title: title.value })) { refreshInboxBadge().then(renderInboxList); } });
    const slot = slotSelect(`${b.group_id}:${b.item}`);
    slot.disabled = hasSent;
    if (hasSent) slot.title = '이미 보낸 행이 있어 대상 명렬·항목을 바꿀 수 없습니다';
    slot.addEventListener('change', async () => {
      const [gid, item] = slot.value.split(':');
      if (+gid !== b.group_id && IB.view.rows.length && !(await confirmBox('대상 명렬을 바꾸면 학생 매칭을 처음부터 다시 합니다. 계속할까요?', '바꾸기'))) { slot.value = `${b.group_id}:${b.item}`; return; }
      if (await mutate('inbox_update', b.id, { group_id: +gid, item })) { await refreshInboxBadge(); renderInboxList(); loadBatch(); }
    });
    m.appendChild(el('div', { class: 'ib-head' }, [title, el('span', { class: 'muted', text: '→' }), slot, el('span', { class: 'spacer' }),
      hasSent ? el('span', { class: 'stage-chip sent', text: `보낸 기록 ${b.sent_summary} / 마지막 ${b.sent_at}` }) : el('button', { type: 'button', class: 'link danger-text', text: '묶음 삭제', onclick: async () => {
        if (!(await typedConfirm(`'${b.title}' 묶음을 지웁니다. 아직 보내지 않은 자료는 사라집니다.`, '삭제'))) return;
        if (await mutate('inbox_delete', b.id)) { IB.bid = null; renderInbox(); }
      } })]));
    m.appendChild(stepsBar(b.stage));
    if (hasSent && !sent) m.appendChild(sentFold(false));
    const body = el('div', {});
    m.appendChild(body);
    if (b.stage === 'import') renderImport(body);
    else if (b.stage === 'match') renderMatch(body);
    else if (b.stage === 'refine') renderRefine(body);
    else if (b.stage === 'review') renderReview(body);
    else renderSent(body);
  }

  // ① 가져오기
  function renderImport(body) {
    const b = IB.view.batch;
    if (b.source === 'scan' && b.meta.scan) { renderScan(body); return; }
    if (IB.shared && IB.shared.bid !== b.id) IB.shared = null;
    if (!IB.shared && b.structure === 'shared' && b.meta.shared && !IB.raw && IB.sharedOff !== b.id) IB.shared = sharedState(b, b.meta.shared);
    if (IB.view.sentRows.length) body.appendChild(el('div', { class: 'note', text: `이미 보낸 ${IB.view.sentRows.length}건은 그대로 두고, 새로 가져온 자료만 덧붙여 보냅니다. 태그는 앞 회차와 같게 붙습니다.` }));
    if (IB.shared) { renderShared(body); return; }
    if (!IB.raw) {
      const ta = el('textarea', { rows: 8, placeholder: '또는 여기를 누르고 Ctrl+V로 붙여넣은 뒤 [읽기]' });
      body.append(
        el('p', { text: '자료를 가져오세요. 엑셀에서 학생 칸과 내용 칸을 드래그해 복사하면 셀마다 기록 한 건으로 나눕니다.' }),
        el('div', { class: 'src-btns' }, [
          el('button', { type: 'button', class: 'file-xlsx no-ficon primary', text: '📋 엑셀 붙여넣기(클립보드)', onclick: async () => { const c = await api.read_clipboard(); const t = c && c.ok ? c.text : ''; if (!t.trim()) { toast('클립보드가 비어 있습니다. 아래 칸에 직접 붙여넣어도 됩니다.'); ta.focus(); return; } loadSource(() => call('inbox_source_text', b.id, t)); } }),
          el('button', { type: 'button', class: 'file-xlsx', drop: 'xlsx·csv', text: 'xlsx·csv 불러오기', onclick: () => loadSource(async () => {
            const r = await call('inbox_source_xlsx', b.id, null, null, dropArg());
            if (!r || !r.sheets) return r;
            const sh = await pickSheets(r, false);
            return sh ? call('inbox_source_xlsx', b.id, r.token, sh[0]) : null;
          }) }),
          dropZone(el('button', { type: 'button', class: 'file-pdf', text: '스캔 PDF (CLOVA OCR)', onclick: () => startScanPick(b) }), 'pdf'),
          el('button', { type: 'button', title: '학번 없는 모둠·개인 보고서처럼 한 문서를 고른 학생 모두에게 같은 원문으로 넣습니다', text: '📄 한 문서 → 여러 학생', onclick: () => { IB.shared = sharedState(b, b.meta.shared); renderBatch(); } }),
        ]),
        ta,
        el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', class: 'btn-next', text: '읽기', onclick: () => loadSource(() => call('inbox_source_text', b.id, ta.value)) })]),
      );
      return;
    }
    const o = IB.opts;
    const members = IB.view.members;
    const seg = (key, choices) => el('div', { class: 'segmented' }, choices.map(([v, t]) => el('button', { type: 'button', class: 'seg' + (o[key] === v ? ' active' : ''), text: t, onclick: () => { o[key] = v; renderBatch(); } })));
    const lineOpts = () => {
      const g = o.orient === 'cols' ? IB.raw[0].map((_, j) => IB.raw.map((r) => r[j] || '')) : IB.raw.map((r) => r);
      const width = Math.max(...g.map((r) => r.length));
      const first = g[o.header ? 1 : 0] || [];
      const head = o.header ? g[0] || [] : first;
      return Array.from({ length: width }, (_, j) => [j, `${o.orient === 'cols' ? `${j + 1}행` : `${colName(j)}열`} ${(head[j] || '').replace(/_x000D_/g, '').replace(/\s+/g, ' ').slice(0, 12)}`]);
    };
    const ctrl = el('div', { class: 'map-row' }, [seg('structure', [['multi', '여러 학생에게'], ['single', '한 학생에게 여러 건']])]);
    if (o.structure === 'single') {
      ctrl.append(el('label', {}, ['학생', el('select', { onchange: (e) => { o.student_no = e.target.value; renderBatch(); } }, [el('option', { value: '', text: '학생 고르기' }), ...members.map((x) => el('option', { value: x.student_no, text: `${x.student_no} ${x.name}`, selected: o.student_no === x.student_no }))])]),
        el('span', { text: '읽는 순서' }), seg('order', [['row', '행 우선(→)'], ['col', '열 우선(↓)']]));
    } else {
      ctrl.append(seg('orient', [['rows', '한 행이 한 학생'], ['cols', '한 열이 한 학생']]),
        el('button', { type: 'button', text: '가로↔세로 바꾸기', onclick: () => { o.orient = o.orient === 'cols' ? 'rows' : 'cols'; o.no_idx = null; o.name_idx = null; o.roles = null; renderBatch(); } }));
    }
    ctrl.append(el('label', {}, [el('input', { type: 'checkbox', checked: !!o.header, onchange: (e) => { o.header = e.target.checked; o.roles = null; renderBatch(); } }), '첫 줄은 머리글(날짜·회차 제목)']));
    body.appendChild(ctrl);
    const roleBox = el('div', {});
    if (o.structure === 'multi') body.appendChild(roleBox);
    const left = el('div', { class: 'prev-box' });
    const right = el('div', { class: 'prev-box mk-list' });
    const summary = el('span', {});
    const go = el('button', { type: 'button', class: 'primary btn-confirm', text: '확정하고 매칭으로' });
    body.append(el('div', { class: 'split2' }, [el('div', {}, [el('div', { class: 'col-label', text: '원본 셀 미리보기' }), left]), el('div', {}, [el('div', { class: 'col-label', text: '만들어질 기록' }), right])]),
      el('div', { class: 'sheet-foot' }, [summary, el('span', { class: 'spacer' }), el('button', { type: 'button', text: '다시 가져오기', onclick: () => { IB.raw = null; renderBatch(); } }), go]));
    go.addEventListener('click', async () => {
      const r = await mutate('inbox_import', b.id, o);
      if (!r) return;
      toast(`${r.count}건을 만들었습니다. 학생 매칭을 확인하세요.`);
      await refreshInboxBadge();
      renderInboxList();
      loadBatch();
    });
    (async () => {
      const r = await call('inbox_preview', b.id, o);
      if (!r) return;
      IB.preview = r.rows;
      if (o.structure === 'multi') {
        if (!o.roles) { o.roles = r.roles || {}; o.neis = !!r.neis; }
        renderRoles(roleBox, o, lineOpts(), r.rows);
      }
      const roleOf = (k) => (o.structure === 'multi' && o.roles ? o.roles[String(k)] || '' : '');
      // 셀 색: 학번·이름 줄, 제목 줄, 학생별 내용, 빈 칸
      const lineOf = {};
      r.rows.forEach((x) => { lineOf[x.source_ref] = x.line; });
      const t = el('table', { class: 'grid-prev' });
      const width = Math.max(...IB.raw.map((x) => x.length));
      const badge = (k) => { const rl = roleOf(k); return rl ? el('span', { class: `role-badge r-${rl}`, text: IB_ROLE[rl] }) : null; };
      t.appendChild(el('tr', {}, [el('th', { text: '' }), ...Array.from({ length: width }, (_, j) => el('th', { class: o.orient !== 'cols' && o.structure === 'multi' && !roleOf(j) ? 'c-off' : '' }, [colName(j), o.orient !== 'cols' ? badge(j) : null]))]));
      IB.raw.forEach((row, i) => {
        const tr = el('tr', {}, [el('th', { class: o.orient === 'cols' && o.structure === 'multi' && !roleOf(i) ? 'c-off' : '' }, [String(i + 1), o.orient === 'cols' ? badge(i) : null])]);
        for (let j = 0; j < width; j++) {
          const v = row[j] || '';
          const ref = `${colName(j)}${i + 1}`;
          let cls = '';
          const lineIdx = o.orient === 'cols' ? j : i;
          const posIdx = o.orient === 'cols' ? i : j;
          if (o.header && lineIdx === 0 && (o.structure === 'multi' || i === 0)) cls = 'c-head';
          else if (o.structure === 'multi' && IB_ID_ROLES.includes(roleOf(posIdx))) cls = `c-id r-${roleOf(posIdx)}`;
          else if (ref in lineOf) cls = `c-l${(lineOf[ref] || 0) % 4}`;
          else if (o.structure === 'multi' && !roleOf(posIdx)) cls = 'c-off';
          else if (!v) cls = 'c-skip';
          tr.appendChild(el('td', { class: cls, title: v, text: v }));
        }
        t.appendChild(tr);
      });
      left.appendChild(t);
      r.rows.forEach((x) => right.appendChild(el('div', { class: 'mk' }, [el('b', { text: o.structure === 'single' ? (members.find((mm) => mm.student_no === o.student_no) || {}).name || '(학생 고르기)' : `${x.ext_no || x.ext_cls || '학번?'} ${x.ext_name || ''}`.trim() }),
        el('span', { class: 'tag', text: x.label }), x.date ? el('span', { class: 'muted', text: x.date + ' ' }) : null, x.content.slice(0, 70) + (x.content.length > 70 ? '…' : '')])));
      if (!r.rows.length) right.appendChild(el('p', { class: 'muted', text: '만들어질 기록이 없습니다.' }));
      const students = new Set(r.rows.map((x) => (o.structure === 'single' ? 's' : `${x.line}`))).size;
      const empty = IB.raw.reduce((a, row) => a + row.filter((v) => !v).length, 0);
      summary.innerHTML = '';
      summary.append(el('b', { text: `${o.structure === 'single' ? 1 : students}명 / ${r.rows.length}건 생성 예정` }), el('span', { class: 'muted', text: ` / 빈 셀 ${empty}개 제외 / 확정 전에는 항목에 아무것도 들어가지 않습니다` }));
      go.disabled = !r.rows.length || (o.structure === 'single' && !o.student_no);
    })();
  }
  // Inbox 열 역할: 열(한 열이 한 학생이면 행)마다 학번·학년·반·번호·반/번호·이름·학적변동·내용·안 씀
  const IB_ROLE = { student_no: '학번', grade: '학년', class_no: '반', number: '번호', clsnum: '반/번호', name: '이름', change: '학적변동', date: '일자', content: '내용' };
  const IB_ID_ROLES = ['student_no', 'grade', 'class_no', 'number', 'clsnum', 'name', 'change'];
  function renderRoles(box, o, lines, rows) {
    box.innerHTML = '';
    if (o.neis) box.appendChild(el('div', { class: 'info neis-note', text: '나이스 파일로 알아봤어요. 학년·반/번호·성명·특기사항 열을 맞췄고, 반/번호(1/1)는 반·번호로 나눠 명렬과 맞춥니다. 학생개인번호는 학번이 아니라서 쓰지 않습니다.' }));
    if (o.nuga) box.appendChild(nugaBox(o));
    const roles = o.roles || {};
    const has = (r) => Object.values(roles).includes(r);
    if (has('student_no') && (has('grade') || has('class_no') || has('number') || has('clsnum'))) box.appendChild(el('div', { class: 'muted small-note', text: '학번과 학년·반·번호를 함께 고르면 둘 다 맞는지 확인합니다. 보통은 한쪽만 있으면 됩니다.' }));
    const sample = rows.find((x) => x.ext_cls);
    const grid = el('div', { class: 'role-grid' });
    lines.forEach(([j, label]) => {
      const cur = roles[String(j)] || '';
      const sel = el('select', { class: cur ? `r-${cur}` : '', onchange: (e) => {
        const v = e.target.value;
        const next = { ...roles };
        if (v && v !== 'content') Object.keys(next).forEach((k) => { if (next[k] === v) delete next[k]; }); // 내용 말고는 한 열만
        if (v) next[String(j)] = v; else delete next[String(j)];
        o.roles = next; o.neis = false;
        renderBatch();
      } }, [el('option', { value: '', text: '안 씀' }), ...Object.entries(IB_ROLE).map(([k, t]) => el('option', { value: k, text: t, selected: cur === k }))]);
      grid.appendChild(el('label', { class: 'role-cell' + (cur ? '' : ' off') }, [el('span', { class: 'role-name', text: label }), sel]));
    });
    box.append(el('div', { class: 'col-label', text: '열 고르기 — 학생을 찾을 열(학번 또는 학년·반·번호, 이름)과 내용 열' }), grid);
    if (sample) box.appendChild(el('div', { class: 'muted small-note', text: `읽은 예: ${sample.ext_cls}${sample.ext_name ? ' ' + sample.ext_name : ''}` }));
    if (!Object.values(roles).some((r) => IB_ID_ROLES.includes(r) && r !== 'change')) box.appendChild(el('div', { class: 'warn', text: '학생을 찾을 열(학번·이름 또는 학년·반·번호)을 골라 주세요. 한 학생의 자료라면 [한 학생에게 여러 건]을 고르세요.' }));
    else if (!has('content')) box.appendChild(el('div', { class: 'warn', text: '내용 열을 하나 이상 골라 주세요.' }));
  }
  // 나이스 행동특성 누가기록(v0.23): 읽은 결과 + 민감 정보 분류(체크한 분류는 가져올 때부터 제외)
  const NUGA_CATS = [['counsel', '상담', '학기초·학부모·성적 상담 등'], ['family', '가정·건강', '이혼·수급·병명·부상·심리 등'], ['discipline', '징계·출결', '지도카드·생활교육위원회·미인정 결석·자퇴 등'], ['score', '성적 점수', '○점·등급·등수']];
  function nugaBox(o) {
    const n = o.nuga;
    if (!Array.isArray(o.sens)) o.sens = NUGA_CATS.map((c) => c[0]);
    const cls = n.grade && n.class_no ? `${n.grade}학년 ${n.class_no}반` : '학년·반 모름(번호·이름으로 찾음)';
    return el('div', { class: 'info neis-note nuga-note' }, [
      el('div', { text: `나이스 행동특성 누가기록으로 알아봤어요 / ${cls} / 학생 ${n.students}명 / 기록 ${n.entries}건${n.joined ? ` / 쪽에서 잘린 글 ${n.joined}건 이어 붙임` : ''}${n.empty ? ` / 내용 빈 줄 ${n.empty}건 뺌` : ''}. 한 줄이 기록 한 건이고, 일자는 기록 날짜로 들어갑니다.` }),
      el('div', { class: 'nuga-sens' }, [el('b', { text: '🔒 민감 정보 — 체크한 분류는 가져올 때부터 제외:' }),
        ...NUGA_CATS.map(([k, t, tip]) => el('label', { class: 'inline', title: tip }, [el('input', { type: 'checkbox', checked: o.sens.includes(k), onchange: (e) => {
          o.sens = e.target.checked ? [...new Set([...o.sens, k])] : o.sens.filter((x) => x !== k);
        } }), t]))]),
      el('div', { class: 'muted small-note', text: '이 PC 안에서 낱말로만 찾습니다(AI 쓰지 않음). 제외된 기록은 매칭 단계에서 이유와 함께 보이고 [제외 취소]로 되살릴 수 있습니다. 내용 속 명렬 이름은 ○○으로 가리고, 성을 뺀 이름·전화번호처럼 보이는 글은 ⚠로 알립니다.' }),
    ]);
  }
  // ① 가져오기: 한 문서 → 여러 학생(학번 없는 모둠·개인 보고서). 같은 원문을 고른 학생마다 한 건씩, 학생별 역할 메모는 원문 아래 한 줄로.
  function sharedState(b, saved) {
    const s = saved || {};
    return { bid: b.id, text: s.text || '', label: s.label || '', date: s.date || '', roles: new Map((s.picks || []).map((p) => [p.student_no, p.role || ''])), q: '', cls: '', tag: '', newTag: '' };
  }
  function renderShared(body) {
    const b = IB.view.batch, st = IB.shared;
    const members = IB.view.members.filter((m) => m.active);
    const ta = el('textarea', { rows: 10, class: 'sh-text', placeholder: '보고서 내용을 붙여넣거나 아래 버튼으로 파일에서 읽어 오세요(학번·이름이 없어도 됩니다).', 'aria-label': '문서 내용' });
    ta.value = st.text;
    const count = el('span', { class: 'muted' });
    const showCount = () => { count.textContent = `${ta.value.trim().length}자`; };
    ta.addEventListener('input', () => { st.text = ta.value; showCount(); });
    showCount();
    const put = (t) => { if (!t) return; st.text = t.trim(); ta.value = st.text; showCount(); };
    const label = el('input', { type: 'text', maxlength: 80, value: st.label, placeholder: '예: 기후 위기 모둠 보고서', oninput: (e) => { st.label = e.target.value; } });
    const date = el('input', { type: 'date', value: st.date, onchange: (e) => { st.date = e.target.value; } });
    // 태그: 고르거나 새로 만들기(보낼 때 붙고, 보낸 뒤 [🤖 태그로 AI 변환]으로 이어짐)
    const tagSel = el('select', { 'aria-label': '태그', onchange: (e) => { st.tag = e.target.value; newTag.hidden = st.tag !== 'new'; } },
      [el('option', { value: '', text: '태그 없음' }), ...(IB.tags || []).map((t) => el('option', { value: t.id, text: t.name, selected: String(t.id) === String(st.tag) })), el('option', { value: 'new', text: '+ 새 태그', selected: st.tag === 'new' })]);
    const newTag = el('input', { type: 'text', maxlength: 30, placeholder: '새 태그 이름', value: st.newTag, oninput: (e) => { st.newTag = e.target.value; } });
    newTag.hidden = st.tag !== 'new';
    // 학생 고르기
    const classes = [...new Set(members.map((m) => `${m.grade}-${m.class_no}`))];
    const clsSel = classes.length > 1 ? el('select', { 'aria-label': '반', onchange: (e) => { st.cls = e.target.value; drawList(); } },
      [el('option', { value: '', text: '모든 반' }), ...classes.map((c) => el('option', { value: c, selected: st.cls === c, text: `${c.replace('-', '학년 ')}반` }))]) : null;
    const q = el('input', { type: 'text', placeholder: '이름·학번 찾기', value: st.q, oninput: (e) => { st.q = e.target.value; drawList(); } });
    const list = el('div', { class: 'sh-list' });
    const picked = el('b', {});
    const visible = () => members.filter((m) => (!st.cls || `${m.grade}-${m.class_no}` === st.cls) && (!st.q.trim() || `${m.student_no} ${m.name}`.includes(st.q.trim())));
    const drawPicked = () => { picked.textContent = `고른 학생 ${st.roles.size}명`; go.disabled = !st.roles.size; };
    const drawList = () => {
      list.innerHTML = '';
      const vs = visible();
      if (!vs.length) list.appendChild(el('p', { class: 'muted', text: '맞는 학생이 없습니다.' }));
      vs.forEach((m) => {
        const on = st.roles.has(m.student_no);
        const role = el('input', { type: 'text', class: 'sh-role', maxlength: 200, disabled: !on, value: st.roles.get(m.student_no) || '', placeholder: on ? '역할·기여 메모(선택): 예) 자료 조사·발표' : '',
          'aria-label': `${m.name} 역할 메모`, oninput: (e) => { st.roles.set(m.student_no, e.target.value); } });
        const cb = el('input', { type: 'checkbox', checked: on, 'aria-label': `${m.name} 고르기`, onchange: (e) => {
          if (e.target.checked) st.roles.set(m.student_no, st.roles.get(m.student_no) || ''); else st.roles.delete(m.student_no);
          role.disabled = !e.target.checked; role.placeholder = e.target.checked ? '역할·기여 메모(선택): 예) 자료 조사·발표' : '';
          row.classList.toggle('on', e.target.checked); drawPicked();
          if (e.target.checked) role.focus();
        } });
        const row = el('div', { class: 'sh-row' + (on ? ' on' : '') }, [el('label', { class: 'inline', style: 'margin:0' }, [cb, el('span', { class: 'muted', text: m.student_no }), el('b', { text: m.name })]), role]);
        list.appendChild(row);
      });
    };
    const go = el('button', { type: 'button', class: 'primary btn-confirm', text: '확정하고 매칭으로' });
    go.addEventListener('click', async () => {
      if (!st.text.trim()) { toast('문서 내용을 넣어 주세요.'); ta.focus(); return; }
      if (!st.roles.size) { toast('넣을 학생을 골라 주세요.'); return; }
      let tagId = st.tag && st.tag !== 'new' ? +st.tag : null;
      if (st.tag === 'new') {
        const nm = st.newTag.trim();
        if (!nm) { toast('새 태그 이름을 적어 주세요.'); newTag.focus(); return; }
        const ex = (IB.tags || []).find((t) => t.name === nm);
        if (ex) tagId = ex.id; else { const t = await mutate('add_tag', nm); if (!t) return; tagId = t.id; IB.tags = t.tags; }
      }
      const order = members.map((m) => m.student_no).filter((n) => st.roles.has(n));
      const r = await mutate('inbox_shared', b.id, { text: st.text, label: st.label, date: st.date, picks: order.map((n) => ({ student_no: n, role: st.roles.get(n) || '' })) });
      if (!r) return;
      if (tagId && !(await mutate('inbox_update', b.id, { tag_ids: [tagId] }))) return;
      IB.shared = null;
      toast(`${r.count}명에게 같은 문서를 넣을 준비를 했습니다. 확인한 뒤 보내세요.`);
      await refreshInboxBadge();
      renderInboxList();
      loadBatch();
    });
    body.append(
      el('div', { class: 'tw-row' }, [el('b', { text: '📄 한 문서 → 여러 학생' }), el('span', { class: 'muted', text: '같은 문서를 고른 학생마다 학생관찰기록 한 건씩 넣습니다. 넣은 뒤에는 학생마다 따로 고칠 수 있습니다.' }), el('span', { class: 'spacer' }),
        el('button', { type: 'button', class: 'link', text: '← 다른 방식으로 가져오기', onclick: () => { IB.shared = null; IB.sharedOff = b.id; renderBatch(); } })]),
      el('div', { class: 'sh-grid' }, [
        el('div', { class: 'sh-doc' }, [
          el('div', { class: 'tw-row' }, [el('div', { class: 'col-label', text: '문서 내용' }), count, el('span', { class: 'spacer' }),
            el('button', { type: 'button', class: 'small', text: '📋 붙여넣기', onclick: async () => { const c = await api.read_clipboard(); put(c && c.ok ? c.text : ''); } }),
            el('button', { type: 'button', class: 'file-pdf small', drop: 'pdf', text: 'PDF', title: '글자가 있는 PDF', onclick: async () => { const r2 = await call('standards_read_file', 'pdf', dropArg()); if (r2) put(r2.text); } }),
            el('button', { type: 'button', class: 'file-hwpx small', drop: 'hwpx', text: '한글(hwpx)', onclick: async () => { const r2 = await call('standards_read_file', 'hwpx', dropArg()); if (r2) put(r2.text); } })]),
          ta,
          el('div', { class: 'tw-row' }, [el('label', { class: 'inline', style: 'margin:0' }, ['활동명', label]), el('label', { class: 'inline', style: 'margin:0' }, ['날짜', date])]),
          el('div', { class: 'tw-row' }, [el('label', { class: 'inline', style: 'margin:0' }, ['태그', tagSel]), newTag,
            el('span', { class: 'muted small-note', text: '보낸 뒤 [🤖 태그로 AI 변환]으로 학생마다 다르게 고칩니다.' })])]),
        el('div', { class: 'sh-pick' }, [
          el('div', { class: 'tw-row' }, [picked, el('span', { class: 'spacer' }), clsSel, q]),
          el('div', { class: 'tw-row' }, [
            el('button', { type: 'button', class: 'small', text: '보이는 학생 모두 고르기', onclick: () => { visible().forEach((m) => { if (!st.roles.has(m.student_no)) st.roles.set(m.student_no, ''); }); drawList(); drawPicked(); } }),
            el('button', { type: 'button', class: 'small', text: '모두 풀기', onclick: () => { st.roles.clear(); drawList(); drawPicked(); } })]),
          list,
          el('p', { class: 'hint', text: '역할 메모는 원문 아래 "[이 학생의 역할] …" 한 줄로 따로 붙어, AI 변환 때 학생마다 다르게 쓰는 근거가 됩니다.' })])]),
      el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), go]));
    drawList(); drawPicked();
  }
  async function loadSource(fn) {
    const r = await fn();
    if (!r) return;
    IB.raw = r.raw;
    IB.opts = Object.assign({ structure: IB.view.batch.structure || 'multi', order: 'row' }, r.opts);
    if (!IB.opts.found) IB.opts.structure = IB.view.members.length ? IB.opts.structure : 'multi';
    renderBatch();
  }

  // ② 학생 매칭
  function renderMatch(body) {
    const v = IB.view;
    const b = v.batch;
    const c = v.counts;
    const pending = c.suggested + c.none;
    if (!v.members.length) {
      body.appendChild(el('div', { class: 'warn' }, ['이 담당의 명렬이 비어 있어 학생을 연결할 수 없습니다. ',
        el('button', { type: 'button', class: 'primary', text: '명렬 등록하러 가기', onclick: () => { returnTo = { panel: 'inbox', bid: b.id }; rosterSel = b.group_id; showPanel('roster'); } })]));
    }
    body.appendChild(el('div', { class: 'toolbar' }, [
      el('b', { text: `확정 ${c.confirmed}` }), el('span', { class: pending ? 'danger-text' : 'muted', style: 'font-weight:800', text: `확인 필요 ${pending}` }), el('span', { class: 'muted', text: `제외 ${c.excluded}` }),
      el('label', { class: 'inline', style: 'margin:0' }, [el('input', { type: 'checkbox', checked: IB.onlyPending, onchange: (e) => { IB.onlyPending = e.target.checked; renderBatch(); } }), '확인 필요만 보기']),
      el('span', { class: 'spacer' }),
      el('button', { type: 'button', class: 'btn-confirm', disabled: !c.suggested, text: `추천 ${c.suggested}건 일괄 확정`, onclick: async () => {
        if (!(await confirmBox('추천은 학번·이름이 완전히 맞지 않아 앱이 짐작한 연결입니다. 원본과 대조해 보셨나요? 추천 모두를 확정합니다.', '확정'))) return;
        if (await mutate('inbox_confirm_suggested', b.id)) loadBatch();
      } }),
      el('button', { type: 'button', text: '명렬 등록·수정', onclick: () => { returnTo = { panel: 'inbox', bid: b.id }; rosterSel = b.group_id; showPanel('roster'); } }),
      b.source === 'scan' ? el('button', { type: 'button', text: '페이지 다시 묶기', onclick: async () => { if (!(await confirmBox('페이지 묶기로 돌아갑니다. OCR은 다시 하지 않지만 지금 매칭 결과는 새로 만들어집니다.', '돌아가기'))) return; if (await mutate('inbox_stage', b.id, 'import')) { SC.starts = null; loadBatch(); } } }) : null,
      el('button', { type: 'button', text: '다시 매칭', title: '확정·제외하지 않은 행을 명렬과 다시 맞춥니다', onclick: async () => { if (await mutate('inbox_rematch', b.id)) loadBatch(); } }),
      saveRawBtn(b),
    ]));
    // 고른 학생만 다음 단계로(v1.1.9 제보): 확정 행마다 체크. 기본은 모두 고름, 뺀 행은 [다음]에서 '이번에 안 보냄'으로 제외
    if (!IB.mSkip || IB.mSkip.bid !== b.id) IB.mSkip = { bid: b.id, ids: new Set() };
    const skip = IB.mSkip.ids;
    const okRows = v.rows.filter((r) => r.state === 'confirmed');
    [...skip].forEach((id) => { if (!okRows.some((r) => r.id === id)) skip.delete(id); });
    const allBox = el('input', { type: 'checkbox', 'aria-label': '확정 행 모두 고르기', title: '확정 행 모두 고르기/빼기', checked: okRows.length > 0 && !skip.size, disabled: !okRows.length,
      onchange: (e) => { skip.clear(); if (!e.target.checked) okRows.forEach((r) => skip.add(r.id)); renderBatch(); } });
    allBox.indeterminate = skip.size > 0 && skip.size < okRows.length;
    const t = el('table', { class: 'tbl match-tbl' });
    t.appendChild(el('tr', {}, [el('th', {}, [allBox]), ...['순서', '원본 위치', '읽은 학번·이름', '연결할 학생', '상태', '내용', ''].map((h) => el('th', { text: h }))]));
    const sortItems = [];
    v.rows.filter((r) => !IB.onlyPending || r.state === 'none' || r.state === 'suggested').forEach((r) => {
      const sel = el('select', { disabled: r.state === 'excluded' || b.structure === 'single', onchange: async (e) => { if (await mutate('inbox_set_student', r.id, e.target.value)) loadBatch(); } },
        [el('option', { value: '', text: '학생 고르기' }), ...v.members.map((x) => el('option', { value: x.student_no, text: `${x.student_no} ${x.name}`, selected: x.student_no === r.student_no }))]);
      const stateTd = el('td', {}, [el('div', { class: `st-chip ${r.state}`, text: ST_CHIP[r.state] + (r.state === 'excluded' ? ` (${r.exclude_reason})` : '') }),
        r.note && r.state !== 'confirmed' ? el('div', { class: 'note', text: r.note }) : null,
        r.dup ? el('div', { class: 'note', text: '같은 학생이 원본의 다른 줄에도 있음(중복 의심)' }) : null,
        r.state === 'suggested' ? el('button', { type: 'button', class: "small btn-confirm", text: '확정', onclick: async () => { if (await mutate('inbox_confirm_suggested', b.id, [r.id])) loadBatch(); } }) : null]);
      const holder = el('td', {});
      const pickTd = el('td', {}, [r.state === 'confirmed'
        ? el('input', { type: 'checkbox', checked: !skip.has(r.id), 'aria-label': `${r.ext_name || r.source_ref} 다음 단계로 보내기`, title: '고른 행만 다음 단계로 갑니다', onchange: (e) => { if (e.target.checked) skip.delete(r.id); else skip.add(r.id); renderBatch(); } })
        : null]);
      const tr = el('tr', { class: r.state === 'excluded' ? 'row-excluded' : (r.state === 'none' || r.state === 'suggested') ? 'row-pending' : skip.has(r.id) ? 'row-skip' : '' }, [
        pickTd, holder, el('td', { text: r.source_ref }), el('td', { text: `${r.ext_no || r.ext_cls || '-'} ${r.ext_name || ''}` }), el('td', {}, [sel]), stateTd,
        el('td', {}, [el('div', { class: 'snip', text: b.source === 'scan' ? r.content : `[${r.label}${r.date ? ' ' + r.date : ''}] ${r.content}` }),
          r.pages ? el('button', { type: 'button', class: 'small', text: '원본 보기', onclick: () => showOriginal(b.id, r.pages.split(',')) }) : null]),
        el('td', {}, [r.state === 'excluded'
          ? el('button', { type: 'button', class: 'small', text: '제외 취소', onclick: async () => { if (await mutate('inbox_exclude', [r.id], '', false)) loadBatch(); } })
          : el('button', { type: 'button', class: 'small', text: '제외', onclick: () => excludeRows([r.id]) })]),
      ]);
      sortItems.push({ id: r.id, el: tr, holder });
      t.appendChild(tr);
    });
    // 행 순서: ⠿ 끌기·▲▼ (확인 필요만 보기 중에는 끔)
    const rowHandle = sortable(sortItems, async (ids) => { if (await mutate('inbox_reorder', b.id, ids)) loadBatch(); }, IB.onlyPending || sortItems.length < 2);
    sortItems.forEach((x) => x.holder.appendChild(rowHandle(x.id)));
    body.appendChild(t);
    body.appendChild(el('p', { class: 'hint', text: '학번과 이름이 모두 명렬과 맞으면 자동 확정, 이름만 맞거나 비슷하면 "추천"입니다. 추천은 원본과 대조한 뒤 확정하세요. 백지·다른 반 자료처럼 보내지 않을 행은 [제외]하면 Inbox에 남습니다.' }));
    body.appendChild(el('div', { class: 'sheet-foot' }, [
      el('button', { type: 'button', text: '← 가져오기 다시', onclick: async () => { if (!(await confirmBox('가져오기 단계로 돌아가면 지금 매칭 결과는 다시 만들어집니다.', '돌아가기'))) return; if (await mutate('inbox_stage', b.id, 'import')) { SC.starts = null; loadBatch(); } } }),
      el('span', { class: 'spacer' }),
      pending ? el('span', { class: 'danger-text', style: 'font-weight:700', text: `확인 필요 ${pending}건은 넘어가면 넣지 않습니다.` }) : null,
      skip.size ? el('span', { class: 'danger-text', style: 'font-weight:700', text: `고른 ${okRows.length - skip.size}건만 넘어갑니다.` }) : null,
      el('button', { type: 'button', class: 'primary', disabled: okRows.length > 0 && skip.size === okRows.length, text: '다음: AI 정제(선택)', onclick: async () => {
        if (skip.size) {
          const names = okRows.filter((r) => skip.has(r.id)).map((r) => { const m = v.members.find((x) => x.student_no === r.student_no); return m ? m.name : r.ext_name || r.source_ref; });
          const msg = `고른 ${okRows.length - skip.size}건만 다음 단계로 갑니다.\n고르지 않은 ${skip.size}건(${[...new Set(names)].slice(0, 8).join(', ')}${names.length > 8 ? ' 등' : ''})은 '제외(이번에 안 보냄)'로 이 묶음에 남습니다.\n매칭 단계로 돌아와 [제외 취소]하면 되살릴 수 있습니다.\n\n계속할까요?`;
          if (!(await confirmBox(msg, '고른 것만 다음으로'))) return;
          if (!(await mutate('inbox_exclude', [...skip], '이번에 안 보냄', true))) return;
          skip.clear();
        }
        if (pending) {
          const msg = `확인이 필요한 ${pending}건(추천 ${c.suggested}·찾지 못함 ${c.none})은 내용을 넣지 않습니다.\n이 행들은 '제외(매칭 미확인)'로 바뀌고, 매칭 단계로 돌아와 [제외 취소]하면 되살릴 수 있습니다.\n\n계속할까요?`;
          if (!(await confirmBox(msg, '넣지 않고 다음으로'))) return;
        }
        if (await mutate('inbox_stage', b.id, 'refine', !!pending)) loadBatch();
      } }),
    ]));
  }
  function excludeRows(ids) {
    openSheet((box) => {
      box.style.height = 'auto';
      box.style.width = 'min(480px, 92vw)';
      let reason = '백지';
      const seg = el('div', { class: 'tagpick' });
      const draw = () => { seg.innerHTML = ''; ['백지', '다른 반', '명렬에 없음(전입 등)', '중복', '기타'].forEach((x) => seg.appendChild(el('button', { type: 'button', class: x === reason ? 'on' : '', text: x, onclick: () => { reason = x; draw(); } }))); };
      draw();
      box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: `제외 이유 / ${ids.length}건` })]), seg,
        el('p', { class: 'hint', text: '제외한 행은 보내지 않고 이 묶음에 남습니다. 보내기 검토에서 제외 건수가 표시됩니다.' }),
        el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: closeSheet }),
          el('button', { type: 'button', class: 'primary', text: '제외', onclick: async () => { if (await mutate('inbox_exclude', ids, reason, true)) { closeSheet(); loadBatch(); } } })]));
    });
  }

  // ③ AI 정제(선택)
  function renderRefine(body) {
    const v = IB.view;
    const b = v.batch;
    const rows = v.rows.filter((r) => r.state === 'confirmed');
    const model = el('select', {});
    fillModelSelect(model);
    IB.sel = new Set([...IB.sel].filter((id) => rows.some((r) => r.id === id)));
    body.appendChild(el('div', { class: 'toolbar' }, [
      el('label', { class: 'inline', style: 'margin:0' }, ['모델', model]),
      el('label', { class: 'inline', style: 'margin:0' }, [el('input', { type: 'checkbox', checked: IB.sel.size && IB.sel.size === rows.length, onchange: (e) => { IB.sel = new Set(e.target.checked ? rows.map((r) => r.id) : []); renderBatch(); } }), '전체 선택']),
      (() => { const yet = rows.filter((r) => !(r.cands || []).length); return el('button', { type: 'button', disabled: !yet.length, title: '정제 결과가 아직 없는 행만 고릅니다', text: `정제 안 한 행만 선택 (${yet.length})`, onclick: () => { IB.sel = new Set(yet.map((r) => r.id)); renderBatch(); } }); })(),
      el('button', { type: 'button', class: 'primary ai-btn', disabled: !IB.sel.size, text: `선택 ${IB.sel.size}건 정제`, onclick: () => refineRows(rows.filter((r) => IB.sel.has(r.id)), model, null, modelName(model)) }),
      el('span', { class: 'spacer' }),
      el('span', { class: 'hint', style: 'margin:0', text: `${slotLabel(b.group_id, b.item)}의 '정제' 지침을 씁니다. AI에는 명렬의 학번·이름은 보내지 않습니다(본문에 적힌 이름은 그대로 갑니다).` }),
    ]));
    rows.forEach((r) => {
      const card = el('div', { class: 'ref-card' });
      card.appendChild(el('div', { class: 'rcard-head' }, [el('input', { type: 'checkbox', checked: IB.sel.has(r.id), onchange: (e) => { if (e.target.checked) IB.sel.add(r.id); else IB.sel.delete(r.id); renderBatch(); } }),
        el('b', { text: `${r.student_no} ${r.matched_name}` }), el('span', { class: 'tag', text: r.label }), r.date ? el('span', { class: 'muted', text: r.date }) : null, el('span', { class: 'muted', text: r.source_ref }),
        el('span', { class: 'spacer' }), bytesEl(r.bytes, 0)]));
      const usingOrig = r.used_text === null || r.used_text === undefined;
      const pickBox = el('div', { class: 'use-pick' }, [el('span', { class: 'muted', text: '보낼 내용:' }),
        el('button', { type: 'button', class: usingOrig ? 'on' : '', text: '원문', onclick: async () => { if (await mutate('inbox_use_cand', r.id, null)) loadBatch(); } }),
        ...r.cands.map((cd, i) => el('button', { type: 'button', class: !usingOrig && r.used_text === cd.text ? 'on' : '', text: `정제 ${i + 1}`, onclick: async () => { if (await mutate('inbox_use_cand', r.id, cd.id)) loadBatch(); } }))]);
      const btn = el('button', { type: 'button', class: 'small ai-btn', text: r.cands.length ? '다시 정제' : '정제(AI)' });
      btn.addEventListener('click', () => refineRows([r], model, btn, modelName(model)));
      // 정제 결과 칸: 정제한 내용을 골랐을 때만 보이고, 원문을 쓰면 비워 둔다(원문이 그대로 들어간다는 안내만)
      const refined = usingOrig ? el('div', { class: 'rcard-body rcard-empty', text: r.cands.length ? '원문을 고름 — 원문이 그대로 들어갑니다' : '정제하지 않음 — 원문이 그대로 들어갑니다' })
        : el('div', { class: 'rcard-body', text: r.text });
      const usedCd = usingOrig ? null : r.cands.find((cd) => cd.text === r.used_text);
      card.append(el('div', { class: 'ref-cols' }, [el('div', {}, [el('div', { class: 'muted', text: '원문' }), el('div', { class: 'rcard-body', text: r.content })]),
        el('div', {}, [el('div', { class: 'muted', text: '정제 결과' }), refined, usedCd ? aiSrcLine(usedCd) : null])]), el('div', { class: 'rcard-foot' }, [pickBox, el('span', { class: 'spacer' }), btn]));
      body.appendChild(card);
    });
    body.appendChild(el('div', { class: 'sheet-foot' }, [
      el('button', { type: 'button', text: '← 매칭', onclick: async () => { if (await mutate('inbox_stage', b.id, 'match')) loadBatch(); } }),
      el('span', { class: 'spacer' }),
      el('span', { class: 'hint', style: 'margin:0', text: 'AI 정제는 선택입니다. 정제하지 않은 행은 원문 그대로 보냅니다.' }),
      el('button', { type: 'button', class: 'primary', text: '다음: 보내기 검토', onclick: async () => {
        const orig = rows.filter((r) => r.used_text === null || r.used_text === undefined);
        if (orig.length) {
          const picked = orig.filter((r) => r.cands.length).length;
          const msg = `정제하지 않은 ${orig.length}건은 원문 그대로 들어갑니다${picked ? `(정제 후보가 있는데 원문을 고른 ${picked}건 포함)` : ''}.\n\n계속할까요?`;
          if (!(await confirmBox(msg, '원문 그대로 다음으로'))) return;
        }
        if (await mutate('inbox_stage', b.id, 'review')) loadBatch();
      } }),
    ]));
  }
  const ibPromptKey = (b) => `sgb.ibPrompt.${ys.year}.${b.id}`;
  const ibPromptKeyUse = (b) => b.source === 'scan' || localStorage.getItem(ibPromptKey(b)) !== null;
  function ibPromptPref(b) {
    const saved = localStorage.getItem(ibPromptKey(b));
    if (saved) return saved;
    return b.source === 'scan' ? 'scan' : '';
  }
  async function refineRows(rows, modelSel, btn, modelLabel) { // modelSel: 모델 고르기 칸(확인 창에서 바꿀 수 있음)
    if (!rows.length) return;
    const b = IB.view.batch;
    // 스캔 PDF 묶음은 처음 값이 '스캔 내용 정리', 묶음마다 마지막에 고른 프롬프트를 기억
    const conf = await aiConfirm('Inbox 자료 정제', [['묶음', `${b.title} → ${slotLabel(b.group_id, b.item)}`], ['대상', `${rows.length}건 (${new Set(rows.map((r) => r.student_no)).size}명)`], ['모델', modelSel]],
      '원문은 그대로 남습니다. 정제 후보는 행마다 최근 3개까지 보관하고, 넘으면 가장 오래된 후보를 지웁니다. 새 정제 결과를 보낼 내용으로 바로 골라 둡니다.', 'refine', ibPromptPref(b));
    if (conf && ibPromptKeyUse(b)) localStorage.setItem(ibPromptKey(b), conf.prompt || '');
    if (!conf) return;
    if (btn) { btn.disabled = true; btn.classList.add('busy-btn'); }
    await jobStart();
    let out;
    try {
      const failedIds = [];
      out = await aiRun({ title: 'Inbox 자료 정제', skipConfirm: true, extra: conf.extra, prompt: conf.prompt, example: conf.example, kind: 'refine', remember: !ibPromptKeyUse(b),
        jobs: rows.map((r) => ({ label: `${r.name || r.student_no || ''} ${(r.content || '').slice(0, 16)}`.trim(), run: () => api.ai_inbox_row(r.id, modelSel.value), onFail: () => failedIds.push(r.id) })),
        after: (o) => { out = o; o.retry = [...failedIds, ...o.notRun.map((i) => rows[i].id)]; } });
    } finally { await jobEnd(); if (btn && btn.isConnected) { btn.disabled = false; btn.classList.remove('busy-btn'); } }
    refreshBalance();
    // 실패·미실행 행만 골라 두어 [선택 N건 정제]로 이어서 돌릴 수 있게(성공한 행은 다시 하지 않음)
    IB.sel = new Set(out ? out.retry : []);
    if (out && (out.fail || out.skipped)) toast(`실패 ${out.fail}건·미실행 ${out.skipped}건을 선택해 두었습니다. [선택 ${IB.sel.size}건 정제]로 이어서 돌릴 수 있습니다.`, 6000);
    else if (out) toast(`${out.done}건을 정제했습니다. 보낼 내용으로 바로 골라 두었습니다.`);
    loadBatch();
  }

  // ④ 보내기 검토
  async function renderReview(body) {
    const b = IB.view.batch;
    const r = await call('inbox_review', b.id);
    if (!r) return;
    const date = el('input', { type: 'date', value: b.date || todayStr() });
    date.addEventListener('change', () => mutate('inbox_update', b.id, { date: date.value }));
    // 태그 카드(v0.23): 눈에 띄게, 고르지 않았으면 노란 테두리로 유도, 여기서 새 태그 만들기(태그 관리와 같은 목록)
    const tagsBox = el('div', { class: 'tagpick' });
    const tagSet = new Set(b.tag_ids || []);
    const tags = (await call('tags')) || { tags: [] };
    const tagCard = el('div', { class: 'ib-tagcard', 'data-item': b.item });
    const tagState = el('div', { class: 'ib-tag-state' });
    const newName = el('input', { type: 'text', maxlength: 30, value: (tags.tags.some((t) => t.name === b.title) ? '' : b.title || ''), placeholder: '새 태그 이름(예: 진로 독서)', 'aria-label': '새 태그 이름' });
    const pickTag = async (id) => { tagSet.clear(); if (id) tagSet.add(id); drawTags(); await mutate('inbox_update', b.id, { tag_ids: [...tagSet] }); };
    const drawTags = () => {
      tagsBox.innerHTML = '';
      tags.tags.forEach((t) => tagsBox.appendChild(el('button', { type: 'button', class: (tagSet.has(t.id) ? 'on' : '') + tagC(t.id), text: t.name, onclick: () => pickTag(tagSet.has(t.id) ? null : t.id) })));
      if (!tags.tags.length) tagsBox.appendChild(el('span', { class: 'muted', text: '아직 태그가 없습니다. 오른쪽에서 새로 만드세요.' }));
      const cur = tags.tags.find((t) => tagSet.has(t.id));
      tagCard.classList.toggle('need', !cur);
      tagState.textContent = cur ? `✔ '${cur.name}' 태그를 붙여 보냅니다` : '👉 태그를 골라 주세요 — 붙이면 태그별 기록에서 이 자료를 한 번에 AI 변환할 수 있습니다';
    };
    const makeTag = async () => {
      const nm = newName.value.trim();
      if (!nm) { toast('새 태그 이름을 적어 주세요.'); newName.focus(); return; }
      const ex = tags.tags.find((t) => t.name === nm);
      if (ex) { toast(`'${nm}' 태그가 이미 있어 그 태그를 골랐습니다.`); newName.value = ''; await pickTag(ex.id); return; }
      const r = await mutate('add_tag', nm);
      if (!r) return;
      tags.tags = r.tags; IB.tags = r.tags; newName.value = '';
      toast(`'${nm}' 태그를 만들어 골랐습니다. 태그 관리에도 보입니다.`);
      await pickTag(r.id);
    };
    newName.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); makeTag(); } });
    tagCard.append(el('div', { class: 'ib-tag-head' }, [el('b', { text: '🏷 태그 붙이기 (권장)' }), el('span', { class: 'muted', text: '보내는 모든 기록에 붙습니다 / 태그 관리와 같은 목록' })]),
      tagState, tagsBox,
      el('div', { class: 'ib-tag-new' }, [newName, el('button', { type: 'button', text: '+ 새 태그 만들기', onclick: makeTag })]));
    drawTags();
    const itemSel = slotSelect(`${b.group_id}:${b.item}`, b.group_id);
    itemSel.addEventListener('change', async () => { const [, item] = itemSel.value.split(':'); if (await mutate('inbox_update', b.id, { item })) loadBatch(); });
    body.append(
      tagCard,
      el('div', { class: 'map-row' }, [el('label', {}, ['보낼 항목', itemSel]), el('label', {}, ['기본 날짜', date]), el('span', { class: 'hint', style: 'margin:0', text: '(제목 줄에 날짜가 있으면 그 날짜를 씁니다)' })]),
      el('div', { class: 'wsection' }, [
        el('h3', { text: `${r.students.length}명 ${r.send_rows}건 추가` }),
        el('div', { class: 'muted', text: `기존 기록 덮어쓰기 없음 / 제외 ${r.excluded}건 / 회차는 학생마다 이어서 붙습니다` }),
        el('div', { style: 'margin-top:8px' }, r.students.map((s) => el('span', { class: 'tag', text: `${s.name} ${s.count}건` }))),
      ]),
    );
    const sendBtn = el('button', { type: 'button', class: 'primary', text: `${r.students.length}명 ${r.send_rows}건 보내기` });
    const doSend = async (action) => {
      if (!tagSet.size && !(await confirmBox('태그를 고르지 않았습니다. 태그 없이 보낼까요?\n\n보낸 뒤에도 보낸 묶음 화면의 [태그 지정]으로 이 묶음의 기록 전체에 한꺼번에 붙일 수 있습니다.', '태그 없이 보내기'))) return;
      const res = await mutate('inbox_send', b.id, action);
      if (!res) return;
      const tids = [...tagSet];
      if (tids.length) actionToast(`${res.students}명 ${res.records}건 보냈습니다.`, tids.length > 1 ? '태그 골라 AI 변환하기' : '이 태그로 AI 변환하기', () => batchTagWork(b, tids), 15000);
      else toast(`${res.students}명 ${res.records}건 보냈습니다.`);
      await refreshInboxBadge();
      renderInboxList();
      loadBatch();
    };
    if (r.closed.length) {
      body.appendChild(el('div', { class: 'warn', style: 'margin-top:12px' }, [
        el('b', { text: `마감된 학생 ${r.closed.length}명: ` }), r.closed.map((s) => `${s.student_no} ${s.name}`).join(', '), el('br'),
        '마감된 학생에게는 그대로 보낼 수 없습니다. ',
        el('button', { type: 'button', class: 'btn-close', text: '마감 해제하고 보내기', onclick: async () => { if (await confirmBox(`${r.closed.length}명의 마감을 해제하고 보냅니다. 보낸 뒤 다시 검토·마감하세요.`, '보내기')) doSend('reopen'); } }), ' ',
        el('button', { type: 'button', text: '이 학생들은 제외하고 보내기', onclick: () => doSend('exclude') }),
      ]));
      sendBtn.disabled = true;
    }
    sendBtn.addEventListener('click', () => doSend('block'));
    body.appendChild(el('div', { class: 'sheet-foot' }, [
      el('button', { type: 'button', text: '← 정제', onclick: async () => { if (await mutate('inbox_stage', b.id, 'refine')) loadBatch(); } }),
      saveRawBtn(b), el('span', { class: 'spacer' }), sendBtn]));
  }
  // 원문 저장(v1.1.9): 학생이 확정된 행의 정제 전 원문을 xlsx로(매칭 뒤라 학번·이름이 확정된 것만)
  function saveRawBtn(b) {
    return el('button', { type: 'button', text: '📄 원문 저장', title: '학생이 확정된 행의 정제 전 원문(OCR 글·붙여 넣은 글)을 학번·이름과 함께 엑셀 파일로 저장합니다. 앱 기록은 바뀌지 않습니다',
      onclick: async () => { const r = await call('inbox_save_raw', b.id); if (r) toast(`${r.students}명 ${r.count}건의 원문을 저장했습니다.`); } });
  }
  // 보낸 묶음: 이 묶음으로 넣은 기록 전체(여러 학생)에 태그 붙이기·빼기(20초 되돌리기)
  async function sentTags(b) {
    const info = await call('inbox_sent_info', b.id);
    if (!info) return;
    if (!info.record_ids.length) { toast('이 항목에 남아 있는 기록이 없습니다.'); return; }
    const all = await call('tags');
    const names = Object.fromEntries(((all && all.tags) || []).map((t) => [String(t.id), t.name]));
    const now = Object.entries(info.tag_counts).map(([id, n]) => `${names[id] || '?'} ${n}건`).join(', ');
    openSheet((box) => {
      box.style.height = 'auto';
      box.style.width = 'min(600px, 92vw)';
      const tags = tagPicker([], (all && all.tags) || []);
      const run = async (mode) => {
        const tids = tags.value();
        if (!tids.length) { toast('태그를 고르세요.'); return; }
        const r = await mutate('tag_records_undoable', info.record_ids, tids, mode);
        if (!r) return;
        closeSheet();
        const n = new Set(r.pairs.map((p) => p[0])).size;
        actionToast(`${n}건의 태그를 ${mode === 'add' ? '바꿨습니다' : '뺐습니다'}.`, '되돌리기', async () => {
          if (await mutate('undo_tag_records', r.pairs, mode)) toast('되돌렸습니다.');
        }, 20000);
      };
      addTo(box, el('div', { class: 'sheet-head' }, [el('h2', { text: `이 묶음 기록에 태그 / ${info.students}명 ${info.record_ids.length}건` })]),
        el('p', { class: 'muted', text: now ? `지금 붙은 태그: ${now}` : '지금 붙은 태그가 없습니다.' }),
        info.moved ? el('p', { class: 'hint', text: `다른 항목으로 옮긴 ${info.moved}건은 빼고 합니다.` }) : null,
        tags,
        el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: closeSheet }),
          el('button', { type: 'button', text: '고른 태그 빼기', onclick: () => run('remove') }),
          el('button', { type: 'button', class: 'primary', text: '이 태그로 바꾸기', onclick: () => run('add') })]));
    });
  }
  async function sentTagWork(b) {
    const info = await call('inbox_sent_info', b.id);
    if (!info) return;
    const ids = Object.entries(info.tag_counts || {}).sort((x, y) => y[1] - x[1]).map(([id]) => +id);
    if (!ids.length) { toast('이 묶음 기록에 붙은 태그가 없습니다. 먼저 [🏷 이 묶음 기록에 태그 지정]으로 태그를 붙이세요.', 6000); return; }
    batchTagWork(b, ids);
  }
  // 묶음의 담당·항목 범위로 태그 변환 열기. 태그가 여럿이면 고르게 한다.
  async function batchTagWork(b, ids) {
    const g = (ys.groups || []).find((x) => x.id === b.group_id);
    const scope = g && g.kind === 'homeroom' ? `c:${g.grade}-${g.class_no}` : '';
    const slot = g && g.kind === 'homeroom' ? `i:${b.item}` : `g:${b.group_id}:${b.item}`;
    let tid = ids[0];
    if (ids.length > 1) {
      const all = await call('tags');
      const names = Object.fromEntries(((all && all.tags) || []).map((t) => [t.id, t.name]));
      tid = await new Promise((resolve) => openSheet((box) => {
        box.style.height = 'auto'; box.style.width = 'min(480px, 92vw)';
        box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: '어느 태그로 AI 변환할까요?' })]),
          el('p', { class: 'hint', text: `범위: ${g ? g.label || g.name : ''} / ${ITEM_LABELS[b.item] || b.item}` }),
          el('div', { class: 'tw-applied-list' }, ids.map((id) => el('button', { type: 'button', text: names[id] || `태그 ${id}`, onclick: () => { closeSheet(); resolve(id); } }))),
          el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: () => { closeSheet(); resolve(null); } })]));
      }));
      if (!tid) return;
    }
    goTagWork(tid, slot, 'trial', scope);
  }
  // 보낸 묶음: 이 묶음으로 넣은 기록을 모든 학생에서 지우기(되돌릴 수 없음 → '확인' 입력)
  // 이미 보낸 행: 접어 두고 고칠 수 없게(회차·학생·보낸 내용만)
  function sentFold(open) {
    const v = IB.view;
    const rounds = (v.batch.meta.rounds || []);
    const t = el('table', { class: 'tbl match-tbl ib-sent-tbl' });
    t.appendChild(el('tr', {}, ['회차', '원본 위치', '학생', '보낸 내용'].map((h) => el('th', { text: h }))));
    v.sentRows.forEach((r) => t.appendChild(el('tr', {}, [el('td', { text: r.round ? `${r.round}회` : '-' }), el('td', { text: r.source_ref }),
      el('td', { text: `${r.student_no || '-'} ${r.matched_name || r.ext_name || ''}` }), el('td', {}, [el('div', { class: 'snip', text: r.text })])])));
    return el('details', { class: 'ib-sent-fold', open: !!open }, [
      el('summary', {}, [el('b', { text: `✔ 이미 보낸 행 ${v.sentRows.length}건` }),
        el('span', { class: 'muted', text: ` — ${rounds.map((x) => `${x.n}회 ${String(x.at || '').slice(5, 16)} / ${x.summary}`).join(' / ')} (고칠 수 없음, 다시 보내지 않음)` })]), t]);
  }
  async function sentDelete(b, rnd) {
    const info = await call('inbox_sent_info', b.id, rnd || null);
    if (!info) return;
    const n = info.deletable.length;
    if (!n) { alertBox('지울 수 있는 기록이 없습니다(마감된 학생이거나 다른 항목으로 옮긴 기록만 남음).'); return; }
    const lines = [`${rnd ? `${rnd}회로` : '이 묶음으로'} 넣은 기록 ${n}건을 모든 학생에서 지웁니다.`];
    if (info.edited) lines.push(`· 보낸 뒤 고친 기록 ${info.edited}건도 함께 지워집니다.`);
    if (info.with_cands) lines.push(`· 정제 후보가 있는 기록 ${info.with_cands}건의 후보도 함께 지워집니다.`);
    if (info.closed) lines.push(`· 마감된 학생 ${info.closed_students}명의 기록 ${info.closed}건은 지우지 않습니다.`);
    if (info.moved) lines.push(`· 다른 항목으로 옮긴 ${info.moved}건은 지우지 않습니다.`);
    lines.push(info.closed || info.moved ? '남는 기록이 있는 회차는 보낸 것으로 그대로 둡니다.' : '지운 행은 다시 \'안 보냄\'이 되어 ④ 보내기 검토에서 고쳐 다시 보낼 수 있습니다.');
    if (!(await typedConfirm(lines.join('\n'), rnd ? `${rnd}회 삭제` : '모두 삭제'))) return;
    const r = await mutate('inbox_delete_sent', b.id, TYPED_WORD, rnd || null);
    if (!r) return;
    $('actionToast').hidden = true; // 지운 기록의 태그 되돌리기는 더 쓸 수 없음
    toast(`${r.students}명 ${r.deleted}건을 지웠습니다.${r.reopened ? ' 보내기 검토로 돌아왔습니다.' : ''}`, 5000);
    await refreshInboxBadge();
    renderInboxList();
    loadBatch();
  }
  function renderSent(body) {
    const v = IB.view;
    const b = v.batch;
    const rounds = b.meta.rounds || [];
    const moreBtn = el('button', { type: 'button', class: 'primary', text: '+ 자료 더 넣기', title: '같은 묶음(같은 항목·태그)에 새 자료를 가져와 아직 안 보낸 것만 보냅니다', onclick: async () => {
      if (await mutate('inbox_stage', b.id, 'import')) { IB.raw = null; IB.shared = null; await refreshInboxBadge(); renderInboxList(); loadBatch(); }
    } });
    body.append(el('div', { class: 'wsection', style: 'margin-top:0' }, [el('h3', { text: `✔ 보낸 기록 ${b.sent_summary}` }),
      el('p', { class: 'hint', text: '나중에 같은 활동의 자료가 더 생기면 [+ 자료 더 넣기]로 이 묶음에 가져와 보내세요. 이미 보낸 행은 접어 두고 다시 보내지 않습니다(기록 중복 방지). 태그는 앞 회차와 같게 붙습니다. 하나씩 고칠 때는 항목별 기록에서 합니다.' }),
      el('div', { class: 'ib-rounds' }, rounds.map((x) => el('div', { class: 'ib-round' }, [el('b', { text: `${x.n}회` }), el('span', { class: 'muted', text: String(x.at || '') }), el('span', { text: x.summary }),
        el('span', { class: 'spacer' }), el('button', { type: 'button', class: 'small link danger-text', text: '이 회차 기록 지우기', onclick: () => sentDelete(b, x.n) })]))),
      el('div', { class: 'toolbar' }, [
        moreBtn,
        el('button', { type: 'button', text: '항목별 기록에서 보기', onclick: () => openRecords(b.group_id, b.item, (v.sentRows[0] || {}).student_no) }),
        el('button', { type: 'button', text: '🏷 이 묶음 기록에 태그 지정', onclick: () => sentTags(b) }),
        el('button', { type: 'button', class: 'ai-btn', text: '🤖 태그로 AI 변환', title: '이 묶음 기록에 붙은 태그로 태그별 기록의 AI 변환을 엽니다', onclick: () => sentTagWork(b) }),
        el('span', { class: 'spacer' }),
        el('button', { type: 'button', class: 'danger-text', text: '보낸 기록 모두 삭제', onclick: () => sentDelete(b) }),
        el('button', { type: 'button', class: 'link danger-text', text: '이력에서 지우기', title: 'Inbox 이력만 지웁니다(항목에 들어간 기록은 그대로)', onclick: async () => {
          const msg = `'${b.title}' 묶음을 Inbox 이력에서 지웁니다.\n· 지우는 것: 가져온 원본 표, 매칭·정제 결과\n· 남는 것: 항목에 들어간 기록(그대로 남음)\n· 지운 뒤에는 이 묶음 단위로 태그 지정·모두 삭제를 할 수 없습니다. 기록까지 지우려면 먼저 [보낸 기록 모두 삭제]를 쓰세요.`;
          if (!(await typedConfirm(msg, '이력에서 지우기'))) return;
          if (await mutate('inbox_delete', b.id)) { IB.bid = null; await refreshInboxBadge(); renderInboxList(); renderInboxEmpty(); toast('이력에서 지웠습니다. 보낸 기록은 그대로입니다.'); }
        } }),
      ])]));
    body.appendChild(sentFold(true));
    if (v.rows.length) body.appendChild(el('p', { class: 'muted small-note', text: `보내지 않은 행 ${v.rows.length}건(제외 등)은 [+ 자료 더 넣기] 뒤 다시 가져오면 정리됩니다.` }));
  }

  // =====================================================================
  // v0.4: 스캔 PDF — CLOVA OCR, 페이지 묶기, 학번·이름 규칙 추출, 원본 보기
  // =====================================================================
  const SC = { starts: null, skipped: null, per: 1, timer: null, start: 0, bid: null };
  async function startScanPick(b) {
    const ready = await call('clova_ready');
    if (!ready) return;
    if (!ready.ready) {
      const go = await modal(stepsHtml('스캔 PDF를 읽으려면 키가 필요합니다', [['CLOVA OCR 키(기본)', `네이버 클라우드 플랫폼에 가입하고 CLOVA OCR을 설정한 뒤, 설정 › 연결·모델에 ${escHtml(ready.missing.join(', '))}를 넣어 주세요.`], ['OpenRouter API 키만 있으면', 'Gemini나 Qwen(그림을 보는 AI)으로 읽을 수 있습니다.'], ['가입·발급 안내', '설정 › 연결·모델 화면에 순서대로 적어 두었습니다. 아래 [설정으로 가기]를 누르세요.']]), true, true, '설정으로 가기');
      if (go) { showPanel('settings'); showSettingsTab('conn'); $('clovaGuide').open = true; $('clovaGuide').scrollIntoView(); }
      return;
    }
    const r = await call('inbox_scan_pick', b.id, dropArg());
    if (!r) return;
    SC.starts = null;
    SC.engines = null; SC.mask = null; SC.startBid = null; // 새 PDF는 처음 엔진·설정의 가림 비율로 다시(Codex v1 F2)
    loadBatch();
  }
  function renderScan(body) {
    const b = IB.view.batch;
    const sc = b.meta.scan;
    if (!sc.ocr) { renderScanStart(body, b, sc); return; }
    if (SC.bid !== b.id || !SC.starts) { SC.bid = b.id; SC.starts = sc.starts.slice(); SC.skipped = (sc.skipped || []).slice(); SC.per = sc.per || 1; }
    const per = el('input', { type: 'number', class: 'num', min: 1, value: SC.per });
    body.appendChild(el('div', { class: 'map-row' }, [el('b', { text: `🖨 ${sc.filename} / ${sc.ocr.length}쪽 OCR 완료` }), el('span', { class: 'spacer' }),
      el('label', {}, ['학생당 페이지 수', per]),
      el('button', { type: 'button', text: '이 간격으로 다시 나누기', onclick: () => { SC.per = Math.max(1, +per.value || 1); SC.starts = []; for (let i = 0; i < sc.ocr.length; i += SC.per) SC.starts.push(i); SC.skipped = []; renderBatch(); } })]));
    body.appendChild(el('p', { class: 'hint', text: '학생 경계가 밀렸다면 페이지의 [여기서 새 학생]을 켜고 끄세요. 백지·표지는 [빼기]. 학번·이름은 각 학생 첫 페이지 머리글에서 규칙으로 읽습니다(AI 미사용).' }));
    const statusSlot = el('div', {});
    body.appendChild(statusSlot);
    const list = el('div', {});
    const summary = el('span', {});
    const go = el('button', { type: 'button', class: 'primary btn-confirm', text: '확정하고 매칭으로' });
    body.append(list, el('div', { class: 'sheet-foot' }, [summary, el('span', { class: 'spacer' }), go]));
    go.addEventListener('click', async () => {
      const r = await mutate('inbox_scan_confirm', b.id, SC.starts, SC.skipped);
      if (!r) return;
      toast(`${r.count}명분을 만들었습니다. 학생 매칭을 확인하세요.`);
      SC.starts = null;
      loadBatch();
    });
    (async () => {
      const r = await call('inbox_scan_groups', b.id, SC.starts, SC.skipped);
      if (!r) return;
      statusSlot.replaceWith(scanStatusBar(b, sc, r));
      const firstOf = {};
      r.groups.forEach((g) => { firstOf[g.pages[0]] = g; });
      const skip = new Set(SC.skipped);
      const starts = new Set(SC.starts);
      r.page_texts.forEach((t, p) => {
        const g = firstOf[p];
        if (g) list.appendChild(el('div', { class: 'sec-title', style: 'margin-top:10px' }, [`학생 ${g.index + 1}`,
          g.ext_no || g.ext_name ? el('span', { class: 'tag', text: `읽은 값: ${g.ext_no || '학번?'} ${g.ext_name || '이름?'}` }) : el('span', { class: 'tag warn-tag', text: '학번·이름을 읽지 못함' }),
          el('span', { class: 'muted', text: `${g.pages.map((x) => x + 1).join('·')}쪽` })]));
        const isSkip = skip.has(p);
        const rv = (r.review || [])[p] || null; // 두 엔진으로 읽었을 때만
        const L = (e) => (r.labels || {})[e] || e;
        const using = rv && rv.pick && !['edit', 'legacy', 'frozen'].includes(rv.pick) ? L(rv.pick) : '';
        const needText = !rv ? '' : rv.errors.length ? `${rv.errors.map(L).join('·')} 실패${using ? ` / ${using} 글 사용` : ''}`
          : rv.need ? `확인 필요 (비슷한 정도 ${Math.round((rv.ratio || 0) * 100)}%${rv.merged ? ', AI 조합 글 있음' : ''})` : '';
        const toggleSkip = () => { if (isSkip) SC.skipped = SC.skipped.filter((x) => x !== p); else SC.skipped.push(p); renderBatch(); };
        list.appendChild(el('div', { class: 'ref-card', style: isSkip ? 'opacity:.5' : '' }, [
          el('div', { class: 'rcard-head', style: 'flex-wrap:wrap' }, [el('b', { text: `${p + 1}쪽` }),
            el('label', { class: 'inline', style: 'margin:0' }, [el('input', { type: 'checkbox', disabled: p === 0, checked: p === 0 || starts.has(p), onchange: (e) => { if (e.target.checked) SC.starts.push(p); else SC.starts = SC.starts.filter((x) => x !== p); renderBatch(); } }), '여기서 새 학생']),
            needText ? el('span', { class: 'review-need', text: needText }) : null,
            rv ? el('button', { type: 'button', class: 'small' + (rv.need ? ' primary' : ''), text: rv.need ? '확인하고 고르기' : '두 결과 보기', title: '두 엔진의 쪽 전체 글을 원본과 나란히 보고 고릅니다', onclick: () => showDiffReview(b.id, p) })
              : el('button', { type: 'button', class: 'small', text: '원본 보기', onclick: () => showOriginal(b.id, [p], { grouping: true }) }),
            rv && using && !rv.need && !rv.errors.length ? el('span', { class: 'tag', text: `${using} 글${rv.auto ? '' : ' (고름)'}` }) : '',
            rv && ['frozen', 'legacy'].includes(rv.pick) ? el('span', { class: 'tag', title: '이전 버전에서 만든 이 쪽 글을 그대로 씁니다. [두 결과 보기]에서 새로 고를 수 있습니다', text: rv.picked_before ? '예전에 고른 글' : '예전 버전 글' }) : '',
            (r.edited || []).includes(p) ? el('span', { class: 'tag', text: '직접 고침' }) : null,
            (r.layouts || [])[p] && r.layouts[p].cols === 2 ? el('span', { class: 'tag', text: '2단으로 읽음' }) : null,
            (r.layouts || [])[p] && r.layouts[p].warn ? el('span', { class: 'tag warn-tag', text: `기울어짐 약 ${Math.abs(Math.round(r.layouts[p].measured))}° — 다시 스캔 권장` }) : null,
            t.trim() ? null : el('span', { class: 'tag warn-tag', text: '글자 없음' }),
            el('span', { class: 'spacer' }),
            isSkip ? el('button', { type: 'button', class: 'small', text: '↩ 되살리기', onclick: toggleSkip })
              : el('button', { type: 'button', class: 'small btn-skip', text: '페이지 빼기', onclick: toggleSkip })]),
          el('div', { class: 'snip', style: 'max-width:none', text: t.split('\n').slice(0, 3).join('\n') || '(인식된 글자 없음)' }),
        ]));
      });
      summary.innerHTML = '';
      summary.append(el('b', { text: `${r.groups.filter((g) => !g.empty).length}명분` }), el('span', { class: 'muted', text: ` / 뺀 쪽 ${SC.skipped.length}개` }));
    })();
  }
  // 읽을 엔진(v1.1.10, 사용자 지정 2026-12-03): 셋 중 하나(단독) 또는 둘(하이브리드, 쪽 전체를 나란히 비교). 먼저 고른 것이 기본
  const OCR_ENGINES = [
    ['clova', 'CLOVA', '네이버 CLOVA OCR. 인쇄 글자·또박또박 쓴 손글씨에 빠릅니다. 흘려 쓴 글씨·원고지는 약합니다.'],
    ['gemini', 'Gemini', 'Google Gemini 3.1 Flash Lite(그림을 보는 AI). 흐린 손글씨·표에 강한 편입니다. 쪽당 약 3원.'],
    ['qwen', 'Qwen', 'Qwen3 VL(그림을 보는 AI). 손으로 그린 그림도 설명합니다. 쪽당 약 1~3원.'],
  ];
  function renderScanStart(body, b, sc) {
    const box = el('div', {});
    body.appendChild(box);
    (async () => {
      const ready = await call('clova_ready');
      if (!ready) return;
      const can = { clova: ready.clova, qwen: ready.openrouter, gemini: ready.openrouter };
      // 다른 묶음(새 PDF)을 열면 처음 값으로, 같은 묶음을 다시 열 때만 앞 선택 유지(Codex v1 F2)
      if (SC.startBid !== b.id) { SC.startBid = b.id; SC.engines = null; SC.mask = null; SC.vmodels = {}; }
      if (!SC.engines) SC.engines = (sc.engines && sc.engines.length ? sc.engines : [can.clova ? 'clova' : 'gemini']).filter((e) => can[e]);
      SC.engines = SC.engines.filter((e) => can[e]);
      const visOf = () => SC.engines.filter((e) => e !== 'clova');
      const slotOf = (e) => (e === 'gemini' ? sc.gem : sc.ai) || {};
      // 이미 그림 AI에 보낸 쪽이 있으면 서버는 처음 가림 비율을 그대로 쓴다 → 화면도 그 값으로 고정
      const sentSlot = ['qwen', 'gemini'].map(slotOf).find((x) => (x.pages || []).some((p) => p));
      const lockedMask = sentSlot ? +(sentSlot.mask || 0) : sc.vmask != null ? +sc.vmask : null; // 읽을 단을 바꿔 지웠어도 묶음 가림 비율 유지(서버와 같음)
      if (lockedMask != null) SC.mask = lockedMask;
      else if (SC.mask == null) SC.mask = ready.mask;
      const noKey = !ready.clova && !ready.openrouter;
      const per = el('input', { type: 'number', class: 'num', min: 1, value: sc.per || 1 });
      const est = el('span', { class: 'muted' });
      const upd = () => {
        const n = Math.max(1, +per.value || 1);
        const rem = sc.pages % n;
        est.textContent = `약 ${Math.ceil(sc.pages / n)}명분${rem ? ` / 나누어떨어지지 않음(마지막 학생 ${rem}쪽) — 다음 단계에서 고칠 수 있습니다` : ''}`;
      };
      per.addEventListener('input', upd);
      upd();
      const modeGrid = el('div', { class: 'ocr-modes' }); // 넓은 창에서는 세 상자를 나란히(한 화면에 [OCR 시작]까지 보이게)
      const modeNote = el('p', { class: 'hint', style: 'margin:6px 0 0' });
      const modeBox = el('div', { class: 'wsection' }, [el('h3', { text: '읽을 엔진 (하나 또는 둘)' }), modeGrid, modeNote]);
      const drawEngines = () => {
        modeGrid.innerHTML = '';
        OCR_ENGINES.forEach(([e, label, desc]) => {
          const on = SC.engines.includes(e);
          const why = can[e] ? '' : e === 'clova' ? ' — CLOVA 키가 없습니다' : ' — OpenRouter 키가 없습니다';
          const full = !on && SC.engines.length >= 2;
          const rank = SC.engines.indexOf(e);
          modeGrid.appendChild(el('label', { class: 'ocr-mode' + (can[e] ? '' : ' off') + (full ? ' full' : ''), title: full ? '엔진은 두 개까지 고를 수 있습니다. 하나를 먼저 빼세요.' : '' }, [
            el('input', { type: 'checkbox', checked: on, disabled: !can[e] || full, onchange: (ev) => {
              if (ev.target.checked) SC.engines.push(e); else SC.engines = SC.engines.filter((x) => x !== e);
              drawEngines(); drawOpts();
            } }),
            el('span', { class: 'ocr-mode-text' }, [el('span', { class: 'ocr-mode-head' }, [el('b', { class: 'ocr-mode-name', text: label }),
              el('span', { class: 'ocr-mode-on', text: SC.engines.length === 2 ? (rank === 0 ? '✓ 기본' : '✓ 비교') : '✓ 선택함' })]),
              el('span', { class: 'ocr-mode-desc', text: `${desc}${why}` })])]));
        });
        const n = SC.engines.length;
        modeNote.textContent = n === 0 ? '엔진을 하나 이상 고르세요.'
          : n === 1 ? `${ENG_LABEL[SC.engines[0]]} 하나로 읽습니다. 하나 더 고르면 두 결과를 쪽마다 나란히 비교할 수 있습니다(시간·비용 더 듦).`
            : `${ENG_LABEL[SC.engines[0]]}(기본)와 ${ENG_LABEL[SC.engines[1]]}로 따로 읽어 쪽마다 나란히 보여 줍니다. 고르지 않은 쪽은 먼저 고른 ${ENG_LABEL[SC.engines[0]]} 글을 쓰고, 두 결과가 많이 다른 쪽은 '확인 필요'로 표시합니다.`;
        if (startBtn) startBtn.disabled = noKey || !n;
      };
      if (noKey) modeBox.appendChild(el('p', { class: 'warn' }, ['CLOVA OCR 키와 OpenRouter API 키가 모두 없어 읽을 수 없습니다. 키를 넣은 뒤 다시 여세요. ',
        el('button', { type: 'button', class: 'small', text: '설정으로 가기', onclick: () => { showPanel('settings'); showSettingsTab('conn'); $('clovaGuide').open = true; $('clovaGuide').scrollIntoView(); } })]));
      else if (!ready.clova || !ready.openrouter) modeBox.appendChild(el('p', { class: 'hint', text: '키는 설정 › 연결·모델에서 넣습니다.' }));
      if (SC.colsBid !== b.id) { SC.colsBid = b.id; SC.cols = sc.cols || 'off'; SC.side = sc.side || 'both'; }
      // 단 나누기·읽을 단: 한 상자에 두 묶음, 읽는 방식처럼 상자 버튼으로 고름(사용자 지정 2026-11-26)
      const SHORT_COLS = { auto: '여백이 있는 쪽만 2단으로', two: '모든 쪽을 가운데 기준으로', off: '줄 그대로 읽음' };
      const SHORT_SIDES = { both: '두 단 모두 읽음', right: '왼쪽 단(지문 등) 빼기', left: '오른쪽 단 빼기' };
      const pickGrid = (name, list, short, cur, set) => el('div', { class: 'ocr-modes ocr-modes-sm' }, list.map(([k, t, d]) => el('label', { class: 'ocr-mode ocr-mode-sm', title: d }, [
        el('input', { type: 'radio', name, value: k, checked: cur === k, onchange: () => set(k) }),
        el('span', { class: 'ocr-mode-text' }, [el('span', { class: 'ocr-mode-head' }, [el('b', { class: 'ocr-mode-name', text: t }), el('span', { class: 'ocr-mode-on', text: '✓' })]),
          el('span', { class: 'ocr-mode-desc', text: short[k] })])])));
      // 읽을 단을 바꾸면 그림 AI가 읽은 쪽은 지우고 다시 읽는다(그림 범위가 달라짐) — 시작 전에 미리 알림(2차 검토 6)
      const sideNote = el('div', { class: 'warn', style: 'margin-top:8px', hidden: true });
      const sideChanged = () => (SC.side || 'both') !== (sc.side || 'both');
      const visSentN = () => ['qwen', 'gemini'].reduce((n, e) => n + (slotOf(e).pages || []).filter((x) => x).length, 0);
      const drawSideNote = () => {
        const n = visSentN();
        sideNote.hidden = !(sideChanged() && n);
        sideNote.textContent = `읽을 단을 바꾸면 그림 AI가 이미 읽은 ${n}쪽을 지우고 다시 읽습니다(쪽당 비용, 가림 비율은 그대로). CLOVA 결과는 다시 부르지 않고 새 단으로 다시 배치합니다.`;
      };
      const layoutBox = el('div', { class: 'wsection ocr-layout-box' }, [
        el('div', { class: 'ocr-layout-grid' }, [
          el('div', {}, [el('h3', { text: '단 나누기' }), pickGrid('ocrCols', OCR_COLS, SHORT_COLS, SC.cols, (k) => { SC.cols = k; })]),
          el('div', {}, [el('h3', { text: '읽을 단' }), pickGrid('ocrSide', OCR_SIDES, SHORT_SIDES, SC.side, (k) => { SC.side = k; drawSideNote(); drawOpts(); })])]),
        sideNote,
        el('p', { class: 'hint', text: '좌우 2단 학습지는 왼쪽 단 → 오른쪽 단 순서로 읽고, 기울어진 스캔은 바로잡습니다(단 나누기는 CLOVA가 찾은 글자 위치로, 그림 AI는 지시로 같은 순서를 따름). 한쪽이 지문이면 그 단을 빼세요(제목·학번·이름 줄은 남김). 마우스를 올리면 자세한 설명이 보입니다.' })]);
      const opts = el('div', {});
      const warn = el('div', { class: 'warn ocr-warn', style: 'margin-top:12px' });
      const startBtn = el('button', { type: 'button', class: 'primary', text: 'OCR 시작', disabled: noKey || !SC.engines.length });
      const doneOf = (e) => (e === 'clova' ? (sc.clova || []).filter((x) => x && !x.fail).length : (slotOf(e).pages || []).filter((x) => x && !x.error).length);
      const got = ['clova', 'gemini', 'qwen'].map((e) => [e, doneOf(e)]).filter(([, n]) => n);
      // 중지·중간 실패로 받은 쪽이 있는 묶음(v1.1.10, 사용자 지정 2026-12-03): 받은 결과는 저장돼 있으니 이어 읽거나 받은 쪽까지만 쓰기
      const prevEs = sc.engines && sc.engines.length ? sc.engines : (sc.clova || sc.ai || sc.gem ? engsOf(sc.mode) : []);
      const resume = got.length ? el('div', { class: 'ocr-resume' }, [
        el('b', { text: `중지 전까지 받은 쪽: ${got.map(([e, n]) => `${ENG_LABEL[e]} ${n} / ${sc.pages}쪽`).join(', ')}` }),
        el('div', { class: 'hint', style: 'margin:4px 0 8px', text: '받은 결과는 저장돼 있습니다. 이어 읽으면 받은 쪽은 다시 보내지 않습니다. 아래에서 엔진을 바꿔 [OCR 시작]을 눌러도 받은 결과는 그대로 씁니다.' }),
        prevEs.some((e) => !can[e]) ? el('div', { class: 'warn', style: 'margin:0 0 8px', text: `${prevEs.filter((e) => !can[e]).map((e) => ENG_LABEL[e]).join('·')} 키가 없어 이어 읽을 수 없습니다. [받은 쪽까지만 쓰기]를 쓰거나 설정 › 연결·모델에서 키를 넣어 주세요.` }) : '',
        el('div', { class: 'map-row', style: 'gap:8px;flex-wrap:wrap' }, [
          prevEs.length ? el('button', { type: 'button', class: 'primary', text: '남은 쪽 이어 읽기', disabled: prevEs.some((e) => !can[e]),
            title: prevEs.some((e) => !can[e]) ? `${prevEs.filter((e) => !can[e]).map((e) => ENG_LABEL[e]).join('·')} 키가 없어 이어 읽을 수 없습니다. [받은 쪽까지만 쓰기]를 쓰거나 설정에서 키를 넣어 주세요` : `${prevEs.map((e) => ENG_LABEL[e]).join('·')}로 아직 받지 못한 쪽만 읽습니다`,
            onclick: () => { runOcr(b, Math.max(1, +per.value || 1), prevEs, { mask: lockedMask != null ? lockedMask : SC.mask }); } }) : '',
          el('button', { type: 'button', text: '받은 쪽까지만 쓰기', title: '읽지 못한 쪽은 \'읽지 않음\'으로 두고 페이지 묶기로 넘어갑니다(어느 엔진도 못 읽은 쪽은 자동으로 뺌). 나중에 [남은 쪽 읽기]로 이어 읽을 수 있습니다',
            onclick: async () => {
              const r = await mutate('inbox_scan_use_partial', b.id);
              if (!r) return;
              toast(`받은 쪽으로 넘어갑니다.${r.skipped.length ? ` 읽지 않은 ${r.skipped.length}쪽은 뺐습니다(되살리기·남은 쪽 읽기 가능).` : ''}`, 6000);
              SC.starts = null; loadBatch();
            } })])]) : null;
      box.append(
        // 파일 줄은 한 줄로(이름·쪽 수, 학생당 페이지 수, 예상 인원) — 한 화면에 [OCR 시작]까지 보이게
        el('div', { class: 'wsection ocr-file', style: 'margin-top:0' }, [el('div', { class: 'map-row' }, [el('b', { class: 'ocr-file-name', text: `🖨 ${sc.filename} / ${sc.pages}쪽` }),
          el('label', { title: '백지가 섞여 있어도 다음 단계에서 페이지를 빼거나 경계를 옮길 수 있습니다.' }, ['학생 1명당 페이지 수 (단면 1 / 양면 2)', per]), est])]),
        resume || '', modeBox, layoutBox, opts, warn, // DOM append는 null을 'null' 글자로 붙인다(W10) — 빈 값은 ''로
        el('div', { class: 'sheet-foot' }, [dropZone(el('button', { type: 'button', class: 'file-pdf', text: '다른 PDF 고르기', onclick: () => startScanPick(b) }), 'pdf'), el('span', { class: 'spacer' }), startBtn]),
      );
      let unmasked = false; // 그림 AI만: 가리지 않고 보내기
      const visNames = () => visOf().map((e) => ENG_LABEL[e]).join('·');
      function drawOpts() {
        opts.innerHTML = '';
        const useAi = visOf().length > 0;
        const noClova = !SC.engines.includes('clova');
        const lines = [];
        // 노란 안내: 줄마다 같은 갈색 굵은 글씨, 넓은 창에서는 한 줄씩(자세한 조건은 마우스를 올리면 보임)
        if (!noClova) lines.push('<div>⚠ 스캔 이미지가 그대로 네이버 CLOVA OCR로 전송됩니다(손으로 쓴 이름·학번 포함).</div>');
        if (useAi) {
          // 실제로 보낼 가림 비율 기준(0%면 '가리지 않은 … 전체가', Codex v1 F2)
          const ml = visOf().map((e) => (e === 'gemini' ? ready.gemini_model_label : ready.ai_model_label)).join(', ');
          lines.push(`<div class="ocr-ai-line" title="학습 차단·보존 안 함 조건을 받는 제공업체에만 보내고, 없으면 보내지 않습니다. 쪽마다 한 번만 보냅니다(모델 단가 기준 추정). 모델: ${escHtml(ml)}"></div>`);
          const pct = el('b', { text: `${Math.round(SC.mask * 100)}%` });
          const range = el('input', { type: 'range', min: 0, max: 40, step: 1, value: Math.round(SC.mask * 100), style: 'width:220px' });
          const img = el('img', { alt: '첫 쪽 미리보기' }); // 첫 쪽 위쪽만 잘라 보여 줌(가림 확인용, 화면 높이 아끼기)
          let t = null;
          const preview = () => { clearTimeout(t); t = setTimeout(async () => { const r = await call('inbox_scan_mask_preview', b.id, effMask()); if (r) img.src = r.src; }, 250); };
          range.addEventListener('input', () => { SC.mask = (+range.value) / 100; pct.textContent = `${range.value}%`; aiLine(); preview(); });
          // 첫 쪽 위 40%가 통째로 보이게 줄여 보여 주고, [크게 보기]로 첫 쪽 전체(Codex v1 F3)
          const bigBtn = el('button', { type: 'button', class: 'small', text: '크게 보기', onclick: () => {
            if (!img.src) return;
            openBigView(img.src, '첫 쪽 전체', `${visNames()}에 보낼 첫 쪽 그림(흰 부분이 가린 곳, 가림 ${Math.round(effMask() * 100)}%). 다른 쪽은 배치가 다를 수 있습니다.${(SC.side || 'both') !== 'both' ? ' 가림 높이 확인용 전체 폭입니다 — 실제로는 고른 단만 잘라 보냅니다.' : ''}`);
          } });
          const secL = el('div', { class: 'ocr-mask-left' }, [
            el('div', { class: 'map-row' }, [el('b', { text: `${visNames()}에 보낼 때 머리글(학번·이름) 가리기` }), range, pct, bigBtn]),
            el('p', { class: 'hint', text: '오른쪽 첫 쪽 미리보기에서 학번·이름 칸이 흰색으로 덮이게 맞추세요(이 PC 안에서 처리).' }),
            lockedMask != null ? el('p', { class: 'hint', style: 'color:var(--warn-text);font-weight:700', text: `이미 그림 AI에 보낸 쪽이 있어 처음 가림 비율(${Math.round(lockedMask * 100)}%)로 이어 읽습니다. 비율을 바꾸려면 OCR을 처음부터 다시 해야 합니다.` }) : '']);
          if (lockedMask != null) range.disabled = true;
          // 그림 AI 모델: 이번 묶음에 쓸 모델(처음 값은 설정, 이미 보낸 쪽이 있으면 처음 모델 그대로 — v1.1.10)
          SC.vmodels = SC.vmodels || {};
          const vmRow = el('div', { class: 'map-row', style: 'flex-wrap:wrap;gap:10px;margin-top:6px' }, visOf().map((e) => {
            const sent = (slotOf(e).pages || []).some((x) => x) && !sideChanged(); // 읽을 단을 바꾸면 지우고 다시 읽으니 모델도 새로 고를 수 있음
            const cur = sent ? slotOf(e).model : (SC.vmodels[e] || (e === 'gemini' ? ready.gemini_model : ready.ai_model));
            const sel = el('select', { 'aria-label': `${ENG_LABEL[e]} 모델`, disabled: sent, title: sent ? '이미 보낸 쪽이 있어 처음 모델로 이어 읽습니다' : '' },
              ((ready.vision_models || {})[e] || []).map(([id, t]) => el('option', { value: id, text: t, selected: id === cur })));
            sel.addEventListener('change', () => { SC.vmodels[e] = sel.value; });
            return el('label', { class: 'inline', style: 'margin:0' }, [`${ENG_LABEL[e]} 모델`, sel]);
          }));
          secL.appendChild(vmRow);
          const sec = el('div', { class: 'wsection ocr-mask' }, [secL, zoomBox(img, el('div', { class: 'ocr-mask-prev', title: '첫 쪽 위 40% — 끌어서 아래도 보고, 휠로 확대' }), { caption: (SC.side || 'both') !== 'both' ? `가림 높이 확인용 첫 쪽 전체 폭(흰 부분이 가린 곳) — 실제로는 고른 단만 잘라 ${visNames()}에 보냄` : `${visNames()}에 보낼 첫 쪽 그림(흰 부분이 가린 곳)` })]);
          if (noClova) {
            secL.appendChild(el('label', { class: 'inline', style: 'display:block;margin-top:6px' }, [
              el('input', { type: 'checkbox', checked: unmasked, disabled: lockedMask != null, title: lockedMask != null ? '이미 보낸 쪽이 있어 처음 가림 비율로 이어 읽습니다' : '', onchange: async (e) => {
                if (e.target.checked && !ready.consent) {
                  const yes = await modal(stepsHtml(`머리글을 가리지 않고 ${visNames()}에 보낼까요?`, [['전송되는 것', `<b>손으로 쓴 이름·학번이 담긴 그림이 OpenRouter와 ${escHtml(visNames())} 제공업체로 전송</b>됩니다(학습 차단·보존 안 함 조건).`], ['가리면', '학번·이름을 자동으로 찾지 못해, 다음 단계에서 학생을 직접 골라야 합니다.'], ['동의 저장', '이 동의는 설정에 저장됩니다(설정 › 연결·모델에서 끌 수 있음).']]), true, true, '동의하고 가리지 않기');
                  if (!yes) { e.target.checked = false; return; }
                  if (!(await mutate('save_config', { ocr_ai_consent: true }))) { e.target.checked = false; return; }
                  ready.consent = true;
                }
                unmasked = e.target.checked; drawOpts();
              } }), ' 가리지 않고 보내기 (학번·이름을 자동으로 찾음, 전송 동의 필요)', el('span', { class: 'muted', text: unmasked ? '' : ' — 가리면 학생 매칭에서 원본을 보고 직접 고릅니다' })]));
          }
          if (unmasked && noClova && lockedMask == null) { range.disabled = true; pct.textContent = '가리지 않음'; }
          opts.appendChild(sec);
          preview();
        }
        lines.push('<div>⚠ 글 AI(OpenRouter)에는 인식한 글에서 찾은 학번·이름 줄을 뺀 내용을 보냅니다. 본문에 쓴 이름은 남을 수 있습니다.</div>');
        warn.innerHTML = lines.join('');
        aiLine();
      }
      // 실제로 보낼 가림 비율: 이어 읽기 고정 값(엔진 공통) > 가리지 않기 > 슬라이더 — 서버와 같은 순서(Codex 검토 3)
      function effMask() { return lockedMask != null ? lockedMask : !SC.engines.includes('clova') && unmasked ? 0 : SC.mask; }
      function aiLine() {
        const d = warn.querySelector('.ocr-ai-line');
        if (d) d.textContent = `⚠ ${effMask() <= 0 ? '가리지 않은 스캔 이미지 전체가' : `머리글 위 ${Math.round(effMask() * 100)}%를 가린 스캔 이미지가`} OpenRouter를 거쳐 ${visNames()}(으)로 전송됩니다(학습 차단·보존 안 함 업체만, 쪽당 약 1~3원).`;
      }
      drawEngines();
      drawOpts();
      drawSideNote();
      startBtn.addEventListener('click', async () => {
        if (noKey || !SC.engines.length) return;
        const mask = effMask();
        if (visOf().length && mask <= 0 && !ready.consent) { // 가림 0%: 하이브리드도 동의가 있어야 보냄
          const yes = await modal(stepsHtml('머리글 가림이 0%입니다', [['전송되는 것', `<b>손으로 쓴 이름·학번이 담긴 그림이 OpenRouter와 ${escHtml(visNames())} 제공업체로 전송</b>됩니다(학습 차단·보존 안 함 조건).`], ['가리려면', '[취소]를 누르고 가림 비율을 올려 주세요.'], ['동의 저장', '가리지 않고 보내면 이 동의는 설정에 저장됩니다.']]), true, true, '동의하고 가리지 않기');
          if (!yes) return;
          if (!(await mutate('save_config', { ocr_ai_consent: true }))) return;
          ready.consent = true;
        }
        runOcr(b, Math.max(1, +per.value || 1), SC.engines.slice(), { mask, cols: SC.cols || 'off', side: SC.side || 'both', models: { ...(SC.vmodels || {}) } });
      });
    })();
  }
  // 단 나누기(사용자 지정 2026-11-26): CLOVA 낱말 좌표로 2단을 찾아 왼쪽 단 → 오른쪽 단 순서로
  const OCR_COLS = [
    ['off', '나누지 않음', 'CLOVA가 정한 줄 그대로 읽습니다(기본).'],
    ['auto', '자동', '단 사이 세로 여백이 있는 쪽만 2단으로 나눠 읽습니다. 단 하나인 쪽과 원고지(칸마다 한 글자)는 그대로 둡니다.'],
    ['two', '2단으로 나누기', '모든 쪽을 종이 가운데(45~55%)의 여백 기준으로 왼쪽 단 → 오른쪽 단으로 읽습니다. 여백을 못 찾으면 정가운데로 나눕니다.'],
  ];
  const colsLabel = (c) => (OCR_COLS.find((x) => x[0] === c) || OCR_COLS[0])[1];
  // 읽을 단(사용자 지정 2026-11-26): 한쪽이 지문(읽기 자료)이면 그 단을 빼고 읽는다 — AI가 지문을 학생 활동으로 쓰지 않게
  const OCR_SIDES = [
    ['both', '둘 다', '두 단을 모두 읽습니다.'],
    ['right', '오른쪽 단만', '왼쪽 단(지문 등)을 빼고 오른쪽 단만 읽습니다. 두 단을 가로지르는 제목과 왼쪽 맨 위의 학번·이름 줄은 남깁니다.'],
    ['left', '왼쪽 단만', '오른쪽 단을 빼고 왼쪽 단만 읽습니다. 두 단을 가로지르는 제목과 오른쪽 맨 위의 학번·이름 줄은 남깁니다.'],
  ];
  const sideLabel = (s) => (OCR_SIDES.find((x) => x[0] === s) || OCR_SIDES[0])[1];
  // 원본 그림에 찾은 단 경계(빨간 점선)를 그려 넣는다(큰 보기에도 그대로). r: inbox_scan_compare 결과
  function markLayout(img, r) {
    const lay = r && r.layout;
    if (!lay || lay.cols !== 2 || !lay.line || !r.w || img.dataset.marked) return;
    const go = () => {
      if (img.dataset.marked || !img.naturalWidth) return;
      img.dataset.marked = '1';
      const c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0);
      const k = c.width / r.w;
      const [ax, ay, bx, by] = lay.line;
      if (lay.side && lay.side !== 'both' && lay.cut) { // 빼고 읽은 단은 회색으로 덮어 보여 줌
        const [t0, t1] = lay.cut.map((v) => v * k), H = c.height;
        g.fillStyle = 'rgba(100, 116, 139, 0.35)';
        g.beginPath();
        if (lay.side === 'right') { g.moveTo(0, 0); g.lineTo(t0, 0); g.lineTo(t1, H); g.lineTo(0, H); }
        else { g.moveTo(t0, 0); g.lineTo(c.width, 0); g.lineTo(c.width, H); g.lineTo(t1, H); }
        g.closePath(); g.fill();
      }
      g.strokeStyle = 'rgba(220, 38, 38, 0.85)'; g.lineWidth = Math.max(2, c.width / 350); g.setLineDash([14, 9]);
      g.beginPath(); g.moveTo(ax * k, ay * k); g.lineTo(bx * k, by * k); g.stroke();
      img.src = c.toDataURL('image/png');
    };
    if (img.complete && img.naturalWidth) go(); else img.addEventListener('load', go, { once: true });
  }
  // 단 경계 옮기기(사용자 지정 2026-12-04): 원본 위 빨간 점선을 끌거나 막대로 옮겨 이 쪽만 다시 나눈다(CLOVA는 다시 부르지 않음)
  function gutterBtn(bid, r, onDone) {
    if (!r || !r.words || !r.w || (r.cols === 'off' && (r.side || 'both') === 'both')) return '';
    return el('button', { type: 'button', class: 'small', text: r.gx_manual != null ? '단 경계 옮기기 (직접 정함)' : '단 경계 옮기기',
      title: '빨간 점선이 단 사이에 있지 않으면 끌어서 옮깁니다. 이 쪽만 다시 나눕니다(CLOVA는 다시 부르지 않음)', onclick: () => moveGutter(bid, r, onDone) });
  }
  async function moveGutter(bid, r, onDone) {
    const lay = r.layout || {};
    let f = r.gx_manual != null ? +r.gx_manual : lay.cut && r.w ? (lay.cut[0] + lay.cut[1]) / 2 / r.w : 0.5;
    f = Math.min(0.8, Math.max(0.2, f));
    const oneSide = (r.side || 'both') !== 'both';
    const aiRead = (r.engines || []).filter((e) => e !== 'clova' && r.texts && r.texts[e] != null);
    const p = modal(`<div class="ocr-sugg-title">${r.page + 1}쪽 단 경계 옮기기</div>
      <p class="hint">그림을 누르거나 끌어서 빨간 점선을 단 사이 여백에 맞추세요(그림 너비의 20~80% 안). 아래 막대로 조금씩 옮길 수도 있습니다. 직접 정한 경계는 곧은 세로선으로 나눕니다.</p>
      <div id="gutterWrap" style="position:relative;max-height:62vh;overflow:auto;cursor:col-resize;user-select:none"></div>
      <div class="map-row" style="gap:8px;margin-top:8px"><input id="gutterRange" type="range" min="20" max="80" step="0.1" style="flex:1"><span id="gutterPct" class="muted"></span></div>
      ${oneSide && aiRead.length ? `<p class="warn">${sideLabel(r.side)} 읽는 중이라 경계를 옮기면 이 쪽의 ${aiRead.map((e) => escHtml((r.labels || {})[e] || e)).join('·')} 결과가 지워집니다. 옮긴 뒤 [남은 쪽 읽기]로 이 쪽만 다시 읽어 주세요(약 1~3원).</p>` : ''}
      ${r.gx_manual != null ? '<p><button type="button" class="small" id="gutterReset">자동으로 되돌리기</button></p>' : ''}`, true, true, '이 경계로 나누기');
    const wrap = $('gutterWrap'), range = $('gutterRange'), pct = $('gutterPct');
    const img = el('img', { alt: `${r.page + 1}쪽`, draggable: false, style: 'width:100%;display:block;border:1px solid var(--border);border-radius:8px;background:#fff' });
    const bar = el('div', { style: 'position:absolute;top:0;bottom:0;width:0;border-left:3px dashed rgba(220,38,38,.9);pointer-events:none' });
    wrap.append(el('div', { style: 'position:relative' }, [img, bar])); // 점선은 그림 크기의 안쪽 상자에(길어서 스크롤해도 그림 끝까지, Codex 검토 6)
    api.inbox_page_image(bid, r.page).then((x) => { if (x && x.ok) img.src = x.src; });
    let reset = false;
    const show = () => { bar.style.left = `${f * 100}%`; range.value = (f * 100).toFixed(1); pct.textContent = `왼쪽에서 ${(f * 100).toFixed(1)}%`; };
    const at = (ev) => { const b = img.getBoundingClientRect(); if (b.width) { f = Math.min(0.8, Math.max(0.2, (ev.clientX - b.left) / b.width)); show(); } };
    let drag = false;
    wrap.addEventListener('pointerdown', (ev) => { drag = true; wrap.setPointerCapture(ev.pointerId); at(ev); });
    wrap.addEventListener('pointermove', (ev) => { if (drag) at(ev); });
    wrap.addEventListener('pointerup', () => { drag = false; });
    wrap.addEventListener('pointercancel', () => { drag = false; });
    wrap.addEventListener('lostpointercapture', () => { drag = false; });
    range.addEventListener('input', () => { f = +range.value / 100; show(); });
    const rb = $('gutterReset');
    if (rb) rb.addEventListener('click', () => { reset = true; $('modalOk').click(); });
    show();
    if (!(await p)) return;
    const res = await mutate('inbox_scan_set_gutter', bid, r.page, reset ? null : Math.round(f * 10000) / 10000);
    if (!res) return;
    const s = res.set || {};
    toast(`${r.page + 1}쪽 단 경계를 ${reset ? '자동으로 되돌렸습니다' : '옮겼습니다'}.${s.changed ? '' : ' 줄은 그대로입니다.'}${s.ai_reset ? ' 그림 AI 결과를 지웠습니다 — [남은 쪽 읽기]로 이 쪽을 다시 읽어 주세요.' : ''}`, 6000);
    if (onDone) onDone(res);
  }
  function tiltNote(lay) {
    if (!lay || !lay.warn) return '';
    return el('div', { class: 'warn', style: 'margin:6px 0', text: `⚠ 이 쪽은 많이 기울어져 있습니다(약 ${Math.abs(Math.round(lay.measured))}°). 줄이 섞이거나 빠질 수 있으니 다시 스캔하기를 권합니다.` });
  }
  async function pickCols(b, cur, hasWords, curSide, aiCount) {
    curSide = curSide || 'both';
    const html = `<div class="ocr-sugg-note"><div class="ocr-sugg-title">단 나누기</div>${OCR_COLS.map(([k, t, d]) => `<label class="ocr-col-opt"><input type="radio" name="ocrColsPick" value="${k}" ${k === cur ? 'checked' : ''}> <b>${t}</b><div class="hint">${d}</div></label>`).join('')}`
      + `<div class="ocr-sugg-title" style="margin-top:12px">읽을 단</div>${OCR_SIDES.map(([k, t, d]) => `<label class="ocr-col-opt"><input type="radio" name="ocrSidePick" value="${k}" ${k === curSide ? 'checked' : ''}> <b>${t}</b><div class="hint">${d}</div></label>`).join('')}`
      + (aiCount ? `<p class="warn">읽을 단을 바꾸면 그림 AI(Qwen·Gemini)가 읽은 ${aiCount}쪽(그림 범위가 달라짐)과 그 쪽에서 고른 것·조합 글이 지워집니다. 바꾼 뒤 [남은 쪽 읽기]로 그림 AI만 다시 읽어 주세요(쪽당 약 1~3원).</p>` : '')
      + `<p class="hint">${hasWords ? 'CLOVA를 다시 부르지 않고 이미 받은 결과로 바로 다시 배치합니다(고른 것·직접 고친 글은 남음).' : '이 묶음은 예전 방식으로 읽어 낱말 위치가 없습니다. 바꾸려면 [OCR 다시 하기]로 다시 읽어야 합니다.'}</p></div>`;
    if (!(await modal(html, true, true, '바꾸기'))) return;
    const v = (document.querySelector('input[name="ocrColsPick"]:checked') || {}).value || cur;
    const sd = (document.querySelector('input[name="ocrSidePick"]:checked') || {}).value || curSide;
    if (v === cur && sd === curSide) return;
    const res = await mutate('inbox_scan_set_cols', b.id, v, sd);
    if (res) {
      toast(`단 나누기 '${colsLabel(v)}', 읽을 단 '${sideLabel(sd)}'(으)로 바꿨습니다.${res.changed.length ? ` 줄이 바뀐 쪽 ${res.changed.length}개.` : ''}${res.ai_reset ? ` 그림 AI 결과 ${res.ai_reset}쪽을 지웠습니다 — [남은 쪽 읽기]로 다시 읽어 주세요.` : ''}`, 7000);
      renderBatch();
    }
  }
  // 그림 AI(Qwen·Gemini)가 못 읽은 쪽: 이유와 [이 쪽 다시 시도](그 엔진에만, 한 쪽만큼 비용)
  function visionFailBox(bid, r, eng, onDone) {
    const L = (e) => (r.labels || {})[e] || e;
    const err = (r.errors || {})[eng];
    const why = err && !/^(null|none|undefined)$/i.test(String(err).trim()) ? String(err) : '';
    const other = (r.engines || []).find((e) => e !== eng && r.texts[e] != null);
    const btn = el('button', { type: 'button', class: 'small', text: '이 쪽 다시 시도', title: `이 쪽만 ${L(eng)}에 다시 보냅니다(다른 쪽은 보내지 않음, 한 쪽만큼 비용)`,
      onclick: async () => {
        const out = await aiRunJobs({ title: `${L(eng)}으로 ${r.page + 1}쪽 다시 읽기`, jobs: [{ label: `${r.page + 1}쪽`, run: () => api.inbox_scan_retry_ai(bid, r.page, eng) }] });
        const res = out && out.results[0];
        if (!res) return;
        markSaved();
        // 자동으로 뺐던 쪽이 살아났으면 화면의 뺀 쪽 목록에서도 빼기(직접 뺀 쪽·경계는 그대로, Codex 검토 4)
        if (res.unskipped && res.unskipped.length && SC.skipped) SC.skipped = SC.skipped.filter((x) => !res.unskipped.includes(x));
        toast(`${r.page + 1}쪽을 ${L(eng)}으로 다시 읽었습니다.${res.retry_cost ? ` 비용 $${(+res.retry_cost).toFixed(4)}` : ''}`);
        if (onDone) onDone(res);
      } });
    return el('div', { class: 'ocr-qwen-fail' }, [
      el('b', { text: `${L(eng)} OCR이 이 쪽을 읽지 못했습니다.` }),
      why ? el('div', { class: 'ocr-qwen-why', text: `이유: ${why}` }) : '',
      el('div', { text: other ? `지금은 ${L(other)} 글을 씁니다.` : '지금 이 쪽은 글이 비어 있습니다.' }),
      el('div', { style: 'margin-top:6px' }, [btn])]);
  }
  // ----- 두 결과 조합하기(통째로 검토 쪽): 모델 목록·확인 창 — 한 쪽·한꺼번에 함께 씀 -----
  function mergeModels() {
    const out = [];
    const fix = (cfg.ocr_fix_model || '').trim();
    if (fix) out.push({ value: 'fix', id: fix, text: `OCR 조합 모델 / ${modelLabel(fix)}` });
    (cfg.models || []).forEach((m, i) => { if (m) out.push({ value: String(i), id: m, text: `${i + 1}번 / ${modelLabel(m)}` }); });
    return out;
  }
  // what: 무엇을 보내는지 한 줄, nIn·nOut: 예상 비용용 글자 수(합계). 고른 모델 값 또는 null(취소)
  async function mergeConfirm({ what, nIn, nOut, many }) {
    const ms = mergeModels();
    if (!ms.length) { alertBox('설정 › 연결·모델에서 AI 모델을 먼저 등록하세요.'); return null; }
    const html = `<div class="ocr-sugg-note"><div class="ocr-sugg-title">두 결과를 조합하기 전에 확인하세요</div><ol>`
      + `<li><div class="pt">두 OCR 글 전체를 보냅니다</div><div class="ex">${what}<br>그림은 보내지 않습니다.</div></li>`
      + '<li><div class="pt">이름·학번은 ○로 지웁니다</div><div class="ex">명렬의 이름·학번과 학번·이름 칸의 값을 지우고 보내며,<br>돌아온 글의 ○는 이 PC에서 원래 글자로 되돌립니다.<br>본문에 쓴 다른 이름까지 다 찾지는 못합니다.</div></li>'
      + `<li><div class="pt">확정은 직접 하세요</div><div class="ex">AI는 그림을 못 보고 두 글로만 짐작합니다.<br>두 글에 없는 낱말은 ⚠로 표시합니다.<br>${many ? '받은 조합 글은 저장만 합니다. 쪽마다 검토 창에서 보고 [AI 조합글을 최종으로 보내기]를 눌러야 그 쪽 글이 됩니다.' : '[AI 조합글을 최종으로 보내기]를 눌러야 이 쪽 글이 됩니다.'}</div></li></ol>`
      + '<div class="ocr-sugg-model merge-model-row"><label>모델 <span id="mergeModelSlot"></span></label><div class="muted" id="mergeCost">예상 비용 확인 중…</div></div></div>';
    const wait = modal(html, true, true, '조합하기');
    // 박스 아래쪽에서 모델 고르기(처음 값은 설정의 OCR 조합 모델), 바꾸면 예상 비용도 다시
    const sel = el('select', { class: 'merge-model', title: '조합에 쓸 AI 모델' },
      ms.map((m) => el('option', { value: m.value, title: m.id, text: m.text, selected: m.value === (ms[0].value === 'fix' ? 'fix' : String(cfg.default_model || 0)) })));
    const slot = $('mergeModelSlot'), costEl = $('mergeCost');
    if (slot) slot.appendChild(sel);
    const showCost = async () => {
      const m = ms.find((x) => x.value === sel.value);
      if (!costEl || !m) return;
      costEl.textContent = '예상 비용 확인 중…';
      let t = '예상 비용: 단가를 가져오지 못했습니다(인터넷 연결 확인)';
      try {
        const p = await api.model_info(m.id);
        if (p && p.ok && p.prompt_per_m != null && p.completion_per_m != null) t = `예상 비용${many ? `(${many}쪽 합계)` : ''}: 약 $${((nIn * p.prompt_per_m + nOut * p.completion_per_m) / 1e6).toFixed(4)} (글자 수로 짐작한 값, 실제와 다를 수 있음)`;
      } catch (e) { /* 단가를 모르면 안내만 */ }
      if (sel.isConnected) costEl.textContent = t;
    };
    sel.addEventListener('change', showCost);
    showCost();
    return (await wait) ? sel.value : null;
  }
  // 통째로 검토 쪽(조합 글 없는 쪽, 뺀 쪽 제외)을 한꺼번에 조합: 저장만 하고 확정은 쪽마다 사람이(사용자 지정 2026-11-24, A)
  async function mergeAll(b, pages, rev) {
    const sum = pages.reduce((s, p) => { const c = rev[p].chars || [0, 0]; return { nIn: s.nIn + c[0] + c[1] + 700, nOut: s.nOut + Math.max(c[0], c[1]) }; }, { nIn: 0, nOut: 0 });
    const model = await mergeConfirm({ what: `확인이 필요한 ${pages.length}쪽(${pages.map((p) => p + 1).join('·')}쪽)의 두 OCR 글을 쪽마다 글 AI에 보냅니다.`, ...sum, many: pages.length });
    if (model === null) return;
    let cost = 0;
    const out = await aiRunJobs({ title: `두 결과 한꺼번에 조합하기 (${pages.length}쪽)`,
      jobs: pages.map((p) => ({ label: `${p + 1}쪽`, run: () => api.inbox_scan_merge(b.id, p, model), onDone: (r) => { cost += +r.merge_cost || 0; } })),
      summary: (o) => `조합 글을 받은 쪽 ${o.done}개${o.fail ? ` / 실패 ${o.fail}개` : ''}${o.skipped ? ` / 하지 않음 ${o.skipped}개` : ''}, 비용 $${cost.toFixed(4)}\n쪽마다 [두 결과 보기]에서 보고 [AI 조합글을 최종으로 보내기]를 눌러 주세요.` });
    if (out && out.done) markSaved();
    renderBatch();
  }
  function scanStatusBar(b, sc, r) {
    const es = r.engines || engsOf(sc.mode);
    const L = (e) => ENG_LABEL[e] || e;
    const vis = es.filter((e) => e !== 'clova');
    const slotOf = (e) => (e === 'gemini' ? sc.gem : sc.ai) || {};
    const label = es.length === 2 ? `${L(es[0])} + ${L(es[1])} 비교` : L(es[0]);
    const rev = r.review || [];
    // '읽은 방식' 표시: 옆 버튼과 같은 크기(버튼 모양을 빌려 씀, 누를 수 없음), 노란 바탕·진한 글씨
    const bar = el('div', { class: 'map-row', style: 'flex-wrap:wrap;gap:8px' }, [el('button', { type: 'button', class: 'small ocr-read-chip', tabindex: '-1', 'aria-disabled': 'true', text: `읽은 엔진: ${label}` })]);
    if (es.length === 2) {
      const skip = new Set(SC.skipped || []);
      const need = rev.map((x, p) => (x.need && !skip.has(p) ? p : -1)).filter((p) => p >= 0);
      bar.appendChild(need.length ? el('span', { class: 'tag warn-tag', text: `확인 필요 ${need.length}쪽 — 고르지 않으면 ${L(es[0])} 글을 씁니다` }) : el('span', { class: 'tag', text: '✓ 확인 필요한 쪽 없음' }));
      if (need.length) bar.appendChild(el('button', { type: 'button', class: 'small', text: '확인 필요한 쪽 보기', onclick: () => showDiffReview(b.id, need[0]) }));
      const mergeable = need.filter((p) => !rev[p].merged && !rev[p].errors.length);
      if (mergeable.length) bar.appendChild(el('button', { type: 'button', class: 'small wiz-btn', text: `확인 필요한 쪽 한꺼번에 조합하기 (${mergeable.length}쪽)`,
        title: '확인이 필요한 쪽(조합 글이 아직 없는 쪽)의 두 OCR 글을 쪽마다 글 AI에 보내 조합 글을 받아 둡니다. 확정은 쪽마다 직접 합니다',
        onclick: () => mergeAll(b, mergeable, rev) }));
    }
    let failedAny = false, missingAny = false;
    es.forEach((e) => {
      const ps = e === 'clova' ? (sc.clova || []) : (slotOf(e).pages || []);
      const failed = ps.filter((x) => x && (e === 'clova' ? x.fail : x.error));
      if (failed.length) {
        failedAny = true;
        const msg = (e === 'clova' ? failed[0].fail : failed[0].error) || '';
        bar.appendChild(el('span', { class: 'tag warn-tag', title: msg, text: `${L(e)}이(가) 읽지 못한 쪽 ${failed.length}개` }));
      }
      // 중간에 멈췄거나 읽을 단을 바꿔 지운 쪽: 아직 받지 못한 쪽
      const missing = ps.length ? ps.filter((x) => !x).length : 0;
      if (missing) { missingAny = true; bar.appendChild(el('span', { class: 'tag warn-tag', text: `${L(e)}이(가) 아직 읽지 않은 쪽 ${missing}개` })); }
    });
    if (es.includes('clova') && sc.clova) {
      const lays = r.layouts || [];
      const two = lays.filter((x) => x && x.cols === 2).length, tilt = lays.filter((x) => x && x.warn).length;
      bar.appendChild(el('span', { class: 'tag', text: `단 나누기: ${colsLabel(r.cols)}${two ? ` (2단 ${two}쪽)` : ''}` }));
      if (r.side && r.side !== 'both') bar.appendChild(el('span', { class: 'tag warn-tag', text: `읽을 단: ${sideLabel(r.side)} (빼는 단은 원본 보기에서 회색)` }));
      if (tilt) bar.appendChild(el('span', { class: 'tag warn-tag', text: `많이 기울어진 쪽 ${tilt}개 — 다시 스캔 권장` }));
      const visSent = vis.reduce((n, e) => n + (slotOf(e).pages || []).filter((x) => x).length, 0);
      bar.appendChild(el('button', { type: 'button', class: 'small', text: '단 나누기 바꾸기', onclick: () => pickCols(b, r.cols || 'auto', r.has_words, r.side, visSent) }));
    }
    const mask0 = () => { const s0 = vis.map(slotOf).find((x) => (x.pages || []).some((p) => p)); return s0 ? +(s0.mask || 0) : sc.vmask != null ? +sc.vmask : null; };
    const noKeyEs = es.filter((e) => !engKeyOk(e));
    if (failedAny || missingAny) bar.appendChild(el('button', { type: 'button', class: 'small', text: failedAny ? '실패한 쪽만 다시 읽기' : '남은 쪽 읽기', disabled: noKeyEs.length > 0,
      title: noKeyEs.length ? `${noKeyEs.map(L).join('·')} 키가 없어 다시 읽을 수 없습니다. 설정 › 연결·모델에서 키를 넣어 주세요` : '읽은 쪽은 다시 보내지 않습니다',
      onclick: () => runOcr(b, sc.per || 1, es, { mask: mask0() || 0 }) }));
    // 엔진 하나로 읽었으면 다른 엔진으로도 읽어 나란히 비교(이미 읽은 엔진은 다시 부르지 않음)
    if (es.length === 1 && sc.ocr) {
      ['clova', 'gemini', 'qwen'].filter((e) => e !== es[0] && engKeyOk(e)).forEach((e) => bar.appendChild(el('button', { type: 'button', class: 'small', text: `${L(e)}로도 읽어 비교하기`, title: `${L(es[0])}는 다시 부르지 않고 ${L(e)}만 읽습니다`,
        onclick: async () => {
          const ready = await call('clova_ready');
          if (!ready) return;
          if (e === 'clova' && !ready.clova) { alertBox('CLOVA 키가 없습니다. 설정 › 연결·모델에서 Secret Key와 Invoke URL을 넣어 주세요.'); return; }
          if (e !== 'clova' && !ready.openrouter) { alertBox('OpenRouter API 키가 없습니다. 설정 › 연결·모델에서 넣어 주세요.'); return; }
          let m = 0;
          if (e === 'clova') {
            if (!(await modal(stepsHtml(`CLOVA로도 읽어 ${L(es[0])}와 비교합니다`, [['보내는 것', '스캔 이미지를 가리지 않고 그대로 네이버 CLOVA OCR로 보냅니다(손으로 쓴 이름·학번 포함).'], ['비용', 'CLOVA 무료 사용량을 넘으면 과금될 수 있습니다.'], [`${L(es[0])}는 다시 보내지 않음`, '이미 받은 결과와 쪽마다 나란히 비교합니다.']]), true, true, 'CLOVA로 읽기'))) return;
            m = mask0() || 0;
          } else {
            const prev = mask0();
            m = prev != null ? prev : ready.mask; // 서버가 실제로 쓸 비율
            const what = m <= 0 ? '<b>가리지 않은 스캔 이미지 전체(손으로 쓴 이름·학번 포함)</b>를' : `머리글 위 ${Math.round(m * 100)}%를 흰색으로 가린 스캔 이미지를`;
            const ml = e === 'gemini' ? ready.gemini_model_label : ready.ai_model_label;
            if (!(await modal(stepsHtml(`${L(e)}로도 읽어 ${L(es[0])}와 비교합니다`, [['보내는 것', `${what} OpenRouter를 거쳐 ${L(e)}(${escHtml(ml)})로 보냅니다. ${prev != null ? '이미 보낸 쪽이 있어 처음 가림 비율을 그대로 씁니다.' : '가림 비율은 설정 › 연결·모델에서 바꿀 수 있습니다.'}`], ['비용과 조건', '쪽당 약 1~3원이 듭니다. 학습 차단·보존 안 함 조건을 받는 업체에만 보냅니다.'], [`${L(es[0])}는 다시 부르지 않음`, `이미 받은 결과와 쪽마다 나란히 비교합니다. 고르지 않은 쪽은 ${L(es[0])} 글을 씁니다.`]]), true, true, `${L(e)}로 읽기`))) return;
            if (m <= 0 && !ready.consent) {
              if (!(await modal(stepsHtml('머리글 가림이 0%입니다', [['전송되는 것', `<b>손으로 쓴 이름·학번이 담긴 그림이 OpenRouter와 ${L(e)} 제공업체로 전송</b>됩니다(학습 차단·보존 안 함 조건).`], ['가리려면', '[취소]를 누르고 설정 › 연결·모델에서 가림 비율을 올려 주세요.'], ['동의 저장', '가리지 않고 보내면 이 동의는 설정에 저장됩니다.']]), true, true, '동의하고 가리지 않기'))) return;
              if (!(await mutate('save_config', { ocr_ai_consent: true }))) return;
            }
          }
          runOcr(b, sc.per || 1, [es[0], e], { mask: m });
        } })));
    }
    bar.appendChild(el('span', { class: 'spacer' }));
    bar.appendChild(el('button', { type: 'button', class: 'small', text: 'OCR 다시 하기', onclick: async () => {
      if (!(await modal(stepsHtml('OCR 결과를 지우고 처음부터 다시 읽습니다', [['지워지는 것', '저장한 OCR 결과와 쪽마다 고른 것·직접 고친 글이 모두 지워지고, 엔진 고르기로 돌아갑니다.'], ['비용', '<b>CLOVA를 다시 부르면 무료 사용량을 넘어 과금될 수 있고</b>, 그림 AI(Qwen·Gemini)도 쪽마다 다시 비용이 듭니다.'], ['보통은 필요 없음', '몇 쪽만 틀렸으면 그 쪽의 [원본 보기] › [✏️ 이 쪽 글 고치기]로, 못 읽은 쪽은 [실패한 쪽만 다시 읽기]로 해결하세요.']], '계속할까요?'), true, true, '지우고 다시 하기'))) return;
      if (await mutate('inbox_scan_reset', b.id, 'all')) { SC.starts = null; loadBatch(); }
    } }));
    // 정돈(사용자 지정 2026-11-25): 알림은 왼쪽에 같은 크기 상자로, 누르는 버튼은 오른쪽에 모음
    const kids = [...bar.children].filter((c) => !c.classList.contains('spacer'));
    const notes = kids.filter((c) => c.tagName !== 'BUTTON' || c.classList.contains('ocr-read-chip'));
    const btns = kids.filter((c) => !notes.includes(c));
    notes.forEach((n) => n.classList.add('ocr-note'));
    bar.style.cssText = '';
    bar.className = 'ocr-stat-bar';
    bar.replaceChildren(el('div', { class: 'ocr-stat-notes' }, notes), el('div', { class: 'ocr-stat-btns' }, btns));
    return bar;
  }
  // 두 결과 비교 창(v1.1.10): 원본과 두 엔진의 쪽 전체 글을 나란히, 통째로 고르기. OCR API는 부르지 않는다(저장된 결과만).
  function showDiffReview(bid, page) {
    const total = ((IB.view && IB.view.batch.meta.scan) || {}).pages || 1;
    let cur = +page;
    // 닫을 때 확정 전 학생 경계·뺀 쪽(SC.starts·SC.skipped)은 그대로 둔다(M7)
    // 아직 보내지 않은 고르기 저장을 다 끝낸 뒤 닫는다(닫자마자 확정해도 빠지지 않게, Codex 재검토 R4)
    const close = async () => {
      head.querySelectorAll('button').forEach((x) => { x.disabled = true; });
      try { await queue; } catch (e) { /* 저장 실패는 mutate가 이미 알림 */ }
      closeSheet(); loadBatch();
    };
    let head = null;
    let shown = cur; // 지금 화면에 그려진 쪽 — 고르기는 이 쪽에 저장(M8)
    let gen = 0;
    let queue = Promise.resolve(); // 고르기 저장은 순서대로 하나씩(M6)
    openSheet((box) => {
      box.style.width = 'min(1240px, 97vw)';
      head = el('div', { class: 'sheet-head ocr-review-head' });
      const bodyEl = el('div', { class: 'sheet-body' });
      const leftOpen = { final: true, orig: true }; // 왼쪽 최종 글·원본 펼침 상태(쪽을 넘기거나 다시 그려도 유지)
      box.append(head, bodyEl);
      function decide(data) {
        const pg = shown;
        queue = queue.then(async () => {
          const r = await mutate('inbox_scan_decide', bid, pg, data);
          if (r && r.page === cur) draw(r); // 그사이 다른 쪽으로 넘어갔으면 그리지 않음
        });
        return queue;
      }
      async function load() {
        const my = ++gen;
        const want = cur;
        const r = await call('inbox_scan_compare', bid, want);
        if (r && my === gen && want === cur && r.page === want) draw(r); // 늦게 온 옛 쪽 응답은 버림(M8)
      }
      function nav(to) {
        if (to < 0 || to >= total || to === cur) return; // 응답을 기다리는 동안 연타해도 범위 밖으로 가지 않게(R5)
        cur = to;
        head.querySelectorAll('button[data-nav]').forEach((x) => { x.disabled = true; });
        load();
      }
      function draw(r) {
        const keep = shown === r.page ? bodyEl.scrollTop : 0;
        shown = r.page;
        head.innerHTML = '';
        head.append(el('h2', { text: `${r.page + 1}쪽 ${(r.engines || []).length === 2 ? '두 결과 비교' : '글 확인'}` }),
          (r.engines || []).length === 2 ? el('span', { class: 'muted', text: r.need ? '확인 필요 — 원본을 보고 고르세요' : r.auto ? '기본 엔진 글을 씁니다' : '✓ 고름' }) : '', // append에 null 금지(W10)
          el('span', { class: 'spacer' }),
          el('button', { type: 'button', class: 'small', 'data-nav': '1', text: '◀ 이전 쪽', disabled: r.page <= 0, onclick: () => nav(r.page - 1) }),
          el('button', { type: 'button', class: 'small', 'data-nav': '1', text: '다음 쪽 ▶', disabled: r.page >= total - 1, onclick: () => nav(r.page + 1) }),
          el('button', { type: 'button', text: '닫기', onclick: close }));
        markDismiss(head);
        bodyEl.innerHTML = '';
        const img = el('img', { alt: `${r.page + 1}쪽`, style: 'width:100%;border:1px solid var(--border);border-radius:8px;background:#fff' });
        api.inbox_page_image(bid, r.page).then((x) => { if (x && x.ok) img.src = x.src; });
        const right = el('div', {});
        // 왼쪽: 원본 아래에 이 쪽 최종 글(검정 테두리 상자) — 왼쪽만 따로 스크롤해 오른쪽 검토와 나란히 비교(사용자 지정 2026-11-24)
        // 위: 이 쪽 최종 글, 아래: 원본 — 둘 다 접을 수 있음(사용자 지정 2026-11-24)
        const finalSlot = el('div', {});
        const fold = (key, cls, title, body) => {
          const d = el('details', { class: `ocr-fold ${cls}` }, [el('summary', { text: title }), body]);
          d.open = leftOpen[key];
          d.addEventListener('toggle', () => { leftOpen[key] = d.open; });
          return d;
        };
        bodyEl.appendChild(el('div', { class: 'split2 ocr-review-split' }, [el('div', { class: 'ocr-review-left' }, [
          fold('final', 'ocr-final-box', '이 쪽 최종 글', finalSlot),
          fold('orig', 'ocr-orig-box', '원본(이 PC 안에서만)', el('div', {}, [el('div', { class: 'muted ocr-fold-hint', text: '누르면 크게, 휠로 확대, 끌어서 이동' }), tiltNote(r.layout), zoomBox(img), gutterBtn(bid, r, (x) => { if (x.page === cur) draw(x); })]))]), right]));
        markLayout(img, r);
        // v1.1.10(사용자 지정 2026-12-03): 차이마다 고르지 않고, 읽은 엔진(1~2개)의 쪽 전체 글을 나란히 보고 통째로 고름
        const es = r.engines || [];
        const two = es.length === 2;
        const pg = r.review && r.review.page;
        const L = (e) => (r.labels || {})[e] || e;
        const pickBtn = (e) => el('button', { type: 'button', class: `ocr-eng-btn ocr-eng-${e}` + (r.pick === e ? ' picked' : ''),
          text: r.pick === e ? `✓ ${L(e)} 글 씀${r.auto ? ' (기본)' : ''}` : `${L(e)} 선택`, disabled: r.texts[e] == null,
          title: r.texts[e] == null ? `${L(e)}이(가) 이 쪽을 읽지 못했습니다` : `이 쪽 글을 ${L(e)} 결과로 씁니다`, onclick: () => decide({ page: e }) });
        right.appendChild(el('div', { class: 'ocr-page-box' }, [
          el('h3', { text: '이 쪽 글 고르기' }),
          el('div', { class: 'ocr-page-btns' }, [...es.map(pickBtn), two ? mergeCtl(r) : '',
            el('button', { type: 'button', class: pg === 'edit' ? 'primary' : '', text: pg === 'edit' ? '✓ 직접 입력함' : '직접 입력', onclick: () => editWhole(r) })]),
          pg === 'edit' ? el('div', { class: 'warn', style: 'margin-top:8px' }, [r.review.src === 'merge' ? '이 쪽은 AI 조합 글을 씁니다(왼쪽 최종 글에서 더 고칠 수 있음). ' : '이 쪽은 통째로 직접 고친 글을 씁니다. ',
            el('button', { type: 'button', class: 'small', text: '직접 입력 취소', onclick: () => decide({ page: null }) })]) : '',
        ]));
        es.filter((e) => e !== 'clova' && r.errors[e] != null).forEach((e) => right.appendChild(visionFailBox(bid, r, e, (x) => { if (x.page === cur) draw(x); })));
        if (r.errors.clova != null) right.appendChild(el('div', { class: 'ocr-qwen-fail' }, [el('b', { text: 'CLOVA가 이 쪽을 읽지 못했습니다.' }), el('div', { class: 'ocr-qwen-why', text: `이유: ${r.errors.clova}` }),
          el('div', { text: '페이지 묶기 화면의 [실패한 쪽만 다시 읽기]로 다시 보낼 수 있습니다.' })]));
        if (two && r.ratio != null) {
          right.appendChild(r.grid && r.pick !== 'clova'
            ? el('div', { class: 'warn', text: `원고지(칸마다 한 글자)로 보여 ${L(r.pick)} 결과를 씁니다. CLOVA는 원고지 손글씨를 칸마다 띄어 읽고 잘 못 읽어서 섞으면 오히려 틀어집니다. 원본을 보고 다르면 다른 쪽을 고르거나 [직접 입력]을 쓰세요.` })
            : r.need ? el('div', { class: 'warn', text: `두 결과가 많이 다릅니다(비슷한 정도 ${Math.round(r.ratio * 100)}%). 원본을 보고 맞는 쪽을 고르거나, [두 결과 조합하기]·[직접 입력]을 쓰세요.` })
            : el('p', { class: 'hint', text: `두 결과의 비슷한 정도 ${Math.round(r.ratio * 100)}%` }));
        }
        right.appendChild(el('div', { class: 'ocr-eng-pair' + (two ? '' : ' one') }, es.map((e) => el('div', { class: `ocr-eng ocr-eng-${e} ocr-big-col` + (r.pick === e ? ' using' : '') }, [
          el('div', { class: 'ocr-eng-label', text: `${L(e)}${r.pick === e ? ' — 지금 쓰는 글' : ''}` }),
          el('div', { class: 'ocr-big-text', text: r.texts[e] != null ? (r.texts[e] || '(글자 없음)') : '(읽지 못함)' })]))));
        const mb = mergeBox(r);
        if (mb) right.appendChild(mb);
        if (['frozen', 'legacy'].includes(r.pick)) right.appendChild(el('div', { class: 'warn', text: '이 쪽은 이전 버전에서 만든 글을 그대로 씁니다(왼쪽 최종 글). 위에서 한쪽을 고르거나 [직접 입력]·그림 설명 켜고 끄기를 하면 새 방식으로 다시 정합니다.' }));
        if (two && !pg && !['frozen', 'legacy'].includes(r.pick)) right.appendChild(el('p', { class: 'hint', text: `고르지 않으면 ${r.grid ? '원고지 쪽이라 그림 AI' : `먼저 고른 엔진(${L(es[0])})`} 글을 씁니다${r.errors[es[0]] != null ? '(그 엔진이 못 읽은 쪽은 다른 쪽 글)' : ''}.` }));
        if (r.figures.length) {
          right.appendChild(el('div', { class: 'wsection' }, [el('h3', { text: `그림 설명 (${L(r.fig_engine)}이 본 것 — 확인하세요)` }),
            ...r.figures.map((f) => el('div', { class: 'snip', style: 'max-width:none', text: `[그림: ${f.desc}]` })),
            el('label', { class: 'inline', style: 'display:block;margin-top:6px' }, [el('input', { type: 'checkbox', checked: r.figs, onchange: (e) => decide({ figs: e.target.checked }) }), ' 본문에 그림 설명 넣기']),
            el('p', { class: 'hint', text: '그림이 없는데 설명이 있거나 틀렸으면 끄세요. CLOVA 글을 쓸 때 끄면 CLOVA가 읽은 그림 속 글자가 그대로 남습니다.' })]));
        }
        finalSlot.classList.add('ocr-final-slot');
        finalSlot.append(el('div', { class: 'muted ocr-fold-hint', text: '학번·이름 줄은 다음 단계에서 빠집니다. 글을 누르면 바로 고칠 수 있습니다' }),
          el('div', { class: 'ocr-final-text', title: '누르면 고치기', text: r.final || '(글자 없음)', onclick: (e) => editWhole(r, e) }));
        bodyEl.scrollTop = keep;
      }
      // ----- 통째로 검토 쪽: 두 결과 조합하기(사용자 지정 2026-11-24) -----
      function mergeCtl(r) {
        const ms = mergeModels();
        return el('button', { type: 'button', class: 'wiz-btn', text: '두 결과 조합하기', disabled: !ms.length || Object.keys(r.errors || {}).length > 0,
          title: ms.length ? '두 OCR의 쪽 전체 글을 글 AI에 보내 한 편으로 합친 글을 받습니다(그림은 보내지 않음, 이름·학번은 ○로 지움). 모델은 다음 창에서 고릅니다' : '설정 › 연결·모델에서 AI 모델을 먼저 등록하세요',
          onclick: () => merge(r) });
      }
      async function merge(r) {
        const es = r.engines;
        const L = (e) => (r.labels || {})[e] || e;
        const na = (r.texts[es[0]] || '').length, nb = (r.texts[es[1]] || '').length;
        // 한쪽이 크게 틀렸을 쪽(원고지, 비슷한 정도 30% 미만)은 섞으면 오히려 틀어짐 — 통째로 고르기를 먼저 권함(v1.1.9 제보)
        if (r.grid || (r.ratio != null && r.ratio < 0.3)) {
          const why = r.grid ? '원고지(칸마다 한 글자)로 보이는 쪽입니다. CLOVA는 원고지 손글씨를 칸마다 띄어 읽고 잘 못 읽습니다.'
            : `두 결과가 거의 다릅니다(비슷한 정도 ${Math.round(r.ratio * 100)}%).`;
          const wait = modal(`<div class="ocr-sugg-note"><div class="ocr-sugg-title">조합하기 전에 확인하세요</div><p class="warn">${escHtml(why)} 한쪽이 크게 틀렸을 가능성이 높아, 둘을 섞으면 틀린 글자가 끼어들 수 있습니다.</p><p>원본을 보고 맞는 쪽을 통째로 고르기를 권합니다.</p><div class="map-row" style="gap:6px">${es.map((e) => `<button type="button" class="ocr-eng-btn ocr-eng-${e}" id="mergeUse_${e}">${escHtml(L(e))} 선택</button>`).join('')}</div></div>`, true, true, '그래도 조합하기');
          let picked = null;
          es.forEach((e) => { const btn = $(`mergeUse_${e}`); if (btn) btn.onclick = () => { picked = e; $('modalCancel').click(); }; });
          if (!(await wait)) { if (picked) decide({ page: picked }); return; }
        }
        const model = await mergeConfirm({ what: `이 쪽의 ${L(es[0])} 글(${na}자)과 ${L(es[1])} 글(${nb}자)을 글 AI에 보냅니다.`, nIn: na + nb + 700, nOut: Math.max(na, nb) });
        if (model === null) return;
        // 일반 AI 변환과 같은 진행 상자(경과·[바로 중지]). 실패하면 상자에 이유를 보여 준다
        const out = await aiRunJobs({ title: `두 결과 조합하기 (${r.page + 1}쪽)`, jobs: [{ label: `${r.page + 1}쪽`, run: () => api.inbox_scan_merge(bid, r.page, model) }] });
        const res = out && out.results[0];
        if (res) { markSaved(); if (res.page === cur) draw(res); toast(`${res.page + 1}쪽 조합 글을 받았습니다. 비용 $${(+res.merge_cost || 0).toFixed(4)}`); }
      }
      function mergeBox(r) {
        const m = r.review && r.review.m;
        if (!m) return null;
        const body = el('div', { class: 'rcard-body merge-body' });
        const nw = (m.new || []).filter((w) => w);
        if (nw.length) {
          const re = new RegExp(nw.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).sort((a, b) => b.length - a.length).join('|'), 'g');
          let i = 0; const parts = [];
          for (const x of m.text.matchAll(re)) { if (x.index > i) parts.push(m.text.slice(i, x.index)); parts.push(el('mark', { class: 'ban', title: '두 OCR 글 어디에도 없는 낱말 — 원본과 비교해 확인하세요', text: x[0] })); i = x.index + x[0].length; }
          if (i < m.text.length) parts.push(m.text.slice(i));
          body.replaceChildren(...parts);
        } else body.textContent = m.text || '(글자 없음)';
        const using = r.review.page === 'edit' && r.review.src === 'merge';
        // AI가 만든 글이므로 AI 색(보라) 상자로 제목줄부터 버튼까지 묶음(사용자 지정 2026-11-24)
        return el('div', { class: 'merge-box' }, [
          el('div', { class: 'merge-head' }, [el('b', { text: 'AI 조합 글' }), el('span', { class: 'merge-model-name', text: modelLabel(m.model || '') })]), body,
          nw.length ? el('div', { class: 'warn', style: 'margin-top:6px', text: `⚠ 두 OCR 글 어디에도 없는 낱말 ${nw.length}개: ${nw.join(' / ')} — 원본을 보고 확인하세요.` }) : null,
          m.left ? el('div', { class: 'warn', style: 'margin-top:6px', text: `⚠ 이름·학번 자리(○) ${m.left}자를 원래 글자로 되돌리지 못했습니다. 최종으로 보낸 뒤 왼쪽 최종 글에서 고쳐 주세요.` }) : null,
          el('div', { class: 'map-row', style: 'gap:6px;margin-top:6px' }, [
            el('button', { type: 'button', class: using ? 'primary ai-btn picked' : 'primary ai-btn', text: using ? '✓ AI 조합글을 최종으로 보냄' : 'AI 조합글을 최종으로 보내기', disabled: using, onclick: () => decide({ page: 'merge' }) }),
            using ? el('span', { class: 'hint', text: '고치려면 왼쪽 최종 글을 누르세요' }) : null])]);
      }
      // 직접 입력(사용자 지정 2026-11-24): 따로 창 없이 왼쪽 '이 쪽 최종 글' 상자를 누르거나 [직접 입력]을 누르면 그 자리에서 고침
      // ev: 최종 글을 눌러 열었을 때의 클릭 → 누른 자리에 커서(사용자 지정 2026-11-25). 버튼으로 열면 맨 앞·맨 위부터
      function editWhole(r, ev) {
        const box = bodyEl.querySelector('.ocr-final-box');
        const slot = box && box.querySelector('.ocr-final-slot');
        if (!slot || slot.classList.contains('editing')) { if (slot) { const t = slot.querySelector('textarea'); if (t) t.focus(); } return; }
        if (ev && window.getSelection && String(window.getSelection())) return; // 글을 끌어 고르는 중이면 그대로(복사용)
        leftOpen.final = true; box.open = true;
        const ta = el('textarea', { class: 'ocr-final-edit', rows: 14 });
        ta.value = r.final || '';
        const view = slot.querySelector('.ocr-final-text');
        const off = view && ev ? caretOffsetAt(view, ev) : -1;
        // 입력 칸을 보기 칸 높이에 맞춰 줄 위치가 그대로 오게(왼쪽은 따로 스크롤됨)
        if (view && view.offsetHeight) ta.style.height = `${Math.max(260, view.offsetHeight + 6)}px`; // 바로 보기 칸 높이로 시작(커서 자리 맞춤)
        fitFinalTa(ta, 260); // 그 뒤 글 높이 + 한 줄로(칸 안 스크롤 없게)
        slot.classList.add('editing'); box.classList.add('editing');
        if (view) view.hidden = true;
        const bar = el('div', { class: 'map-row', style: 'gap:6px;margin-top:6px' }, [
          el('button', { type: 'button', class: 'primary small', text: '이 글로 쓰기', onclick: () => decide({ page: 'edit', text: ta.value }) }),
          el('button', { type: 'button', class: 'small', text: '취소', onclick: () => { ta.remove(); bar.remove(); if (view) view.hidden = false; slot.classList.remove('editing'); box.classList.remove('editing'); } })]);
        slot.append(ta, bar);
        if (off >= 0) placeCaret(ta, off, ev.clientY);
        else { box.scrollIntoView({ block: 'nearest' }); placeCaret(ta, 0, null); }
      }
      load();
    });
  }
  // OCR 읽기(처음 시작·실패한 쪽만 다시·다른 엔진으로도 읽기): AI 변환과 같은 진행 상자(사용자 지정 2026-11-25)
  // OCR 읽기(v1.1.10): engines = 엔진 목록 1~2개(앞이 기본). 예전 이름(clova|ai|hybrid)도 받음
  const ENG_LABEL = { clova: 'CLOVA', qwen: 'Qwen', gemini: 'Gemini' };
  // 엔진을 쓸 키가 있는지(v1.1.10): CLOVA는 Secret Key·Invoke URL 둘 다, 그림 AI는 OpenRouter 키
  const engKeyOk = (e) => (e === 'clova' ? !!((cfg.clova_url || '').trim() && (cfg.clova_secret || '').trim()) : !!(cfg.openrouter_key || '').trim());
  const engsOf = (m) => (Array.isArray(m) ? m : ({ clova: ['clova'], ai: ['qwen'], hybrid: ['clova', 'qwen'] }[m || 'clova'] || ['clova']));
  function runOcr(b, per, engines, opts) {
    const es = engsOf(engines);
    const names = es.map((e) => ENG_LABEL[e]).join('와 ');
    const pg = aiProgress(es.length === 2 ? `${names}로 스캔 읽기` : `${names}로 스캔 읽기`, 1, () => api.inbox_ocr_stop(), null, {
      first: `${names}에 보내는 중…`,
      stopText: '중지', stopDone: '중지하는 중 — 이미 보낸 쪽을 받으면 멈춥니다',
      stopTitle: '이미 받은 쪽은 저장해 두고(비용이 이미 들었으므로), 남은 쪽은 보내지 않습니다. 다시 시작하면 남은 쪽만 읽고, 받은 쪽까지만 쓰고 넘어갈 수도 있습니다.',
      wait: '멈춘 것이 아니니 기다려 주세요. 쪽 수가 많으면 몇 분 걸릴 수 있습니다.' });
    SC.pg = pg;
    SC.prog = {};
    api.inbox_scan_ocr(b.id, per, es, opts || {}).then((r) => {
      if (!r || !r.ok) { if (SC.pg === pg) SC.pg = null; pg.finish([], ''); alertBox((r && r.error) || 'OCR을 시작하지 못했습니다.'); return; }
      if (r.clova) SC.prog.clova = { done: 0, total: 1 };
      Object.entries(r.vision || {}).forEach(([e, n]) => { if (n) SC.prog[e] = { done: 0, total: n }; });
      ocrShow(r.clova || r.ai_pages ? '' : '이미 읽은 결과로 정리하는 중…');
    });
  }
  // 진행: CLOVA는 10쪽 구간, 그림 AI는 쪽 수. 막대는 엔진을 합친 수
  function ocrShow(note) {
    if (!SC.pg) return;
    const ps = Object.entries(SC.prog || {});
    const total = ps.reduce((t, [, x]) => t + x.total, 0);
    const done = ps.reduce((t, [, x]) => t + x.done, 0);
    SC.pg.setTotal(total || 1);
    SC.pg.set(Math.min(done, total || 1), 0, note || ps.map(([e, x]) => `${ENG_LABEL[e] || e} ${x.done} / ${x.total}${e === 'clova' ? '구간' : '쪽'}`).join(' · '), done < total ? 1 : 0);
  }
  function ocrEvent(ev) {
    if (ev.type === 'ocr_progress') {
      SC.prog = SC.prog || {};
      SC.prog[ev.engine === 'ai' ? 'qwen' : ev.engine] = { done: ev.done, total: ev.total };
      ocrShow();
      return;
    }
    if (SC.pg) { SC.pg.finish([], ''); SC.pg = null; }
    if (ev.type === 'ocr_done') {
      toast(`${ev.pages}쪽을 읽었습니다. 학생별로 묶인 것을 확인하세요.`);
      const fails = [ev.clova_failed ? `CLOVA ${ev.clova_failed}쪽` : '', ev.ai_failed ? `그림 AI ${ev.ai_failed}쪽` : ''].filter(Boolean).join(', ');
      if (fails) alertBox(`읽지 못한 쪽이 있습니다: ${fails}.${ev.ai_message ? ' ' + ev.ai_message : ''} 그 쪽은 다른 엔진의 글을 쓰고, 둘 다 못 읽었으면 빈 글입니다. [실패한 쪽만 다시 읽기]나 그 쪽 원본 보기의 [이 쪽 다시 시도]로 다시 보낼 수 있습니다(읽은 쪽은 다시 보내지 않음).`);
      SC.starts = null;
    }
    else if (ev.type === 'ocr_stopped') toast('OCR을 중지했습니다. 다시 시작하면 남은 쪽만 읽습니다.');
    else alertBox('OCR 실패: ' + ev.message);
    if (IB.bid === ev.bid && panel === 'inbox') loadBatch();
  }
  function showOriginal(bid, pages, opts) {
    opts = opts || {};
    const close = () => { closeSheet(); if (opts.grouping) renderBatch(); };
    openSheet(async (box) => {
      box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: `원본 보기 / ${pages.map((p) => +p + 1).join('·')}쪽` }), el('span', { class: 'muted', text: '이 PC 안에서만 보여 줍니다' }), el('span', { class: 'spacer' }), el('button', { type: 'button', text: '닫기', onclick: close })]));
      const body = el('div', { class: 'sheet-body' });
      box.appendChild(body);
      const t = opts.grouping ? null : await call('inbox_scan_text', bid, pages);
      for (const p of pages) {
        const img = el('img', { alt: `${+p + 1}쪽`, style: 'width:100%;border:1px solid var(--border);border-radius:8px;background:#fff' });
        const right = el('div', {});
        const block = el('div', { class: 'split2', style: 'margin-bottom:14px' }, [el('div', {}, [el('div', { class: 'col-label', text: `${+p + 1}쪽 스캔 — 휠로 확대, 끌어서 이동` }), zoomBox(img)]), right]);
        body.appendChild(block);
        api.inbox_page_image(bid, p).then((r) => { if (r && r.ok) img.src = r.src; else img.alt = (r && r.error) || '그림을 불러오지 못했습니다'; });
        if (!opts.grouping) {
          const txt = ((t && t.pages.find((x) => x.page === +p)) || {}).text || '';
          right.append(el('div', { class: 'col-label', text: '읽힌 글(학번·이름 포함 — 글 AI에는 이 줄을 빼고 보냄)' }), el('div', { class: 'rcard-body', style: 'max-height:none;background:var(--input);border:1px solid var(--border);border-radius:8px;padding:8px', text: txt || '(글자 없음)' }));
          continue;
        }
        // 페이지 묶기 단계: 페이지 빼기 + 언제나 쪽 글 고치기
        const draw = (r) => {
          right.innerHTML = '';
          const isSkip = SC.skipped.includes(+p);
          block.style.opacity = isSkip ? '.55' : '';
          const textBox = el('div', { class: 'rcard-body', style: 'max-height:none;white-space:pre-wrap;background:var(--input);border:1px solid var(--border);border-radius:8px;padding:8px', text: r.final || '(글자 없음)' });
          right.append(
            el('div', { class: 'map-row', style: 'flex-wrap:wrap;gap:6px;margin-bottom:6px' }, [
              el('button', { type: 'button', class: 'small', text: '✏️ 이 쪽 글 고치기', onclick: () => {
                const ta = el('textarea', { rows: 2, style: 'width:100%' });
                ta.value = r.final || '';
                fitFinalTa(ta, 120);
                textBox.replaceWith(el('div', {}, [ta, el('div', { class: 'map-row', style: 'gap:6px;margin-top:6px' }, [
                  el('button', { type: 'button', class: 'small primary', text: '저장', onclick: async () => { const x = await mutate('inbox_scan_decide', bid, +p, { page: 'edit', text: ta.value }); if (x) draw(x); } }),
                  el('button', { type: 'button', class: 'small', text: '취소', onclick: () => draw(r) })])]));
                ta.focus();
              } }),
              r.edited ? el('span', { class: 'tag', text: '직접 고침' }) : null,
              r.edited ? el('button', { type: 'button', class: 'small', text: '고친 것 되돌리기', onclick: async () => { if (!(await confirmBox('직접 고친 글을 지우고 OCR 결과로 돌아갑니다.', '되돌리기'))) return; const x = await mutate('inbox_scan_decide', bid, +p, { page: null }); if (x) draw(x); } }) : null,
              (r.engines || []).length === 2 ? el('button', { type: 'button', class: 'small', text: '두 결과 보기', onclick: () => { closeSheet(); showDiffReview(bid, +p); } }) : null,
              el('span', { class: 'spacer' }),
              isSkip ? el('button', { type: 'button', class: 'small', text: '↩ 되살리기', onclick: () => { SC.skipped = SC.skipped.filter((x) => x !== +p); draw(r); } })
                : el('button', { type: 'button', class: 'small btn-skip', text: '페이지 빼기', onclick: () => { SC.skipped.push(+p); draw(r); } })]),
            (r.figures || []).length ? el('div', { class: 'wsection', style: 'margin:0 0 8px' }, [
              el('div', { class: 'col-label', text: `그림 설명 (${(r.labels || {})[r.fig_engine] || '그림 AI'}이 본 것 — 확인하세요)` }),
              ...r.figures.map((f) => el('div', { class: 'snip', style: 'max-width:none', text: `[그림: ${f.desc}]` })),
              el('label', { class: 'inline', style: 'display:block;margin-top:4px' }, [el('input', { type: 'checkbox', checked: r.figs, onchange: async (e) => { const x = await mutate('inbox_scan_decide', bid, +p, { figs: e.target.checked }); if (x) draw(x); } }), ' 본문에 그림 설명 넣기'])]) : '', // append에 null을 넣으면 'null' 글자가 찍힘
            ...(r.engines || []).filter((e) => e !== 'clova' && (r.errors || {})[e] != null).map((e) => visionFailBox(bid, r, e, draw)),
            tiltNote(r.layout),
            gutterBtn(bid, r, (x) => {
              // 깨끗한 원본을 다시 불러와 다 그린 뒤에 새 점선(예전 점선이 박힌 그림 위에 겹치지 않게, Codex 검토 6)
              api.inbox_page_image(bid, p).then((y) => {
                if (!(y && y.ok)) return;
                img.addEventListener('load', () => { delete img.dataset.marked; markLayout(img, x); }, { once: true });
                img.src = y.src;
              });
              draw(x);
            }),
            r.layout && r.layout.cols === 2 ? el('div', { class: 'hint', text: r.layout.side && r.layout.side !== 'both' ? `${sideLabel(r.layout.side)} 읽었습니다(빨간 점선이 찾은 경계, 회색은 뺀 단).` : '2단으로 나눠 읽었습니다(그림의 빨간 점선이 찾은 단 경계). 왼쪽 단 → 오른쪽 단 순서입니다.' }) : '',
            el('div', { class: 'col-label', text: isSkip ? '뺀 쪽(창을 닫으면 목록에 반영, [확정하고 매칭으로] 때 저장)' : '이 쪽 글(학번·이름 줄은 다음 단계에서 빠짐)' }),
            textBox);
          markDismiss(box);
        };
        call('inbox_scan_compare', bid, +p).then((r) => { if (r) { draw(r); markLayout(img, r); } });
      }
    });
  }


  // =====================================================================
  // v0.5: 성취기준(붙여넣기·PDF·hwpx) · 세특 종합에 반영 · 성취기준만으로 생성
  // =====================================================================
  const SD = { gid: null, item: 'subject', data: null };
  let stdReq = 0;
  async function renderStandards() {
    const r = await call('standards_overview');
    if (!r) return;
    const list = $('stdList');
    list.innerHTML = '';
    const outs = r.outlines || [];
    if (!r.subjects.length && !outs.length) {
      list.appendChild(el('p', { class: 'hint', text: '등록한 담당이 없습니다. 명렬 / 담당 관리에서 반·과목·동아리를 추가하세요.' }));
      $('stdMain').innerHTML = '';
      $('stdMain').appendChild(el('div', { class: 'empty-state' }, [el('p', { text: '성취기준은 과목 세특에서, 활동 개요는 자율·진로·동아리에서 씁니다.' }), el('button', { type: 'button', class: 'primary', text: '명렬 / 담당 관리', onclick: () => showPanel('roster') })]));
      return;
    }
    // 고른 것: SD.item이 'subject'면 과목 성취기준, 아니면 (SD.gid, SD.item) 활동 개요
    const okSel = SD.item && SD.item !== 'subject' ? outs.some((x) => x.id === SD.gid && x.item === SD.item) : r.subjects.some((x) => x.id === SD.gid);
    if (!okSel) {
      if (r.subjects.length) { SD.gid = r.subjects[0].id; SD.item = 'subject'; } else { SD.gid = outs[0].id; SD.item = outs[0].item; }
    }
    if (!SD.item) SD.item = 'subject';
    const stdItems = {};
    const itemBtn = (x, key, title, active, onclick) => {
      const sub = el('span', { class: 's', text: x.has ? '✔ 입력됨' : '아직 없음' });
      const btn = el('button', { type: 'button', 'data-category': key.split(':')[0], class: 'ib-item' + (active ? ' active' : '') + (x.has ? ' is-done' : ''), onclick }, [el('span', { class: 't', text: title }), sub]);
      stdItems[key] = { btn, sub };
      list.appendChild(btn);
    };
    list.appendChild(el('div', { class: 'sec-title', text: '과목 성취기준' }));
    if (!r.subjects.length) list.appendChild(el('p', { class: 'hint', text: '등록한 과목이 없습니다.' }));
    const pick = async (gid, item) => { if (!(await flushPending())) { alertBox(SAVE_FAIL_MSG); return; } SD.gid = gid; SD.item = item; renderStandards(); };
    r.subjects.forEach((x) => itemBtn(x, `subject:${x.id}`, x.label, SD.item === 'subject' && x.id === SD.gid, () => pick(x.id, 'subject')));
    if (outs.length) {
      list.appendChild(el('div', { class: 'sec-title', style: 'margin-top:12px', text: '활동 개요' }));
      outs.forEach((x) => itemBtn(x, `${x.item}:${x.id}`, `${{ autonomy: '자율활동', career: '진로활동', club: '동아리' }[x.item] || x.item} / ${x.label}`, SD.item === x.item && x.id === SD.gid, () => pick(x.id, x.item)));
    }
    const markStd = (gid, text, item) => {
      const it = stdItems[`${item || 'subject'}:${gid}`];
      if (!it || !it.btn.isConnected) return;
      const has = !!(text || '').trim();
      it.btn.classList.toggle('is-done', has);
      it.sub.textContent = has ? '✔ 입력됨' : '아직 없음';
    };
    list.appendChild(el('p', { class: 'hint', text: '모두 미리 넣을 필요는 없습니다. 기록 없이 생성할 담당만 넣으세요. 학년도마다 따로 저장됩니다.' }));
    if (SD.item !== 'subject') { renderOutlineMain(markStd); return; }
    const sreq = ++stdReq, gidAsk = SD.gid, yearAsk = ys.year;
    const d = await call('standards_get', gidAsk);
    if (!d || sreq !== stdReq || SD.gid !== gidAsk || ys.year !== yearAsk) return;
    SD.data = d;
    const g = (ys.groups || []).find((x) => x.id === SD.gid);
    const m = $('stdMain');
    m.innerHTML = '';
    const ta = el('textarea', { id: 'stdText', value: d.text, disabled: !!ys.archived, placeholder: '예)\n[10공수1-01-01] 다항식의 사칙연산을 할 수 있다.\n[10공수1-01-02] 항등식의 성질과 나머지정리를 이해한다.\n\n성취수준 A: …  B: …  C: …\n\n성취기준 코드와 문장, 필요하면 성취수준별 설명까지 넣으세요.' });
    const state = el('span', { class: 'muted', text: d.source ? `가져온 곳: ${d.source}` : '' });
    const gidNow = SD.gid, yearNow = ys.year, skey = `std:${yearNow}:${gidNow}`;
    ta.addEventListener('input', () => {
      state.textContent = '저장 중…';
      const text = ta.value;
      saveLater(skey, async () => { const r = await mutate('standards_save', gidNow, text, null, yearNow); if (r && state.isConnected) state.textContent = '저장됨'; if (r) markStd(gidNow, text); return r; }, 600);
    });
    const put = async (text, source) => {
      let mode = 'replace';
      if (ta.value.trim()) {
        mode = await new Promise((resolve) => openSheet((box) => {
          box.style.height = 'auto'; box.style.width = 'min(480px, 92vw)';
          box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: '이미 내용이 있습니다' })]), el('p', { text: `읽어 온 글(${text.length}자)을 어떻게 넣을까요?` }),
            el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: () => { closeSheet(); resolve(null); } }),
              el('button', { type: 'button', text: '뒤에 붙이기', onclick: () => { closeSheet(); resolve('append'); } }),
              el('button', { type: 'button', class: 'primary', text: '바꾸기', onclick: () => { closeSheet(); resolve('replace'); } })]));
        }));
        if (!mode) return;
      }
      if (!(await runPending(skey))) { alertBox(SAVE_FAIL_MSG); return; } // 쓰던 글을 먼저 저장(실패하면 바꾸지 않음)
      const before = ta.value;
      const next = mode === 'append' ? `${before.trim()}\n\n${text}` : text;
      if (!(await mutate('standards_save', gidNow, next, source, yearNow))) return; // 실패하면 편집칸은 그대로
      if (ta.isConnected) ta.value = next;
      if (SD.gid !== gidNow || ys.year !== yearNow) return;
      toast(`${source}에서 읽어 넣었습니다. 필요 없는 부분은 지우세요.`);
      renderStandards();
    };
    // 보기 좋게 정리: 원문 글자는 그대로, 줄 배치만 바꾼다. 규칙으로 안 되는 줄만 AI에 역할을 묻는다.
    const fmtModel = el('select', { style: 'width:auto;max-width:260px' });
    fillModelSelect(fmtModel);
    const formatStd = async () => {
      const text = ta.value;
      if (!text.trim()) { toast('먼저 성취기준을 붙여넣으세요.'); return; }
      let r = await call('standards_format', gidNow, text, false);
      if (!r) return;
      if (r.unknown) {
        const msel = fmtModel;
        const out = await aiRun({
          title: '성취기준 정리',
          rows: [['과목', g ? g.label : ''], ['판단 못 한 줄', `${r.unknown}줄 (이 줄들의 역할만 AI에 묻습니다)`], ['모델', msel]],
          warn: '역할 판단을 위해 원문 줄과 앞뒤 문맥을 AI에 보냅니다. AI는 문장을 새로 쓰거나 지우지 않고 줄의 역할(단원·성취기준·수준 설명 등)만 정합니다. 정리본은 원문 줄을 그대로 옮겨 만들고, 원문이 모두 들어 있는지 검사합니다.',
          jobs: [{ run: () => api.standards_format(gidNow, text, true, msel.value) }],
        });
        if (!out || !out.done) return;
        r = out.results[0];
      }
      const okv = !r.missing.length;
      openSheet((box) => {
        const info = el('div', { class: 'std-fmt-info' }, [
          el('div', { class: okv ? 'ok-text' : 'danger-text', text: okv ? '✔ 원문 내용 줄이 한 글자도 바뀌지 않고 모두 들어 있습니다.' : `✕ 원문 ${r.missing.length}줄이 정리본에서 확인되지 않아 적용할 수 없습니다.` }),
          el('div', { class: 'muted', text: '검사 범위: 원문 그대로 비교(빈칸 차이, A~E 기호만 있는 줄, 표 머리글 줄 "성취기준·성취기준별 성취수준" 등은 제외).' }),
          r.ai_headers && r.ai_headers.length ? el('div', { class: 'warn-text', style: 'cursor:default', text: `AI가 머리글로 본 줄 ${r.ai_headers.length}개는 지우지 않고 그대로 두었습니다. 필요 없으면 적용한 뒤 직접 지우세요: ${r.ai_headers.join(' / ')}` }) : null,
          r.check && r.check.length ? el('div', { class: 'warn-text', style: 'cursor:default', text: `AI 답이 줄 모양과 맞지 않아 역할을 정하지 못한 줄 ${r.check.length}개는 제자리에 그대로 두었습니다(확인 필요): ${r.check.join(' / ')}` }) : null,
          r.three_level.length ? el('div', { text: `3단계(A·C·E) 성취기준 ${r.three_level.length}개: ${r.three_level.join(', ')} — 학생 수준 B는 A 설명, D는 C 설명을 기준으로 씁니다.` }) : null,
          r.headers.length ? el('div', { class: 'muted', text: `표 머리글 ${r.headers.length}줄을 뺐습니다(${[...new Set(r.headers)].join(', ')}).` }) : null,
          r.ai_used ? el('div', { class: 'muted', text: `AI에 역할을 물은 줄 ${r.unknown}줄${r.check && r.check.length ? ` 중 확인 필요 ${r.check.length}줄` : ''}` }) : el('div', { class: 'muted', text: '규칙으로 모두 정리되어 AI를 쓰지 않았습니다(크레딧 없음).' }),
          r.gaps.length ? el('details', {}, [el('summary', { class: 'warn-text', text: `수식이 빠진 듯한 곳 ${r.gaps.length}줄 — 원문을 복사할 때 수식이 빠졌을 수 있습니다. 필요하면 직접 채우세요.` }),
            el('div', { class: 'cmp-text', text: r.gaps.join('\n') })]) : null,
          !okv ? el('div', { class: 'cmp-text danger-text', text: r.missing.join('\n') }) : null,
        ].filter(Boolean));
        const applyBtn = el('button', { type: 'button', class: 'primary', disabled: !okv, text: '정리본으로 바꾸기' });
        applyBtn.addEventListener('click', async () => {
          if (ta.value !== text) { alertBox('정리하는 사이에 성취기준 글이 바뀌었습니다. 다시 정리해 주세요.'); return; }
          // 저장에 성공한 뒤에만 편집칸을 바꾼다(실패하면 원문·저장 대기를 그대로 둔다)
          if (!(await mutate('standards_save', gidNow, r.text, null, yearNow))) return;
          dropPending(skey);
          ta.value = r.text;
          markStd(gidNow, r.text);
          closeSheet();
          actionToast('정리본으로 바꿨습니다. 원문 내용은 그대로입니다.', '정리 전으로 되돌리기', async () => {
            if (!(await mutate('standards_save', gidNow, text, null, yearNow))) return;
            toast('정리 전 글로 되돌렸습니다.');
            if (SD.gid === gidNow && ys.year === yearNow) renderStandards();
          }, 20000);
        });
        box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: '성취기준 정리 — 바꾸기 전 확인' }), el('span', { class: 'muted', text: g ? g.label : '' })]),
          el('div', { class: 'sheet-body' }, [info, el('div', { class: 'cmp', style: 'margin-top:10px' }, [
            el('div', {}, [el('div', { class: 'col-label', text: '지금(원문)' }), el('div', { class: 'cmp-text tall', text: text })]),
            el('div', {}, [el('div', { class: 'col-label', text: '정리본' }), el('div', { class: 'cmp-text tall', text: r.text })])])]),
          el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: closeSheet }), applyBtn]));
      });
    };
    // 수식이 빠진 빈 곳 채우기: 빈 곳이 있는 줄만 AI에 보내고, 원문 글자를 지우거나 바꾼 줄은 버린다(덧붙이기만 적용).
    const fillGaps = async () => {
      const text = ta.value;
      const gl = text.split('\n').filter((ln) => ln.trim() && GAP_RE.test(ln));
      if (!gl.length) { toast('수식이 빠진 듯한 빈 곳이 없습니다.'); return; }
      if (!(await runPending(skey))) { alertBox(SAVE_FAIL_MSG); return; }
      const out = await aiRun({
        title: '성취기준 빈 곳 채우기',
        rows: [['과목', g ? g.label : ''], ['빈 곳이 있는 줄', `${gl.length}줄 (이 줄들만 AI에 보냄)`], ['모델', fmtModel]],
        warn: '수식이 있던 자리를 짧은 말로 채우거나 앞뒤를 잇습니다. 원문 글자는 지우거나 바꾸지 않게 하고, 그런 줄은 프로그램이 버립니다. 적용 전에 바뀐 줄을 보여 줍니다.',
        jobs: [{ run: () => api.standards_fill_gaps(gidNow, text, fmtModel.value) }],
      });
      if (!out || !out.done) return;
      const r = out.results[0];
      if (!r.changed.length) { alertBox(`AI가 고친 줄이 없습니다.${r.rejected.length ? ` (원문을 바꾼 ${r.rejected.length}줄은 버렸습니다)` : ''}`); return; }
      openSheet((box) => {
        const apply = el('button', { type: 'button', class: 'primary', text: `${r.changed.length}줄 적용` });
        apply.addEventListener('click', async () => {
          if (ta.value !== text) { alertBox('그사이 성취기준 글이 바뀌었습니다. 다시 해 주세요.'); return; }
          if (!(await mutate('standards_save', gidNow, r.text, null, yearNow))) return;
          dropPending(skey);
          ta.value = r.text;
          markStd(gidNow, r.text);
          closeSheet();
          actionToast(`빈 곳 ${r.changed.length}줄을 채웠습니다. 원문 글자는 그대로입니다.`, '채우기 전으로 되돌리기', async () => {
            if (!(await mutate('standards_save', gidNow, text, null, yearNow))) return;
            toast('채우기 전 글로 되돌렸습니다.');
            if (SD.gid === gidNow && ys.year === yearNow) renderStandards();
          }, 20000);
        });
        const t = el('table', { class: 'tbl' }, [el('tr', {}, [el('th', { text: '원문' }), el('th', { text: '채운 뒤 (덧붙인 부분 강조)' })])]);
        r.changed.forEach((c) => t.appendChild(el('tr', {}, [el('td', { text: c.before }), el('td', {}, [addedMarks(c.before, c.after)])])));
        box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: '빈 곳 채우기 — 적용 전 확인' }), el('span', { class: 'muted', text: g ? g.label : '' })]),
          el('div', { class: 'sheet-body' }, [
            el('p', { class: 'hint', text: '원문 글자가 순서대로 모두 남아 있고 덧붙이기만 한 줄입니다. 수식은 생기부에 쓰지 않으므로 말로 바꿔 채웠습니다. 내용이 맞는지 확인하세요.' }),
            t,
            r.rejected.length ? el('details', {}, [el('summary', { class: 'warn-text', text: `원문을 지우거나 바꿔서 버린 줄 ${r.rejected.length}개` }), el('div', { class: 'cmp-text', text: r.rejected.map((c) => `${c.before}\n→ ${c.after}`).join('\n\n') })]) : null,
          ].filter(Boolean)),
          el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: closeSheet }), apply]));
      });
    };
    const lv = Object.entries(d.levels).map(([k, n]) => `${k} ${n}명`).join(' / ');
    m.append(
      el('div', { class: 'card-head' }, [el('h2', { text: `성취기준 / ${g ? g.label : ''}` }), el('span', { class: 'tag', text: `성취수준 ${d.level_scale}단계` }),
        el('span', { class: 'muted', text: lv ? `명렬 수준: ${lv}` : '명렬에 성취수준 없음' }), el('span', { class: 'spacer' }),
        el('button', { type: 'button', class: 'link', text: '단계·학생 수준 바꾸기', onclick: () => { rosterSel = SD.gid; showPanel('roster'); } })]),
      el('div', { class: 'toolbar edit-only' }, [
        el('button', { type: 'button', text: '📋 붙여넣기(클립보드)', onclick: async () => { const c = await api.read_clipboard(); const t = c && c.ok ? (c.text || '').trim() : ''; if (!t) { toast('클립보드가 비어 있습니다. 칸에 직접 붙여넣어도 됩니다.'); return; } put(t, '붙여넣기'); } }),
        el('button', { type: 'button', class: 'file-pdf', drop: 'pdf', text: 'PDF 불러오기', title: '글자가 있는 교육과정 PDF', onclick: async () => { const r2 = await call('standards_read_file', 'pdf', dropArg()); if (r2) put(r2.text, r2.file); } }),
        el('button', { type: 'button', class: 'file-hwpx', drop: 'hwpx', text: '한글(hwpx) 불러오기', onclick: async () => { const r2 = await call('standards_read_file', 'hwpx', dropArg()); if (r2) put(r2.text, r2.file); } }),
        el('button', { type: 'button', class: 'primary', title: '단원·성취기준·수준(A~E)별로 줄을 맞춰 보기 좋게 정리합니다. 원문 글자는 바꾸지 않습니다.', text: '✨ 보기 좋게 정리', onclick: formatStd }),
        el('button', { type: 'button', class: 'ai-btn', title: '복사할 때 수식이 빠져 비어 보이는 곳만 AI로 채우거나 앞뒤를 잇습니다. 원문 글자는 그대로 둡니다.', text: '빈 곳 AI로 채우기', onclick: fillGaps }),
        el('label', { class: 'inline', style: 'margin:0', title: '규칙으로 판단 못 한 줄이 있을 때·빈 곳 채우기에 쓰는 모델' }, ['정리 모델', fmtModel]),
        el('span', { class: 'spacer' }), state,
      ]),
      ta,
      el('p', { class: 'hint', text: '읽어 온 글은 편집할 수 있습니다. 필요한 단원만 남기면 AI가 더 정확하게 씁니다. 세특 종합 창에서 [성취기준 사용]을 켜면 이 내용과 학생의 성취수준을 함께 보냅니다(학번·이름은 보내지 않음).' }),
    );
  }
  // 활동 개요(자율·진로·동아리): 학교에서 정한 활동을 한 줄에 하나씩. 기록 없는 학생을 [활동 개요로 생성]할 때 쓴다.
  // 활동 개요 표 줄: '월/일 · 제목 — 활동 내용' ↔ {date, title, content}
  function parseOutlineLine(ln) {
    const m = /^\s*(?:(\d{1,2}\s*[/.]\s*\d{1,2})\.?\s*(?:·\s*)?)?(.*?)\s+—\s+(.*)$/.exec(ln);
    if (m) return { date: (m[1] || '').replace(/\s+/g, '').replace('.', '/'), title: m[2].trim(), content: m[3].trim() };
    const d = /^\s*(\d{1,2}\s*[/.]\s*\d{1,2})\.?\s*·\s*(.*)$/.exec(ln);
    if (d) return { date: d[1].replace(/\s+/g, '').replace('.', '/'), title: d[2].trim(), content: '' };
    const c = /^\s*—\s+(.*)$/.exec(ln); // 내용만 있는 줄
    if (c) return { date: '', title: '', content: c[1].trim() };
    return { date: '', title: ln.trim(), content: '' }; // 구분이 없으면 제목으로(필요하면 열 바꾸기)
  }
  function outlineLineOf(r) {
    const head = [r.date.trim(), r.title.trim()].filter(Boolean).join(' · ');
    const c = r.content.trim().replace(/\s*\n\s*/g, ' ');
    return head && c ? `${head} — ${c}` : head || (c ? `— ${c}` : '');
  }
  // 한글·엑셀에서 복사한 표(탭으로 칸 구분) → 줄들. 열이 3개 이상이면 날짜·제목·내용(나머지), 2개면 제목·내용, 1개면 제목.
  function parseOutlineTable(text) {
    return String(text || '').replace(/\r/g, '').split('\n').filter((l) => l.trim()).map((l) => {
      const c = l.split('\t').map((x) => x.trim());
      if (c.length >= 3) return { date: c[0], title: c[1], content: c.slice(2).filter(Boolean).join(' ') };
      if (c.length === 2) return { date: '', title: c[0], content: c[1] };
      return parseOutlineLine(c[0]);
    }).filter((r) => r.date || r.title || r.content);
  }
  // 활동 개요(자율·진로·동아리): 학교에서 정한 활동을 한 줄에 하나씩. 입력은 [표로 입력](날짜·제목·활동 내용) 또는 [붙여넣기].
  // 어느 쪽이든 '월/일 · 제목 — 내용' 줄로 저장하므로 오가도 글이 사라지지 않는다. 기록 없는 학생 [활동 개요로 생성]에 쓴다.
  async function renderOutlineMain(markStd) {
    const gidNow = SD.gid, itemNow = SD.item, yearNow = ys.year;
    const sreq = ++stdReq;
    const d = await call('outline_get', gidNow, itemNow);
    if (!d || sreq !== stdReq || SD.gid !== gidNow || SD.item !== itemNow || ys.year !== yearNow) return;
    const g = (ys.groups || []).find((x) => x.id === gidNow);
    const name = { autonomy: '자율활동', career: '진로활동', club: '동아리활동' }[itemNow] || itemNow;
    const m = $('stdMain');
    m.innerHTML = '';
    const skey = `outline:${yearNow}:${gidNow}:${itemNow}`;
    const modeKey = `sgb.outlineMode:${gidNow}:${itemNow}`;
    let mode = (() => { try { return localStorage.getItem(modeKey) || 'table'; } catch (e) { return 'table'; } })();
    let text = d.text || '';
    const ro = !!ys.archived;
    const state = el('span', { class: 'muted', text: d.source ? `가져온 곳: ${d.source}` : '' });
    const cnt = el('span', { class: 'tag' });
    const upd = () => { cnt.textContent = `활동 ${outlineLines(text).length}개`; };
    const save = (t, source) => {
      text = t;
      upd();
      state.textContent = '저장 중…';
      saveLater(skey, async () => { const r = await mutate('outline_save', gidNow, itemNow, t, source || null, yearNow); if (r && state.isConnected) state.textContent = '저장됨'; if (r) markStd(gidNow, t, itemNow); return r; }, 600);
    };
    const saveNow = async (t, source) => {
      if (!(await runPending(skey))) { alertBox(SAVE_FAIL_MSG); return false; }
      if (!(await mutate('outline_save', gidNow, itemNow, t, source || null, yearNow))) return false;
      text = t; upd(); markStd(gidNow, t, itemNow); state.textContent = '저장됨';
      return true;
    };
    const body = el('div', { class: 'outline-body' });
    // ① 붙여넣기 모드
    const ta = el('textarea', { id: 'stdText', disabled: ro,
      placeholder: '한 줄에 활동 하나씩 적습니다. 예)\n3/15 / 학급 자치회 구성 — 학급 규칙 정하기, 1인 1역할 정하기\n4/12 / 과학의 날 행사 — 탐구 포스터 제작, 발표\n5월 진로 체험의 날 — 관심 직업 탐색 보고서 작성\n\n학교 서식이 달라도 그대로 붙여넣은 뒤 [✧ AI로 다듬기]로 한 줄에 하나씩 정리할 수 있습니다.' });
    ta.addEventListener('input', () => save(ta.value));
    // ② 표 모드
    let rows = [];
    const tbl = el('table', { class: 'tbl outline-tbl' });
    // 활동 내용 칸: 글 길이에 맞춰 높이를 늘린다(표 폭이 바뀌거나 표가 보일 때도 다시 맞춤)
    const fitAll = () => tbl.querySelectorAll('textarea.o-content').forEach((x) => { x.style.height = 'auto'; x.style.height = `${x.scrollHeight + 2}px`; });
    if (window.ResizeObserver) new ResizeObserver(() => fitAll()).observe(tbl);
    const syncFromRows = () => save(rows.map(outlineLineOf).filter(Boolean).join('\n'));
    const drawTable = () => {
      tbl.innerHTML = '';
      // 열 머리: [⇄](오른쪽 열과 내용 바꾸기)·[비우기](이 열 내용 지우기) — 둘 다 [되돌리기] 가능
      const COLS = [['date', '날짜(월/일)'], ['title', '제목'], ['content', '활동 내용']];
      const colOp = (msg, fn) => {
        const before = rows.map((r) => ({ ...r }));
        fn();
        syncFromRows(); drawTable();
        actionToast(msg, '되돌리기', () => { rows = before; syncFromRows(); drawTable(); toast('되돌렸습니다.'); }, 20000);
      };
      // 머리 한 줄: 칸 이름(왼쪽)·[비우기](오른쪽). [⇄]는 두 칸 사이 좁은 틈 칸에
      const head = [];
      COLS.forEach(([k, label], ci) => {
        head.push(el('th', { class: `o-h-${k}` }, [el('div', { class: 'o-colhead' }, [el('span', { text: label }),
          ro ? null : el('button', { type: 'button', class: 'link small', title: `이 열을 비웁니다(모든 줄의 ${label})`, text: '비우기', onclick: () => colOp(`'${label}' 열을 비웠습니다.`, () => rows.forEach((r) => { r[k] = ''; })) }),
        ].filter(Boolean))]));
        if (ci < COLS.length - 1) head.push(el('th', { class: 'o-gap' }, [ro ? null : el('button', { type: 'button', class: 'o-swap', title: `'${label}' 열과 '${COLS[ci + 1][1]}' 열의 내용을 서로 바꿉니다`, text: '⇄',
          onclick: () => colOp(`'${label}'과 '${COLS[ci + 1][1]}' 열을 바꿨습니다.`, () => rows.forEach((r) => { const k2 = COLS[ci + 1][0]; [r[k], r[k2]] = [r[k2], r[k]]; })) })].filter(Boolean)));
      });
      tbl.appendChild(el('tr', {}, [...head, el('th', { class: 'o-h-del' })]));
      rows.forEach((r, i) => {
        const inp = (k, ph) => {
          const x = el(k === 'content' ? 'textarea' : 'input', { type: 'text', rows: 1, value: r[k], placeholder: ph, disabled: ro, class: `o-${k}` });
          const fit = () => { if (k !== 'content') return; x.style.height = 'auto'; x.style.height = `${x.scrollHeight + 2}px`; };
          x.addEventListener('input', () => { r[k] = x.value; syncFromRows(); fit(); });
          if (k === 'content') requestAnimationFrame(fit);
          x.addEventListener('paste', (e) => {
            const t = (e.clipboardData && e.clipboardData.getData('text')) || '';
            if (!/[\t\n]/.test(t)) return;
            e.preventDefault();
            const add = parseOutlineTable(t);
            const blank = !(r.date || r.title || r.content).trim();
            rows.splice(blank ? i : i + 1, blank ? 1 : 0, ...add); // 빈 줄이면 그 자리에, 내용이 있으면 그 아래에(있던 줄은 지우지 않음)
            syncFromRows(); drawTable();
          });
          return x;
        };
        const gap = () => el('td', { class: 'o-gap' });
        tbl.appendChild(el('tr', {}, [el('td', {}, [inp('date', '월/일')]), gap(), el('td', {}, [inp('title', '활동 제목')]), gap(), el('td', {}, [inp('content', '무엇을 했는지')]),
          el('td', { class: 'o-del' }, [el('button', { type: 'button', class: 'o-delbtn', disabled: ro, title: '이 줄 삭제', text: '✕', onclick: () => { rows.splice(i, 1); syncFromRows(); drawTable(); } })])]));
      });
    };
    const addRow = el('button', { type: 'button', class: 'small edit-only', text: '+ 줄 추가', onclick: () => { rows.push({ date: '', title: '', content: '' }); drawTable(); const last = tbl.querySelector('tr:last-child input'); if (last) last.focus(); } });
    const pasteTable = el('button', { type: 'button', class: 'edit-only', title: '한글·엑셀 표를 복사한 뒤 누르면 칸에 맞춰 넣습니다(날짜·제목·활동 내용 순서)', text: '📋 표 붙여넣기(클립보드)', onclick: async () => {
      const c = await api.read_clipboard(); const t = c && c.ok ? c.text || '' : '';
      const add = parseOutlineTable(t);
      if (!add.length) { toast('클립보드에 표가 없습니다.'); return; }
      const keep = rows.filter((r) => r.date || r.title || r.content);
      let how = 'replace';
      if (keep.length) {
        how = await new Promise((resolve) => openSheet((box) => {
          box.style.height = 'auto'; box.style.width = 'min(480px, 92vw)';
          box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: '이미 내용이 있습니다' })]), el('p', { text: `복사한 표 ${add.length}줄을 어떻게 넣을까요?` }),
            el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: () => { closeSheet(); resolve(null); } }),
              el('button', { type: 'button', text: '뒤에 붙이기', onclick: () => { closeSheet(); resolve('append'); } }),
              el('button', { type: 'button', class: 'primary', text: '바꾸기', onclick: () => { closeSheet(); resolve('replace'); } })]));
        }));
        if (!how) return;
      }
      const next = how === 'append' ? [...keep, ...add] : add;
      if (await saveNow(next.map(outlineLineOf).filter(Boolean).join('\n'), '표 붙여넣기')) { rows = next; drawTable(); toast(`표 ${add.length}줄을 넣었습니다.`); }
    } });
    const put = async (t, source) => { // 파일·클립보드 → 붙여넣기 모드 글에
      let how = 'replace';
      if (text.trim()) {
        how = await new Promise((resolve) => openSheet((box) => {
          box.style.height = 'auto'; box.style.width = 'min(480px, 92vw)';
          box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: '이미 내용이 있습니다' })]), el('p', { text: `읽어 온 글(${t.length}자)을 어떻게 넣을까요?` }),
            el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: () => { closeSheet(); resolve(null); } }),
              el('button', { type: 'button', text: '뒤에 붙이기', onclick: () => { closeSheet(); resolve('append'); } }),
              el('button', { type: 'button', class: 'primary', text: '바꾸기', onclick: () => { closeSheet(); resolve('replace'); } })]));
        }));
        if (!how) return;
      }
      const next = how === 'append' ? `${text.trim()}\n${t}` : t;
      if (await saveNow(next, source)) { toast(`${source}에서 읽어 넣었습니다. [✧ AI로 다듬기]로 한 줄에 하나씩 정리할 수 있습니다.`); draw(); }
    };
    // AI 다듬기: 한 줄에 활동 하나·맞춤법만. 원문에 없던 낱말은 노랗게 알려 주고 [적용]을 눌러야 바뀐다.
    const tidyModel = el('select', { style: 'width:auto;max-width:240px' });
    fillModelSelect(tidyModel);
    const tidy = async () => {
      if (!(await runPending(skey))) { alertBox(SAVE_FAIL_MSG); return; }
      const before = text;
      if (!before.trim()) { toast('다듬을 내용이 없습니다.'); return; }
      const out = await aiRun({
        title: '활동 개요 다듬기',
        rows: [['담당', `${name} / ${g ? g.label : ''}`], ['글', `${before.length}자`], ['모델', tidyModel]],
        warn: '한 줄에 활동 하나로 나누고 맞춤법·띄어쓰기만 고치게 합니다. 없는 내용은 더하지 않게 하며, 원문에 없던 낱말이 생기면 적용 전에 노랗게 알려 드립니다.',
        jobs: [{ run: () => api.outline_tidy(gidNow, itemNow, before, tidyModel.value) }],
      });
      if (!out || !out.done) return;
      const r = out.results[0];
      openSheet((box) => {
        const apply = el('button', { type: 'button', class: 'primary', text: '다듬은 글로 바꾸기' });
        apply.addEventListener('click', async () => {
          if (text !== before) { alertBox('그사이 활동 개요가 바뀌었습니다. 다시 해 주세요.'); return; }
          if (!(await saveNow(r.text, null))) return;
          closeSheet(); draw();
          actionToast('다듬은 글로 바꿨습니다.', '다듬기 전으로 되돌리기', async () => { if (await saveNow(before, null)) { toast('다듬기 전 글로 되돌렸습니다.'); draw(); } }, 20000);
        });
        const hi = el('div', { class: 'cmp-text tall' });
        const words = new Set(r.new_words);
        r.text.split(/([가-힣A-Za-z0-9]{2,})/).forEach((part) => hi.appendChild(words.has(part) ? el('mark', { text: part }) : document.createTextNode(part)));
        box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: '활동 개요 다듬기 — 적용 전 확인' }), el('span', { class: 'muted', text: `${outlineLines(before).length}줄 → ${outlineLines(r.text).length}줄` })]),
          el('div', { class: 'sheet-body' }, [
            r.new_words.length ? el('div', { class: 'warn', text: `원문에 없던 낱말 ${r.new_words.length}개: ${r.new_words.slice(0, 20).join(', ')}${r.new_words.length > 20 ? ' 외' : ''} — 노란 부분이 맞는지 확인하세요(날짜를 월/일로 바꾼 숫자 등).` })
              : el('div', { class: 'ok-text', text: '✔ 원문에 없던 낱말이 없습니다.' }),
            el('div', { class: 'cmp', style: 'margin-top:10px' }, [
              el('div', {}, [el('div', { class: 'col-label', text: '지금(원문)' }), el('div', { class: 'cmp-text tall', text: before })]),
              el('div', {}, [el('div', { class: 'col-label', text: '다듬은 글' }), hi])])]),
          el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: closeSheet }), apply]));
      });
    };
    const modeBtn = (k, label) => el('button', { type: 'button', class: mode === k ? 'on' : '', text: label, onclick: async () => {
      if (mode === k) return;
      if (!(await runPending(skey))) { alertBox(SAVE_FAIL_MSG); return; }
      mode = k; try { localStorage.setItem(modeKey, k); } catch (e) { /* 무시 */ }
      draw();
    } });
    const seg = el('div', { class: 'mode-seg' });
    const tools = el('div', { class: 'toolbar edit-only' });
    const draw = () => {
      seg.innerHTML = '';
      seg.append(modeBtn('table', '표로 입력'), modeBtn('paste', '붙여넣기'));
      tools.innerHTML = '';
      body.innerHTML = '';
      if (mode === 'table') {
        rows = outlineLines(text).map(parseOutlineLine);
        if (!rows.length) rows = [{ date: '', title: '', content: '' }];
        drawTable();
        tools.append(pasteTable, addRow);
        body.append(tbl, el('p', { class: 'hint', text: '한글·엑셀 표를 복사해 칸에 붙여넣거나 [📋 표 붙여넣기]를 누르면 날짜·제목·활동 내용 칸에 맞춰 들어갑니다(열이 2개면 제목·내용, 1개면 제목). 칸이 어긋나면 열 머리의 [⇄]로 옆 열과 바꾸고, [비우기]로 한 열을 지웁니다(둘 다 되돌리기 가능).' }));
      } else {
        ta.value = text;
        tools.append(
          el('button', { type: 'button', text: '📋 붙여넣기(클립보드)', onclick: async () => { const c = await api.read_clipboard(); const t = c && c.ok ? (c.text || '').trim() : ''; if (!t) { toast('클립보드가 비어 있습니다. 칸에 직접 붙여넣어도 됩니다.'); return; } put(t, '붙여넣기'); } }),
          el('button', { type: 'button', class: 'file-pdf', drop: 'pdf', text: 'PDF 불러오기', onclick: async () => { const r2 = await call('standards_read_file', 'pdf', dropArg()); if (r2) put(r2.text, r2.file); } }),
          el('button', { type: 'button', class: 'file-hwpx', drop: 'hwpx', text: '한글(hwpx) 불러오기', onclick: async () => { const r2 = await call('standards_read_file', 'hwpx', dropArg()); if (r2) put(r2.text, r2.file); } }));
        body.append(ta);
      }
      tools.append(el('button', { type: 'button', class: 'ai-btn', title: '한 줄에 활동 하나로 나누고 맞춤법만 고칩니다. 없는 내용은 더하지 않습니다.', text: 'AI로 다듬기', onclick: tidy }),
        el('label', { class: 'inline', style: 'margin:0' }, ['모델', tidyModel]), el('span', { class: 'spacer' }), state);
    };
    upd();
    m.append(
      el('div', { class: 'card-head' }, [el('h2', { text: `활동 개요 / ${name} / ${g ? g.label : ''}` }), cnt, seg, el('span', { class: 'spacer' }),
        el('button', { type: 'button', class: 'ai-btn', text: '이 개요로 생성하러 가기', title: '항목별 기록에서 [활동 개요로 여러 명 생성]을 엽니다', onclick: async () => { if (!(await saveAllPending())) { alertBox(SAVE_FAIL_MSG); return; } await openRecords(gidNow, itemNow); openBasisGen(null); } })]),
      tools, body,
      el('p', { class: 'hint', text: '학생관찰기록이 없는 학생을 [활동 개요로 생성]할 때 씁니다. 생성 창에서 공통 참여 활동을 목록에서 골라 넣고, 학생마다 다르게 바꿀 수도 있습니다. AI에는 고른 활동 줄만 보내고, 개요에 없는 사실은 지어내지 않도록 지시합니다(학번·이름은 보내지 않음).' }),
    );
    draw();
  }
  // 성취기준 수식 빈칸(stdformat.GAP_RE와 같게)
  const GAP_RE = /\S {2,}\S|^\s+(꼴|의|에)\s|\s(꼴|의|에)\s|(^|[\s,])축(,|\s|$)/;
  // before 글자를 순서대로 맞춰 보고, after에서 덧붙인 글자를 <mark>로 보인다
  function addedMarks(before, after) {
    const a = before.replace(/\s+/g, '');
    const box = el('span', { class: 'added-line' });
    let j = 0, buf = '', mark = false;
    const flush = () => { if (buf) box.appendChild(mark ? el('mark', { text: buf }) : document.createTextNode(buf)); buf = ''; };
    for (const ch of after) {
      const isAdd = !/\s/.test(ch) && !(j < a.length && ch === a[j]);
      if (!/\s/.test(ch) && !isAdd) j += 1;
      if (/\s/.test(ch)) { buf += ch; continue; }
      if (isAdd !== mark) { flush(); mark = isAdd; }
      buf += ch;
    }
    flush();
    return box;
  }
  function stdBadge(meta) {
    if (!meta || !meta.basis) return null;
    if (meta.basis === 'standards_only') return el('span', { class: 'badge stdonly', text: `관찰기록 없이 성취기준으로 생성${meta.level ? ` / 수준 ${meta.level}` : ''}` });
    if (meta.basis === 'outline_only') return el('span', { class: 'badge stdonly', title: (meta.outline_lines || []).join('\n'), text: `관찰기록 없이 활동 개요로 생성 / 활동 ${(meta.outline_lines || []).length}개` });
    return el('span', { class: 'badge std', text: `성취기준 반영${meta.level ? ` / 수준 ${meta.level}` : ''}` });
  }
  function levelSelect(scale, current) {
    const letters = scale === 3 ? 'ABC' : 'ABCDE';
    return el('select', {}, [el('option', { value: '', text: '(수준 없음)' }), ...letters.split('').map((x) => el('option', { value: x, text: x, selected: x === current }))]);
  }
  // ---------- 일괄 마감·해제 (항목별 기록 > 전체 작업) ----------
  // 최종안이 있는 학생만 마감할 수 있다. 확인 사항(채택 후 기록 변경·분량 초과)이 있으면 실행 전에 한 번 알린다. 끝나면 [되돌리기].
  async function openCloseBulk() {
    const s = R.slot;
    if (!s) return;
    const info = await call('close_info', s.group_id, s.item);
    if (!info) return;
    const yearNow = ys.year;
    const sel = new Set();
    const canClose = (x) => x.active && x.status === 'final';
    const canOpen = (x) => x.status === 'closed';
    openSheet((box) => {
      box.style.width = 'min(1000px, 96vw)';
      const body = el('div', { class: 'sheet-body' });
      const tbl = el('table', { class: 'tbl' });
      const head = el('div', { class: 'basis-acts' });
      const closeBtn = el('button', { type: 'button', class: 'primary btn-close' });
      const openBtn = el('button', { type: 'button', class: 'btn-close' });
      const draw = () => {
        tbl.innerHTML = '';
        tbl.appendChild(el('tr', {}, ['', '학번', '이름', '상태', '최종안', '확인 사항'].map((h) => el('th', { text: h }))));
        info.students.forEach((x) => {
          const off = !canClose(x) && !canOpen(x);
          const st = STATUS[x.status] || STATUS.none;
          const why = !x.active ? '비활성' : x.status === 'none' || x.status === 'progress' ? '최종안 없음' : '';
          tbl.appendChild(el('tr', { class: off ? 'is-off' : '' }, [
            el('td', {}, [el('input', { type: 'checkbox', disabled: off, checked: sel.has(x.student_no), onchange: (e) => { if (e.target.checked) sel.add(x.student_no); else sel.delete(x.student_no); draw(); } })]),
            el('td', { text: x.student_no }), el('td', { text: x.name }),
            el('td', {}, [stBadge(x.status), why ? el('div', { class: 'muted small-note', text: why }) : null]),
            el('td', { class: 'byte-cell', text: x.final_bytes ? `${x.final_bytes}/${x.target} Byte` : '-' }),
            el('td', {}, x.notes.map((n) => el('span', { class: 'tag warn-tag', text: n }))),
          ]));
        });
        const picked = info.students.filter((x) => sel.has(x.student_no));
        const nClose = picked.filter(canClose).length, nOpen = picked.filter(canOpen).length;
        const allFinal = info.students.filter(canClose).length;
        const allClosed = info.students.filter(canOpen).length;
        head.innerHTML = '';
        head.append(el('button', { type: 'button', disabled: !allFinal, text: `최종안 있는 학생 모두 고르기 (${allFinal}명)`, onclick: () => { info.students.filter(canClose).forEach((x) => sel.add(x.student_no)); draw(); } }),
          el('button', { type: 'button', disabled: !allClosed, text: `마감된 학생 모두 고르기 (${allClosed}명)`, onclick: () => { info.students.filter(canOpen).forEach((x) => sel.add(x.student_no)); draw(); } }),
          el('button', { type: 'button', disabled: !sel.size, text: '모두 해제', onclick: () => { sel.clear(); draw(); } }));
        closeBtn.textContent = `■ 선택 ${nClose}명 마감`;
        closeBtn.disabled = !nClose;
        openBtn.textContent = `선택 ${nOpen}명 마감 해제`;
        openBtn.disabled = !nOpen;
      };
      const run = async (closed) => {
        const picked = info.students.filter((x) => sel.has(x.student_no) && (closed ? canClose(x) : canOpen(x)));
        if (!picked.length) return;
        if (closed) {
          const warn = picked.filter((x) => x.notes.length);
          if (warn.length && !(await confirmBox(`확인 사항이 있는 학생이 ${warn.length}명 있습니다.\n${warn.slice(0, 8).map((x) => `${x.name}(${x.notes.join('·')})`).join(', ')}${warn.length > 8 ? ' 외' : ''}\n\n그래도 ${picked.length}명을 마감할까요?`, '마감'))) return;
        } else if (!(await confirmBox(`${picked.length}명의 마감을 해제합니다. 최종안은 그대로 두며, 다시 고친 뒤 마감하면 됩니다.`, '마감 해제'))) return;
        const r = await mutate('close_many', s.group_id, s.item, picked.map((x) => x.student_no), closed, yearNow);
        if (!r) return;
        closeSheet();
        await loadSlotStudents();
        if (R.sno) loadStudent(true);
        const msg = `${r.done.length}명 ${closed ? '마감' : '마감 해제'}했습니다.${r.skipped.length ? ` 건너뜀 ${r.skipped.length}명(${[...new Set(r.skipped.map((k) => k[1]))].join('·')})` : ''}`;
        if (!r.done.length) { toast(msg); return; }
        actionToast(msg, '되돌리기', async () => {
          const u = await mutate('close_many', s.group_id, s.item, r.done, !closed, yearNow);
          if (u) { toast('되돌렸습니다.'); await loadSlotStudents(); if (R.sno) loadStudent(true); }
        }, 20000);
      };
      closeBtn.addEventListener('click', () => run(true));
      openBtn.addEventListener('click', () => run(false));
      box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: '마감 일괄' }), el('span', { class: 'muted', text: `${s.label} / 명렬 전체` })]), body,
        el('div', { class: 'sheet-foot' }, [el('span', { class: 'hint', style: 'margin:0', text: '마감은 최종안이 있는 학생만 됩니다. 마감하면 그 학생의 기록·최종안을 고칠 수 없습니다(해제하면 다시 고칠 수 있음).' }), el('span', { class: 'spacer' }),
          el('button', { type: 'button', text: '닫기', onclick: closeSheet }), openBtn, closeBtn]));
      body.append(el('div', { class: 'map-row' }, [head]), tbl);
      draw();
    });
  }

  // ---------- 기준 자료로 생성 (세특: 성취기준·성취수준 / 자율·진로·동아리: 활동 개요) ----------
  // 기록은 쓰지 않고 기준 자료만으로 후보를 만든다. 미입력자를 모으거나 체크한 학생만. 한 학생만 할 때도 이 창을 쓴다.
  // 서버가 같은 담당에서 먼저 만든 다른 학생 문장을 함께 보내 50% 이상 다르게 쓰게 하고, 끝나면 학생끼리 겹침을 계산해 50% 이상이면 '비슷함'으로 보인다.
  const BASIS_ITEMS = ['subject', 'autonomy', 'career', 'club'];
  const SIM_WARN = 0.5;
  const outlineLines = (t) => String(t || '').split('\n').map((x) => x.trim()).filter(Boolean);
  const basisWord = (item) => (item === 'subject' ? '성취기준' : '활동 개요');
  const basisRo = (item) => `${basisWord(item)}${item === 'subject' ? '으로' : '로'}`;
  async function openBasisGen(preselect) {
    const s = R.slot;
    if (!s || !BASIS_ITEMS.includes(s.item)) return;
    const isSub = s.item === 'subject';
    const what = basisWord(s.item);
    const [info0, basis] = await Promise.all([call('batch_info', s.group_id, s.item), isSub ? call('standards_get', s.group_id) : call('outline_get', s.group_id, s.item)]);
    if (!info0 || !basis) return;
    if (!(basis.text || '').trim()) {
      const go = await modal(`${escHtml(s.label)}의 ${what}이(가) 아직 없습니다. 메뉴의 <b>[성취기준 / 활동 개요]</b>에서 먼저 넣어 주세요.`, true, true, `${what} 넣으러 가기`);
      if (go) { SD.gid = s.group_id; SD.item = s.item; showPanel('standards'); }
      return;
    }
    let info = info0;
    const lines = isSub ? [] : outlineLines(basis.text);
    const sims0 = await call('basis_similarity', s.group_id, s.item, null);
    let sims = (sims0 && sims0.similar) || {};
    const nameOf = Object.fromEntries(info.students.map((x) => [x.student_no, x.name]));
    const blocked = (x) => (!x.active ? '비활성' : x.closed ? '마감' : x.all_locked ? '후보 3개 모두 잠김' : x.pair_total && x.target <= 0 ? '1학기 최종안이 합산을 다 씀' : '');
    const isEmpty = (x) => (x.status || 'none') === 'none'; // 공통 상태 '기록 없음'(기록·후보·최종안 없음)
    const sel = new Set(preselect && info.students.some((x) => x.student_no === preselect && !blocked(x)) ? [preselect] : []);
    const common = new Set(); // 공통 참여 활동(콤보박스에서 골라 넣음, 처음에는 비어 있음)
    const own = {}; // 학번 → 이 학생만 다르게 고른 활동(없으면 공통을 따름)
    const pickOf = (sno) => own[sno] || common;
    const opened = new Set(); // 활동을 펼친 학생
    const levels = {}; // 학번 → 이번에 고른 성취수준(세특)
    const res = {}; // 학번 → { ok } / { ok:false, error } / { skipped:true }
    const showText = new Set(); // 후보 문장을 펼친 학생
    let running = false;
    openSheet((box) => {
      box.style.width = 'min(1120px, 96vw)';
      const body = el('div', { class: 'sheet-body' });
      const foot = el('div', { class: 'sheet-foot' });
      const model = el('select', {});
      fillModelSelect(model);
      model.value = $('recModel').value;
      const stdTa = isSub ? el('textarea', { class: 'fill', rows: 6, value: basis.text }) : null;
      const tbl = el('table', { class: 'tbl basis-tbl' });
      const count = el('b', {});
      const runBtn = el('button', { type: 'button', class: 'primary ai-btn' });
      const head = el('div', { class: 'basis-acts' });
      const commonBox = el('div', { class: 'basis-common' });
      const stCellOf = (x) => stBadge(x.status);
      // 활동 고르기: 콤보박스에서 하나씩 골라 넣으면 아래에 칩으로 차곡차곡 쌓이고, 칩의 ×로 뺀다(넣은 활동은 콤보박스에서 빠짐)
      const actPicker = (set, wide) => {
        const picked = [...set].sort((a, b) => a - b);
        const rest = lines.map((_, i) => i).filter((i) => !set.has(i));
        const combo = el('select', { class: 'act-combo', disabled: running || !rest.length, 'aria-label': '넣을 활동 고르기' }, [
          el('option', { value: '', text: rest.length ? `＋ 활동 넣기 (남은 ${rest.length}개)` : '모든 활동을 넣었습니다' }),
          ...rest.map((i) => el('option', { value: String(i), text: `${i + 1}. ${lines[i]}` }))]);
        combo.addEventListener('change', () => { if (combo.value === '') return; set.add(+combo.value); draw(); });
        const addAll = rest.length > 1 ? el('button', { type: 'button', class: 'small', disabled: running, text: '남은 활동 모두 넣기', onclick: () => { rest.forEach((i) => set.add(i)); draw(); } }) : null;
        const clearAll = picked.length > 1 ? el('button', { type: 'button', class: 'small link', disabled: running, text: '모두 빼기', onclick: () => { set.clear(); draw(); } }) : null;
        const chips = picked.length
          ? picked.map((i) => el('span', { class: 'act-chip', title: lines[i] }, [el('span', { class: 'act-chip-t', text: `${i + 1}. ${lines[i]}` }),
            el('button', { type: 'button', class: 'act-x', disabled: running, title: '이 활동 빼기', 'aria-label': `${i + 1}번 활동 빼기`, text: '×', onclick: () => { set.delete(i); draw(); } })]))
          : [el('span', { class: 'muted', text: '아직 넣은 활동이 없습니다. 위 목록에서 골라 넣으세요.' })];
        return el('div', { class: 'act-picker' + (wide ? ' wide' : '') }, [el('div', { class: 'act-add' }, [combo, addAll, clearAll]), el('div', { class: 'act-chips' }, chips)]);
      };
      const draw = () => {
        const can = info.students.filter((x) => !blocked(x));
        [...sel].forEach((n) => { if (!can.some((x) => x.student_no === n)) sel.delete(n); });
        // ① 공통 참여 활동(활동 개요): 전체 이름으로 고르고, 학생별로 다른 점만 펼쳐 고친다
        commonBox.innerHTML = '';
        if (!isSub) {
          commonBox.append(el('div', { class: 'col-label', stepText: '① 공통 참여 활동 — 고른 학생 모두에게 적용됩니다. 목록에서 골라 넣고, 참여하지 않은 활동은 ×로 빼세요.' }),
            actPicker(common, true));
        }
        tbl.innerHTML = '';
        tbl.appendChild(el('tr', {}, ['', '학번', '이름', '상태', isSub ? '성취수준' : '참여한 활동', '이번 생성'].map((h) => el('th', { text: h }))));
        info.students.forEach((x) => {
          const why = blocked(x);
          const cb = el('input', { type: 'checkbox', disabled: !!why || running, checked: sel.has(x.student_no), onchange: (e) => { if (e.target.checked) sel.add(x.student_no); else sel.delete(x.student_no); draw(); } });
          let basisCell;
          if (isSub) {
            const lv = levelSelect(info.group.level_scale || 5, levels[x.student_no] ?? x.level);
            lv.disabled = !!why || running;
            lv.addEventListener('change', () => { levels[x.student_no] = lv.value; if (lv.value) sel.add(x.student_no); draw(); });
            basisCell = lv;
          } else if (why) {
            basisCell = el('span', { class: 'muted', text: '-' });
          } else {
            const pk = pickOf(x.student_no);
            const same = !own[x.student_no];
            const summary = same ? `공통 활동 ${common.size}개` : `이 학생만: ${[...pk].sort((a, b) => a - b).map((i) => i + 1).join(', ') || '없음'}`;
            const toggle = el('button', { type: 'button', class: 'link small', disabled: running, text: opened.has(x.student_no) ? '접기' : '이 학생만 바꾸기',
              onclick: () => { if (opened.has(x.student_no)) opened.delete(x.student_no); else { opened.add(x.student_no); if (!own[x.student_no]) own[x.student_no] = new Set(common); } draw(); } });
            const reset = !same ? el('button', { type: 'button', class: 'link small', disabled: running, text: '공통으로 되돌리기', onclick: () => { delete own[x.student_no]; opened.delete(x.student_no); draw(); } }) : null;
            basisCell = el('div', {}, [el('div', { class: 'basis-sum' }, [el('span', { class: same ? 'muted' : 'warn-text', style: 'cursor:default', text: summary }), toggle, reset]),
              opened.has(x.student_no) ? actPicker(own[x.student_no], false) : null]);
          }
          const r = res[x.student_no];
          const sm = sims[x.student_no];
          const out = [];
          if (r && r.ok) out.push(el('span', { class: 'gen-ok', text: '후보 생성됨' }));
          if (r && r.skipped) out.push(el('span', { class: 'muted', text: '중지로 안 함' }));
          if (r && r.ok === false && !r.skipped) out.push(el('span', { class: 'danger-text', text: r.error || '실패' }));
          if (sm && sm.text) out.push(el('button', { type: 'button', class: 'small', text: showText.has(x.student_no) ? '후보 접기' : '후보 보기', onclick: () => { if (showText.has(x.student_no)) showText.delete(x.student_no); else showText.add(x.student_no); draw(); } }));
          if (sm && sm.sim >= SIM_WARN) out.push(el('span', { class: 'tag warn-tag', title: `다른 학생(${nameOf[sm.with] || sm.with}) 후보와 표현이 ${Math.round(sm.sim * 100)}% 겹칩니다(글자 3개 묶음 기준 참고값). 뜻·내용이 같은지는 직접 비교하세요.`, text: `표현 겹침 높음 / ${nameOf[sm.with] || sm.with}` }));
          if (sm && sm.sim >= SIM_WARN && !why) out.push(el('button', { type: 'button', class: 'small ai-btn', disabled: running, title: '이 학생 후보를 새로 만듭니다(크레딧이 들고, 후보가 3개면 가장 오래된 후보가 지워짐)', text: '다시 생성', onclick: () => run([x]) }));
          tbl.appendChild(el('tr', { class: (sel.has(x.student_no) ? 'is-sel' : '') + (why ? ' is-off' : '') }, [el('td', {}, [cb]), el('td', { text: x.student_no }), el('td', { text: x.name }),
            el('td', {}, [stCellOf(x), why ? el('div', { class: 'muted small-note', text: why }) : x.records ? el('div', { class: 'muted small-note', text: `기록 ${x.records}건(쓰지 않음)` }) : null]),
            el('td', {}, [basisCell]), el('td', {}, [el('div', { class: 'basis-out' }, out)])]));
          if (sm && sm.text && showText.has(x.student_no)) {
            tbl.appendChild(el('tr', { class: 'basis-text-row' }, [el('td', { colspan: 6 }, [el('div', { class: 'two-col' }, [
              el('div', {}, [el('div', { class: 'col-label', text: `${x.name} 후보 (최근, 기준 자료로 생성)` }), el('div', { class: 'cmp-text', text: sm.text })]),
              sm.with_text ? el('div', {}, [el('div', { class: 'col-label', text: `가장 겹치는 학생: ${nameOf[sm.with] || sm.with}` }), el('div', { class: 'cmp-text', text: sm.with_text })]) : el('div', {})])])]));
          }
        });
        const empties = can.filter(isEmpty).length;
        const retry = can.filter((x) => res[x.student_no] && res[x.student_no].ok !== true);
        head.innerHTML = '';
        addTo(head, el('span', { class: 'col-label', style: 'margin:0', stepText: `${isSub ? '①' : '②'} 대상 학생` }),
          el('button', { type: 'button', disabled: running || !empties, text: `기록 없는 학생 모두 고르기 (${empties}명)`, onclick: () => { can.filter(isEmpty).forEach((x) => sel.add(x.student_no)); draw(); } }),
          retry.length ? el('button', { type: 'button', disabled: running, text: `실패·중지된 ${retry.length}명 고르기`, onclick: () => { sel.clear(); retry.forEach((x) => sel.add(x.student_no)); draw(); } }) : null,
          el('button', { type: 'button', disabled: running || !sel.size, text: '모두 해제', onclick: () => { sel.clear(); draw(); } }));
        count.textContent = `선택 ${sel.size}명`;
        runBtn.textContent = `${basisRo(s.item)} 생성: ${sel.size}명`;
        runBtn.disabled = running || !sel.size;
      };
      const run = async (students) => {
        if (!students.length || running) return;
        const lvOf = (x) => (levels[x.student_no] ?? x.level) || '';
        if (isSub) {
          if (!stdTa.value.trim()) { toast('성취기준이 비어 있습니다.'); return; }
          const miss = students.filter((x) => !lvOf(x));
          if (miss.length) { toast(`성취수준을 고르지 않은 학생이 있습니다: ${miss.slice(0, 5).map((x) => x.name).join(', ')}${miss.length > 5 ? ' 외' : ''}`); return; }
        } else {
          const miss = students.filter((x) => !pickOf(x.student_no).size);
          if (miss.length) { toast(`참여한 활동이 하나도 없는 학생이 있습니다: ${miss.slice(0, 5).map((x) => x.name).join(', ')}${miss.length > 5 ? ' 외' : ''}`); return; }
        }
        const lvChanged = isSub ? students.filter((x) => lvOf(x) !== (x.level || '')) : [];
        running = true;
        draw();
        let started = false;
        let out = null;
        try {
          out = await aiRun({
            title: `${basisRo(s.item)} 생성`, kind: 'synth',
            rows: [['담당', s.label], ['학생', `${students.length}명 (학생마다 AI를 한 번씩 부름)`], ['기준', isSub ? `성취기준 ${bytesOf(stdTa.value)} Byte / 학생별 성취수준` : `활동 개요 ${lines.length}개 중 공통 ${common.size}개${Object.keys(own).length ? ` / 따로 고른 학생 ${students.filter((x) => own[x.student_no]).length}명` : ''}`], ['모델', model]],
            warn: `학생관찰기록은 쓰지 않고 ${what}만으로 만듭니다. ${DROP_WARN} 같은 담당에서 먼저 만든 다른 학생 후보(최대 3개, 학번·이름 없음)도 함께 보내 표현이 겹치지 않게 합니다.${lvChanged.length ? ` 고른 성취수준(${lvChanged.length}명)은 실행할 때 명렬에도 저장됩니다.` : ''}`,
            before: async () => {
              await jobStart(); // 여러 명 생성 동안 학년도 전환·복원·업데이트와 겹치지 않게
              started = true;
              for (const x of lvChanged) { if (!(await mutate('set_level', s.group_id, x.student_no, lvOf(x)))) return false; x.level = lvOf(x); }
              return true;
            },
            jobs: students.map((x) => ({
              label: `${x.student_no} ${x.name}`,
              run: () => api.ai_standards_only(s.group_id, s.item, x.student_no, isSub ? { text: stdTa.value, level: lvOf(x) } : { lines: [...pickOf(x.student_no)].sort((a, b) => a - b).map((i) => lines[i]) }, model.value),
              onDone: () => { res[x.student_no] = { ok: true }; },
              onFail: (r) => { res[x.student_no] = { ok: false, error: (r && r.error) || '실패' }; },
            })),
            concurrency: 1, // 앞 학생 후보를 보고 겹치지 않게 쓰므로 한 명씩
            after: (o) => { o.notRun.forEach((i) => { res[students[i].student_no] = { ok: false, skipped: true }; }); },
            summary: (o) => `${o.cancelled ? '바로 중지했습니다(처리 중이던 학생은 저장하지 않음). ' : ''}완료 ${o.done}명 / 실패 ${o.fail}명${o.skipped ? ` / 중지로 건너뜀 ${o.skipped}명` : ''}\n후보는 이 창의 [후보 보기]나 학생 화면의 '종합·다듬기 후보'에서 확인한 뒤 최종안으로 채택하세요.`,
          });
        } finally {
          if (started) await jobEnd();
          running = false;
        }
        if (out && (out.done || out.fail)) {
          const [sm, inf] = await Promise.all([call('basis_similarity', s.group_id, s.item, null), call('batch_info', s.group_id, s.item)]);
          if (sm) sims = sm.similar;
          if (inf) info = inf; // 상태(기록 없음 → 입력 중) 새로 읽기
          students.forEach((x) => { if (res[x.student_no] && res[x.student_no].ok) sel.delete(x.student_no); }); // 실패·중지 학생은 고른 채로 둠
          refreshBalance();
          if (R.sno && students.some((x) => x.student_no === R.sno)) { revealResults(); loadStudent(true); }
          const many = students.filter((x) => res[x.student_no] && res[x.student_no].ok && sims[x.student_no] && sims[x.student_no].sim >= SIM_WARN).length;
          if (many) toast(`${many}명의 후보가 다른 학생과 표현이 많이 겹칩니다. [후보 보기]로 비교해 보고 필요하면 [다시 생성]하세요.`, 6000);
        }
        if (box.isConnected) draw();
      };
      runBtn.addEventListener('click', () => run(info.students.filter((x) => sel.has(x.student_no) && !blocked(x))));
      box.append(
        el('div', { class: 'sheet-head' }, [el('h2', { text: `${basisRo(s.item)} 생성` }), el('span', { class: 'muted', text: `${s.label} / 학생관찰기록은 쓰지 않음 / 명렬 전체` }), el('span', { class: 'spacer' }),
          el('button', { type: 'button', class: 'small', title: `[성취기준 / 활동 개요] 메뉴에서 이 담당의 ${what}을(를) 엽니다. 고친 뒤 마우스 뒤로 버튼으로 돌아오세요.`, text: `📚 ${what} 보기·고치기 ↗`,
            onclick: () => { if (running) return; closeSheet(); SD.gid = s.group_id; SD.item = s.item; showPanel('standards'); } })]),
        body, foot);
      addTo(body,
        el('p', { class: 'hint', text: isSub
          ? '고른 학생마다 성취기준과 학생의 성취수준만으로 세특 후보를 만듭니다. 기록이 있는 학생을 골라도 기록은 쓰지 않습니다. 결과에는 "관찰기록 없이 성취기준으로 생성" 표시가 남으니 실제 수업 모습과 맞는지 꼭 확인하세요.'
          : '고른 학생마다 참여한 활동만으로 후보를 만듭니다. 기록이 있는 학생을 골라도 기록은 쓰지 않습니다. 개요에 없는 사실은 지어내지 않도록 지시합니다. 학생마다 활동이 다르면 문장도 덜 겹칩니다.' }),
        isSub
          ? el('details', {}, [el('summary', { text: `이번에 쓸 성취기준 (${bytesOf(basis.text)} Byte, 필요한 부분만 남겨도 됩니다. 저장되지는 않음)` }), stdTa])
          : null,
        commonBox,
        el('div', { class: 'map-row' }, [head]),
        tbl);
      foot.append(count, el('label', { class: 'inline', style: 'margin:0 0 0 12px' }, ['모델', model]), el('span', { class: 'spacer' }), el('button', { type: 'button', text: '닫기', onclick: () => { if (!running) closeSheet(); } }), runBtn);
      draw();
    });
  }

  // =====================================================================
  // v0.6: 일괄 종합 · 문단 이동(되돌리기)
  // =====================================================================
  function actionToast(msg, label, fn, ms) {
    $('actionToastText').textContent = msg;
    const b = $('actionToastBtn');
    b.textContent = label;
    b.onclick = () => { $('actionToast').hidden = true; fn(); };
    $('actionToast').hidden = false;
    clearTimeout(actionToast._t);
    actionToast._t = setTimeout(() => { $('actionToast').hidden = true; }, ms || 9000);
  }
  // 담임 항목(자율·진로·행특)끼리 기록 1건을 같은 학생의 다른 담임 항목으로 바로 옮김(확인 후)
  const HR_SHORT = { autonomy: '자율', career: '진로', behavior: '행특' };
  function hrQuickMoves(r, locked) {
    if (!R.slot || R.slot.kind !== 'homeroom') return [];
    return Object.keys(HR_SHORT).filter((it) => it !== R.slot.item).map((it) => el('button', {
      type: 'button', class: 'small hr-move', disabled: locked, title: `이 기록 1건을 이 학생의 ${ITEM_FULL[it]}(으)로 옮깁니다`, text: `→ ${HR_SHORT[it]}`,
      onclick: () => quickMove(r, it) }));
  }
  async function quickMove(r, item) {
    const gid = R.slot.group_id, name = ITEM_FULL[item];
    const t = await call('move_targets', gid, R.slot.item, R.sno);
    if (!t) return;
    const dest = t.targets.find((x) => x.group_id === gid && x.item === item);
    if (!dest) { alertBox(`이 학생은 ${name} 항목이 없습니다.`); return; }
    if (dest.closed) { alertBox(`${R.view.student.name} 학생의 ${name}은(는) 마감되어 옮길 수 없습니다. 마감을 풀고 다시 하세요.`); return; }
    const what = `${r.kind === 'existing' ? '기존 완성문' : r.seq + '회'}${r.title ? ' ' + r.title : ''}`;
    if (!(await confirmBox(`${R.view.student.name} 학생의 기록 [${what}]을(를) ${ITEM_FULL[R.slot.item]}에서 ${name}(으)로 옮깁니다.\n날짜·활동명·태그·정제 후보도 함께 옮겨집니다.`, `${HR_SHORT[item]}(으)로 옮기기`))) return;
    if (!(await mutate('move_records', [{ record_id: r.id, paras: null }], gid, item))) return;
    R.selected.delete(r.id);
    loadStudent(true);
    actionToast(`${name}(으)로 옮겼습니다. 두 항목의 최종안은 다시 확인하세요.`, '되돌리기', async () => { if (await mutate('undo_move')) { toast('되돌렸습니다.'); loadStudent(true); } });
  }
  async function openMove(recs) {
    if (!recs.length) return;
    const t = await call('move_targets', R.slot.group_id, R.slot.item, R.sno);
    if (!t) return;
    if (!t.targets.length) { alertBox('이 학생이 속한 다른 항목이 없습니다.'); return; }
    const single = recs.length === 1;
    const paras = single ? splitParas(recs[0].content) : null;
    const picks = paras ? paras.map(() => true) : null;
    openSheet((box) => {
      box.style.height = 'auto';
      box.style.width = 'min(760px, 94vw)';
      const dest = el('select', {}, t.targets.map((x) => el('option', { value: `${x.group_id}:${x.item}`, disabled: x.closed, text: x.label + (x.closed ? ' (마감됨)' : '') })));
      const first = t.targets.find((x) => !x.closed);
      if (first) dest.value = `${first.group_id}:${first.item}`;
      const summary = el('p', { class: 'hint' });
      const upd = () => {
        const n = picks ? picks.filter(Boolean).length : recs.length;
        summary.textContent = single
          ? `출발(${R.slot.label})에서 문단 ${n}개를 빼고, 도착 항목에 새 기록으로 추가합니다.${n === paras.length ? ' 문단을 모두 옮기면 원래 기록은 지워집니다.' : ''} 날짜·활동명·태그는 함께 옮깁니다.`
          : `기록 ${recs.length}건 전체를 도착 항목으로 옮깁니다. 원래 항목에서는 지워집니다.`;
        go.disabled = !first || (picks && !picks.some(Boolean));
      };
      const go = el('button', { type: 'button', class: 'primary', text: '이동' });
      go.addEventListener('click', async () => {
        const [gid, item] = dest.value.split(':');
        const moves = recs.map((r) => ({ record_id: r.id, paras: single ? paras.map((_, i) => i).filter((i) => picks[i]) : null }));
        if (single && moves[0].paras.length === paras.length) moves[0].paras = null;
        const r = await mutate('move_records', moves, +gid, item);
        if (!r) return;
        closeSheet();
        R.selected.clear();
        loadStudent(true);
        const label = dest.options[dest.selectedIndex].text;
        actionToast(`${label}(으)로 옮겼습니다. 두 항목의 최종안은 다시 확인하세요.`, '되돌리기', async () => { if (await mutate('undo_move')) { toast('되돌렸습니다.'); loadStudent(true); } });
      });
      const list = el('div', {});
      if (single) {
        paras.forEach((p, i) => list.appendChild(el('label', { class: 'para-pick' }, [el('input', { type: 'checkbox', checked: picks[i], onchange: (e) => { picks[i] = e.target.checked; upd(); } }), el('div', { text: p })])));
      } else {
        recs.forEach((r) => list.appendChild(el('div', { class: 'para-pick' }, [el('div', { text: `${r.kind === 'existing' ? '기존 완성문' : r.seq + '회'} ${r.title || ''} — ${r.content.slice(0, 80)}${r.content.length > 80 ? '…' : ''}` })])));
      }
      box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: `다른 항목으로 이동 / ${R.view.student.name}` })]),
        el('label', { text: single ? '옮길 문단 (빈 줄 또는 줄바꿈 기준)' : '옮길 기록' }), list,
        el('label', {}, ['도착 항목 (이 학생이 속한 곳만)', dest]),
        summary,
        el('div', { class: 'sheet-foot' }, [el('span', { class: 'spacer' }), el('button', { type: 'button', text: '취소', onclick: closeSheet }), go]));
      upd();
    });
  }
  function splitParas(text) {
    const t = (text || '').trim();
    let parts = t.split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean);
    if (parts.length <= 1) parts = t.split('\n').map((x) => x.trim()).filter(Boolean);
    return parts.length ? parts : [t];
  }

  async function jobStart() { await api.job_begin(); $('yearSelect').disabled = true; }
  async function jobEnd() { await api.job_end(); $('yearSelect').disabled = false; }
  // ---------- 파이썬 → 화면 이벤트 ----------
  window.onAppEvent = function (ev) {
    switch (ev.type) {
      case 'notice': // 파이썬이 알릴 한 줄(예: 백업 중이라 닫기를 기다림)
        toast(ev.text, 6000);
        break;
      case 'update_available':
        showUpdate(ev);
        break;
      case 'update_progress':
        if (ev.stage === 'backup') $('updateText').textContent = '자료를 백업하는 중…';
        else if (ev.stage === 'download') $('updateText').textContent = `내려받는 중… ${Math.round((ev.done / ev.total) * 100)}%`;
        updateSheetProgress(ev);
        break;
      case 'update_ready':
        updateReady(ev.version);
        break;
      case 'ocr_progress':
      case 'ocr_done':
      case 'ocr_stopped':
      case 'ocr_error':
        ocrEvent(ev);
        break;
      case 'update_error':
        $('updateText').textContent = `업데이트 실패: ${ev.message} (자세한 기록: 자료 폴더의 업데이트_기록.txt) `;
        addTo($('updateText'), el('button', { type: 'button', class: 'link', text: '릴리스 페이지 열기', onclick: () => api.open_url('https://github.com/kkchori511/sgb-juicer/releases/latest') }));
        $('updateNowBtn').disabled = false;
        updateSheetDone(null, ev.message);
        break;
    }
  };

  // ---------- 묶기 ----------
  function bind() {
    document.querySelectorAll('.nav[data-panel]:not([data-item])').forEach((b) => b.addEventListener('click', () => showPanel(b.dataset.panel)));
    $('navNotes').addEventListener('click', showReleaseNotes);
    document.querySelectorAll('.nav[data-item]').forEach((b) => b.addEventListener('click', () => openRecItem(b.dataset.item)));
    $('navRecFold').addEventListener('click', () => {
      if ($('app').classList.contains('collapsed')) { showPanel('records'); return; }
      const open = $('navRecFold').getAttribute('aria-expanded') !== 'true';
      $('navRecFold').setAttribute('aria-expanded', open);
      $('navRecSub').hidden = !open;
    });
    $('menuToggle').addEventListener('click', () => {
      const v = !$('app').classList.contains('collapsed');
      setCollapsed(v);
      saveCfg({ menu_collapsed: v });
    });
    $('verBtn').addEventListener('click', showAbout);
    $('savedAt').addEventListener('click', manualSave);
    setInterval(refreshSaveState, 300);
    $('yearSelect').addEventListener('change', async (e) => {
      const want = +e.target.value;
      if (!(await leaveOk())) { e.target.value = ys.year; return; }
      $('actionToast').hidden = true;
      if (await call('switch_year', want)) { finalDraft = null; await reloadYear(); toast(`${want}학년도로 바꿨습니다.`); } else e.target.value = ys.year;
    });
    document.querySelectorAll('#semesterSeg .seg').forEach((b) => b.addEventListener('click', () => {
      semester = +b.dataset.sem;
      semesterPicked = true;
      document.querySelectorAll('#semesterSeg .seg').forEach((x) => x.classList.toggle('active', x === b));
      renderDashboard();
    }));
    $('addGroupBtn').addEventListener('click', () => openGroupForm());
    document.querySelectorAll('#settingsTabs .tab-btn').forEach((b) => b.addEventListener('click', () => showSettingsTab(b.dataset.stab)));
    document.querySelectorAll('#noticeTabs .tab-btn').forEach((b) => b.addEventListener('click', () => { // 유의 사항: 보안 / 개인정보 · 유의 사항 탭
      document.querySelectorAll('#noticeTabs .tab-btn').forEach((x) => x.classList.toggle('active', x === b));
      document.querySelectorAll('.ntab').forEach((x) => { x.hidden = x.dataset.ntabContent !== b.dataset.ntab; });
    }));
    $('schedAddBtn').addEventListener('click', () => addSchedule($('schedDate'), $('schedTitle'), renderSchedTable));
    $('newYearBtn').addEventListener('click', () => {
      const y = +$('newYear').value;
      if ((ys.years || []).includes(y)) { alertBox(`${y}학년도는 이미 있습니다.`); return; }
      openWizard('newyear', 2, y);
    });
    $('openDataBtn').addEventListener('click', () => call('open_data_dir'));
    $('backupNowBtn').addEventListener('click', async () => { const r = await mutate('backup_now'); if (r) { toast('백업했습니다.'); loadBackups(); } });
    // 엑셀 백업(버튼을 누를 때만): 전체 / 최종안·마감 결과만, 엑셀로 복구('확인' 입력)
    const xlsxSave = async (onlyFinal, btn) => {
      btn.disabled = true;
      try {
        const r = await rawCall('xlsx_backup_save', onlyFinal);
        if (r && r.ok) toast(`${r.year}학년도 ${onlyFinal ? '최종안·마감 결과' : '전체 자료'}를 엑셀로 저장했습니다: ${r.path}`, 6000);
        else if (r && !r.cancelled) alertBox(r.error || '저장하지 못했습니다.');
      } finally { btn.disabled = false; }
    };
    $('xlsxBackupBtn').addEventListener('click', (e) => xlsxSave(false, e.currentTarget));
    $('xlsxFinalBtn').addEventListener('click', (e) => xlsxSave(true, e.currentTarget));
    dropZone($('xlsxRestoreBtn'), 'xlsx');
    $('xlsxRestoreBtn').addEventListener('click', async () => {
      if (!(await leaveOk())) return;
      const info = await rawCall('xlsx_restore_check', dropArg());
      if (!info || info.cancelled) return;
      if (!info.ok) { alertBox(info.error || '엑셀 파일을 확인하지 못했습니다.'); return; }
      const cnt = Object.entries(info.counts).map(([k, v]) => `${k} ${v}`).join(' / ');
      const msg = `엑셀 파일로 ${info.year}학년도 자료를 되살립니다.\n\n파일: ${info.name}\n만든 때: ${info.created_at} (v${info.app_version})\n담긴 자료: ${cnt}\n\n`
        + (info.exists ? `지금 ${info.year}학년도 자료는 이 파일 내용으로 바뀝니다(다른 학년도는 그대로). 바꾸기 전에 지금 자료를 '복원전' 백업으로 먼저 남깁니다. 스캔 PDF 원본은 지금 것을 그대로 둡니다.`
          : `${info.year}학년도 자료가 지금은 없어 새로 만듭니다.`);
      const typed = await typedConfirm(msg, '엑셀로 복구') ? TYPED_WORD : '';
      if (!typed) return;
      const r = await mutate('xlsx_restore_run', typed);
      if (!r) return;
      await reloadYear();
      loadBackups();
      alertBox(`${r.year}학년도 자료를 엑셀 파일로 되살렸습니다.\n바꾸기 전 자료는 백업 목록의 '${backupMeta(r.safety).when} / 다른 백업으로 복원하기 직전'에 있어, 그 백업으로 복원하면 되돌릴 수 있습니다.`);
    });
    $('delYearBtn').addEventListener('click', async () => {
      const typed = $('delYearText').value;
      if (typed.trim() !== `${ys.year}학년도`) { alertBox(`확인 칸에 '${ys.year}학년도'를 정확히 입력해 주세요.`); return; }
      if (!(await leaveOk())) return;
      if (!(await typedConfirm(`${ys.year}학년도의 명렬과 기록을 모두 지웁니다. 지우기 전에 백업을 하나 만듭니다(되돌리려면 그 백업으로 복원).`, '삭제'))) return;
      if (await mutate('delete_year', ys.year, typed)) {
        $('delYearText').value = '';
        cfg = (await api.load_config()).config;
        await reloadYear();
        if (!ys.year) openWizard('first', 2);
        else showPanel('dashboard');
      }
    });
    $('checkUpdateBtn').addEventListener('click', async () => {
      const out = $('updateCheckResult');
      out.textContent = '확인 중…';
      const r = await api.update_check();
      if (!r || !r.ok) { out.textContent = (r && r.error) || '확인하지 못했습니다.'; return; }
      if (r.available) { out.textContent = `새 버전 v${r.version}이(가) 있습니다.`; showUpdate(r); } else out.textContent = '최신 버전입니다.';
    });
    $('updateLaterBtn').addEventListener('click', () => { $('updateBar').hidden = true; });
    $('updateNotesBtn').addEventListener('click', () => {
      if (!updateInfo) return;
      const list = updateInfo.notes_list && updateInfo.notes_list.length ? updateInfo.notes_list : [{ version: updateInfo.version, notes: updateInfo.notes || '변경 내용이 없습니다.' }];
      openSheet((box) => {
        box.style.width = 'min(760px, 95vw)';
        box.append(el('div', { class: 'sheet-head' }, [el('h2', { text: `v${updateInfo.version} 바뀐 점` }), el('span', { class: 'spacer' }), el('button', { type: 'button', text: '닫기', onclick: closeSheet })]),
          el('div', { class: 'sheet-body' }, [notesBlock(list)]));
      });
    });
    $('updateNowBtn').addEventListener('click', async () => {
      if (!updateInfo) return;
      if (!updateInfo.can_apply) { api.open_url('https://github.com/kkchori511/sgb-juicer/releases/latest'); return; }
      if (!(await leaveOk())) return;
      let typed = null;
      if (updateInfo.warning) {
        typed = await updateWarnSheet(updateInfo);
        if (!typed) return;
      } else if (!(await confirmBox(`v${updateInfo.version}로 업데이트합니다.\n자료를 먼저 백업한 뒤 새 버전을 내려받고 앱을 다시 시작합니다.`, '업데이트'))) return;
      $('updateNowBtn').disabled = true;
      openUpdateSheet(updateInfo);
      let r = await api.update_apply(typed);
      if (r && !r.ok && r.code === 'need_confirm') {
        // 안내 글을 못 받은 채로 눌렀으면: 다시 확인해 안내와 입력 칸을 띄운다
        const c = await api.update_check();
        if (c && c.ok && c.available) { updateInfo = c; typed = c.warning ? await updateWarnSheet(c) : null; }
        if (typed) openUpdateSheet(updateInfo); // 경고 입력 창이 진행 창을 가렸으니 다시 연다(Codex 검토 9)
        r = typed ? await api.update_apply(typed) : null;
      }
      if (r && !r.ok) { if (!updateSheetDone(null, r.error || '업데이트하지 못했습니다.')) alertBox(r.error || '업데이트하지 못했습니다.'); }
      if (!r || !r.ok) { $('updateNowBtn').disabled = false; if (!r) closeSheet(); }
    });
    $('recSlot').addEventListener('change', async (e) => {
      const want = e.target.value;
      if (!(await leaveOk())) { e.target.value = R.slot ? slotKey(R.slot) : ''; return; }
      R.slot = R.slots.find((s) => slotKey(s) === want); R.sno = null; R.selected.clear(); R.filter = ''; loadSlotStudents(); markNav();
      if (R.slot) localStorage.setItem(recSlotKey(), slotKey(R.slot));
    });
    $('recPrev').addEventListener('click', () => moveStudent(-1));
    $('recListToggle').addEventListener('click', () => { $('recBody').classList.toggle('list-hidden'); });
    $('recBulkRecord').addEventListener('click', () => openExistingBulk('record'));
    $('recBulkExisting').addEventListener('click', () => openExistingBulk('existing'));
    $('recBulkFinal').addEventListener('click', openFinalBulk);
    $('recTraitBulk').addEventListener('click', () => openTraitBulk());
    $('recTraitTpl').addEventListener('click', traitTemplate);
    dropZone($('recTraitImp'), 'xlsx·csv');
    $('recTraitImp').addEventListener('click', traitImport);
    $('tdEditBtn').addEventListener('click', openTraitDictEditor);
    $('tdExportBtn').addEventListener('click', async () => { const r = await call('trait_dict_export'); if (r && r.path) toast(`사전 엑셀을 저장했습니다: ${r.path}`, 6000); });
    dropZone($('tdImportBtn'), 'xlsx·csv');
    $('tdImportBtn').addEventListener('click', tdImport);
    $('vcSaveBtn').addEventListener('click', () => vocabSave('세특 어휘를 저장했습니다.'));
    $('vcOn').addEventListener('change', () => vocabSave($('vcOn').checked ? '세특 AI 변환에 어휘 목록을 붙입니다.' : '세특 어휘 목록을 붙이지 않습니다.'));
    ['vcVerbs', 'vcEvals'].forEach((id) => $(id).addEventListener('input', () => { $(id === 'vcVerbs' ? 'vcVerbsN' : 'vcEvalsN').textContent = `${vcWords($(id).value).length}개 (저장 전)`; }));
    $('shareExportBtn').addEventListener('click', shareExportSheet);
    dropZone($('shareImportBtn'), 'sgbset');
    $('shareImportBtn').addEventListener('click', shareImportSheet);
    dropZone($('vcImportBtn'), 'xlsx·csv');
    $('vcImportBtn').addEventListener('click', async () => {
      const prev = await call('vocab_get');
      const r = await mutate('vocab_import', null, dropArg());
      if (!r || r.cancelled) return;
      vcShow(r.vocab, false);
      actionToast(`'${r.name}'에서 활동 동사 ${r.vocab.verbs.length}개, 평가 / 정도 표현 ${r.vocab.evals.length}개를 읽어 바꿨습니다.`, '되돌리기', async () => { const u = await mutate('vocab_save', prev.vocab); if (u) { vcShow(u.vocab, prev.is_default); toast('앞 목록으로 되돌렸습니다.'); } }, 20000);
    });
    $('bnQ').addEventListener('input', () => { BN.q = $('bnQ').value.trim(); bnDraw(); });
    $('bnAddBtn').addEventListener('click', () => { BN.rows.unshift({ terms: '', repl: '', except: '' }); BN.q = ''; $('bnQ').value = ''; bnMarkDirty(); bnDraw(); const f = $('bnTable').querySelector('tr:nth-child(2) input'); if (f) f.focus(); });
    $('bnSaveBtn').addEventListener('click', async () => { const prev = await call('banned_get'); const r = await mutate('banned_save', bnLib()); if (r) bnAfter(r.lib, `기재 유의어 ${r.lib.length}개를 저장했습니다.`, prev && prev.lib); });
    dropZone($('bnImportBtn'), 'xlsx·csv');
    $('bnImportBtn').addEventListener('click', async () => { const prev = await call('banned_get'); const r = await mutate('banned_import', null, dropArg()); if (r && !r.cancelled) bnAfter(r.lib, `'${r.name}'에서 기재 유의어 ${r.lib.length}개를 읽어 바꿨습니다.`, prev && prev.lib); });
    $('bnExportBtn').addEventListener('click', async () => { const r = await call('banned_export'); if (r && r.path) toast(`저장했습니다: ${r.path}`, 5000); });
    $('bnResetBtn').addEventListener('click', async () => {
      if (!(await confirmBox('기재 유의어를 기본 목록으로 되돌립니다. 지금 목록은 지워집니다(먼저 엑셀로 내려받아 둘 수 있습니다).', '되돌리기'))) return;
      const r = await mutate('banned_reset'); if (r) bnAfter(r.lib, '기본 목록으로 되돌렸습니다.');
    });
    $('vcExportBtn').addEventListener('click', async () => { const r = await call('vocab_export'); if (r && r.path) toast(`저장했습니다: ${r.path}`, 5000); });
    $('vcResetBtn').addEventListener('click', async () => {
      if (!(await confirmBox('세특 어휘를 기본 목록으로 되돌립니다. 지금 목록은 지워집니다(먼저 엑셀로 내려받아 둘 수 있습니다).', '되돌리기'))) return;
      const r = await mutate('vocab_reset');
      if (r) { vcShow(r.vocab, true); toast('기본 목록으로 되돌렸습니다.'); }
    });
    $('tdUndoBtn').addEventListener('click', async () => { if (await mutate('trait_dict_undo')) tdAfter('앞 사전으로 되돌렸습니다.'); });
    $('tdResetBtn').addEventListener('click', async () => { if (!(await confirmBox('기본 사전으로 되돌립니다. 지금 사전은 [↩ 앞 사전으로]로 한 번 되살릴 수 있습니다.', '기본으로'))) return; if (await mutate('trait_dict_reset')) tdAfter('기본 사전으로 되돌렸습니다.'); });
    $('recJoinBulk').addEventListener('click', openJoinBulk);
    // 날짜 칸: 창 아래쪽에 있으면 달력이 아래로 열리며 잘린다. 누르기 전에 칸을 스크롤해 아래에 달력 자리를 만든다(맨 아래 칸이면 잠시 아래 여백을 붙임)
    document.addEventListener('mousedown', (e) => {
      const inp = e.target.closest && e.target.closest('input[type=date]');
      if (!inp || inp.disabled) return;
      const NEED = 340;
      let sc = inp.parentElement;
      while (sc && sc !== document.body) { const o = getComputedStyle(sc).overflowY; if (o === 'auto' || o === 'scroll') break; sc = sc.parentElement; }
      if (!sc || sc === document.body) sc = document.scrollingElement;
      const bottom = Math.min(window.innerHeight, sc === document.scrollingElement ? window.innerHeight : sc.getBoundingClientRect().bottom);
      const lack = NEED - (bottom - inp.getBoundingClientRect().bottom);
      if (lack <= 0) return;
      const room = sc.scrollHeight - sc.clientHeight - sc.scrollTop;
      if (room < lack) {
        sc.style.paddingBottom = `${(parseFloat(getComputedStyle(sc).paddingBottom) || 0) + lack - room}px`;
        inp.addEventListener('blur', () => { sc.style.paddingBottom = ''; }, { once: true });
      }
      e.preventDefault(); // 칸이 움직인 뒤 달력을 직접 연다(움직이는 사이 눌림이 빗나가지 않게)
      sc.scrollTop += lack;
      inp.focus();
      try { inp.showPicker(); } catch (err) { /* showPicker를 못 쓰는 환경: 칸만 올려 둠 */ }
    }, true);
    document.addEventListener('click', (e) => {
      document.querySelectorAll('details.opt-menu[open]').forEach((d) => { if (!d.contains(e.target) || e.target.closest('.opt-list button')) d.open = false; });
    });
    $('recBasisGen').addEventListener('click', () => openBasisGen(null));
    $('recBulkClose').addEventListener('click', async () => { if (await leaveOk()) openCloseBulk(); });
    $('recNext').addEventListener('click', () => moveStudent(1));
    ['expScopeRows', 'expOrder', 'expCombine'].forEach((id) => $(id).addEventListener('change', loadExport));
    $('expSlot').addEventListener('change', (e) => { E.slotKey = e.target.value; loadExport(); });
    $('expSplit').addEventListener('change', (e) => { try { localStorage.setItem('sgb_exp_split', e.target.value); } catch (er) { /* 무시 */ } });
    $('expTidyBtn').addEventListener('click', openTidy);
    $('expCopyBtn').addEventListener('click', () => doExport('copy'));
    $('expXlsxBtn').addEventListener('click', () => doExport('xlsx'));
    const addTag = async () => { if (await mutate('add_tag', $('tagNew').value)) { $('tagNew').value = ''; renderTags(); } };
    $('tagAddBtn').addEventListener('click', addTag);
    $('tagFromInboxBtn').addEventListener('click', tagsFromInbox);
    $('tvScope').addEventListener('change', (e) => tvSetFilter({ scope: e.target.value }));
    $('tvSlot').addEventListener('change', (e) => { tvTintSlot(); tvSetFilter({ slot: e.target.value }); });
    $('tvSlotBtn').addEventListener('click', tvSlotPopToggle);
    $('tvSlotPop').addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); }); // label 안이라 빈 곳 클릭이 버튼으로 넘어가지 않게
    document.addEventListener('click', (e) => { if (!$('tvSlotPop').hidden && !e.target.closest('.tv-slotpick')) tvSlotPopClose(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('tvSlotPop').hidden) { tvSlotPopClose(); $('tvSlotBtn').focus(); } });
    $('tvStatus').addEventListener('change', (e) => tvSetFilter({ status: e.target.value }));
    $('tvInactive').addEventListener('change', (e) => tvSetFilter({ inactive: e.target.checked }));
    $('tvQ').addEventListener('input', debounce((e) => tvSetFilter({ q: e.target.value }), 400));
    $('tvQ').setAttribute('aria-label', '이름 / 학번 / 내용 찾기');
    $('tvClear').addEventListener('click', () => tvSetFilter({ scope: '', slot: '', status: 'all', q: '', inactive: false }));
    $('tvTagSel').addEventListener('change', (e) => { if (e.target.value !== '') tvPickTag(+e.target.value); });
    $('tvReload').addEventListener('click', async () => {
      if (await leaveOk()) { renderTagView(true); return; }
      const bad = [...TV.rec.values()].filter((st) => tvHasDiff(st));
      if (!bad.length) return;
      if (!(await confirmBox(`저장하지 못한 기록이 ${bad.length}건 있습니다. 이 기록들의 내 글을 클립보드에 모아 복사한 뒤 버리고, 지금 저장된 내용으로 새로 불러올까요?`, '복사하고 새로 불러오기'))) return;
      if (!(await tvCopy(bad.map((st) => `[${st.r.student_no} ${st.r.name} / ${tvSrcLabel(st.r)}]\n${st.draft.content}`).join('\n\n')))) return;
      bad.forEach((st) => { st.draft = { ...st.saved }; st.err = null; });
      renderTagView(true);
    });
    document.addEventListener('keydown', (e) => {
      if (panel !== 'tagrec' || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 's') return;
      e.preventDefault();
      flushTagView().then((ok) => toast(ok ? '모두 저장했습니다.' : '저장하지 못한 기록이 있습니다. 빨간 기록을 확인하세요.'));
    });
    $('tagNew').addEventListener('keydown', (e) => { if (e.key === 'Enter') addTag(); });
    $('prName').addEventListener('input', savePrompt);
    $('prPrompt').addEventListener('input', savePrompt);
    $('prExample').addEventListener('input', savePrompt);
    $('prExPickBtn').addEventListener('click', pickExampleIntoPrompt);
    $('prNewBtn').addEventListener('click', () => newPrompt(null));
    document.querySelectorAll('#prTabs .tab-btn').forEach((b) => b.addEventListener('click', () => showPrTab(b.dataset.prtab)));
    $('exNewBtn').addEventListener('click', () => { EX.id = null; exDrawList(); exFill(); $('exText').focus(); });
    $('exSaveBtn').addEventListener('click', exSave);
    $('exText').addEventListener('input', () => { $('exBytes').textContent = `${bytesOf($('exText').value)} Byte`; });
    $('exQ').addEventListener('input', () => { EX.q = $('exQ').value.trim(); exDrawList(); });
    $('exDelBtn').addEventListener('click', async () => {
      const e = EX.list.find((x) => x.id === EX.id);
      if (!e || !(await confirmBox(`'${e.label}' 예시를 지웁니다.${e.builtin ? ' 기본 예시는 [기본 예시로 되돌리기]로 되살릴 수 있습니다.' : ''}`, '삭제'))) return;
      if (await mutate('example_delete', e.id)) { toast('예시를 지웠습니다.'); EX.id = null; renderExamples(); }
    });
    $('exResetBtn').addEventListener('click', async () => {
      if (!(await confirmBox('기본 예시를 처음 모양으로 되돌립니다(고친 내용은 사라지고, 지운 기본 예시는 되살아납니다). 직접 만든 예시는 그대로입니다.', '되돌리기'))) return;
      if (await mutate('examples_reset_builtin')) { toast('기본 예시를 되돌렸습니다.'); renderExamples(); }
    });
    // 후보 글에서 일부를 마우스로 고르면 [최종안에 넣기] 버튼을 띄운다
    const selBtn = el('button', { type: 'button', class: 'sel-insert', hidden: true, text: '⤵ 최종안에 넣기' });
    document.body.appendChild(selBtn);
    selBtn.addEventListener('mousedown', (e) => e.preventDefault()); // 고른 글이 풀리지 않게
    selBtn.addEventListener('click', () => {
      const t = String(window.getSelection() || '').trim();
      selBtn.hidden = true;
      if (t) insertSelected(t, () => window.getSelection().removeAllRanges());
    });
    document.addEventListener('mouseup', () => setTimeout(() => {
      const sel = window.getSelection();
      const t = String(sel || '').trim();
      const node = sel && sel.anchorNode ? (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement) : null;
      const body = node && node.closest ? node.closest('.cand-body, #recRecords .rcard-body, .conf-text') : null;
      if (!t || !body || panel !== 'records') { selBtn.hidden = true; return; }
      selBtn.textContent = draftOpen() ? '⤵ 작성 칸에 넣기' : '⤵ 최종안에 넣기';
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      selBtn.style.left = `${Math.min(rect.right + 6, window.innerWidth - 150)}px`;
      selBtn.style.top = `${Math.max(rect.top - 34, 8)}px`;
      selBtn.hidden = false;
    }, 0));
    document.addEventListener('scroll', () => { selBtn.hidden = true; }, true);
    $('prWizBtn').addEventListener('click', () => openWizardMenu(null));
    $('prCopyBtn').addEventListener('click', () => newPrompt(P.id));
    $('prResetBtn').addEventListener('click', async () => {
      const cur = P.data.prompts.find((x) => x.id === P.id);
      if (!(await typedConfirm(`'${cur.name}'의 지침과 예시를 기본값으로 되돌립니다. 지금 쓴 지침·예시는 사라집니다(필요하면 먼저 [복사해서 새로]).`, '되돌리기'))) return;
      await flushPending();
      if (await mutate('prompt_reset', P.id)) renderPrompts();
    });
    $('prDelBtn').addEventListener('click', async () => {
      const cur = P.data.prompts.find((x) => x.id === P.id);
      if (!(await typedConfirm(`프롬프트 '${cur.name}'을(를) 지웁니다. 지운 프롬프트는 되살릴 수 없습니다. 이미 만든 결과에는 영향이 없습니다.`, '삭제'))) return;
      await flushPending();
      if (await mutate('prompt_delete', P.id)) { P.id = 'default'; renderPrompts(); }
    });
    document.addEventListener('keydown', (e) => {
      if (panel !== 'records' || !$('sheet').hidden || !$('modal').hidden || ($('aiProg') && !$('aiProg').hidden) || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
      if (e.altKey && e.key === 'ArrowDown') { e.preventDefault(); moveStudent(1); }
      if (e.altKey && e.key === 'ArrowUp') { e.preventDefault(); moveStudent(-1); }
    });
    $('helpBtn').addEventListener('click', () => openGuide(HELP[panel]));
    // 표의 체크 칸: 체크 칸이 든 칸(td)을 눌러도 체크된다
    document.addEventListener('click', (e) => {
      const td = e.target.closest && e.target.closest('td, th');
      if (!td || e.target !== td) return;
      const boxes = td.querySelectorAll('input[type=checkbox]');
      if (boxes.length === 1 && !boxes[0].disabled && td.children.length === 1) boxes[0].click();
    });
    // 마우스 뒤로·앞으로 버튼(그리고 Alt+←/→): 메뉴 화면을 오간 순서대로 돌아간다
    history.replaceState({ panel }, '');
    window.addEventListener('popstate', (e) => {
      const want = e.state && e.state.panel;
      if (!want) return;
      if (!$('sheet').hidden || !$('modal').hidden || !$('wizard').hidden) { history.pushState({ panel }, ''); return; } // 창이 열려 있으면 그대로
      if (want !== panel) showPanel(want, true);
    });
    const mouseNav = (e) => {
      if (e.button !== 3 && e.button !== 4) return;
      e.preventDefault();
      if (e.type === 'mouseup') { if (e.button === 3) history.back(); else history.forward(); }
    };
    window.addEventListener('mousedown', mouseNav);
    window.addEventListener('mouseup', mouseNav);
    // 창을 닫을 때: 남은 저장을 마치고 닫는다(파이썬이 닫기를 잠시 멈추고 이 함수를 부름)
    window.__beforeClose = async () => {
      const okSave = await saveAllPending();
      if (!okSave && !(await confirmBox('저장하지 못한 내용이 있습니다. 그래도 닫을까요?', '닫기'))) return;
      api.close_app();
    };
    document.querySelectorAll('#guideToc a').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); openGuide(a.getAttribute('href').slice(1)); }));
    {
      let gt = null;
      const gq = $('guideSearch');
      gq.addEventListener('input', () => { clearTimeout(gt); gt = setTimeout(() => guideSearch(gq.value), 150); });
      gq.addEventListener('keydown', (e) => { if (e.key === 'Escape') { gq.value = ''; guideSearch(''); } });
    }
    $('suggestBtn').addEventListener('click', () => {
      if (!SUGGEST_URL) { toast('제안 설문지를 준비하고 있습니다. 다음 업데이트에서 열립니다.', 3500); return; }
      const enc = encodeURIComponent;
      api.open_url(SUGGEST_URL.replace('{ver}', enc(info.version)).replace('{os}', enc(info.os || '')));
    });
    $('diagCopyBtn').addEventListener('click', async () => {
      const r = await rawCall('copy_text', $('diagText').value);
      if (r && r.ok !== false) toast('진단 정보를 복사했습니다. 설문지에 붙여 넣어 주세요.');
      else await alertBox('복사하지 못했습니다. 칸의 내용을 직접 복사해 주세요.');
    });
    $('wNext').addEventListener('click', wizardNext);
    $('wPrev').addEventListener('click', wizardPrev);
    // 바깥 링크는 기본 브라우저로
    document.addEventListener('click', (e) => {
      const a = e.target.closest('[data-url], a[href^="http"]');
      if (!a) return;
      e.preventDefault();
      api.open_url(a.dataset.url || a.getAttribute('href'));
    });
    bindConfigInputs();
  }

  // 실행 인트로를 닫고 본 창을 보인다(알림 창을 띄우기 전과 시작이 끝났을 때. 여러 번 불러도 한 번만)
  const appReady = () => { try { if (api && api.app_ready) api.app_ready(); } catch (e) { /* 인트로가 없으면 그만 */ } };
  async function init() {
    watchTriangles(); // 세모 화살표 크게(화면을 그리기 전에 지켜보기 시작)
    watchFileDrag(); // 불러오기 상자: 버튼을 누르면 상자, 상자 밖에 놓은 파일은 열지 않음
    try { await initInner(); } finally { appReady(); }
  }
  async function initInner() {
    api = window.pywebview.api;
    info = await api.app_info();
    $('verText').textContent = 'v' + info.version.replace(/\.0$/, '');
    const c = await api.load_config();
    cfg = c.config;
    await banLoad(); // 기재 유의어 목록(형광펜·경고)
    setTimeout(() => prefetchModelNames(), 1500);
    dataDir = c.data_dir || info.data_dir;
    const prob = c.problem || {};
    // 설정 파일이 있는데 읽지 못함: 처음 사용처럼 시작 설정을 띄우지 않고 알린 뒤 다시 시도
    if (prob.error) {
      appReady();
      await modal(`<b>설정 파일을 읽지 못했습니다.</b><br>${escHtml(prob.error)}<br><br>백신 프로그램이 파일을 잠깐 잡고 있거나, 업데이트 직후일 수 있습니다. 자료는 그대로 있습니다. 잠시 뒤 [다시 시도]를 눌러 주세요.<br><span class="muted">자료 폴더: ${escHtml(dataDir)}</span>`, false, true, '다시 시도');
      location.reload();
      return;
    }
    setCollapsed(cfg.menu_collapsed);
    applyBodyScale(cfg.body_scale);
    applyTheme(cfg.theme);
    fillSoon();
    bind();
    fillConfigInputs();
    loadClovaGuide();
    api.startup();
    refreshBalance();
    api.run_cost().then((r) => { if (r && r.ok) { runCost = r.run_cost; $('runCost').textContent = fmtCredit(runCost); } });
    const r = await api.year_state();
    if (!r || !r.ok) { // 학년도 자료를 열다 오류: 시작 설정으로 넘어가지 않는다
      appReady();
      await modal(`<b>학년도 자료를 읽지 못했습니다.</b><br>${escHtml((r && r.error) || '알 수 없는 오류')}<br><br>자료는 지우지 않았습니다. 잠시 뒤 [다시 시도]를 눌러 주세요. 계속되면 이 화면을 찍어 알려 주세요.<br><span class="muted">자료 폴더: ${escHtml(dataDir)}</span>`, false, true, '다시 시도');
      location.reload();
      return;
    }
    ys = r;
    if (prob.broken) alertBox(`설정 파일이 깨져 있어 새로 시작했습니다. 예전 파일은 자료 폴더에 '${prob.broken}'로 남겨 두었습니다.${ys.year ? ' 학년도 자료는 그대로 이어서 씁니다. OpenRouter 키 등 설정을 다시 확인해 주세요.' : ''}`);
    renderYearSelect();
    refreshInboxBadge();
    if (!cfg.setup_done || !ys.year) {
      showPanel('dashboard');
      openWizard('first', cfg.openrouter_key ? (ys.year ? 3 : 2) : 1);
      if (!cfg.openrouter_key) W.step = 1;
      renderWizard();
    } else if (!(cfg.openrouter_key || '').trim()) {
      showPanel('dashboard'); // 키가 없어도 기본 작업은 되게 — 설정 화면으로 끌고 가지 않고 안내만(v1.1.10)
      actionToast('OpenRouter API 키가 없어 AI 기능은 쓸 수 없습니다(자료 정리·조회는 됩니다).', '설정으로 가기', () => { showPanel('settings'); showSettingsTab('conn'); $('orGuide').open = true; }, 15000);
    } else {
      showPanel('dashboard');
    }
  }

  window.addEventListener('pywebviewready', init);
})();
