import { test } from "node:test";
import assert from "node:assert/strict";
import { TCP_CONNECT_ERROR_PREFIX } from "@/lib/poll/errors";
import { nextDelayMs } from "./schedule";

const OPTIONS = { intervalMs: 300_000, connectRetryMs: 60_000 };

test("waits the normal interval after a cycle without errors", () => {
  assert.equal(nextDelayMs([], OPTIONS), 300_000);
});

test("retries after the short delay when the TCP connection to the NPort failed", () => {
  const errors = [`${TCP_CONNECT_ERROR_PREFIX}: TCP 連線逾時: 192.0.2.1:4001`];

  assert.equal(nextDelayMs(errors, OPTIONS), 60_000);
});

test("waits the normal interval when the connection worked but a device read failed", () => {
  const errors = ["水分計 1: 多數決讀取失敗 (5 次嘗試): addr=0x0"];

  assert.equal(nextDelayMs(errors, OPTIONS), 300_000);
});

test("never waits longer than the normal interval after a connection failure", () => {
  const errors = [`${TCP_CONNECT_ERROR_PREFIX}: connect ECONNREFUSED`];

  assert.equal(nextDelayMs(errors, { intervalMs: 30_000, connectRetryMs: 60_000 }), 30_000);
});
