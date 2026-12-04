import { notFound } from "next/navigation";
import { DriveApp } from "@/components/drive/DriveApp";
import type { DriveView } from "@/lib/drive/types";

const VIEWS: DriveView[] = ["shared", "recent", "starred", "trash", "search"];

export default async function DriveViewPage({
  params,
  searchParams,
}: {
  params: Promise<{ view: string }>;
  searchParams: Promise<{ q?: string }>;
}) {
  const { view } = await params;
  const { q } = await searchParams;
  if (!VIEWS.includes(view as DriveView)) notFound();
  return <DriveApp view={view as DriveView} query={q || ""} />;
}
