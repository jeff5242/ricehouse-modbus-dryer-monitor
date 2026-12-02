import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MOISTURE_STALE_MS,
  NO_MOISTURE_DATA_TEXT,
  batchMoistureText,
  formatFinalMoisture,
  isMoistureStale,
  resolveFreshMoisture,
} from "./final-moisture";

const NOW = Date.parse("2026-12-01T12:00:00Z");
const minutesAgo = (m: number): string => new Date(NOW - m * 60_000).toISOString();

test("returns the moisture value when the meter was read recently", () => {
  const status = { last_moisture_value: 14.8, updated_at: minutesAgo(5) };

  assert.equal(resolveFreshMoisture(status, NOW), 14.8);
});

test("returns null when the meter has not been read within the stale limit", () => {
  const status = { last_moisture_value: 15, updated_at: minutesAgo(13 * 24 * 60) };

  assert.equal(resolveFreshMoisture(status, NOW), null);
});

test("treats a reading exactly at the stale limit as fresh", () => {
  const status = {
    last_moisture_value: 15,
    updated_at: new Date(NOW - MOISTURE_STALE_MS).toISOString(),
  };

  assert.equal(resolveFreshMoisture(status, NOW), 15);
});

test("returns null when there is no status row, no value, or no valid timestamp", () => {
  assert.equal(resolveFreshMoisture(null, NOW), null);
  assert.equal(resolveFreshMoisture({ last_moisture_value: null, updated_at: minutesAgo(1) }, NOW), null);
  assert.equal(resolveFreshMoisture({ last_moisture_value: 15, updated_at: null }, NOW), null);
  assert.equal(resolveFreshMoisture({ last_moisture_value: 15, updated_at: "not a date" }, NOW), null);
});

test("formats a fresh value as a percentage", () => {
  assert.equal(formatFinalMoisture(14.8), "14.8%");
});

test("says the meter has no data instead of showing a stale value", () => {
  assert.equal(formatFinalMoisture(null), NO_MOISTURE_DATA_TEXT);
  assert.equal(NO_MOISTURE_DATA_TEXT, "水分計無資料");
});

test("isMoistureStale is false when the meter was read recently", () => {
  assert.equal(isMoistureStale(minutesAgo(5), NOW), false);
});

test("isMoistureStale is false exactly at the stale limit", () => {
  assert.equal(isMoistureStale(new Date(NOW - MOISTURE_STALE_MS).toISOString(), NOW), false);
});

test("isMoistureStale is true when the meter was last read beyond the limit", () => {
  assert.equal(isMoistureStale(minutesAgo(31), NOW), true);
});

test("isMoistureStale is true when the update time is missing or invalid", () => {
  assert.equal(isMoistureStale(null, NOW), true);
  assert.equal(isMoistureStale(undefined, NOW), true);
  assert.equal(isMoistureStale("not-a-date", NOW), true);
});

test("batchMoistureText shows the value with a percent sign", () => {
  assert.equal(batchMoistureText(14.5, false), "14.5%");
});

test("batchMoistureText says no data when a finished value is missing", () => {
  assert.equal(batchMoistureText(null, false), NO_MOISTURE_DATA_TEXT);
});

test("batchMoistureText shows a placeholder while the value is still pending", () => {
  assert.equal(batchMoistureText(null, true), "--");
});
