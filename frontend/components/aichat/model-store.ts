"use client";

// Shared store for the picker's CURRENT model id + reasoning effort.
// PERSISTED to localStorage so the selection survives a reload / navigation — it used to
// be a plain in-memory store, so every refresh snapped back to the default model and the
// user had to re-pick it every time.
//
// `skipHydration` + an explicit rehydrate on mount (useHydrateModelStore) keeps the FIRST
// client render identical to the server HTML (the default), then applies the saved value —
// without it zustand reads localStorage at module-init and React reports a hydration
// mismatch on the picker label.
import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { useEffect } from "react";
import { DEFAULT_MODEL_ID } from "@/constants/model";

type ModelStore = {
  modelId: string;
  effort: string | undefined;
  setModelId: (id: string) => void;
  setEffort: (effort: string | undefined) => void;
};

export const useModelStore = create<ModelStore>()(
  persist(
    (set) => ({
      modelId: DEFAULT_MODEL_ID,
      effort: undefined,
      setModelId: (modelId) => set({ modelId }),
      setEffort: (effort) => set({ effort }),
    }),
    {
      name: "atmos-aichat-model",
      storage: createJSONStorage(() => localStorage),
      version: 1,
      skipHydration: true,
      partialize: (s) =>
        ({ modelId: s.modelId, effort: s.effort }) as unknown as ModelStore,
    },
  ),
);

/** Applies the persisted selection once, after mount (SSR-safe). */
export function useHydrateModelStore() {
  useEffect(() => {
    void useModelStore.persist.rehydrate();
  }, []);
}
