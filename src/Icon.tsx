const paths = {
  heritage: 'M2 8 12 3l10 5H2Zm2 11h16M2 22h20M6 11v5m4-5v5m4-5v5m4-5v5',
  park: 'm2 19 7-14 5 10 3-6 6 10H2ZM6 11l3 2 3-2',
  archaeology: 'M3 6h18v3H3V6Zm3 3v12h3V9m6 0v12h3V9M2 21h20',
  road: 'M4 20 9 4h6l5 16M9.5 12h5M8 16h8',
  track: 'M4 16c0-5 3.5-9 8-9s8 4 8 9-3.5 5-8 5-8-1-8-5Zm5 0c0-2.2 1.3-4 3-4s3 1.8 3 4-1.3 3-3 3-3-.8-3-3Z',
  insights: 'M3 3v18h18M8 16v-5m5 5V5m5 11V8',
  search: 'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0ZM15 15l6 6',
  filters: 'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm6 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  layers: 'm2 7 10-5 10 5-10 5L2 7Zm0 5 10 5 10-5M2 17l10 5 10-5',
  pin: 'M20 10c0 5-8 12-8 12s-8-7-8-12a8 8 0 1 1 16 0Zm-5 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  target: 'M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0ZM12 1v6m0 10v6M1 12h6m10 0h6M12 12h.01',
  area: 'M4 5a10 10 0 0 1 16 0M3 8a10 10 0 0 0 3 12M21 8a10 10 0 0 1-3 12M9 21.5q3 1 6 0M17 10c0 3-5 8-5 8s-5-5-5-8a5 5 0 0 1 10 0ZM12 10h.01',
  save: 'M5 4a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v17l-7-5-7 5z',
  check: 'm4 12 5 5L20 6',
  food: 'M4 3v6a3 3 0 0 0 6 0V3M7 3v18M19 3c-3 2-4 6-4 10h4m0-10v18',
  bed: 'M2 5v15m20-8v8M2 16h20M11 16V8h7a4 4 0 0 1 4 4M9 11a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  tourism: 'M4 19V9l8-5 8 5v10M9 19v-6h6v6M3 19h18',
  up: 'M12 21V3m-7 7 7-7 7 7',
  down: 'm6 9 6 6 6-6',
  next: 'm9 6 6 6-6 6',
  back: 'M21 12H3m7-7-7 7 7 7',
  close: 'M5 5l14 14M5 19 19 5',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.4M3 12h.4M3 18h.4',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 11v6m0-10v.5',
  warning: 'M10.25 4a2 2 0 0 1 3.5 0l8 14a2 2 0 0 1-1.75 3H4a2 2 0 0 1-1.75-3zM12 10v4m0 3v.1',
  ruler: 'M21.3 8.7 15.3 2.7a1 1 0 0 0-1.4 0L2.7 13.9a1 1 0 0 0 0 1.4l6 6a1 1 0 0 0 1.4 0l11.2-11.2a1 1 0 0 0 0-1.4ZM7.5 10.5l2 2m1.5-5.5 2 2m1.5-5.5 2 2',
  expand: 'M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7',
  compress: 'M4 14h6v6M20 10h-6V4M14 10l7-7M10 14l-7 7',
  undo: 'M3 7v6h6M3 13a9 9 0 1 0 3-6.7L3 9',
  user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z',
  route: 'M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM18 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM6 15V9a4 4 0 0 1 4-4h6M18 9v6a4 4 0 0 1-4 4H8',
  walk: 'M13 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM10 21l2-6 3 2v4m-5-10 2-2 3 2 3-1m-7 1-2 4',
  car: 'M5 17h14M6 17l-1-5 2-5h10l2 5-1 5M7 17v2m10-2v2M7.5 14h.01M16.5 14h.01',
  sync: 'M21 12a9 9 0 0 1-15.5 6.3L3 16m0 5v-5h5M3 12a9 9 0 0 1 15.5-6.3L21 8m0-5v5h-5',
  trash: 'M3 6h18M8 6V4h8v2m-9 0 1 14h8l1-14M10 11v6m4-6v6',
  plus: 'M12 5v14M5 12h14',
  calendar: 'M4 6h16v14H4zM8 3v4m8-4v4M4 10h16',
  external: 'M14 4h6v6M10 14 20 4M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  download: 'M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2',
  offline: 'M2 2l20 20M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 5.1-2.6M15.7 10.9A10 10 0 0 1 19 13M12 20h.01',
  install: 'M12 3v10m0 0-3.5-3.5M12 13l3.5-3.5M5 16h14a2 2 0 0 1 2 2v1a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-1a2 2 0 0 1 2-2Z',
}

export function Icon({ name, size = 20 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  )
}
