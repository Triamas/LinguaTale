
import React, { useState, useMemo, useEffect, useRef } from 'react';
import { BookOpen, Languages, HelpCircle, CheckCircle2, XCircle, ArrowLeft, ArrowRight, Loader2, Bookmark, Maximize2, Minimize2, Sparkles, Layers, GraduationCap, ChevronDown, Volume2, Square } from 'lucide-react';
import { StoryResponse, StoryStyle, CEFRLevel } from '../types';
import { LEVELS } from '../constants';
import { generateSpeech } from '../services/geminiService';

interface StoryDisplayProps {
  story: StoryResponse;
  storyKey?: string;
  language: string;
  storyStyle: StoryStyle;
  styleLabel: string;
  level: string;
  onNextPage: () => void;
  onPrevPage: () => void;
  canGoPrev: boolean;
  canGoNext: boolean;
  hasNextPageInHistory: boolean;
  isGeneratingNext: boolean;
  isStreamingStory?: boolean;
  isLoadingStudyAids?: boolean;
  isLoadingQuiz?: boolean;
  currentPage: number;
  translations: Record<string, string>;
  isBookmarked: boolean;
  onToggleBookmark: () => void;
  isFocused: boolean;
  onToggleFocus: () => void;
  showQuiz: boolean;
  showFlashCards: boolean;
  onFlashCardToggle: (word: string, translation: string, isSaved: boolean) => void;
  onLevelChange: (level: CEFRLevel) => void;
  onPrefetchNextPage?: () => void;
}

interface TextSegment {
  type: 'text' | 'vocab';
  content: string;
  translation?: string;
  pre?: string;
  post?: string;
}

interface VocabItem {
  word: string;
  translation: string;
}

interface UITooltipProps {
  content: string;
  children: React.ReactNode;
  position?: 'top' | 'bottom' | 'left' | 'right' | 'bottom-right';
  className?: string;
}

const UITooltip: React.FC<UITooltipProps> = ({ content, children, position = 'top', className = '' }) => {
  const positionClasses: Record<string, string> = {
    top: 'bottom-full left-1/2 -translate-x-1/2 mb-2',
    bottom: 'top-full left-1/2 -translate-x-1/2 mt-2',
    left: 'right-full top-1/2 -translate-y-1/2 mr-3',
    right: 'left-full top-1/2 -translate-y-1/2 ml-3',
    'bottom-right': 'top-full right-0 mt-2',
  };

  const arrowClasses: Record<string, string> = {
    top: 'top-full left-1/2 -translate-x-1/2 border-t-gray-900 dark:border-t-white border-x-transparent border-b-transparent',
    bottom: 'bottom-full left-1/2 -translate-x-1/2 border-b-gray-900 dark:border-b-white border-x-transparent border-t-transparent',
    left: 'left-full top-1/2 -translate-y-1/2 border-l-gray-900 dark:border-l-white border-y-transparent border-r-transparent',
    right: 'right-full top-1/2 -translate-y-1/2 border-r-gray-900 dark:border-r-white border-y-transparent border-l-transparent',
    'bottom-right': 'bottom-full right-3 border-b-gray-900 dark:border-b-white border-x-transparent border-t-transparent',
  };

  return (
    <div className={`group/tooltip relative flex items-center justify-center hover:z-50 ${className}`}>
      {children}
      <div 
        role="tooltip"
        className={`pointer-events-none absolute z-50 hidden whitespace-nowrap rounded-lg bg-gray-900 px-3 py-2 text-xs font-semibold text-white shadow-xl opacity-0 transition-opacity duration-200 group-hover/tooltip:flex group-hover/tooltip:opacity-100 dark:bg-white dark:text-gray-900 ${positionClasses[position]}`}
      >
        {content}
        <div className={`absolute border-[6px] ${arrowClasses[position]}`}></div>
      </div>
    </div>
  );
};

const CJK_CHAR_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const WORD_CHAR_RE = /[\p{L}\p{N}\p{M}_'-]/u;

const deduplicateVocabTags = (text: string): string => {
  if (!text || !text.includes('{')) return text;

  const tagRegex = /\{([^{}|]+?)\s*\|\s*([^{}|]+?)\}/g;
  let result = '';
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tagRegex.exec(text)) !== null) {
    result += text.slice(lastIndex, match.index);

    const rawWord = match[1].trim();
    const rawTranslation = match[2].trim();

    if (rawWord && rawTranslation) {
      const trailingSpacesMatch = result.match(/[ \t]+$/);
      const trailingSpacesLen = trailingSpacesMatch ? trailingSpacesMatch[0].length : 0;
      const beforeSpaces = trailingSpacesLen > 0 ? result.slice(0, -trailingSpacesLen) : result;

      let dedupedWord = rawWord;

      if (beforeSpaces.length >= rawWord.length) {
        const candidateStart = beforeSpaces.length - rawWord.length;
        const candidateSlice = beforeSpaces.slice(candidateStart);

        if (candidateSlice.toLocaleLowerCase() === rawWord.toLocaleLowerCase()) {
          const charBefore = candidateStart > 0 ? beforeSpaces[candidateStart - 1] : '';
          const isValidBoundary =
            candidateStart === 0 ||
            CJK_CHAR_RE.test(rawWord) ||
            !WORD_CHAR_RE.test(charBefore);

          if (isValidBoundary) {
            result = beforeSpaces.slice(0, candidateStart);
            dedupedWord = candidateSlice;
          }
        }
      }

      result += `{${dedupedWord}|${rawTranslation}}`;
    } else {
      result += match[0];
    }

    lastIndex = tagRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    result += text.slice(lastIndex);
  }

  return result;
};

/**
 * Robustly parses text into segments and attaches orphan punctuation to the relevant vocab word.
 * This ensures that "word." or "(word)" wraps as a single unit.
 */
const parseParagraph = (text: string): TextSegment[] => {
  if (!text) return [];

  const regex = /\{([^{}|]+?)\s*\|\s*([^{}|]+?)\}/g;
  const rawSegments: TextSegment[] = [];
  let lastIndex = 0;
  let match;

  // 1. Initial Split
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      rawSegments.push({
        type: 'text',
        content: text.slice(lastIndex, match.index)
      });
    }

    const word = match[1].trim();
    const translation = match[2].trim();

    if (word && translation) {
      rawSegments.push({
        type: 'vocab',
        content: word,
        translation: translation
      });
    } else {
      // Fallback for malformed tags
      rawSegments.push({
        type: 'text',
        content: match[0]
      });
    }

    lastIndex = regex.lastIndex;
  }

  if (lastIndex < text.length) {
    rawSegments.push({
      type: 'text',
      content: text.slice(lastIndex)
    });
  }

  // 2. Post-process to glue punctuation
  const PREFIX_RE = /([(\["'“‘«¿¡]+)$/;
  const SUFFIX_RE = /^([.,!?:;:)\]"'”’»]+)/;

  for (let i = 0; i < rawSegments.length; i++) {
    const segment = rawSegments[i];
    if (segment.type === 'vocab') {
      if (i > 0 && rawSegments[i - 1].type === 'text') {
        const prev = rawSegments[i - 1];
        const match = prev.content.match(PREFIX_RE);
        if (match) {
          const punctuation = match[1];
          segment.pre = (segment.pre || '') + punctuation;
          prev.content = prev.content.slice(0, -punctuation.length);
        }
      }

      if (i < rawSegments.length - 1 && rawSegments[i + 1].type === 'text') {
        const next = rawSegments[i + 1];
        const match = next.content.match(SUFFIX_RE);
        if (match) {
          const punctuation = match[1];
          segment.post = (segment.post || '') + punctuation;
          next.content = next.content.slice(punctuation.length);
        }
      }
    }
  }

  return rawSegments.filter(s => s.type === 'vocab' || s.content.length > 0);
};

/**
 * Returns accessible theme classes based on the story style.
 * Using "Lora" (serif) for story text to make it feel more book-like.
 */
const getThemeForStyle = (style: StoryStyle) => {
  // Base prose styles with better font stack and leading
  const baseProse = "prose-lg md:prose-xl leading-loose font-serif text-gray-800 dark:text-gray-200";
  const baseContainer = "w-full max-w-4xl mx-auto overflow-hidden rounded-3xl bg-white dark:bg-[#111827] shadow-2xl shadow-indigo-200/20 ring-1 ring-gray-900/5 dark:ring-gray-800 transition-all duration-500 ease-in-out";
  
  switch (style) {
    case "Adventure":
    case "Mystery":
    case "Thriller":
    case "History":
    case "Biography":
    case "Serious":
      return {
        container: `${baseContainer}`,
        headerBg: "bg-slate-900 dark:bg-black",
        prose: `${baseProse} prose-slate dark:prose-invert`
      };
    
    case "Bedtime":
    case "Romance":
    case "Fantasy":
      return {
        container: `${baseContainer}`,
        headerBg: "bg-indigo-900 dark:bg-indigo-950",
        prose: `${baseProse} prose-indigo dark:prose-invert`
      };

    case "News":
      return {
        container: `${baseContainer} font-sans`, // News usually Sans
        headerBg: "bg-gray-900 dark:bg-gray-950",
        prose: `prose-lg md:prose-xl leading-normal text-gray-800 dark:text-gray-200 prose-gray dark:prose-invert font-sans` 
      };
    
    case "Sci-Fi":
      return {
        container: `${baseContainer} font-sans`,
        headerBg: "bg-blue-900 dark:bg-blue-950",
        prose: `prose-lg md:prose-xl leading-loose text-gray-800 dark:text-gray-200 prose-blue dark:prose-invert font-sans`
      };

    case "Dialogue":
      return {
        container: `${baseContainer} font-sans`,
        headerBg: "bg-teal-800 dark:bg-teal-900",
        prose: `prose-lg md:prose-xl leading-loose text-gray-800 dark:text-gray-200 prose-teal dark:prose-invert font-sans space-y-6` 
      };
      
    case "Diary":
       return {
         container: `${baseContainer}`,
         headerBg: "bg-stone-700 dark:bg-stone-800",
         prose: `${baseProse} prose-stone dark:prose-invert italic`
       };

    default: // Standard, Funny
      return {
        container: `${baseContainer}`,
        headerBg: "bg-indigo-600 dark:bg-indigo-700",
        prose: `${baseProse} prose-indigo dark:prose-invert`
      };
  }
};

export const StoryDisplay: React.FC<StoryDisplayProps> = ({ 
  story, 
  storyKey,
  language, 
  storyStyle,
  styleLabel, 
  level,
  onNextPage,
  onPrevPage,
  canGoPrev,
  canGoNext,
  hasNextPageInHistory,
  isGeneratingNext,
  isStreamingStory = false,
  isLoadingStudyAids = false,
  isLoadingQuiz = false,
  currentPage,
  translations,
  isBookmarked,
  onToggleBookmark,
  isFocused,
  onToggleFocus,
  showQuiz,
  showFlashCards,
  onFlashCardToggle,
  onLevelChange,
  onPrefetchNextPage
}) => {
  const [showTranslation, setShowTranslation] = useState(false);
  const [activeTooltipId, setActiveTooltipId] = useState<string | null>(null);
  const [quizAnswers, setQuizAnswers] = useState<Record<number, string>>({});
  const [activeTab, setActiveTab] = useState<'quiz' | 'flashcards'>('quiz');
  const [flippedCards, setFlippedCards] = useState<Set<string>>(new Set());
  const [isPlaying, setIsPlaying] = useState(false);
  const [speechError, setSpeechError] = useState<string | null>(null);
  const isPlayingRef = useRef(false);
  const playbackSessionRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const prefetchAbortControllerRef = useRef<AbortController | null>(null);
  const prefetchedSpeechRef = useRef<{ sessionId: number; text: string; promise: Promise<string> } | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const audioSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const utteranceQueueRef = useRef<string[]>([]);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  // Default to the first available tab if one is disabled
  useEffect(() => {
    if (showQuiz && !showFlashCards) setActiveTab('quiz');
    else if (!showQuiz && showFlashCards) setActiveTab('flashcards');
    else if (showQuiz && showFlashCards && activeTab === 'quiz') setActiveTab('quiz'); // Preserve unless invalid
  }, [showQuiz, showFlashCards]);

  const effectiveStoryKey = storyKey ?? story;

  useEffect(() => {
    setShowTranslation(false);
    setActiveTooltipId(null);
    setQuizAnswers({});
    setFlippedCards(new Set());
    setSpeechError(null);
    stopSpeech();
    // If both are enabled, default back to quiz on new story/page load
    if (showQuiz) setActiveTab('quiz');
    else if (showFlashCards) setActiveTab('flashcards');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [effectiveStoryKey]);

  // Cleanup AudioContext on unmount
  useEffect(() => {
    return () => {
      stopSpeech();
      if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
        audioContextRef.current.close().catch(() => {});
      }
      audioContextRef.current = null;
    };
  }, []);

  const ensureAudioContext = (): AudioContext => {
    if (!audioContextRef.current || audioContextRef.current.state === 'closed') {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      audioContextRef.current = new AudioCtx();
    }
    return audioContextRef.current;
  };

  const stopSpeech = () => {
    playbackSessionRef.current += 1;
    setIsPlaying(false);
    isPlayingRef.current = false;

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }

    if (prefetchAbortControllerRef.current) {
      prefetchAbortControllerRef.current.abort();
      prefetchAbortControllerRef.current = null;
    }
    prefetchedSpeechRef.current = null;

    if (audioSourceRef.current) {
      audioSourceRef.current.onended = null;
      try {
        audioSourceRef.current.stop();
      } catch {
        // Ignore if already stopped
      }
      audioSourceRef.current.disconnect();
      audioSourceRef.current = null;
    }

    utteranceQueueRef.current = [];
  };

  const cleanTextForSpeech = (text: string) => {
    // Deduplicate any legacy "word {word|translation}" pairs before removing tags
    return deduplicateVocabTags(text).replace(/\{([^{}|]+?)\s*\|\s*([^{}|]+?)\}/g, '$1');
  };

  const splitLongSegment = (segment: string, maxChunkLength: number): string[] => {
    const trimmed = segment.trim();
    if (!trimmed) return [];
    if (trimmed.length <= maxChunkLength) return [trimmed];

    const clauses = trimmed
      .replace(/([,;:\u3001\uff0c\uff1b\uff1a\u2014\u2013]+["'\u201d\u2019\u300d\u300f\)\]]*)(?=\s|[^\s])/g, '$1\n')
      .split(/\n+/)
      .map(s => s.trim())
      .filter(Boolean);

    const chunks: string[] = [];
    let current = '';

    const pushHardSliced = (text: string) => {
      const codePoints = Array.from(text);
      let slice = '';
      for (const ch of codePoints) {
        if (slice.length + ch.length > maxChunkLength) {
          if (slice.trim()) chunks.push(slice.trim());
          slice = ch;
        } else {
          slice += ch;
        }
      }
      if (slice.trim()) chunks.push(slice.trim());
    };

    const appendPart = (part: string) => {
      if (part.length > maxChunkLength) {
        if (current) {
          chunks.push(current);
          current = '';
        }
        const words = part.split(/\s+/).filter(Boolean);
        if (words.length > 1) {
          for (const word of words) {
            if (word.length > maxChunkLength) {
              if (current) {
                chunks.push(current);
                current = '';
              }
              pushHardSliced(word);
            } else if (!current) {
              current = word;
            } else if (current.length + 1 + word.length <= maxChunkLength) {
              current += ` ${word}`;
            } else {
              chunks.push(current);
              current = word;
            }
          }
          if (current) {
            chunks.push(current);
            current = '';
          }
        } else {
          pushHardSliced(part);
        }
        return;
      }

      if (!current) {
        current = part;
      } else if (current.length + 1 + part.length <= maxChunkLength) {
        current += ` ${part}`;
      } else {
        chunks.push(current);
        current = part;
      }
    };

    for (const clause of clauses) {
      appendPart(clause);
    }
    if (current) chunks.push(current);

    return chunks;
  };

  const splitTextForSpeech = (text: string, maxChunkLength = 500): string[] => {
    const normalized = text.replace(/\\n/g, '\n').replace(/\r\n/g, '\n');
    const paragraphs = normalized.split(/\n+/).map(p => p.trim()).filter(Boolean);
    const result: string[] = [];

    for (const paragraph of paragraphs) {
      const sentences = paragraph
        // Split after CJK / full-width sentence terminators even without spaces
        .replace(/([\u3002\uff01\uff1f\uff0e\u2026]+["'\u201d\u2019\u300d\u300f\)\]]*)/g, '$1\n')
        // Split after ASCII sentence terminators followed by whitespace
        .replace(/([.!?]+["'\u201d\u2019\)\]]*)\s+/g, '$1\n')
        .split(/\n+/)
        .map(s => s.trim())
        .filter(Boolean);

      for (const sentence of sentences) {
        result.push(...splitLongSegment(sentence, maxChunkLength));
      }
    }

    return result;
  };

  const getSpeechRate = (cefrLevel: string): number => {
    if (cefrLevel.startsWith('A1')) return 0.7;
    if (cefrLevel.startsWith('A2')) return 0.8;
    if (cefrLevel.startsWith('B1')) return 0.9;
    if (cefrLevel.startsWith('B2')) return 0.95;
    if (cefrLevel.startsWith('C1') || cefrLevel.startsWith('C2')) return 1.0;
    return 0.9;
  };

  const prefetchNextSentence = (sessionId: number, voiceName: string) => {
    if (!isPlayingRef.current || playbackSessionRef.current !== sessionId) return;
    const nextText = utteranceQueueRef.current[0];
    if (!nextText) return;
    if (prefetchedSpeechRef.current && prefetchedSpeechRef.current.sessionId === sessionId && prefetchedSpeechRef.current.text === nextText) {
      return;
    }

    if (prefetchAbortControllerRef.current) {
      prefetchAbortControllerRef.current.abort();
    }
    const controller = new AbortController();
    prefetchAbortControllerRef.current = controller;
    const promise = generateSpeech(nextText, voiceName, controller.signal);
    promise.catch(() => {});
    prefetchedSpeechRef.current = { sessionId, text: nextText, promise };
  };

  const playNextSentence = async (sessionId: number) => {
    if (!isPlayingRef.current || playbackSessionRef.current !== sessionId) {
      return;
    }

    if (utteranceQueueRef.current.length === 0) {
      setIsPlaying(false);
      isPlayingRef.current = false;
      return;
    }

    const text = utteranceQueueRef.current.shift();
    if (!text) {
      playNextSentence(sessionId);
      return;
    }

    try {
      const voiceName = 'Kore';
      let base64Audio: string;

      const prefetched = prefetchedSpeechRef.current;
      if (prefetched && prefetched.sessionId === sessionId && prefetched.text === text) {
        prefetchedSpeechRef.current = null;
        abortControllerRef.current = prefetchAbortControllerRef.current;
        prefetchAbortControllerRef.current = null;
        base64Audio = await prefetched.promise;
      } else {
        const controller = new AbortController();
        abortControllerRef.current = controller;
        base64Audio = await generateSpeech(text, voiceName, controller.signal);
      }

      if (!isPlayingRef.current || playbackSessionRef.current !== sessionId) return;

      const binaryString = window.atob(base64Audio);
      const len = binaryString.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        bytes[i] = binaryString.charCodeAt(i);
      }

      const audioCtx = ensureAudioContext();
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume();
      }

      if (!isPlayingRef.current || playbackSessionRef.current !== sessionId) return;

      const rate = getSpeechRate(level);
      let source: AudioBufferSourceNode;

      try {
        const bufferCopy = bytes.buffer.slice(0);
        const buffer = await audioCtx.decodeAudioData(bufferCopy);
        source = audioCtx.createBufferSource();
        source.buffer = buffer;
      } catch {
        // Fallback to headerless 24kHz mono 16-bit PCM
        const sampleCount = Math.floor(bytes.length / 2);
        const floats = new Float32Array(sampleCount);
        const dataView = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
        for (let i = 0; i < sampleCount; i++) {
          const int16 = dataView.getInt16(i * 2, true);
          floats[i] = int16 / 32768;
        }
        const buffer = audioCtx.createBuffer(1, Math.max(1, sampleCount), 24000);
        buffer.getChannelData(0).set(floats);
        source = audioCtx.createBufferSource();
        source.buffer = buffer;
      }

      if (!isPlayingRef.current || playbackSessionRef.current !== sessionId) return;

      source.playbackRate.value = rate;
      source.connect(audioCtx.destination);

      source.onended = () => {
        if (isPlayingRef.current && playbackSessionRef.current === sessionId) {
          if (utteranceQueueRef.current.length > 0) {
            playNextSentence(sessionId);
          } else {
            setIsPlaying(false);
            isPlayingRef.current = false;
          }
        }
      };

      audioSourceRef.current = source;
      source.start(0);
      prefetchNextSentence(sessionId, voiceName);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return;
      }
      if (playbackSessionRef.current === sessionId) {
        console.error("Speech generation error:", error);
        setSpeechError(error instanceof Error ? error.message : "Failed to play audio.");
        setIsPlaying(false);
        isPlayingRef.current = false;
      }
    }
  };

  const handleReadAloud = () => {
    setSpeechError(null);

    if (isPlaying) {
      stopSpeech();
      return;
    }

    const textToRead = cleanTextForSpeech(story.content || "").trim();
    if (!textToRead) {
      setSpeechError("No story text available to read aloud.");
      return;
    }

    // Unlock/resume AudioContext synchronously inside user click gesture for browser autoplay compliance
    try {
      const audioCtx = ensureAudioContext();
      if (audioCtx.state === 'suspended') {
        void audioCtx.resume();
      }
    } catch {
      setSpeechError("Audio playback is not supported in this browser.");
      return;
    }

    const sentences = splitTextForSpeech(textToRead, 500);
    if (sentences.length === 0) {
      setSpeechError("No story text available to read aloud.");
      return;
    }

    stopSpeech();
    const sessionId = playbackSessionRef.current;
    utteranceQueueRef.current = sentences;

    setIsPlaying(true);
    isPlayingRef.current = true;
    void playNextSentence(sessionId);
  };

  const displayContent = useMemo(() => {
    if (!story.content) return '';
    const trimmedStreaming = isStreamingStory
      ? story.content.replace(/\{[^{}]*$/, '')
      : story.content;
    return deduplicateVocabTags(trimmedStreaming);
  }, [story.content, isStreamingStory]);

  const paragraphs = useMemo(() => {
    if (!displayContent) return [];
    const normalizedContent = displayContent.replace(/\\n/g, '\n');
    return normalizedContent.split(/\n+/).filter(p => p.trim().length > 0);
  }, [displayContent]);

  // Extract all vocabulary for Flash Cards
  const vocabList = useMemo(() => {
    if (!displayContent) return [];
    const regex = /\{([^{}|]+?)\s*\|\s*([^{}|]+?)\}/g;
    const list: VocabItem[] = [];
    let match;
    const seen = new Set<string>();

    while ((match = regex.exec(displayContent)) !== null) {
      const word = match[1].trim();
      const translation = match[2].trim();
      const key = word.toLocaleLowerCase();
      if (word && translation && !seen.has(key)) {
        list.push({ word, translation });
        seen.add(key);
      }
    }
    return list;
  }, [displayContent]);

  const handleBackgroundClick = () => {
    setActiveTooltipId(null);
  };

  const handleQuizOptionClick = (questionIndex: number, option: string) => {
    setQuizAnswers(prev => ({
      ...prev,
      [questionIndex]: option
    }));
  };

  const toggleCardFlip = (vocabItem: VocabItem) => {
    const cardKey = vocabItem.word.toLocaleLowerCase();
    const isCurrentlyFlipped = flippedCards.has(cardKey);
    setFlippedCards(prev => {
      const newSet = new Set(prev);
      if (isCurrentlyFlipped) {
        newSet.delete(cardKey);
      } else {
        newSet.add(cardKey);
      }
      return newSet;
    });
    onFlashCardToggle(vocabItem.word, vocabItem.translation, !isCurrentlyFlipped);
  };

  const theme = getThemeForStyle(storyStyle);
  const hasTabs = showQuiz && showFlashCards;

  return (
    <div className={`animate-fade-in-up ${theme.container}`}>
      {/* Header - Removed overflow-hidden and added z-30 to prevent tooltip clipping */}
      <div className={`border-b border-white/10 px-6 py-5 text-white transition-colors duration-300 ${theme.headerBg} relative z-30`}>
        {/* Subtle noise/texture overlay for premium feel */}
        <div className="absolute inset-0 opacity-10 bg-[url('https://www.transparenttextures.com/patterns/stardust.png')] pointer-events-none"></div>
        
        <div className="relative flex items-center justify-between z-10 font-sans">
          <div className="flex items-center space-x-3">
            <div className="p-2 rounded-xl bg-white/10 backdrop-blur-sm">
               <BookOpen className="h-5 w-5 opacity-90" />
            </div>
            <div className="flex flex-col">
              <span className="font-bold text-lg leading-tight tracking-tight">{language}</span>
              <span className="text-xs font-medium opacity-70 uppercase tracking-wider">{styleLabel}</span>
            </div>
          </div>
          <div className="flex items-center gap-4">
             <div className="flex items-center gap-3 bg-black/20 backdrop-blur-md rounded-full px-4 py-1.5 border border-white/10">
                <span className="opacity-90 text-xs font-bold uppercase tracking-wider">{translations.page} {currentPage}</span>
                <div className="h-3 w-px bg-white/20" />
                
                {/* Level Selector Badge */}
                <UITooltip content="Change Proficiency Level" position="bottom">
                  <div className="relative group cursor-pointer">
                    <span 
                      className="flex items-center gap-1 text-xs font-bold text-white hover:text-indigo-200 transition-colors"
                    >
                        {level}
                        <ChevronDown className="h-3 w-3 opacity-80" />
                    </span>
                    <select
                      value={level}
                      onChange={(e) => onLevelChange(e.target.value as CEFRLevel)}
                      className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                      aria-label="Change Level"
                      disabled={isGeneratingNext}
                    >
                       {LEVELS.map(l => (
                         <option key={l} value={l} className="text-gray-900 bg-white dark:bg-gray-800 dark:text-gray-100">
                           {l}
                         </option>
                       ))}
                    </select>
                  </div>
                </UITooltip>
             </div>
             
             {/* Focus Toggle */}
             <UITooltip content={isFocused ? "Exit Focus Mode" : "Enter Focus Mode"} position="bottom-right">
               <button 
                  onClick={onToggleFocus}
                  className="p-2 rounded-full hover:bg-white/10 transition-colors focus:outline-none text-white/80 hover:text-white"
               >
                  {isFocused ? <Minimize2 className="h-5 w-5" /> : <Maximize2 className="h-5 w-5" />}
               </button>
             </UITooltip>
          </div>
        </div>
      </div>

      <div className="relative space-y-12 px-6 py-12 sm:px-16">
        
        {/* Bookmark Button */}
        <div className="absolute top-8 right-6 sm:right-10 z-10 flex flex-row gap-3">
          <UITooltip content={isPlaying ? translations.stopReading : translations.readAloud} position="left">
            <button 
              onClick={handleReadAloud}
              disabled={isStreamingStory}
              className={`rounded-full p-3 transition-all duration-300 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:opacity-40 disabled:cursor-not-allowed ${
                isPlaying 
                  ? "bg-indigo-100 text-indigo-600 shadow-indigo-200 shadow-lg scale-110 hover:bg-indigo-200 dark:bg-indigo-900/50 dark:text-indigo-400 dark:shadow-none animate-pulse" 
                  : "bg-gray-50 text-gray-400 shadow-sm hover:bg-gray-100 hover:text-gray-600 hover:scale-105 dark:bg-gray-800 dark:text-gray-500 dark:hover:text-gray-300"
              }`}
            >
              {isPlaying ? <Square className="h-5 w-5 fill-current" /> : <Volume2 className="h-5 w-5" />}
            </button>
          </UITooltip>
          
          <UITooltip content={isBookmarked ? translations.bookmarked : translations.bookmarkStory} position="left">
            <button 
              onClick={onToggleBookmark}
              disabled={isStreamingStory}
              className={`rounded-full p-3 transition-all duration-300 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:opacity-40 disabled:cursor-not-allowed ${
                isBookmarked 
                  ? "bg-amber-100 text-amber-600 shadow-amber-200 shadow-lg scale-110 hover:bg-amber-200 dark:bg-amber-900/50 dark:text-amber-400 dark:shadow-none" 
                  : "bg-gray-50 text-gray-400 shadow-sm hover:bg-gray-100 hover:text-gray-600 hover:scale-105 dark:bg-gray-800 dark:text-gray-500 dark:hover:text-gray-300"
              }`}
            >
              <Bookmark className={`h-5 w-5 ${isBookmarked ? "fill-current" : ""}`} />
            </button>
          </UITooltip>
        </div>

        {/* Story Section */}
        <section onClick={handleBackgroundClick} className="pt-2">
          {speechError && (
            <div
              role="alert"
              className="mb-6 flex items-center justify-between rounded-xl bg-red-50 px-4 py-3 text-sm font-medium text-red-700 ring-1 ring-red-200 dark:bg-red-900/20 dark:text-red-300 dark:ring-red-900/50 font-sans"
            >
              <span>{speechError}</span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setSpeechError(null);
                }}
                className="ml-4 text-xs font-bold uppercase tracking-wider text-red-600 hover:underline dark:text-red-300"
              >
                {translations.close}
              </button>
            </div>
          )}

          <h2 className="mb-6 mr-12 text-3xl font-extrabold text-gray-900 dark:text-white sm:text-5xl text-center tracking-tight leading-tight font-display">
            {cleanTextForSpeech(deduplicateVocabTags((story.title || '').replace(/\{[^{}]*$/, '')))}
          </h2>
          
          {story.shortDescription && (
            <p className="mb-10 text-center text-lg font-medium text-gray-500 dark:text-gray-400 max-w-2xl mx-auto font-sans leading-relaxed">
              {cleanTextForSpeech(deduplicateVocabTags(story.shortDescription.replace(/\{[^{}]*$/, '')))}
            </p>
          )}

          <div className={`prose max-w-none ${theme.prose}`}>
            {paragraphs.map((paragraph, pIndex) => {
              const segments = parseParagraph(paragraph);
              const isLastParagraph = pIndex === paragraphs.length - 1;
              
              return (
                <p key={pIndex} className="mb-8 last:mb-0 text-justify">
                  {segments.map((segment, sIndex) => {
                    if (segment.type === 'text') {
                      return <span key={sIndex}>{segment.content}</span>;
                    }

                    const uniqueId = `${pIndex}-${sIndex}`;
                    const isOpen = activeTooltipId === uniqueId;
                    
                    return (
                      <span key={sIndex} className={`relative inline-block group whitespace-nowrap ${isOpen ? 'z-40' : ''}`}>
                        {segment.pre && <span className="mr-[1px] opacity-90">{segment.pre}</span>}
                        <span
                          role="button"
                          tabIndex={0}
                          aria-expanded={isOpen}
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveTooltipId(isOpen ? null : uniqueId);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              e.stopPropagation();
                              setActiveTooltipId(isOpen ? null : uniqueId);
                            }
                          }}
                          className={`
                            cursor-pointer rounded-sm transition-all duration-200 outline-none px-[2px] mx-[1px]
                            ${isOpen 
                              ? 'bg-indigo-100 text-indigo-900 dark:bg-indigo-900 dark:text-indigo-100 font-semibold decoration-transparent' 
                              : 'decoration-indigo-300/60 dark:decoration-indigo-500/60 underline underline-offset-4 decoration-2 hover:decoration-indigo-500 hover:bg-indigo-50 dark:hover:bg-indigo-900/30'
                            }
                          `}
                        >
                          {segment.content}
                        </span>
                        {segment.post && <span>{segment.post}</span>}
                        
                        {/* Tooltip */}
                        <div 
                           id={`tooltip-${uniqueId}`}
                           className={`absolute bottom-full left-1/2 mb-3 z-50 -translate-x-1/2 transition-all duration-200 ease-out origin-bottom ${
                             isOpen ? 'opacity-100 scale-100 translate-y-0' : 'opacity-0 scale-95 translate-y-2 pointer-events-none select-none'
                           }`}
                        >
                            <div className="relative rounded-2xl bg-[#0B1120] px-5 py-3 text-base font-semibold text-white shadow-2xl whitespace-nowrap dark:bg-white dark:text-gray-900 font-sans">
                              {segment.translation}
                              <div className="absolute top-full left-1/2 -ml-2 -mt-1 h-4 w-4 -translate-x-1/2 rotate-45 bg-[#0B1120] dark:bg-white"></div>
                            </div>
                        </div>
                      </span>
                    );
                  })}
                  {isStreamingStory && isLastParagraph && (
                    <span className="inline-block w-1.5 h-5 ml-1 align-middle bg-indigo-500 animate-pulse rounded-sm" aria-hidden="true" />
                  )}
                </p>
              );
            })}
            {isStreamingStory && paragraphs.length === 0 && (
              <div className="space-y-4 py-2" aria-hidden="true">
                <div className="h-4 w-full rounded bg-gray-100 dark:bg-gray-800 animate-pulse" />
                <div className="h-4 w-11/12 rounded bg-gray-100 dark:bg-gray-800 animate-pulse" />
                <div className="h-4 w-4/5 rounded bg-gray-100 dark:bg-gray-800 animate-pulse" />
              </div>
            )}
          </div>
        </section>

        {/* Pagination Controls */}
        <div className="flex items-center justify-between pt-8 font-sans">
            <UITooltip content={translations.previousPage} position="top">
              <button
                  onClick={onPrevPage}
                  disabled={!canGoPrev}
                  className="group flex items-center space-x-2 rounded-2xl border-0 bg-gray-100 px-6 py-3.5 text-sm font-bold text-gray-600 transition-all hover:bg-gray-200 hover:text-indigo-600 disabled:opacity-50 disabled:cursor-not-allowed dark:bg-gray-800 dark:text-gray-400 dark:hover:bg-gray-700"
              >
                  <ArrowLeft className="h-4 w-4 transition-transform group-hover:-translate-x-1" />
                  <span>{translations.previousPage}</span>
              </button>
            </UITooltip>
            
            <UITooltip content={translations.nextPage} position="top">
              <button
                  onClick={onNextPage}
                  onMouseEnter={() => {
                    if (!hasNextPageInHistory && !isGeneratingNext) onPrefetchNextPage?.();
                  }}
                  onFocus={() => {
                    if (!hasNextPageInHistory && !isGeneratingNext) onPrefetchNextPage?.();
                  }}
                  disabled={!canGoNext || isGeneratingNext}
                  className={`group flex items-center space-x-2 rounded-2xl px-8 py-3.5 text-sm font-bold shadow-lg transition-all active:scale-95 disabled:opacity-70 disabled:cursor-not-allowed disabled:active:scale-100
                      ${!hasNextPageInHistory 
                          ? "bg-indigo-600 text-white hover:bg-indigo-700 hover:shadow-indigo-500/30 shadow-indigo-500/20 dark:bg-indigo-500 dark:hover:bg-indigo-600" 
                          : "bg-white text-gray-700 ring-1 ring-gray-200 hover:bg-gray-50 hover:text-indigo-600 dark:bg-gray-800 dark:text-gray-300 dark:ring-gray-700 dark:hover:bg-gray-700"
                      }
                  `}
              >
                  {isGeneratingNext ? (
                      <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>{translations.creatingNextPage}</span>
                      </>
                  ) : (
                      <>
                          <span>{translations.nextPage}</span>
                          <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                      </>
                  )}
              </button>
            </UITooltip>
        </div>

        {/* Grammar Note */}
        {story.grammarPoint ? (
          <div className="mt-12 rounded-2xl border-0 bg-gradient-to-br from-indigo-50 to-white p-6 shadow-sm ring-1 ring-indigo-100 dark:from-indigo-900/20 dark:to-gray-800 dark:ring-indigo-900/30 font-sans">
            <div className="flex items-start space-x-4">
              <div className="rounded-xl bg-indigo-100 p-2.5 dark:bg-indigo-900/40 shrink-0">
                <GraduationCap className="h-6 w-6 text-indigo-600 dark:text-indigo-400" />
              </div>
              <div>
                <h3 className="text-xs font-bold uppercase tracking-widest text-indigo-900 dark:text-indigo-300 mb-2">
                  {translations.grammarPoint}
                </h3>
                <p className="text-gray-700 dark:text-gray-300 text-lg leading-relaxed font-medium">
                  {story.grammarPoint}
                </p>
              </div>
            </div>
          </div>
        ) : isLoadingStudyAids ? (
          <div className="mt-12 rounded-2xl border-0 bg-gray-50/80 p-6 ring-1 ring-gray-200/70 dark:bg-gray-800/40 dark:ring-gray-800 font-sans animate-pulse">
            <div className="flex items-center space-x-3 text-sm font-semibold text-gray-500 dark:text-gray-400">
              <Loader2 className="h-4 w-4 animate-spin text-indigo-500" />
              <span>{translations.loadingTranslation || "Preparing translation & grammar note..."}</span>
            </div>
          </div>
        ) : null}

        {(story.englishTranslation || isLoadingStudyAids) && (
          <div className="space-y-6 pt-4 font-sans">
            <div className="flex justify-center">
              <UITooltip content={showTranslation ? translations.hideTranslation : translations.showTranslation} position="top">
                <button
                  type="button"
                  aria-expanded={showTranslation}
                  disabled={!story.englishTranslation}
                  onClick={() => setShowTranslation(!showTranslation)}
                  className="flex items-center space-x-2 text-sm font-bold text-indigo-600 hover:text-indigo-800 dark:text-indigo-400 dark:hover:text-indigo-300 focus:outline-none transition-colors rounded-full py-2 px-4 hover:bg-indigo-50 dark:hover:bg-indigo-900/20 disabled:opacity-60 disabled:cursor-wait"
                >
                  {isLoadingStudyAids && !story.englishTranslation ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Languages className="h-4 w-4" />
                  )}
                  <span>{showTranslation ? translations.hideTranslation : translations.showTranslation}</span>
                </button>
              </UITooltip>
            </div>

            {showTranslation && story.englishTranslation && (
              <div className="rounded-2xl bg-gray-50 p-6 sm:p-8 shadow-sm ring-1 ring-gray-200/80 dark:bg-gray-800/60 dark:ring-gray-700 animate-fade-in">
                <div className="flex items-center space-x-2 mb-4">
                  <Languages className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                  <h3 className="text-xs font-bold uppercase tracking-widest text-indigo-900 dark:text-indigo-300">
                    {translations.translationTitle}
                  </h3>
                </div>
                <div className="space-y-4 text-gray-700 dark:text-gray-300 text-base sm:text-lg leading-relaxed">
                  {story.englishTranslation
                    .replace(/\\n/g, '\n')
                    .split(/\n+/)
                    .filter((p) => p.trim().length > 0)
                    .map((paragraph, idx) => (
                      <p key={idx}>{paragraph}</p>
                    ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Tabbed Interface for Quiz/Flash Cards */}
        {(showQuiz || showFlashCards) && (
            <div className="mt-12 border-t border-gray-100 dark:border-gray-800 pt-10 font-sans">
                
                {/* Tabs */}
                {hasTabs && (
                    <div className="flex space-x-8 border-b border-gray-200 dark:border-gray-700 mb-10">
                        <button
                            onClick={() => setActiveTab('quiz')}
                            className={`pb-4 text-sm font-bold uppercase tracking-wide transition-all border-b-[3px] ${
                                activeTab === 'quiz' 
                                    ? 'border-indigo-600 text-indigo-600 dark:border-indigo-400 dark:text-indigo-400' 
                                    : 'border-transparent text-gray-400 hover:text-gray-600 dark:text-gray-500 dark:hover:text-gray-300'
                            }`}
                        >
                            <div className="flex items-center gap-2">
                                <HelpCircle className="h-4 w-4" />
                                {translations.comprehensionQuiz}
                            </div>
                        </button>
                        <button
                            onClick={() => setActiveTab('flashcards')}
                            className={`pb-4 text-sm font-bold uppercase tracking-wide transition-all border-b-[3px] ${
                                activeTab === 'flashcards' 
                                    ? 'border-indigo-600 text-indigo-600 dark:border-indigo-400 dark:text-indigo-400' 
                                    : 'border-transparent text-gray-400 hover:text-gray-600 dark:text-gray-500 dark:hover:text-gray-300'
                            }`}
                        >
                             <div className="flex items-center gap-2">
                                <Layers className="h-4 w-4" />
                                {translations.flashCards}
                             </div>
                        </button>
                    </div>
                )}

                {/* Single Title if no tabs */}
                {!hasTabs && (
                    <div className="flex items-center space-x-3 mb-10">
                         <div className="rounded-xl bg-indigo-100 p-2.5 dark:bg-indigo-900/30">
                            {showQuiz ? <HelpCircle className="h-6 w-6 text-indigo-600 dark:text-indigo-400" /> : <Layers className="h-6 w-6 text-indigo-600 dark:text-indigo-400" />}
                         </div>
                         <h3 className="text-xl font-bold text-gray-900 dark:text-white">
                             {showQuiz ? translations.comprehensionQuiz : translations.flashCards}
                         </h3>
                    </div>
                )}
                
                {/* Quiz Content */}
                {showQuiz && activeTab === 'quiz' && (() => {
                    const quizItems = Array.isArray(story.quiz) ? story.quiz : [];
                    if (quizItems.length === 0) {
                        if (isLoadingQuiz) {
                            return (
                                <div className="animate-fade-in flex flex-col items-center justify-center gap-3 py-12 text-gray-500 dark:text-gray-400 bg-gray-50 dark:bg-gray-800/50 rounded-3xl border border-dashed border-gray-200 dark:border-gray-700">
                                    <Loader2 className="h-6 w-6 animate-spin text-indigo-500" />
                                    <span className="text-sm font-semibold">{translations.loadingQuiz || "Generating comprehension quiz..."}</span>
                                </div>
                            );
                        }
                        return (
                            <div className="animate-fade-in text-center py-12 text-gray-500 dark:text-gray-400 bg-gray-50 dark:bg-gray-800/50 rounded-3xl border border-dashed border-gray-200 dark:border-gray-700">
                                {translations.noQuizFound}
                            </div>
                        );
                    }
                    return (
                    <div className="space-y-6 animate-fade-in">
                        {quizItems.map((item, index) => {
                            const selectedAnswer = quizAnswers[index];
                            const isCorrect = selectedAnswer === item.correctAnswer;
                            const hasAnswered = selectedAnswer != null;
                            const options = Array.isArray(item.options) ? item.options : [];

                            return (
                            <div key={index} className="group relative rounded-3xl border border-gray-100 bg-white p-8 transition-all duration-300 hover:shadow-xl hover:shadow-gray-200/50 hover:border-gray-200 dark:border-gray-800 dark:bg-[#151d30] dark:hover:border-gray-700 dark:hover:shadow-none overflow-hidden">
                                <p className="mb-6 text-xl font-semibold text-gray-900 dark:text-gray-100 leading-snug">
                                <span className="mr-4 inline-flex items-center justify-center rounded-lg bg-indigo-50 px-2.5 py-1 text-sm font-bold text-indigo-600 ring-1 ring-indigo-500/10 dark:bg-indigo-900/30 dark:text-indigo-400 dark:ring-indigo-500/20">{index + 1}</span>
                                {item.question}
                                </p>
                                
                                <div className="space-y-3">
                                {options.map((option) => {
                                    let buttonStyle = "border-gray-100 bg-gray-50 text-gray-700 hover:bg-indigo-50 hover:text-indigo-700 hover:border-indigo-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-indigo-900/20 dark:hover:text-indigo-300 dark:hover:border-indigo-800";
                                    let icon = null;
                                    
                                    const isSelected = selectedAnswer === option;
                                    const isCorrectOption = option === item.correctAnswer;

                                    if (hasAnswered) {
                                    if (isCorrectOption) {
                                        buttonStyle = "border-green-500 bg-green-50 text-green-900 font-bold ring-1 ring-green-500 dark:bg-green-900/20 dark:text-green-300 dark:border-green-500/50";
                                        icon = <CheckCircle2 className="h-5 w-5 text-green-600 dark:text-green-400 animate-scale-in" />;
                                    } else if (isSelected) {
                                        buttonStyle = "border-red-300 bg-red-50 text-red-900 dark:bg-red-900/20 dark:text-red-300 dark:border-red-500/50";
                                        icon = <XCircle className="h-5 w-5 text-red-500 dark:text-red-400 animate-scale-in" />;
                                    } else {
                                        buttonStyle = "border-gray-100 bg-gray-50 text-gray-400 opacity-50 dark:border-gray-800 dark:bg-gray-900/50 dark:text-gray-600";
                                    }
                                    }

                                    return (
                                    <button
                                        key={option}
                                        onClick={() => !hasAnswered && handleQuizOptionClick(index, option)}
                                        disabled={hasAnswered}
                                        className={`flex w-full items-center justify-between rounded-2xl border px-6 py-4 text-left text-base font-medium transition-all duration-200 ${buttonStyle} ${!hasAnswered ? "active:scale-[0.99]" : ""}`}
                                    >
                                        <span>{option}</span>
                                        {icon}
                                    </button>
                                    );
                                })}
                                </div>
                                
                                {hasAnswered && (
                                    <div className="mt-6 space-y-3 animate-fade-in border-t border-gray-100 dark:border-gray-700 pt-6">
                                        <div className={`flex items-center space-x-2 text-sm font-bold uppercase tracking-wider ${isCorrect ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
                                            {isCorrect && <Sparkles className="h-4 w-4" />}
                                            <span>{isCorrect ? translations.correct : `${translations.incorrect} ${item.correctAnswer}`}</span>
                                        </div>
                                        {item.explanation && (
                                            <p className="text-base text-gray-600 dark:text-gray-400 leading-relaxed bg-gray-50 dark:bg-gray-800/50 p-4 rounded-xl">
                                                {item.explanation}
                                            </p>
                                        )}
                                    </div>
                                )}
                            </div>
                            );
                        })}
                    </div>
                    );
                })()}

                {/* Flash Cards Content */}
                {showFlashCards && activeTab === 'flashcards' && (
                     <div className="animate-fade-in">
                        {vocabList.length === 0 ? (
                            <div className="text-center py-12 text-gray-500 dark:text-gray-400 bg-gray-50 dark:bg-gray-800/50 rounded-3xl border border-dashed border-gray-200 dark:border-gray-700">
                                {translations.noVocabFound}
                            </div>
                        ) : (
                            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-6">
                                {vocabList.map((item) => {
                                    const cardKey = item.word.toLocaleLowerCase();
                                    const isFlipped = flippedCards.has(cardKey);
                                    return (
                                        <div 
                                            key={cardKey}
                                            className="group perspective-1000 cursor-pointer h-48"
                                        >
                                            <button 
                                                onClick={() => toggleCardFlip(item)}
                                                className={`relative h-full w-full transition-all duration-500 transform-style-3d text-left focus:outline-none focus:ring-2 focus:ring-indigo-500 rounded-2xl ${isFlipped ? 'rotate-y-180' : ''}`}
                                                title={translations.clickToFlip}
                                                aria-label={`${item.word}, ${translations.clickToFlip}`}
                                            >
                                                
                                                {/* Front */}
                                                <div className="absolute inset-0 backface-hidden flex flex-col items-center justify-center p-6 rounded-2xl border border-gray-200 bg-white shadow-sm transition-all duration-300 group-hover:shadow-lg group-hover:scale-[1.02] group-hover:border-indigo-200 dark:bg-gray-800 dark:border-gray-700 dark:group-hover:border-indigo-500/30">
                                                    <span className="text-xl font-bold text-gray-800 dark:text-gray-100 text-center">{item.word}</span>
                                                    <span className="mt-3 text-xs font-semibold text-gray-400 uppercase tracking-widest">{translations.clickToFlip}</span>
                                                </div>

                                                {/* Back */}
                                                <div className="absolute inset-0 backface-hidden rotate-y-180 flex flex-col items-center justify-center p-6 rounded-2xl bg-gradient-to-br from-indigo-500 to-indigo-700 text-white shadow-xl dark:from-indigo-600 dark:to-indigo-800">
                                                    <span className="text-xl font-bold text-center">{item.translation}</span>
                                                    <div className="absolute bottom-4 right-4 opacity-50">
                                                        <CheckCircle2 className="h-5 w-5" />
                                                    </div>
                                                </div>
                                            </button>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                     </div>
                )}
            </div>
        )}
      </div>
    </div>
  );
};
