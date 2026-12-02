import { test } from "node:test";
import assert from "node:assert/strict";
import { calculateFreshDryingEstimate, type MoisturePoint } from "./drying-estimate";

const NOW = Date.parse("2026-12-02T12:00:00Z");
const TARGET = 15;
const minutesAgo = (m: number): string => new Date(NOW - m * 60_000).toISOString();

/** 每 10 分鐘下降 0.5%，最後一點在 endMinutesAgo 分鐘前 */
function descendingPoints(endMinutesAgo: number): MoisturePoint[] {
  return Array.from({ length: 6 }, (_, i) => ({
    timestamp: NOW - (endMinutesAgo + (5 - i) * 10) * 60_000,
    moisture: 22 - i * 0.5,
  }));
}

test("returns an estimate when the meter was read recently", () => {
  const estimate = calculateFreshDryingEstimate(descendingPoints(5), TARGET, minutesAgo(5), NOW);

  assert.ok(estimate);
  assert.equal(estimate.currentMoisture, 19.5);
  assert.ok(estimate.etaMinutes !== null && estimate.etaMinutes > 0);
});

test("returns null when the meter has been silent beyond the stale limit", () => {
  const points = descendingPoints(14 * 24 * 60);

  assert.equal(calculateFreshDryingEstimate(points, TARGET, minutesAgo(14 * 24 * 60), NOW), null);
});

test("returns null when recent-looking points exist but the meter status is stale", () => {
  assert.equal(calculateFreshDryingEstimate(descendingPoints(5), TARGET, minutesAgo(45), NOW), null);
});

test("returns null when the meter update time is unknown", () => {
  assert.equal(calculateFreshDryingEstimate(descendingPoints(5), TARGET, null, NOW), null);
});

test("returns null when the target moisture is unknown", () => {
  assert.equal(calculateFreshDryingEstimate(descendingPoints(5), null, minutesAgo(5), NOW), null);
});
