/* ═══════════════════════════════════════════════════════════
   REVIEWSENSE — Frontend logic
   Vanilla JS · no dependencies.
   Every number on screen is computed from real predictions
   returned by the FastAPI model (POST /predict → {sentiment, confidence}).
   ═══════════════════════════════════════════════════════════ */
(() => {
  'use strict';

  /* ───────── helpers ───────── */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const fmt1 = (n) => (Math.round(n * 10) / 10).toFixed(1);
  const pct = (n, t) => (t ? (n / t) * 100 : 0);
  const icon = (id) => `<svg><use href="#i-${id}"/></svg>`;

  const SENT = ['Positive', 'Neutral', 'Negative'];
  const SENT_ICON = { Positive: 'smile', Neutral: 'meh', Negative: 'frown' };
  const SENT_VAR = { Positive: 'var(--pos)', Neutral: 'var(--neu)', Negative: 'var(--neg)' };
  const normSentiment = (s) => { const t = String(s || '').trim().toLowerCase(); return t ? t[0].toUpperCase() + t.slice(1) : 'Unknown'; };

  const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
  const dayKey = (d) => { const x = new Date(d); return `${x.getFullYear()}-${x.getMonth() + 1}-${x.getDate()}`; };
  const fmtWhen = (ts) => new Date(ts).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const fmtDay = (d) => d.toLocaleDateString([], { day: 'numeric', month: 'short' });
  const relTime = (ts) => {
    const s = Math.max(0, (Date.now() - ts) / 1000);
    if (s < 45) return 'just now';
    if (s < 3600) { const m = Math.round(s / 60); return `${m} min${m === 1 ? '' : 's'} ago`; }
    if (s < 86400) { const h = Math.round(s / 3600); return `${h} hr${h === 1 ? '' : 's'} ago`; }
    if (s < 86400 * 7) { const d = Math.round(s / 86400); return `${d} day${d === 1 ? '' : 's'} ago`; }
    return fmtWhen(ts);
  };
  const wordCount = (t) => (t.trim() ? t.trim().split(/\s+/).length : 0);

  /* ───────── toast ───────── */
  function toast(title, msg, type = 'success') {
    const box = $('#toasts');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.innerHTML = `<span class="t-ico">${icon(type === 'success' ? 'check' : 'x')}</span><div><strong>${esc(title)}</strong><span>${esc(msg)}</span></div>`;
    box.appendChild(el);
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 300); }, 3800);
  }

  /* ───────── confirm dialog ───────── */
  function confirmAsk(title, text, okLabel = 'Confirm') {
    const dlg = $('#confirmDlg');
    if (!dlg || typeof dlg.showModal !== 'function') return Promise.resolve(window.confirm(`${title}\n${text}`));
    $('#confirmTitle').textContent = title;
    $('#confirmText').textContent = text;
    $('#confirmOk').textContent = okLabel;
    return new Promise((res) => {
      dlg.addEventListener('close', () => res(dlg.returnValue === 'ok'), { once: true });
      dlg.returnValue = 'cancel';
      dlg.showModal();
    });
  }

  /* ───────── tooltip ───────── */
  const tip = $('#tooltip');
  let tipTimer;
  const placeTip = (x, y) => {
    const w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = Math.max(8, Math.min(x + 14, innerWidth - w - 8)) + 'px';
    tip.style.top = Math.max(8, Math.min(y + 14, innerHeight - h - 8)) + 'px';
  };
  document.addEventListener('mouseover', (e) => {
    const t = e.target.closest?.('[data-tip]');
    if (!t) { tip.classList.remove('on'); return; }
    tip.innerHTML = t.dataset.tip; tip.classList.add('on'); placeTip(e.clientX, e.clientY);
  });
  document.addEventListener('mousemove', (e) => { if (tip.classList.contains('on')) placeTip(e.clientX, e.clientY); });
  document.addEventListener('click', (e) => {
    const t = e.target.closest?.('[data-tip]');
    if (!t || !window.matchMedia('(hover: none)').matches) return;
    const r = t.getBoundingClientRect();
    tip.innerHTML = t.dataset.tip; tip.classList.add('on'); placeTip(r.left, r.top - 50);
    clearTimeout(tipTimer); tipTimer = setTimeout(() => tip.classList.remove('on'), 2200);
  });

  /* ───────── store (localStorage) ───────── */
  const KEY = 'reviewsense_history_v2';
  const API_KEY = 'reviewsense_api_url'; // same override key as the previous version
  const MAX_ENTRIES = 500;
  let history = [];

  const loadHistory = () => {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) || '[]');
      history = Array.isArray(raw) ? raw.filter((e) => e && typeof e.text === 'string' && typeof e.confidence === 'number' && e.ts) : [];
    } catch { history = []; }
  };
  const saveHistory = () => {
    try { localStorage.setItem(KEY, JSON.stringify(history)); return true; }
    catch { toast('Storage unavailable', 'History could not be saved in this browser.', 'warn'); return false; }
  };

  /* ───────── derived stats (real data only) ───────── */
  const countsOf = (list) => {
    const c = { total: list.length, Positive: 0, Neutral: 0, Negative: 0, other: 0, confSum: 0 };
    list.forEach((e) => { if (SENT.includes(e.sentiment)) c[e.sentiment]++; else c.other++; c.confSum += e.confidence; });
    c.avg = c.total ? c.confSum / c.total : 0;
    return c;
  };

  function daySeries(n, list) {
    const today = startOfDay(new Date());
    const out = [];
    for (let k = n - 1; k >= 0; k--) {
      const d = new Date(today); d.setDate(d.getDate() - k);
      out.push({ key: dayKey(d), date: d, Positive: 0, Neutral: 0, Negative: 0, total: 0, confSum: 0 });
    }
    const idx = {}; out.forEach((o) => { idx[o.key] = o; });
    list.forEach((e) => {
      const o = idx[dayKey(e.ts)]; if (!o) return;
      if (SENT.includes(e.sentiment)) o[e.sentiment]++;
      o.total++; o.confSum += e.confidence;
    });
    return out;
  }

  /* ───────── count-up ───────── */
  function countUp(el, to, { decimals = 0, suffix = '', dur = 900 } = {}) {
    const show = (v) => { el.textContent = (decimals ? v.toFixed(decimals) : Math.round(v).toLocaleString()) + suffix; };
    if (reduceMotion || !to) { show(to); return; }
    const t0 = performance.now();
    const step = (t) => {
      const p = Math.min((t - t0) / dur, 1);
      show(to * (1 - Math.pow(1 - p, 3)));
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  const runCountUps = (root) => $$('[data-count]', root).forEach((el) => countUp(el, parseFloat(el.dataset.count), { decimals: +(el.dataset.dec || 0), suffix: el.dataset.suffix || '' }));

  /* ───────── tiny chart builders ───────── */
  let gid = 0;
  function spark(vals) {
    const pts = vals.map((v, i) => (v == null ? null : { i, v })).filter(Boolean);
    if (pts.length < 2) return '<svg class="spark" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><line class="base" x1="0" y1="30" x2="100" y2="30"/></svg>';
    const min = Math.min(...pts.map((p) => p.v)), max = Math.max(...pts.map((p) => p.v)), span = max - min;
    const n = vals.length - 1 || 1;
    const xy = pts.map((p) => [(p.i / n) * 100, span ? 34 - ((p.v - min) / span) * 28 : 20]);
    let d = `M${xy[0][0]},${xy[0][1]}`;
    for (let k = 1; k < xy.length; k++) { const cx = (xy[k - 1][0] + xy[k][0]) / 2; d += ` C${cx},${xy[k - 1][1]} ${cx},${xy[k][1]} ${xy[k][0]},${xy[k][1]}`; }
    const id = 'sg' + (++gid);
    return `<svg class="spark" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--c);stop-opacity:.28"/><stop offset="1" style="stop-color:var(--c);stop-opacity:0"/></linearGradient></defs>
      <path class="area" fill="url(#${id})" d="${d} L${xy[xy.length - 1][0]},40 L${xy[0][0]},40 Z"/><path class="line" d="${d}"/></svg>`;
  }

  function donut(c, centerLabel = 'reviews') {
    const parts = SENT.map((s) => ({ s, n: c[s], p: pct(c[s], c.total) }));
    let acc = 0;
    const circles = parts.map((p) => {
      const o = acc; acc += p.p;
      return p.n ? `<circle class="seg" r="15.9155" cx="18" cy="18" stroke="${SENT_VAR[p.s]}" data-dash="${p.p} ${100 - p.p}" data-off="${-o}" stroke-dasharray="0 100" data-tip="<b>${p.s}</b>${p.n} review${p.n === 1 ? '' : 's'} · ${fmt1(p.p)}%"/>` : '';
    }).join('');
    return `<div class="donut-wrap">
      <div class="donut"><svg viewBox="0 0 36 36" role="img" aria-label="Sentiment distribution"><circle class="bg" r="15.9155" cx="18" cy="18"/>${circles}</svg>
        <div class="donut-center"><strong>${c.total.toLocaleString()}</strong><span>${centerLabel}</span></div></div>
      <ul class="legend">${parts.map((p) => `<li><i style="background:${SENT_VAR[p.s]}"></i>${p.s}<b>${p.n}</b><span class="pct">${fmt1(p.p)}%</span></li>`).join('')}</ul></div>`;
  }
  const animateDonut = (root) => requestAnimationFrame(() => requestAnimationFrame(() => $$('.donut .seg', root).forEach((c) => { c.setAttribute('stroke-dasharray', c.dataset.dash); c.setAttribute('stroke-dashoffset', c.dataset.off); })));

  function bars(series, { labelEvery = 1, labelFmt }) {
    const max = Math.max(1, ...series.map((d) => d.total));
    const niceMax = max <= 4 ? max : Math.ceil(max / 4) * 4;
    const ticks = [0, .5, 1].map((t) => ({ t, v: Math.round(niceMax * t) }));
    const cols = series.map((d, i) => {
      const lbl = i % labelEvery === 0 ? labelFmt(d, i) : '';
      const tipHtml = `<b>${fmtDay(d.date)}</b>${d.total ? SENT.map((s) => `<div><i style="background:${SENT_VAR[s]}"></i>${s}: ${d[s]}</div>`).join('') : 'No reviews'}`;
      const stack = d.total
        ? `<div class="bar-stack" style="--i:${i};height:calc((100% - 24px) * ${d.total / niceMax})">${SENT.filter((s) => d[s]).map((s) => `<span class="s" style="flex:${d[s]} 0 0;background:${SENT_VAR[s]}"></span>`).join('')}</div>`
        : '<div class="bar-empty"></div>';
      return `<div class="bar-col" data-tip="${esc(tipHtml)}">${stack}<span class="bar-lbl">${esc(lbl)}</span></div>`;
    }).join('');
    const grid = ticks.map((k) => `<span class="gl" style="--t:${k.t}"></span><span class="yl" style="--t:${k.t}">${k.v}</span>`).join('');
    return `<div class="bars">${grid}${cols}</div>
      <div class="legend-inline" style="margin-top:12px">${SENT.map((s) => `<span><i style="background:${SENT_VAR[s]}"></i>${s}</span>`).join('')}</div>`;
  }

  /* ───────── API config (same resolution rules as before) ───────── */
  const defaultApiUrl = () => {
    if (window.ENV_CONFIG && window.ENV_CONFIG.API_BASE_URL) {
      const local = location.protocol === 'file:' || ['localhost', '127.0.0.1'].includes(location.hostname);
      if (local || !window.ENV_CONFIG.AUTO_RESOLVE_RELATIVE) return window.ENV_CONFIG.API_BASE_URL;
    }
    return '/predict';
  };

  /* Endpoint validation: HTTPS only, trusted hosts only, exact /predict path, no credentials/query. */
  const TRUSTED_SUFFIXES = ['.onrender.com', '.vercel.app', '.railway.app', '.fly.dev', '.hf.space'];
  const LOCAL_HOSTS = ['localhost', '127.0.0.1'];
  function validateEndpoint(value) {
    const bad = (msg) => ({ ok: false, msg });
    let u;
    try { u = new URL(String(value).trim()); } catch { return bad('Enter a full URL that starts with https://'); }
    const pageIsLocal = location.protocol === 'file:' || LOCAL_HOSTS.includes(location.hostname);
    const hostIsLocal = LOCAL_HOSTS.includes(u.hostname);
    if (u.username || u.password) return bad('The URL must not contain a username or password.');
    if (u.search || u.hash) return bad('Remove the query string or fragment (for example ?key=…). Keys are not supported.');
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && hostIsLocal && pageIsLocal)) return bad('Only HTTPS endpoints are allowed.');
    let defHost = ''; try { defHost = new URL(defaultApiUrl(), location.href).hostname; } catch { /* ignore */ }
    const h = u.hostname.toLowerCase();
    const trusted = h === defHost || h === location.hostname || (hostIsLocal && pageIsLocal) || TRUSTED_SUFFIXES.some((s) => h.endsWith(s));
    if (!trusted) return bad('This host is not on the trusted list. See the allowed hosts above.');
    if (u.pathname.replace(/\/+$/, '') !== '/predict') return bad('The endpoint path must be /predict.');
    return { ok: true, url: u.origin + '/predict' };
  }
  const savedEndpoint = () => { try { const s = localStorage.getItem(API_KEY); if (s) { const v = validateEndpoint(s); if (v.ok) return v.url; } } catch { /* ignore */ } return null; };
  // A saved override is only honoured if it still passes validation (guards against tampered storage).
  const getApiUrl = () => savedEndpoint() || defaultApiUrl();
  const apiOrigin = () => { try { return new URL(getApiUrl(), location.href).origin + '/'; } catch { return null; } };

  /* ───────── API status ───────── */
  const statusEls = () => ({
    pills: [$('#mobileStatus'), $('#dashStatus')],
    dot: $('#sideStatusDot'), text: $('#sideStatusText'),
  });
  let apiState = 'checking';
  function setStatus(state, label) {
    apiState = state;
    const { pills, dot, text } = statusEls();
    const short = { online: 'API online', offline: 'API offline', checking: 'Checking API…' }[state];
    dot.dataset.status = state; text.textContent = label || short;
    if (typeof current !== 'undefined' && current === 'settings') renderConn();
    pills.forEach((p) => { p.dataset.status = state; $('.status-dot', p).dataset.status = state; $('.status-label', p).textContent = label || short; });
  }
  let healthSeq = 0;
  async function probeHealth() {
    const seq = ++healthSeq;
    const url = apiOrigin();
    if (!url) { setStatus('offline', 'Invalid URL'); return { ok: false, msg: 'The endpoint is not a valid URL.' }; }
    setStatus('checking');
    const wake = setTimeout(() => { if (seq === healthSeq && apiState === 'checking') setStatus('checking', 'Waking API…'); }, 4000);
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 45000);
    try {
      const res = await fetch(url, { signal: ctl.signal });
      const j = await res.json().catch(() => null);
      if (seq !== healthSeq) return { ok: false, msg: 'superseded' };
      if (res.ok && j && j.status === 'online') { setStatus('online'); return { ok: true, msg: `Connected to ${j.service || 'the API'}.` }; }
      setStatus('offline'); return { ok: false, msg: res.ok ? 'The server responded, but it does not look like the ReviewSense API.' : `Server returned HTTP ${res.status}.` };
    } catch (err) {
      if (seq !== healthSeq) return { ok: false, msg: 'superseded' };
      setStatus('offline'); return { ok: false, msg: err.name === 'AbortError' ? 'Timed out waiting for the server.' : 'Could not reach the server.' };
    } finally { clearTimeout(wake); clearTimeout(to); }
  }

  let lastHealth = null;
  async function checkHealth() {
    const t0 = performance.now();
    const r = await probeHealth();
    const o = $('#apiTestOut'); if (o && r.msg !== 'superseded') { o.textContent = ''; o.className = 'test-out'; }
    if (r.msg !== 'superseded') { lastHealth = { ok: r.ok, ts: Date.now(), ms: Math.round(performance.now() - t0) }; if (current === 'settings') renderConn(); }
    return r;
  }

  /* ═══════════ VIEWS ═══════════

  /* ── Dashboard ── */
  function renderDashboard() {
    const c = countsOf(history);
    const week = daySeries(7, history), fortnight = daySeries(14, history);
    const weekCount = week.reduce((a, d) => a + d.total, 0);
    // Sparklines use the latest 20 real analyses in chronological order (running share / per-review confidence)
    const chrono = [...history].reverse().slice(-20);
    const share = (k) => { let n = 0, tot = 0; return chrono.map((e) => { tot++; if (e.sentiment === k) n++; return pct(n, tot); }); };
    const conf = chrono.map((e) => e.confidence);

    $('#dashLead').textContent = c.total
      ? `Sentiment across the ${c.total.toLocaleString()} review${c.total === 1 ? '' : 's'} you've analyzed in this browser.`
      : 'No analyses yet — run your first review to populate this dashboard.';

    const card = (i, cls, label, value, dec, suffix, sub, spk, delta) => `
      <article class="stat ${cls}" style="--i:${i}">
        <div class="stat-top"><span class="stat-label">${label}</span>${delta ? `<span class="badge-delta">${delta}</span>` : ''}</div>
        <div class="stat-value" data-count="${value}" data-dec="${dec}" data-suffix="${suffix}">0${suffix}</div>
        <div class="stat-sub">${sub}</div>${spk}</article>`;

    $('#statGrid').innerHTML = [
      card(0, '', 'Reviews analyzed', c.total, 0, '', c.total ? 'Daily volume, last 7 days' : 'Nothing analyzed yet', spark(week.map((d) => d.total)), weekCount ? `+${weekCount} this week` : ''),
      card(1, 'pos', 'Positive', pct(c.Positive, c.total), 1, '%', c.total ? `${c.Positive} of ${c.total} · running share` : 'No data yet', spark(share('Positive'))),
      card(2, 'neg', 'Negative', pct(c.Negative, c.total), 1, '%', c.total ? `${c.Negative} of ${c.total} · running share` : 'No data yet', spark(share('Negative'))),
      card(3, 'ink', 'Avg. confidence', c.avg, 1, '%', c.total ? 'Per review, latest 20' : 'No data yet', spark(conf)),
    ].join('');
    runCountUps($('#statGrid'));

    const recent = history.slice(0, 6);
    $('#feedList').innerHTML = recent.length
      ? recent.map((e, i) => `
        <li><a class="feed-item is-${esc(e.sentiment)}" href="#/history" style="--i:${i}">
          <span class="feed-time">${relTime(e.ts)}</span>
          <span class="feed-text">${esc(e.text)}</span>
          ${pill(e.sentiment)}
          ${confMini(e)}
        </a></li>`).join('')
      : emptyState('inbox', 'No analyses yet', 'Analyze a review and it will show up here with its sentiment and confidence.', '<a class="btn btn-primary" href="#/analyze">Analyze your first review</a>');

    $('#dashDonut').innerHTML = c.total ? donut(c) : emptyState('chart', 'Nothing to chart', 'The sentiment mix appears after your first analysis.', '', true);
    animateDonut($('#dashDonut'));
    $('#dashBars').innerHTML = c.total ? bars(fortnight, { labelEvery: 2, labelFmt: (d) => d.date.getDate() }) : emptyState('chart', 'No activity yet', 'Daily volume will be plotted here.', '', true);
  }

  const pill = (s) => `<span class="pill ${esc(s)}">${icon(SENT_ICON[s] || 'meh')}${esc(s)}</span>`;
  const confMini = (e) => `<span class="conf-mini is-${esc(e.sentiment)}"><span class="track"><span class="fill" style="width:${Math.min(100, e.confidence)}%"></span></span>${fmt1(e.confidence)}% confidence</span>`;
  const emptyState = (ic, title, text, extra = '', compact = false) => `<div class="empty${compact ? ' compact' : ''}"><div class="idle-art">${icon(ic)}</div><h3>${esc(title)}</h3><p>${esc(text)}</p>${extra}</div>`;

  /* ── Analyzer ── */
  const SAMPLES = [
    { t: 'Product praise', x: 'Love this product! Absolutely amazing quality and super fast delivery. Will definitely buy again!' },
    { t: 'Broken product', x: 'Worst purchase ever. Complete waste of money. Broke after two days and support was useless.' },
    { t: 'Lukewarm', x: "It's okay I guess. Nothing special but does the job. Average experience overall." },
    { t: 'Fast delivery', x: 'Fast delivery! Arrived next day, packaging was great. Product looks exactly like the photos.' },
    { t: 'Mixed feelings', x: 'The product is okay, but delivery took some time.' },
    { t: 'Software complaint', x: 'The interface is too slow and crashes often.' },
  ];
  const ta = $('#reviewInput');
  let busy = false;
  let lastResult = null; // {entry, ms}

  $('#sampleList').innerHTML = SAMPLES.map((s, i) => `<button type="button" class="sample" data-i="${i}"><strong>${esc(s.t)}</strong><span>${esc(s.x)}</span></button>`).join('');
  $('#sampleList').addEventListener('click', (e) => {
    const b = e.target.closest('.sample'); if (!b) return;
    ta.value = SAMPLES[+b.dataset.i].x; updateCounter(); ta.focus();
    ta.scrollIntoView({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' });
  });
  const updateCounter = () => { $('#charCount').textContent = ta.value.length; $('#wordCount').textContent = wordCount(ta.value); };
  ta.addEventListener('input', updateCounter);
  ta.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); analyze(); } });
  $('#clearBtn').addEventListener('click', () => { ta.value = ''; updateCounter(); ta.focus(); });
  $('#analyzeBtn').addEventListener('click', analyze);

  const band = (c) => (c >= 85 ? { n: 'High confidence', d: 'The model is strongly leaning toward this label.' }
    : c >= 65 ? { n: 'Moderate confidence', d: 'A clear lean, but the text may contain mixed signals.' }
      : { n: 'Low confidence', d: 'The model is unsure — treat this label as a soft signal.' });

  function renderResult(state, data) {
    const card = $('#resultCard'), body = $('#resultBody');
    card.setAttribute('aria-busy', state === 'loading');
    if (state === 'idle') {
      body.innerHTML = `<div class="result-idle"><div class="idle-art">${icon('spark')}</div><h3>Prediction appears here</h3><p>Write or pick a sample review, then press Analyze. You'll see the predicted sentiment and the model's confidence.</p></div>`;
    } else if (state === 'loading') {
      body.innerHTML = `<div class="skel-wrap" role="status"><div class="loading-msg"><span class="spinner"></span><span id="loadMsg">Analyzing your review…</span></div>
        <div class="skel" style="height:104px"></div>
        <div style="display:grid;grid-template-columns:128px 1fr;gap:22px;align-items:center"><div class="skel" style="height:128px;border-radius:50%"></div><div style="display:grid;gap:10px"><div class="skel" style="height:18px;width:60%"></div><div class="skel" style="height:12px"></div><div class="skel" style="height:9px"></div></div></div>
        <div class="skel" style="height:64px"></div></div>`;
    } else if (state === 'error') {
      body.innerHTML = `<div class="result-error"><div class="idle-art">${icon('x')}</div><h3>${esc(data.title)}</h3><p>${esc(data.message)}</p><button class="btn btn-ghost" id="retryBtn" type="button">${icon('refresh')}Try again</button></div>`;
      $('#retryBtn').addEventListener('click', analyze);
    } else if (state === 'result') {
      const { entry: e, ms } = data, b = band(e.confidence), s = e.sentiment;
      body.innerHTML = `
        <div class="is-${esc(s)}">
          <div class="result-head"><span class="eyebrow">Prediction</span>
            <button class="btn btn-ghost" id="copyBtn" type="button" style="padding:7px 12px;font-size:13px">${icon('copy')}Copy</button></div>
          <div class="verdict"><div class="verdict-ico">${icon(SENT_ICON[s] || 'meh')}</div>
            <div><h3>${esc(s)}</h3><p>Predicted sentiment for this review.</p></div></div>
          <div class="conf-block">
            <div class="ring"><svg viewBox="0 0 120 120"><circle class="bg" cx="60" cy="60" r="50"/><circle class="fg" id="ringFg" cx="60" cy="60" r="50"/></svg>
              <div class="ring-c"><strong id="ringNum">0%</strong><span>confidence</span></div></div>
            <div class="band"><h4>${b.n}</h4><p>${b.d}</p><div class="meter"><i id="meterFill"></i></div></div>
          </div>
          <div class="review-quote">${esc(e.text)}</div>
          <div class="facts">
            <div class="fact"><small>Words</small><b>${wordCount(e.text)}</b></div>
            <div class="fact"><small>Response time</small><b>${ms >= 1000 ? (ms / 1000).toFixed(1) + ' s' : ms + ' ms'}</b></div>
            <div class="fact"><small>Analyzed</small><b>${new Date(e.ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</b></div>
          </div>
          <p class="note">Confidence is the model's predicted probability for the winning class. The API returns only this value, not scores for the other classes.</p>
          <div class="btn-row"><button class="btn btn-primary" id="againBtn" type="button">${icon('spark')}Analyze another</button><a class="btn btn-ghost" href="#/history">View history</a></div>
        </div>`;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        $('#ringFg').style.strokeDashoffset = 314.16 * (1 - Math.min(100, e.confidence) / 100);
        $('#meterFill').style.width = Math.min(100, e.confidence) + '%';
      }));
      countUp($('#ringNum'), e.confidence, { decimals: 1, suffix: '%', dur: 1200 });
      $('#copyBtn').addEventListener('click', async () => {
        const txt = `${s} (${fmt1(e.confidence)}% confidence) — "${e.text}"`;
        try { await navigator.clipboard.writeText(txt); toast('Copied', 'Result copied to clipboard.'); }
        catch { toast('Copy failed', 'Your browser blocked clipboard access.', 'error'); }
      });
      $('#againBtn').addEventListener('click', () => { ta.value = ''; updateCounter(); renderResult('idle'); ta.focus(); });
    }
  }

  async function analyze() {
    if (busy) return;
    const text = ta.value.trim();
    if (!text) {
      const w = $('#taWrap'); w.classList.remove('shake'); void w.offsetWidth; w.classList.add('shake'); setTimeout(() => w.classList.remove('shake'), 450);
      toast('Nothing to analyze', 'Type a review or pick a sample first.', 'warn'); ta.focus(); return;
    }
    busy = true;
    const btn = $('#analyzeBtn'); btn.classList.add('busy'); btn.disabled = true;
    renderResult('loading');
    const slow = setTimeout(() => { const m = $('#loadMsg'); if (m) m.textContent = 'Waking up the AI server… the first request can take a little while.'; }, 3000);
    const ctl = new AbortController(); const abortT = setTimeout(() => ctl.abort(), 60000);
    const t0 = performance.now();
    try {
      const res = await fetch(getApiUrl(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ review: text }), signal: ctl.signal });
      if (!res.ok) {
        let detail = ''; try { const j = await res.json(); detail = typeof j.detail === 'string' ? j.detail : ''; } catch { /* ignore */ }
        throw Object.assign(new Error(detail || `Server returned HTTP ${res.status}`), { http: true });
      }
      const data = await res.json();
      if (!data || typeof data.sentiment !== 'string' || typeof data.confidence !== 'number') throw Object.assign(new Error('The response was missing sentiment or confidence.'), { http: true });
      const entry = { id: uid(), text, sentiment: normSentiment(data.sentiment), confidence: data.confidence, ts: Date.now() };
      history.unshift(entry); if (history.length > MAX_ENTRIES) history.length = MAX_ENTRIES;
      saveHistory(); updateNavCount();
      lastResult = { entry, ms: Math.round(performance.now() - t0) };
      renderResult('result', lastResult);
      setStatus('online');
      toast('Analysis complete', `${entry.sentiment} · ${fmt1(entry.confidence)}% confidence`);
    } catch (err) {
      console.error('Prediction failed:', err);
      if (err.name === 'AbortError') renderResult('error', { title: 'Request timed out', message: 'The server took longer than 60 seconds to respond. Please try again.' });
      else if (err.http) renderResult('error', { title: 'The API returned an error', message: err.message });
      else { setStatus('offline'); renderResult('error', { title: "Couldn't reach the API", message: 'Check that the backend is running and the endpoint in Settings is correct.' }); }
    } finally {
      clearTimeout(slow); clearTimeout(abortT);
      busy = false; btn.classList.remove('busy'); btn.disabled = false;
    }
  }

  function renderAnalyzer() { if (!busy) renderResult(lastResult ? 'result' : 'idle', lastResult); }

  /* ── Analytics ── */
  let range = 7;
  $('#rangeSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    range = +b.dataset.range;
    $$('#rangeSeg button').forEach((x) => x.classList.toggle('on', x === b));
    renderAnalytics();
  });

  function renderAnalytics() {
    const cutoff = range ? startOfDay(new Date(Date.now() - (range - 1) * 864e5)).getTime() : 0;
    const list = history.filter((e) => e.ts >= cutoff);
    const body = $('#analyticsBody');
    const rangeName = range === 7 ? 'last 7 days' : range === 30 ? 'last 30 days' : 'all time';
    if (!list.length) {
      body.innerHTML = `<div class="card">${emptyState('chart', history.length ? `No analyses in the ${rangeName}` : 'No data to analyze yet', history.length ? 'Try a wider date range.' : 'Charts appear once you have analyzed some reviews.', history.length ? '' : '<a class="btn btn-primary" href="#/analyze">Analyze a review</a>')}</div>`;
      return;
    }
    const c = countsOf(list);

    const kpi = (i, cls, label, n, sub) => `<article class="stat ${cls}" style="--i:${i}"><div class="stat-top"><span class="stat-label">${label}</span></div><div class="stat-value" data-count="${n}">0</div><div class="stat-sub">${sub}</div></article>`;
    const kpis = `<div class="an-kpis">${kpi(0, '', 'Total reviews', c.total, rangeName)}${kpi(1, 'pos', 'Positive', c.Positive, fmt1(pct(c.Positive, c.total)) + '% of total')}${kpi(2, 'neu', 'Neutral', c.Neutral, fmt1(pct(c.Neutral, c.total)) + '% of total')}${kpi(3, 'neg', 'Negative', c.Negative, fmt1(pct(c.Negative, c.total)) + '% of total')}</div>`;

    // volume series
    let n = range;
    if (!range) {
      const first = startOfDay(new Date(Math.min(...list.map((e) => e.ts))));
      n = Math.min(60, Math.max(7, Math.round((startOfDay(new Date()) - first) / 864e5) + 1));
    }
    const series = daySeries(n, list);
    const every = n <= 7 ? 1 : n <= 14 ? 2 : n <= 31 ? 5 : 8;
    const volume = bars(series, { labelEvery: every, labelFmt: (d) => (n <= 7 ? d.date.toLocaleDateString([], { weekday: 'short' }) : fmtDay(d.date)) });

    // avg confidence by sentiment
    const confRows = SENT.map((s) => {
      const items = list.filter((e) => e.sentiment === s);
      const avg = items.length ? items.reduce((a, e) => a + e.confidence, 0) / items.length : null;
      return `<div class="hbar-row is-${s}" data-tip="${esc(`<b>${s}</b>${items.length} review${items.length === 1 ? '' : 's'}`)}"><span>${s}</span><span class="track"><span class="fill" style="width:${avg ?? 0}%"></span></span><b>${avg == null ? '—' : fmt1(avg) + '%'}</b></div>`;
    }).join('');

    body.innerHTML = `${kpis}
      <div class="an-grid">
        <article class="card"><header class="card-head"><div><h2>Sentiment distribution</h2><p class="muted">Share of reviews by predicted label</p></div></header><div id="anDonut">${donut(c)}</div></article>
        <article class="card"><header class="card-head"><div><h2>Average confidence</h2><p class="muted">Mean top-class probability per label</p></div></header><div class="hbar">${confRows}</div></article>
        <article class="card wide"><header class="card-head"><div><h2>Reviews over time</h2><p class="muted">Daily volume by sentiment · ${n} days${!range && n === 60 ? ' (most recent)' : ''}</p></div></header>${volume}</article>
        <article class="card wide"><header class="card-head"><div><h2>Confidence trend</h2><p class="muted">Confidence of each analysis, oldest to newest (latest 40)</p></div></header>${confTrend(list)}</article>
      </div>`;
    runCountUps(body); animateDonut(body);
  }

  function confTrend(list) {
    const pts = [...list].sort((a, b) => a.ts - b.ts).slice(-40);
    if (pts.length < 2) return emptyState('chart', 'Need at least two analyses', 'A trend line needs two or more data points.', '', true);
    const lo = Math.max(0, Math.floor(Math.min(...pts.map((p) => p.confidence)) / 10) * 10), hi = 100, span = hi - lo;
    const xy = pts.map((p, i) => [(i / (pts.length - 1)) * 100, 100 - ((p.confidence - lo) / span) * 100]);
    let d = `M${xy[0][0]},${xy[0][1]}`;
    for (let k = 1; k < xy.length; k++) { const cx = (xy[k - 1][0] + xy[k][0]) / 2; d += ` C${cx},${xy[k - 1][1]} ${cx},${xy[k][1]} ${xy[k][0]},${xy[k][1]}`; }
    const ticks = [hi, (hi + lo) / 2, lo];
    const id = 'lc' + (++gid);
    return `<div class="line-chart">
      ${ticks.map((t, i) => `<span class="yl" style="top:calc((100% - 22px) * ${i / 2})">${Math.round(t)}%</span>`).join('')}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-label="Confidence trend">
        <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2563EB" stop-opacity=".22"/><stop offset="1" stop-color="#2563EB" stop-opacity="0"/></linearGradient></defs>
        ${[0, 50, 100].map((y) => `<line class="grid" x1="0" x2="100" y1="${y}" y2="${y}"/>`).join('')}
        <path class="ar" fill="url(#${id})" d="${d} L100,100 L0,100 Z"/><path class="ln" d="${d}"/></svg>
      <div class="dots">${pts.map((p, i) => `<span class="dot is-${esc(p.sentiment)}" style="left:${xy[i][0]}%;top:${xy[i][1]}%" data-tip="${esc(`<b>${p.sentiment} · ${fmt1(p.confidence)}%</b>${fmtWhen(p.ts)}`)}"></span>`).join('')}</div>
      <span class="xl" style="left:34px">${fmtDay(new Date(pts[0].ts))}</span><span class="xl" style="right:0">${fmtDay(new Date(pts[pts.length - 1].ts))}</span></div>`;
  }

  /* ── History ── */
  const H = { q: '', filter: 'All', sort: 'new', shown: 20 };
  const highlight = (text, q) => {
    if (!q) return esc(text);
    const lt = text.toLowerCase(), lq = q.toLowerCase(); let out = '', i = 0, j;
    while ((j = lt.indexOf(lq, i)) !== -1) { out += esc(text.slice(i, j)) + '<mark>' + esc(text.slice(j, j + q.length)) + '</mark>'; i = j + q.length; }
    return out + esc(text.slice(i));
  };

  function renderHistoryFilters() {
    const c = countsOf(history);
    const items = [['All', c.total], ...SENT.map((s) => [s, c[s]])];
    $('#histFilters').innerHTML = items.map(([k, n]) => `<button type="button" class="fchip ${k === H.filter ? 'on' : ''} is-${k}" data-f="${k}" aria-pressed="${k === H.filter}">${k}<small>${n}</small></button>`).join('');
  }

  function renderHistory() {
    renderHistoryFilters();
    const q = H.q.trim();
    let list = history.filter((e) => (H.filter === 'All' || e.sentiment === H.filter) && (!q || e.text.toLowerCase().includes(q.toLowerCase())));
    const sorters = { new: (a, b) => b.ts - a.ts, old: (a, b) => a.ts - b.ts, 'conf-high': (a, b) => b.confidence - a.confidence, 'conf-low': (a, b) => a.confidence - b.confidence };
    list = [...list].sort(sorters[H.sort]);
    const body = $('#histBody');
    $('#histLead').textContent = history.length ? `${history.length.toLocaleString()} saved ${history.length === 1 ? 'analysis' : 'analyses'} in this browser.` : "Every review you've analyzed, saved in this browser.";

    if (!history.length) { body.innerHTML = `<div class="card">${emptyState('clock', 'No history yet', 'Your analyzed reviews will be listed here, ready to search and filter.', '<a class="btn btn-primary" href="#/analyze">Analyze a review</a>')}</div>`; return; }
    if (!list.length) { body.innerHTML = `<div class="card">${emptyState('search', 'No matches', 'Try a different search term or clear the sentiment filter.', '<button class="btn btn-ghost" id="resetFilters" type="button">Reset filters</button>')}</div>`; return; }

    const visible = list.slice(0, H.shown);
    body.innerHTML = `<p class="muted small" style="margin:0 2px 10px">Showing ${visible.length} of ${list.length}${list.length !== history.length ? ` (filtered from ${history.length})` : ''}</p>
      <div class="hist-list">${visible.map((e, i) => `
        <article class="hist-row is-${esc(e.sentiment)}" style="--i:${Math.min(i, 12)}">
          ${pill(e.sentiment)}
          <p class="hist-text" title="Click to expand">${highlight(e.text, q)}</p>
          ${confMini(e)}
          <span class="hist-when">${fmtWhen(e.ts)}</span>
          <button class="icon-btn" type="button" data-del="${esc(e.id)}" aria-label="Delete this analysis" title="Delete">${icon('trash')}</button>
        </article>`).join('')}</div>
      ${list.length > visible.length ? `<div class="more-wrap"><button class="btn btn-ghost" id="moreBtn" type="button">Show ${Math.min(20, list.length - visible.length)} more</button></div>` : ''}`;
  }

  $('#histFilters').addEventListener('click', (e) => { const b = e.target.closest('.fchip'); if (!b) return; H.filter = b.dataset.f; H.shown = 20; renderHistory(); });
  $('#histSort').addEventListener('change', (e) => { H.sort = e.target.value; renderHistory(); });
  let searchT;
  $('#histSearch').addEventListener('input', (e) => { clearTimeout(searchT); searchT = setTimeout(() => { H.q = e.target.value; H.shown = 20; renderHistory(); }, 120); });
  $('#histBody').addEventListener('click', (e) => {
    if (e.target.closest('#moreBtn')) { H.shown += 20; renderHistory(); return; }
    if (e.target.closest('#resetFilters')) { H.q = ''; H.filter = 'All'; $('#histSearch').value = ''; renderHistory(); return; }
    const del = e.target.closest('[data-del]');
    if (del) { history = history.filter((x) => x.id !== del.dataset.del); saveHistory(); updateNavCount(); renderHistory(); toast('Deleted', 'The analysis was removed from history.'); return; }
    const t = e.target.closest('.hist-text'); if (t) t.classList.toggle('open');
  });

  /* ── export / clear ── */
  function exportCsv() {
    if (!history.length) { toast('Nothing to export', 'Analyze a review first.', 'warn'); return; }
    const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
    const rows = [['timestamp', 'sentiment', 'confidence', 'review'].join(',')].concat(history.map((e) => [new Date(e.ts).toISOString(), e.sentiment, e.confidence, q(e.text)].join(',')));
    const blob = new Blob(['﻿' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `reviewsense-history-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast('Exported', `${history.length} analyses saved as CSV.`);
  }
  $('#exportBtn').addEventListener('click', exportCsv);
  $('#exportBtn2').addEventListener('click', exportCsv);
  $('#clearAllBtn').addEventListener('click', async () => {
    if (!history.length) { toast('Already empty', 'There is no history to clear.', 'warn'); return; }
    if (await confirmAsk('Clear all history?', `This permanently deletes ${history.length} saved ${history.length === 1 ? 'analysis' : 'analyses'} from this browser. This can't be undone.`, 'Clear history')) {
      history = []; lastResult = null; saveHistory(); updateNavCount(); renderSettings(); toast('History cleared', 'All saved analyses were removed.');
    }
  });

  /* ── Settings ── */
  function renderConn() {
    const st = $('#connState'); if (!st) return;
    st.dataset.status = apiState; $('#connDot').dataset.status = apiState;
    $('#connTitle').textContent = { online: 'Connected', offline: 'Not reachable', checking: 'Checking…' }[apiState];
    const t = lastHealth ? `Last checked ${relTime(lastHealth.ts)}${lastHealth.ok ? ` · ${lastHealth.ms >= 1000 ? (lastHealth.ms / 1000).toFixed(1) + ' s' : lastHealth.ms + ' ms'}` : ''}` : '';
    $('#connMeta').textContent = apiState === 'checking' ? 'Contacting the service — a sleeping server can take a moment' : (apiState === 'offline' ? 'The prediction service did not respond. ' + t : 'The prediction service is responding. ' + t);
  }
  function renderSettings() {
    const custom = savedEndpoint();
    $('#apiUrl').value = custom || '';
    $('#apiSource').textContent = custom ? 'A custom endpoint is saved in this browser.' : 'The default endpoint is in use.';
    $('#maxEntries').textContent = MAX_ENTRIES;
    $('#dataSummary').textContent = history.length ? `${history.length.toLocaleString()} ${history.length === 1 ? 'analysis' : 'analyses'} saved on this device.` : 'No analyses saved on this device yet.';
    renderConn();
  }
  const outMsg = (id, msg, ok) => { const o = $(id); o.textContent = msg; o.className = 'test-out ' + (ok ? 'ok' : 'bad'); };
  $('#apiSave').addEventListener('click', () => {
    const v = validateEndpoint($('#apiUrl').value);
    if (!v.ok) { outMsg('#advOut', v.msg, false); $('#apiUrl').focus(); return; }
    try { localStorage.setItem(API_KEY, v.url); } catch { outMsg('#advOut', 'Could not save in this browser.', false); return; }
    outMsg('#advOut', 'Endpoint saved. Testing the connection…', true); renderSettings(); checkHealth().then((r) => { if (r.msg !== 'superseded') outMsg('#advOut', r.ok ? 'Endpoint saved and connected.' : `Saved, but: ${r.msg}`, r.ok); });
  });
  $('#apiUrl').addEventListener('input', () => { $('#advOut').textContent = ''; });
  $('#apiReset').addEventListener('click', () => { try { localStorage.removeItem(API_KEY); } catch { /* ignore */ } renderSettings(); outMsg('#advOut', 'Reset to the default endpoint.', true); checkHealth(); });
  $('#apiTest').addEventListener('click', async () => {
    const b = $('#apiTest'); b.classList.add('busy'); b.disabled = true; outMsg('#apiTestOut', 'Testing… the first request can take a while if the server is asleep.', true);
    const r = await checkHealth();
    b.classList.remove('busy'); b.disabled = false;
    if (r.msg !== 'superseded') outMsg('#apiTestOut', r.ok ? 'Connection successful. The prediction service is online.' : r.msg, r.ok);
  });

  /* ═══════════ ROUTER ═══════════ */
  const VIEWS = { dashboard: renderDashboard, analyze: renderAnalyzer, analytics: renderAnalytics, history: renderHistory, settings: renderSettings };
  const TITLES = { dashboard: 'Dashboard', analyze: 'Analyzer', analytics: 'Analytics', history: 'History', settings: 'Settings' };
  let current = null;

  function route() {
    const name = (location.hash.replace(/^#\/?/, '') || 'dashboard').split('?')[0];
    const view = VIEWS[name] ? name : 'dashboard';
    $$('.view').forEach((v) => { v.hidden = v.dataset.view !== view; });
    $$('[data-nav]').forEach((a) => { if (a.dataset.nav === view) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    document.title = `${TITLES[view]} · ReviewSense`;
    VIEWS[view]();
    if (current !== null && current !== view) { window.scrollTo({ top: 0 }); $('#main').focus({ preventScroll: true }); }
    current = view;
  }
  window.addEventListener('hashchange', route);

  function updateNavCount() { const n = $('#navCount'); n.hidden = !history.length; n.textContent = history.length > 99 ? '99+' : history.length; }

  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault(); location.hash = '#/history'; setTimeout(() => $('#histSearch').focus(), 60);
    }
  });

  /* ═══════════ INIT ═══════════ */
  loadHistory(); updateNavCount(); updateCounter(); route(); checkHealth();
  // keep relative timestamps fresh on the dashboard
  setInterval(() => { if (current === 'dashboard' && !document.hidden) $$('.feed-time').forEach((el, i) => { if (history[i]) el.textContent = relTime(history[i].ts); }); }, 30000);
})();
