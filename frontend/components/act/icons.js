import React from 'react';

const P = {
  board: 'M4 4h6v16H4zM14 4h6v10h-6z',
  gantt: 'M4 6h9M4 12h13M4 18h6',
  bug: 'M12 8a4 4 0 0 1 4 4v3a4 4 0 0 1-8 0v-3a4 4 0 0 1 4-4zM12 4v3M5 10H3M21 10h-2M5 18H3M21 18h-2',
  back: 'M15 5l-7 7 7 7',
  arrowR: 'M9 5l7 7-7 7',
  plus: 'M12 5v14M5 12h14',
  check: 'M5 12l5 5L20 6',
  x: 'M6 6l12 12M18 6L6 18',
  clock: 'M12 7v5l3 2M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18z',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c0-4 4-6 8-6s8 2 8 6',
  link: 'M9 15l6-6M10 6l1-1a4 4 0 0 1 6 6l-1 1M14 18l-1 1a4 4 0 0 1-6-6l1-1',
  flag: 'M5 3v18M5 4h12l-2 4 2 4H5',
  dot: 'M12 12m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
  branch: 'M7 4v12a3 3 0 0 0 3 3h4M7 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM17 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM17 9v2a3 3 0 0 1-3 3',
  shield: 'M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6l7-3z',
  spark: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z',
  comment: 'M4 5h16v11H9l-4 4z',
  trash: 'M5 7h14M9 7V5h6v2M7 7l1 13h8l1-13',
  chevron: 'M9 6l6 6-6 6',
  warn: 'M12 4l9 16H3l9-16zM12 10v4M12 17v.5',
  funnel: 'M4 5h16l-6 7v6l-4 2v-8L4 5z',
  rings: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2',
  calendar: 'M4 6h16v15H4zM4 10h16M8 3v4M16 3v4',
  rocket: 'M5 19c1-3 3-5 6-6M14 5c4 0 5 4 5 5-3 1-5 3-6 6-2-1-4-3-5-5 3-1 5-3 6-6zM9 15l-3 3',
  edit: 'M4 20h4l11-11-4-4L4 16zM14 5l4 4',
  file: 'M7 3h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM14 3v4h4M9 13h6M9 16h6',
  layers: 'M12 4l8 4-8 4-8-4 8-4zM4 12l8 4 8-4M4 16l8 4 8-4',
  star: 'M12 4.5 14.2 9l5 .6-3.6 3.4.9 4.9L12 15.6 7.5 17.9l.9-4.9L4.8 9.6l5-.6z',
  commit: 'M3 12h6M15 12h6M12 12m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
  pr: 'M6 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM6 8v8M6 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM18 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 8v6a4 4 0 0 1-4 4h-3M13 15l-2 3 2 3',
  merge: 'M6 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM6 8v8M6 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM18 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 8v3a4 4 0 0 1-4 4H6',
  build: 'M12 3v3M12 18v3M3 12h3M18 12h3M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  external: 'M14 4h6v6M20 4l-8 8M18 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5',
  plusbranch: 'M6 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM6 8v12M17 5h5M19.5 2.5v5M17 12a3 3 0 0 1-3 3H6',
  caret: 'M6 9l6 6 6-6',
};

export function Ic({ k, size = 16, fill = false, style, className }) {
  const d = P[k] || P.dot;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} style={style} aria-hidden="true"
      fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'}
      strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}

export default Ic;
