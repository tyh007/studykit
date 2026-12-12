/**
 * StudyKit icon set: "Ink & Point" (墨线与点).
 * The single source of every interface icon. The React components in
 * `Icons.tsx` only wrap this data; the gallery and the rule test read it.
 *
 * Rules (studykit_design_language_cn.md §6):
 *  - 24 grid, drawn inside 3–21; one stroke weight (1.5, non-scaling),
 *    round caps and joins; no fills, gradients or letters.
 *  - Straight lines are horizontal, vertical or 45°; curves are circular
 *    arcs.
 *  - Containers (circle, box, bubble, page) leave a small opening at the
 *    top right, like a pen lifting.
 *  - At most one solid dot per icon, "the point". It takes `--i-dot`.
 *
 * Exception: the rich-text toolbar keeps letterforms (H1–H3, B, I, U, S,
 * Σ and the numbered list), drawn with the same single stroke. They are
 * listed in `LETTERFORM_ICONS`; the rule test lets only them use curves
 * and slants.
 */

export type IconShape =
  | { readonly p: string }
  | { readonly c: readonly [cx: number, cy: number, r: number] }
  | { readonly rect: readonly [x: number, y: number, w: number, h: number, rx: number] }
  | { readonly dot: readonly [cx: number, cy: number, r: number] };

// ---- shared forms ----
const RING = 'M19.25 8.62A8 8 0 1 1 16 5.07'; // open circle, r 8
const BOX = 'M15 4.5H7A2.5 2.5 0 0 0 4.5 7V17A2.5 2.5 0 0 0 7 19.5H17A2.5 2.5 0 0 0 19.5 17V9';
const BUBBLE = 'M16.5 4.5H7A2.5 2.5 0 0 0 4.5 7V13.5A2.5 2.5 0 0 0 7 16H8V19.5L11.5 16H17A2.5 2.5 0 0 0 19.5 13.5V8.5';
const PAGE = 'M13.5 3.5H7.5A2 2 0 0 0 5.5 5.5V18.5A2 2 0 0 0 7.5 20.5H16.5A2 2 0 0 0 18.5 18.5V8.5';
const TRAY = 'M4.5 14V17.5A2 2 0 0 0 6.5 19.5H17.5A2 2 0 0 0 19.5 17.5V14';
const TICK = 'M8.5 12.5L11 15L16 10';
const LENS = { c: [10.5, 10.5, 6] } as const;
const PEN = 'M8.5 18.5H5.5V15.5L15.5 5.5L18.5 8.5ZM13.5 7.5L16.5 10.5';
const BOOK = 'M12 7V19.5M12 7A9 9 0 0 0 4 5.5V18A9 9 0 0 1 12 19.5M12 7A9 9 0 0 1 20 5.5V18A9 9 0 0 0 12 19.5';
const DIAMOND = 'M14.5 6L20.5 12L12 20.5L3.5 12L12 3.5'; // open at the top right
const CORNERS = 'M4 9V6A2 2 0 0 1 6 4H9M15 4H18A2 2 0 0 1 20 6V9M20 15V18A2 2 0 0 1 18 20H15M9 20H6A2 2 0 0 1 4 18V15';
/** Four-point star of circular arcs, centred on (x, y) with half-width h. */
const star = (x: number, y: number, h: number): string =>
  `M${x} ${y - h}A${h} ${h} 0 0 0 ${x + h} ${y}A${h} ${h} 0 0 0 ${x} ${y + h}A${h} ${h} 0 0 0 ${x - h} ${y}A${h} ${h} 0 0 0 ${x} ${y - h}Z`;

const p = (d: string): IconShape => ({ p: d });
const dot = (cx: number, cy: number, r = 1.5): IconShape => ({ dot: [cx, cy, r] });
const circle = (cx: number, cy: number, r: number): IconShape => ({ c: [cx, cy, r] });

export const ICONS = {
  // ---- board objects (W2 onwards) ----
  idea: [p('M12 3.5V6M5.6 6.1L7.3 7.8M18.4 6.1L16.7 7.8M3.5 13H6M18 13H20.5'), dot(12, 13, 2.25)],
  question: [p(RING), p('M9.75 9.75A2.25 2.25 0 1 1 12 12V13.5'), dot(12, 16.25, 1.1)],
  point: [p('M5.5 19.5H18.5M12 19.5V12.5'), dot(12, 8.5, 2.75)],
  source: [p(PAGE), p('M9 11.5H15M9 15H13')],
  excerpt: [circle(8.5, 10, 1.75), circle(15.5, 10, 1.75), p('M10.25 10A6.5 6.5 0 0 1 7 16M17.25 10A6.5 6.5 0 0 1 14 16')],
  decision: [p(RING), p(TICK)],
  task: [p(BOX)],
  taskDone: [p(BOX), p(TICK)],
  quoteCard: [p(BUBBLE), p('M8.5 10.25H15.5')],
  ai: [p(star(12, 12, 8.5))],

  // ---- conversation and facilitator ----
  chat: [p(BUBBLE)],
  digest: [p(RING), p('M12 8.5L15.5 12L12 15.5L8.5 12Z')],
  focus: [p(RING), dot(12, 12, 2.25)],
  drift: [p('M3.5 18.5H20.5M6.5 18.5A11 11 0 0 1 17.5 7.5M14.5 4.5L17.5 7.5L14.5 10.5')],
  gap: [p(DIAMOND), p('M12 8.5V12.5'), dot(12, 15.5, 1.1)],
  park: [p('M8.5 4.5H15.5M10 4.5V9.5L7 12.5V14H17V12.5L14 9.5V4.5M12 14V20')],
  people: [p('M3.5 19.5A5.5 5.5 0 0 1 14.5 19.5M13.7 6.3A2.75 2.75 0 1 1 15.7 11M16.5 14A4.5 4.5 0 0 1 20.5 18.5'), circle(9, 9, 3)],
  // Two positions meeting: a disagreement.
  dispute: [p('M3.5 8.5H10M7.5 6L10 8.5L7.5 11M20.5 15.5H14M16.5 13L14 15.5L16.5 18'), dot(12, 12)],
  skill: [p('M4.5 19.5L19.5 4.5M14 18.5H19.5'), dot(7.5, 7.5)],
  log: [p(PAGE), p('M9 11H15M9 14.5H15M9 18H12')],

  // ---- shell and navigation ----
  sidebar: [p(BOX), p('M9.5 4.5V19.5')],
  board: [{ rect: [4, 4, 7, 7, 2] }, { rect: [13, 4, 7, 7, 2] }, { rect: [4, 13, 7, 7, 2] }, dot(16.5, 16.5, 1.75)],
  group: [p(BOX), p('M7.5 7.5H11.5'), { rect: [7.5, 10.5, 4, 5.5, 1] }, { rect: [13, 10.5, 4, 5.5, 1] }],
  outline: [p('M4.5 7H6.5M10 7H19.5M8 12H10M13.5 12H19.5M8 17H10M13.5 17H17.5')],
  sources: [p('M14 6.5H7A2 2 0 0 0 5 8.5V18.5A2 2 0 0 0 7 20.5H14A2 2 0 0 0 16 18.5V10M9 3.5H17A2 2 0 0 1 19 5.5V15.5')],
  read: [p(BOOK)],
  globe: [p(RING), p('M3.5 12H20.5M12 4A12 12 0 0 1 12 20A12 12 0 0 1 12 4')],
  graph: [circle(6, 6, 2), circle(18, 6, 2), circle(12, 18, 2), p('M7.4 7.4L12 12M16.6 7.4L12 12M12 12V16'), dot(12, 12)],
  mindMap: [p('M7.5 12H11M11 6.5V17.5M11 6.5H19.5M11 12H19.5M11 17.5H19.5'), dot(5.5, 12, 2)],
  lecture: [p('M4.5 5H19.5M5.5 5V14.5H18.5V5M12 14.5V19.5M9 19.5H15')],
  search: [LENS, p('M15 15L19.5 19.5')],
  zoomIn: [LENS, p('M15 15L19.5 19.5M8 10.5H13M10.5 8V13')],
  zoomOut: [LENS, p('M15 15L19.5 19.5M8 10.5H13')],
  fit: [p(CORNERS), dot(12, 12)],
  maximize: [p(CORNERS)],
  settings: [p('M4.5 7H8M11.5 7H19.5M4.5 12H13M16.5 12H19.5M4.5 17H6.5M10 17H19.5'), circle(9.75, 7, 1.75), circle(14.75, 12, 1.75), circle(8.25, 17, 1.75)],
  more: [circle(6, 12, 0.75), circle(12, 12, 0.75), circle(18, 12, 0.75)],
  drag: [p('M6 9.5H18M6 14.5H18')],
  sun: [circle(12, 12, 3.75), p('M12 3.5V5M12 19V20.5M3.5 12H5M19 12H20.5M6 6L7.05 7.05M16.95 16.95L18 18M6 18L7.05 16.95M16.95 7.05L18 6')],
  moon: [p('M19.5 14.3A8 8 0 1 1 9.7 4.5A6.3 6.3 0 0 0 19.5 14.3Z')],
  system: [p('M15 4.5H5.5A2 2 0 0 0 3.5 6.5V14.5A2 2 0 0 0 5.5 16.5H18.5A2 2 0 0 0 20.5 14.5V8M12 16.5V19.5M8.5 19.5H15.5')],
  keyboard: [p('M16 6.5H5.5A2 2 0 0 0 3.5 8.5V15.5A2 2 0 0 0 5.5 17.5H18.5A2 2 0 0 0 20.5 15.5V9M7 10.5H7.01M10.5 10.5H10.51M14 10.5H14.01M17 10.5H17.01M8.5 14H15.5')],

  // ---- actions ----
  add: [p('M12 6V18M6 12H18')],
  close: [p('M7 7L17 17M17 7L7 17')],
  check: [p('M5 12L10 17L19 8')],
  remove: [p(RING), p('M8.5 12H15.5')],
  send: [p('M12 19V5.5M6.5 11L12 5.5L17.5 11')],
  arrowUp: [p('M12 19V5.5M6.5 11L12 5.5L17.5 11')],
  arrowDown: [p('M12 5V18.5M6.5 13L12 18.5L17.5 13')],
  arrowLeft: [p('M19 12H5.5M11 6.5L5.5 12L11 17.5')],
  chevronUp: [p('M7 14L12 9L17 14')],
  chevronDown: [p('M7 10L12 15L17 10')],
  chevronLeft: [p('M14.5 6L8.5 12L14.5 18')],
  chevronRight: [p('M10 7L15 12L10 17')],
  undo: [p('M9 14L4.5 9.5L9 5M4.5 9.5H14A5.5 5.5 0 0 1 14 20.5H11')],
  redo: [p('M15 14L19.5 9.5L15 5M19.5 9.5H10A5.5 5.5 0 0 0 10 20.5H13')],
  restore: [p('M4.5 12A7.5 7.5 0 1 0 6.7 6.7M6.7 3.2V6.7H10.2M12 8.5V12L14.5 14.5')],
  sync: [p('M19 12A7 7 0 0 0 5 12M3 10L5 12L7 10M5 12A7 7 0 0 0 19 12M17 14L19 12L21 14')],
  import: [p('M12 15V4.5M8 8.5L12 4.5L16 8.5'), p(TRAY)],
  upload: [p('M12 15V4.5M8 8.5L12 4.5L16 8.5'), p(TRAY)],
  save: [p('M12 4.5V15M8 11L12 15L16 11'), p(TRAY)],
  export: [p('M9 4.5H6.5A2 2 0 0 0 4.5 6.5V17.5A2 2 0 0 0 6.5 19.5H9M9 12H19.5M15.5 8L19.5 12L15.5 16')],
  externalLink: [p('M13.5 4.5H7A2.5 2.5 0 0 0 4.5 7V17A2.5 2.5 0 0 0 7 19.5H17A2.5 2.5 0 0 0 19.5 17V10.5M11 13L19.5 4.5M14.5 4.5H19.5V9.5')],
  rename: [p(PEN), p('M13 19.5H19.5')],
  pen: [p(PEN)],
  copy: [p('M13 8.5H6.5A2 2 0 0 0 4.5 10.5V17.5A2 2 0 0 0 6.5 19.5H13.5A2 2 0 0 0 15.5 17.5V11M8.5 4.5H17.5A2 2 0 0 1 19.5 6.5V15.5')],
  trash: [p('M4.5 7H19.5M9.5 7V5.5A1 1 0 0 1 10.5 4.5H13.5A1 1 0 0 1 14.5 5.5V7M6.5 7V18.5A2 2 0 0 0 8.5 20.5H15.5A2 2 0 0 0 17.5 18.5V7M10 11V16.5M14 11V16.5')],
  trashFull: [p('M4.5 7H19.5M9.5 7V5.5A1 1 0 0 1 10.5 4.5H13.5A1 1 0 0 1 14.5 5.5V7M6.5 7V18.5A2 2 0 0 0 8.5 20.5H15.5A2 2 0 0 0 17.5 18.5V7'), dot(12, 14, 1.75)],
  link: [p('M10.5 13.5L13.5 10.5M8.5 11L6.5 13A3.18 3.18 0 0 0 11 17.5L13 15.5M11 8.5L13 6.5A3.18 3.18 0 0 1 17.5 11L15.5 13')],
  unlink: [p('M8.5 11L6.5 13A3.18 3.18 0 0 0 11 17.5L13 15.5M11 8.5L13 6.5A3.18 3.18 0 0 1 17.5 11L15.5 13M4.5 4.5L6.5 6.5M17.5 17.5L19.5 19.5')],

  // ---- status ----
  pending: [p(RING), p('M12 8V12L14.5 14.5')],
  error: [p(RING), p('M12 8V12.5'), dot(12, 15.75, 1.1)],
  warning: [p(DIAMOND), p('M12 8.5V12.5'), dot(12, 15.5, 1.1)],
  offline: [p(RING), p('M6.5 17.5L17.5 6.5')],
  star: [p(star(12, 12, 8.5))],
  spark: [p(star(10.5, 13.5, 6.5)), dot(18, 5.5, 1.25)],

  // ---- study content ----
  notes: [p(PAGE), p('M9 10H15M9 13.5H15M9 17H13')],
  annotation: [p(BUBBLE), p('M8.5 9.5H15.5M8.5 12.5H12.5')],
  cite: [circle(8.5, 10, 1.75), circle(15.5, 10, 1.75), p('M10.25 10A6.5 6.5 0 0 1 7 16M17.25 10A6.5 6.5 0 0 1 14 16')],
  pdf: [p(PAGE), p('M13.5 3.5V8.5H18.5M9 13H15M9 16.5H13')],
  uploadFile: [p(PAGE), p('M12 17.5V11.5M9.5 14L12 11.5L14.5 14')],
  literature: [p('M14 6.5H7A2 2 0 0 0 5 8.5V18.5A2 2 0 0 0 7 20.5H14A2 2 0 0 0 16 18.5V10M9 3.5H17A2 2 0 0 1 19 5.5V15.5')],
  readingList: [p(BOOK)],
  modules: [{ rect: [4, 4, 7, 7, 2] }, { rect: [13, 4, 7, 7, 2] }, { rect: [4, 13, 7, 7, 2] }, { rect: [13, 13, 7, 7, 2] }],
  flashcard: [p(BOX), p('M4.5 12H19.5')],
  code: [p('M8.5 7.5L4 12L8.5 16.5M15.5 7.5L20 12L15.5 16.5')],
  lightbulb: [p('M12 3.5V6M5.6 6.1L7.3 7.8M18.4 6.1L16.7 7.8M3.5 13H6M18 13H20.5'), dot(12, 13, 2.25)],
  brain: [p('M12 6V18M12 6A3 3 0 0 0 6.5 8.5A3 3 0 0 0 6.5 15.5A3 3 0 0 0 12 18M12 6A3 3 0 0 1 17.5 8.5A3 3 0 0 1 17.5 15.5A3 3 0 0 1 12 18')],
  highlight: [p('M7 17V13L14.5 5.5L18.5 9.5L11 17ZM4.5 20H19.5')],
  highlightClear: [p('M8.5 18.5L4.5 14.5L13.5 5.5L19.5 11.5L12.5 18.5ZM9 10L15 16M12.5 18.5H19.5')],
  bookmark: [p('M14.5 4.5H7V19.5L12 14.5L17 19.5V7')],
  cornell: [p(BOX), p('M9.5 4.5V15M4.5 15H19.5')],
  image: [p(BOX), p('M5 18.5L10 13.5L15 18.5M13.5 17L16 14.5L19 17.5'), dot(9, 8.5)],
  bulletList: [circle(5.5, 7, 0.75), circle(5.5, 12, 0.75), circle(5.5, 17, 0.75), p('M9.5 7H19.5M9.5 12H19.5M9.5 17H19.5')],
  quote: [p('M5.5 5.5V18.5M9.5 8H19.5M9.5 12H19.5M9.5 16H16')],
  equation: [p('M5 8.5H10M7.5 6V11M14 8.5H19M5 15.5H10M14 14H19M14 17H19')],

  // ---- rich-text letterforms (see LETTERFORM_ICONS) ----
  h1: [p('M4.5 6V18M11.5 6V18M4.5 12H11.5M17 9.5L19 7.5V18')],
  h2: [p('M4.5 6V18M11.5 6V18M4.5 12H11.5M15.5 9.25A2.25 2.25 0 0 1 20 9.25C20 12 15.5 14.5 15.5 18H20')],
  h3: [p('M4.5 6V18M11.5 6V18M4.5 12H11.5M15.5 7.5H19.5L17 11A2.75 2.75 0 1 1 15.5 16.5')],
  bold: [p('M7 5.5H12.5A3.25 3.25 0 0 1 12.5 12H7ZM7 12H13.5A3.25 3.25 0 0 1 13.5 18.5H7Z')],
  italic: [p('M10 5.5H17M7 18.5H14M13.5 5.5L10.5 18.5')],
  underline: [p('M7.5 5V11A4.5 4.5 0 0 0 16.5 11V5M6 19.5H18')],
  strike: [p('M4.5 12H19.5M16 7.5C15.5 6 14 5.5 12 5.5C9.5 5.5 8 6.75 8 8.5C8 10 9 11 11 12M16 15.5C16 17.5 14.5 18.5 12 18.5C9.5 18.5 8 17.5 8 16')],
  sigma: [p('M17 6.5V5H7L12.5 12L7 19H17V17.5')],
  orderedList: [p('M10 6H19.5M10 12H19.5M10 18H19.5M4.5 5.25L5.75 4V8M4.5 10.75A1.25 1.25 0 0 1 7 10.75C7 12 4.5 12.75 4.5 14H7M4.5 16H7L5.5 17.5A1.25 1.25 0 1 1 4.5 19.5')],
} as const satisfies Record<string, readonly IconShape[]>;

export type IconName = keyof typeof ICONS;

export const ICON_NAMES = Object.keys(ICONS) as IconName[];

/** The rich-text toolbar's letterforms: the one place curves and slants are allowed. */
export const LETTERFORM_ICONS: ReadonlySet<IconName> = new Set<IconName>(['h1', 'h2', 'h3', 'bold', 'italic', 'underline', 'strike', 'sigma', 'orderedList']);
