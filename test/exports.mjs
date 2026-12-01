import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { withPage } from "../tools/_browser.mjs";

await withPage(
  async (page, errors, base) => {
    const url = process.env.AUTOPORTRAIT_URL || base;
    await page.goto(url);
    await page.waitForFunction(() => document.querySelector("#legend").childElementCount);

    // A small, identifiable upload keeps the encoders cheap and exposes any
    // export that accidentally switches to the live canvas when controls change.
    const fixture = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 120;
      canvas.height = 80;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#e9c78b";
      ctx.fillRect(0, 0, 120, 80);
      ctx.fillStyle = "#416688";
      ctx.fillRect(40, 0, 60, 45);
      return canvas.toDataURL().split(",")[1];
    });
    await page.locator("#imageFile").setInputFiles({
      name: "painting.png",
      mimeType: "image/png",
      buffer: Buffer.from(fixture, "base64"),
    });
    await page.waitForFunction(() => document.querySelector("#canvas").width === 120);
    await page.evaluate(() => {
      for (const [id, value] of [
        ["tempo", 3],
        ["wash", 5],
        ["sketch", 0],
      ]) {
        document.getElementById(id).value = value;
      }
      document.getElementById("tempo").dispatchEvent(new Event("change"));
    });
    await page.locator("#finish").click();
    const preview = () => page.locator("#canvas").evaluate((canvas) => canvas.toDataURL());
    const before = await preview();
    const directory = await mkdtemp(join(tmpdir(), "autoportrait-exports-"));

    async function save(id) {
      const download = page.waitForEvent("download");
      await page.locator("#" + id).click();
      const file = await download;
      const path = join(directory, file.suggestedFilename());
      await file.saveAs(path);
      return { file, path };
    }

    try {
      const { path } = await save("html");
      const saved = await page.context().browser().newContext({
        offline: true,
        reducedMotion: "reduce",
      });
      try {
        const offline = await saved.newPage();
        await offline.goto(pathToFileURL(path).href);
        await offline.waitForFunction(() => document.querySelector("canvas").width === 120);
        const savedImage = await offline.locator("canvas").evaluate((canvas) => canvas.toDataURL());
        assert.equal(savedImage, before, "offline HTML should reproduce the exact final painting");
      } finally {
        await saved.close();
      }

      const { file } = await save("gif");
      const stream = await file.createReadStream();
      const pieces = [];
      for await (const part of stream) pieces.push(part);
      const gif = Buffer.concat(pieces);
      assert.match(gif.toString("ascii", 0, 6), /^GIF89a$/);
      assert.equal(gif.readUInt16LE(6), 120);
      assert.equal(gif.readUInt16LE(8), 80);
      const animation = await page.evaluate(async (base64) => {
        const data = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
        const decoder = new ImageDecoder({ data, type: "image/gif" });
        await decoder.tracks.ready;
        const frames = decoder.tracks.selectedTrack.frameCount;
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d");
        async function color(index) {
          const { image } = await decoder.decode({ frameIndex: index });
          ctx.drawImage(image, 0, 0);
          image.close();
          return [...ctx.getImageData(50, 20, 1, 1).data];
        }
        const first = await color(0);
        const last = await color(frames - 1);
        decoder.close();
        return { frames, first, last };
      }, gif.toString("base64"));
      assert.equal(animation.frames, 73);
      assert.notDeepEqual(animation.first, animation.last, "the GIF paints the uploaded image");
      assert.equal(await preview(), before, "GIF rendering preserves the visible painting");
      assert.equal(await page.locator("#gif svg").count(), 1, "the button keeps its download icon");

      const seed = await page.locator("#seed").inputValue();
      const pending = save("video");
      await page.waitForFunction(() => document.querySelector("#video").disabled);
      await page.locator('[data-sample="homer"]').click();
      await page.locator("#dice").click();
      const video = await pending;
      assert.match(
        video.file.suggestedFilename(),
        new RegExp(`^autoportrait-${seed}\\.(webm|mp4)$`),
      );

      const recording = await page.context().browser().newPage();
      try {
        await recording.goto(pathToFileURL(video.path).href);
        await recording.waitForFunction(() => document.querySelector("video")?.readyState >= 2);
        const dimensions = await recording
          .locator("video")
          .evaluate((v) => [v.videoWidth, v.videoHeight]);
        assert.deepEqual(
          dimensions,
          [120, 80],
          "the recording keeps the original upload throughout",
        );
      } finally {
        await recording.close();
      }
      await page.evaluate(() => {
        window.MediaRecorder = class {
          constructor() {
            throw new Error("Encoder unavailable");
          }
        };
      });
      await page.locator("#video").click();
      await page.waitForFunction(() =>
        document.querySelector("#exportStatus").textContent.includes("Encoder unavailable"),
      );
      assert.ok(
        await page.locator("#video").isEnabled(),
        "a recorder error releases the export buttons",
      );
      assert.equal(await page.locator("#video svg").count(), 1);

      const unsupported = await page.context().browser().newPage();
      try {
        await unsupported.addInitScript(() => {
          window.MediaRecorder = undefined;
        });
        await unsupported.goto(url);
        await unsupported.waitForFunction(() => !document.querySelector("#html").disabled);
        assert.ok(await unsupported.locator("#video").isDisabled());
        assert.match(await unsupported.locator("#exportStatus").innerText(), /unavailable/);
        assert.ok(await unsupported.locator("#gif").isEnabled());
      } finally {
        await unsupported.close();
      }
      assert.deepEqual(errors, []);
      console.log("GIF, video, and offline HTML exports ok");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
  { port: 4441 },
);
