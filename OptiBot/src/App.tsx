import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowUp,
  Check,
  Copy,
  Loader2,
  Menu,
  Plus,
  RotateCcw,
  Square,
} from "lucide-react";
import { CitationsList } from "./components/CitationsList";
import { MarkdownContent } from "./components/MarkdownContent";
import { OptiBotLogo } from "./components/OptiBotLogo";
import { Sidebar } from "./components/Sidebar";
import type { ChatMessage, Citation, Conversation, StarterPrompt } from "./types/chat";

import { settleStream } from "./lib/chatStream";
import { recoverConversation, replayHistory, retrySnapshot } from "./lib/chatHistory";

const STORAGE_KEY_CONVERSATIONS = "optibot_conversations_v1";
const STORAGE_KEY_ACTIVE_ID = "optibot_active_conversation_v1";

const STARTER_PROMPTS: StarterPrompt[] = [
  {
    category: "Getting Started",
    title: "Pair a new screen",
    prompt: "How do I pair a new screen with OptiSigns?",
  },
  {
    category: "Players & Hardware",
    title: "Supported devices & OS",
    prompt: "What hardware devices and operating systems are supported by OptiSigns?",
  },
  {
    category: "Playlists & Schedules",
    title: "Create and assign a schedule",
    prompt: "How do I create a schedule and assign a playlist to my screens?",
  },
  {
    category: "Troubleshooting",
    title: "Screen showing offline",
    prompt: "Why is my screen showing offline in OptiSigns and how do I troubleshoot it?",
  },
];

const TOPIC_QUICK_PROMPTS: Array<{ label: string; prompt: string }> = [
  {
    label: "Getting Started",
    prompt: "How do I set up my first screen and publish content in OptiSigns?",
  },
  {
    label: "Players & Hardware",
    prompt: "Which digital signage players work best with OptiSigns and how do I install the app?",
  },
  {
    label: "Playlists & Schedules",
    prompt: "How do playlists, SplitScreen zones, and schedules work together in OptiSigns?",
  },
  {
    label: "Troubleshooting",
    prompt: "My OptiSigns player is not updating or appears offline. What should I check?",
  },
];

function createId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function buildConversationTitle(text: string): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (cleaned.length <= 54) return cleaned;
  return `${cleaned.slice(0, 51)}...`;
}

function formatMessageTime(ts: number): string {
  return new Date(ts).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

function loadStoredConversations(): Conversation[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_CONVERSATIONS);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is Conversation => Boolean(item && typeof item === "object" && item.id))
      .map(recoverConversation);
  } catch {
    return [];
  }
}

export default function App() {
  const [conversations, setConversations] = useState<Conversation[]>(() => loadStoredConversations());
  const [activeId, setActiveId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(STORAGE_KEY_ACTIVE_ID);
    } catch {
      return null;
    }
  });
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeId) ?? null,
    [conversations, activeId]
  );

  // Persist conversations cleanly
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_CONVERSATIONS, JSON.stringify(conversations));
    } catch {
      // Ignore storage quota issues
    }
  }, [conversations]);

  useEffect(() => {
    try {
      if (activeId) {
        localStorage.setItem(STORAGE_KEY_ACTIVE_ID, activeId);
      } else {
        localStorage.removeItem(STORAGE_KEY_ACTIVE_ID);
      }
    } catch {
      // Ignore storage errors
    }
  }, [activeId]);

  // Auto-resize composer textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [input]);

  // Scroll to bottom when new messages or streaming chunks arrive
  const activeMessagesLength = activeConversation?.messages.length ?? 0;
  const lastMessageContent =
    activeConversation?.messages[activeMessagesLength - 1]?.content ?? "";

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [activeId, activeMessagesLength, lastMessageContent]);

  const handleNewChat = useCallback(() => {
    if (isStreaming) {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      setIsStreaming(false);
    }
    setActiveId(null);
    setInput("");
    setTimeout(() => textareaRef.current?.focus(), 0);
  }, [isStreaming]);

  const handleDeleteConversation = useCallback(
    (id: string) => {
      if (id === activeId && isStreaming) {
        abortControllerRef.current?.abort();
        abortControllerRef.current = null;
        setIsStreaming(false);
      }
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (activeId === id) {
        setActiveId(null);
      }
    },
    [activeId, isStreaming]
  );

  const handleClearAll = useCallback(() => {
    if (isStreaming) {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      setIsStreaming(false);
    }
    setConversations([]);
    setActiveId(null);
  }, [isStreaming]);

  const handleStopStreaming = useCallback(() => {
    abortControllerRef.current?.abort();
  }, []);

  const updateAssistantMessage = useCallback(
    (
      convId: string,
      assistantMsgId: string,
      updater: (msg: ChatMessage) => ChatMessage,
      nextInteractionId?: string | null
    ) => {
      setConversations((prev) =>
        prev.map((conv) => {
          if (conv.id !== convId || !conv.messages.some((m) => m.id === assistantMsgId)) return conv;
          return {
            ...conv,
            updatedAt: Date.now(),
            previousInteractionId: nextInteractionId === null ? undefined : nextInteractionId ?? conv.previousInteractionId,
            messages: conv.messages.map((m) =>
              m.id === assistantMsgId ? updater(m) : m
            ),
          };
        })
      );
    },
    []
  );

  const sendQuestion = useCallback(
    async (rawText: string, targetConversationId?: string | null, snapshot?: Conversation) => {
      const trimmed = rawText.trim();
      if (!trimmed || abortControllerRef.current) return;

      const now = Date.now();
      const userMsg: ChatMessage = {
        id: createId("usr"),
        role: "user",
        content: trimmed,
        createdAt: now,
      };
      const assistantMsgId = createId("ast");
      const assistantMsg: ChatMessage = {
        id: assistantMsgId,
        role: "assistant",
        content: "",
        createdAt: now + 1,
        status: "preparing",
      };

      const resolvedId = targetConversationId ?? activeId;
      const existingConv = snapshot ?? (resolvedId
        ? conversations.find((c) => c.id === resolvedId) ?? null
        : null);

      let convId: string;
      let previousInteractionId: string | undefined;
      let history: Array<{ role: "user" | "assistant"; content: string }> = [];

      if (existingConv) {
        convId = existingConv.id;
        previousInteractionId = existingConv.messages.some((m) => m.role === "assistant" && m.status !== "done") ? undefined : existingConv.previousInteractionId;
        history = replayHistory(existingConv.messages);

        setConversations((prev) =>
          prev.map((c) =>
            c.id === convId
              ? {
                  ...c,
                  updatedAt: now,
                  previousInteractionId,
                  messages: [...existingConv.messages, userMsg, assistantMsg],
                }
              : c
          )
        );
      } else {
        convId = createId("conv");
        const newConv: Conversation = {
          id: convId,
          title: buildConversationTitle(trimmed),
          createdAt: now,
          updatedAt: now,
          messages: [userMsg, assistantMsg],
        };
        setConversations((prev) => [newConv, ...prev]);
        setActiveId(convId);
      }

      setInput("");
      setIsStreaming(true);

      const controller = new AbortController();
      abortControllerRef.current = controller;

      let receivedDone = false;
      try {
        const response = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: trimmed,
            previousInteractionId,
            history,
          }),
          signal: controller.signal,
        });

        if (!response.ok) {
          let errorText = `Request failed (${response.status}).`;
          try {
            const errJson = (await response.json()) as { error?: string };
            if (errJson.error) errorText = errJson.error;
          } catch {
            // Keep default HTTP status message
          }
          throw new Error(errorText);
        }

        if (!response.body) {
          throw new Error("Server returned an empty response stream.");
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let streamedText = "";
        let latestCitations: Citation[] = [];

        while (true) {
          const { done, value } = await reader.read();
          if (controller.signal.aborted) throw new DOMException("Generation stopped", "AbortError");
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const events = buffer.split("\n\n");
          buffer = events.pop() ?? "";

          for (const rawEvent of events) {
            const dataLine = rawEvent
              .split("\n")
              .find((l) => l.startsWith("data: "));
            if (!dataLine) continue;

            const payload = JSON.parse(dataLine.slice(6)) as {
              type: string;
              status?: "preparing" | "searching" | "generating";
              text?: string;
              citations?: Citation[];
              interactionId?: string;
              error?: string;
              code?: string;
              retrieval?: { attempted: boolean; resultsReceived: boolean };
            };

            if (receivedDone) continue;
            if (payload.type === "status" && payload.status) {
              updateAssistantMessage(convId, assistantMsgId, (m) => ({
                ...m,
                status: payload.status,
              }));
            } else if (payload.type === "delta" && payload.text) {
              streamedText += payload.text;
              updateAssistantMessage(convId, assistantMsgId, (m) => ({
                ...m,
                status: "generating",
                content: streamedText,
              }));
            } else if (payload.type === "citations" && Array.isArray(payload.citations)) {
              latestCitations = payload.citations;
              updateAssistantMessage(convId, assistantMsgId, (m) => ({
                ...m,
                citations: latestCitations,
              }));
            } else if (payload.type === "done") {
              receivedDone = true;
              const finalCitations =
                Array.isArray(payload.citations)
                  ? payload.citations
                  : latestCitations;
              updateAssistantMessage(
                convId,
                assistantMsgId,
                (m) => ({
                  ...m,
                  status: "done",
                  content: streamedText,
                  citations: finalCitations,
                  retrieval: payload.retrieval,
                }),
                payload.interactionId ?? null
              );
            } else if (payload.type === "error") {
              throw new Error(payload.code === "STREAM_INTERRUPTED" ? "Response interrupted" : payload.error || "Failed to generate a response.");
            }
          }
          if (receivedDone) {
            await reader.cancel().catch(() => {});
            break;
          }
        }

        if (!receivedDone) throw new Error("Response interrupted");
      } catch (err) {
        if (!receivedDone) {
          const stopped = controller.signal.aborted;
          const message = stopped ? "Generation stopped" : err instanceof Error ? err.message : "Unable to reach OptiBot right now.";
          updateAssistantMessage(convId, assistantMsgId, (m) => settleStream(m, receivedDone, stopped, message), null);
        }
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
          setIsStreaming(false);
          textareaRef.current?.focus();
        }
      }
    },
    [activeId, conversations, isStreaming, updateAssistantMessage]
  );

  const handleRetryMessage = useCallback(
    (conv: Conversation, failedMessageId: string) => {
      if (isStreaming) return;
      const retry = retrySnapshot(conv, failedMessageId);
      if (!retry) return;
      void sendQuestion(retry.question, conv.id, retry.conversation);
    },
    [isStreaming, sendQuestion]
  );

  const handleCopyAnswer = async (msgId: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedMessageId(msgId);
      setTimeout(() => setCopiedMessageId(null), 1800);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  const handleTopicClick = (promptText: string) => {
    if (!activeConversation) {
      void sendQuestion(promptText, null);
    } else {
      setInput(promptText);
      textareaRef.current?.focus();
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendQuestion(input);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void sendQuestion(input);
    }
  };

  return (
    <div className="h-screen w-full flex flex-col bg-white text-slate-900 overflow-hidden">
      {/* Top Bar: strict 3-zone contract */}
      <header className="h-14 border-b border-slate-200 bg-white px-4 lg:px-6 flex items-center justify-between gap-8 shrink-0">
        {/* Zone 1: Brand mark + single-line wordmark */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            aria-label="Open conversation history"
            className="lg:hidden p-1.5 -ml-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700"
          >
            <Menu className="w-5 h-5" aria-hidden="true" />
          </button>
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              handleNewChat();
            }}
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 rounded-md"
          >
            <OptiBotLogo className="w-7 h-7 shrink-0" />
            <span className="font-display text-lg font-bold tracking-tight text-slate-900">
              OptiBot
            </span>
          </a>
        </div>

        {/* Zone 2: Concise single-line topic links */}
        <nav
          className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600"
          aria-label="Support topics"
        >
          {TOPIC_QUICK_PROMPTS.map((topic) => (
            <button
              key={topic.label}
              type="button"
              onClick={() => handleTopicClick(topic.prompt)}
              className="hover:text-slate-900 hover:underline underline-offset-4 decoration-slate-300 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 rounded"
            >
              {topic.label}
            </button>
          ))}
        </nav>

        {/* Zone 3: Single primary action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={handleNewChat}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 focus-visible:ring-offset-2"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>New Conversation</span>
          </button>
        </div>
      </header>

      {/* Main Workspace */}
      <div className="flex-1 flex min-h-0">
        <Sidebar
          conversations={conversations}
          activeId={activeId}
          isOpen={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          onSelect={(id) => {
            if (!isStreaming) {
              setActiveId(id);
            }
          }}
          onNewChat={handleNewChat}
          onDelete={handleDeleteConversation}
          onClearAll={handleClearAll}
        />

        {/* Chat Viewport */}
        <main className="flex-1 flex flex-col min-w-0 bg-white">
          <div className="flex-1 overflow-y-auto">
            {!activeConversation || activeConversation.messages.length === 0 ? (
              <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10 sm:py-16">
                <div className="space-y-3 mb-10">
                  <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 [text-wrap:balance]">
                    OptiSigns Support Assistant
                  </h1>
                  <p className="text-[15px] text-slate-600 leading-relaxed max-w-2xl">
                    Ask questions about screen pairing, supported players, playlists, schedules,
                    apps, and troubleshooting. OptiBot retrieves answers directly from the
                    OptiSigns documentation and cites sources for every response.
                  </p>
                </div>

                <div>
                  <h2 className="text-xs font-semibold text-slate-500 mb-3">
                    Common support questions
                  </h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {STARTER_PROMPTS.map((item) => (
                      <button
                        key={item.title}
                        type="button"
                        onClick={() => void sendQuestion(item.prompt, null)}
                        disabled={isStreaming}
                        className="group text-left p-4 rounded-xl border border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/70 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700"
                      >
                        <div className="text-xs font-medium text-emerald-700 mb-1">
                          {item.category}
                        </div>
                        <div className="text-sm font-semibold text-slate-900 group-hover:text-emerald-800 transition-colors">
                          {item.title}
                        </div>
                        <div className="mt-1 text-xs text-slate-600 leading-relaxed">
                          {item.prompt}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-7">
                {activeConversation.messages.map((message) => {
                  if (message.role === "user") {
                    return (
                      <div key={message.id} className="flex flex-col items-end">
                        <div className="max-w-[88%] sm:max-w-[78%] rounded-xl bg-slate-100 border border-slate-200/80 px-4 py-3 text-[15px] leading-relaxed text-slate-900 whitespace-pre-wrap">
                          {message.content}
                        </div>
                        <span className="mt-1.5 text-[11px] text-slate-400 tabular-nums">
                          {formatMessageTime(message.createdAt)}
                        </span>
                      </div>
                    );
                  }

                  const isPending =
                    message.status === "preparing" || message.status === "searching" || message.status === "generating";

                  return (
                    <article
                      key={message.id}
                      className="border-b border-slate-100 pb-6 last:border-b-0 last:pb-2"
                    >
                      <div className="flex items-center justify-between gap-4 mb-2.5">
                        <div className="flex items-center gap-2 text-xs text-slate-500">
                          <OptiBotLogo className="w-5 h-5 shrink-0" />
                          <span className="font-semibold text-sm text-slate-900">
                            OptiBot
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">
                            {formatMessageTime(message.createdAt)}
                          </span>
                        </div>

                        {message.status === "done" && message.content && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleCopyAnswer(message.id, message.content)
                            }
                            className="inline-flex items-center gap-1.5 px-2 py-1 text-xs font-medium text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700"
                          >
                            {copiedMessageId === message.id ? (
                              <>
                                <Check
                                  className="w-3.5 h-3.5 text-emerald-700"
                                  aria-hidden="true"
                                />
                                <span className="text-emerald-700">Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>

                      {isPending && !message.content && (
                        <div className="flex items-center gap-2.5 py-2 text-sm text-slate-600">
                          <Loader2
                            className="w-4 h-4 animate-spin text-emerald-700 shrink-0"
                            aria-hidden="true"
                          />
                          <span>
                            {message.status === "preparing"
                              ? "Preparing response..."
                              : message.status === "searching"
                              ? "Searching OptiSigns documentation..."
                              : "Writing answer..."}
                          </span>
                        </div>
                      )}

                      {message.content && (
                        <div className="text-slate-800">
                          <MarkdownContent content={message.content} />
                        </div>
                      )}

                      {message.status === "generating" && message.content && (
                        <div className="mt-2 inline-flex items-center gap-1.5 text-xs text-slate-500">
                          <Loader2
                            className="w-3 h-3 animate-spin text-emerald-700"
                            aria-hidden="true"
                          />
                          <span>Writing answer...</span>
                        </div>
                      )}

                      {message.citations && message.citations.length > 0 && (
                        <CitationsList citations={message.citations} />
                      )}

                      {(message.status === "error" || message.status === "interrupted") && (
                        <div
                          role="alert"
                          className="mt-3 rounded-lg border border-red-200 bg-red-50/80 px-4 py-3 text-sm text-red-900"
                        >
                          <div className="flex items-start gap-2.5">
                            <AlertCircle
                              className="w-4 h-4 text-red-700 shrink-0 mt-0.5"
                              aria-hidden="true"
                            />
                            <div className="flex-1 space-y-2">
                              <div className="font-semibold text-red-950">
                                {message.status === "interrupted" ? (message.error === "Generation stopped" ? "Generation stopped" : "Response interrupted") : "Unable to complete request"}
                              </div>
                              <p className="text-xs text-red-800 leading-relaxed">
                                {message.error || "An unexpected error occurred."}
                              </p>
                              <button
                                type="button"
                                onClick={() =>
                                  handleRetryMessage(activeConversation, message.id)
                                }
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-900 bg-white border border-red-200 hover:bg-red-100/70 rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
                              >
                                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Retry</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}
                <div ref={messagesEndRef} />
              </div>
            )}
          </div>

          {/* Composer */}
          <div className="border-t border-slate-200 bg-white px-4 sm:px-6 py-3.5 shrink-0">
            <form onSubmit={handleSubmit} className="max-w-3xl mx-auto">
              <div className="flex items-end gap-2.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 focus-within:border-emerald-700 focus-within:ring-2 focus-within:ring-emerald-700/15 transition-colors">
                <textarea
                  ref={textareaRef}
                  rows={1}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder={
                    activeConversation
                      ? "Ask a follow-up question about OptiSigns..."
                      : "Ask an OptiSigns support question..."
                  }
                  aria-label="Ask OptiBot a support question"
                  className="flex-1 resize-none bg-transparent text-[15px] leading-relaxed text-slate-900 placeholder:text-slate-400 focus:outline-none max-h-[180px] py-1"
                />

                {isStreaming ? (
                  <button
                    type="button"
                    onClick={handleStopStreaming}
                    aria-label="Stop response"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                    <span>Stop</span>
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={!input.trim()}
                    aria-label="Send question"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-400 rounded-lg transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 focus-visible:ring-offset-1"
                  >
                    <span>Send</span>
                    <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>

              <div className="mt-2 flex items-center justify-between gap-4 text-[11px] text-slate-500">
                <span>
                  Answers are grounded in OptiSigns documentation. Press Enter to send, Shift+Enter for a new line.
                </span>
              </div>
            </form>
          </div>
        </main>
      </div>
    </div>
  );
}
