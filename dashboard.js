/* dashboard.js — Režim správce: přehledy a statistiky výkazů všech grafiků
   - zapíná se v Účtu (přepínač „Režim správce“, uloženo v localStorage)
   - období týden / měsíc / čtvrtletí / rok, filtry klient / zakázka / grafik / stav
   - souhrn, hodiny v čase, podle grafiků, podle klientů, karty grafiků, tabulka zakázek
   - rozpad „Celkem / Po grafikech“, export do Excelu
   Čte globální stav z app.js (state, nameFromEmail, ASSIGNEE_OPTIONS, escapeHtml, showErr).
*/
(function () {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const root = document.documentElement;
  const esc = (s) => (typeof escapeHtml === 'function' ? escapeHtml(s) : String(s));

  const ADMIN_KEY = 'vp.adminMode';
  const VIEW_KEY = 'vp.view';
  const KNOWN = (typeof ASSIGNEE_OPTIONS !== 'undefined' && ASSIGNEE_OPTIONS) || ['Viki', 'Standa', 'Marek'];
  const MONTHS = ['Leden', 'Únor', 'Březen', 'Duben', 'Květen', 'Červen', 'Červenec', 'Srpen', 'Září', 'Říjen', 'Listopad', 'Prosinec'];
  const MONTHS_SHORT = ['led', 'úno', 'bře', 'dub', 'kvě', 'čvn', 'čvc', 'srp', 'zář', 'říj', 'lis', 'pro'];
  const DAYS_SHORT = ['Ne', 'Po', 'Út', 'St', 'Čt', 'Pá', 'So'];
  const PERIODS = [['week', 'Týden'], ['month', 'Měsíc'], ['quarter', 'Čtvrtletí'], ['year', 'Rok']];

  const dash = {
    period: localStorage.getItem('vp.dash.period') || 'month',
    anchor: new Date(),
    client: 'ALL', job: 'ALL', grafik: 'ALL', status: 'ALL',
    // Celkem = rozpad podle grafiků (barvy osob), vybraný grafik = jedna řada v jeho barvě
    get split() { return this.grafik === 'ALL'; },
    timeView: 'chart',
    sort: { key: 'total', dir: -1 },
    entries: [], users: null, fetchedKey: null, loading: false,
    names: [],          // všichni grafici, kteří se kdy objevili (pro stálé barvy)
    agg: null,
  };

  /* ---------------- datum ---------------- */
  const pad = (n) => String(n).padStart(2, '0');
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parseISO = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addD = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const monday = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
  const isoWeek = (d) => {
    const x = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    const day = x.getUTCDay() || 7; x.setUTCDate(x.getUTCDate() + 4 - day);
    const y0 = new Date(Date.UTC(x.getUTCFullYear(), 0, 1));
    return Math.ceil(((x - y0) / 864e5 + 1) / 7);
  };
  const isWeekday = (d) => d.getDay() !== 0 && d.getDay() !== 6;
  const dm = (d) => `${d.getDate()}. ${d.getMonth() + 1}.`;

  function periodRange(p = dash.period, a = dash.anchor) {
    let from, to;
    if (p === 'week') { from = monday(a); to = addD(from, 6); }
    else if (p === 'month') { from = new Date(a.getFullYear(), a.getMonth(), 1); to = new Date(a.getFullYear(), a.getMonth() + 1, 0); }
    else if (p === 'quarter') { const q = Math.floor(a.getMonth() / 3); from = new Date(a.getFullYear(), q * 3, 1); to = new Date(a.getFullYear(), q * 3 + 3, 0); }
    else { from = new Date(a.getFullYear(), 0, 1); to = new Date(a.getFullYear(), 11, 31); }
    return { from, to };
  }
  function periodLabel() {
    const { from, to } = periodRange(); const a = dash.anchor;
    if (dash.period === 'week') return `${dm(from)} – ${dm(addD(from, 4))} ${from.getFullYear()}`;
    if (dash.period === 'month') return `${MONTHS[a.getMonth()]} ${a.getFullYear()}`;
    if (dash.period === 'quarter') return `${Math.floor(a.getMonth() / 3) + 1}. čtvrtletí ${a.getFullYear()}`;
    return String(a.getFullYear());
  }
  function shiftPeriod(dir) {
    const a = new Date(dash.anchor);
    if (dash.period === 'week') a.setDate(a.getDate() + 7 * dir);
    else if (dash.period === 'month') { a.setDate(1); a.setMonth(a.getMonth() + dir); }
    else if (dash.period === 'quarter') { a.setDate(1); a.setMonth(a.getMonth() + 3 * dir); }
    else a.setFullYear(a.getFullYear() + dir);
    dash.anchor = a;
    refresh();
  }
  // pracovní dny v období (u běžícího období jen do dneška)
  function workdays() {
    const { from, to } = periodRange();
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const end = to < today ? to : today;
    let n = 0;
    for (let d = new Date(from); d <= end; d = addD(d, 1)) if (isWeekday(d)) n++;
    return n;
  }

  /* ---------------- data ---------------- */
  const waitForApp = async () => {
    for (let i = 0; i < 150; i++) {
      if (typeof state !== 'undefined' && state.sb && state.session && state.statuses.length) return true;
      await new Promise(r => setTimeout(r, 100));
    }
    return false;
  };

  async function fetchAll(build) {
    const PAGE = 1000; let all = []; let from = 0;
    for (;;) {
      const { data, error } = await build().range(from, from + PAGE - 1);
      if (error) throw error;
      if (!data || !data.length) break;
      all = all.concat(data);
      if (data.length < PAGE) break;
      from += PAGE;
    }
    return all;
  }

  async function loadData() {
    const { from, to } = periodRange();
    const key = `${iso(from)}|${iso(to)}`;
    if (!dash.users) {
      try {
        const rows = await fetchAll(() => state.sb.from('app_user').select('id,full_name'));
        dash.users = Object.fromEntries(rows.map(u => [u.id, u]));
      } catch (e) { dash.users = {}; }
    }
    if (dash.fetchedKey === key) return;
    dash.entries = await fetchAll(() => state.sb.from('time_entry')
      .select('job_id,work_date,hours,user_id')
      .gte('work_date', iso(from)).lte('work_date', iso(to))
      .order('work_date'));
    dash.fetchedKey = key;
  }

  function userName(uid) {
    if (state.session?.user?.id === uid) return nameFromEmail(state.session.user.email);
    const u = dash.users && dash.users[uid];
    const fn = (u && u.full_name) || '';
    if (fn.includes('@')) return nameFromEmail(fn);
    return fn || 'Neznámý';
  }

  // stálé pořadí grafiků → stálá barva (barva patří osobě, ne pořadí)
  function registerNames(list) {
    for (const n of list) if (!dash.names.includes(n)) dash.names.push(n);
    const known = KNOWN.filter(n => dash.names.includes(n));
    const rest = dash.names.filter(n => !KNOWN.includes(n)).sort((a, b) => a.localeCompare(b, 'cs'));
    dash.names = [...known, ...rest];
  }
  // jedna řada: „Celkem“ má neutrální barvu, vybraný grafik svou vlastní
  const seriesColor = () => dash.grafik !== 'ALL' ? colorOf(dash.grafik) : 'var(--s-total)';
  const seriesName = () => dash.grafik !== 'ALL' ? dash.grafik : 'Celkem';
  function colorOf(name) {
    const i = KNOWN.includes(name) ? KNOWN.indexOf(name) : KNOWN.length + dash.names.filter(n => !KNOWN.includes(n)).indexOf(name);
    return i >= 0 && i < 8 ? `var(--s${i + 1})` : 'var(--s-other)';
  }

  /* ---------------- agregace ---------------- */
  function bucketOf(dateStr) {
    const d = parseISO(dateStr);
    if (dash.period === 'quarter') return iso(monday(d));
    if (dash.period === 'year') return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
    return dateStr;
  }
  function buildBuckets(used) {
    const { from, to } = periodRange(); const out = [];
    if (dash.period === 'week' || dash.period === 'month') {
      for (let d = new Date(from); d <= to; d = addD(d, 1)) {
        const k = iso(d);
        if (!isWeekday(d) && !used.has(k)) continue;
        out.push({
          key: k,
          label: dash.period === 'week' ? `${DAYS_SHORT[d.getDay()]} ${d.getDate()}.` : `${d.getDate()}.`,
          full: `${DAYS_SHORT[d.getDay()]} ${d.getDate()}. ${d.getMonth() + 1}. ${d.getFullYear()}`,
        });
      }
    } else if (dash.period === 'quarter') {
      for (let d = monday(from); d <= to; d = addD(d, 7)) {
        out.push({ key: iso(d), label: `T${isoWeek(d)}`, full: `Týden ${isoWeek(d)} (${dm(d)} – ${dm(addD(d, 4))})` });
      }
    } else {
      for (let m = 0; m < 12; m++) out.push({ key: `${from.getFullYear()}-${pad(m + 1)}`, label: MONTHS_SHORT[m], full: `${MONTHS[m]} ${from.getFullYear()}` });
    }
    return out;
  }

  function aggregate() {
    const jobs = new Map(state.jobs.map(j => [String(j.id), j]));
    const statusLabel = new Map(state.statuses.map(s => [String(s.id), s.label]));
    const rows = [];
    for (const e of dash.entries) {
      const j = jobs.get(String(e.job_id));
      const name = userName(e.user_id);
      rows.push({
        jobId: String(e.job_id), date: e.work_date, hours: Number(e.hours || 0), name,
        clientId: j ? String(j.client_id) : '_', client: j ? j.client : 'Smazané zakázky',
        jobName: j ? j.name : `Zakázka #${e.job_id}`, statusId: j ? String(j.status_id) : '_',
        status: j ? (statusLabel.get(String(j.status_id)) || j.status) : '',
      });
    }
    registerNames(rows.map(r => r.name));

    const f = rows.filter(r =>
      (dash.client === 'ALL' || r.clientId === dash.client) &&
      (dash.job === 'ALL' || r.jobId === dash.job) &&
      (dash.status === 'ALL' || r.statusId === dash.status) &&
      (dash.grafik === 'ALL' || r.name === dash.grafik));

    const add = (o, k, v) => { o[k] = (o[k] || 0) + v; };
    const byBucket = {}, byPerson = {}, byClient = {}, byJob = {}, usedDays = new Set();
    let total = 0;
    for (const r of f) {
      total += r.hours;
      const b = bucketOf(r.date); usedDays.add(r.date);
      (byBucket[b] ??= {}); add(byBucket[b], r.name, r.hours);
      add(byPerson, r.name, r.hours);
      (byClient[r.client] ??= { per: {}, total: 0 }); add(byClient[r.client].per, r.name, r.hours); byClient[r.client].total += r.hours;
      (byJob[r.jobId] ??= { id: r.jobId, client: r.client, name: r.jobName, status: r.status, per: {}, total: 0, people: {} });
      add(byJob[r.jobId].per, r.name, r.hours); byJob[r.jobId].total += r.hours;
    }
    const clean = (v) => Math.abs(v) < 1e-9 ? 0 : v;
    const people = dash.names.filter(n => clean(byPerson[n] || 0) !== 0);
    const jobsList = Object.values(byJob).filter(j => clean(j.total) !== 0);
    const clients = Object.entries(byClient).filter(([, c]) => clean(c.total) !== 0)
      .map(([name, c]) => ({ name, per: c.per, total: c.total })).sort((a, b) => b.total - a.total);
    const buckets = buildBuckets(usedDays).map(b => ({ ...b, values: byBucket[b.key] || {}, total: Object.values(byBucket[b.key] || {}).reduce((a, v) => a + v, 0) }));

    // top klienti pro každého grafika (karty)
    const personClients = {};
    for (const r of f) { (personClients[r.name] ??= {}); add(personClients[r.name], r.client, r.hours); }
    const personJobs = {};
    for (const j of jobsList) for (const [n, v] of Object.entries(j.per)) if (clean(v)) add(personJobs, n, 1);

    return { rows: f, total: clean(total), people, byPerson, clients, jobs: jobsList, buckets, personClients, personJobs };
  }

  /* ---------------- formátování ---------------- */
  const fmtH = (v) => {
    const r = Math.round(v * 10) / 10;
    return (Number.isInteger(r) ? String(r) : r.toFixed(1)).replace('.', ',');
  };
  const fmtPct = (v) => `${Math.round(v * 100)} %`;
  const hoursWord = (v) => {
    const r = Math.abs(Math.round(v * 10) / 10);
    if (!Number.isInteger(r)) return 'hodiny';
    return r === 1 ? 'hodina' : (r >= 2 && r <= 4 ? 'hodiny' : 'hodin');
  };
  function niceStep(raw) {
    const p = Math.pow(10, Math.floor(Math.log10(raw || 1)));
    const n = raw / p;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
  }

  /* ---------------- tooltip ---------------- */
  const tip = document.createElement('div');
  tip.className = 'viz-tip'; tip.hidden = true; tip.setAttribute('role', 'status');
  document.body.appendChild(tip);
  function showTip(x, y, title, rows, totalLabel) {
    tip.innerHTML = '';
    const h = document.createElement('div'); h.className = 'viz-tip-title'; h.textContent = title; tip.appendChild(h);
    for (const r of rows) {
      const row = document.createElement('div'); row.className = 'viz-tip-row';
      const key = document.createElement('span'); key.className = 'viz-tip-key'; key.style.background = r.color || 'var(--label-2)';
      const v = document.createElement('strong'); v.textContent = r.value;
      const n = document.createElement('span'); n.className = 'viz-tip-name'; n.textContent = r.name;
      row.append(key, v, n); tip.appendChild(row);
    }
    if (totalLabel) {
      const t = document.createElement('div'); t.className = 'viz-tip-total'; t.textContent = totalLabel; tip.appendChild(t);
    }
    tip.hidden = false;
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let left = x + 14, top = y - th - 12;
    if (left + tw > innerWidth - 8) left = x - tw - 14;
    if (top < 8) top = y + 16;
    tip.style.left = Math.max(8, left) + 'px'; tip.style.top = top + 'px';
  }
  const hideTip = () => { tip.hidden = true; };

  /* ---------------- graf: hodiny v čase (sloupce) ---------------- */
  function drawColumns(el, a) {
    const series = dash.split ? a.people : ['__total'];
    const W = Math.max(320, el.clientWidth);
    const L = 38, R = 8, T = 22, PH = 220, XB = 28;
    const H = T + PH + XB;
    const n = a.buckets.length;
    const maxV = Math.max(0, ...a.buckets.map(b => b.total));
    const step = niceStep((maxV || 4) / 4);
    const yMax = Math.max(step, Math.ceil(maxV / step) * step);
    const pw = W - L - R, band = pw / Math.max(1, n);
    const bw = Math.max(4, Math.min(24, band * 0.62));
    const y = (v) => T + PH * (1 - v / yMax);

    let svg = `<svg class="viz-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Hodiny v čase">`;
    for (let v = 0; v <= yMax + 1e-9; v += step) {
      const yy = Math.round(y(v)) + .5;
      svg += `<line class="viz-grid${v === 0 ? ' viz-base' : ''}" x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}"/>`;
      svg += `<text class="viz-tick" x="${L - 8}" y="${yy + 4}" text-anchor="end">${fmtH(v)}</text>`;
    }
    const k = Math.max(1, Math.ceil(30 / band));
    const maxIdx = a.buckets.reduce((m, b, i) => (b.total > (a.buckets[m]?.total ?? -1) ? i : m), 0);
    a.buckets.forEach((b, i) => {
      const cx = L + band * (i + 0.5), x0 = cx - bw / 2;
      let cursor = y(0);
      const segs = series.map(s => ({ s, v: s === '__total' ? b.total : (b.values[s] || 0) })).filter(o => o.v > 0);
      svg += `<g class="viz-col" data-i="${i}">`;
      segs.forEach((o, si) => {
        const h = PH * o.v / yMax;
        const top = cursor - h;
        const gap = si > 0 ? 2 : 0;
        const hh = Math.max(0, h - gap);
        const color = o.s === '__total' ? seriesColor() : colorOf(o.s);
        if (si === segs.length - 1 && hh > 0) {
          const r = Math.min(4, hh, bw / 2);
          svg += `<path fill="${color}" d="M${x0},${cursor - gap} V${top + r} Q${x0},${top} ${x0 + r},${top} H${x0 + bw - r} Q${x0 + bw},${top} ${x0 + bw},${top + r} V${cursor - gap} Z"/>`;
        } else if (hh > 0) {
          svg += `<rect fill="${color}" x="${x0}" y="${top}" width="${bw}" height="${hh}"/>`;
        }
        cursor = top;
      });
      if (b.total > 0 && (n <= 12 || i === maxIdx)) {
        svg += `<text class="viz-cap" x="${cx}" y="${y(b.total) - 6}" text-anchor="middle">${fmtH(b.total)}</text>`;
      }
      svg += `<rect class="viz-hit" x="${L + band * i}" y="${T - 18}" width="${band}" height="${PH + 18}" tabindex="0" aria-label="${esc(b.full)}: ${fmtH(b.total)} h"/>`;
      svg += `</g>`;
      if (i % k === 0) svg += `<text class="viz-xlabel" x="${cx}" y="${T + PH + 18}" text-anchor="middle">${esc(b.label)}</text>`;
    });
    svg += `</svg>`;
    el.innerHTML = svg;

    const onHover = (g, ev) => {
      const i = +g.dataset.i; const b = a.buckets[i];
      $$('.viz-col', el).forEach(c => c.classList.toggle('is-dim', c !== g));
      const rows = dash.split
        ? a.people.filter(p => b.values[p]).map(p => ({ name: p, value: `${fmtH(b.values[p])} h`, color: colorOf(p) }))
        : [{ name: seriesName(), value: `${fmtH(b.total)} h`, color: seriesColor() }];
      if (!rows.length) rows.push({ name: 'bez záznamů', value: '0 h' });
      const r = g.querySelector('.viz-hit').getBoundingClientRect();
      const px = ev && ev.clientX ? ev.clientX : r.left + r.width / 2;
      const py = ev && ev.clientY ? ev.clientY : r.top + 20;
      showTip(px, py, b.full, rows, dash.split && rows.length > 1 ? `Celkem ${fmtH(b.total)} h` : '');
    };
    $$('.viz-col', el).forEach(g => {
      g.addEventListener('pointermove', (ev) => onHover(g, ev));
      g.addEventListener('focusin', () => onHover(g));
      g.addEventListener('pointerleave', () => { hideTip(); $$('.viz-col', el).forEach(c => c.classList.remove('is-dim')); });
      g.addEventListener('focusout', () => { hideTip(); $$('.viz-col', el).forEach(c => c.classList.remove('is-dim')); });
    });
  }

  function drawTimeTable(el, a) {
    const people = dash.split ? a.people : [];
    let h = '<div class="viz-table-wrap"><table class="viz-table"><thead><tr><th>Období</th>';
    people.forEach(p => { h += `<th class="num"><span class="key-line" style="background:${colorOf(p)}"></span>${esc(p)}</th>`; });
    h += '<th class="num">Celkem</th></tr></thead><tbody>';
    a.buckets.forEach(b => {
      h += `<tr><td>${esc(b.full)}</td>`;
      people.forEach(p => { h += `<td class="num">${b.values[p] ? fmtH(b.values[p]) : '–'}</td>`; });
      h += `<td class="num strong">${b.total ? fmtH(b.total) : '–'}</td></tr>`;
    });
    h += '</tbody></table></div>';
    el.innerHTML = h;
  }

  /* ---------------- graf: vodorovné pruhy (HTML) ---------------- */
  function drawBars(el, rows, { split, onClick, activeKey, emptyText }) {
    el.innerHTML = '';
    if (!rows.length) { el.innerHTML = `<div class="viz-empty">${esc(emptyText || 'Žádná data')}</div>`; return; }
    const max = Math.max(...rows.map(r => r.total), 0.0001);
    for (const r of rows) {
      const row = document.createElement(onClick ? 'button' : 'div');
      row.className = 'hbar' + (onClick ? ' is-clickable' : '') + (activeKey && activeKey === r.key ? ' is-active' : '');
      if (onClick) { row.type = 'button'; row.addEventListener('click', () => onClick(r)); }
      const label = document.createElement('span'); label.className = 'hbar-label'; label.textContent = r.label;
      if (r.keyColor) { const kl = document.createElement('span'); kl.className = 'key-line'; kl.style.background = r.keyColor; label.prepend(kl); }
      const track = document.createElement('span'); track.className = 'hbar-track';
      const fill = document.createElement('span'); fill.className = 'hbar-fill'; fill.style.width = `${Math.max(0, r.total) / max * 100}%`;
      const segs = split ? r.segs.filter(s => s.v > 0) : [{ v: r.total, color: r.color || seriesColor(), name: r.label }];
      segs.forEach(s => {
        const seg = document.createElement('span'); seg.className = 'hbar-seg';
        seg.style.flexGrow = s.v; seg.style.background = s.color;
        seg.addEventListener('pointermove', (ev) => showTip(ev.clientX, ev.clientY, r.label,
          split ? segs.map(x => ({ name: x.name, value: `${fmtH(x.v)} h`, color: x.color })) : [{ name: r.color ? r.label : seriesName(), value: `${fmtH(r.total)} h`, color: s.color }],
          split && segs.length > 1 ? `Celkem ${fmtH(r.total)} h` : ''));
        seg.addEventListener('pointerleave', hideTip);
        fill.appendChild(seg);
      });
      track.appendChild(fill);
      const val = document.createElement('span'); val.className = 'hbar-value'; val.textContent = fmtH(r.total);
      if (r.sub) { const sub = document.createElement('span'); sub.className = 'hbar-sub'; sub.textContent = r.sub; val.appendChild(sub); }
      row.append(label, track, val);
      el.appendChild(row);
    }
  }

  function legend(el, names) {
    el.innerHTML = '';
    if (!dash.split || names.length < 2) { el.hidden = true; return; }
    el.hidden = false;
    for (const n of names) {
      const i = document.createElement('span'); i.className = 'legend-item';
      const sw = document.createElement('span'); sw.className = 'legend-swatch'; sw.style.background = colorOf(n);
      const t = document.createElement('span'); t.textContent = n;
      i.append(sw, t); el.appendChild(i);
    }
  }

  /* ---------------- render ---------------- */
  function renderAll() {
    const a = dash.agg; if (!a) return;
    const label = periodLabel();
    $('#dPeriodLabel').textContent = label;
    $$('#dPeriod button').forEach(b => b.classList.toggle('is-selected', b.dataset.p === dash.period));
    $$('#dTimeView button').forEach(b => b.classList.toggle('is-selected', b.dataset.v === dash.timeView));
    $('#dReset').hidden = [dash.client, dash.job, dash.grafik, dash.status].every(v => v === 'ALL');

    // souhrn
    const wd = workdays();
    $('#kTotal').textContent = fmtH(a.total);
    $('#kTotalSub').textContent = `${hoursWord(a.total)} · ${label}`;
    $('#kAvg').textContent = wd ? fmtH(a.total / wd) : '–';
    $('#kAvgSub').textContent = wd ? `h na pracovní den (${wd} dní)` : 'období ještě nezačalo';
    $('#kJobs').textContent = a.jobs.length;
    $('#kJobsSub').textContent = a.jobs.length === 1 ? 'zakázka s hodinami' : (a.jobs.length >= 2 && a.jobs.length <= 4 ? 'zakázky s hodinami' : 'zakázek s hodinami');
    $('#kClients').textContent = a.clients.length;
    $('#kClientsSub').textContent = `${a.people.length} ${a.people.length === 1 ? 'grafik' : (a.people.length >= 2 && a.people.length <= 4 ? 'grafici' : 'grafiků')}`;

    // hodiny v čase
    $('#cTimeSub').textContent = { week: 'po dnech', month: 'po pracovních dnech', quarter: 'po týdnech', year: 'po měsících' }[dash.period];
    legend($('#cTimeLegend'), a.people);
    if (dash.timeView === 'chart') drawColumns($('#cTimeBody'), a); else drawTimeTable($('#cTimeBody'), a);

    // podle grafiků
    drawBars($('#cPeopleBody'), a.people.map(p => ({
      key: p, label: p, total: a.byPerson[p], color: colorOf(p), keyColor: null,
      sub: a.total ? ` · ${fmtPct(a.byPerson[p] / a.total)}` : '',
    })), {
      split: false, activeKey: dash.grafik !== 'ALL' ? dash.grafik : null,
      onClick: (r) => setFilter('grafik', dash.grafik === r.key ? 'ALL' : r.key),
      emptyText: 'Za období nejsou žádné hodiny.',
    });

    // klienti – top 8 + Ostatní
    const top = a.clients.slice(0, 8);
    const rest = a.clients.slice(8);
    const clientRows = top.map(c => ({ key: c.name, label: c.name, total: c.total, segs: a.people.map(p => ({ v: c.per[p] || 0, color: colorOf(p), name: p })) }));
    if (rest.length) {
      const per = {}; let t = 0;
      rest.forEach(c => { t += c.total; Object.entries(c.per).forEach(([p, v]) => { per[p] = (per[p] || 0) + v; }); });
      clientRows.push({ key: '_other', label: `Ostatní (${rest.length})`, total: t, segs: a.people.map(p => ({ v: per[p] || 0, color: colorOf(p), name: p })) });
    }
    legend($('#cClientsLegend'), a.people);
    const clientIdByName = new Map(state.clients.map(c => [c.name, String(c.id)]));
    drawBars($('#cClientsBody'), clientRows, {
      split: dash.split,
      activeKey: dash.client !== 'ALL' ? (state.clients.find(c => String(c.id) === dash.client) || {}).name : null,
      onClick: (r) => { const id = clientIdByName.get(r.key); if (id) setFilter('client', dash.client === id ? 'ALL' : id); },
      emptyText: 'Za období nejsou žádné hodiny.',
    });

    renderPeopleCards(a);
    renderJobsTable(a);
  }

  function renderPeopleCards(a) {
    const el = $('#dPeople'); el.innerHTML = '';
    const names = a.people.length ? a.people : [];
    if (!names.length) { el.innerHTML = '<div class="viz-empty">Za období nejsou žádné hodiny.</div>'; return; }
    for (const p of names) {
      const v = a.byPerson[p] || 0;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'person-card' + (dash.grafik === p ? ' is-active' : '');
      card.addEventListener('click', () => setFilter('grafik', dash.grafik === p ? 'ALL' : p));
      const head = document.createElement('div'); head.className = 'person-head';
      const av = document.createElement('span'); av.className = 'avatar'; av.textContent = p.slice(0, 2).toUpperCase();
      const nm = document.createElement('div'); nm.className = 'person-name';
      const nmT = document.createElement('span'); nmT.textContent = p;
      const kl = document.createElement('span'); kl.className = 'key-line'; kl.style.background = colorOf(p);
      nm.append(kl, nmT);
      const sub = document.createElement('div'); sub.className = 'person-sub';
      sub.textContent = `${a.personJobs[p] || 0} ${(a.personJobs[p] || 0) === 1 ? 'zakázka' : ((a.personJobs[p] || 0) >= 2 && (a.personJobs[p] || 0) <= 4 ? 'zakázky' : 'zakázek')}`;
      const nmWrap = document.createElement('div'); nmWrap.append(nm, sub);
      head.append(av, nmWrap);
      const big = document.createElement('div'); big.className = 'person-hours';
      big.innerHTML = `<span></span><small> h</small>`; big.firstChild.textContent = fmtH(v);
      const share = document.createElement('div'); share.className = 'person-share';
      const bar = document.createElement('span'); bar.className = 'person-share-bar';
      const fill = document.createElement('span'); fill.style.width = a.total ? `${v / a.total * 100}%` : '0'; fill.style.background = colorOf(p);
      bar.appendChild(fill);
      const pct = document.createElement('span'); pct.textContent = a.total ? `${fmtPct(v / a.total)} z celku` : '';
      share.append(bar, pct);
      const list = document.createElement('ul'); list.className = 'person-top';
      Object.entries(a.personClients[p] || {}).filter(([, h]) => Math.abs(h) > 1e-9).sort((x, y) => y[1] - x[1]).slice(0, 3).forEach(([c, h]) => {
        const li = document.createElement('li');
        const cn = document.createElement('span'); cn.textContent = c;
        const ch = document.createElement('span'); ch.className = 'num'; ch.textContent = `${fmtH(h)} h`;
        li.append(cn, ch); list.appendChild(li);
      });
      card.append(head, big, share, list);
      el.appendChild(card);
    }
  }

  function renderJobsTable(a) {
    const el = $('#cJobsBody');
    const people = dash.split ? a.people : [];
    const k = dash.sort.key, dir = dash.sort.dir;
    const val = (j) => k === 'total' ? j.total : k === 'client' ? j.client : k === 'name' ? j.name : k === 'status' ? j.status : (j.per[k] || 0);
    const jobs = a.jobs.slice().sort((x, y) => {
      const vx = val(x), vy = val(y);
      const c = typeof vx === 'string' ? vx.localeCompare(vy, 'cs') : vx - vy;
      return c * dir || y.total - x.total;
    });
    $('#cJobsSub').textContent = `${jobs.length} ${jobs.length === 1 ? 'zakázka' : (jobs.length >= 2 && jobs.length <= 4 ? 'zakázky' : 'zakázek')}`;
    if (!jobs.length) { el.innerHTML = '<div class="viz-empty">Za období nejsou žádné hodiny.</div>'; return; }
    const th = (key, label, num, color) => {
      const arrow = k === key ? (dir < 0 ? ' ↓' : ' ↑') : '';
      return `<th class="${num ? 'num ' : ''}sortable${k === key ? ' is-sorted' : ''}" data-sort="${esc(key)}" tabindex="0">${color ? `<span class="key-line" style="background:${color}"></span>` : ''}${esc(label)}${arrow}</th>`;
    };
    let h = '<div class="viz-table-wrap"><table class="viz-table"><thead><tr>' +
      th('client', 'Klient') + th('name', 'Zakázka') + th('status', 'Stav');
    people.forEach(p => { h += th(p, p, true, colorOf(p)); });
    h += th('total', 'Celkem', true) + '</tr></thead><tbody>';
    const tone = (s) => { const t = (s || '').toLowerCase(); return t.includes('nov') ? 'nova' : (t.includes('pro') || t.includes('běh')) ? 'probiha' : t.includes('hot') ? 'hotovo' : ''; };
    for (const j of jobs) {
      h += `<tr><td class="muted">${esc(j.client)}</td><td class="strong">${esc(j.name)}</td>` +
        `<td><span class="status-dot tone-${tone(j.status)}"></span>${esc(j.status || '–')}</td>`;
      people.forEach(p => { h += `<td class="num">${j.per[p] ? fmtH(j.per[p]) : '<span class="muted">–</span>'}</td>`; });
      h += `<td class="num strong">${fmtH(j.total)}</td></tr>`;
    }
    h += `</tbody><tfoot><tr><td colspan="3">Celkem</td>`;
    people.forEach(p => { h += `<td class="num">${fmtH(a.byPerson[p] || 0)}</td>`; });
    h += `<td class="num">${fmtH(a.total)}</td></tr></tfoot></table></div>`;
    el.innerHTML = h;
    $$('th.sortable', el).forEach(t => {
      const go = () => {
        const key = t.dataset.sort;
        if (dash.sort.key === key) dash.sort.dir *= -1;
        else dash.sort = { key, dir: ['client', 'name', 'status'].includes(key) ? 1 : -1 };
        renderJobsTable(dash.agg);
      };
      t.addEventListener('click', go);
      t.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    });
  }

  /* ---------------- filtry ---------------- */
  function fillSelect(sel, opts, value) {
    sel.innerHTML = opts.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
    sel.value = opts.some(([v]) => v === value) ? value : 'ALL';
    return sel.value;
  }
  function buildFilters() {
    dash.client = fillSelect($('#dClient'), [['ALL', 'Všichni klienti'], ...state.clients.map(c => [String(c.id), c.name])], dash.client);
    const jobs = state.jobs.filter(j => dash.client === 'ALL' || String(j.client_id) === dash.client)
      .slice().sort((x, y) => x.name.localeCompare(y.name, 'cs'));
    dash.job = fillSelect($('#dJob'), [['ALL', 'Všechny zakázky'], ...jobs.map(j => [String(j.id), dash.client === 'ALL' ? `${j.name} · ${j.client}` : j.name])], dash.job);
    const names = [...new Set([...KNOWN, ...dash.names])];
    dash.grafik = fillSelect($('#dGrafik'), [['ALL', 'Celkem'], ...names.map(n => [n, `Grafik: ${n}`])], dash.grafik);
    dash.status = fillSelect($('#dStatus'), [['ALL', 'Všechny stavy'], ...state.statuses.map(s => [String(s.id), s.label])], dash.status);
  }
  function setFilter(key, value) {
    dash[key] = value;
    if (key === 'client') dash.job = 'ALL';
    buildFilters();
    dash.agg = aggregate();
    renderAll();
  }

  async function refresh() {
    if (!(await waitForApp())) return;
    const box = $('#dashboard');
    box.classList.add('is-loading');
    $('#dPeriodLabel').textContent = periodLabel();
    try {
      await loadData();
      dash.agg = aggregate();
      buildFilters();
      renderAll();
    } catch (e) {
      if (typeof showErr === 'function') showErr(e.message || e);
    } finally {
      box.classList.remove('is-loading');
    }
  }

  /* ---------------- export ---------------- */
  async function exportDash() {
    const a = dash.agg; if (!a || typeof ExcelJS === 'undefined') return;
    const wb = new ExcelJS.Workbook();
    const people = a.people;
    const filt = [
      ['Období', periodLabel()],
      ['Klient', $('#dClient').selectedOptions[0]?.text || ''],
      ['Zakázka', $('#dJob').selectedOptions[0]?.text || ''],
      ['Grafik', $('#dGrafik').selectedOptions[0]?.text || ''],
      ['Stav', $('#dStatus').selectedOptions[0]?.text || ''],
    ];
    const ws = wb.addWorksheet('Zakázky');
    filt.forEach(r => ws.addRow(r));
    ws.addRow([]);
    const hr = ws.addRow(['Klient', 'Zakázka', 'Stav', ...people, 'Celkem']); hr.font = { bold: true };
    a.jobs.slice().sort((x, y) => y.total - x.total).forEach(j => {
      const r = ws.addRow([j.client, j.name, j.status, ...people.map(p => j.per[p] || 0), j.total]);
      for (let i = 4; i <= 4 + people.length; i++) r.getCell(i).numFmt = '0.##';
    });
    const tr = ws.addRow(['', 'Celkem', '', ...people.map(p => a.byPerson[p] || 0), a.total]); tr.font = { bold: true };
    ws.columns = [{ width: 24 }, { width: 40 }, { width: 14 }, ...people.map(() => ({ width: 12 })), { width: 12 }];

    const ws2 = wb.addWorksheet('Grafici');
    ws2.addRow(['Grafik', 'Hodiny', 'Podíl']).font = { bold: true };
    people.forEach(p => { const r = ws2.addRow([p, a.byPerson[p], a.total ? a.byPerson[p] / a.total : 0]); r.getCell(3).numFmt = '0%'; });
    ws2.columns = [{ width: 18 }, { width: 12 }, { width: 10 }];

    const ws3 = wb.addWorksheet('V čase');
    ws3.addRow(['Období', ...people, 'Celkem']).font = { bold: true };
    a.buckets.forEach(b => ws3.addRow([b.full, ...people.map(p => b.values[p] || 0), b.total]));
    ws3.columns = [{ width: 30 }, ...people.map(() => ({ width: 12 })), { width: 12 }];

    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const safe = periodLabel().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9._ -]/g, '').replace(/\s+/g, '_');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob); link.download = `Prehled_${safe}.xlsx`; link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 2500);
  }

  /* ---------------- pohledy a režim správce ---------------- */
  const isAdmin = () => localStorage.getItem(ADMIN_KEY) === '1';
  function setView(v) {
    if (v === 'dash' && !isAdmin()) v = 'report';
    const dashOn = v === 'dash';
    root.classList.toggle('view-dash', dashOn);
    $('#dashboard').hidden = !dashOn;
    $('#navReport')?.classList.toggle('is-active', !dashOn);
    $('#navDashboard')?.classList.toggle('is-active', dashOn);
    $('.tb-title').textContent = dashOn ? 'Přehledy' : 'Výkaz práce';
    document.title = dashOn ? 'Přehledy – Výkaz práce' : 'Výkaz práce';
    localStorage.setItem(VIEW_KEY, v);
    hideTip();
    if (dashOn) refresh();
    else requestAnimationFrame(() => window.alignFooterBubbles && window.alignFooterBubbles());
  }
  function setAdmin(on) {
    localStorage.setItem(ADMIN_KEY, on ? '1' : '0');
    root.classList.toggle('admin-mode', on);
    if (!on && root.classList.contains('view-dash')) setView('report');
  }

  function init() {
    const box = $('#dashboard'); if (!box) return;
    // segmented: období
    $('#dPeriod').innerHTML = PERIODS.map(([p, l]) => `<button type="button" data-p="${p}">${l}</button>`).join('');
    $('#dPeriod').addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      dash.period = b.dataset.p; localStorage.setItem('vp.dash.period', dash.period);
      dash.anchor = new Date(); refresh();
    });
    $('#dPrev').addEventListener('click', () => shiftPeriod(-1));
    $('#dNext').addEventListener('click', () => shiftPeriod(1));
    $('#dPeriodLabel').addEventListener('click', () => { dash.anchor = new Date(); refresh(); });
    $('#dTimeView').addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      dash.timeView = b.dataset.v; renderAll();
    });
    $('#dClient').addEventListener('change', (e) => setFilter('client', e.target.value));
    $('#dJob').addEventListener('change', (e) => setFilter('job', e.target.value));
    $('#dGrafik').addEventListener('change', (e) => setFilter('grafik', e.target.value));
    $('#dStatus').addEventListener('change', (e) => setFilter('status', e.target.value));
    $('#dReset').addEventListener('click', () => { dash.client = dash.job = dash.grafik = dash.status = 'ALL'; buildFilters(); dash.agg = aggregate(); renderAll(); });
    $('#dExport').addEventListener('click', exportDash);

    // překreslit grafy při změně šířky
    let raf = 0;
    new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => { if (!box.hidden && dash.agg && dash.timeView === 'chart') drawColumns($('#cTimeBody'), dash.agg); });
    }).observe(box);

    // navigace
    $('#navDashboard')?.addEventListener('click', () => { setView('dash'); root.classList.remove('sb-mobile-open'); });
    $('#navReport')?.addEventListener('click', () => setView('report'));

    // přepínač v účtu
    const tg = $('#adminModeToggle');
    if (tg) {
      tg.checked = isAdmin();
      tg.addEventListener('change', () => setAdmin(tg.checked));
    }
    $('#btnUserMenu')?.addEventListener('click', () => { if (tg) tg.checked = isAdmin(); });

    root.classList.toggle('admin-mode', isAdmin());
    if (isAdmin() && localStorage.getItem(VIEW_KEY) === 'dash') setView('dash');
  }

  window.Dashboard = { setView, refresh, setAdmin };
  init();
})();
