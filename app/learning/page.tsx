import { Suspense } from "react";
import { LearningApp } from "@/components/learning/LearningApp";

// Static shell — saved links load from /api/learning (full-access accounts only).
export default function LearningPage() {
  return (
    <Suspense fallback={null}>
      <LearningApp />
    </Suspense>
  );
}
