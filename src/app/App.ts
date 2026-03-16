import { loadPackEntities, loadPacks } from "../data/dataLoader";
import type { Difficulty, Entity, Pack } from "../data/types";
import type { Feature, Geometry } from "geojson";
import { enrichEntity } from "../data/entityEnrichment";
import { normalizeText } from "../utils/normalize";
import { MapView, type TargetMarkerColor, type TargetMarkerShape } from "../map/MapView";
import { Hud } from "../ui/Hud";
import { QuizPanel } from "../ui/QuizPanel";
import { StoryPanel } from "../ui/StoryPanel";
import type { QuizType } from "../quiz/quizTypes";
import { loadStoryIndex, loadStoryPack } from "../story/storyLoader";
import type { StoryPack, StoryPackRef, StoryQuizCheckpoint, StoryScene, StoryStep } from "../story/types";
import {
  clearProgress,
  loadProgress,
  saveProgress,
  type ProgressItem
} from "../storage/progressStore";

type Mode = "learn" | "quiz" | "story";
type MapDetail =
  | "quiz_clean"
  | "reference_full"
  | "physical_basic"
  | "physical_relief"
  | "dark_quiz"
  | "monochrome"
  | "satellite"
  | "night_lights";
type MasteryState = "not_learned" | "learning" | "mastered";
type ChoiceStatus = "default" | "locked" | "wrong";
type StoryTimelineEntry = {
  sceneIndex: number;
  stepIndex: number;
  scene: StoryScene;
  step: StoryStep;
};

const MAP_DETAIL_KEY = "geo-bee-map-detail";
const LOW_DATA_MODE_KEY = "geo-bee-low-data-mode";
const SHOW_POLYGONS_KEY = "geo-bee-show-polygons";
const DIFFICULTY_FILTER_KEY = "geo-bee-difficulty-filter";
const TARGET_MARKER_SHAPE_KEY = "geo-bee-target-marker-shape";
const TARGET_MARKER_COLOR_KEY = "geo-bee-target-marker-color";

export class App {
  private readonly host: HTMLElement;

  private mapView: MapView | null = null;
  private hud: Hud | null = null;
  private panel: QuizPanel | null = null;
  private storyPanel: StoryPanel | null = null;

  private packs: Pack[] = [];
  private storyRefs: StoryPackRef[] = [];
  private entitiesByPack: Record<string, Entity[]> = {};
  private activePackEntities: Entity[] = [];
  private progress: Record<string, ProgressItem> = {};

  private mode: Mode = "learn";
  private quizType: QuizType = "match_round_5";
  private mapDetail: MapDetail = "quiz_clean";
  private lowDataMode = true;
  private showPolygons = true;
  private targetMarkerShape: TargetMarkerShape = "star";
  private targetMarkerColor: TargetMarkerColor = "cyan";
  private selectedDifficulties: Difficulty[] = ["easy", "medium", "hard"];
  private currentPackId = "";
  private currentEntity: Entity | null = null;
  private hintLength = 2;
  private hintTokenIndex = 0;
  private learnEnrichmentToken = 0;
  private lastAutoPronouncedEntityId: string | null = null;
  private learnDetailsHidden = false;
  private currentStoryId = "";
  private currentStory: StoryPack | null = null;
  private storyTimeline: StoryTimelineEntry[] = [];
  private storyStepPointer = 0;
  private lastStorySceneIndex = -1;
  private storyOverlayById = new Map<string, Feature<Geometry>[]>();
  private storyTimer: number | null = null;
  private storySpeechToken = 0;
  private storyPlaying = false;
  private pendingStoryCheckpoint: StoryQuizCheckpoint | null = null;

  private score = 0;
  private streak = 0;
  private attempted = 0;
  private matchRound:
    | {
        choiceIds: string[];
        remainingIds: string[];
        choiceStatus: Record<string, ChoiceStatus>;
      }
    | null = null;

  constructor(host: HTMLElement) {
    this.host = host;
  }

  async mount(): Promise<void> {
    const app = document.createElement("div");
    app.className = "app";

    const mapRoot = document.createElement("div");
    mapRoot.className = "map-root";

    const loadingPanel = document.createElement("section");
    loadingPanel.className = "quiz-panel";
    loadingPanel.textContent = "Loading app data...";

    app.append(mapRoot, loadingPanel);
    this.host.append(app);

    this.mapView = new MapView(mapRoot);
    this.mapView.mount();
    this.mapView.setEntityClickHandler((entityId) => {
      this.handleLearnEntityClick(entityId);
    });
    this.progress = loadProgress();

    try {
      const packs = await loadPacks();
      this.packs = packs;
      this.storyRefs = await loadStoryIndex();
    } catch (error) {
      loadingPanel.textContent = `Failed to load data: ${String(error)}`;
      return;
    }

    loadingPanel.remove();

    this.hud = new Hud(this.packs, {
      onModeChange: (mode) => {
        this.mode = mode;
        this.hud?.setMode(mode);
        if (mode === "story") {
          void this.startStoryMode();
        } else {
          void this.startRound();
        }
      },
      onPackChange: (packId) => {
        this.currentPackId = packId;
        if (this.mode === "story") {
          void this.startStoryMode();
        } else {
          void this.startRound();
        }
      },
      onMapDetailChange: (mapDetail) => {
        this.mapDetail = mapDetail;
        localStorage.setItem(MAP_DETAIL_KEY, mapDetail);
        this.mapView?.setMapDetail(mapDetail);
      },
      onLowDataModeChange: (enabled) => {
        this.lowDataMode = enabled;
        localStorage.setItem(LOW_DATA_MODE_KEY, enabled ? "1" : "0");
        this.mapView?.setLowDataMode(enabled);
      },
      onPolygonVisibilityChange: (enabled) => {
        this.showPolygons = enabled;
        localStorage.setItem(SHOW_POLYGONS_KEY, enabled ? "1" : "0");
        this.mapView?.setPolygonVisibility(enabled);
      },
      onDifficultyFilterChange: (difficulties) => {
        this.selectedDifficulties = difficulties;
        localStorage.setItem(DIFFICULTY_FILTER_KEY, JSON.stringify(difficulties));
        if (this.mode === "story") {
          void this.startStoryMode();
        } else {
          void this.startRound();
        }
      },
      onTargetMarkerShapeChange: (shape) => {
        this.targetMarkerShape = shape;
        localStorage.setItem(TARGET_MARKER_SHAPE_KEY, shape);
        this.mapView?.setTargetMarkerStyle(this.targetMarkerShape, this.targetMarkerColor);
      },
      onTargetMarkerColorChange: (color) => {
        this.targetMarkerColor = color;
        localStorage.setItem(TARGET_MARKER_COLOR_KEY, color);
        this.mapView?.setTargetMarkerStyle(this.targetMarkerShape, this.targetMarkerColor);
      },
      onResetProgress: () => {
        this.handleResetProgress();
      },
      onHint: () => this.handleHint(),
      onReveal: () => this.handleReveal(),
      onKnowFromHud: () => this.handleLearnAction(true),
      onPracticeFromHud: () => this.handleLearnAction(false),
      onRepeatFromHud: () => this.handleLearnRepeat(),
      onPrev: () => this.handleLearnPrev(),
      onNext: () => void this.startRound(this.currentEntity?.id),
      onShowLearnDetails: () => this.setLearnDetailsHidden(false),
      onEntitySearch: (query) => this.handleEntitySearch(query)
    });

    this.panel = new QuizPanel({
      onSubmit: (answer) => this.handleSubmit(answer),
      onNextQuestion: () => {
        void this.startRound(this.currentEntity?.id);
      },
      onKnowIt: () => this.handleLearnAction(true),
      onNeedPractice: () => this.handleLearnAction(false),
      onSelectChoice: (choiceId) => this.handleChoiceSelection(choiceId),
      onHideDetails: () => this.setLearnDetailsHidden(true),
      onQuizTypeChange: (quizType) => {
        this.quizType = quizType;
        this.matchRound = null;
        void this.startRound();
      }
    });
    this.storyPanel = new StoryPanel({
      onPlayPause: () => this.handleStoryPlayPause(),
      onPrev: () => this.handleStoryPrev(),
      onNext: () => this.handleStoryNext(),
      onRestart: () => this.handleStoryRestart(),
      onStoryChange: (storyId) => {
        this.currentStoryId = storyId;
        if (this.mode === "story") {
          void this.startStoryMode();
        }
      },
      onCheckpointAnswer: (answer) => this.handleStoryCheckpointAnswer(answer)
    });

    app.append(this.hud.root, this.panel.root, this.storyPanel.root);
    this.storyPanel.setVisible(false);

    const defaultPack =
      this.packs.find((pack) => pack.id === "top10_longest_rivers") ??
      this.packs.find((pack) => pack.id.startsWith("top10_")) ??
      this.packs[0];
    if (!defaultPack) {
      this.panel.setPrompt("No packs available.");
      this.panel.setAnswerEnabled(false);
      return;
    }

    this.currentPackId = defaultPack.id;
    this.currentStoryId = this.storyRefs[0]?.id ?? "";
    this.mapDetail = this.loadMapDetail();
    this.lowDataMode = this.loadLowDataMode();
    this.showPolygons = this.loadPolygonVisibility();
    this.targetMarkerShape = this.loadTargetMarkerShape();
    this.targetMarkerColor = this.loadTargetMarkerColor();
    this.selectedDifficulties = this.loadDifficultyFilter();
    this.hud.setMode(this.mode);
    this.hud.setPack(this.currentPackId);
    this.storyPanel.setStories(this.storyRefs, this.currentStoryId);
    this.hud.setQuizType(this.quizType);
    this.hud.setMapDetail(this.mapDetail);
    this.hud.setLowDataMode(this.lowDataMode);
    this.hud.setTargetMarkerShape(this.targetMarkerShape);
    this.hud.setTargetMarkerColor(this.targetMarkerColor);
    this.hud.setLearnDetailsHidden(this.learnDetailsHidden);
    this.hud.setPolygonVisibility(this.showPolygons);
    this.hud.setDifficultyFilter(this.selectedDifficulties);
    this.mapView.setLowDataMode(this.lowDataMode);
    this.mapView.setPolygonVisibility(this.showPolygons);
    this.mapView.setTargetMarkerStyle(this.targetMarkerShape, this.targetMarkerColor);
    this.mapView.setMapDetail(this.mapDetail);

    if (this.mode === "story") {
      await this.startStoryMode();
    } else {
      await this.startRound();
    }
  }

  private async startRound(excludeEntityId?: string): Promise<void> {
    if (!this.mapView || !this.hud || !this.panel) {
      return;
    }
    this.clearStoryTimer();
    this.cancelStorySpeech();
    this.storyOverlayById.clear();
    this.mapView.clearStoryOverlays();
    this.storyPlaying = false;
    this.pendingStoryCheckpoint = null;
    this.storyPanel?.setVisible(false);
    this.panel.root.style.display = "block";

    const pack = this.packs.find((item) => item.id === this.currentPackId);
    if (!pack) {
      return;
    }

    try {
      await this.ensurePackEntitiesLoaded(pack.id);
    } catch (error) {
      this.currentEntity = null;
      this.mapView.setHighlightedEntity(null);
      this.panel.setHeading("Geo Bee Trainer");
      this.panel.setPrompt("Failed to load this pack.");
      this.panel.setFeedback(String(error));
      this.panel.setAnswerVisible(false);
      this.panel.setAnswerEnabled(false);
      return;
    }

    const items = this.activePackEntities;
    this.hud.setEntitySearchOptions(
      items.flatMap((entity) => [entity.name, ...(entity.aliases ?? [])])
    );
    this.mapView.setEntities(items);
    this.mapView.setMode(this.mode);
    this.mapView.setMasteryById(this.buildMasteryMap(items));
    this.mapView.flyToPack(pack);

    if (items.length === 0) {
      this.currentEntity = null;
      this.mapView.setHighlightedEntity(null);
      this.panel.setHeading("Geo Bee Trainer");
      this.panel.setPrompt("This pack has no entities.");
      this.panel.setFeedback("Add data to continue.");
      this.panel.setAnswerVisible(false);
      this.panel.setLearnActionsVisible(false);
      this.panel.setAnswerEnabled(false);
      this.hud.setStats({ score: this.score, streak: this.streak, progress: `${this.attempted} / 0` });
      return;
    }

    if (this.mode === "learn") {
      this.matchRound = null;
      this.currentEntity = this.pickNextLearnEntity(items, excludeEntityId);
      this.hintLength = 2;
      this.hintTokenIndex = 0;
      this.mapView.setHighlightedEntity(this.currentEntity.id);
      this.panel.setHeading("Learn Mode");
      this.panel.setQuizType(this.quizType);
      this.panel.setQuizTypeSelectorVisible(false);
      this.panel.setHeadingVisible(false);
      this.panel.setLearnTargetTitle(this.learnTargetTitle(this.currentEntity));
      this.panel.setPromptVisible(false);
      this.panel.setQuizStatsVisible(false);
      this.panel.setFeedbackVisible(false);
      this.panel.setAnswerVisible(false);
      this.panel.setNextQuestionVisible(false);
      this.panel.setLearnActionsVisible(true);
      this.setLearnDetailsHidden(this.learnDetailsHidden);
      this.showLearnEntityInfo(this.currentEntity);
      this.panel.setChoicesVisible(false);
      this.panel.setChoices([]);
      this.panel.setAnswerEnabled(false);
      this.panel.setAnswerSuggestions([]);
    } else {
      this.learnDetailsHidden = false;
      this.setLearnDetailsHidden(false);
      this.panel.setHeading("Quiz Mode");
      this.panel.setQuizType(this.quizType);
      this.panel.setQuizTypeSelectorVisible(true);
      this.panel.setHeadingVisible(true);
      this.panel.setLearnTargetTitle(null);
      this.panel.setLearnActionsVisible(false);
      this.panel.setLearnEntityInfo(null);
      this.panel.setPromptVisible(true);
      this.panel.setQuizStatsVisible(true);
      this.panel.setQuizStats(this.quizStatsText());
      this.panel.setFeedbackVisible(true);
      this.panel.setNextQuestionVisible(true);
      if (this.quizType === "match_round_5") {
        this.panel.setAnswerSuggestions([]);
        this.setupMatchRound(items);
      } else {
        this.matchRound = null;
        this.currentEntity = this.pickRandom(items, excludeEntityId);
        this.hintLength = 2;
        this.hintTokenIndex = 0;
        this.mapView.setHighlightedEntity(this.currentEntity.id);
        this.mapView.focusEntity(this.currentEntity);
        this.panel.setPrompt(this.quizPromptFor(this.currentEntity));
        this.panel.setFeedback("Type the answer and submit.");
        this.panel.setAnswerVisible(true);
        this.panel.setAnswer("");
        this.panel.setAnswerSuggestions(items.map((item) => this.displayName(item)));
        this.panel.setChoicesVisible(false);
        this.panel.setChoices([]);
        this.panel.setAnswerEnabled(true);
      }
    }

    const masteredCount = items.filter((entity) => this.getMastery(entity.id) === "mastered").length;
    this.hud.setStats({
      score: this.score,
      streak: this.streak,
      progress: this.mode === "learn" ? `Mastered ${masteredCount} / ${items.length}` : `${this.attempted} / ${items.length}`
    });
    if (this.mode === "quiz") {
      this.panel.setQuizStats(this.quizStatsText());
    }
  }

  private handleSubmit(answer: string): void {
    if (!this.panel || this.mode !== "quiz" || !this.currentEntity) {
      return;
    }

    const resolution = this.resolveTypedQuizAnswer(answer);
    if (resolution.status === "ambiguous") {
      this.panel.setFeedback(`Multiple matches (${resolution.matches.slice(0, 4).join(", ")}). Type a bit more.`);
      return;
    }

    this.attempted += 1;
    const gotIt = resolution.status === "resolved" && resolution.entity.id === this.currentEntity.id;
    if (gotIt) {
      this.score += 1;
      this.streak += 1;
      this.panel.setFeedback(`Correct. It is ${this.displayName(this.currentEntity)}.`);
    } else {
      this.streak = 0;
      this.panel.setFeedback(`Not correct. The answer is ${this.displayName(this.currentEntity)}.`);
    }
    this.recordProgress(this.currentEntity.id, gotIt);
    this.mapView?.setMasteryById(this.buildMasteryMap(this.activePackEntities));

    const packSize = this.activePackEntities.length;
    this.hud?.setStats({
      score: this.score,
      streak: this.streak,
      progress: `${this.attempted} / ${packSize}`
    });
    this.panel.setQuizStats(this.quizStatsText());
  }

  private resolveTypedQuizAnswer(
    answer: string
  ):
    | { status: "resolved"; entity: Entity }
    | { status: "ambiguous"; matches: string[] }
    | { status: "none" } {
    const needle = normalizeText(answer);
    if (!needle) {
      return { status: "none" };
    }

    const exact = this.activePackEntities.find((entity) => {
      if (normalizeText(entity.name) === needle) {
        return true;
      }
      if (normalizeText(this.displayName(entity)) === needle) {
        return true;
      }
      return (entity.aliases ?? []).some((alias) => normalizeText(alias) === needle);
    });
    if (exact) {
      return { status: "resolved", entity: exact };
    }

    const startsWith = this.activePackEntities.filter((entity) => {
      if (normalizeText(entity.name).startsWith(needle)) {
        return true;
      }
      if (normalizeText(this.displayName(entity)).startsWith(needle)) {
        return true;
      }
      return (entity.aliases ?? []).some((alias) => normalizeText(alias).startsWith(needle));
    });
    if (startsWith.length === 1) {
      return { status: "resolved", entity: startsWith[0] };
    }
    if (startsWith.length > 1) {
      return { status: "ambiguous", matches: startsWith.map((item) => this.displayName(item)) };
    }
    return { status: "none" };
  }

  private handleChoiceSelection(choiceId: string): void {
    if (this.mode !== "quiz" || this.quizType !== "match_round_5" || !this.matchRound || !this.currentEntity) {
      return;
    }

    if (this.matchRound.choiceStatus[choiceId] === "locked") {
      return;
    }

    if (choiceId === this.currentEntity.id) {
      this.markMasteredFromLearn(choiceId);
      this.score += 1;
      this.streak += 1;
      this.attempted += 1;
      this.matchRound.choiceStatus[choiceId] = "locked";
      this.matchRound.remainingIds = this.matchRound.remainingIds.filter((id) => id !== choiceId);
      this.mapView?.setMasteryById(this.buildMasteryMap(this.activePackEntities));
      const remainingCount = this.matchRound.remainingIds.length;
      if (remainingCount === 0) {
        this.panel?.setFeedback("Round complete. Great job.");
        this.panel?.setPrompt("All matched. Click Next for a new round.");
        this.panel?.setChoices(this.buildChoicesFromRound());
        this.panel?.animateChoice(choiceId, "success");
        this.mapView?.setHighlightedEntity(null);
      } else {
        this.currentEntity = this.pickRandom(this.getRemainingRoundEntities());
        this.hintTokenIndex = 0;
        this.mapView?.setHighlightedEntity(this.currentEntity.id);
        this.mapView?.focusEntity(this.currentEntity);
        this.panel?.setPrompt(`Match the highlighted ${this.currentEntity.type}. Remaining: ${remainingCount}`);
        this.panel?.setFeedback("Correct. Keep going.");
        this.panel?.setChoices(this.buildChoicesFromRound());
        this.panel?.animateChoice(choiceId, "success");
      }
    } else {
      this.recordProgress(this.currentEntity.id, false);
      this.streak = 0;
      this.attempted += 1;
      this.matchRound.choiceStatus[choiceId] = "wrong";
      this.panel?.setFeedback("Not this one. Try again.");
      this.panel?.setChoices(this.buildChoicesFromRound());
      this.panel?.animateChoice(choiceId, "wrong");
    }

    this.hud?.setStats({
      score: this.score,
      streak: this.streak,
      progress: `${this.attempted} / ${this.activePackEntities.length}`
    });
    this.panel?.setQuizStats(this.quizStatsText());
  }

  private handleLearnAction(knewIt: boolean): void {
    if (!this.currentEntity || this.mode !== "learn") {
      return;
    }

    const priorId = this.currentEntity.id;
    if (knewIt) {
      this.markMasteredFromLearn(priorId);
    } else {
      this.markLearningFromLearn(priorId);
    }
    const mastery = this.getMastery(priorId);
    this.panel?.setFeedback(
      knewIt
        ? `Nice. Marked as known (${mastery.replace("_", " ")}).`
        : "Marked for practice. We will show this again soon."
    );
    void this.startRound(priorId);
  }

  private handleLearnEntityClick(entityId: string): void {
    if (this.mode !== "learn" || !this.mapView || !this.panel || !this.hud) {
      return;
    }

    const selected = this.activePackEntities.find((entity) => entity.id === entityId);
    if (!selected) {
      return;
    }

    this.currentEntity = selected;
    this.hintLength = 2;
    this.hintTokenIndex = 0;
    this.mapView.setHighlightedEntity(selected.id);
    this.panel.setHeading("Learn Mode");
    this.panel.setHeadingVisible(false);
    this.panel.setLearnTargetTitle(this.learnTargetTitle(selected));
    this.panel.setPromptVisible(false);
    this.panel.setFeedbackVisible(false);
    this.showLearnEntityInfo(selected);
  }

  private handleLearnPrev(): void {
    if (this.mode !== "learn" || !this.currentEntity || !this.mapView || !this.panel || !this.hud) {
      return;
    }
    if (this.activePackEntities.length === 0) {
      return;
    }

    const previous = this.pickPreviousLearnEntity(this.activePackEntities, this.currentEntity.id);
    this.currentEntity = previous;
    this.hintLength = 2;
    this.hintTokenIndex = 0;
    this.mapView.setHighlightedEntity(previous.id);
    this.panel.setHeading("Learn Mode");
    this.panel.setHeadingVisible(false);
    this.panel.setLearnTargetTitle(this.learnTargetTitle(previous));
    this.panel.setPromptVisible(false);
    this.panel.setFeedbackVisible(false);
    this.showLearnEntityInfo(previous);
  }

  private async startStoryMode(): Promise<void> {
    if (!this.mapView || !this.hud || !this.panel || !this.storyPanel) {
      return;
    }
    try {
      this.storyRefs = await loadStoryIndex();
      if (!this.storyRefs.some((story) => story.id === this.currentStoryId)) {
        this.currentStoryId = this.storyRefs[0]?.id ?? "";
      }
      this.storyPanel.setStories(this.storyRefs, this.currentStoryId);
    } catch {
      // Keep existing story list if refresh fails.
    }
    this.panel.root.style.display = "none";
    this.storyPanel.setVisible(true);
    this.clearStoryTimer();
    this.cancelStorySpeech();
    this.storyOverlayById.clear();
    this.mapView.clearStoryOverlays();
    this.storyPlaying = false;
    this.pendingStoryCheckpoint = null;
    this.storyPanel.setPlayState(false);
    this.storyPanel.setFeedback("");

    if (!this.currentStoryId) {
      this.storyPanel.setStoryTitle("Story Mode", "No story packs found");
      this.storyPanel.setSceneTitle("");
      this.storyPanel.setCaption("No story data available.");
      return;
    }

    try {
      this.currentStory = await loadStoryPack(this.currentStoryId);
    } catch (error) {
      this.storyPanel.setStoryTitle("Story Mode", "Failed to load story");
      this.storyPanel.setSceneTitle("");
      this.storyPanel.setCaption(`Error: ${String(error)}`);
      return;
    }

    this.storyPanel.setStoryTitle(this.currentStory.title, this.currentStory.subtitle);
    this.storyPanel.setSelectedStory(this.currentStory.id);
    const relatedPackIds = (this.currentStory.relatedPackIds ?? []).filter((id) =>
      this.packs.some((pack) => pack.id === id)
    );
    const storyPackIds = relatedPackIds.length > 0 ? relatedPackIds : [this.currentPackId];
    this.currentPackId = storyPackIds[0] ?? this.currentPackId;
    this.hud.setPack(this.currentPackId);

    await this.ensureStoryEntitiesLoaded(storyPackIds);
    this.mapView.setEntities(this.activePackEntities);
    this.mapView.setMode("story");
    this.mapView.setMasteryById(this.buildMasteryMap(this.activePackEntities));

    this.storyTimeline = [];
    for (const [sceneIndex, scene] of this.currentStory.screenplay.scenes.entries()) {
      for (const [stepIndex, step] of scene.steps.entries()) {
        this.storyTimeline.push({ sceneIndex, stepIndex, scene, step });
      }
    }
    this.storyStepPointer = 0;
    this.lastStorySceneIndex = -1;
    if (this.currentStory.screenplay.openingViewport) {
      this.mapView.flyToViewport(this.currentStory.screenplay.openingViewport, 800);
    }
    this.storyPanel.setCheckpoint(null);
    this.renderCurrentStoryStep();
  }

  private renderCurrentStoryStep(): void {
    if (!this.storyPanel || this.storyTimeline.length === 0) {
      return;
    }
    const safeIndex = Math.min(Math.max(0, this.storyStepPointer), this.storyTimeline.length - 1);
    this.storyStepPointer = safeIndex;
    const entry = this.storyTimeline[safeIndex];
    if (entry.sceneIndex !== this.lastStorySceneIndex) {
      this.mapView?.setHighlightedEntity(null);
      this.lastStorySceneIndex = entry.sceneIndex;
    }
    this.storyPanel.setProgress(safeIndex, this.storyTimeline.length);
    this.storyPanel.setSceneTitle(entry.scene.title);
    this.applyStoryStep(entry.step);
  }

  private applyStoryStep(step: StoryStep): void {
    if (!this.storyPanel || !this.mapView) {
      return;
    }

    switch (step.type) {
      case "flyTo":
        this.mapView.flyToViewport(step.viewport, step.durationMs ?? 900);
        this.storyPanel.setCaption("Moving to next story location...");
        break;
      case "highlightEntity": {
        const entity = this.activePackEntities.find((item) => item.id === step.entityId);
        this.mapView.setHighlightedEntity(step.entityId);
        this.storyPanel.setCaption(entity ? `Highlighted: ${entity.name}` : `Highlighted: ${step.entityId}`);
        break;
      }
      case "showEntityLabel": {
        const entityId = step.entityId;
        this.mapView.setHighlightedEntity(entityId);
        const entity = this.activePackEntities.find((item) => item.id === entityId);
        this.storyPanel.setCaption(step.label ?? entity?.name ?? entityId);
        break;
      }
      case "drawGeometry": {
        const entity = this.activePackEntities.find((item) => item.id === step.entityId);
        this.mapView.setHighlightedEntity(step.entityId);
        this.storyPanel.setCaption(entity ? `Tracing ${entity.name}` : "Tracing geometry");
        break;
      }
      case "showCallout":
        this.storyPanel.setCaption(step.body ? `${step.title}: ${step.body}` : step.title);
        break;
      case "showFactCard":
        this.storyPanel.setCaption(`${step.title}: ${step.value}`);
        break;
      case "drawPath":
      case "drawArrowPath": {
        const isArrow = step.type === "drawArrowPath";
        const coordinates = step.style?.curved ? this.curvePath(step.coordinates) : step.coordinates;
        const features: Feature<Geometry>[] = [];
        const feature: Feature<Geometry> = {
          type: "Feature",
          properties: {
            id: step.id,
            shapeType: "line",
            color: step.style?.color ?? "#f59e0b",
            width: step.style?.width ?? (isArrow ? 5 : 4),
            opacity: step.style?.opacity ?? 0.95,
            dashed: step.style?.dashed ? 1 : 0,
            hasArrow: isArrow ? 1 : 0,
            arrowSize: isArrow ? step.style?.arrowSize ?? 16 : 0,
            arrowSpacing: isArrow ? step.style?.arrowSpacing ?? 90 : 0
          },
          geometry: {
            type: "LineString",
            coordinates
          }
        };
        features.push(feature);
        if (isArrow) {
          const arrowHeads = this.buildArrowHeadFeatures(
            `${step.id}__ah`,
            coordinates,
            step.style?.color ?? "#f59e0b",
            Math.max(2, (step.style?.width ?? 5) - 1),
            step.style?.opacity ?? 0.95,
            step.style?.arrowSize ?? 1.4,
            step.style?.arrowSpacing ?? 8.5
          );
          features.push(...arrowHeads);
        }
        this.storyOverlayById.set(step.id, features);
        this.refreshStoryOverlays();
        this.storyPanel.setCaption(isArrow ? "Drawing route with direction arrows." : "Drawing route.");
        break;
      }
      case "drawArea": {
        const ring = step.coordinates.length > 0 ? step.coordinates : [];
        const closed =
          ring.length > 2 &&
          (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1])
            ? [...ring, ring[0]]
            : ring;
        const feature: Feature<Geometry> = {
          type: "Feature",
          properties: {
            id: step.id,
            shapeType: "area",
            fillColor: step.style?.fillColor ?? "#f59e0b",
            fillOpacity: step.style?.fillOpacity ?? 0.22,
            outlineColor: step.style?.outlineColor ?? "#f59e0b",
            outlineWidth: step.style?.outlineWidth ?? 3,
            opacity: 1
          },
          geometry: {
            type: "Polygon",
            coordinates: [closed]
          }
        };
        this.storyOverlayById.set(step.id, [feature]);
        this.refreshStoryOverlays();
        this.storyPanel.setCaption("Drawing highlighted area.");
        break;
      }
      case "clearOverlays":
        if (step.ids && step.ids.length > 0) {
          for (const id of step.ids) {
            this.storyOverlayById.delete(id);
          }
        } else {
          this.storyOverlayById.clear();
        }
        this.refreshStoryOverlays();
        this.storyPanel.setCaption("Cleared temporary story overlays.");
        break;
      case "clearHighlight":
        this.mapView.setHighlightedEntity(null);
        this.storyPanel.setCaption("Cleared entity highlight.");
        break;
      case "compareEntities": {
        const first = this.activePackEntities.find((item) => item.id === step.entityIds[0]);
        if (first) {
          this.mapView.setHighlightedEntity(first.id);
          this.mapView.focusEntity(first);
        }
        this.storyPanel.setCaption(`Compare: ${step.entityIds.join(", ")}`);
        break;
      }
      case "playAmbient":
        this.storyPanel.setCaption("Ambient audio cue.");
        break;
      case "pause":
        this.storyPanel.setCaption("Pause and observe.");
        break;
      case "narrate":
        this.storyPanel.setCaption(step.caption ?? step.text);
        {
          const activeToken = this.storySpeechToken + 1;
          const started = this.speakStoryText(
            step.text,
            step.tts?.rate ?? this.currentStory?.screenplay.defaultVoice?.rate,
            () => {
              if (!this.storyPlaying || this.mode !== "story") {
                return;
              }
              if (activeToken !== this.storySpeechToken) {
                return;
              }
              this.advanceStoryPointer(1, true);
            }
          );
          if (!started && this.storyPlaying) {
            this.clearStoryTimer();
            const waitMs = this.storyStepDuration(step);
            this.storyTimer = window.setTimeout(() => {
              this.storyTimer = null;
              if (!this.storyPlaying || this.mode !== "story") {
                return;
              }
              if (activeToken !== this.storySpeechToken) {
                return;
              }
              this.advanceStoryPointer(1, true);
            }, waitMs);
          }
        }
        break;
      case "checkpoint": {
        const checkpoint = this.currentStory?.quiz?.find((item) => item.id === step.quizId) ?? null;
        this.pendingStoryCheckpoint = checkpoint;
        this.storyPanel.setCheckpoint(checkpoint);
        this.storyPanel.setFeedback(checkpoint ? "Answer checkpoint to continue." : "Checkpoint missing data.");
        this.storyPlaying = false;
        this.storyPanel.setPlayState(false);
        this.clearStoryTimer();
        this.cancelStorySpeech();
        break;
      }
      default:
        this.storyPanel.setCaption("Story step.");
        break;
    }
  }

  private scheduleStoryAutoAdvance(): void {
    this.clearStoryTimer();
    if (!this.storyPlaying || !this.storyPanel || this.storyTimeline.length === 0) {
      return;
    }
    const step = this.storyTimeline[this.storyStepPointer]?.step;
    if (!step || step.type === "checkpoint" || step.type === "narrate") {
      return;
    }
    const waitMs = this.storyStepDuration(step);
    this.storyTimer = window.setTimeout(() => {
      this.storyTimer = null;
      this.advanceStoryPointer(1, true);
    }, waitMs);
  }

  private storyStepDuration(step: StoryStep): number {
    switch (step.type) {
      case "pause":
        return Math.max(350, step.durationMs);
      case "flyTo":
      case "highlightEntity":
      case "showEntityLabel":
      case "drawGeometry":
      case "showCallout":
      case "showFactCard":
      case "drawPath":
      case "drawArrowPath":
      case "drawArea":
      case "clearOverlays":
      case "clearHighlight":
        return Math.max(900, step.durationMs ?? 1300);
      case "narrate":
        return Math.max(1300, Math.min(6500, Math.round(step.text.length * 36)));
      case "compareEntities":
      case "playAmbient":
        return 1400;
      case "checkpoint":
        return 0;
      default:
        return 1200;
    }
  }

  private advanceStoryPointer(delta: number, fromAuto = false): void {
    if (!this.storyPanel || this.storyTimeline.length === 0) {
      return;
    }
    const next = this.storyStepPointer + delta;
    if (next < 0 || next >= this.storyTimeline.length) {
      this.clearStoryTimer();
      this.storyPlaying = false;
      this.storyPanel.setPlayState(false);
      this.storyPanel.setFeedback("Story complete.");
      return;
    }
    this.storyStepPointer = next;
    this.storyPanel.setCheckpoint(null);
    this.pendingStoryCheckpoint = null;
    this.renderCurrentStoryStep();
    if (this.storyPlaying || fromAuto) {
      this.scheduleStoryAutoAdvance();
    }
  }

  private handleStoryPlayPause(): void {
    if (!this.storyPanel || this.mode !== "story") {
      return;
    }
    this.storyPlaying = !this.storyPlaying;
    this.storyPanel.setPlayState(this.storyPlaying);
    if (this.storyPlaying) {
      this.storyPanel.setFeedback("Playing...");
      const step = this.storyTimeline[this.storyStepPointer]?.step;
      if (step?.type === "narrate") {
        this.applyStoryStep(step);
        return;
      }
      this.scheduleStoryAutoAdvance();
    } else {
      this.storyPanel.setFeedback("Paused.");
      this.clearStoryTimer();
      this.cancelStorySpeech();
    }
  }

  private handleStoryPrev(): void {
    if (this.mode !== "story") {
      return;
    }
    this.clearStoryTimer();
    this.cancelStorySpeech();
    this.advanceStoryPointer(-1);
  }

  private handleStoryNext(): void {
    if (this.mode !== "story") {
      return;
    }
    if (this.pendingStoryCheckpoint) {
      this.storyPanel?.setFeedback("Answer checkpoint first.");
      return;
    }
    this.clearStoryTimer();
    this.cancelStorySpeech();
    this.advanceStoryPointer(1);
  }

  private handleStoryRestart(): void {
    if (this.mode !== "story") {
      return;
    }
    this.clearStoryTimer();
    this.cancelStorySpeech();
    this.storyPlaying = false;
    this.storyPanel?.setPlayState(false);
    this.pendingStoryCheckpoint = null;
    this.storyPanel?.setCheckpoint(null);
    this.storyStepPointer = 0;
    this.lastStorySceneIndex = -1;
    this.renderCurrentStoryStep();
    this.storyPanel?.setFeedback("Restarted.");
  }

  private handleStoryCheckpointAnswer(answer: string): void {
    if (!this.pendingStoryCheckpoint || this.mode !== "story") {
      return;
    }
    const isCorrect = answer.trim() === this.pendingStoryCheckpoint.answer;
    if (!isCorrect) {
      this.storyPanel?.setFeedback(`Not quite. Try again.`);
      return;
    }
    this.storyPanel?.setFeedback("Correct. Continuing story.");
    this.storyPanel?.setCheckpoint(null);
    this.pendingStoryCheckpoint = null;
    this.advanceStoryPointer(1);
  }

  private speakStoryText(text: string, rate = 0.95, onDone?: () => void): boolean {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      return false;
    }
    const speech = window.speechSynthesis;
    const token = ++this.storySpeechToken;
    speech.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = Math.max(0.7, Math.min(1.1, rate));
    utterance.pitch = 1;
    utterance.onend = () => {
      if (token !== this.storySpeechToken) {
        return;
      }
      onDone?.();
    };
    utterance.onerror = () => {
      if (token !== this.storySpeechToken) {
        return;
      }
      onDone?.();
    };
    speech.speak(utterance);
    return true;
  }

  private clearStoryTimer(): void {
    if (this.storyTimer !== null) {
      window.clearTimeout(this.storyTimer);
      this.storyTimer = null;
    }
  }

  private cancelStorySpeech(): void {
    this.storySpeechToken += 1;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }

  private refreshStoryOverlays(): void {
    if (!this.mapView) {
      return;
    }
    this.mapView.setStoryOverlays([...this.storyOverlayById.values()].flat());
  }

  private curvePath(points: [number, number][], segments = 8): [number, number][] {
    if (points.length < 3) {
      return points;
    }
    const out: [number, number][] = [points[0]];
    for (let i = 0; i < points.length - 1; i += 1) {
      const p0 = points[Math.max(i - 1, 0)];
      const p1 = points[i];
      const p2 = points[i + 1];
      const p3 = points[Math.min(i + 2, points.length - 1)];
      for (let j = 1; j <= segments; j += 1) {
        const t = j / segments;
        const t2 = t * t;
        const t3 = t2 * t;
        const lon =
          0.5 *
          ((2 * p1[0]) +
            (-p0[0] + p2[0]) * t +
            (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
            (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
        const lat =
          0.5 *
          ((2 * p1[1]) +
            (-p0[1] + p2[1]) * t +
            (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
            (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
        out.push([lon, lat]);
      }
    }
    return out;
  }

  private buildArrowHeadFeatures(
    idPrefix: string,
    points: [number, number][],
    color: string,
    width: number,
    opacity: number,
    sizeDeg: number,
    spacingDeg: number
  ): Feature<Geometry>[] {
    if (points.length < 2) {
      return [];
    }
    const heads: Feature<Geometry>[] = [];
    let distanceAccumulator = 0;
    for (let i = 1; i < points.length; i += 1) {
      const a = points[i - 1];
      const b = points[i];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const segmentLen = Math.hypot(dx, dy);
      if (segmentLen <= 0.0001) {
        continue;
      }
      let cursor = spacingDeg - distanceAccumulator;
      while (cursor <= segmentLen) {
        const t = cursor / segmentLen;
        const tip: [number, number] = [a[0] + dx * t, a[1] + dy * t];
        const angle = Math.atan2(dy, dx);
        const branch = sizeDeg;
        const spread = Math.PI / 7;
        const left: [number, number] = [
          tip[0] - branch * Math.cos(angle - spread),
          tip[1] - branch * Math.sin(angle - spread)
        ];
        const right: [number, number] = [
          tip[0] - branch * Math.cos(angle + spread),
          tip[1] - branch * Math.sin(angle + spread)
        ];
        heads.push({
          type: "Feature",
          properties: {
            id: `${idPrefix}_${heads.length + 1}`,
            shapeType: "arrowhead",
            color,
            width,
            opacity
          },
          geometry: { type: "LineString", coordinates: [left, tip, right] }
        });
        cursor += spacingDeg;
      }
      distanceAccumulator = Math.max(0, distanceAccumulator + segmentLen - Math.floor((distanceAccumulator + segmentLen) / spacingDeg) * spacingDeg);
    }
    return heads;
  }

  private handleHint(): void {
    if (!this.panel || !this.currentEntity || this.mode !== "quiz") {
      return;
    }

    const hintTokens = this.currentEntity.hintTokens ?? [];
    if (this.hintTokenIndex < hintTokens.length) {
      this.panel.setFeedback(`Hint: ${hintTokens[this.hintTokenIndex]}`);
      this.hintTokenIndex += 1;
      return;
    }

    const hint = this.currentEntity.name.slice(0, this.hintLength);
    this.hintLength = Math.min(this.currentEntity.name.length, this.hintLength + 1);
    this.panel.setFeedback(`Hint: starts with "${hint}"`);
  }

  private handleReveal(): void {
    if (!this.panel || !this.currentEntity) {
      return;
    }

    this.streak = 0;
    this.panel.setFeedback(`Revealed: ${this.displayName(this.currentEntity)}`);
    this.hud?.setStats({
      score: this.score,
      streak: this.streak,
      progress: `${this.attempted} / ${this.activePackEntities.length}`
    });
    this.panel?.setQuizStats(this.quizStatsText());
  }

  private quizStatsText(): string {
    return `Score: ${this.score} | Streak: ${this.streak} | Attempted: ${this.attempted}/${this.activePackEntities.length}`;
  }

  private pickRandom(items: Entity[], excludeEntityId?: string): Entity {
    const eligible = excludeEntityId ? items.filter((item) => item.id !== excludeEntityId) : items;
    const basePool = eligible.length > 0 ? eligible : items;
    const weighted: Entity[] = [];
    for (const item of basePool) {
      const mastery = this.getMastery(item.id);
      const repeats = mastery === "not_learned" ? 4 : mastery === "learning" ? 2 : 1;
      for (let i = 0; i < repeats; i += 1) {
        weighted.push(item);
      }
    }
    const pool = weighted.length > 0 ? weighted : basePool;
    const index = Math.floor(Math.random() * pool.length);
    return pool[index];
  }

  private pickNextGeographicEntity(items: Entity[], excludeEntityId?: string): Entity {
    const remaining = items.filter((item) => this.getMastery(item.id) !== "mastered");
    const pool = remaining.length > 0 ? remaining : items;
    const ordered = pool
      .slice()
      .sort((a, b) => (b.labelPoint[1] - a.labelPoint[1]) || (a.labelPoint[0] - b.labelPoint[0]));

    if (ordered.length === 0) {
      return items[0];
    }
    if (ordered.length === 1) {
      return ordered[0];
    }

    const anchorId = excludeEntityId ?? this.currentEntity?.id;
    if (!anchorId) {
      return ordered[0];
    }

    const anchorIndex = ordered.findIndex((item) => item.id === anchorId);
    if (anchorIndex < 0) {
      return ordered[0];
    }

    const nextIndex = (anchorIndex + 1) % ordered.length;
    return ordered[nextIndex];
  }

  private pickNextLearnEntity(items: Entity[], excludeEntityId?: string): Entity {
    const ranked = items
      .filter((item) => typeof item.packMeta?.rank === "number")
      .slice()
      .sort((a, b) => (a.packMeta?.rank ?? Number.MAX_SAFE_INTEGER) - (b.packMeta?.rank ?? Number.MAX_SAFE_INTEGER));

    if (ranked.length > 0) {
      const anchorId = excludeEntityId ?? this.currentEntity?.id;
      if (!anchorId) {
        return ranked[0];
      }
      const anchorIndex = ranked.findIndex((item) => item.id === anchorId);
      if (anchorIndex < 0) {
        return ranked[0];
      }
      return ranked[(anchorIndex + 1) % ranked.length];
    }

    return this.pickNextGeographicEntity(items, excludeEntityId);
  }

  private pickPreviousLearnEntity(items: Entity[], anchorEntityId?: string): Entity {
    const ranked = items
      .filter((item) => typeof item.packMeta?.rank === "number")
      .slice()
      .sort((a, b) => (a.packMeta?.rank ?? Number.MAX_SAFE_INTEGER) - (b.packMeta?.rank ?? Number.MAX_SAFE_INTEGER));

    if (ranked.length > 0) {
      if (!anchorEntityId) {
        return ranked[0];
      }
      const anchorIndex = ranked.findIndex((item) => item.id === anchorEntityId);
      if (anchorIndex < 0) {
        return ranked[0];
      }
      return ranked[(anchorIndex - 1 + ranked.length) % ranked.length];
    }

    const ordered = items
      .slice()
      .sort((a, b) => (b.labelPoint[1] - a.labelPoint[1]) || (a.labelPoint[0] - b.labelPoint[0]));
    if (ordered.length === 0) {
      return items[0];
    }
    if (!anchorEntityId) {
      return ordered[0];
    }
    const anchorIndex = ordered.findIndex((item) => item.id === anchorEntityId);
    if (anchorIndex < 0) {
      return ordered[0];
    }
    return ordered[(anchorIndex - 1 + ordered.length) % ordered.length];
  }

  private setupMatchRound(items: Entity[]): void {
    const nonMastered = items.filter((item) => this.getMastery(item.id) !== "mastered");
    const sourcePool = nonMastered.length > 0 ? nonMastered : items;
    const roundSize = Math.min(5, sourcePool.length);
    const shuffled = sourcePool.slice().sort(() => Math.random() - 0.5);
    const selected = shuffled.slice(0, roundSize);
    const choiceIds = selected.map((item) => item.id);
    this.matchRound = {
      choiceIds,
      remainingIds: choiceIds.slice(),
      choiceStatus: Object.fromEntries(choiceIds.map((id) => [id, "default"])) as Record<string, ChoiceStatus>
    };

    this.currentEntity = this.pickRandom(selected);
    this.mapView?.setHighlightedEntity(this.currentEntity.id);
    this.mapView?.focusEntity(this.currentEntity);
    this.panel?.setAnswerVisible(false);
    this.panel?.setAnswerEnabled(false);
    this.panel?.setChoicesVisible(true);
    this.panel?.setChoices(this.buildChoicesFromRound());
    this.panel?.setPrompt(`Match the highlighted ${this.currentEntity.type}. Remaining: ${roundSize}`);
    this.panel?.setFeedback(
      nonMastered.length > 0
        ? "Select the correct name card."
        : "All items are mastered. Great job. You can still play review rounds."
    );
  }

  private learnTargetTitle(entity: Entity): string {
    const rankPrefix = entity.packMeta?.rank ? `#${entity.packMeta.rank} ` : "";
    if (entity.type === "capital" && entity.adminOf) {
      return `${rankPrefix}${entity.name} (Capital of ${entity.adminOf.name})`;
    }
    return `${rankPrefix}${entity.name} (${entity.type})`;
  }

  private quizPromptFor(entity: Entity): string {
    const rankContext = entity.packMeta?.rank ? ` (Rank #${entity.packMeta.rank})` : "";
    if (entity.type === "capital" && entity.adminOf) {
      return `Identify the highlighted capital of ${entity.adminOf.name}${rankContext}.`;
    }
    return `Identify the highlighted location${rankContext}.`;
  }

  private buildChoicesFromRound(): Array<{ id: string; label: string; status: ChoiceStatus }> {
    if (!this.matchRound) {
      return [];
    }

    return this.matchRound.choiceIds.map((id) => {
      const entity = this.activePackEntities.find((item) => item.id === id);
      return {
        id,
        label: entity ? this.displayName(entity) : id,
        status: this.matchRound?.choiceStatus[id] ?? "default"
      };
    });
  }

  private displayName(entity: Entity): string {
    const rankPrefix = entity.packMeta?.rank ? `#${entity.packMeta.rank} ` : "";
    if (entity.type === "capital" && entity.adminOf) {
      return `${rankPrefix}${entity.name} (Capital of ${entity.adminOf.name})`;
    }
    return `${rankPrefix}${entity.name}`;
  }

  private getRemainingRoundEntities(): Entity[] {
    if (!this.matchRound) {
      return [];
    }
    return this.activePackEntities.filter((entity) => this.matchRound?.remainingIds.includes(entity.id));
  }

  private loadMapDetail(): MapDetail {
    const raw = localStorage.getItem(MAP_DETAIL_KEY);
    if (
      raw === "quiz_clean" ||
      raw === "reference_full" ||
      raw === "physical_basic" ||
      raw === "physical_relief" ||
      raw === "dark_quiz" ||
      raw === "monochrome" ||
      raw === "satellite" ||
      raw === "night_lights"
    ) {
      return raw;
    }
    return "quiz_clean";
  }

  private loadLowDataMode(): boolean {
    const raw = localStorage.getItem(LOW_DATA_MODE_KEY);
    if (raw === "0") {
      return false;
    }
    return true;
  }

  private loadDifficultyFilter(): Difficulty[] {
    const raw = localStorage.getItem(DIFFICULTY_FILTER_KEY);
    if (!raw) {
      return ["easy", "medium", "hard"];
    }
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        return ["easy", "medium", "hard"];
      }
      const valid = parsed.filter((item): item is Difficulty =>
        item === "easy" || item === "medium" || item === "hard"
      );
      return valid.length > 0 ? valid : ["easy", "medium", "hard"];
    } catch {
      return ["easy", "medium", "hard"];
    }
  }

  private loadTargetMarkerShape(): TargetMarkerShape {
    const raw = localStorage.getItem(TARGET_MARKER_SHAPE_KEY);
    if (
      raw === "star" ||
      raw === "circle" ||
      raw === "diamond" ||
      raw === "pin" ||
      raw === "triangle" ||
      raw === "square"
    ) {
      return raw;
    }
    return "star";
  }

  private loadTargetMarkerColor(): TargetMarkerColor {
    const raw = localStorage.getItem(TARGET_MARKER_COLOR_KEY);
    if (
      raw === "cyan" ||
      raw === "gold" ||
      raw === "pink" ||
      raw === "lime" ||
      raw === "violet" ||
      raw === "orange" ||
      raw === "teal"
    ) {
      return raw;
    }
    return "cyan";
  }

  private loadPolygonVisibility(): boolean {
    const raw = localStorage.getItem(SHOW_POLYGONS_KEY);
    if (raw === "0") {
      return false;
    }
    return true;
  }

  private handleResetProgress(): void {
    this.progress = {};
    clearProgress();
    this.score = 0;
    this.streak = 0;
    this.attempted = 0;
    this.matchRound = null;
    this.mapView?.setMasteryById(this.buildMasteryMap(this.activePackEntities));
    this.panel?.setFeedback("Progress reset. Everything is back to not learned.");
    void this.startRound();
  }

  private handleEntitySearch(query: string): void {
    if (!query || !this.mapView || !this.panel || !this.hud) {
      return;
    }
    const needle = normalizeText(query);
    const match = this.activePackEntities.find((entity) => {
      if (normalizeText(entity.name).includes(needle)) {
        return true;
      }
      return (entity.aliases ?? []).some((alias) => normalizeText(alias).includes(needle));
    });

    if (!match) {
      this.panel.setFeedback(`No match found for "${query}" in this pack.`);
      return;
    }

    this.hud.clearEntitySearch();

    if (this.mode !== "learn") {
      this.panel.setFeedback(`Found ${match.name}. Switch to Learn mode to jump directly.`);
      return;
    }

    this.currentEntity = match;
    this.hintLength = 2;
    this.hintTokenIndex = 0;
    this.mapView.setHighlightedEntity(match.id);
    this.mapView.focusEntity(match);
    this.panel.setHeading("Learn Mode");
    this.panel.setHeadingVisible(false);
    this.panel.setLearnTargetTitle(this.learnTargetTitle(match));
    this.panel.setPromptVisible(false);
    this.panel.setFeedbackVisible(false);
    this.showLearnEntityInfo(match);
  }

  private setLearnDetailsHidden(hidden: boolean): void {
    if (!this.panel || !this.hud) {
      return;
    }
    this.learnDetailsHidden = hidden;
    this.panel.setLearnDetailsHidden(hidden);
    this.hud.setLearnDetailsHidden(hidden);
  }

  private handleLearnRepeat(): void {
    if (this.mode !== "learn" || !this.currentEntity || !this.mapView || !this.panel) {
      return;
    }
    this.learnDetailsHidden = false;
    this.setLearnDetailsHidden(false);
    this.mapView.setHighlightedEntity(this.currentEntity.id);
    this.mapView.focusEntity(this.currentEntity);
    this.showLearnEntityInfo(this.currentEntity, { autoSpeak: false });
    this.panel.autoPronounceEntity(this.currentEntity);
    this.panel.setFeedback("Repeating this location.");
  }

  private showLearnEntityInfo(entity: Entity, options?: { autoSpeak?: boolean }): void {
    if (!this.panel) {
      return;
    }
    const token = ++this.learnEnrichmentToken;
    this.panel.setLearnEntityInfo(entity);
    const shouldAutoSpeak = options?.autoSpeak ?? true;
    if (shouldAutoSpeak && this.lastAutoPronouncedEntityId !== entity.id) {
      this.lastAutoPronouncedEntityId = entity.id;
      setTimeout(() => {
        if (!this.panel || this.mode !== "learn" || this.currentEntity?.id !== entity.id) {
          return;
        }
        this.panel.autoPronounceEntity(entity);
      }, 120);
    }
    void enrichEntity(entity).then((extra) => {
      if (!this.panel || token !== this.learnEnrichmentToken) {
        return;
      }
      if (this.mode !== "learn" || this.currentEntity?.id !== entity.id) {
        return;
      }
      this.panel.setLearnEntityInfo(this.mergeEntityWithEnrichment(entity, extra));
    });
  }

  private mergeEntityWithEnrichment(
    entity: Entity,
    extra: Partial<Pick<Entity, "facts" | "didYouKnow" | "learningObjective" | "factCards" | "media">>
  ): Entity {
    const dedupe = (values: string[]): string[] => {
      const seen = new Set<string>();
      const out: string[] = [];
      for (const value of values) {
        const key = normalizeText(value);
        if (!key || seen.has(key)) {
          continue;
        }
        seen.add(key);
        out.push(value);
      }
      return out;
    };

    return {
      ...entity,
      facts: dedupe([...(entity.facts ?? []), ...(extra.facts ?? [])]).slice(0, 4),
      didYouKnow: entity.didYouKnow ?? extra.didYouKnow,
      learningObjective: entity.learningObjective ?? extra.learningObjective,
      factCards: [...(entity.factCards ?? []), ...(extra.factCards ?? [])].slice(0, 6),
      media: entity.media ?? extra.media
    };
  }

  private async ensurePackEntitiesLoaded(packId: string): Promise<void> {
    if (!this.entitiesByPack[packId]) {
      this.entitiesByPack[packId] = await loadPackEntities(packId);
    }
    const filtered = packId.startsWith("top10_")
      ? this.entitiesByPack[packId]
      : this.entitiesByPack[packId].filter((entity) =>
          this.selectedDifficulties.includes(this.effectiveDifficulty(entity))
        );
    const hasRankedItems = filtered.some((entity) => entity.packMeta?.rank !== undefined);
    this.activePackEntities = hasRankedItems
      ? filtered
          .slice()
          .sort((a, b) => (a.packMeta?.rank ?? Number.MAX_SAFE_INTEGER) - (b.packMeta?.rank ?? Number.MAX_SAFE_INTEGER))
      : filtered;
  }

  private async ensureStoryEntitiesLoaded(packIds: string[]): Promise<void> {
    const validPackIds = packIds.filter(Boolean);
    for (const packId of validPackIds) {
      if (!this.entitiesByPack[packId]) {
        this.entitiesByPack[packId] = await loadPackEntities(packId);
      }
    }
    const byId = new Map<string, Entity>();
    for (const packId of validPackIds) {
      const entities = this.entitiesByPack[packId] ?? [];
      for (const entity of entities) {
        if (!byId.has(entity.id)) {
          byId.set(entity.id, entity);
        }
      }
    }
    this.activePackEntities = [...byId.values()];
  }

  private effectiveDifficulty(entity: Entity): Difficulty {
    return entity.difficulty ?? "medium";
  }

  private recordProgress(entityId: string, wasCorrect: boolean): void {
    const prev = this.progress[entityId] ?? {
      seenCount: 0,
      correctCount: 0,
      streak: 0,
      lastSeen: null,
      lastResult: null
    };

    const next: ProgressItem = {
      seenCount: prev.seenCount + 1,
      correctCount: prev.correctCount + (wasCorrect ? 1 : 0),
      streak: wasCorrect ? prev.streak + 1 : 0,
      lastSeen: Date.now(),
      lastResult: wasCorrect
    };
    this.progress[entityId] = next;
    saveProgress(this.progress);
  }

  private markMasteredFromLearn(entityId: string): void {
    const prev = this.progress[entityId] ?? {
      seenCount: 0,
      correctCount: 0,
      streak: 0,
      lastSeen: null,
      lastResult: null
    };

    const seenCount = Math.max(prev.seenCount + 1, 5);
    const correctCount = Math.max(prev.correctCount + 1, Math.ceil(seenCount * 0.8));
    const streak = Math.max(prev.streak + 1, 2);

    this.progress[entityId] = {
      seenCount,
      correctCount,
      streak,
      lastSeen: Date.now(),
      lastResult: true
    };
    saveProgress(this.progress);
  }

  private markLearningFromLearn(entityId: string): void {
    const prev = this.progress[entityId] ?? {
      seenCount: 0,
      correctCount: 0,
      streak: 0,
      lastSeen: null,
      lastResult: null
    };

    this.progress[entityId] = {
      seenCount: Math.max(prev.seenCount + 1, 2),
      correctCount: Math.min(prev.correctCount, 1),
      streak: 0,
      lastSeen: Date.now(),
      lastResult: false
    };
    saveProgress(this.progress);
  }

  private getMastery(entityId: string): MasteryState {
    const item = this.progress[entityId];
    if (!item || item.seenCount < 2) {
      return "not_learned";
    }

    const accuracy = item.correctCount / Math.max(item.seenCount, 1);
    if (item.seenCount >= 5 && accuracy >= 0.8 && item.streak >= 2) {
      return "mastered";
    }
    return "learning";
  }

  private buildMasteryMap(items: Entity[]): Record<string, MasteryState> {
    const out: Record<string, MasteryState> = {};
    for (const item of items) {
      out[item.id] = this.getMastery(item.id);
    }
    return out;
  }
}
