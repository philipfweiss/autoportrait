import { GIFEncoder, quantize, applyPalette } from "gifenc";
import { paint } from "../src/index.js";

// Start both reads before yielding. A subsequent upload can safely revoke its
// old object URL while the export keeps the original bytes.
async function embedImage(src) {
  if (!src) return null;
  const response = await fetch(src);
  if (!response.ok) throw new Error("The picture could not be loaded.");
  const blob = await response.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("The picture could not be read."));
    reader.readAsDataURL(blob);
  });
}

async function snapshot(options) {
  const [image, mask] = await Promise.all([embedImage(options.image), embedImage(options.mask)]);
  return { ...options, image, mask };
}

export async function exportHtml(options) {
  const [opts, { default: engine }] = await Promise.all([
    snapshot(options),
    import("virtual:autoportrait-engine"),
  ]);
  const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Autoportrait</title>
<body style="margin:0;display:grid;place-items:center;min-height:100vh;background:${opts.paper}">
<canvas id="autoportrait" aria-label="Watercolor painting" style="max-width:min(92vw,640px);max-height:92vh;object-fit:contain"></canvas>
<script>
${engine.replace(/<\/script/gi, "<\\/script")}
Autoportrait.paint(document.getElementById("autoportrait"), ${JSON.stringify(opts).replaceAll("<", "\\u003c")});
</script>
</body>
</html>`;
  return { blob: new Blob([html], { type: "text/html" }), extension: "html" };
}

export async function exportGif(options) {
  const canvas = document.createElement("canvas");
  const p = paint(canvas, { ...(await snapshot(options)), autostart: false });
  try {
    await p.ready;
    const scale = Math.min(1, 480 / Math.max(canvas.width, canvas.height));
    const small = document.createElement("canvas");
    small.width = Math.max(1, Math.round(canvas.width * scale));
    small.height = Math.max(1, Math.round(canvas.height * scale));
    const { width, height } = small;
    const ctx = small.getContext("2d", { willReadFrequently: true });
    function pixels(fraction) {
      p.seek(fraction * p.total);
      ctx.drawImage(canvas, 0, 0, width, height);
      return ctx.getImageData(0, 0, width, height).data;
    }

    const sample = new Uint8Array(width * height * 4 * 3);
    [0.15, 0.5, 1].forEach((f, i) => sample.set(pixels(f), i * width * height * 4));
    const palette = quantize(sample, 256);
    const gif = GIFEncoder();
    const frames = 72;
    for (let i = 0; i <= frames; i++) {
      gif.writeFrame(applyPalette(pixels(i / frames), palette), width, height, {
        ...(i === 0 ? { palette } : {}),
        delay: i === frames ? 1800 : 90,
      });
      await new Promise((resolve) => setTimeout(resolve));
    }
    gif.finish();
    return { blob: new Blob([gif.bytes()], { type: "image/gif" }), extension: "gif" };
  } finally {
    p.dispose();
  }
}

export function videoType() {
  if (typeof MediaRecorder === "undefined" || !HTMLCanvasElement.prototype.captureStream)
    return null;
  return ["video/webm;codecs=vp9", "video/webm", "video/mp4"].find((type) =>
    MediaRecorder.isTypeSupported(type),
  );
}

export async function exportVideo(options, mimeType) {
  const canvas = document.createElement("canvas");
  let stream;
  let recorder;
  let hold;
  const p = paint(canvas, {
    ...(await snapshot(options)),
    autostart: false,
    onFinish: () => {
      hold = setTimeout(() => recorder.stop(), 400);
    },
  });
  try {
    await p.ready;
    p.seek(0);
    stream = canvas.captureStream(30);
    recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 8_000_000 });
    const chunks = [];
    const blob = await new Promise((resolve, reject) => {
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      recorder.onerror = () => reject(new Error("The browser could not record the video."));
      recorder.onstop = () =>
        chunks.length
          ? resolve(new Blob(chunks, { type: recorder.mimeType }))
          : reject(new Error("The browser returned an empty recording."));
      recorder.start(250);
      p.play();
    });
    return { blob, extension: blob.type.startsWith("video/mp4") ? "mp4" : "webm" };
  } finally {
    clearTimeout(hold);
    if (recorder?.state === "recording") recorder.stop();
    stream?.getTracks().forEach((track) => track.stop());
    p.dispose();
  }
}
