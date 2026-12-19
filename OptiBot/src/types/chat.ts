export interface Citation {
  id: string;
  title: string;
  source?: string;
  uri?: string;
  pageNumber?: number;
  excerpt?: string;
}

export type MessageStatus = "preparing" | "searching" | "generating" | "done" | "error" | "interrupted";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: number;
  citations?: Citation[];
  status?: MessageStatus;
  error?: string;
  retrieval?: { attempted: boolean; resultsReceived: boolean };
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  previousInteractionId?: string;
  messages: ChatMessage[];
}

export interface StarterPrompt {
  category: string;
  title: string;
  prompt: string;
}
