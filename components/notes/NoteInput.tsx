"use client";

/* eslint-disable @next/next/no-img-element */
import {
  useState,
  useRef,
  useEffect,
  ChangeEvent,
  KeyboardEvent,
  ClipboardEvent,
  DragEvent,
} from "react";
import toast from "react-hot-toast";
import {
  convertHtmlTableToMarkdown,
  convertTsvToMarkdown,
  uploadNoteImage,
  AttachedImage,
} from "@/lib/notes/formatters";
import styles from "./notes.module.css";

/** What was typed or pasted somewhere else (the quick bar) to start the note with. */
export interface NoteSeed {
  text?: string;
  html?: string;
  files?: File[];
}

interface NoteInputProps {
  onSave: (content: string) => Promise<boolean>;
  disabled?: boolean;
  seed?: NoteSeed | null;
  /** Extra buttons at the start of the footer; gets the note as it would be saved (text + images). */
  footerStart?: (getContent: () => string) => React.ReactNode;
}

/** Pull everything useful out of a paste while the clipboard is still readable. */
export function readClipboard(data: DataTransfer | null): NoteSeed {
  const files = Array.from(data?.files || []).filter((f) => f.type.startsWith("image/"));
  for (const item of Array.from(data?.items || [])) {
    if (!item.type.startsWith("image/")) continue;
    const file = item.getAsFile();
    if (file && !files.some((f) => f.name === file.name && f.size === file.size)) files.push(file);
  }
  return { files, html: data?.getData("text/html") || "", text: data?.getData("text/plain") || "" };
}

export function NoteInput({ onSave, disabled = false, seed = null, footerStart }: NoteInputProps) {
  const [content, setContent] = useState("");
  const [images, setImages] = useState<AttachedImage[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [uploadingCount, setUploadingCount] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Auto-grow textarea height to match content
  const adjustHeight = () => {
    const el = textareaRef.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = `${Math.max(120, el.scrollHeight)}px`;
    }
  };

  useEffect(() => {
    adjustHeight();
  }, [content]);

  const handleChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    setContent(e.target.value);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Ctrl + Enter or Cmd + Enter shortcut to save
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      handleSubmit();
    }
  };

  /**
   * Helper to insert text at the user's current cursor position in the textarea
   */
  const insertTextAtCursor = (textToInsert: string) => {
    const el = textareaRef.current;
    if (!el) {
      setContent((prev) => (prev ? `${prev}\n\n${textToInsert}` : textToInsert));
      return;
    }

    const start = el.selectionStart ?? content.length;
    const end = el.selectionEnd ?? content.length;
    const before = content.substring(0, start);
    const after = content.substring(end);

    const padBefore = before && !before.endsWith("\n") ? "\n\n" : "";
    const padAfter = after && !after.startsWith("\n") ? "\n\n" : "";
    const newContent = `${before}${padBefore}${textToInsert}${padAfter}${after}`;

    setContent(newContent);

    setTimeout(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        const newCursor = start + padBefore.length + textToInsert.length;
        textareaRef.current.setSelectionRange(newCursor, newCursor);
      }
    }, 10);
  };

  /**
   * Optimizes and uploads an image file to object storage, then attaches its URL
   */
  const addImageFiles = async (files: File[]) => {
    const imageFiles = files.filter((f) => f.type.startsWith("image/"));
    if (imageFiles.length === 0) return;

    setUploadingCount((c) => c + imageFiles.length);
    try {
      for (const file of imageFiles) {
        try {
          const uploadedUrl = await uploadNoteImage(file);
          setImages((prev) => [
            ...prev,
            {
              id: `img-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
              name: file.name || `Pasted Image ${prev.length + 1}`,
              dataUrl: uploadedUrl,
              size: file.size,
            },
          ]);
          toast.success(`Image attached: ${file.name || "Pasted image"}`);
        } catch (err) {
          console.error("Failed to upload image:", err);
          const msg = err instanceof Error ? err.message : "Could not upload attached image";
          toast.error(msg);
        }
      }
    } finally {
      setUploadingCount((c) => Math.max(0, c - imageFiles.length));
    }
  };

  /**
   * Turns pasted content into note content: images are uploaded, Excel / web
   * tables become tables. Returns false for plain text (left to the browser).
   */
  const ingest = async ({ files = [], html = "", text = "" }: NoteSeed): Promise<boolean> => {
    // 1. Images (files or screenshots)
    if (files.length > 0) {
      await addImageFiles(files);
      return true;
    }

    // 2. Tabular data from HTML (Excel / Google Sheets / web table)
    if (html && html.includes("<table")) {
      const markdownTable = convertHtmlTableToMarkdown(html);
      if (markdownTable) {
        insertTextAtCursor(markdownTable);
        toast.success("Excel table formatted successfully");
        return true;
      }
    }

    // 3. TSV tabular data (tab-separated plain text from Excel or Calc)
    if (text && text.includes("\t")) {
      const markdownTable = convertTsvToMarkdown(text);
      if (markdownTable) {
        insertTextAtCursor(markdownTable);
        toast.success("Tabular data formatted successfully");
        return true;
      }
    }
    return false;
  };

  /**
   * Handles Paste events for both Excel tabular data and images
   */
  const handlePaste = async (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const clip = readClipboard(e.clipboardData);
    const special =
      (clip.files?.length ?? 0) > 0 ||
      (clip.html?.includes("<table") && convertHtmlTableToMarkdown(clip.html)) ||
      (clip.text?.includes("\t") && convertTsvToMarkdown(clip.text));
    if (!special) return; // plain text: let the browser paste it
    e.preventDefault();
    await ingest(clip);
  };

  // Start from what was typed / pasted in the quick bar.
  const seeded = useRef(false);
  useEffect(() => {
    if (!seed || seeded.current) return;
    seeded.current = true;
    const el = textareaRef.current;
    el?.focus();
    ingest(seed).then((handled) => {
      if (!handled && seed.text) {
        setContent(seed.text);
        setTimeout(() => el?.setSelectionRange(seed.text!.length, seed.text!.length), 0);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed]);

  const handleRemoveImage = (indexToRemove: number) => {
    setImages((prev) => prev.filter((_, idx) => idx !== indexToRemove));
  };

  const handleFileInputChange = async (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      await addImageFiles(Array.from(e.target.files));
      e.target.value = "";
    }
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);

    if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
      await addImageFiles(Array.from(e.dataTransfer.files));
    }
  };

  /** Final note content: text plus markdown image tags. */
  const buildContent = () => {
    if (!images.length) return content;
    const imagesMarkdown = images.map((img) => `![${img.name || "Image"}](${img.dataUrl})`).join("\n\n");
    return content.trim() ? `${content.trimEnd()}\n\n${imagesMarkdown}` : imagesMarkdown;
  };

  const handleSubmit = async () => {
    // Disabled when both text is empty and no images attached
    const trimmedText = content.trim();
    if ((!trimmedText && images.length === 0) || isSaving || disabled) {
      return;
    }

    const finalContent = buildContent();

    setIsSaving(true);
    const success = await onSave(finalContent);
    setIsSaving(false);

    if (success) {
      setContent("");
      setImages([]);
      if (textareaRef.current) {
        textareaRef.current.style.height = "120px";
      }
    }
  };

  const isUploadingImages = uploadingCount > 0;
  const isSaveDisabled =
    (!content.trim() && images.length === 0) || isSaving || isUploadingImages || disabled;

  return (
    <div
      className={`${styles.inputCard} ${isDragging ? styles.inputCardDragging : ""}`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <textarea
        ref={textareaRef}
        id="note-input"
        className={styles.noteTextarea}
        placeholder="Type or paste anything (text, Excel tables, images)..."
        value={content}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        disabled={isSaving || disabled}
        rows={4}
      />

      {/* Attached Images Preview Strip */}
      {images.length > 0 && (
        <div className={styles.attachedImagesStrip}>
          {images.map((img, idx) => (
            <div key={img.id || idx} className={styles.attachedImageItem}>
              <img
                src={img.dataUrl}
                alt={img.name}
                className={styles.attachedImageThumb}
              />
              <button
                type="button"
                className={styles.removeImageBtn}
                onClick={() => handleRemoveImage(idx)}
                title="Remove image"
                aria-label="Remove image"
              >
                ✕
              </button>
              <span className={styles.attachedImageName} title={img.name}>
                {img.name}
              </span>
            </div>
          ))}
        </div>
      )}

      <div className={styles.inputFooter}>
        <div className={styles.inputStats}>
          {content.length > 0 && (
            <span>
              {content.length.toLocaleString()} characters
              {content.length > 100000 &&
                ` (~${(content.length / 1024 / 1024).toFixed(2)} MB)`}
            </span>
          )}
          {images.length > 0 && (
            <span className={styles.imageCountBadge}>
              📷 {images.length} {images.length === 1 ? "image" : "images"} attached
            </span>
          )}
        </div>

        <div className={styles.inputActions}>
          {footerStart?.(buildContent)}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            style={{ display: "none" }}
            onChange={handleFileInputChange}
          />

          <button
            type="button"
            className={styles.attachBtn}
            onClick={() => fileInputRef.current?.click()}
            title="Attach or upload image"
            disabled={isSaving || disabled}
          >
            📷 Add Image
          </button>

          <button
            type="button"
            id="save-note-btn"
            className={styles.saveBtn}
            onClick={handleSubmit}
            disabled={isSaveDisabled}
          >
            {isUploadingImages ? "Uploading image..." : isSaving ? "Saving..." : "Save Note"}
          </button>
        </div>
      </div>
    </div>
  );
}
