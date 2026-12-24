// @ts-check
import { LAMP_IDS } from "../../lamps.js";
import { STAGE } from "../../stage.js";
import { svgEl } from "../../svg.js";
import { DEV_STYLE_ID } from "../list.js";

/**
 * A deliberately crude test style for exercising style switching and
 * teardown (`?devstyle=1`, then key Y or `gaugeWeb.setStyle("dev")`): two
 * plain dials with needles that jump to the reading, a row of lamp dots, the
 * distances as text, plus a timer and a window listener that teardown must
 * remove. Not offered to users.
 * @type {import("../contract.js").DashStyle}
 */
export default {
  id: DEV_STYLE_ID,
  layout: {
    statusStrip: { x: 300, y: 932, w: 400, h: 58 },
    demoStrip: { x: 900, y: 932, w: 400, h: 58 },
    outlines: { circles: [{ cx: 500, cy: 480, r: 300 }, { cx: 1100, cy: 480, r: 300 }], rects: [] },
  },
  mount({ root, setVars, signal, resetTrip }) {
    setVars({ panel: "#101828", mark: "#9fd3ff", font: "sans-serif" });
    svgEl("rect", { width: STAGE.width, height: STAGE.height, fill: "var(--panel)" }, root);
    const dial = (/** @type {number} */ cx, /** @type {string} */ label) => {
      svgEl("circle", { cx, cy: 480, r: 300, fill: "none", stroke: "var(--mark)", "stroke-width": 4 }, root);
      const t = svgEl("text", { x: cx, y: 600, "text-anchor": "middle", "font-size": 40, fill: "var(--mark)" }, root);
      t.textContent = label;
      return svgEl("line", { x1: cx, y1: 480, x2: cx, y2: 210, stroke: "#ff5a36", "stroke-width": 8 }, root);
    };
    const needles = { rpm: dial(500, "TEST r/min"), speed: dial(1100, "TEST km/h") };
    const max = { rpm: 8000, speed: 240 };
    const lamps = Object.fromEntries(LAMP_IDS.map((id, i) =>
      [id, svgEl("circle", { cx: 440 + i * 60, cy: 60, r: 18, fill: "#ffb000", opacity: 0.1 }, root)]));
    const distance = svgEl("text", { x: 800, y: 880, "text-anchor": "middle", "font-size": 36, fill: "var(--mark)", "data-own-click": "" }, root);
    if (resetTrip) distance.addEventListener("click", resetTrip);
    const beat = svgEl("circle", { cx: 1560, cy: 40, r: 10, fill: "var(--mark)" }, root);
    let beatOn = true;
    const timer = setInterval(() => beat.setAttribute("visibility", (beatOn = !beatOn) ? "visible" : "hidden"), 500);
    addEventListener("resize", () => beat.setAttribute("r", String(10 + Math.random())), { signal });

    /** @param {"rpm"|"speed"} kind @param {number|null} value */
    const point = (kind, value) => needles[kind].setAttribute("transform", `rotate(${-135 + 270 * Math.min(1, Math.max(0, (value ?? 0) / max[kind]))} ${kind === "rpm" ? 500 : 1100} 480)`);
    /** @param {import("../contract.js").Frame|null} frame */
    const show = (frame) => {
      const on = frame?.source != null;
      point("rpm", on ? frame?.rpm : null);
      point("speed", on ? frame?.speed : null);
    };
    /** @param {Record<string, boolean>} states */
    const setLamps = (states) => {
      for (const [id, el] of Object.entries(lamps)) el.setAttribute("opacity", states[id] ? "1" : "0.1");
    };
    /** @param {import("../../odometer.js").DistanceTracker} d */
    const showDistance = (d) => {
      const text = `${d.total.toFixed(1)} km   trip ${d.trip.toFixed(1)}`;
      if (distance.textContent !== text) distance.textContent = text;
    };

    return {
      showVariant() {},
      setFrame: show,
      setLamps,
      setNight: (on) => setVars({ panel: on ? "#000000" : "#101828" }),
      render: (_now, d) => showDistance(d),
      snap(frame, state, d) {
        show(frame);
        setLamps(state.lamps);
        showDistance(d);
      },
      ready: Promise.resolve(),
      destroy() {
        clearInterval(timer);
      },
    };
  },
};
