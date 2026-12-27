"use client";

import { useEffect, useState } from "react";
import { Landscape, SCENE_LABEL, SCENES, sceneFor, useDayPart, type Scene } from "./Landscape";

interface HeroProps {
  title: string;
  scene: Scene;
  pill: string;
  /** 0–1: a thin progress bar along the bottom. */
  progress?: number | null;
  onPick?: (s: Scene) => void;
  className?: string;
}

/** A landscape cover with one big word over it and glass pills on top. */
export function CoverHero({ title, scene, pill, progress, onPick, className = "" }: HeroProps) {
  const part = useDayPart();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("click", close);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", key);
    };
  }, [open]);

  return (
    <div className={`cv cv--${part} ${className}`} style={{ ["--len" as string]: Math.max(title.length, 4) }}>
      <div className="cv-clip">
        <div className="cv-art" key={`${scene}-${part}`}>
          <Landscape scene={scene} part={part} />
        </div>
        <div className="cv-shade" aria-hidden="true" />
        <h2 className="cv-title">{title}</h2>
      </div>
      <div className="cv-top">
        <span className="cv-pill">{pill}</span>
        {onPick && (
          <div className="cv-pick">
            <button
              type="button"
              className="cv-pill cv-pill--icon"
              aria-label="Change cover"
              aria-expanded={open}
              title="Change cover"
              onClick={(e) => {
                e.stopPropagation();
                setOpen((v) => !v);
              }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <circle cx="5.5" cy="12" r="1.8" />
                <circle cx="12" cy="12" r="1.8" />
                <circle cx="18.5" cy="12" r="1.8" />
              </svg>
            </button>
            {open && (
              <div className="cv-menu" role="menu" aria-label="Cover" onClick={(e) => e.stopPropagation()}>
                {SCENES.map((s) => (
                  <button
                    key={s}
                    type="button"
                    role="menuitemradio"
                    aria-checked={s === scene}
                    className={s === scene ? "is-on" : ""}
                    onClick={() => {
                      onPick(s);
                      setOpen(false);
                    }}
                  >
                    <span className="cv-menu__thumb">
                      <Landscape scene={s} part={part} />
                    </span>
                    {SCENE_LABEL[s]}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      {progress != null && (
        <span className="cv-bar" aria-hidden="true">
          <i style={{ width: `${Math.round(progress * 100)}%` }} />
        </span>
      )}
    </div>
  );
}

/** A category's cover: a stable scene per category; the choice is remembered on this device. */
export function CategoryCover({ id, name, count }: { id: string; name: string; count: number }) {
  const key = `tk-cover:${id}`;
  const [scene, setScene] = useState<Scene>(() => sceneFor(id));
  useEffect(() => {
    try {
      const saved = localStorage.getItem(key) as Scene | null;
      setScene(saved && SCENES.includes(saved) ? saved : sceneFor(id));
    } catch {
      setScene(sceneFor(id));
    }
  }, [id, key]);
  return (
    <CoverHero
      className="cv--cat"
      title={name}
      scene={scene}
      pill={`${count} open ${count === 1 ? "task" : "tasks"}`}
      onPick={(s) => {
        setScene(s);
        try {
          localStorage.setItem(key, s);
        } catch {
          /* ignore */
        }
      }}
    />
  );
}
