"use client";

import { useState } from "react";
import { useFiles } from "@/hooks/useFiles";
import { useAdmin } from "@/hooks/useAdmin";
import { Filters } from "@/components/Filters";
import { FileCard } from "@/components/FileCard";
import { FileHero } from "@/components/FileHero";
import { UploadModal } from "@/components/UploadModal";
import { LoadingSkeleton, EmptyState } from "@/components/LoadingSkeleton";
import { AskPanel, type AskSource } from "@/components/ai/AskPanel";
import { useTabAction } from "@/lib/app/tabAction";
export default function HomePage() {
  const [showUpload, setShowUpload] = useState(false);
  const [heroFiles, setHeroFiles] = useState<File[]>([]);
  /** Open the upload sheet, with any files picked or dropped in the hero already queued. */
  const openUpload = (picked: File[] = []) => {
    setHeroFiles(picked);
    setShowUpload(true);
  };
  useTabAction("Upload files", () => openUpload());
  const [view, setView] = useState<"grid" | "list">("grid");
  const [askOpen, setAskOpen] = useState(false);
  const [askAttach, setAskAttach] = useState<AskSource | null>(null);
  const openAsk = (attach: AskSource | null = null) => {
    setAskAttach(attach);
    setAskOpen(true);
  };
  const askFile = (f: { id: string; file_name: string; mime_type: string | null; size_bytes: number }) =>
    openAsk({ kind: "file", id: f.id, name: f.file_name, mime: f.mime_type, size: f.size_bytes });
  const { isAdmin } = useAdmin();

  const {
    files,
    subjects,
    loading,
    search,
    setSearch,
    selectedSubject,
    setSelectedSubject,
    sort,
    setSort,
    refetch,
    refetchSubjects,
  } = useFiles();

  const handleNewSubject = () => {
    refetchSubjects();
  };

  return (
    <>
      {/* Hero — one line, a clear Upload button, floating file cards; drop files anywhere on it */}
      <FileHero onUpload={openUpload} onAsk={() => openAsk(null)} />

      {/* File Browser */}
      <section id="files">
        <Filters
          subjects={subjects}
          selectedSubject={selectedSubject}
          onSubjectChange={setSelectedSubject}
          search={search}
          onSearchChange={setSearch}
          sort={sort}
          onSortChange={setSort}
          view={view}
          onViewChange={setView}
        />

        {loading ? (
          <LoadingSkeleton view={view} />
        ) : files.length === 0 ? (
          <EmptyState search={search} subject={selectedSubject} />
        ) : view === "grid" ? (
          <div className="file-grid">
            {files.map((f) => (
              <FileCard
                key={f.id}
                file={f}
                isAdmin={isAdmin}
                onDeleted={() => refetch()}
                view="grid"
                onAsk={askFile}
              />
            ))}
          </div>
        ) : (
          <div className="file-list">
            {files.map((f) => (
              <FileCard
                key={f.id}
                file={f}
                isAdmin={isAdmin}
                onDeleted={() => refetch()}
                view="list"
                onAsk={askFile}
              />
            ))}
          </div>
        )}
      </section>

      <AskPanel open={askOpen} attach={askAttach} onClose={() => setAskOpen(false)} />

      {/* Upload Modal */}
      {showUpload && (
        <UploadModal
          subjects={subjects}
          onClose={() => setShowUpload(false)}
          onSuccess={() => {
            setShowUpload(false);
            refetch();
          }}
          onNewSubject={handleNewSubject}
          initialFiles={heroFiles}
        />
      )}
    </>
  );
}
