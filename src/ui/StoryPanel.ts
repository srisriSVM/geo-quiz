import type { StoryPackRef, StoryQuizCheckpoint } from "../story/types";

type StoryPanelActions = {
  onPlayPause: () => void;
  onPrev: () => void;
  onNext: () => void;
  onRestart: () => void;
  onStoryChange: (storyId: string) => void;
  onCheckpointAnswer: (answer: string) => void;
};

export class StoryPanel {
  readonly root: HTMLElement;

  private readonly dragStripEl: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly subtitleEl: HTMLElement;
  private readonly sceneEl: HTMLElement;
  private readonly captionEl: HTMLElement;
  private readonly progressEl: HTMLElement;
  private readonly feedbackEl: HTMLElement;
  private readonly storySelectEl: HTMLSelectElement;
  private readonly playPauseButton: HTMLButtonElement;
  private readonly prevButton: HTMLButtonElement;
  private readonly nextButton: HTMLButtonElement;
  private readonly restartButton: HTMLButtonElement;
  private readonly checkpointWrapEl: HTMLElement;
  private readonly checkpointQuestionEl: HTMLElement;
  private readonly checkpointChoicesEl: HTMLElement;
  private dragging = false;
  private dragOffsetX = 0;
  private dragOffsetY = 0;

  constructor(actions: StoryPanelActions) {
    this.root = document.createElement("section");
    this.root.className = "quiz-panel story-panel";

    this.root.innerHTML = `
      <div data-role="story-drag-strip" class="quiz-panel-drag-strip" aria-hidden="true"></div>
      <h2 data-role="story-title">Story Mode</h2>
      <label class="story-select-wrap">
        Story
        <select data-role="story-select" aria-label="Story"></select>
      </label>
      <p data-role="story-subtitle" class="story-subtitle"></p>
      <p data-role="story-progress" class="quiz-stats"></p>
      <p data-role="story-scene" class="story-scene"></p>
      <p data-role="story-caption" class="story-caption">Select story mode to start.</p>
      <div class="story-controls">
        <button type="button" data-role="story-prev">⬅️ Prev</button>
        <button type="button" data-role="story-play">▶️ Play</button>
        <button type="button" data-role="story-next">Next ➡️</button>
        <button type="button" data-role="story-restart">↺ Restart</button>
      </div>
      <section data-role="story-checkpoint" class="story-checkpoint" style="display:none;">
        <h3>Checkpoint Quiz</h3>
        <p data-role="story-checkpoint-question"></p>
        <div data-role="story-checkpoint-choices" class="story-checkpoint-choices"></div>
      </section>
      <p data-role="story-feedback" style="margin-bottom:0;"></p>
    `;

    this.dragStripEl = this.query<HTMLElement>("[data-role='story-drag-strip']");
    this.titleEl = this.query<HTMLElement>("[data-role='story-title']");
    this.subtitleEl = this.query<HTMLElement>("[data-role='story-subtitle']");
    this.sceneEl = this.query<HTMLElement>("[data-role='story-scene']");
    this.captionEl = this.query<HTMLElement>("[data-role='story-caption']");
    this.progressEl = this.query<HTMLElement>("[data-role='story-progress']");
    this.feedbackEl = this.query<HTMLElement>("[data-role='story-feedback']");
    this.storySelectEl = this.query<HTMLSelectElement>("[data-role='story-select']");
    this.playPauseButton = this.query<HTMLButtonElement>("[data-role='story-play']");
    this.prevButton = this.query<HTMLButtonElement>("[data-role='story-prev']");
    this.nextButton = this.query<HTMLButtonElement>("[data-role='story-next']");
    this.restartButton = this.query<HTMLButtonElement>("[data-role='story-restart']");
    this.checkpointWrapEl = this.query<HTMLElement>("[data-role='story-checkpoint']");
    this.checkpointQuestionEl = this.query<HTMLElement>("[data-role='story-checkpoint-question']");
    this.checkpointChoicesEl = this.query<HTMLElement>("[data-role='story-checkpoint-choices']");

    this.playPauseButton.addEventListener("click", actions.onPlayPause);
    this.prevButton.addEventListener("click", actions.onPrev);
    this.nextButton.addEventListener("click", actions.onNext);
    this.restartButton.addEventListener("click", actions.onRestart);
    this.storySelectEl.addEventListener("change", () => {
      actions.onStoryChange(this.storySelectEl.value);
    });
    this.checkpointChoicesEl.addEventListener("click", (event) => {
      const target = event.target as HTMLElement | null;
      const button = target?.closest<HTMLButtonElement>("[data-answer]");
      if (!button) {
        return;
      }
      actions.onCheckpointAnswer(button.dataset.answer ?? "");
    });

    this.dragStripEl.addEventListener("pointerdown", (event) => {
      const panelRect = this.root.getBoundingClientRect();
      const parentRect = this.root.parentElement?.getBoundingClientRect();
      if (!parentRect) {
        return;
      }
      this.root.style.left = `${panelRect.left - parentRect.left}px`;
      this.root.style.top = `${panelRect.top - parentRect.top}px`;
      this.root.style.right = "auto";
      this.root.style.bottom = "auto";
      this.dragging = true;
      this.dragOffsetX = event.clientX - panelRect.left;
      this.dragOffsetY = event.clientY - panelRect.top;
      this.root.classList.add("quiz-panel-dragging");
      this.dragStripEl.setPointerCapture(event.pointerId);
    });

    this.dragStripEl.addEventListener("pointermove", (event) => {
      if (!this.dragging) {
        return;
      }
      const parentRect = this.root.parentElement?.getBoundingClientRect();
      const panelRect = this.root.getBoundingClientRect();
      if (!parentRect) {
        return;
      }
      const maxLeft = Math.max(8, parentRect.width - panelRect.width - 8);
      const maxTop = Math.max(8, parentRect.height - panelRect.height - 8);
      const nextLeft = Math.min(Math.max(8, event.clientX - parentRect.left - this.dragOffsetX), maxLeft);
      const nextTop = Math.min(Math.max(8, event.clientY - parentRect.top - this.dragOffsetY), maxTop);
      this.root.style.left = `${nextLeft}px`;
      this.root.style.top = `${nextTop}px`;
    });

    const stopDrag = (pointerId?: number): void => {
      if (!this.dragging) {
        return;
      }
      this.dragging = false;
      this.root.classList.remove("quiz-panel-dragging");
      if (typeof pointerId === "number" && this.dragStripEl.hasPointerCapture(pointerId)) {
        this.dragStripEl.releasePointerCapture(pointerId);
      }
    };
    this.dragStripEl.addEventListener("pointerup", (event) => stopDrag(event.pointerId));
    this.dragStripEl.addEventListener("pointercancel", (event) => stopDrag(event.pointerId));
  }

  setVisible(visible: boolean): void {
    this.root.style.display = visible ? "block" : "none";
  }

  setStoryTitle(title: string, subtitle?: string): void {
    this.titleEl.textContent = title;
    this.subtitleEl.textContent = subtitle ?? "";
    this.subtitleEl.style.display = subtitle ? "block" : "none";
  }

  setStories(stories: StoryPackRef[], selectedStoryId: string): void {
    this.storySelectEl.innerHTML = "";
    for (const story of stories) {
      const option = document.createElement("option");
      option.value = story.id;
      option.textContent = story.title;
      this.storySelectEl.append(option);
    }
    this.storySelectEl.value = selectedStoryId;
  }

  setSelectedStory(storyId: string): void {
    this.storySelectEl.value = storyId;
  }

  setSceneTitle(value: string): void {
    this.sceneEl.textContent = value ? `Scene: ${value}` : "";
  }

  setCaption(value: string): void {
    this.captionEl.textContent = value;
  }

  setProgress(current: number, total: number): void {
    this.progressEl.textContent = `Step ${Math.min(current + 1, total)} / ${total}`;
  }

  setPlayState(playing: boolean): void {
    this.playPauseButton.textContent = playing ? "⏸ Pause" : "▶️ Play";
  }

  setFeedback(value: string): void {
    this.feedbackEl.textContent = value;
  }

  setCheckpoint(checkpoint: StoryQuizCheckpoint | null): void {
    if (!checkpoint) {
      this.checkpointWrapEl.style.display = "none";
      this.checkpointQuestionEl.textContent = "";
      this.checkpointChoicesEl.innerHTML = "";
      return;
    }

    this.checkpointWrapEl.style.display = "block";
    this.checkpointQuestionEl.textContent = checkpoint.question;
    this.checkpointChoicesEl.innerHTML = "";
    for (const option of checkpoint.options) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "choice-chip";
      button.dataset.answer = option;
      button.textContent = option;
      this.checkpointChoicesEl.append(button);
    }
  }

  private query<T extends HTMLElement>(selector: string): T {
    const el = this.root.querySelector<T>(selector);
    if (!el) {
      throw new Error(`Missing story panel element ${selector}`);
    }
    return el;
  }
}
