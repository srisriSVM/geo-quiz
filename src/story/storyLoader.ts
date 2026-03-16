import type { StoryPack, StoryPackRef } from "./types";

let storyIndexPromise: Promise<StoryPackRef[]> | null = null;
const storyPackPromises = new Map<string, Promise<StoryPack>>();

export const loadStoryIndex = async (): Promise<StoryPackRef[]> => {
  if (storyIndexPromise) {
    return storyIndexPromise;
  }

  storyIndexPromise = fetch("./data/stories/index.json", { cache: "no-store" })
    .then(async (response) => {
      if (!response.ok) {
        throw new Error("Failed to load stories index");
      }
      return (await response.json()) as StoryPackRef[];
    })
    .catch((error) => {
      storyIndexPromise = null;
      throw error;
    });

  return storyIndexPromise;
};

export const loadStoryPack = async (storyId: string): Promise<StoryPack> => {
  const existing = storyPackPromises.get(storyId);
  if (existing) {
    return existing;
  }

  const promise = fetch(`./data/stories/${storyId}.json`, { cache: "no-store" })
    .then(async (response) => {
      if (!response.ok) {
        throw new Error(`Failed to load story pack: ${storyId}`);
      }
      return (await response.json()) as StoryPack;
    })
    .catch((error) => {
      storyPackPromises.delete(storyId);
      throw error;
    });

  storyPackPromises.set(storyId, promise);
  return promise;
};
