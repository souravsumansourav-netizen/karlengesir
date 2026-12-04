import { DriveApp } from "@/components/drive/DriveApp";

export default async function FolderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <DriveApp view="my" folderId={id} />;
}
