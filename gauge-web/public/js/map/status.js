// @ts-check
import { connectionMessage } from "../dash/status-line.js";

/**
 * What the status pill should say about the connection and the game, or null
 * when the car's position is known.
 * @param {"connecting"|"open"|"closed"|null} streamState
 * @param {{ source: string|null, camera: boolean, lat: number|null }|null} nav  latest nav event
 */
export function navMessage(streamState, nav) {
  const connection = connectionMessage(streamState, nav);
  // Only the BeamNG.Earth level sends a position: the dashboard may be working while this page waits.
  if (streamState === "open" && connection !== null) return "Waiting for data from BeamNG.Earth";
  if (connection !== null || !nav) return connection;
  if (nav.camera) return "Free camera";
  if (nav.lat === null) return "Waiting for the car's position";
  return null;
}
