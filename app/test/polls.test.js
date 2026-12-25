import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { pollPercents } from "../public/polls.js";
import { createKalpiApp } from "../server/app.js";
import { PostgresStore } from "../server/postgres-store.js";
import { JsonStore } from "../server/store.js";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const at = "2026-12-25T10:00:00.000Z";

async function checkStore(store) {
  const [first, second] = [await store.createSession(at), await store.createSession(at)];
  assert.deepEqual(await store.pollResults(first), { mine: {}, counts: {} });
  await store.votePoll(first, "ui-style", "next");
  await store.votePoll(first, "ui-style", "next");
  await store.votePoll(second, "ui-style", "next");
  await store.votePoll(first, "ui-style", "classic");
  const mine = await store.pollResults(first);
  assert.deepEqual(mine.mine, { "ui-style": "classic" });
  assert.deepEqual(mine.counts["ui-style"], { classic: 1, next: 1 });
  assert.deepEqual((await store.pollResults(second)).mine, { "ui-style": "next" });
}

test("a player has one vote per poll in the JSON store, and it survives a restart", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "klafi-polls-"));
  try {
    const file = path.join(dir, "state.json");
    const store = new JsonStore(file);
    await store.init();
    await checkStore(store);
    const reopened = new JsonStore(file);
    await reopened.init();
    assert.deepEqual((await reopened.pollResults("x")).counts["ui-style"], { classic: 1, next: 1 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a player has one vote per poll in Postgres", async () => {
  const db = new PGlite();
  const migrations = path.join(appRoot, "server/migrations");
  for (const file of (await readdir(migrations)).filter((name) => name.endsWith(".sql")).sort()) {
    await db.exec(await readFile(path.join(migrations, file), "utf8"));
  }
  const query = (sql, params) => db.query(sql, params);
  await checkStore(new PostgresStore("", { pool: { query, connect: async () => ({ query, release() {} }) } }));
  await db.close();
});

test("the API needs a player, rejects unknown votes and hides counts until you vote", async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "klafi-polls-api-"));
  const data = (name) => path.join(appRoot, "data", name);
  const server = createServer(await createKalpiApp({
    dataDir,
    publicDir: path.join(appRoot, "public"),
    cardsPath: data("cards.json"),
    advocacyPath: data("advocacy.json"),
    sourcesPath: data("sources.json"),
    sequencesPath: data("editorial-sequences.json"),
    samplesPath: data("editorial-samples.json"),
    demoPackPath: data("demo-pack.json"),
    studioContentPath: data("studio-content.json"),
    specialsPath: data("specials-content.json"),
    presentationContentPath: data("presentation-content.json"),
    eventsPath: data("events.json"),
    achievementsPath: data("achievements.json"),
    avatarsPath: data("avatars.json"),
    assetsDir: path.join(appRoot, "../docs/design/assets"),
    docsDir: path.join(appRoot, "../docs"),
    databaseUrl: null,
    now: () => Date.parse(at),
  }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const call = async (route, token, body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`, {
      method: body ? "POST" : "GET",
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, body: await response.json() };
  };
  try {
    assert.equal((await call("/api/polls")).status, 401);
    assert.equal((await call("/api/polls/vote", null, { pollId: "ui-style", choice: "next" })).status, 401);
    const [first, second] = [(await call("/api/home")).body.token, (await call("/api/home")).body.token];
    for (const bad of [{}, { pollId: "ui-style", choice: "reset" }, { pollId: "__proto__", choice: "next" }]) {
      assert.equal((await call("/api/polls/vote", first, bad)).status, 400);
    }
    const voted = (await call("/api/polls/vote", first, { pollId: "season-3-reset", choice: "keep" })).body.polls;
    assert.deepEqual([voted[0].vote, voted[0].total, voted[0].counts], ["keep", 1, { reset: 0, keep: 1 }]);
    const unseen = (await call("/api/polls", second)).body.polls;
    assert.equal(unseen.length, 2);
    assert.ok(unseen.every((poll) => poll.vote === null && !("counts" in poll) && !("total" in poll)));
    await Promise.all(["reset", "keep", "reset"].map((choice) => call("/api/polls/vote", second, { pollId: "season-3-reset", choice })));
    assert.equal((await call("/api/polls", second)).body.polls[0].total, 2);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("poll percents always add up to 100", () => {
  const choices = [{ id: "a" }, { id: "b" }];
  assert.deepEqual(pollPercents(choices, { a: 1, b: 2 }), { a: 33, b: 67 });
  assert.deepEqual(pollPercents(choices, { a: 1, b: 1 }), { a: 50, b: 50 });
  assert.deepEqual(pollPercents(choices, {}), { a: 0, b: 0 });
});
