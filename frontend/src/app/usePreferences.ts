import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api/endpoints";
import { keys, useSettingsQuery } from "../api/queries";
import type { Preferences, Settings } from "../api/types";
import { useToast } from "../components/ui";
import { readPreferences } from "../lib/preferences";

export type SaveStatus = "idle" | "saving" | "saved";

// A change: the values to set, or a function of the current values that returns them. The function form suits a change
// that builds on another, such as one signature among several.
export type PreferencesPatch = Partial<Preferences> | ((current: Preferences) => Partial<Preferences>);

// Saves a change. It resolves to true when the change was saved.
export type ChangePreferences = (patch: PreferencesPatch) => Promise<boolean>;

// The saved preferences and a way to change them. A change shows at once and is saved straight away. If the save fails,
// the old value comes back.
export function usePreferences() {
  const settings = useSettingsQuery();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [status, setStatus] = useState<SaveStatus>("idle");
  const preferences = readPreferences(settings.data?.preferences);

  const change: ChangePreferences = async (patch) => {
    const previous = queryClient.getQueryData<Settings>(keys.settings);
    // The newest copy in the cache, so two changes made before a redraw do not overwrite each other.
    const current = readPreferences(previous?.preferences);
    const next = { ...current, ...(typeof patch === "function" ? patch(current) : patch) };
    queryClient.setQueryData<Settings>(keys.settings, (existing) => (existing ? { ...existing, preferences: next } : existing));
    setStatus("saving");
    try {
      await api.saveSettings({ preferences: next });
      setStatus("saved");
      void queryClient.invalidateQueries({ queryKey: keys.settings });
      return true;
    } catch (caught) {
      queryClient.setQueryData(keys.settings, previous);
      setStatus("idle");
      toast(caught instanceof Error ? caught.message : "The change was not saved.", "error");
      return false;
    }
  };

  return { settings, preferences, change, status };
}
