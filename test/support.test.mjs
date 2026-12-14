import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { Miniflare, Response, convertV4MiniflareOptions } from "miniflare";
import { setTimeout as pause } from "node:timers/promises";
import { convert } from "../scripts/import.mjs";

test("Worker and D1 conversation lifecycle", async (t) => {
  const password = randomUUID();
  const messages = [];
  let rejectTelegram = false;
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: "aquilonia",
          modules: true,
          scriptPath: "worker.js",
          compatibilityDate: "2026-06-01",
          bindings: {
            ADMIN_TOKEN: password,
            TELEGRAM_BOT_TOKEN: "test-only",
            TELEGRAM_ADMIN_ID: "fake-chat",
          },
          outboundService: async (req) => {
            const payload = await req.json();
            messages.push({ url: req.url, ...payload });
            return new Response(JSON.stringify({ ok: !rejectTelegram }), {
              status: rejectTelegram ? 400 : 200,
            });
          },
          d1Databases: ["DB"],
          ratelimits: { WRITES: { namespace_id: "1001", simple: { limit: 10, period: 60 } } },
        },
      ],
    }),
  );
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB");
  const schema = readFileSync("migrations/0001_support.sql", "utf8");
  await db.batch(
    schema
      .split(";")
      .filter((s) => s.trim())
      .map((s) => db.prepare(s)),
  );
  let cookie = "";
  const post = async (action, fields = {}, status = 200) => {
    const response = await mf.dispatchFetch("https://test.invalid/api", {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ action, ...fields }),
    });
    const data = await response.json();
    assert.equal(response.status, status, action + ": " + JSON.stringify(data));
    if (response.headers.has("set-cookie")) cookie = response.headers.get("set-cookie").split(";")[0];
    return data;
  };
  const code = randomUUID().replaceAll("-", "");
  const fields = {
    code,
    name: "Kai",
    uid: "001234",
    message: "Map not loading",
    topic: "Technical issue",
  };
  await post("submit", { ...fields, message: "   " }, 400);
  const { id } = await post("submit", fields, 201);
  assert.equal((await post("submit", fields)).id, id);
  assert.equal((await post("read", { code })).ticket.status, "pending");
  await post("login", { password });
  const queue = await post("queue", { filter: "pending", search: "001234" });
  assert.equal(queue.counts.pending, 1);
  assert.equal(queue.rows[0].id, id);
  assert.equal(queue.telegramConfigured, true);
  await post("reply", { id, message: "Please restart." });
  assert.equal((await post("read", { code })).ticket.status, "replied");
  await post("followup", { code, message: "It worked!" });
  assert.equal((await post("detail", { id })).replies.length, 2);
  for (let i = 0; i < 100 && messages.length < 3; i++) await pause(20);
  assert.equal(messages.length, 3);
  for (const alert of messages) {
    assert.equal(alert.url, "https://api.telegram.org/bottest-only/sendMessage");
    assert.equal(alert.chat_id, "fake-chat");
    assert.ok(alert.text.includes(id.slice(0, 8)));
    assert.ok(!alert.text.includes(code));
  }
  assert.equal(
    messages.filter((m) => m.text.includes("New support request") && m.text.includes(fields.message))
      .length,
    1,
  );
  assert.ok(
    messages.some((m) => m.text.includes("Staff reply sent") && m.text.includes("Please restart.")),
  );
  assert.ok(messages.some((m) => m.text.includes("Player follow-up") && m.text.includes("It worked!")));
  await post("telegram_test");
  assert.equal(messages.at(-1).text, "Aquilonia · Telegram notifications are connected.");
  rejectTelegram = true;
  await post("telegram_test", {}, 502);
  await post("reply", { id, message: "Glad to hear it." });
  assert.equal((await post("read", { code })).replies.length, 3);
  await post("resolve", { id });
  assert.equal((await post("read", { code })).ticket.status, "resolved");
  await post("reopen", { id });
  assert.equal((await post("detail", { id })).ticket.status, "pending");
  await post("logout");

  const legacy = {
    id: randomUUID(),
    uid: "00001234",
    player_name: "Nia's",
    message: "Help!\nLine two.",
    contact_method: "Nia",
    status: "resolved",
    reply: "You're welcome!",
    replied_by: "Guide",
    created_at: "2026-04-01T00:00:00Z",
    replied_at: "2026-04-03T00:00:00Z",
  };
  const { statements, receipts } = convert([legacy]);
  for (let i = 0; i < 2; i++) await db.batch(statements.map((s) => db.prepare(s)));
  const imported = await post("read", { code: receipts[0].code });
  assert.equal(imported.ticket.player_name, legacy.player_name);
  assert.equal(imported.ticket.message, legacy.message);
  assert.equal(imported.ticket.status, "resolved");
  assert.equal(imported.replies.length, 1);
  assert.equal(imported.replies[0].body, legacy.reply);
});
