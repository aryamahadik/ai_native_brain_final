"use client";

// Tiny shared store for the picker's CURRENT model id — the ModelSelector is
// uncontrolled (assistant-ui ModelContext), but the context meter needs the
// selection too (the token denominator is per-model).
import { create } from "zustand";
import { DEFAULT_MODEL_ID } from "@/constants/model";

export const useModelStore = create<{
  modelId: string;
  setModelId: (id: string) => void;
}>((set) => ({
  modelId: DEFAULT_MODEL_ID,
  setModelId: (id) => set({ modelId: id }),
}));
