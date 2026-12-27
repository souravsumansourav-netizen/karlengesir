type P = { size?: number; className?: string };

const svg = (size: number, className: string | undefined, path: React.ReactNode, stroke = 1.8) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={stroke}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    {path}
  </svg>
);

export const IconPlus = ({ size = 18, className }: P) => svg(size, className, <path d="M12 5v14M5 12h14" />, 2);
export const IconMail = ({ size = 18, className }: P) =>
  svg(size, className, <><rect x="3" y="5" width="18" height="14" rx="3" /><path d="m4 7 8 6 8-6" /></>);
export const IconClose = ({ size = 18, className }: P) => svg(size, className, <path d="M6 6l12 12M18 6 6 18" />, 2);
export const IconPencil = ({ size = 15, className }: P) =>
  svg(size, className, <path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4ZM13.5 6.5l4 4" />);
export const IconCalendar = ({ size = 14, className }: P) =>
  svg(size, className, <><rect x="3.5" y="5" width="17" height="15" rx="3" /><path d="M8 3v4M16 3v4M3.5 10h17" /></>);
export const IconSearch = ({ size = 16, className }: P) =>
  svg(size, className, <><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></>);
export const IconSun = ({ size = 18, className }: P) =>
  svg(size, className, <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4" /></>);
export const IconMoon = ({ size = 18, className }: P) => svg(size, className, <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z" />);
export const IconApps = ({ size = 18, className }: P) =>
  svg(size, className, <>{[5, 12, 19].flatMap((x) => [5, 12, 19].map((y) => <circle key={`${x}${y}`} cx={x} cy={y} r="1.3" fill="currentColor" stroke="none" />))}</>);
export const IconLock = ({ size = 14, className }: P) =>
  svg(size, className, <><rect x="5" y="10.5" width="14" height="10" rx="2.5" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" /></>);
export const IconPeople = ({ size = 14, className }: P) =>
  svg(size, className, <><circle cx="9" cy="8.5" r="3.2" /><path d="M3.5 19a5.5 5.5 0 0 1 11 0" /><path d="M15.5 5.6a3.2 3.2 0 0 1 0 5.8M17 13.8a5.5 5.5 0 0 1 3.5 5.2" /></>);
export const IconTrash = ({ size = 16, className }: P) =>
  svg(size, className, <path d="M4 7h16M9 7V4.8c0-.4.4-.8.8-.8h4.4c.4 0 .8.4.8.8V7M6.5 7l.8 12.2c.1.9.8 1.8 1.8 1.8h5.8c1 0 1.7-.9 1.8-1.8L17.5 7" />);
export const IconCheck = ({ size = 16, className }: P) => svg(size, className, <path d="m5 12.5 4.5 4.5L19 7.5" />, 2.2);
export const IconDownload = ({ size = 14, className }: P) => svg(size, className, <path d="M12 4v11m0 0-4-4m4 4 4-4M5 19.5h14" />);
export const IconTracker = ({ size = 18, className }: P) =>
  svg(size, className, <><rect x="3.5" y="4" width="5" height="16" rx="1.6" /><rect x="10" y="4" width="5" height="10" rx="1.6" /><rect x="16.5" y="4" width="4" height="6" rx="1.4" /></>, 1.9);
export const IconSidebar = ({ size = 18, className }: P) =>
  svg(size, className, <><rect x="3" y="4.5" width="18" height="15" rx="3.5" /><path d="M9.5 4.5v15M5.6 8.5h1.6M5.6 11.5h1.6" /></>);
export const IconSort = ({ size = 16, className }: P) => svg(size, className, <path d="M7 4v16m0 0-3-3m3 3 3-3M17 20V4m0 0-3 3m3-3 3 3" />);
export const IconStack = ({ size = 16, className }: P) =>
  svg(size, className, <><rect x="6" y="3.5" width="12" height="9" rx="2.4" /><path d="M4.5 15.5h15M6 19.5h12" /></>);
export const IconList = ({ size = 16, className }: P) =>
  svg(size, className, <><rect x="3.5" y="4.5" width="17" height="6" rx="2.2" /><rect x="3.5" y="13.5" width="17" height="6" rx="2.2" /></>);
export const IconChevron = ({ size = 12, className }: P) => svg(size, className, <path d="m6 9 6 6 6-6" />, 2.4);
export const IconFolder = ({ size = 16, className }: P) =>
  svg(size, className, <path d="M3.5 7.5a2 2 0 0 1 2-2h3.6l2 2.2h7.4a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V7.5Z" fill="currentColor" fillOpacity="0.22" />);
export const IconAlert = ({ size = 16, className }: P) =>
  svg(size, className, <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.8v5M12 16.2v.01" /></>, 2);
export const IconInbox = ({ size = 16, className }: P) =>
  svg(size, className, <><path d="M4 13.5 6.2 6.3A2 2 0 0 1 8.1 5h7.8a2 2 0 0 1 1.9 1.3L20 13.5V17a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-3.5Z" /><path d="M4 13.5h4.5l1.2 2h4.6l1.2-2H20" /></>);
export const IconCalendarAlert = ({ size = 16, className }: P) =>
  svg(size, className, <><rect x="3.5" y="5" width="17" height="15" rx="3" /><path d="M8 3v4M16 3v4M3.5 10h17M12 12.8v2.6M12 17.6v.01" /></>);
export const IconDoneCircle = ({ size = 16, className }: P) =>
  svg(size, className, <><circle cx="12" cy="12" r="8.5" /><path d="m8.3 12.3 2.6 2.6 4.9-5.2" /></>, 2);
export const IconMilestones = ({ size = 13, className }: P) =>
  svg(size, className, <path d="M4 6.5h2M4 12h2M4 17.5h2M9.5 6.5H20M9.5 12H20M9.5 17.5H20" />, 2);
export const IconFilter = ({ size = 16, className }: P) =>
  svg(size, className, <path d="M4 6.5h16M7 12h10M10 17.5h4" />, 2);
export const IconUpNext = ({ size = 16, className }: P) =>
  svg(size, className, <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>, 1.9);
export const IconBell = ({ size = 18, className }: P) =>
  svg(size, className, <><path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15l1.5-2Z" /><path d="M10 20.5a2.2 2.2 0 0 0 4 0" /></>);
