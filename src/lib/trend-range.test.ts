import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_TREND_HOURS,
  MAX_CHART_POINTS,
  TREND_RANGES,
  downsample,
  formatAxisTime,
  parseTrendHours,
} from "./trend-range";

test("offers 24 hours, 3 days, 7 days and 30 days", () => {
  assert.deepEqual(
    TREND_RANGES.map((r) => [r.label, r.hours]),
    [["24 小時", 24], ["3 天", 72], ["7 天", 168], ["30 天", 720]]
  );
  assert.equal(DEFAULT_TREND_HOURS, 24);
});

test("accepts only the offered ranges and falls back to 24 hours otherwise", () => {
  assert.equal(parseTrendHours("168"), 168);
  assert.equal(parseTrendHours("720"), 720);
  assert.equal(parseTrendHours(null), 24);
  assert.equal(parseTrendHours("abc"), 24);
  assert.equal(parseTrendHours("99999"), 24);
  assert.equal(parseTrendHours("-5"), 24);
});

test("shows only the clock time on a 24-hour axis", () => {
  assert.equal(formatAxisTime("2026-12-01T06:05:00Z", 24), "14:05");
});

test("shows date and time on a 3-day axis and only the date on longer axes", () => {
  assert.equal(formatAxisTime("2026-12-01T06:05:00Z", 72), "12/1 14:05");
  assert.equal(formatAxisTime("2026-12-01T06:05:00Z", 168), "12/1");
  assert.equal(formatAxisTime("2026-12-01T18:05:00Z", 720), "12/2");
});

test("keeps all rows when there are no more than the maximum", () => {
  const rows = [1, 2, 3];

  assert.deepEqual(downsample(rows, 5), [1, 2, 3]);
});

test("thins evenly to the maximum and always keeps the first and last rows", () => {
  const rows = Array.from({ length: 1000 }, (_, i) => i);

  const result = downsample(rows, 100);

  assert.equal(result.length, 100);
  assert.equal(result[0], 0);
  assert.equal(result[99], 999);
  assert.ok(result.every((v, i) => i === 0 || v > result[i - 1]));
});

test("does not change the input array", () => {
  const rows = Array.from({ length: 10 }, (_, i) => i);

  downsample(rows, 3);

  assert.equal(rows.length, 10);
  assert.ok(MAX_CHART_POINTS >= 300);
});
