import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatDistance, formatDuration, formatSpeed, formatTurnDistance, ordinal } from "../public/js/map/format.js";

const each = (fn, cases) => cases.forEach(([x, text]) => assert.equal(fn(x), text, `${x}`));

describe("map page formatting", () => {
  it("rounds distances to what can be read at a glance", () => {
    each(formatDistance, [
      [-5, "0 m"], [4, "0 m"], [16, "20 m"], [94, "90 m"], [96, "100 m"], [124, "100 m"], [126, "150 m"], [970, "950 m"],
      [976, "1 km"], [1240, "1.2 km"], [3040, "3 km"], [15_260, "15.3 km"], [99_960, "100 km"], [345_600, "346 km"],
    ]);
  });

  it("says now for a turn right here", () => {
    each(formatTurnDistance, [[0, "Now"], [14.9, "Now"], [15, "20 m"], [400, "400 m"]]);
  });

  it("gives times in minutes and hours", () => {
    each(formatDuration, [[0, "1 min"], [89, "1 min"], [91, "2 min"], [412, "7 min"], [3570, "1 h"], [3900, "1 h 5 min"], [7200, "2 h"], [93_600, "26 h"]]);
  });

  it("gives speeds in km/h", () => {
    each(formatSpeed, [[0, "0"], [-0.01, "0"], [13.9, "50"], [27.8, "100"]]);
  });

  it("counts exits", () => {
    each(ordinal, [[1, "1st"], [2, "2nd"], [3, "3rd"], [4, "4th"], [11, "11th"], [12, "12th"], [13, "13th"], [21, "21st"], [30, "30th"]]);
  });
});
