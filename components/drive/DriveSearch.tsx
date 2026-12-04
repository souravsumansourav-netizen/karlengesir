"use client";

import { useSearchParams } from "next/navigation";
import { DriveApp } from "./DriveApp";

/** Search results page; reads ?q= on the client so the route can be prerendered. */
export function DriveSearch() {
  const q = useSearchParams().get("q") || "";
  return <DriveApp view="search" query={q} />;
}
