import React from 'react';

interface IconProps {
  size?: number;
  className?: string;
}

function Svg({ size = 16, className, children }: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export const IconFolder = (p: IconProps) => (
  <Svg {...p}><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4.6c.5 0 .96.24 1.26.64l.82 1.12c.3.4.76.64 1.26.64h5.06A1.5 1.5 0 0 1 20.5 9.9v8.6A1.5 1.5 0 0 1 19 20H4.5A1.5 1.5 0 0 1 3 18.5v-11Z" /></Svg>
);

export const IconSparkles = (p: IconProps) => (
  <Svg {...p}><path d="M12 3.5 13.8 8.2 18.5 10l-4.7 1.8L12 16.5l-1.8-4.7L5.5 10l4.7-1.8L12 3.5Z" /><path d="M19 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8Z" /></Svg>
);

export const IconCursor = (p: IconProps) => (
  <Svg {...p}><path d="M5.5 3.5v16l4.2-4.1 3 5.5 2.3-1.3-3-5.4h5.8L5.5 3.5Z" /></Svg>
);

export const IconScissors = (p: IconProps) => (
  <Svg {...p}><circle cx="6" cy="6.5" r="2.8" /><circle cx="6" cy="17.5" r="2.8" /><path d="M8.5 8 20 18.5M8.5 16 20 5.5" /></Svg>
);

export const IconMagnet = (p: IconProps) => (
  <Svg {...p}><path d="M6 4v8a6 6 0 0 0 12 0V4h-4v8a2 2 0 0 1-4 0V4H6Z" /><path d="M6 8h4M14 8h4" /></Svg>
);

export const IconRipple = (p: IconProps) => (
  <Svg {...p}><path d="M10 5H4.5v14H10M14 5h5.5v14H14" /><path d="M7 12h10M12.5 9.5 15 12l-2.5 2.5" /></Svg>
);

export const IconUndo = (p: IconProps) => (
  <Svg {...p}><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></Svg>
);

export const IconRedo = (p: IconProps) => (
  <Svg {...p}><path d="m15 14 5-5-5-5" /><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" /></Svg>
);

export const IconGear = (p: IconProps) => (
  <Svg {...p}><circle cx="12" cy="12" r="4" /><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M18.5 5.5l-1.7 1.7M7.2 16.8l-1.7 1.7" /></Svg>
);

export const IconShare = (p: IconProps) => (
  <Svg {...p}><path d="M12 3.5v12M8 7l4-4 4 4" /><path d="M6 11H5a1.5 1.5 0 0 0-1.5 1.5V19A1.5 1.5 0 0 0 5 20.5h14a1.5 1.5 0 0 0 1.5-1.5v-6.5A1.5 1.5 0 0 0 19 11h-1" /></Svg>
);

export const IconEye = (p: IconProps) => (
  <Svg {...p}><path d="M2.5 12S6 5.8 12 5.8 21.5 12 21.5 12 18 18.2 12 18.2 2.5 12 2.5 12Z" /><circle cx="12" cy="12" r="2.8" /></Svg>
);

export const IconEyeOff = (p: IconProps) => (
  <Svg {...p}><path d="M3 3l18 18M10.6 5.9c.46-.07.92-.1 1.4-.1 6 0 9.5 6.2 9.5 6.2a17.4 17.4 0 0 1-3.3 3.9M6.3 6.6A17.1 17.1 0 0 0 2.5 12S6 18.2 12 18.2c1.7 0 3.2-.4 4.5-1.1" /><path d="M9.9 9.9a2.9 2.9 0 0 0 4.2 4.2" /></Svg>
);

export const IconVolume = (p: IconProps) => (
  <Svg {...p}><path d="M11 4.5 6.5 8.5H3.5v7h3l4.5 4v-15Z" /><path d="M15 8.5a5 5 0 0 1 0 7M17.8 6a8.5 8.5 0 0 1 0 12" /></Svg>
);

export const IconMute = (p: IconProps) => (
  <Svg {...p}><path d="M11 4.5 6.5 8.5H3.5v7h3l4.5 4v-15Z" /><path d="m16 9.5 5 5m0-5-5 5" /></Svg>
);

export const IconLock = (p: IconProps) => (
  <Svg {...p}><rect x="5" y="10.5" width="14" height="10" rx="2.2" /><path d="M8 10.5V7.2a4 4 0 0 1 8 0v3.3" /></Svg>
);

export const IconUnlock = (p: IconProps) => (
  <Svg {...p}><rect x="5" y="10.5" width="14" height="10" rx="2.2" /><path d="M8 10.5V7.2a4 4 0 0 1 7.8-1.2" /></Svg>
);

export const IconChevronLeft = (p: IconProps) => <Svg {...p}><path d="m14 6-6 6 6 6" /></Svg>;
export const IconChevronUp = (p: IconProps) => <Svg {...p}><path d="m6 14 6-6 6 6" /></Svg>;
export const IconChevronDown = (p: IconProps) => <Svg {...p}><path d="m6 10 6 6 6-6" /></Svg>;
export const IconChevronRight = (p: IconProps) => <Svg {...p}><path d="m9 6 6 6-6 6" /></Svg>;
export const IconClose = (p: IconProps) => <Svg {...p}><path d="m6.5 6.5 11 11m0-11-11 11" /></Svg>;
export const IconPlus = (p: IconProps) => <Svg {...p}><path d="M12 5v14M5 12h14" /></Svg>;

export const IconFreeze = (p: IconProps) => (
  <Svg {...p}><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M10 9v6M14 9v6" /></Svg>
);
export const IconReverse = (p: IconProps) => (
  <Svg {...p}><path d="M4 10a8 8 0 1 1 2.3 6" /><path d="M4 4.5V10h5.5" /></Svg>
);
export const IconMarker = (p: IconProps) => (
  <Svg {...p}><path d="M5.5 20.5V4h12l-3 4 3 4h-12" /></Svg>
);
export const IconStretch = (p: IconProps) => (
  <Svg {...p}><path d="M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4" /></Svg>
);
export const IconSplitLine = (p: IconProps) => (
  <Svg {...p}><path d="M12 3v18M8.5 7H4.5v10h4M15.5 7h4v10h-4" /></Svg>
);
export const IconCheck = (p: IconProps) => <Svg {...p}><path d="m5 12.5 4.5 4.5L19 7.5" /></Svg>;
export const IconArrowUp = (p: IconProps) => <Svg {...p}><path d="M12 19V5m-6 6 6-6 6 6" /></Svg>;

export const IconBook = (p: IconProps) => (
  <Svg {...p}><path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v15H5.5A1.5 1.5 0 0 1 4 17.5v-12Z" /><path d="M20 5.5A1.5 1.5 0 0 0 18.5 4H13v15h5.5a1.5 1.5 0 0 0 1.5-1.5v-12Z" /></Svg>
);

export const IconPlay = (p: IconProps) => <Svg {...p}><path d="M8 5.2v13.6a.6.6 0 0 0 .92.5l10.6-6.8a.6.6 0 0 0 0-1L8.92 4.7A.6.6 0 0 0 8 5.2Z" fill="currentColor" stroke="none" /></Svg>;
export const IconPause = (p: IconProps) => <Svg {...p}><rect x="6.5" y="5" width="3.8" height="14" rx="1.1" fill="currentColor" stroke="none" /><rect x="13.7" y="5" width="3.8" height="14" rx="1.1" fill="currentColor" stroke="none" /></Svg>;
export const IconSkipBack = (p: IconProps) => <Svg {...p}><path d="M6 5.5v13M18 6.2v11.6a.5.5 0 0 1-.78.42L9 12.4a.5.5 0 0 1 0-.8l8.22-5.82a.5.5 0 0 1 .78.42Z" /></Svg>;
export const IconSkipForward = (p: IconProps) => <Svg {...p}><path d="M18 5.5v13M6 6.2v11.6a.5.5 0 0 0 .78.42L15 12.4a.5.5 0 0 0 0-.8L6.78 5.78a.5.5 0 0 0-.78.42Z" /></Svg>;
export const IconToStart = (p: IconProps) => <Svg {...p}><path d="M5 5v14M16.5 6.5v11L8.5 12l8-5.5Z" /></Svg>;

export const IconStar = (p: IconProps) => <Svg {...p}><path d="M12 3.6l2.55 5.17 5.7.83-4.12 4.02.97 5.68L12 16.6l-5.1 2.7.97-5.68-4.12-4.02 5.7-.83L12 3.6Z" /></Svg>;

export const IconHome = (p: IconProps) => (
  <Svg {...p}><path d="M4 10.5 12 3.5l8 7" /><path d="M6.2 8.5V19a1 1 0 0 0 1 1h9.6a1 1 0 0 0 1-1V8.5" /><path d="M10 20v-5.5h4V20" /></Svg>
);

export const IconLayout = (p: IconProps) => (
  <Svg {...p}><rect x="3.5" y="4.5" width="17" height="15" rx="2.2" /><path d="M3.5 10h17M11 10v9.5" /></Svg>
);

export const IconClock = (p: IconProps) => (
  <Svg {...p}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></Svg>
);

export const IconTrash = (p: IconProps) => (
  <Svg {...p}><path d="M4 6.5h16M9.5 6.5V4.5h5v2M6.5 6.5l.8 12.5a1 1 0 0 0 1 .95h7.4a1 1 0 0 0 1-.95l.8-12.5" /><path d="M10 10.5v5M14 10.5v5" /></Svg>
);

export const IconCopy = (p: IconProps) => (
  <Svg {...p}><rect x="8.5" y="8.5" width="11" height="11" rx="2" /><path d="M15.5 8.5v-3A1.5 1.5 0 0 0 14 4H5.5A1.5 1.5 0 0 0 4 5.5V14a1.5 1.5 0 0 0 1.5 1.5h3" /></Svg>
);

export const IconPencil = (p: IconProps) => (
  <Svg {...p}><path d="M4 20h4l11-11-4-4L4 16v4Z" /><path d="m13.5 6.5 4 4" /></Svg>
);

export const IconFilm = (p: IconProps) => (
  <Svg {...p} size={p.size ?? 26}><rect x="3" y="4.5" width="18" height="15" rx="2.5" /><path d="M7.5 4.5v15M16.5 4.5v15M3 9h4.5M3 15h4.5M16.5 9H21M16.5 15H21" /></Svg>
);
