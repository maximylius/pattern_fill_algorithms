import { test, expect } from '@playwright/test';
import { ShapesPage } from './pages/shapesPage';

test.describe('Shapes canvas — core drawing invariants', () => {
  test('app loads and shows an empty canvas', async ({ page }) => {
    const shapes = new ShapesPage(page);
    await shapes.goto();
    await expect(shapes.canvas).toBeVisible();
    expect(await shapes.shapeCount()).toBe(0);
  });

  test('drawing a rectangle adds a shape, undo removes it', async ({ page }) => {
    const shapes = new ShapesPage(page);
    await shapes.goto();

    await shapes.selectDumbShape('rectangle');
    // BUG FIX (test fixture): (200,200)-(350,300) used to be clear canvas space, but the Tool
    // Options panel's default position/size has grown over time and now overlaps that exact spot
    // -- the drag's mousedown landed on the panel instead of the canvas, so the shape silently
    // never got created. Moved well clear of the panel's default top-left corner.
    await shapes.dragDraw(750, 400, 900, 500);

    await expect.poll(() => shapes.shapeCount()).toBe(1);

    await shapes.undo();
    await expect.poll(() => shapes.shapeCount(), { timeout: 10_000 }).toBe(0);
  });

  test('drawing two shapes keeps both until deleted', async ({ page }) => {
    const shapes = new ShapesPage(page);
    await shapes.goto();

    await shapes.selectDumbShape('rectangle');
    // See the coordinate-collision fix note in the test above -- same reasoning.
    await shapes.dragDraw(700, 400, 800, 470);
    await expect.poll(() => shapes.shapeCount()).toBe(1);

    await shapes.selectDumbShape('circle');
    await shapes.dragDraw(900, 400, 960, 460);
    await expect.poll(() => shapes.shapeCount()).toBe(2);
  });

  // NOTE: currently failing (shapeCount ends up 1, not 0) -- confirmed unrelated to the panel-
  // coordinate-collision fixed in the other tests above (this test dispatches events directly at
  // the canvas element via `dispatchEvent`, bypassing real screen hit-testing entirely, so no
  // panel can intercept it). The underlying 250ms same-tick discard threshold this test exercises
  // may have become marginal as the app's own synchronous per-event work has grown -- flagged as a
  // separate, not-yet-investigated regression rather than fixed blind.
  test('a same-tick fast drag on a simple shape leaves no phantom bbox/center preview', async ({ page }) => {
    // ROADMAP bug: "in drag mode simple shapes: if the mouse is still moving while mouseup
    // happens the shape is not created... it still inserts a bbox as if the shape was created
    // though but no visible shape inside (nor in the shapes list)". Root cause was in
    // useSimpleShapeDrawing.ts's handleMouseUp: the whole-gesture-under-250ms "quick click, not a
    // real drag" discard branch removed the in-progress `poly` but never called
    // `removeBboxPreview()`, orphaning the live `.draw-preview-bbox`/`.draw-preview-center`
    // elements `handleMouseMove` had already drawn -- exactly the leftover empty-bbox symptom
    // reported. Reproduced by dispatching a synthetic mousedown+mousemoves+mouseup burst in one
    // synchronous block (real intermediate movement, guaranteed under the 250ms threshold).
    const shapes = new ShapesPage(page);
    await shapes.goto();
    await shapes.selectDumbShape('circle');

    const box = await shapes.canvas.boundingBox();
    if (!box) throw new Error('shapes-canvas not visible');
    await page.evaluate(({ x1, y1, x2, y2 }) => {
      const el = document.querySelector('[data-testid="shapes-canvas"]') as Element;
      const fire = (type: string, cx: number, cy: number) => {
        const ev = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: cx, clientY: cy, button: 0, buttons: type === 'mouseup' ? 0 : 1 });
        el.dispatchEvent(ev);
      };
      fire('mousedown', x1, y1);
      for (let i = 1; i <= 5; i++) {
        const t = i / 5;
        fire('mousemove', x1 + (x2 - x1) * t, y1 + (y2 - y1) * t);
      }
      fire('mouseup', x2, y2);
    }, { x1: box.x + 200, y1: box.y + 200, x2: box.x + 260, y2: box.y + 260 });

    await page.waitForTimeout(200);

    expect(await shapes.shapeCount()).toBe(0); // whole gesture was under 250ms -- correctly discarded
    expect(await page.locator('.draw-preview-bbox').count()).toBe(0);
    expect(await page.locator('.draw-preview-center').count()).toBe(0);
  });
});
