import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_TREND_HOURS,
  MAX_CHART_POINTS,
  TREND_RANGES,
  axisTicks,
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

const HOUR_MS = 60 * 60 * 1000;
const RANGE_END = Date.parse("2026-12-02T00:30:00Z");
const labels = (hours: number): string[] =>
  (axisTicks(RANGE_END - hours * HOUR_MS, RANGE_END, hours) ?? []).map((t) =>
    formatAxisTime(new Date(t).toISOString(), hours)
  );

test("leaves tick placement to the chart for 24-hour and 3-day ranges", () => {
  assert.equal(axisTicks(RANGE_END - 24 * HOUR_MS, RANGE_END, 24), undefined);
  assert.equal(axisTicks(RANGE_END - 72 * HOUR_MS, RANGE_END, 72), undefined);
});

test("never repeats a date label on the 7-day axis", () => {
  const result = labels(168);

  assert.deepEqual(result, ["11/26", "11/27", "11/28", "11/29", "11/30", "12/1", "12/2"]);
});

test("puts 7-day and 30-day ticks at local midnight inside the range", () => {
  for (const hours of [168, 720]) {
    const ticks = axisTicks(RANGE_END - hours * HOUR_MS, RANGE_END, hours) ?? [];
    for (const t of ticks) {
      assert.ok(t >= RANGE_END - hours * HOUR_MS && t <= RANGE_END);
      assert.equal(new Date(t + 8 * HOUR_MS).toISOString().slice(11, 19), "00:00:00");
    }
  }
});

test("thins the 30-day axis to a few evenly spaced, unique dates", () => {
  const result = labels(720);

  assert.ok(result.length >= 4 && result.length <= 8, `got ${result.length}`);
  assert.equal(new Set(result).size, result.length);
});

test("returns no explicit ticks when the range has no midnight in it", () => {
  const start = Date.parse("2026-12-01T02:00:00Z");

  assert.deepEqual(axisTicks(start, start + HOUR_MS, 168), []);
});
