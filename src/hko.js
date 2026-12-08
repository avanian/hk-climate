// Build the compact temperature and humidity dataset used by the web front-end.
//
// This mirrors `data_sources.py`:
//   1. HKO Open Data API (CLMTEMP/CLMMAXT/CLMMINT)  -> full history of mean/max/min
//   2. Daily Extract yearly file  (dailyExtract_<YYYY>.xml) -> completed months + extras
//   3. Daily Extract monthly file (dailyExtract_<YYYYMM>.xml) -> current month-to-date
//   4. Daily Mean Relative Humidity CSV -> full humidity history from 1947
//
// The mean/max/min values are identical between (1), (2) and (3); the Daily
// Extract simply publishes the current month earlier. It also supplies the
// latest humidity values, which the humidity CSV lags. See ../README.md.

const API = "https://data.weather.gov.hk/weatherAPI/opendata/opendata.php";
const DX_YEAR = (y) => `https://www.hko.gov.hk/cis/dailyExtract/dailyExtract_${y}.xml`;
const DX_MONTH = (y, m) =>
  `https://www.hko.gov.hk/cis/dailyExtract/dailyExtract_${y}${String(m).padStart(2, "0")}.xml`;
const RH_CSV = "https://data.weather.gov.hk/weatherAPI/cis/csvfile/HKO/ALL/daily_HKO_RH_ALL.csv";

const REF_START = 1991;
const REF_END = 2020;
const HOT_THRESHOLD = 30;
const HUMID_THRESHOLD = 90;
const DEFAULT_EXTRA_YEARS = 10;

async function getText(url) {
  const resp = await fetch(url, { headers: { "user-agent": "hk-climate-worker" } });
  if (!resp.ok) throw new Error(`HTTP ${resp.status} for ${url}`);
  return resp.text();
}

async function getJSON(url) {
  return JSON.parse(await getText(url));
}

export function num(value) {
  if (value == null) return null;
  const s = String(value).trim();
  if (s === "" || s === "***" || s === "*") return null;
  if (s === "Trace") return 0;
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
}

const pad = (n) => String(n).padStart(2, "0");

/** Parse the daily mean relative humidity CSV, one row per calendar day. */
export function parseHumidityCsv(text) {
  const map = new Map();
  const lines = String(text ?? "").replace(/^\uFEFF/, "").split(/\r?\n/);
  for (const line of lines) {
    const [year, month, day, value, completeness] = line.split(",");
    if (!/^\d+$/.test(year ?? "")) continue;
    if (completeness?.trim() !== "C") continue;
    const parsed = num(value);
    if (parsed == null) continue;
    map.set(`${year}-${pad(Number(month))}-${pad(Number(day))}`, parsed);
  }
  return map;
}

async function fetchApiSeries(dataType) {
  const payload = await getJSON(`${API}?dataType=${dataType}&rformat=json&station=HKO`);
  const map = new Map();
  for (const row of payload.data ?? []) {
    const [y, m, d, v] = row;
    const value = num(v);
    if (value != null) map.set(`${y}-${pad(m)}-${pad(d)}`, value);
  }
  return map;
}

export function parseDailyExtract(payload, year) {
  const records = [];
  for (const block of payload?.stn?.data ?? []) {
    const month = Number(block.month);
    for (const row of block.dayData ?? []) {
      if (!/^\d+$/.test(String(row[0]).trim())) continue; // skip Mean/Normal rows
      records.push({
        year,
        month,
        day: Number(row[0]),
        temp_max: num(row[2]),
        temp_mean: num(row[3]),
        temp_min: num(row[4]),
        humidity: num(row[6]),
        rainfall: num(row[8]),
      });
    }
  }
  return records;
}

export function dayOfYear(year, month, day) {
  const ms = Date.UTC(year, month - 1, day) - Date.UTC(year, 0, 1);
  return Math.round(ms / 86400000) + 1;
}

export function mean(values) {
  let sum = 0;
  let n = 0;
  for (const v of values) if (v != null) { sum += v; n += 1; }
  return n ? sum / n : null;
}

export function std(values, m) {
  let sum = 0;
  let n = 0;
  for (const v of values) if (v != null) { sum += (v - m) ** 2; n += 1; }
  return n ? Math.sqrt(sum / n) : null;
}

/** Fetch, merge and aggregate everything the front-end needs. */
export async function buildDataset(now = new Date(), extraYears = DEFAULT_EXTRA_YEARS) {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1;

  const [meanMap, maxMap, minMap, humidityMap] = await Promise.all([
    fetchApiSeries("CLMTEMP"),
    fetchApiSeries("CLMMAXT"),
    fetchApiSeries("CLMMINT"),
    getText(RH_CSV).then(parseHumidityCsv),
  ]);

  // Recent Daily Extract: a few years of extras + the current month-to-date.
  const years = [];
  for (let y = year - extraYears; y <= year; y += 1) years.push(y);
  const dxResponses = await Promise.all([
    ...years.map((y) => getJSON(DX_YEAR(y)).catch(() => null)),
    getJSON(DX_MONTH(year, month)).catch(() => null),
  ]);
  const extras = [];
  years.forEach((y, i) => {
    if (dxResponses[i]) extras.push(...parseDailyExtract(dxResponses[i], y));
  });
  const last = dxResponses[years.length];
  if (last) extras.push(...parseDailyExtract(last, year));

  // Merge everything on the ISO date.
  const records = new Map();
  const ensure = (key) => {
    let r = records.get(key);
    if (!r) {
      const [y, m, d] = key.split("-").map(Number);
      r = { date: key, year: y, month: m, day: d, doy: dayOfYear(y, m, d),
            mean: null, max: null, min: null, humidity: null, rainfall: null };
      records.set(key, r);
    }
    return r;
  };
  for (const [key, v] of meanMap) ensure(key).mean = v;
  for (const [key, v] of maxMap) ensure(key).max = v;
  for (const [key, v] of minMap) ensure(key).min = v;
  for (const [key, v] of humidityMap) ensure(key).humidity = v;
  for (const r of extras) {
    const rec = ensure(`${r.year}-${pad(r.month)}-${pad(r.day)}`);
    if (r.temp_mean != null) rec.mean = r.temp_mean;
    if (r.temp_max != null) rec.max = r.temp_max;
    if (r.temp_min != null) rec.min = r.temp_min;
    if (r.humidity != null) rec.humidity = r.humidity;
    if (r.rainfall != null) rec.rainfall = r.rainfall;
  }

  const all = [...records.values()].sort((a, b) => (a.date < b.date ? -1 : 1));

  // Per-year arrays indexed by (doy - 1).
  const byYear = {};
  for (const r of all) {
    const slot = (byYear[r.year] ??= { mean: [], max: [], min: [], humidity: [] });
    slot.mean[r.doy - 1] = r.mean;
    slot.max[r.doy - 1] = r.max;
    slot.min[r.doy - 1] = r.min;
    slot.humidity[r.doy - 1] = r.humidity;
  }
  const yearList = Object.keys(byYear).map(Number).sort((a, b) => a - b);
  const dense = {};
  for (const y of yearList) {
    const slot = byYear[y];
    const fill = (a) => Array.from({ length: 366 }, (_, i) => a?.[i] ?? null);
    dense[y] = {
      mean: fill(slot.mean),
      max: fill(slot.max),
      min: fill(slot.min),
      humidity: fill(slot.humidity),
    };
  }

  // Climatology per day-of-year over the reference period.
  const climMean = [];
  const climStd = [];
  for (let doy = 1; doy <= 366; doy += 1) {
    const values = [];
    for (let y = REF_START; y <= REF_END; y += 1) {
      const v = dense[y]?.mean?.[doy - 1];
      if (v != null) values.push(v);
    }
    const m = mean(values);
    climMean.push(m);
    climStd.push(m == null ? null : std(values, m));
  }

  // Monthly means and anomalies, annual means, hot-day counts.
  const monthlyNormal = [];
  for (let m = 0; m < 12; m += 1) {
    const values = [];
    for (let y = REF_START; y <= REF_END; y += 1) {
      for (let doy = 0; doy < 366; doy += 1) {
        const t = dense[y]?.mean?.[doy];
        if (t != null && new Date(Date.UTC(y, 0, doy + 1)).getUTCMonth() === m) values.push(t);
      }
    }
    monthlyNormal.push(mean(values));
  }

  const monthlyMeans = (values, year) => {
    const perMonth = Array.from({ length: 12 }, () => []);
    for (let doy = 0; doy < 366; doy += 1) {
      const v = values[doy];
      if (v == null) continue;
      const month = new Date(Date.UTC(year, 0, doy + 1)).getUTCMonth();
      perMonth[month].push(v);
    }
    return perMonth.map((vals) => mean(vals));
  };

  const monthly = {};
  const monthlyHumidity = {};
  const annual = {};
  const annualHumidity = {};
  const hotDays = {};
  const humidDays = {};
  for (const y of yearList) {
    monthly[y] = monthlyMeans(dense[y].mean, y);
    monthlyHumidity[y] = monthlyMeans(dense[y].humidity, y);
    annual[y] = mean(dense[y].mean);
    annualHumidity[y] = mean(dense[y].humidity);
    hotDays[y] = dense[y].max.filter((v) => v != null && v >= HOT_THRESHOLD).length;
    const humidity = dense[y].humidity.filter((v) => v != null);
    humidDays[y] = humidity.length
      ? humidity.filter((v) => v >= HUMID_THRESHOLD).length
      : null;
  }

  const humidityFirst = yearList.find((y) => annualHumidity[y] != null) ?? null;

  const latest = all.at(-1)?.date ?? null;
  return {
    meta: {
      station: "HKO",
      generated: new Date().toISOString(),
      latest,
      first: all[0]?.date ?? null,
      reference: [REF_START, REF_END],
      hotThreshold: HOT_THRESHOLD,
      humidThreshold: HUMID_THRESHOLD,
      humidityFirst,
    },
    climatology: { mean: climMean, std: climStd },
    years: dense,
    monthly: { normal: monthlyNormal, values: monthly, humidity: monthlyHumidity },
    annual,
    annualHumidity,
    hotDays,
    humidDays,
  };
}
