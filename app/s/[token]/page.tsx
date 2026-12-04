import "../../drive/drive.css";
import { SharedLinkView } from "@/components/drive/SharedLinkView";

export const metadata = { title: "Shared with you – FileShare Drive" };

export default async function SharedLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <SharedLinkView token={token} />;
}
