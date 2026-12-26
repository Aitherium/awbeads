/**
 * Fit-insets framing & dynamic labelsAlwaysBelow contract:
 *   1. `computeFit()` frames and centres the graph inside `[left, width - right] x [top, height - bottom]`
 *      with a `Math.max(120, ...)` floor so overlay chrome never clips or off-centres planets.
 *   2. `setFitInsets()` updates framing dynamically without recreating the engine.
 *   3. `setLabelsAlwaysBelow()` toggles `.bs-labels-on` and runs collision culling dynamically
 *      without recreating the engine.
 *   4. Async large-dataset updates (+107 bricks >= SYNC_SETTLE_NODES) and `paused: true -> false`
 *      re-frame cleanly inside the usable inset box.
 *   5. `<BeadSpace>` React wrapper wires `fitInsets`, `labelsAlwaysBelow`, and `labelCollision`
 *      dynamically with zero engine remounts.
 *
 * Self-contained (jsdom, no external fixtures).
 */
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import type { BeadData, BeadFitInsets, BeadNode, BeadSpaceHandle } from '../src/types';

let failures = 0;
function check(label: string, condition: boolean, detail = ''): void {
  if (condition) console.log(`  ok   ${label}${detail ? ` — ${detail}` : ''}`);
  else {
    failures += 1;
    console.error(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

const dom = new JSDOM('<!doctype html><html><body><div id="stage"></div><div id="react-stage"></div></body></html>', {
  pretendToBeVisual: true,
});
const { window } = dom;
const globalAny = globalThis as Record<string, unknown>;
globalAny.window = window;
globalAny.document = window.document;
globalAny.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true, writable: true });
(window as unknown as Record<string, unknown>).matchMedia = () => ({
  matches: true,
  addListener() {},
  removeListener() {},
});
globalAny.requestAnimationFrame = (cb: FrameRequestCallback): number =>
  setTimeout(() => cb(performance.now()), 16) as unknown as number;
globalAny.cancelAnimationFrame = (id: number): void => clearTimeout(id);
(window as unknown as Record<string, unknown>).requestAnimationFrame = globalAny.requestAnimationFrame;
(window as unknown as Record<string, unknown>).cancelAnimationFrame = globalAny.cancelAnimationFrame;

for (const name of [
  'Event',
  'MouseEvent',
  'KeyboardEvent',
  'CustomEvent',
  'Node',
  'Element',
  'HTMLElement',
  'SVGElement',
  'SVGSVGElement',
  'DOMRect',
] as const) {
  globalAny[name] = (window as unknown as Record<string, unknown>)[name];
}

const WIDTH = 1280;
const HEIGHT = 800;

function stubBox(el: HTMLElement): void {
  el.getBoundingClientRect = () =>
    ({ width: WIDTH, height: HEIGHT, top: 0, left: 0, right: WIDTH, bottom: HEIGHT, x: 0, y: 0 }) as DOMRect;
}

const container = window.document.querySelector('#stage') as HTMLElement;
stubBox(container);

const { createBeadSpace } = await import('../src/core/bead-space');
const { BeadSpace } = await import('../src/react/BeadSpace');

const makeNode = (id: string, extra: Partial<BeadNode> = {}): BeadNode => ({
  id,
  title: `Planet ${id}`,
  cluster: 'core',
  status: 'open',
  assignee: null,
  createdAt: '2026-10-22T00:00:00Z',
  stateStartedAt: null,
  ...extra,
});

function screenBounds(handle: BeadSpaceHandle, ids: string[]) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const id of ids) {
    const pos = handle.screenPosition(id);
    if (!pos) continue;
    minX = Math.min(minX, pos.x);
    maxX = Math.max(maxX, pos.x);
    minY = Math.min(minY, pos.y);
    maxY = Math.max(maxY, pos.y);
  }
  return {
    minX,
    maxX,
    minY,
    maxY,
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
  };
}

// ── 1. fitInsets centering, scaling, dynamic setFitInsets & narrow floor ──────
console.log('fitInsets centering & scaling');
{
  // Four pinned corners forming a 600 x 400 world rectangle centred at (WIDTH/2, HEIGHT/2).
  // With radius = 20, computeFit pads each side by r + 30 = 50 -> span = 700 x 500.
  const PINS: Record<string, [number, number]> = {
    nw: [-300, -200],
    ne: [300, -200],
    sw: [-300, 200],
    se: [300, 200],
  };
  const boxData: BeadData = {
    nodes: Object.keys(PINS).map((id) => makeNode(id)),
    links: [
      { source: 'nw', target: 'ne', kind: 'parent-child' },
      { source: 'sw', target: 'se', kind: 'parent-child' },
    ],
  };
  const ids = Object.keys(PINS);

  // Baseline: no fitInsets -> full viewport [0..1280] x [0..800].
  const baseHandle = createBeadSpace(container, boxData, {
    reducedMotion: true,
    paused: true,
    fixedPosition: (n) => PINS[n.id] ?? null,
    nodeRadius: () => 20,
  });
  const baseBounds = screenBounds(baseHandle, ids);
  const baseScale = (baseBounds.maxX - baseBounds.minX) / 600;
  const expectedBaseScale = 0.94 * Math.min(WIDTH / 700, HEIGHT / 500);
  check(
    'without fitInsets: centred at (width/2, height/2)',
    Math.abs(baseBounds.cx - WIDTH / 2) < 0.5 && Math.abs(baseBounds.cy - HEIGHT / 2) < 0.5,
    `cx=${baseBounds.cx.toFixed(1)} cy=${baseBounds.cy.toFixed(1)}`,
  );
  check(
    'without fitInsets: scale fits full viewport',
    Math.abs(baseScale - expectedBaseScale) < 0.01,
    `scale=${baseScale.toFixed(3)} expected=${expectedBaseScale.toFixed(3)}`,
  );
  baseHandle.destroy();

  // With overlay chrome insets (StageStrip 220px, Live Traces 390px, top 76px, bottom 48px).
  const focusedInsets: BeadFitInsets = { top: 76, bottom: 48, left: 220, right: 390 };
  const handle = createBeadSpace(container, boxData, {
    reducedMotion: true,
    paused: true,
    fixedPosition: (n) => PINS[n.id] ?? null,
    nodeRadius: () => 20,
    fitInsets: focusedInsets,
  });
  const initialRoot = container.querySelector('.bead-space');
  const usableW = WIDTH - 220 - 390; // 670
  const usableH = HEIGHT - 76 - 48; // 676
  const expectedCx = 220 + usableW / 2; // 555
  const expectedCy = 76 + usableH / 2; // 414
  const expectedInsetScale = 0.94 * Math.min(usableW / 700, usableH / 500);

  const b1 = screenBounds(handle, ids);
  const scale1 = (b1.maxX - b1.minX) / 600;
  check(
    'with fitInsets: centred at (left + usableW/2, top + usableH/2)',
    Math.abs(b1.cx - expectedCx) < 0.5 && Math.abs(b1.cy - expectedCy) < 0.5,
    `cx=${b1.cx.toFixed(1)} (exp ${expectedCx}), cy=${b1.cy.toFixed(1)} (exp ${expectedCy})`,
  );
  check(
    'with fitInsets: scale shrinks to fit usable box',
    Math.abs(scale1 - expectedInsetScale) < 0.01 && scale1 < baseScale,
    `scale=${scale1.toFixed(3)} expected=${expectedInsetScale.toFixed(3)}`,
  );
  check(
    'with fitInsets: every planet stays clear of left/right/top/bottom chrome',
    b1.minX > 220 && b1.maxX < WIDTH - 390 && b1.minY > 76 && b1.maxY < HEIGHT - 48,
    `x=[${b1.minX.toFixed(1)}, ${b1.maxX.toFixed(1)}] y=[${b1.minY.toFixed(1)}, ${b1.maxY.toFixed(1)}]`,
  );

  // Dynamic setFitInsets (rail collapsed: right 390 -> 32) without rebuilding engine.
  handle.setFitInsets({ top: 76, bottom: 48, left: 220, right: 32 });
  check('setFitInsets does not recreate DOM root', container.querySelector('.bead-space') === initialRoot);
  const b2 = screenBounds(handle, ids);
  const usableW2 = WIDTH - 220 - 32; // 1028
  const expectedCx2 = 220 + usableW2 / 2; // 734
  const expectedScale2 = 0.94 * Math.min(usableW2 / 700, usableH / 500);
  const scale2 = (b2.maxX - b2.minX) / 600;
  check(
    'setFitInsets re-centres into expanded usable box',
    Math.abs(b2.cx - expectedCx2) < 0.5 && Math.abs(b2.cy - expectedCy) < 0.5,
    `cx=${b2.cx.toFixed(1)} (exp ${expectedCx2})`,
  );
  check(
    'setFitInsets re-scales to expanded usable box',
    Math.abs(scale2 - expectedScale2) < 0.01 && scale2 > scale1,
    `scale=${scale2.toFixed(3)} expected=${expectedScale2.toFixed(3)}`,
  );

  // Clearing insets restores full-viewport framing.
  handle.setFitInsets(undefined);
  const b3 = screenBounds(handle, ids);
  check(
    'setFitInsets(undefined) restores full-viewport centre',
    Math.abs(b3.cx - WIDTH / 2) < 0.5 && Math.abs(b3.cy - HEIGHT / 2) < 0.5,
    `cx=${b3.cx.toFixed(1)} cy=${b3.cy.toFixed(1)}`,
  );

  // Narrow-viewport floor: width - left - right < 120 clamps usableW/usableH to 120.
  handle.setFitInsets({ left: 700, right: 700, top: 450, bottom: 450 });
  const bFloor = screenBounds(handle, ids);
  check(
    'narrow insets clamp usable box to >= 120 without NaN',
    Number.isFinite(bFloor.cx) &&
      Number.isFinite(bFloor.cy) &&
      Math.abs(bFloor.cx - (700 + 60)) < 0.5 &&
      Math.abs(bFloor.cy - (450 + 60)) < 0.5,
    `cx=${bFloor.cx.toFixed(1)} cy=${bFloor.cy.toFixed(1)}`,
  );

  // User camera interaction: setFitInsets does not yank user camera, explicit fit() does.
  handle.setFitInsets(undefined);
  const svgEl = container.querySelector('svg.bead-space-map')!;
  svgEl.dispatchEvent(new window.WheelEvent('wheel', { bubbles: true }));
  handle.setFitInsets(focusedInsets);
  const afterUserMove = screenBounds(handle, ids);
  check(
    'setFitInsets respects userMovedCamera until explicit fit()',
    Math.abs(afterUserMove.cx - WIDTH / 2) < 0.5,
    `cx=${afterUserMove.cx.toFixed(1)}`,
  );
  handle.fit();
  const afterExplicitFit = screenBounds(handle, ids);
  check(
    'explicit fit() re-frames inside latest fitInsets',
    Math.abs(afterExplicitFit.cx - expectedCx) < 0.5 && Math.abs(afterExplicitFit.cy - expectedCy) < 0.5,
    `cx=${afterExplicitFit.cx.toFixed(1)} cy=${afterExplicitFit.cy.toFixed(1)}`,
  );

  handle.destroy();
}

// ── 2. Dynamic setLabelsAlwaysBelow & collision culling ──────────────────────
console.log('dynamic setLabelsAlwaysBelow');
{
  // 57 nodes (OS map count), deliberately placing several pairs tightly to trigger labelCollision.
  const nodes: BeadNode[] = Array.from({ length: 57 }, (_, i) =>
    makeNode(`os-${i}`, {
      title: `Subsystem Surface ${i}`,
      cluster: `c${i % 6}`,
    }),
  );
  const pins = new Map<string, [number, number]>();
  nodes.forEach((n, i) => {
    // Spread clusters wide enough that fitK < labelZoom (1.6), while keeping paired
    // nodes within each cluster close enough to exercise screen-space label collision culling.
    const cluster = i % 6;
    const member = Math.floor(i / 6);
    const angle = (cluster / 6) * Math.PI * 2;
    const cx = Math.cos(angle) * 520;
    const cy = Math.sin(angle) * 340;
    pins.set(n.id, [cx + (member % 5) * 28, cy + Math.floor(member / 5) * 20]);
  });

  const handle = createBeadSpace(
    container,
    { nodes, links: [] },
    {
      reducedMotion: true,
      paused: true,
      labelsAlwaysBelow: 0,
      labelCollision: true,
      fixedPosition: (n) => pins.get(n.id) ?? null,
    },
  );
  const root = container.querySelector('.bead-space')!;
  check('ambient (labelsAlwaysBelow=0): bs-labels-on is off', !root.classList.contains('bs-labels-on'));

  handle.setLabelsAlwaysBelow(80);
  check('same DOM root after setLabelsAlwaysBelow', container.querySelector('.bead-space') === root);
  check('focused (labelsAlwaysBelow=80): bs-labels-on turns on', root.classList.contains('bs-labels-on'));
  const allGroups = [...container.querySelectorAll('g.bs-node')];
  const hiddenCount = allGroups.filter((el) => el.classList.contains('bs-label-hidden')).length;
  const shownCount = allGroups.length - hiddenCount;
  check(
    'labelCollision keeps clear labels and culls overlapping ones',
    shownCount > 0 && hiddenCount > 0,
    `shown=${shownCount} culled=${hiddenCount}`,
  );

  handle.setLabelsAlwaysBelow(0);
  check('returning to ambient (labelsAlwaysBelow=0): bs-labels-on turns off', !root.classList.contains('bs-labels-on'));

  // Zooming past labelZoom turns labels on, and update() preserves bs-labels-on while zoomed.
  await handle.flyTo('os-0', { scale: 2.2, duration: 0 });
  check('zoomed past labelZoom: bs-labels-on is on', root.classList.contains('bs-labels-on'));
  handle.update({ nodes, links: [] });
  check('update() while zoomed preserves bs-labels-on', root.classList.contains('bs-labels-on'));

  handle.destroy();
}

// ── 3. Async large dataset (+107 bricks) & paused true -> false framing ──────
console.log('async large dataset & pause->resume framing');
{
  const osNodes: BeadNode[] = Array.from({ length: 57 }, (_, i) =>
    makeNode(`os-${i}`, { cluster: `os-${i % 5}` }),
  );
  const brickNodes: BeadNode[] = Array.from({ length: 107 }, (_, i) =>
    makeNode(`aw:brick-${i}`, { cluster: `brick-${i % 6}` }),
  );
  const brickLinks = Array.from({ length: 120 }, (_, i) => ({
    source: `aw:brick-${i % 107}`,
    target: `aw:brick-${(i * 5 + 3) % 107}`,
    kind: 'related' as const,
  })).filter((l) => l.source !== l.target);

  const focusedInsets: BeadFitInsets = { top: 76, bottom: 48, left: 220, right: 390 };
  const handle = createBeadSpace(
    container,
    { nodes: osNodes, links: [] },
    {
      reducedMotion: true,
      paused: true,
      fitInsets: focusedInsets,
    },
  );
  const bInitial = screenBounds(handle, osNodes.map((n) => n.id));
  check(
    'paused initial 57-node universe framed inside inset box',
    bInitial.minX >= 220 && bInitial.maxX <= WIDTH - 390 && bInitial.minY >= 76 && bInitial.maxY <= HEIGHT - 48,
    `x=[${bInitial.minX.toFixed(1)}, ${bInitial.maxX.toFixed(1)}] y=[${bInitial.minY.toFixed(1)}, ${bInitial.maxY.toFixed(1)}]`,
  );

  // Async arrival of +107 ecosystem bricks (164 total >= SYNC_SETTLE_NODES) while paused.
  const mergedNodes = [...osNodes, ...brickNodes];
  handle.update({ nodes: mergedNodes, links: brickLinks });
  check('all 164 nodes rendered after async update', container.querySelectorAll('g.bs-node').length === 164);
  const bMerged = screenBounds(handle, mergedNodes.map((n) => n.id));
  check(
    'async 164-node update cleanly re-framed inside inset box',
    bMerged.minX >= 210 && bMerged.maxX <= WIDTH - 380 && bMerged.minY >= 66 && bMerged.maxY <= HEIGHT - 38,
    `x=[${bMerged.minX.toFixed(1)}, ${bMerged.maxX.toFixed(1)}] y=[${bMerged.minY.toFixed(1)}, ${bMerged.maxY.toFixed(1)}]`,
  );

  // Focus entry: paused flips true -> false & right rail collapses (right: 390 -> 32).
  handle.setFitInsets({ top: 76, bottom: 48, left: 220, right: 32 });
  handle.setPaused(false);
  const bResumed = screenBounds(handle, mergedNodes.map((n) => n.id));
  const expectedResumedCx = 220 + (WIDTH - 220 - 32) / 2; // 734
  check(
    'paused true->false with updated insets centres in new usable box',
    Math.abs(bResumed.cx - expectedResumedCx) < 40 && bResumed.minX >= 210 && bResumed.maxX <= WIDTH - 20,
    `cx=${bResumed.cx.toFixed(1)} (target ~${expectedResumedCx}), x=[${bResumed.minX.toFixed(1)}, ${bResumed.maxX.toFixed(1)}]`,
  );

  handle.destroy();
}

// ── 4. React <BeadSpace> wrapper: dynamic props without remounting ───────────
console.log('React <BeadSpace> dynamic props');
{
  const reactContainer = window.document.querySelector('#react-stage') as HTMLElement;
  const reactNodes: BeadNode[] = Array.from({ length: 57 }, (_, i) =>
    makeNode(`r-${i}`, { title: `App Planet ${i}`, cluster: `c${i % 4}` }),
  );
  const reactData: BeadData = { nodes: reactNodes, links: [] };

  let readyCalls = 0;
  let handle: BeadSpaceHandle | null = null;

  // Stub getBoundingClientRect on the inner div created by BeadSpace via MutationObserver-free
  // prototype hook for this element subtree.
  const origGetRect = window.HTMLElement.prototype.getBoundingClientRect;
  window.HTMLElement.prototype.getBoundingClientRect = function patchedRect() {
    if (this === reactContainer || reactContainer.contains(this)) {
      return { width: WIDTH, height: HEIGHT, top: 0, left: 0, right: WIDTH, bottom: HEIGHT, x: 0, y: 0 } as DOMRect;
    }
    return origGetRect.call(this);
  };

  const root = createRoot(reactContainer);
  await act(async () => {
    root.render(
      React.createElement(BeadSpace, {
        data: reactData,
        reducedMotion: true,
        paused: true,
        labelsAlwaysBelow: 0,
        labelCollision: true,
        fitInsets: { top: 76, bottom: 48, left: 32, right: 32 },
        onReady: (h: BeadSpaceHandle) => {
          readyCalls += 1;
          handle = h;
        },
      }),
    );
  });

  const beadRoot = reactContainer.querySelector('.bead-space')!;
  check('React mount creates engine once', readyCalls === 1 && beadRoot !== null);
  check('React ambient: bs-paused on, bs-labels-on off',
    beadRoot.classList.contains('bs-paused') && !beadRoot.classList.contains('bs-labels-on'));
  const ambientBounds = screenBounds(handle!, reactNodes.map((n) => n.id));

  // Switch to Focus Mode (fresh fitInsets literal, labelsAlwaysBelow 0->80, paused true->false).
  await act(async () => {
    root.render(
      React.createElement(BeadSpace, {
        data: reactData,
        reducedMotion: true,
        paused: false,
        labelsAlwaysBelow: 80,
        labelCollision: true,
        fitInsets: { top: 76, bottom: 48, left: 220, right: 390 },
        onReady: (h: BeadSpaceHandle) => {
          readyCalls += 1;
          handle = h;
        },
      }),
    );
  });

  check(
    'React focus switch does NOT recreate engine',
    readyCalls === 1 && reactContainer.querySelector('.bead-space') === beadRoot,
    `readyCalls=${readyCalls}`,
  );
  check(
    'React focus switch enables bs-labels-on and clears bs-paused',
    beadRoot.classList.contains('bs-labels-on') && !beadRoot.classList.contains('bs-paused'),
  );
  const focusedBounds = screenBounds(handle!, reactNodes.map((n) => n.id));
  check(
    'React focus switch shifts graph centre into inset box',
    focusedBounds.cx < ambientBounds.cx - 40 && focusedBounds.minX >= 210 && focusedBounds.maxX <= WIDTH - 380,
    `ambientCx=${ambientBounds.cx.toFixed(1)} -> focusedCx=${focusedBounds.cx.toFixed(1)}`,
  );

  // Switch back to ambient mode.
  await act(async () => {
    root.render(
      React.createElement(BeadSpace, {
        data: reactData,
        reducedMotion: true,
        paused: true,
        labelsAlwaysBelow: 0,
        labelCollision: true,
        fitInsets: { top: 76, bottom: 48, left: 32, right: 32 },
        onReady: (h: BeadSpaceHandle) => {
          readyCalls += 1;
          handle = h;
        },
      }),
    );
  });

  check(
    'React return to ambient does NOT recreate engine',
    readyCalls === 1 && reactContainer.querySelector('.bead-space') === beadRoot,
  );
  check(
    'React return to ambient hides labels and pauses',
    !beadRoot.classList.contains('bs-labels-on') && beadRoot.classList.contains('bs-paused'),
  );

  await act(async () => {
    root.unmount();
  });
  window.HTMLElement.prototype.getBoundingClientRect = origGetRect;
}

if (failures) {
  console.error(`\n${failures} layout/label check(s) failed`);
  window.close();
  process.exit(1);
}
console.log('\nfit-insets-labels: all checks passed');
window.close();
process.exit(0);
