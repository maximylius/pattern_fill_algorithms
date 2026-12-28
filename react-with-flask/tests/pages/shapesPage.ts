import type { Page, Locator } from '@playwright/test';

/**
 * Page object for the /shapes page (P_Shapes.tsx).
 * Wraps interactions behind stable data-testid selectors so that UI
 * restructuring only requires updating this file, not every test.
 */
export class ShapesPage {
  readonly page: Page;
  readonly canvas: Locator;

  constructor(page: Page) {
    this.page = page;
    this.canvas = page.getByTestId('shapes-canvas');
  }

  async goto() {
    await this.page.goto('/shapes');
    await this.canvas.waitFor({ state: 'visible' });
  }

  /**
   * Select a dumb-shape kind (rectangle, circle, ...) as the active drawing tool.
   * Clicking the main tool button activates the dumb-shape tool and opens its floating
   * "Tool Options" config panel (see ShapeToolbar.tsx's `configToolActive === 'dumb-shape'`
   * block); the panel's quick-access favorite-kind buttons (`dumb-shape-${kind}`) then pick
   * the specific kind. (Replaces an older dropdown-arrow-based flow from before the config
   * panel existed -- the arrow no longer exists as a sibling of tool-dumb-shape.)
   */
  async selectDumbShape(kind: string) {
    await this.page.getByTestId('tool-dumb-shape').click();
    await this.page.getByTestId(`dumb-shape-${kind}`).click();
  }

  /**
   * Drag-draw a shape on the canvas from (x1,y1) to (x2,y2) in viewport pixels relative to the canvas.
   *
   * BUG FIX (root cause of a long-chased "intermittent drawing failure" -- confirmed live via
   * console logging inside useSimpleShapeDrawing.ts, not a P_Shapes.tsx/refactor regression at
   * all): the dumb-shape draw handler deliberately discards the shape if the whole mousedown-to-
   * mouseup gesture takes under 250ms (`Date.now() - timestamp.t0 < 250`, a real, intentional
   * "quick click isn't a drag" heuristic for actual human users). Playwright's synthetic
   * mouse.move/down/up sequence can complete in well under 250 real wall-clock ms, especially with
   * a small `steps` count -- so this test was racing the app's own timing threshold, passing or
   * failing depending on how fast the JS event loop happened to process the synthetic events that
   * particular run. Not a real bug in the app; the fix belongs here, in the test's own gesture
   * timing, not in the 250ms threshold (which is correct and intentional for real users).
   */
  async dragDraw(x1: number, y1: number, x2: number, y2: number) {
    const box = await this.canvas.boundingBox();
    if (!box) throw new Error('shapes-canvas not visible');
    await this.page.mouse.move(box.x + x1, box.y + y1);
    await this.page.mouse.down();
    await this.page.mouse.move(box.x + x2, box.y + y2, { steps: 10 });
    await this.page.waitForTimeout(300);
    await this.page.mouse.up();
  }

  /**
   * Number of visible user-drawn shapes currently on the canvas.
   * Shapes carry a shapeClass CSS class (dumb-shape / smart-shape / selection);
   * grid/axis decoration lives nested inside <g id="background-elements"> and
   * <g id="coordinate-axis">, so scoping to those classes excludes it.
   * Deleting/undoing a shape hides it (display:none) rather than removing the
   * DOM node (see SvgShape.hide() in svg_shape.ts), so we must also filter to
   * visible elements — a raw node count never goes back down.
   */
  async shapeCount(): Promise<number> {
    const shapeEls = this.canvas.locator('.dumb-shape, .smart-shape, .selection');
    const displays = await shapeEls.evaluateAll(els =>
      els.map(el => (el as SVGElement).style.display)
    );
    return displays.filter(d => d !== 'none').length;
  }

  /** Keyboard shortcuts are ignored while an <input>/<textarea> has focus (e.g. the lattice search box). */
  async blurActiveInput() {
    await this.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  }

  async undo() {
    await this.blurActiveInput();
    await this.page.keyboard.press('Control+z');
  }

  async redo() {
    await this.blurActiveInput();
    await this.page.keyboard.press('Control+y');
  }
}
