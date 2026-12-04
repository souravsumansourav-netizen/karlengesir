import type { SVGProps } from "react";

type P = SVGProps<SVGSVGElement> & { size?: number };

const base = (size = 20): SVGProps<SVGSVGElement> => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
});

const mk = (d: React.ReactNode) =>
  function Icon({ size, ...rest }: P) {
    return <svg {...base(size)} {...rest}>{d}</svg>;
  };

export const IconPlus = mk(<path d="M12 5v14M5 12h14" />);
export const IconUpload = mk(<><path d="M12 16V4M7 9l5-5 5 5" /><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" /></>);
export const IconFolderPlus = mk(<><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><path d="M12 11v5M9.5 13.5h5" /></>);
export const IconFolderUp = mk(<><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><path d="M12 16v-5M9.5 13.2 12 10.8l2.5 2.4" /></>);
export const IconDrive = mk(<><path d="M4 15h16l-2.5-9h-11z" /><path d="M4 15v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" /><path d="M16.5 17h.01" /></>);
export const IconUsers = mk(<><circle cx="9" cy="8" r="3.2" /><path d="M3 19c.6-3 3-4.8 6-4.8s5.4 1.8 6 4.8" /><path d="M16 5.2a3 3 0 0 1 0 5.6M18 14.6c1.6.6 2.7 2 3 4.4" /></>);
export const IconClock = mk(<><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>);
export const IconStar = mk(<path d="m12 3.8 2.5 5.1 5.6.8-4 4 .9 5.6-5-2.7-5 2.7.9-5.6-4-4 5.6-.8z" />);
export function IconStarFilled({ size, ...rest }: P) {
  return (
    <svg {...base(size)} {...rest}>
      <path fill="currentColor" d="m12 3.8 2.5 5.1 5.6.8-4 4 .9 5.6-5-2.7-5 2.7.9-5.6-4-4 5.6-.8z" />
    </svg>
  );
}
export const IconTrash = mk(<><path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" /><path d="M6 7l1 12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-12" /><path d="M10 11v6M14 11v6" /></>);
export const IconSearch = mk(<><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></>);
export const IconGrid = mk(<><rect x="4" y="4" width="6.5" height="6.5" rx="1.5" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" /></>);
export const IconList = mk(<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />);
export const IconMore = mk(<><circle cx="12" cy="5.5" r="1.2" fill="currentColor" /><circle cx="12" cy="12" r="1.2" fill="currentColor" /><circle cx="12" cy="18.5" r="1.2" fill="currentColor" /></>);
export const IconDownload = mk(<><path d="M12 4v12M7 11l5 5 5-5" /><path d="M4 20h16" /></>);
export const IconShare = mk(<><circle cx="9" cy="8" r="3.2" /><path d="M3 19c.6-3 3-4.8 6-4.8 1.6 0 3 .5 4 1.3" /><path d="M18 14v6M15 17h6" /></>);
export const IconLink = mk(<><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></>);
export const IconMove = mk(<><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><path d="M9 13h6M13 10.5l2.5 2.5-2.5 2.5" /></>);
export const IconRename = mk(<><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="m13.5 6.5 4 4" /></>);
export const IconRestore = mk(<><path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5" /><path d="M4 4v4.5h4.5" /></>);
export const IconClose = mk(<path d="M6 6l12 12M18 6 6 18" />);
export const IconChevronRight = mk(<path d="m9 6 6 6-6 6" />);
export const IconChevronDown = mk(<path d="m6 9 6 6 6-6" />);
export const IconChevronLeft = mk(<path d="m15 6-6 6 6 6" />);
export const IconMenu = mk(<path d="M4 7h16M4 12h16M4 17h16" />);
export const IconEye = mk(<><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3" /></>);
export const IconGlobe = mk(<><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.5 2.6 3.5 5.4 3.5 8.5s-1 5.9-3.5 8.5c-2.5-2.6-3.5-5.4-3.5-8.5s1-5.9 3.5-8.5z" /></>);
export const IconLock = mk(<><rect x="5" y="10.5" width="14" height="9.5" rx="2" /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" /></>);
export const IconCheck = mk(<path d="m5 12.5 4.5 4.5L19 7.5" />);
export const IconApps = mk(<><circle cx="6" cy="6" r="1.4" fill="currentColor" /><circle cx="12" cy="6" r="1.4" fill="currentColor" /><circle cx="18" cy="6" r="1.4" fill="currentColor" /><circle cx="6" cy="12" r="1.4" fill="currentColor" /><circle cx="12" cy="12" r="1.4" fill="currentColor" /><circle cx="18" cy="12" r="1.4" fill="currentColor" /><circle cx="6" cy="18" r="1.4" fill="currentColor" /><circle cx="12" cy="18" r="1.4" fill="currentColor" /><circle cx="18" cy="18" r="1.4" fill="currentColor" /></>);
export const IconSun = mk(<><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" /></>);
export const IconMoon = mk(<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />);

/* ── File-type tiles (filled, colourful like Drive) ── */
type Kind = "folder" | "image" | "video" | "audio" | "pdf" | "doc" | "sheet" | "slides" | "archive" | "text" | "code" | "other";

export function kindOf(type: "folder" | "file", mime: string | null, name: string): Kind {
  if (type === "folder") return "folder";
  const m = mime || "";
  const ext = name.split(".").pop()?.toLowerCase() || "";
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("video/")) return "video";
  if (m.startsWith("audio/")) return "audio";
  if (m === "application/pdf" || ext === "pdf") return "pdf";
  if (/sheet|excel|csv/.test(m) || ["xls", "xlsx", "csv", "numbers"].includes(ext)) return "sheet";
  if (/presentation|powerpoint/.test(m) || ["ppt", "pptx", "key"].includes(ext)) return "slides";
  if (/word|document|rtf/.test(m) || ["doc", "docx", "pages", "rtf", "odt"].includes(ext)) return "doc";
  if (/zip|compressed|tar|rar|7z/.test(m) || ["zip", "rar", "7z", "tar", "gz"].includes(ext)) return "archive";
  if (["js", "ts", "tsx", "jsx", "py", "java", "c", "cpp", "html", "css", "json", "sql", "sh", "go", "rs"].includes(ext)) return "code";
  if (m.startsWith("text/") || ["txt", "md"].includes(ext)) return "text";
  return "other";
}

const KIND_COLOR: Record<Kind, string> = {
  folder: "#8e8e93",
  image: "#ff3b30",
  video: "#ff2d55",
  audio: "#af52de",
  pdf: "#ff453a",
  doc: "#007aff",
  sheet: "#34c759",
  slides: "#ff9f0a",
  archive: "#8e8e93",
  text: "#5ac8fa",
  code: "#5856d6",
  other: "#8e8e93",
};

const KIND_LABEL: Record<Kind, string> = {
  folder: "",
  image: "IMG",
  video: "▶",
  audio: "♪",
  pdf: "PDF",
  doc: "DOC",
  sheet: "XLS",
  slides: "PPT",
  archive: "ZIP",
  text: "TXT",
  code: "</>",
  other: "",
};

export function ItemGlyph({
  type,
  mime,
  name,
  size = 24,
  shared = false,
}: {
  type: "folder" | "file";
  mime: string | null;
  name: string;
  size?: number;
  shared?: boolean;
}) {
  const kind = kindOf(type, mime, name);
  if (kind === "folder") {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="dv-glyph">
        <path d="M2.5 6.5A2 2 0 0 1 4.5 4.5h4.6l2 2h8.4a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2z" fill="#5ac8fa" />
        <path d="M2.5 9h19v8.5a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2z" fill="#0a84ff" opacity="0.92" />
        {shared && (
          <g fill="#fff">
            <circle cx="12" cy="12.6" r="1.6" />
            <path d="M9.2 17.2c.3-1.5 1.4-2.3 2.8-2.3s2.5.8 2.8 2.3z" />
          </g>
        )}
      </svg>
    );
  }
  const color = KIND_COLOR[kind];
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="dv-glyph">
      <path d="M6 2.5h8.2L19.5 8v12a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 20V4A1.5 1.5 0 0 1 6 2.5z" fill={color} />
      <path d="M14.2 2.5V7a1 1 0 0 0 1 1h4.3z" fill="#fff" opacity="0.45" />
      {KIND_LABEL[kind] && (
        <text x="12" y="17.6" textAnchor="middle" fontSize={KIND_LABEL[kind].length > 2 ? 5.2 : 7} fontWeight="700" fill="#fff" fontFamily="-apple-system, system-ui, sans-serif">
          {KIND_LABEL[kind]}
        </text>
      )}
    </svg>
  );
}
