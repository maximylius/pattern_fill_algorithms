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
    await shapes.dragDraw(200, 200, 350, 300);

    await expect.poll(() => shapes.shapeCount()).toBe(1);

    await shapes.undo();
    await expect.poll(() => shapes.shapeCount(), { timeout: 10_000 }).toBe(0);
  });

  test('drawing two shapes keeps both until deleted', async ({ page }) => {
    const shapes = new ShapesPage(page);
    await shapes.goto();

    await shapes.selectDumbShape('rectangle');
    await shapes.dragDraw(150, 150, 250, 220);
    await expect.poll(() => shapes.shapeCount()).toBe(1);

    await shapes.selectDumbShape('circle');
    await shapes.dragDraw(400, 150, 460, 210);
    await expect.poll(() => shapes.shapeCount()).toBe(2);
  });
});
