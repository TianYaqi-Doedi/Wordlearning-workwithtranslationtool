import type { SVGProps } from "react";

export type IconName =
  | "today"
  | "library"
  | "pending"
  | "import"
  | "stats"
  | "settings"
  | "play"
  | "arrow"
  | "back"
  | "volume"
  | "check"
  | "edit"
  | "pause"
  | "trash"
  | "sparkles"
  | "search"
  | "clock"
  | "close"
  | "upload"
  | "download"
  | "warning"
  | "refresh"
  | "split"
  | "save"
  | "book"
  | "chevron"
  | "info"
  | "cloud"
  | "plus"
  | "eye";

const paths: Record<IconName, React.ReactNode> = {
  today: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.8v2.1M12 19.1v2.1M2.8 12h2.1M19.1 12h2.1M5.5 5.5l1.5 1.5M17 17l1.5 1.5M18.5 5.5 17 7M7 17l-1.5 1.5" />
    </>
  ),
  library: (
    <>
      <path d="M5 4.5h10.5A2.5 2.5 0 0 1 18 7v12.5H7.5A2.5 2.5 0 0 1 5 17V4.5Z" />
      <path d="M5 16.5c0-1.4 1.1-2.5 2.5-2.5H18M9 8h5M9 11h4" />
    </>
  ),
  pending: (
    <>
      <path d="M5.5 5h13v14h-13z" />
      <path d="M9 9.2h6M9 12.5h4.5M9 15.8h2.3" />
      <circle cx="17.5" cy="6.5" r="2.5" fill="currentColor" stroke="none" />
    </>
  ),
  import: (
    <>
      <path d="M12 15.5V4.5M8 8.2 12 4.2l4 4M5 14.5v3A2.5 2.5 0 0 0 7.5 20h9a2.5 2.5 0 0 0 2.5-2.5v-3" />
    </>
  ),
  stats: <path d="M5 19.5V13h3.5v6.5H5ZM10.25 19.5V8h3.5v11.5h-3.5ZM15.5 19.5V4.5H19v15h-3.5Z" />,
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 13.3a7.8 7.8 0 0 0 0-2.6l2-1.4-2-3.5-2.4 1a7.4 7.4 0 0 0-2.2-1.3L14.4 3h-4l-.4 2.5a7.4 7.4 0 0 0-2.2 1.3l-2.4-1-2 3.5 2 1.4a7.8 7.8 0 0 0 0 2.6l-2 1.4 2 3.5 2.4-1a7.4 7.4 0 0 0 2.2 1.3l.4 2.5h4l.4-2.5a7.4 7.4 0 0 0 2.2-1.3l2.4 1 2-3.5-2-1.4Z" />
    </>
  ),
  play: <path d="m8.5 5 10 7-10 7V5Z" />,
  arrow: <path d="M5 12h14M14 7l5 5-5 5" />,
  back: <path d="m14.5 6-6 6 6 6" />,
  volume: (
    <>
      <path d="M5 10h3.2l4-3.1v10.2l-4-3.1H5v-4Z" />
      <path d="M15.2 9.2a4 4 0 0 1 0 5.6M17.7 6.8a7.4 7.4 0 0 1 0 10.4" />
    </>
  ),
  check: <path d="m5.5 12.5 4 4 9-10" />,
  edit: (
    <>
      <path d="m5 16.5-.7 3.2 3.2-.7L18.2 8.3l-2.5-2.5L5 16.5Z" />
      <path d="m14.2 7.3 2.5 2.5M12.5 17.5H19" />
    </>
  ),
  pause: (
    <>
      <path d="M8 6v12M16 6v12" />
    </>
  ),
  trash: (
    <>
      <path d="M5 7h14M9 7V4.5h6V7M7 7l.7 12h8.6L17 7M10 10.5v5M14 10.5v5" />
    </>
  ),
  sparkles: <path d="M12 3.8c.45 4.2 1.8 6.15 5.8 7.2-4 .95-5.35 2.95-5.8 7.2-.45-4.25-1.8-6.25-5.8-7.2 4-1.05 5.35-3 5.8-7.2ZM18.2 16.3c.15 1.3.65 1.9 1.8 2.2-1.15.3-1.65.9-1.8 2.2-.15-1.3-.65-1.9-1.8-2.2 1.15-.3 1.65-.9 1.8-2.2Z" />,
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="5.8" />
      <path d="m15 15 4.5 4.5" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  close: <path d="m6 6 12 12M18 6 6 18" />,
  upload: (
    <>
      <path d="M12 15.5V4.5M8 8.2 12 4.2l4 4M5 14.5v3A2.5 2.5 0 0 0 7.5 20h9a2.5 2.5 0 0 0 2.5-2.5v-3" />
    </>
  ),
  download: (
    <>
      <path d="M12 4.5v11M8 11.5l4 4 4-4M5 18.5h14" />
    </>
  ),
  warning: (
    <>
      <path d="M12 4 21 19.5H3L12 4Z" />
      <path d="M12 9v5M12 16.8v.2" />
    </>
  ),
  refresh: (
    <>
      <path d="M19 8.5V4.5l-2.2 2.2A8 8 0 1 0 20 12" />
      <path d="M19 4.5h-4" />
    </>
  ),
  split: (
    <>
      <path d="M5 6h6M5 12h14M5 18h6M14 4l3 3-3 3M14 15l3 3-3 3" />
    </>
  ),
  save: (
    <>
      <path d="M5 4.5h11l3 3v12H5v-15Z" />
      <path d="M8 4.5v5h7v-5M8 19.5v-6h8v6" />
    </>
  ),
  book: (
    <>
      <path d="M5.5 5.75c2.55-.32 4.63.25 6.5 1.75 1.87-1.5 3.95-2.07 6.5-1.75v11.5c-2.55-.2-4.63.38-6.5 1.75-1.87-1.37-3.95-1.95-6.5-1.75V5.75Z" />
      <path d="M12 7.5v11.45" />
    </>
  ),
  chevron: <path d="m9 6 6 6-6 6" />,
  info: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 10.5v5M12 7.2v.2" />
    </>
  ),
  cloud: (
    <>
      <path d="M7 18.5a4.5 4.5 0 0 1-.4-9 6 6 0 0 1 11.5 1.4A3.8 3.8 0 0 1 17.5 18.5H7Z" />
      <path d="m9.2 13.8 2 2 3.8-4.2" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  eye: (
    <>
      <path d="M3.5 12s3.2-5.5 8.5-5.5S20.5 12 20.5 12 17.3 17.5 12 17.5 3.5 12 3.5 12Z" />
      <circle cx="12" cy="12" r="2.3" />
    </>
  )
};

export function Icon({
  name,
  size = 18,
  ...props
}: { name: IconName; size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {paths[name]}
    </svg>
  );
}
