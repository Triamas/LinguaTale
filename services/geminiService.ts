import { CEFRLevel, Language, QuizQuestion, StoryResponse, StoryStyle, AppLanguage } from "../types";

export interface StoryStreamHandlers {
  onStoryDelta?: (field: "title" | "summary" | "content", delta: string) => void;
  onStoryDone?: (story: { title: string; shortDescription: string; content: string }) => void;
  onStoryFix?: (story: { content: string }) => void;
  onStudyAids?: (aids: { englishTranslation: string; grammarPoint: string }) => void;
  onQuiz?: (quiz: QuizQuestion[]) => void;
}

export interface GenerateStoryParams {
  language: Language;
  level: CEFRLevel;
  topic: string;
  style: StoryStyle;
  outputLanguage: AppLanguage;
  enableQuiz: boolean;
  enableFlashCards: boolean;
  previousContext?: string;
  contentToRewrite?: string;
  signal?: AbortSignal;
}

export const generateStoryStream = async (
  params: GenerateStoryParams,
  handlers: StoryStreamHandlers = {}
): Promise<StoryResponse> => {
  const {
    language,
    level,
    topic,
    style,
    outputLanguage,
    enableQuiz,
    enableFlashCards,
    previousContext,
    contentToRewrite,
    signal,
  } = params;

  const response = await fetch("/api/story", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      "X-LinguaTale-Client": "web",
    },
    body: JSON.stringify({
      language,
      level,
      topic,
      style,
      outputLanguage,
      enableQuiz,
      enableFlashCards,
      previousContext,
      contentToRewrite,
    }),
    signal,
  });

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || "Could not generate story. Please try again.");
  }

  if (!response.body) {
    throw new Error("Streaming is not supported in this browser.");
  }

  const result: StoryResponse = {
    title: "",
    shortDescription: "",
    content: "",
    englishTranslation: "",
    grammarPoint: "",
    quiz: [],
  };

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let receivedStoryDone = false;
  let receivedDone = false;

  const processEventBlock = (block: string) => {
    const normalized = block.replace(/\r\n/g, "\n").trim();
    if (!normalized) return;

    let eventType = "message";
    const dataLines: string[] = [];

    for (const line of normalized.split("\n")) {
      if (line.startsWith("event:")) {
        eventType = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }

    if (dataLines.length === 0) return;
    const rawData = dataLines.join("\n");
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(rawData) as Record<string, unknown>;
    } catch {
      return;
    }

    if (eventType === "story_delta") {
      const field = payload.field;
      const delta = typeof payload.delta === "string" ? payload.delta : "";
      if (!delta) return;
      if (field === "title") {
        result.title += delta;
        handlers.onStoryDelta?.("title", delta);
      } else if (field === "summary") {
        result.shortDescription = (result.shortDescription || "") + delta;
        handlers.onStoryDelta?.("summary", delta);
      } else if (field === "content") {
        result.content += delta;
        handlers.onStoryDelta?.("content", delta);
      }
    } else if (eventType === "story_done") {
      const title = typeof payload.title === "string" ? payload.title : result.title;
      const shortDescription =
        typeof payload.shortDescription === "string"
          ? payload.shortDescription
          : result.shortDescription || "";
      const content = typeof payload.content === "string" ? payload.content : result.content;

      result.title = title;
      result.shortDescription = shortDescription;
      result.content = content;
      receivedStoryDone = true;
      handlers.onStoryDone?.({ title, shortDescription, content });
    } else if (eventType === "story_fix") {
      const content = typeof payload.content === "string" ? payload.content : "";
      if (content) {
        result.content = content;
        handlers.onStoryFix?.({ content });
      }
    } else if (eventType === "study_aids") {
      const englishTranslation =
        typeof payload.englishTranslation === "string" ? payload.englishTranslation : "";
      const grammarPoint =
        typeof payload.grammarPoint === "string" ? payload.grammarPoint : "";

      result.englishTranslation = englishTranslation;
      result.grammarPoint = grammarPoint;
      handlers.onStudyAids?.({ englishTranslation, grammarPoint });
    } else if (eventType === "quiz") {
      const quiz = Array.isArray(payload.quiz) ? (payload.quiz as QuizQuestion[]) : [];
      result.quiz = quiz;
      handlers.onQuiz?.(quiz);
    } else if (eventType === "done") {
      receivedDone = true;
    } else if (eventType === "error") {
      const msg =
        typeof payload.error === "string"
          ? payload.error
          : "Could not generate story. Please try again.";
      throw new Error(msg);
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    buffer = buffer.replace(/\r\n/g, "\n");

    let separatorIndex: number;
    while ((separatorIndex = buffer.indexOf("\n\n")) !== -1) {
      const block = buffer.slice(0, separatorIndex);
      buffer = buffer.slice(separatorIndex + 2);
      processEventBlock(block);
    }
  }

  const remaining = buffer + decoder.decode();
  if (remaining.trim()) {
    for (const block of remaining.replace(/\r\n/g, "\n").split("\n\n")) {
      processEventBlock(block);
    }
  }

  if (!result.content || !receivedStoryDone) {
    throw new Error("Connection interrupted while generating the story. Please try again.");
  }

  // Log softly if stream closed after story_done but before final done marker
  if (!receivedDone) {
    console.warn("Story stream ended before final done event; keeping completed story text.");
  }

  return result;
};

export const generateStory = async (
  language: Language,
  level: CEFRLevel,
  topic: string,
  style: StoryStyle,
  outputLanguage: AppLanguage,
  enableQuiz: boolean,
  enableFlashCards: boolean,
  previousContext?: string,
  contentToRewrite?: string,
  signal?: AbortSignal
): Promise<StoryResponse> => {
  return generateStoryStream({
    language,
    level,
    topic,
    style,
    outputLanguage,
    enableQuiz,
    enableFlashCards,
    previousContext,
    contentToRewrite,
    signal,
  });
};

export const generateSpeech = async (
  text: string,
  voiceName: string = "Kore",
  signal?: AbortSignal
): Promise<string> => {
  const response = await fetch("/api/speech", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-LinguaTale-Client": "web",
    },
    body: JSON.stringify({ text, voiceName }),
    signal,
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok || !data.audio) {
    throw new Error(data.error || "Failed to generate speech audio.");
  }

  return data.audio as string;
};
