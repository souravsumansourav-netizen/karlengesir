"use client";

import { use, useMemo } from "react";
import { DocPage, type DocSource } from "@/components/docs/DocPage";

/** A doc opened from its share link — no sign-in needed. */
export default function SharedDocRoute({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const source = useMemo<DocSource>(() => ({ kind: "link", token }), [token]);
  return <DocPage key={token} source={source} />;
}
