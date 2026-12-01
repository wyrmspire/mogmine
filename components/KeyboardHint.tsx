"use client";

import { useEffect, useState } from "react";

/**
 * Renders keyboard shortcut hints only on devices with a fine pointer (mouse/keyboard),
 * hiding them automatically on touch-only / coarse-pointer mobile viewports (DS-09).
 */
export function KeyboardHint({ children, className = "keyboard-hint" }: { children: React.ReactNode; className?: string }) {
  const [hasFinePointer, setHasFinePointer] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const media = window.matchMedia("(pointer: fine)");
    setHasFinePointer(media.matches);
    const listener = (e: MediaQueryListEvent) => setHasFinePointer(e.matches);
    media.addEventListener("change", listener);
    return () => media.removeEventListener("change", listener);
  }, []);

  if (!hasFinePointer) return null;
  return <span className={className} aria-hidden="true">{children}</span>;
}
