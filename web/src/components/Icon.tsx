import type { ReactNode } from 'react';

/** Line icons from the mockup's symbol sheet (16px grid, 1.5 stroke). */
const PATHS: Record<string, ReactNode> = {
  grid: (
    <>
      <rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" />
      <rect x="9" y="2.5" width="4.5" height="4.5" rx="1" />
      <rect x="2.5" y="9" width="4.5" height="4.5" rx="1" />
      <rect x="9" y="9" width="4.5" height="4.5" rx="1" />
    </>
  ),
  x: <path d="M4 4l8 8M12 4l-8 8" />,
  plus: <path d="M8 3v10M3 8h10" />,
  minus: <path d="M3 8h10" />,
  fit: <path d="M3 6V3h3M10 3h3v3M13 10v3h-3M6 13H3v-3" />,
  sliders: (
    <>
      <path d="M2.5 5h11M2.5 11h11" />
      <circle cx="6" cy="5" r="1.6" fill="var(--panel)" />
      <circle cx="10.5" cy="11" r="1.6" fill="var(--panel)" />
    </>
  ),
  external: (
    <>
      <path d="M7 3H4.5A1.5 1.5 0 0 0 3 4.5v7A1.5 1.5 0 0 0 4.5 13h7a1.5 1.5 0 0 0 1.5-1.5V9" />
      <path d="M9.5 3H13v3.5M13 3L7.5 8.5" />
    </>
  ),
  chev: <path d="M6 4l4 4-4 4" />,
  up: <path d="M8 13V3M4 7l4-4 4 4" />,
  up2: <path d="M4 10l4-4 4 4" />,
  down: <path d="M8 3v10M4 9l4 4 4-4" />,
  stop: <rect x="4.5" y="4.5" width="7" height="7" rx="1.2" />,
  pause: <path d="M5.5 3.5v9M10.5 3.5v9" />,
  play: <path d="M5.5 3.5l7 4.5-7 4.5z" />,
  check: <path d="M3.5 8.5l3 3 6-7" />,
  person: (
    <>
      <circle cx="8" cy="5.5" r="2.5" />
      <path d="M3 13.5c.5-3 2.5-4 5-4s4.5 1 5 4" />
    </>
  ),
};

export type IconName = keyof typeof PATHS;

export function Icon({ name, className = '' }: { name: IconName; className?: string }) {
  return (
    <svg className={`ico ${className}`.trim()} viewBox="0 0 16 16" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}
