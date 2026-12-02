import { test } from "node:test";
import assert from "node:assert/strict";
import { inferBatches, type DryerReading, type MoistureReading } from "./infer-batches";

const T0 = Date.parse("2026-07-01T00:00:00Z");
const at = (minutes: number): string => new Date(T0 + minutes * 60_000).toISOString();
const dryer = (minutes: number, status: number): DryerReading => ({
  status_code: status,
  recorded_at: at(minutes),
});
const moisture = (minutes: number, value: number, grainType = 1): MoistureReading => ({
  moisture_value: value,
  grain_type: grainType,
  recorded_at: at(minutes),
});

const STOP = 0x01;
const DRYING = 0x06;
const VENT_DRYING = 0x07;
const PAUSED = 0x09;
const DONE = 0x0a;
const UNKNOWN = 0xff;

test("finds one batch from the first drying reading to the first non-drying reading", () => {
  const readings = [dryer(0, STOP), dryer(10, DRYING), dryer(20, DRYING), dryer(30, VENT_DRYING), dryer(40, DONE), dryer(50, STOP)];

  const batches = inferBatches(readings, []);

  assert.equal(batches.length, 1);
  assert.equal(batches[0].startedAt, at(10));
  assert.equal(batches[0].endedAt, at(40));
  assert.equal(batches[0].durationMinutes, 30);
  assert.equal(batches[0].isActive, false);
});

test("returns no batches when the dryer never dried", () => {
  assert.deepEqual(inferBatches([dryer(0, STOP), dryer(10, STOP)], []), []);
  assert.deepEqual(inferBatches([], []), []);
});

test("keeps one batch across unknown and paused readings when drying resumes", () => {
  const readings = [dryer(0, DRYING), dryer(10, UNKNOWN), dryer(20, DRYING), dryer(30, PAUSED), dryer(40, DRYING), dryer(50, STOP)];

  const batches = inferBatches(readings, []);

  assert.equal(batches.length, 1);
  assert.equal(batches[0].startedAt, at(0));
  assert.equal(batches[0].endedAt, at(50));
});

test("ends a batch at the last drying reading when data stops for longer than the gap limit", () => {
  const readings = [dryer(0, DRYING), dryer(10, DRYING), dryer(10 + 4 * 60, DRYING), dryer(20 + 4 * 60, DRYING), dryer(30 + 4 * 60, STOP)];

  const batches = inferBatches(readings, []);

  assert.equal(batches.length, 2);
  assert.equal(batches[0].endedAt, at(10));
  assert.equal(batches[1].startedAt, at(10 + 4 * 60));
});

test("ignores a single stray drying reading", () => {
  const readings = [dryer(0, STOP), dryer(10, DRYING), dryer(20, STOP)];

  assert.deepEqual(inferBatches(readings, []), []);
});

test("marks the batch active when the data ends while still drying", () => {
  const readings = [dryer(0, STOP), dryer(10, DRYING), dryer(20, DRYING)];

  const batches = inferBatches(readings, []);

  assert.equal(batches.length, 1);
  assert.equal(batches[0].isActive, true);
  assert.equal(batches[0].endedAt, null);
  assert.equal(batches[0].durationMinutes, null);
});

test("takes initial and final moisture from the readings closest to the start and end", () => {
  const readings = [dryer(0, STOP), dryer(10, DRYING), dryer(120, DRYING), dryer(130, DONE)];
  const moistures = [moisture(12, 24.5, 3), moisture(60, 19.0, 3), moisture(125, 15.1, 3)];

  const [batch] = inferBatches(readings, moistures);

  assert.equal(batch.initialMoisture, 24.5);
  assert.equal(batch.finalMoisture, 15.1);
  assert.equal(batch.grainType, 3);
});

test("leaves moisture empty when no moisture reading is near the start or end", () => {
  const readings = [dryer(0, DRYING), dryer(120, DRYING), dryer(130, DONE)];
  const moistures = [moisture(-300, 24.5), moisture(600, 15.1)];

  const [batch] = inferBatches(readings, moistures);

  assert.equal(batch.initialMoisture, null);
  assert.equal(batch.finalMoisture, null);
  assert.equal(batch.grainType, null);
});

test("sorts unsorted input before inferring", () => {
  const readings = [dryer(40, DONE), dryer(20, DRYING), dryer(10, DRYING), dryer(0, STOP)];

  const batches = inferBatches(readings, []);

  assert.equal(batches.length, 1);
  assert.equal(batches[0].startedAt, at(10));
});
