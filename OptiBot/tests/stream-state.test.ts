import test from "node:test";
import assert from "node:assert/strict";
import { StreamState, StreamStateError } from "../stream-state.ts";

test("retrieval requires tool evidence, independently of citations", () => {
  const state = new StreamState();
  state.observe({ event_type: "interaction.created", interaction: { id: "one", status: "in_progress" } });
  assert.deepEqual(state.retrieval, { attempted: false, resultsReceived: false });
  assert.equal(state.observe({ event_type: "step.start", index: 0, step: { type: "file_search_call", id: "call" } }), "searching");
  state.observe({ event_type: "step.stop", index: 0 });
  assert.deepEqual(state.retrieval, { attempted: true, resultsReceived: false });
  assert.equal(state.observe({ event_type: "step.delta", index: 1, delta: { type: "file_search_result", result: [] } }), "generating");
  state.observe({ event_type: "interaction.completed", interaction: { id: "one", status: "completed" } });
  state.requireCompleted();
  assert.deepEqual(state.retrieval, { attempted: true, resultsReceived: true });
});

test("completed steps supply evidence even without tool deltas or citations", () => {
  const state = new StreamState();
  state.observe({ event_type: "interaction.completed", interaction: { id: "final", status: "completed", steps: [
    { type: "file_search_call", id: "call" }, { type: "file_search_result", call_id: "call" },
  ] } });
  state.requireCompleted();
  assert.deepEqual(state.retrieval, { attempted: true, resultsReceived: true });
});

test("text and status completed alone cannot turn EOF into success", () => {
  const state = new StreamState();
  assert.equal(state.observe({ event_type: "step.delta", index: 0, delta: { type: "text", text: "partial" } }), "generating");
  state.observe({ event_type: "interaction.status_update", status: "completed" });
  assert.equal(state.emittedText, true);
  assert.throws(() => state.requireCompleted(), (err: unknown) => err instanceof StreamStateError && err.code === "STREAM_INTERRUPTED");
  assert.deepEqual(state.retrieval, { attempted: false, resultsReceived: false });
});

test("fetched steps enrich retrieval without satisfying the completion requirement", () => {
  const state = new StreamState();
  state.observeSteps(undefined);
  state.observeSteps([null, { type: "model_output", content: [] }]);
  assert.deepEqual(state.retrieval, { attempted: false, resultsReceived: false });
  state.observeSteps([
    { type: "file_search_call", id: "call" },
    { type: "file_search_result", call_id: "call" },
  ]);
  assert.deepEqual(state.retrieval, { attempted: true, resultsReceived: true });
  assert.throws(() => state.requireCompleted(), (err: unknown) => err instanceof StreamStateError && err.code === "STREAM_INTERRUPTED");

  const completed = new StreamState();
  completed.observe({ event_type: "interaction.completed", interaction: { id: "final", status: "completed" } });
  completed.observeSteps([
    { type: "file_search_call", id: "call" },
    { type: "file_search_result", call_id: "call" },
  ]);
  completed.requireCompleted();
  assert.deepEqual(completed.retrieval, { attempted: true, resultsReceived: true });
});

for (const status of ["failed", "cancelled", "incomplete", "budget_exceeded", "requires_action", "requires_continuation"]) {
  test(`reject terminal ${status} in status updates and completed lifecycle events`, () => {
    for (const event of [
      { event_type: "interaction.status_update", status },
      { event_type: "interaction.completed", interaction: { id: "bad", status } },
    ]) {
      const state = new StreamState();
      assert.throws(() => state.observe(event), StreamStateError);
      assert.equal(state.completed, false);
    }
  });
}

test("fresh retry cannot inherit failed attempt ID or retrieval", () => {
  let state = new StreamState();
  state.observe({ event_type: "interaction.created", interaction: { id: "expired" } });
  state.observe({ event_type: "step.delta", index: 0, delta: { type: "file_search_call" } });
  state = new StreamState();
  state.observe({ event_type: "interaction.completed", interaction: { status: "completed" } });
  state.requireCompleted();
  assert.equal(state.interactionId, undefined);
  assert.deepEqual(state.retrieval, { attempted: false, resultsReceived: false });
  assert.equal(state.emittedText, false);
});
