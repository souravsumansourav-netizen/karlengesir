import "../../drive/drive.css";
import { SharedLinkView } from "@/components/drive/SharedLinkView";

export const metadata = { title: "Shared with you – FileShare Drive" };

// Same shell for everyone (contents load from /api/drive/public/*): render once per link, then cache.
export const dynamic = "force-static";
export function generateStaticParams() {
  return [];
}

export default async function SharedLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <SharedLinkView token={token} />;
}
