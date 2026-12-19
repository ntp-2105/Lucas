import { MODEL_NAME, OPTIBOT_FILE_SEARCH_STORE } from "./config.ts";
import { type CitationItem, normalizeCitationFromAnnotation, collectCitationsFromSteps } from "./citations.ts";
import express, { type Request, type Response } from "express";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI } from "@google/genai";
import { StreamState, StreamStateError } from "./stream-state.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const SYSTEM_INSTRUCTION = `You are OptiBot, the customer-support bot for OptiSigns.com.
• Tone: helpful, factual, concise.
• Only answer using the uploaded docs.
• Max 5 bullet points; else link to the doc.
• Cite up to 3 "Article URL:" lines per reply.`;

interface ChatHistoryTurn {
  role: "user" | "assistant";
  content: string;
}

interface ChatRequestBody {
  message?: unknown;
  previousInteractionId?: unknown;
  history?: unknown;
}

function getGenAIClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) {
    throw new ApiConfigError(
      "GEMINI_API_KEY is not configured on the server. Add your project API key in .env.local or AI Studio Settings > Secrets.",
      403
    );
  }
  return new GoogleGenAI({
    apiKey: apiKey.trim(),
    httpOptions: { headers: { "User-Agent": "aistudio-build" } },
  });
}

class ApiConfigError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 500) {
    super(message);
    this.name = "ApiConfigError";
    this.statusCode = statusCode;
  }
}

function extractErrorDetails(err: unknown): { message: string; status: number; code?: string } {
  if (err instanceof ApiConfigError) {
    return { message: err.message, status: err.statusCode, code: "CONFIG_ERROR" };
  }

  const anyErr = err as {
    status?: number;
    code?: number | string;
    message?: string;
    error?: { code?: number; message?: string; status?: string };
  };

  const status =
    typeof anyErr?.status === "number"
      ? anyErr.status
      : typeof anyErr?.error?.code === "number"
        ? anyErr.error.code
        : 500;
  const rawMessage = anyErr?.error?.message || anyErr?.message || "Unexpected error communicating with Gemini API.";
  const statusStr = anyErr?.error?.status || (typeof anyErr?.code === "string" ? anyErr.code : undefined);

  if (status === 403 || rawMessage.includes("PERMISSION_DENIED")) {
    return {
      status: 403,
      code: "PERMISSION_DENIED",
      message:
        "Permission denied when accessing Gemini or the OptiSigns File Search store. Please check that GEMINI_API_KEY in .env.local or AI Studio Settings > Secrets belongs to the same Google project that owns the knowledge base store.",
    };
  }
  if (status === 400 && (rawMessage.includes("API_KEY_INVALID") || rawMessage.includes("API key not valid"))) {
    return {
      status: 400,
      code: "API_KEY_INVALID",
      message: "The configured GEMINI_API_KEY is invalid. Please verify it in Settings > Secrets.",
    };
  }
  if (status === 429 || rawMessage.includes("RESOURCE_EXHAUSTED")) {
    return {
      status: 429,
      code: "RESOURCE_EXHAUSTED",
      message: "Rate limit or quota exceeded on the Gemini API key. Please wait a moment and try again.",
    };
  }
  if (status === 404 || rawMessage.includes("NOT_FOUND")) {
    return {
      status: 404,
      code: statusStr || "NOT_FOUND",
      message: rawMessage,
    };
  }

  return {
    status,
    code: statusStr,
    message: rawMessage,
  };
}

function sanitizeHistory(raw: unknown): ChatHistoryTurn[] {
  if (!Array.isArray(raw)) return [];
  const valid: ChatHistoryTurn[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if ((rec.role === "user" || rec.role === "assistant") && typeof rec.content === "string") {
      const content = rec.content.trim();
      if (content.length > 0) {
        valid.push({ role: rec.role, content: content.slice(0, 16000) });
      }
    }
  }
  // Keep recent turns to stay well within context limits
  return valid.slice(-24);
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: "1mb" }));

  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({
      ok: true,
      configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      store: OPTIBOT_FILE_SEARCH_STORE,
    });
  });

  app.post("/api/chat", async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as ChatRequestBody;
    const message = typeof body.message === "string" ? body.message.trim() : "";
    const previousInteractionId =
      typeof body.previousInteractionId === "string" && body.previousInteractionId.trim()
        ? body.previousInteractionId.trim()
        : undefined;
    const history = sanitizeHistory(body.history);

    if (!message) {
      res.status(400).json({ error: "Please enter a question for OptiBot." });
      return;
    }
    if (message.length > 10000) {
      res.status(400).json({ error: "Question is too long. Please shorten it under 10,000 characters." });
      return;
    }

    let ai: GoogleGenAI;
    try {
      ai = getGenAIClient();
    } catch (err) {
      const details = extractErrorDetails(err);
      res.status(details.status).json({ error: details.message, code: details.code });
      return;
    }

    // Set up SSE headers
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    let clientClosed = false;
    res.on("close", () => {
      if (!res.writableEnded) {
        clientClosed = true;
      }
    });

    const writeEvent = (payload: Record<string, unknown>) => {
      if (clientClosed || res.writableEnded) return;
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    const tools = [
      {
        type: "file_search" as const,
        file_search_store_names: [OPTIBOT_FILE_SEARCH_STORE],
      },
    ];

    const requestOptions = { maxRetries: 1, timeout: 45000 };

    const runStreamAttempt = async (usePrevId: boolean) => {
      if (usePrevId && previousInteractionId) {
        return ai.interactions.create(
          {
            model: MODEL_NAME,
            input: message,
            previous_interaction_id: previousInteractionId,
            system_instruction: SYSTEM_INSTRUCTION,
            tools,
            stream: true,
          },
          requestOptions
        );
      }

      if (history.length > 0) {
        const replaySteps = [
          ...history.map((turn) => ({
            type: turn.role === "user" ? ("user_input" as const) : ("model_output" as const),
            content: [{ type: "text" as const, text: turn.content }],
          })),
          {
            type: "user_input" as const,
            content: [{ type: "text" as const, text: message }],
          },
        ];

        return ai.interactions.create(
          {
            model: MODEL_NAME,
            input: replaySteps,
            system_instruction: SYSTEM_INSTRUCTION,
            tools,
            stream: true,
          },
          requestOptions
        );
      }

      return ai.interactions.create(
        {
          model: MODEL_NAME,
          input: message,
          system_instruction: SYSTEM_INSTRUCTION,
          tools,
          stream: true,
        },
        requestOptions
      );
    };

    let streamState = new StreamState();
    const citationMap = new Map<string, CitationItem>();

    const consumeStream = async (stream: Awaited<ReturnType<typeof runStreamAttempt>>) => {
      for await (const event of stream) {
        if (clientClosed) break;

        const status = streamState.observe(event);
        if (status) writeEvent({ type: "status", status });
        if (event.event_type === "step.delta") {
          const delta = event.delta as Record<string, unknown>;
          const deltaType = delta?.type;

          if (deltaType === "text" && typeof delta.text === "string" && delta.text.length > 0) {
            writeEvent({ type: "delta", text: delta.text });
          } else if (deltaType === "text_annotation_delta" && Array.isArray(delta.annotations)) {
            for (const ann of delta.annotations) {
              if (ann && typeof ann === "object") {
                normalizeCitationFromAnnotation(ann as Record<string, unknown>, citationMap);
              }
            }
            if (citationMap.size > 0) {
              writeEvent({ type: "citations", citations: Array.from(citationMap.values()) });
            }
          }
        } else if (event.event_type === "interaction.completed") {
          const maybeSteps = (event.interaction as { steps?: unknown[] } | undefined)?.steps;
          collectCitationsFromSteps(maybeSteps, citationMap);
        } else if (event.event_type === "error") {
          const errObj = (event as unknown as { error?: { message?: string; code?: string } }).error;
          throw new Error(errObj?.message || "Gemini interaction failed during streaming.");
        }
      }
    };

    try {
      writeEvent({ type: "status", status: "preparing" });

      try {
        const stream = await runStreamAttempt(Boolean(previousInteractionId));
        await consumeStream(stream);
      } catch (primaryErr) {
        // If previous_interaction_id expired or is invalid (400/404) and no text was emitted yet,
        // seamlessly fall back to replaying the conversation turns.
        const details = extractErrorDetails(primaryErr);
        const canFallbackToReplay =
          Boolean(previousInteractionId) &&
          !streamState.emittedText &&
          history.length > 0 &&
          (details.status === 400 || details.status === 404);

        if (!canFallbackToReplay) {
          throw primaryErr;
        }

        streamState = new StreamState();
        citationMap.clear();
        writeEvent({ type: "citations", citations: [] });
        writeEvent({ type: "status", status: "preparing" });
        const fallbackStream = await runStreamAttempt(false);
        await consumeStream(fallbackStream);
      }

      if (clientClosed) return;
      streamState.requireCompleted();
      // Optional citation enrichment only after explicit upstream completion.
      if (streamState.interactionId && citationMap.size === 0) {
        try {
          const completed = await ai.interactions.get(streamState.interactionId);
          streamState.observeSteps(completed.steps);
          collectCitationsFromSteps(completed.steps as unknown[] | undefined, citationMap);
        } catch {
          // Non-fatal: proceed with whatever we already streamed
        }
      }

      if (!clientClosed) {
        writeEvent({
          type: "done",
          interactionId: streamState.interactionId,
          retrieval: streamState.retrieval,
          citations: Array.from(citationMap.values()),
        });
      }
    } catch (err) {
      if (!clientClosed) {
        const details = extractErrorDetails(err);
        writeEvent({
          type: "error",
          error: details.message,
          code: err instanceof StreamStateError ? err.code : details.code,
          status: details.status,
        });
      }
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`OptiBot server listening on http://localhost:${PORT}`);
  });
}

createApp().catch((err) => {
  console.error("Failed to start OptiBot server:", err);
  process.exit(1);
});
