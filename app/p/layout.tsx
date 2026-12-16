import type { Metadata } from "next";
import "../docs/docs.css";

export const metadata: Metadata = { title: "Shared doc", robots: { index: false, follow: false } };

export default function SharedLayout({ children }: { children: React.ReactNode }) {
  return children;
}
