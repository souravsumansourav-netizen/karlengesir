import { Suspense } from "react";
import { DriveApp } from "@/components/drive/DriveApp";
import { DriveSearch } from "@/components/drive/DriveSearch";
import type { DriveView } from "@/lib/drive/types";

const VIEWS: DriveView[] = ["shared", "recent", "starred", "trash", "search"];

// Prerendered at build time: the page is only a shell (data loads from /api/drive/*),
// so the Worker serves cached HTML instead of rendering React on every visit.
export const dynamicParams = false;
export function generateStaticParams() {
  return VIEWS.map((view) => ({ view }));
}

export default async function DriveViewPage({ params }: { params: Promise<{ view: string }> }) {
  const { view } = await params;
  if (view === "search") {
    // The search text (?q=) is read in the browser so the page can stay static.
    return (
      <Suspense fallback={null}>
        <DriveSearch />
      </Suspense>
    );
  }
  return <DriveApp view={view as DriveView} />;
}
