/**
 * @vitest-environment node
 *
 * Relative navigation guard (#60, step 5).
 *
 * React Router resolves a relative path against the *route the calling
 * component is rendered under*, not the URL you see. #60 was that going
 * wrong: a list reused inside another page resolved its links against the
 * wrong page. So:
 *
 *   - a link to a known page is absolute: `navigate('/Trench/<id>')`,
 *     never `navigate('../Trench/<id>')`;
 *   - the only relative links left mean "this page" (`./<id>`, used by
 *     goToRecord, Prev/Next and the record drawers). They are correct only
 *     because every page element sits directly under the root layout route:
 *     no page renders an <Outlet>, so "the route the component is under" is
 *     always the page itself. If a page ever nests child routes it renders,
 *     those links would silently resolve one level deeper — hence the
 *     second test.
 */
import fs from 'fs';
import path from 'path';
import { describe, it, expect } from 'vitest';
import * as parser from '@babel/parser';
import traverseModule from '@babel/traverse';

const traverse = traverseModule.default || traverseModule;
const srcDir = path.resolve(__dirname, '../../src');

const sourceFiles = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(dir, e.name);
  if (e.isDirectory()) return sourceFiles(p);
  return /\.(js|jsx)$/.test(e.name) ? [p] : [];
});

const FILES = sourceFiles(srcDir).map((file) => ({
  file: path.relative(srcDir, file),
  ast: parser.parse(fs.readFileSync(file, 'utf-8'), { sourceType: 'module', plugins: ['jsx'] }),
}));

/** The literal start of a navigate()/<Navigate to> target, or null when it is computed. */
function literalStart(node) {
  if (!node) return null;
  if (node.type === 'StringLiteral') return node.value;
  if (node.type === 'TemplateLiteral') return node.quasis[0].value.cooked;
  return null;
}

/** `file:line  target` for every navigation whose literal target starts with `../`. */
function parentRelativeLinks() {
  const found = [];
  for (const { file, ast } of FILES) {
    traverse(ast, {
      CallExpression(p) {
        if (p.node.callee.type !== 'Identifier' || p.node.callee.name !== 'navigate') return;
        const start = literalStart(p.node.arguments[0]);
        if (start?.startsWith('../')) found.push(`${file}:${p.node.loc.start.line}  ${start}`);
      },
      JSXAttribute(p) {
        const el = p.parent.name?.name;
        if (p.node.name.name !== 'to' || (el !== 'Navigate' && el !== 'Link' && el !== 'NavLink')) return;
        const value = p.node.value?.type === 'JSXExpressionContainer' ? p.node.value.expression : p.node.value;
        const start = literalStart(value);
        if (start?.startsWith('../')) found.push(`${file}:${p.node.loc.start.line}  ${start}`);
      },
    });
  }
  return found;
}

/** Files that render an <Outlet>. */
function outletFiles() {
  const found = new Set();
  for (const { file, ast } of FILES) {
    traverse(ast, {
      JSXOpeningElement(p) {
        if (p.node.name.name === 'Outlet') found.add(file);
      },
    });
  }
  return [...found];
}

describe('relative navigation', () => {
  it('reads the source', () => {
    expect(FILES.length).toBeGreaterThan(100);
  });

  it('links to other pages absolutely, never with ../', () => {
    expect(parentRelativeLinks()).toEqual([]);
  });

  it('nests no routes inside a page, so ./ always means the page itself', () => {
    expect(outletFiles()).toEqual(['pages/Layout.jsx']);
  });
});
