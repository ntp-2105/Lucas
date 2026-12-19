import { test } from "node:test";
import assert from "node:assert/strict";
import { settleStream } from "../src/lib/chatStream.ts";
import { replayHistory } from "../src/lib/chatHistory.ts";
import type { ChatMessage } from "../src/types/chat.ts";

const partial: ChatMessage = { id: "a", role: "assistant", content: "Partial answer", createdAt: 1, status: "generating" };
test("EOF without final done preserves partial answer but excludes it from replay", () => {
  const result = settleStream(partial, false, false);
  assert.equal(result.content, partial.content);
  assert.equal(result.status, "interrupted");
  assert.equal(result.error, "Response interrupted");
  assert.deepEqual(replayHistory([result]), []);
});
test("stop never completes partial or empty responses", () => {
  for (const content of ["", "Partial answer"]) {
    const result = settleStream({ ...partial, content }, false, true);
    assert.equal(result.status, "interrupted");
    assert.equal(result.error, "Generation stopped");
  }
});
test("upstream interruption retains partial text and diagnostic", () => {
  const result = settleStream(partial, false, false, "Connection lost");
  assert.equal(result.status, "interrupted");
  assert.equal(result.error, "Connection lost");
});
test("empty request failure remains an error", () => {
  assert.equal(settleStream({ ...partial, content: "" }, false, false, "HTTP 500").status, "error");
});
test("final done survives a later transport failure or stop", () => {
  const completed = { ...partial, status: "done" as const };
  assert.equal(settleStream(completed, true, true), completed);
  assert.deepEqual(replayHistory([completed]), [{ role: "assistant", content: partial.content }]);
});
