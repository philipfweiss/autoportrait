// The smoke test: the painting is deterministic, progresses, and throws no
// errors. Run with `npm test` (playwright chromium must be installed).

import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { withPage } from "../tools/_browser.mjs";

await withPage(async (page, errors, base) => {
  await page.goto(`${base}/test.html`);

  const a = await page.evaluate(() => window.run(1));
  const b = await page.evaluate(() => window.run(1));
  const c = await page.evaluate(() => window.run(2));

  assert.deepEqual(a, b, "same seed must repaint the same painting");
  assert.notDeepEqual(a, c, "a different seed must paint a different painting");
  assert.ok(new Set(a).size > 1, "checkpoints must differ (the painting progresses)");
  assert.ok(
    a.every((h) => h !== 0),
    "no checkpoint may be blank",
  );
  const moduleUrl = "/@fs" + fileURLToPath(new URL("../src/index.js", import.meta.url));
  const result = await page.evaluate(async (url) => {
    const { paint } = await import(url);
    const canvas = document.createElement("canvas");
    const events = [];
    const first = paint(canvas, {
      image: "./stock/homer.jpg",
      onReady: () => events.push("retired"),
    });
    first.finish();
    first.dispose();
    first.repaint();

    const options = {
      image: "./philip.jpg",
      mask: "./philip-mask.png",
      resolution: 160,
      autostart: false,
      seed: 42,
    };
    let time = -1,
      caption;
    const p = paint(canvas, {
      ...options,
      onProgress: (t) => (time = t),
      onCaption: (text) => (caption = text),
      onFinish: () => events.push("finished"),
    });
    await Promise.all([first.ready, p.ready]);
    const played = p.total * 0.98;
    p.seek(played);
    const drying = canvas.toDataURL();
    p.seek(0);
    for (let step = 1; step <= 4; step++) p.seek((played * step) / 4);
    const sameDrying = canvas.toDataURL() === drying;
    const seekUpdatesTime = time === played;
    p.finish();
    const finishCaption = caption;
    p.repaint();
    const replayStartsAtZero = time === 0 && !p.finished && p.time === 0;
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    p.pause();
    const replayAdvances = time > 0 && time < p.total;
    p.seek(p.total * 0.5);
    const washCaption = caption;
    p.dispose();

    const image = document.createElement("canvas");
    image.width = 1;
    image.height = 2500;
    let regions;
    const narrow = paint(canvas, {
      image,
      paper: "#abcdef",
      autostart: false,
      onReady: (data) => (regions = data.regions),
    });
    await narrow.ready;
    narrow.finish();
    const size = [canvas.width, canvas.height];
    const pixel = [...canvas.getContext("2d").getImageData(0, 20, 1, 1).data];

    const quick = paint(canvas, { ...options, tempo: 3 });
    await quick.ready;
    quick.dispose();
    return {
      events,
      sameDrying,
      seekUpdatesTime,
      finishCaption,
      replayStartsAtZero,
      replayAdvances,
      washCaption,
      size,
      pixel,
      regions,
      scaledTempo: Math.abs(quick.total * 3 - p.total) < 1e-10,
    };
  }, moduleUrl);
  assert.deepEqual(result.events, ["finished"], "disposed painters must never start or emit");
  assert.equal(result.sameDrying, true, "the frame must depend only on its timestamp");
  assert.equal(result.seekUpdatesTime, true);
  assert.equal(result.finishCaption, "Painting complete");
  assert.match(result.washCaption, / for /);
  assert.equal(result.replayStartsAtZero, true);
  assert.equal(result.replayAdvances, true);
  assert.deepEqual(result.size, [1, 1000]);
  assert.deepEqual(
    result.pixel,
    [171, 205, 239, 255],
    "transparent pixels finish on the selected paper",
  );
  assert.ok(
    result.regions.length > 0 && result.regions.every((r) => !r.tags.includes("background")),
  );
  assert.equal(result.scaledTempo, true, "tempo scales every act and pause equally");
  assert.deepEqual(errors, [], "no page or console errors");

  console.log("smoke ok");
  console.log("  seed 1:", a.join(", "));
  console.log("  seed 2:", c.join(", "));
});
