"use strict";

/* =========================================================================
   Time Clock dashboard (no build step, no external libraries)
   ========================================================================= */

// ---------- small helpers ----------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const today = () => startOfDay(new Date());
const parseDay = (s) => new Date(`${s}T00:00:00`);
const weekday = (d) => (d.getDay() + 6) % 7; // Mon = 0
const mondayOf = (d) => addDays(startOfDay(d), -weekday(d));
const fmtDay = (s, o = { weekday: "short", month: "short", day: "numeric" }) => parseDay(s).toLocaleDateString(undefined, o);
const toMin = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
const fmtTime = (hhmm) => { if (!hhmm) return "—"; const d = new Date(); d.setHours(...hhmm.split(":").map(Number), 0, 0); return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }); };
const fmtHourShort = (h) => { const hh = ((h + 11) % 12) + 1; return `${hh}${h < 12 || h === 24 ? "a" : "p"}`; };
const fmtDur = (mins) => mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h ${pad(mins % 60)}m`;
const fmtH = (mins, digits = 1) => (mins / 60).toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
const titleCase = (s) => String(s || "").replace(/(^|[\s-])(\p{Ll})/gu, (_, a, b) => a + b.toUpperCase());
const initials = (n) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?";
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const sum = (a, f = (x) => x) => a.reduce((s, x) => s + f(x), 0);
const PUNCH = { 0: "In", 1: "Out", 2: "Break out", 3: "Break in", 4: "OT in", 5: "OT out" };

const nowMin = (now = new Date()) => now.getHours() * 60 + now.getMinutes();
/** Minutes worked on a report day. The server already counts an open shift up to now. */
const liveMinutes = (day) => day.minutes;
const parseTs = (ts) => new Date(ts.replace(" ", "T"));
const SHIFTS = ["Day", "Evening", "Overnight"];
const shiftKey = (s) => (s || "").toLowerCase();
const shiftPill = (s) => s ? `<span class="pill shift ${shiftKey(s)}"><i></i>${s}</span>` : "";
/** "8:25 AM" plus a day hint when the time isn't today. */
function fmtTs(ts, ref = new Date()) {
  if (!ts) return "—";
  const d = parseTs(ts), t = fmtTime(ts.slice(11, 16));
  const diff = Math.round((startOfDay(ref) - startOfDay(d)) / 864e5);
  return diff === 0 ? t : diff === 1 ? `${t} yesterday` : `${t}, ${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
}
const shiftRange = (s) => `${fmtTime(s.in)} – ${s.out ? fmtTime(s.out) + (s.overnight ? " +1" : "") : s.open ? "now" : "?"}`;

// ---------- api ----------
async function api(path, opts = {}) {
  const res = await fetch(path, { credentials: "same-origin", headers: { "Content-Type": "application/json" }, ...opts });
  if (res.status === 401 && path !== "/api/login") { showLogin(); throw new Error("Please sign in again"); }
  if (!res.ok) {
    let msg = res.statusText;
    try { msg = (await res.json()).detail || msg; } catch (_) { /* not json */ }
    throw new Error(typeof msg === "string" ? msg : "Request failed");
  }
  return res.json();
}
let employeesCache = null;
async function getEmployees(force = false) {
  if (!employeesCache || force) employeesCache = await api("/api/employees");
  return employeesCache;
}
const empName = (e) => titleCase(e.display_name || e.device_name || `Employee ${e.user_id}`);

// ---------- toast & tooltip ----------
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => { t.hidden = true; }, 2600);
}
const tip = $("#tooltip");
function placeTip(ev) {
  const gap = 14, r = tip.getBoundingClientRect();
  let x = ev.clientX + gap, y = ev.clientY + gap;
  if (x + r.width > innerWidth - 8) x = ev.clientX - r.width - gap;
  if (y + r.height > innerHeight - 8) y = ev.clientY - r.height - gap;
  tip.style.left = `${Math.max(8, x)}px`; tip.style.top = `${Math.max(8, y)}px`;
}
document.addEventListener("pointerover", (ev) => {
  const el = ev.target.closest?.("[data-tip]");
  if (!el) return;
  tip.innerHTML = el.dataset.tip; tip.hidden = false; placeTip(ev);
});
document.addEventListener("pointermove", (ev) => { if (!tip.hidden && ev.target.closest?.("[data-tip]")) placeTip(ev); });
document.addEventListener("pointerout", (ev) => {
  const el = ev.target.closest?.("[data-tip]");
  if (el && !el.contains(ev.relatedTarget)) tip.hidden = true;
});
addEventListener("scroll", () => { tip.hidden = true; }, { passive: true });

// ---------- theme ----------
const darkMQ = matchMedia("(prefers-color-scheme: dark)");
const effectiveTheme = () => document.documentElement.dataset.theme || (darkMQ.matches ? "dark" : "light");
function syncThemeIcon() { $("#theme use").setAttribute("href", effectiveTheme() === "dark" ? "#i-sun" : "#i-moon"); }
$("#theme").addEventListener("click", () => {
  const next = effectiveTheme() === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem("tc-theme", next); } catch (_) { /* private mode */ }
  syncThemeIcon();
});
darkMQ.addEventListener("change", syncThemeIcon);
syncThemeIcon();

// ---------- charts ----------
let redraws = [];
let resizeT;
addEventListener("resize", () => { clearTimeout(resizeT); resizeT = setTimeout(() => redraws.forEach((f) => f()), 120); });
function mount(el, draw) { const f = () => { el.innerHTML = draw(el.clientWidth || 600); }; f(); redraws.push(f); }

function niceTicks(max, n = 4) {
  const raw = Math.max(max, 1e-9) / n;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((x) => x * p).find((x) => x >= raw);
  const ticks = [0];
  while (ticks.at(-1) < max - 1e-9) ticks.push(+(ticks.at(-1) + step).toFixed(6));
  if (ticks.length < 2) ticks.push(step);
  return ticks;
}
const colPath = (x, y, w, h, r = 4) => {
  if (h <= 0) return "";
  r = Math.min(r, h, w / 2);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
};

/** Column chart. data: [{label, sub, value, tip, strong}] */
function columnChart(data, { height = 230, fmt = (v) => v, aria = "" } = {}) {
  return (W) => {
    const m = { t: 22, r: 4, b: 38, l: 34 }, H = height;
    const max = Math.max(0, ...data.map((d) => d.value));
    const ticks = niceTicks(max || 1), top = ticks.at(-1);
    const y = (v) => m.t + (H - m.t - m.b) * (1 - v / top);
    const band = (W - m.l - m.r) / data.length, bw = Math.min(24, band * 0.6);
    const every = band < 26 ? 2 : 1;
    const maxIdx = data.findIndex((d) => d.value === max && max > 0);
    let s = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="${esc(aria)}">`;
    ticks.forEach((t, i) => {
      s += `<line class="${i ? "gridline" : "baseline"}" x1="${m.l}" x2="${W - m.r}" y1="${y(t)}" y2="${y(t)}"/>`;
      s += `<text class="tick" x="${m.l - 8}" y="${y(t) + 4}" text-anchor="end">${fmt(t)}</text>`;
    });
    data.forEach((d, i) => {
      const cx = m.l + band * (i + 0.5), yv = y(d.value);
      s += `<g class="col" data-tip="${esc(d.tip)}">`;
      s += `<rect class="hover-band" x="${cx - band / 2 + 2}" y="${m.t - 6}" width="${band - 4}" height="${H - m.t - m.b + 6}" rx="6" opacity="0"/>`;
      s += `<path class="bar" d="${colPath(cx - bw / 2, yv, bw, y(0) - yv)}"/>`;
      s += `<rect class="hit" x="${cx - band / 2}" y="0" width="${band}" height="${H}"/></g>`;
      if (i === maxIdx) s += `<text class="val" x="${cx}" y="${yv - 7}" text-anchor="middle">${fmt(d.value)}</text>`;
      if (i % every === 0 || d.strong) {
        s += `<text class="tick${d.strong ? " strong" : ""}" x="${cx}" y="${H - m.b + 16}" text-anchor="middle">${esc(d.label)}</text>`;
        s += `<text class="tick${d.strong ? " strong" : ""}" x="${cx}" y="${H - m.b + 30}" text-anchor="middle">${esc(d.sub)}</text>`;
      }
    });
    return s + "</svg>";
  };
}

/** Weekday × hour heatmap. grid[7][24] counts. */
function heatmap(grid, h0, h1, aria) {
  const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const max = Math.max(1, ...grid.flat());
  const step = (c) => (c ? 1 + Math.floor(((c - 1) / max) * 7) : 0);
  return (W) => {
    const lw = 36, cols = h1 - h0 + 1, cw = (W - lw) / cols, ch = Math.max(20, Math.min(30, cw * 0.95));
    const H = 7 * ch + 24;
    let s = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="${esc(aria)}">`;
    days.forEach((dn, r) => {
      s += `<text class="tick" x="${lw - 8}" y="${r * ch + ch / 2 + 4}" text-anchor="end">${dn}</text>`;
      for (let c = 0; c < cols; c++) {
        const h = h0 + c, n = grid[r][h];
        const t = `<b>${dn} ${fmtHourShort(h)}m–${fmtHourShort(h + 1)}m</b><br>${plural(n, "punch")}`.replace(/punchs/, "punches");
        s += `<rect class="cell" x="${lw + c * cw}" y="${r * ch}" width="${cw}" height="${ch}" rx="5" style="fill:var(--seq-${Math.min(7, step(n))})" data-tip="${esc(t)}"/>`;
      }
    });
    for (let c = 0; c < cols; c++) {
      const h = h0 + c;
      if (h % 3 === 0) s += `<text class="tick" x="${lw + c * cw}" y="${H - 6}" text-anchor="start">${fmtHourShort(h)}</text>`;
    }
    return s + "</svg>";
  };
}

function sparkline(values) {
  const w = 96, h = 30, p = 5, max = Math.max(1, ...values);
  const pts = values.map((v, i) => [p + ((w - 2 * p) * i) / Math.max(1, values.length - 1), h - p - ((h - 2 * p) * v) / max]);
  const d = "M" + pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join("L");
  const [lx, ly] = pts.at(-1);
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" aria-hidden="true"><path class="line" d="${d}"/><circle cx="${lx}" cy="${ly}" r="4"/></svg>`;
}

function chartCard({ title, sub, chartId, table, extra = "" }) {
  return `<section class="card chart-card">
    <div class="card-head"><div><h2>${title}</h2><div class="sub">${sub}</div></div>
      <div class="view-toggle" role="group" aria-label="View">
        <button class="active" data-view="chart" title="Chart" aria-label="Chart view"><svg><use href="#i-chart"/></svg></button>
        <button data-view="table" title="Table" aria-label="Table view"><svg><use href="#i-table"/></svg></button>
      </div></div>
    <div class="card-body"><div class="chart-area"><div class="chart" id="${chartId}"></div>${extra}</div>
      <div class="chart-table table-wrap">${table}</div></div>
  </section>`;
}
function bindToggles(root) {
  $$(".view-toggle", root).forEach((g) => g.addEventListener("click", (ev) => {
    const b = ev.target.closest("button"); if (!b) return;
    $$("button", g).forEach((x) => x.classList.toggle("active", x === b));
    g.closest(".card").classList.toggle("is-table", b.dataset.view === "table");
  }));
}

// ---------- shared UI bits ----------
const skeleton = () => `
  <div class="grid kpis">${'<div class="card kpi"><div class="skeleton" style="height:14px;width:50%"></div><div class="skeleton" style="height:30px;width:40%"></div><div class="skeleton" style="height:12px;width:70%"></div></div>'.repeat(4)}</div>
  <div class="grid two"><div class="card"><div class="skeleton" style="height:280px;margin:18px"></div></div><div class="card"><div class="skeleton" style="height:280px;margin:18px"></div></div></div>`;
const errorBox = (msg) => `<div class="card empty"><svg class="ico"><use href="#i-warn"/></svg><p>${esc(msg)}</p><button class="btn small" onclick="route()">Try again</button></div>`;
const avatar = (name, on) => `<span class="avatar${on ? " in" : ""}" aria-hidden="true">${esc(initials(name))}</span>`;

function kpi({ label, value, unit = "", note = "", delta = "", spark = "" }) {
  return `<div class="card kpi"><div class="kpi-label">${label}</div>
    <div class="kpi-value">${value}${unit ? `<small>${unit}</small>` : ""}</div>
    <div class="kpi-foot"><div>${delta}<div class="kpi-note">${note}</div></div>${spark}</div></div>`;
}

// ---------- views ----------
function showLogin() {
  $("#app-view").classList.add("hidden");
  $("#login-view").classList.remove("hidden");
  $("#password").focus();
}
function showApp() {
  $("#login-view").classList.add("hidden");
  $("#app-view").classList.remove("hidden");
  loadStatus();
  route();
}
$("#login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("#login-error").textContent = "";
  const btn = $("#login-form button"); btn.disabled = true;
  try {
    await api("/api/login", { method: "POST", body: JSON.stringify({ password: $("#password").value }) });
    $("#password").value = "";
    showApp();
  } catch (err) { $("#login-error").textContent = err.message; } finally { btn.disabled = false; }
});
$("#logout").addEventListener("click", async () => { await api("/api/logout", { method: "POST" }).catch(() => {}); employeesCache = null; showLogin(); });

// ---------- sync status ----------
async function loadStatus() {
  const box = $("#sync-status"), title = $(".sync-title", box), sub = $(".sync-sub", box);
  try {
    const { devices } = await api("/api/status");
    if (!devices.length) { box.className = "sync warn"; title.textContent = "Clock not connected"; sub.textContent = "Waiting for first sync"; return; }
    const d = devices.sort((a, b) => b.last_seen.localeCompare(a.last_seen))[0];
    const mins = Math.round((Date.now() - new Date(d.last_seen).getTime()) / 60000);
    const ago = mins < 1 ? "just now" : mins < 60 ? `${mins} min ago` : mins < 1440 ? `${Math.round(mins / 60)} h ago` : `${Math.round(mins / 1440)} d ago`;
    if (d.last_error) { box.className = "sync bad"; title.textContent = "Can't reach clock"; sub.textContent = `Last tried ${ago}`; box.title = d.last_error; }
    else { box.className = `sync ${mins <= 30 ? "ok" : "warn"}`; title.textContent = d.name || "Clock"; sub.textContent = `Synced ${ago}`; box.title = `Serial ${d.device_sn} · firmware ${d.firmware}`; }
  } catch (_) { box.className = "sync"; sub.textContent = "Status unavailable"; }
}

// ---------- router ----------
const routes = {
  overview: { title: "Overview", render: renderOverview },
  live: { title: "Live", render: renderLive },
  shifts: { title: "Shifts", render: renderShifts },
  timesheets: { title: "Timesheets", render: renderTimesheets },
  punches: { title: "Punches", render: renderPunches },
  employees: { title: "Employees", render: renderEmployees },
};
let current = null, renderTok = 0;
async function route() {
  const name = (location.hash.match(/^#\/(\w+)/) || [])[1];
  const r = routes[name] ? name : "overview";
  const view = $("#view");
  $$(".nav a").forEach((a) => a.classList.toggle("active", a.dataset.route === r));
  $("#page-title").textContent = routes[r].title;
  document.title = `${routes[r].title} · Time Clock`;
  $("#page-sub").textContent = new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  if (current !== r) { view.innerHTML = skeleton(); current = r; scrollTo(0, 0); }
  const tok = ++renderTok;
  try {
    await routes[r].render(view, () => tok === renderTok);
  } catch (err) { if (tok === renderTok) view.innerHTML = errorBox(err.message); }
}
addEventListener("hashchange", route);
$("#refresh").addEventListener("click", () => {
  const b = $("#refresh"); b.classList.remove("spin"); void b.offsetWidth; b.classList.add("spin");
  employeesCache = null; loadStatus(); route();
});
setInterval(() => {
  if (document.hidden || $("#app-view").classList.contains("hidden")) return;
  loadStatus();
  if ((current === "overview" || current === "live") && !document.activeElement?.matches("input, select")) route();
}, 60000);

function paint(view, html) { redraws = []; view.innerHTML = html; bindToggles(view); }

/* ---------- Overview ---------- */
async function renderOverview(view, fresh) {
  const t = today(), tIso = iso(t), start = addDays(t, -34);
  const [rep, emps, recent, live] = await Promise.all([
    api(`/api/report?start=${iso(start)}&end=${tIso}`),
    getEmployees(),
    api(`/api/punches?start=${iso(addDays(t, -1))}&end=${tIso}`),
    api("/api/live"),
  ]);
  if (!fresh()) return;
  const now = new Date();

  const byDate = new Map();
  for (let i = 0; i <= 34; i++) { const d = iso(addDays(start, i)); byDate.set(d, { date: d, minutes: 0, people: 0 }); }
  const todayRows = [];
  for (const e of rep.employees) for (const d of e.days) {
    const agg = byDate.get(d.date); if (!agg) continue;
    const m = liveMinutes(d, now);
    agg.minutes += m; agg.people += 1;
    if (d.date === tIso) todayRows.push({ e, d, m });
  }
  const days = [...byDate.values()], last14 = days.slice(-14);
  const inNow = live.employees.filter((e) => e.status === "in").sort((a, b) => a.current.start.localeCompare(b.current.start));
  const byShift = SHIFTS.map((s) => [s, inNow.filter((e) => e.current.shift === s).length]).filter(([, n]) => n);
  const minsToday = sum(todayRows, (r) => r.m);

  const mon = mondayOf(t);
  const range = (a, b) => sum(days.filter((x) => x.date >= iso(a) && x.date <= iso(b)), (x) => x.minutes);
  const wtd = range(mon, t), lwtd = range(addDays(mon, -7), addDays(t, -7));
  const change = lwtd ? (wtd - lwtd) / lwtd : null;
  const cutoff14 = iso(addDays(t, -13));
  const missing = [];
  for (const e of rep.employees) for (const d of e.days) if (d.missing_punch && d.date >= cutoff14) missing.push({ e, d });
  missing.sort((a, b) => b.d.date.localeCompare(a.d.date));

  const weekByEmp = rep.employees
    .map((e) => ({ e, m: sum(e.days.filter((d) => d.date >= iso(mon)), (d) => liveMinutes(d, now)) }))
    .filter((x) => x.m > 0).sort((a, b) => b.m - a.m);

  const heat = Array.from({ length: 7 }, () => Array(25).fill(0));
  const cutoff28 = iso(addDays(t, -27));
  let hMin = 24, hMax = 0;
  for (const e of rep.employees) for (const d of e.days) if (d.date >= cutoff28) {
    for (const s of d.shifts) for (const ts of [s.start, s.end]) {
      if (!ts) continue;
      const dt = parseTs(ts), h = dt.getHours();
      heat[weekday(dt)][h]++; hMin = Math.min(hMin, h); hMax = Math.max(hMax, h);
    }
  }
  if (hMin > hMax) { hMin = 6; hMax = 22; }
  hMin = Math.max(0, Math.min(hMin, 6)); hMax = Math.min(23, Math.max(hMax, hMin + 11));

  const deltaHtml = change === null ? "" :
    `<span class="delta ${change >= 0 ? "up" : "down"}">${change >= 0 ? "▲" : "▼"} ${Math.abs(change * 100).toFixed(0)}%</span> `;

  const dailyTable = `<table><thead><tr><th>Day</th><th class="num">Hours</th><th class="num">People</th></tr></thead><tbody>${
    last14.slice().reverse().map((d) => `<tr><td>${fmtDay(d.date)}</td><td class="num">${fmtH(d.minutes)}</td><td class="num">${d.people}</td></tr>`).join("")}</tbody></table>`;
  const heatTable = `<table><thead><tr><th>Hour</th>${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => `<th class="num">${d}</th>`).join("")}</tr></thead><tbody>${
    Array.from({ length: hMax - hMin + 1 }, (_, i) => hMin + i).map((h) => `<tr><td>${fmtHourShort(h)}m</td>${heat.map((row) => `<td class="num">${row[h] || ""}</td>`).join("")}</tr>`).join("")}</tbody></table>`;

  const maxWeek = weekByEmp[0]?.m || 1;
  paint(view, `
    <div class="grid kpis">
      ${kpi({ label: "On shift now", value: inNow.length, unit: `/ ${emps.length}`,
        note: byShift.length ? byShift.map(([s, n]) => `${s} ${n}`).join(" · ") : "Nobody on the clock", spark: sparkline(last14.map((d) => d.people)) })}
      ${kpi({ label: "Hours today", value: fmtH(minsToday), unit: "h", note: todayRows.length ? `${fmtDur(Math.round(minsToday / todayRows.length))} avg per person` : "No punches yet", spark: sparkline(last14.map((d) => d.minutes)) })}
      ${kpi({ label: "This week", value: fmtH(wtd), unit: "h", delta: deltaHtml, note: change === null ? "Since Monday" : "vs last week, same point" })}
      ${kpi({ label: "Missing punches", value: missing.length, note: "Past 14 days",
        delta: missing.length ? `<span class="pill warn"><svg><use href="#i-warn"/></svg>Needs review</span>` : `<span class="pill in"><svg><use href="#i-check"/></svg>All clear</span>` })}
    </div>

    <div class="grid two">
      ${chartCard({ title: "Hours worked per day", sub: "Last 14 days · all employees", chartId: "c-daily", table: dailyTable })}
      <section class="card">
        <div class="card-head"><div><h2>On shift now</h2><div class="sub">${inNow.length ? `${plural(inNow.length, "person")} on the clock`.replace("persons", "people") : "Nobody right now"}</div></div>
          <a class="btn small ghost" href="#/live">Live board</a></div>
        <div class="card-body flush"><div class="people">${inNow.length ? inNow.map((e) => `
          <div class="person">${avatar(titleCase(e.name), true)}
            <div class="who"><div class="name">${esc(titleCase(e.name))}</div><div class="sub">In since ${fmtTs(e.current.start)}</div></div>
            ${shiftPill(e.current.shift)}
            <div class="right">${fmtDur(e.current.minutes)}<div class="sub">so far</div></div></div>`).join("")
          : `<div class="empty">No one is clocked in.</div>`}</div></div>
      </section>
    </div>

    <div class="grid even">
      <section class="card">
        <div class="card-head"><div><h2>Hours this week</h2><div class="sub">By employee · since ${fmtDay(iso(mon), { weekday: "short", month: "short", day: "numeric" })}</div></div></div>
        <div class="card-body">${weekByEmp.length ? `<div class="hbars">${weekByEmp.map(({ e, m }) => `
          <div class="hbar" data-tip="${esc(`<b>${esc(titleCase(e.name))}</b><br>${fmtH(m, 2)} h this week`)}">
            <div class="n">${esc(titleCase(e.name))}</div>
            <div class="track"><div class="fill" style="width:calc((100% - 52px) * ${(m / maxWeek).toFixed(4)})"></div><span class="v">${fmtH(m)} h</span></div>
          </div>`).join("")}</div>` : `<div class="empty">No hours yet this week.</div>`}</div>
      </section>
      ${chartCard({ title: "When people punch", sub: "Punches by weekday and hour · last 4 weeks", chartId: "c-heat", table: heatTable,
        extra: `<div class="legend-scale">Fewer ${[1, 2, 3, 4, 5, 6, 7].map((i) => `<i style="background:var(--seq-${i})"></i>`).join("")} More</div>` })}
    </div>

    <div class="grid even">
      <section class="card">
        <div class="card-head"><div><h2>Recent punches</h2><div class="sub">Today and yesterday</div></div><a class="btn small ghost" href="#/punches">All punches</a></div>
        <div class="card-body flush"><div class="people feed">${recent.length ? recent.slice(0, 8).map((p) => `
          <div class="person"><span class="time">${fmtTime(p.ts.slice(11, 16))}</span>${avatar(titleCase(p.name))}
            <div class="who"><div class="name">${esc(titleCase(p.name))}</div><div class="sub">${p.ts.slice(0, 10) === tIso ? "Today" : "Yesterday"}</div></div>
            <span class="pill ${p.punch === 0 ? "in" : ""}">${esc(PUNCH[p.punch] ?? "Punch")}</span></div>`).join("")
          : `<div class="empty">No punches today or yesterday.</div>`}</div></div>
      </section>
      <section class="card">
        <div class="card-head"><div><h2>Missing punches</h2><div class="sub">Days with an odd number of punches · past 14 days</div></div><a class="btn small ghost" href="#/timesheets">Timesheets</a></div>
        <div class="card-body flush"><div class="people">${missing.length ? missing.slice(0, 8).map(({ e, d }) => `
          <div class="person">${avatar(titleCase(e.name))}
            <div class="who"><div class="name">${esc(titleCase(e.name))}</div><div class="sub">${fmtDay(d.date)} · ${d.shifts.map(shiftRange).join(", ")}</div></div>
            <span class="pill warn"><svg><use href="#i-warn"/></svg>Missing</span></div>`).join("")
          : `<div class="empty"><span class="pill in"><svg><use href="#i-check"/></svg>No missing punches</span></div>`}</div></div>
      </section>
    </div>`);

  mount($("#c-daily"), columnChart(last14.map((d) => {
    const dt = parseDay(d.date);
    return {
      label: dt.toLocaleDateString(undefined, { weekday: "short" }), sub: String(dt.getDate()), value: d.minutes / 60, strong: d.date === tIso,
      tip: `<b>${esc(fmtDay(d.date, { weekday: "long", month: "short", day: "numeric" }))}</b><br>${fmtH(d.minutes)} h worked<br><span class="t-muted">${plural(d.people, "person")}</span>`.replace("persons", "people"),
    };
  }), { fmt: (v) => `${+v.toFixed(1)}`, aria: "Hours worked per day, last 14 days" }));
  mount($("#c-heat"), heatmap(heat, hMin, hMax, "Punches by weekday and hour"));
}

/* ---------- Live ---------- */
const liveState = { filter: "all", q: "" };
async function renderLive(view, fresh) {
  const [live, emps] = await Promise.all([api("/api/live"), getEmployees()]);
  if (!fresh()) return;
  const disp = new Map(emps.map((e) => [e.user_id, empName(e)]));
  const people = live.employees.map((e) => ({ ...e, id: e.user_id, name: disp.get(e.user_id) || titleCase(e.name) }));
  const counts = { all: people.length, in: 0, done: 0, off: 0 };
  people.forEach((p) => counts[p.status]++);
  const q = liveState.q.trim().toLowerCase();
  const shown = people.filter((p) => (liveState.filter === "all" || p.status === liveState.filter) && (!q || p.name.toLowerCase().includes(q) || p.id === q))
    .sort((a, b) => a.name.localeCompare(b.name));

  const dayStart = today().getTime(), span = 864e5, nowMs = Date.now();
  const timeline = (p) => {
    const segs = p.today.filter((s) => !s.missing).map((s) => {
      const a = Math.max(dayStart, parseTs(s.start).getTime());
      const b = Math.min(dayStart + span, s.end ? parseTs(s.end).getTime() : nowMs);
      return [((a - dayStart) / span) * 100, Math.max(0.6, ((b - a) / span) * 100), s.open ? "open" : ""];
    }).filter(([l, w]) => l < 100 && w > 0);
    if (!segs.length) return "";
    const tipHtml = `<b>Today</b><br>${p.today.map((s) => `${s.shift}: ${shiftRange(s)}`).map(esc).join("<br>")}`;
    return `<div class="timeline" data-tip="${esc(tipHtml)}">${segs.map(([l, w, c]) => `<span class="${c}" style="left:${l.toFixed(2)}%;width:${w.toFixed(2)}%"></span>`).join("")}</div>
      <div class="timeline-axis"><span>12a</span><span>6a</span><span>12p</span><span>6p</span><span>12a</span></div>`;
  };
  const tile = (p) => {
    const last = p.today.filter((s) => !s.missing).at(-1);
    let stats;
    if (p.current) stats = `<div>Shift<b>${p.current.shift}</b></div><div>In since<b>${fmtTs(p.current.start)}</b></div><div style="text-align:right">So far<b>${fmtDur(p.current.minutes)}</b></div>`;
    else if (last) stats = `<div>Shift<b>${last.shift}</b></div><div>Clocked out<b>${fmtTs(last.end)}</b></div><div style="text-align:right">Worked<b>${fmtDur(p.minutes_today)}</b></div>`;
    else stats = `<div>Last punch<b>${p.last_punch ? fmtTs(p.last_punch) : "—"}</b></div>`;
    const pill = p.status === "in" ? `<span class="pill in"><span class="d"></span>In</span>` : p.status === "done" ? `<span class="pill">Done</span>` : `<span class="pill">Not in</span>`;
    return `<div class="card tile">
      <div class="tile-top">${avatar(p.name, p.status === "in")}<div class="who"><div class="name">${esc(p.name)}</div><div class="id">#${esc(p.id)}</div></div>${pill}</div>
      <div class="tile-stats">${stats}</div>${timeline(p)}</div>`;
  };
  const section = (title, list, extra = "") => list.length ? `<div class="section-title">${title}<span class="count">${list.length}</span>${extra}</div><div class="board">${list.map(tile).join("")}</div>` : "";
  const ins = shown.filter((p) => p.status === "in");
  const chip = (k, label) => `<button class="chip${liveState.filter === k ? " active" : ""}" data-filter="${k}">${label} <span class="count">${counts[k]}</span></button>`;

  paint(view, `
    <div class="toolbar">
      <div class="chips" role="group" aria-label="Filter">${chip("all", "Everyone")}${chip("in", "On shift")}${chip("done", "Done today")}${chip("off", "Not in")}</div>
      <div class="spacer"></div>
      <div class="search"><svg><use href="#i-search"/></svg><input id="live-q" type="search" placeholder="Search name or ID" value="${esc(liveState.q)}" aria-label="Search employees"></div>
    </div>
    ${shown.length ? [
      ...SHIFTS.map((s) => section(`${shiftPill(s)} On shift now`, ins.filter((p) => p.current.shift === s))),
      section("Done today", shown.filter((p) => p.status === "done")),
      section("Not in today", shown.filter((p) => p.status === "off")),
    ].join("") : `<div class="card empty">Nobody matches this filter.</div>`}`);

  $$("[data-filter]", view).forEach((b) => b.addEventListener("click", () => { liveState.filter = b.dataset.filter; route(); }));
  const qi = $("#live-q", view);
  qi.addEventListener("input", () => {
    liveState.q = qi.value; const pos = qi.selectionStart;
    route().then(() => { const n = $("#live-q"); if (n) { n.focus(); n.setSelectionRange(pos, pos); } });
  });
}

/* ---------- Timesheets ---------- */
const tsState = { preset: "this-week", start: null, end: null, open: new Set() };
function presetRange(name) {
  const t = today(), mon = mondayOf(t);
  switch (name) {
    case "this-week": return [mon, t];
    case "last-week": return [addDays(mon, -7), addDays(mon, -1)];
    case "last-14": return [addDays(t, -13), t];
    case "this-month": return [new Date(t.getFullYear(), t.getMonth(), 1), t];
    case "last-month": return [new Date(t.getFullYear(), t.getMonth() - 1, 1), new Date(t.getFullYear(), t.getMonth(), 0)];
  }
}
async function renderTimesheets(view, fresh) {
  if (tsState.preset) [tsState.start, tsState.end] = presetRange(tsState.preset).map(iso);
  const { start, end } = tsState;
  const rep = await api(`/api/report?start=${start}&end=${end}`);
  if (!fresh()) return;
  const tIso = iso(today()), now = new Date();
  const rows = rep.employees.map((e) => {
    const mins = sum(e.days, (d) => liveMinutes(d, now));
    const miss = sum(e.days, (d) => d.shifts.filter((s) => s.missing).length);
    return { e, mins, miss };
  }).sort((a, b) => b.mins - a.mins);
  const totalMins = sum(rows, (r) => r.mins), totalMiss = sum(rows, (r) => r.miss), totalDays = sum(rows, (r) => r.e.days.length);
  const shiftCounts = {};
  for (const r of rows) for (const d of r.e.days) for (const s of d.shifts) if (!s.missing) shiftCounts[s.shift] = (shiftCounts[s.shift] || 0) + 1;
  const totalShifts = sum(Object.values(shiftCounts));
  const presets = [["this-week", "This week"], ["last-week", "Last week"], ["last-14", "Last 14 days"], ["this-month", "This month"], ["last-month", "Last month"]];

  paint(view, `
    <div class="toolbar">
      <div class="chips" role="group" aria-label="Date range">${presets.map(([k, l]) => `<button class="chip${tsState.preset === k ? " active" : ""}" data-preset="${k}">${l}</button>`).join("")}</div>
      <div class="spacer"></div>
      <label class="field">From<input type="date" id="ts-start" value="${start}"></label>
      <label class="field">To<input type="date" id="ts-end" value="${end}"></label>
      <button id="ts-go" class="btn">Show</button>
      <a class="btn primary" href="/api/report.csv?start=${start}&end=${end}" download><svg><use href="#i-download"/></svg>Export CSV</a>
    </div>
    <div class="grid kpis">
      ${kpi({ label: "Total hours", value: fmtH(totalMins), unit: "h", note: `${fmtDay(start)} – ${fmtDay(end)}` })}
      ${kpi({ label: "Employees", value: rows.length, note: "With at least one punch" })}
      ${kpi({ label: "Shifts", value: totalShifts, note: totalShifts ? SHIFTS.map((s) => `${s} ${shiftCounts[s] || 0}`).join(" · ") : "—" })}
      ${kpi({ label: "Missing punches", value: totalMiss, note: "Unpaired punch on a past day",
        delta: totalMiss ? `<span class="pill warn"><svg><use href="#i-warn"/></svg>Review</span>` : `<span class="pill in"><svg><use href="#i-check"/></svg>All clear</span>` })}
    </div>
    <section class="card">
      <div class="table-wrap"><table>
        <thead><tr><th>Employee</th><th class="num">Days</th><th class="num">Avg / day</th><th class="num">Missing</th><th class="num">Hours</th></tr></thead>
        <tbody>${rows.length ? rows.map(({ e, mins, miss }) => `
          <tr class="expand${tsState.open.has(e.user_id) ? " open" : ""}" data-emp="${esc(e.user_id)}" tabindex="0" aria-expanded="${tsState.open.has(e.user_id)}">
            <td><div class="name-cell"><svg><use href="#i-chevron"/></svg>${avatar(titleCase(e.name))}<div><div class="name">${esc(titleCase(e.name))}</div><div class="muted" style="font-size:12px">#${esc(e.user_id)}</div></div></div></td>
            <td class="num">${e.days.length}</td>
            <td class="num">${fmtDur(Math.round(mins / Math.max(1, e.days.length)))}</td>
            <td class="num">${miss ? `<span class="pill warn"><svg><use href="#i-warn"/></svg>${miss}</span>` : `<span class="muted">—</span>`}</td>
            <td class="num"><b>${fmtH(mins, 2)}</b></td></tr>
          <tr class="detail${tsState.open.has(e.user_id) ? "" : " hidden"}" data-detail="${esc(e.user_id)}"><td colspan="5"><table>
            <thead><tr><th>Day</th><th>Shift</th><th>In</th><th>Out</th><th class="num">Hours</th></tr></thead>
            <tbody>${e.days.flatMap((d) => d.shifts.map((s) => `<tr><td>${fmtDay(d.date)}</td><td>${shiftPill(s.shift)}</td>
                <td class="punch-times">${fmtTime(s.in)}</td>
                <td class="punch-times">${s.open ? `<span class="pill in"><span class="d"></span>In now</span>` : s.out ? `${fmtTime(s.out)}${s.overnight ? ` <span class="muted">next day</span>` : ""}` : `<span class="pill warn" title="No clock-out found"><svg><use href="#i-warn"/></svg>Missing</span>`}</td>
                <td class="num">${fmtH(s.minutes, 2)}</td></tr>`)).join("")}</tbody></table></td></tr>`).join("")
          : `<tr><td colspan="5" class="empty">No punches in this date range.</td></tr>`}</tbody>
        ${rows.length ? `<tfoot><tr><td>Total</td><td class="num">${totalDays}</td><td></td><td class="num">${totalMiss || ""}</td><td class="num">${fmtH(totalMins, 2)}</td></tr></tfoot>` : ""}
      </table></div>
    </section>`);

  $$("[data-preset]", view).forEach((b) => b.addEventListener("click", () => { tsState.preset = b.dataset.preset; route(); }));
  $("#ts-go", view).addEventListener("click", () => {
    const s = $("#ts-start").value, e = $("#ts-end").value;
    if (!s || !e) return toast("Pick both dates");
    if (e < s) return toast("End date is before start date");
    tsState.preset = null; tsState.start = s; tsState.end = e; route();
  });
  const toggle = (tr) => {
    const id = tr.dataset.emp, open = !tsState.open.has(id);
    open ? tsState.open.add(id) : tsState.open.delete(id);
    tr.classList.toggle("open", open); tr.setAttribute("aria-expanded", open);
    $(`[data-detail="${CSS.escape(id)}"]`, view).classList.toggle("hidden", !open);
  };
  $$("tr.expand", view).forEach((tr) => {
    tr.addEventListener("click", () => toggle(tr));
    tr.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); toggle(tr); } });
  });
}

/* ---------- Shifts (week grid) ---------- */
const shState = { week: 0 }; // 0 = this week, -1 = last week, ...
async function renderShifts(view, fresh) {
  const mon = addDays(mondayOf(today()), shState.week * 7);
  const days = Array.from({ length: 7 }, (_, i) => iso(addDays(mon, i)));
  const [rep, emps] = await Promise.all([api(`/api/report?start=${days[0]}&end=${days[6]}`), getEmployees()]);
  if (!fresh()) return;
  const disp = new Map(emps.map((e) => [e.user_id, empName(e)]));
  const rows = rep.employees.map((e) => ({ e, name: disp.get(e.user_id) || titleCase(e.name), byDay: new Map(e.days.map((d) => [d.date, d])) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const coverage = days.map((d) => {
    const c = { Day: 0, Evening: 0, Overnight: 0 };
    rows.forEach((r) => (r.byDay.get(d)?.shifts || []).forEach((s) => { if (!s.missing) c[s.shift]++; }));
    return c;
  });
  const tIso = iso(today());
  const cell = (d) => !d ? `<span class="muted">—</span>` : d.shifts.map((s) => `
    <div class="sh ${shiftKey(s.shift)}${s.missing ? " miss" : ""}${s.open ? " open" : ""}" data-tip="${esc(`<b>${s.shift} shift</b><br>${shiftRange(s)}<br>${s.missing ? "No clock-out found" : fmtDur(s.minutes) + (s.open ? " so far" : "")}`)}">
      <i></i><span>${s.shift === "Overnight" ? "Night" : s.shift}</span><b>${s.missing ? "?" : fmtH(s.minutes)}</b>
      <small>${fmtTime(s.in)}${s.out ? `–${fmtTime(s.out)}` : s.open ? " · in now" : ""}</small></div>`).join("");

  paint(view, `
    <div class="toolbar">
      <button class="btn" id="wk-prev">‹ Previous</button>
      <div class="week-label"><b>${fmtDay(days[0], { month: "short", day: "numeric" })} – ${fmtDay(days[6], { month: "short", day: "numeric", year: "numeric" })}</b></div>
      <button class="btn" id="wk-next" ${shState.week >= 0 ? "disabled" : ""}>Next ›</button>
      ${shState.week ? `<button class="btn ghost" id="wk-now">This week</button>` : ""}
      <div class="spacer"></div>
      <div class="legend">${SHIFTS.map((s) => `${shiftPill(s)}`).join("")}<span class="muted" style="font-size:12px">Day 5a–12p · Evening 12p–8p · Overnight 8p–5a start</span></div>
    </div>
    <section class="card">
      <div class="table-wrap"><table class="grid-table">
        <thead><tr><th>Employee</th>${days.map((d) => `<th class="${d === tIso ? "today" : ""}">${fmtDay(d, { weekday: "short" })} <span class="muted">${parseDay(d).getDate()}</span></th>`).join("")}<th class="num">Hours</th></tr></thead>
        <tbody>${rows.length ? rows.map((r) => `<tr>
          <td><div class="name-cell">${avatar(r.name)}<div><div class="name">${esc(r.name)}</div><div class="muted" style="font-size:12px">#${esc(r.e.user_id)}</div></div></div></td>
          ${days.map((d) => `<td class="${d === tIso ? "today" : ""}">${cell(r.byDay.get(d))}</td>`).join("")}
          <td class="num"><b>${fmtH(r.e.total_minutes)}</b></td></tr>`).join("")
          : `<tr><td colspan="9" class="empty">No shifts this week.</td></tr>`}</tbody>
        ${rows.length ? `<tfoot><tr><td>Coverage</td>${coverage.map((c, i) => `<td class="${days[i] === tIso ? "today" : ""}"><div class="cov">${SHIFTS.map((s) => `<span class="sh-dot ${shiftKey(s)}" title="${s}"><i></i>${c[s]}</span>`).join("")}</div></td>`).join("")}<td class="num">${fmtH(rep.total_minutes)}</td></tr></tfoot>` : ""}
      </table></div>
    </section>`);
  $("#wk-prev", view).addEventListener("click", () => { shState.week--; route(); });
  $("#wk-next", view).addEventListener("click", () => { if (shState.week < 0) { shState.week++; route(); } });
  $("#wk-now", view)?.addEventListener("click", () => { shState.week = 0; route(); });
}

/* ---------- Punches ---------- */
const pState = { start: null, end: null, user: "", q: "", page: 0 };
const PAGE = 100;
async function renderPunches(view, fresh) {
  if (!pState.start) { pState.start = iso(addDays(today(), -6)); pState.end = iso(today()); }
  const qs = new URLSearchParams({ start: pState.start, end: pState.end });
  if (pState.user) qs.set("user_id", pState.user);
  const [rows, emps] = await Promise.all([api(`/api/punches?${qs}`), getEmployees()]);
  if (!fresh()) return;
  const q = pState.q.trim().toLowerCase();
  const list = q ? rows.filter((r) => titleCase(r.name).toLowerCase().includes(q) || r.user_id === q) : rows;
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  pState.page = Math.min(pState.page, pages - 1);
  const slice = list.slice(pState.page * PAGE, (pState.page + 1) * PAGE);

  paint(view, `
    <div class="toolbar">
      <label class="field">From<input type="date" id="p-start" value="${pState.start}"></label>
      <label class="field">To<input type="date" id="p-end" value="${pState.end}"></label>
      <label class="field">Employee<select id="p-user"><option value="">Everyone</option>${emps.map((e) =>
        `<option value="${esc(e.user_id)}"${e.user_id === pState.user ? " selected" : ""}>${esc(empName(e))}</option>`).join("")}</select></label>
      <button id="p-go" class="btn">Show</button>
      <div class="spacer"></div>
      <div class="search"><svg><use href="#i-search"/></svg><input id="p-q" type="search" placeholder="Filter by name" value="${esc(pState.q)}" aria-label="Filter punches by name"></div>
    </div>
    <section class="card">
      <div class="table-wrap"><table>
        <thead><tr><th>Date</th><th>Time</th><th>Employee</th><th>Type</th></tr></thead>
        <tbody>${slice.length ? slice.map((r) => `<tr>
          <td>${fmtDay(r.ts.slice(0, 10))}</td><td class="punch-times">${fmtTime(r.ts.slice(11, 16))}</td>
          <td><div class="name-cell">${avatar(titleCase(r.name))}<div><div class="name">${esc(titleCase(r.name))}</div><div class="muted" style="font-size:12px">#${esc(r.user_id)}</div></div></div></td>
          <td><span class="pill ${r.punch === 0 ? "in" : ""}">${esc(PUNCH[r.punch] ?? "Punch")}</span></td></tr>`).join("")
          : `<tr><td colspan="4" class="empty">No punches found.</td></tr>`}</tbody>
      </table></div>
      <div class="pager"><span>${list.length.toLocaleString()} punch${list.length === 1 ? "" : "es"}</span>
        ${pages > 1 ? `<span><button class="btn small" id="p-prev" ${pState.page ? "" : "disabled"}>Previous</button>
          &nbsp;Page ${pState.page + 1} of ${pages}&nbsp; <button class="btn small" id="p-next" ${pState.page < pages - 1 ? "" : "disabled"}>Next</button></span>` : ""}</div>
    </section>`);

  $("#p-go", view).addEventListener("click", () => {
    pState.start = $("#p-start").value; pState.end = $("#p-end").value; pState.user = $("#p-user").value; pState.page = 0; route();
  });
  $("#p-user", view).addEventListener("change", () => { pState.user = $("#p-user").value; pState.page = 0; route(); });
  const qi = $("#p-q", view);
  qi.addEventListener("input", () => {
    pState.q = qi.value; pState.page = 0; const pos = qi.selectionStart;
    route().then(() => { const n = $("#p-q"); if (n) { n.focus(); n.setSelectionRange(pos, pos); } });
  });
  $("#p-prev", view)?.addEventListener("click", () => { pState.page--; route(); });
  $("#p-next", view)?.addEventListener("click", () => { pState.page++; route(); });
}

/* ---------- Employees ---------- */
async function renderEmployees(view, fresh) {
  const t = today();
  const [emps, rep] = await Promise.all([getEmployees(true), api(`/api/report?start=${iso(addDays(t, -29))}&end=${iso(t)}`)]);
  if (!fresh()) return;
  const now = new Date();
  const stats = new Map(rep.employees.map((e) => {
    const last = e.days.at(-1);
    return [e.user_id, { mins: sum(e.days, (d) => liveMinutes(d, now)), days: e.days.length, last: last ? `${fmtDay(last.date, { month: "short", day: "numeric" })}, ${fmtTime(last.punches.at(-1))}` : null }];
  }));
  paint(view, `
    <section class="card">
      <div class="card-head"><div><h2>${plural(emps.length, "employee")}</h2>
        <div class="sub">Names come from the clock. Type a dashboard name to show a different one here. The clock itself is not changed.</div></div></div>
      <div class="card-body flush"><div class="table-wrap"><table>
        <thead><tr><th>Employee</th><th>Name on clock</th><th>Dashboard name</th><th class="num">Hours (30 days)</th><th class="num">Days</th><th>Last punch</th></tr></thead>
        <tbody>${emps.length ? emps.map((e) => {
          const s = stats.get(e.user_id) || { mins: 0, days: 0, last: null };
          return `<tr>
            <td><div class="name-cell">${avatar(empName(e))}<div><div class="name">${esc(empName(e))}</div><div class="muted" style="font-size:12px">#${esc(e.user_id)}</div></div></div></td>
            <td class="ink-2">${esc(e.device_name) || '<span class="muted">(no name)</span>'}</td>
            <td><form class="rename" data-id="${esc(e.user_id)}" style="display:flex;gap:6px"><input value="${esc(e.display_name || "")}" placeholder="${esc(titleCase(e.device_name) || "Add a name")}" aria-label="Dashboard name for ${esc(empName(e))}"><button class="btn small">Save</button></form></td>
            <td class="num">${s.mins ? fmtH(s.mins) : '<span class="muted">—</span>'}</td>
            <td class="num">${s.days || '<span class="muted">—</span>'}</td>
            <td class="ink-2">${s.last ? esc(s.last) : '<span class="muted">No punches</span>'}</td></tr>`;
        }).join("") : `<tr><td colspan="6" class="empty">No employees yet. They appear after the first sync.</td></tr>`}</tbody>
      </table></div></div>
    </section>`);
  $$("form.rename", view).forEach((f) => f.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    try {
      await api(`/api/employees/${encodeURIComponent(f.dataset.id)}`, { method: "PUT", body: JSON.stringify({ display_name: $("input", f).value }) });
      employeesCache = null; toast("Saved"); route();
    } catch (err) { toast(err.message); }
  }));
}

// ---------- start ----------
api("/api/me").then(showApp).catch(() => showLogin());
