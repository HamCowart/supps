/* The deeper screens: Stats, More, Symptoms, Lab results, Trials, Cost, and arranging Today.
   app.js owns the data and hands over what these need (A). */
import * as C from './core.js';
import * as H from './health.js';
import * as P from './plan.js';
import { $, $$, esc, ic, toast, sheet, closeSheet, dialog, confirmBox, barChart, lanes, bindLanes, bindRead, selPill, sparkline } from './ui.js';
const { fmtNum, plural, dayKey, DAY, NUTRIENTS, formWord } = C;

export function makePages(A) {
  const S = () => A.S, byId = id => A.byId(id);
  let days = 30, sec = 'over', cat = 'all', ingSort = 'dv', group = '', all = false;
  const RANGES = [[7, '7 days'], [30, '30 days'], [90, '90 days'], [365, '1 year'], [0, 'All time']];
  const shortDate = ts => C.fmtDate(ts, { year: false });
  const localInput = ts => { const d = new Date(ts); return `${dayKey(ts)}T${C.pad(d.getHours())}:${C.pad(d.getMinutes())}`; };
  const empty = (icon, title, text, btn = '') => `<div class="empty"><div class="art">${ic(icon)}</div><h2>${title}</h2><p>${text}</p>${btn}</div>`;
  const cut = (list, n = 10) => (all || list.length <= n + 2 ? list : list.slice(0, n));
  const moreBtn = (list, n = 10) => (cut(list, n).length < list.length ? `<button class="link show" id="st-all">Show all ${list.length}</button>` : '');

  /* ============================================================== STATS */
  const SECS = [['over', 'Overview'], ['ing', 'Ingredients'], ['prod', 'Products'], ['feel', 'Feel']];
  function renderStats() {
    const s = S(), only = group && H.myGroups(s).includes(group) ? H.inGroup(s, group) : (group = '', null);
    const scoped = sec === 'ing' || sec === 'prod';
    const st = C.computeStats(s, { days, only: scoped ? only : null });
    A.header('Stats', s.logs.length || s.checkins.length ? `${shortDate(st.from)} – ${shortDate(st.to)}` : '',
      `${selPill('st-r', RANGES, days, 'Time range')}<button class="ibtn" id="b-share" aria-label="Share and export">${ic('share')}</button>`);
    $('#b-share').onclick = () => A.openShare(days);
    $('#st-r').onchange = e => { days = +e.target.value; renderStats(); };
    const v = $('#view');
    if (!s.logs.length && !s.checkins.length && !s.symptoms.length) { v.innerHTML = empty('stats', 'No data yet', 'Log your supplements for a few days and your daily averages show up here.'); return; }
    v.innerHTML = A.demoBanner() + `<div class="seg" id="st-sec" role="tablist">${SECS.map(([k, l]) => `<button data-sec="${k}" class="${k === sec ? 'on' : ''}" role="tab" aria-selected="${k === sec}">${l}</button>`).join('')}</div>`
      + ({ over: overview, ing: ingredients, prod: products, feel })[sec](st);
    A.bindBanner();
    $('#st-sec').onclick = e => { const b = e.target.closest('[data-sec]'); if (b) { sec = b.dataset.sec; all = false; $('#view').scrollTop = 0; renderStats(); } };
    $$('[data-k]', v).forEach(r => r.onclick = () => ingDetail(st, st.ings.find(i => i.k === r.dataset.k)));
    const on = (id, fn) => { const b = $('#' + id); if (b) b.onclick = fn; };
    on('b-cmp', () => patterns(st)); on('b-any', () => compareAny(st)); on('b-per', () => comparePeriods()); on('b-feel2', () => A.openCheckin()); on('b-sym', () => A.go('symptoms'));
    on('st-all', () => { all = true; const y = v.scrollTop; renderStats(); v.scrollTop = y; });
    $$('[data-cat]', v).forEach(b => b.onclick = () => { cat = b.dataset.cat; all = false; const x = $('.chips', v).scrollLeft; renderStats(); $('.chips', $('#view')).scrollLeft = x; });
    if ($('#st-sort')) $('#st-sort').onchange = e => { ingSort = e.target.value; renderStats(); };
    if ($('#st-grp')) $('#st-grp').onchange = e => { group = e.target.value; all = false; renderStats(); };
    const box = $('.read', v); if (box) bindRead(box, st.days, i => `${shortDate(C.parseDayKey(st.days[i]))}: ${plural(st.unitsPerDay[i], 'unit')}`);
  }
  const tools = () => `<div class="menu"><button id="b-any"><span class="ic">${ic('stats')}</span><span><b>Compare anything</b><small>Put up to 3 things on one timeline</small></span>${ic('right', 'go')}</button>
    <button id="b-per"><span class="ic">${ic('history')}</span><span><b>Compare two periods</b><small>This month and last, or around a date</small></span>${ic('right', 'go')}</button></div>`;
  function overview(st) {
    const ul = st.ings.filter(i => i.overUL), avg = st.unitsPerDay.reduce((a, b) => a + b, 0) / st.N;
    return `<div class="kpis three">
        <div class="kpi"><b>${st.daysLogged}<span class="of">/${st.N}</span></b><span>days logged</span></div>
        <div class="kpi"><b>${fmtNum(avg, 1)}</b><span>units a day</span></div>
        <div class="kpi"><b>${st.streak}</b><span>day streak</span></div></div>
      ${ul.length ? `<div class="notice"><b>Above the adult upper limit</b>${ul.map(i => { const r = NUTRIENTS[i.key]; return `<button class="ulr" data-k="${esc(i.k)}"><span>${esc(i.key)}<small>limit ${fmtNum(r.ul)} ${esc(r.unit)}, highest day ${esc(C.fmtAmount(i.max, i.unit))}</small></span><span>${plural(i.ulDays, 'day')}</span></button>`; }).join('')}<p class="tiny">From supplements alone. Worth reviewing with your provider.</p></div>` : ''}
      ${st.logs.length ? `<div class="card"><h3><span>Units per day</span><span class="tiny rd"></span></h3><div class="read">${barChart(st.unitsPerDay, { h: 58, labels: [shortDate(st.from), shortDate(st.to)] })}</div></div>` : ''}
      ${tools()}`;
  }
  const groupPill = () => { const gs = H.myGroups(S()); return gs.length ? selPill('st-grp', [['', 'All supplements'], ...gs.map(g => [g, g])], group, 'Your groups') : ''; };
  function ingredients(st) {
    const gs = H.ingredientGroups(st.ings);
    if (cat !== 'all' && !gs.some(g => g.g === cat)) cat = 'all';
    const g = gs.find(x => x.g === cat), list = H.sortIngs(cat === 'all' ? st.ings : st.ings.filter(i => H.groupOf(i) === cat), ingSort);
    const total = g && g.g !== 'macro' && g.weight > 0 ? `${H.fmtWeight(g.weight)} a day in total${g.unweighed ? `, plus ${g.unweighed} measured in other units` : ''}` : g ? '' : 'Average per day';
    return `<div class="chips tight" role="toolbar" aria-label="Ingredient groups"><button class="chip ${cat === 'all' ? 'on' : ''}" data-cat="all">All ${st.ings.length}</button>${gs.map(x => `<button class="chip ${cat === x.g ? 'on' : ''}" data-cat="${x.g}">${x.name} ${x.n}</button>`).join('')}</div>
      <div class="tools">${selPill('st-sort', H.ING_SORTS, ingSort, 'Sort by')}${groupPill()}</div>
      <div class="card"><h3><span>${total}</span><span class="tiny">% Daily Value</span></h3>
      ${cut(list).map(i => `<button class="ing" data-k="${esc(i.k)}"><span class="n">${esc(i.key)}${i.overUL ? '<span class="flag">UL</span>' : ''}</span><span class="v">${esc(C.fmtAmount(i.avg, i.unit))}</span>${i.dvPct != null
        ? `<span class="p">${fmtNum(i.dvPct, 0)}%</span><span class="bar"><i class="${i.overUL ? 'over' : ''}" style="width:${Math.max(2, Math.min(100, i.dvPct))}%"></i></span>` : `<span class="p">–</span><span class="nb">${ingSort === 'taken' ? `${i.daysTaken} of ${st.N} days` : ''}</span>`}</button>`).join('') || `<p class="muted small">${group ? 'Nothing from this group was logged in this period.' : 'Your supplements have no ingredient amounts yet. Add them under Supplements.'}</p>`}
      ${moreBtn(list)}</div>`;
  }
  function products(st) {
    const ov = C.insights(S(), st).filter(x => x.kind === 'overlap'), list = st.supps.filter(x => byId(x.sid));
    const row = (name, right, pct) => `<div class="adh"><span><b>${esc(name)}</b></span><span class="r">${right}</span><div class="bar"><i style="width:${Math.round(pct * 100)}%"></i></div></div>`;
    return `${H.myGroups(S()).length ? `<div class="tools">${groupPill()}</div>` : ''}
      ${!group && st.meds.length ? `<div class="card med"><h3><span>Medications</span><span class="tiny">days logged</span></h3>${st.meds.map(x => row(byId(x.sid).name, `${x.daysTaken}/${st.N} · ${plural(x.doses, 'dose')}`, x.daysTaken / st.N)).join('')}</div>` : ''}
      <div class="card"><h3><span>Supplements</span><span class="tiny">days taken</span></h3>
      ${cut(list).map(su => { const s = byId(su.sid); return row(s.name, `${su.daysTaken}/${st.N} · ${fmtNum(su.avgOnDays, 1)} ${esc(formWord(s.form, su.avgOnDays))}`, su.adherence); }).join('') || '<p class="muted small">Nothing logged in this period.</p>'}${moreBtn(list)}</div>
      ${ov.length ? `<details class="card fold"><summary>${plural(ov.length, 'ingredient')} from more than one product</summary>${ov.map(x => `<div class="small">${esc(x.text)}</div>`).join('')}</details>` : ''}`;
  }
  function feel(st) {
    const ms = C.metricsOf(S()), sy = H.symptomSummary(S(), st.from, st.to);
    const rows = ms.map(m => { const d = C.dailyMetric(st.checks, st.days, m.k), xs = d.filter(x => x != null); return xs.length ? `<div class="ck"><span>${esc(m.l)}</span>${sparkline(d)}<b>${fmtNum(xs.reduce((a, b) => a + b, 0) / xs.length, 1)}</b></div>` : ''; }).join('');
    return `<div class="card"><h3><span>Your ratings</span>${rows ? `<span class="tiny">average of 1–5</span>` : ''}</h3>${rows ? `${rows}<button class="btn sec sm wide" id="b-cmp">Compare with what you took</button>`
      : `<p class="small muted" style="margin:0 0 10px">Rate energy, mood, sleep and more, then see how you felt alongside what you took.</p><button class="btn sec sm wide" id="b-feel2">${ic('smile')}Add a check-in</button>`}</div>
      <div class="menu"><button id="b-sym"><span class="ic">${ic('heart')}</span><span><b>Symptoms</b><small>${sy.length ? esc(sy.slice(0, 2).map(x => `${x.name}, ${plural(x.days, 'day')}`).join(' · ')) : 'None logged in this period'}</small></span>${ic('right', 'go')}</button></div>${tools()}`;
  }
  function ingDetail(st, i) {
    if (!i) return;
    const r = NUTRIENTS[i.key], base = r && i.fam === 'mass' ? x => (x ? x / C.inUnit(1, r.unit) : null) : () => null;
    const dv = base(r && r.dv), ul = base(r && r.ul);
    const names = [...new Set(st.logs.flatMap(l => l.items.map(it => byId(it.s)).filter(Boolean)).flatMap(s => { const l = C.ingList(s), comp = C.compoundRows(l); return l.filter(x => C.ingKey(x, comp) === i.key).map(x => x.name); }))];
    sheet(i.key, `
      <div class="kpis three">
        <div class="kpi"><b class="s">${esc(C.fmtAmount(i.avg, i.unit))}</b><span>average a day</span></div>
        <div class="kpi"><b class="s">${esc(C.fmtAmount(i.avgTaken, i.unit))}</b><span>on days taken (${i.daysTaken})</span></div>
        <div class="kpi"><b class="s">${esc(C.fmtAmount(i.max, i.unit))}</b><span>highest day</span></div></div>
      <div class="card"><h3><span>Per day</span><span class="tiny rd">${[dv ? 'dashed = Daily Value' : '', ul ? 'orange = upper limit' : ''].filter(Boolean).join(', ')}</span></h3><div class="read">${barChart(i.perDay, { labels: [shortDate(st.from), shortDate(st.to)], ref: dv, ul, warnAbove: ul })}</div></div>
      <div class="card"><h3>Where it comes from</h3>${i.sources.map(x => `<div class="src"><span>${esc(byId(x.sid)?.name || '(removed)')}</span><span class="muted">${fmtNum(x.pct, 0)}%</span><div class="bar"><i style="width:${x.pct}%"></i></div></div>`).join('')}
        ${names.length ? `<p class="tiny muted" style="margin:8px 0 0">On labels as: ${esc(names.join('; '))}</p>` : ''}</div>
      <div class="card"><h3>Reference for adults</h3>
        ${r ? `<div class="kv"><span>Daily Value (DV)</span><span>${r.dv ? `${fmtNum(r.dv)} ${esc(r.unit)}${i.dvPct != null ? ` · you average ${fmtNum(i.dvPct, 0)}%` : ''}` : 'none'}</span></div>
        <div class="kv"><span>Upper limit (UL)</span><span>${r.ul ? `${fmtNum(r.ul)} ${esc(r.unit)}${i.ulPct != null ? ` · highest day ${fmtNum(i.ulPct, 0)}%` : ''}` : 'none set'}</span></div>
        ${i.overUL ? `<div class="kv"><span>Days above UL</span><span class="warnt">${i.ulDays} of ${st.N}</span></div>` : ''}
        ${r.ulNote ? `<p class="tiny muted" style="margin:8px 0 0">${esc(r.ulNote)}</p>` : ''}` : '<p class="small muted" style="margin:0">No official daily value or upper limit for this ingredient.</p>'}
        <p class="tiny muted" style="margin:8px 0 0">${esc(C.REF_SOURCE)} Counts supplements only, not food.</p></div>`, {
      onMount: sh => bindRead($('.read', sh), st.days, n => `${shortDate(C.parseDayKey(st.days[n]))}: ${C.fmtAmount(i.perDay[n], i.unit)}`),
    });
  }
  const CAUTION = 'This shows patterns, not cause and effect. Sleep, stress, food and other changes matter too.';
  function patterns(st) {
    const rows = C.compareMetrics(S(), st);
    const tone = d => (d > 0.05 ? 'var(--good)' : d < -0.05 ? 'var(--warn)' : 'inherit');
    sheet('Ratings and what you took', `<p class="small muted" style="margin-top:0">Average rating on days you took each supplement and days you didn’t, and before and after you started one. ${CAUTION}</p>
      <div class="card">${rows.slice(0, 30).map(r => `<div class="kv"><span><b>${esc(r.name)}</b><br><span class="small muted">${esc(r.metric.l)} · ${r.type === 'with' ? 'days taken, days not' : `3 weeks after and before starting (${esc(shortDate(r.since))})`}</span></span>
        <span style="white-space:nowrap"><b style="color:${tone(r.d)}">${fmtNum(r.a, 1)}</b> vs ${fmtNum(r.b, 1)}<br><span class="tiny muted">${r.na} vs ${r.nb} ratings</span></span></div>`).join('') || '<p class="small muted" style="margin:0">Not enough check-ins yet. It needs at least 3 ratings on each side, so check back in a week or two.</p>'}</div>`);
  }

  /* ---------- compare anything ---------- */
  let picks = [];
  function compareAny(st) {
    const list = H.comparables(S(), st), has = id => list.some(x => x.id === id);
    picks = picks.filter(has).slice(0, 3);
    if (!picks.length) { // a useful first view: the most taken product beside the first rating
      const a = list.find(x => x.id[0] === 's'), b = list.find(x => x.id[0] === 'm') || list.find(x => x.id[0] === 's' && x !== a);
      picks = [a, b].filter(Boolean).map(x => x.id);
    }
    const kinds = [...new Set(list.map(x => x.kind))];
    const opts = (cur, none) => `${none ? '<option value="">Add another…</option>' : ''}${kinds.map(k => `<optgroup label="${k}">${list.filter(x => x.kind === k).map(x => `<option value="${esc(x.id)}" ${x.id === cur ? 'selected' : ''} ${picks.includes(x.id) && x.id !== cur ? 'disabled' : ''}>${esc(x.name)}</option>`).join('')}</optgroup>`).join('')}`;
    const draw = () => {
      const sr = picks.map(id => H.series(S(), st, id)).filter(Boolean), weekly = st.N > 92;
      let ds = st.days, view = sr;
      if (weekly) { view = sr.map(x => { const b = H.bucket(x.vals, st.days); ds = b.days; return { ...x, vals: b.vals }; }); }
      const pair = [], intakes = sr.filter(x => x.intake), others = sr.filter(x => !x.intake && !x.lab);
      for (const a of intakes) for (const b of others) { const r = H.withWithout(a, b), f = v => (b.symptom ? `${fmtNum(v * 100, 0)}%` : fmtNum(v, 1)); if (r) pair.push(`<div class="kv"><span>${esc(b.name)}${b.symptom ? ' <span class="muted small">(share of days)</span>' : ''}<br><span class="muted small">and ${esc(a.name)}</span></span><span><b>${f(r.a)}</b> <span class="muted small">with</span><br><b>${f(r.b)}</b> <span class="muted small">without</span></span></div>`); }
      const cell = (x, i) => (x.vals[i] == null ? '' : fmtNum(x.vals[i], 1));
      sheet('Compare', `<div class="picks">${picks.map((id, n) => `<div class="pk"><i class="key k${n}"></i><select class="in" data-p="${n}" aria-label="Item ${n + 1}">${opts(id)}</select>${picks.length > 1 ? `<button class="x" data-rm="${n}" aria-label="Remove">×</button>` : ''}</div>`).join('')}
          ${picks.length < 3 && picks.length < list.length ? `<div class="pk"><i class="key"></i><select class="in ghost" data-p="${picks.length}" aria-label="Add another">${opts('', true)}</select></div>` : ''}</div>
        <div class="card">${lanes(view, ds, { weekly })}</div>
        ${pair.length ? `<div class="card"><h3>Days with it and days without</h3>${pair.join('')}</div>` : ''}
        <p class="tiny muted" style="margin:0 4px 10px">Touch the chart to read a day. Each row has its own scale. ${CAUTION}</p>
        <details class="more"><summary>Show the numbers</summary><div class="card tbl"><table><tr><th>${weekly ? 'Week of' : 'Day'}</th>${view.map(x => `<th>${esc(x.name)}</th>`).join('')}</tr>${ds.map((d, i) => `<tr><td>${shortDate(C.parseDayKey(d))}</td>${view.map(x => `<td>${cell(x, i)}</td>`).join('')}</tr>`).reverse().join('')}</table></div></details>`, {
        onMount: sh => {
          bindLanes(sh, view, ds, i => (weekly ? 'Week of ' : '') + shortDate(C.parseDayKey(ds[i])));
          $$('[data-p]', sh).forEach(x => x.onchange = () => { if (x.value) picks[+x.dataset.p] = x.value; draw(); });
          $$('[data-rm]', sh).forEach(b => b.onclick = () => { picks.splice(+b.dataset.rm, 1); draw(); });
        },
      });
    };
    if (!list.length) return toast('Log something first');
    draw();
  }

  /* ---------- compare two periods ---------- */
  let per = '30', perDate = null;
  function comparePeriods() {
    const pre = H.periodPresets(), p = per === 'date' ? H.aroundDate(perDate || C.addDays(C.startOfDay(Date.now()), -14)) : pre.find(x => x.k === per);
    const c = H.comparePeriods(S(), p.a, p.b), arrow = n => (n === Infinity ? 'new' : n === -100 ? 'stopped' : Math.abs(n) < 5 ? 'same' : `${n > 0 ? '+' : '−'}${fmtNum(Math.abs(n), 0)}%`);
    const ings = c.ings.filter(i => arrow(i.change) !== 'same'), same = c.ings.length - ings.length, few = ings.slice(0, 8);
    const num = (v, u) => fmtNum(C.inUnit(v, u), 1);
    const line = (n, a, b, d = '') => `<tr><td>${esc(n)}</td><td>${a}</td><td>${b}</td><td class="muted">${d}</td></tr>`;
    const head = (t, d = '') => `<tr><th>${t}</th><th>${esc(p.a.label.replace(/^The \d+ days before$/, 'Before'))}</th><th>${esc(p.b.label)}</th><th>${d}</th></tr>`;
    const ingRow = i => line(i.key, num(i.a, i.unit), `${num(i.b, i.unit)} ${esc(i.unit)}`, arrow(i.change));
    sheet('Compare two periods', `<select class="in" id="cp-k" aria-label="Periods">${pre.map(x => `<option value="${x.k}" ${x.k === per ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}<option value="date" ${per === 'date' ? 'selected' : ''}>Before and after a date…</option></select>
      ${per === 'date' ? `<label class="f">What changed on</label><input class="in" type="date" id="cp-d" value="${dayKey(p.b.from)}" max="${dayKey(Date.now())}">` : ''}
      <p class="tiny muted" style="margin:8px 4px 10px">${shortDate(p.a.from)} – ${shortDate(p.a.to)}, then ${shortDate(p.b.from)} – ${shortDate(p.b.to)}. Averages per day.</p>
      ${!c.ok ? '<div class="card small muted">There’s nothing logged in one of these periods, so there’s nothing to compare yet.</div>' : `
      <div class="card tbl"><table>${head('Days logged')}${line('Supplements', `${c.A.daysLogged}/${c.A.N}`, `${c.B.daysLogged}/${c.B.N}`)}
        ${c.feel.length ? head('How you felt') + c.feel.map(f => line(f.m.l + (f.m.low ? ' (lower is better)' : ''), f.a == null ? '–' : fmtNum(f.a, 1), f.b == null ? '–' : fmtNum(f.b, 1))).join('') : ''}
        ${c.symptoms.length ? head('Days with symptoms') + c.symptoms.slice(0, 6).map(y => line(y.name, y.a, y.b)).join('') : ''}</table></div>
      <div class="card tbl"><table>${head('Ingredients', 'Change')}${few.map(ingRow).join('')}</table>${ings.length > few.length ? `<details class="more"><summary>${ings.length - few.length} more</summary><table>${ings.slice(8).map(ingRow).join('')}</table></details>` : ''}
        <p class="tiny muted" style="margin:8px 0 0">${ings.length ? (same ? `${plural(same, 'other')} stayed about the same.` : '') : 'Every ingredient stayed about the same.'}</p></div>
      <p class="tiny muted" style="margin:0 4px">${CAUTION}</p>`}`, {
      onMount: () => {
        $('#cp-k').onchange = e => { per = e.target.value; comparePeriods(); };
        if ($('#cp-d')) $('#cp-d').onchange = e => { if (e.target.value) { perDate = C.parseDayKey(e.target.value); comparePeriods(); } };
      },
    });
  }

  /* ============================================================== MORE */
  function renderMore() {
    const s = S(), v = $('#view'); A.header('More');
    const on = s.trials.filter(t => H.trialState(t).state === 'on').length, low = H.reorderList(s).length, lab = H.labGroups(s)[0], sym = H.symptomSummary(s)[0];
    const it = (id, icon, name, sub) => `<button data-go="${id}"><span class="ic">${ic(icon)}</span><b>${name}</b><small>${sub}</small>${ic('right', 'go')}</button>`;
    const due = s.trials.some(t => H.trialState(t).state === 'done' && !t.seen);
    v.innerHTML = A.backupBanner() + `<div class="sec-h first"><span>Health</span></div><div class="menu slim">
        ${it('history', 'history', 'History', 'Calendar')}
        ${it('symptoms', 'heart', 'Symptoms', sym ? esc(sym.name) : '')}
        ${it('labs', 'flask', 'Lab results', lab ? esc(shortDate(lab.last.ts)) : '')}
        ${it('trials', 'trial', 'Trials', due ? '<span class="warnt">Summary ready</span>' : on ? `${on} running` : '')}</div>
      <div class="sec-h"><span>Supplements</span></div><div class="menu slim">
        ${it('routines', 'repeat', 'Routines and reminders', s.routines.length || '')}
        ${it('cost', 'cart', 'Cost and reorder', low ? `<span class="warnt">${low} running low</span>` : '')}
        ${it('arrange', 'sort', 'Arrange Today', '')}</div>
      <div class="sec-h"><span>App</span></div><div class="menu slim">
        ${it('share', 'share', 'Share and back up', s.settings.lastBackup ? `Backed up ${esc(A.fmtDay(s.settings.lastBackup).replace(/^[TY]/, x => x.toLowerCase()).replace(/^\w+, /, ''))}` : s.logs.length ? '<span class="warnt">Never backed up</span>' : '')}
        ${it('text', 'text', 'Text size', ['Standard', 'Large', 'Extra large'][s.settings.text || 0])}
        ${it('help', 'info', 'How Supps works', '')}</div>`;
    A.bindBanner();
    const acts = { routines: A.routinesSheet, arrange, share: () => A.openShare(), text: textSize, help };
    $$('[data-go]', v).forEach(b => b.onclick = () => (acts[b.dataset.go] ? acts[b.dataset.go]() : A.go(b.dataset.go)));
  }
  function textSize() {
    const s = S();
    sheet('Text size', `<div class="menu">${['Standard', 'Large', 'Extra large'].map((l, i) => `<button data-z="${i}"><span><b style="font-size:${16 + i * 3}px">${l}</b></span>${(s.settings.text || 0) === i ? ic('check', 'go on') : ''}</button>`).join('')}</div>`, {
      onMount: sh => $$('[data-z]', sh).forEach(b => b.onclick = () => { s.settings.text = +b.dataset.z; A.save(); A.applyText(); A.render(); textSize(); }),
    });
  }
  function help() {
    const st = (n, t, d) => `<div class="tour"><i>${n}</i><div><b>${t}</b><p>${d}</p></div></div>`;
    sheet('How Supps works', `<div class="card">${st(1, 'Add what you take', 'Supplements › Add. Point your iPhone at the label, or type it in.')}
      ${st(2, 'Log it on Today', 'Tap a name or +, then Log. Save your usual set as a routine and log it all with one tap.')}
      ${st(3, 'See what it adds up to', 'Stats shows your daily average of every ingredient, and lets you compare anything.')}</div>
      <div class="card">${st(ic('smile'), 'Feel', 'Rate your day or log a symptom from the Feel button on Today.')}
      ${st(ic('trial'), 'Trials', 'More › Trials. Change one thing for a few weeks and compare it with the weeks before.')}
      ${st(ic('share'), 'Share', 'More › Share and back up makes a PDF for your provider. Your data stays on this phone unless you share it, so save a backup now and then.')}</div>`, { foot: '<button class="btn" id="hp-ok">Got it</button>', onMount: () => { $('#hp-ok').onclick = closeSheet; } });
  }

  /* ---------- arrange Today ---------- */
  function arrange() {
    const s = S();
    const cur = C.quickOrder(s).order.slice();
    const auto = () => s.settings.order !== 'mine';
    const row = x => `<div class="row arr ${x.offToday ? 'off' : ''}" data-id="${esc(x.id)}">${A.avatar(x)}<div class="main"><div class="nm">${esc(x.name)}</div></div><button class="eye" data-eye role="switch" aria-checked="${!x.offToday}" aria-label="Show ${esc(x.name)} on Today">${ic(x.offToday ? 'eyeoff' : 'eye')}</button><button class="grip" data-grip aria-label="Move ${esc(x.name)}. Use the arrow keys.">${ic('grip')}</button></div>`;
    if (!cur.length) return toast('Add a supplement first');
    sheet('Arrange Today', `<div class="seg" id="ar-m"><button data-m="auto" class="${auto() ? 'on' : ''}">Usual time first</button><button data-m="mine" class="${auto() ? '' : 'on'}">My order</button></div>
      <p class="tiny muted" style="margin:0 4px 10px">Drag to set your own order. Tap the eye to tuck an item under “Show more” on Today.</p><div class="list" id="ar-l">${cur.map(row).join('')}</div>`, {
      foot: '<button class="btn" id="ar-ok">Done</button>',
      onClose: () => A.render(),
      onMount: sh => {
        const l = $('#ar-l'), mode = m => { s.settings.order = m; $$('#ar-m button', sh).forEach(b => b.classList.toggle('on', b.dataset.m === m)); };
        const keep = () => { $$('.row', l).forEach((r, i) => { byId(r.dataset.id).order = i; }); mode('mine'); A.save(); };
        $('#ar-ok').onclick = closeSheet;
        $('#ar-m').onclick = e => { const b = e.target.closest('[data-m]'); if (!b) return; if (b.dataset.m === 'mine') keep(); else { mode('auto'); A.save(); } };
        l.onclick = e => { const b = e.target.closest('[data-eye]'); if (!b) return; const r = b.closest('.row'), x = byId(r.dataset.id); if (x.offToday) delete x.offToday; else x.offToday = true; A.save(); r.outerHTML = row(x); };
        l.onkeydown = e => { const g = e.target.closest('[data-grip]'); if (!g || !/^Arrow(Up|Down)$/.test(e.key)) return; e.preventDefault(); const r = g.closest('.row'), o = e.key === 'ArrowUp' ? r.previousElementSibling : r.nextElementSibling; if (!o) return; if (e.key === 'ArrowUp') o.before(r); else o.after(r); g.focus(); keep(); };
        l.onpointerdown = e => {
          const g = e.target.closest('[data-grip]'); if (!g) return;
          e.preventDefault(); const r = g.closest('.row'), body = $('.sh-body', sh); r.classList.add('drag'); let moved = false, y = e.clientY, raf = 0;
          // The row goes before the first other row whose middle is below the finger; past either end counts as the end.
          const place = () => {
            const b = body.getBoundingClientRect(), at = Math.max(b.top, Math.min(b.bottom, y));
            const n = $$('.row', l).find(o => { if (o === r) return false; const q = o.getBoundingClientRect(); return q.top + q.height / 2 > at; }) || null;
            if (n === r.nextElementSibling) return;
            l.insertBefore(r, n); moved = true;
          };
          const edge = () => { const b = body.getBoundingClientRect(), d = y > b.bottom - 40 ? 6 : y < b.top + 40 ? -6 : 0; if (d && moved) { body.scrollTop += d; place(); } raf = requestAnimationFrame(edge); };
          const move = ev => { y = ev.clientY; place(); };
          const up = () => { cancelAnimationFrame(raf); r.classList.remove('drag'); removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); if (moved) keep(); };
          raf = requestAnimationFrame(edge); addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
        };
      },
    });
  }

  /* ============================================================== SYMPTOMS */
  function renderSymptoms() {
    const s = S(), v = $('#view'), sum = H.symptomSummary(s);
    A.header('Symptoms', sum.length ? plural(s.symptoms.length, 'entry', 'entries') : '', `<button class="pill acc" id="sy-add">${ic('plus')}Add</button>`, true);
    $('#sy-add').onclick = () => symptomSheet();
    if (!sum.length) { v.innerHTML = empty('heart', 'No symptoms logged', 'Note a headache, a sore joint or a bad night with a time and a severity. They appear in your provider report.'); return; }
    v.innerHTML = `<div class="list">${sum.map(x => `<button class="lrow" data-y="${esc(x.k)}"><span><b>${esc(x.name)}</b><small>${esc(A.fmtDay(x.last.ts))} · ${plural(x.n, 'time')} · average ${fmtNum(x.avg, 1)} of 10</small></span>${ic('right', 'go')}</button>`).join('')}</div>`;
    $$('[data-y]', v).forEach(b => b.onclick = () => symptomDetail(b.dataset.y));
  }
  function symptomDetail(k) {
    const s = S(), x = H.symptomSummary(s).find(q => q.k === k); if (!x) return closeSheet();
    const st = C.computeStats(s, { from: C.addDays(C.startOfDay(Date.now()), -59), to: Date.now(), whole: true }), sr = H.series(s, st, 'y:' + k);
    sheet(x.name, `<div class="card">${lanes([sr], st.days)}</div>
      <div class="list">${x.list.slice(0, 40).map(e => `<button class="lrow" data-e="${esc(e.id)}"><span><b>${e.sev} of 10, ${H.sevWord(e.sev)}</b><small>${esc(A.fmtDay(e.ts))} ${esc(A.fmtTime(e.ts))}${e.note ? ' · ' + esc(e.note) : ''}</small></span>${ic('edit', 'go')}</button>`).join('')}</div>`, {
      foot: `<button class="btn" id="sy-again">${ic('plus')}Log it again</button>`,
      onMount: sh => { bindLanes(sh, [sr], st.days, i => shortDate(C.parseDayKey(st.days[i]))); $('#sy-again').onclick = () => symptomSheet(null, x.name); $$('[data-e]', sh).forEach(b => b.onclick = () => symptomSheet(s.symptoms.find(q => q.id === b.dataset.e))); },
    });
  }
  function symptomSheet(e, name = '') {
    const s = S(), d = e ? { ...e } : { name, sev: 0, ts: Date.now(), note: '' };
    const had = H.symptomSummary(s).map(x => x.name), ideas = [...new Set([...had, 'Headache', 'Fatigue', 'Nausea', 'Joint pain', 'Dizziness'])].slice(0, 6);
    sheet(e ? 'Edit symptom' : 'How do you feel?', `${e ? '' : feelTabs('sym')}
      <input class="in" id="sy-n" value="${esc(d.name)}" placeholder="Symptom, e.g. headache" aria-label="Symptom" autocomplete="off" autocapitalize="sentences">
      ${e ? '' : `<div class="ideas wrap">${ideas.map(n => `<button class="chip sm" data-n="${esc(n)}">${esc(n)}</button>`).join('')}</div>`}
      <label class="f">How bad?</label><div class="scale ten" id="sy-s">${Array.from({ length: 10 }, (_, i) => `<button data-v="${i + 1}" class="${d.sev === i + 1 ? 'on' : ''}" aria-label="${i + 1} of 10">${i + 1}</button>`).join('')}</div><div class="scale-l"><span>1 mild</span><span>10 worst</span></div>
      <label class="f">When</label><input class="in" type="datetime-local" id="sy-t" value="${localInput(d.ts)}">
      <label class="f">Note</label><input class="in" id="sy-o" value="${esc(d.note || '')}" placeholder="optional, e.g. after lunch" autocomplete="off">
      ${e ? `<button class="btn danger sm wide" id="sy-del" style="margin-top:14px">${ic('trash')}Delete</button>` : ''}`, {
      foot: `<button class="btn" id="sy-ok">${e ? 'Save changes' : 'Save symptom'}</button>`,
      onMount: sh => {
        if (!e) bindFeelTabs(sh);
        $$('[data-n]', sh).forEach(b => b.onclick = () => { $('#sy-n').value = b.dataset.n; });
        $('#sy-s').onclick = q => { const b = q.target.closest('[data-v]'); if (!b) return; d.sev = +b.dataset.v; $$('button', $('#sy-s')).forEach(x => x.classList.toggle('on', x === b)); };
        $('#sy-ok').onclick = () => {
          const n = $('#sy-n').value.replace(/\s+/g, ' ').trim(); if (!n) { $('#sy-n').focus(); return toast('Name the symptom'); }
          if (!d.sev) return toast('Pick how bad it is, from 1 to 10');
          const same = had.find(x => H.symKey(x) === H.symKey(n)), o = { name: e ? n : same || n, sev: d.sev, ts: new Date($('#sy-t').value).getTime() || d.ts, note: $('#sy-o').value.trim() || undefined };
          if (e) Object.assign(e, o); else s.symptoms.push({ id: C.uid(), ...o });
          A.save(); closeSheet(); A.render(); toast(e ? 'Saved ✓' : 'Symptom saved ✓');
        };
        if (e) $('#sy-del').onclick = () => remove('symptoms', e, 'Symptom deleted');
      },
    });
  }
  const feelTabs = on => `<div class="seg" id="fl"><button data-f="rate" class="${on === 'rate' ? 'on' : ''}">Rate my day</button><button data-f="sym" class="${on === 'sym' ? 'on' : ''}">Log a symptom</button></div>`;
  const bindFeelTabs = sh => { $('#fl', sh).onclick = e => { const b = e.target.closest('[data-f]'); if (b && !b.classList.contains('on')) (b.dataset.f === 'sym' ? symptomSheet() : A.openCheckin()); }; };
  // Delete one record, with Undo.
  function remove(list, x, msg) {
    const s = S(); s[list] = s[list].filter(q => q !== x); A.save(); closeSheet(); A.render();
    toast(msg, 'Undo', () => { S()[list].push(x); A.save(); A.render(); }, 6000);
  }

  /* ============================================================== LAB RESULTS */
  const flagText = l => ({ above: '<span class="warnt">above range</span>', below: '<span class="warnt">below range</span>', in: 'in range' })[H.labFlag(l)] || '';
  function renderLabs() {
    const s = S(), v = $('#view'), gs = H.labGroups(s);
    A.header('Lab results', gs.length ? plural(gs.length, 'test') : '', `<button class="pill acc" id="lb-add">${ic('plus')}Add</button>`, true);
    $('#lb-add').onclick = () => labSheet();
    if (!gs.length) { v.innerHTML = empty('flask', 'No lab results yet', 'Copy a number from your report, such as vitamin D or ferritin, and see it next to what you were taking.'); return; }
    v.innerHTML = `<div class="list">${gs.map(g => `<button class="lrow" data-l="${esc(g.k)}"><span><b>${esc(g.name)}</b><small>${[esc(shortDate(g.last.ts)), flagText(g.last)].filter(Boolean).join(' · ')}</small></span><span class="val"><b>${fmtNum(g.last.value)}</b> ${esc(g.last.unit)}</span>${ic('right', 'go')}</button>`).join('')}</div>
      <p class="tiny muted" style="margin:10px 4px">Ranges come from what you enter. Go over results with your provider.</p>`;
    $$('[data-l]', v).forEach(b => b.onclick = () => labDetail(b.dataset.l));
  }
  function labDetail(k) {
    const s = S(), g = H.labGroups(s).find(x => x.k === k); if (!g) return closeSheet();
    const all0 = C.computeStats(s, { days: 0 }), keys = all0.ings.filter(i => !i.macro).map(i => i.key).sort();
    const info = H.labInfo(g.name), pick = (s.settings.labWith || {})[k] ?? (info && keys.includes(info[2]) ? info[2] : '');
    const from = Math.max(Math.min(C.addDays(g.list[0].ts, -30), C.addDays(Date.now(), -60)), C.addDays(Date.now(), -730));
    // Everything on one calendar, from a month before the first result, whether or not anything was logged then.
    const st = C.computeStats(s, { from, to: Date.now(), whole: true }), lab = H.series(s, st, 'l:' + k), ing = pick && st.ings.find(i => i.key === pick), sr = [lab, ing && H.series(s, st, 'i:' + ing.k)].filter(Boolean);
    let ds = st.days, view = sr;
    if (st.N > 92) view = sr.map(x => { const b = H.bucket(x.vals, st.days); ds = b.days; return { ...x, vals: b.vals }; });
    view[0] = { ...view[0], low: undefined, band: [g.last.low, g.last.high] };
    sheet(g.name, `<div class="card">${lanes(view, ds, { weekly: st.N > 92 })}</div>
      <label class="f">Chart it against</label><select class="in" id="ld-i"><option value="">Nothing</option>${keys.map(x => `<option ${x === pick ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>
      <div class="list" style="margin-top:12px">${g.list.slice().reverse().map(l => { const b = pick ? H.intakeBefore(s, pick, l.ts) : null; return `<button class="lrow" data-e="${esc(l.id)}"><span><b>${fmtNum(l.value)} ${esc(l.unit)}</b><small>${[esc(C.fmtDate(l.ts)), flagText(l), H.labRange(l) && `range ${esc(H.labRange(l))}`].filter(Boolean).join(' · ')}${b ? `<br>${esc(pick)} in the ${b.days} days before: ${esc(C.fmtAmount(b.avg, b.unit))} a day` : ''}</small></span>${ic('edit', 'go')}</button>`; }).join('')}</div>
      <p class="tiny muted" style="margin:10px 4px 0">Supplement amounts only, not food. ${CAUTION}</p>`, {
      foot: `<button class="btn" id="ld-add">${ic('plus')}Add a new result</button>`,
      onMount: sh => {
        bindLanes(sh, view, ds, i => (st.N > 92 ? 'Week of ' : '') + shortDate(C.parseDayKey(ds[i])));
        $('#ld-i').onchange = e => { s.settings.labWith = { ...(s.settings.labWith || {}), [k]: e.target.value }; A.save(); labDetail(k); };
        $('#ld-add').onclick = () => labSheet(null, g.last); $$('[data-e]', sh).forEach(b => b.onclick = () => labSheet(s.labs.find(q => q.id === b.dataset.e)));
      },
    });
  }
  function labSheet(l, like) {
    const s = S(), d = l || (like ? { name: like.name, unit: like.unit, low: like.low, high: like.high, ts: Date.now() } : { name: '', unit: '', ts: Date.now() });
    sheet(l ? 'Edit result' : 'Add a lab result', `<label class="f">Test</label><input class="in" id="lb-n" list="labnames" value="${esc(d.name)}" placeholder="as named on your report" autocomplete="off">
      <datalist id="labnames">${[...new Set([...H.labGroups(s).map(g => g.name), ...H.LAB_TESTS.map(t => t[0])])].map(n => `<option value="${esc(n)}">`).join('')}</datalist>
      <div class="grid2"><div><label class="f">Result</label><input class="in" id="lb-v" inputmode="decimal" value="${esc(d.value ?? '')}" placeholder="number"></div><div><label class="f">Unit</label><input class="in" id="lb-u" value="${esc(d.unit)}" placeholder="e.g. ng/mL" autocomplete="off" autocapitalize="off"></div>
      <div><label class="f">Range, low</label><input class="in" id="lb-lo" inputmode="decimal" value="${esc(d.low ?? '')}" placeholder="optional"></div><div><label class="f">Range, high</label><input class="in" id="lb-hi" inputmode="decimal" value="${esc(d.high ?? '')}" placeholder="optional"></div></div>
      <label class="f">Date of the test</label><input class="in" type="date" id="lb-d" value="${dayKey(d.ts)}" max="${dayKey(Date.now())}">
      <label class="f">Note</label><input class="in" id="lb-o" value="${esc(d.note || '')}" placeholder="optional, e.g. fasting" autocomplete="off">
      ${l ? `<button class="btn danger sm wide" id="lb-del" style="margin-top:14px">${ic('trash')}Delete</button>` : '<p class="tiny muted" style="margin:10px 2px 0">Copy the unit and range from your report. Labs differ.</p>'}`, {
      foot: `<button class="btn" id="lb-ok">${l ? 'Save changes' : 'Save result'}</button>`,
      onMount: () => {
        $('#lb-n').onchange = () => { const t = H.labInfo($('#lb-n').value); if (t && !$('#lb-u').value) $('#lb-u').value = t[1]; };
        $('#lb-ok').onclick = () => {
          const raw = id => $(id).value.trim().replace(',', '.'), num = id => (raw(id) === '' ? undefined : Number(raw(id)));
          const name = $('#lb-n').value.replace(/\s+/g, ' ').trim(), value = num('#lb-v'), low = num('#lb-lo'), high = num('#lb-hi');
          if (!name) { $('#lb-n').focus(); return toast('Name the test'); }
          if (value === undefined || !isFinite(value)) { $('#lb-v').focus(); return toast('Type the result as a number'); }
          if ([low, high].some(x => x !== undefined && !isFinite(x)) || (low !== undefined && high !== undefined && low > high)) return toast('Check the range');
          const day = $('#lb-d').value, o = { name, value, unit: $('#lb-u').value.trim(), low, high, ts: day ? C.parseDayKey(day) + DAY / 2 : d.ts, note: $('#lb-o').value.trim() || undefined };
          if (o.ts > Date.now()) o.ts = Date.now();
          if (l) Object.assign(l, o); else s.labs.push({ id: C.uid(), ...o });
          A.save(); closeSheet(); A.render(); toast('Result saved ✓');
        };
        if (l) $('#lb-del').onclick = () => remove('labs', l, 'Result deleted');
      },
    });
  }

  /* ============================================================== TRIALS */
  const tName = t => H.trialTitle(t, byId(t.sid)?.name);
  function renderTrials() {
    const s = S(), v = $('#view');
    A.header('Trials', '', s.trials.length ? `<button class="pill acc" id="tr-add">${ic('plus')}New</button>` : '', true);
    if ($('#tr-add')) $('#tr-add').onclick = () => trialSheet();
    if (!s.trials.length) { v.innerHTML = empty('trial', 'Change one thing at a time', 'Start or stop one supplement for a few weeks. Supps compares how you felt with the weeks before.', '<button class="btn" id="tr-new" style="max-width:320px;margin:0 auto">Plan a trial</button>'); $('#tr-new').onclick = () => trialSheet(); return; }
    const rank = { on: 0, soon: 1, done: 2 };
    const list = s.trials.map(t => ({ t, x: H.trialState(t) })).sort((a, b) => rank[a.x.state] - rank[b.x.state] || b.t.from - a.t.from);
    v.innerHTML = `<div class="list">${list.map(({ t, x }) => `<button class="lrow" data-t="${esc(t.id)}"><span><b>${esc(tName(t))}</b><small>${x.state === 'on' ? `Day ${x.day} of ${t.days}` : x.state === 'soon' ? `Starts ${esc(shortDate(t.from))}` : `${t.seen ? 'Finished' : '<span class="warnt">Summary ready</span>'} · ${esc(shortDate(t.from))} – ${esc(shortDate(H.trialEnd(t)))}`}</small>${x.state === 'on' ? `<span class="tbar"><i style="width:${Math.round(x.day / t.days * 100)}%"></i></span>` : ''}</span>${ic('right', 'go')}</button>`).join('')}</div>`;
    $$('[data-t]', v).forEach(b => b.onclick = () => trialDetail(s.trials.find(t => t.id === b.dataset.t)));
  }
  function trialSheet() {
    const s = S(), items = [...A.active(), ...A.activeMeds()], ms = C.metricsOf(s), sy = H.symptomSummary(s, Date.now() - 90 * DAY).slice(0, 5);
    if (!items.length) return toast('Add a supplement first');
    sheet('Plan a trial', `<div class="grid2"><div><label class="f">Change</label><select class="in" id="tr-k">${H.TRIAL_KINDS.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></div>
      <div><label class="f">For</label><select class="in" id="tr-n">${[[14, '2 weeks'], [28, '4 weeks'], [42, '6 weeks'], [56, '8 weeks'], [84, '12 weeks']].map(([n, l]) => `<option value="${n}" ${n === 28 ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>
      <label class="f">Which one</label><select class="in" id="tr-s">${A.active().map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select>
      <label class="f">First day</label><input class="in" type="date" id="tr-d" value="${dayKey(Date.now())}">
      <label class="f">What to watch</label><div class="qpick" id="tr-w">${[...ms.map(m => ['m:' + m.k, m.l]), ...sy.map(x => ['y:' + x.k, x.name])].map(([k, l], i) => `<button class="chip ${i < 3 ? 'on' : ''}" data-w="${esc(k)}" aria-pressed="${i < 3}">${esc(l)}</button>`).join('')}</div>
      <p class="tiny muted" style="margin:12px 2px 0">Keep everything else the same if you can, and rate your day a few times a week. Ask your provider before changing anything they recommended.</p>`, {
      foot: '<button class="btn" id="tr-ok">Start trial</button>',
      onMount: () => {
        if (!A.active().length) { closeSheet(); return toast('Trials are for supplements. Add one first.'); }
        $('#tr-w').onclick = e => { const b = e.target.closest('[data-w]'); if (b) b.setAttribute('aria-pressed', b.classList.toggle('on')); };
        $('#tr-ok').onclick = async () => {
          const t = { id: C.uid(), sid: $('#tr-s').value, kind: $('#tr-k').value, days: +$('#tr-n').value, from: $('#tr-d').value ? C.parseDayKey($('#tr-d').value) : C.startOfDay(Date.now()), watch: $$('#tr-w .on').map(b => b.dataset.w) };
          if (!t.watch.length) return toast('Pick at least one thing to watch');
          const clash = s.trials.find(x => x.from <= H.trialEnd(t) && H.trialEnd(x) >= t.from);
          if (clash && !(await confirmBox('Two trials at once?', `“${tName(clash)}” covers some of the same days, so you won’t be able to tell which change did what.`, 'Start it anyway'))) return;
          s.trials.push(t); A.save(); closeSheet(); A.go('trials'); toast('Trial started ✓');
        };
      },
    });
  }
  function trialDetail(t) {
    const s = S(), x = H.trialState(t), done = x.state === 'done';
    if (done && !t.seen) { t.seen = true; A.save(); }
    const f = x.state === 'soon' ? null : H.trialSummary(s, t), sub = byId(t.sid);
    const val = (r, o) => (o.v == null || (!r.perWeek && !o.n) ? '–' : fmtNum(o.v, 1));
    sheet(tName(t), `${!f ? `<div class="card small">Starts ${esc(C.fmtDate(t.from))} and runs for ${plural(t.days, 'day')}.</div>` : `
      <p class="small muted" style="margin:0 2px 10px">${done ? `Finished. ${plural(f.n, 'day')}` : `Day ${x.day} of ${t.days}`}, compared with the ${plural(f.before.N, 'day')} before.</p>
      <div class="card tbl"><table><tr><th></th><th>Before</th><th>${done ? 'During' : 'So far'}</th></tr>
        ${f.rows.map(r => `<tr><td>${esc(r.name)}<small>${r.perWeek ? 'days a week' : r.low ? 'lower is better' : 'of 5'}</small></td><td>${val(r, r.a)}</td><td><b>${val(r, r.b)}</b></td></tr>`).join('')}
        ${sub ? `<tr><td>${esc(sub.name)}<small>days taken</small></td><td>${f.takenBefore}/${f.before.N}</td><td><b>${f.takenDuring}/${f.during.N}</b></td></tr>` : ''}</table>
        ${f.rows.some(r => !r.enough) ? '<p class="tiny muted" style="margin:8px 0 0">Some rows have fewer than 3 ratings on one side, so don’t read much into them yet.</p>' : ''}</div>
      ${f.other.length ? `<div class="notice"><b>Also changed during this trial</b><p class="small" style="margin:4px 0 0">${esc(f.other.slice(0, 5).join('. '))}. That makes it harder to tell what made a difference.</p></div>` : ''}
      <p class="tiny muted" style="margin:0 4px">${CAUTION}</p>`}
      <div class="row-btns" style="margin-top:14px">${x.state === 'on' ? '<button class="btn sec sm" id="td-end">End today</button>' : ''}<button class="btn danger sm" id="td-del">${ic('trash')}Delete trial</button></div>`, {
      onClose: () => A.render(),
      onMount: () => {
        if ($('#td-end')) $('#td-end').onclick = async () => { if (await confirmBox('End this trial?', 'You’ll still have the summary so far.', 'End it')) { t.ended = Date.now(); A.save(); trialDetail(t); } };
        $('#td-del').onclick = () => remove('trials', t, 'Trial deleted');
      },
    });
  }

  /* ============================================================== COST */
  function renderCost() {
    const s = S(), v = $('#view'), st = C.computeStats(s, { days: 30 }), c = H.costs(s, st), low = H.reorderList(s);
    A.header('Cost and reorder', '', '', true);
    const lr = (x, small, right, extra = '') => `<div class="lrow"><button class="lmain" data-s="${esc(x.id)}">${A.avatar(x)}<span><b>${esc(x.name)}</b><small>${small}</small></span>${right}</button>${extra}</div>`;
    v.innerHTML = `${low.length ? `<div class="sec-h first"><span>Buy next</span></div><div class="list">${low.map(({ s: x, days: d }) => lr(x, `<span class="warnt">${d <= 0 ? 'Out of stock?' : `about ${plural(d, 'day')} left`}</span>`, '', +x.size > 0 ? `<button class="btn sec sm" data-re="${esc(x.id)}">Restocked</button>` : '')).join('')}</div>` : ''}
      <div class="sec-h ${low.length ? '' : 'first'}"><span>Cost</span><span>last 30 days</span></div>
      ${c.rows.length ? `<div class="kpis two"><div class="kpi"><b>${H.money(c.perDay)}</b><span>a day</span></div><div class="kpi"><b>${H.money(c.perDay * 30)}</b><span>a month</span></div></div>
        <div class="list">${c.rows.map(r => lr(r.s, `${H.money(r.unit)} per ${esc(formWord(r.s.form, 1))}`, `<span class="val"><b>${H.money(r.perDay)}</b> a day</span>`)).join('')}</div>` : ''}
      ${c.missing.length ? `<div class="sec-h"><span>${c.rows.length ? 'Not counted: no price yet' : 'Add a price to see your cost per day'}</span></div><div class="list">${c.missing.map(x => lr(x, 'Tap to add price and bottle size', ic('right', 'go'))).join('')}</div>` : ''}
      ${!c.rows.length && !c.missing.length ? '<div class="card small muted">Log supplements for a few days, then add what each bottle cost to see your cost per day.</div>' : ''}
      ${!low.length ? '<p class="tiny muted" style="margin:10px 4px">Nothing is running low. Items show up here with 14 days or less left, if you’ve entered a bottle count.</p>' : ''}`;
    $$('[data-s]', v).forEach(b => b.onclick = () => A.edit(byId(b.dataset.s), true));
    $$('[data-re]', v).forEach(b => b.onclick = () => {
      const x = byId(b.dataset.re), was = [x.stock, x.stockAt]; x.stock = Math.max(0, +x.stock || 0) + +x.size; x.stockAt = Date.now(); A.save(); A.render();
      toast(`${x.name}: ${fmtNum(x.stock)} in stock`, 'Undo', () => { [x.stock, x.stockAt] = was; A.save(); A.render(); }, 6000);
    });
  }
  return { renderStats, renderMore, renderSymptoms, renderLabs, renderTrials, renderCost, symptomSheet, feelTabs, bindFeelTabs, arrange, help, trialDetail, tName, get days() { return days; } };
}
