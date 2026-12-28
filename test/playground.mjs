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
    // WebKit loses native thumb drags if the input takes pointer capture.
    const track = await $("scrub").boundingBox();
    const move = (fraction) =>
      page.mouse.move(track.x + track.width * fraction, track.y + track.height / 2, { steps: 4 });
    await move(0.76);
    await page.mouse.down();
    await move(0.24);
    await page.mouse.up();
    const pausedAt = Number(await $("scrub").inputValue());
    assert.ok(Math.abs(pausedAt - 240) < 30, "the playhead follows the drag to its release point");
    assert.equal(await action(), "Resume painting");
    await $("tempo").press("ArrowRight");
    await ready();
    assert.equal(await action(), "Resume painting");
    assert.equal(Number(await $("scrub").inputValue()), pausedAt, "edits keep the paused position");
    await $("pause").click();
    await page.waitForFunction((t) => Number(document.querySelector("#scrub").value) > t, pausedAt);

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

    await page.setViewportSize({ width: 390, height: 844 });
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
    assert.equal(await action(), "Replay painting", "pin edits keep the finished picture visible");
    await page.locator(".pin").press("Space");
    await ready();
    assert.equal(await page.locator(".pin").count(), 0);
    assert.ok(await $("canvas").evaluate((el) => el === document.activeElement));
    const canvas = await $("canvas").boundingBox();
    assert.ok(canvas.y + canvas.height > 0 && canvas.y < 844, "the painting stays in view");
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

    // Simulate a missing built-in mask after checking for unexpected network errors.
    await page.route("**/philip-mask.png", (route) => route.abort());
    await sample("philip").click();
    await ready();
    assert.match(await $("portraitist").textContent(), /center first/);
    assert.equal(await action(), "Replay painting");
    console.log("Playground transport, uploads, keyboard, settings and responsive layouts ok");
  },
  { port: 4413 },
);
