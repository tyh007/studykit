import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

function source(path: string): string {
  return readFileSync(new URL(path, import.meta.url), 'utf8');
}

describe('WP-11 route chunk architecture', () => {
  it('keeps heavy legacy editors behind dynamic imports', () => {
    const app = source('../../App.tsx');
    for (const moduleName of [
      'PDFViewer',
      'NoteEditor',
      'ExportDialog',
    ]) {
      expect(app).toContain(`React.lazy(() => import('./components/`);
      expect(app).not.toMatch(new RegExp(`import\\s+${moduleName}\\s+from`));
    }
    // v0.5 P7b: the old literature hub is gone from the v0.3 interface.
    expect(app).not.toContain('components/literature/');
  });

  it('splits Study and Research surfaces without feature barrels', () => {
    const study = source('./studyRouter.tsx');
    const research = source('./researchRouter.tsx');
    expect(study).not.toContain("from '../../features/study'");
    expect(research).not.toContain("from '../../features/research'");
    // v0.6 removed the old canvas (React Flow) from both routers.
    // v0.6 S1 adds the courses list, a course's board and older courses and bringing an old course across (7).
    expect(study.match(/React\.lazy/g)?.length).toBe(7);
    // WP-11R2: the unified `Sources` surface is a
    // thin lazy wrapper that composes Library +
    // Discovery (both still lazy). The wrapper
    // itself is one more lazy chunk (11 total). v0.5 adds the
    // ResearchWorkbench as one more lazy chunk (12 total); v0.6 drops
    // the old canvas (11). W6 swaps the workbench for ProjectView (still 11).
    expect(research.match(/React\.lazy/g)?.length).toBe(11);
  });

  it('does not reintroduce the App ↔ V04Shell cycle', () => {
    expect(source('./V04Shell.tsx')).not.toContain("from '../../App'");
  });
});
