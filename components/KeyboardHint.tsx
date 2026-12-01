"use client";

import { useSyncExternalStore } from "react";

function subscribeFinePointer(onStoreChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  const media = window.matchMedia("(pointer: fine)");
  media.addEventListener("change", onStoreChange);
  return () => media.removeEventListener("change", onStoreChange);
}

function getFinePointerSnapshot(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(pointer: fine)").matches;
}

/**
 * Renders keyboard shortcut hints only on devices with a fine pointer (mouse/keyboard),
 * hiding them automatically on touch-only / coarse-pointer mobile viewports (DS-09).
 */
export function KeyboardHint({ children, className = "keyboard-hint" }: { children: React.ReactNode; className?: string }) {
  const hasFinePointer = useSyncExternalStore(subscribeFinePointer, getFinePointerSnapshot, () => false);
  if (!hasFinePointer) return null;
  return <span className={className} aria-hidden="true">{children}</span>;
}
