// StudyKit icon system: "Ink & Point" (墨线与点).
// Rules (see studykit_design_language_cn.md):
//  · 24 grid, drawn inside 3–21; one stroke weight (1.5 px at every size, non-scaling); round caps and joins.
//  · Lines are horizontal, vertical or 45°; curves are circular arcs. No fills, no letters, no gradients.
//  · Open forms: containers (circle, box, bubble, page) leave a small gap at the top right, like a pen lifting.
//  · At most one solid dot per icon: "the point". It can take a semantic colour via --i-dot.
// Each entry is the inner SVG. `<circle class="pt">` is the dot.
(() => {
  const ring = 'M19.25 8.62A8 8 0 1 1 16 5.07'; // open circle, r 8, gap at the top right
  const box = 'M15 4.5H7A2.5 2.5 0 0 0 4.5 7V17A2.5 2.5 0 0 0 7 19.5H17A2.5 2.5 0 0 0 19.5 17V9'; // open rounded square
  const bubble = 'M16.5 4.5H7A2.5 2.5 0 0 0 4.5 7V13.5A2.5 2.5 0 0 0 7 16H8V19.5L12 16H17A2.5 2.5 0 0 0 19.5 13.5V8.5'; // open speech bubble
  const page = 'M13.5 3.5H7.5A2 2 0 0 0 5.5 5.5V18.5A2 2 0 0 0 7.5 20.5H16.5A2 2 0 0 0 18.5 18.5V8.5'; // page, open folded corner
  const p = (d) => `<path d="${d}"/>`;
  const dot = (cx, cy, r = 1.5) => `<circle class="pt" cx="${cx}" cy="${cy}" r="${r}"/>`;

  const I = {
    // ---- objects on the board ----
    idea: p('M12 3.5V6M5.6 6.1L7.3 7.8M18.4 6.1L16.7 7.8M3.5 13H6M18 13H20.5') + dot(12, 13, 2.25),
    question: p(ring) + p('M9.9 9.9A2.15 2.15 0 1 1 12.9 11.9C12.3 12.2 12 12.7 12 13.4V13.8') + dot(12, 16.4, 1.1),
    point: p('M5.5 19.5H18.5M12 19.5V12.5') + dot(12, 8.5, 2.75),
    source: p(page) + p('M9 11.5H15M9 15H13'),
    excerpt: p('M10.25 10C10.25 13.2 9.1 15.3 6.8 16.6M17.25 10C17.25 13.2 16.1 15.3 13.8 16.6') + '<circle class="pt" cx="8.5" cy="10" r="1.75"/><circle class="pt" cx="15.5" cy="10" r="1.75"/>',
    decision: p(ring) + p('M8.4 12.3L10.9 14.8L15.8 9.6'),
    task: p(box),
    taskDone: p(box) + p('M8.4 12.3L10.9 14.8L15.8 9.6'),
    quote: p(bubble) + p('M8.5 10.3H15.5'),
    ai: p('M12 3.5C12.7 8.3 15.7 11.3 20.5 12C15.7 12.7 12.7 15.7 12 20.5C11.3 15.7 8.3 12.7 3.5 12C8.3 11.3 11.3 8.3 12 3.5Z'),

    // ---- conversation and facilitator ----
    chat: p(bubble),
    digest: p(ring) + p('M15.2 8.8L13.1 13.1L8.8 15.2L10.9 10.9Z'),
    focus: p(ring) + dot(12, 12, 2.25),
    drift: p('M3.5 18.5H20.5M6.5 18.5C10.5 18.5 11.5 11.5 17.5 9') + p('M14.6 7.7L17.5 9L16.3 11.9'),
    gap: p('M13.4 6.9L20.5 19H3.5L12 4.5M12 10V13.5') + dot(12, 16.3, 1.1),
    park: p('M8.5 4.5H15.5M10 4.5V10L7 14H17L14 10V4.5M12 14V20'),
    people: p('M3.5 19.5A5.5 5.5 0 0 1 14.5 19.5M13.7 6.3A2.75 2.75 0 1 1 15.7 11M16.5 14A4.5 4.5 0 0 1 20.5 18.5') + '<circle cx="9" cy="9" r="3"/>',

    // ---- shell and navigation ----
    sources: p('M14 6.5H7A2 2 0 0 0 5 8.5V18.5A2 2 0 0 0 7 20.5H14A2 2 0 0 0 16 18.5V10') + p('M9 3.5H17A2 2 0 0 1 19 5.5V15.5'),
    read: p('M12 7C10 5.6 7.2 5.1 4 5.5V18C7.2 17.6 10 18.1 12 19.5C14 18.1 16.8 17.6 20 18V5.5C16.8 5.1 14 5.6 12 7V19.5'),
    globe: p(ring) + p('M3.5 12H20.5M12 4C9.8 6.2 8.8 9 8.8 12S9.8 17.8 12 20M12 4C14.2 6.2 15.2 9 15.2 12S14.2 17.8 12 20'),
    sun: '<circle cx="12" cy="12" r="3.75"/>' + p('M12 3.5V5M12 19V20.5M3.5 12H5M19 12H20.5M6 6L7.05 7.05M16.95 16.95L18 18M6 18L7.05 16.95M16.95 7.05L18 6'),
    moon: p('M19.5 14.3A8 8 0 1 1 9.7 4.5A6.3 6.3 0 0 0 19.5 14.3Z'),
    board: '<rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/>' + dot(16.5, 16.5, 1.75),
    outline: p('M4.5 7H6.5M10 7H19.5M8 12H10M13.5 12H19.5M8 17H10M13.5 17H17.5'),
    fit: p('M4 9V6A2 2 0 0 1 6 4H9M15 4H18A2 2 0 0 1 20 6V9M20 15V18A2 2 0 0 1 18 20H15M9 20H6A2 2 0 0 1 4 18V15') + dot(12, 12, 1.5),
    add: p('M12 6V18M6 12H18'),
    import: p('M12 15V4.5M8 8.5L12 4.5L16 8.5M4.5 14V17.5A2 2 0 0 0 6.5 19.5H17.5A2 2 0 0 0 19.5 17.5V14'),
    send: p('M12 19V5.5M6.5 11L12 5.5L17.5 11'),
    close: p('M7 7L17 17M17 7L7 17'),
    check: p('M5 12.5L10 17.5L19 7'),
    remove: p(ring) + p('M8.5 12H15.5'),
    undo: p('M9 14L4.5 9.5L9 5M4.5 9.5H14A5.5 5.5 0 0 1 14 20.5H11'),
    back: p('M14.5 6L8.5 12L14.5 18'),
    chevDown: p('M7 10L12 15L17 10'),
    chevUp: p('M7 14L12 9L17 14'),
    chevRight: p('M10 7L15 12L10 17'),
    skill: p('M4.5 19.5L19.5 4.5') + dot(7.5, 7.5, 1.5) + p('M14 18.5H19.5'),
    log: p(page) + p('M9 11H15M9 14.5H15M9 18H12'),
  };

  window.W0_ICONS = I;
  window.ic = (name, cls = '') => `<svg class="i${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${I[name] || ''}</svg>`;
})();
