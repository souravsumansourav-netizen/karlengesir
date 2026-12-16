"use client";

import { useRef, useState } from "react";
import { useFiles } from "@/hooks/useFiles";
import { useAdmin } from "@/hooks/useAdmin";
import { Filters } from "@/components/Filters";
import { FileCard } from "@/components/FileCard";
import { UploadModal } from "@/components/UploadModal";
import { LoadingSkeleton, EmptyState } from "@/components/LoadingSkeleton";
export default function HomePage() {
  const [showUpload, setShowUpload] = useState(false);
  const [heroFiles, setHeroFiles] = useState<File[]>([]);
  const [heroDrag, setHeroDrag] = useState(false);
  const pickRef = useRef<HTMLInputElement>(null);
  /** Open the upload sheet, with any files picked or dropped in the hero already queued. */
  const openUpload = (picked: File[] = []) => {
    setHeroFiles(picked);
    setShowUpload(true);
  };
  const [view, setView] = useState<"grid" | "list">("grid");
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
      {/* Hero — upload starts right here: drop files or choose them */}
      <section className="hero hero--upload">
        <span className="hero__eyebrow">Open File Sharing</span>
        <h1 className="hero__title">
          Share files, <br />instantly.
        </h1>
        <p className="hero__subtitle">
          Upload any file, browse by subject, and download in a click. No account required.
        </p>

        <div
          id="open-upload"
          className={`hero-drop ${heroDrag ? "hero-drop--active" : ""}`}
          role="button"
          tabIndex={0}
          aria-label="Upload files: drop them here or choose files"
          onClick={() => pickRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              pickRef.current?.click();
            }
          }}
          onDragEnter={(e) => {
            e.preventDefault();
            setHeroDrag(true);
          }}
          onDragOver={(e) => e.preventDefault()}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) setHeroDrag(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setHeroDrag(false);
            openUpload(Array.from(e.dataTransfer.files));
          }}
        >
          <input
            ref={pickRef}
            type="file"
            multiple
            className="sr-only"
            tabIndex={-1}
            onChange={(e) => {
              openUpload(e.target.files ? Array.from(e.target.files) : []);
              e.target.value = "";
            }}
          />
          <span className="hero-drop__icon" aria-hidden="true">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 16V4M7 8.5l5-5 5 5M5 14v4.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V14" />
            </svg>
          </span>
          <span className="hero-drop__text">
            <strong className="hero-drop__lead">{heroDrag ? "Drop to upload" : "Drop files here"}</strong>
            <strong className="hero-drop__lead--touch">Choose files to upload</strong>
            <span>
              <span className="desktop-only-inline">or </span>tap to choose · any type, multiple at once
            </span>
          </span>
          <span className="hero-drop__btn">Upload Files</span>
        </div>
        <a href="#files" className="hero__browse">
          Browse files ↓
        </a>
      </section>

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
              />
            ))}
          </div>
        )}
      </section>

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
