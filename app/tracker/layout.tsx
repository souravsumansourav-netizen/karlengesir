import { Plus_Jakarta_Sans } from "next/font/google";
import "./tracker.css";
import "./tracker-journey.css";
import "./tracker-today.css";
import "./tracker-shell.css";

/** The Tracker's own face (self-hosted by Next at build time, no request to Google from the browser). */
const jakarta = Plus_Jakarta_Sans({ subsets: ["latin"], weight: ["400", "500", "600", "700", "800"], variable: "--font-tracker", display: "swap" });

export const metadata = { title: "Tracker – FileShare" };

export default function TrackerLayout({ children }: { children: React.ReactNode }) {
  return <div className={jakarta.variable}>{children}</div>;
}
