import { expect, test } from "@playwright/test";

for (const deviceScaleFactor of [1, 2]) {
  test.describe(`zoom at ${deviceScaleFactor}x DPI`, () => {
    test.use({ deviceScaleFactor });

    test("crossing the tile threshold keeps rendering and zoom controls responsive", async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.addInitScript(() => {
        localStorage.setItem("simplepdf:recents", JSON.stringify([
          { path: "C:\\zoom.pdf", title: "zoom", pinned: false, lastOpened: 1 },
        ]));
        (window as any).__TAURI_INTERNALS__ = {
          async invoke(command: string, args: any) {
            if (command === "open_document") return { id: "pdf", path: "C:\\zoom.pdf", title: "zoom", page_count: 1 };
            if (command === "get_page_sizes") return [{ width: 600, height: 800 }];
            if (command === "get_form_type") return "none";
            if (command === "render_thumb_b64") return "";
            if (command === "render_page_tile_pixels" && (window as any).failTiles
              && args.scale >= 5.3 * window.devicePixelRatio) {
              throw new Error("Tile render failed for regression test");
            }
            if (command === "render_page_pixels" || command === "render_page_tile_pixels") {
              const width = args.width ?? Math.round(600 * args.scale);
              const height = args.height ?? Math.round(800 * args.scale);
              const bytes = new Uint8Array(8 + width * height * 4).fill(255);
              const view = new DataView(bytes.buffer);
              view.setUint32(0, width, true);
              view.setUint32(4, height, true);
              return bytes;
            }
            return [];
          },
        };
      });
      await page.goto("/");
      expect(await page.evaluate(() => window.devicePixelRatio)).toBe(deviceScaleFactor);
      await page.locator(".card").filter({ has: page.getByRole("heading", { name: "zoom", exact: true }) }).click();
      // Start below the 6-million-pixel threshold at both display densities.
      await page.locator(".zoom-pct-btn").click();
      await expect(page.locator(".page-canvas-visible")).toHaveCount(1);
      for (const targetZoom of [deviceScaleFactor === 1 ? 300 : 150, 400]) {
        const testRetry = targetZoom === 400;
        await page.evaluate((fail) => { (window as any).failTiles = fail; }, testRetry);
        for (const zoom of [125, 150, 200, 300, 400].filter((zoom) => zoom <= targetZoom)) {
          await page.getByRole("button", { name: "Zoom in", exact: true }).click();
          await expect(page.locator(".zoom-pct-btn")).toHaveText(`${zoom}%`);
          // Verify the page keeps following the toolbar after old tiles are destroyed.
          await expect(page.locator(".page-inner")).toHaveCSS("width", `${800 * zoom / 100}px`);
        }
        if (testRetry) {
          await expect(page.getByRole("alert")).toContainText("Tile render failed for regression test");
          // Keep the failure active while Playwright scrolls the Retry button
          // into view, which can mount a different set of visible tiles.
          await page.evaluate(() => {
            const recover = (event: MouseEvent) => {
              if (!(event.target instanceof HTMLElement) || event.target.textContent !== "Retry") return;
              (window as any).failTiles = false;
              document.removeEventListener("click", recover, true);
            };
            document.addEventListener("click", recover, true);
          });
          await page.getByRole("button", { name: "Retry", exact: true }).click();
          await expect(page.getByRole("alert")).toHaveCount(0);
        }
        await expect.poll(async () => ({
          errors,
          painted: await page.locator(".page-tile canvas.visible").count() > 0,
        })).toEqual({ errors: [], painted: true });
        await page.locator(".pages-area").evaluate((element) => { element.scrollTop += 600; });
        await expect.poll(() => page.locator(".page-tile canvas:not(.visible)").count()).toBe(0);
        await page.locator(".zoom-pct-btn").click();
        await expect(page.locator(".zoom-pct-btn")).toHaveText("100%");
        await expect(page.locator(".page-tile")).toHaveCount(0);
        await expect(page.locator(".page-canvas-visible")).toHaveCount(1);
        expect(errors).toEqual([]);
      }
    });
  });
}
