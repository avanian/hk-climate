// Front-end: fetch the precomputed dataset and draw it with Observable Plot.
// Each chart renders at its container's real pixel width so it fills the card,
// and re-renders on resize (ResizeObserver) or when controls change.

import { computeReference, mean } from "./reference.js";
import { QUADRANTS, crossData, symmetricDomain } from "./cross.js";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
                "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const QUADRANT_COLORS = {
  [QUADRANTS[0]]: "#b2182b",
  [QUADRANTS[1]]: "#ef8a62",
  [QUADRANTS[2]]: "#67a9cf",
  [QUADRANTS[3]]: "#2166ac",
};

const BASE = Date.UTC(2000, 0, 1);
const DAY = 86400000;
const doyDate = (doy) => new Date(BASE + (doy - 1) * DAY);
const monthDay = (date) => `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`;

const el = (id) => document.getElementById(id);

const SERIES = {
  temperature: {
    key: "temperature",
    daily: (data, year) => data.years[year]?.mean,
    annual: (data, year) => data.annual?.[year],
    monthly: (data, year) => data.monthly?.values?.[year],
    range: { low: "min", high: "max" },
    axisLabel: "Temperature (°C)",
    unit: "°C",
    anomalyLabel: "Anomaly (°C)",
    valueFormat: (v) => `${v.toFixed(1)} °C`,
    anomalyFormat: (v) => `${v >= 0 ? "+" : ""}${v.toFixed(2)} °C`,
    heatmapValueFormat: (v) => v.toFixed(1),
    heatmapField: () => state.metric,
    heatmapStep: 5,
    anomalyDomain: [-3, 3],
    stripeDomain: [-2.5, 2.5],
    extremes: {
      counts: "hotDays",
      threshold: "hotThreshold",
      axis: (value) => `Days with max ≥ ${value} °C`,
    },
  },
  humidity: {
    key: "humidity",
    daily: (data, year) => data.years[year]?.humidity,
    annual: (data, year) => data.annualHumidity?.[year],
    monthly: (data, year) => data.monthly?.humidity?.[year],
    axisLabel: "Mean relative humidity (%)",
    unit: "%",
    anomalyLabel: "Anomaly (% RH)",
    valueFormat: (v) => `${Math.round(v)} %`,
    anomalyFormat: (v) => `${v >= 0 ? "+" : ""}${v.toFixed(1)} % RH`,
    heatmapValueFormat: (v) => String(Math.round(v)),
    heatmapField: () => "humidity",
    heatmapStep: 5,
    anomalyDomain: [-10, 10],
    stripeDomain: [-6, 6],
    extremes: {
      counts: "humidDays",
      threshold: "humidThreshold",
      axis: (value) => `Days with mean RH ≥ ${value} %`,
    },
  },
};

const state = {
  data: null,
  minYear: 1884,
  maxYear: 2026,
  fromYear: 1980,
  metric: "mean",
  showRange: true,
  refStart: 1991,
  refEnd: 2020,
  reference: {},
  heatmap: {
    temperature: { start: 1, end: 12 },
    humidity: { start: 1, end: 12 },
  },
};

function linearTrend(xs, ys) {
  const n = xs.length;
  const mx = mean(xs);
  const my = mean(ys);
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i += 1) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
  }
  const slope = sxx ? sxy / sxx : 0;
  return { slope, intercept: my - slope * mx };
}

function yearsInRange() {
  return Object.keys(state.data.years)
    .map(Number)
    .filter((y) => y >= state.fromYear)
    .sort((a, b) => a - b);
}

let crossCache = null;
function crossView() {
  const key = `${state.fromYear}:${state.refStart}:${state.refEnd}:${state.maxYear}`;
  if (crossCache?.key === key) return crossCache;
  crossCache = {
    key,
    ...crossData(
      state.data,
      state.reference.temperature,
      state.reference.humidity,
      state.fromYear,
      state.maxYear,
    ),
  };
  return crossCache;
}

// Decade tick values inside [start, end] — used to thin crowded year axes.
function decadeTicks(start, end) {
  const ticks = [];
  for (let y = Math.ceil(start / 10) * 10; y <= end; y += 10) ticks.push(y);
  return ticks;
}

// --- responsive chart plumbing -------------------------------------------- //

const charts = {};
const lastWidth = {};

function chartWidth(id) {
  const node = el("chart-" + id);
  const cs = getComputedStyle(node);
  const w = node.clientWidth
    - parseFloat(cs.paddingLeft || "0")
    - parseFloat(cs.paddingRight || "0");
  return Math.max(300, Math.round(w || 640));
}

function draw(id) {
  const node = el("chart-" + id);
  if (!node || node.clientWidth === 0) return; // hidden tab
  const w = chartWidth(id);
  lastWidth[id] = w;
  node.replaceChildren(charts[id](w));
}

function watch(id) {
  let raf = 0;
  const ro = new ResizeObserver(([entry]) => {
    const w = Math.round(entry.contentRect.width);
    if (Math.abs(w - (lastWidth[id] ?? 0)) < 2) return;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => draw(id));
  });
  ro.observe(el("chart-" + id));
}

// --- charts ---------------------------------------------------------------- //

function emptyChart(width, height = 120) {
  return Plot.plot({ width, height });
}

function currentChart(series, width) {
  const { data } = state;
  const clim = state.reference[series.key];
  const cur = data.years[state.maxYear];
  const values = series.daily(data, state.maxYear);
  if (!cur || !values || !clim) return emptyChart(width);

  const normal = [];
  for (let i = 0; i < 366; i += 1) {
    const m = clim.mean[i];
    const s = clim.std[i];
    if (m == null || s == null) continue;
    normal.push({
      date: doyDate(i + 1), mean: m,
      lo1: m - s, hi1: m + s, lo2: m - 2 * s, hi2: m + 2 * s,
    });
  }

  const points = [];
  for (let i = 0; i < 366; i += 1) {
    const value = values[i];
    if (value == null) continue;
    const point = { date: doyDate(i + 1), value };
    if (series.range) {
      point.low = cur[series.range.low][i];
      point.high = cur[series.range.high][i];
    }
    points.push(point);
  }

  const marks = [
    Plot.areaY(normal, { x: "date", y1: "lo2", y2: "hi2", fill: "#9aa5b1", fillOpacity: 0.15 }),
    Plot.areaY(normal, { x: "date", y1: "lo1", y2: "hi1", fill: "#9aa5b1", fillOpacity: 0.28 }),
    Plot.lineY(normal, { x: "date", y: "mean", stroke: "#333", strokeWidth: 1 }),
  ];
  if (series.range && state.showRange) {
    marks.push(Plot.areaY(points, { x: "date", y1: "low", y2: "high", fill: "coral", fillOpacity: 0.18 }));
  }
  marks.push(Plot.lineY(points, {
    x: "date", y: "value", stroke: "crimson", strokeWidth: 2.2,
    tip: { format: { x: monthDay, y: series.valueFormat } },
  }));

  return Plot.plot({
    width,
    height: 380,
    marginLeft: 55,
    marginRight: 20,
    x: { label: null, tickFormat: (d) => MONTHS[d.getUTCMonth()] },
    y: { label: series.axisLabel, grid: true },
    marks,
  });
}

function heatmapChart(series, width) {
  const { data } = state;
  const field = series.heatmapField();
  const range = state.heatmap[series.key];
  const ys = yearsInRange().filter((y) =>
    (data.years[y]?.[field] ?? []).some((v) => v != null));
  if (!ys.length) return emptyChart(width);
  const cells = [];

  // Daily values are not anomalies, so map them linearly across the tightest
  // multiples of the step that cover the values shown. A diverging scheme
  // would put the pivot (0) in the middle of the ramp, so force type:"linear"
  // to treat RdYlBu as a plain sequential interpolator. Compute the extent
  // over all months so the colours stay stable while the month slider moves.
  let vmin = Infinity;
  let vmax = -Infinity;
  for (const y of ys) {
    const arr = data.years[y][field] ?? [];
    for (let i = 0; i < arr.length; i += 1) {
      const v = arr[i];
      if (v == null) continue;
      if (v < vmin) vmin = v;
      if (v > vmax) vmax = v;
      const date = doyDate(i + 1);
      const month = date.getUTCMonth() + 1;
      if (month < range.start || month > range.end) continue;
      cells.push({ year: y, date, value: v });
    }
  }
  let lo = Math.floor(vmin / series.heatmapStep) * series.heatmapStep;
  let hi = Math.ceil(vmax / series.heatmapStep) * series.heatmapStep;
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) {
    lo = 0;
    hi = series.heatmapStep;
  }

  return Plot.plot({
    width,
    height: Math.max(340, Math.min(900, ys.length * 9)),
    marginLeft: 55,
    marginRight: 20,
    x: {
      label: null,
      type: "band",
      tickFormat: (d) => (d.getUTCDate() === 1 ? MONTHS[d.getUTCMonth()] : ""),
    },
    y: {
      label: null,
      type: "band",
      ticks: decadeTicks(ys[0], ys.at(-1)),
      tickFormat: (v) => String(v),
    },
    color: {
      type: "linear",
      scheme: "RdYlBu",
      reverse: true,
      domain: [lo, hi],
      legend: true,
      label: series.unit,
    },
    marks: [
      Plot.cell(cells, {
        x: "date", y: "year", fill: "value", inset: 0,
        tip: {
          format: {
            x: monthDay,
            y: (v) => String(v),
            fill: series.heatmapValueFormat,
          },
        },
      }),
    ],
  });
}

function stripesChart(series, width) {
  const { data } = state;
  const clim = state.reference[series.key];
  const years = yearsInRange().filter((y) => series.annual(data, y) != null);
  if (!years.length) return emptyChart(width, 150);
  const base = clim?.annualMean ?? mean(years.map((y) => series.annual(data, y)));
  const currentBase = clim?.partialAnnualMean ?? base;
  const stripes = years.map((y) => ({
    year: y,
    anomaly: series.annual(data, y) - (y === state.maxYear ? currentBase : base),
  }));

  return Plot.plot({
    width,
    height: 150,
    marginLeft: 55,
    marginRight: 20,
    x: { label: null, ticks: decadeTicks(years[0], years.at(-1)) },
    y: { axis: null, domain: [0, 1] },
    color: {
      scheme: "RdBu",
      reverse: true,
      domain: series.stripeDomain,
      legend: true,
      label: series.anomalyLabel,
    },
    marks: [
      Plot.rect(stripes, {
        x1: "year", x2: (d) => d.year + 1, y1: 0, y2: 1, fill: "anomaly",
        title: (d) => `${d.year}: ${series.anomalyFormat(d.anomaly)}`,
      }),
    ],
  });
}

function monthlyChart(series, width) {
  const { data } = state;
  const clim = state.reference[series.key];
  if (!clim) return emptyChart(width, 460);
  const cells = [];
  for (const y of yearsInRange()) {
    const vals = series.monthly(data, y) ?? [];
    for (let m = 0; m < 12; m += 1) {
      const partMonth = y === state.maxYear && clim.period && m + 1 === clim.period.month;
      const normal = partMonth
        ? clim.partialMonthlyNormal[m]
        : clim.monthlyNormal[m];
      if (vals[m] != null && normal != null) {
        cells.push({ month: m + 1, year: y, anomaly: vals[m] - normal });
      }
    }
  }
  if (!cells.length) return emptyChart(width, 460);
  const years = [...new Set(cells.map((d) => d.year))];

  return Plot.plot({
    width,
    height: 460,
    marginLeft: 55,
    marginRight: 20,
    x: { label: null, type: "band", tickFormat: (m) => MONTHS[m - 1] },
    y: {
      label: null,
      type: "band",
      ticks: decadeTicks(years[0], years.at(-1)),
      tickFormat: (v) => String(v),
    },
    color: {
      scheme: "RdBu",
      reverse: true,
      domain: series.anomalyDomain,
      legend: true,
      label: series.anomalyLabel,
    },
    marks: [
      Plot.cell(cells, {
        x: "month", y: "year", fill: "anomaly", inset: 0,
        tip: {
          format: {
            x: (m) => MONTHS[m - 1],
            y: (v) => String(v),
            fill: series.anomalyFormat,
          },
        },
      }),
    ],
  });
}

function extremesChart(series, width) {
  const { data } = state;
  const counts = data[series.extremes.counts] ?? {};
  const years = yearsInRange().filter((y) => counts[y] != null);
  if (!years.length) return emptyChart(width, 340);
  const values = years.map((y) => ({ year: y, count: counts[y] }));
  const { slope, intercept } = linearTrend(years, values.map((d) => d.count));
  const trend = years.map((y) => ({ year: y, count: intercept + slope * y }));
  const threshold = data.meta[series.extremes.threshold];

  return Plot.plot({
    width,
    height: 340,
    marginLeft: 55,
    marginRight: 20,
    x: {
      label: "Year",
      type: "band",
      ticks: decadeTicks(years[0], years.at(-1)),
      tickFormat: (v) => String(v),
    },
    y: { label: series.extremes.axis(threshold), grid: true },
    color: { scheme: "viridis", legend: true, label: "Year" },
    marks: [
      Plot.barY(values, { x: "year", y: "count", fill: "year", tip: true }),
      Plot.lineY(trend, { x: "year", y: "count", stroke: "crimson", strokeWidth: 2, strokeDasharray: "5,4" }),
    ],
  });
}

function anomalyTitle(d, monthLabel) {
  return `${d.year} ${monthLabel}: ` +
    `${d.temp >= 0 ? "+" : ""}${d.temp.toFixed(1)} °C, ` +
    `${d.humidity >= 0 ? "+" : ""}${d.humidity.toFixed(1)} % RH`;
}

function crossMonthlyChart(width) {
  const { monthly } = crossView();
  if (!monthly.length) return emptyChart(width, 640);
  const latest = state.maxYear;
  const rows = monthly.map((d) => {
    const index = d.month - 1;
    return {
      ...d,
      monthLabel: MONTHS[index],
      column: (index % 4) + 1,
      row: Math.floor(index / 4) + 1,
      kind: d.year === latest ? "Latest year" : "Earlier years",
    };
  });
  rows.sort((a, b) =>
    Number(a.kind === "Latest year") - Number(b.kind === "Latest year"));
  const monthFacets = MONTHS.map((monthLabel, index) => ({
    monthLabel,
    column: (index % 4) + 1,
    row: Math.floor(index / 4) + 1,
  }));
  const tempDomain = symmetricDomain(monthly.map((d) => d.temp), 1);
  const humidityDomain = symmetricDomain(monthly.map((d) => d.humidity), 5);
  const plotWidth = Math.max(640, width);

  return Plot.plot({
    width: plotWidth,
    height: 640,
    marginLeft: 55,
    marginRight: 30,
    facet: { marginRight: 10, marginBottom: 10 },
    fx: { domain: [1, 2, 3, 4], axis: null },
    fy: { domain: [1, 2, 3], axis: null },
    x: { label: "Temperature anomaly (°C)", domain: tempDomain, grid: true },
    y: { label: "Humidity anomaly (% RH)", domain: humidityDomain, grid: true },
    color: {
      domain: ["Earlier years", "Latest year"],
      range: ["#9aa5b1", "crimson"],
      legend: true,
      label: null,
    },
    marks: [
      Plot.ruleX(monthFacets, { fx: "column", fy: "row", x: 0, stroke: "#dbe4ee" }),
      Plot.ruleY(monthFacets, { fx: "column", fy: "row", y: 0, stroke: "#dbe4ee" }),
      Plot.dot(rows, {
        fx: "column",
        fy: "row",
        x: "temp",
        y: "humidity",
        fill: "kind",
        r: (d) => (d.kind === "Latest year" ? 3.5 : 1.6),
        fillOpacity: (d) => (d.kind === "Latest year" ? 1 : 0.45),
        title: (d) => anomalyTitle(d, d.monthLabel),
      }),
      Plot.text(monthFacets, {
        fx: "column",
        fy: "row",
        text: "monthLabel",
        frameAnchor: "top-left",
        dx: 6,
        dy: 6,
        fill: "#333",
        fontSize: 10,
      }),
    ],
  });
}

function crossPhaseChart(width) {
  const { monthly } = crossView();
  if (!monthly.length) return emptyChart(width, 460);
  const latest = monthly
    .filter((d) => d.year === state.maxYear)
    .map((d) => ({ ...d, monthLabel: MONTHS[d.month - 1] }));
  const earlier = monthly.filter((d) => d.year !== state.maxYear);
  const tempDomain = symmetricDomain(monthly.map((d) => d.temp), 1);
  const humidityDomain = symmetricDomain(monthly.map((d) => d.humidity), 5);

  return Plot.plot({
    width,
    height: 460,
    marginLeft: 55,
    marginRight: 30,
    x: { label: "Temperature anomaly (°C)", domain: tempDomain, grid: true },
    y: { label: "Humidity anomaly (% RH)", domain: humidityDomain, grid: true },
    marks: [
      Plot.ruleX([0], { stroke: "#dbe4ee", strokeDasharray: "4,4" }),
      Plot.ruleY([0], { stroke: "#dbe4ee", strokeDasharray: "4,4" }),
      Plot.line(earlier, {
        x: "temp", y: "humidity", z: "year",
        stroke: "#9aa5b1", strokeWidth: 0.7, strokeOpacity: 0.3,
      }),
      Plot.line(latest, { x: "temp", y: "humidity", stroke: "crimson", strokeWidth: 2.2 }),
      Plot.dot(latest, {
        x: "temp", y: "humidity", fill: "crimson", r: 3,
        title: (d) => anomalyTitle(d, d.monthLabel),
      }),
      Plot.text(latest.filter((d) => d.month % 3 === 1), {
        x: "temp", y: "humidity", text: "monthLabel",
        dx: 6, dy: -5, fill: "crimson", fontSize: 9,
      }),
    ],
  });
}

function crossDensityChart(width) {
  const { daily, monthly } = crossView();
  if (!daily.length) return emptyChart(width, 460);
  const latest = monthly
    .filter((d) => d.year === state.maxYear)
    .map((d) => ({ ...d, monthLabel: MONTHS[d.month - 1] }));
  const tempDomain = symmetricDomain(daily.map((d) => d.temp), 1);
  const humidityDomain = symmetricDomain(daily.map((d) => d.humidity), 5);

  return Plot.plot({
    width,
    height: 460,
    marginLeft: 55,
    marginRight: 30,
    x: { label: "Temperature anomaly (°C)", domain: tempDomain, grid: true },
    y: { label: "Humidity anomaly (% RH)", domain: humidityDomain, grid: true },
    color: { scheme: "Blues", legend: true, label: "Days" },
    marks: [
      Plot.ruleX([0], { stroke: "#dbe4ee", strokeDasharray: "4,4" }),
      Plot.ruleY([0], { stroke: "#dbe4ee", strokeDasharray: "4,4" }),
      Plot.dot(daily, Plot.hexbin({ fill: "count" }, {
        x: "temp", y: "humidity", binWidth: 14, tip: true,
      })),
      Plot.line(latest, { x: "temp", y: "humidity", stroke: "crimson", strokeWidth: 2.2 }),
      Plot.dot(latest, {
        x: "temp", y: "humidity", fill: "crimson", r: 3,
        title: (d) => anomalyTitle(d, d.monthLabel),
      }),
      Plot.text(latest.filter((d) => d.month % 3 === 1), {
        x: "temp", y: "humidity", text: "monthLabel",
        dx: 6, dy: -5, fill: "crimson", fontSize: 9,
      }),
    ],
  });
}

function crossQuadrantsChart(width) {
  const { quadrantRows } = crossView();
  if (!quadrantRows.length) return emptyChart(width, 360);
  const years = [...new Set(quadrantRows.map((d) => d.year))];

  return Plot.plot({
    width,
    height: 360,
    marginLeft: 55,
    marginRight: 30,
    x: {
      label: null,
      type: "band",
      ticks: decadeTicks(years[0], years.at(-1)),
      tickFormat: (v) => String(v),
    },
    y: { label: "Share of days (%)", percent: true, grid: true },
    color: {
      domain: QUADRANTS,
      range: QUADRANTS.map((q) => QUADRANT_COLORS[q]),
      legend: true,
      label: null,
    },
    marks: [
      Plot.barY(quadrantRows, {
        x: "year", y: "count", fill: "quadrant", offset: "normalize",
        title: (d) => `${d.year}: ${d.count} days (${d.quadrant})`,
      }),
    ],
  });
}

for (const series of Object.values(SERIES)) {
  charts[`${series.key}-current`] = (width) => currentChart(series, width);
  charts[`${series.key}-stripes`] = (width) => stripesChart(series, width);
  charts[`${series.key}-monthly`] = (width) => monthlyChart(series, width);
  charts[`${series.key}-heatmap`] = (width) => heatmapChart(series, width);
  charts[`${series.key}-extremes`] = (width) => extremesChart(series, width);
}

charts["cross-monthly"] = (width) => crossMonthlyChart(width);
charts["cross-phase"] = (width) => crossPhaseChart(width);
charts["cross-density"] = (width) => crossDensityChart(width);
charts["cross-quadrants"] = (width) => crossQuadrantsChart(width);

// --- controls -------------------------------------------------------------- //

function updateRefText() {
  const period = `${state.refStart}–${state.refEnd}`;
  el("temperature-current-title").textContent =
    `Latest year vs the ${period} normal`;
  el("temperature-monthly-title").textContent =
    `Monthly temperature anomaly vs ${period}`;
  el("humidity-current-title").textContent =
    `Latest year vs the ${period} normal`;
  el("humidity-monthly-title").textContent =
    `Monthly humidity anomaly vs ${period}`;
  el("ref-note").innerHTML =
    `Normals and anomalies use <strong>${period}</strong>.`;
}

function updateRefFill() {
  const lo = state.minYear;
  const hi = state.maxYear;
  const span = Math.max(1, hi - lo);
  const a = Number(el("ref-start").value);
  const b = Number(el("ref-end").value);
  const left = ((a - lo) / span) * 100;
  const right = ((b - lo) / span) * 100;
  const fill = el("ref-fill");
  fill.style.left = `${left}%`;
  fill.style.width = `${Math.max(0, right - left)}%`;
}

function updateHeatmapFill(seriesKey) {
  const { start, end } = state.heatmap[seriesKey];
  const span = 11;
  const fill = el(`hm-fill-${seriesKey}`);
  fill.style.left = `${((start - 1) / span) * 100}%`;
  fill.style.width = `${Math.max(0, ((end - start) / span) * 100)}%`;
}

function updateHeatmapText(seriesKey) {
  const { start, end } = state.heatmap[seriesKey];
  el(`hm-out-${seriesKey}`).textContent =
    start === end ? MONTHS[start - 1] : `${MONTHS[start - 1]}–${MONTHS[end - 1]}`;
}

function clampYear(v) {
  return Math.max(state.minYear, Math.min(state.maxYear, Math.round(Number(v))));
}

function applyReference(start, end) {
  let s = clampYear(start);
  let e = clampYear(end);
  if (s > e) [s, e] = [e, s];

  state.refStart = s;
  state.refEnd = e;
  for (const series of Object.values(SERIES)) {
    state.reference[series.key] = computeReference(state.data, s, e, series);
  }

  el("ref-start").value = String(s);
  el("ref-end").value = String(e);
  el("ref-out").textContent = `${s}–${e}`;
  updateRefFill();
  updateRefText();
  for (const series of Object.values(SERIES)) {
    draw(`${series.key}-current`);
    draw(`${series.key}-stripes`);
    draw(`${series.key}-monthly`);
  }
  for (const id of ["cross-monthly", "cross-phase", "cross-density", "cross-quadrants"]) {
    draw(id);
  }
}

let refTimer = 0;
function scheduleReference() {
  clearTimeout(refTimer);
  refTimer = setTimeout(
    () => applyReference(el("ref-start").value, el("ref-end").value),
    150,
  );
}

function onRefInput(which) {
  let a = Number(el("ref-start").value);
  let b = Number(el("ref-end").value);
  if (which === "start" && a > b) { a = b; el("ref-start").value = String(a); }
  if (which === "end" && b < a) { b = a; el("ref-end").value = String(b); }
  el("ref-out").textContent = `${a}–${b}`;
  updateRefFill();
  scheduleReference();
}

const heatmapTimers = {};
function scheduleHeatmap(seriesKey) {
  clearTimeout(heatmapTimers[seriesKey]);
  heatmapTimers[seriesKey] = setTimeout(() => draw(`${seriesKey}-heatmap`), 120);
}

function onHeatmapInput(seriesKey, which) {
  const range = state.heatmap[seriesKey];
  let a = Number(el(`hm-start-${seriesKey}`).value);
  let b = Number(el(`hm-end-${seriesKey}`).value);
  if (which === "start" && a > b) { a = b; el(`hm-start-${seriesKey}`).value = String(a); }
  if (which === "end" && b < a) { b = a; el(`hm-end-${seriesKey}`).value = String(b); }
  range.start = a;
  range.end = b;
  updateHeatmapText(seriesKey);
  updateHeatmapFill(seriesKey);
  scheduleHeatmap(seriesKey);
}

function activateTab(name) {
  document.querySelectorAll(".tab").forEach((t) => {
    const on = t.dataset.tab === name;
    t.classList.toggle("active", on);
    t.setAttribute("aria-selected", String(on));
  });
  document.querySelectorAll(".tab-panel").forEach((p) => {
    p.hidden = p.id !== `panel-${name}`;
  });
  requestAnimationFrame(() => {
    document.querySelectorAll(".tab-panel:not([hidden]) .chart").forEach((node) => {
      const id = node.id.replace("chart-", "");
      if (charts[id]) draw(id);
    });
  });
}

function wireTabs() {
  document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      const name = tab.dataset.tab;
      activateTab(name);
      history.replaceState(null, "", `#${name}`);
    });
  });
  const hash = location.hash.slice(1);
  activateTab(["temperature", "humidity", "cross"].includes(hash) ? hash : "temperature");
}

function wireControls() {
  el("from-year").addEventListener("input", (e) => {
    state.fromYear = Number(e.target.value);
    el("from-year-out").textContent = String(state.fromYear);
    Object.keys(charts).forEach(draw);
  });

  el("metric").addEventListener("change", (e) => {
    state.metric = e.target.value;
    draw("temperature-heatmap");
  });

  el("show-range").addEventListener("change", (e) => {
    state.showRange = e.target.checked;
    draw("temperature-current");
  });

  el("refresh").addEventListener("click", async () => {
    el("refresh").disabled = true;
    await fetch("/api/refresh");
    window.location.reload();
  });

  el("ref-start").addEventListener("input", () => onRefInput("start"));
  el("ref-end").addEventListener("input", () => onRefInput("end"));
  for (const seriesKey of Object.keys(state.heatmap)) {
    el(`hm-start-${seriesKey}`).addEventListener("input", () => onHeatmapInput(seriesKey, "start"));
    el(`hm-end-${seriesKey}`).addEventListener("input", () => onHeatmapInput(seriesKey, "end"));
  }
}

// --- bootstrap ------------------------------------------------------------- //

async function main() {
  try {
    const resp = await fetch("/api/temps");
    if (!resp.ok) {
      const body = await resp.json().catch(() => ({}));
      throw new Error(body.error ?? `HTTP ${resp.status}`);
    }
    state.data = await resp.json();

    const meta = state.data.meta;
    const ys = Object.keys(state.data.years).map(Number);
    state.minYear = Math.min(...ys);
    state.maxYear = Math.max(...ys);

    for (const id of ["ref-start", "ref-end", "from-year"]) {
      el(id).min = String(state.minYear);
      el(id).max = String(state.maxYear);
    }
    el("from-year").value = String(Math.max(state.minYear, state.maxYear - 45));
    state.fromYear = Number(el("from-year").value);
    el("from-year-out").textContent = String(state.fromYear);

    el("meta").textContent =
      `Latest observation ${meta.latest} · ${ys.length} years · ` +
      `built ${meta.generated.slice(0, 16).replace("T", " ")} UTC`;

    state.refStart = 1991;
    state.refEnd = 2020;
    for (const series of Object.values(SERIES)) {
      state.reference[series.key] = computeReference(state.data, 1991, 2020, series);
    }
    el("ref-start").value = "1991";
    el("ref-end").value = "2020";

    wireControls();
    wireTabs();                       // draws the visible tab's charts
    for (const id of Object.keys(charts)) watch(id);

    updateRefFill();
    el("ref-out").textContent = "1991–2020";
    for (const seriesKey of Object.keys(state.heatmap)) {
      updateHeatmapFill(seriesKey);
      updateHeatmapText(seriesKey);
    }
    updateRefText();

    if (meta.humidityFirst) {
      el("humidity-note").textContent =
        `Daily mean relative humidity at the Hong Kong Observatory is available from ${meta.humidityFirst}.`;
    }

    if (["localhost", "127.0.0.1"].includes(window.location.hostname)) {
      el("refresh").hidden = false;
    }
  } catch (err) {
    el("error").hidden = false;
    el("error").textContent = `Could not load data: ${err.message}`;
  }
}

main();
