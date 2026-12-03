import { connectStream } from "./stream.js";

const $ = (id) => document.getElementById(id);

/** One table row per key; created on first sight, then only the value cell is updated. */
function rowsFor(tbody) {
  const cells = new Map();
  return (key, value, cls = "") => {
    let cell = cells.get(key);
    if (!cell) {
      const tr = tbody.insertRow();
      tr.insertCell().textContent = key;
      cell = tr.insertCell();
      cells.set(key, cell);
    }
    if (cell.textContent !== value) cell.textContent = value;
    if (cell.className !== cls) cell.className = cls;
  };
}

const frameRow = rowsFor($("frame"));
const lampRow = rowsFor($("lamps"));

function formatValue(value) {
  if (value === null) return ["null", "unknown"];
  if (typeof value === "number") return [Number.isInteger(value) ? String(value) : value.toFixed(3), ""];
  if (typeof value === "boolean") return [String(value), value ? "on" : "off"];
  return [JSON.stringify(value), ""];
}

let received = 0;
let latestFrame = null;

function renderFrame() {
  if (!latestFrame) return;
  const { lamps, ...fields } = latestFrame;
  for (const [key, value] of Object.entries(fields)) {
    if (key === "t") {
      frameRow(key, `${value} (${new Date(value).toLocaleTimeString()})`);
      continue;
    }
    frameRow(key, ...formatValue(value));
  }
  for (const [key, value] of Object.entries(lamps ?? {})) {
    const label = value === null ? "unknown" : value ? "on" : "off";
    lampRow(key, label, value === null ? "unknown" : label);
  }
  $("source").textContent = latestFrame.source ?? "none (no signal)";
  $("source").className = latestFrame.source ? "on" : "bad";
}

connectStream({
  onFrame(frame) {
    received++;
    latestFrame = frame;
  },
  onSettings(settings) {
    $("settings").textContent = JSON.stringify(settings, null, 2);
  },
  onState(state) {
    $("conn").textContent = state;
    $("conn").className = state === "open" ? "on" : "bad";
  },
});

// Render at display rate rather than per message.
(function loop() {
  renderFrame();
  requestAnimationFrame(loop);
})();

let countedSince = performance.now();
setInterval(() => {
  const now = performance.now();
  $("fps").textContent = String(Math.round((received * 1000) / (now - countedSince)));
  received = 0;
  countedSince = now;
}, 1000);

function formatAge(ms) {
  if (ms === null) return "never";
  return ms < 1000 ? `${ms} ms ago` : `${(ms / 1000).toFixed(1)} s ago`;
}

/** UDP listener state from /api/status, as [text, class]. */
function formatListener(l) {
  if (!l) return ["-", "muted"];
  if (!l.enabled) return [`disabled (port ${l.port})`, "off"];
  if (l.error) return [l.error, "bad"];
  return l.listening ? [`listening on ${l.port}`, "on"] : [`binding ${l.port}...`, "unknown"];
}

async function pollStatus() {
  try {
    const res = await fetch("/api/status", { cache: "no-store" });
    const status = await res.json();
    const tbody = $("sources");
    tbody.replaceChildren();
    for (const [name, s] of Object.entries(status.sources)) {
      const tr = tbody.insertRow();
      const state = name === status.active ? "active" : s.alive ? "alive" : "idle";
      const [udp, udpClass] = formatListener(status.listeners?.[name]);
      const values = [name, state, String(s.rate), formatAge(s.ageMs), String(s.packets), udp];
      values.forEach((v, i) => {
        const td = tr.insertCell();
        td.textContent = v;
        if (i === 1) td.className = state === "idle" ? "off" : "on";
        if (i === 5) td.className = udpClass;
      });
    }
    $("server").textContent =
      `server v${status.version}, up ${status.uptimeS} s, emitting ${status.emitRate} frames/s, ` +
      `listening on ${status.http.host}:${status.http.port}` +
      (status.demo.forced ? ", demo forced on by --demo" : "");
    $("urls").replaceChildren(
      ...status.urls.map((url) => {
        const li = document.createElement("li");
        const a = document.createElement("a");
        a.href = a.textContent = url;
        li.append(a);
        return li;
      }),
    );
  } catch {
    $("server").textContent = "status unavailable";
  }
}

pollStatus();
setInterval(pollStatus, 1000);
