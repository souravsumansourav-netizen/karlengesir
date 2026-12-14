import type { Metadata } from "next";
import "./tracker.css";

export const metadata: Metadata = {
  title: "Tracker – FileShare",
  appleWebApp: { capable: true, title: "Tracker", statusBarStyle: "default" },
  icons: { apple: "/icons/apple-touch-icon.png" },
};

export default function TrackerLayout({ children }: { children: React.ReactNode }) {
  return children;
}
