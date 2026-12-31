import type { MetadataRoute } from "next";

/** Installable app: FileShare on the home screen, opening on Tracker / Notes / Files. */
export default function manifest(): MetadataRoute.Manifest {
  // share_target: FileShare appears in Android's share sheet; shared links open in Learning.
  const share = { share_target: { action: "/learning", method: "GET", params: { title: "title", text: "text", url: "url" } } };
  return {
    ...(share as object),
    id: "/",
    name: "FileShare",
    short_name: "FileShare",
    description: "Tracker, Notes, Learning and Files in one place.",
    start_url: "/tracker?source=app",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#f5f5f7",
    theme_color: "#f5f5f7",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Tracker", url: "/tracker?source=app", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Notes", url: "/board?source=app", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Learning", url: "/learning?source=app", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Files", url: "/?source=app", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
    ],
  };
}
