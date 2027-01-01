/** The app's line icons, drawn on a 24-unit grid. Labels stand beside them, never inside. */

const PATHS = {
  home: 'M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z',
  patients:
    'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.3a3.5 3.5 0 0 1 0 6.4M18 14.2a6.5 6.5 0 0 1 3.5 5.8',
  learning: 'M4 19V9M10 19V5M16 19v-7M21 19H3',
  overview: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  inbox: 'M4 13l2.500-8h11L20 13v6H4zM4 13h5l1 2.500h4l1-2.500h5',
  xray: 'M4 4h16v16H4zM8 9v6M12 8v8M16 9v6',
  tooth:
    'M7.5 4C5 4 4 6 4 8c0 2.500 1.500 4 1.800 6.500C6.200 17.500 6.500 20 8 20c1.700 0 1.300-5 4-5s2.300 5 4 5c1.500 0 1.800-2.500 2.200-5.500C18.500 12 20 10.500 20 8c0-2-1-4-3.500-4C14.500 4 13.500 5 12 5S9.500 4 7.500 4z',
  plan: 'M6 4h12v16H6zM9 9h6M9 13h6M9 17h3',
  history: 'M12 7v5l3 2M4 12a8 8 0 1 0 2.500-5.800M4 4v4h4',
  person: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM5 20a7 7 0 0 1 14 0',
  check: 'M5 12.500l4.500 4.500L19 7.500',
  cross: 'M6 6l12 12M18 6L6 18',
  edit: 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3',
  plus: 'M12 5v14M5 12h14',
  invert: 'M12 3.500a8.500 8.500 0 1 0 0 17zM12 3.500a8.500 8.500 0 0 1 0 17',
  reset: 'M5 12a7 7 0 1 1 2 4.900M5 18v-4h4',
  activity: 'M3 12h4l3-7 4 14 3-7h4',
  fold: 'M14 6l-6 6 6 6M19 6v12',
  signOut: 'M10 4H5v16h5M14 8l4 4-4 4M18 12H9',
  arrow: 'M5 12h14M13 6l6 6-6 6',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, className = 'size-5' }: { name: IconName; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
