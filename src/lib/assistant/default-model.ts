import type { AvailableModelOption } from "./types";

/** Default picker choice: the first model served by a free-tier key, if one is connected. Client-safe. */
export function pickDefaultFreeModel(models: AvailableModelOption[]): AvailableModelOption | null {
  return models.find((m) => m.keyTier === "free") ?? null;
}
