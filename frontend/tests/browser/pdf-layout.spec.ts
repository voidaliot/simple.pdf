import { expect, test } from "@playwright/test";

// These tests exercise the production viewer against a deterministic three-page
// PDF IPC fixture. Mixed page sizes and an odd final page catch regressions
// that equal, even-length documents can hide.
test("explicit layout controls render an entire spread and remember the selection", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem("simplepdf:recents", JSON.stringify([
      { path: "C:\\spread.pdf", title: "spread", pinned: false, lastOpened: 1 },
    ]));
    (window as any).__TAURI_INTERNALS__ = {
      async invoke(command: string, args: any) {
        const sizes = [{ width: 600, height: 800 }, { width: 500, height: 700 }, { width: 400, height: 900 }];
        if (command === "open_document") return { id: "spread", path: "C:\\spread.pdf", title: "spread", page_count: sizes.length };
        if (command === "get_page_sizes") return sizes;
        if (command === "get_form_type") return "none";
        if (command === "render_thumb_b64") return "";
        if (command === "render_page_pixels" || command === "render_page_tile_pixels") {
          const size = sizes[args.pageIndex ?? 0] ?? sizes[0]!;
          const width = args.width ?? Math.round(size.width * args.scale);
          const height = args.height ?? Math.round(size.height * args.scale);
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

  async function openFixture() {
    await page.goto("/");
    await page.locator(".card").filter({ has: page.getByRole("heading", { name: "spread", exact: true }) }).click();
    await expect(page.locator(".page-entry")).toHaveCount(3);
  }

  const single = page.getByRole("button", { name: "Single-page view", exact: true });
  const dual = page.getByRole("button", { name: "Two-page view", exact: true });
  const pages = page.locator(".page-entry");
  async function spreadGeometry() {
    return await pages.evaluateAll((elements) => {
      const [a, b, c] = elements.map(element => element.getBoundingClientRect());
      const viewport = elements[0]!.closest(".pages-area")!.getBoundingClientRect();
      return {
        sideBySide: Math.abs(a!.top - b!.top) < 1 && b!.left > a!.right,
        oddTailBelow: c!.top >= Math.max(a!.bottom, b!.bottom),
        fitsWidth: a!.left >= viewport.left - 1 && b!.right <= viewport.right + 1,
      };
    });
  }

  await openFixture();
  await expect(single).toHaveAttribute("aria-pressed", "true");
  await expect(dual).toHaveText("Two pages");
  await dual.click();
  await expect(dual).toHaveAttribute("aria-pressed", "true");
  await expect.poll(spreadGeometry).toEqual({ sideBySide: true, oddTailBelow: true, fitsWidth: true });
  await expect(page.locator(".page-spread").last().locator(".page-entry")).toHaveCount(1);

  await page.getByRole("button", { name: "Fit page", exact: true }).click();
  await expect.poll(spreadGeometry).toEqual({ sideBySide: true, oddTailBelow: true, fitsWidth: true });
  await expect(pages.nth(0).locator(".page-canvas-visible")).toHaveCount(1);
  await expect(pages.nth(1).locator(".page-canvas-visible")).toHaveCount(1);
  await page.setViewportSize({ width: 620, height: 850 });
  await expect(dual).toBeVisible();
  await expect(single).toBeVisible();
  await expect.poll(async () => page.getByRole("group", { name: "Page layout" }).evaluate(element => {
    const bounds = element.getBoundingClientRect();
    return bounds.left >= 0 && bounds.right <= window.innerWidth;
  })).toBe(true);
  await expect.poll(spreadGeometry).toEqual({ sideBySide: true, oddTailBelow: true, fitsWidth: true });

  await openFixture();
  await expect(dual).toHaveAttribute("aria-pressed", "true");
  await expect.poll(spreadGeometry).toEqual({ sideBySide: true, oddTailBelow: true, fitsWidth: true });
  await single.click();
  await expect(single).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => pages.evaluateAll((elements) => {
    const [a, b] = elements.map(element => element.getBoundingClientRect());
    return b!.top > a!.bottom;
  })).toBe(true);
  await openFixture();
  await expect(single).toHaveAttribute("aria-pressed", "true");
  expect(errors).toEqual([]);
});
