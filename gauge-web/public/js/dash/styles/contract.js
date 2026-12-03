// @ts-check
/**
 * The contract between the dashboard core and a dashboard style (one cluster
 * design, e.g. the Carina). Types only; nothing to import at run time.
 *
 * The core owns the page: the 1600 x 1000 stage and its scaling, the event
 * stream and settings, variant selection (variants.js), the distance tracker
 * and its persistence (odometer.js), the lamp rules and the illumination
 * rule (lamps.js), the status line and DEMO tag, controls, keys, the
 * settings dialog, static and script modes, and switching styles
 * (style-host.js). It feeds the mounted style through a StyleInstance.
 *
 * A style owns everything drawn on the stage: layout, the faces of its 6k
 * and 8k variants, palettes and lighting, lamp placement, the odometer and
 * trip readout, needle tuning and rest behaviour, decoration, and its CSS
 * (in css/styles/<id>.css, scoped under `.style-<id>`). It builds these
 * from the core's parts where they fit: the generic dial renderer (dial.js),
 * needles (needle.js), the needle and thermal gauge physics (needle-physics.js,
 * driven by motion.js with the style's tuning), drum counters (counters.js),
 * the lamp panel and bulb fades (lamp-panel.js), pictograms (icons.js),
 * baked bitmaps (bake.js) and palette blending (palette.js).
 *
 * Lifecycle: `mount` builds the style into `ctx.root`. Live, the core then
 * calls showVariant, setFrame, setLamps and setNight whenever their inputs
 * change and render once per animation frame; static mode calls showVariant
 * and snap once. On teardown the core aborts `ctx.signal`, calls `destroy`,
 * removes `ctx.root` and the CSS variables set through `ctx.setVars`, and
 * revokes the blob: URLs of `<image>` elements in `ctx.root` once `ready`
 * has settled. Only one style is mounted at a time (the old one fades out
 * and is torn down before the new one is built), so ids in <defs> may be
 * fixed strings. A style must not run its own requestAnimationFrame loop.
 */

/** @typedef {import("../variants.js").VariantName} VariantName */
/** @typedef {import("../odometer.js").DistanceTracker} DistanceTracker */
/** @typedef {{ cx: number, cy: number, r: number }} Circle */
/** @typedef {{ x: number, y: number, w: number, h: number }} Rect */

/**
 * A telemetry frame as streamed by the server (format in server/telemetry.js),
 * or the reduced frame static mode builds from the URL. `source` null: no signal.
 * @typedef {{ source: string|null, [key: string]: any }} Frame
 */

/**
 * A registered style. Its id and label are listed in styles/list.js.
 * @typedef {object} DashStyle
 * @property {string} id
 * @property {StyleLayout} layout
 * @property {(ctx: StyleContext) => StyleInstance} mount
 * @property {import("../lamps.js").LampRules} [lampRules]
 *   optional lamp behaviour the style opts into (e.g. a synthesised bulb check)
 */

/**
 * The parts of a style's layout the core draws into (stage units).
 * @typedef {object} StyleLayout
 * @property {Rect} statusStrip   free strip for the dim connection status line
 * @property {Rect} demoStrip     free strip for the DEMO tag
 * @property {{ circles: Circle[], rects: Rect[] }} outlines  reserved slots, outlined by `?slots=1`
 */

/**
 * What the core hands a style when mounting it.
 * @typedef {object} StyleContext
 * @property {SVGGElement} root
 *   the style's own group in the stage (class "style style-<id>"): everything
 *   it draws goes in here, its <defs> included
 * @property {(vars: Record<string, string>) => void} setVars
 *   set palette entries as CSS custom properties on the page (camelCase key
 *   -> --kebab-case). Every style sets at least `panel` (the stage
 *   background, also used for the letterbox bars), `mark` (the status line
 *   text) and `font`.
 * @property {AbortSignal} signal
 *   aborted on teardown: pass it to addEventListener for any listener outside
 *   `root`, and check it in async work that may finish late
 * @property {(() => void)|null} resetTrip
 *   reset the trip (e.g. from a click on the readout); null in static mode.
 *   Mark elements with their own click handling with a `data-own-click`
 *   attribute, so a double-click there does not toggle fullscreen.
 */

/**
 * The state static mode shows at once.
 * @typedef {object} SnapState
 * @property {Record<string, boolean>} lamps  lamp id -> lit
 * @property {boolean} night                  illumination wanted
 * @property {string|null} [clock]            fixed time of day "HH:MM" for a clock (null: the device's)
 * @property {"odo"|"trip"|null} [readout]    distance shown by a switchable readout (null: the style's choice)
 */

/**
 * A mounted style, driven by the core.
 * @typedef {object} StyleInstance
 * @property {(variant: VariantName) => void} showVariant
 *   show the 6k or 8k faces (called again whenever the choice changes)
 * @property {(frame: Frame|null, now: number) => void} setFrame
 *   a new frame (null: no stream), `now` its arrival time in ms: retarget needles and gauges
 * @property {(lamps: Record<string, boolean>) => void} setLamps
 *   lamp states for the ids in LAMP_IDS (lamps.js resolveLamps)
 * @property {(on: boolean) => void} setNight
 *   whether the dash illumination is wanted (lamps.js illuminationWanted);
 *   what that looks like is the style's lighting model
 * @property {(now: number, distance: DistanceTracker) => void} render
 *   once per animation frame, live only: advance motion and fades, write the DOM, show the distances
 * @property {(frame: Frame|null, state: SnapState, distance: DistanceTracker) => void} snap
 *   static mode: show the state at once, without motion or fades
 * @property {Promise<unknown>} ready
 *   settles once bitmaps baked after mounting (e.g. night glow) are in place
 * @property {() => void} destroy
 *   stop the style's own timers; the core does the rest of the teardown
 * @property {Record<string, unknown>} [debug]  exposed as `gaugeWeb.style.debug` for the console
 */

export {};
