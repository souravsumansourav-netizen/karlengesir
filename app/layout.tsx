import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { ThemeProvider } from "@/components/ThemeProvider";
import { Navbar } from "@/components/Navbar";
import { Toaster } from "react-hot-toast";
import { AppShell } from "@/components/app/AppShell";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });

export const metadata: Metadata = {
  title: "FileShare – Upload, Browse & Download Files",
  description:
    "A free file-sharing platform. Upload any file type, browse by subject, and download instantly. No account required.",
  keywords: ["file sharing", "upload", "download", "documents", "study materials"],
  applicationName: "FileShare",
  appleWebApp: { capable: true, title: "FileShare", statusBarStyle: "default" },
  icons: {
    icon: [
      { url: "/icons/icon.svg", type: "image/svg+xml" },
      { url: "/icons/favicon-64.png", sizes: "64x64", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f5f5f7" },
    { media: "(prefers-color-scheme: dark)", color: "#000000" },
  ],
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className={inter.variable}>
        <ThemeProvider>
          <Navbar />
          <main className="main-content">{children}</main>
          <AppShell />
          <Toaster
            position="bottom-right"
            containerStyle={{ bottom: "calc(16px + var(--tab-offset, 0px))" }}
            toastOptions={{
              style: {
                background: "var(--card-bg)",
                color: "var(--text-primary)",
                border: "0.5px solid var(--border)",
                borderRadius: "16px",
                boxShadow: "var(--shadow-lg)",
                fontSize: "0.9rem",
                letterSpacing: "-0.01em",
              },
            }}
          />
        </ThemeProvider>
      </body>
    </html>
  );
}
