import test from "node:test";
import assert from "node:assert/strict";

import {
  QUADRANTS,
  dailyAnomalies,
  monthlyAnomalies,
  quadrantRows,
  symmetricDomain,
} from "../site/cross.js";

const months = (values) =>
  Array.from({ length: 12 }, (_, i) => values[i] ?? null);

test("monthlyAnomalies uses partial normals for the current month", () => {
  const data = {
    years: { 1991: {}, 2020: {} },
    monthly: {
      values: {
        1991: months([10, 11]),
        2020: months([12, 13]),
      },
      humidity: {
        1991: months([80, 81]),
        2020: months([85, 86]),
      },
    },
  };
  const temperature = {
    monthlyNormal: months([10, 11]),
    partialMonthlyNormal: months([12, 13]),
    period: { month: 2 },
  };
  const humidity = {
    monthlyNormal: months([80, 81]),
    partialMonthlyNormal: months([90, 91]),
    period: { month: 2 },
  };

  const rows = monthlyAnomalies(data, temperature, humidity, 1991, 2020);

  assert.deepEqual(rows, [
    { year: 1991, month: 1, temp: 0, humidity: 0 },
    { year: 1991, month: 2, temp: 0, humidity: 0 },
    { year: 2020, month: 1, temp: 2, humidity: 5 },
    { year: 2020, month: 2, temp: 0, humidity: -5 },
  ]);
});

test("dailyAnomalies filters years and incomplete days", () => {
  const data = {
    years: {
      1991: {
        mean: months([1, null, 3]),
        humidity: months([10, 20, null]),
      },
      2020: {
        mean: months([2, 2]),
        humidity: months([30, 30]),
      },
    },
  };
  const temperature = { mean: months([0, 0, 0]) };
  const humidity = { mean: months([0, 0, 0]) };

  assert.deepEqual(dailyAnomalies(data, temperature, humidity, 1991), [
    { year: 1991, doy: 1, temp: 1, humidity: 10 },
    { year: 2020, doy: 1, temp: 2, humidity: 30 },
    { year: 2020, doy: 2, temp: 2, humidity: 30 },
  ]);
  assert.equal(dailyAnomalies(data, temperature, humidity, 2020).length, 2);
});

test("quadrantRows counts days by the signs of both anomalies", () => {
  const daily = [
    { year: 2020, temp: 1, humidity: 1 },
    { year: 2020, temp: 1, humidity: -1 },
    { year: 2020, temp: -1, humidity: 1 },
    { year: 2020, temp: -1, humidity: -1 },
    { year: 2021, temp: 0, humidity: 0 },
    { year: 2021, temp: -1, humidity: -1 },
  ];

  const rows = quadrantRows(daily);

  assert.deepEqual(rows, [
    { year: 2020, quadrant: QUADRANTS[0], count: 1 },
    { year: 2020, quadrant: QUADRANTS[1], count: 1 },
    { year: 2020, quadrant: QUADRANTS[2], count: 1 },
    { year: 2020, quadrant: QUADRANTS[3], count: 1 },
    { year: 2021, quadrant: QUADRANTS[0], count: 1 },
    { year: 2021, quadrant: QUADRANTS[1], count: 0 },
    { year: 2021, quadrant: QUADRANTS[2], count: 0 },
    { year: 2021, quadrant: QUADRANTS[3], count: 1 },
  ]);
});

test("symmetricDomain rounds up around zero", () => {
  assert.deepEqual(symmetricDomain([-2, 3], 1), [-3, 3]);
  assert.deepEqual(symmetricDomain([-12, 4], 5), [-15, 15]);
  assert.deepEqual(symmetricDomain([], 5), [-5, 5]);
  assert.deepEqual(symmetricDomain([0], 1), [-1, 1]);
});
