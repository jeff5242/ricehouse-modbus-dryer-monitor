import { test } from "node:test";
import assert from "node:assert/strict";
import {
  decideMoistureBoardAction,
  outageMessage,
  recoveryMessage,
  type MoistureBoardObservation,
} from "./moisture-board-watch";
import { MOISTURE_STALE_MS, NO_MOISTURE_DATA_TEXT } from "./final-moisture";

const NOW = Date.parse("2026-12-02T04:00:00Z");
const minutesAgo = (m: number): number => NOW - m * 60_000;

const base: MoistureBoardObservation = {
  linkOk: true,
  respondedThisPoll: false,
  lastResponseMs: minutesAgo(5),
  lastOutageNotifiedMs: null,
  lastRecoveryNotifiedMs: null,
  nowMs: NOW,
};

test("does nothing while the board keeps responding", () => {
  assert.equal(decideMoistureBoardAction({ ...base, respondedThisPoll: true }), "none");
});

test("does nothing when the board has been silent for less than the limit", () => {
  assert.equal(decideMoistureBoardAction({ ...base, lastResponseMs: minutesAgo(29) }), "none");
});

test("does nothing exactly at the limit", () => {
  assert.equal(
    decideMoistureBoardAction({ ...base, lastResponseMs: NOW - MOISTURE_STALE_MS }),
    "none"
  );
});

test("notifies an outage once the board has been silent beyond the limit", () => {
  assert.equal(decideMoistureBoardAction({ ...base, lastResponseMs: minutesAgo(31) }), "notify-outage");
});

test("notifies an outage when the board has never responded", () => {
  assert.equal(decideMoistureBoardAction({ ...base, lastResponseMs: null }), "notify-outage");
});

test("does not repeat the outage notification during the same outage", () => {
  const observation = {
    ...base,
    lastResponseMs: minutesAgo(600),
    lastOutageNotifiedMs: minutesAgo(500),
  };

  assert.equal(decideMoistureBoardAction(observation), "none");
});

test("notifies recovery when the board responds after a notified outage", () => {
  const observation = {
    ...base,
    respondedThisPoll: true,
    lastResponseMs: NOW,
    lastOutageNotifiedMs: minutesAgo(500),
  };

  assert.equal(decideMoistureBoardAction(observation), "notify-recovery");
});

test("does not repeat the recovery notification", () => {
  const observation = {
    ...base,
    respondedThisPoll: true,
    lastResponseMs: NOW,
    lastOutageNotifiedMs: minutesAgo(500),
    lastRecoveryNotifiedMs: minutesAgo(10),
  };

  assert.equal(decideMoistureBoardAction(observation), "none");
});

test("notifies a new outage after an earlier outage was recovered", () => {
  const observation = {
    ...base,
    lastResponseMs: minutesAgo(40),
    lastOutageNotifiedMs: minutesAgo(900),
    lastRecoveryNotifiedMs: minutesAgo(800),
  };

  assert.equal(decideMoistureBoardAction(observation), "notify-outage");
});

test("does nothing when the factory link itself is down", () => {
  const observation = { ...base, linkOk: false, lastResponseMs: minutesAgo(120) };

  assert.equal(decideMoistureBoardAction(observation), "none");
});

test("does not announce recovery while the link is down", () => {
  const observation = { ...base, linkOk: false, lastOutageNotifiedMs: minutesAgo(500) };

  assert.equal(decideMoistureBoardAction(observation), "none");
});

test("outage message names the no-data state and the last response time in Taipei time", () => {
  const message = outageMessage(Date.parse("2026-11-18T03:33:37Z"));

  assert.ok(message.startsWith(NO_MOISTURE_DATA_TEXT));
  assert.ok(message.includes("11/18 11:33"));
});

test("outage message works when the board has never responded", () => {
  assert.ok(outageMessage(null).startsWith(NO_MOISTURE_DATA_TEXT));
});

test("recovery message says the meter data is back", () => {
  assert.ok(recoveryMessage().includes("恢復"));
});
