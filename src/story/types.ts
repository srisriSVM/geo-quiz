import type { AgeBand, Difficulty } from "../data/types";

export type StoryViewport = {
  center: [number, number];
  zoom: number;
  bearing?: number;
  pitch?: number;
  padding?: { top?: number; right?: number; bottom?: number; left?: number };
};

export type StoryQuizCheckpoint = {
  id: string;
  question: string;
  type: "multiple-choice";
  options: string[];
  answer: string;
};

export type TtsSpec = {
  voice?: string;
  lang?: string;
  rate?: number;
  pitch?: number;
  autoPlay?: boolean;
};

export type HighlightStyle = {
  colorToken?: string;
  lineWidth?: number;
  glow?: boolean;
  pulse?: boolean;
};

export type StoryStep =
  | { type: "narrate"; text: string; tts?: TtsSpec; caption?: string }
  | { type: "flyTo"; viewport: StoryViewport; durationMs?: number }
  | { type: "highlightEntity"; entityId: string; style?: HighlightStyle; durationMs?: number }
  | { type: "showEntityLabel"; entityId: string; label?: string; durationMs?: number }
  | { type: "drawGeometry"; entityId: string; animation?: "trace" | "fadeIn"; durationMs?: number }
  | { type: "showCallout"; at: [number, number]; title: string; body?: string; durationMs?: number }
  | { type: "showFactCard"; entityId?: string; title: string; value: string; icon?: string; durationMs?: number }
  | { type: "compareEntities"; entityIds: string[]; mode?: "bounds" | "labels" }
  | {
      type: "drawPath";
      id: string;
      coordinates: [number, number][];
      style?: { color?: string; width?: number; opacity?: number; dashed?: boolean; curved?: boolean };
      durationMs?: number;
    }
  | {
      type: "drawArrowPath";
      id: string;
      coordinates: [number, number][];
      style?: {
        color?: string;
        width?: number;
        opacity?: number;
        dashed?: boolean;
        curved?: boolean;
        arrowSize?: number;
        arrowSpacing?: number;
      };
      durationMs?: number;
    }
  | { type: "drawArea"; id: string; coordinates: [number, number][]; style?: { fillColor?: string; fillOpacity?: number; outlineColor?: string; outlineWidth?: number }; durationMs?: number }
  | { type: "clearOverlays"; ids?: string[]; durationMs?: number }
  | { type: "clearHighlight"; durationMs?: number }
  | { type: "pause"; durationMs: number }
  | { type: "playAmbient"; audioUrl: string }
  | { type: "checkpoint"; quizId: string };

export type StoryScene = {
  id: string;
  title: string;
  objective?: string;
  durationSec?: number;
  viewport?: StoryViewport;
  steps: StoryStep[];
  checkpointQuizId?: string;
};

export type Screenplay = {
  version: "v1";
  defaultVoice?: {
    provider?: "browser";
    lang?: string;
    rate?: number;
    pitch?: number;
  };
  openingViewport?: StoryViewport;
  scenes: StoryScene[];
};

export type StoryPack = {
  id: string;
  title: string;
  subtitle?: string;
  theme?: "river-journey" | "continent-tour" | "history-route" | "concept-explainer";
  ageBand?: AgeBand;
  difficulty?: Difficulty;
  estimatedDurationSec?: number;
  heroEntityIds: string[];
  relatedPackIds?: string[];
  coverImageUrl?: string;
  intro?: string;
  screenplay: Screenplay;
  quiz?: StoryQuizCheckpoint[];
  tags?: string[];
};

export type StoryPackRef = {
  id: string;
  title: string;
  heroEntityIds: string[];
  coverEntityId?: string;
  estimatedDurationSec?: number;
};
