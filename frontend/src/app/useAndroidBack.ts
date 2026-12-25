import { useEffect, useLayoutEffect, useRef } from "react";
import { onBackButtonPress } from "@tauri-apps/api/app";
import { isTauri } from "../api/client";

// Only intercept Android Back while an in-page surface is open. With no
// handlers Tauri keeps its normal history and system back behaviour.
const layers = ["reader", "compose", "drawer", "dialog", "menu"] as const;
type Layer = typeof layers[number];
const handlers = new Map<() => void, Layer>();
let listener: ReturnType<typeof onBackButtonPress> | undefined;

function goBack() {
  let top: (() => void) | undefined;
  let priority = -1;
  for (const [close, layer] of handlers) {
    const index = layers.indexOf(layer);
    if (index >= priority) {
      top = close;
      priority = index;
    }
  }
  top?.();
}

export function useAndroidBack(layer: Layer, active: boolean, close: () => void) {
  const current = useRef(close);
  useLayoutEffect(() => { current.current = close; });
  useEffect(() => {
    if (!active || !isTauri() || !/Android/i.test(navigator.userAgent)) return;
    const handle = () => current.current();
    handlers.set(handle, layer);
    if (!listener) {
      const registration = onBackButtonPress(() => {
        if (listener === registration) goBack();
      });
      listener = registration;
      void registration.catch(() => {
        if (listener === registration) listener = undefined;
      });
    }
    return () => {
      handlers.delete(handle);
      if (!handlers.size && listener) {
        void listener.then(subscription => subscription.unregister()).catch(() => undefined);
        listener = undefined;
      }
    };
  }, [active, layer]);
}
