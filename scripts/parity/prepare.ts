/** Generate offline fixtures on a Mac with the pinned native simulator. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mapSource, sideFromSave } from "../lite-duel";
import { LiteSaveSchema } from "@/schemas/entities/lite";

const dir = ".tnn/parity/data";
const sha = (s: Buffer | string) => createHash("sha256").update(s).digest("hex");
const native = sha(readFileSync("vendor/armata-sim/armata"));
assert.equal(native, "1a6c41ba1fc0cde147c68abfede88ad49b391ff9fda173a6fce49cb37044df7e");
async function prepare() {
  const save = LiteSaveSchema.parse(JSON.parse(readFileSync(process.argv[2], "utf8")));
  const west = await sideFromSave(save, "fixture");
  assert(save.version === 7 && west.kind === "save" && west.links === "specialists");
  assert.deepEqual(
    west.brains,
    save.slots.map((s) => s.params),
  );
  const saveId = sha(JSON.stringify(save));
  for (const kind of ["maps", "saves"]) mkdirSync(dir + "/" + kind, { recursive: true });
  writeFileSync(dir + "/saves/" + saveId + ".json", JSON.stringify(save));
  const cases = [];
  const terrains = new Set<string>();
  for (const [i, size] of ["small", "medium", "large"].entries()) {
    let accepted = 0;
    for (let n = 0; accepted < 4; n++) {
      assert(n < 100);
      const seed = String(12001 + i * 100 + n);
      const army = ["us", "europe", "eastern", "us"][accepted];
      const maps = await Promise.all([true, false].map((duel) => mapSource(seed, duel, "hard", army, size, new Map())));
      const terrain = sha(JSON.stringify(JSON.parse(maps[0].scenario).map));
      if (terrains.has(terrain)) continue;
      terrains.add(terrain);
      for (const [j, map] of maps.entries()) {
        assert.equal(Boolean(map.rival), j === 0);
        const bytes = JSON.stringify(map);
        const mapSha256 = sha(bytes);
        writeFileSync(dir + "/maps/" + mapSha256 + ".json", bytes);
        const id = size + "-" + seed + (j === 0 ? "-phalanx" : "-hard");
        const request = {
          version: 1,
          id,
          mapSha256,
          west: { saveId },
          east: j === 0 ? { script: "phalanx" } : { ai: "hard" },
          funding: "equal",
        };
        cases.push({ seed, army, size, terrain: sha(JSON.stringify(JSON.parse(map.scenario).map)), request });
        console.log(id, army, bytes.length);
      }
      accepted++;
    }
  }
  writeFileSync(dir + "/cases.json", JSON.stringify({ native, cases }, null, 2));
}
prepare().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
