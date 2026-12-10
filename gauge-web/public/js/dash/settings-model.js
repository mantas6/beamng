// @ts-check
/**
 * Pure helpers for the settings dialog: form fields that are saved with an
 * explicit Save button, the patch they send, merging settings that change
 * elsewhere while the user is editing, and the mod install command.
 *
 * Form values are what the inputs hold: strings for text fields, booleans
 * for checkboxes. A field is "edited" when its value differs from the last
 * value the server reported (its baseline).
 *
 * @typedef {{ path: string, kind: "port"|"host"|"bool" }} Field
 * @typedef {Record<string, string|boolean>} FormValues  keyed by field path
 */

/** Fields behind each Save button. */
export const FORM_SECTIONS = Object.freeze({
  connection: Object.freeze(/** @type {Field[]} */ ([
    { path: "outgauge.enabled", kind: "bool" },
    { path: "outgauge.port", kind: "port" },
    { path: "mod.enabled", kind: "bool" },
    { path: "mod.port", kind: "port" },
    { path: "mod.targetHost", kind: "host" },
    { path: "demo", kind: "bool" },
  ])),
  server: Object.freeze(/** @type {Field[]} */ ([
    { path: "http.host", kind: "host" },
    { path: "http.port", kind: "port" },
  ])),
});

/**
 * Whether the Display section offers a choice of dashboard style: only when
 * there is more than one to choose from.
 * @param {readonly unknown[]} styles  the style list (styles/list.js STYLES)
 */
export const offersStyleChoice = (styles) => styles.length > 1;

/** Defaults baked into scripts/install-mod.sh. */
export const INSTALL_DEFAULTS = Object.freeze({ host: "127.0.0.1", port: 4445 });

/** @param {any} obj @param {string} path */
export function getPath(obj, path) {
  return path.split(".").reduce((o, key) => (o == null ? undefined : o[key]), obj);
}

/** The form value for a field from a settings object. @param {any} settings @param {Field} field */
export function formValue(settings, field) {
  const v = getPath(settings, field.path);
  return field.kind === "bool" ? v === true : v == null ? "" : String(v);
}

/** @param {any} settings @param {readonly Field[]} fields @returns {FormValues} */
export function formValues(settings, fields) {
  return Object.fromEntries(fields.map((f) => [f.path, formValue(settings, f)]));
}

/**
 * The value to send for a form value. Ports that are not plain digits are
 * sent as typed, so the server's validation message explains the problem.
 * @param {Field} field @param {string|boolean} value
 */
export function parseField(field, value) {
  if (field.kind === "bool") return value === true;
  const text = String(value).trim();
  return field.kind === "port" && /^\d+$/.test(text) ? Number(text) : text;
}

/** @param {Field} field @param {string|boolean} a @param {string|boolean} b */
const same = (field, a, b) => parseField(field, a) === parseField(field, b);

/**
 * Paths of fields whose value differs from the baseline.
 * @param {readonly Field[]} fields @param {FormValues} values @param {FormValues} baseline
 */
export function editedPaths(fields, values, baseline) {
  return fields.filter((f) => !same(f, values[f.path], baseline[f.path])).map((f) => f.path);
}

/**
 * Nested partial settings with only the edited fields, or null when nothing changed.
 * @param {readonly Field[]} fields @param {FormValues} values @param {FormValues} baseline
 */
export function buildPatch(fields, values, baseline) {
  const edited = new Set(editedPaths(fields, values, baseline));
  if (edited.size === 0) return null;
  /** @type {Record<string, any>} */
  const patch = {};
  for (const f of fields) {
    if (!edited.has(f.path)) continue;
    const keys = f.path.split(".");
    const last = /** @type {string} */ (keys.pop());
    let o = patch;
    for (const k of keys) o = o[k] ??= {};
    o[last] = parseField(f, values[f.path]);
  }
  return patch;
}

/**
 * Settings changed elsewhere (another device, the API) while the form is
 * open: fields the user has not edited take the new value, edited ones keep
 * what the user typed. The baseline always follows the server.
 * @param {readonly Field[]} fields @param {FormValues} values @param {FormValues} baseline @param {any} incoming
 * @returns {{ values: FormValues, baseline: FormValues }}
 */
export function reconcile(fields, values, baseline, incoming) {
  const next = formValues(incoming, fields);
  const edited = new Set(editedPaths(fields, values, baseline));
  return {
    values: Object.fromEntries(fields.map((f) => [f.path, edited.has(f.path) ? values[f.path] : next[f.path]])),
    baseline: next,
  };
}

/**
 * The field a server validation message is about ("outgauge.port must be ..."), if any.
 * @param {string} message @param {readonly Field[]} fields
 */
export function fieldForError(message, fields) {
  const m = /^(?:missing setting |unknown setting )?"?([\w.]+)"?/.exec(message);
  return fields.find((f) => f.path === m?.[1])?.path ?? null;
}

/**
 * The install command for the mod's target, leaving out flags equal to the script's defaults.
 * @param {{ targetHost: string, port: number }} mod
 */
export function installCommand(mod) {
  const args = ["scripts/install-mod.sh"];
  if (mod.targetHost !== INSTALL_DEFAULTS.host) args.push("--host", shellQuote(mod.targetHost));
  if (mod.port !== INSTALL_DEFAULTS.port) args.push("--port", String(mod.port));
  return args.join(" ");
}

/** Quote for a POSIX shell when needed (host names and IPs never need it). @param {string} s */
function shellQuote(s) {
  return /^[\w.:%@+-]+$/.test(s) ? s : `'${s.replaceAll("'", `'\\''`)}'`;
}
