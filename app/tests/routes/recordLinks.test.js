/**
 * @vitest-environment node
 *
 * Dead-link guard for record pages (#60).
 *
 * A link to a typed record page (`/Bag/<Category>/<uuid>`) that names a
 * category the page has no config for does not 404: the page quietly shows
 * its overview list instead of the record. That is how 8,000+ bags and a
 * few thousand objects became unopenable without anyone noticing. These
 * tests check, without a browser:
 *
 *   1. every real category label (snapshot of the live vocabulary, from
 *      scripts/route-check/snapshot-categories.sh) opens a page config when
 *      linked the way the app links it;
 *   2. every menu and home-screen link matches a route in App.jsx, and on a
 *      typed page also a config.
 *
 * The routes and the page configs are read from the source with Babel (as
 * tests/utils/checkRoutes does), so nothing is exported just for the test
 * and the pages are not rendered.
 */
import fs from 'fs';
import path from 'path';
import { describe, it, expect } from 'vitest';
import * as parser from '@babel/parser';
import traverseModule from '@babel/traverse';
import { matchRoutes } from 'react-router-dom';

import { recordPath, findConfig } from '../../src/helpers/recordRoutes';
import { excavationMenu } from '../../src/config/menus';
import snapshot from '../fixtures/recordCategories.json';

const traverse = traverseModule.default || traverseModule;
const srcDir = path.resolve(__dirname, '../../src');
const parse = (file) => parser.parse(fs.readFileSync(path.join(srcDir, file), 'utf-8'), {
  sourceType: 'module',
  plugins: ['jsx'],
});

/** The typed record pages: route, the file holding its configs, and the vocabulary its links use. */
const TYPED_PAGES = [
  { page: 'Bag', file: 'pages/excavation/Bag.jsx', configs: 'bagConfigs', vocab: 'bag_category' },
  { page: 'Analysis', file: 'pages/excavation/Analysis.jsx', configs: 'objectConfigs', vocab: 'object_category' },
  { page: 'Context', file: 'pages/excavation/Context.jsx', configs: 'contextConfigs', vocab: 'context_type' },
  { page: 'Vessel', file: 'pages/excavation/Vessel.jsx', configs: 'vesselConfigs', vocab: 'vessel_category' },
  { page: 'Media', file: 'pages/excavation/Media.jsx', configs: 'mediaConfigs', vocab: 'media_type' },
  { page: 'Vocabulary', file: 'pages/excavation/Vocabulary.jsx', configs: 'vocabConfigs' },
];

/**
 * Links known to have no page yet. Each must still fail (see the last
 * test), so this list cannot quietly outlive the gap it excuses.
 */
const KNOWN_GAPS = {
  // (/Media/Findphotogrammetry, #61, is no longer here: its config shows a
  // "coming later" page, which is a page.)
  // Vessel categories in the vocabulary with no vessel recorded in them
  // yet; only Pottery has a page. A vessel in one of these would open the
  // overview from a table link.
  'Vessel:Bone': 'no vessels yet',
  'Vessel:Metal': 'no vessels yet',
  'Vessel:Obsidian': 'no vessels yet',
  'Vessel:Other': 'no vessels yet',
  'Vessel:Shell': 'no vessels yet',
  'Vessel:Stone': 'no vessels yet',
};

/** `{ type }` objects for the `<name> = [ { type: '…' }, … ]` array in a page file. */
function configTypes(file, name) {
  const types = [];
  traverse(parse(file), {
    VariableDeclarator(p) {
      if (p.node.id.name !== name || p.node.init?.type !== 'ArrayExpression') return;
      for (const el of p.node.init.elements) {
        const prop = el.properties?.find((pr) => pr.key?.name === 'type');
        if (prop?.value.type === 'StringLiteral') types.push({ type: prop.value.value });
      }
    },
  });
  return types;
}

/** A JSX `<Route>` subtree as a react-router route object. */
function toRoute(jsx) {
  const attr = (name) => jsx.openingElement.attributes.find((a) => a.name?.name === name);
  const route = {};
  const p = attr('path');
  if (p) route.path = p.value.value;
  if (attr('index')) route.index = true;
  const element = attr('element')?.value.expression;
  route.element = element?.openingElement?.name?.name ?? null;
  const children = routeChildren(jsx.children);
  if (children.length) route.children = children;
  return route;
}

/** Route objects among JSX children, looking through fragments. */
function routeChildren(nodes) {
  return nodes.flatMap((n) => {
    if (n.type === 'JSXElement' && n.openingElement.name.name === 'Route') return [toRoute(n)];
    if (n.type === 'JSXFragment') return routeChildren(n.children);
    if (n.type === 'JSXElement') return routeChildren(n.children);
    return [];
  });
}

/** The excavation module's routes from App.jsx, under the root layout route. */
function excavationRoutes() {
  let routes = null;
  traverse(parse('App.jsx'), {
    LogicalExpression(p) {
      const { left, right } = p.node;
      const isExcavation = left.type === 'CallExpression'
        && left.callee.property?.name === 'includes'
        && left.arguments[0]?.value === 'excavation';
      if (isExcavation) routes = routeChildren([right]);
    },
  });
  return [{ path: '/', element: 'Layout', children: routes ?? [] }];
}

/** Every `linkTo` in a menu tree. */
const menuLinks = (items) => items.flatMap((i) => [i.linkTo, ...menuLinks(i.children ?? [])]).filter(Boolean);

/** Every `route: '…'` in the home-screen tiles. */
function homeTileRoutes() {
  const routes = [];
  traverse(parse('pages/excavation/Menu.jsx'), {
    ObjectProperty(p) {
      if (p.node.key.name === 'route' && p.node.value.type === 'StringLiteral') routes.push(p.node.value.value);
    },
  });
  return routes;
}

const ROUTES = excavationRoutes();
const CONFIGS = Object.fromEntries(TYPED_PAGES.map((t) => [t.page, configTypes(t.file, t.configs)]));

/**
 * Why a link would not open a page, or null when it does: no route at all,
 * or a typed page whose `:type` matches no config.
 */
function deadLinkReason(url) {
  const matches = matchRoutes(ROUTES, url);
  if (!matches) return 'no route';
  const leaf = matches[matches.length - 1];
  if (leaf.route.path === '*') return 'no route';
  const page = matches.find((m) => CONFIGS[m.route.path]);
  const type = leaf.params.type;
  if (page && type && !findConfig(CONFIGS[page.route.path], type)) return `no ${page.route.path} config for "${type}"`;
  return null;
}

const UUID = 'fd804e77-6fd1-4e92-8e62-1534652422fe';

describe('record link guard: what the test reads', () => {
  // Without these, a parsing slip would make every check below vacuous.
  it('finds the excavation routes and every typed page', () => {
    expect(ROUTES[0].children.length).toBeGreaterThan(20);
    for (const { page } of TYPED_PAGES) {
      expect(CONFIGS[page].length, page).toBeGreaterThan(0);
      expect(ROUTES[0].children.some((r) => r.path === page), page).toBe(true);
    }
  });

  it('has a category snapshot for every vocabulary it checks', () => {
    for (const { vocab } of TYPED_PAGES.filter((t) => t.vocab)) {
      expect(snapshot.categories[vocab]?.length, vocab).toBeGreaterThan(0);
    }
  });

  it('reports a link that matches no config', () => {
    expect(deadLinkReason(`/Bag/NoSuchCategory/${UUID}`)).toBe('no Bag config for "NoSuchCategory"');
    expect(deadLinkReason('/NoSuchPage')).toBe('no route');
    expect(deadLinkReason(`/Bag/Pottery/${UUID}`)).toBeNull();
  });
});

describe('every category label opens its page', () => {
  for (const { page, vocab } of TYPED_PAGES.filter((t) => t.vocab)) {
    it.each(snapshot.categories[vocab])(`${page}: %s`, (label) => {
      if (KNOWN_GAPS[`${page}:${label}`]) return;
      expect(deadLinkReason(recordPath(page, label, UUID))).toBeNull();
    });
  }

  it('opens an uncategorised bag in the generic view', () => {
    expect(deadLinkReason(recordPath('Bag', 'Uncategorised', UUID))).toBeNull();
  });
});

describe('every menu link opens a page', () => {
  const links = [...new Set([...menuLinks(excavationMenu), ...homeTileRoutes()])];

  it('collects the menu and home-screen links', () => {
    expect(links.length).toBeGreaterThan(40);
  });

  it.each(links.filter((l) => !KNOWN_GAPS[l]))('%s', (link) => {
    expect(deadLinkReason(link)).toBeNull();
  });
});

describe('known gaps are still gaps', () => {
  // When one of these gets its page, this fails: remove it from KNOWN_GAPS.
  it.each(Object.keys(KNOWN_GAPS))('%s', (key) => {
    const [page, label] = key.split(':');
    const url = label ? recordPath(page, label, UUID) : key;
    expect(deadLinkReason(url)).not.toBeNull();
  });
});
