/**
 * Interface files that have moved to the string table must stay there:
 * no visible text written into the code, and no emoji (v0.6 plan §3.5,
 * W1 acceptance: "no hard-coded text, no emoji").
 *
 * Add a file to MIGRATED once its strings go through `t()`. The check
 * reads each file's syntax tree and flags, with file and line:
 *   - JSX text containing letters;
 *   - a string written straight into a visible attribute
 *     (aria-label, title, placeholder, alt, label …);
 *   - a string a JSX expression would display, e.g. {ok ? 'Yes' : 'No'};
 *   - any emoji anywhere in the file.
 * Strings that are only compared or passed to functions (including
 * `t('key')`) are fine. It cannot see text built in plain constants
 * outside JSX; reviews still catch those.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import ts from 'typescript';

const MIGRATED = [
  'src/features/research/WorkDetailsForm.tsx',
  'src/features/research/ResearchHome.tsx',
  'src/features/research/LegacyLiteratureImport.tsx',
  'src/features/research/ProjectHome.tsx',
  'src/features/research/Sources.tsx',
  'src/features/research/Library.tsx',
  'src/features/research/Discovery.tsx',
  'src/features/settings/AiSettingsPanel.tsx',
  'src/app/v04/AiSettingsButton.tsx',
  'src/features/study/UnderstandDrawer.tsx',
  'src/features/study/StudyHome.tsx',
  'src/features/study/CourseHome.tsx',
  'src/features/study/ReviewWorkspace.tsx',
  'src/features/study/LectureFocusAdapter.tsx',
  'src/App.tsx',
  'src/components/SidebarContent.tsx',
  'src/components/NoteEditor.tsx',
  'src/components/ExportDialog.tsx',
  'src/components/CitationPicker.tsx',
  'src/components/CornellPanel.tsx',
  'src/components/PDFViewer.tsx',
  'src/components/AnnotationLayer.tsx',
  'src/components/EquationNode.tsx',
  'src/components/LegacyHubNotice.tsx',
  'src/features/collaboration/PublishScratchDialog.tsx',
  'src/app/v04/QuickCapturePanel.tsx',
  'src/app/v04/CapabilityNotice.tsx',
  'src/features/ai/ui/IntentCapsule.tsx',
  'src/features/research/ResearchReader.tsx',
  'src/features/research/EvidenceWorkspace.tsx',
  'src/features/research/project-home/HypothesisSection.tsx',
  'src/features/research/project-home/LineageColumns.tsx',
  'src/features/research/project-home/LivingBriefCard.tsx',
  'src/features/research/project-home/MilestonesSection.tsx',
  'src/features/research/project-home/OpenQuestionsSection.tsx',
  'src/features/research/project-home/QuickActionsRow.tsx',
  'src/features/research/project-home/RisksSection.tsx',
  'src/features/research/project-home/StatusGrid.tsx',
  'src/features/research/project-home/TasksSection.tsx',
  'src/features/research/reader/PdfViewer.tsx',
  'src/features/research/reader/PageHighlights.tsx',
  'src/features/research/DesignWorkspace.tsx',
  'src/features/research/TaskDetail.tsx',
  'src/features/research/OutputWorkspace.tsx',
  'src/features/research/ArgumentEditor.tsx',
  'src/features/research/AgentAccessView.tsx',
  'src/features/research/ProvenanceReportView.tsx',
  'src/features/research/thinkingCollab.tsx',
  'src/features/research/design-workspace/DecisionEditor.tsx',
  'src/features/research/design-workspace/DecisionsRail.tsx',
  'src/features/research/design-workspace/DesignSectionCard.tsx',
  'src/features/research/design-workspace/TaskFromDecisionForm.tsx',
  'src/features/research/output/OutputAiDraftPanel.tsx',
  'src/features/research/task-detail/TaskBlockerCard.tsx',
  'src/features/research/task-detail/TaskBlockerForm.tsx',
  'src/features/research/task-detail/TaskCompletionCard.tsx',
  'src/features/research/task-detail/TaskCompletionForm.tsx',
  'src/features/research/task-detail/TaskDependencyList.tsx',
  'src/features/research/task-detail/TaskHeader.tsx',
  'src/features/research/task-detail/TaskSourceRefCard.tsx',
  'src/features/research/task-detail/TaskStatusActions.tsx',
  'src/features/research/task-detail/TaskWhyCard.tsx',
  'src/features/collaboration/CollaborationPanel.tsx',
  'src/app/LanguageSwitcher.tsx',
  'src/app/ThemeSwitcher.tsx',
  'src/app/v04/V04Shell.tsx',
  'src/app/v04/ModeSwitch.tsx',
  'src/app/v04/WorkspaceSidebar.tsx',
  'src/app/v04/HeaderAddMenu.tsx',
  'src/app/v04/HeaderAskButton.tsx',
  'src/app/v04/BackupButton.tsx',
  'src/app/v04/BoardEditor.tsx',
  'src/app/v04/ProjectView.tsx',
  'src/app/v04/MemoryViews.tsx',
  'src/features/memory/MemoryPage.tsx',
  'src/features/memory/SkillsPage.tsx',
  'src/features/board/BoardView.tsx',
  'src/features/board/BoardCard.tsx',
  'src/features/board/ObjectCardBody.tsx',
  'src/features/board/SourcesDrawer.tsx',
  'src/features/board/CommandPalette.tsx',
  'src/features/board/BoardOutline.tsx',
  'src/features/board/BoardGroupFrame.tsx',
  'src/features/board/RelationChooser.tsx',
  'src/features/board/BoardGapsPanel.tsx',
  'src/features/board/DisagreementReader.tsx',
  'src/features/board/SnapshotCompare.tsx',
  'src/features/conversation/ConversationPanel.tsx',
  'src/features/conversation/SkillMenu.tsx',
  'src/features/conversation/DiscussionStatus.tsx',
  'src/features/writing/DraftWriter.tsx',
  'src/app/v04/BoardWriter.tsx',
  'src/app/v04/ConversationAside.tsx',
  'src/app/v04/ConversationToggle.tsx',
  'src/shared/layout/PaneSeparator.tsx',
  'src/features/research/reader/CardReader.tsx',
];

const TEXT_ATTRIBUTES = new Set([
  'aria-label', 'aria-description', 'aria-placeholder', 'aria-roledescription', 'aria-valuetext',
  'title', 'placeholder', 'alt', 'label',
]);
const HAS_WORDS = /[A-Za-z㐀-鿿]/;
const EMOJI = /\p{Extended_Pictographic}/u;

/** The string literals an expression would actually show. */
function shownLiterals(node: ts.Expression): ts.Node[] {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) {
    return [node];
  }
  if (ts.isParenthesizedExpression(node)) return shownLiterals(node.expression);
  if (ts.isConditionalExpression(node)) return [...shownLiterals(node.whenTrue), ...shownLiterals(node.whenFalse)];
  if (ts.isBinaryExpression(node)) {
    const op = node.operatorToken.kind;
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) return shownLiterals(node.right);
    if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) {
      return [...shownLiterals(node.left), ...shownLiterals(node.right)];
    }
    if (op === ts.SyntaxKind.PlusToken) return [...shownLiterals(node.left), ...shownLiterals(node.right)];
  }
  return [];
}

function literalText(node: ts.Node, source: ts.SourceFile): string {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) {
    return [node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join(' ');
  }
  return node.getText(source);
}

function findHardcodedText(path: string): string[] {
  const code = readFileSync(resolve(__dirname, '../../..', path), 'utf8');
  const source = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const problems: string[] = [];
  const report = (node: ts.Node, what: string, text: string): void => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    problems.push(`${path}:${line + 1} ${what}: ${JSON.stringify(text.trim().slice(0, 60))}`);
  };

  const visit = (node: ts.Node): void => {
    if (ts.isJsxText(node) && HAS_WORDS.test(node.text)) {
      report(node, 'JSX text', node.text);
    } else if (ts.isJsxAttribute(node) && TEXT_ATTRIBUTES.has(node.name.getText(source)) && node.initializer) {
      const init = node.initializer;
      const shown = ts.isStringLiteral(init)
        ? [init]
        : ts.isJsxExpression(init) && init.expression
          ? shownLiterals(init.expression)
          : [];
      for (const lit of shown) {
        const text = literalText(lit, source);
        if (HAS_WORDS.test(text)) report(lit, `${node.name.getText(source)}=`, text);
      }
    } else if (ts.isJsxExpression(node) && node.expression && !ts.isJsxAttribute(node.parent)) {
      for (const lit of shownLiterals(node.expression)) {
        const text = literalText(lit, source);
        if (HAS_WORDS.test(text)) report(lit, 'shown string', text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  code.split('\n').forEach((line, i) => {
    if (EMOJI.test(line)) problems.push(`${path}:${i + 1} emoji: ${JSON.stringify(line.trim().slice(0, 60))}`);
  });
  return problems;
}

describe('i18n — migrated files have no hard-coded text or emoji', () => {
  for (const path of MIGRATED) {
    it(path, () => {
      expect(findHardcodedText(path)).toEqual([]);
    });
  }

  it('the check itself catches each kind of problem', () => {
    const sample = `
      const A = () => <p title="Hello">Plain words{ok ? 'Yes' : t('x')}<b aria-label={\`Hi \${n}\`} /></p>;
      const B = () => <i data-x={state === 'done'}>{t('key')}{n}</i>;
    `;
    const source = ts.createSourceFile('x.tsx', sample, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const found: string[] = [];
    const visit = (node: ts.Node): void => {
      if (ts.isJsxText(node) && HAS_WORDS.test(node.text)) found.push(node.text.trim());
      if (ts.isJsxAttribute(node) && TEXT_ATTRIBUTES.has(node.name.getText(source)) && node.initializer) {
        const init = node.initializer;
        const shown = ts.isStringLiteral(init) ? [init] : ts.isJsxExpression(init) && init.expression ? shownLiterals(init.expression) : [];
        shown.forEach((lit) => found.push(literalText(lit, source).trim()));
      }
      if (ts.isJsxExpression(node) && node.expression && !ts.isJsxAttribute(node.parent)) {
        shownLiterals(node.expression).forEach((lit) => found.push(literalText(lit, source)));
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    expect(found).toEqual(['Hello', 'Plain words', 'Yes', 'Hi']);
    expect(EMOJI.test('Saved ✅')).toBe(true);
    expect(EMOJI.test('Saved · ⌘K …')).toBe(false);
  });
});
