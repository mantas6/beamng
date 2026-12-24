// @ts-check
import { parseArgs } from "node:util";

/**
 * Startup options: where the server listens. Unlike the settings, they are
 * fixed for a run and not changed from the dashboard.
 *
 * @typedef {object} Config
 * @property {string} host          HTTP listen address
 * @property {number} port          HTTP port
 * @property {number} modPort       UDP port for the gauge-web mod
 * @property {number} outgaugePort  UDP port for OutGauge
 * @property {boolean} demo         run the demo drive regardless of the setting
 * @property {boolean} help
 */

/** @type {Readonly<Omit<Config, "help">>} */
export const DEFAULT_CONFIG = Object.freeze({
  host: "0.0.0.0",
  port: 8500,
  modPort: 4445,
  outgaugePort: 4444,
  demo: false,
});

export const USAGE = `Usage: gauge-web [options]   (from a checkout: node server/index.js [options])

  --host <addr>          HTTP listen address (default ${DEFAULT_CONFIG.host})
  --port <n>             HTTP port (default ${DEFAULT_CONFIG.port}; also the PORT env var)
  --mod-port <n>         UDP port for the gauge-web mod (default ${DEFAULT_CONFIG.modPort});
                         must match the port the mod was installed with
  --outgauge-port <n>    UDP port for OutGauge (default ${DEFAULT_CONFIG.outgaugePort})
  --demo                 run the built-in demo drive regardless of settings
  -h, --help             show this help

Settings are stored in $GAUGE_WEB_DATA_DIR/settings.json (default ./data).`;

export class ConfigError extends Error {}

/** @param {string} name @param {string} text */
function parsePort(name, text) {
  const n = /^\d{1,5}$/.test(text) ? Number(text) : NaN;
  if (!(n >= 1 && n <= 65535)) throw new ConfigError(`${name} must be a port from 1 to 65535, not "${text}"`);
  return n;
}

/**
 * Parse command-line arguments (without node and the script) and the
 * environment. Throws ConfigError for invalid values.
 * @param {string[]} argv
 * @param {Record<string, string|undefined>} [env]
 * @returns {Config}
 */
export function parseConfig(argv, env = {}) {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        host: { type: "string" },
        port: { type: "string" },
        "mod-port": { type: "string" },
        "outgauge-port": { type: "string" },
        demo: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    }));
  } catch (err) {
    throw new ConfigError(/** @type {Error} */ (err).message);
  }
  const port = values.port ?? env.PORT;
  const host = values.host ?? DEFAULT_CONFIG.host;
  if (host.length === 0 || /\s/.test(host)) throw new ConfigError(`--host must be a host name or IP address, not "${host}"`);
  const config = {
    host,
    port: port === undefined ? DEFAULT_CONFIG.port : parsePort(values.port === undefined ? "PORT" : "--port", port),
    modPort: values["mod-port"] === undefined ? DEFAULT_CONFIG.modPort : parsePort("--mod-port", values["mod-port"]),
    outgaugePort: values["outgauge-port"] === undefined ? DEFAULT_CONFIG.outgaugePort : parsePort("--outgauge-port", values["outgauge-port"]),
    demo: Boolean(values.demo),
    help: Boolean(values.help),
  };
  if (config.modPort === config.outgaugePort) throw new ConfigError("--mod-port and --outgauge-port must be different");
  return config;
}
