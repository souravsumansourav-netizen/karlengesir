"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { MAX_FILE_SIZE_BYTES } from "@/lib/constants";
import { formatBytes } from "@/lib/utils";

/**
 * Files hero: one line + a clear Upload button on the left, a deck of floating
 * file cards (sheet, doc, slides, PDF, image) on the right. Cards fly in on load,
 * then lean gently toward the pointer. Dropping files anywhere on the hero
 * opens the upload sheet with them queued.
 */
export function FileHero({ onUpload, onAsk }: { onUpload: (files?: File[]) => void; onAsk?: () => void }) {
  const heroRef = useRef<HTMLElement>(null);
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);

  // Pointer depth: the deck leans a few degrees toward the pointer (desktop only).
  useEffect(() => {
    const el = heroRef.current;
    if (!el) return;
    const fine = window.matchMedia("(hover: hover) and (pointer: fine)");
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (!fine.matches || still.matches) return;
    let frame = 0;
    const onMove = (e: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const r = el.getBoundingClientRect();
        el.style.setProperty("--px", (((e.clientX - r.left) / r.width) * 2 - 1).toFixed(3));
        el.style.setProperty("--py", (((e.clientY - r.top) / r.height) * 2 - 1).toFixed(3));
      });
    };
    const onLeave = () => {
      el.style.setProperty("--px", "0");
      el.style.setProperty("--py", "0");
    };
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerleave", onLeave);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerleave", onLeave);
    };
  }, []);

  return (
    <section
      ref={heroRef}
      className={`fhero ${dragging ? "fhero--drop" : ""}`}
      onDragEnter={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        depth.current++;
        setDragging(true);
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) e.preventDefault();
      }}
      onDragLeave={() => {
        depth.current = Math.max(0, depth.current - 1);
        if (!depth.current) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        depth.current = 0;
        setDragging(false);
        const files = Array.from(e.dataTransfer.files);
        if (files.length) onUpload(files);
      }}
    >
      <div className="fhero__copy">
        <span className="fhero__eyebrow">
          <i aria-hidden="true" />
          Open File Sharing
        </span>
        <h1 className="fhero__title">
          Every file, <b>shared in a click.</b>
        </h1>
        <div className="fhero__actions">
          <div className="fhero__btns">
          <button id="open-upload" type="button" className="fhero__upload" onClick={() => onUpload()}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 16V4M7 8.5l5-5 5 5M5 14v4.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V14" />
            </svg>
            Upload files
          </button>
          {onAsk && (
            <button type="button" className="fhero__ask" onClick={onAsk} title="Ask AI about a sheet, PDF, Word file or anything">
              <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5c.6 4.6 2.9 6.9 7.5 7.5-4.6.6-6.9 2.9-7.5 7.5-.6-4.6-2.9-6.9-7.5-7.5 4.6-.6 6.9-2.9 7.5-7.5Z" fill="currentColor" /></svg>
              Ask AI
            </button>
          )}
          </div>
          <span className="fhero__hint">
            <span className="desktop-only-inline">or drop them anywhere here · </span>up to {formatBytes(MAX_FILE_SIZE_BYTES, 0)} each
          </span>
        </div>

        <ul className="fhero__facts" aria-label="What you can share">
          <li>
            <FactIcon d="M4 7h16M4 12h16M4 17h10" />
            <span>Any file<br />type</span>
          </li>
          <li>
            <FactIcon d="M12 3v12m0 0-4-4m4 4 4-4M5 20h14" />
            <span>One-click<br />download</span>
          </li>
          <li>
            <FactIcon d="M3 5h18v14H3zM3 10h18M9 10v9" />
            <span>Opens in<br />Sheets</span>
          </li>
        </ul>
      </div>

      <div className="fhero__stage" aria-hidden="true">
        <div className="fdeck">
          {CARDS.map((c, i) => (
            <div key={c.kind} className={`fcard fcard--${c.kind}`} style={{ "--i": i, ...c.pos } as CSSProperties}>
              <div className="fcard__face">
                <div className="fcard__art">{c.art}</div>
                <footer className="fcard__head">
                  <span className="fcard__badge">{c.badge}</span>
                  <span className="fcard__name">
                    <b>{c.name}</b>
                    <small>{c.meta}</small>
                  </span>
                </footer>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="fhero__droptip" aria-hidden="true">
        <span>Drop to upload</span>
      </div>
    </section>
  );
}

function FactIcon({ d }: { d: string }) {
  return (
    <span className="fhero__facticon" aria-hidden="true">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d={d} />
      </svg>
    </span>
  );
}

/* ── The cards: each is a tiny, drawn preview of a real kind of file ── */

const SheetArt = (
  <div className="fa-sheet">
    {Array.from({ length: 24 }, (_, i) => (
      <span key={i} className={i < 4 ? "is-head" : [6, 11, 13, 18, 21].includes(i) ? "is-hit" : ""} />
    ))}
    <svg className="fa-sheet__chart" viewBox="0 0 60 28">
      <rect x="2" y="16" width="8" height="12" rx="2" />
      <rect x="14" y="8" width="8" height="20" rx="2" />
      <rect x="26" y="12" width="8" height="16" rx="2" />
      <rect x="38" y="2" width="8" height="26" rx="2" />
      <rect x="50" y="10" width="8" height="18" rx="2" />
    </svg>
  </div>
);

const DocArt = (
  <div className="fa-doc">
    <span className="fa-doc__h" />
    <span />
    <span />
    <span className="is-short" />
    <span className="fa-doc__quote" />
    <span />
    <span className="is-mid" />
  </div>
);

const SlidesArt = (
  <div className="fa-slides">
    <div className="fa-slides__main">
      <span className="fa-slides__title" />
      <span className="fa-slides__sub" />
      <svg viewBox="0 0 40 40" className="fa-slides__donut">
        <circle cx="20" cy="20" r="14" />
        <circle cx="20" cy="20" r="14" pathLength={100} />
      </svg>
    </div>
    <div className="fa-slides__strip">
      <span className="is-on" />
      <span />
      <span />
    </div>
  </div>
);

const PdfArt = (
  <div className="fa-pdf">
    <span className="fa-pdf__h" />
    <span />
    <span />
    <span className="is-short" />
    <svg viewBox="0 0 80 20" className="fa-pdf__sign">
      <path d="M2 14c6-10 10-10 9-2s5 4 9-3 6 6 10 2 5-6 9-1 8 4 12 0 8-3 12 0 8 2 15-2" />
    </svg>
  </div>
);

const ImageArt = (
  <svg className="fa-image" viewBox="0 0 200 110" preserveAspectRatio="xMidYMid slice">
    <defs>
      <linearGradient id="fa-sky" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#7cc4ff" />
        <stop offset="1" stopColor="#ffd3e6" />
      </linearGradient>
      <linearGradient id="fa-hill" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#6c5ce7" />
        <stop offset="1" stopColor="#ff6aa8" />
      </linearGradient>
    </defs>
    <rect width="200" height="110" fill="url(#fa-sky)" />
    <circle cx="150" cy="32" r="14" fill="#fff6c7" />
    <path d="M0 110 L0 72 L44 40 L82 74 L112 52 L160 86 L200 64 L200 110Z" fill="url(#fa-hill)" opacity="0.85" />
    <path d="M0 110 L0 90 L60 66 L110 96 L150 78 L200 98 L200 110Z" fill="#3b2f8f" opacity="0.55" />
  </svg>
);

const CARDS: { kind: string; badge: string; name: string; meta: string; art: React.ReactNode; pos: CSSProperties }[] = [
  { kind: "image", badge: "JPG", name: "Campaign hero", meta: "4.2 MB", art: ImageArt, pos: { left: "0%", top: "2%" } },
  { kind: "sheet", badge: "XLSX", name: "Sales — December", meta: "820 KB", art: SheetArt, pos: { left: "15%", top: "16.5%" } },
  { kind: "doc", badge: "DOCX", name: "Brand guidelines", meta: "1.1 MB", art: DocArt, pos: { left: "30%", top: "31%" } },
  { kind: "slides", badge: "PPTX", name: "Q1 launch deck", meta: "12 MB", art: SlidesArt, pos: { left: "45%", top: "45.5%" } },
  { kind: "pdf", badge: "PDF", name: "Signed contract", meta: "640 KB", art: PdfArt, pos: { left: "60%", top: "60%" } },
];
