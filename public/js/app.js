(() => {
  const charts = {};
  let data = null;
  let advDocWired = false; // click-away handler for the advance-amortisation popover

  // ---------- auth / access control ----------
  const API_BASE = ''; // same-origin on the hosted site (standalone overrides this)
  let me = null; // { username, isAdmin, sections }
  const TOKEN_KEY = 'tkv_token';
  const SECTION_LABELS = { exec: 'Executive Summary', fin: 'Financial', sched: 'Schedule & Progress',
    tunnel: 'Tunnel', claims: 'Claims & Variations', inv: 'Inventory & Explosives', mat: 'Quality Control', ins: 'Insurance & Claims',
    man: 'Manpower', rsm: "Employer's Facilities", equip: 'Equipment',
    dpr: 'Project Overview' };
  const ALL_SECTIONS = Object.keys(SECTION_LABELS);
  // Same-origin (hosted) uses the session cookie; the standalone file adds a Bearer token.
  function authFetch(url, opts = {}) {
    const t = localStorage.getItem(TOKEN_KEY);
    const headers = Object.assign({}, opts.headers);
    if (t) headers.Authorization = 'Bearer ' + t;
    return fetch(API_BASE + url, Object.assign({}, opts, { headers }));
  }
  const canSee = (v) => !!me && (me.isAdmin || (me.sections || []).includes(v));

  async function checkAuth() {
    try { const r = await authFetch('/api/me'); if (r.ok) { me = await r.json(); return true; } } catch (e) { /* offline */ }
    me = null; return false;
  }
  function showLogin(msg) {
    const ls = document.getElementById('login-screen');
    if (ls) ls.style.display = 'flex';
    const app = document.querySelector('.app'); if (app) app.style.display = 'none';
    if (msg) { const e = document.getElementById('login-err'); if (e) e.textContent = msg; }
  }
  function wireAuthUI() {
    const form = document.getElementById('login-form');
    if (form) form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const btn = document.getElementById('login-btn'), err = document.getElementById('login-err');
      err.textContent = ''; btn.disabled = true; btn.textContent = 'Signing in…';
      try {
        const r = await authFetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: document.getElementById('login-user').value.trim(), password: document.getElementById('login-pass').value }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'Login failed');
        if (j.token) localStorage.setItem(TOKEN_KEY, j.token);
        me = { username: j.username, isAdmin: j.isAdmin, sections: j.sections };
        startApp();
      } catch (ex) { err.textContent = ex.message; }
      finally { btn.disabled = false; btn.textContent = 'Sign in'; }
    });
    const doLogout = async () => {
      try { await authFetch('/api/logout', { method: 'POST' }); } catch (e) { /* ignore */ }
      localStorage.removeItem(TOKEN_KEY); location.reload();
    };
    // #logout lives in the sidebar footer (desktop); #logout-m is the topbar button (mobile).
    ['logout', 'logout-m'].forEach((id) => { const b = document.getElementById(id); if (b) b.addEventListener('click', doLogout); });
  }
  function startApp() {
    const ls = document.getElementById('login-screen'); if (ls) ls.style.display = 'none';
    const app = document.querySelector('.app'); if (app) app.style.display = '';
    const who = document.getElementById('who'); if (who) who.textContent = me.username + (me.isAdmin ? ' · admin' : '');
    const na = document.getElementById('nav-admin'); if (na) na.style.display = me.isAdmin ? '' : 'none';
    const schTools = document.getElementById('sch-admin-tools'); if (schTools) schTools.style.display = me.isAdmin ? '' : 'none';
    const calBtn = document.getElementById('t3d-cal-btn'); if (calBtn) calBtn.style.display = me.isAdmin ? '' : 'none';
    // Land on the first section this account may see.
    const first = me.isAdmin ? 'exec' : (me.sections || [])[0];
    document.querySelectorAll('.nav-item').forEach((n) => n.classList.remove('active'));
    document.querySelectorAll('.view').forEach((s) => s.classList.remove('active'));
    if (first) {
      const nEl = document.querySelector('.nav-item[data-v="' + first + '"]'); if (nEl) nEl.classList.add('active');
      const vEl = document.getElementById(first); if (vEl) vEl.classList.add('active');
    } else {
      document.getElementById('denied').classList.add('active');
    }
    renderTunnel3D();
    load();
  }
  async function renderAdmin() {
    const secBox = document.getElementById('adm-secs');
    const msg = document.getElementById('adm-msg');
    const listEl = document.getElementById('adm-list');
    if (secBox && !secBox.children.length) {
      secBox.innerHTML = ALL_SECTIONS.map((s) => '<label><input type="checkbox" value="' + s + '"> ' + SECTION_LABELS[s] + '</label>').join('');
    }
    const clearForm = () => {
      document.getElementById('adm-user').value = ''; document.getElementById('adm-pass').value = '';
      document.getElementById('adm-isadmin').checked = false;
      secBox.querySelectorAll('input').forEach((c) => { c.checked = false; });
      if (msg) msg.textContent = '';
    };
    const refresh = async () => {
      const r = await authFetch('/api/users');
      if (!r.ok) { listEl.innerHTML = '<p class="muted">Could not load users.</p>'; return; }
      const { users } = await r.json();
      listEl.innerHTML = '<table class="tbl adm-users"><thead><tr><th style="text-align:left">Username</th><th style="text-align:left">Access</th><th></th></tr></thead><tbody>' +
        users.map((u) => '<tr><td style="text-align:left"><b>' + u.username + '</b></td><td style="text-align:left">' +
          (u.isAdmin ? '<span class="chip" style="background:#e4f5ee;color:#1c7a52">All · admin</span>'
            : (u.sections.length ? u.sections.map((s) => '<span class="chip">' + (SECTION_LABELS[s] || s) + '</span>').join(' ') : '<span class="muted">none</span>')) +
          '</td><td style="white-space:nowrap;text-align:right"><button class="adm-btn ghost adm-edit" data-u="' + u.username + '" style="padding:5px 10px">Edit</button> ' +
          '<button class="adm-btn danger adm-del" data-u="' + u.username + '" style="padding:5px 10px">Delete</button></td></tr>').join('') +
        '</tbody></table>';
      listEl.querySelectorAll('.adm-edit').forEach((b) => { b.onclick = () => {
        const u = users.find((x) => x.username === b.dataset.u);
        document.getElementById('adm-user').value = u.username; document.getElementById('adm-pass').value = '';
        document.getElementById('adm-isadmin').checked = u.isAdmin;
        secBox.querySelectorAll('input').forEach((c) => { c.checked = u.sections.includes(c.value); });
        if (msg) { msg.textContent = 'Editing ' + u.username + ' — leave password blank to keep it.'; msg.style.color = 'var(--muted)'; }
      }; });
      listEl.querySelectorAll('.adm-del').forEach((b) => { b.onclick = async () => {
        if (!confirm('Delete user "' + b.dataset.u + '"?')) return;
        const rr = await authFetch('/api/users?u=' + encodeURIComponent(b.dataset.u), { method: 'DELETE' });
        const jj = await rr.json().catch(() => ({}));
        if (!rr.ok) { msg.textContent = jj.error || 'Delete failed'; msg.style.color = 'var(--accent-2)'; return; }
        refresh();
      }; });
    };
    const saveBtn = document.getElementById('adm-save');
    if (saveBtn && !saveBtn.dataset.wired) {
      saveBtn.dataset.wired = '1';
      saveBtn.onclick = async () => {
        const username = document.getElementById('adm-user').value.trim();
        const password = document.getElementById('adm-pass').value;
        const isAdmin = document.getElementById('adm-isadmin').checked;
        const sections = [...secBox.querySelectorAll('input:checked')].map((c) => c.value);
        if (msg) msg.textContent = '';
        const r = await authFetch('/api/users', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, password, sections, isAdmin }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) { msg.textContent = j.error || 'Save failed'; msg.style.color = 'var(--accent-2)'; return; }
        msg.textContent = 'Saved ✓'; msg.style.color = 'var(--green)';
        clearForm(); refresh();
      };
      document.getElementById('adm-clear').onclick = clearForm;
    }
    refresh();
  }

  // ---------- helpers ----------
  const $ = (sel) => document.querySelector(sel);
  const COL = { accent: '#2f7de1', accent2: '#e23744', muted: '#7b8aa0', grid: '#eef2f7' };

  // Single NPR-equivalent of the combined USD+NPR totals, using the contract's
  // own implied rate (from the payment summary's USD-equivalent column). Received
  // uses the summary's "Total Received in NPR" figure directly.
  // Financial progress on a consistent incl-VAT basis: add 13% VAT to the NPR
  // portion of completed work (USD/foreign portion carries no VAT), then divide
  // by the full contract value (which already includes VAT + Provisional Sum).
  // Single source of truth for the certified/outstanding split on the consistent
  // incl-VAT basis. The KPI %, the Outstanding figure and the Certified-vs-
  // Outstanding donut all read from this, so they always move together.
  function finBasis(b) {
    if (!b) return { certifiedEq: 0, outstandingEq: 0, pct: null };
    // Earned Value workbook supplies its own Financial-Progress % and the
    // matching certified/outstanding split (USD-equivalent) — use them directly
    // so the KPI, donut and Outstanding line always agree with the source file.
    if (b.progressPct != null && b.certifiedUsdEq != null)
      return { certifiedEq: b.certifiedUsdEq, outstandingEq: b.outstandingUsdEq, pct: b.progressPct };
    if (!b.workUSDEq || b.completeUSD == null) return { certifiedEq: 0, outstandingEq: 0, pct: null };
    const rate = (b.workUSDEq > b.workUSD && b.workNPR) ? b.workNPR / (b.workUSDEq - b.workUSD) : 133;
    const certifiedEq = b.completeUSD + (b.completeNPR * 1.13) / rate;
    const outstandingEq = b.workUSDEq - certifiedEq;
    return { certifiedEq, outstandingEq, pct: Math.round((certifiedEq / b.workUSDEq) * 1000) / 10 };
  }
  function finProgPct(b) { return finBasis(b).pct; }

  // Format an absolute amount with a standard magnitude suffix: millions while
  // the M-figure stays ≤ 3 digits (< 1000 M), rolling over to billions beyond
  // that. `dpM` = decimals shown in the millions range.
  function amtMB(cur, v, dpM) {
    v = v || 0;
    return Math.abs(v) >= 1e9 ? `${cur} ${(v / 1e9).toFixed(2)} B` : `${cur} ${(v / 1e6).toFixed(dpM)} M`;
  }

  function nprEquivalents(b, rc) {
    const rate = (b && b.workUSDEq > b.workUSD && b.workNPR) ? b.workNPR / (b.workUSDEq - b.workUSD) : 133;
    const bn = (v) => (v / 1e9).toFixed(2);
    return {
      contract: (b && b.workUSDEq) ? `≈ NPR ${bn(b.workUSDEq * rate)} B total (USD + NPR)` : '—',
      received: (rc && rc.nprEq) ? `≈ NPR ${bn(rc.nprEq)} B total received` : '—',
    };
  }

  function countUp(el, to, dec) {
    const fmt = (n) => Number(n.toFixed(dec)).toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
    if (document.hidden) { el.textContent = fmt(to); return; } // RAF is paused in hidden tabs — set value directly
    let start = null;
    const dur = 1100;
    function step(t) {
      if (!start) start = t;
      const p = Math.min((t - start) / dur, 1);
      const e = 1 - Math.pow(1 - p, 3);
      el.textContent = fmt(to * e);
      if (p < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  function showBanner(msg, isWarning) {
    const b = $('#banner');
    b.textContent = msg;
    b.className = 'banner show' + (isWarning ? ' warn' : '');
  }
  function hideBanner() { $('#banner').className = 'banner'; }

  function makeChart(id) {
    const el = document.getElementById(id);
    // If the container was re-created (e.g. a panel re-rendered its innerHTML),
    // the cached instance points at a detached node — dispose and re-init.
    if (charts[id] && charts[id].getDom() !== el) { charts[id].dispose(); delete charts[id]; }
    if (!charts[id]) charts[id] = echarts.init(el);
    return charts[id];
  }

  // ---------- renderers ----------
  function setKpi(id, value, dec) {
    const el = document.getElementById(id);
    if (typeof value === 'number') countUp(el, value, dec);
    else el.textContent = '—';
  }

  // "Jun-24" -> Date(2024-06-01)
  function parseMonthLabel(s) {
    const MON = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
    const m = /^([A-Za-z]{3})-(\d{2})$/.exec(String(s).trim());
    if (!m) return null;
    return new Date(2000 + +m[2], MON[m[1]], 1);
  }

  function renderTimeline() {
    // Contract dates: commencement 09 Jun 2024 → completion 11 Apr 2028.
    const start = new Date(Date.UTC(2024, 5, 9));
    const end = new Date(Date.UTC(2028, 3, 11));
    const day = 86400000;
    const total = Math.round((end - start) / day) + 1; // inclusive of both endpoints → 1,403 days
    const elapsed = Math.max(0, Math.min(total, Math.round((new Date() - start) / day)));
    const remain = total - elapsed;
    const ePct = Math.round((elapsed / total) * 1000) / 10;
    const fmt = (d) => d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
    $('#tl-range').innerHTML = `${fmt(start)} → ${fmt(end)} · <b style="color:var(--navy)">${total.toLocaleString()} days</b>`;
    $('#tl-elapsed-lab').textContent = `Elapsed ${elapsed.toLocaleString()} d · ${ePct}%`;
    $('#tl-remain-lab').textContent = `Remaining ${remain.toLocaleString()} d · ${Math.round((100 - ePct) * 10) / 10}%`;
    requestAnimationFrame(() => { $('#tl-elapsed').style.width = ePct + '%'; });
  }

  function renderKpis() {
    // Source the financial KPIs from the SAME object the Financial panel uses
    // (financeDetail) so the Executive Summary can never drift out of sync.
    const b = (data.financeDetail && data.financeDetail.budget) || {};
    const rc = (data.financeDetail && data.financeDetail.received) || {};
    setKpi('v-budget-usd', b.workUSD != null ? b.workUSD / 1e6 : null, 2);
    setKpi('v-budget-npr', b.workNPR != null ? b.workNPR / 1e6 : null, 0);
    setKpi('v-received-usd', rc.usd != null ? rc.usd / 1e6 : null, 2);
    setKpi('v-received-npr', rc.npr != null ? rc.npr / 1e6 : null, 0);
    const ret = (data.financeDetail && data.financeDetail.retention) || { usd: 0, npr: 0 };
    setKpi('v-ret-usd', ret.usd / 1e6, 2);
    setKpi('v-ret-npr', ret.npr / 1e6, 1);
    // Combined retention held as a single USD-equivalent, at the EV sheet's rate.
    const retRate = b.evRate || 151;
    const retEq = document.getElementById('v-ret-eq');
    if (retEq) retEq.textContent = (ret.usd || ret.npr) ? `≈ $ ${((ret.usd + ret.npr / retRate) / 1e6).toFixed(2)} M total` : '—';
    setKpi('v-finprog', finProgPct(b), 1);
    // Physical progress = latest Actual cumulative % from the S-curve.
    const phys = ((data.scurve && data.scurve.actualPct) || []).filter((x) => x != null).pop();
    setKpi('v-physprog', phys != null ? phys : null, 1);
    // Contract total expressed as a single NPR-equivalent (from the payment summary).
    $('#v-budget-eq').textContent = nprEquivalents(b, rc).contract;
    // Earned Value, Received & Retention all come from the EV Front sheet: the big
    // numbers are the native USD/NPR figures; the small line is the sheet's own
    // all-in equivalent (USD-eq + NPR-eq), computed at its exchange rate.
    const eqSub = (usdEq, nprEq) => (usdEq != null || nprEq != null)
      ? `≈ ${amtMB('$', usdEq, 2)} · ${amtMB('NPR', nprEq, 0)} equiv` : '—';
    $('#v-received-eq').textContent = eqSub(rc.usdEq, rc.nprEq);
    setKpi('v-ev-usd', b.totalEarnedUSD != null ? b.totalEarnedUSD / 1e6 : null, 2);
    setKpi('v-ev-npr', b.totalEarnedNPR != null ? b.totalEarnedNPR / 1e6 : null, 0);
    const evSub = document.getElementById('v-ev-sub');
    if (evSub) evSub.textContent = (b.totalEarnedUSDeq != null || b.totalEarnedNPReq != null)
      ? eqSub(b.totalEarnedUSDeq, b.totalEarnedNPReq) : 'awaiting EV data sheet';
    renderTimeline();
  }

  function renderAdvanceChart(id) {
    // Advance per workfront from the tunnel workbook — the latest month's
    // "Total in <month>" progress (falling back to the weekly "This Week"
    // column if the file carries one) — busiest at the top.
    const te = data.tunnelExc || {};
    const hasMonth = (te.monthAdvanceTotal || 0) > 0 || (te.monthly || []).length > 0;
    const src = hasMonth ? (te.monthly || []) : (te.weekly || []);
    const pWord = hasMonth ? 'month' : 'week';
    const pLabel = hasMonth ? (te.monthLabel || '') : (te.weekDate || '');
    const rows = src.slice().sort((a, b) => a.advance - b.advance); // asc → biggest on top in a horizontal bar
    const hdrEl = document.getElementById('tun-week-hdr');
    if (hdrEl) hdrEl.textContent = (hasMonth ? 'Monthly' : 'Weekly') + ' Advance (m)';
    const dateEl = document.getElementById('tun-week-date');
    if (dateEl) dateEl.textContent = pLabel ? (pWord + ' of ' + pLabel) : '';
    if (!rows.length) {
      makeChart(id).setOption({ title: { text: 'No advance recorded this ' + pWord, left: 'center', top: 'middle', textStyle: { color: COL.muted, fontSize: 12, fontWeight: 400 } }, xAxis: { show: false }, yAxis: { show: false }, series: [] }, true);
      return;
    }
    makeChart(id).setOption({
      grid: { left: 8, right: 44, top: 10, bottom: 20, containLabel: true },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' },
        formatter: (ps) => `${ps[0].name}<br/><b>+${ps[0].value} m</b> this ${pWord}` },
      xAxis: { type: 'value', splitLine: { lineStyle: { color: COL.grid } },
        axisLabel: { fontSize: 10, color: COL.muted } },
      yAxis: { type: 'category', data: rows.map((r) => r.loc.replace(/ Tunnel$/, '')),
        axisLabel: { fontSize: 10, color: COL.muted }, axisLine: { lineStyle: { color: '#cfd8e6' } } },
      series: [{ type: 'bar', data: rows.map((r) => r.advance), barWidth: '58%',
        label: { show: true, position: 'right', fontSize: 10, color: COL.muted, formatter: '{c} m' },
        itemStyle: { borderRadius: [0, 4, 4, 0],
          color: new echarts.graphic.LinearGradient(0, 0, 1, 0,
            [{ offset: 0, color: COL.accent }, { offset: 1, color: COL.accent2 }]) } }],
    }, true);
  }

  function renderSCurve(id) {
    const sc = data.scurve || { months: [], plannedPct: [], actualPct: [] };
    // Overlay the EOT-final planned curve (SCURVE2) on the same axis. Use the
    // longer month range as the x-axis and align every series by month label.
    const months = sc.months.length > SCURVE2.months.length ? sc.months : SCURVE2.months;
    const align = (labels, vals) => months.map((m) => { const i = labels.indexOf(m); return i >= 0 ? vals[i] : null; });
    const planned = align(sc.months, sc.plannedPct);
    const actual = align(sc.months, sc.actualPct);
    const eot = align(SCURVE2.months, SCURVE2.cumulative);
    const EOT = '#f5a623';
    makeChart(id).setOption({
      grid: { left: 40, right: 16, top: 30, bottom: 26 },
      legend: { right: 0, top: 0, textStyle: { fontSize: 11, color: COL.muted } },
      tooltip: { trigger: 'axis', formatter: (ps) => {
        let bl = null, ac = null, pr = null;
        ps.forEach((p) => { if (p.seriesName === 'Baseline') bl = p.value; if (p.seriesName === 'Actual') ac = p.value; if (p.seriesName === 'Projected') pr = p.value; });
        const dot = (c) => `<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${c};margin-right:6px"></span>`;
        let s = `<b>${ps[0].axisValue}</b><br/>${dot(COL.accent)}Baseline: ${bl == null ? '—' : bl + '%'}<br/>${dot(COL.accent2)}Actual: ${ac == null ? '—' : ac + '%'}<br/>${dot(EOT)}Projected: ${pr == null ? '—' : pr + '%'}`;
        if (ac != null && pr != null) {
          const v = Math.round((ac - pr) * 10) / 10;
          const behind = v < 0;
          s += `<br/><b style="color:${behind ? '#e5554e' : '#36b37e'}">Variance: ${v > 0 ? '+' : ''}${v}% ${behind ? '(behind)' : '(ahead)'}</b>`;
        }
        return s;
      } },
      xAxis: { type: 'category', data: months,
        axisLabel: { fontSize: 10, color: COL.muted },
        axisLine: { lineStyle: { color: '#cfd8e6' } } },
      yAxis: { type: 'value', max: 100,
        axisLabel: { fontSize: 10, color: COL.muted, formatter: '{value}%' },
        splitLine: { lineStyle: { color: COL.grid } } },
      series: [
        // Original baseline — no longer relevant, shown dotted & de-emphasised.
        { name: 'Baseline', type: 'line', smooth: true, symbol: 'none',
          data: planned,
          lineStyle: { width: 1.6, color: COL.accent, type: 'dotted' } },
        { name: 'Actual', type: 'line', smooth: true, symbol: 'circle', symbolSize: 4,
          data: actual, connectNulls: false,
          lineStyle: { width: 3, color: COL.accent2 },
          itemStyle: { color: COL.accent2 } },
        // Projected (revised EOT curve) — the relevant plan; will become
        // Planned/Baseline-2 once the EoT is granted.
        { name: 'Projected', type: 'line', smooth: true, symbol: 'none',
          data: eot, connectNulls: true,
          lineStyle: { width: 3, color: EOT } },
      ],
    });
  }

  // EOT-final planned cumulative curve (cost-based), revised baseline from
  // TKV_Planned_SCurve_EOT_Final.xlsx (Jun-2024 → Nov-2029). Embedded as a fixed
  // planned baseline (not part of the live Nutstore feed) and overlaid on the
  // S-Curve as the "Projected" line.
  const SCURVE2 = {
    months: ["Jun-24","Jul-24","Aug-24","Sep-24","Oct-24","Nov-24","Dec-24","Jan-25","Feb-25","Mar-25","Apr-25","May-25","Jun-25","Jul-25","Aug-25","Sep-25","Oct-25","Nov-25","Dec-25","Jan-26","Feb-26","Mar-26","Apr-26","May-26","Jun-26","Jul-26","Aug-26","Sep-26","Oct-26","Nov-26","Dec-26","Jan-27","Feb-27","Mar-27","Apr-27","May-27","Jun-27","Jul-27","Aug-27","Sep-27","Oct-27","Nov-27","Dec-27","Jan-28","Feb-28","Mar-28","Apr-28","May-28","Jun-28","Jul-28","Aug-28","Sep-28","Oct-28","Nov-28","Dec-28","Jan-29","Feb-29","Mar-29","Apr-29","May-29","Jun-29","Jul-29","Aug-29","Sep-29","Oct-29","Nov-29"],
    cumulative: [2.41,4.06,4.92,5.56,7.06,8.77,10.64,10.98,11.18,11.23,11.68,12.23,13.16,14.07,14.99,15.88,16.3,16.84,17.28,17.95,18.23,18.65,20.53,23.06,26.63,29.87,31.79,34.21,37.1,39.92,42.55,45.9,48.72,51.39,53.63,56.37,59.96,63.47,66.3,69.42,73.58,76.35,79.36,82.05,84.41,86.92,89.56,92.61,94.24,95.58,96.78,97.46,98.22,98.7,99.16,99.24,99.31,99.36,99.46,99.55,99.62,99.73,99.84,99.93,99.97,100],
  };

  function renderTunnelBars() {
    const wrap = $('#tunnel-bars');
    const te = data.tunnelExc;
    // Active (in-progress) workfronts from the live tunnel workbook, most-advanced
    // first. Falls back to the legacy summary if the workbook isn't available.
    let tunnels;
    if (te && te.areas && te.areas.length) {
      tunnels = te.areas.flatMap((a) => a.workfronts)
        .filter((w) => w.status === 'In Progress')
        .sort((a, b) => b.pct - a.pct)
        .map((w) => ({ name: w.loc, completedM: w.excavated, lengthM: w.design, progressPct: w.pct, uom: w.uom }));
    } else {
      tunnels = (data.tunnel && data.tunnel.tunnels) || [];
    }
    wrap.innerHTML = tunnels.map((t) => `
      <div class="pbar">
        <div class="lab"><span>${t.name} <span class="muted">(${(t.completedM || 0).toLocaleString()} / ${t.lengthM ? t.lengthM.toLocaleString() : '—'} ${/3/.test(t.uom || '') ? 'm³' : 'm'})</span></span><span>${t.progressPct}%</span></div>
        <div class="track"><i data-w="${t.progressPct}"></i></div>
      </div>`).join('') || '<p class="muted">No active tunnel faces.</p>';
    requestAnimationFrame(() => {
      wrap.querySelectorAll('.track > i').forEach((b) => { b.style.width = b.dataset.w + '%'; });
    });
  }

  // Palette for the manpower bars (locations get distinct hues; categories reuse).
  const MP_COLORS = ['#2f7de1', '#e23744', '#36b37e', '#f5a623', '#7c5cff', '#e2681f',
    '#0ea5a4', '#d6427f', '#5b8def', '#8a9a2c', '#c0562a', '#6b7280'];
  function renderManpower() {
    const mp = data.manpower || {};
    const nn = (v) => Number(v || 0).toLocaleString('en-US');
    const locs = (mp.locations || []).filter((l) => l && l.total > 0);
    const mob = mp.mobilizedTotal || { foreigner: 0, otherNepali: 0, localNepali: 0, total: 0 };
    const idl = mp.idleTotal || { foreigner: 0, otherNepali: 0, localNepali: 0, total: 0 };
    // On-site nationality split (top table = everyone on site, incl. idle).
    const nat = locs.length
      ? locs.reduce((a, l) => ({ f: a.f + (l.foreigner || 0), o: a.o + (l.otherNepali || 0), n: a.n + (l.localNepali || 0) }), { f: 0, o: 0, n: 0 })
      : { f: mob.foreigner + idl.foreigner, o: mob.otherNepali + idl.otherNepali, n: mob.localNepali + idl.localNepali };
    const onSite = locs.length ? locs.reduce((a, l) => a + l.total, 0) : (mob.total + idl.total);

    // Gradient-filled horizontal bar (animates from 0 on render).
    const bar = (name, value, max, color, sub) => `
      <div style="margin-bottom:11px">
        <div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin-bottom:4px">
          <span style="font-size:12px;font-weight:600;color:var(--navy)">${name}</span>
          <span style="font-size:12.5px;font-weight:800;color:${color};white-space:nowrap">${nn(value)}${sub ? ` <span style="font-size:9.5px;color:var(--muted);font-weight:600">${sub}</span>` : ''}</span>
        </div>
        <div style="height:9px;background:#eef2f7;border-radius:6px;overflow:hidden">
          <i class="mp-bar" data-w="${max ? Math.max(2, Math.round((value / max) * 100)) : 0}"
             style="display:block;height:100%;width:0;border-radius:6px;background:linear-gradient(90deg,${color},${color}bb);transition:width 1.1s cubic-bezier(.2,.8,.2,1)"></i>
        </div>
      </div>`;
    const tile = (val, label, color, grad) => `
      <div style="background:${grad};border-radius:12px;padding:12px 14px">
        <div style="font-size:23px;font-weight:800;color:${color};letter-spacing:-.5px;line-height:1">${nn(val)}</div>
        <div style="font-size:9px;text-transform:uppercase;letter-spacing:.4px;color:${color}bb;font-weight:700;margin-top:5px">${label}</div>
      </div>`;
    const sub = (t) => `<div class="section-title" style="margin:0 0 12px">${t}</div>`;

    // ---------- Hero tiles ----------
    const hero = `
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:16px">
        ${tile(onSite, 'Total on site', '#1f3b66', 'linear-gradient(135deg,#eaf1fb,#dfeaf8)')}
        ${tile(mob.total, 'Mobilized (working)', '#15764e', 'linear-gradient(135deg,#e8f6ee,#dcefe4)')}
        ${tile(idl.total, 'Idle', idl.total > 0 ? '#9a6b00' : '#5b7c6c', 'linear-gradient(135deg,#fdf4e2,#f9ecd4)')}
        ${tile(nat.f, 'Expatriate / foreign', '#b5502a', 'linear-gradient(135deg,#fbefe8,#f6e4d9)')}
      </div>`;

    // ---------- By location ----------
    const locMax = Math.max(1, ...locs.map((l) => l.total));
    const locBars = locs.map((l, i) => bar(l.name, l.total, locMax, MP_COLORS[i % MP_COLORS.length],
      `${l.foreigner ? l.foreigner + ' exp · ' : ''}${(l.otherNepali || 0) + (l.localNepali || 0)} NP`)).join('');
    const locCard = `<div class="card">${sub('Manpower by location')}
      ${locs.length ? locBars : '<p class="muted">No location breakdown available.</p>'}</div>`;

    // ---------- By category ----------
    const cats = (mp.mobilized || []).filter((c) => c.total > 0).slice().sort((a, b) => b.total - a.total);
    const catMax = Math.max(1, ...cats.map((c) => c.total));
    const catBars = cats.map((c, i) => bar(c.category, c.total, catMax, MP_COLORS[i % MP_COLORS.length],
      c.foreigner ? c.foreigner + ' exp' : '')).join('');
    const catCard = `<div class="card">${sub('Mobilized by role')}
      ${cats.length ? catBars : '<p class="muted">No category breakdown available.</p>'}</div>`;

    // ---------- Composition (nationality) ----------
    const natTot = Math.max(1, nat.f + nat.o + nat.n);
    const pct = (v) => Math.round((v / natTot) * 100);
    const seg = (v, color, label) => (v > 0
      ? `<div title="${label}: ${nn(v)}" style="width:${(v / natTot) * 100}%;background:${color};display:flex;align-items:center;justify-content:center;color:#fff;font-size:10.5px;font-weight:800">${(v / natTot) > 0.07 ? pct(v) + '%' : ''}</div>`
      : '');
    const legend = (color, label, v) => `
      <div style="display:flex;align-items:center;gap:7px">
        <span style="width:11px;height:11px;border-radius:3px;background:${color};flex:none"></span>
        <span style="font-size:11.5px;color:#41506a"><b style="color:var(--navy)">${nn(v)}</b> ${label} <span class="muted">· ${pct(v)}%</span></span>
      </div>`;
    const compCard = `<div class="card">${sub('Workforce composition')}
      <div style="display:flex;height:26px;border-radius:8px;overflow:hidden;margin-bottom:12px">
        ${seg(nat.f, '#2f7de1', 'Foreign')}${seg(nat.o, '#36b37e', 'Other Nepali')}${seg(nat.n, '#f5a623', 'Local Nepali')}
      </div>
      <div style="display:flex;flex-direction:column;gap:8px">
        ${legend('#2f7de1', 'Foreign / expatriate', nat.f)}
        ${legend('#36b37e', 'Other Nepali', nat.o)}
        ${legend('#f5a623', 'Local Nepali (project-affected)', nat.n)}
      </div>
      <div style="display:flex;gap:10px;margin-top:14px;padding-top:12px;border-top:1px solid var(--line)">
        <div style="flex:1;text-align:center"><div style="font-size:18px;font-weight:800;color:#15764e">${nn(mob.total)}</div><div style="font-size:9px;text-transform:uppercase;letter-spacing:.3px;color:var(--muted);font-weight:700;margin-top:2px">Mobilized</div></div>
        <div style="flex:1;text-align:center"><div style="font-size:18px;font-weight:800;color:${idl.total > 0 ? '#9a6b00' : 'var(--muted)'}">${nn(idl.total)}</div><div style="font-size:9px;text-transform:uppercase;letter-spacing:.3px;color:var(--muted);font-weight:700;margin-top:2px">Idle</div></div>
        <div style="flex:1;text-align:center"><div style="font-size:18px;font-weight:800;color:#1f3b66">${mob.total ? Math.round((mob.total / (mob.total + idl.total)) * 100) : 0}%</div><div style="font-size:9px;text-transform:uppercase;letter-spacing:.3px;color:var(--muted);font-weight:700;margin-top:2px">Utilization</div></div>
      </div></div>`;

    // ---------- Idle detail ----------
    const idleRows = (mp.idle || []).filter((r) => r.total > 0).sort((a, b) => b.total - a.total);
    const idleCard = `<div class="card">${sub('Idle manpower — by role')}
      ${idleRows.length ? `<table class="tbl">
        <thead><tr><th>Role</th><th>Foreign</th><th>Nepali</th><th>Total</th></tr></thead>
        <tbody>${idleRows.map((r) => `<tr class="warn"><td>${r.category}</td><td>${r.foreigner || '–'}</td><td>${(r.otherNepali || 0) + (r.localNepali || 0) || '–'}</td><td>${r.total}</td></tr>`).join('')}
          <tr class="total"><td>Total idle</td><td>${idl.foreigner || '–'}</td><td>${(idl.otherNepali || 0) + (idl.localNepali || 0) || '–'}</td><td>${idl.total}</td></tr></tbody>
      </table>` : '<p class="muted">No idle manpower reported — full utilization.</p>'}</div>`;

    $('#mp-date').textContent = mp.date || '—';
    const panel = $('#mp-panel');
    if (panel) {
      panel.innerHTML = hero
        + `<div class="grid row-2" style="align-items:start">${locCard}${catCard}</div>`
        + `<div class="grid row-2" style="align-items:start;margin-top:16px">${compCard}${idleCard}</div>`;
      requestAnimationFrame(() => panel.querySelectorAll('i.mp-bar').forEach((b) => { b.style.width = b.dataset.w + '%'; }));
    }

    // ---------- Executive-summary compact block ----------
    $('#mp-exec-date').textContent = mp.date || '—';
    const exec = $('#mp-exec');
    if (exec && (onSite || mob.total)) {
      const eLocMax = Math.max(1, ...locs.map((l) => l.total));
      const eTile = (val, label, color, grad) => `<div style="background:${grad};border-radius:10px;padding:9px 6px;text-align:center">
        <div style="font-size:18px;font-weight:800;color:${color};line-height:1">${nn(val)}</div>
        <div style="font-size:8px;text-transform:uppercase;letter-spacing:.3px;color:${color}bb;font-weight:700;margin-top:3px">${label}</div></div>`;
      const eLoc = locs.map((l, i) => `
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
          <span style="font-size:11px;color:#41506a;width:118px;flex:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${l.name}</span>
          <span style="flex:1;height:7px;background:#eef2f7;border-radius:5px;overflow:hidden"><i class="mp-bar" data-w="${Math.max(3, Math.round((l.total / eLocMax) * 100))}" style="display:block;height:100%;width:0;border-radius:5px;background:linear-gradient(90deg,${MP_COLORS[i % MP_COLORS.length]},${MP_COLORS[i % MP_COLORS.length]}bb);transition:width 1s cubic-bezier(.2,.8,.2,1)"></i></span>
          <span style="font-size:11.5px;font-weight:800;color:var(--navy);width:32px;text-align:right;flex:none">${nn(l.total)}</span>
        </div>`).join('');
      exec.innerHTML = `
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:12px">
          ${eTile(onSite, 'On site', '#1f3b66', 'linear-gradient(135deg,#eaf1fb,#dfeaf8)')}
          ${eTile(mob.total, 'Mobilized', '#15764e', 'linear-gradient(135deg,#e8f6ee,#dcefe4)')}
          ${eTile(idl.total, 'Idle', idl.total > 0 ? '#9a6b00' : '#5b7c6c', 'linear-gradient(135deg,#fdf4e2,#f9ecd4)')}
        </div>
        ${locs.length ? `<div class="section-title" style="margin:0 0 9px;font-size:11px">By location</div>${eLoc}` : ''}
        <div style="font-size:10.5px;color:var(--muted);margin-top:8px">Composition · ${nn(nat.f)} foreign · ${nn(nat.o + nat.n)} Nepali</div>`;
      requestAnimationFrame(() => exec.querySelectorAll('i.mp-bar').forEach((b) => { b.style.width = b.dataset.w + '%'; }));
    }
  }

  // ---------- Regular Service & Maintenance (B.5) — monthly cost ----------
  let rsmSel = null; // selected month key
  let rsmExp = null; // Set of expanded years in the trend chart (pivot-style collapse)
  let rsmRO = null;  // ResizeObserver so the trend chart fills once its pane is visible
  function renderRsm() {
    const r = data.rsm;
    const panel = $('#rsm-panel'); if (!panel) return;
    const dateEl = $('#rsm-date');
    if (!r || r.missing || !r.months || !r.months.length) {
      if (dateEl) dateEl.textContent = '—';
      panel.innerHTML = '<p class="muted">Awaiting Employer\'s Facilities cost data.</p>';
      return;
    }
    if (dateEl) dateEl.textContent = r.latest || '—';
    if (!rsmSel || !r.byMonth[rsmSel]) rsmSel = r.latestKey;

    const nn = (v) => Math.round(Number(v || 0)).toLocaleString('en-US');
    const money = (v) => 'Rs ' + nn(v);
    const moneyC = (v) => { v = Number(v || 0); return v >= 1e6 ? 'Rs ' + (v / 1e6).toFixed(2) + 'M' : v >= 1e3 ? 'Rs ' + Math.round(v / 1e3) + 'K' : 'Rs ' + Math.round(v); };
    const C = MP_COLORS;

    const selMonth = r.months.find((m) => m.key === rsmSel) || { label: rsmSel, total: 0 };
    const rows = (r.byMonth[rsmSel] || []).slice();
    const selTotal = selMonth.total || rows.reduce((s, x) => s + x.amount, 0);
    const curYear = Math.max(...r.months.map((m) => m.year));
    const ytd = r.months.filter((m) => m.year === curYear && !m.lump).reduce((s, m) => s + m.total, 0);
    const realMonths = r.months.filter((m) => !m.lump);
    const avg = realMonths.length ? realMonths.reduce((s, m) => s + m.total, 0) / realMonths.length : 0;
    // Colour each category consistently across months (by all-time rank).
    const catColor = {}; r.totals.forEach((t, i) => { catColor[t.category] = C[i % C.length]; });

    // ---------- Year grouping for the trend chart (collapsible like the pivot) ----------
    const yearsAll = [...new Set(r.months.map((m) => m.year))].sort((a, b) => a - b);
    const monthsByYear = {}, yearHasMonths = {}, yearTotal = {};
    yearsAll.forEach((y) => {
      monthsByYear[y] = r.months.filter((m) => m.year === y);
      yearHasMonths[y] = monthsByYear[y].some((m) => !m.lump);
      yearTotal[y] = monthsByYear[y].reduce((s, m) => s + m.total, 0);
    });
    // First render: expand the latest year that has months; earlier years stay collapsed.
    if (rsmExp === null) { const ry = yearsAll.filter((y) => yearHasMonths[y]); rsmExp = new Set(ry.length ? [ry[ry.length - 1]] : []); }
    const yearCats = (y) => {
      const agg = {}; for (const m of monthsByYear[y]) for (const x of (r.byMonth[m.key] || [])) agg[x.category] = (agg[x.category] || 0) + x.amount;
      return Object.entries(agg).map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount);
    };
    // Flatten years into chart items — a collapsed year is one bar; an expanded one shows its months.
    const items = [];
    for (const y of yearsAll) {
      if (!yearHasMonths[y]) { items.push({ kind: 'yearlump', year: y, label: String(y), total: yearTotal[y] }); continue; }
      if (rsmExp.has(y)) monthsByYear[y].filter((m) => !m.lump).forEach((m) => items.push({ kind: 'month', key: m.key, label: m.label, total: m.total, year: y }));
      else items.push({ kind: 'year', year: y, label: String(y), total: yearTotal[y] });
    }
    // Clickable year toggles (▸ collapsed / ▾ expanded), mirroring the pivot's +/-.
    const yrChips = yearsAll.map((y) => {
      const can = yearHasMonths[y], on = rsmExp.has(y);
      return `<span class="rsm-yr" data-y="${y}" style="display:inline-flex;align-items:center;gap:3px;font-size:11px;font-weight:700;padding:3px 9px;border-radius:20px;margin-left:6px;border:1px solid ${on ? '#2f7de1' : 'var(--line)'};color:${on ? '#2f7de1' : 'var(--muted)'};background:${on ? '#eaf1fb' : '#fff'};cursor:${can ? 'pointer' : 'default'};${can ? '' : 'opacity:.55'}">${can ? (on ? '▾' : '▸') + ' ' : ''}${y}</span>`;
    }).join('');
    const trendExtra = `<span style="display:flex;align-items:center;font-weight:600"><span class="muted" style="font-size:10.5px">expand year</span>${yrChips}</span>`;

    const tile = (val, label, color, grad) => `
      <div style="background:${grad};border-radius:12px;padding:12px 14px">
        <div style="font-size:21px;font-weight:800;color:${color};letter-spacing:-.5px;line-height:1.05">${moneyC(val)}</div>
        <div style="font-size:9px;text-transform:uppercase;letter-spacing:.4px;color:${color}bb;font-weight:700;margin-top:5px">${label}</div>
      </div>`;
    const sub = (t, extra) => `<div class="section-title" style="margin:0 0 12px;display:flex;justify-content:space-between;align-items:baseline"><span>${t}</span>${extra || ''}</div>`;
    const bar = (name, value, max, color, right) => `
      <div style="margin-bottom:11px">
        <div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin-bottom:4px">
          <span style="font-size:12px;font-weight:600;color:var(--navy);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${name}</span>
          <span style="font-size:12px;font-weight:800;color:${color};white-space:nowrap">${right}</span>
        </div>
        <div style="height:9px;background:#eef2f7;border-radius:6px;overflow:hidden">
          <i class="rsm-bar" data-w="${max ? Math.max(2, Math.round((value / max) * 100)) : 0}"
             style="display:block;height:100%;width:0;border-radius:6px;background:linear-gradient(90deg,${color},${color}bb);transition:width 1.1s cubic-bezier(.2,.8,.2,1)"></i>
        </div>
      </div>`;

    // ---------- Hero tiles ----------
    const hero = `
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:16px">
        ${tile(selTotal, selMonth.label + ' — cost', '#1f3b66', 'linear-gradient(135deg,#eaf1fb,#dfeaf8)')}
        ${tile(ytd, curYear + ' to date', '#15764e', 'linear-gradient(135deg,#e8f6ee,#dcefe4)')}
        ${tile(avg, 'Avg / month', '#8250c4', 'linear-gradient(135deg,#f1ebfb,#e7dcf7)')}
        ${tile(r.grandTotal, 'All-time total', '#b5502a', 'linear-gradient(135deg,#fbefe8,#f6e4d9)')}
      </div>`;

    // ---------- Month selector ----------
    const opts = r.months.slice().reverse().map((m) =>
      `<option value="${m.key}"${m.key === rsmSel ? ' selected' : ''}>${m.label}${m.lump ? ' (full year)' : ''} — ${money(m.total)}</option>`).join('');
    const selector = `
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        <span style="font-size:11.5px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.4px">Month</span>
        <select id="rsm-month" style="padding:7px 11px;border:1px solid var(--line);border-radius:9px;font-size:13px;font-weight:700;color:var(--navy);background:#fff;cursor:pointer;min-width:230px">${opts}</select>
        <span style="font-size:12px;color:var(--muted)">${rows.length} cost heads · <b style="color:var(--navy)">${money(selTotal)}</b></span>
      </div>`;

    // ---------- Selected-month breakdown ----------
    const selMax = Math.max(1, ...rows.map((x) => x.amount));
    const selBars = rows.map((x) => bar(x.category, x.amount, selMax, catColor[x.category] || C[0],
      `${money(x.amount)} <span style="font-size:9.5px;color:var(--muted);font-weight:600">${Math.round((x.amount / (selTotal || 1)) * 100)}%</span>`)).join('');
    const breakCard = `<div class="card">${sub('Cost breakdown — ' + selMonth.label)}
      ${rows.length ? selBars : '<p class="muted">No cost recorded for this month.</p>'}</div>`;

    // ---------- All-time category ranking ----------
    const tMax = Math.max(1, ...r.totals.map((t) => t.amount));
    const totalBars = r.totals.map((t) => bar(t.category, t.amount, tMax, catColor[t.category],
      `${money(t.amount)} <span style="font-size:9.5px;color:var(--muted);font-weight:600">${Math.round((t.amount / (r.grandTotal || 1)) * 100)}%</span>`)).join('');
    const rankCard = `<div class="card">${sub('Cost by category', '<span class="muted" style="font-weight:600">all-time</span>')}
      <div style="max-height:430px;overflow-y:auto;padding-right:4px">${totalBars}</div></div>`;

    // ---------- Layout ----------
    panel.innerHTML = hero
      + `<div class="card" style="margin-bottom:16px">${selector}</div>`
      + `<div class="card" style="margin-bottom:16px">${sub('Monthly cost trend', trendExtra)}<div id="rsm-chart" style="height:300px"></div></div>`
      + `<div class="grid row-2" style="align-items:start">${breakCard}${rankCard}</div>`;
    requestAnimationFrame(() => panel.querySelectorAll('i.rsm-bar').forEach((b) => { b.style.width = b.dataset.w + '%'; }));

    // Month dropdown → reselect.
    const sel = $('#rsm-month');
    if (sel) sel.addEventListener('change', (e) => { rsmSel = e.target.value; renderRsm(); });
    // Year expand/collapse chips (mirror the pivot's +/-).
    panel.querySelectorAll('.rsm-yr').forEach((el) => el.addEventListener('click', () => {
      const y = Number(el.dataset.y); if (!yearHasMonths[y]) return;
      if (rsmExp.has(y)) rsmExp.delete(y); else rsmExp.add(y); renderRsm();
    }));

    // ---------- Monthly trend chart ----------
    const ch = makeChart('rsm-chart');
    ch.setOption({
      tooltip: {
        trigger: 'axis', axisPointer: { type: 'shadow' }, confine: true, enterable: true,
        extraCssText: 'max-height:320px;overflow-y:auto',
        formatter: (ps) => {
          const it = items[ps[0].dataIndex]; if (!it) return '';
          const cats = it.kind === 'month' ? (r.byMonth[it.key] || []) : yearCats(it.year);
          const hint = it.kind === 'year' ? '<div style="color:#2f7de1;font-size:10.5px;margin:2px 0 3px">click to expand months →</div>' : '';
          return `<b>${it.label}${it.kind !== 'month' ? ' · year' : ''}</b><br/>` + hint
            + cats.slice(0, 8).map((x) => `${x.category}: <b>${money(x.amount)}</b>`).join('<br/>')
            + (cats.length > 8 ? '<br/>…' : '')
            + `<hr style="border:0;border-top:1px solid #e3e9f2;margin:5px 0"/>Total: <b>${money(it.total)}</b>`;
        },
      },
      grid: { left: 62, right: 16, top: 12, bottom: 52 },
      xAxis: { type: 'category', data: items.map((it) => it.label),
        axisLabel: { fontSize: 10, color: COL.muted, rotate: 42, interval: 0,
          formatter: (v, i) => (items[i] && items[i].kind === 'year' ? '▸ ' + v : v) },
        axisLine: { lineStyle: { color: '#cfd8e6' } } },
      yAxis: { type: 'value', name: 'NRs', nameTextStyle: { fontSize: 10, color: COL.muted },
        splitLine: { lineStyle: { color: COL.grid } },
        axisLabel: { fontSize: 10, color: COL.muted, formatter: (v) => (v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? Math.round(v / 1e3) + 'K' : v) } },
      series: [{
        type: 'bar', data: items.map((it) => ({ value: Math.round(it.total),
          itemStyle: { color: it.kind === 'month' ? (it.key === rsmSel ? '#e2681f' : '#2f7de1') : '#1f3b66', borderRadius: [4, 4, 0, 0] } })),
        barMaxWidth: 40,
      }],
    }, true);
    ch.off('click');
    ch.on('click', (p) => {
      const it = items[p.dataIndex]; if (!it) return;
      if (it.kind === 'year') { rsmExp.add(it.year); renderRsm(); }
      else if (it.kind === 'month') { rsmSel = it.key; renderRsm(); }
    });
    // The chart may init while its panel is hidden (0-width). Resize now, and again
    // whenever the container gains size (i.e. when the section becomes visible).
    setTimeout(() => { const c = charts['rsm-chart']; if (c) c.resize(); }, 80);
    if (rsmRO) rsmRO.disconnect();
    if (typeof ResizeObserver !== 'undefined') {
      rsmRO = new ResizeObserver(() => { const c = charts['rsm-chart']; if (c) c.resize(); });
      rsmRO.observe(document.getElementById('rsm-chart'));
    }
  }

  // ---------- Electricity (NEA billing) — monthly cost by connection ----------
  let elecSel = null; // selected month key
  let elecExp = null; // Set of expanded years in the trend chart
  let elecRO = null;  // ResizeObserver so the trend chart fills once its pane is visible
  function renderElec() {
    const e = data.electricity;
    const panel = $('#elec-panel'); if (!panel) return;
    if (!e || e.missing || !e.months || !e.months.length) {
      panel.innerHTML = '<p class="muted">Awaiting electricity data.</p>';
      return;
    }
    if (!elecSel || !e.byMonth[elecSel]) elecSel = e.latestKey;

    const nn = (v) => Math.round(Number(v || 0)).toLocaleString('en-US');
    const money = (v) => 'Rs ' + nn(v);
    const moneyC = (v) => { v = Number(v || 0); return v >= 1e6 ? 'Rs ' + (v / 1e6).toFixed(2) + 'M' : v >= 1e3 ? 'Rs ' + Math.round(v / 1e3) + 'K' : 'Rs ' + Math.round(v); };
    const C = MP_COLORS;

    const selMonth = e.months.find((m) => m.key === elecSel) || { label: elecSel, total: 0, units: 0 };
    const rows = (e.byMonth[elecSel] || []).slice();
    const selTotal = selMonth.total || rows.reduce((s, x) => s + x.amount, 0);
    const curYear = Math.max(...e.months.map((m) => m.year));
    const ytd = e.months.filter((m) => m.year === curYear).reduce((s, m) => s + m.total, 0);
    const avg = e.months.length ? e.months.reduce((s, m) => s + m.total, 0) / e.months.length : 0;
    // consistent colour per connection by all-time rank
    const locColor = {}; e.locations.forEach((t, i) => { locColor[t.location] = C[i % C.length]; });

    const tile = (val, label, color, grad, sub) => `
      <div style="background:${grad};border-radius:12px;padding:12px 14px">
        <div style="font-size:21px;font-weight:800;color:${color};letter-spacing:-.5px;line-height:1.05">${moneyC(val)}</div>
        <div style="font-size:9px;text-transform:uppercase;letter-spacing:.4px;color:${color}bb;font-weight:700;margin-top:5px">${label}${sub ? ` <span style="text-transform:none;letter-spacing:0">· ${sub}</span>` : ''}</div>
      </div>`;
    const sub = (t, extra) => `<div class="section-title" style="margin:0 0 12px;display:flex;justify-content:space-between;align-items:baseline"><span>${t}</span>${extra || ''}</div>`;
    const bar = (name, value, max, color, right) => `
      <div style="margin-bottom:11px">
        <div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin-bottom:4px">
          <span style="font-size:12px;font-weight:600;color:var(--navy);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${name}</span>
          <span style="font-size:12px;font-weight:800;color:${color};white-space:nowrap">${right}</span>
        </div>
        <div style="height:9px;background:#eef2f7;border-radius:6px;overflow:hidden">
          <i class="elec-bar" data-w="${max ? Math.max(2, Math.round((value / max) * 100)) : 0}"
             style="display:block;height:100%;width:0;border-radius:6px;background:linear-gradient(90deg,${color},${color}bb);transition:width 1.1s cubic-bezier(.2,.8,.2,1)"></i>
        </div>
      </div>`;

    const hero = `
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:16px">
        ${tile(selTotal, selMonth.label, '#1f3b66', 'linear-gradient(135deg,#eaf1fb,#dfeaf8)', (selMonth.units || 0).toLocaleString() + ' kWh')}
        ${tile(ytd, curYear + ' to date', '#15764e', 'linear-gradient(135deg,#e8f6ee,#dcefe4)')}
        ${tile(avg, 'Avg / month', '#8250c4', 'linear-gradient(135deg,#f1ebfb,#e7dcf7)')}
        ${tile(e.grandTotal, 'All-time total', '#b5502a', 'linear-gradient(135deg,#fbefe8,#f6e4d9)', e.meterCount + ' meters')}
      </div>`;

    // Year grouping for the trend chart (collapsible like the RSM panel).
    const yearsAll = [...new Set(e.months.map((m) => m.year))].sort((a, b) => a - b);
    const monthsByYear = {}, yearTotal = {};
    yearsAll.forEach((y) => { monthsByYear[y] = e.months.filter((m) => m.year === y); yearTotal[y] = monthsByYear[y].reduce((s, m) => s + m.total, 0); });
    if (elecExp === null) elecExp = new Set(yearsAll.length ? [yearsAll[yearsAll.length - 1]] : []);
    const yearLocs = (y) => { const agg = {}; for (const m of monthsByYear[y]) for (const x of (e.byMonth[m.key] || [])) agg[x.location] = (agg[x.location] || 0) + x.amount; return Object.entries(agg).map(([location, amount]) => ({ location, amount })).sort((a, b) => b.amount - a.amount); };
    const items = [];
    for (const y of yearsAll) {
      if (elecExp.has(y)) monthsByYear[y].forEach((m) => items.push({ kind: 'month', key: m.key, label: m.label, total: m.total, year: y }));
      else items.push({ kind: 'year', year: y, label: String(y), total: yearTotal[y] });
    }
    const yrChips = yearsAll.map((y) => {
      const on = elecExp.has(y);
      return `<span class="elec-yr" data-y="${y}" style="display:inline-flex;align-items:center;gap:3px;font-size:11px;font-weight:700;padding:3px 9px;border-radius:20px;margin-left:6px;border:1px solid ${on ? '#2f7de1' : 'var(--line)'};color:${on ? '#2f7de1' : 'var(--muted)'};background:${on ? '#eaf1fb' : '#fff'};cursor:pointer">${(on ? '▾' : '▸') + ' '}${y}</span>`;
    }).join('');
    const trendExtra = `<span style="display:flex;align-items:center;font-weight:600"><span class="muted" style="font-size:10.5px">expand year</span>${yrChips}</span>`;

    const opts = e.months.slice().reverse().map((m) =>
      `<option value="${m.key}"${m.key === elecSel ? ' selected' : ''}>${m.label} — ${money(m.total)}</option>`).join('');
    const selector = `
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        <span style="font-size:11.5px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.4px">Month</span>
        <select id="elec-month" style="padding:7px 11px;border:1px solid var(--line);border-radius:9px;font-size:13px;font-weight:700;color:var(--navy);background:#fff;cursor:pointer;min-width:210px">${opts}</select>
        <span style="font-size:12px;color:var(--muted)">${rows.length} connections · <b style="color:var(--navy)">${money(selTotal)}</b></span>
      </div>`;

    const selMax = Math.max(1, ...rows.map((x) => x.amount));
    const selBars = rows.map((x) => bar(x.location, x.amount, selMax, locColor[x.location] || C[0],
      `${money(x.amount)} <span style="font-size:9.5px;color:var(--muted);font-weight:600">${Math.round((x.amount / (selTotal || 1)) * 100)}%</span>`)).join('');
    const breakCard = `<div class="card">${sub('Cost by connection — ' + selMonth.label)}
      ${rows.length ? selBars : '<p class="muted">No billing recorded for this month.</p>'}</div>`;

    const tMax = Math.max(1, ...e.locations.map((t) => t.amount));
    const totalBars = e.locations.map((t) => bar(t.location, t.amount, tMax, locColor[t.location],
      `${money(t.amount)} <span style="font-size:9.5px;color:var(--muted);font-weight:600">${Math.round((t.amount / (e.grandTotal || 1)) * 100)}%</span>`)).join('');
    const rankCard = `<div class="card">${sub('Cost by connection', '<span class="muted" style="font-weight:600">all-time</span>')}
      <div style="max-height:430px;overflow-y:auto;padding-right:4px">${totalBars}</div></div>`;

    panel.innerHTML = hero
      + `<div class="card" style="margin-bottom:16px">${selector}</div>`
      + `<div class="card" style="margin-bottom:16px">${sub('Monthly electricity cost', trendExtra)}<div id="elec-chart" style="height:300px"></div></div>`
      + `<div class="grid row-2" style="align-items:start">${breakCard}${rankCard}</div>`;
    requestAnimationFrame(() => panel.querySelectorAll('i.elec-bar').forEach((b) => { b.style.width = b.dataset.w + '%'; }));

    const selEl = $('#elec-month');
    if (selEl) selEl.addEventListener('change', (ev) => { elecSel = ev.target.value; renderElec(); });
    panel.querySelectorAll('.elec-yr').forEach((el) => el.addEventListener('click', () => {
      const y = Number(el.dataset.y); if (elecExp.has(y)) elecExp.delete(y); else elecExp.add(y); renderElec();
    }));

    const ch = makeChart('elec-chart');
    ch.setOption({
      tooltip: {
        trigger: 'axis', axisPointer: { type: 'shadow' }, confine: true, enterable: true,
        extraCssText: 'max-height:320px;overflow-y:auto',
        formatter: (ps) => {
          const it = items[ps[0].dataIndex]; if (!it) return '';
          const locs = it.kind === 'month' ? (e.byMonth[it.key] || []) : yearLocs(it.year);
          const hint = it.kind === 'year' ? '<div style="color:#2f7de1;font-size:10.5px;margin:2px 0 3px">click to expand months →</div>' : '';
          return `<b>${it.label}${it.kind !== 'month' ? ' · year' : ''}</b><br/>` + hint
            + locs.slice(0, 8).map((x) => `${x.location}: <b>${money(x.amount)}</b>`).join('<br/>')
            + (locs.length > 8 ? '<br/>…' : '')
            + `<hr style="border:0;border-top:1px solid #e3e9f2;margin:5px 0"/>Total: <b>${money(it.total)}</b>`;
        },
      },
      grid: { left: 62, right: 16, top: 12, bottom: 52 },
      xAxis: { type: 'category', data: items.map((it) => it.label),
        axisLabel: { fontSize: 10, color: COL.muted, rotate: 42, interval: 0,
          formatter: (v, i) => (items[i] && items[i].kind === 'year' ? '▸ ' + v : v) },
        axisLine: { lineStyle: { color: '#cfd8e6' } } },
      yAxis: { type: 'value', name: 'NRs', nameTextStyle: { fontSize: 10, color: COL.muted },
        splitLine: { lineStyle: { color: COL.grid } },
        axisLabel: { fontSize: 10, color: COL.muted, formatter: (v) => (v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? Math.round(v / 1e3) + 'K' : v) } },
      series: [{
        type: 'bar', data: items.map((it) => ({ value: Math.round(it.total),
          itemStyle: { color: it.kind === 'month' ? (it.key === elecSel ? '#e2681f' : '#e0a52e') : '#1f3b66', borderRadius: [4, 4, 0, 0] } })),
        barMaxWidth: 40,
      }],
    }, true);
    ch.off('click');
    ch.on('click', (p) => { const it = items[p.dataIndex]; if (!it) return; if (it.kind === 'year') { elecExp.add(it.year); renderElec(); } else if (it.kind === 'month') { elecSel = it.key; renderElec(); } });
    setTimeout(() => { const c = charts['elec-chart']; if (c) c.resize(); }, 80);
    if (elecRO) elecRO.disconnect();
    if (typeof ResizeObserver !== 'undefined') {
      elecRO = new ResizeObserver(() => { const c = charts['elec-chart']; if (c) c.resize(); });
      elecRO.observe(document.getElementById('elec-chart'));
    }
  }

  // Expandable chart-detail panels. Each collapses back to its hint via the ✕.
  const DETAIL_HINTS = {
    'f-evdetail': 'Click a slice to see its contribution.',
    'f-donut-detail': 'Click “Certified” to see the breakdown.',
    'f-bardetail': 'NPR millions received per certificate.',
    'cv-donut-detail': 'Click a slice to see its matters.',
    'cv-scatter-detail': 'Click a dot to see the matter’s details.',
    'cv-expo-detail': 'Click a bar to see the claim summary.',
  };
  function expandDetail(id, html) {
    const el = document.getElementById(id);
    if (!el) return;
    el.style.position = 'relative'; // anchors the ✕ to the panel's top-right
    el.innerHTML = `<button class="detail-x" data-close="${id}" title="Collapse details"`
      + ` aria-label="Collapse details">✕</button>` + html;
  }
  function collapseDetail(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.style.position = '';
    el.innerHTML = DETAIL_HINTS[id] || '';
  }
  // One delegated listener — panels are re-rendered on every refresh.
  document.addEventListener('click', (e) => {
    if (!e.target.closest) return;
    const b = e.target.closest('[data-close]');
    if (b) { collapseDetail(b.getAttribute('data-close')); return; }
    // Chronology "View all" toggle in the claims detail panel.
    const m = e.target.closest('[data-cvmore]');
    if (m) {
      const ul = m.parentElement && m.parentElement.querySelector('.cv-time');
      if (ul) { const collapsed = ul.classList.toggle('collapsed'); m.textContent = collapsed ? `View all ${ul.children.length} →` : 'Show less ↑'; }
    }
  });

  // IPC status shows exactly what the source workbook says (e.g. "Completed",
  // "Remaining", "NPR 28,967.09 Rem.", "Under Review"). ipcStatusLabel only
  // classifies that text so the badge gets a colour.
  function ipcStatusLabel(s) {
    const t = (s || '').toLowerCase();
    if (/reject/.test(t)) return 'Rejected';
    if (/settl|complete|paid/.test(t)) return 'Settled';
    if (/partial/.test(t)) return 'Partial';
    if (/remain|\brem\b/.test(t)) return 'Remaining';
    if (/submit/.test(t)) return 'Submitted';
    return 'Under Review';
  }
  // Badge colour per status: Settled green, Partial amber, Remaining/Rejected red,
  // Submitted neutral (awaiting certification).
  const ipcStatusClass = (label) => (label === 'Settled' ? 'ok' : label === 'Rejected' || label === 'Remaining' ? 'bad' : label === 'Submitted' ? 'neu' : 'warn');
  // The sheet's own status text, escaped for HTML.
  const ipcStatusText = (s) => String((s || '').trim() || '—').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  function renderIpc() {
    // Interim Payment Certificates only — the Advance Payment is a separate
    // instrument, never listed under IPCs. The Exec Summary shows just the
    // latest few; the full register lives in the Financial panel.
    // Newest first by IPC number so a just-submitted IPC (no certified date) still
    // leads the list instead of sinking to the bottom.
    const ipcNum = (i) => { const m = String(i.ipc).match(/\d+/); return m ? +m[0] : 0; };
    const all = ((data.financeDetail && data.financeDetail.ipcs) || [])
      .filter((i) => !i.isAdvance)
      .slice()
      .sort((a, b) => ipcNum(b) - ipcNum(a));
    const rows = all.slice(0, 5);
    $('#ipc-count').textContent = all.length ? `latest ${rows.length} of ${all.length}` : '—';
    if (!rows.length) return;
    const fmtDate = (iso) => {
      if (!iso) return '—';
      const d = new Date(iso + 'T00:00:00Z');
      const m = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
      return d.getUTCDate() + ' ' + m + ' ' + d.getUTCFullYear();
    };
    const usdM = (v) => (v ? (v / 1e6).toFixed(2) : '–');
    const nprM = (v) => (v ? (v / 1e6).toFixed(1) : '–');
    const ipcRow = (r) => {
      const lab = ipcStatusLabel(r.status);
      const cls = ipcStatusClass(lab);
      return `<tr class="${cls}">
        <td>${r.ipc}</td><td>${fmtDate(r.certifiedDate)}</td>
        <td>${usdM(r.netUSD)}</td><td>${nprM(r.netNPR)}</td>
        <td>${ipcStatusText(r.status)}</td></tr>`;
    };
    $('#ipc-table').innerHTML = `
      <table class="tbl">
        <thead><tr><th>IPC</th><th>Certified</th><th>Net (USD M)</th>
          <th>Net (NPR M)</th><th>Status</th></tr></thead>
        <tbody>${rows.map(ipcRow).join('')}</tbody>
      </table>`;
  }

  // Interactive 3D tunnel areas — section progress + on-image hotspot coords
  // (% of render). Progress synced to the Weekly Technical Progress Review
  // (Meeting No. 29 / PPT 45, data date 03-Jul-2026).
  const T3D_ASSET_BASE = 'assets/'; // standalone file overrides with the Vercel URL
  const TUNNEL_AREAS = [
    { id: 'headwork', label: 'Headwork & HRT', image: 'tunnel-headwork.png', dataDate: '03 Jul 2026', sections: [
      { name: 'Adit #1', design: '167.77 m', excavated: '167.77 m', pct: 100, x: 58.4, y: 32.6 },
      { name: 'Connecting Tunnel', design: '93.85 m', excavated: '59.75 m', pct: 63.67, x: 45.8, y: 34.4 },
      { name: 'Construction Adit Tunnel', design: '21.60 m', excavated: '21.60 m', pct: 100, x: 43.3, y: 51.7 },
      { name: 'Headpond Layer 1~4', design: '11,959.47 m³', excavated: '11,959.47 m³', pct: 100, x: 25.1, y: 54.7 },
      { name: 'Spillway Tunnel', design: '291.00 m', excavated: '291.00 m', pct: 100, x: 60.3, y: 67.1 },
      { name: 'HRT-F1', design: '1,535.57 m', excavated: '534.97 m', pct: 34.84, x: 14.8, y: 66.8 },
    ] },
    { id: 'headrace', label: 'Headrace', image: 'tunnel-headrace.jpg', dataDate: '03 Jul 2026', sections: [
      { name: 'Adit #4', design: '407.34 m', excavated: '390.00 m', pct: 95.74, x: 45.4, y: 41.7 },
      { name: 'Access to Valve Chamber', design: '183.21 m', excavated: '84.90 m', pct: 46.34, x: 42.8, y: 51.2 },
      { name: 'Surge Chamber', design: '14,392.35 m³', pct: null, x: 26.6, y: 22.8 },
      { name: 'Valve Chamber', design: '14,518.80 m³', pct: null, x: 16.7, y: 36.4 },
      { name: 'Vertical Pressure Shaft', design: '114.44 m', pct: null, x: 11.1, y: 53.5 },
      { name: 'Lower Bend Shaft', design: '28.72 m', excavated: '7.20 m', pct: 25.07, x: 11, y: 76.6 },
      { name: 'Upper Bend Shaft', design: '28.72 m', pct: null, x: 11.9, y: 38.7 },
      { name: 'Headrace Tunnel (F1~F7)', design: '8,110.28 m', excavated: '564.66 m', pct: 6.96, x: 57, y: 21.2 },
    ] },
    { id: 'powerhouse', label: 'Powerhouse', image: 'tunnel-powerhouse.jpg', dataDate: '03 Jul 2026', sections: [
      { name: 'Cable Ventilation Tunnel', design: '95.89 m', excavated: '95.89 m', pct: 100, x: 33.1, y: 80.1 },
      { name: 'Construction Tunnel', design: '57.92 m', excavated: '57.92 m', pct: 100, x: 49.2, y: 75 },
      { name: 'Main Access Tunnel', design: '285.63 m', excavated: '285.63 m', pct: 100, x: 67, y: 81.9 },
      { name: 'BusDuct Gallery 1~3', design: '100.5 m', excavated: '100.5 m', pct: 100, x: 34, y: 50.9 },
      { name: 'Access to HPT', design: '117.35 m', excavated: '117.35 m', pct: 100, x: 68.7, y: 49.6 },
      { name: 'HPT & U/S Manifold (1~4)', design: '19.60 m & 91.75 m', excavated: '19.60 m & 91.75 m', pct: 100, x: 46.2, y: 52.5 },
      { name: 'Access to TRC', design: '65.77 m', excavated: '65.77 m', pct: 100, x: 30.5, y: 72 },
      { name: 'TRC Layer-1~2', design: '12,360.00 m³', excavated: '12,360.00 m³', pct: 100, x: 24.7, y: 49.9 },
      { name: 'PHC Layer-1~6', design: '29,184.41 m³', excavated: '17,581.17 m³', pct: 60.24, x: 41.8, y: 42.9 },
      { name: 'Tailrace Tunnel', design: '602.50 m', excavated: '18.10 m', pct: 3.22, x: 10.7, y: 60 },
    ] },
  ];
  const t3dColor = (p) =>
    (p == null ? '#9aa7b8' : p >= 99.5 ? '#36b37e' : p >= 50 ? '#2f7de1' : p >= 25 ? '#f5a623' : '#e5554e');
  // Overlay each 3D section's progress from the live Daily Tunnel Progress file.
  // Only the % / excavated / design are pulled from the file — the images, hotspot
  // positions and section list stay fixed. Names are matched normalised (ignoring
  // case, punctuation and "(...)"); aggregate sections list their source workfronts.
  const TUN_SRC = {
    'Connecting Tunnel': ['U/S Connecting Tunnel (UTK-TKV)', 'D/S Connecting Tunnel (UTK-TKV)'],
    'Headpond Layer 1~4': ['Headpond 1st Layer', 'Headpond 2nd Layer', 'Headpond 3rd Layer', 'Headpond 4th Layer'],
    'HRT-F1': ['HRT Face-1 Tunnel'],
    'Headrace Tunnel (F1~F7)': ['HRT Face-1 Tunnel', 'HRT Face-2 Tunnel', 'HRT Face-3 Tunnel', 'HRT Face-4 Tunnel', 'HRT Face-5 Tunnel', 'HRT Face-6 Tunnel', 'HRT Face-7 Tunnel'],
    'BusDuct Gallery 1~3': ['Bus Duct Gallery-1', 'Bus Duct Gallery-2', 'Bus Duct Gallery-3'],
    'Access to HPT': ['Access To Horizontal Pressure Tunnel'],
    'HPT & U/S Manifold (1~4)': ['Horizontal Pressure Tunnel', 'U/S Manifold Branch-1,2,3&4'],
    'TRC Layer-1~2': ['Transforemer Cavern 1st Layer', 'Transforemer Cavern 2nd Layer'],
    'PHC Layer-1~6': ['Powerhouse Cavern 1st Layer', 'Powerhouse Cavern 2nd Layer', 'Powerhouse Cavern 3rd Layer', 'Powerhouse Cavern 4th Layer'],
    'Tailrace Tunnel': ['Tailrace Tunnel (TRT)'],
  };
  const tunNorm = (s) => String(s || '').toLowerCase().replace(/\([^)]*\)/g, '').replace(/[^a-z0-9]/g, '');
  function overlayTunnelExc() {
    const te = data && data.tunnelExc;
    if (!te || !te.areas || !te.areas.length) return;
    const wf = {};
    for (const a of te.areas) for (const w of a.workfronts) wf[tunNorm(w.loc)] = w;
    for (const area of TUNNEL_AREAS) {
      for (const s of area.sections) {
        const names = TUN_SRC[s.name] || [s.name];
        let d = 0, e = 0, wk = 0, uom = 'm', found = 0, allDone = true;
        for (const nm of names) { const w = wf[tunNorm(nm)]; if (w) { d += w.design || 0; e += w.excavated || 0; wk += w.weekAdvance || 0; uom = w.uom; found++; if (w.status !== 'Complete') allDone = false; } }
        if (found) {
          const done = allDone || (d && e >= d * 0.9995);
          s.pct = done ? 100 : (d ? Math.round((e / d) * 1000) / 10 : 0);
          s.excavated = (Math.round(e * 100) / 100).toLocaleString() + ' ' + uom;
          s.design = (Math.round(d * 100) / 100).toLocaleString() + ' ' + uom;
          s.status = done ? 'Complete' : s.pct > 0 ? 'In Progress' : 'Not Started';
          s.weekAdvance = Math.round(wk * 100) / 100;
        }
      }
      // Data date = the workbook's "This Week Progress" date (the team updates it).
      if (te.weekDate) area.dataDate = te.weekDate;
      else if (te.sheet) area.dataDate = te.sheet;
    }
  }
  let t3dArea = TUNNEL_AREAS[0];

  function renderTunnel3D() {
    const tabs = document.getElementById('t3d-tabs');
    const img = document.getElementById('t3d-img');
    const wrap = document.querySelector('.t3d-wrap');
    const legend = document.getElementById('t3d-legend');
    const detail = document.getElementById('t3d-detail');
    if (!tabs || !img || !wrap || !legend || !detail) return;
    const pctTxt = (p) => (p == null ? '—' : p + '%');
    // Calibration mode (admin "Calibrate dots" button, or ?cal=1): drag the
    // hotspot dots onto their tunnels, then "Copy coords" to get the x/y JSON.
    let calMode = new URLSearchParams(location.search).get('cal') === '1' || location.hash.includes('cal');
    const enableCal = (area) => {
      const readout = () => {
        detail.innerHTML =
          '<div class="dn">Calibration — drag each dot onto its tunnel</div>' +
          '<pre style="white-space:pre-wrap;font-size:10.5px;max-height:200px;overflow:auto;background:#eef2f7;padding:8px;border-radius:6px;margin:8px 0">' +
          area.sections.map((s) => s.name + ' → x:' + s.x + ' y:' + s.y).join('\n') + '</pre>' +
          '<button id="cal-copy" class="t3d-tab active" style="cursor:pointer">Copy coords JSON</button>';
        const btn = document.getElementById('cal-copy');
        if (btn) btn.onclick = () => {
          navigator.clipboard.writeText(JSON.stringify(area.sections.map((s) => ({ name: s.name, x: s.x, y: s.y }))));
          btn.textContent = 'Copied ✓';
        };
      };
      wrap.querySelectorAll('.t3d-dot').forEach((d, i) => {
        d.classList.remove('pulse');
        d.style.cursor = 'grab';
        d.addEventListener('mousedown', (e) => {
          e.preventDefault(); e.stopPropagation();
          const r = wrap.getBoundingClientRect();
          const move = (ev) => {
            const x = Math.min(100, Math.max(0, Math.round((ev.clientX - r.left) / r.width * 1000) / 10));
            const y = Math.min(100, Math.max(0, Math.round((ev.clientY - r.top) / r.height * 1000) / 10));
            area.sections[i].x = x; area.sections[i].y = y;
            d.style.left = x + '%'; d.style.top = y + '%'; readout();
          };
          const up = () => { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); };
          document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
        });
      });
      readout();
    };

    const selectSection = (i) => {
      const s = t3dArea.sections[i];
      const col = t3dColor(s.pct);
      wrap.querySelectorAll('.t3d-dot').forEach((d, j) => d.classList.toggle('active', j === i));
      legend.querySelectorAll('li').forEach((li, j) => li.classList.toggle('active', j === i));
      const statusTxt = s.status === 'Complete'
        ? '<span style="color:#1c7a52;font-weight:800">✓ Complete</span>'
        : (s.status || (s.pct == null ? 'Not started / in design' : 'In Progress'));
      detail.innerHTML =
        '<div class="dn">' + s.name + '</div>' +
        '<div class="dbig" style="color:' + (s.status === 'Complete' ? '#1c7a52' : col) + '">' + (s.status === 'Complete' ? '100%' : pctTxt(s.pct)) + '</div>' +
        '<div class="pbar"><div class="track"><i style="width:' + (s.pct || 0) + '%;background:' + col + '"></i></div></div>' +
        '<div class="drow"><span>Status</span><span>' + statusTxt + '</span></div>' +
        '<div class="drow"><span>Design</span><span>' + s.design + '</span></div>' +
        (s.excavated ? '<div class="drow"><span>Excavated</span><span>' + s.excavated + '</span></div>' : '') +
        (s.weekAdvance ? '<div class="drow"><span>This week</span><span>+' + s.weekAdvance + ' m</span></div>' : '') +
        '<div class="drow"><span>Data date</span><span>' + t3dArea.dataDate + '</span></div>';
    };

    const selectArea = (area) => {
      t3dArea = area;
      img.src = T3D_ASSET_BASE + area.image;
      tabs.querySelectorAll('.t3d-tab').forEach((t) => t.classList.toggle('active', t.dataset.id === area.id));
      wrap.querySelectorAll('.t3d-dot').forEach((d) => d.remove());
      area.sections.forEach((s, i) => {
        const d = document.createElement('div');
        d.className = 't3d-dot pulse';
        d.style.left = s.x + '%';
        d.style.top = s.y + '%';
        d.style.background = t3dColor(s.pct);
        d.title = s.name + ' — ' + pctTxt(s.pct);
        if (!calMode) d.addEventListener('click', () => selectSection(i));
        wrap.appendChild(d);
      });
      if (calMode) enableCal(area);
      legend.innerHTML = area.sections.map((s, i) =>
        '<li data-i="' + i + '"><span class="ld" style="background:' + t3dColor(s.pct) + '"></span>' +
        '<span class="nm">' + s.name + '</span>' +
        (s.status === 'Complete'
          ? '<span class="pc" style="color:#1c7a52">✓ Complete</span>'
          : '<span class="pc" style="color:' + t3dColor(s.pct) + '">' + pctTxt(s.pct) + '</span>') +
        '</li>').join('');
      legend.querySelectorAll('li').forEach((li) =>
        li.addEventListener('click', () => selectSection(+li.dataset.i)));
      detail.innerHTML = '<p class="muted">Select a tunnel section to see its progress.</p>';
    };

    if (!tabs.children.length) {
      TUNNEL_AREAS.forEach((area) => {
        const b = document.createElement('button');
        b.className = 't3d-tab';
        b.dataset.id = area.id;
        b.textContent = area.label;
        b.addEventListener('click', () => selectArea(area));
        tabs.appendChild(b);
      });
      const calBtn = document.getElementById('t3d-cal-btn');
      if (calBtn) calBtn.addEventListener('click', () => {
        calMode = !calMode;
        calBtn.textContent = calMode ? '✓ Done — Copy coords from the panel' : '⊹ Calibrate dots';
        calBtn.classList.toggle('active', calMode);
        selectArea(t3dArea); // re-render with dragging on/off
      });
    }
    selectArea(t3dArea);
  }

  function renderFinancial() {
    const fd = data.financeDetail;
    if (!fd) return;
    const b = fd.budget, rc = fd.received;
    const usdM = (v) => (v / 1e6).toFixed(2);
    const nprB = (v) => (v / 1e9).toFixed(2);
    const nprM = (v) => (v / 1e6).toFixed(1);
    setKpi('f-cusd', b.workUSD / 1e6, 2);
    setKpi('f-cnpr', b.workNPR / 1e6, 0); // NPR in millions — matches Executive Summary
    // Total Earned Value / Received / Retention — native USD & NPR from the EV
    // Front sheet (big), with the sheet's all-in equivalent underneath.
    const evEqSub = (usdEq, nprEq) => (usdEq != null || nprEq != null)
      ? `≈ ${amtMB('$', usdEq, 2)} · ${amtMB('NPR', nprEq, 0)} equiv` : '—';
    setKpi('f-eusd', b.totalEarnedUSD != null ? b.totalEarnedUSD / 1e6 : null, 2);
    setKpi('f-enpr', b.totalEarnedNPR != null ? b.totalEarnedNPR / 1e6 : null, 0);
    const fEeq = document.getElementById('f-e-eq');
    if (fEeq) fEeq.textContent = evEqSub(b.totalEarnedUSDeq, b.totalEarnedNPReq);
    setKpi('f-rusd', rc.usd / 1e6, 2);
    setKpi('f-rnpr', rc.npr / 1e6, 0); // NPR in millions — matches Executive Summary
    const fb = finBasis(b);
    setKpi('f-prog', finProgPct(b), 1);
    $('#f-c-eq').textContent = nprEquivalents(b, rc).contract;
    $('#f-r-eq').textContent = evEqSub(rc.usdEq, rc.nprEq);
    const ret = fd.retention || { usd: 0, npr: 0 };
    setKpi('f-ret-usd', ret.usd / 1e6, 2);
    setKpi('f-ret-npr', ret.npr / 1e6, 1);
    // Combined retention held as a single USD-equivalent, at the EV sheet's rate.
    const fRetRate = b.evRate || 151;
    const fRetEq = document.getElementById('f-ret-eq');
    if (fRetEq) fRetEq.textContent = (ret.usd || ret.npr) ? `≈ $ ${((ret.usd + ret.npr / fRetRate) / 1e6).toFixed(2)} M total` : '—';

    // Advance Payment amortisation — compact popover, one progress bar per
    // advance × currency. There are two amortisable advances:
    //  1) Mobilization Advance (USD + NPR) — live from the finance sheet.
    //  2) Monsoon Material Advance (NPR only) — disbursed amount from the IPS;
    //     deductions aren't in the live feed yet, so recovery shows 0 until then.
    const adv = fd.advance;
    const advances = [];
    if (adv) advances.push({ name: 'Mobilization Advance', lines: [
      { cur: 'USD', disbursed: adv.disbursedUSD, recovered: adv.recoveredUSD },
      { cur: 'NPR', disbursed: adv.disbursedNPR, recovered: adv.recoveredNPR },
    ] });
    advances.push({ name: 'Monsoon Material Advance', lines: [
      { cur: 'NPR', disbursed: (adv && adv.monsoonDisbursedNPR) || 0, recovered: (adv && adv.monsoonRecoveredNPR) || 0 },
    ] });
    // Headline amortised % for the KPI card (combined, NPR-equivalent).
    const arate = (b.workUSDEq > b.workUSD && b.workNPR) ? b.workNPR / (b.workUSDEq - b.workUSD) : 133;
    const nz = (v) => (Number.isFinite(+v) ? +v : 0); // guard null/undefined -> 0
    const advNpr = (a) => a.lines.reduce((s, l) => s + (l.cur === 'USD' ? nz(l.disbursed) * arate : nz(l.disbursed)), 0);
    const recNpr = (a) => a.lines.reduce((s, l) => s + (l.cur === 'USD' ? nz(l.recovered) * arate : nz(l.recovered)), 0);
    const totDisb = advances.reduce((s, a) => s + advNpr(a), 0);
    const totRec = advances.reduce((s, a) => s + recNpr(a), 0);
    setKpi('adv-pct', totDisb > 0 ? Math.round((totRec / totDisb) * 1000) / 10 : 0, 1);
    const fmtAmt = (cur, v) => (cur === 'USD' ? `$ ${usdM(v)} M` : `NPR ${nprM(v)} M`);
    const advPop = document.getElementById('f-advance');
    advPop.innerHTML = `<div class="adv-pop-head">Advance Payment — Amortisation</div>` +
      advances.map((a) => `<div class="adv-grp"><div class="adv-name">${a.name}</div>` +
        a.lines.filter((l) => l.disbursed > 0).map((l) => {
          const pct = l.disbursed > 0 ? Math.round((l.recovered / l.disbursed) * 1000) / 10 : 0;
          return `<div class="adv-row">
            <div class="adv-lab"><span>${l.cur}</span><b>${pct}%</b></div>
            <div class="adv-track"><i data-w="${pct}" class="${pct >= 100 ? 'full' : ''}"></i></div>
            <div class="adv-sub">Deducted ${fmtAmt(l.cur, l.recovered)} of ${fmtAmt(l.cur, l.disbursed)} · Balance ${fmtAmt(l.cur, l.disbursed - l.recovered)}</div>
          </div>`;
        }).join('') + `</div>`).join('') +
      `<p class="adv-note">Recovered as advance deductions on each IPC${adv && adv.recoveredNPR === 0 ? ' — not started yet' : ''}.</p>`;
    requestAnimationFrame(() => advPop.querySelectorAll('.adv-track > i').forEach((b) => { b.style.width = b.dataset.w + '%'; }));

    // Wire the toggle once: icon opens/closes the popover; click-away closes it.
    const advToggle = document.getElementById('adv-toggle');
    if (advToggle) {
      advToggle.onclick = (e) => {
        // The popover now lives inside the card, so ignore clicks that came
        // from within it — only the card itself toggles.
        if (advPop.contains(e.target)) return;
        e.stopPropagation();
        advPop.hidden = !advPop.hidden;
      };
      if (!advDocWired) {
        advDocWired = true;
        document.addEventListener('click', (e) => {
          if (!advPop.hidden && !advPop.contains(e.target) && !advToggle.contains(e.target)) advPop.hidden = true;
        });
      }
    }

    // Earned Value by category pie (work done, weighted by USD-equivalent)
    const cats = fd.earnedByCategory || [];
    const CHIPCOL = { A: '#5b46c9', B: '#2f6fd0', C: '#1d8a63', D: '#b9772a', E: '#c0414b', F: '#445876' };
    const catColor = (name) => {
      const hit = Object.entries({ 'Hydro-mechanical': 'A', 'Mobilisation': 'B', 'Headwork': 'C', 'Headrace': 'D', 'Surge': 'E', 'Powerhouse': 'F' })
        .find(([k]) => name.indexOf(k) === 0 || name.indexOf(k) >= 0);
      return hit ? CHIPCOL[hit[1]] : '#9aa7b8';
    };
    const evChart = makeChart('f-evpie');
    evChart.setOption({
      // 1 dp, matching the share shown in the slice's detail table below.
      tooltip: { trigger: 'item', formatter: (p) => `${p.name}<br/><b>$ ${usdM(p.value)} M</b> (${Number(p.percent).toFixed(1)}%)` },
      series: [{
        type: 'pie', radius: ['40%', '70%'], center: ['50%', '50%'],
        itemStyle: { borderColor: '#fff', borderWidth: 2 },
        label: { show: false }, labelLine: { show: false },
        data: cats.map((c) => ({ name: c.category, value: Math.round(c.usdEquiv), itemStyle: { color: catColor(c.category) } })),
      }],
    });
    const evTotal = cats.reduce((s, c) => s + c.usdEquiv, 0) || 1;
    // Clicking a slice breaks the category open into its Activity Schedule
    // lines (ACS_D -> D.1…D.8), so you can see which activity earned what.
    const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const trunc = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
    const pct1 = (a, b) => Math.round((a / (b || 1)) * 1000) / 10;
    evChart.off('click');
    evChart.on('click', (p) => {
      const c = cats[p.dataIndex];
      const head = `<b style="color:${catColor(c.category)}">${c.category}</b> — $ ${usdM(c.usdEquiv)} M earned ` +
        `· <b>${pct1(c.usdEquiv, evTotal)}%</b> of total ` +
        `<span class="muted">($ ${usdM(c.usd)} M + NPR ${nprM(c.npr)} M)</span>`;
      const items = c.items || [];
      const active = items.filter((it) => it.usdEquiv > 0);
      const idle = items.length - active.length;
      if (!active.length) {
        expandDetail('f-evdetail', head + `<div class="muted" style="font-size:11px;margin-top:8px">`
          + `No activity in this category has earned value yet.</div>`);
        return;
      }
      const rows = active.map((it) => `<tr>
          <td><b>${esc(it.code)}</b><div class="muted" style="font-size:11px" title="${esc(it.name)}">${esc(trunc(it.name, 52))}</div></td>
          <td style="white-space:nowrap">$ ${usdM(it.usdEquiv)} M</td>
          <td>${pct1(it.usdEquiv, c.usdEquiv)}%</td>
          <td>${pct1(it.usdEquiv, it.contractUsdEq)}%</td>
        </tr>`).join('');
      expandDetail('f-evdetail', head
        + `<div class="ipc-sub" style="text-align:left;margin-top:10px">Activity-wise earned value</div>`
        + `<table class="tbl"><thead><tr><th>Activity</th><th>Earned (USD-eq)</th>`
        + `<th title="Share of this category's earned value">Share</th>`
        + `<th title="Earned against this activity's own contract amount">Done</th></tr></thead>`
        + `<tbody>${rows}</tbody></table>`
        + (idle ? `<div class="muted" style="font-size:11px;margin-top:6px">`
          + `+ ${idle} further ${idle === 1 ? 'activity' : 'activities'} not started (nil earned value).</div>` : ''));
    });

    // donut: certified vs outstanding work value (USD-equivalent)
    // Label off the workbook's own Financial-Progress % (fb.pct) — the exact
    // value the KPI shows — rather than letting ECharts recompute and round its
    // own percentage, so the donut and the KPI can never disagree.
    const donutPct = (name) => (name === 'Certified' ? fb.pct : Math.round((100 - fb.pct) * 10) / 10);
    const donut = makeChart('f-donut');
    donut.setOption({
      tooltip: { trigger: 'item',
        formatter: (p) => `${p.name}<br/><b>$ ${usdM(p.value)} M</b> (${donutPct(p.name)}%)` },
      legend: { bottom: 0, textStyle: { fontSize: 11, color: COL.muted } },
      series: [{
        type: 'pie', radius: ['48%', '72%'], center: ['50%', '45%'], avoidLabelOverlap: true,
        itemStyle: { borderColor: '#fff', borderWidth: 2 },
        label: { show: true, formatter: (p) => donutPct(p.name) + '%', fontSize: 11, fontWeight: 700, color: COL.muted },
        data: [
          { name: 'Certified', value: Math.round(fb.certifiedEq), itemStyle: { color: '#2fae7a' } },
          { name: 'Outstanding', value: Math.round(fb.outstandingEq), itemStyle: { color: '#f2a65a' } },
        ],
      }],
    });
    // Click "Certified" -> show the earned-value breakdown by work category.
    donut.off('click');
    donut.on('click', (p) => {
      if (p.name === 'Certified') {
        const body = cats.map((c) =>
          `<tr><td>${c.category}</td><td>$ ${usdM(c.usdEquiv)} M</td>
            <td>${Math.round((c.usdEquiv / evTotal) * 1000) / 10}%</td></tr>`).join('');
        expandDetail('f-donut-detail', `<div class="ipc-sub" style="text-align:left">Earned value — work done by category</div>
          <table class="tbl"><thead><tr><th>Category</th><th>Earned (USD-eq)</th><th>Weightage</th></tr></thead>
          <tbody>${body}</tbody></table>`);
      } else {
        expandDetail('f-donut-detail', `<span>Outstanding work value: <b>$ ${usdM(fb.outstandingEq)} M</b> ` +
          `(${donutPct('Outstanding')}% of contract still to certify)</span>`);
      }
    });

    // bar: cash received per IPC (NPR, millions). The mobilisation advance is
    // excluded from this chart — it isn't an IPC certificate.
    const ipcs = fd.ipcs || [];
    const barIpcs = ipcs.filter((i) => !i.isAdvance);
    const bar = makeChart('f-bar');
    bar.setOption({
      grid: { left: 44, right: 12, top: 16, bottom: 56 },
      tooltip: { trigger: 'axis',
        formatter: (ps) => {
          const i = barIpcs[ps[0].dataIndex];
          return `<b>${i.ipc}</b>${i.certifiedDate ? ' · ' + i.certifiedDate : ''}<br/>` +
            `Received: NPR ${nprM(i.receivedNPR)} M` + (i.receivedUSD ? ` + $ ${usdM(i.receivedUSD)} M` : '') +
            `<br/>Status: ${i.status}`;
        } },
      xAxis: { type: 'category', data: barIpcs.map((i) => i.ipc),
        axisLabel: { fontSize: 9, color: COL.muted, rotate: 38 }, axisLine: { lineStyle: { color: '#cfd8e6' } } },
      yAxis: { type: 'value', name: 'NPR M', nameTextStyle: { fontSize: 10, color: COL.muted },
        splitLine: { lineStyle: { color: COL.grid } }, axisLabel: { fontSize: 10, color: COL.muted } },
      series: [{ type: 'bar', barWidth: '58%',
        data: barIpcs.map((i) => ({
          value: Math.round(i.receivedNPR / 1e6),
          itemStyle: { borderRadius: [4, 4, 0, 0],
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [{ offset: 0, color: COL.accent }, { offset: 1, color: COL.accent2 }]) },
        })) }],
    });
    // Clicking a bar breaks that certificate open into the activities it paid for.
    bar.off('click');
    bar.on('click', (p) => {
      const i = barIpcs[p.dataIndex];
      if (!i) return;
      const lbl = ipcStatusLabel(i.status);
      const badge = `<span class="badge ${ipcStatusClass(lbl)}">${ipcStatusText(i.status)}</span>`;
      const head = `<div style="text-align:left"><b>${i.ipc}</b>`
        + (i.certifiedDate ? ` <span class="muted">· certified ${i.certifiedDate}</span>` : '') + ` ${badge}`
        + `<br/><span class="muted">Received</span> <b>NPR ${nprM(i.receivedNPR)} M</b>`
        + (i.receivedUSD ? ` + <b>$ ${usdM(i.receivedUSD)} M</b>` : '') + `</div>`;
      const paid = (i.items || []).filter((it) => it.netUSD || it.netNPR);
      expandDetail('f-bardetail', head + (paid.length
        ? `<div class="ipc-sub" style="text-align:left;margin-top:10px">Activity-wise payment</div>` + itemsTable(i.items)
        : `<div class="muted" style="font-size:11px;margin-top:8px">`
          + `No sub-activity breakdown recorded for this certificate.</div>`));
    });

    // IPC register accordion
    document.getElementById('f-ipccount').textContent = ipcs.length;
    // Natural sort of activity codes (A.3.3 < B.1 < B.2 < B.10 < B.11 < C.2 …).
    const codeKey = (c) => String(c).split(/[.\s]+/).map((s) => (/^\d+$/.test(s) ? s.padStart(4, '0') : s)).join('.');
    const itemsTable = (items) => {
      // Only items with a certified amount, sorted & grouped by ACS activity.
      const rows = (items || []).filter((it) => it.netUSD || it.netNPR)
        .sort((a, b) => (codeKey(a.code) < codeKey(b.code) ? -1 : 1));
      let body = '', grp = null;
      for (const it of rows) {
        if (it.activityGroup !== grp) {
          grp = it.activityGroup;
          const label = grp ? `Activity ${grp} — ${it.activityGroupName || ''}` : (it.category || 'Other');
          body += `<tr class="ipc-grp"><td colspan="5">${label}</td></tr>`;
        }
        body += `<tr><td>${it.code}</td><td style="text-align:left">${it.activityName || it.category || ''}</td>
          <td>${it.paymentPct != null ? it.paymentPct + '%' : '–'}</td>
          <td>${it.netUSD ? '$ ' + usdM(it.netUSD) + ' M' : '–'}</td>
          <td>${it.netNPR ? nprM(it.netNPR) + ' M' : '–'}</td></tr>`;
      }
      return `<table class="tbl">
        <thead><tr><th>Item</th><th></th><th>Payment&nbsp;%</th><th>Net (USD)</th><th>Net (NPR)</th></tr></thead>
        <tbody>${body}</tbody></table>`;
    };
    const instalTable = (ins) => `
      <table class="tbl">
        <thead><tr><th>Tranche</th><th>Date</th><th>USD</th><th>NPR</th></tr></thead>
        <tbody>${ins.map((x) => `
          <tr><td>${x.label}</td><td>${x.date || '–'}</td>
            <td>${x.amountUSD ? '$ ' + usdM(x.amountUSD) + ' M' : '–'}</td>
            <td>${x.amountNPR ? nprM(x.amountNPR) + ' M' : '–'}</td></tr>`).join('')}
        </tbody>
      </table>`;
    const statusBadge = (s) => { const l = ipcStatusLabel(s); return `<span class="badge ${ipcStatusClass(l)}">${ipcStatusText(s)}</span>`; };
    // Full accounting breakdown (taxable → net) shown when "Details" is toggled.
    const fUSD = (v) => (v ? '$ ' + (+v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '–');
    const fNPR = (v) => (v ? (+v).toLocaleString('en-US', { maximumFractionDigits: 0 }) : '–');
    const detailPanel = (i) => {
      const rows = (i.items || []).map((it) => { const x = it.detail || {}; return `<tr>
        <td style="white-space:nowrap"><b>${it.code || ''}</b></td>
        <td>${it.paymentPct != null ? it.paymentPct + '%' : '–'}</td>
        <td>${fUSD(x.taxableUSD)}</td><td>${fNPR(x.taxableNPR)}</td>
        <td>${fUSD(x.vatUSD)}</td><td>${fNPR(x.vatNPR)}</td>
        <td>${fUSD(x.totalUSD)}</td><td>${fNPR(x.totalNPR)}</td>
        <td>${fUSD(x.tdsUSD)}</td><td>${fNPR(x.tdsNPR)}</td>
        <td>${fUSD(x.advanceUSD)}</td><td>${fNPR(x.advanceNPR)}</td>
        <td>${fUSD(x.ded15USD)}</td><td>${fNPR(x.ded15NPR)}</td>
        <td>${fUSD(x.retUSD)}</td><td>${fNPR(x.retNPR)}</td>
        <td>${fUSD(x.vat30USD)}</td><td>${fNPR(x.vat30NPR)}</td>
        <td><b>${fUSD(x.netUSD || it.netUSD)}</b></td><td><b>${fNPR(x.netNPR || it.netNPR)}</b></td></tr>`; }).join('');
      const dt = i.detail || {};
      const info = [
        ['Certified letter', i.certifiedLetter || dt.certLetter],
        ['IPS submission', dt.ipsDate], ['Certified date', i.certifiedDate || dt.certDate],
        ['Due date', i.dueDate || dt.dueDate], ['Exchange rate', i.exchangeRate || dt.exchangeRate],
        ['Received (USD)', dt.receivedUSD ? fUSD(dt.receivedUSD) : (i.receivedUSD ? fUSD(i.receivedUSD) : null)],
        ['Received (NPR)', dt.receivedNPR ? fNPR(dt.receivedNPR) : (i.receivedNPR ? fNPR(i.receivedNPR) : null)],
        ['Remaining (NPR)', dt.remainingNPR ? fNPR(dt.remainingNPR) : null],
      ].filter(([, v]) => v != null && v !== '').map(([k, v]) => `<div class="ipc-di"><span>${k}</span><b>${v}</b></div>`).join('');
      return `<div class="ipc-details" hidden>
        <div class="ipc-diwrap">${info}</div>
        ${rows ? `<div class="ipc-dscroll"><table class="tbl ipc-dtable"><thead><tr>
          <th>Item</th><th>Pay&nbsp;%</th><th>Taxable USD</th><th>Taxable NPR</th><th>VAT USD</th><th>VAT NPR</th>
          <th>Total USD</th><th>Total NPR</th><th>TDS USD</th><th>TDS NPR</th><th>Adv USD</th><th>Adv NPR</th><th>15%-AP USD</th><th>15%-AP NPR</th>
          <th>Retn USD</th><th>Retn NPR</th><th>VAT30 USD</th><th>VAT30 NPR</th><th>Net USD</th><th>Net NPR</th>
        </tr></thead><tbody>${rows}</tbody></table></div>`
        : '<div class="muted" style="font-size:11px">No per-activity breakdown recorded for this certificate.</div>'}
      </div>`;
    };
    // Newest IPC first (by number); Advance Payment last. This keeps a just-
    // submitted IPC (no certified date) at the top instead of sinking to the end.
    const ipcNum = (i) => { if (i.isAdvance) return -1; const m = String(i.ipc).match(/\d+/); return m ? +m[0] : 0; };
    const ipcsDesc = ipcs.slice().sort((a, b) => ipcNum(b) - ipcNum(a));
    // "Certified" once it has a certified value/date. Just-submitted IPCs show a
    // compact row with no activity breakdown until they're certified.
    const isCertified = (i) => i.isAdvance || !!i.certifiedDate || (i.netNPR || 0) > 0 || (i.netUSD || 0) > 0;
    document.getElementById('f-ipclist').innerHTML = ipcsDesc.map((i, idx) => {
      if (!isCertified(i)) {
        const sub = (i.detail && (i.detail.ipsDate || i.detail.certLetter)) ? ('submitted' + (i.detail.ipsDate ? ' · ' + i.detail.ipsDate : '')) : 'just submitted';
        return `
      <div class="ipc ipc-submitted" data-i="${idx}">
        <div class="ipc-head" style="cursor:default">
          <span class="ipc-name">${i.ipc}</span>
          <span class="ipc-date">${sub}</span>
          <span class="ipc-amt muted" style="grid-column:3 / 5">Awaiting certification — activity appears once certified</span>
          ${statusBadge(i.status)}
          <span class="ipc-caret" style="visibility:hidden">▸</span>
        </div>
      </div>`;
      }
      return `
      <div class="ipc" data-i="${idx}">
        <div class="ipc-head">
          <span class="ipc-name">${i.ipc}</span>
          <span class="ipc-date">${i.certifiedDate || ''}</span>
          <span class="ipc-amt">Net <b>$${usdM(i.netUSD)}M</b> / <b>NPR ${nprM(i.netNPR)}M</b></span>
          <span class="ipc-amt">Recv <b>$${usdM(i.receivedUSD)}M</b> / <b>NPR ${nprM(i.receivedNPR)}M</b></span>
          ${statusBadge(i.status)}
          <span class="ipc-caret">▸</span>
        </div>
        <div class="ipc-body">
          <button class="ipc-details-btn" type="button">⊞ Details</button>
          ${i.items.length ? '<div class="ipc-sub">Work Items (' + i.items.length + ')</div>' + itemsTable(i.items) : ''}
          ${detailPanel(i)}
        </div>
      </div>`;
    }).join('');
    document.querySelectorAll('#f-ipclist .ipc:not(.ipc-submitted) .ipc-head').forEach((h) =>
      h.addEventListener('click', () => h.parentElement.classList.toggle('open')));
    document.querySelectorAll('#f-ipclist .ipc-details-btn').forEach((b) =>
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        const panel = b.parentElement.querySelector('.ipc-details');
        if (panel) { panel.hidden = !panel.hidden; b.classList.toggle('on', !panel.hidden); }
      }));
  }

  let schedBuiltFor = null;
  let schedTabsWired = false; // one-time wiring for the Schedule/Delay sub-tabs
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const schDay = (iso) => Math.floor(new Date(iso + 'T00:00:00Z').getTime() / 86400000);
  const schFmt = (iso) => { if (!iso) return ''; const p = iso.split('-'); return p[2] + '-' + MON[+p[1] - 1] + '-' + p[0].slice(2); };

  // Browser-side XER parser (mirrors lib/xer.js) so an uploaded P6 export can be
  // processed entirely in the page, replacing the current schedule.
  function parseXerClient(text) {
    const tables = {};
    let cur = null, fields = null;
    for (const raw of text.split(/\r?\n/)) {
      if (raw.startsWith('%T')) { cur = raw.split('\t')[1]; tables[cur] = []; fields = null; }
      else if (raw.startsWith('%F')) { fields = raw.split('\t').slice(1); }
      else if (raw.startsWith('%R') && cur && fields) {
        const v = raw.split('\t').slice(1); const row = {};
        fields.forEach((f, i) => { row[f] = v[i]; }); tables[cur].push(row);
      }
    }
    const MILE = new Set(['TT_Mile', 'TT_FinMile', 'TT_StartMile']);
    const ST = { TK_NotStart: 'Not Started', TK_Active: 'In Progress', TK_Complete: 'Complete' };
    const PR = { PR_FS: 'FS', PR_SS: 'SS', PR_FF: 'FF', PR_SF: 'SF' };
    const iso = (s) => (s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null);
    const num = (v) => (v == null || v === '' ? 0 : parseFloat(v));
    const wbs = {};
    (tables.PROJWBS || []).forEach((w) => { wbs[w.wbs_id] = { name: w.wbs_name, parentId: w.parent_wbs_id, seq: parseInt(w.seq_num, 10) || 0 }; });
    // Calendar hours/day, so total float converts to days the way P6 shows it
    // (these schedules use 11h/day calendars, not the generic 8).
    const cal = {};
    (tables.CALENDAR || []).forEach((c) => { const h = num(c.day_hr_cnt); cal[c.clndr_id] = h > 0 ? h : 8; });
    // Longest Path (P6 driving path) → critical; falls back to total float ≤ 0.
    const lp = (() => {
      const day = (s) => (s && /^\d{4}-\d{2}-\d{2}/.test(s) ? Math.floor(new Date(s.slice(0, 10) + 'T00:00:00Z').getTime() / 86400000) : null);
      const A = {};
      (tables.TASK || []).forEach((r) => {
        const es = day(r.early_start_date) ?? day(r.act_start_date) ?? day(r.target_start_date) ?? day(r.restart_date);
        const ef = day(r.early_end_date) ?? day(r.act_end_date) ?? day(r.target_end_date) ?? day(r.reend_date);
        A[r.task_id] = { es, ef, clndr: r.clndr_id };
      });
      const preds = {};
      (tables.TASKPRED || []).forEach((p) => {
        const a = A[p.task_id]; const hpd = (a && cal[a.clndr]) || 8;
        const lag = Math.round((parseFloat(p.lag_hr_cnt) || 0) / hpd);
        (preds[p.task_id] = preds[p.task_id] || []).push({ pred: p.pred_task_id, type: p.pred_type, lag });
      });
      let projEF = -Infinity;
      for (const id in A) if (A[id].ef != null && A[id].ef > projEF) projEF = A[id].ef;
      const onLP = new Set();
      if (projEF === -Infinity) return onLP;
      const imp = (P, type, lag) => ((type === 'PR_SS' || type === 'PR_SF') ? (P.es != null ? P.es + lag : null) : (P.ef != null ? P.ef + lag : null));
      const q = [];
      for (const id in A) if (A[id].ef != null && A[id].ef >= projEF - 1) { onLP.add(id); q.push(id); }
      while (q.length) {
        const list = preds[q.pop()] || []; let mx = -Infinity;
        for (const rel of list) { const P = A[rel.pred]; if (!P) continue; const v = imp(P, rel.type, rel.lag); if (v != null && v > mx) mx = v; }
        if (mx === -Infinity) continue;
        for (const rel of list) { const P = A[rel.pred]; if (!P) continue; const v = imp(P, rel.type, rel.lag); if (v != null && v >= mx - 2 && !onLP.has(rel.pred)) { onLP.add(rel.pred); q.push(rel.pred); } }
      }
      return onLP;
    })();
    const activities = (tables.TASK || []).map((r) => ({
      taskId: r.task_id, id: r.task_code, name: r.task_name, wbsId: r.wbs_id,
      status: ST[r.status_code] || r.status_code, pct: Math.round(num(r.phys_complete_pct)),
      isMilestone: MILE.has(r.task_type),
      start: iso(r.act_start_date) || iso(r.early_start_date) || iso(r.target_start_date) || iso(r.restart_date),
      finish: iso(r.act_end_date) || iso(r.early_end_date) || iso(r.target_end_date) || iso(r.reend_date),
      actualStart: iso(r.act_start_date), actualFinish: iso(r.act_end_date),
      baselineStart: iso(r.target_start_date), baselineFinish: iso(r.target_end_date),
      totalFloatDays: Math.round((num(r.total_float_hr_cnt) / (cal[r.clndr_id] || 8)) * 10) / 10,
      critical: lp.size ? lp.has(r.task_id) : (num(r.total_float_hr_cnt) <= 0),
    }));
    const relationships = (tables.TASKPRED || []).map((r) => ({
      taskId: r.task_id, predTaskId: r.pred_task_id, type: PR[r.pred_type] || r.pred_type,
      lagDays: Math.round((num(r.lag_hr_cnt) / 8) * 10) / 10,
    }));
    return { activities, relationships, wbs };
  }

  function handleXerUpload(file, kind) {
    const reader = new FileReader();
    reader.onload = async () => {
      let parsed;
      try {
        parsed = parseXerClient(reader.result);
        if (!parsed.activities.length) { alert('No activities (TASK table) found in this XER file.'); return; }
      } catch (err) { alert('Could not read this XER file: ' + err.message); return; }
      const src = $('#sch-src');
      if (kind === 'progress') {           // show immediately, then persist
        data = data || {}; data.schedule = parsed; schedBuiltFor = null; renderSchedule();
      }
      if (src) src.textContent = '· uploaded: ' + file.name + ' (saving…)';
      try {
        const body = kind === 'baseline'
          ? { kind: 'baseline', name: file.name, wbs: parsed.wbs,
              activities: parsed.activities.map((a) => ({ id: a.id, name: a.name, wbsId: a.wbsId, isMilestone: a.isMilestone, start: a.start, finish: a.finish })) }
          : { kind: 'progress', activities: parsed.activities, relationships: parsed.relationships, wbs: parsed.wbs };
        const r = await authFetch('/api/schedule', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status));
        if (src) src.textContent = '· uploaded: ' + file.name + ' (saved)';
        // Re-fetch so the baseline overlay applies. Vercel KV can briefly serve a
        // stale (pre-upload) read right after the write; for a progress upload that
        // stale read is the baseline-only view (all 0%, no actual dates), which
        // still has bars — so we retry until the PROGRESS itself is applied, keeping
        // the just-uploaded schedule on screen meanwhile.
        const progressApplied = (s) => !!(s && !s.cleared && (s.activities || []).some((a) => a.start && a.finish));
        const anyBar = (s) => !!(s && (s.activities || []).some((a) => (a.start && a.finish) || (a.baselineStart && a.baselineFinish)));
        let tries = 0;
        const settle = async () => {
          await load();
          const done = kind === 'progress' ? progressApplied(data && data.schedule) : anyBar(data && data.schedule);
          if (done || tries >= 6) {
            if (kind === 'progress' && !done) { data.schedule = parsed; schedBuiltFor = null; renderSchedule(); }
            return;
          }
          tries++;
          if (kind === 'progress') { data.schedule = parsed; schedBuiltFor = null; renderSchedule(); }
          setTimeout(settle, 1500);
        };
        await settle();
      } catch (err) {
        if (src) src.textContent = '· uploaded: ' + file.name + ' — NOT saved';
        alert('The schedule was not saved: ' + err.message);
      }
    };
    reader.readAsText(file);
  }

  // Wipe BOTH uploaded slots (baseline + progressed schedule) so the Schedule tab
  // reverts to the default baseline XER in Nutstore — a clean slate to re-upload.
  async function clearAllSchedule() {
    if (!confirm('Clear ALL uploaded schedule files — both the fixed baseline AND the progressed schedule?\n\nThe Schedule tab will be empty until you upload fresh files. This cannot be undone.')) return;
    try {
      const r = await authFetch('/api/schedule?kind=all', { method: 'DELETE' });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || ('HTTP ' + r.status));
      await load();
    } catch (err) { alert('Could not clear the schedule files: ' + err.message); }
  }

  function renderSchedule() {
    const sch = data.schedule || {};
    const all = sch.activities || [];
    const wbs = sch.wbs || {};
    const hasBar = (a) => (a.start && a.finish) || (a.baselineStart && a.baselineFinish);
    const acts = all.filter(hasBar);
    // Empty schedule (e.g. after "Clear all") — blank the Gantt and prompt to
    // upload, instead of leaving the previous render on screen.
    if (!acts.length) {
      schedBuiltFor = data;
      $('#sch-count').textContent = 0;
      const badge = document.getElementById('sch-baseline-badge');
      if (badge) badge.textContent = '· no schedule loaded';
      const clrAllEmpty = document.getElementById('sch-clear-all'); if (clrAllEmpty) clrAllEmpty.style.display = 'none';
      const gl = document.getElementById('g-list');
      if (gl) gl.innerHTML = '<div class="muted" style="padding:24px 16px">No schedule loaded. Upload a baseline and a progressed XER file to begin.</div>';
      const gt = document.getElementById('g-time'); if (gt) gt.innerHTML = '';
      const gr = document.getElementById('g-rellines'); if (gr) gr.innerHTML = '';
      return;
    }
    if (schedBuiltFor === data) return;
    schedBuiltFor = data;
    $('#sch-count').textContent = acts.length;
    const bl = (data.schedule && data.schedule.baseline) || { set: false };
    const badge = document.getElementById('sch-baseline-badge');
    if (badge) badge.textContent = bl.set
      ? '· baseline set' + (bl.uploadedAt ? ' ' + new Date(bl.uploadedAt).toLocaleDateString() : '') + ' (' + bl.count + ' acts)'
      : '· no baseline set';
    // "Clear all" is available whenever a schedule is on screen; the baseline is
    // only ever removed by Clear all, so there is no separate "clear baseline".
    const clrAll = document.getElementById('sch-clear-all');
    if (clrAll) clrAll.style.display = '';

    const byTask = {};
    all.forEach((a) => { byTask[a.taskId] = a; });
    const predMap = {}, succMap = {};
    (sch.relationships || []).forEach((r) => {
      (predMap[r.taskId] = predMap[r.taskId] || []).push(r);
      (succMap[r.predTaskId] = succMap[r.predTaskId] || []).push(r);
    });

    // WBS tree (children sorted by seq, activities per node). The WBS grouping is
    // KEPT in the left activity list; only the WBS summary bars are dropped from
    // the Gantt timeline.
    const kids = {};
    Object.keys(wbs).forEach((id) => { const p = wbs[id].parentId; (kids[p] = kids[p] || []).push(id); });
    Object.values(kids).forEach((a) => a.sort((x, y) => (wbs[x].seq || 0) - (wbs[y].seq || 0)));
    const actsByWbs = {};
    acts.forEach((a) => { (actsByWbs[a.wbsId] = actsByWbs[a.wbsId] || []).push(a); });
    Object.values(actsByWbs).forEach((arr) => arr.sort((a, b) => {
      const ka = a.start || a.baselineStart || '', kb = b.start || b.baselineStart || '';
      return ka < kb ? -1 : ka > kb ? 1 : (a.id < b.id ? -1 : 1);
    }));
    const roots = Object.keys(wbs).filter((id) => !wbs[wbs[id].parentId]);

    const dayOf = (a) => [a.start, a.finish, a.baselineStart, a.baselineFinish].filter(Boolean).map(schDay);
    const allDays = acts.flatMap(dayOf);
    const minDay = Math.min(...allDays);
    const maxDay = Math.max(...allDays);
    let pxd = 0.7;                 // px per day — mutable: timescale drag zooms it
    const ROW = 22, HEAD = 28, PAD = 16;
    const xOf = (d) => PAD + (d - minDay) * pxd;
    const widthOf = () => (maxDay - minDay) * pxd + PAD * 2;
    const todayD = Math.floor(Date.now() / 86400000);

    // Two-tier P6 timescale: years across the top, months below — plus faint
    // full-height month/year gridlines. Rebuilt each paint so zoom rescales it.
    const buildAxis = () => {
      let years = '', months = '', grid = '';
      const lo = new Date(minDay * 86400000), hi = new Date(maxDay * 86400000);
      let dt = new Date(Date.UTC(lo.getUTCFullYear(), lo.getUTCMonth(), 1));
      while (Math.floor(dt.getTime() / 86400000) <= maxDay) {
        const mStart = Math.floor(dt.getTime() / 86400000);
        const next = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 1));
        const w = (Math.floor(next.getTime() / 86400000) - mStart) * pxd, x = xOf(mStart);
        months += `<div class="g-mo" style="left:${x}px;width:${w}px">${w < 22 ? MON[dt.getUTCMonth()][0] : MON[dt.getUTCMonth()]}</div>`;
        grid += `<div class="g-grid ${dt.getUTCMonth() === 0 ? 'yr' : ''}" style="left:${x}px"></div>`;
        dt = next;
      }
      for (let y = lo.getUTCFullYear(); y <= hi.getUTCFullYear(); y++) {
        const s = Math.max(minDay, Math.floor(Date.UTC(y, 0, 1) / 86400000));
        const e = Math.min(maxDay, Math.floor(Date.UTC(y + 1, 0, 1) / 86400000));
        years += `<div class="g-yr" style="left:${xOf(s)}px;width:${(e - s) * pxd}px">${y}</div>`;
      }
      return { header: `<div class="g-axis-yr">${years}</div><div class="g-axis-mo">${months}</div>`, grid };
    };

    const list = document.getElementById('g-list');
    const time = document.getElementById('g-time');
    const collapsed = new Set();
    let rows = [], selTask = null, relOn = false, critOnly = false, nearDays = 0;

    // Critical Path filters to critical-only; a near-critical threshold (days)
    // filters to near-critical-only; with both on, shows critical + near-critical.
    const filtering = () => critOnly || nearDays > 0;
    // Near-critical threshold matches P6: show every activity with total float ≤ N
    // (the critical ones — float ≤ 0 — included, shown red; the extra 0<float≤N band
    // shown amber). Critical Path alone = float ≤ 0 only.
    const visActs = (id) => (actsByWbs[id] || []).filter((a) => {
      if (!filtering()) return true;
      if (nearDays > 0) return a._crit || a.nearCritical;
      return a._crit;
    });
    const subHas = (id) => visActs(id).length > 0 || (kids[id] || []).some(subHas);

    const buildRows = () => {
      const out = [];
      const walk = (id, depth) => {
        if (!subHas(id)) return;
        out.push({ kind: 'wbs', id, depth });
        if (collapsed.has(id)) return;
        (kids[id] || []).forEach((c) => walk(c, depth + 1));
        visActs(id).forEach((a) => out.push({ kind: 'act', act: a, depth: depth + 1 }));
      };
      roots.forEach((r) => walk(r, 0));
      return out;
    };

    const HEADER = '<div class="g-head"><span class="g-cid">Act ID<span class="g-col-resize" title="Drag to resize the Activity ID column"></span></span><span class="g-cnm">Activity Name</span>' +
      '<span class="g-cas">Act Start</span><span class="g-cas">Act Finish</span>' +
      '<span class="g-cbs">BL Start</span><span class="g-cbs">BL Finish</span><span class="g-cpc">%</span></div>';

    const paint = () => {
      // Critical/near-critical apply to REMAINING work only (P6-style): a completed
      // activity is done — it drops off the critical path and renders as normal.
      // _crit = incomplete & float ≤ 0; near-critical = incomplete & 0 < float ≤ N.
      acts.forEach((a) => {
        const done = a.pct >= 100 || /complete/i.test(a.status || '');
        a._done = done;
        a._crit = !done && a.critical;
        a.nearCritical = !done && !a.critical && nearDays > 0 && a.totalFloatDays != null && a.totalFloatDays <= nearDays;
      });
      rows = buildRows();
      const nAct = rows.reduce((n, r) => n + (r.kind === 'act' ? 1 : 0), 0);
      const critN = acts.filter((a) => a._crit).length;
      const nearN = acts.filter((a) => a.nearCritical).length;
      $('#sch-count').textContent = filtering()
        ? (nearDays > 0 ? `${critN} critical + ${nearN} near-critical (≤${nearDays}d float)` : `${critN} critical`)
        : acts.length;
      list.innerHTML = HEADER + rows.map((r, i) => {
        if (r.kind === 'wbs') {
          return `<div class="g-row g-wbs ${collapsed.has(r.id) ? 'collapsed' : ''}" data-i="${i}" data-wbs="${r.id}">
            <span class="g-cid"></span><span class="g-cnm" style="padding-left:${r.depth * 12}px"><span class="g-caret">▾</span>${wbs[r.id].name || ''}</span>
            <span class="g-cas"></span><span class="g-cas"></span><span class="g-cbs"></span><span class="g-cbs"></span><span class="g-cpc"></span></div>`;
        }
        const a = r.act;
        return `<div class="g-row" data-i="${i}" data-tid="${a.taskId}">
          <span class="g-cid" title="${a.id}">${a.id}</span><span class="g-cnm" style="padding-left:${r.depth * 12}px" title="${a.name || ''}">${a.name || ''}</span>
          <span class="g-cas">${schFmt(a.actualStart) || '—'}</span><span class="g-cas">${schFmt(a.actualFinish) || '—'}</span>
          <span class="g-cbs">${schFmt(a.baselineStart)}</span><span class="g-cbs">${schFmt(a.baselineFinish)}</span><span class="g-cpc">${a.pct}%</span></div>`;
      }).join('');
      if (selTask) list.querySelector(`.g-row[data-tid="${selTask}"]`)?.classList.add('sel');

      const width = widthOf();
      const bars = rows.map((r, i) => {
        if (r.kind === 'wbs') return ''; // no WBS summary bar in the Gantt
        const a = r.act, top = HEAD + i * ROW;
        // Thin grey baseline (planned/target) bar beneath the activity — shows
        // actual-vs-plan slippage at a glance (P6 style).
        const base = (a.baselineStart && a.baselineFinish)
          ? `<div class="g-base" style="left:${xOf(schDay(a.baselineStart))}px;width:${Math.max(2, (schDay(a.baselineFinish) - schDay(a.baselineStart)) * pxd)}px;top:${top + 17}px" title="Baseline: ${schFmt(a.baselineStart)} → ${schFmt(a.baselineFinish)}"></div>` : '';
        if (!a.start || !a.finish) return base; // baseline-only row: baseline bar only, no current bar
        const x = xOf(schDay(a.start));
        if (a.isMilestone) return `${base}<div class="g-ms ${a._crit ? 'crit' : (a.nearCritical ? 'near' : '')}" data-i="${i}" data-tid="${a.taskId}" style="left:${x - 5}px;top:${top + (ROW - 11) / 2}px"></div>`;
        const w = Math.max(3, (schDay(a.finish) - schDay(a.start)) * pxd);
        // Two-tone progress: solid "done" segment (left, = pct%) over a light
        // "remaining" track — clear even on the red critical bars.
        const cls = a._crit ? 'crit' : (a.nearCritical ? 'near' : 'norm');
        const fl = a.totalFloatDays != null ? ` · float ${a.totalFloatDays}d` : '';
        const ttl = a._done ? ' · complete' : (a._crit ? ' · critical' : (a.nearCritical ? ' · near-critical' : ''));
        return `${base}<div class="g-bar ${cls}" data-i="${i}" data-tid="${a.taskId}" style="left:${x}px;width:${w}px;top:${top + (ROW - 11) / 2}px" title="${a.id} · ${a.name || ''} · ${a.pct}%${fl}${ttl}"><div class="g-done" style="width:${a.pct}%"></div></div>`;
      }).join('');
      const H = HEAD + rows.length * ROW;
      const todayLine = (todayD >= minDay && todayD <= maxDay)
        ? `<div class="g-today" style="left:${xOf(todayD)}px;top:${HEAD}px;height:${rows.length * ROW}px"></div>` : '';
      const ax = buildAxis();
      time.innerHTML = `<div class="g-canvas" style="width:${width}px;height:${H}px">
        ${ax.grid}<div class="g-axis" id="g-axis" style="width:${width}px" title="Drag left/right to zoom the timescale">${ax.header}</div>${todayLine}
        <svg class="g-rellines" id="g-rellines" width="${width}" height="${H}"></svg>${bars}</div>`;
      if (selTask) time.querySelector(`[data-tid="${selTask}"]`)?.classList.add('hl');
      drawRel();
    };

    // P6-style relationship lines across the whole Gantt (orthogonal elbows),
    // type-aware endpoints. Only between currently-visible activities; the
    // selected activity's links are emphasised in amber.
    const drawRel = () => {
      const svg = document.getElementById('g-rellines');
      if (!svg) return;
      if (!relOn) { svg.innerHTML = ''; return; }
      const idxOf = {}; rows.forEach((r, i) => { if (r.kind === 'act') idxOf[r.act.taskId] = i; });
      const yOf = (i) => HEAD + i * ROW + ROW / 2;
      const xS = (a) => xOf(schDay(a.start)), xF = (a) => xOf(schDay(a.finish));
      let paths = '';
      (sch.relationships || []).forEach((r) => {
        const pi = idxOf[r.predTaskId], xi = idxOf[r.taskId];
        if (pi == null || xi == null) return;
        const p = byTask[r.predTaskId], s = byTask[r.taskId];
        let x1, x2;
        if (r.type === 'SS') { x1 = xS(p); x2 = xS(s); }
        else if (r.type === 'FF') { x1 = xF(p); x2 = xF(s); }
        else if (r.type === 'SF') { x1 = xS(p); x2 = xF(s); }
        else { x1 = xF(p); x2 = xS(s); } // FS
        const y1 = yOf(pi), y2 = yOf(xi), mx = x1 + 7;
        const sel = (selTask === r.predTaskId || selTask === r.taskId);
        paths += `<path class="${sel ? 'sel' : ''}" d="M${x1},${y1} L${mx},${y1} L${mx},${y2} L${x2},${y2}"/>`;
      });
      svg.innerHTML = paths;
    };

    // Non-blocking bottom detail pane (P6-style): predecessor & successor tables.
    const detail = document.getElementById('g-detail');
    const tbl = (arr) => `<table class="tbl"><thead><tr><th>Activity ID</th><th>Activity Name</th><th>Type</th><th>Lag</th></tr></thead>
      <tbody>${arr.map((x) => `<tr data-tid="${x.act.taskId}"><td>${x.act.id}</td><td style="text-align:left">${x.act.name || ''}</td><td>${x.type}</td><td>${x.lag ? x.lag + 'd' : '0'}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">None</td></tr>'}</tbody></table>`;
    const stRow = (label, val) => `<div class="g-st-row"><span>${label}</span><b>${val}</b></div>`;
    const renderDetail = (a) => {
      const preds = (predMap[a.taskId] || []).map((r) => ({ act: byTask[r.predTaskId], type: r.type, lag: r.lagDays })).filter((x) => x.act);
      const succs = (succMap[a.taskId] || []).map((r) => ({ act: byTask[r.taskId], type: r.type, lag: r.lagDays })).filter((x) => x.act);
      const od = (a.baselineStart && a.baselineFinish) ? (schDay(a.baselineFinish) - schDay(a.baselineStart)) : null;
      // P6 "Status" panel: started/finished/% plus the key schedule dates.
      const status =
        `<div class="g-detail-status">
          <h4>Status</h4>
          ${stRow('Started', a.actualStart ? '☑ ' + schFmt(a.actualStart) : '☐ not started')}
          ${stRow('Finished', a.actualFinish ? '☑ ' + schFmt(a.actualFinish) : '☐ —')}
          ${stRow('% Complete', a.pct + '%')}
          ${stRow('Activity Status', a.status)}
          <h4 style="margin-top:9px">Schedule</h4>
          ${stRow('Start', schFmt(a.start) || '—')}
          ${stRow('Finish', schFmt(a.finish) || '—')}
          ${stRow('Baseline Start', schFmt(a.baselineStart) || '—')}
          ${stRow('Baseline Finish', schFmt(a.baselineFinish) || '—')}
          ${stRow('Original Duration', od != null ? od + ' d' : '—')}
          ${stRow('Total Float', (a.totalFloatDays != null ? a.totalFloatDays : '—') + ' d')}
        </div>`;
      detail.innerHTML =
        `<div class="g-detail-title">${a.id} — ${a.name || ''} <span>· ${a.status} · ${a.pct}% complete</span></div>
        <div class="g-detail-grid">
          <div class="g-detail-rels">
            <div><h4>Predecessors (${preds.length})</h4>${tbl(preds)}</div>
            <div><h4>Successors (${succs.length})</h4>${tbl(succs)}</div>
          </div>
          ${status}
        </div>`;
      detail.querySelectorAll('tr[data-tid]').forEach((tr) => tr.addEventListener('click', () => {
        select(tr.dataset.tid);
        list.querySelector(`.g-row[data-tid="${tr.dataset.tid}"]`)?.scrollIntoView({ block: 'center' });
      }));
    };

    const select = (tid) => {
      selTask = tid;
      list.querySelectorAll('.g-row').forEach((r) => r.classList.remove('sel'));
      time.querySelectorAll('.hl').forEach((b) => b.classList.remove('hl'));
      list.querySelector(`.g-row[data-tid="${tid}"]`)?.classList.add('sel');
      time.querySelector(`[data-tid="${tid}"]`)?.classList.add('hl');
      drawRel();
      renderDetail(byTask[tid]);
    };

    list.onclick = (e) => {
      const w = e.target.closest('.g-wbs');
      if (w) { const id = w.dataset.wbs; collapsed.has(id) ? collapsed.delete(id) : collapsed.add(id); paint(); return; }
      const r = e.target.closest('.g-row[data-tid]'); if (r) select(r.dataset.tid);
    };
    // Resizable Activity ID column — drag the handle on the header's right edge.
    // Width is held in a CSS variable so every row's cell follows live.
    list.addEventListener('mousedown', (e) => {
      if (!e.target.closest('.g-col-resize')) return;
      e.preventDefault(); e.stopPropagation();
      const startX = e.clientX, startW = parseInt(getComputedStyle(list).getPropertyValue('--cid-w')) || 80;
      const mv = (ev) => { list.style.setProperty('--cid-w', Math.max(54, Math.min(360, startW + ev.clientX - startX)) + 'px'); };
      const up = () => { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); };
      document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
    });
    time.onclick = (e) => { const b = e.target.closest('[data-tid]'); if (b) select(b.dataset.tid); };

    let lock = false;
    time.onscroll = () => { if (lock) return; lock = true; list.scrollTop = time.scrollTop; lock = false; };
    list.onscroll = () => { if (lock) return; lock = true; time.scrollTop = list.scrollTop; lock = false; };

    // draggable splitter
    const split = document.getElementById('g-split');
    split.onmousedown = (e) => {
      e.preventDefault();
      const sx = e.clientX, sw = list.offsetWidth;
      const mv = (ev) => { list.style.width = Math.max(200, Math.min(760, sw + ev.clientX - sx)) + 'px'; };
      const up = () => { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); };
      document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
    };

    // vertical splitter: resize the bottom detail pane (drag up = taller)
    const vsplit = document.getElementById('g-vsplit');
    vsplit.onmousedown = (e) => {
      e.preventDefault();
      const sy = e.clientY, sh = detail.offsetHeight;
      const mv = (ev) => { detail.style.height = Math.max(60, Math.min(420, sh - (ev.clientY - sy))) + 'px'; };
      const up = () => { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); };
      document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
    };

    document.getElementById('sch-rellines').onclick = (e) => {
      relOn = !relOn; e.currentTarget.classList.toggle('on', relOn); drawRel();
    };
    document.getElementById('sch-critical').onclick = (e) => {
      critOnly = !critOnly; e.currentTarget.classList.toggle('on', critOnly);
      paint();
      if (selTask) select(selTask); // keep selection highlighted after re-paint
    };
    const nearInput = document.getElementById('sch-nearcrit');
    if (nearInput) {
      // Apply on commit (Enter / leaving the field), not live per-keystroke:
      // filters the Gantt to only near-critical activities.
      const applyNear = (e) => {
        nearDays = Math.max(0, parseFloat(e.target.value) || 0);
        const leg = document.getElementById('leg-near'); if (leg) leg.style.display = nearDays > 0 ? '' : 'none';
        paint();
        if (selTask) select(selTask);
      };
      nearInput.onchange = applyNear;
      nearInput.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); applyNear(e); nearInput.blur(); } };
    }
    document.getElementById('sch-search').oninput = (e) => {
      const q = e.target.value.trim().toLowerCase();
      if (!q) return;
      const hit = acts.find((a) => (a.id || '').toLowerCase().includes(q) || (a.name || '').toLowerCase().includes(q));
      if (!hit) return;
      let p = hit.wbsId; while (p && wbs[p]) { collapsed.delete(p); p = wbs[p].parentId; } // expand ancestors
      paint(); select(hit.taskId);
      list.querySelector(`.g-row[data-tid="${hit.taskId}"]`)?.scrollIntoView({ block: 'center' });
    };

    // P6-style timescale zoom: press on the date header and drag — right zooms
    // in (months & bars grow), left zooms out — keeping the day under the cursor
    // anchored in place. Repaints are coalesced so a fast drag stays smooth.
    let zooming = false, zoomPending = false;
    time.addEventListener('mousedown', (e) => {
      if (!e.target.closest('#g-axis')) return;
      e.preventDefault();
      const startX = e.clientX, startPxd = pxd, rect = time.getBoundingClientRect();
      const frac = (time.scrollLeft + (e.clientX - rect.left)) / widthOf();
      const applyZoom = (clientX) => {
        pxd = Math.max(0.12, Math.min(8, startPxd * (1 + (clientX - startX) / 250)));
        paint();
        time.scrollLeft = frac * widthOf() - (clientX - rect.left);
      };
      const mv = (ev) => {
        if (zooming) { zoomPending = ev.clientX; return; } // drop intermediate frames
        zooming = true; applyZoom(ev.clientX);
        // flush the most recent position queued while we were painting
        while (zoomPending !== false) { const x = zoomPending; zoomPending = false; applyZoom(x); }
        zooming = false;
      };
      const up = () => { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); };
      document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
    });

    paint();
  }

  // ---- Delay & Disruption sub-tab (derived from the XER delay-event windows) ----
  // Each DE activity under a "Delay Event Window N" WBS is an event; its cause is
  // inferred from the description and colour-coded.
  const DD_CATS = [
    { test: /land acquisition|tree cutting/i, name: 'Land Acquisition', color: '#b9772a' },
    { test: /force majeure/i, name: 'Force Majeure', color: '#e5554e' },
    { test: /employer instruction|suspension|gcap/i, name: 'Employer Instruction', color: '#5b46c9' },
    { test: /disruption|supply chain|glof/i, name: 'Supply Chain / GLOF', color: '#2f7de1' },
  ];
  const ddCat = (name) => DD_CATS.find((c) => c.test.test(name || '')) || { name: 'Other', color: '#7b8aa0' };

  function renderDelays() {
    // Delay & Disruption reads the TIA schedule (separate from the baseline).
    const sch = data.delaySchedule || data.schedule || {};
    const wbs = sch.wbs || {};
    const winOf = (wbsId) => {
      let p = wbsId, g = 0;
      while (p && wbs[p] && g++ < 20) {
        const m = (wbs[p].name || '').match(/delay\s*event[s]?\s*window\s*(\d+)/i);
        if (m) return +m[1];
        p = wbs[p].parentId;
      }
      return null;
    };
    const events = (sch.activities || [])
      .map((a) => ({ a, win: winOf(a.wbsId) }))
      .filter((x) => x.win != null || /^DE\d+/i.test(x.a.id || ''))
      .map(({ a, win }) => ({
        id: a.id, name: a.name || '', win: win || 0, start: a.start, finish: a.finish,
        dur: (a.start && a.finish) ? (schDay(a.finish) - schDay(a.start)) : null,
        float: a.totalFloatDays, critical: a.critical, status: a.status, cat: ddCat(a.name),
      }))
      .filter((e) => e.start && e.finish)
      .sort((a, b) => (a.win - b.win) || (a.start < b.start ? -1 : 1));

    const tableEl = document.getElementById('dd-table');
    if (!events.length) { tableEl.innerHTML = '<p class="muted">No delay events found in the schedule.</p>'; return; }

    const wins = new Set(events.map((e) => e.win)).size;
    const crit = events.filter((e) => e.critical).length;
    const minD = events.reduce((m, e) => (e.start < m ? e.start : m), events[0].start);
    const maxD = events.reduce((m, e) => (e.finish > m ? e.finish : m), events[0].finish);
    $('#dd-summary').textContent = `· ${events.length} events · ${wins} windows · ${crit} critical · ${schFmt(minD)} → ${schFmt(maxD)}`;

    const cats = [];
    events.forEach((e) => { if (!cats.find((c) => c.name === e.cat.name)) cats.push(e.cat); });
    $('#dd-legend').innerHTML = cats.map((c) => `<span class="leg"><i style="background:${c.color}"></i>${c.name}</span>`).join('');

    tableEl.innerHTML = `
      <table class="tbl"><thead><tr>
        <th>Event</th><th>Win</th><th>Cause</th><th>Description</th>
        <th>Start</th><th>Finish</th><th>Days</th><th>Float</th><th>Status</th></tr></thead>
      <tbody>${events.map((e, i) => `<tr data-i="${i}">
        <td><b>${e.id}</b></td><td>${e.win || '–'}</td>
        <td><span class="dd-cat" style="background:${e.cat.color}">${e.cat.name}</span></td>
        <td class="dd-desc">${e.name}</td>
        <td>${schFmt(e.start)}</td><td>${schFmt(e.finish)}</td>
        <td>${e.dur != null ? e.dur : '–'}</td>
        <td class="${e.critical ? 'dd-crit' : ''}">${e.float != null ? e.float : '–'}</td>
        <td>${e.status}</td></tr>`).join('')}</tbody></table>`;
    tableEl.querySelectorAll('tr[data-i]').forEach((tr) => tr.addEventListener('click', () => {
      tableEl.querySelectorAll('tr.sel').forEach((x) => x.classList.remove('sel'));
      tr.classList.add('sel');
    }));

    // Delay timeline — ECharts custom Gantt (one bar per event, coloured by cause).
    const ms = (iso) => new Date(iso + 'T00:00:00Z').getTime();
    const rows = events.map((e) => `W${e.win} · ${e.id}`);
    const chart = makeChart('dd-timeline');
    chart.setOption({
      grid: { left: 118, right: 24, top: 10, bottom: 38 },
      tooltip: { trigger: 'item', formatter: (p) => {
        const e = events[p.dataIndex];
        return `<b>${e.id}</b> · ${e.cat.name}<br/>${e.name}<br/>${schFmt(e.start)} → ${schFmt(e.finish)} · ${e.dur} d<br/>Float: ${e.float} d${e.critical ? ' · <b style="color:#e5554e">critical</b>' : ''}`;
      } },
      xAxis: { type: 'time', axisLabel: { fontSize: 10, color: COL.muted }, splitLine: { lineStyle: { color: COL.grid } } },
      yAxis: { type: 'category', data: rows, inverse: true,
        axisLabel: { fontSize: 9.5, color: COL.muted }, axisTick: { show: false }, axisLine: { lineStyle: { color: '#cfd8e6' } } },
      series: [{
        type: 'custom',
        renderItem: (params, api) => {
          const yi = api.value(0);
          const s = api.coord([api.value(1), yi]);
          const e = api.coord([api.value(2), yi]);
          const h = Math.max(6, api.size([0, 1])[1] * 0.5);
          const shape = echarts.graphic.clipRectByRect(
            { x: s[0], y: s[1] - h / 2, width: Math.max(2, e[0] - s[0]), height: h },
            { x: params.coordSys.x, y: params.coordSys.y, width: params.coordSys.width, height: params.coordSys.height });
          return shape && { type: 'rect', shape, style: { fill: api.visual('color') } };
        },
        encode: { x: [1, 2], y: 0 },
        data: events.map((e, i) => ({ value: [i, ms(e.start), ms(e.finish)], itemStyle: { color: e.cat.color } })),
      }],
    });
    chart.resize();
  }

  // ---- Explosive consumption (filterable bar chart from the Daily Explosive
  // Consumption workbook). Filters: group-by, source, month range, site chips.
  let explState = null, explWired = false;
  const MONL = (m) => { const p = String(m).split('-'); return MON[(+p[1] || 1) - 1] + ' ' + (p[0] || '').slice(2); };
  const explFmt = (v) => Math.round(v).toLocaleString('en-US');
  function explFiltered() {
    const st = explState, ex = data.explosives;
    return ex.records.filter((r) => st.locs.has(r.loc) && r.month >= st.from && r.month <= st.to);
  }
  function renderExplChips() {
    const ex = data.explosives, st = explState;
    const host = document.getElementById('expl-locs'); if (!host) return;
    // total per location (all months) for the little count on each chip
    const byLoc = {}; ex.records.forEach((r) => { byLoc[r.loc] = (byLoc[r.loc] || 0) + r.china + r.nepal; });
    host.innerHTML = ex.locations.map((l) => `<span class="expl-chip ${st.locs.has(l) ? 'on' : ''}" data-loc="${l.replace(/"/g, '&quot;')}">${l} <span class="k">${explFmt(byLoc[l] || 0)}</span></span>`).join('');
  }
  function drawExplChart() {
    const st = explState, ex = data.explosives;
    const recs = explFiltered();
    const gk = (r) => (st.groupby === 'loc' ? r.loc : r.month);
    const china = {}, nepal = {}, tot = {};
    for (const r of recs) { const k = gk(r); china[k] = (china[k] || 0) + r.china; nepal[k] = (nepal[k] || 0) + r.nepal;
      tot[k] = (tot[k] || 0) + (st.source === 'china' ? r.china : st.source === 'nepal' ? r.nepal : r.china + r.nepal); }
    let ks = st.groupby === 'loc'
      ? Object.keys(tot).sort((a, b) => tot[b] - tot[a])
      : ex.months.filter((m) => m >= st.from && m <= st.to);
    const labels = st.groupby === 'loc' ? ks : ks.map(MONL);
    const stacked = st.source === 'both';
    // For the Month view, break each month down by site so the tooltip can show
    // which locations drove that month's consumption.
    const srcVal = (r) => (st.source === 'china' ? r.china : st.source === 'nepal' ? r.nepal : r.china + r.nepal);
    const monthLoc = {};
    if (st.groupby === 'month') {
      for (const r of recs) { (monthLoc[r.month] = monthLoc[r.month] || {}); monthLoc[r.month][r.loc] = (monthLoc[r.month][r.loc] || 0) + srcVal(r); }
    }
    const series = stacked ? [
      { name: 'China', type: 'bar', stack: 's', data: ks.map((k) => Math.round(china[k] || 0)), itemStyle: { color: '#2f6fd0' } },
      { name: 'Nepal Army', type: 'bar', stack: 's', data: ks.map((k) => Math.round(nepal[k] || 0)), itemStyle: { color: '#e0a52e' } },
    ] : [
      { name: st.source === 'china' ? 'China' : 'Nepal Army', type: 'bar', barMaxWidth: 46,
        data: ks.map((k) => Math.round(tot[k] || 0)), itemStyle: { color: st.source === 'china' ? '#2f6fd0' : '#e0a52e', borderRadius: [3, 3, 0, 0] } },
    ];
    makeChart('expl-chart').setOption({
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, confine: true, enterable: true,
        extraCssText: 'max-height:330px;overflow-y:auto',
        formatter: (ps) => {
          let out = ps[0].axisValue + '<br/>' + ps.map((p) => `${p.marker}${p.seriesName}: <b>${explFmt(p.value)}</b> kg`).join('<br/>')
            + (stacked && ps.length > 1 ? `<br/>Total: <b>${explFmt(ps.reduce((s, p) => s + p.value, 0))}</b> kg` : '');
          if (st.groupby === 'month') {
            const by = monthLoc[ks[ps[0].dataIndex]] || {};
            const list = Object.entries(by).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
            if (list.length) {
              out += '<hr style="border:0;border-top:1px solid #e3e9f2;margin:5px 0">'
                + `<div style="font-size:11px;color:#5b6b82;font-weight:700">By site (${list.length})</div>`
                + list.map(([l, v]) => `${l}: <b>${explFmt(v)}</b> kg`).join('<br/>');
            }
          }
          return out;
        } },
      legend: stacked ? { top: 0, textStyle: { fontSize: 11, color: COL.muted } } : { show: false },
      grid: { left: 56, right: 16, top: stacked ? 30 : 12, bottom: st.groupby === 'loc' ? 96 : 44 },
      xAxis: { type: 'category', data: labels, axisLabel: { fontSize: 10, color: COL.muted, rotate: st.groupby === 'loc' ? 40 : 0, interval: 0 }, axisLine: { lineStyle: { color: '#cfd8e6' } } },
      yAxis: { type: 'value', name: 'kg', nameTextStyle: { fontSize: 10, color: COL.muted }, splitLine: { lineStyle: { color: COL.grid } }, axisLabel: { fontSize: 10, color: COL.muted } },
      series,
    }, true);
  }
  function renderExplSummary() {
    const ex = data.explosives, st = explState;
    const sel = explFiltered().reduce((s, r) => s + (st.source === 'china' ? r.china : st.source === 'nepal' ? r.nepal : r.china + r.nepal), 0);
    const totCons = ex.totalChina + ex.totalNepal;
    const proc = ex.procurement ? ex.procurement.grandTotal : 0;
    const tile = (lab, val, sub) => `<div class="expl-tile"><div class="lab">${lab}</div><div class="val">${val}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`;
    const host = document.getElementById('expl-summary'); if (!host) return;
    host.innerHTML =
      tile('Consumed · selection', explFmt(sel) + ' kg', st.locs.size + ' of ' + ex.locations.length + ' sites · ' + MONL(st.from) + '–' + MONL(st.to)) +
      tile('Consumed · all', explFmt(totCons) + ' kg', 'China ' + explFmt(ex.totalChina) + ' + Nepal ' + explFmt(ex.totalNepal)) +
      tile('Procured · all', explFmt(proc) + ' kg', 'from Procurement Summary') +
      tile('Stock balance', explFmt(proc - totCons) + ' kg', 'procured − consumed');
  }
  function renderExplProc() {
    const ex = data.explosives, host = document.getElementById('expl-proc'); if (!host) return;
    const p = ex.procurement;
    if (!p || !p.rows.length) { host.innerHTML = '<div class="muted" style="font-size:12px">No procurement data.</div>'; return; }
    const head = '<th style="text-align:left">Source</th>' + p.months.map((m) => `<th>${MONL(m)}</th>`).join('') + '<th>Total</th>';
    const body = p.rows.map((r) => `<tr><td style="text-align:left"><b>${r.source}</b></td>`
      + p.months.map((m) => `<td>${r.byMonth[m] ? explFmt(r.byMonth[m]) : '–'}</td>`).join('')
      + `<td><b>${explFmt(r.total)}</b></td></tr>`).join('');
    const totRow = `<tr class="ipc-grp"><td style="text-align:left">Grand Total</td>`
      + p.months.map((m) => `<td>${explFmt(p.rows.reduce((s, r) => s + (r.byMonth[m] || 0), 0))}</td>`).join('')
      + `<td>${explFmt(p.grandTotal)}</td></tr>`;
    host.innerHTML = `<div style="overflow-x:auto"><table class="tbl" style="min-width:640px"><thead><tr>${head}</tr></thead><tbody>${body}${totRow}</tbody></table></div>`;
  }
  function wireExplControls() {
    if (explWired) return; explWired = true;
    const upd = () => { drawExplChart(); renderExplSummary(); };
    const gb = document.getElementById('expl-groupby'), sc = document.getElementById('expl-source'),
      fr = document.getElementById('expl-from'), to = document.getElementById('expl-to');
    if (gb) gb.addEventListener('change', () => { explState.groupby = gb.value; upd(); });
    if (sc) sc.addEventListener('change', () => { explState.source = sc.value; upd(); });
    if (fr) fr.addEventListener('change', () => { explState.from = fr.value; if (explState.from > explState.to) { explState.to = explState.from; to.value = explState.to; } upd(); });
    if (to) to.addEventListener('change', () => { explState.to = to.value; if (explState.to < explState.from) { explState.from = explState.to; fr.value = explState.from; } upd(); });
    const locHost = document.getElementById('expl-locs');
    if (locHost) locHost.addEventListener('click', (e) => {
      const chip = e.target.closest('.expl-chip'); if (!chip) return;
      const l = chip.dataset.loc;
      if (explState.locs.has(l)) explState.locs.delete(l); else explState.locs.add(l);
      chip.classList.toggle('on'); upd();
    });
    const all = document.getElementById('expl-loc-all'), none = document.getElementById('expl-loc-none');
    if (all) all.addEventListener('click', () => { explState.locs = new Set(data.explosives.locations); renderExplChips(); upd(); });
    if (none) none.addEventListener('click', () => { explState.locs = new Set(); renderExplChips(); upd(); });
  }
  function renderExplosives() {
    const host = document.getElementById('expl-chart'); if (!host) return;
    const ex = data && data.explosives;
    const sumHost = document.getElementById('expl-summary');
    if (!ex || !ex.records || !ex.records.length) {
      if (sumHost) sumHost.innerHTML = '<div class="muted" style="font-size:12px">No explosive consumption data available yet.</div>';
      return;
    }
    const sig = ex.locations.join('|') + '##' + ex.months.join('|');
    if (!explState || explState._sig !== sig) {
      explState = { _sig: sig, groupby: 'loc', source: 'both', from: ex.months[0], to: ex.months[ex.months.length - 1], locs: new Set(ex.locations) };
      const opts = ex.months.map((m) => `<option value="${m}">${MONL(m)}</option>`).join('');
      const fr = document.getElementById('expl-from'), to = document.getElementById('expl-to'),
        gb = document.getElementById('expl-groupby'), sc = document.getElementById('expl-source');
      if (fr) { fr.innerHTML = opts; fr.value = explState.from; }
      if (to) { to.innerHTML = opts; to.value = explState.to; }
      if (gb) gb.value = 'loc'; if (sc) sc.value = 'both';
      renderExplChips();
      wireExplControls();
    }
    drawExplChart(); renderExplSummary(); renderExplProc();
  }

  // ---- Fuel consumption (Inventory & Explosives → Fuel tab) ----------------
  // The workbook tags each fill-up with ~12 detailed categories; here we roll them
  // into 4 equipment groups (matching the site equipment register). Each group is
  // expandable in the chart (▸ on its chip) to its detailed categories.
  let fuelState = null, fuelWired = false, invTabsWired = false;
  const FUEL_GROUPS = [
    { name: 'Light Vehicle', color: '#2f6fd0', subs: ['Pickup / Light Vehicle'] },
    { name: 'Truck / Dump Truck', color: '#e0a52e', subs: ['Dump Truck', 'Truck', 'Concrete Mixer'] },
    { name: 'Heavy Equipment', color: '#1d8a63', subs: ['Excavator / Backhoe', 'Loader', 'Crane', 'Roller', 'Drill Jumbo / Rig'] },
    { name: 'Other Plants & Equipment', color: '#8a5cc9', subs: ['Generator', 'Air Compressor', 'Other'] },
  ];
  // Mix a hex colour toward white by t (0=base … 1=white) — shades for a group's subs.
  const fuelShade = (hex, t) => { const n = parseInt(hex.slice(1), 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255, mix = (c) => Math.round(c + (255 - c) * t); return '#' + [mix(r), mix(g), mix(b)].map((x) => x.toString(16).padStart(2, '0')).join(''); };
  // Build the 4 groups from the live categories (any unmapped category falls into
  // the last group so nothing is lost); each keeps its sub-categories big→small.
  function fuelGrouped() {
    const groups = FUEL_GROUPS.map((g) => ({ name: g.name, color: g.color, subs: [], total: 0 }));
    const other = groups[groups.length - 1];
    for (const c of data.fuel.categories) {
      const def = FUEL_GROUPS.find((g) => g.subs.includes(c.name));
      const grp = def ? groups.find((g) => g.name === def.name) : other;
      grp.subs.push(c); grp.total += c.total;
    }
    groups.forEach((g) => { g.subs.sort((a, b) => b.total - a.total); g.total = Math.round(g.total * 10) / 10; });
    return groups.filter((g) => g.subs.length);
  }
  function renderFuelChips() {
    const st = fuelState, host = document.getElementById('fuel-cats'); if (!host) return;
    host.innerHTML = st.groups.map((g) => {
      const on = st.vis.has(g.name), exp = st.exp.has(g.name);
      const caret = g.subs.length > 1 ? `<i class="fuel-exp" data-grp="${g.name.replace(/"/g, '&quot;')}" title="Show / hide breakdown" style="cursor:pointer;font-style:normal;margin-right:4px;color:#8a94a6">${exp ? '▾' : '▸'}</i>` : '';
      return `<span class="expl-chip ${on ? 'on' : ''}" data-grp="${g.name.replace(/"/g, '&quot;')}">${caret}<i style="display:inline-block;width:9px;height:9px;border-radius:2px;background:${g.color};margin-right:5px;vertical-align:-1px"></i>${g.name} <span class="k">${explFmt(g.total)}</span></span>`;
    }).join('');
  }
  function drawFuelChart() {
    const fu = data.fuel, st = fuelState;
    const months = fu.months.filter((m) => m >= st.from && m <= st.to);
    const series = [];
    for (const g of st.groups) {
      if (!st.vis.has(g.name)) continue;
      if (st.exp.has(g.name) && g.subs.length > 1) {
        g.subs.forEach((c, i) => series.push({ name: c.name, type: 'bar', stack: 'f',
          data: months.map((m) => Math.round(((fu.byMonth[m] || {})[c.name]) || 0)),
          itemStyle: { color: fuelShade(g.color, (i / g.subs.length) * 0.6) } }));
      } else {
        series.push({ name: g.name, type: 'bar', stack: 'f',
          data: months.map((m) => Math.round(g.subs.reduce((s, c) => s + (((fu.byMonth[m] || {})[c.name]) || 0), 0))),
          itemStyle: { color: g.color } });
      }
    }
    makeChart('fuel-chart').setOption({
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, confine: true, enterable: true,
        extraCssText: 'max-height:330px;overflow-y:auto',
        formatter: (ps) => {
          const rows = ps.filter((p) => p.value > 0).sort((a, b) => b.value - a.value);
          const tot = ps.reduce((s, p) => s + p.value, 0);
          return ps[0].axisValue + '<br/>' + rows.map((p) => `${p.marker}${p.seriesName}: <b>${explFmt(p.value)}</b> L`).join('<br/>')
            + '<hr style="border:0;border-top:1px solid #e3e9f2;margin:5px 0"/>' + `Total: <b>${explFmt(tot)}</b> L`;
        } },
      legend: { show: false },
      grid: { left: 56, right: 16, top: 12, bottom: 44 },
      xAxis: { type: 'category', data: months.map(MONL), axisLabel: { fontSize: 10, color: COL.muted, rotate: months.length > 14 ? 40 : 0, interval: 0 }, axisLine: { lineStyle: { color: '#cfd8e6' } } },
      yAxis: { type: 'value', name: 'L', nameTextStyle: { fontSize: 10, color: COL.muted }, splitLine: { lineStyle: { color: COL.grid } }, axisLabel: { fontSize: 10, color: COL.muted } },
      series,
    }, true);
  }
  function renderFuelSummary() {
    const fu = data.fuel, st = fuelState, host = document.getElementById('fuel-summary'); if (!host) return;
    const months = fu.months.filter((m) => m >= st.from && m <= st.to);
    let sel = 0;
    for (const m of months) { const bm = fu.byMonth[m] || {}; for (const g of st.groups) if (st.vis.has(g.name)) for (const c of g.subs) sel += bm[c.name] || 0; }
    const top = [...st.groups].sort((a, b) => b.total - a.total)[0];
    const tile = (lab, val, sub) => `<div class="expl-tile"><div class="lab">${lab}</div><div class="val">${val}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`;
    host.innerHTML =
      tile('Fuel · selection', explFmt(sel) + ' L', st.vis.size + ' of ' + st.groups.length + ' groups · ' + MONL(st.from) + '–' + MONL(st.to)) +
      tile('Fuel · all', explFmt(fu.grandTotal) + ' L', fu.months.length + ' months') +
      tile('Top group', top ? top.name : '—', top ? explFmt(top.total) + ' L' : '');
  }
  function wireFuelControls() {
    if (fuelWired) return; fuelWired = true;
    const upd = () => { drawFuelChart(); renderFuelSummary(); };
    const fr = document.getElementById('fuel-from'), to = document.getElementById('fuel-to');
    if (fr) fr.addEventListener('change', () => { fuelState.from = fr.value; if (fuelState.from > fuelState.to) { fuelState.to = fuelState.from; to.value = fuelState.to; } upd(); });
    if (to) to.addEventListener('change', () => { fuelState.to = to.value; if (fuelState.to < fuelState.from) { fuelState.from = fuelState.to; fr.value = fuelState.from; } upd(); });
    const catHost = document.getElementById('fuel-cats');
    if (catHost) catHost.addEventListener('click', (e) => {
      const expBtn = e.target.closest('.fuel-exp');
      if (expBtn) { const g = expBtn.dataset.grp; if (fuelState.exp.has(g)) fuelState.exp.delete(g); else fuelState.exp.add(g); renderFuelChips(); upd(); return; }
      const chip = e.target.closest('.expl-chip'); if (!chip) return;
      const g = chip.dataset.grp;
      if (fuelState.vis.has(g)) fuelState.vis.delete(g); else fuelState.vis.add(g);
      chip.classList.toggle('on'); upd();
    });
    const all = document.getElementById('fuel-cat-all'), none = document.getElementById('fuel-cat-none');
    if (all) all.addEventListener('click', () => { fuelState.vis = new Set(fuelState.groups.map((g) => g.name)); renderFuelChips(); upd(); });
    if (none) none.addEventListener('click', () => { fuelState.vis = new Set(); renderFuelChips(); upd(); });
  }
  function renderFuel() {
    const host = document.getElementById('fuel-chart'); if (!host) return;
    const fu = data && data.fuel;
    const sumHost = document.getElementById('fuel-summary');
    if (!fu || !fu.months || !fu.months.length) {
      if (sumHost) sumHost.innerHTML = '<div class="muted" style="font-size:12px">No fuel consumption data available yet.</div>';
      return;
    }
    const sig = fu.months.join('|') + '##' + fu.categories.map((c) => c.name).join('|');
    if (!fuelState || fuelState._sig !== sig) {
      const groups = fuelGrouped();
      fuelState = { _sig: sig, from: fu.months[0], to: fu.months[fu.months.length - 1], groups, vis: new Set(groups.map((g) => g.name)), exp: new Set() };
      const opts = fu.months.map((m) => `<option value="${m}">${MONL(m)}</option>`).join('');
      const fr = document.getElementById('fuel-from'), to = document.getElementById('fuel-to');
      if (fr) { fr.innerHTML = opts; fr.value = fuelState.from; }
      if (to) { to.innerHTML = opts; to.value = fuelState.to; }
      renderFuelChips(); wireFuelControls();
    }
    renderFuelSummary(); drawFuelChart();
  }

  // ---- Insurance & Claims. Days-to-expiry is computed live from validTill so
  // the register always reflects today; policies are grouped by category in the
  // source register's order (not scattered by expiry date).
  let insPols = [];
  const insState = { filter: 'all', search: '', wired: false };
  const INS_CLAIMS = [
    { title: 'CAR Insurance Claim — Landslide-induced Debris Flow', type: 'CAR Policy', date: '29 Jun 2026', desc: "Damage from a landslide-induced debris flow; claim lodged under the Contractor's All Risks (CAR) policy." },
    { title: 'CPM Claim — Boomer Damage', type: 'Construction Plant & Machinery', date: '—', desc: 'Damage to a drilling boomer (jumbo); claim under the CPM / equipment insurance.' },
    { title: 'Marine Insurance Claim — Transformer Damage', type: 'Marine Insurance', date: '—', desc: 'Transformer damaged in transit; claim under the marine (transit) insurance.' },
    { title: 'Monsoon Flood Damage 2024 — Adit-1 & PHC', type: 'CAR Policy', date: '2024 Monsoon', desc: 'Flood damage at Adit-1 and the Powerhouse Cavern during the 2024 monsoon.' },
  ];
  const insDaysLeft = (till) => (till ? Math.ceil((new Date(till + 'T00:00:00') - new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00')) / 86400000) : null);
  const insStatus = (d) => (d == null ? { dcls: '', badge: 'neu', lab: 'No date' }
    : d < 0 ? { dcls: 'exp', badge: 'bad', lab: 'Expired' }
      : d <= 30 ? { dcls: 'soon', badge: 'warn', lab: 'Expiring' }
        : d <= 90 ? { dcls: 'soon', badge: 'warn', lab: 'Due soon' }
          : { dcls: 'ok', badge: 'ok', lab: 'Valid' });
  const insN = (v) => (v ? Math.round(v).toLocaleString('en-US') : '–');
  // Drill-down shown when a policy row is expanded — one of three shapes.
  function insDetailHtml(p) {
    const d = p.detail;
    if (!d || (!(d.items && d.items.length) && !(d.groups && d.groups.length))) return '<div class="muted" style="font-size:11px;padding:6px 2px">No further breakdown recorded for this policy.</div>';
    const badge = (st) => { const l = st || '–'; const cls = /active|valid/i.test(l) ? 'ok' : /expir/i.test(l) ? 'bad' : 'warn'; return `<span class="badge ${cls}">${l}</span>`; };
    if (d.type === 'insuredItems') {
      // Covered items (e.g. CPM): each policy group, then every covered equipment /
      // vehicle with its validity. Policy no. + validity only (no amounts).
      let body = '';
      for (const grp of d.groups) {
        const meta = [grp.policyNo, grp.items.length + ' item' + (grp.items.length === 1 ? '' : 's'), grp.validTill ? 'till ' + grp.validTill : null].filter(Boolean).join(' · ');
        body += `<tr class="ins-grp"><td colspan="4" style="text-align:left">${grp.name} <span class="muted" style="font-weight:500">· ${meta}</span> ${badge(grp.status)}</td></tr>`;
        for (const it of grp.items) body += `<tr><td style="text-align:left">${it.desc}</td><td style="text-align:left" class="muted">${it.model || '–'}</td><td>${it.validFrom || '–'}</td><td>${it.validTill || '–'}</td></tr>`;
      }
      const total = d.groups.reduce((n, g) => n + g.items.length, 0);
      return `<div class="ins-dsub">Covered items (${total})</div>
        <div class="ins-dscroll" style="max-height:360px;overflow:auto"><table class="tbl ins-dtl"><thead><tr><th style="text-align:left">Description</th><th style="text-align:left">Model / Spec.</th><th>Valid From</th><th>Valid Till</th></tr></thead><tbody>${body}</tbody></table></div>`;
    }
    if (d.type === 'subpolicies') {
      // Sub-policies of one register entry, sub-grouped by insured group (GPA:
      // Employer & Engineer, Army, …). Policy no. + validity only (no amounts).
      const order = [], gm = {};
      for (const it of d.items) { const k = it.group || ''; if (!gm[k]) { gm[k] = []; order.push(k); } gm[k].push(it); }
      const multi = order.length > 1;
      const rowHtml = (it) => `<tr><td style="text-align:left">${it.code || '–'}</td><td style="text-align:left" class="muted">${it.policyNo || '–'}</td><td>${it.validFrom || '–'}</td><td>${it.validTill || '–'}</td><td>${badge(it.status)}</td></tr>`;
      let body = '';
      for (const k of order) {
        if (multi && k) body += `<tr class="ins-grp"><td colspan="5" style="text-align:left">${k}</td></tr>`;
        body += gm[k].map(rowHtml).join('');
      }
      return `<div class="ins-dsub">Sub-policies (${d.items.length})</div>
        <div class="ins-dscroll"><table class="tbl ins-dtl"><thead><tr><th style="text-align:left">S.N.</th><th style="text-align:left">Policy No.</th><th>Valid From</th><th>Valid Till</th><th>Status</th></tr></thead><tbody>${body}</tbody></table></div>`;
    }
    return '';
  }
  function renderInsTable() {
    const host = document.getElementById('ins-table'); if (!host) return;
    const f = insState.filter, q = insState.search.toLowerCase();
    // Keep the register's own order (idx) so related policies stay together —
    // grouped by their top-level category, most urgent first within each group.
    let rows = insPols.filter((p) => {
      if (q && !((p.desc || '').toLowerCase().includes(q) || (p.policyNo || '').toLowerCase().includes(q))) return false;
      const d = p.daysLeft;
      if (f === 'expired') return d != null && d < 0;
      if (f === 'expiring') return d != null && d >= 0 && d <= 30;
      if (f === 'soon') return d != null && d >= 0 && d <= 90;
      if (f === 'valid') return d != null && d > 90;
      return true;
    }).sort((a, b) => (a.idx || 0) - (b.idx || 0));
    const cats = (data.insurance && data.insurance.categories) || {};
    const rowHtml = (p) => {
      const s = insStatus(p.daysLeft);
      const dtxt = p.daysLeft == null ? '–' : (p.daysLeft < 0 ? Math.abs(p.daysLeft) + ' d ago' : p.daysLeft + ' d left');
      const hasD = p.detail && ((p.detail.items && p.detail.items.length) || (p.detail.groups && p.detail.groups.length));
      return `<tr class="ins-row${hasD ? ' has-d' : ''}"${hasD ? ` data-ip="${p.idx}"` : ''}>
        <td style="text-align:left">${hasD ? '<span class="ins-caret">▸</span> ' : ''}${p.sn ? `<span class="muted">${p.sn}</span> ` : ''}${p.desc}</td>
        <td style="text-align:left" class="muted">${p.policyNo || '–'}</td>
        <td>${p.validFrom || '–'}</td><td>${p.validTill || '–'}</td>
        <td><span class="ins-days ${s.dcls}">${dtxt}</span></td>
        <td>${insN(p.paidNPR)}${p.premiumUSD ? `<div class="muted" style="font-size:10px">premium $ ${insN(p.premiumUSD)}</div>` : ''}</td>
        <td><span class="badge ${s.badge}">${/expired/i.test(p.remarks || '') ? 'Expired' : (p.remarks || s.lab)}</span></td></tr>`;
    };
    const groups = [], gmap = {};
    for (const p of rows) { if (!gmap[p.group]) { gmap[p.group] = { key: p.group, items: [] }; groups.push(gmap[p.group]); } gmap[p.group].items.push(p); }
    let body = '';
    for (const g of groups) {
      const cat = cats[g.key];
      if (cat || g.items.length > 1) { // header for real categories & multi-policy groups
        const parent = g.items.find((p) => !/\./.test(String(p.sn)));
        const lab = cat || (parent && parent.desc) || g.items[0].desc;
        body += `<tr class="tbl-grp"><td colspan="7" style="text-align:left">${lab} <span style="opacity:.65;font-weight:600">(${g.items.length})</span></td></tr>`;
      }
      for (const p of g.items) {
        body += rowHtml(p);
        if (p.detail && ((p.detail.items && p.detail.items.length) || (p.detail.groups && p.detail.groups.length))) body += `<tr class="ins-drow" data-ipd="${p.idx}" hidden><td colspan="7">${insDetailHtml(p)}</td></tr>`;
      }
    }
    host.innerHTML = `<div style="overflow-x:auto"><table class="tbl" style="min-width:840px"><thead><tr>
      <th style="text-align:left">Insurance / Description</th><th style="text-align:left">Policy No.</th><th>Valid From</th><th>Valid Till</th><th>Days to Expiry</th><th>Paid (NPR)</th><th>Status</th>
    </tr></thead><tbody>${body || '<tr><td colspan="7" class="muted" style="padding:14px">No policies match this filter.</td></tr>'}</tbody></table></div>`;
  }
  function renderInsClaims() {
    const host = document.getElementById('ins-claims'); if (!host) return;
    host.innerHTML = INS_CLAIMS.map((c) => `<div class="ins-claim"><h4>${c.title}</h4><div class="meta">${c.type} · ${c.date}</div><div class="desc">${c.desc}</div></div>`).join('')
      + `<div class="muted" style="font-size:11px;margin-top:6px">From the project's Insurance Claims records. Claim amounts &amp; settlement status can be shown here once a claims-tracker sheet is linked.</div>`;
  }
  function wireInsurance() {
    if (insState.wired) return; insState.wired = true;
    document.querySelectorAll('#ins .sched-tab').forEach((btn) => btn.addEventListener('click', () => {
      const w = btn.dataset.itab;
      document.querySelectorAll('#ins .sched-tab').forEach((b) => b.classList.toggle('on', b === btn));
      document.getElementById('itab-summary').hidden = w !== 'summary';
      document.getElementById('itab-claims').hidden = w !== 'claims';
      document.getElementById('itab-bg').hidden = w !== 'bg';
    }));
    const filt = document.querySelector('#ins .ins-filter');
    if (filt) filt.addEventListener('click', (e) => { const b = e.target.closest('.ins-fbtn'); if (!b) return;
      insState.filter = b.dataset.ifilter; filt.querySelectorAll('.ins-fbtn').forEach((x) => x.classList.toggle('on', x === b)); renderInsTable(); });
    const search = document.getElementById('ins-search');
    if (search) search.addEventListener('input', () => { insState.search = search.value; renderInsTable(); });
    // Expand/collapse a policy row to reveal its sub-policies / installments / equipment.
    const tbl = document.getElementById('ins-table');
    if (tbl) tbl.addEventListener('click', (e) => {
      const row = e.target.closest('.ins-row.has-d'); if (!row || !tbl.contains(row)) return;
      const idx = row.getAttribute('data-ip');
      const drow = tbl.querySelector('.ins-drow[data-ipd="' + idx + '"]'); if (!drow) return;
      const show = drow.hidden; drow.hidden = !show; row.classList.toggle('open', show);
    });
  }
  // ---- Bank Guarantees (Insurance → Bank Guarantees). Live from the Guarantee
  // Summary workbook; each instrument is listed as the sheet lists it (USD + NPR
  // letters, then any amendment/renewal). Days left is worked out from Validity.
  function renderGuarantees() {
    const host = document.getElementById('bg-list'); if (!host) return;
    const bg = data && data.guarantees;
    if (!bg || bg.missing || !(bg.groups || []).length) { host.innerHTML = '<div class="muted" style="font-size:12px">No bank guarantee data available yet.</div>'; return; }
    const fmt = (iso) => { if (!iso) return '–'; const d = new Date(iso + 'T00:00:00Z');
      return d.getUTCDate() + ' ' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()] + ' ' + d.getUTCFullYear(); };
    const money = (v, dp) => (v ? (+v).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp }) : '–');
    const row = (r) => {
      const days = insDaysLeft(r.validTill), s = insStatus(days);
      const dtxt = days == null ? '–' : (days < 0 ? 'Expired' : days + ' d left');
      return `<tr${days != null && days < 0 ? ' style="opacity:.6"' : ''}>
        <td style="text-align:left"><b>${r.lgNo}</b>${r.amendment ? ` <span class="muted">· Amd. ${r.amendment}</span>` : ''}</td>
        <td style="text-align:left">${r.counterNo || '–'}</td>
        <td>${fmt(r.issueDate)}</td>
        <td>${r.amount ? r.currency + ' ' + money(r.amount, 0) : '–'}</td>
        <td>${fmt(r.validTill)}</td>
        <td><span class="ins-days ${s.dcls}">${dtxt}</span></td>
        <td>${money(r.paidUSD, 2)}</td>
        <td style="text-align:left">${r.remarks || ''}</td></tr>`;
    };
    const body = bg.groups.map((g) => `<tr class="tbl-grp"><td colspan="8" style="text-align:left">${g.name}</td></tr>${g.rows.map(row).join('')}`).join('');
    host.innerHTML = `<div style="overflow-x:auto"><table class="tbl" style="min-width:980px"><thead><tr>
      <th style="text-align:left">Letter of Guarantee No.</th><th style="text-align:left">Issued Against Counter Guarantee No.</th><th>Issued</th><th>Amount</th><th>Validity</th><th>Days to Expiry</th><th>Paid (USD)</th><th style="text-align:left">Remarks</th>
      </tr></thead><tbody>${body}
      <tr style="font-weight:800"><td style="text-align:left" colspan="6">Total Paid Amount</td><td>${money(bg.totalPaidUSD, 2)}</td><td></td></tr>
      </tbody></table></div>`;
  }
  function renderInsurance() {
    const tiles = document.getElementById('ins-tiles'); if (!tiles) return;
    wireInsurance(); renderInsClaims(); renderGuarantees();
    const ins = data && data.insurance;
    if (!ins || !ins.policies || !ins.policies.length) { tiles.innerHTML = '<div class="muted" style="font-size:12px">No insurance data available yet.</div>'; insPols = []; renderInsTable(); return; }
    insPols = ins.policies.map((p) => ({ ...p, daysLeft: insDaysLeft(p.validTill) }));
    const dated = insPols.filter((p) => p.daysLeft != null);
    const expired = dated.filter((p) => p.daysLeft < 0).length;
    const expiring = dated.filter((p) => p.daysLeft >= 0 && p.daysLeft <= 30).length;
    const tile = (lab, val, sub, accent) => `<div class="expl-tile"><div class="lab">${lab}</div><div class="val"${accent ? ` style="color:${accent}"` : ''}>${val}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`;
    tiles.innerHTML =
      tile('Policies', insPols.length, 'in the register') +
      tile('Expired', expired, 'need renewal', expired ? '#b3261e' : '') +
      tile('Expiring ≤ 30 days', expiring, 'renew soon', expiring ? '#c77700' : '') +
      tile('Total paid', 'NPR ' + insN(ins.totalPaidNPR), 'premiums to date');
    renderInsTable();
  }

  // Placeholder Inventory & Explosives tables — structure for seniors now; the
  // cells auto-fill once the inventory sheet is linked.
  const INV_MATERIALS = ['Cement (bags)', 'Reinforcement Steel (MT)', 'Aggregate (m³)', 'Sand (m³)', 'Shotcrete (m³)', 'Structural Steel / Liner (MT)', 'Diesel (L)', 'Cement Grout (bags)'];
  const INV_EXPLOSIVES = ['Emulsion Explosive (kg)', 'Detonators — Electric (pcs)', 'Detonators — Non-electric (pcs)', 'Detonating Cord (m)', 'Safety Fuse (m)', 'ANFO (kg)'];
  function renderInventory() {
    const d = '—';
    const matBody = INV_MATERIALS.map((m) => `<tr><td style="text-align:left">${m}</td><td>${d}</td><td>${d}</td><td>${d}</td><td>${d}</td></tr>`).join('');
    const mat = document.getElementById('inv-mat');
    if (mat) mat.innerHTML = `<table class="tbl"><thead><tr><th style="text-align:left">Material</th><th>Opening</th><th>Received</th><th>Consumed</th><th>Closing Balance</th></tr></thead><tbody>${matBody}</tbody></table>`;
    const expBody = INV_EXPLOSIVES.map((m) => `<tr><td style="text-align:left">${m}</td><td>${d}</td><td>${d}</td><td>${d}</td></tr>`).join('');
    const exp = document.getElementById('inv-exp');
    if (exp) exp.innerHTML = `<table class="tbl"><thead><tr><th style="text-align:left">Explosive Item</th><th>Received</th><th>Consumed</th><th>Magazine Balance</th></tr></thead><tbody>${expBody}</tbody></table>`;
    // Compact snapshot for the Executive Summary (key items · balance only).
    const exec = document.getElementById('inv-exec');
    if (exec) {
      const items = ['Cement (bags)', 'Reinforcement Steel (MT)', 'Aggregate (m³)', 'Diesel (L)', 'Emulsion Explosive (kg)', 'Detonators (pcs)'];
      const body = items.map((m) => `<tr><td style="text-align:left">${m}</td><td>${d}</td><td>${d}</td></tr>`).join('');
      exec.innerHTML = `<table class="tbl"><thead><tr><th style="text-align:left">Item</th><th>Consumed</th><th>Balance</th></tr></thead><tbody>${body}</tbody></table>`;
    }
  }

  // Tunnel Progress summary (Exec Summary) — LIVE from the tunnel workbook
  // (data.tunnelExc): overall excavation, faces complete / in-progress, this-week
  // advance, an active-faces table and per-face weekly advance. Replaces the old
  // hardcoded "Weekly Progress" (Meeting-29) snapshot.
  function renderWeekly() {
    const el = document.getElementById('weekly');
    if (!el) return;
    const te = data.tunnelExc;
    if (!te || te.missing || !te.areas || !te.areas.length) {
      el.innerHTML = '<div class="card" style="margin-bottom:16px"><h3>Tunnel Progress</h3><p class="muted">Awaiting tunnel data.</p></div>';
      return;
    }
    const all = te.areas.flatMap((a) => a.workfronts);
    const totDesign = all.reduce((s, w) => s + (w.design || 0), 0);
    const totExc = all.reduce((s, w) => s + (w.excavated || 0), 0);
    const overallPct = totDesign ? Math.round((totExc / totDesign) * 1000) / 10 : 0;
    const c = te.counts || {};
    // Advance panel: prefer the latest-month progress ("Total in <month>"); fall
    // back to weekly if the file ever carries a "This Week" column. Whichever is
    // present drives the advance table column, tile and bars.
    const hasMonth = (te.monthAdvanceTotal || 0) > 0 || (te.monthly || []).length > 0;
    const advKey = hasMonth ? 'monthAdvance' : 'weekAdvance';
    const wk = hasMonth ? (te.monthly || []) : (te.weekly || []);
    const has = hasMonth || (te.weekAdvanceTotal || 0) > 0 || wk.length > 0;
    const advTotal = hasMonth ? (te.monthAdvanceTotal || 0) : (te.weekAdvanceTotal || 0);
    const pWord = hasMonth ? 'month' : 'week';
    const pCap = hasMonth ? 'Monthly' : 'Weekly';
    const pLabel = hasMonth ? (te.monthLabel || '—') : (te.weekDate || '—');
    const active = all.filter((w) => w.status === 'In Progress')
      .sort((a, b) => (b[advKey] || 0) - (a[advKey] || 0) || b.pct - a.pct);
    const TOPN = 6;
    const shown = active.slice(0, TOPN);
    const moreN = active.length - shown.length;
    const sub = (t) => `<div class="ipc-sub" style="margin:0 0 6px">${t}</div>`;
    const tile = (val, label, color, grad) => `<div style="background:${grad};border-radius:11px;padding:10px 12px">
      <div style="font-size:19px;font-weight:800;color:${color};letter-spacing:-.5px;line-height:1">${val}</div>
      <div style="font-size:9px;text-transform:uppercase;letter-spacing:.4px;color:${color}bb;font-weight:700;margin-top:4px">${label}</div></div>`;
    const bar = (p) => `<span style="display:inline-block;width:60px;height:6px;background:#eef2f7;border-radius:4px;vertical-align:middle;margin-right:8px;overflow:hidden"><i style="display:block;height:100%;width:${Math.min(100, p)}%;background:linear-gradient(90deg,#2f7de1,#e23744)"></i></span>`;
    const facesRows = shown.map((w) => `<tr><td style="text-align:left">${w.loc.replace(/ Tunnel$/, '')}</td>
      <td style="white-space:nowrap;text-align:right">${bar(w.pct)}<b style="font-size:12.5px;color:var(--navy)">${w.pct}%</b></td>
      ${has ? `<td style="text-align:right">${(w[advKey] || 0).toFixed(2)}${/3/.test(w.uom || '') ? ' m³' : ''}</td>` : ''}</tr>`).join('')
      || `<tr><td colspan="${has ? 3 : 2}" class="muted" style="text-align:center;padding:10px">No active faces.</td></tr>`;
    const moreRow = moreN > 0 ? `<div class="muted" style="font-size:11px;margin-top:8px">+ ${moreN} more active face${moreN > 1 ? 's' : ''} · see the Tunnel tab for the full list</div>` : '';
    const wkMax = Math.max(1, ...wk.map((x) => x.advance));
    const wkBars = wk.slice(0, 8).map((x) => `<div style="display:flex;align-items:center;gap:8px;margin-bottom:7px">
      <span style="font-size:11px;color:#41506a;width:82px;flex:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${x.loc.replace(/ Tunnel$/, '')}</span>
      <span style="flex:1;height:8px;background:#eef2f7;border-radius:5px;overflow:hidden"><i style="display:block;height:100%;width:${Math.max(4, Math.round((x.advance / wkMax) * 100))}%;border-radius:5px;background:linear-gradient(90deg,#2f7de1,#e23744)"></i></span>
      <span style="font-size:11.5px;font-weight:800;color:var(--navy);width:54px;text-align:right;flex:none">${x.advance.toFixed(1)} m</span></div>`).join('');
    const facesTable = `<table class="tbl"><thead><tr><th style="text-align:left">Workface</th><th style="text-align:right">Excavated</th>${has ? `<th>This&nbsp;${pWord}&nbsp;(m)</th>` : ''}</tr></thead><tbody>${facesRows}</tbody></table>${moreRow}`;
    const heading = `<h3>Tunnel Progress <span class="muted" style="font-weight:600">· excavation${has ? ' · ' + pWord + ' of ' + pLabel : ''}</span></h3>`;
    const tiles = `<div style="display:grid;grid-template-columns:repeat(${has ? 4 : 3},1fr);gap:8px;margin:2px 0 14px">
        ${tile(overallPct + '%', 'Overall excavated', '#1f3b66', 'linear-gradient(135deg,#eaf1fb,#dfeaf8)')}
        ${tile(c.complete != null ? c.complete + ' / ' + c.total : '—', 'Faces complete', '#15764e', 'linear-gradient(135deg,#e8f6ee,#dcefe4)')}
        ${tile(c.inProgress != null ? c.inProgress : '—', 'Faces active', '#8250c4', 'linear-gradient(135deg,#f1ebfb,#e7dcf7)')}
        ${has ? tile(advTotal.toFixed(1) + ' m', 'Advanced this ' + pWord, '#b5502a', 'linear-gradient(135deg,#fbefe8,#f6e4d9)') : ''}
      </div>`;
    const body = has
      ? `<div class="grid" style="grid-template-columns:1fr 1fr;gap:14px 24px;align-items:start">
        <div>${sub('Top active faces')}${facesTable}</div>
        <div>${sub(pCap + ' advance (m)')}${wkBars || `<p class="muted">No advance recorded this ${pWord}.</p>`}</div>
      </div>`
      : `<div style="max-width:560px">${sub('Top active faces')}${facesTable}</div>`;
    el.innerHTML = `<div class="card" style="margin-bottom:16px">${heading}${tiles}${body}</div>`;
  }

  // Claims & Variations — curated snapshot of the Claim & Variation Log
  // (contractor's Statements of Claim, variations and EoT). Editorial summary
  // for clarity, refreshed from the log; not a live parse.
  // ================= Claims & Variations module =================
  let cvWired = false; const cvSel = {};
  const CV_BASISCOL = { 'Force Majeure': '#2f6fd0', "Employer's Risk": '#c0414b', 'Compensation Event': '#1d8a63', 'Change in Legislation': '#b9772a', 'Variation': '#e0a52e', 'Other': '#8a8f98' };
  const cvUsd = (v) => (!v ? '–' : '$ ' + Math.round(v).toLocaleString('en-US'));
  const cvUsdShort = (v) => (!v ? '–' : v >= 1e6 ? '$ ' + (v / 1e6).toFixed(2) + ' M' : '$ ' + Math.round(v / 1e3) + ' K');
  const CV_MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const cvDate = (d) => { if (!d) return '–'; const t = Date.parse(d); if (isNaN(t)) return d; const dt = new Date(t); return dt.getUTCDate() + ' ' + CV_MON[dt.getUTCMonth()] + ' ' + dt.getUTCFullYear(); };
  const cvBadge = (t, cls) => (t ? `<span class="badge ${cls}">${t}</span>` : '');
  const cvStatusClass = (s) => (/approv|grant|settl|determin/i.test(s || '') ? 'ok' : /reject|disput|not\s*approv/i.test(s || '') ? 'bad' : 'warn');
  const cvChip = (cat) => `<span class="cv-chip" style="background:${(CV_BASISCOL[cat] || '#8a8f98') + '22'};color:${CV_BASISCOL[cat] || '#556'}">${cat}</span>`;
  const CV_PREFIX = { claim: 'SoC-', variation: 'VAR-', pclaim: 'PC-', pvariation: 'PV-' };
  const cvItemLabel = (r) => (CV_PREFIX[r.kind] || '') + r.ref; // unique within a tab; also the row key
  // Headline count for CLAIMS = the highest ref number reached (so a skipped number — e.g. a
  // missing SoC-9 — still reads as 11), never fewer than the actual rows.
  // Variations are counted by ROW instead: their refs mix two series (VAR-n and
  // VAR-SI-n for site instructions), so a max-of-refs would invent the missing
  // VAR-1…VAR-8 and report 12 where the register holds 6.
  const cvRaised = (rows) => {
    const maxRef = (rows || []).reduce((m, r) => { const n = parseInt((String(r.ref).match(/\d+/) || [0])[0], 10) || 0; return n > m ? n : m; }, 0);
    return Math.max(maxRef, (rows || []).length);
  };
  const cvKindChip = (kind) => { const v = kind === 'pvariation' || kind === 'variation'; return `<span class="cv-chip" style="background:${v ? '#e0a52e22' : '#2f6fd022'};color:${v ? '#b9772a' : '#2f6fd0'}">${v ? 'Variation' : 'Claim'}</span>`; };

  const CV = {
    claims: { title: 'Claims', dataKey: 'claims', label: (r) => 'SoC-' + r.ref,
      cols: [['Ref', (r) => 'SoC-' + r.ref], ['Title', (r) => r.title], ['Contractual Basis', (r) => cvChip(r.basisCat)],
        ['Value', (r) => cvUsd(r.value)], ['Prob', (r) => (r.prob == null ? '–' : r.prob + '%')],
        ['Status', (r) => (r.status ? cvBadge(r.status, cvStatusClass(r.status)) : '<span class="muted">—</span>')],
        ['Letters', (r) => r.letters.length + (r.folder ? ` <a class="cv-flink" href="${r.folder}" target="_blank" rel="noopener noreferrer" title="Open letters folder">${cvSecIcon('folder')}</a>` : '')]] },
    variations: { title: 'Variations', dataKey: 'variations', label: (r) => 'VAR-' + r.ref,
      cols: [['Ref', (r) => 'VAR-' + r.ref], ['Title', (r) => r.title], ['Contractual Basis', (r) => cvChip(r.basisCat)],
        ['Value', (r) => cvUsd(r.value)], ['Prob', (r) => (r.prob == null ? '–' : r.prob + '%')],
        ['Status', (r) => (r.status ? cvBadge(r.status, cvStatusClass(r.status)) : '<span class="muted">—</span>')],
        ['Letters', (r) => r.letters.length + (r.folder ? ` <a class="cv-flink" href="${r.folder}" target="_blank" rel="noopener noreferrer" title="Open letters folder">${cvSecIcon('folder')}</a>` : '')]] },
    potential: { title: 'Potential Claims & Variations', merge: true, label: (r) => cvItemLabel(r),
      cols: [['Ref', (r) => cvItemLabel(r)], ['Type', (r) => cvKindChip(r.kind)], ['Title', (r) => r.title],
        ['Contractual Basis', (r) => cvChip(r.basisCat)], ['Value', (r) => cvUsd(r.value)],
        ['Letters', (r) => r.letters.length]] },
  };

  const CV_ICON = {
    doc: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
    scales: '<path d="M12 3v18"/><path d="M4 21h16"/><path d="M6.5 7 3 14h7z"/><path d="M17.5 7 14 14h7z"/><path d="M8 5h8"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.4"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
    check: '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.3 2.3 2.3 4.7-5.2"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5V12l3 2"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  };
  const cvSecIcon = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${CV_ICON[name] || ''}</svg>`;
  // Colour correspondence by sender: Contractor (TKV/Dolsar) vs Employer/Engineer.
  const cvSender = (ref) => (/^\s*(tkv|dolsar|contractor)/i.test(ref || '') ? 'c' : /^\s*(lot|sinohydro|ksns|employer|engineer|er)/i.test(ref || '') ? 'e' : 'o');
  const CV_APPROVED = /approv|grant|settl|determin/i, CV_REJECTED = /reject|disput|not\s*approv/i;
  function cvValueSplit(rows) {
    const total = rows.reduce((s, r) => s + (r.value || 0), 0);
    const approved = rows.filter((r) => CV_APPROVED.test(r.status || '')).reduce((s, r) => s + (r.value || 0), 0);
    const pending = rows.filter((r) => { const s = r.status || ''; return !CV_APPROVED.test(s) && !CV_REJECTED.test(s); }).reduce((s, r) => s + (r.value || 0), 0);
    return { total, approved, pending };
  }
  function cvKpiCard(lab, val, sub, icon, color) {
    color = color || '#2f6fd0';
    const ic = icon ? `<div class="ic" style="background:${color}18;color:${color}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${CV_ICON[icon] || ''}</svg></div>` : '';
    return `<div class="cv-kpi">${ic}<div class="txt"><div class="lab">${lab}</div><div class="val">${val}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div></div>`;
  }

  function renderClaimsModule() {
    const cv = data && data.claimsRegister;
    const ov = document.getElementById('cvtab-overview'); if (!ov) return;
    if (!cv || cv.missing) {
      ov.innerHTML = '<div class="card"><div class="muted" style="font-size:12px">No Claims &amp; Variations data available yet.</div></div>';
      ['claims', 'variations', 'potential'].forEach((k) => { const el = document.getElementById('cvtab-' + k); if (el) el.innerHTML = ''; });
    } else {
      renderClaimsOverview(); renderRegisterTab('claims'); renderRegisterTab('variations');
      if (cv.pclaims || cv.pvariations) renderRegisterTab('potential');
    }
    if (!cvWired) {
      cvWired = true;
      document.querySelectorAll('#claims .sched-tab[data-cvtab]').forEach((btn) => btn.addEventListener('click', () => {
        const which = btn.dataset.cvtab;
        document.querySelectorAll('#claims .sched-tab[data-cvtab]').forEach((b) => b.classList.toggle('on', b === btn));
        ['overview', 'claims', 'variations', 'potential'].forEach((k) => { const el = document.getElementById('cvtab-' + k); if (el) el.hidden = k !== which; });
        setTimeout(() => Object.values(charts).forEach((c) => c.resize()), 80);
      }));
    }
  }

  function renderRegisterTab(kind) {
    const cfg = CV[kind], cv = data.claimsRegister, el = document.getElementById('cvtab-' + kind); if (!el) return;
    const rows = cfg.merge ? [...(cv.pclaims || []), ...(cv.pvariations || [])] : (cv[cfg.dataKey] || []);
    const keyOf = (r) => cvItemLabel(r);
    const bases = [...new Set(rows.map((r) => r.basisCat))].sort();
    const v = cvValueSplit(rows);
    const totalLetters = rows.reduce((s, r) => s + r.letters.length, 0);
    const kpiCards = cfg.merge
      ? `${cvKpiCard('Potential Claims', cvRaised(cv.pclaims || []), 'no value yet', 'target', '#c2557a')}
         ${cvKpiCard('Potential Variations', (cv.pvariations || []).length, cvUsd(v.total), 'edit', '#7a6ad0')}
         ${cvKpiCard('Correspondence', totalLetters, 'letters logged', 'clock', '#2f6fd0')}`
      : `${cvKpiCard(cfg.title + ' Raised', kind === 'variations' ? rows.length : cvRaised(rows), cvUsd(v.total), 'scales', '#6b46c9')}
         ${cvKpiCard('Submitted Value', cvUsdShort(v.total), '', 'doc', '#1d8a63')}
         ${cvKpiCard('Approved Value', cvUsdShort(v.approved), '', 'check', '#2f6fd0')}
         ${cvKpiCard('Pending Value', cvUsdShort(v.pending), '', 'clock', '#e0952e')}`;
    el.innerHTML =
      `<div class="cv-kpis">${kpiCards}</div>
       <div class="cv-controls">
         <input class="fe-input" id="cv-${kind}-q" placeholder="Search ${cfg.title.toLowerCase()}…">
         <select class="fe-input" id="cv-${kind}-basis"><option value="">All bases</option>${bases.map((b) => `<option>${b}</option>`).join('')}</select>
       </div>
       <div class="cv-split">
         <div class="cv-tbl-wrap"><table class="cv-tbl"><thead><tr>${cfg.cols.map((c) => `<th>${c[0]}</th>`).join('')}</tr></thead><tbody id="cv-${kind}-body"></tbody></table></div>
         <div class="cv-detail" id="cv-${kind}-detail"><div class="hint">Select a row to see its details &amp; correspondence.</div></div>
       </div>`;
    const body = document.getElementById('cv-' + kind + '-body');
    const draw = () => {
      const q = (document.getElementById('cv-' + kind + '-q').value || '').toLowerCase();
      const bs = document.getElementById('cv-' + kind + '-basis').value;
      const shown = rows.filter((r) => (!bs || r.basisCat === bs) && (!q || (r.title + ' ' + r.description + ' ' + r.basis + ' ' + (r.location || '')).toLowerCase().includes(q)));
      body.innerHTML = shown.map((r) => `<tr data-ref="${keyOf(r).replace(/"/g, '&quot;')}" class="${cvSel[kind] === keyOf(r) ? 'on' : ''}">${cfg.cols.map((c) => `<td>${c[1](r)}</td>`).join('')}</tr>`).join('')
        || `<tr><td colspan="${cfg.cols.length}" class="muted" style="text-align:center;padding:16px">No matching ${cfg.title.toLowerCase()}.</td></tr>`;
      if (cvSel[kind]) { const it = rows.find((r) => keyOf(r) === cvSel[kind]); if (it) cvRenderDetail(kind, it); }
    };
    draw();
    document.getElementById('cv-' + kind + '-q').oninput = draw;
    document.getElementById('cv-' + kind + '-basis').onchange = draw;
    body.onclick = (e) => { const tr = e.target.closest('tr[data-ref]'); if (!tr) return; if (e.target.closest('a')) return; cvSel[kind] = tr.dataset.ref;
      body.querySelectorAll('tr').forEach((x) => x.classList.toggle('on', x === tr));
      const it = rows.find((r) => keyOf(r) === tr.dataset.ref); if (it) cvRenderDetail(kind, it); };
  }

  const CV_ASSESS = { High: ['#fde8e8', '#b3261e'], Medium: ['#fdf0d8', '#9a6a12'], Low: ['#e7f0fb', '#2f6fd0'] };
  function cvRenderDetail(kind, x) {
    const host = document.getElementById('cv-' + kind + '-detail'); if (!host) return;
    // Branch on the ITEM's kind so the merged Potential tab renders each row
    // correctly: Potential Claims (pclaim) have no value; the rest do.
    const noValue = x.kind === 'pclaim', isVar = x.kind === 'variation' || x.kind === 'pvariation';
    const at = x.prob == null ? null : (x.prob >= 70 ? 'High' : x.prob >= 40 ? 'Medium' : 'Low');
    const assess = at ? `<span class="cv-chip" style="background:${CV_ASSESS[at][0]};color:${CV_ASSESS[at][1]}">${at}</span>` : '–';
    // Chronology, newest-first (reverse chronological). Collapsed to the first
    // few entries with a "View all" toggle so the panel needs no inner scroll.
    const CV_CHRONO_N = 4;
    const letters = (x.letters || []).filter((l) => l.date || l.title || l.ref).slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    const time = letters.length
      ? `<div class="cv-sec">${cvSecIcon('clock')}Chronology (${letters.length})<span class="cv-legend"><i class="c"></i>Contractor<i class="e"></i>Employer</span></div>
         <ul class="cv-time${letters.length > CV_CHRONO_N ? ' collapsed' : ''}">${letters.map((l) => `<li class="s-${cvSender(l.ref)}"><span class="dt">${cvDate(l.date)}</span><span class="rail"></span><span class="txt">${l.title}${l.ref ? `<div class="lr">${l.ref}</div>` : ''}</span></li>`).join('')}</ul>` +
        (letters.length > CV_CHRONO_N ? `<button type="button" class="cv-viewall" data-cvmore>View all ${letters.length} →</button>` : '') : '';
    // Value-less items (Potential Claims) show Location + Clause instead of a
    // commercial-impact block and drop the header value chip.
    const body = noValue
      ? `<div class="cv-sec">${cvSecIcon('target')}Details</div>
         <div class="cv-impact">
           <div class="cv-imp"><div class="lab">Location</div><div class="v" style="font-size:14px">${x.location || '–'}</div></div>
           <div class="cv-imp"><div class="lab">Contractual Clause</div><div class="v" style="font-size:14px">${x.basis || '–'}</div></div>
         </div>`
      : `<div class="cv-sec">${cvSecIcon('scales')}Commercial Impact</div>
         <div class="cv-impact">
           <div class="cv-imp"><div class="lab">${isVar ? 'Expected Value' : 'Claimed Value'}</div><div class="v">${cvUsd(x.value)}</div></div>
           <div class="cv-imp"><div class="lab">Probability</div><div class="v">${x.prob == null ? '–' : x.prob + '%'}</div></div>
           <div class="cv-imp"><div class="lab">Assessment</div><div class="v">${assess}</div></div>
         </div>`;
    host.innerHTML =
      `<div class="cv-dhead">
         <div style="min-width:0">
           <div class="dref">${cvItemLabel(x)}</div>
           <h4>${x.title}</h4>
           <div class="cv-badges">${cvChip(x.basisCat)}${x.status ? cvBadge(x.status, cvStatusClass(x.status)) : ''}</div>
         </div>
         ${noValue ? '' : `<div class="cv-dval"><div class="lab">${isVar ? 'Value' : 'Claimed Value'}</div><div class="v">${cvUsd(x.value)}</div></div>`}
       </div>
       <div class="cv-accent"></div>
       ${x.folder ? `<a class="cv-folder" href="${x.folder}" target="_blank" rel="noopener noreferrer">${cvSecIcon('folder')}Open letters folder</a>` : ''}
       ${x.description ? `<div class="cv-sec">${cvSecIcon('doc')}Summary</div><div class="cv-desc">${x.description}</div>` : ''}
       ${body}
       ${time}`;
  }

  function renderClaimsOverview() {
    const cv = data.claimsRegister, k = cv.kpis, el = document.getElementById('cvtab-overview'); if (!el) return;
    const av = cvValueSplit([...cv.claims, ...cv.variations]);
    el.innerHTML =
      `<div class="cv-kpis">
        ${cvKpiCard('Total Claims', cvRaised(cv.claims), cvUsd(k.claimsValue), 'doc', '#2f6fd0')}
        ${cvKpiCard('Variations', cv.variations.length, cvUsd(k.variationsValue), 'edit', '#6b46c9')}
        ${cvKpiCard('Total Exposure', cvUsdShort(k.totalValue), cvUsd(k.totalValue), 'scales', '#1d8a63')}
        ${cvKpiCard('Approved Value', cvUsdShort(av.approved), 'determined / approved', 'check', '#1a9aa8')}
        ${cvKpiCard('Pending Value', cvUsdShort(av.pending), 'awaiting outcome', 'clock', '#e0952e')}
        ${cvKpiCard('Potential Claims', cv.pclaims ? cvRaised(cv.pclaims) : '–', 'in pipeline', 'target', '#c2557a')}
        ${cvKpiCard('Potential Variations', cv.pvariations ? cv.pvariations.length : '–', cvUsd(k.pVariationsValue), 'edit', '#7a6ad0')}
       </div>
       <div class="grid" style="grid-template-columns:1fr 1fr;gap:16px;margin-bottom:16px">
         <div class="card"><h3>Value by Contractual Basis <span class="muted" style="font-weight:600">· click a slice</span></h3><div id="cv-donut" class="chart" style="height:260px"></div>
           <div id="cv-donut-detail" class="muted" style="text-align:center;margin-top:4px;font-size:11px">Click a slice to see its matters.</div></div>
         <div class="card"><h3>Probability vs Value Matrix <span class="muted" style="font-weight:600">· click a dot</span></h3><div id="cv-scatter" class="chart" style="height:340px"></div>
           <div class="cv-scatter-leg"><span><i style="background:#2f6fd0"></i>Claim</span><span><i style="background:#e0a52e"></i>Variation</span></div>
           <div id="cv-scatter-detail" class="muted" style="text-align:center;margin-top:4px;font-size:11px">Click a dot to see the matter’s details.</div></div>
       </div>
       <div class="card"><h3>Commercial Exposure by Matter <span class="muted" style="font-weight:600">· USD · click a bar</span></h3><div id="cv-expo" class="chart" style="height:${Math.max(180, (cv.claims.length + cv.variations.length) * 26 + 40)}px"></div>
         <div id="cv-expo-detail" class="muted" style="text-align:center;margin-top:4px;font-size:11px">Click a bar to see the claim summary.</div></div>`;

    const be = Object.entries(k.byBasisValue).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    const donut = makeChart('cv-donut');
    donut.setOption({
      tooltip: { trigger: 'item', formatter: (p) => `${p.name}<br/><b>${cvUsd(p.value)}</b> (${p.percent}%)` },
      legend: { type: 'scroll', bottom: 0, textStyle: { fontSize: 10, color: COL.muted } },
      series: [{ type: 'pie', radius: ['46%', '70%'], center: ['50%', '44%'], label: { show: false },
        data: be.map(([n, v]) => ({ name: n, value: Math.round(v), itemStyle: { color: CV_BASISCOL[n] || '#8a8f98' } })) }],
    }, true);
    // Click a basis slice -> break it open into the individual matters it holds.
    donut.off('click');
    donut.on('click', (p) => {
      const items = [...cv.claims, ...cv.variations].filter((x) => x.basisCat === p.name && x.value != null).sort((a, b) => b.value - a.value);
      const total = k.byBasisValue[p.name] || 0;
      const rows = items.map((x) => `<tr><td>${cvItemLabel(x)}</td><td>${x.title}</td><td>${cvUsd(x.value)}</td>` +
        `<td>${total ? Math.round((x.value / total) * 1000) / 10 : 0}%</td></tr>`).join('');
      expandDetail('cv-donut-detail', `<div class="ipc-sub" style="text-align:left">${p.name} — <b>${cvUsd(total)}</b> · ${items.length} matter${items.length !== 1 ? 's' : ''}</div>` +
        (items.length ? `<table class="tbl"><thead><tr><th>Ref</th><th>Matter</th><th>Value</th><th>Share</th></tr></thead><tbody>${rows}</tbody></table>`
          : `<div class="muted" style="font-size:11px;margin-top:6px">No itemised matters for this basis.</div>`));
    });

    // ---- Probability vs Value risk matrix: 4 quadrants + collision-free labels ----
    const pts = (k.scatter || []).map((s) => ({ v: s.value, p: s.prob, name: (s.kind === 'variation' ? 'VAR-' : 'SoC-') + s.ref, kind: s.kind }));
    const maxV = Math.max(1, ...pts.map((s) => s.v));
    const xMax = Math.max(250000, Math.ceil((maxV * 1.08) / 250000) * 250000);
    const vThresh = xMax / 2;
    const KIND_COL = { claim: '#2f6fd0', variation: '#e0a52e' };
    const quad = (x0, y0, x1, y1, fill, txt, tcol, pos) => ([
      { coord: [x0, y0], itemStyle: { color: fill }, label: { show: true, position: pos, distance: 10, color: tcol, fontSize: 10.5, fontWeight: 700, lineHeight: 14, formatter: txt } },
      { coord: [x1, y1] },
    ]);
    // Deterministic label layout: stack colliding labels vertically with leader
    // lines so co-located points (e.g. the ~$20-30K / 30% cluster) stay legible.
    const placed = [];
    const scatter = makeChart('cv-scatter');
    scatter.setOption({
      tooltip: { trigger: 'item', formatter: (pm) => `<b>${pm.data.name}</b><br/>${cvUsd(pm.data.value[0])} · ${pm.data.value[1]}%` },
      grid: { left: 64, right: 132, top: 20, bottom: 44 },
      xAxis: { type: 'value', min: 0, max: xMax, name: 'Value (USD)', nameLocation: 'middle', nameGap: 26, nameTextStyle: { fontSize: 11, color: COL.muted }, axisLabel: { fontSize: 9, color: COL.muted, formatter: (v) => (v >= 1e6 ? (v / 1e6) + 'M' : (v / 1e3) + 'K') }, splitLine: { show: false } },
      yAxis: { type: 'value', min: 0, max: 100, name: 'Probability %', nameLocation: 'middle', nameGap: 40, nameTextStyle: { fontSize: 11, color: COL.muted }, axisLabel: { fontSize: 10, color: COL.muted, formatter: '{value}%' }, splitLine: { show: false } },
      series: [{
        type: 'scatter', symbolSize: 16, z: 5,
        data: pts.map((s) => ({ value: [s.v, s.p], name: s.name, itemStyle: { color: KIND_COL[s.kind] || '#8a8f98' } })),
        label: { show: true, formatter: (pm) => pm.data.name, fontSize: 10, fontWeight: 700, color: '#2a3550' },
        labelLine: { show: true, lineStyle: { color: '#aab2bf', width: 1 } },
        labelLayout: (params) => {
          if (params.dataIndex === 0) placed.length = 0;
          const r = params.rect, lw = params.labelRect.width, lh = params.labelRect.height;
          const cx = r.x + r.width / 2, cy = r.y + r.height / 2, lx = r.x + r.width + 10;
          let ly = cy, guard = 0;
          const hit = (y) => placed.some((q) => Math.abs(q.y - y) < (lh + 4) && lx < q.x + q.w + 8 && q.x < lx + lw + 8);
          while (hit(ly) && guard < 80) { const step = Math.ceil((guard + 1) / 2) * (lh + 4); ly = cy + (guard % 2 ? -step : step); guard++; }
          placed.push({ x: lx, y: ly, w: lw, h: lh });
          return { x: lx, y: ly, align: 'left', verticalAlign: 'middle', labelLinePoints: [[cx, cy], [(cx + lx) / 2, ly], [lx - 5, ly]] };
        },
        markLine: { silent: true, symbol: 'none', label: { show: false }, lineStyle: { color: '#e2554e', width: 1.3 }, data: [{ yAxis: 50 }, { xAxis: vThresh }] },
        markArea: { silent: true, z: 0, data: [
          quad(0, 50, vThresh, 100, 'rgba(120,190,120,0.12)', 'High Probability\nLow Value', '#3a9d4e', 'insideTopLeft'),
          quad(vThresh, 50, xMax, 100, 'rgba(224,90,80,0.12)', 'High Probability\nHigh Value', '#d0433f', 'insideTopRight'),
          quad(0, 0, vThresh, 50, 'rgba(90,140,215,0.10)', 'Low Probability\nLow Value', '#2f6fd0', 'insideBottomLeft'),
          quad(vThresh, 0, xMax, 50, 'rgba(120,110,160,0.12)', 'Low Probability\nHigh Value', '#6a5f8a', 'insideBottomRight'),
        ] },
      }],
    }, true);
    // Click a dot -> show that matter's details below the chart.
    scatter.off('click');
    scatter.on('click', (pm) => {
      if (!pm.data || !pm.data.name) return;
      const x = [...cv.claims, ...cv.variations].find((it) => cvItemLabel(it) === pm.data.name);
      if (!x) return;
      const isVar = x.kind === 'variation';
      const at = x.prob == null ? null : (x.prob >= 70 ? 'High' : x.prob >= 40 ? 'Medium' : 'Low');
      const assess = at ? `<span class="cv-chip" style="background:${CV_ASSESS[at][0]};color:${CV_ASSESS[at][1]}">${at}</span>` : '–';
      expandDetail('cv-scatter-detail',
        `<div class="ipc-sub" style="text-align:left">${cvItemLabel(x)} — ${x.title}</div>
         <table class="tbl"><tbody>
           <tr><td>Contractual Basis</td><td style="text-align:right">${cvChip(x.basisCat)}</td></tr>
           <tr><td>${isVar ? 'Expected Value' : 'Claimed Value'}</td><td style="text-align:right"><b>${cvUsd(x.value)}</b></td></tr>
           <tr><td>Probability</td><td style="text-align:right">${x.prob == null ? '–' : x.prob + '%'}</td></tr>
           <tr><td>Risk assessment</td><td style="text-align:right">${assess}</td></tr>
           <tr><td>Correspondence</td><td style="text-align:right">${x.letters.length} letter${x.letters.length !== 1 ? 's' : ''}</td></tr>
         </tbody></table>
         ${x.description ? `<div class="muted" style="font-size:11px;text-align:left;margin-top:6px">${x.description}</div>` : ''}
         ${x.folder ? `<a class="cv-folder" href="${x.folder}" target="_blank" rel="noopener noreferrer" style="margin-top:8px">${cvSecIcon('folder')}Open letters folder</a>` : ''}`);
    });

    const items = [...cv.claims, ...cv.variations].filter((x) => x.value != null).sort((a, b) => a.value - b.value);
    const expo = makeChart('cv-expo');
    expo.setOption({
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: (ps) => `${ps[0].name}<br/><b>${cvUsd(ps[0].value)}</b>` },
      grid: { left: 210, right: 64, top: 8, bottom: 24 },
      xAxis: { type: 'value', axisLabel: { fontSize: 9, color: COL.muted, formatter: (v) => (v >= 1e6 ? (v / 1e6) + 'M' : v / 1e3 + 'K') }, splitLine: { lineStyle: { color: COL.grid } } },
      yAxis: { type: 'category', data: items.map((x) => ((x.kind === 'variation' ? 'VAR-' : 'SoC-') + x.ref + '  ' + x.title.slice(0, 20))), axisLabel: { fontSize: 10, color: COL.muted } },
      series: [{ type: 'bar', barMaxWidth: 15, data: items.map((x) => ({ value: Math.round(x.value), itemStyle: { color: CV_BASISCOL[x.basisCat] || '#2f6fd0', borderRadius: [0, 3, 3, 0] } })),
        label: { show: true, position: 'right', fontSize: 9, color: COL.muted, formatter: (p) => cvUsd(p.value) } }],
    }, true);
    // Click a bar -> show that claim/variation's summary below the chart.
    expo.off('click');
    expo.on('click', (pm) => {
      const x = items[pm.dataIndex]; if (!x) return;
      const isVar = x.kind === 'variation';
      expandDetail('cv-expo-detail',
        `<div class="ipc-sub" style="text-align:left">${cvItemLabel(x)} — ${x.title}</div>
         <div style="display:flex;gap:14px;flex-wrap:wrap;align-items:center;margin:6px 0 2px">
           ${cvChip(x.basisCat)}
           <span class="muted" style="font-size:11px">${isVar ? 'Expected' : 'Claimed'} value <b style="color:var(--navy)">${cvUsd(x.value)}</b></span>
           <span class="muted" style="font-size:11px">Probability <b style="color:var(--navy)">${x.prob == null ? '–' : x.prob + '%'}</b></span>
         </div>
         ${x.description ? `<div style="text-align:left;font-size:12px;line-height:1.55;margin-top:6px">${x.description}</div>`
          : `<div class="muted" style="font-size:11px;margin-top:6px">No summary recorded for this matter.</div>`}
         ${x.folder ? `<a class="cv-folder" href="${x.folder}" target="_blank" rel="noopener noreferrer" style="margin-top:8px">${cvSecIcon('folder')}Open letters folder</a>` : ''}`);
    });
  }

  // ================= Organogram (Manpower → Organogram) =================
  // Staff organisation chart. Its data — roles, names, mobile numbers — is PERSONAL, so
  // it arrives only through the authenticated /api/data payload (from Nutstore). It is
  // never written into this file, which anyone can download without logging in.
  let orgSig = '', manTabsWired = false;
  const orgEsc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const orgTel = (p) => (p ? `<a class="org-t" href="tel:+977${orgEsc(p)}">${orgEsc(p)}</a>` : '');
  const orgPerson = (p, cls) => (p ? `<div class="org-p${cls ? ' ' + cls : ''}" data-q="${orgEsc((p.role + ' ' + p.name + ' ' + (p.phone || '')).toLowerCase())}">
      <div class="org-r">${orgEsc(p.role)}</div><div class="org-n">${orgEsc(p.name)}</div>${orgTel(p.phone)}</div>` : '');

  // The department row scrolls sideways; its slider mirrors the row's scroll width.
  function orgSlider() {
    const g = document.querySelector('#org-panel .org-grid'), sl = document.querySelector('#org-panel .org-slider');
    if (!g || !sl) return;
    sl.firstElementChild.style.width = g.scrollWidth + 'px';
    sl.hidden = g.scrollWidth <= g.clientWidth + 1;
    sl.scrollLeft = g.scrollLeft;
  }

  function wireManTabs() {
    if (manTabsWired) return; manTabsWired = true;
    window.addEventListener('resize', orgSlider);
    document.querySelectorAll('#man .sched-tab[data-mantab]').forEach((btn) => btn.addEventListener('click', () => {
      const which = btn.dataset.mantab;
      document.querySelectorAll('#man .sched-tab[data-mantab]').forEach((b) => b.classList.toggle('on', b === btn));
      ['deploy', 'org'].forEach((k) => { const p = document.getElementById('mantab-' + k); if (p) p.hidden = k !== which; });
      orgSlider();
    }));
    // Search filters the rendered chart in place (no re-render, so typing keeps focus).
    const pane = document.getElementById('mantab-org');
    if (pane) pane.addEventListener('input', (e) => {
      if (e.target.id !== 'org-q') return;
      const q = e.target.value.trim().toLowerCase();
      let shown = 0;
      pane.querySelectorAll('.org-p').forEach((p) => {
        const hit = !q || p.dataset.q.includes(q);
        p.classList.toggle('org-hide', !hit); if (hit) shown++;
      });
      pane.querySelectorAll('.org-unit, .org-dept').forEach((b) => {
        b.classList.toggle('org-hide', !!q && !b.querySelector('.org-p:not(.org-hide)'));
      });
      pane.querySelectorAll('.org-note, .org-empty').forEach((n) => n.classList.toggle('org-hide', !!q));
      const none = pane.querySelector('.org-none'); if (none) none.hidden = shown > 0;
      orgSlider();
    });
  }

  function renderOrganogram() {
    wireManTabs();
    const el = document.getElementById('org-panel'); if (!el) return;
    const o = data && data.organogram;
    if (!o || o.missing || !(o.departments || []).length) {
      orgSig = '';
      el.innerHTML = '<h3>Organization &amp; Personnel Chart</h3><p class="muted" style="font-size:12px">The organogram is not available yet.</p>';
      return;
    }
    const sig = JSON.stringify(o); if (sig === orgSig) return;   // unchanged: keep any search in place
    orgSig = sig;
    const count = (o.top || []).length + o.departments.reduce((s, d) => s + (d.head ? 1 : 0)
      + (d.units || []).reduce((u, x) => u + (x.lead ? 1 : 0) + (x.members || []).length, 0), 0);
    const dept = (d) => `<div class="org-dept">
        <div class="org-dname">${orgEsc(d.name)}</div>
        ${orgPerson(d.head, 'head')}
        ${d.note ? `<div class="org-note">${orgEsc(d.note)}</div>` : ''}
        ${(d.units || []).map((u) => `<div class="org-unit">
            ${u.title ? `<div class="org-utitle">${orgEsc(u.title)}</div>` : ''}
            ${orgPerson(u.lead, 'lead')}${(u.members || []).map((m) => orgPerson(m)).join('')}
            ${!u.lead && !(u.members || []).length ? '<div class="org-empty">No staff listed</div>' : ''}
          </div>`).join('')}
      </div>`;
    el.innerHTML = `<div class="org-head">
        <h3>Organization &amp; Personnel Chart <span class="muted" style="font-weight:600;text-transform:none;letter-spacing:0">· ${count} staff · ${o.departments.length} departments</span></h3>
        <input class="mat-search" id="org-q" type="search" placeholder="Search name, role or phone…">
      </div>
      <div class="org-top">${(o.top || []).map((p) => orgPerson(p, 'top')).join('<div class="org-link"></div>')}</div>
      <div class="org-link org-trunk"></div>
      <div class="org-slider" hidden><div></div></div>
      <div class="org-grid">${o.departments.map(dept).join('')}</div>
      <p class="muted org-none" hidden style="font-size:12px;padding:10px 2px">No one matches that search.</p>`;
    const g = el.querySelector('.org-grid'), sl = el.querySelector('.org-slider');
    sl.addEventListener('scroll', () => { if (g.scrollLeft !== sl.scrollLeft) g.scrollLeft = sl.scrollLeft; });
    g.addEventListener('scroll', () => { if (sl.scrollLeft !== g.scrollLeft) sl.scrollLeft = g.scrollLeft; });
    orgSlider();
  }

  // ================= Contract Milestones (SCC 2.2 / SCC 41.2) =================
  // Transcribed from the contract milestone tables. Every date there equals the
  // Commencement Date (9 Jun 2024) + "completion in days after commencement", so only
  // the day counts are stored and the dates are derived — they cannot drift apart.
  // "No of Days Remaining" is counted from today, exactly as the source sheet's
  // formula does (measured against the original milestone date).
  const MS_COMMENCE = Date.UTC(2024, 5, 9);
  // [no, activity, description, days, revised days]
  const MS_SECTIONAL = [
    [1, 'Activity No. B.', 'Mobilisation, Insurance, Site Installation and Facilities, Site Facilities and Services for the Employer and Contractor\'s use, Construction equipment, Material Testing Laboratories & Construction of Access Roads, Excavation of Access Tunnels and Adits, including Portals.', 409, 397],
    [2, 'Activity No. D.', 'Completion of Headrace Tunnel (HRT)', 1119, 1382],
    [3, 'Activity No. E.', 'Completion of Surge Tank, Valve Chamber, Pressure Shaft, High Pressure Shaft & Upstream Manifold including all equipment', 795, 1120],
    [4, 'Activity No. F.', 'Construction of Powerhouse, Transformer Cavern including Galleries & Erection Service Bay & the Cable and Ventilation Tunnel (CVT), and Permanent Service Tunnels.', 1089, 1331],
    [5, 'Activity No. G.', 'Construction of Outlet Structures and Downstream Power Waterways consisting of Manifolds and Tailrace Tunnel', 1078, 1231],
    [6, 'Activity No. A.3', 'Commissioning of all Hydromechanical equipment & Power Waterways filled & tested, ready for Wet Testing of Turbines', 1242, 1382],
    [7, '', 'Completion of all Works specified under this Contract, incl. testing & commissioning as specified, ready for handing over to Employer', 1403, 1403],
  ];
  // Section headings as strings; milestones as [no, description, days, revised days].
  const MS_TABLE = [
    'Site Mobilisation and Structures',
    [1, 'Mobilisation of key personnel and main construction equipment. Construction of site installations, buildings, temporary access roads and site installation services.', 153, 179],
    [2, 'Excavation of Adit I, Adit 2, Adit 3 and Adit 4 complete, including access roads and portals', 409, 397],
    [3, 'Completion of structures at the Headworks, incl. excavation & support, and Phase 2-TS complete.', 328, 1069],
    [4, 'Completion of Headrace Tunnel (HRT)', 1119, 1382],
    [5, 'Completion of Surge Tank, including all equipment', 756, 564],
    [6, 'Completion of Valve Chamber, including all equipment', 795, 860],
    [7, 'Completion of Pressure Shaft, including steel lining', 739, 917],
    [8, 'Completion of High- Pressure Tunnel, including steel', 635, 950],
    [9, 'Completion of Upstream Manifolds', 308, 1120],
    'Power Station',
    [10, 'Completion of MAT (all branches)', 238, 768],
    [11, 'Excavation to Machine Hall Floor', 228, 468],
    [12, 'Excavation to final Elevation', 416, 633],
    [13, 'Construction Crane operational', 243, 938],
    [14, 'Stage I concrete complete for installation of draft tubes', 476, 723],
    [15, 'Stage I concrete complete for installation of main crane', 671, 938],
    'Power Station Unit 1 Block',
    [16, 'Unit I Block Concrete up to Spiral Case', 537, 938],
    [17, 'Stage 2 Concrete around Stay Ring Anchors', 569, 904],
    [18, 'Unit I Block Concrete up to Machine Hall Floor', 868, 1218],
    [19, 'Stage 3 Concrete complete', 965, 1331],
    'Power Station Unit 2 Block',
    [20, 'Unit 2 Block Concrete up to Spiral Case', 568, 1218],
    [21, 'Stage 2 Concrete around Stay Ring Anchors', 600, 893],
    [22, 'Unit 2 Block Concrete up to Machine Hall floor', 897, 1043],
    [23, 'Stage 3 Concrete complete', 994, 1073],
    'Power Station Unit 3 Block',
    [24, 'Unit 3 Block Concrete up to Spiral Case', 600, 1218],
    [25, 'Stage 3 Concrete around Stay Ring Anchors', 630, 913],
    [26, 'Unit 3 Block Concrete up to Machine Hall Floor', 926, 1063],
    [27, 'Stage 3 Concrete complete', 1023, 1093],
    'Power Station Unit 4 Block',
    [28, 'Stage 2 Concrete for Draft Tube up to Valve Floor', 583, 1218],
    [29, 'Stage 2 Concrete around Draft Tube at Valve Floor', 1089, 1331],
    'Transformer Cavern & Busducts',
    [30, 'Excavation & Support Complete', 328, 382],
    [31, 'Concrete Works Complete', 418, 1331],
    'TVB',
    [32, 'Concrete Works Complete', 245, 320],
    [33, 'TOY 2 Complete', 395, 848],
    [34, 'TOY 1 Complete', 485, 843],
    'Outdoor Buildings',
    // No contractual completion day in the table (the sheet shows the commencement
    // date as a placeholder), so these carry revised dates only.
    [35, 'Bypass Switching Station Complete', null, 561],
    [36, 'Operation Building Complete', null, 1338],
    'Downstream Structures',
    [37, 'Completion of Downstream Manifolds', 690, 722],
    [38, 'Completion of Tailrace Tunnel', 810, 972],
    [39, 'Completion of Outlet Structure', 1078, 1231],
    [40, 'Power Waterways filled & tested, ready for Wet Testing of Turbine', 1242, 1382],
    [41, 'Completion of all Works specified under this Contract, incl. testing & commissioning as specified, ready for handing over to Employer', 1403, 1403],
  ];
  const msEsc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const msDash = '<span style="color:#a3b0c2">—</span>';
  const msFmt = (days) => {
    if (days == null) return msDash;
    const d = new Date(MS_COMMENCE + days * 86400000);
    return d.getUTCDate() + '-' + CV_MON[d.getUTCMonth()] + '-' + String(d.getUTCFullYear()).slice(2);
  };
  const msLeft = (days) => {
    if (days == null) return null;
    const n = new Date();
    return Math.round((MS_COMMENCE + days * 86400000 - Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())) / 86400000);
  };
  const msRow = (no, descHtml, days, rev) => {
    const left = msLeft(days);
    return `<tr><td>${no}</td><td style="text-align:left">${descHtml}</td>
      <td>${days == null ? msDash : days}</td><td class="ms-date">${msFmt(days)}</td>
      <td class="ms-left${left != null && left < 0 ? ' neg' : ''}">${left == null ? msDash : left}</td>
      <td>${rev == null ? msDash : rev}</td><td class="ms-date">${msFmt(rev)}</td></tr>`;
  };
  const MS_HEAD = '<thead><tr><th style="width:62px">Milestone No.</th><th style="text-align:left">Description of Milestone</th>'
    + '<th style="width:110px">Completion in days after Commencement</th><th style="width:96px">Milestone Date</th>'
    + '<th style="width:86px">No of Days Remaining</th><th style="width:110px">Revised Completion days after Commencement</th>'
    + '<th style="width:96px">Revised Milestone Date</th></tr></thead>';

  // Re-rendered each time the tab opens, so "days remaining" is always today's.
  let msDay = '';
  function renderMilestones() {
    const el = document.getElementById('stab-ms'); if (!el) return;
    msDay = new Date().toDateString();
    const n = new Date();
    const today = n.getDate() + ' ' + CV_MON[n.getMonth()] + ' ' + n.getFullYear();
    const sect = MS_SECTIONAL.map(([no, act, desc, d, r]) =>
      msRow(no, (act ? `<b>${msEsc(act)}</b><br>` : '') + msEsc(desc), d, r)).join('');
    const count = MS_TABLE.filter((r) => typeof r !== 'string').length;
    const table = MS_TABLE.map((r) => (typeof r === 'string'
      ? `<tr class="tbl-grp"><td colspan="7">${msEsc(r)}</td></tr>`
      : msRow(r[0], msEsc(r[1]), r[2], r[3]))).join('');
    el.innerHTML = `<div class="card">
        <h3>Sectional Completion Milestones <span class="muted" style="font-weight:600">· SCC 2.2</span></h3>
        <p class="muted ms-note">Commencement Date 9 Jun 2024 · days remaining counted to the milestone date from today (${today}); negative = past.</p>
        <div style="overflow-x:auto"><table class="tbl ms-tbl">${MS_HEAD}<tbody>${sect}</tbody></table></div>
      </div>
      <div class="card" style="margin-top:16px">
        <h3>Table of Completion Milestones <span class="muted" style="font-weight:600">· SCC 41.2 · ${count} intermediate milestones</span></h3>
        <div style="overflow-x:auto"><table class="tbl ms-tbl">${MS_HEAD}<tbody>${table}</tbody></table></div>
        <p class="muted ms-note" style="margin:10px 0 0">Milestones 35 and 36 have no contractual completion day in the table, so they carry revised dates only.</p>
      </div>`;
  }

  // Keep "days remaining" current with no click: if the date changes while the
  // tab is showing — past midnight, or the machine waking up the next morning —
  // redraw it. Cheap: a date-string compare once a minute.
  const msRollover = () => {
    const p = document.getElementById('stab-ms');
    if (p && !p.hidden && msDay && msDay !== new Date().toDateString()) renderMilestones();
  };
  setInterval(msRollover, 60000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') msRollover(); });

  // ================= Quality Control =================
  // Two panels behind top-level tabs: Material Approvals (material groups as their
  // own tab row, each listing material / correspondence no. / status) and the NCR
  // register (number / date / description / status).
  const MAT_LABEL = {
    'Approved': ['Approved', 'ok'], 'Approved as noted': ['Approved as noted', 'cond'],
    'With Engineer': ['Submitted for approval', 'warn'], 'RFC': ['RFC', 'act'],
    'Not submitted': ['Not yet submitted', 'neu'], 'Rejected': ['Rejected', 'bad'],
  };
  const NCR_LABEL = {
    'Open': ['Open', 'act'], 'Submitted to close': ['Submitted to close', 'warn'],
    'Closed': ['Closed', 'ok'],
  };
  const matEsc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const matDash = '<span style="color:#a3b0c2">—</span>';
  const matDate = (d) => {
    const t = d ? Date.parse(d + 'T00:00:00Z') : NaN;
    if (isNaN(t)) return '';
    const x = new Date(t); return x.getUTCDate() + ' ' + CV_MON[x.getUTCMonth()] + ' ' + x.getUTCFullYear();
  };
  let matGroup = null;          // selected material group — survives data refreshes
  let qcTab = 'mat';            // selected top-level panel
  let matWired = false;

  function renderMaterials() {
    renderMatList();
    renderNcrList();
    const show = () => {
      document.querySelectorAll('#mat .sched-tab[data-qctab]').forEach((b) => b.classList.toggle('on', b.dataset.qctab === qcTab));
      ['mat', 'ncr'].forEach((k) => { const p = document.getElementById('qc-' + k); if (p) p.hidden = k !== qcTab; });
    };
    show();
    if (!matWired) {
      matWired = true;
      const view = document.getElementById('mat');
      if (view) view.addEventListener('click', (e) => {
        const top = e.target.closest('[data-qctab]');
        if (top) { qcTab = top.dataset.qctab; show(); return; }
        const g = e.target.closest('[data-matg]');
        if (g) { matGroup = g.dataset.matg; renderMatList(); }
      });
    }
  }

  function renderMatList() {
    const el = document.getElementById('mat-list'); if (!el) return;
    const md = data && data.materials;
    const groups = (md && !md.missing && md.groups) || [];
    if (!groups.length) {
      el.innerHTML = '<h3>Material Approvals</h3><p class="muted" style="font-size:12px">Material approval data is not available yet.</p>';
      return;
    }
    if (!groups.some((g) => g.type === matGroup)) matGroup = groups[0].type;
    const tabs = groups.map((g) => `<button class="sched-tab${g.type === matGroup ? ' on' : ''}" type="button" data-matg="${matEsc(g.type)}">${matEsc(g.type)} <span class="mat-n">${g.items.length}</span></button>`).join('');
    const g = groups.find((x) => x.type === matGroup);
    const rows = g.items.map((it) => {
      const [lab, cls] = MAT_LABEL[it.state] || [it.status || '', 'neu'];
      return `<tr><td style="text-align:left">${matEsc(it.name)}</td>
        <td style="text-align:left" class="mat-ref">${it.ref ? matEsc(it.ref) : matDash}</td>
        <td>${lab ? `<span class="badge ${cls}">${matEsc(lab)}</span>` : matDash}</td></tr>`;
    }).join('');
    el.innerHTML = `<h3>Material Approvals <span class="mat-n" style="text-transform:none;letter-spacing:0">${groups.reduce((s, x) => s + x.items.length, 0)} materials in ${groups.length} groups</span></h3>
      <div class="sched-tabs mat-groups">${tabs}</div>
      <div style="overflow-x:auto"><table class="tbl">
      <thead><tr><th style="text-align:left">Material</th><th style="text-align:left">Correspondence No.</th><th>Status</th></tr></thead>
      <tbody>${rows}</tbody></table></div>`;
  }

  function renderNcrList() {
    const el = document.getElementById('ncr-list'); if (!el) return;
    const nd = data && data.ncr;
    const rows = (nd && !nd.missing && nd.rows) || [];
    if (!rows.length) {
      el.innerHTML = '<h3>NCR Status</h3><p class="muted" style="font-size:12px">NCR data is not available yet.</p>';
      return;
    }
    const c = nd.counts || {};
    // The sheet carries a closure-date column that is blank today; show it only
    // once it holds something, so the table gains the column by itself.
    const showClose = !!nd.hasClosure;
    const body = rows.map((r) => {
      const [lab, cls] = NCR_LABEL[r.state] || [r.status || '', 'neu'];
      return `<tr><td>${matEsc(r.no)}</td>
        <td class="mat-date">${r.date ? matDate(r.date) : matDash}</td>
        <td style="text-align:left">${matEsc(r.subject)}</td>
        ${showClose ? `<td class="mat-date">${r.closure ? matDate(r.closure) : matDash}</td>` : ''}
        <td>${lab ? `<span class="badge ${cls}">${matEsc(lab)}</span>` : matDash}</td></tr>`;
    }).join('');
    el.innerHTML = `<h3>NCR Status <span class="mat-n" style="text-transform:none;letter-spacing:0">${c.total} total · ${c.open} open · ${c.submitted} submitted to close · ${c.closed} closed</span></h3>
      <div style="overflow-x:auto"><table class="tbl">
      <thead><tr><th style="width:62px">NCR No.</th><th style="width:100px">Date</th><th style="text-align:left">Description</th>${showClose ? `<th style="width:110px">${matEsc(nd.closureLabel || 'Closure Date')}</th>` : ''}<th style="width:150px">Status</th></tr></thead>
      <tbody>${body}</tbody></table></div>`;
  }

  function renderAll() {
    renderKpis();
    renderFinancial();
    renderInventory();
    renderExplosives();
    renderFuel();
    renderInsurance();
    renderWeekly();
    renderClaimsModule();
    renderMaterials();
    renderOrganogram();
    renderSchedule();
    // Wire the Schedule/Delay sub-tabs once; render the delay view lazily on show.
    if (!schedTabsWired) {
      schedTabsWired = true;
      document.querySelectorAll('#sched .sched-tab').forEach((btn) => btn.addEventListener('click', () => {
        const which = btn.dataset.stab;
        document.querySelectorAll('#sched .sched-tab').forEach((b) => b.classList.toggle('on', b === btn));
        document.getElementById('stab-schedule').hidden = which !== 'schedule';
        document.getElementById('stab-delay').hidden = which !== 'delay';
        if (which === 'delay') renderDelays();
        const msPane = document.getElementById('stab-ms'); if (msPane) msPane.hidden = which !== 'ms';
        if (which === 'ms') renderMilestones();
      }));
    }
    if (!invTabsWired) {
      invTabsWired = true;
      document.querySelectorAll('#inv .sched-tab[data-invtab]').forEach((btn) => btn.addEventListener('click', () => {
        const which = btn.dataset.invtab;
        document.querySelectorAll('#inv .sched-tab[data-invtab]').forEach((b) => b.classList.toggle('on', b === btn));
        const ep = document.getElementById('invtab-expl'), fp = document.getElementById('invtab-fuel'), lp = document.getElementById('invtab-elec');
        if (ep) ep.hidden = which !== 'expl';
        if (fp) fp.hidden = which !== 'fuel';
        if (lp) lp.hidden = which !== 'elec';
        // (Re)draw now that the pane is visible, then resize — the chart was
        // init'd while its pane was hidden (0-width), so it must re-measure the
        // now-visible container or the bars stay crammed into a narrow strip.
        if (which === 'fuel') {
          renderFuel();
          setTimeout(() => { if (charts['fuel-chart']) charts['fuel-chart'].resize(); }, 80);
        }
        if (which === 'elec') {
          renderElec();
          setTimeout(() => { if (charts['elec-chart']) charts['elec-chart'].resize(); }, 80);
        }
      }));
    }
    renderSCurve('ch-scurve');
    renderAdvanceChart('ch-tunnel-advance');
    renderTunnelBars();
    overlayTunnelExc(); renderTunnel3D(); // pull live section % from the file
    renderManpower();
    renderRsm();
    renderElec();
    renderIpc();
    $('#data-source').textContent = data.source === 'nutstore' ? 'Nutstore' : 'Local sample';
    $('#last-refresh').textContent = 'Last refresh: ' + new Date(data.generatedAt).toLocaleTimeString();
    if (data.warnings && data.warnings.length) {
      showBanner('Data warnings: ' + data.warnings.join(' · '), true);
    }
  }

  // ---------- data ----------
  let lastPayloadSig = null;
  async function load(opts) {
    const silent = !!(opts && opts.silent); // auto-refresh: no spinner, re-render only if data changed
    const btn = $('#refresh');
    if (!silent) btn.classList.add('spin');
    try {
      const res = await authFetch('/api/data');
      if (res.status === 401) { if (!silent) showLogin('Your session has expired — please sign in again.'); return; }
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || ('HTTP ' + res.status));
      // generatedAt changes every response; compare everything else so a silent
      // auto-refresh only repaints (and re-animates) when something actually changed.
      const { generatedAt, ...rest } = json;
      const sig = JSON.stringify(rest);
      const changed = sig !== lastPayloadSig; lastPayloadSig = sig;
      data = json;
      hideBanner();
      if (!silent || changed) renderAll();
      else $('#last-refresh').textContent = 'Last refresh: ' + new Date(json.generatedAt).toLocaleTimeString();
    } catch (err) {
      if (!silent) showBanner(
        data
          ? "Couldn't refresh from data source — showing last loaded data. (" + err.message + ')'
          : "Couldn't load data: " + err.message,
        false
      );
    } finally {
      if (!silent) btn.classList.remove('spin');
    }
  }
  // Auto-refresh so newly-added claims/variations/etc. appear without a manual
  // Refresh. Silent, repaints only on change, and pauses while the tab is hidden.
  setInterval(() => { if (me && document.visibilityState === 'visible') load({ silent: true }); }, 180000);

  // ---------- Project Overview (Detailed Design Report) ----------
  // The report is a whole self-contained ~10 MB document with its own chrome, so it
  // opens in its own browser tab rather than inside the dashboard. The tab is opened
  // SYNCHRONOUSLY on the click — opening it after an await would be treated as a
  // popup and blocked — then pointed at the blob once the bytes arrive. authFetch is
  // required because the standalone file authenticates with a Bearer token that a
  // plain URL in a new tab could never carry.
  let dprUrl = null;
  const DPR_WAIT = '<!doctype html><meta charset="utf-8"><title>Project Overview</title>'
    + '<body style="margin:0;display:flex;align-items:center;justify-content:center;'
    + 'height:100vh;background:#060C15;color:#9fb0c6;font:14px system-ui">'
    + '<div id="m">Loading the project overview…</div>';

  async function openDprTab() {
    const tab = window.open('', '_blank');
    if (tab) { try { tab.document.write(DPR_WAIT); tab.document.close(); } catch (e) { /* ignore */ } }
    const say = (t) => { try { const el = tab && tab.document.getElementById('m'); if (el) el.textContent = t; } catch (e) { /* navigated away */ } };
    const hand = (url) => {
      if (tab) { tab.location = url; return; }
      // The synchronous open was blocked. The bytes are cached now, so a second
      // click opens instantly once pop-ups are allowed.
      if (!window.open(url, '_blank', 'noopener')) {
        alert('Your browser blocked the pop-up for the Project Overview. Allow pop-ups for this site, then click Project Overview again \u2014 it is already downloaded, so it will open straight away.');
      }
    };
    try {
      if (dprUrl) { hand(dprUrl); return; }           // already downloaded this session
      const r = await authFetch('/api/report');
      if (!r.ok) {
        throw new Error(r.status === 403 ? 'You do not have access to the project overview.'
          : r.status === 401 ? 'Your session has expired — sign in again.'
            : 'The project overview could not be loaded (' + r.status + ').');
      }
      // Stream it so the waiting tab shows real progress. The response is gzipped and
      // fetch() inflates it transparently, so Content-Length would undercount.
      const total = +(r.headers.get('x-uncompressed-length') || r.headers.get('content-length') || 0);
      let blob;
      if (r.body && r.body.getReader && total) {
        const reader = r.body.getReader(); const parts = []; let got = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          parts.push(value); got += value.length;
          say('Loading the project overview… ' + Math.min(100, Math.round((got / total) * 100)) + '%');
        }
        blob = new Blob(parts, { type: 'text/html' });
      } else {
        blob = await r.blob();
      }
      dprUrl = URL.createObjectURL(blob);
      hand(dprUrl);
    } catch (err) {
      const m = String(err.message || err);
      say(m);
      if (!tab) alert(m);
    }
  }
  document.addEventListener('click', (e) => {
    if (e.target.closest && e.target.closest('#dpr-open')) openDprTab();
  });

  // ---------- nav ----------
  document.getElementById('nav').addEventListener('click', (e) => {
    const item = e.target.closest('.nav-item');
    if (!item) return;
    const v = item.dataset.v;
    // The project overview lives in its own tab; leave the current section alone.
    if (v === 'dpr' && canSee(v)) { openDprTab(); return; }
    document.querySelectorAll('.nav-item').forEach((n) => n.classList.remove('active'));
    item.classList.add('active');
    document.querySelectorAll('.view').forEach((s) => s.classList.remove('active'));
    // Admin section is admin-only; other sections need an explicit grant.
    if (v === 'admin') {
      if (!me || !me.isAdmin) { document.getElementById('denied').classList.add('active'); return; }
      document.getElementById('admin').classList.add('active');
      renderAdmin();
      return;
    }
    if (!canSee(v)) { document.getElementById('denied').classList.add('active'); return; }
    document.getElementById(v).classList.add('active');
    if (data) renderAll(); // re-trigger animations on the newly visible view
    setTimeout(() => Object.values(charts).forEach((c) => c.resize()), 60);
  });

  $('#refresh').addEventListener('click', load);
  // Collapsible sidebar — toggle an icon-only rail to widen the content area.
  const sideToggle = document.getElementById('side-toggle');
  if (sideToggle) sideToggle.addEventListener('click', () => {
    document.querySelector('.app').classList.toggle('collapsed');
    setTimeout(() => Object.values(charts).forEach((c) => c.resize()), 230);
  });
  window.addEventListener('resize', () => Object.values(charts).forEach((c) => c.resize()));
  $('#today').textContent = new Date().toLocaleDateString('en-GB',
    { day: '2-digit', month: 'short', year: 'numeric' });

  const baseInput = document.getElementById('sch-upload-base');
  if (baseInput) baseInput.addEventListener('change', (e) => { const f = e.target.files[0]; if (f) handleXerUpload(f, 'baseline'); e.target.value = ''; });
  const progInput = document.getElementById('sch-upload-prog');
  if (progInput) progInput.addEventListener('change', (e) => { const f = e.target.files[0]; if (f) handleXerUpload(f, 'progress'); e.target.value = ''; });
  const clearAllBtn = document.getElementById('sch-clear-all');
  if (clearAllBtn) clearAllBtn.addEventListener('click', clearAllSchedule);

  // ---------- boot: gate the whole app behind login ----------
  wireAuthUI();
  (async () => {
    if (await checkAuth()) startApp(); // renderTunnel3D + load() run inside startApp
    else showLogin();
  })();
})();
