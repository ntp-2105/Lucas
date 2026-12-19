import type { ChatMessage, Conversation } from "../types/chat";

export function replayHistory(messages: ChatMessage[]) {
  return messages
    .filter((m) => m.content.trim() && (m.role === "user" || m.status === "done"))
    .map(({ role, content }) => ({ role, content }));
}

export function recoverConversation(conv: Conversation): Conversation {
  const messages = (Array.isArray(conv.messages) ? conv.messages : []).map((m) =>
    m.role === "assistant" && (!m.status || ["preparing", "searching", "generating"].includes(m.status))
      ? { ...m, status: "interrupted" as const, error: "Response interrupted" }
      : m
  );
  return { ...conv, messages, previousInteractionId: messages.some((m) => m.role === "assistant" && m.status !== "done") ? undefined : conv.previousInteractionId };
}

export function retrySnapshot(conv: Conversation, failedAssistantId: string) {
  const index = conv.messages.findIndex((m) => m.id === failedAssistantId && m.role === "assistant");
  if (index < 1) return null;
  let userIndex = index - 1;
  while (userIndex >= 0 && conv.messages[userIndex].role !== "user") userIndex--;
  if (userIndex < 0) return null;
  return {
    question: conv.messages[userIndex].content,
    conversation: { ...conv, previousInteractionId: undefined, messages: conv.messages.slice(0, userIndex) },
  };
}
