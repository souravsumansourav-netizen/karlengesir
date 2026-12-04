import { DriveApp } from "@/components/drive/DriveApp";

// Rendered once per folder id, then served from the cache: the page is the same
// shell for everyone (folder contents and access checks come from /api/drive/*).
export const dynamic = "force-static";
export function generateStaticParams() {
  return [];
}

export default async function FolderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <DriveApp view="my" folderId={id} />;
}
