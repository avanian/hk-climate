// Cross-view aggregation for temperature and humidity anomalies.
//
// Monthly anomalies use the same partial-month normal as the single-series
// charts; daily anomalies use the daily reference normals. Quadrant counts
// classify each day by the signs of its two anomalies.

export const QUADRANTS = [
  "Warmer & more humid",
  "Warmer & drier",
  "Cooler & more humid",
  "Cooler & drier",
];

function yearsFrom(data, fromYear) {
  return Object.keys(data.years)
    .map(Number)
    .filter((year) => year >= fromYear)
    .sort((a, b) => a - b);
}

export function monthlyAnomalies(data, temperature, humidity, fromYear, maxYear) {
  if (!temperature || !humidity) return [];
  const period = temperature.period ?? humidity.period;
  const rows = [];

  for (const year of yearsFrom(data, fromYear)) {
    const temps = data.monthly?.values?.[year] ?? [];
    const hums = data.monthly?.humidity?.[year] ?? [];
    for (let month = 0; month < 12; month += 1) {
      const partMonth = year === maxYear && period && month + 1 === period.month;
      const tempNormal = partMonth
        ? temperature.partialMonthlyNormal?.[month]
        : temperature.monthlyNormal?.[month];
      const humidityNormal = partMonth
        ? humidity.partialMonthlyNormal?.[month]
        : humidity.monthlyNormal?.[month];
      if (temps[month] == null || hums[month] == null) continue;
      if (tempNormal == null || humidityNormal == null) continue;
      rows.push({
        year,
        month: month + 1,
        temp: temps[month] - tempNormal,
        humidity: hums[month] - humidityNormal,
      });
    }
  }

  return rows;
}

export function dailyAnomalies(data, temperature, humidity, fromYear) {
  if (!temperature?.mean || !humidity?.mean) return [];
  const rows = [];

  for (const year of yearsFrom(data, fromYear)) {
    const temps = data.years[year]?.mean ?? [];
    const hums = data.years[year]?.humidity ?? [];
    for (let i = 0; i < 366; i += 1) {
      const temp = temps[i];
      const hum = hums[i];
      const tempNormal = temperature.mean[i];
      const humidityNormal = humidity.mean[i];
      if (temp == null || hum == null) continue;
      if (tempNormal == null || humidityNormal == null) continue;
      rows.push({
        year,
        doy: i + 1,
        temp: temp - tempNormal,
        humidity: hum - humidityNormal,
      });
    }
  }

  return rows;
}

export function quadrantRows(daily) {
  const countsByYear = new Map();

  for (const day of daily) {
    const warm = day.temp >= 0;
    const humid = day.humidity >= 0;
    const quadrant = warm
      ? (humid ? QUADRANTS[0] : QUADRANTS[1])
      : (humid ? QUADRANTS[2] : QUADRANTS[3]);

    let counts = countsByYear.get(day.year);
    if (!counts) {
      counts = new Map(QUADRANTS.map((label) => [label, 0]));
      countsByYear.set(day.year, counts);
    }
    counts.set(quadrant, counts.get(quadrant) + 1);
  }

  const rows = [];
  for (const year of [...countsByYear.keys()].sort((a, b) => a - b)) {
    const counts = countsByYear.get(year);
    for (const quadrant of QUADRANTS) {
      rows.push({ year, quadrant, count: counts.get(quadrant) });
    }
  }
  return rows;
}

export function crossData(data, temperature, humidity, fromYear, maxYear) {
  const monthly = monthlyAnomalies(data, temperature, humidity, fromYear, maxYear);
  const daily = dailyAnomalies(data, temperature, humidity, fromYear);
  return { monthly, daily, quadrantRows: quadrantRows(daily) };
}

export function symmetricDomain(values, step = 1) {
  let max = 0;
  for (const value of values) {
    if (value == null || !Number.isFinite(value)) continue;
    max = Math.max(max, Math.abs(value));
  }
  const unit = step > 0 ? step : 1;
  const bound = Math.ceil(max / unit) * unit || unit;
  return [-bound, bound];
}
