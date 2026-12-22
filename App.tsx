
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { BookMarked, Sparkles, Send, Tag, Settings as SettingsIcon, Library, Globe, BarChart2, Feather, SquareStack } from 'lucide-react';
import { LANGUAGES, LEVELS, LEVEL_SPECIFIC_TOPICS, STORY_STYLES, LEVEL_DESCRIPTIONS, STORY_STYLE_LABELS, APP_LANGUAGES, LANGUAGE_LABELS, LANGUAGE_THEMES } from './constants';
import { Language, CEFRLevel, GenerationState, StoryStyle, StoryResponse, AppLanguage, SavedStory, Theme, SavedFlashCard, QuizQuestion } from './types';
import { Selector } from './components/Selector';
import { StoryDisplay } from './components/StoryDisplay';
import { LoadingState } from './components/LoadingState';
import { SettingsModal } from './components/SettingsModal';
import { SavedStoriesModal } from './components/SavedStoriesModal';
import { SavedFlashCardsModal } from './components/SavedFlashCardsModal';
import { generateStoryStream } from './services/geminiService';
import { TRANSLATIONS } from './translations';

const STORAGE_KEYS = {
  LANGUAGE: 'linguatale_pref_language',
  LEVEL: 'linguatale_pref_level',
  STYLE: 'linguatale_pref_style',
  APP_LANGUAGE: 'linguatale_app_language',
  SAVED_STORIES: 'linguatale_saved_stories',
  SAVED_FLASHCARDS: 'linguatale_saved_flashcards',
  THEME: 'linguatale_theme',
  SHOW_QUIZ: 'linguatale_show_quiz',
  SHOW_FLASHCARDS: 'linguatale_show_flashcards'
};

const generateId = () => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return Date.now().toString(36) + Math.random().toString(36).substr(2);
};

const safeGetStorageItem = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch (e) {
    console.error(`Failed to read localStorage key ${key}`, e);
    return null;
  }
};

const safeSetStorageItem = (key: string, value: string): boolean => {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch (e) {
    console.error(`Failed to write localStorage key ${key}`, e);
    return false;
  }
};

const safeRemoveStorageItem = (key: string): void => {
  try {
    localStorage.removeItem(key);
  } catch (e) {
    console.error(`Failed to remove localStorage key ${key}`, e);
  }
};

const parseStoredBoolean = (key: string, fallback: boolean): boolean => {
  try {
    const saved = safeGetStorageItem(key);
    if (saved === null) return fallback;
    const parsed = JSON.parse(saved);
    return typeof parsed === 'boolean' ? parsed : fallback;
  } catch (e) {
    console.error(`Failed to parse stored boolean for ${key}`, e);
    return fallback;
  }
};

const isPlainObject = (val: unknown): val is Record<string, unknown> => {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
};

const normalizeQuizItem = (item: unknown): QuizQuestion | null => {
  if (!isPlainObject(item)) return null;
  if (typeof item.question !== 'string' || typeof item.correctAnswer !== 'string') return null;
  const options = Array.isArray(item.options)
    ? item.options.filter((opt): opt is string => typeof opt === 'string')
    : [];
  return {
    question: item.question,
    options,
    correctAnswer: item.correctAnswer,
    explanation: typeof item.explanation === 'string' ? item.explanation : ''
  };
};

const normalizeStoryResponse = (item: unknown): StoryResponse | null => {
  if (!isPlainObject(item)) return null;
  if (typeof item.title !== 'string' || typeof item.content !== 'string') return null;

  const rawQuiz = Array.isArray(item.quiz) ? item.quiz : [];
  const quiz = rawQuiz
    .map(normalizeQuizItem)
    .filter((q): q is QuizQuestion => q !== null);

  return {
    title: item.title,
    shortDescription: typeof item.shortDescription === 'string' ? item.shortDescription : undefined,
    content: item.content,
    englishTranslation: typeof item.englishTranslation === 'string' ? item.englishTranslation : '',
    grammarPoint: typeof item.grammarPoint === 'string' ? item.grammarPoint : undefined,
    quiz,
  };
};

const normalizeSavedStories = (raw: unknown): SavedStory[] => {
  if (!Array.isArray(raw)) return [];
  const result: SavedStory[] = [];
  for (const entry of raw) {
    if (!isPlainObject(entry)) continue;
    if (typeof entry.id !== 'string' || entry.id.trim().length === 0) continue;

    const rawHistory = Array.isArray(entry.history) ? entry.history : [];
    const history = rawHistory
      .map(normalizeStoryResponse)
      .filter((page): page is StoryResponse => page !== null);
    if (history.length === 0) continue;

    const rawStyle = entry.style === 'Bedtime Story'
      ? 'Bedtime'
      : entry.style === 'Dialogue-heavy'
        ? 'Dialogue'
        : entry.style;

    const language: Language = (typeof entry.language === 'string' && LANGUAGES.includes(entry.language as Language))
      ? (entry.language as Language)
      : 'English';
    const level: CEFRLevel = (typeof entry.level === 'string' && LEVELS.includes(entry.level as CEFRLevel))
      ? (entry.level as CEFRLevel)
      : 'A1.1';
    const style: StoryStyle = (typeof rawStyle === 'string' && STORY_STYLES.includes(rawStyle as StoryStyle))
      ? (rawStyle as StoryStyle)
      : 'Standard';
    const appLanguage: AppLanguage = (typeof entry.appLanguage === 'string' && APP_LANGUAGES.includes(entry.appLanguage as AppLanguage))
      ? (entry.appLanguage as AppLanguage)
      : 'English';
    const createdAt = (typeof entry.createdAt === 'number' && Number.isFinite(entry.createdAt))
      ? entry.createdAt
      : Date.now();
    const topic = typeof entry.topic === 'string' ? entry.topic : '';

    result.push({
      id: entry.id,
      createdAt,
      language,
      level,
      style,
      topic,
      history,
      appLanguage
    });
  }
  return result;
};

const normalizeSavedFlashCards = (raw: unknown): SavedFlashCard[] => {
  if (!Array.isArray(raw)) return [];
  const result: SavedFlashCard[] = [];
  for (const entry of raw) {
    if (!isPlainObject(entry)) continue;
    if (
      typeof entry.id !== 'string' || entry.id.trim().length === 0 ||
      typeof entry.word !== 'string' || entry.word.trim().length === 0 ||
      typeof entry.translation !== 'string'
    ) {
      continue;
    }
    result.push({
      id: entry.id,
      word: entry.word,
      translation: entry.translation,
      language: typeof entry.language === 'string' && entry.language.trim().length > 0 ? entry.language : 'English',
      createdAt: (typeof entry.createdAt === 'number' && Number.isFinite(entry.createdAt)) ? entry.createdAt : Date.now()
    });
  }
  return result;
};

const App: React.FC = () => {
  const [appLanguage, setAppLanguage] = useState<AppLanguage>(() => {
    const saved = safeGetStorageItem(STORAGE_KEYS.APP_LANGUAGE);
    return (saved && APP_LANGUAGES.includes(saved as AppLanguage)) ? (saved as AppLanguage) : "English";
  });
  
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = safeGetStorageItem(STORAGE_KEYS.THEME);
    if (saved === 'dark' || saved === 'light') return saved;
    return 'light';
  });

  const [showQuiz, setShowQuiz] = useState<boolean>(() =>
    parseStoredBoolean(STORAGE_KEYS.SHOW_QUIZ, true)
  );

  const [showFlashCards, setShowFlashCards] = useState<boolean>(() =>
    parseStoredBoolean(STORAGE_KEYS.SHOW_FLASHCARDS, true)
  );

  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isLibraryOpen, setIsLibraryOpen] = useState(false);
  const [isFlashCardsOpen, setIsFlashCardsOpen] = useState(false);
  
  // Immersive Focus Mode State
  const [isFocused, setIsFocused] = useState(false);

  const t = TRANSLATIONS[appLanguage] || TRANSLATIONS["English"];
  const levelDescriptions = LEVEL_DESCRIPTIONS[appLanguage] || LEVEL_DESCRIPTIONS["English"];
  const storyStyleLabels = STORY_STYLE_LABELS[appLanguage] || STORY_STYLE_LABELS["English"];
  const languageLabels = LANGUAGE_LABELS[appLanguage] || LANGUAGE_LABELS["English"];

  const [language, setLanguage] = useState<Language>(() => {
    const saved = safeGetStorageItem(STORAGE_KEYS.LANGUAGE);
    return (saved && LANGUAGES.includes(saved as Language)) ? (saved as Language) : "English";
  });

  const [level, setLevel] = useState<CEFRLevel>(() => {
    const saved = safeGetStorageItem(STORAGE_KEYS.LEVEL);
    return (saved && LEVELS.includes(saved as CEFRLevel)) ? (saved as CEFRLevel) : "A1.1";
  });

  const [storyStyle, setStoryStyle] = useState<StoryStyle>(() => {
    const saved = safeGetStorageItem(STORAGE_KEYS.STYLE);
    return (saved && STORY_STYLES.includes(saved as StoryStyle)) ? (saved as StoryStyle) : "Standard";
  });

  const [storyDescription, setStoryDescription] = useState<string>("");

  const [storyHistory, setStoryHistory] = useState<StoryResponse[]>([]);
  const [currentIndex, setCurrentIndex] = useState(-1);
  
  const [isGenerating, setIsGenerating] = useState(false);
  const [isRewriting, setIsRewriting] = useState(false);
  const [streamingPageIndex, setStreamingPageIndex] = useState<number | null>(null);
  const [isStreamingStory, setIsStreamingStory] = useState(false);
  const [isLoadingStudyAids, setIsLoadingStudyAids] = useState(false);
  const [isLoadingQuiz, setIsLoadingQuiz] = useState(false);
  const [rewriteVersion, setRewriteVersion] = useState(0);

  const [error, setError] = useState<string | null>(null);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  const retryActionRef = useRef<(() => void) | null>(null);

  const [savedStories, setSavedStories] = useState<SavedStory[]>(() => {
    try {
      const saved = safeGetStorageItem(STORAGE_KEYS.SAVED_STORIES);
      if (!saved) return [];
      return normalizeSavedStories(JSON.parse(saved));
    } catch (e) {
      console.error("Failed to parse saved stories", e);
      return [];
    }
  });

  const [savedFlashCards, setSavedFlashCards] = useState<SavedFlashCard[]>(() => {
    try {
      const saved = safeGetStorageItem(STORAGE_KEYS.SAVED_FLASHCARDS);
      if (!saved) return [];
      return normalizeSavedFlashCards(JSON.parse(saved));
    } catch (e) {
      console.error("Failed to parse saved flashcards", e);
      return [];
    }
  });

  const [currentStoryId, setCurrentStoryId] = useState<string>(generateId);

  const currentSuggestedTopics = useMemo(() => {
    return LEVEL_SPECIFIC_TOPICS[appLanguage]?.[level] || LEVEL_SPECIFIC_TOPICS["English"]?.["A1.1"] || [];
  }, [level, appLanguage]);

  // Split storage effects so preference toggles don't re-serialize saved stories & flashcards
  useEffect(() => {
    safeSetStorageItem(STORAGE_KEYS.APP_LANGUAGE, appLanguage);
  }, [appLanguage]);

  useEffect(() => {
    safeSetStorageItem(STORAGE_KEYS.LANGUAGE, language);
  }, [language]);

  useEffect(() => {
    safeSetStorageItem(STORAGE_KEYS.LEVEL, level);
  }, [level]);

  useEffect(() => {
    safeSetStorageItem(STORAGE_KEYS.STYLE, storyStyle);
  }, [storyStyle]);

  useEffect(() => {
    safeSetStorageItem(STORAGE_KEYS.THEME, theme);
  }, [theme]);

  useEffect(() => {
    safeSetStorageItem(STORAGE_KEYS.SHOW_QUIZ, JSON.stringify(showQuiz));
  }, [showQuiz]);

  useEffect(() => {
    safeSetStorageItem(STORAGE_KEYS.SHOW_FLASHCARDS, JSON.stringify(showFlashCards));
  }, [showFlashCards]);

  useEffect(() => {
    safeRemoveStorageItem('linguatale_api_key');
  }, []);

  const storiesStorageOkRef = useRef(true);
  const cardsStorageOkRef = useRef(true);

  useEffect(() => {
    storiesStorageOkRef.current = safeSetStorageItem(STORAGE_KEYS.SAVED_STORIES, JSON.stringify(savedStories));
    setStorageWarning(!storiesStorageOkRef.current || !cardsStorageOkRef.current ? t.storageFullWarning : null);
  }, [savedStories, t.storageFullWarning]);

  useEffect(() => {
    cardsStorageOkRef.current = safeSetStorageItem(STORAGE_KEYS.SAVED_FLASHCARDS, JSON.stringify(savedFlashCards));
    setStorageWarning(!storiesStorageOkRef.current || !cardsStorageOkRef.current ? t.storageFullWarning : null);
  }, [savedFlashCards, t.storageFullWarning]);

  useEffect(() => {
    const root = window.document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme]);

  interface PrefetchEntry {
    key: string;
    storyId: string;
    sourceIndex: number;
    requestId: number;
    controller: AbortController;
    story: StoryResponse;
    hasFirstToken: boolean;
    isStreamingStory: boolean;
    isLoadingStudyAids: boolean;
    isLoadingQuiz: boolean;
    isDone: boolean;
    error: string | null;
    attached: boolean;
    navigatedToTarget: boolean;
    targetIndex: number;
  }

  const generationRequestIdRef = useRef(0);
  const generationAbortRef = useRef<AbortController | null>(null);
  const prefetchRef = useRef<PrefetchEntry | null>(null);

  const cancelPrefetch = () => {
    if (prefetchRef.current) {
      prefetchRef.current.controller.abort();
      prefetchRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      generationAbortRef.current?.abort();
      cancelPrefetch();
    };
  }, []);

  const cancelPendingGeneration = () => {
    generationRequestIdRef.current += 1;
    if (generationAbortRef.current) {
      generationAbortRef.current.abort();
      generationAbortRef.current = null;
    }
    cancelPrefetch();
    setIsGenerating(false);
    setIsRewriting(false);
    setStreamingPageIndex(null);
    setIsStreamingStory(false);
    setIsLoadingStudyAids(false);
    setIsLoadingQuiz(false);
  };

  // Sync saved status with current story ID (skip while generating/streaming so partial states never overwrite bookmarks)
  useEffect(() => {
    if (storyHistory.length === 0 || isGenerating || isStreamingStory || isRewriting) return;
    setSavedStories(prev => {
      const existing = prev.find(s => s.id === currentStoryId);
      if (!existing) return prev;
      if (existing.level === level && existing.history === storyHistory) return prev;
      return prev.map(s =>
        s.id === currentStoryId ? { ...s, level, history: storyHistory } : s
      );
    });
  }, [storyHistory, currentStoryId, level, isGenerating, isStreamingStory, isRewriting]);

  const buildPrefetchKey = (
    storyId: string,
    pageIndex: number,
    lang: Language = language,
    lvl: CEFRLevel = level,
    style: StoryStyle = storyStyle,
    appLang: AppLanguage = appLanguage,
    quizOn: boolean = showQuiz,
    flashOn: boolean = showFlashCards
  ) => `${storyId}:${pageIndex}:${lang}:${lvl}:${style}:${appLang}:${quizOn}:${flashOn}`;

  const startPrefetchNextPage = (
    storyId: string,
    sourceIndex: number,
    sourceStory: StoryResponse,
    opts?: {
      lang?: Language;
      lvl?: CEFRLevel;
      style?: StoryStyle;
      appLang?: AppLanguage;
      quizOn?: boolean;
      flashOn?: boolean;
    }
  ) => {
    const lang = opts?.lang ?? language;
    const lvl = opts?.lvl ?? level;
    const style = opts?.style ?? storyStyle;
    const appLang = opts?.appLang ?? appLanguage;
    const quizOn = opts?.quizOn ?? showQuiz;
    const flashOn = opts?.flashOn ?? showFlashCards;

    const key = buildPrefetchKey(storyId, sourceIndex, lang, lvl, style, appLang, quizOn, flashOn);
    if (prefetchRef.current && prefetchRef.current.key === key && !prefetchRef.current.error) {
      return;
    }

    cancelPrefetch();

    const controller = new AbortController();
    const entry: PrefetchEntry = {
      key,
      storyId,
      sourceIndex,
      requestId: generationRequestIdRef.current,
      controller,
      story: {
        title: '',
        shortDescription: '',
        content: '',
        englishTranslation: '',
        grammarPoint: '',
        quiz: [],
      },
      hasFirstToken: false,
      isStreamingStory: true,
      isLoadingStudyAids: true,
      isLoadingQuiz: quizOn,
      isDone: false,
      error: null,
      attached: false,
      navigatedToTarget: false,
      targetIndex: sourceIndex + 1,
    };
    prefetchRef.current = entry;

    const syncAttachedState = () => {
      if (!entry.attached || generationRequestIdRef.current !== entry.requestId) return;
      const snapshot: StoryResponse = { ...entry.story };
      setStoryHistory(prev => {
        const next = [...prev];
        if (entry.targetIndex < next.length) {
          next[entry.targetIndex] = snapshot;
        } else if (entry.targetIndex === next.length) {
          next.push(snapshot);
        }
        return next;
      });
      if (!entry.navigatedToTarget) {
        entry.navigatedToTarget = true;
        setCurrentIndex(entry.targetIndex);
      }
      setStreamingPageIndex(entry.targetIndex);
      setIsStreamingStory(entry.isStreamingStory);
      setIsLoadingStudyAids(entry.isLoadingStudyAids);
      setIsLoadingQuiz(entry.isLoadingQuiz);
    };

    void generateStoryStream(
      {
        language: lang,
        level: lvl,
        topic: `Continuation of: ${sourceStory.title}`,
        style,
        outputLanguage: appLang,
        enableQuiz: quizOn,
        enableFlashCards: flashOn,
        previousContext: sourceStory.content,
        signal: controller.signal,
      },
      {
        onStoryDelta: (field, delta) => {
          if (prefetchRef.current !== entry) return;
          entry.hasFirstToken = true;
          if (field === 'title') {
            entry.story.title += delta;
          } else if (field === 'summary') {
            entry.story.shortDescription = (entry.story.shortDescription || '') + delta;
          } else {
            entry.story.content += delta;
          }
          syncAttachedState();
        },
        onStoryDone: ({ title, shortDescription, content }) => {
          if (prefetchRef.current !== entry) return;
          entry.hasFirstToken = true;
          entry.story.title = title;
          entry.story.shortDescription = shortDescription;
          entry.story.content = content;
          entry.isStreamingStory = false;
          syncAttachedState();
        },
        onStoryFix: ({ content }) => {
          if (prefetchRef.current !== entry) return;
          entry.story.content = content;
          syncAttachedState();
        },
        onStudyAids: ({ englishTranslation, grammarPoint }) => {
          if (prefetchRef.current !== entry) return;
          entry.story.englishTranslation = englishTranslation;
          entry.story.grammarPoint = grammarPoint;
          entry.isLoadingStudyAids = false;
          syncAttachedState();
        },
        onQuiz: (quiz) => {
          if (prefetchRef.current !== entry) return;
          entry.story.quiz = quiz;
          entry.isLoadingQuiz = false;
          syncAttachedState();
        },
      }
    )
      .then((finalStory) => {
        if (prefetchRef.current !== entry) return;
        entry.story = finalStory;
        entry.hasFirstToken = true;
        entry.isStreamingStory = false;
        entry.isLoadingStudyAids = false;
        entry.isLoadingQuiz = false;
        entry.isDone = true;
        if (entry.attached && generationRequestIdRef.current === entry.requestId) {
          syncAttachedState();
          setIsGenerating(false);
          setStreamingPageIndex(null);
          prefetchRef.current = null;
        }
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (prefetchRef.current !== entry) return;
        const message = err instanceof Error ? err.message : t.errorGenerating;
        entry.error = message;
        entry.isStreamingStory = false;
        entry.isLoadingStudyAids = false;
        entry.isLoadingQuiz = false;
        if (entry.attached && generationRequestIdRef.current === entry.requestId) {
          if (entry.navigatedToTarget) {
            setStoryHistory(prev => prev.length > entry.targetIndex ? prev.slice(0, entry.targetIndex) : prev);
            setCurrentIndex(Math.max(0, entry.targetIndex - 1));
          }
          setError(message);
          setIsGenerating(false);
          setStreamingPageIndex(null);
          setIsStreamingStory(false);
          setIsLoadingStudyAids(false);
          setIsLoadingQuiz(false);
          prefetchRef.current = null;
        }
      });
  };

  const handleGenerateNew = async () => {
    cancelPendingGeneration();
    const requestId = generationRequestIdRef.current;
    const controller = new AbortController();
    generationAbortRef.current = controller;
    retryActionRef.current = () => {
      void handleGenerateNew();
    };

    const newStoryId = generateId();
    const activeLang = language;
    const activeLevel = level;
    const activeStyle = storyStyle;
    const activeAppLang = appLanguage;
    const activeQuiz = showQuiz;
    const activeFlashCards = showFlashCards;

    setIsGenerating(true);
    setIsRewriting(false);
    setIsStreamingStory(true);
    setIsLoadingStudyAids(true);
    setIsLoadingQuiz(activeQuiz);
    setStreamingPageIndex(0);
    setIsFocused(false);
    setError(null);
    setStoryHistory([]);
    setCurrentIndex(-1);
    setCurrentStoryId(newStoryId);

    const streamingStory: StoryResponse = {
      title: '',
      shortDescription: '',
      content: '',
      englishTranslation: '',
      grammarPoint: '',
      quiz: [],
    };
    let revealed = false;

    const commitStorySnapshot = () => {
      if (generationRequestIdRef.current !== requestId) return;
      const snapshot: StoryResponse = { ...streamingStory };
      setStoryHistory([snapshot]);
      if (!revealed) {
        revealed = true;
        setCurrentIndex(0);
      }
    };

    try {
      const topic = storyDescription.trim() || (currentSuggestedTopics[0] || "A random adventure");
      const newStory = await generateStoryStream(
        {
          language: activeLang,
          level: activeLevel,
          topic,
          style: activeStyle,
          outputLanguage: activeAppLang,
          enableQuiz: activeQuiz,
          enableFlashCards: activeFlashCards,
          signal: controller.signal,
        },
        {
          onStoryDelta: (field, delta) => {
            if (field === 'title') {
              streamingStory.title += delta;
            } else if (field === 'summary') {
              streamingStory.shortDescription = (streamingStory.shortDescription || '') + delta;
            } else {
              streamingStory.content += delta;
            }
            commitStorySnapshot();
          },
          onStoryDone: ({ title, shortDescription, content }) => {
            streamingStory.title = title;
            streamingStory.shortDescription = shortDescription;
            streamingStory.content = content;
            if (generationRequestIdRef.current === requestId) {
              setIsStreamingStory(false);
            }
            commitStorySnapshot();
          },
          onStoryFix: ({ content }) => {
            streamingStory.content = content;
            commitStorySnapshot();
          },
          onStudyAids: ({ englishTranslation, grammarPoint }) => {
            streamingStory.englishTranslation = englishTranslation;
            streamingStory.grammarPoint = grammarPoint;
            if (generationRequestIdRef.current === requestId) {
              setIsLoadingStudyAids(false);
            }
            commitStorySnapshot();
          },
          onQuiz: (quiz) => {
            streamingStory.quiz = quiz;
            if (generationRequestIdRef.current === requestId) {
              setIsLoadingQuiz(false);
            }
            commitStorySnapshot();
          },
        }
      );

      if (generationRequestIdRef.current !== requestId) return;
      retryActionRef.current = null;
      setStoryHistory([newStory]);
      setCurrentIndex(0);
      setIsGenerating(false);
      setIsStreamingStory(false);
      setIsLoadingStudyAids(false);
      setIsLoadingQuiz(false);
      setStreamingPageIndex(null);
    } catch (err: any) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (generationRequestIdRef.current === requestId) {
        setError(err.message || t.errorGenerating);
        setIsGenerating(false);
        setIsStreamingStory(false);
        setIsLoadingStudyAids(false);
        setIsLoadingQuiz(false);
        setStreamingPageIndex(null);
      }
    }
  };

  const handleNextPage = async () => {
    if (currentIndex < storyHistory.length - 1) {
      setError(null);
      setCurrentIndex(prev => prev + 1);
      return;
    }
    if (isGenerating || storyHistory.length === 0) return;

    const expectedKey = buildPrefetchKey(currentStoryId, currentIndex);
    const prefetched = prefetchRef.current;

    if (prefetched && prefetched.key === expectedKey && !prefetched.error) {
      retryActionRef.current = () => {
        void handleNextPage();
      };
      setError(null);

      if (prefetched.isDone) {
        const nextIdx = currentIndex + 1;
        const readyStory = prefetched.story;
        prefetchRef.current = null;
        setStoryHistory(prev => [...prev, readyStory]);
        setCurrentIndex(nextIdx);
        return;
      }

      // Attach to the already in-flight background prefetch stream
      const requestId = ++generationRequestIdRef.current;
      if (generationAbortRef.current) {
        generationAbortRef.current.abort();
      }
      generationAbortRef.current = prefetched.controller;
      prefetched.requestId = requestId;
      prefetched.attached = true;
      prefetched.targetIndex = currentIndex + 1;
      prefetched.navigatedToTarget = false;

      setIsGenerating(true);
      setStreamingPageIndex(prefetched.targetIndex);
      setIsStreamingStory(prefetched.isStreamingStory);
      setIsLoadingStudyAids(prefetched.isLoadingStudyAids);
      setIsLoadingQuiz(prefetched.isLoadingQuiz);

      if (prefetched.hasFirstToken) {
        prefetched.navigatedToTarget = true;
        const snapshot: StoryResponse = { ...prefetched.story };
        setStoryHistory(prev => [...prev, snapshot]);
        setCurrentIndex(prefetched.targetIndex);
      }
      return;
    }

    cancelPrefetch();
    const requestId = ++generationRequestIdRef.current;
    if (generationAbortRef.current) {
      generationAbortRef.current.abort();
    }
    const controller = new AbortController();
    generationAbortRef.current = controller;
    retryActionRef.current = () => {
      void handleNextPage();
    };

    const targetIndex = storyHistory.length;
    const activeStoryId = currentStoryId;
    const activeLang = language;
    const activeLevel = level;
    const activeStyle = storyStyle;
    const activeAppLang = appLanguage;
    const activeQuiz = showQuiz;
    const activeFlashCards = showFlashCards;

    setIsGenerating(true);
    setError(null);
    setStreamingPageIndex(targetIndex);
    setIsStreamingStory(true);
    setIsLoadingStudyAids(true);
    setIsLoadingQuiz(activeQuiz);

    const streamingPage: StoryResponse = {
      title: '',
      shortDescription: '',
      content: '',
      englishTranslation: '',
      grammarPoint: '',
      quiz: [],
    };
    let pageAppended = false;

    const commitNextPageSnapshot = () => {
      if (generationRequestIdRef.current !== requestId) return;
      const snapshot: StoryResponse = { ...streamingPage };
      setStoryHistory(prev => {
        const next = [...prev];
        if (!pageAppended && targetIndex === next.length) {
          next.push(snapshot);
        } else if (targetIndex < next.length) {
          next[targetIndex] = snapshot;
        }
        return next;
      });
      if (!pageAppended) {
        pageAppended = true;
        setCurrentIndex(targetIndex);
      }
    };

    try {
      const lastStory = storyHistory[storyHistory.length - 1];
      const nextPart = await generateStoryStream(
        {
          language: activeLang,
          level: activeLevel,
          topic: `Continuation of: ${lastStory.title}`,
          style: activeStyle,
          outputLanguage: activeAppLang,
          enableQuiz: activeQuiz,
          enableFlashCards: activeFlashCards,
          previousContext: lastStory.content,
          signal: controller.signal,
        },
        {
          onStoryDelta: (field, delta) => {
            if (field === 'title') {
              streamingPage.title += delta;
            } else if (field === 'summary') {
              streamingPage.shortDescription = (streamingPage.shortDescription || '') + delta;
            } else {
              streamingPage.content += delta;
            }
            commitNextPageSnapshot();
          },
          onStoryDone: ({ title, shortDescription, content }) => {
            streamingPage.title = title;
            streamingPage.shortDescription = shortDescription;
            streamingPage.content = content;
            if (generationRequestIdRef.current === requestId) {
              setIsStreamingStory(false);
            }
            commitNextPageSnapshot();
          },
          onStoryFix: ({ content }) => {
            streamingPage.content = content;
            commitNextPageSnapshot();
          },
          onStudyAids: ({ englishTranslation, grammarPoint }) => {
            streamingPage.englishTranslation = englishTranslation;
            streamingPage.grammarPoint = grammarPoint;
            if (generationRequestIdRef.current === requestId) {
              setIsLoadingStudyAids(false);
            }
            commitNextPageSnapshot();
          },
          onQuiz: (quiz) => {
            streamingPage.quiz = quiz;
            if (generationRequestIdRef.current === requestId) {
              setIsLoadingQuiz(false);
            }
            commitNextPageSnapshot();
          },
        }
      );

      if (generationRequestIdRef.current !== requestId) return;
      retryActionRef.current = null;
      setStoryHistory(prev => {
        const next = [...prev];
        if (targetIndex < next.length) {
          next[targetIndex] = nextPart;
        } else {
          next.push(nextPart);
        }
        return next;
      });
      setCurrentIndex(targetIndex);
      setIsGenerating(false);
      setIsStreamingStory(false);
      setIsLoadingStudyAids(false);
      setIsLoadingQuiz(false);
      setStreamingPageIndex(null);
    } catch (err: any) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (generationRequestIdRef.current === requestId) {
        if (pageAppended) {
          setStoryHistory(prev => prev.length > targetIndex ? prev.slice(0, targetIndex) : prev);
          setCurrentIndex(Math.max(0, targetIndex - 1));
        }
        setError(err.message || t.errorGenerating);
        setIsGenerating(false);
        setIsStreamingStory(false);
        setIsLoadingStudyAids(false);
        setIsLoadingQuiz(false);
        setStreamingPageIndex(null);
      }
    }
  };

  const handleLevelChange = async (newLevel: CEFRLevel) => {
    if (isGenerating || currentIndex < 0 || !storyHistory[currentIndex] || newLevel === level) return;

    cancelPrefetch();
    const targetIndex = currentIndex;
    const requestId = ++generationRequestIdRef.current;
    if (generationAbortRef.current) {
      generationAbortRef.current.abort();
    }
    const controller = new AbortController();
    generationAbortRef.current = controller;
    retryActionRef.current = () => {
      void handleLevelChange(newLevel);
    };

    const activeStoryId = currentStoryId;
    const activeLang = language;
    const previousLevel = level;
    const previousStory = storyHistory[targetIndex];
    const activeStyle = storyStyle;
    const activeAppLang = appLanguage;
    const activeQuiz = showQuiz;
    const activeFlashCards = showFlashCards;

    setIsGenerating(true);
    setIsRewriting(true);
    setStreamingPageIndex(targetIndex);
    setIsStreamingStory(true);
    setIsLoadingStudyAids(true);
    setIsLoadingQuiz(activeQuiz);
    setError(null);

    const streamingRewrite: StoryResponse = {
      title: '',
      shortDescription: '',
      content: '',
      englishTranslation: '',
      grammarPoint: '',
      quiz: [],
    };
    let rewriteRevealed = false;
    let rewriteStoryDone = false;

    const commitRewriteSnapshot = () => {
      if (generationRequestIdRef.current !== requestId) return;
      if (!rewriteRevealed) {
        rewriteRevealed = true;
        setIsRewriting(false);
        setRewriteVersion(v => v + 1);
      }
      const snapshot: StoryResponse = { ...streamingRewrite };
      setStoryHistory(prev => {
        const newHistory = [...prev];
        if (targetIndex < newHistory.length) {
          newHistory[targetIndex] = snapshot;
        }
        return newHistory;
      });
    };

    try {
      const currentStoryContent = previousStory.content;
      const rewrittenStory = await generateStoryStream(
        {
          language: activeLang,
          level: newLevel,
          topic: storyDescription || "Rewritten Story",
          style: activeStyle,
          outputLanguage: activeAppLang,
          enableQuiz: activeQuiz,
          enableFlashCards: activeFlashCards,
          contentToRewrite: currentStoryContent,
          signal: controller.signal,
        },
        {
          onStoryDelta: (field, delta) => {
            if (field === 'title') {
              streamingRewrite.title += delta;
            } else if (field === 'summary') {
              streamingRewrite.shortDescription = (streamingRewrite.shortDescription || '') + delta;
            } else {
              streamingRewrite.content += delta;
            }
            commitRewriteSnapshot();
          },
          onStoryDone: ({ title, shortDescription, content }) => {
            streamingRewrite.title = title;
            streamingRewrite.shortDescription = shortDescription;
            streamingRewrite.content = content;
            rewriteStoryDone = true;
            if (generationRequestIdRef.current === requestId) {
              setLevel(newLevel);
              setIsStreamingStory(false);
            }
            commitRewriteSnapshot();
          },
          onStoryFix: ({ content }) => {
            streamingRewrite.content = content;
            commitRewriteSnapshot();
          },
          onStudyAids: ({ englishTranslation, grammarPoint }) => {
            streamingRewrite.englishTranslation = englishTranslation;
            streamingRewrite.grammarPoint = grammarPoint;
            if (generationRequestIdRef.current === requestId) {
              setIsLoadingStudyAids(false);
            }
            commitRewriteSnapshot();
          },
          onQuiz: (quiz) => {
            streamingRewrite.quiz = quiz;
            if (generationRequestIdRef.current === requestId) {
              setIsLoadingQuiz(false);
            }
            commitRewriteSnapshot();
          },
        }
      );

      if (generationRequestIdRef.current !== requestId) return;
      retryActionRef.current = null;
      setLevel(newLevel);
      setStoryHistory(prev => {
        const newHistory = [...prev];
        if (targetIndex < newHistory.length) {
          newHistory[targetIndex] = rewrittenStory;
        }
        return newHistory;
      });
      setIsGenerating(false);
      setIsRewriting(false);
      setIsStreamingStory(false);
      setIsLoadingStudyAids(false);
      setIsLoadingQuiz(false);
      setStreamingPageIndex(null);
    } catch (err: any) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (generationRequestIdRef.current === requestId) {
        if (!rewriteStoryDone) {
          setLevel(previousLevel);
          setStoryHistory(prev => {
            const newHistory = [...prev];
            if (targetIndex < newHistory.length) {
              newHistory[targetIndex] = previousStory;
            }
            return newHistory;
          });
          setRewriteVersion(v => v + 1);
        }
        setError(err.message || t.errorGenerating);
        setIsGenerating(false);
        setIsRewriting(false);
        setIsStreamingStory(false);
        setIsLoadingStudyAids(false);
        setIsLoadingQuiz(false);
        setStreamingPageIndex(null);
      }
    }
  };

  const handleRequestPrefetchNextPage = () => {
    if (isGenerating || isStreamingStory || isRewriting) return;
    if (currentIndex < 0 || currentIndex !== storyHistory.length - 1) return;
    const current = storyHistory[currentIndex];
    if (!current || !current.content) return;
    startPrefetchNextPage(currentStoryId, currentIndex, current);
  };

  const handlePrevPage = () => {
    if (currentIndex > 0) {
      const prefetched = prefetchRef.current;
      if (prefetched && prefetched.attached) {
        prefetched.attached = false;
        prefetched.navigatedToTarget = false;
        if (generationRequestIdRef.current === prefetched.requestId) {
          setIsGenerating(false);
          setStreamingPageIndex(null);
          setIsStreamingStory(false);
          setIsLoadingStudyAids(false);
          setIsLoadingQuiz(false);
        }
      }
      setError(null);
      setCurrentIndex(prev => prev - 1);
    }
  };

  const handleTopicClick = (topic: string) => {
    setStoryDescription((prev) => {
      const trimmed = prev.trim();
      if (!trimmed) return topic;
      const existing = trimmed.split(',').map(s => s.trim());
      if (existing.includes(topic)) return trimmed;
      return `${trimmed}, ${topic}`;
    });
  };

  const handleToggleBookmark = () => {
    if (savedStories.some(s => s.id === currentStoryId)) {
      setSavedStories(prev => prev.filter(s => s.id !== currentStoryId));
    } else {
      if (storyHistory.length === 0) return;
      
      const newSavedStory: SavedStory = {
        id: currentStoryId,
        createdAt: Date.now(),
        language,
        level,
        style: storyStyle,
        topic: storyDescription.trim() || currentSuggestedTopics[0] || "",
        history: storyHistory,
        appLanguage
      };
      setSavedStories(prev => [newSavedStory, ...prev]);
    }
  };

  const handleFlashCardToggle = (word: string, translation: string, isSaved: boolean) => {
    const id = `${language}-${word}`; 
    
    if (isSaved) {
      setSavedFlashCards(prev => {
        if (prev.some(fc => fc.id === id)) return prev;
        return [{
          id,
          word,
          translation,
          language,
          createdAt: Date.now()
        }, ...prev];
      });
    } else {
      setSavedFlashCards(prev => prev.filter(fc => fc.id !== id));
    }
  };

  const handleDeleteSavedFlashCard = (id: string) => {
    setSavedFlashCards(prev => prev.filter(fc => fc.id !== id));
  };

  const handleLoadStory = (story: SavedStory) => {
    cancelPendingGeneration();
    retryActionRef.current = null;
    const safeHistory = (Array.isArray(story.history) ? story.history : [])
      .map(normalizeStoryResponse)
      .filter((page): page is StoryResponse => page !== null);

    setLanguage(LANGUAGES.includes(story.language) ? story.language : 'English');
    setLevel(LEVELS.includes(story.level) ? story.level : 'A1.1');
    setStoryStyle(STORY_STYLES.includes(story.style) ? story.style : 'Standard');
    setStoryDescription(typeof story.topic === 'string' ? story.topic : "");
    setStoryHistory(safeHistory);
    setCurrentStoryId(story.id);
    setCurrentIndex(safeHistory.length > 0 ? safeHistory.length - 1 : -1);
    setError(null);
  };

  const handleDeleteSavedStory = (id: string) => {
    setSavedStories(prev => prev.filter(s => s.id !== id));
  };

  const currentStory = currentIndex >= 0 ? storyHistory[currentIndex] : null;
  const themeGradient = LANGUAGE_THEMES[language] || "from-indigo-500 to-purple-600";
  const isBookmarked = savedStories.some(s => s.id === currentStoryId);

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-gray-900 font-sans dark:bg-[#0B1120] dark:text-gray-100 transition-colors duration-300 selection:bg-indigo-500/20">
      
      {/* App Header */}
      <header className={`sticky top-0 z-40 w-full transition-all duration-500 ease-in-out ${isFocused ? 'lg:-translate-y-full opacity-0 lg:opacity-0 pointer-events-none' : 'translate-y-0 opacity-100'}`}>
        {/* Glass Effect Background */}
        <div className="absolute inset-0 bg-white/70 backdrop-blur-xl border-b border-gray-200/50 dark:bg-[#0B1120]/70 dark:border-gray-800/50 support-[backdrop-filter]:bg-white/60" />
        
        <div className="relative mx-auto max-w-7xl px-4 py-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between">
            <div className="group flex items-center space-x-3 cursor-default">
              <div className="relative rounded-2xl bg-gradient-to-br from-indigo-500 to-indigo-600 p-2.5 text-white shadow-lg shadow-indigo-500/25 transition-all duration-300 group-hover:shadow-indigo-500/40 group-hover:scale-105">
                <BookMarked className="h-6 w-6" />
                <div className="absolute inset-0 rounded-2xl bg-white/20 opacity-0 transition-opacity duration-300 group-hover:opacity-100" />
              </div>
              <div className="flex flex-col">
                <h1 className="text-xl font-bold tracking-tight text-gray-900 dark:text-white leading-tight font-display">
                  {t.appTitle}
                </h1>
                <p className="hidden text-xs font-medium text-gray-500 dark:text-gray-400 sm:block">
                  {t.appSubtitle}
                </p>
              </div>
            </div>
            
            <div className="flex items-center gap-2">
              <button
                onClick={() => setIsFlashCardsOpen(true)}
                className="group relative rounded-xl p-2.5 text-gray-500 transition-all duration-300 hover:bg-white hover:text-indigo-600 hover:shadow-md hover:shadow-gray-200/50 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-indigo-400 dark:hover:shadow-none"
                title={t.savedFlashCards}
              >
                <SquareStack className="h-5 w-5 transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-3" />
              </button>

              <button
                onClick={() => setIsLibraryOpen(true)}
                className="group relative rounded-xl p-2.5 text-gray-500 transition-all duration-300 hover:bg-white hover:text-indigo-600 hover:shadow-md hover:shadow-gray-200/50 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-indigo-400 dark:hover:shadow-none"
                title={t.savedStories}
              >
                <Library className="h-5 w-5 transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-3" />
              </button>
              
              <div className="mx-2 h-6 w-px bg-gray-200 dark:bg-gray-800"></div>

              <button
                onClick={() => setIsSettingsOpen(true)}
                className="group relative rounded-xl p-2.5 text-gray-500 transition-all duration-300 hover:bg-white hover:text-indigo-600 hover:shadow-md hover:shadow-gray-200/50 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-indigo-400 dark:hover:shadow-none"
                title={t.settingsTitle}
              >
                <SettingsIcon className="h-5 w-5 transition-transform duration-300 group-hover:scale-110 group-hover:rotate-12" />
              </button>
            </div>
          </div>
        </div>
      </header>

      <main className={`mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8 transition-all duration-500 ease-[cubic-bezier(0.34,1.56,0.64,1)] ${isFocused ? 'pt-8' : ''}`}>
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 relative items-start">
          
          {/* Sidebar - Controls */}
          <aside className={`transition-all duration-500 ease-[cubic-bezier(0.34,1.56,0.64,1)] ${isFocused ? 'hidden opacity-0 translate-x-[-20px]' : 'lg:col-span-4 xl:col-span-3 opacity-100 translate-x-0'}`}>
            <div className="sticky top-28 overflow-hidden rounded-3xl bg-white shadow-xl shadow-gray-200/50 ring-1 ring-gray-900/5 dark:bg-[#111827] dark:ring-gray-800 dark:shadow-none">
              <div className={`bg-gradient-to-r ${themeGradient} px-6 py-5 relative overflow-hidden`}>
                <div className="absolute inset-0 bg-white/10 opacity-50 backdrop-blur-3xl"></div>
                <h2 className="relative flex items-center text-lg font-bold text-white font-display">
                  <Sparkles className="mr-2 h-5 w-5" /> {t.storySettings}
                </h2>
              </div>
              
              <div className="p-6 space-y-6">
                <Selector<Language>
                  label={t.targetLanguage}
                  value={language}
                  options={LANGUAGES}
                  onChange={setLanguage}
                  getLabel={(opt) => languageLabels[opt]}
                  disabled={isGenerating}
                  icon={<Globe className="h-4 w-4 text-indigo-500" />}
                />

                <Selector<CEFRLevel>
                  label={t.languageLevel}
                  value={level}
                  options={LEVELS}
                  onChange={setLevel}
                  getLabel={(opt) => levelDescriptions[opt]}
                  disabled={isGenerating}
                  icon={<BarChart2 className="h-4 w-4 text-indigo-500" />}
                />

                <Selector<StoryStyle>
                  label={t.storyStyle}
                  value={storyStyle}
                  options={STORY_STYLES}
                  onChange={setStoryStyle}
                  getLabel={(opt) => storyStyleLabels[opt]}
                  disabled={isGenerating}
                  icon={<Feather className="h-4 w-4 text-indigo-500" />}
                />

                <div className="space-y-2.5">
                  <label className="text-sm font-bold text-gray-700 dark:text-gray-200 flex items-center gap-2">
                    <Tag className="h-4 w-4 text-indigo-500" />
                    {t.storyDescription}
                  </label>
                  <textarea
                    value={storyDescription}
                    onChange={(e) => setStoryDescription(e.target.value)}
                    placeholder={t.descPlaceholder}
                    rows={3}
                    disabled={isGenerating}
                    className="w-full rounded-2xl border-0 bg-gray-50 px-4 py-3 text-sm text-gray-900 shadow-inner ring-1 ring-gray-200 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-all dark:bg-gray-800/50 dark:ring-gray-700 dark:text-white dark:focus:bg-gray-800 dark:focus:ring-indigo-500/50 resize-none placeholder:text-gray-400"
                  />
                </div>

                <div className="space-y-3">
                  <p className="text-xs font-bold uppercase tracking-wider text-gray-400 dark:text-gray-500">{t.suggestedTopics}</p>
                  <div className="flex flex-wrap gap-2">
                    {currentSuggestedTopics.map((topic) => (
                      <button
                        key={topic}
                        onClick={() => handleTopicClick(topic)}
                        disabled={isGenerating}
                        className="grow rounded-xl bg-gray-50 px-3 py-1.5 text-xs font-semibold text-gray-600 ring-1 ring-gray-200 hover:bg-indigo-50 hover:text-indigo-600 hover:ring-indigo-200 transition-all disabled:opacity-50 dark:bg-gray-800 dark:text-gray-300 dark:ring-gray-700 dark:hover:bg-indigo-900/30 dark:hover:text-indigo-300 dark:hover:ring-indigo-800"
                      >
                        {topic}
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  onClick={handleGenerateNew}
                  disabled={isGenerating}
                  className="group flex w-full items-center justify-center space-x-2 rounded-2xl bg-indigo-600 px-4 py-3.5 font-bold text-white shadow-lg shadow-indigo-500/30 transition-all hover:bg-indigo-700 hover:scale-[1.02] hover:shadow-indigo-500/40 active:scale-[0.98] focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:opacity-70 disabled:cursor-not-allowed disabled:hover:scale-100 dark:shadow-none dark:hover:bg-indigo-500"
                >
                  <Send className="h-5 w-5 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
                  <span>{t.newStory}</span>
                </button>
              </div>
            </div>
          </aside>

          {/* Main Content - Story Display */}
          <section className={`transition-all duration-500 ${isFocused ? 'lg:col-span-12 max-w-5xl mx-auto' : 'lg:col-span-8 xl:col-span-9'}`}>
            {storageWarning && (
              <div
                role="alert"
                className="mb-4 flex items-center justify-between rounded-2xl bg-amber-50 px-5 py-3.5 text-sm font-medium text-amber-800 ring-1 ring-amber-200 dark:bg-amber-900/20 dark:text-amber-300 dark:ring-amber-900/50"
              >
                <span>{storageWarning}</span>
                <button
                  type="button"
                  onClick={() => setStorageWarning(null)}
                  className="ml-4 shrink-0 text-xs font-bold uppercase tracking-wider text-amber-700 hover:underline dark:text-amber-300"
                >
                  {t.close}
                </button>
              </div>
            )}

            {(isGenerating && (!currentStory || isRewriting)) ? (
              <div className="mt-8 lg:mt-12">
                <LoadingState 
                  message={isRewriting ? t.rewritingStory : t.startingStory}
                />
              </div>
            ) : (
              <>
                {error && (
                  <div
                    role="alert"
                    className="mb-6 rounded-2xl bg-red-50 p-5 text-sm text-red-700 ring-1 ring-red-200 dark:bg-red-900/20 dark:text-red-300 dark:ring-red-900/50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
                  >
                    <div className="flex items-center gap-3">
                      <span className="text-xl shrink-0">⚠️</span>
                      <p className="font-medium">{error}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {retryActionRef.current && (
                        <button
                          type="button"
                          onClick={() => {
                            const retry = retryActionRef.current;
                            setError(null);
                            retry?.();
                          }}
                          className="rounded-xl bg-red-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-red-700 transition-colors focus:outline-none focus:ring-2 focus:ring-red-500"
                        >
                          {t.tryAgain}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setError(null)}
                        className="rounded-xl bg-white px-3.5 py-2 text-xs font-bold text-red-700 ring-1 ring-red-200 hover:bg-red-100/50 transition-colors dark:bg-gray-800 dark:text-red-300 dark:ring-red-800 dark:hover:bg-gray-700"
                      >
                        {t.close}
                      </button>
                    </div>
                  </div>
                )}

                {currentStory ? (
                  <StoryDisplay
                    story={currentStory}
                    storyKey={`${currentStoryId}:${currentIndex}:${rewriteVersion}`}
                    language={languageLabels[language]}
                    storyStyle={storyStyle}
                    styleLabel={storyStyleLabels[storyStyle]}
                    level={level}
                    currentPage={currentIndex + 1}
                    onNextPage={handleNextPage}
                    onPrevPage={handlePrevPage}
                    canGoPrev={currentIndex > 0}
                    canGoNext={true}
                    hasNextPageInHistory={currentIndex < storyHistory.length - 1}
                    isGeneratingNext={isGenerating}
                    isStreamingStory={streamingPageIndex === currentIndex && isStreamingStory}
                    isLoadingStudyAids={streamingPageIndex === currentIndex && isLoadingStudyAids}
                    isLoadingQuiz={streamingPageIndex === currentIndex && isLoadingQuiz}
                    translations={t}
                    isBookmarked={isBookmarked}
                    onToggleBookmark={handleToggleBookmark}
                    isFocused={isFocused}
                    onToggleFocus={() => setIsFocused(!isFocused)}
                    showQuiz={showQuiz}
                    showFlashCards={showFlashCards}
                    onFlashCardToggle={handleFlashCardToggle}
                    onLevelChange={handleLevelChange}
                    onPrefetchNextPage={handleRequestPrefetchNextPage}
                  />
                ) : (
                  <div className="flex h-full min-h-[500px] flex-col items-center justify-center rounded-3xl border-2 border-dashed border-gray-200 bg-white/50 p-12 text-center dark:bg-gray-900/50 dark:border-gray-800">
                    <div className="mb-6 rounded-3xl bg-white p-6 shadow-xl shadow-indigo-100 ring-1 ring-gray-100 dark:bg-gray-800 dark:shadow-none dark:ring-gray-700">
                      <div className="relative">
                         <div className="absolute inset-0 animate-ping rounded-full bg-indigo-400 opacity-20"></div>
                         <BookMarked className="h-12 w-12 text-indigo-600 dark:text-indigo-400 relative z-10" />
                      </div>
                    </div>
                    <h3 className="text-2xl font-bold text-gray-900 dark:text-white font-display tracking-tight">{t.readyToRead}</h3>
                    <p className="mt-3 text-lg text-gray-500 dark:text-gray-400 max-w-sm mx-auto leading-relaxed">{t.readyPrompt}</p>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      </main>

      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        appLanguage={appLanguage}
        onLanguageChange={setAppLanguage}
        theme={theme}
        onThemeChange={setTheme}
        showQuiz={showQuiz}
        onShowQuizChange={setShowQuiz}
        showFlashCards={showFlashCards}
        onShowFlashCardsChange={setShowFlashCards}
        translations={t}
      />
      
      <SavedStoriesModal 
        isOpen={isLibraryOpen}
        onClose={() => setIsLibraryOpen(false)}
        savedStories={savedStories}
        onLoadStory={handleLoadStory}
        onDeleteStory={handleDeleteSavedStory}
        translations={t}
      />

      <SavedFlashCardsModal
        isOpen={isFlashCardsOpen}
        onClose={() => setIsFlashCardsOpen(false)}
        savedFlashCards={savedFlashCards}
        onDeleteFlashCard={handleDeleteSavedFlashCard}
        translations={t}
      />
    </div>
  );
};

export default App;
