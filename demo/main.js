import "@fontsource-variable/eb-garamond";
import "@fontsource-variable/inter";
import { paint } from "../src/index.js";
import { exportGif, exportVideo, exportHtml, videoType } from "./exports.js";

const $ = (id) => document.getElementById(id);
const canvas = $("canvas");

// BASE_URL survives any hosting shape: dev root, a subpath, with or without
// the trailing slash on the page URL. Never use page-relative asset paths.
const B = import.meta.env.BASE_URL;

const SAMPLES = {
  philip: { image: B + "philip.jpg", mask: B + "philip-mask.png" },
  vermeer: { image: B + "stock/vermeer.jpg", mask: null },
  vangogh: { image: B + "stock/vangogh.jpg", mask: null },
  homer: { image: B + "stock/homer.jpg", mask: null },
};

for (const img of document.querySelectorAll("img[data-src]")) img.src = B + img.dataset.src;

const state = {
  sample: "philip",
  ...SAMPLES.philip,
  focus: [],
  painting: null,
  total: 0,
  schedule: [],
  paper: "#fbf6ea",
  chipFor: new Map(),
  scrubPointer: null,
  position: 0,
  paused: false,
};

function currentOptions() {
  return {
    image: state.image,
    mask: state.mask,
    seed: Number($("seed").value) >>> 0,
    preset: $("preset").value,
    focus: state.focus.length ? state.focus : null,
    tempo: Number($("tempo").value),
    regions: { k: Number($("k").value) },
    brushes: { big: Number($("big").value), small: Number($("small").value) },
    acts: { sketch: Number($("sketch").value), wash: Number($("wash").value) },
    paper: state.paper,
    respectReducedMotion: true,
    onCaption: (text) => ($("caption").textContent = text),
    onProgress: (t, total) => {
      state.position = total ? t / total : 0;
      if (state.scrubPointer === null) $("scrub").value = Math.round(state.position * 1000);
      $("time").textContent = `${t.toFixed(1)}s / ${total.toFixed(1)}s`;
      highlightActive(t);
    },
    onReady: ({ regions, total, schedule }) => {
      state.total = total;
      state.schedule = schedule.filter((g) => g.kind === "wash" && g.region);
      renderLegend(regions);
      renderActsBar(schedule, total);
      canvas.parentElement.style.setProperty("--painting-aspect", canvas.width / canvas.height);
      syncControls();
    },
    onFinish: () => {
      if (state.scrubPointer === null) state.paused = true;
      syncControls();
    },
  };
}

/* ---------- the legend: regions numbered in paint order, lit while painting ---------- */

function renderLegend(regions) {
  const firstAt = new Map();
  for (const g of state.schedule) if (!firstAt.has(g.region)) firstAt.set(g.region, g.t0);
  const ordered = [...regions].sort(
    (a, b) => (firstAt.get(a.name) ?? Infinity) - (firstAt.get(b.name) ?? Infinity),
  );
  const legend = $("legend");
  legend.innerHTML = "";
  state.chipFor = new Map();
  ordered.forEach((r, i) => {
    const chip = document.createElement("span");
    chip.title = `tags: ${r.tags.join(", ")} · ${(r.area * 100).toFixed(0)}% of the picture`;
    const dot = document.createElement("i");
    dot.style.background = `rgb(${r.color.join(",")})`;
    chip.appendChild(dot);
    chip.appendChild(document.createTextNode(`${i + 1} · ${r.name}`));
    legend.appendChild(chip);
    state.chipFor.set(r.name, chip);
  });
}

function highlightActive(t) {
  let active = null;
  for (const g of state.schedule) if (t >= g.t0 && t <= g.t1) active = g.region;
  for (const [name, chip] of state.chipFor) chip.classList.toggle("painting", name === active);
}

/* the act track under the scrubber: the same colors as the README legend */
function renderActsBar(schedule, total) {
  const sketchEnd = Math.max(0, ...schedule.filter((g) => g.kind === "sketch").map((g) => g.t1));
  const washEnd = Math.max(
    sketchEnd,
    ...schedule.filter((g) => g.kind === "wash").map((g) => g.t1),
  );
  const a = ((sketchEnd / total) * 100).toFixed(1);
  const b = ((washEnd / total) * 100).toFixed(1);
  $("acts").style.background =
    `linear-gradient(to right, #6b6257 0 ${a}%, #a75b34 ${a}% ${b}%, #3e7d74 ${b}% 100%)`;
}

/* ---------- focus pins ---------- */

function renderPins() {
  const pins = $("pins");
  pins.innerHTML = "";
  $("clearFocus").hidden = !state.focus.length;
  state.focus.forEach((f, i) => {
    const pin = document.createElement("button");
    pin.className = "pin";
    pin.type = "button";
    pin.title = `Remove focus point ${i + 1}`;
    pin.setAttribute("aria-label", pin.title);
    pin.style.left = `${f.x * 100}%`;
    pin.style.top = `${f.y * 100}%`;
    pin.textContent = String(i + 1);
    pin.addEventListener("click", (e) => {
      e.stopPropagation();
      state.focus.splice(i, 1);
      renderPins();
      const fallback = $("focusMode").checked ? canvas : $("focusMode");
      (pins.children[Math.min(i, pins.children.length - 1)] || fallback).focus({
        preventScroll: true,
      });
      replan();
    });
    pins.appendChild(pin);
  });
}

let cursor = { x: 0.5, y: 0.5 };
function addPoint(x, y) {
  state.focus.push({ x, y });
  renderPins();
  replan();
}

$("focusMode").addEventListener("change", () => {
  const enabled = $("focusMode").checked;
  $("focusHelp").hidden = !enabled;
  if (enabled) {
    canvas.tabIndex = 0;
    canvas.setAttribute("aria-describedby", "focusHelp");
    canvas.focus();
  } else {
    canvas.removeAttribute("tabindex");
    canvas.removeAttribute("aria-describedby");
  }
});

canvas.addEventListener("keydown", (e) => {
  if (!$("focusMode").checked || e.altKey || e.metaKey || e.ctrlKey) return;
  const offsets = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (offsets[e.key]) {
    const [dx, dy] = offsets[e.key];
    const clamp = (value) => Math.max(0, Math.min(1, value));
    cursor = { x: clamp(cursor.x + dx * 0.05), y: clamp(cursor.y + dy * 0.05) };
    $("focusCursor").style.left = `${cursor.x * 100}%`;
    $("focusCursor").style.top = `${cursor.y * 100}%`;
  } else if (e.key === "Enter" || e.key === " ") {
    if (!e.repeat && state.total) addPoint(cursor.x, cursor.y);
  } else {
    return;
  }
  e.preventDefault();
});

canvas.addEventListener("click", (e) => {
  if (!$("focusMode").checked || !state.total) return;
  const r = canvas.getBoundingClientRect();
  addPoint((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
});

$("clearFocus").addEventListener("click", (e) => {
  e.preventDefault();
  state.focus = [];
  renderPins();
  replan();
});

/* ---------- run ---------- */

function syncControls() {
  const ready = state.total > 0;
  const finished = state.painting?.finished && ready;
  const action = finished ? "Replay" : state.paused ? "Resume" : "Pause";
  $("pause").textContent = action === "Pause" ? "❚❚" : "▶";
  $("pause").setAttribute("aria-label", action + " painting");
  $("pause").title = action + " painting (space)";
  $("pause").disabled = $("scrub").disabled = $("paint").disabled = !ready;
  $("finish").disabled = !ready || finished;
  updateExportControls(ready);
}

// Keep the playhead and pause state while editing the same picture. In
// particular, a finished canvas is a useful surface for placing more pins.
function replan() {
  start(true);
}

function start(keepPosition = false) {
  state.painting?.dispose();
  $("portraitist").textContent = state.mask
    ? "portraitist (subject first)"
    : "portraitist (center first)";
  $("landscapist").textContent = state.mask
    ? "landscapist (world first)"
    : "landscapist (edges first)";
  state.painting = null;
  state.total = 0;
  state.schedule = [];
  state.scrubPointer = null;
  if (!keepPosition) {
    state.paused = false;
    state.position = 0;
    renderLegend([]);
    $("acts").style.background = "";
    $("scrub").value = 0;
    $("time").textContent = "";
    $("caption").textContent = "Preparing painting…";
    canvas.getContext("2d").clearRect(0, 0, canvas.width, canvas.height);
  }
  syncControls();
  const painting = paint(canvas, { ...currentOptions(), autostart: !keepPosition });
  state.painting = painting;
  painting.ready
    .then(() => {
      if (state.painting !== painting) return;
      if (keepPosition) seek(state.position * painting.total);
      else if (document.hidden) painting.pause();
    })
    .catch(() => {
      if (state.painting !== painting) return;
      // The demo can still paint without its optional figure mask.
      if (state.mask === SAMPLES.philip.mask) {
        state.mask = null;
        start(keepPosition);
        return;
      }
      state.total = 0;
      state.painting = null;
      $("caption").textContent = "Couldn’t prepare this painting. Choose another picture.";
      syncControls();
    });
}

for (const [id, out, fmt] of [
  ["tempo", "tempoOut", (v) => `${Number(v)}×`],
  ["k", "kOut", (v) => v],
  ["big", "bigOut", (v) => v],
  ["small", "smallOut", (v) => v],
  ["sketch", "sketchOut", (v) => `${v}s`],
  ["wash", "washOut", (v) => `${v}s`],
]) {
  $(id).addEventListener("input", () => ($(out).textContent = fmt($(id).value)));
  $(id).addEventListener("change", replan);
}
$("preset").addEventListener("change", replan);
$("seed").addEventListener("change", () => {
  const input = $("seed");
  input.value = String(Math.min(0xffffffff, Math.max(0, Math.trunc(input.valueAsNumber) || 0)));
  replan();
});
for (const btn of document.querySelectorAll("#papers button")) {
  btn.style.background = btn.dataset.paper;
  btn.addEventListener("click", () => {
    state.paper = btn.dataset.paper;
    markPaper();
    replan();
  });
}
function markPaper() {
  for (const b of document.querySelectorAll("#papers button")) {
    const selected = b.dataset.paper === state.paper;
    b.classList.toggle("active", selected);
    b.setAttribute("aria-pressed", String(selected));
  }
}
markPaper();
$("dice").addEventListener("click", rollSeed);
function replay() {
  if (!state.total) return;
  state.paused = false;
  state.painting.play();
  syncControls();
}

$("paint").addEventListener("click", replay);
$("finish").addEventListener("click", () => state.painting?.finish());

function rollSeed() {
  $("seed").value = (Math.random() * 0xffffffff) >>> 0;
  replan();
}

/* ---------- picture sources ---------- */

let selection = 0;
function release(url) {
  if (url?.startsWith("blob:")) URL.revokeObjectURL(url);
}

function uploadMessage(message = "") {
  $("uploadStatus").textContent = message;
  $("uploadStatus").hidden = !message;
}

for (const btn of document.querySelectorAll("[data-sample]")) {
  btn.addEventListener("click", () => {
    selection++;
    $("maskFile").disabled = false;
    uploadMessage();
    release(state.image);
    release(state.mask);
    state.sample = btn.dataset.sample;
    Object.assign(state, SAMPLES[state.sample]);
    state.focus = [];
    renderPins();
    markSample(btn);
    start();
  });
}

function markSample(active) {
  for (const b of document.querySelectorAll("[data-sample]")) {
    const selected = b === active;
    b.classList.toggle("active", selected);
    b.setAttribute("aria-pressed", String(selected));
  }
}

async function takeFile(input, key) {
  const file = input.files[0];
  input.value = "";
  if (!file) return;
  const request = ++selection;
  let url = URL.createObjectURL(file);
  uploadMessage();
  $("maskFile").disabled = key === "image";
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (request !== selection) return;
    release(state[key]);
    if (key === "image") {
      release(state.mask);
      state.mask = null;
      state.sample = null;
      state.focus = [];
      markSample(null);
      renderPins();
    }
    state[key] = url;
    url = null;
    start(key === "mask");
  } catch {
    if (request === selection) uploadMessage(`Couldn’t read ${file.name}. Choose another image.`);
  } finally {
    release(url);
    if (request === selection) $("maskFile").disabled = false;
  }
}

$("imageFile").addEventListener("change", (e) => takeFile(e.target, "image"));
$("maskFile").addEventListener("change", (e) => takeFile(e.target, "mask"));

/* ---------- timeline: pause and scrub ---------- */

function togglePause() {
  if (!state.total) return;
  if (state.painting.finished) return replay();
  state.paused = !state.paused;
  if (state.paused) state.painting.pause();
  else resumeIfPlaying();
  syncControls();
}

function resumeIfPlaying() {
  if (state.total && !state.paused && state.scrubPointer === null && !document.hidden)
    state.painting.resume();
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) state.painting?.pause();
  else resumeIfPlaying();
});

$("pause").addEventListener("click", togglePause);

const scrub = $("scrub");
scrub.addEventListener("pointerdown", (e) => {
  if (!state.total || !e.isPrimary || e.button !== 0) return;
  // WebKit needs the range thumb's native capture to track the drag.
  state.scrubPointer = e.pointerId;
  state.painting.pause();
});

function seek(time) {
  if (!state.total) return;
  state.painting.seek(time);
  resumeIfPlaying();
  syncControls();
}

scrub.addEventListener("input", () => seek((Number(scrub.value) / 1000) * state.total));
function endScrub(e) {
  if (state.scrubPointer === null || (e.type !== "blur" && e.pointerId !== state.scrubPointer))
    return;
  state.scrubPointer = null;
  if (state.painting?.finished) state.paused = true;
  resumeIfPlaying();
  syncControls();
}
window.addEventListener("pointerup", endScrub);
window.addEventListener("pointercancel", endScrub);
window.addEventListener("blur", endScrub);

/* ---------- keyboard ---------- */

document.addEventListener("keydown", (e) => {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.repeat) return;
  if (e.target.closest("input, select, textarea, [contenteditable=true]")) return;
  if (e.key === " ") {
    if (e.target.closest("button, a, label")) return;
    e.preventDefault();
    togglePause();
  } else if (e.key === "r") {
    replay();
  } else if (e.key === "s") {
    rollSeed();
  } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    if (!state.total) return;
    e.preventDefault();
    const dt = state.total * 0.02 * (e.key === "ArrowRight" ? 1 : -1);
    seek(state.painting.time + dt);
  }
});

/* ---------- exports ---------- */

let exporting = false;
const recordingType = videoType();

function updateExportControls(ready) {
  for (const id of ["gif", "video", "html"]) {
    $(id).disabled = !ready || exporting || (id === "video" && !recordingType);
  }
  if (!recordingType && $("exportStatus").hidden) exportStatus("");
}

function exportStatus(message) {
  const text = message || (recordingType ? "" : "Video recording is unavailable in this browser.");
  $("exportStatus").textContent = text;
  $("exportStatus").hidden = !text;
}

async function exportPainting(button, label, render) {
  const contents = [...button.childNodes];
  exporting = true;
  updateExportControls(Boolean(state.total));
  button.textContent = label;
  exportStatus("");
  try {
    // Capture the controls and focus points before fetching either image.
    const options = structuredClone(
      Object.fromEntries(Object.entries(currentOptions()).filter(([key]) => !key.startsWith("on"))),
    );
    delete options.respectReducedMotion;
    const { blob, extension } = await render(options);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `autoportrait-${options.seed}.${extension}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  } catch (error) {
    exportStatus(`Could not export this painting. ${error.message}`);
  } finally {
    button.replaceChildren(...contents);
    exporting = false;
    updateExportControls(Boolean(state.total));
  }
}

for (const [id, label, render] of [
  ["gif", "Rendering GIF", exportGif],
  ["video", "Recording video", (options) => exportVideo(options, recordingType)],
  ["html", "Saving HTML", exportHtml],
]) {
  $(id).addEventListener("click", () => exportPainting($(id), label, render));
}

/* ---------- boot ---------- */

markPaper();
markSample(state.sample ? document.querySelector(`[data-sample="${state.sample}"]`) : null);
renderPins();
start();
