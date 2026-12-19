import type { ChatMessage } from "../types/chat";

/** Only the protocol's final done event can make an assistant replayable. */
export function settleStream(
  message: ChatMessage,
  receivedDone: boolean,
  stopped: boolean,
  error = "Response interrupted",
): ChatMessage {
  if (receivedDone) return message;
  return {
    ...message,
    status: stopped || message.content || error === "Response interrupted" ? "interrupted" : "error",
    error: stopped ? "Generation stopped" : error,
  };
}
