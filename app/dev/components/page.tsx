"use client";

import { DevGallery } from "@/components/DevGallery";

export default function DevComponentsPage() {
  const isDevEnabled = process.env.NEXT_PUBLIC_DEV_TOOLS === "1";

  if (!isDevEnabled) {
    return (
      <main style={{ padding: 32, textAlign: "center" }}>
        <h1>Not available</h1>
        <p className="muted">Developer component gallery is disabled in this environment.</p>
      </main>
    );
  }

  return <DevGallery />;
}
