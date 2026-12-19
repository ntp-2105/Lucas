/** Attempt-local state; citations are deliberately independent of retrieval evidence. */
export class StreamStateError extends Error {
  code: string;
  constructor(message: string, code: string) {
    super(message);
    this.code = code;
  }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

export class StreamState {
  interactionId: string | undefined;
  completed = false;
  emittedText = false;
  retrieval = { attempted: false, resultsReceived: false };
  private steps = new Map<number, string>();
  private status = "preparing";

  private observeStep(value: unknown): "searching" | "generating" | undefined {
    const step = record(value);
    if (step.type === "file_search_call") {
      this.retrieval.attempted = true;
      return "searching";
    }
    if (step.type === "file_search_result") {
      this.retrieval.resultsReceived = true;
      return "generating";
    }
  }

  observeSteps(steps: unknown): void {
    if (!Array.isArray(steps)) return;
    for (const step of steps) this.observeStep(step);
  }

  observe(value: unknown): "searching" | "generating" | undefined {
    const event = record(value);
    const interaction = record(event.interaction);
    const upstreamStatus = event.event_type === "interaction.status_update" ? event.status : interaction.status;
    if (["failed", "cancelled", "incomplete", "budget_exceeded", "requires_action", "requires_continuation"].includes(String(upstreamStatus))) {
      throw new StreamStateError(`Gemini interaction ended with status ${upstreamStatus}.`, `STREAM_${String(upstreamStatus).toUpperCase()}`);
    }
    let next: "searching" | "generating" | undefined;
    if (event.event_type === "interaction.created" || event.event_type === "interaction.completed") {
      if (typeof interaction.id === "string") this.interactionId = interaction.id;
    }
    if (event.event_type === "step.start") {
      const step = record(event.step);
      if (typeof event.index === "number" && typeof step.type === "string") this.steps.set(event.index, step.type);
      next = this.observeStep(step);
    } else if (event.event_type === "step.stop") {
      // SDK stop events carry only an index, never a step payload.
      if (typeof event.index === "number") {
        next = this.observeStep({ type: this.steps.get(event.index) });
        this.steps.delete(event.index);
      }
    } else if (event.event_type === "step.delta") {
      next = this.observeStep(event.delta);
      const delta = record(event.delta);
      if (delta.type === "text" && typeof delta.text === "string" && delta.text.length > 0) {
        this.emittedText = true;
        next = "generating";
      }
    } else if (event.event_type === "interaction.completed") {
      this.observeSteps(interaction.steps);
      this.completed = true;
    }
    if (next && next !== this.status) {
      this.status = next;
      return next;
    }
  }

  requireCompleted(): void {
    if (!this.completed) throw new StreamStateError("Gemini stream ended before completion. Please retry.", "STREAM_INTERRUPTED");
  }
}
