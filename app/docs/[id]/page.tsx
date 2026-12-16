"use client";

import { use, useMemo } from "react";
import { DocPage, type DocSource } from "@/components/docs/DocPage";

export default function DocRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const source = useMemo<DocSource>(() => ({ kind: "owner", id }), [id]);
  return <DocPage key={id} source={source} />;
}
