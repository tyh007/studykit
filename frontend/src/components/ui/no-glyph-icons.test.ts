/**
 * Icons come from the Ink & Point set (`components/ui/iconData.ts`), never
 * from characters (design language §6). This reads every non-test source
 * file's syntax tree — JSX text and string literals, not comments — and
 * flags:
 *   - any emoji;
 *   - characters used as icons: ticks, crosses, stars, triangles,
 *     warning signs and arrow glyphs such as ⬆ ↪ ⟳;
 *   - an element whose whole content is a symbol (×, +, −, ↑, ↓ …):
 *     a button pretending to be an icon;
 *   - JSX text that opens with an arrow ("← Project").
 * Typography stays allowed: … · – — and key names such as ⌘ ⇧, and arrows
 * inside prose ("A → B").
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import ts from 'typescript';

const SRC = resolve(__dirname, '../..');
const EMOJI = /\p{Extended_Pictographic}/u;
const ICON_GLYPHS = /[✓✔✗✘✕✖☐☑☒★☆▸▹▾▿▶◀▲▼◂►◄⚠↪↩⟳↻↺⬆⬇⬅➡]/u;
const SYMBOL_ONLY = /^[×+−↑↓←→↔]+$/u;
const LEADING_ARROW = /^[←→↑↓]\s/u;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__test-helpers__' ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test\.|\.d\.ts$/.test(entry.name) ? [path] : [];
  });
}

/** True when this text is all its element shows (not "{a} → {b}"). */
function isWholeContent(node: ts.JsxText): boolean {
  const parent = node.parent;
  if (!ts.isJsxElement(parent)) return false;
  return parent.children.every((child) => child === node || (ts.isJsxText(child) && child.text.trim() === ''));
}

function problems(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: string[] = [];
  const report = (node: ts.Node, why: string, value: string) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    found.push(`${relative(SRC, file)}:${line + 1} ${why}: ${JSON.stringify(value.trim().slice(0, 40))}`);
  };
  const visit = (node: ts.Node) => {
    let value: string | null = null;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) value = node.text;
    else if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) value = node.text;
    else if (ts.isJsxText(node)) value = node.text;
    if (value !== null) {
      if (EMOJI.test(value)) report(node, 'emoji', value);
      else if (ICON_GLYPHS.test(value)) report(node, 'character used as an icon', value);
      if (ts.isJsxText(node)) {
        const shown = value.trim();
        if (SYMBOL_ONLY.test(shown) && isWholeContent(node)) report(node, 'symbol-only element text', shown);
        else if (LEADING_ARROW.test(shown)) report(node, 'arrow glyph as an icon', shown);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe('no characters as icons', () => {
  it('interface code draws icons from the icon set, not from emoji or glyphs', () => {
    const files = sourceFiles(SRC);
    expect(files.length).toBeGreaterThan(100);
    expect(files.flatMap(problems)).toEqual([]);
  });
});
