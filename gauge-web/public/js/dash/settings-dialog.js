// @ts-check
import {
  FORM_SECTIONS, buildPatch, editedPaths, fieldForError, formValues, installCommand, offersStyleChoice, reconcile,
} from "./settings-model.js";

const STATUS_POLL_MS = 1000;
const SOURCE_NAMES = { mod: "BeamNG mod", outgauge: "OutGauge", demo: "Demo" };

/**
 * The settings dialog (`<dialog id="settings">` in index.html). Display
 * options are sent as soon as they change; the connection and server forms
 * have their own Save buttons. Settings that change elsewhere while it is
 * open update every field the user has not edited.
 *
 * @param {object} opts
 * @param {HTMLDialogElement} opts.dialog
 * @param {HTMLElement} opts.opener          focus returns here on close
 * @param {() => string|null} opts.streamState
 * @param {() => void} opts.resetTrip
 * @param {{ supported: boolean, active: () => boolean, toggle: () => Promise<void>, onChange: (fn: () => void) => void }} opts.fullscreen
 * @param {{ state: () => string }} opts.wakeLock
 * @param {readonly import("./styles/list.js").StyleInfo[]} opts.styles  the dashboard styles to offer (no choice shown for one)
 */
export function createSettingsDialog({ dialog, opener, streamState, resetTrip, fullscreen, wakeLock, styles }) {
  const $ = (/** @type {string} */ sel) => /** @type {HTMLElement} */ (dialog.querySelector(sel));
  /** @type {any} */
  let settings = null;
  /** @type {any} */
  let status = null;
  let statusFailed = false;
  let pollTimer = 0;

  const forms = Object.entries(FORM_SECTIONS).map(([name, fields]) => {
    const form = /** @type {HTMLFormElement} */ ($(`#form-${name}`));
    return {
      name,
      fields,
      form,
      save: /** @type {HTMLButtonElement} */ (form.querySelector("button[type=submit]")),
      error: /** @type {HTMLElement} */ (form.querySelector("[data-error]")),
      ok: /** @type {HTMLElement} */ (form.querySelector("[data-ok]")),
      /** @type {Record<string, string|boolean>} */
      baseline: {},
      saving: false,
    };
  });
  /** @typedef {typeof forms[number]} FormState */

  const input = (/** @type {FormState} */ f, /** @type {string} */ path) =>
    /** @type {HTMLInputElement} */ (f.form.elements.namedItem(path));

  /** @param {FormState} f */
  function readForm(f) {
    return Object.fromEntries(f.fields.map((field) => {
      const el = input(f, field.path);
      return [field.path, field.kind === "bool" ? el.checked : el.value];
    }));
  }

  /** Write values, touching only inputs that differ (keeps the caret where it is). @param {FormState} f @param {Record<string, string|boolean>} values */
  function writeForm(f, values) {
    for (const field of f.fields) {
      const el = input(f, field.path);
      const v = values[field.path];
      if (field.kind === "bool") {
        if (el.checked !== v) el.checked = /** @type {boolean} */ (v);
      } else if (el.value !== v) el.value = /** @type {string} */ (v);
    }
  }

  /** @param {FormState} f */
  function updateSave(f) {
    f.save.disabled = f.saving || !settings || editedPaths(f.fields, readForm(f), f.baseline).length === 0;
  }

  /** @param {FormState} f */
  function clearMessages(f) {
    f.error.textContent = "";
    f.ok.textContent = "";
    for (const field of f.fields) {
      const el = input(f, field.path);
      el.removeAttribute("aria-invalid");
      el.removeAttribute("aria-errormessage");
    }
  }

  /** @param {FormState} f */
  function resetForm(f) {
    clearMessages(f);
    f.baseline = formValues(settings, f.fields);
    writeForm(f, f.baseline);
    updateSave(f);
  }

  for (const f of forms) {
    f.error.id = `${f.name}-error`;
    f.form.addEventListener("input", (e) => {
      const el = /** @type {HTMLInputElement} */ (e.target);
      el.removeAttribute("aria-invalid");
      f.ok.textContent = "";
      updateSave(f);
    });
    f.form.addEventListener("submit", (e) => {
      e.preventDefault();
      submit(f);
    });
  }

  /** @param {FormState} f */
  async function submit(f) {
    const values = readForm(f);
    const patch = buildPatch(f.fields, values, f.baseline);
    if (!patch || f.saving) return;
    clearMessages(f);
    f.saving = true;
    updateSave(f);
    try {
      const res = await putSettings(patch);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const message = body.error ?? `The server answered ${res.status}.`;
        f.error.textContent = `Not saved: ${message}`;
        const path = fieldForError(message, f.fields);
        if (path) {
          const el = input(f, path);
          el.setAttribute("aria-invalid", "true");
          el.setAttribute("aria-errormessage", f.error.id);
          el.focus();
        }
        return;
      }
      f.baseline = formValues(body.settings, f.fields);
      writeForm(f, f.baseline);
      applySettings(body.settings);
      f.ok.textContent = body.restartRequired ? restartNotice(body.settings.http) : "Saved.";
    } catch {
      f.error.textContent = "Not saved: the server cannot be reached.";
    } finally {
      f.saving = false;
      updateSave(f);
    }
  }

  /** @param {{ host: string, port: number }} http */
  function restartNotice(http) {
    const wildcard = http.host === "0.0.0.0" || http.host === "::";
    const url = wildcard || http.host === location.hostname ? ` Then open http://${location.hostname}:${http.port}/.` : "";
    return `Saved. Restart the server to listen on ${http.host}:${http.port}.${url}`;
  }

  // Display: applied at once. The style choice is built from the style list, and shown only when there is a choice.
  $("#display-style").hidden = !offersStyleChoice(styles);
  $("#display-style .segments").replaceChildren(...styles.map(({ id, label }) => {
    const option = document.createElement("label");
    const radio = Object.assign(document.createElement("input"), { type: "radio", name: "style", value: id });
    const text = document.createElement("span");
    text.textContent = label;
    option.append(radio, text);
    return option;
  }));
  const DISPLAY = /** @type {const} */ (["style", "variant", "illumination"]);
  for (const name of DISPLAY) {
    for (const radio of dialog.querySelectorAll(`input[name=${name}]`)) {
      radio.addEventListener("change", async () => {
        const error = $("#display-error");
        error.textContent = "";
        try {
          const res = await putSettings({ display: { [name]: /** @type {HTMLInputElement} */ (radio).value } });
          const body = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(body.error ?? `The server answered ${res.status}.`);
          applySettings(body.settings);
        } catch (err) {
          error.textContent = `Not applied: ${err instanceof TypeError ? "the server cannot be reached." : /** @type {Error} */ (err).message}`;
          if (settings) renderDisplay();
        }
      });
    }
  }

  function renderDisplay() {
    for (const name of DISPLAY) {
      const radio = /** @type {HTMLInputElement|null} */ (dialog.querySelector(`input[name=${name}][value="${settings.display[name]}"]`));
      if (radio && !radio.checked) radio.checked = true;
    }
  }

  /** New settings from the server (event stream or a save). @param {any} next */
  function applySettings(next) {
    const first = !settings;
    settings = next;
    renderDisplay();
    for (const f of forms) {
      if (first || !dialog.open) {
        resetForm(f);
        continue;
      }
      const merged = reconcile(f.fields, readForm(f), f.baseline, next);
      f.baseline = merged.baseline;
      writeForm(f, merged.values);
      updateSave(f);
    }
    $("#install-command").textContent = installCommand(next.mod);
    $("#og-port-hint").textContent = String(next.outgauge.port);
    renderStatus();
  }

  $("#copy-command").addEventListener("click", async () => {
    const code = $("#install-command");
    const button = $("#copy-command");
    let copied = false;
    try {
      await navigator.clipboard.writeText(code.textContent ?? "");
      copied = true;
    } catch {
      // The Clipboard API needs a secure context; fall back to selecting the text.
      const range = document.createRange();
      range.selectNodeContents(code);
      const sel = getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      try {
        copied = document.execCommand("copy");
      } catch {
        copied = false;
      }
    }
    button.textContent = copied ? "Copied" : "Selected";
    setTimeout(() => (button.textContent = "Copy"), 1500);
  });

  // Status
  function renderStatus() {
    const state = streamState();
    $("#st-stream").textContent = statusFailed ? "not reachable" : state === "open" ? "connected" : "reconnecting...";
    $("#st-stream").className = statusFailed || state !== "open" ? "bad" : "on";
    if (!status) return;
    $("#st-active").textContent = status.active ? SOURCE_NAMES[/** @type {keyof SOURCE_NAMES} */ (status.active)] : "none (no telemetry)";
    $("#st-active").className = status.active ? "on" : "muted";

    const rows = Object.keys(SOURCE_NAMES).map((name) => {
      const tr = document.createElement("tr");
      if (name === status.active) tr.className = "active";
      const th = document.createElement("th");
      th.scope = "row";
      th.textContent = SOURCE_NAMES[/** @type {keyof SOURCE_NAMES} */ (name)];
      const [text, cls] = name === "demo" ? demoState(status.demo) : listenerState(status.listeners?.[name]);
      const state = document.createElement("td");
      state.textContent = text;
      state.className = cls;
      const rate = document.createElement("td");
      rate.className = "num";
      rate.textContent = String(status.sources?.[name]?.rate ?? 0);
      tr.append(th, state, rate);
      return tr;
    });
    $("#st-sources").replaceChildren(...rows);

    const urls = /** @type {string[]} */ (status.urls ?? []);
    if ($("#st-urls").dataset.urls !== urls.join(" ")) {
      $("#st-urls").dataset.urls = urls.join(" ");
      $("#st-urls").replaceChildren(...urls.map((url) => {
        const li = document.createElement("li");
        const a = document.createElement("a");
        a.href = a.textContent = url;
        li.append(a);
        return li;
      }));
    }

    const running = status.http;
    const pending = settings && running && (settings.http.host !== running.host || settings.http.port !== running.port);
    $("#server-running").textContent = running
      ? `Running on ${running.host}:${running.port}.${pending ? ` The saved ${settings.http.host}:${settings.http.port} is used after a restart, unless --host, --port or PORT override it.` : ""}`
      : "";
    const demoForced = Boolean(status.demo?.forced);
    $("#demo-hint").textContent = demoForced
      ? "The server was started with --demo, so the demo runs regardless of this setting."
      : "Shown only while neither the mod nor OutGauge sends data.";
  }

  /** @param {any} l @returns {[string, string]} */
  function listenerState(l) {
    if (!l) return ["-", "muted"];
    if (!l.enabled) return ["off", "muted"];
    if (l.error) return [l.error, "bad"];
    return l.listening ? [`listening on UDP ${l.port}`, "on"] : [`opening UDP ${l.port}...`, "muted"];
  }

  /** @param {any} d @returns {[string, string]} */
  function demoState(d) {
    if (!d?.running) return ["off", "muted"];
    return [d.forced ? "running (--demo)" : "running", "on"];
  }

  async function pollStatus() {
    try {
      const res = await fetch("/api/status", { cache: "no-store" });
      if (!res.ok) throw new Error();
      status = await res.json();
      statusFailed = false;
    } catch {
      statusFailed = true;
    }
    renderStatus();
    renderWakeLock();
  }

  // Dashboard
  $("#reset-trip").addEventListener("click", () => {
    resetTrip();
    $("#dashboard-ok").textContent = "Trip counter reset.";
  });
  const fsButton = /** @type {HTMLButtonElement} */ ($("#toggle-fullscreen"));
  fsButton.hidden = !fullscreen.supported;
  fsButton.addEventListener("click", () => fullscreen.toggle());
  const renderFullscreen = () => (fsButton.textContent = fullscreen.active() ? "Leave fullscreen" : "Enter fullscreen");
  fullscreen.onChange(renderFullscreen);

  function renderWakeLock() {
    const texts = {
      active: "Screen kept awake (wake lock active).",
      unavailable: "This browser cannot keep the screen awake on this connection (needs https or localhost): turn off display sleep on this device.",
      refused: "The browser refused to keep the screen awake: turn off display sleep on this device.",
      released: "Screen wake lock not active.",
    };
    $("#wake-lock").textContent = texts[/** @type {keyof texts} */ (wakeLock.state())] ?? "";
  }

  // Open / close
  // The sheet fills the dialog box, so only the backdrop hits the dialog
  // itself. Both ends of the click must be there: a text selection dragged
  // out of a field must not close it.
  let downOnBackdrop = false;
  dialog.addEventListener("pointerdown", (e) => (downOnBackdrop = e.target === dialog));
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog && downOnBackdrop) dialog.close();
  });
  $("[data-close]").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => {
    clearInterval(pollTimer);
    opener.focus();
  });

  function open() {
    if (dialog.open) return;
    if (settings) for (const f of forms) resetForm(f);
    $("#display-error").textContent = "";
    $("#dashboard-ok").textContent = "";
    renderFullscreen();
    renderWakeLock();
    renderStatus();
    dialog.showModal();
    pollStatus();
    pollTimer = setInterval(pollStatus, STATUS_POLL_MS);
    if (!settings) {
      fetch("/api/settings", { cache: "no-store" }).then((r) => r.json()).then((s) => settings ?? applySettings(s)).catch(() => {});
    }
  }

  return {
    open,
    close: () => dialog.close(),
    get isOpen() {
      return dialog.open;
    },
    applySettings,
    /** Stream state changed. */
    renderStatus,
  };
}

/** @param {object} patch */
function putSettings(patch) {
  return fetch("/api/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
}
