import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { withPage } from "../tools/_browser.mjs";

await withPage(
  async (page, errors, base) => {
    const $ = (id) => page.locator("#" + id);
    const action = () => $("pause").getAttribute("aria-label");
    const ready = () => page.waitForFunction(() => !document.querySelector("#pause").disabled);
    const sample = (name) => page.locator(`[data-sample="${name}"]`);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(process.env.AUTOPORTRAIT_URL || base);
    await ready();
    assert.equal(await action(), "Replay painting");
    assert.equal(await $("scrub").inputValue(), "1000");
    await $("paint").click();
    await $("pause").click();
    assert.equal(await action(), "Resume painting");
    await $("scrub").focus();
    await page.keyboard.press("End");
    assert.equal(await action(), "Replay painting");
    await page.keyboard.press("Home");
    assert.equal(await action(), "Resume painting");
    assert.match(await $("time").textContent(), /^0.0s/);
    assert.match(await $("caption").textContent(), /graphite/);
    await $("pause").click();
    await page.waitForFunction(() => Number(document.querySelector("#scrub").value) > 0);

    // Seeking with the keyboard while running should leave the clock running.
    await $("scrub").focus();
    await page.keyboard.press("ArrowRight");
    const seekValue = Number(await $("scrub").inputValue());
    await page.waitForFunction(
      (v) => Number(document.querySelector("#scrub").value) > v,
      seekValue,
    );
    await $("finish").click();
    assert.equal(await action(), "Replay painting");
    assert.equal(await $("caption").textContent(), "Painting complete");
    assert.equal(await $("finish").isDisabled(), true);

    for (const name of ["vermeer", "vangogh", "homer", "philip"]) {
      await sample(name).focus();
      await page.keyboard.press("Space");
      await ready();
      assert.equal(await sample(name).getAttribute("aria-pressed"), "true");
      assert.equal(await action(), "Replay painting");
      assert.ok((await page.locator("#legend > span").count()) > 0);
    }
    for (const preset of ["landscapist", "printmaker", "portraitist"]) {
      await $("preset").selectOption(preset);
      await ready();
    }
    await sample("homer").focus();
    await page.keyboard.press("Tab");
    assert.equal(await $("imageFile").evaluate((e) => e === document.activeElement), true);
    await page.keyboard.press("Tab");
    assert.equal(await $("maskFile").evaluate((e) => e === document.activeElement), true);
    await $("imageFile").setInputFiles({
      name: "broken.png",
      mimeType: "image/png",
      buffer: Buffer.from("bad"),
    });
    await $("uploadStatus").waitFor({ state: "visible" });
    assert.equal(await sample("philip").getAttribute("aria-pressed"), "true");
    assert.equal(await action(), "Replay painting");

    await $("focusMode").check();
    await $("canvas").press("ArrowRight");
    await $("canvas").press("Enter");
    await ready();
    assert.equal(await page.locator(".pin").count(), 1);
    await $("maskFile").setInputFiles(
      fileURLToPath(new URL("../assets/philip-mask.png", import.meta.url)),
    );
    await $("uploadStatus").waitFor({ state: "hidden" });
    await ready();
    assert.equal(await page.locator(".pin").count(), 1, "adding a mask preserves focus points");
    await page.locator(".pin").press("Space");
    await ready();
    assert.equal(await page.locator(".pin").count(), 0);
    await page.locator('[data-paper="#f2e4e0"]').press("Space");
    await ready();
    assert.equal(await page.locator('[data-paper="#f2e4e0"]').getAttribute("aria-pressed"), "true");

    await sample("vermeer").click();
    await ready();
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 810 });
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        `page overflows at ${width}px`,
      );
      for (const id of ["canvas", "pause", "finish", "preset", "html"]) {
        const rect = await $(id).boundingBox();
        assert.ok(
          rect.width > 0 && rect.x >= 0 && rect.x + rect.width <= width,
          `${id} at ${width}px`,
        );
      }
    }
    assert.deepEqual(errors, []);
    console.log("Playground transport, uploads, keyboard, settings and responsive layouts ok");
  },
  { port: 4413 },
);
