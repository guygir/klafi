import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { catalogExtrasFromStudio, expandPublicCatalog } from "../app/server/public-catalog.js";
import { visiblePlayerCards } from "../app/server/visible-sets.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cards = JSON.parse(await readFile(path.join(root, "app/data/cards.json"), "utf8"));
const specials = JSON.parse(await readFile(path.join(root, "app/data/specials-content.json"), "utf8"));
const studio = JSON.parse(await readFile(path.join(root, "app/data/studio-content.json"), "utf8"));
const set5 = JSON.parse(await readFile(path.join(root, "docs/intake/research/set5-wip-pool.json"), "utf8"));
const set6 = JSON.parse(await readFile(path.join(root, "docs/intake/research/set6-wip-pool.json"), "utf8"));
const set7 = JSON.parse(await readFile(path.join(root, "docs/intake/research/set7-wip-pool.json"), "utf8"));
const set8 = JSON.parse(await readFile(path.join(root, "docs/intake/research/set8-wip-pool.json"), "utf8"));
const set9 = JSON.parse(await readFile(path.join(root, "docs/intake/research/set9-wip-pool.json"), "utf8"));
const set10 = JSON.parse(await readFile(path.join(root, "docs/intake/research/set10-wip-pool.json"), "utf8"));
const set11 = JSON.parse(await readFile(path.join(root, "docs/intake/research/set11-wip-pool.json"), "utf8"));
const set12 = JSON.parse(await readFile(path.join(root, "docs/intake/research/set12-wip-pool.json"), "utf8"));
const set13 = JSON.parse(await readFile(path.join(root, "docs/intake/research/set13-wip-pool.json"), "utf8"));
const expanded = expandPublicCatalog(cards, specials, catalogExtrasFromStudio(studio, set5, set6, set7, set8, set9, set10, set11, set12, set13));
const catalog = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  cards: visiblePlayerCards(expanded),
  allCards: expanded,
};
const out = path.join(root, "app/public/catalog.json");
await writeFile(out, `${JSON.stringify(catalog)}\n`);
console.log(`Wrote ${path.relative(root, out)} (${catalog.cards.length} cards)`);
