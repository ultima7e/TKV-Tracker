// Each parser takes { [sheetName]: rows } and returns data plus a warnings
// array — a missing/renamed sheet degrades that panel, never the whole API.

function parseTunnel(sheets) {
  const warnings = [];

  const progressRows = sheets['Tunnel Progress'];
  let tunnels = [];
  if (!progressRows) {
    warnings.push("Sheet 'Tunnel Progress' not found");
  } else {
    tunnels = progressRows
      .filter((r) => r['Tunnel'] && typeof r['Length (m)'] === 'number')
      .map((r) => {
        const lengthM = r['Length (m)'];
        const completedM = typeof r['Completed (m)'] === 'number' ? r['Completed (m)'] : 0;
        return {
          name: String(r['Tunnel']).trim(),
          lengthM,
          completedM,
          progressPct: lengthM > 0 ? Math.round((completedM / lengthM) * 100) : 0,
        };
      });
  }

  const advanceRows = sheets['Monthly Advance'];
  let monthlyAdvance = [];
  if (!advanceRows) {
    warnings.push("Sheet 'Monthly Advance' not found");
  } else {
    monthlyAdvance = advanceRows
      .filter((r) => r['Month'] && typeof r['Advance (m)'] === 'number')
      .map((r) => ({ month: String(r['Month']).trim(), advanceM: r['Advance (m)'] }));
  }

  return { tunnels, monthlyAdvance, warnings };
}

function parseKpis(sheets) {
  const warnings = [];
  const rows = sheets['KPI'];
  const kpis = {};
  if (!rows) {
    warnings.push("Sheet 'KPI' not found");
  } else {
    for (const r of rows) {
      if (r['Indicator'] != null && r['Value'] != null) {
        kpis[String(r['Indicator']).trim()] = r['Value'];
      }
    }
  }
  return { kpis, warnings };
}

// S-curve from the 'M-S-C-DATA' sheet (Primavera-style matrix layout):
// month date-serials run across columns; the row labelled 'Budgeted Total
// Cost' holds planned monthly cost, 'Earned Value Cost' holds actual.
// Output: cumulative % of total baseline for each month.
function parseSCurve(matrices) {
  const warnings = [];
  const empty = { months: [], plannedPct: [], actualPct: [], warnings };
  const isSerial = (v) => typeof v === 'number' && v > 36000 && v < 80000;
  const serialToLabel = (s) => {
    const d = new Date(Math.round((s - 25569) * 86400 * 1000));
    const m = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
    return `${m}-${String(d.getUTCFullYear()).slice(2)}`;
  };

  // PREFERRED SOURCE: the maintained "M-S-CURVE C" presentation sheet already holds
  // ready-made PLAN-CUM. % and ACTUAL-CUM. % rows — this is the curve the team
  // updates each period. Read it directly so the dashboard matches what they edit
  // (the P6-exported M-S-C-DATA below lags until someone re-exports from Primavera).
  const fromCurveSheet = () => {
    const key = Object.keys(matrices).find((n) => /^m-s-curve\s*c\s*$/i.test(String(n).trim()));
    const mc = key ? matrices[key] : null;
    if (!mc) return null;
    const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().toLowerCase();
    const findRow = (re, from) => { for (let i = from || 0; i < mc.length; i++) { if (mc[i] && mc[i].some((c) => re.test(norm(c)))) return i; } return -1; };
    const planRowI = findRow(/^plan-cum\.? *%$/);
    const actRowI = findRow(/^actual-cum\.? *%$/);
    if (planRowI < 0 || actRowI < 0) return null;
    // MONTH header (Excel date serials) = nearest 'month' label row above the block.
    let monthRowI = -1;
    for (let i = Math.min(planRowI, actRowI) - 1; i >= 0; i--) { if (mc[i] && mc[i].some((c) => norm(c) === 'month')) { monthRowI = i; break; } }
    if (monthRowI < 0) return null;
    const mRow = mc[monthRowI], pRow = mc[planRowI], aRow = mc[actRowI];
    const round1 = (v) => Math.round(v * 1000) / 10;   // fraction -> % with 1 dp
    const months = [], plannedPct = [], actualPct = [];
    for (let c = 0; c < mRow.length; c++) {
      if (!isSerial(mRow[c])) continue;
      months.push(serialToLabel(mRow[c]));
      plannedPct.push(typeof pRow[c] === 'number' ? round1(pRow[c]) : null);
      actualPct.push(typeof aRow[c] === 'number' ? round1(aRow[c]) : null);
    }
    // Blank out actual past its last real value (avoids a flat tail at 0).
    const lastA = actualPct.reduce((acc, v, i) => (v != null ? i : acc), -1);
    for (let i = lastA + 1; i < actualPct.length; i++) actualPct[i] = null;
    if (!months.length || lastA < 0) return null;
    return { months, plannedPct, actualPct, warnings };
  };
  const preferred = fromCurveSheet();
  if (preferred) return preferred;

  const grid = matrices['M-S-C-DATA'];
  if (!grid) {
    warnings.push("Sheet 'M-S-C-DATA' not found");
    return empty;
  }

  // A data row's label cell is followed by monthly values whose HEADER row
  // (directly above) holds Excel date serials (~36k-80k, i.e. 1998-2118).
  // This distinguishes the real data row from rows that merely contain the
  // label as a column header (row 0 of Primavera exports). (isSerial defined above.)
  const findLabelRow = (label) =>
    grid.findIndex((r, i) => {
      if (!r) return false;
      const col = r.reduce(
        (acc, c, j) => (typeof c === 'string' && c.trim() === label ? j : acc), -1);
      if (col < 0) return false;
      const above = grid[i - 1] || [];
      return isSerial(above[col + 1]) && isSerial(above[col + 2]);
    });
  const planRowIdx = findLabelRow('Budgeted Total Cost');
  const earnRowIdx = findLabelRow('Earned Value Cost');
  if (planRowIdx < 0 || earnRowIdx < 0) {
    warnings.push("'Budgeted Total Cost' / 'Earned Value Cost' rows not found in M-S-C-DATA");
    return empty;
  }

  // Month serials sit in the header row directly above the planned row,
  // starting after the last label cell ('Spreadsheet Field' column).
  const headerRow = grid[planRowIdx - 1] || [];
  const planRow = grid[planRowIdx];
  const earnRow = grid[earnRowIdx];
  const labelCol = planRow.findIndex(
    (c) => typeof c === 'string' && c.trim() === 'Budgeted Total Cost'
  );
  // The label appears twice in some exports; the month data follows the LAST one.
  const lastLabelCol = planRow.reduce(
    (acc, c, i) => (typeof c === 'string' && c.trim() === 'Budgeted Total Cost' ? i : acc),
    labelCol
  );
  // serialToLabel defined above.

  const months = [];
  const planned = [];
  const actual = [];
  for (let c = lastLabelCol + 1; c < headerRow.length; c++) {
    if (typeof headerRow[c] !== 'number') break;
    months.push(serialToLabel(headerRow[c]));
    planned.push(typeof planRow[c] === 'number' ? planRow[c] : 0);
    actual.push(typeof earnRow[c] === 'number' ? earnRow[c] : null);
  }

  const total = planned.reduce((a, v) => a + v, 0);
  if (!months.length || total <= 0) {
    warnings.push('No monthly baseline data found in M-S-C-DATA');
    return empty;
  }

  const round1 = (v) => Math.round(v * 10) / 10;
  let cum = 0;
  const plannedPct = planned.map((v) => { cum += v; return round1((cum / total) * 100); });

  // Actual stops at the last month that has earned-value data.
  const lastActualIdx = actual.reduce((acc, v, i) => (v != null ? i : acc), -1);
  let cumA = 0;
  const actualPct = actual.map((v, i) => {
    if (i > lastActualIdx) return null;
    cumA += v || 0;
    return round1((cumA / total) * 100);
  });

  return { months, plannedPct, actualPct, warnings };
}

// ── Finance: Earned Value Calculation workbook (Tamakoshi-V) ──
// Replaces the former Milestone Payment Summary source. Three sheets:
//   'EV Front' – headline earned value (E = A+C+D), contract advance, and the
//                workbook's own Financial-Progress cell (certified vs contract,
//                both incl. Provisional Sum & VAT).
//   'Summary'  – earned value by Activity Schedule (A.1 … J).
//   'IPC-Sum'  – per-IPC certified/received register + advance payments.
// Money always splits USD / NPR; the workbook's implied bridge rate is 133.02
// (contract USD-eq ÷ NPR). All figures come from ONE readEV() pass.
const EV_RATE = 133.02;
const CAT = {
  A: 'Hydro-mechanical Equipment', B: 'Mobilisation & Site', C: 'Headwork Structures',
  D: 'Headrace Tunnel (HRT)', E: 'Surge / Valve / Pressure Shaft', F: 'Powerhouse & Caverns',
  G: 'Outlet & Downstream Waterways', H: 'Outdoor Buildings', I: 'Remaining Civil Works',
  J: 'Design & Engineering',
};

// Per-activity detail: the EV workbook carries one 'ACS_<code>' sheet per
// Activity Schedule (ACS_D = Headrace Tunnel -> rows D.1…D.8). Cols: 0 code,
// 1 description, 7/8 contract USD/NPR, 13/14 cumulative earned USD/NPR.
// The parent header row (e.g. 'D') and the Grand Total row carry no contract
// amount, so requiring one filters both out. Keyed by activity-group letter so
// it merges straight onto earnedByCategory.
function parseAcsItems(matrices) {
  const num = (v) => (typeof v === 'number' ? v : 0);
  const byGroup = {};
  for (const name of Object.keys(matrices)) {
    if (!/^ACS_[A-J]\d?$/i.test(name)) continue;
    const grid = matrices[name];
    if (!Array.isArray(grid)) continue;
    for (const r of grid) {
      if (!r || typeof r[0] !== 'string') continue;
      const code = r[0].trim();
      // Codes nest to three levels (D.1, A1.1, B.12.1). A row that carries no
      // contract amount is a parent header (B.12) or the Grand Total — its
      // value lives on the children, so skipping it also avoids double-counting.
      if (!/^[A-J]\d*(\.\d+)+$/.test(code)) continue;
      if (typeof r[7] !== 'number' && typeof r[8] !== 'number') continue;
      const usd = num(r[13]), npr = num(r[14]);
      const g = code[0].toUpperCase();
      (byGroup[g] = byGroup[g] || []).push({
        code, name: String(r[1] || '').replace(/\s+/g, ' ').trim(),
        contractUSD: num(r[7]), contractNPR: num(r[8]),
        contractUsdEq: num(r[7]) + num(r[8]) / EV_RATE,
        usd, npr, usdEquiv: usd + npr / EV_RATE,
      });
    }
  }
  // Biggest contributor first — the panel answers "what drove this category?".
  for (const g of Object.keys(byGroup)) {
    byGroup[g].sort((a, b) => b.usdEquiv - a.usdEquiv || a.code.localeCompare(b.code));
  }
  return byGroup;
}

// Single pass over the Earned Value workbook -> the shared finance object all
// three public finance parsers derive from. Label-anchored so it tolerates the
// leading title/spacer rows of each sheet.
function readEV(matrices) {
  const warnings = [];
  const num = (v) => (typeof v === 'number' ? v : 0);
  const serialToIso = (s) =>
    (typeof s === 'number' && s > 30000 && s < 80000
      ? new Date(Math.round((s - 25569) * 86400 * 1000)).toISOString().slice(0, 10) : null);

  const evFront = matrices['EV Front'];
  const summary = matrices['Summary'];
  const ipcSum = matrices['IPC-Sum'];
  if (!evFront || !summary || !ipcSum) {
    warnings.push("Earned Value workbook sheets ('EV Front' / 'Summary' / 'IPC-Sum') not found");
    return { warnings, missing: true };
  }
  const findByCol = (grid, col, re) =>
    grid.find((r) => r && typeof r[col] === 'string' && re.test(r[col]));

  // EV Front — earned value (E = A+C+D, cols 2/3 = USD/NPR), mobilization advance
  // (cols 7/8) and the file's own Financial-Progress fraction.
  const evE = findByCol(evFront, 1, /Earned Value \(A\+C\+D\)/i);
  const advPaid = findByCol(evFront, 6, /Mobilization Advance Paid/i);
  const advBal = findByCol(evFront, 6, /Mobilization Advance Balan/i);
  let progressFrac = null;
  for (const r of evFront) {
    if (!r) continue;
    const j = r.findIndex((c) => typeof c === 'string' && /Financial Progress/i.test(c));
    if (j > 0) { for (let k = j - 1; k >= 0; k--) if (typeof r[k] === 'number') { progressFrac = r[k]; break; } break; }
  }

  // EV Front headline figures are read straight from the sheet, both in their
  // native currencies and (from the summary block below the table) as a single
  // all-in equivalent, so the dashboard mirrors the workbook exactly and updates
  // when it's edited. Native currencies live in the main table:
  //   • Total Earned Value  = "Total Amount incl. PS & VAT" row, cols C/D (USD/NPR).
  //   • Received (net)       = "Net Payable Amount" row, "Certified Upto Previous
  //                            Statement" cols E/F (USD/NPR).
  //   • Retention held       = "Retention Money" row, same E/F columns.
  // The equivalents live in the summary block (rows below the signatures), each
  // on the row directly beneath its header, computed at the file's own exchange
  // rate (currently 151) — kept separate from EV_RATE used elsewhere.
  const totalRow = findByCol(evFront, 1, /Total Amount incl.*PS.*VAT/i);
  const netRow = findByCol(evFront, 1, /Net Payable Amount/i);
  const retRow = findByCol(evFront, 1, /Retention Money/i);
  const totalEarnedUSD = num(totalRow && totalRow[2]);
  const totalEarnedNPR = num(totalRow && totalRow[3]);
  const recUSDnat = num(netRow && netRow[4]);
  const recNPRnat = num(netRow && netRow[5]);
  const retUSDev = num(retRow && retRow[4]);
  const retNPRev = num(retRow && retRow[5]);

  let totalEarnedUSDeq = null, totalEarnedNPReq = null;
  let recUSDeq = null, recNPReq = null, evRate = null;
  for (let i = 0; i < evFront.length; i++) {
    const r = evFront[i];
    if (!r) continue;
    const xi = r.findIndex((c) => typeof c === 'string' && /Exchange Rate.*1\s*USD/i.test(c));
    if (xi >= 0) for (let k = xi + 1; k < r.length; k++) if (typeof r[k] === 'number') { evRate = r[k]; break; }
    // "Total Earned Value" appears twice (main-table header + summary header);
    // only the summary occurrence has a numeric value row directly beneath it.
    const ti = r.findIndex((c) => typeof c === 'string' && /Total Earned Value/i.test(c));
    if (ti >= 0) {
      const vr = evFront[i + 1] || [];
      if (typeof vr[ti] === 'number') { totalEarnedUSDeq = vr[ti]; totalEarnedNPReq = vr[ti + 1]; }
    }
    const ni = r.findIndex((c) => typeof c === 'string' && /Net Received Amount/i.test(c));
    if (ni >= 0) {
      const vr = evFront[i + 1] || [];
      if (typeof vr[ni] === 'number') { recUSDeq = vr[ni]; recNPReq = vr[ni + 1]; }
    }
  }

  // Summary — contract amount (Total Bid Price incl. PS & VAT, cols 2/3) and
  // cumulative earned value per activity (cols 8/9).
  const bid = findByCol(summary, 1, /Total Bid Price/i);
  const workUSD = num(bid && bid[2]);
  const workNPR = num(bid && bid[3]);
  const workUSDEq = workUSD + workNPR / EV_RATE;
  const groups = {};
  for (const r of summary) {
    if (!r || typeof r[0] !== 'string') continue;
    const code = r[0].trim();
    if (!/^[A-J](\.\d+)?$/.test(code)) continue; // activity rows only (skip K–O sub-totals)
    const g = code[0];
    (groups[g] = groups[g] || { usd: 0, npr: 0 });
    groups[g].usd += num(r[8]); groups[g].npr += num(r[9]);
  }
  const acsItems = parseAcsItems(matrices);
  const earnedByCategory = Object.entries(groups)
    .map(([g, v]) => ({ group: g, category: CAT[g] || ('Activity ' + g), usd: v.usd, npr: v.npr,
      usdEquiv: v.usd + v.npr / EV_RATE, items: acsItems[g] || [] }))
    .filter((c) => c.usdEquiv > 0)
    .sort((a, b) => b.usdEquiv - a.usdEquiv);

  // IPC-Sum — per-IPC register. Cols: 0 label, 2 certified-date serial,
  // 7/8 retention withheld, 13/14 net payable (= cash received), 18 status.
  // Manual status overrides for IPCs certified after the source file's last
  // export (removed once the workbook itself reflects them).
  const STATUS_OVERRIDE = { 'IPC-11': 'Completed' };
  const ipcs = [];
  let advance = null, recUSD = 0, recNPR = 0, retUSD = 0, retNPR = 0;
  for (const r of ipcSum) {
    if (!r || typeof r[0] !== 'string') continue;
    const d = r[0].replace(/\s+/g, ' ').trim();
    if (/^IPC-\d+/i.test(d)) {
      const nU = num(r[13]), nN = num(r[14]);
      ipcs.push({ ipc: d, certifiedDate: serialToIso(r[2]), netUSD: nU, netNPR: nN,
        receivedUSD: nU, receivedNPR: nN,
        status: STATUS_OVERRIDE[d] || (typeof r[18] === 'string' && r[18].trim()) || '—', items: [], installments: [] });
      recUSD += nU; recNPR += nN;
      retUSD += Math.abs(num(r[7])); retNPR += Math.abs(num(r[8]));
    } else if (/\bAP$/i.test(d)) { // '1st AP', '2nd AP' -> the mobilization advance
      if (!advance) advance = { ipc: 'Advance Payment', isAdvance: true, certifiedDate: serialToIso(r[2]),
        netUSD: 0, netNPR: 0, receivedUSD: 0, receivedNPR: 0, status: 'Completed', items: [], installments: [] };
      advance.netUSD += num(r[13]); advance.netNPR += num(r[14]);
      advance.receivedUSD += num(r[13]); advance.receivedNPR += num(r[14]);
    }
  }
  if (advance) { ipcs.unshift(advance); recUSD += advance.receivedUSD; recNPR += advance.receivedNPR; }
  if (!ipcs.length) warnings.push('No IPC rows found in IPC-Sum');

  const budget = {
    workUSD, workNPR, workUSDEq,
    completeUSD: num(evE && evE[2]), completeNPR: num(evE && evE[3]),
    completeUSDEq: num(evE && evE[2]) + num(evE && evE[3]) / EV_RATE,
    // The file's own Financial Progress % + the matching certified/outstanding
    // split (USD-equivalent) so the KPI, donut and Outstanding line all agree.
    progressPct: progressFrac != null ? Math.round(progressFrac * 1000) / 10 : null,
    certifiedUsdEq: progressFrac != null ? progressFrac * workUSDEq : null,
    outstandingUsdEq: progressFrac != null ? (1 - progressFrac) * workUSDEq : null,
    // Headline "Total Earned Value" from the EV Front sheet: native USD/NPR
    // (Total Amount incl. PS & VAT) plus the summary block's all-in equivalents.
    totalEarnedUSD, totalEarnedNPR, totalEarnedUSDeq, totalEarnedNPReq, evRate,
  };
  // Received & retention headlines come straight from the EV Front sheet
  // (native USD/NPR), with the summary block's equivalents where the sheet
  // provides them. The per-IPC `ipcs` register (from IPC-Sum) still drives the
  // Cash-Received-per-IPC drill-down separately.
  const received = { usd: recUSDnat, npr: recNPRnat, usdEq: recUSDeq, nprEq: recNPReq };
  const advanceSummary = advPaid ? {
    disbursedUSD: num(advPaid[7]), disbursedNPR: num(advPaid[8]),
    recoveredUSD: 0, recoveredNPR: 0,
    outstandingUSD: num(advBal && advBal[7]), outstandingNPR: num(advBal && advBal[8]),
    amortisedPct: 0, monsoonDisbursedNPR: 0, monsoonRecoveredNPR: 0,
  } : null;
  const retention = { usd: retUSDev, npr: retNPRev };
  return { warnings, budget, received, ipcs, earnedByCategory, advance: advanceSummary, retention };
}

// Top-level finance figures (Executive Summary KPIs).
function parseFinance(matrices) {
  const ev = readEV(matrices);
  if (ev.missing) {
    return { budgetUSD: null, budgetNPR: null, budgetUSDEquiv: null, financialProgressPct: null,
      receivedUSD: null, receivedNPR: null, receivedNPREquiv: null,
      receivedExclAdvUSD: null, receivedExclAdvNPR: null, warnings: ev.warnings };
  }
  const b = ev.budget, rc = ev.received;
  return {
    budgetUSD: b.workUSD, budgetNPR: b.workNPR, budgetUSDEquiv: b.workUSDEq,
    financialProgressPct: b.progressPct,
    receivedUSD: rc.usd, receivedNPR: rc.npr, receivedNPREquiv: rc.nprEq,
    receivedExclAdvUSD: null, receivedExclAdvNPR: null,
    warnings: ev.warnings,
  };
}

// Daily manpower workbook: one sheet per day named YYYY-M-D (zero padding
// varies). Always reads the latest date. Each sheet ends with two summary
// tables side by side — 'Mobilized Manpower' and 'IDLE Manpower' — whose
// value columns (Foreigner / Other Nepali / Local Nepali / Sum) are located
// from the header row, since the idle table's columns are offset by merges.
function parseManpower(matrices) {
  const warnings = [];
  const empty = {
    date: null, mobilized: [], mobilizedTotal: null,
    idle: [], idleTotal: null, warnings,
  };

  const datePat = /^(\d{4})-(\d{1,2})-(\d{1,2})$/;
  let latest = null;
  for (const name of Object.keys(matrices)) {
    const m = datePat.exec(name.trim());
    if (!m) continue;
    const t = Date.UTC(+m[1], +m[2] - 1, +m[3]);
    if (!latest || t > latest.t) latest = { name, t };
  }
  if (!latest) {
    warnings.push('No date-named manpower sheet (YYYY-MM-DD) found');
    return empty;
  }
  const grid = matrices[latest.name];

  const labelRowIdx = grid.findIndex((r) =>
    r && r.some((c) => typeof c === 'string' && c.trim() === 'Mobilized Manpower'));
  if (labelRowIdx < 0) {
    warnings.push(`'Mobilized Manpower' table not found in sheet ${latest.name}`);
    return empty;
  }
  const labelRow = grid[labelRowIdx];
  const header = grid[labelRowIdx + 1] || [];
  const findCol = (label, from, to) => {
    for (let j = from; j < Math.min(to, header.length); j++) {
      if (typeof header[j] === 'string' && header[j].trim() === label) return j;
    }
    return -1;
  };
  const num = (v) => (typeof v === 'number' ? v : 0);

  const colOf = (txt) => labelRow.findIndex(
    (c) => typeof c === 'string' && c.trim() === txt);
  const startM = colOf('Mobilized Manpower');
  const startI = colOf('IDLE Manpower');

  const readTable = (start, end) => {
    const cat = findCol('Manpower Category', start, end);
    const cols = ['Foreigner', 'Other Nepali', 'Local Nepali', 'Sum']
      .map((h) => findCol(h, start, end));
    if (cat < 0 || cols.some((c) => c < 0)) return null;
    const rows = [];
    let total = null;
    for (let i = labelRowIdx + 2; i < grid.length; i++) {
      const r = grid[i] || [];
      const sn = r[start];
      if (typeof sn === 'string' && sn.trim() === 'Total') {
        total = { foreigner: num(r[cols[0]]), otherNepali: num(r[cols[1]]),
          localNepali: num(r[cols[2]]), total: num(r[cols[3]]) };
        break;
      }
      const category = r[cat];
      if (typeof category !== 'string' || !category.trim()) continue;
      rows.push({ category: category.trim(),
        foreigner: num(r[cols[0]]), otherNepali: num(r[cols[1]]),
        localNepali: num(r[cols[2]]), total: num(r[cols[3]]) });
    }
    return { rows, total };
  };

  const mob = readTable(startM, startI > startM ? startI : Infinity);
  const idl = startI >= 0 ? readTable(startI, Infinity) : null;
  if (!mob) {
    warnings.push(`Could not read Mobilized Manpower columns in sheet ${latest.name}`);
    return empty;
  }

  // Per-location head-count (the top table's "Sub - Total" row). Each location
  // occupies a 4-column block (Foreigner / Other Nepali / Local Nepali / Sum)
  // starting at column C (index 2), labelled on the location-header row above
  // the "Manpower Category" row. Robust to the "Loaction" typo in the source.
  const locations = [];
  const norm2 = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const flat = (s) => norm2(s).toLowerCase().replace(/[^a-z0-9]/g, '');
  const cleanLoc = (s) => norm2(s).replace(/^l[oa]{1,2}c[a]?tion\b/i, '').replace(/^[\s:\-\/]+/, '').trim();
  const subRowIdx = grid.findIndex((r) => r && r.some((c) => flat(c) === 'subtotal'));
  const locRowIdx = grid.findIndex((r) => r && r.some((c) => /^\s*l[oa]{1,2}c[a]?tion\b/i.test(String(c || ''))));
  if (subRowIdx >= 0 && locRowIdx >= 0) {
    const locRow = grid[locRowIdx] || [];
    const subRow = grid[subRowIdx] || [];
    const span = Math.max(locRow.length, subRow.length, 26);
    for (let c = 2; c + 3 < span; c += 4) {
      const name = cleanLoc(locRow[c]);
      const rec = { name, foreigner: num(subRow[c]), otherNepali: num(subRow[c + 1]),
        localNepali: num(subRow[c + 2]), total: num(subRow[c + 3]) };
      if (!name && !rec.total) continue;
      if (!name) rec.name = 'Block ' + (locations.length + 1);
      locations.push(rec);
    }
  }

  return {
    date: latest.name,
    mobilized: mob.rows,
    mobilizedTotal: mob.total,
    idle: idl ? idl.rows.filter((r) => r.total > 0) : [],
    idleTotal: idl ? idl.total : null,
    locations,
    warnings,
  };
}

// IPC register (Interim Payment Certificates only — the mobilization advance is
// a separate instrument) from the Earned Value workbook's 'IPC-Sum' sheet.
function parseIpc(matrices) {
  const ev = readEV(matrices);
  if (ev.missing) return { rows: [], total: { netUSD: 0, netNPR: 0, count: 0 }, warnings: ev.warnings };
  const rows = ev.ipcs.filter((i) => !i.isAdvance).map((i) => ({
    ipc: i.ipc, certifiedDate: i.certifiedDate, netUSD: i.netUSD, netNPR: i.netNPR, status: i.status,
  }));
  const total = rows.reduce(
    (acc, r) => ({ netUSD: acc.netUSD + r.netUSD, netNPR: acc.netNPR + r.netNPR, count: acc.count + 1 }),
    { netUSD: 0, netNPR: 0, count: 0 }
  );
  return { rows, total, warnings: ev.warnings };
}

// Activity Schedule (ACS) — code -> activity name, from the contract BoQ. Used
// to label each IPC work item with its real activity and group it by activity.
  const ACS_NAMES = {
    "A.1": "All Hydro-mechanical equipment, including HRT & High-Pressure Shaft Steel Liner, and…",
    "A1.1": "One Flap Gate in the Spillway Terminal Structure, Related auxiliary plant to provide…",
    "A1.2": "One Headrace Adit Gate, Related auxiliary plant to provide complete, ready for service…",
    "A1.3": "One Butterfly Valve in the Valve Chamber, Related auxiliary plant to provide complete…",
    "A1.4": "One Overhead Bridge Crane in the Valve Chamber, Related auxiliary plant to provide…",
    "A1.5": "One Mobile Crane (Powerhouse Main Machine Hall Crane) Related auxiliary plant to…",
    "A1.6": "One Fixed-Wheel Gate in the (tailrace) Outlet Structure, Related auxiliary plant to…",
    "A1.7": "One Tailrace Rack in the Outlet Structure, Related auxiliary plant to provide complete…",
    "A1.8": "All necessary Water Level Measuring Devices.",
    "A1.9": "Pressure Shaft steel lining, including lining from downstream of Surge Tank and…",
    "A1.10": "Pressure Tunnel steel lining, Related auxiliary plant to provide complete, ready for…",
    "A1.11": "High Pressure steel lining, Related auxiliary plant to provide complete, ready for…",
    "A1.12": "Upstream Manifolds steellining, Related auxiliary plant to provide complete, ready for…",
    "A1.13": "All remaining steel lining, fittings and embedded parts, Related auxiliary plant to…",
    "A1.14": "All other Hydromechanical equipment in the project, Related auxiliary plant to provide…",
    "A1.15": "All Electrical Equipment's controls for Hydromechanical works.",
    "A1.16": "All Hydromechanical equipment required for Interconnection with Upper Tamakoshi…",
    "A.2": "Transportation of all locally manufactured or Importation of all Hydro-mechanical…",
    "A2.1": "Transportation of all Hydromechanical equipment including, HRT & High-Pressure Shaft…",
    "A2.2": "Transportation of all Hydromechanical equipment for Inter-connection with Upper…",
    "A.3": "Commissioning of all Hydromechanical equipment& Power Waterways filled & tested, ready…",
    "A.3.1": "Fabrication, Transportation of fabricated to the site, Erection, Testing and…",
    "A.3.2": "Fabrication, Transportation of fabricated to the site, Erection, Testing and…",
    "A.3.3": "Training of Employer's persons.",
    "A.3.4": "Design liaison meeting and Factory acceptance tests",
    "A.3.5": "Power Waterways filled & tested, ready for Wet Testing of Turbines",
    "B": "Mobilisation, Site Installation and Facilities, Site Facilities and Services for the…",
    "B.1": "Mobilization of key personnel and Construction Equipment at Site.",
    "B.2": "Establishment of Site Installation and Facilities including Aggregate plant and…",
    "B.3": "Establishment of Site Facilities and Services for the Employer and Contractor's use.…",
    "B.4": "Establishment of the facilities covered by the Material Testing Laboratory, site…",
    "B.5": "Regular services and maintenance of the facilities as per the Employer's Requirements.",
    "B.6": "Construction of Access Roads to i) Initial access to construction site for bridge…",
    "B.7": "Excavation and support of the branch-off for Adit 1 from the access tunnel to the valve…",
    "B.8": "Completion of access road for Adit 2, and excavation and support of the portal for Adit 2",
    "B.9": "Completion of access road for Adit 3, and excavation and support of the portal for Adit 3",
    "B.10": "Completion of access road for Adit 4, and excavation and support ofthe portal for Adit 4.",
    "B.11": "Excavation and installation, testing and maintenance of all necessary rock support…",
    "B.12": "Insurance for the loss of damage to works, plants, Materials, Equipment's Property and…",
    "B.12.1": "Submission of Insurance Policy and Proof of Premium Payment for events under…",
    "B.12.2": "Submission of Property Insurance Policies and Proof of Premium Payment for the…",
    "C": "Headwork Structures including Connecting Tunnel, Access to Spillway Tunnel, Spillway…",
    "C.1": "Headworks Tunnels: Concreting of existing UTKHEP's Connecting Tunnel, from Gate Chamber…",
    "C.2": "Headworks Tunnels: Excavation and support of Connecting Tunnel from start of Tamakoshi…",
    "C.3": "Headworks Tunnels: Concreting of Connecting Tunnel from start of Tamakoshi V to start…",
    "C.4": "Headworks Tunnels: Excavation and support of Headpond, including Spillway, Spillway…",
    "C.5": "Нeadworks Structures: Concreting and completion of Headpond, including Spillway…",
    "C.6": "Headworks Structures: Excavation and support of Spillway Tunnel, from Headpond to…",
    "C.7": "Headworks Structures: Concreting and completion of Spillway Tunnel, from Headpond to…",
    "C.8": "Headworks Structures: Excavation and rock support for Spillway Terminal Structure…",
    "C.9": "Headworks Structures: Concreting and completion of Spillway Terminal Structure…",
    "D": "Completion of Headrace Tunnel (HRT).",
    "D.1": "Excavation and installation. testing and maintenance of all necessary rock support…",
    "D.2": "Excavation and installation, testing and maintenance of all necessary rock support…",
    "D.3": "Excavation and installation, testing and maintenance of all necessary rock support…",
    "D.4": "Excavation and installation, testing and maintenance of all necessary rock support…",
    "D.5": "Concreting and completion of Headrace Tunnel (HRT), between fix point HRT-00 and…",
    "D.6": "Concreting and completion of Headrace Tunnel (HRT), between fix point HRT-A2 and…",
    "D.7": "Concreting and completion of Headrace Tunnel (HRT), between fix point HRT-A3 and…",
    "D.8": "Concreting and completion of Headrace Tunnel (HRT), from fix point HRT-A4 to start of…",
    "E": "Completion of Surge Tank, Valve Chamber, Pressure Shaft, High Pressure Shaft & Upstream…",
    "E.1": "Excavation and installation, testing and maintenance of all necessary Rock Support of…",
    "E.2": "Concreting and completion of Surge Tank, including Connecting Shaft to HRT and Surge…",
    "E.3": "Excavation and installation. testing and maintenance of all necessary rock support…",
    "E.4": "Concreting and completion of Valve Chamber, including backfill concreting of tunnel…",
    "E.5": "Excavation and installation, testing and maintenance of all necessary rock support…",
    "E.6": "Steel liner embedding by backfill concreting of the Pressure Shaft (dia. 4.2 m) from…",
    "E.7": "Grouting behind steel lining for this section of the Pressure Shaft (dia. 4.2 m) from…",
    "E.8": "Excavation and installation, testing and maintenance of all necessary rock support…",
    "E.9": "Steel liner embedding by backfill concreting of the HighPressure Tunnel (dia. 4.2 m)…",
    "E.10": "Grouting behind steel lining for this section of the HighPressure Tunnel (dia. 4.2 m)…",
    "E.11": "Excavation and installation. testing and maintenance of all necessary rock support…",
    "E.12": "Steel liner embedding by backfill concreting of Upstream Manifolds from first upstream…",
    "E.13": "Grouting behind steel lining for the Upstream Manifolds from first upstream bifurcation…",
    "F": "Construction of Powerhouse, Transformer Cavern including Galleries & Erection Service…",
    "F.1": "Excavation and installation, testing and maintenance of all necessary rock support…",
    "F.2": "Concreting/lining of the Main Access Tunnel (MAT), TC-Tunnel and the Cable and…",
    "F.3": "Excavation and Rock Support for the Powerhouse Cavern. Included are all dewatering…",
    "F.4": "Excavation and Rock Support for the Transformer cavern (TrafoCavern). Included are all…",
    "F.5": "Excavation and support of all tunnels servicing the Powerhouse Cavern and Trafo-Cavern…",
    "F.6": "Stage one, Stage 2 and All concreting of the Erection (Service) Bay in the Powerhouse…",
    "F.7": "Stage one concreting, Runway free for the Construction Crane over all of Unit 1 Block…",
    "F.8": "Stage one concreting, Runway free for the Construction Crane over all of Unit 2 Block…",
    "F.9": "Stage one concreting, Runway free for the Construction Crane over all of Unit 3 Block…",
    "F.10": "Stage one concreting, Runway free for the Construction Crane over all of Unit 4 Block…",
    "F.11": "Stage one concreting of Transformer Floor, Stage one concreting of GIS Floor and All…",
    "F.12": "The Permanent Service Tunnels will be fully completed, including the construction of a…",
    "F.13": "Finishing works including Architectural works of Powerhouse Station complete.",
    "G": "Construction of Outlet Structures and Downstream Power Waterways consisting of…",
    "G.1": "Excavation and installation, testing and maintenance of all necessary rock support…",
    "G.2": "Excavation and installation. testing and maintenance of all necessary Rock Support for…",
    "G.3": "Excavation and installation, testing and maintenance of all necessary Rock Support for…",
    "G.4": "Concreting and completion of the Tailrace Tunnel, including concreting of the…",
    "G.5": "Excavation and Rock support, concreting of Outlet (Tailrace) Structure, Included are…",
    "H": "Outdoor Buildings, including Operation Building, Terminal and Ventilation Building…",
    "H.1": "Excavation, support, concreting and completion of the Terminal and Ventilation…",
    "H.2": "Excavation, concreting, finishing and completion of Take Off Yard including all…",
    "H.3": "Excavation, concreting, finishing and completion of Bypass Switching Station including…",
    "H.4": "Excavation, concreting, finishing and completion of Operation Building including all…",
    "H.5": "Excavation, concreting, finishing and completion of Workshop Building, including all…",
    "H.6": "Excavation, concreting, finishing and completion of Sewage Treatment Plant including…",
    "I": "Remaining Civil Works including invert Concreting and Concrete Plug of Access Tunnel…",
    "I.1": "Remaining civil works, including architectural works, landscaping, permanent drainage…",
    "I.2": "Invert Concreting and Concrete Plugs in the Access Tunnel and Adits",
    "I.3": "Civil works related to the Interconnection with Upper Tamakoshi Hydroelectric Project.",
    "I.4": "Completion of demobilisation, removal of surplus materials and construction equipment…",
    "J": "Scope of services under Planning, Design & Engineering and Survey Works and Geological…",
    "J.1": "Project Assessment Report and Updated Construction Schedule",
    "J.2": "Concept Design including, Project Layout, Hydraulic Design, Structural Design…",
    "J.3": "Detailed Design consisting of, not limited to, Headworks, HRT, Surge Shaft, Valve…",
    "J.4": "Construction Design consisting of, not limited to, Headworks, HRT, Surge Shaft, Valve…",
    "J.5": "As-Built Documentation.",
    "J.6": "Survey works and Geological not limited to, Topographical test, Geomechanical test in…",
  };
// Resolve an IPC item code to its ACS name, tolerating missing dots (E11 -> E.11).
function acsName(code) {
  return ACS_NAMES[code] || ACS_NAMES[String(code).replace(/^([A-Z])(\d)/, '$1.$2')] || '';
}

// Per-IPC work-item breakdown (grouped Activity -> sub-activity) from the
// Milestone Summary Details workbook's 'IPCs and Details' sheet. This is the
// ONLY place the IPC -> sub-activity mapping lives (the Earned Value workbook
// carries no per-IPC item detail). Live: adding item rows for a new IPC there
// makes them appear in the tracker. Returns { [ipcKey]: {items, installments} }.
function parseIpcItems(matrices) {
  const grid = matrices['IPCs and Details'];
  if (!grid) return {};
  const num = (v) => (typeof v === 'number' ? v : 0);
  const serialToIso = (s) =>
    (typeof s === 'number' && s > 30000 && s < 80000
      ? new Date(Math.round((s - 25569) * 86400 * 1000)).toISOString().slice(0, 10) : null);
  // Payment % cells hold a fraction (0.33 = 33%). Negative fractions are real
  // (a clawback/adjustment, e.g. B.1 at -0.1 = -10% in IPC-07); the |v|<=1.5
  // bound still rejects footer rows that dump a large amount in this column.
  const pct = (v) => (typeof v === 'number' && v >= -1.5 && v <= 1.5 ? Math.round(v * 100) : null);
  const key = (s) => { const m = String(s).match(/IPC[- ]?0*(\d+)/i); return m ? 'IPC-' + m[1] : null; };
  const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  // The full 32-column breakdown of a row (taxable → net, plus dates/letter/
  // received), so the app can show an IPC's complete detail and export it.
  const rowDetail = (r) => ({
    ipsDate: serialToIso(r[2]), certLetter: str(r[3]), certDate: serialToIso(r[4]),
    taxableUSD: num(r[5]), taxableNPR: num(r[6]), vatUSD: num(r[7]), vatNPR: num(r[8]),
    totalUSD: num(r[9]), totalNPR: num(r[10]), tdsUSD: num(r[11]), tdsNPR: num(r[12]),
    advanceUSD: num(r[13]), advanceNPR: num(r[14]), ded15USD: num(r[15]), ded15NPR: num(r[16]),
    retUSD: num(r[17]), retNPR: num(r[18]), vat30USD: num(r[19]), vat30NPR: num(r[20]),
    netUSD: num(r[21]), netNPR: num(r[22]), dueDate: serialToIso(r[23]), exchangeRate: num(r[24]) || null,
    receivedUSD: num(r[25]), receivedNPR: num(r[26]),
    receivedDateUSD: serialToIso(r[27]), receivedDateNPR: serialToIso(r[28]),
    remainingUSD: num(r[29]), remainingNPR: num(r[30]), status: str(r[31]),
  });
  const byIpc = {};
  let cur = null;
  for (const r of grid) {
    if (!r || typeof r[0] !== 'string') continue;
    const d = r[0].replace(/\s+/g, ' ').trim();
    if (!d) continue;
    // Stop at the trailing summary/total block.
    if (/ipcs|^total\b|^actual received|^certified|^net amount|^grand/i.test(d)) break;
    if (/^IPC-\d+/i.test(d)) { cur = { items: [], installments: [], header: rowDetail(r) }; byIpc[key(d)] = cur; }
    else if (/^Advance Payment/i.test(d)) { cur = null; } // advance comes from the EV workbook
    else if (/partial|remaining/i.test(d)) {
      if (cur) cur.installments.push({ label: d, date: serialToIso(r[28]) || serialToIso(r[27]),
        amountUSD: num(r[25]), amountNPR: num(r[26]) });
    } else if (cur && (num(r[21]) || num(r[22]) || typeof r[1] === 'number')) {
      const grp = d[0].toUpperCase();
      cur.items.push({ code: d, category: CAT[grp] || 'Other', activityName: acsName(d), activityGroup: grp,
        activityGroupName: ACS_NAMES[grp] || CAT[grp] || ('Activity ' + grp),
        paymentPct: pct(r[1]), netUSD: num(r[21]), netNPR: num(r[22]), detail: rowDetail(r) });
    }
  }
  return byIpc;
}

// Full financial breakdown for the dedicated Financial panel. Headline figures
// (budget, received, earned value by activity, advance, retention) and the IPC
// register come from the Earned Value workbook (readEV); each IPC's sub-activity
// work items are merged in from the Milestone Summary Details workbook.
function parseFinanceDetail(matrices) {
  const ev = readEV(matrices);
  if (ev.missing) {
    return { budget: {}, received: {}, ipcs: [], earnedByCategory: [],
      advance: null, retention: { usd: 0, npr: 0 }, warnings: ev.warnings };
  }
  const itemsByIpc = parseIpcItems(matrices);
  const norm = (s) => { const m = String(s).match(/IPC[- ]?0*(\d+)/i); return m ? 'IPC-' + m[1] : null; };
  // The current Milestone workbook's per-sub-activity breakdown stops before
  // IPC-11 (its IPC-11 tab carries only the net total). Fill IPC-11's work items
  // from its known sub-activity split, which sums to the certified total
  // (0.647M USD / 37.715M NPR). Remove this once the source workbook lists them.
  const mkItem = (code, netUSD, netNPR, paymentPct) => {
    const grp = code[0].toUpperCase();
    return { code, category: CAT[grp] || 'Other', activityName: acsName(code), activityGroup: grp,
      activityGroupName: ACS_NAMES[grp] || CAT[grp] || ('Activity ' + grp),
      paymentPct, netUSD, netNPR };
  };
  const MANUAL_ITEMS = {
    'IPC-11': [
      mkItem('A.3.3', 16000, 0, 15),
      mkItem('B.11', 387000, 24716000, 20),
      mkItem('D.1', 204000, 13000000, 5),
      mkItem('J.3', 40000, 0, 5),
    ],
  };
  for (const i of ev.ipcs) {
    const nk = norm(i.ipc);
    const hit = itemsByIpc[nk];
    if (hit) {
      i.items = hit.items; i.installments = hit.installments;
      // Merge the Milestone header's full breakdown (letter, due date, taxable,
      // VAT, retention, exchange rate…) so the IPC can show a Details panel.
      if (hit.header) {
        i.detail = hit.header;
        if (hit.header.certLetter) i.certifiedLetter = hit.header.certLetter;
        if (hit.header.dueDate) i.dueDate = hit.header.dueDate;
        if (hit.header.exchangeRate) i.exchangeRate = hit.header.exchangeRate;
        // The Milestone sheet's Status column is where payment status is tracked
        // live (Completed / Partial / Remaining), so it wins over the EV workbook.
        if (hit.header.status) i.status = hit.header.status;
        // Actual cash received per IPC also comes from the Milestone sheet's
        // 'Actual Received Amount' columns (the received-tracking source) — drives
        // the Cash-Received-per-IPC bars and the register's "Recv".
        i.receivedUSD = hit.header.receivedUSD || 0;
        i.receivedNPR = hit.header.receivedNPR || 0;
      }
    }
    if ((!i.items || !i.items.length) && MANUAL_ITEMS[nk]) i.items = MANUAL_ITEMS[nk];
  }
  // Surface IPCs that exist in the Milestone breakdown but not yet in the EV
  // workbook's list (a freshly-certified IPC added only to the Milestone sheet).
  // Build the summary from that IPC's header row so new IPCs — IPC-13, then
  // IPC-14, … — appear automatically without touching the EV workbook.
  const known = new Set(ev.ipcs.map((i) => norm(i.ipc)));
  for (const [nk, hit] of Object.entries(itemsByIpc)) {
    if (!nk || known.has(nk) || !hit.header) continue;
    const h = hit.header, n = String(nk.match(/\d+/)[0]).padStart(2, '0');
    ev.ipcs.push({
      ipc: 'IPC-' + n, certifiedDate: h.certDate || null, dueDate: h.dueDate || null,
      certifiedLetter: h.certLetter || null, exchangeRate: h.exchangeRate || null,
      netUSD: h.netUSD || 0, netNPR: h.netNPR || 0,
      receivedUSD: h.receivedUSD || 0, receivedNPR: h.receivedNPR || 0,
      status: h.status || '', items: hit.items || [], installments: hit.installments || [],
      detail: h, isAdvance: false,
    });
  }
  return {
    budget: ev.budget, received: ev.received, ipcs: ev.ipcs,
    earnedByCategory: ev.earnedByCategory, advance: ev.advance, retention: ev.retention,
    warnings: ev.warnings,
  };
}

// Claims & Variations register — parsed from the Claim & Variation Log workbook
// (a separate Nutstore file from the finance sources). Drives the Claims panel
// live: the 'Claim Summary' sheet is the complete claim register, 'Variation'
// lists variation notices, and 'T. Claim Amount' carries the headline totals.
function parseClaims(matrices) {
  const warnings = [];
  const summary = matrices['Claim Summary'];
  if (!summary) { warnings.push("Claims workbook: 'Claim Summary' sheet not found"); return { warnings, missing: true }; }
  const num = (v) => (typeof v === 'number' ? v : 0);
  const txt = (v) => (v == null ? '' : String(v).replace(/\s+/g, ' ').trim());

  // Status: the Status column is authoritative; only fall back to Remarks when
  // it is blank (e.g. SoC #1, whose verdict lives in a "Rejected by Engineer"
  // remark). Keep "Not Approved" and "Rejected" distinct — the sheet uses both.
  const map = (s) => {
    if (/not\s*approv/i.test(s)) return 'Not Approved';
    if (/reject/i.test(s)) return 'Rejected';
    if (/approv|receiv|grant|settl/i.test(s)) return 'Approved';
    if (/ongoing|estimat|prepar|review|pending|await/i.test(s)) return 'Under review';
    if (/submit/i.test(s)) return 'Submitted';
    return null;
  };
  const statusOf = (statusCell, remarks) => map(txt(statusCell)) || (txt(statusCell) ? txt(statusCell) : map(txt(remarks))) || 'Under review';

  // The Claim Summary has no contractual-basis column, so infer a short basis
  // from the subject/description keywords.
  const basisOf = (subject, desc) => {
    const s = (subject + ' ' + desc).toLowerCase();
    if (/legislation|excise|duty|tax/.test(s)) return 'Change in legislation';
    if (/interest/.test(s)) return 'Interest on delayed payment';
    if (/suspension|employer.?instruct|instructed|ordered by/.test(s)) return "Employer's instruction";
    if (/relocation|different subsurface|design|invert|enhancement|variation/.test(s)) return 'Site / design change';
    if (/force majeure|landslide|blockage|curfew|insurrection|political|geopolitic|monsoon|flood/.test(s)) return 'Force Majeure';
    if (/prolongation|extension of time|\beot\b/.test(s)) return 'Employer risk event';
    return '';
  };
  const labelOf = (no) => (/^\d+$/.test(no) ? 'SoC #' + no : /provision/i.test(no) ? 'Provisional Sum' : no);

  // Walk the rows, grouping each main claim with the interim sub-rows that
  // follow it (blank Claim No.), summing their amounts into the parent. Cols:
  // 0 Claim No, 2 Letter, 3 Subject, 4 Description, 5/6 USD/NPR, 7 Approved,
  // 10 EoT days, 11 Status, 12 Remarks.
  const grantedOf = (remarks) => { const m = String(remarks).match(/granted\D*(\d+)\s*days?/i); return m ? +m[1] : 0; };
  const claims = [], eot = [];
  let cur = null, socCount = 0, approvedNPR = 0, maxEot = 0, eotGranted = 0;
  for (let i = 1; i < summary.length; i++) {
    const r = summary[i]; if (!r) continue;
    const no = txt(r[0]);
    const subject = txt(r[3]) || txt(r[4]);
    if (/^total/i.test(no)) { cur = null; continue; }
    // An EoT submission — matched by Claim No OR subject, because re-submissions
    // (Supplementary EoT-1, Re-Submission of EoT-01) leave the Claim No blank yet
    // are their own entries, not interim sub-rows of the first EoT.
    const isEot = /\beot\b|extension of time/i.test(no) || /\beot\b|extension of time/i.test(subject);
    if (no || isEot) {
      const rec = {
        no: labelOf(no) || subject.replace(/^(re-)?submission of (application for\s*)?/i, (m, re) => (re ? 'Re-Submission of ' : '')).trim(),
        subject, basis: basisOf(subject, txt(r[4])),
        usd: num(r[5]), npr: num(r[6]), eotDays: num(r[10]) || null,
        status: statusOf(r[11], r[12]), remarks: txt(r[12]), letter: txt(r[2]),
      };
      if (num(r[7]) && /approv|receiv/i.test(txt(r[11]) + ' ' + txt(r[12]))) approvedNPR += num(r[7]);
      if (isEot) {
        if (rec.eotDays) maxEot = Math.max(maxEot, rec.eotDays);
        const gr = grantedOf(rec.remarks); if (gr) eotGranted = Math.max(eotGranted, gr);
        eot.push(rec); cur = rec;
      } else { if (/^\d+$/.test(no)) socCount++; claims.push(rec); cur = rec; }
    } else if (cur) {
      cur.usd += num(r[5]); cur.npr += num(r[6]); // interim breakdown of the current claim
    }
  }

  // Variation notices from the dedicated sheet. Cols: 2 Subject, 3 Reason, 4 Remarks.
  const variations = [];
  const vg = matrices['Variation'];
  if (vg) {
    for (let i = 1; i < vg.length; i++) {
      const r = vg[i]; if (!r) continue;
      const subject = txt(r[2]); if (!subject) continue;
      // col3 (Reason) is a full paragraph — derive a short basis instead.
      variations.push({ desc: subject, basis: basisOf(subject, txt(r[3])), npr: null, status: statusOf('', r[4]) });
    }
  }

  // Headline totals + the big Additional Surge Tunnel value from T. Claim Amount.
  let totalUSD = null, totalNPR = null, surgeNPR = null;
  const tca = matrices['T. Claim Amount'];
  if (tca) {
    for (const r of tca) {
      if (!r) continue;
      const label = txt(r[1]);
      if (/g\.?\s*total/i.test(label)) { totalUSD = num(r[3]) || null; totalNPR = num(r[4]) || null; }
      if (/surge tunnel/i.test(label)) surgeNPR = num(r[4]) || null;
    }
  }
  if (surgeNPR) { const hit = variations.find((v) => /surge|tailrace/i.test(v.desc)); if (hit) hit.npr = surgeNPR / 1e6; }
  if (totalUSD == null && totalNPR == null) {
    totalUSD = [...claims, ...eot].reduce((s, c) => s + c.usd, 0);
    totalNPR = [...claims, ...eot].reduce((s, c) => s + c.npr, 0);
  }

  const toM = (list) => list.map((c) => ({ ...c, usd: c.usd ? c.usd / 1e6 : null, npr: c.npr ? c.npr / 1e6 : null }));
  return {
    warnings,
    totalUSD: totalUSD ? totalUSD / 1e6 : 0, totalNPR: totalNPR ? totalNPR / 1e6 : 0,
    socCount, approvedNPR: approvedNPR / 1e6, eotDays: maxEot || null, eotGranted: eotGranted || null,
    surgeNPR: surgeNPR ? surgeNPR / 1e6 : null,
    claims: toM(claims), eot: toM(eot), variations,
  };
}

// Explosive consumption — parsed from the Daily Explosive Consumption workbook
// (a separate Nutstore file). Aggregates the master record sheet by location ×
// month × source (China / Nepal) for the filterable chart, plus the Procurement
// Summary for a table. Consumption is emulsion explosive in kg.
function parseExplosives(matrices) {
  const warnings = [];
  const grid = matrices['Explosive Record Date and Locat'];
  if (!grid) { warnings.push("Explosives: 'Explosive Record Date and Locat' sheet not found"); return { warnings, missing: true }; }
  const num = (v) => (typeof v === 'number' ? v : 0);
  const iso = (s) => (typeof s === 'number' && s > 30000 && s < 80000
    ? new Date(Math.round((s - 25569) * 86400 * 1000)).toISOString().slice(0, 10) : null);
  const rnd = (v) => Math.round(v * 100) / 100;
  const agg = {}; const locSet = new Set(), monthSet = new Set();
  let totChina = 0, totNepal = 0;
  // Cols: 0 Location/Site, 1 Date (serial), 2 China (kg), 3 Nepal (kg), 4 Total.
  for (let i = 1; i < grid.length; i++) {
    const r = grid[i]; if (!r || r[0] == null) continue;
    const loc = String(r[0]).replace(/\s+/g, ' ').trim(); if (!loc) continue;
    const d = iso(r[1]); if (!d) continue;
    const month = d.slice(0, 7);
    const china = num(r[2]), nepal = num(r[3]);
    if (!china && !nepal) continue;
    const k = loc + '||' + month;
    if (!agg[k]) agg[k] = { loc, month, china: 0, nepal: 0 };
    agg[k].china += china; agg[k].nepal += nepal;
    locSet.add(loc); monthSet.add(month); totChina += china; totNepal += nepal;
  }
  const records = Object.values(agg).map((r) => ({ loc: r.loc, month: r.month, china: rnd(r.china), nepal: rnd(r.nepal) }));

  const proc = matrices['Procurement Summary'];
  let procurement = null;
  if (proc) {
    const hdr = proc.find((r) => r && /source/i.test(String(r[0] || '')));
    if (hdr) {
      const monthCols = [];
      for (let c = 1; c < hdr.length; c++) {
        const v = hdr[c]; if (v == null) continue;
        if (/grand/i.test(String(v))) break;
        const mm = iso(v); if (mm) monthCols.push({ idx: c, month: mm.slice(0, 7) });
      }
      const rows = [];
      for (const r of proc) {
        if (!r || typeof r[0] !== 'string') continue;
        const s = r[0].trim();
        if (!s || /source|grand|procurement/i.test(s)) continue;
        const byMonth = {}; let total = 0;
        for (const mc of monthCols) { const v = num(r[mc.idx]); byMonth[mc.month] = v; total += v; }
        rows.push({ source: s, byMonth, total: rnd(total) });
      }
      procurement = { months: monthCols.map((mc) => mc.month), rows, grandTotal: rnd(rows.reduce((s, r) => s + r.total, 0)) };
    }
  }
  return { warnings, records, locations: [...locSet].sort(), months: [...monthSet].sort(),
    totalChina: Math.round(totChina), totalNepal: Math.round(totNepal), procurement };
}

// Insurance register — parsed from the 'Summary' sheet of the insurance workbook
// (a separate Nutstore file). Each policy carries its validity window and paid
// amount; days-to-expiry is computed on the client from validTill so it's always
// current. Cols: 0 S.N, 1 Description, 2 Policy No, 3 Paid (NPR), 7 Valid From,
// 8 Valid Till, 11 Remarks.
// Insurance workbook. The 'Summary' sheet is now a self-contained policy register:
// S.N. · Description · Policy No. · Paid Amount (NPR) · Invoice Date · Valid From ·
// Valid Till · Total Days · Remaining Days · Remarks, ending in a grand-total row.
// Main policies use whole-number S.N. (1, 2, …); renewals/sub-policies use decimal
// S.N. (3.1, 7.2, …) and are grouped under their parent by the integer part. A row
// with only a description (e.g. "7 Plant and Machinery") is a group label whose real
// policies are its decimal children.
function parseInsurance(matrices) {
  const warnings = [];
  const num = (v) => (typeof v === 'number' ? v : (v == null || v === '' ? 0 : (parseFloat(String(v).replace(/[^0-9.\-]/g, '')) || 0)));
  const iso = (s) => (typeof s === 'number' && s > 30000 && s < 80000
    ? new Date(Math.round((s - 25569) * 86400 * 1000)).toISOString().slice(0, 10)
    : (typeof s === 'string' && /\d{4}-\d\d-\d\d/.test(s) ? s.slice(0, 10) : null));
  const txt = (v) => (v == null ? '' : String(v).replace(/\s+/g, ' ').trim());

  // NEW-FORMAT workbook (…/Insurance/Policy/insurance.xlsx, 2026-09): a clean
  // 4-row 'Summary' (S.N. / Description / Paid Amount), an 'Appr. insurace cost
  // till end' multi-year projection, and numbered detail sheets. Detect it by the
  // Summary having no 'Valid Till' column and route to the dedicated parser.
  const sumSheet = matrices['Summary'];
  if (sumSheet && matrices['Appr. insurace cost till end']
    && !sumSheet.some((r) => r && r.some((c) => /valid till/i.test(txt(c))))) {
    return parseInsuranceV2(matrices, { num, iso, txt });
  }

  const summary = matrices['Summary'];
  if (!summary) { warnings.push("Insurance: 'Summary' sheet not found"); return { warnings, missing: true }; }

  // Locate the header row ("… Valid Till …") and its columns, tolerant of ordering.
  let hi = summary.findIndex((r) => r && r.some((c) => /valid till/i.test(String(c || ''))));
  if (hi < 0) hi = 1;
  const H = summary[hi] || [];
  const col = (re, dflt) => { const i = H.findIndex((c) => re.test(txt(c))); return i >= 0 ? i : dflt; };
  const C = {
    sn: col(/s\.?\s*n/i, 0), desc: col(/description/i, 1), pol: col(/policy no/i, 2),
    paid: col(/paid/i, 3), vf: col(/valid from/i, 5), vt: col(/valid till/i, 6),
    rem: col(/remark|status/i, 9),
  };

  // CAR / Professional Indemnity keep a key-value detail sheet with a transposed
  // installment block. CAR is billed in USD and paid in NPR at a per-installment
  // exchange rate; PI is NPR throughout. Extract the schedule for the drill-down.
  const detailSheetName = (desc) => {
    const d = desc.toLowerCase();
    if (/car\b|contractor'?s all risk/.test(d)) return 'CAR Policy';
    if (/profession|indemnit/.test(d)) return 'Professional Indemnity Insuranc';
    return null;
  };
  const installmentDetail = (g) => {
    if (!Array.isArray(g)) return null;
    const rows = g.filter((r) => Array.isArray(r));
    const find = (re) => rows.find((r) => re.test(txt(r[0])));
    const filled = (r) => (r ? r.slice(1).filter((c) => c != null && String(c).trim() !== '').length : 0);
    const totalRows = rows.filter((r) => /total premium/i.test(txt(r[0])));
    let grand = null, perInst = null;                 // grand = single value; perInst = spread across columns
    for (const r of totalRows) {
      if (filled(r) > 1) { if (!perInst || filled(r) > filled(perInst)) perInst = r; }
      else if (!grand) grand = r;
    }
    if (!grand) grand = totalRows[0] || null;
    const currency = grand && /usd/i.test(txt(grand[0])) ? 'USD' : 'NPR';
    const desc = find(/^description/i), pct = find(/percentage/i),
      paid = find(/paid amount/i), rate = find(/exchange rate/i), status = find(/^status/i);
    const width = Math.max(desc ? desc.length : 0, perInst ? perInst.length : 0, paid ? paid.length : 0);
    const items = [];
    for (let c = 1; c < width; c++) {
      const label = desc ? txt(desc[c]) : '';
      const premium = perInst ? num(perInst[c]) : 0, paidN = paid ? num(paid[c]) : 0;
      if (!label && !premium && !paidN) continue;
      items.push({ label: label || ('#' + c), pct: (pct && pct[c] != null && pct[c] !== '') ? Math.round(num(pct[c]) * 100) : null,
        premium, paidNPR: paidN, rate: (rate && rate[c] != null && rate[c] !== '') ? num(rate[c]) : null,
        status: status ? txt(status[c]) : '' });
    }
    return { type: 'installments', currency, totalPremium: grand ? num(grand[1]) : 0, items };
  };

  // Full insured-item register (P&E(CPM) sheet): policy-group header rows (Qty > 1,
  // or a labelled aggregate) each followed by the individual insured items — every
  // piece of equipment / vehicle with its own insured amount and validity.
  const insuredItems = (g) => {
    if (!Array.isArray(g) || !g.length) return null;
    let hi = g.findIndex((r) => r && r.some((c) => /valid till/i.test(String(c || ''))));
    if (hi < 0) hi = 0;
    const H = g[hi] || [];
    const col = (re, d) => { const i = H.findIndex((c) => re.test(txt(c))); return i >= 0 ? i : d; };
    const C = {
      desc: col(/description/i, 0), model: col(/model|spec/i, 1), pol: col(/policy no/i, 2),
      qty: col(/qty|quantity/i, 3), ins: col(/insured/i, 4), pay: col(/total payment/i, 5),
      vf: col(/valid from/i, 7), vt: col(/valid till/i, 8), rem: col(/remark|status/i, 11),
    };
    const groups = []; let cur = null;
    for (let i = hi + 1; i < g.length; i++) {
      const r = g[i]; if (!r) continue;
      const desc = txt(r[C.desc]);
      if (/^total$/i.test(desc)) break;
      if (!desc) continue;
      const qty = num(r[C.qty]), model = txt(r[C.model]), ins = num(r[C.ins]), pay = num(r[C.pay]),
        vf = iso(r[C.vf]), vt = iso(r[C.vt]), pol = txt(r[C.pol]) || null, status = txt(r[C.rem]) || null;
      // A group header carries a quantity > 1, or a labelled aggregate with no model
      // and no validity of its own (e.g. "Employer & ER's Vehicle", "Others CPM").
      const isGroup = qty > 1 || (!qty && !model && !vf && ins > 0);
      if (isGroup) {
        cur = { name: desc, policyNo: pol, qty: qty || null, insuredNPR: ins, paymentNPR: pay, validFrom: vf, validTill: vt, status, items: [] };
        groups.push(cur);
      } else {
        if (!cur) { cur = { name: desc, policyNo: null, qty: null, insuredNPR: 0, paymentNPR: 0, validFrom: null, validTill: null, status: null, items: [] }; groups.push(cur); }
        cur.items.push({ desc, model, qty: qty || 1, policyNo: pol, insuredNPR: ins, paymentNPR: pay, validFrom: vf, validTill: vt, status });
      }
    }
    // Where a group header has no validity of its own, borrow the latest from its items.
    for (const grp of groups) {
      if (!grp.validTill) { let best = null; for (const it of grp.items) if (it.validTill && (!best || it.validTill > best)) best = it.validTill; grp.validTill = best; }
      if (!grp.status && grp.items.length) grp.status = grp.items[grp.items.length - 1].status;
    }
    return groups.length ? { type: 'insuredItems', groups } : null;
  };

  // Collect rows into groups keyed by the integer part of the S.N.
  const groups = [], gmap = {};
  for (let i = hi + 1; i < summary.length; i++) {
    const r = summary[i]; if (!r) continue;
    const sn = txt(r[C.sn]), desc = txt(r[C.desc]);
    if (/^total$/i.test(desc)) break;               // grand-total row -> stop
    if (!sn && !desc) continue;
    const gk = String(sn).split('.')[0] || sn;
    if (!gmap[gk]) { gmap[gk] = { key: gk, desc: '', rows: [] }; groups.push(gmap[gk]); }
    if (/^\d+$/.test(sn) || !gmap[gk].desc) gmap[gk].desc = desc;   // whole-number row names the group
    const paidNPR = num(r[C.paid]), validFrom = iso(r[C.vf]), validTill = iso(r[C.vt]),
      policyNo = txt(r[C.pol]) || null, status = txt(r[C.rem]) || null;
    // A row with no policy/paid/validity is a pure group label — skip as a data row.
    if (paidNPR || validTill || policyNo) {
      gmap[gk].rows.push({ code: sn, desc, policyNo, paidNPR, validFrom, validTill, status });
    }
  }

  // Classify each S.N. group into an insurance TYPE, then merge groups of the same
  // type into one register entry. The Group-Personal-Accident insured groups
  // (Employer & Engineer, Sinohydro-KSNS JV Manpower, Army, Subcontractor) collapse
  // into a single "GPA" policy, and Plant and Machinery reads as "CPM". CAR and
  // Professional Indemnity keep their own identity.
  const insType = (desc) => {
    const d = desc.toLowerCase();
    if (/car\b|all risk/.test(d)) return { key: 'CAR', name: 'CAR Policy' };
    if (/profession|indemnit/.test(d)) return { key: 'PI', name: desc };
    if (/plant|machinery|cpm|p&e|equipment/.test(d)) return { key: 'CPM', name: 'CPM' };
    if (/employer|engineer|manpower|army|subcontractor|sinohydro|personal accident|\bgpa\b/.test(d)) return { key: 'GPA', name: 'GPA' };
    return { key: desc, name: desc };   // an unrecognised insurance keeps its own name
  };
  const buckets = [], bmap = {};
  for (const grp of groups) {
    if (!grp.rows.length) continue;
    const t = insType(grp.desc);
    if (!bmap[t.key]) { bmap[t.key] = { key: t.key, name: t.name, rows: [] }; buckets.push(bmap[t.key]); }
    // Tag each row with its own description so the drill-down can sub-group by
    // insured group (Army, Subcontractor, …) within the merged policy.
    for (const rr of grp.rows) bmap[t.key].rows.push({ ...rr, group: rr.desc });
  }

  // One register entry per bucket: total paid across its rows, validity from the
  // row with the LATEST valid-till so renewed sets show current coverage.
  const policies = []; let totalPaid = 0;
  for (const b of buckets) {
    // Representative validity: within each insured group take the CURRENT (latest)
    // valid-till, then across groups take the EARLIEST — the soonest date any
    // covered group lapses — so a merged policy still flags its nearest renewal.
    const current = {};
    for (const rr of b.rows) {
      if (!rr.validTill) continue;
      const k = rr.group || '';
      if (!current[k] || rr.validTill > current[k].validTill) current[k] = rr;
    }
    let best = null;
    for (const rr of Object.values(current)) if (!best || rr.validTill < best.validTill) best = rr;
    const paidSum = b.rows.reduce((s, rr) => s + (rr.paidNPR || 0), 0);
    totalPaid += paidSum;
    const distinctPol = [...new Set(b.rows.map((rr) => rr.policyNo).filter(Boolean))];
    // CPM drills into its full insured-item register (every equipment/vehicle with
    // its validity); other multi-row buckets drill into their renewals / insured
    // groups; single policies (CAR, PI) drill into their installment schedule.
    let detail = null, currency = null, premiumUSD = 0;
    if (b.key === 'CPM') {
      detail = insuredItems(matrices['P&E(CPM)']) || { type: 'subpolicies', items: b.rows };
    } else if (b.rows.length > 1) {
      detail = { type: 'subpolicies', items: b.rows };
    } else {
      // CAR / PI: keep the premium figure for the register note, but no installment
      // drill-down — their policy no + validity already sit in the register row.
      const inst = installmentDetail(matrices[detailSheetName(b.name)]);
      if (inst) { currency = inst.currency; if (inst.currency === 'USD') premiumUSD = inst.totalPremium; }
    }
    policies.push({
      sn: String(policies.length + 1), desc: b.name,
      policyNo: distinctPol.length === 1 ? distinctPol[0] : null,
      paidNPR: paidSum, validFrom: best ? best.validFrom : null, validTill: best ? best.validTill : null,
      remarks: best ? best.status : (b.rows[0].status || null),
      currency, premiumUSD, group: b.key, idx: policies.length, detail,
    });
  }
  return { warnings, policies, totalPaidNPR: Math.round(totalPaid * 100) / 100, categories: {} };
}

// Full insured-item register from the P&E(CPM) detail sheet: policy-group header
// rows (Qty > 1, or a labelled aggregate) each followed by every insured piece of
// equipment / vehicle with its own amount and validity. Standalone twin of the
// closure `insuredItems` in parseInsurance, for the V2 layout.
function insuredItemsFrom(g, { num, iso, txt }) {
  if (!Array.isArray(g) || !g.length) return null;
  let hi = g.findIndex((r) => r && r.some((c) => /valid till/i.test(String(c || ''))));
  if (hi < 0) hi = 0;
  const H = g[hi] || [];
  const col = (re, d) => { const i = H.findIndex((c) => re.test(txt(c))); return i >= 0 ? i : d; };
  const C = {
    desc: col(/description/i, 0), model: col(/model|spec/i, 1), pol: col(/policy no/i, 2),
    qty: col(/qty|quantity/i, 3), ins: col(/insured/i, 4), pay: col(/total payment/i, 5),
    vf: col(/valid from/i, 7), vt: col(/valid till/i, 8), rem: col(/remark|status/i, 11),
  };
  const groups = []; let cur = null;
  for (let i = hi + 1; i < g.length; i++) {
    const r = g[i]; if (!r) continue;
    const desc = txt(r[C.desc]); if (/^total$/i.test(desc)) break; if (!desc) continue;
    const qty = num(r[C.qty]), model = txt(r[C.model]), ins = num(r[C.ins]), pay = num(r[C.pay]),
      vf = iso(r[C.vf]), vt = iso(r[C.vt]), pol = txt(r[C.pol]) || null, status = txt(r[C.rem]) || null;
    const isGroup = qty > 1 || (!qty && !model && !vf && ins > 0);
    if (isGroup) {
      cur = { name: desc, policyNo: pol, qty: qty || null, insuredNPR: ins, paymentNPR: pay, validFrom: vf, validTill: vt, status, items: [] };
      groups.push(cur);
    } else {
      if (!cur) { cur = { name: desc, policyNo: null, qty: null, insuredNPR: 0, paymentNPR: 0, validFrom: null, validTill: null, status: null, items: [] }; groups.push(cur); }
      cur.items.push({ desc, model, qty: qty || 1, policyNo: pol, insuredNPR: ins, paymentNPR: pay, validFrom: vf, validTill: vt, status });
    }
  }
  for (const grp of groups) {
    if (!grp.validTill) { let best = null; for (const it of grp.items) if (it.validTill && (!best || it.validTill > best)) best = it.validTill; grp.validTill = best; }
    if (!grp.status && grp.items.length) grp.status = grp.items[grp.items.length - 1].status;
  }
  return groups.length ? { type: 'insuredItems', groups } : null;
}

// Insurance parser for the 2026-09 workbook (…/Insurance/Policy/insurance.xlsx).
// CURRENT paid amounts come from the clean 'Summary' sheet — the 'Appr. insurace
// cost till end' sheet is a multi-year projection that lists every item 4× and so
// over-counts. Validity, policy numbers and drill-downs come from the numbered
// detail sheets (GPA renewal dates from the projection sheet). Output shape is
// identical to parseInsurance so the frontend is unchanged.
function parseInsuranceV2(matrices, { num, iso, txt }) {
  const warnings = [];
  const today = new Date().toISOString().slice(0, 10);
  const insType = (desc) => {
    const d = String(desc).toLowerCase();
    if (/car\b|all risk/.test(d)) return 'CAR';
    if (/profession|indemnit/.test(d)) return 'PI';
    if (/plant|machinery|cpm|p&e|equipment/.test(d)) return 'CPM';
    if (/employer|engineer|manpower|army|subcontractor|sinohydro|personal accident|\bgpa\b/.test(d)) return 'GPA';
    return null;
  };
  const labeled = (sheet, re) => {
    const g = matrices[sheet]; if (!Array.isArray(g)) return null;
    for (const r of g) { if (r && re.test(txt(r[0]))) return r[1]; }
    return null;
  };
  // Pick a group's representative validity: the nearest valid-till still in the
  // future (current coverage); if every period has lapsed, the most recent.
  const pickCurrent = (rows) => {
    let best = null;
    for (const rr of rows) {
      if (!rr.vt) continue;
      if (!best) { best = rr; continue; }
      const bf = best.vt >= today, rf = rr.vt >= today;
      if (rf && bf) best = rr.vt < best.vt ? rr : best;
      else if (rf) best = rr;
      else if (!bf) best = rr.vt > best.vt ? rr : best;
    }
    return best;
  };

  // 1) Current register — Summary (S.N. / Description / Paid Amount).
  const sum = (matrices['Summary'] || []).filter(Array.isArray);
  let hi = sum.findIndex((r) => r.some((c) => /paid amount/i.test(txt(c)))); if (hi < 0) hi = 1;
  const reg = {};
  for (let i = hi + 1; i < sum.length; i++) {
    const r = sum[i]; const desc = txt(r[1]);
    if (/^total$/i.test(txt(r[0])) || /^total$/i.test(desc)) break;
    if (!desc) continue;
    const t = insType(desc); if (!t || reg[t]) continue;
    reg[t] = { desc, paid: num(r[2]) };
  }

  // 2) Validity / policy no / drill-down per type.
  const detailSheet = { CAR: '1.CAR Policy', PI: '2. Professional Indemnity', CPM: '4.P&E(CPM)' };
  const val = {};
  for (const t of ['CAR', 'PI']) {
    const sh = detailSheet[t];
    const usd = num(labeled(sh, /total premium.*usd/i));
    val[t] = {
      policyNo: txt(labeled(sh, /^policy no/i)) || null,
      validFrom: iso(labeled(sh, /^valid from/i)), validTill: iso(labeled(sh, /^valid till/i)),
      remarks: null, currency: (t === 'CAR' && usd) ? 'USD' : 'NPR', premiumUSD: (t === 'CAR' ? (usd || 0) : 0), detail: null,
    };
  }

  // GPA — renewal periods from the projection sheet, per insured group (S.N. 3/4/5).
  {
    const appr = (matrices['Appr. insurace cost till end'] || []).filter(Array.isArray);
    const groups = {}; const gname = {}; let gk = null;
    for (const r of appr) {
      const sn = txt(r[0]); const d = txt(r[1]);
      if (/^total/i.test(sn)) continue;
      const intp = sn.split('.')[0];
      if (/^[0-9]+$/.test(intp)) { gk = intp; if (d) gname[gk] = d; }
      if (!gk || !/^[345]$/.test(gk)) continue;
      const vt = iso(r[6]); const paid = num(r[3]);
      if (!vt && !paid) continue;
      (groups[gk] = groups[gk] || []).push({ vf: iso(r[5]), vt, paid, rem: txt(r[9]) || null, pol: txt(r[2]) || null });
    }
    const cur = [];
    for (const k of Object.keys(groups)) {
      const best = pickCurrent(groups[k]);
      if (best) cur.push({ name: gname[k] || ('Group ' + k), ...best });
    }
    let soon = null;
    for (const c of cur) if (!soon || c.vt < soon.vt) soon = c;
    val.GPA = {
      policyNo: (cur.find((c) => c.pol) || {}).pol || null,
      validFrom: soon ? soon.vf : null, validTill: soon ? soon.vt : null, remarks: soon ? soon.rem : null,
      currency: 'NPR', premiumUSD: 0,
      detail: cur.length ? { type: 'subpolicies', items: cur.map((c) => ({ desc: c.name, group: c.name, policyNo: c.pol, paidNPR: c.paid, validFrom: c.vf, validTill: c.vt, status: c.rem })) } : null,
    };
  }

  // CPM — full insured-item register; headline validity = current coverage.
  {
    const det = insuredItemsFrom(matrices['4.P&E(CPM)'], { num, iso, txt });
    const rows = det ? det.groups.flatMap((g) => g.items.concat([{ vt: g.validTill, vf: g.validFrom, pol: g.policyNo }].map((x) => ({ vt: x.vt, vf: x.vf, pol: x.pol }))))
      .map((it) => ({ vt: it.vt || it.validTill, vf: it.vf || it.validFrom, pol: it.pol || it.policyNo })) : [];
    const best = pickCurrent(rows);
    val.CPM = { policyNo: (rows.find((r) => r.pol) || {}).pol || null, validFrom: best ? best.vf : null, validTill: best ? best.vt : null, remarks: null, currency: 'NPR', premiumUSD: 0, detail: det };
  }

  // 3) Assemble in CAR / PI / GPA / CPM order, paid from Summary.
  const policies = []; let totalPaid = 0;
  for (const t of ['CAR', 'PI', 'GPA', 'CPM']) {
    if (!reg[t]) continue;
    const v = val[t] || {};
    totalPaid += reg[t].paid || 0;
    policies.push({
      sn: String(policies.length + 1), desc: reg[t].desc, policyNo: v.policyNo || null,
      paidNPR: reg[t].paid || 0, validFrom: v.validFrom || null, validTill: v.validTill || null,
      remarks: v.remarks || null, currency: v.currency || null, premiumUSD: v.premiumUSD || 0,
      group: t, idx: policies.length, detail: v.detail || null,
    });
  }
  return { warnings, policies, totalPaidNPR: Math.round(totalPaid * 100) / 100, categories: {} };
}

// Fuel consumption — reads the 'Appended_Table' sheet of the fuel workbook and
// aggregates litres by month × equipment category. Columns are located by header
// text (row 0), tolerant of ordering. Litres rounded to 1 dp.
function parseFuel(matrices) {
  const warnings = [];
  const grid = matrices['Appended_Table'];
  if (!grid || !grid.length) { warnings.push("Fuel: 'Appended_Table' sheet not found"); return { warnings, missing: true }; }
  const num = (v) => (typeof v === 'number' ? v : (parseFloat(v) || 0));
  const rnd = (v) => Math.round(v * 10) / 10;
  const ym = (v) => {
    let d = null;
    if (v instanceof Date) d = v;
    else if (typeof v === 'number' && v > 20000 && v < 80000) d = new Date(Math.round((v - 25569) * 86400 * 1000));
    else if (typeof v === 'string') { const t = Date.parse(v); if (!isNaN(t)) d = new Date(t); }
    return d && !isNaN(d.getTime()) ? d.toISOString().slice(0, 7) : null;
  };
  const hdr = grid[0] || [];
  const findCol = (re) => hdr.findIndex((h) => typeof h === 'string' && re.test(h));
  const dCol = findCol(/date/i);
  const lCol = findCol(/\(l\)/i);
  const cCol = findCol(/category/i);
  if (dCol < 0 || lCol < 0 || cCol < 0) {
    warnings.push('Fuel: expected columns (Date / (L) / Category) not found');
    return { warnings, missing: true };
  }
  const byMonth = {}, catTot = {}, monthSet = new Set();
  let grand = 0;
  for (let i = 1; i < grid.length; i++) {
    const r = grid[i]; if (!r) continue;
    const m = ym(r[dCol]); if (!m) continue;
    const li = num(r[lCol]); if (!li) continue;
    const cat = (r[cCol] == null ? '' : String(r[cCol]).replace(/\s+/g, ' ').trim()) || 'Other';
    (byMonth[m] = byMonth[m] || {});
    byMonth[m][cat] = (byMonth[m][cat] || 0) + li;
    catTot[cat] = (catTot[cat] || 0) + li;
    monthSet.add(m); grand += li;
  }
  for (const m of Object.keys(byMonth)) for (const c of Object.keys(byMonth[m])) byMonth[m][c] = rnd(byMonth[m][c]);
  const categories = Object.keys(catTot).map((name) => ({ name, total: rnd(catTot[name]) })).sort((a, b) => b.total - a.total);
  return { warnings, months: [...monthSet].sort(), categories, byMonth, grandTotal: rnd(grand) };
}

// Claims & Variations register — the 'Claim' + 'Variation' sheets of the Claim &
// Variation Log. Each item is a main row (No. present) carrying its attributes
// plus its first correspondence letter; blank-No. continuation rows each add one
// more correspondence letter. Columns (header on row index 1):
//   0 No · 1 Title · 2 Description · 3 Contract Clause · 4 USD · 5 NPR ·
//   6 Amount(In USD) · 7 Probability(0-1) · 8 Corr Date · 9 Ref No · 10 Letter Title · 11 Status
function parseClaimsRegister(matrices) {
  const warnings = [];
  const txt = (v) => (v == null ? '' : String(v).replace(/\s+/g, ' ').trim());
  const num = (v) => (typeof v === 'number' ? v : (v == null || v === '' ? null : (parseFloat(String(v).replace(/[^0-9.\-]/g, '')) || null)));
  const iso = (v) => {
    if (v == null || v === '') return null;
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    if (typeof v === 'number' && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 86400 * 1000)).toISOString().slice(0, 10);
    const t = Date.parse(String(v)); return isNaN(t) ? txt(v) : new Date(t).toISOString().slice(0, 10);
  };
  // Group each item under a short contractual-basis category (from the clause).
  const basisCat = (clause) => {
    const s = (clause || '').toLowerCase();
    if (/legislation|excise|duty|\btax\b|53\.6|adjustment/.test(s)) return 'Change in Legislation';
    if (/compensation|35\.4|relocation/.test(s)) return 'Compensation Event';
    if (/employer'?s?\s*risk|21\.1|suspension|instruction|political|geopolit|curfew|insurrection/.test(s)) return "Employer's Risk";
    if (/force\s*maj|67\.1|70\.1|rainfall|landslide/.test(s)) return 'Force Majeure';
    if (/variation|\b53\b/.test(s)) return 'Variation';
    return 'Other';
  };
  // Claim / Variation / Potential Variation share a 12–13-col layout (header on
  // row index 1, data from row 2). Main row = No. present (Claim/Variation) or,
  // for Potential Variation where the No. column is blank, Title present; blank
  // rows below add correspondence letters. `byTitle` switches the grouping key.
  const readItems = (name, kind, { byTitle = false } = {}) => {
    const g = matrices[name]; if (!Array.isArray(g)) return [];
    const out = []; let cur = null; let seq = 0;
    for (let i = 2; i < g.length; i++) {
      const r = g[i]; if (!r) continue;
      const no = txt(r[0]), title = txt(r[1]);
      if (byTitle ? title : no) {
        seq++;
        cur = { ref: no || String(seq), kind, title, description: txt(r[2]), basis: txt(r[3]),
          basisCat: basisCat(txt(r[3])), value: num(r[6]),
          prob: (r[7] == null || r[7] === '') ? null : Math.round(num(r[7]) * 100),
          status: txt(r[11]), folder: txt(r[12]) || null, letters: [] };
        out.push(cur);
      }
      if (cur && (r[8] || r[9] || r[10])) cur.letters.push({ date: iso(r[8]), ref: txt(r[9]), title: txt(r[10]) });
    }
    return out;
  };
  // Potential Claim has its own layout (header on row 0, data from row 1) with
  // no value/probability/status: A No · B Title · C Event Summary · D Location ·
  // E Clause · F Letter Ref · G Date · H Description. Correspondence = cols F/G/H.
  const readPotentialClaims = (name) => {
    const g = matrices[name]; if (!Array.isArray(g)) return [];
    const out = []; let cur = null;
    for (let i = 1; i < g.length; i++) {
      const r = g[i]; if (!r) continue;
      const no = txt(r[0]);
      if (no) {
        cur = { ref: no, kind: 'pclaim', title: txt(r[1]), description: txt(r[2]),
          location: txt(r[3]), basis: txt(r[4]), basisCat: basisCat(txt(r[4])),
          value: null, prob: null, status: '', folder: null, letters: [] };
        out.push(cur);
      }
      if (cur && (r[5] || r[6] || r[7])) cur.letters.push({ date: iso(r[6]), ref: txt(r[5]), title: txt(r[7]) });
    }
    return out;
  };
  const claims = readItems('Claim', 'claim');
  const variations = readItems('Variation', 'variation');
  const pvariations = readItems('Potential Variation', 'pvariation', { byTitle: true });
  const pclaims = readPotentialClaims('Potential Claim');
  if (!claims.length && !variations.length && !pclaims.length && !pvariations.length) {
    warnings.push('Claims register: no rows in Claim/Variation/Potential sheets'); return { warnings, missing: true };
  }
  const all = [...claims, ...variations];
  [...all, ...pclaims, ...pvariations].forEach((it) => it.letters.sort((a, b) => String(a.date || '').localeCompare(String(b.date || ''))));
  const sum = (arr, f) => arr.reduce((s, x) => s + (f(x) || 0), 0);
  const byBasisValue = {}, byStatusValue = {}, scatter = []; let hasStatus = false;
  for (const x of all) {
    byBasisValue[x.basisCat] = (byBasisValue[x.basisCat] || 0) + (x.value || 0);
    if (x.status) { hasStatus = true; byStatusValue[x.status] = (byStatusValue[x.status] || 0) + (x.value || 0); }
    if (x.value != null && x.prob != null) scatter.push({ ref: x.ref, value: x.value, prob: x.prob, kind: x.kind });
  }
  const kpis = {
    claimsCount: claims.length, claimsValue: sum(claims, (x) => x.value),
    variationsCount: variations.length, variationsValue: sum(variations, (x) => x.value),
    totalValue: sum(all, (x) => x.value), expectedValue: sum(all, (x) => (x.value || 0) * ((x.prob || 0) / 100)),
    totalLetters: sum(all, (x) => x.letters.length), byBasisValue, byStatusValue, hasStatus, scatter,
    pClaimsCount: pclaims.length, pClaimsLetters: sum(pclaims, (x) => x.letters.length),
    pVariationsCount: pvariations.length, pVariationsValue: sum(pvariations, (x) => x.value),
  };
  return { warnings, claims, variations, pclaims, pvariations, kpis };
}

// Daily Tunnel Construction Progress Chart Summary — the per-workfront excavation
// register. The month sheet (e.g. 'May-2026') lists each Area (POWERHOUSE / ADIT
// WORK / HEADWORK / HRT) as a header row, then one 3-row block per workfront:
//   row 1: Area · Location · Chainage(Start C / End D) · UOM(E) · Design Length(F) ·
//          "No. of Explosive Blasts"(G) · Plan(Start I / End J / Dur K) · Actual(L/M/N)
//   row 2: "Excavated Length [m]"  · qty-upto-prior(O) · qty-this-period(P)
//   row 3: "Cum. Length [m]"       · cum-upto-prior(O) · cum-to-date(P)
// Cumulative excavated = max(cum-prior, cum-to-date) — some rows leave the current
// period blank while the prior cumulative still holds the latest value.
function parseTunnelExcavation(matrices) {
  const warnings = [];
  const num = (v) => (typeof v === 'number' ? v : (v == null || v === '' ? null : (parseFloat(String(v).replace(/[^0-9.\-]/g, '')) || null)));
  const txt = (v) => (v == null ? '' : String(v).replace(/\s+/g, ' ').trim());
  const rnd = (v, d) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);
  const iso = (s) => { const n = num(s); return (n > 30000 && n < 80000) ? new Date(Math.round((n - 25569) * 86400 * 1000)).toISOString().slice(0, 10) : null; };
  // The tunnel workbook is one wide "daily progress" sheet (a Mon-YYYY tab) that
  // ALSO carries the header "TKV-DAILY TUNNEL CONSTRUCTION PROGRESS…" and a
  // "Design Length" column — verify that so we never grab an unrelated month sheet.
  const names = Object.keys(matrices || {});
  const hasTunnel = (g) => g && g.some((r) => r && r.some((c) => /tunnel construction progress|design length/i.test(txt(c))));
  const sheetName = names.find((n) => /^[A-Za-z]{3,9}[-\s]?20\d\d$/.test(String(n).trim()) && hasTunnel(matrices[n]))
    || names.find((n) => hasTunnel(matrices[n]));
  const g = sheetName && matrices[sheetName];
  if (!g || !g.length) { warnings.push('Tunnel excavation: no tunnel sheet found'); return { warnings, missing: true }; }

  // Columns shift as monthly blocks are appended, so resolve the weekly columns by
  // header text. "This Week Progress" holds the latest cumulative + this-week
  // advance; its date lives in the header rows and moves when the team updates it.
  const findCol = (row, re) => (row || []).findIndex((c) => re.test(txt(c)));
  // Locate the column-header row ("Area | Location | Chainage | UOM | Design
  // Length | Descriptions") instead of assuming fixed positions — the team has
  // inserted a leading blank column and Plan/Actual date columns before.
  let hdr = g.findIndex((r) => findCol(r, /^design length/i) >= 0);
  if (hdr < 1) hdr = 1;
  const H = g[hdr] || [];
  const colOf = (re, dflt) => { const j = findCol(H, re); return j >= 0 ? j : dflt; };
  const off = hdr - 1;                                   // header block starts one row above
  const r0 = g[off] || [], r1 = g[off + 1] || [], r2 = g[off + 2] || [];
  const twCol = findCol(r0, /this week progress/i);
  const weekSerial = [r0, r1, r2].map((rr) => num(twCol >= 0 ? rr[twCol] : null)).find((v) => v && v > 40000 && v < 80000);
  const weekDate = weekSerial ? iso(weekSerial) : null;
  const DESIGN = colOf(/^design length/i, 5), LOC = colOf(/^location/i, 1), AREA = colOf(/^area/i, 0);
  const LABEL = colOf(/^description/i, DESIGN + 1), CH = colOf(/^chainage/i, LOC + 1), UOM = colOf(/^uom/i, CH + 2);
  // Monthly "Total in <month>" / "Qty Upto <month>" columns are period sub-totals —
  // exclude them when summing the daily "Excavated Length" row.
  const subtotalCols = new Set();
  r0.forEach((c, j) => { if (/^total in|^qty upto/i.test(txt(c))) subtotalCols.add(j); });
  // Monthly progress: the rightmost "Total in <month>" column is the latest
  // month; its per-face value is that face's advance for the month. Used in
  // place of the (often absent) weekly "This Week Progress" column. The month's
  // date serial sits in the header rows (r2, else r1).
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  let monthCol = -1;
  r0.forEach((c, j) => { if (/^total in/i.test(txt(c)) && j > monthCol) monthCol = j; });
  const monthSerial = monthCol >= 0 ? (num(r2[monthCol]) || num(r1[monthCol])) : null;
  const monthLabel = (monthSerial && monthSerial > 30000 && monthSerial < 80000)
    ? (() => { const d = new Date(Math.round((monthSerial - 25569) * 86400 * 1000)); return MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear(); })()
    : (monthCol >= 0 ? txt(r0[monthCol]).replace(/^total in\s*/i, '').trim() || null : null);
  // Design length may sit in col 5, or (older rows) be left blank with the length
  // implied by the chainage span (End − Start).
  const designOf = (r) => { let d = num(r[DESIGN]); if (d == null) { const s = num(r[CH]), e = num(r[CH + 1]); if (e != null) d = e - (s || 0); } return d; };

  // Daily columns start at the first monthly "Qty Upto" block (after the Plan/Actual dates).
  const dailyStart = subtotalCols.size ? Math.min(...subtotalCols) : LABEL + 8;
  const areas = []; let cur = null;
  for (let i = 0; i < g.length; i++) {
    const r = g[i]; if (!r) continue;
    if (i <= hdr) continue;
    const area = txt(r[AREA]).replace(/\s*\(added[^)]*\)/i, ''), loc = txt(r[LOC]), design = designOf(r);
    // A workfront's first row carries the "No. of Explosive Blast" label; a row
    // with an Area name but no location is an Area header.
    const isFront = loc && (design != null || /blast/i.test(txt(r[LABEL])));
    if (area && !loc && design == null) { cur = { name: area, workfronts: [] }; areas.push(cur); continue; } // Area header
    if (isFront) {                                             // Workfront header
      const uom = txt(r[UOM]) || 'm';
      // Gather the block's "Excavated Length" + "Cum. Length" sub-rows.
      let excRow = null, cumRow = null;
      for (let j = i; j <= i + 3 && j < g.length; j++) {
        const l = txt((g[j] || [])[LABEL]);
        if (/excavated/i.test(l)) excRow = g[j];
        if (/cum/i.test(l)) cumRow = g[j];
        if (j > i && txt((g[j] || [])[LOC])) break;
      }
      // Cumulative = the largest value in the Cum row (the running total). Some
      // sheets leave that row blank while still recording the daily "Excavated
      // Length" deltas, so fall back to the sum of those deltas (skipping the
      // monthly sub-total columns) and take whichever is larger.
      let cumMax = 0, excSum = 0;
      if (cumRow) for (const c of cumRow) { const v = num(c); if (v != null && v > cumMax) cumMax = v; }
      if (excRow) for (let j = dailyStart; j < excRow.length; j++) { if (subtotalCols.has(j)) continue; const v = num(excRow[j]); if (v != null) excSum += v; }
      let cum = Math.max(cumMax, excSum);
      // A completion word is written into the block's cells once a front is done.
      // The team uses "Complete"/"Completed" and "FINISHED" interchangeably (and
      // sometimes mis-spells it "FNISHED"), placed in a far-right summary cell.
      const complete = [r, excRow, cumRow].some((rr) => rr && rr.some((c) => /^(comple|finish|fnish)/i.test(txt(c))));
      const weekAdvance = (excRow && twCol >= 0) ? (num(excRow[twCol]) || 0) : 0;
      const monthAdvance = (excRow && monthCol >= 0) ? (num(excRow[monthCol]) || 0) : 0;
      const done = complete || (design > 0 && cum >= design * 0.9995);
      // Once a front is done, pin the excavated figure to its design length. The
      // daily-log sum can run well past design for multi-pass / volume faces
      // (caverns), which would otherwise show a nonsensical "34427 of 9434".
      if (done) cum = design;
      const pct = design ? (done ? 100 : Math.min(100, Math.round((cum / design) * 1000) / 10)) : 0;
      if (!cur) { cur = { name: 'Tunnels', workfronts: [] }; areas.push(cur); }
      cur.workfronts.push({
        loc, uom, design: rnd(design, 2), excavated: rnd(cum, 2), pct,
        status: done ? 'Complete' : (pct > 0 || (!design && cum > 0)) ? 'In Progress' : 'Not Started',
        weekAdvance: rnd(weekAdvance, 2), monthAdvance: rnd(monthAdvance, 2),
        chStart: rnd(num(r[CH]), 2), chEnd: rnd(num(r[CH + 1]), 2),
      });
    }
  }
  const res = areas.filter((ar) => ar.workfronts.length);
  const all = res.flatMap((ar) => ar.workfronts);
  // Per-workfront weekly advance (this-week metres), busiest first, for the chart.
  const weekly = all.filter((w) => w.weekAdvance > 0)
    .map((w) => ({ loc: w.loc, advance: w.weekAdvance, pct: w.pct }))
    .sort((a, b) => b.advance - a.advance);
  // Per-workfront advance in the latest month, busiest first — the monthly
  // stand-in for weekly progress when the file has no This-Week column.
  // Linear faces only — cavern/headpond volumes (m3) would distort a metres chart.
  const monthly = all.filter((w) => w.monthAdvance > 0 && !/3/.test(w.uom))
    .map((w) => ({ loc: w.loc, advance: w.monthAdvance, pct: w.pct }))
    .sort((a, b) => b.advance - a.advance);
  return {
    warnings, sheet: sheetName, weekDate, weekAdvanceTotal: rnd(weekly.reduce((s, w) => s + w.advance, 0), 2),
    monthLabel, monthAdvanceTotal: rnd(monthly.reduce((s, w) => s + w.advance, 0), 2), monthly,
    areas: res, weekly,
    counts: {
      total: all.length,
      complete: all.filter((w) => w.status === 'Complete').length,
      inProgress: all.filter((w) => w.status === 'In Progress').length,
      notStarted: all.filter((w) => w.status === 'Not Started').length,
    },
  };
}

// B.5 Regular Service & Maintenance — monthly cost recorded per category.
// Source: the workbook's "Pivot Table" sheet, a category (rows) x month (columns)
// matrix of actual cost in NRs. Header layout: a year row (e.g. 2024 / 2025 /
// 2026, with "…Total"/"Grand Total" columns) sitting above a month row (Jan..Dec),
// then one row per category and a final "Grand Total" row. We fold that into a
// clean monthly timeline + per-month category breakdown + all-time totals.
function parseRsm(matrices) {
  const warnings = [];
  const names = Object.keys(matrices || {});
  const sheetName = names.find((n) => /pivot/i.test(n)) || null;
  if (!sheetName) { warnings.push('RSM: Pivot Table sheet not found'); return { warnings, missing: true }; }
  const g = matrices[sheetName];
  if (!g || !g.length) { warnings.push('RSM: Pivot Table empty'); return { warnings, missing: true }; }
  const num = (v) => (typeof v === 'number' ? v : (v == null || v === '' ? null : (parseFloat(String(v).replace(/[^0-9.\-]/g, '')) || null)));
  const txt = (v) => (v == null ? '' : String(v).replace(/\s+/g, ' ').trim());
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  const MNAME = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  let hr = g.findIndex((r) => r && /row labels/i.test(txt(r[0])));
  if (hr < 0) hr = 2;
  const yearRow = g[hr - 1] || [];
  const monRow = g[hr] || [];
  const lastCol = Math.max(yearRow.length, monRow.length);

  // Map data columns to a month (or a whole-year lump like the pre-2025 "2024" col).
  const cols = []; let curYear = null;
  for (let c = 1; c < lastCol; c++) {
    const yl = txt(yearRow[c]);
    if (/total/i.test(yl)) continue;                 // skip "…Total" / "Grand Total" columns
    if (/^\d{4}$/.test(yl)) curYear = parseInt(yl, 10);
    const ml = txt(monRow[c]).toLowerCase().slice(0, 3);
    if (MON[ml] && curYear) { cols.push({ c, year: curYear, month: MON[ml] }); continue; }
    if (/^\d{4}$/.test(yl) && !ml) cols.push({ c, year: parseInt(yl, 10), month: null, lump: true });
  }
  if (!cols.length) { warnings.push('RSM: no month columns found in Pivot Table'); return { warnings, missing: true }; }

  const colKey = (col) => (col.lump ? String(col.year) : `${col.year}-${String(col.month).padStart(2, '0')}`);
  const colLabel = (col) => (col.lump ? String(col.year) : `${MNAME[col.month]} ${col.year}`);

  // Accumulate cost per (category, column). The pivot repeats some categories on
  // two rows with byte-identical monthly values (e.g. Electricity, General
  // Technician) — an artifact the pivot's own Grand Total counts once. Skip any row
  // whose value-vector exactly matches an earlier one so totals match the file.
  const cat = new Map();  // name -> { total, byCol: Map(key->amount) }
  const seen = new Set();
  for (let i = hr + 1; i < g.length; i++) {
    const r = g[i]; if (!r) continue;
    const name = txt(r[0]);
    if (!name || /grand total/i.test(name) || /^\(blank\)/i.test(name)) continue;
    const vec = cols.map((col) => num(r[col.c]) || 0);
    if (!vec.some((v) => v !== 0)) continue;          // empty row
    const sig = vec.join('|');
    if (seen.has(sig)) continue;                      // duplicate row (double-counted otherwise)
    seen.add(sig);
    let e = cat.get(name); if (!e) { e = { total: 0, byCol: new Map() }; cat.set(name, e); }
    cols.forEach((col, idx) => {
      const v = vec[idx]; if (!v) return;
      const k = colKey(col);
      e.byCol.set(k, (e.byCol.get(k) || 0) + v);
      e.total += v;
    });
  }

  const rnd = (v) => Math.round((v || 0) * 100) / 100;
  // Monthly timeline (only columns that actually carry cost), chronological.
  const months = cols.map((col) => {
    const k = colKey(col);
    let total = 0; for (const e of cat.values()) total += (e.byCol.get(k) || 0);
    return { key: k, label: colLabel(col), year: col.year, month: col.month, lump: !!col.lump, total: rnd(total) };
  }).filter((m) => m.total > 0);

  // Per-month category breakdown (descending by amount).
  const byMonth = {};
  for (const m of months) {
    const rows = [];
    for (const [name, e] of cat.entries()) { const a = e.byCol.get(m.key); if (a) rows.push({ category: name, amount: rnd(a) }); }
    rows.sort((a, b) => b.amount - a.amount);
    byMonth[m.key] = rows;
  }

  // All-time category totals.
  const totals = [...cat.entries()].map(([category, e]) => ({ category, amount: rnd(e.total) }))
    .filter((t) => t.amount > 0).sort((a, b) => b.amount - a.amount);
  const grandTotal = rnd(totals.reduce((s, t) => s + t.amount, 0));
  const latest = months.length ? months[months.length - 1] : null;

  return { warnings, sheet: sheetName, months, byMonth, totals, grandTotal, latest: latest ? latest.label : '', latestKey: latest ? latest.key : '' };
}

// NEA electricity billing — monthly cost per meter/location.
// Source: the "Electriciy Details Summary" sheet (one row per consumer-meter ×
// month). We roll it up to a monthly total (Bill Amount, matching the workbook's
// own totals) plus a per-location breakdown, mirroring parseRsm's shape so the UI
// can reuse the month-picker + trend + breakdown pattern.
function parseElectricity(matrices) {
  const warnings = [];
  const names = Object.keys(matrices || {});
  const sheetName = names.find((n) => /electric.*summary|details summary/i.test(n)) || names[0];
  const g = matrices[sheetName];
  if (!g || !g.length) { warnings.push('Electricity: summary sheet not found'); return { warnings, missing: true }; }
  const num = (v) => (typeof v === 'number' ? v : (v == null || v === '' ? null : (parseFloat(String(v).replace(/[^0-9.\-]/g, '')) || null)));
  const txt = (v) => (v == null ? '' : String(v).replace(/\s+/g, ' ').trim());
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  const MNAME = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // Locate the header row and resolve key columns by their labels (resilient to
  // column shifts), falling back to the known fixed positions.
  let hr = g.findIndex((r) => r && /consumer/i.test(txt(r[0])) && r.some((c) => /bill date/i.test(txt(c))));
  if (hr < 0) hr = 1;
  const hdr = (g[hr] || []).map((c) => txt(c).toLowerCase());
  const colBy = (re, fallback) => { const i = hdr.findIndex((h) => re.test(h)); return i >= 0 ? i : fallback; };
  const cLoc = colBy(/^location/, 2);
  const cMonth = hdr.findIndex((h) => h === 'month'); const monthCol = cMonth >= 0 ? cMonth : 6;
  const cBill = colBy(/bill amount/, 31);
  const cTotal = colBy(/total amount/, 28);
  const cUnits = [colBy(/unit\s*peak/, 13), colBy(/unit\s*normal/, 14), colBy(/unit\s*off/, 15)];

  const cell = new Map();   // location -> { total, byCol: Map(key->amount) }
  const monthMeta = new Map(); // key -> { units, meters }
  let rowsUsed = 0;
  for (let i = hr + 1; i < g.length; i++) {
    const r = g[i]; if (!r) continue;
    const loc = txt(r[cLoc]);
    const m = /^([A-Za-z]{3})\s*'?(\d{2})'?/.exec(txt(r[monthCol]));
    if (!loc || !m || !MON[m[1].toLowerCase()]) continue;
    const amt = num(r[cBill]); if (amt == null) continue;   // skip totals/blank rows
    const year = 2000 + parseInt(m[2], 10), month = MON[m[1].toLowerCase()];
    const key = `${year}-${String(month).padStart(2, '0')}`;
    let e = cell.get(loc); if (!e) { e = { total: 0, byCol: new Map() }; cell.set(loc, e); }
    e.byCol.set(key, (e.byCol.get(key) || 0) + amt); e.total += amt;
    const units = cUnits.reduce((s, c) => s + (num(r[c]) || 0), 0);
    const mm = monthMeta.get(key) || { units: 0, meters: 0 };
    mm.units += units; mm.meters += 1; monthMeta.set(key, mm);
    rowsUsed++;
  }
  if (!rowsUsed) { warnings.push('Electricity: no billing rows parsed'); return { warnings, missing: true }; }

  const rnd = (v) => Math.round((v || 0) * 100) / 100;
  const keys = [...new Set([...cell.values()].flatMap((e) => [...e.byCol.keys()]))].sort();
  const label = (k) => { const [y, mo] = k.split('-'); return `${MNAME[+mo]} ${y}`; };
  const months = keys.map((k) => {
    let total = 0; for (const e of cell.values()) total += (e.byCol.get(k) || 0);
    const mm = monthMeta.get(k) || {};
    return { key: k, label: label(k), year: +k.slice(0, 4), month: +k.slice(5, 7), total: rnd(total), units: Math.round(mm.units || 0), meters: mm.meters || 0 };
  });
  const byMonth = {};
  for (const k of keys) {
    const rows = [];
    for (const [loc, e] of cell.entries()) { const a = e.byCol.get(k); if (a) rows.push({ location: loc, amount: rnd(a) }); }
    rows.sort((a, b) => b.amount - a.amount);
    byMonth[k] = rows;
  }
  const locations = [...cell.entries()].map(([location, e]) => ({ location, amount: rnd(e.total) }))
    .filter((t) => t.amount > 0).sort((a, b) => b.amount - a.amount);
  const grandTotal = rnd(locations.reduce((s, t) => s + t.amount, 0));
  const latest = months.length ? months[months.length - 1] : null;
  return {
    warnings, sheet: sheetName, months, byMonth, locations, grandTotal,
    latest: latest ? latest.label : '', latestKey: latest ? latest.key : '', meterCount: cell.size,
  };
}

// Material approvals — the "Summary of Material Approval List" workbook, which is
// really six registers in one file:
//   'Material'           the headline register: material types, each with one or more
//                        submitted products, their source, test scope and approval state.
//                        S.no + Material Type are MERGED cells, present only on a group's
//                        first row, so they are carried forward.
//   'Status of Material' the submission workflow — per category, with transmittal and
//                        review-note letter numbers and dates. Each category carries its
//                        OWN two-row header and the columns move between categories
//                        (Aggregates puts its test ticks two columns right), so columns
//                        are resolved per category from that category's header text.
//   'concrete'/'Shotcrete'/'Grout'  approved mix designs.
//   'Calibration record' instrument calibration, with mixed serial/day-first-text dates.
function parseMaterials(matrices) {
  const warnings = [];
  const txt = (v) => (v == null ? '' : String(v).replace(/\s+/g, ' ').trim());
  // Dates arrive three ways in this workbook: as Excel serials, as day-first text
  // ("18/4/2026", "24/05/2026") and as the literal "N/A".
  const iso = (v) => {
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    if (typeof v === 'number' && v > 20000 && v < 80000) {
      return new Date(Math.round((v - 25569) * 86400 * 1000)).toISOString().slice(0, 10);
    }
    const t = txt(v);
    if (!t || /^n\.?\/?a\.?$/i.test(t) || t === '-') return null;
    let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return `${m[1]}-${String(+m[2]).padStart(2, '0')}-${String(+m[3]).padStart(2, '0')}`;
    m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
    if (m) {                                  // day-first unless that is impossible
      let d = +m[1], mo = +m[2];
      if (d <= 12 && mo > 12) { const s = d; d = mo; mo = s; }
      if (d > 31 || mo > 12) return null;
      return `${m[3]}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return null;
  };
  // One canonical vocabulary for a column that is spelled many ways ("Submitted for
  // appproval", "Send for Approval", "Under Review", …). `state` drives the badges and
  // the tiles; the raw string is kept for display.
  // The 'Status of Material' sheet uses the letter codes its own header defines:
  // "Review Status Approved : A  Approved as Noted: AN  Returned for Resubmission: RR
  //  For Information only: FI".
  const CODES = {
    a: 'Approved', an: 'Approved as noted',
    rr: 'RFC', fi: 'For information',
  };
  // "Send for Approval" and "Submitted for appproval" (sic) are OPPOSITE states and
  // must never share a bucket: the first has not left the Contractor yet, the second
  // is sitting with the Engineer. Who is holding the ball is the point of the panel.
  const norm = (s) => {
    const t = txt(s).toLowerCase();
    if (!t || t === '-') return '';
    if (CODES[t]) return CODES[t];
    if (/reject/.test(t)) return 'Rejected';
    if (/as\s*noted|approved\s*with/.test(t)) return 'Approved as noted';
    if (/^appro/.test(t)) return 'Approved';
    if (/\brfc\b|returned|correction|resubmi/.test(t)) return 'RFC';
    if (/send\s*for/.test(t)) return 'Not submitted';
    if (/under\s*review|submitt?ed/.test(t)) return 'With Engineer';
    return txt(s);
  };
  // Test scope is spelled ten ways for about five ideas ("Chemical & physical",
  // "Chemixal and physical", "Physical and Chemical Test", …) — one label each.
  const testNorm = (s) => {
    const t = txt(s);
    if (!t || t === '-' || /^n\/?a$/i.test(t)) return '';
    const l = t.toLowerCase();
    if (/chem\w*/.test(l) && /phys/.test(l)) return 'Chemical & Physical';
    if (/phys/.test(l)) return 'Physical';
    return t.charAt(0).toUpperCase() + t.slice(1);
  };
  // A letter reference is a short slash-separated code; anything wordier that was
  // typed into a reference column is a note, not a reference.
  const isRef = (s) => !!s && s.split(/\s+/).length <= 3 && /[/\d]/.test(s);
  const LEGEND = [
    ['Approved', 'A'], ['Approved as noted', 'AN'],
    ['Returned for resubmission', 'RR'], ['For information only', 'FI'],
  ];

  const sheet = (re) => {
    const k = Object.keys(matrices).find((n) => re.test(n));
    return k ? matrices[k] : null;
  };
  // Locate a header row by the text it contains, then map column names -> indexes.
  const headerMap = (g, from, re) => {
    for (let i = from; i < Math.min(g.length, from + 8); i++) {
      const r = g[i] || [];
      if (r.some((c) => re.test(txt(c)))) {
        const map = {};
        r.forEach((c, j) => { const t = txt(c); if (t) map[t.toLowerCase()] = j; });
        return { row: i, map };
      }
    }
    return null;
  };
  const col = (map, ...res) => {
    for (const re of res) {
      const k = Object.keys(map).find((h) => re.test(h));
      if (k != null) return map[k];
    }
    return -1;
  };
  const at = (r, i) => (i >= 0 ? txt(r[i]) : '');

  // ---- 'Material' — the headline register -------------------------------------
  const groups = [];
  {
    const g = sheet(/^material$/i) || sheet(/^material/i);
    if (!g) warnings.push("Materials: 'Material' sheet not found");
    else {
      const h = headerMap(g, 0, /material types/i);
      if (!h) warnings.push("Materials: header row not found on 'Material'");
      else {
        const C = {
          sn: col(h.map, /^s\.?\s*no/i), type: col(h.map, /material types/i),
          name: col(h.map, /name of material/i), source: col(h.map, /source/i),
          test: col(h.map, /types of test/i), status: col(h.map, /^status/i),
          ref: col(h.map, /letter ref/i), rem: col(h.map, /remark/i),
        };
        let cur = null;
        for (let i = h.row + 1; i < g.length; i++) {
          const r = g[i]; if (!r) continue;
          const type = at(r, C.type), name = at(r, C.name);
          // A new whole-numbered row opens a group; blank S.no/Type rows continue it.
          if (type) { cur = { sn: at(r, C.sn), type, items: [] }; groups.push(cur); }
          if (!name) continue;                       // blank separator row
          if (!cur) { cur = { sn: '', type: 'Other', items: [] }; groups.push(cur); }
          const rawRef = at(r, C.ref);
          // Two rows have "Under Review" typed into the letter-reference column (their
          // real Status is already set) — keep it as a note, never as a reference.
          const refOk = isRef(rawRef);
          const rawStatus = at(r, C.status) || (refOk ? '' : rawRef);
          const note = !refOk && rawRef && rawRef !== rawStatus ? rawRef : '';
          cur.items.push({
            name, source: at(r, C.source), test: testNorm(at(r, C.test)),
            status: rawStatus, state: norm(rawStatus),
            ref: refOk ? rawRef : '', remarks: [at(r, C.rem), note].filter(Boolean).join(' · '),
          });
        }
      }
    }
  }

  // ---- mix designs -------------------------------------------------------------
  const mixSheet = (re, label) => {
    const g = sheet(re);
    if (!g) { warnings.push(`Materials: '${label}' sheet not found`); return []; }
    const h = headerMap(g, 0, /s\.?\s*n|grade|ratio/i);
    if (!h) return [];
    const C = {
      sn: col(h.map, /^s\.?\s*n/i), grade: col(h.map, /^grade/i, /^ratio/i),
      code: col(h.map, /mix design code/i, /mixing material/i),
      cement: col(h.map, /cement brand/i), source: col(h.map, /source/i),
      ref: col(h.map, /ref/i), status: col(h.map, /^status/i), rem: col(h.map, /remark/i),
    };
    const out = [];
    for (let i = h.row + 1; i < g.length; i++) {
      const r = g[i]; if (!r) continue;
      const grade = at(r, C.grade); if (!grade) continue;
      const st = at(r, C.status);
      out.push({
        sn: at(r, C.sn), grade, code: at(r, C.code), cement: at(r, C.cement),
        source: at(r, C.source), ref: at(r, C.ref),
        status: st, state: norm(st), remarks: at(r, C.rem),
      });
    }
    return out;
  };
  const concrete = mixSheet(/^concrete$/i, 'concrete');
  const shotcrete = mixSheet(/^shotcrete$/i, 'Shotcrete');
  // Grout's columns mean different things (Ratio / mixing material), so name them so.
  const grout = mixSheet(/^grout$/i, 'Grout').map((m) => ({
    sn: m.sn, ratio: m.grade, material: m.code, ref: m.ref,
    status: m.status, state: m.state, remarks: m.remarks,
  }));

  // ---- calibration -------------------------------------------------------------
  const calibration = [];
  {
    const g = sheet(/calibration/i);
    if (!g) warnings.push("Materials: 'Calibration record' sheet not found");
    else {
      const h = headerMap(g, 0, /instrument|machine/i);
      if (h) {
        const C = {
          sn: col(h.map, /^s\.?\s*no/i), name: col(h.map, /instrument|machine/i),
          model: col(h.map, /model/i), serial: col(h.map, /serial/i),
          cur: col(h.map, /current calib/i), next: col(h.map, /next calib/i),
          rem: col(h.map, /remark/i),
        };
        let lastName = '';
        for (let i = h.row + 1; i < g.length; i++) {
          const r = g[i]; if (!r) continue;
          const serial = at(r, C.serial); if (!serial && !at(r, C.name)) continue;
          const name = at(r, C.name) || lastName;   // merged down the Pullout Machine rows
          if (at(r, C.name)) lastName = name;
          calibration.push({
            sn: at(r, C.sn), name, model: at(r, C.model), serial,
            current: iso(r[C.cur]), next: iso(r[C.next]),
            rawNext: at(r, C.next), remarks: at(r, C.rem),
          });
        }
      }
    }
  }

  // ---- 'Status of Material' — the submission workflow ---------------------------
  // Category blocks, each with its own two-row header whose columns shift between
  // categories, so every block is mapped from its own header text.
  const submissions = [];
  {
    const g = sheet(/status of material/i);
    if (!g) warnings.push("Materials: 'Status of Material' sheet not found");
    else {
      let cat = '', C = null;
      const isHeader = (r) => r.some((c) => /^s\.?\s*n$/i.test(txt(c)))
        && r.some((c) => /present status|review status|description of tests/i.test(txt(c)));
      for (let i = 0; i < g.length; i++) {
        const r = g[i] || [];
        const first = txt(r[0]);
        const filled = r.filter((c) => txt(c)).length;
        if (isHeader(r)) {                       // a category's own header row
          const map = {};
          r.forEach((c, j) => { const t = txt(c); if (t) map[t.toLowerCase()] = j; });
          // The sub-header underneath names the letter/date columns.
          const sub = g[i + 1] || [];
          sub.forEach((c, j) => { const t = txt(c); if (t) map[t.toLowerCase()] = j; });
          C = {
            sn: col(map, /^s\.?\s*n$/i), brand: col(map, /name of brand|source of aggregates/i),
            source: col(map, /^source of materials/i), grade: col(map, /grade|types of material|types of aggregates/i),
            product: col(map, /name of product|size of rebar/i),
            // The test ticks are the columns that actually move between categories.
            phys: col(map, /physical req/i), chem: col(map, /chemical/i),
            mtc: col(map, /^mtc$/i), mfr: col(map, /details of manufacturer/i),
            present: col(map, /present status/i), rev: col(map, /revision/i),
            dt: col(map, /letter\/dt no/i), subDate: col(map, /submission date/i),
            rn: col(map, /letter\/rn no/i), recDate: col(map, /received date/i),
            dur: col(map, /review duration/i), review: col(map, /^review status/i),
            rem: col(map, /^remarks/i),
          };
          i++;                                    // skip the sub-header row
          continue;
        }
        // A lone TEXT label in column 0 starts a new category. (Cement and Plain Bar
        // have no header of their own and simply inherit the previous one — `C` holds.)
        if (first && filled <= 1 && !/^\d/.test(first)) { cat = first; continue; }
        if (!C) continue;
        const refs = (label) => {
          const rn = at(r, C.rn);
          return {
            label, dtNo: at(r, C.dt), submitted: iso(r[C.subDate]),
            rnNo: isRef(rn) ? rn : '', received: iso(r[C.recDate]), note: isRef(rn) ? '' : rn,
          };
        };
        // "* Physical Properties" / "* Chemical Properties" rows carry extra
        // transmittals for the item above them — sometimes across blank rows.
        if (!first) {
          const last = submissions[submissions.length - 1];
          const t = refs(at(r, C.source) || at(r, C.brand) || 'Further submission');
          if (last && (t.dtNo || t.rnNo || t.submitted || t.received)) {
            last.refs.push({ ...t, label: t.label.replace(/^\*\s*/, '') });
          }
          continue;
        }
        if (!/^\d/.test(first) || filled <= 1) continue;   // placeholders like "1.5"
        const tick = (i2) => i2 >= 0 && /√|✓|yes|y/i.test(txt(r[i2]));
        const present = at(r, C.present), review = at(r, C.review);
        const main = refs('Submission');
        submissions.push({
          category: cat, sn: first,
          item: at(r, C.brand) || at(r, C.grade) || at(r, C.product),
          source: at(r, C.source), grade: at(r, C.grade), product: at(r, C.product),
          tests: { physical: tick(C.phys), chemical: tick(C.chem), mtc: tick(C.mtc), manufacturer: tick(C.mfr) },
          present, presentState: norm(present), review, reviewState: norm(review),
          state: norm(review || present), revision: at(r, C.rev),
          dtNo: main.dtNo, submitted: main.submitted, rnNo: main.rnNo, received: main.received,
          duration: at(r, C.dur),
          remarks: [at(r, C.rem), main.note].filter(Boolean).join(' · '),
          refs: [],
        });
      }
    }
  }

  // The two sheets are maintained separately and can disagree (e.g. the register may
  // hold an item at RFC while the workflow sheet marks it approved). Surface such
  // disagreements instead of silently trusting one side. Matching is by name stem and
  // deliberately conservative, so an unmatched pair is simply not compared.
  const approvedish = (s) => /^Approved/.test(s || '');
  const conflicts = [], seenConflict = new Set();
  for (const sub of submissions) {
    if (/mix design/i.test(sub.category) || !sub.state) continue;
    const key = sub.item.toLowerCase().trim();
    // An unnamed workflow row (e.g. Rock Bolt Plates) must not match anything —
    // every string starts with ''.
    if (key.length < 5) continue;
    for (const gr of groups) {
      for (const it of gr.items) {
        const nm = it.name.toLowerCase().trim();
        if (nm.length < 5 || !(key.startsWith(nm) || nm.startsWith(key))) continue;
        if (approvedish(it.state) === approvedish(sub.state) || seenConflict.has(nm)) continue;
        seenConflict.add(nm);
        conflicts.push({
          name: it.name, type: gr.type, register: it.status || '—',
          workflow: sub.review || sub.present || '—', remarks: it.remarks || sub.remarks,
        });
      }
    }
  }

  // ---- headline counts ---------------------------------------------------------
  const items = groups.flatMap((gr) => gr.items);
  const mixes = concrete.length + shotcrete.length + grout.length;
  const today = new Date().toISOString().slice(0, 10);
  const soon = new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10);
  const n = (st) => items.filter((it) => it.state === st).length;
  const counts = {
    materials: items.length,
    types: groups.length,
    approved: items.filter((it) => approvedish(it.state)).length,
    asNoted: n('Approved as noted'),
    withEngineer: n('With Engineer'),        // submitted, awaiting the Engineer's review
    rfc: n('RFC'),                           // returned to the Contractor
    notSubmitted: n('Not submitted'),        // not yet sent to the Engineer
    rejected: n('Rejected'),
    mixes,
    instruments: calibration.length,
    calibrationOverdue: calibration.filter((c) => c.next && c.next < today).length,
    calibrationDue: calibration.filter((c) => c.next && c.next >= today && c.next <= soon).length,
    calibrationUndated: calibration.filter((c) => !c.next).length,
  };
  counts.actionContractor = counts.rfc + counts.notSubmitted;
  // Every approved mix design names its cement — worth knowing if it is all one brand.
  const cementBrands = [...new Set([...concrete, ...shotcrete].map((m) => m.cement).filter(Boolean))];
  if (!items.length) warnings.push('Materials: no material rows parsed');
  return {
    warnings, groups, concrete, shotcrete, grout, calibration, submissions,
    conflicts, cementBrands, counts, legend: LEGEND,
  };
}

// NCR register — one flat sheet (NCR no. / Subject / Date / Department / Status /
// Target Closure Date / Location / Description). Columns are located by header text,
// and the status vocabulary ("Open", "Close", "Submitted to Close") is normalised.
function parseNcr(matrices) {
  const warnings = [];
  const txt = (v) => (v == null ? '' : String(v).replace(/\s+/g, ' ').trim());
  const iso = (v) => {
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    if (typeof v === 'number' && v > 20000 && v < 80000) {
      return new Date(Math.round((v - 25569) * 86400 * 1000)).toISOString().slice(0, 10);
    }
    const t = txt(v); const m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    return m ? `${m[1]}-${String(+m[2]).padStart(2, '0')}-${String(+m[3]).padStart(2, '0')}` : null;
  };
  const state = (s) => {
    const t = txt(s).toLowerCase();
    if (!t) return '';
    if (/submitted/.test(t)) return 'Submitted to close';   // with the Engineer to close out
    if (/^clos/.test(t)) return 'Closed';
    if (/^open/.test(t)) return 'Open';
    return txt(s);
  };

  // Any sheet carrying both an "NCR" and a "Status" column header.
  let g = null, hi = -1;
  for (const grid of Object.values(matrices || {})) {
    if (!Array.isArray(grid)) continue;
    const i = grid.findIndex((r) => r && r.some((c) => /^ncr(\s*no\.?)?$/i.test(txt(c))) && r.some((c) => /^status$/i.test(txt(c))));
    if (i >= 0) { g = grid; hi = i; break; }
  }
  if (!g) { warnings.push('NCR: no sheet with NCR/Status columns found'); return { warnings, missing: true }; }

  const H = g[hi] || {};
  const map = {};
  (g[hi] || []).forEach((c, j) => { const t = txt(c); if (t) map[t.toLowerCase()] = j; });
  const col = (re, dflt) => { const k = Object.keys(map).find((h) => re.test(h)); return k == null ? dflt : map[k]; };
  // Closure date: prefer an actual-closure column if the sheet grows one, else the
  // "Target Closure Date" it already has. The heading text travels with it so the
  // table can label the column exactly as the sheet does.
  const closureCol = (() => {
    const k = Object.keys(map).find((h) => /actual.*clos|clos.*date/.test(h) && !/target/.test(h))
      || Object.keys(map).find((h) => /clos/.test(h));
    return k == null ? -1 : map[k];
  })();
  const closureLabel = closureCol >= 0 ? (txt((g[hi] || [])[closureCol]) || 'Closure Date') : 'Closure Date';
  const C = {
    no: col(/^ncr/i, 0), subject: col(/subject|title/i, 1), date: col(/^date/i, 2),
    dept: col(/depart/i, 3), status: col(/^status$/i, 4), closure: closureCol,
    loc: col(/location/i, 6), desc: col(/description/i, 7),
  };
  const at = (r, i) => (i >= 0 ? txt(r[i]) : '');

  const rows = [];
  for (let i = hi + 1; i < g.length; i++) {
    const r = g[i]; if (!r) continue;
    const no = at(r, C.no), subject = at(r, C.subject);
    if (!no || !subject) continue;
    const raw = at(r, C.status);
    rows.push({
      no, subject, date: iso(r[C.date]), department: at(r, C.dept),
      status: raw, state: state(raw), closure: C.closure >= 0 ? iso(r[C.closure]) : null,
      location: at(r, C.loc), description: at(r, C.desc),
    });
  }
  const n = (s) => rows.filter((x) => x.state === s).length;
  if (!rows.length) warnings.push('NCR: no rows parsed');
  // The sheet has a closure-date column but it may be entirely blank; say so, so the
  // table can leave the column out rather than show an empty strip.
  const withClosure = rows.filter((x) => x.closure).length;
  if (C.closure >= 0 && !withClosure) warnings.push(`NCR: the "${closureLabel}" column is empty for every NCR`);
  return {
    warnings, rows, closureLabel, hasClosure: withClosure > 0,
    counts: {
      total: rows.length, open: n('Open'), submitted: n('Submitted to close'),
      closed: n('Closed'), withClosure,
    },
  };
}

// Bank guarantee register — the "Guarantee Summary" sheet of the Guarantees
// workbook (Insurance and Bank Gurantee/Guarantees). One row per Letter of
// Guarantee (a USD and an NPR letter per instrument, plus any amendment/renewal),
// blank rows separating the instruments, ending in a "Total Paid Amount" row.
// Columns are found by their headings; the sheet's "Remaining Days to Expiry" is a
// stale saved value, so days-left is worked out from Validity on the client.
function parseGuarantees(matrices) {
  const warnings = [];
  const txt = (v) => (v == null ? '' : String(v).replace(/\s+/g, ' ').trim());
  const num = (v) => (typeof v === 'number' ? v : (parseFloat(txt(v).replace(/,/g, '')) || 0));
  const iso = (v) => {
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    if (typeof v === 'number' && v > 20000 && v < 80000) {
      return new Date(Math.round((v - 25569) * 86400 * 1000)).toISOString().slice(0, 10);
    }
    const m = txt(v).match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    return m ? `${m[1]}-${String(+m[2]).padStart(2, '0')}-${String(+m[3]).padStart(2, '0')}` : null;
  };

  // The sheet whose header row carries a guarantee-number and a validity column.
  let g = null, hi = -1;
  for (const grid of Object.values(matrices || {})) {
    if (!Array.isArray(grid)) continue;
    const i = grid.findIndex((r) => r && r.some((c) => /gu?a?rr?antee no/i.test(txt(c))) && r.some((c) => /^validity/i.test(txt(c))));
    if (i >= 0) { g = grid; hi = i; break; }
  }
  if (!g) { warnings.push('Guarantees: no sheet with Guarantee No./Validity columns found'); return { warnings, missing: true }; }

  const H = (g[hi] || []).map(txt);
  const find = (re, from = 0) => { for (let j = from; j < H.length; j++) if (re.test(H[j])) return j; return -1; };
  const C = { desc: find(/description/i), amend: find(/amendment/i), lg: find(/letter of gu?a?rr?antee no/i), counter: find(/counter gu?a?rr?antee/i),
    usd: find(/^usd$/i), npr: find(/^npr$/i), valid: find(/^validity/i), rem: find(/remark/i) };
  if (C.desc < 0) C.desc = 0;
  C.issue = find(/issue date/i, C.lg + 1);
  C.counterIssue = C.counter >= 0 ? find(/issue date/i, C.counter + 1) : -1;
  const paidCols = H.map((h, j) => (/^paid amount/i.test(h) ? j : -1)).filter((j) => j >= 0);
  const at = (r, j) => (j >= 0 ? r[j] : null);

  const groups = []; let cur = null, totalPaidUSD = null;
  for (let i = hi + 1; i < g.length; i++) {
    const r = g[i] || [];
    const desc = txt(at(r, C.desc));
    if (/^total/i.test(desc)) { totalPaidUSD = paidCols.reduce((t, j) => t + num(r[j]), 0); break; }
    const lgNo = txt(at(r, C.lg));
    if (!lgNo) { cur = null; continue; }               // blank row closes the instrument
    const type = (desc.match(/\(([^)]+)\)/) || [])[1] || desc || 'Guarantee';
    if (!cur) { cur = { type, rows: [] }; groups.push(cur); }
    const usd = num(at(r, C.usd)), npr = num(at(r, C.npr));
    cur.rows.push({
      lgNo, description: desc, amendment: txt(at(r, C.amend)),
      issueDate: iso(at(r, C.issue)), counterNo: txt(at(r, C.counter)), counterDate: iso(at(r, C.counterIssue)),
      amount: usd || npr || null, currency: usd ? 'USD' : npr ? 'NPR' : '',
      validTill: iso(at(r, C.valid)),
      paidUSD: paidCols.reduce((t, j) => t + num(r[j]), 0) || null,
      remarks: txt(at(r, C.rem)),
    });
  }
  // Number repeated instrument types ("Advance Payment 1", "… 2") so each reads distinctly.
  const seen = {};
  for (const x of groups) seen[x.type] = (seen[x.type] || 0) + 1;
  const k = {};
  for (const x of groups) x.name = seen[x.type] > 1 ? `${x.type} ${(k[x.type] = (k[x.type] || 0) + 1)}` : x.type;
  if (totalPaidUSD == null) totalPaidUSD = groups.reduce((t, x) => t + x.rows.reduce((u, y) => u + (y.paidUSD || 0), 0), 0);
  if (!groups.length) warnings.push('Guarantees: no rows parsed');
  return { warnings, groups, totalPaidUSD };
}

module.exports = { parseTunnel, parseKpis, parseSCurve, parseFinance, parseManpower, parseIpc, parseFinanceDetail, parseClaims, parseExplosives, parseInsurance, parseFuel, parseClaimsRegister, parseTunnelExcavation, parseRsm, parseElectricity, parseMaterials, parseNcr, parseGuarantees };
