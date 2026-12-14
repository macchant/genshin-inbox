const TOPICS = [
  "General question",
  "Account help",
  "Technical issue",
  "Bug report",
  "Feedback",
  "Other",
];
const encoder = new TextEncoder();
const hash = async (value) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");

function json(data, status = 200, cookie) {
  const headers = { "Cache-Control": "no-store" };
  if (cookie) headers["Set-Cookie"] = cookie;
  return Response.json(data, { status, headers });
}
class Problem extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
function field(value, max, name, optional = false) {
  if (typeof value !== "string" || (!optional && !value.trim()) || value.length > max)
    throw new Problem("Check the " + name + " field.");
  return value.trim();
}
function receipt(value) {
  const code = field(value, 64, "inbox code").replace(/[ -]/g, "").toLowerCase();
  if (!/^[a-f0-9]{32}$/.test(code))
    throw new Problem("Enter the complete inbox code from your receipt.");
  return code;
}

function telegramReady(env) {
  return Boolean(env.TELEGRAM_BOT_TOKEN?.trim() && env.TELEGRAM_ADMIN_ID?.trim());
}

async function sendTelegram(env, text) {
  if (!telegramReady(env)) return false;
  try {
    const res = await fetch(
      "https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN.trim() + "/sendMessage",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        redirect: "manual",
        signal: AbortSignal.timeout(9000),
        body: JSON.stringify({
          chat_id: env.TELEGRAM_ADMIN_ID.trim(),
          text,
          link_preview_options: { is_disabled: true },
        }),
      },
    );
    if (res.ok && (await res.json()).ok === true) return true;
    console.warn("Telegram rejected the notification", res.status);
  } catch {
    console.warn("Telegram delivery could not be confirmed");
  }
  return false;
}

function notify(env, ticket, body, event) {
  return sendTelegram(
    env,
    [
      "Aquilonia · " + event,
      ticket.topic + " · #" + ticket.id.slice(0, 8),
      ticket.player_name + " · UID " + ticket.uid,
      "",
      body,
    ].join("\n"),
  );
}

async function run(request, env, ctx) {
  if (
    request.method !== "POST" ||
    request.headers.get("content-type")?.split(";")[0] !== "application/json"
  )
    throw new Problem("Use JSON POST requests.", 405);
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) throw new Problem("Invalid origin.", 403);
  const size = Number(request.headers.get("content-length"));
  if (size > 24000) throw new Problem("Request too long.", 413);
  const data = await request.json().catch(() => null);
  if (!data || typeof data.action !== "string") throw new Problem("Invalid request.");
  const { action } = data;
  const db = env.DB;
  const sql = (query, ...params) => db.prepare(query).bind(...params);
  const now = new Date().toISOString();
  const session = request.headers.get("cookie")?.match(/(?:^|; *)aquilonia=([\da-f-]{36})(?:;|$)/)?.[1];
  const cookie = (id, age) =>
    "aquilonia=" +
    id +
    "; Path=/; HttpOnly; SameSite=Strict; Max-Age=" +
    age +
    (request.url.startsWith("https:") ? "; Secure" : "");

  if (["submit", "login", "followup"].includes(action)) {
    const key = action + ":" + (request.headers.get("CF-Connecting-IP") || "local");
    if (!(await env.WRITES.limit({ key })).success)
      throw new Problem("Please wait a minute and try again.", 429);
  }
  if (action === "submit") {
    const name = field(data.name, 40, "name");
    const uid = field(data.uid, 20, "UID");
    const contact = field(data.contact || "", 120, "contact", true);
    const body = field(data.message, 1500, "message");
    if (!/^\d{4,20}$/.test(uid)) throw new Problem("Enter 4 to 20 digits for your UID.");
    if (!TOPICS.includes(data.topic)) throw new Problem("Choose a topic.");
    const digest = await hash(receipt(data.code));
    const id = crypto.randomUUID();
    const saved = await sql(
      `INSERT INTO tickets
      (id,code_hash,player_name,uid,topic,message,contact_method,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(code_hash) DO NOTHING`,
      id,
      digest,
      name,
      uid,
      data.topic,
      body,
      contact,
      now,
      now,
    ).run();
    if (!saved.meta.changes) {
      // A retry after a lost response is safe only for the exact same draft.
      const previous = await sql(
        `SELECT id FROM tickets WHERE code_hash=? AND uid=? AND
        player_name=? AND topic=? AND message=? AND contact_method=?`,
        digest,
        uid,
        name,
        data.topic,
        body,
        contact,
      ).first();
      if (!previous)
        throw new Problem("This receipt already exists. Check your inbox before starting again.", 409);
      return json({ id: previous.id });
    }
    ctx.waitUntil(
      notify(env, { id, topic: data.topic, player_name: name, uid }, body, "New support request"),
    );
    return json({ id }, 201);
  }

  if (action === "login") {
    if (!env.ADMIN_TOKEN) throw new Problem("Staff access is not configured.", 503);
    const secret = field(data.password, 512, "password");
    if (
      !crypto.subtle.timingSafeEqual(
        encoder.encode(await hash(secret)),
        encoder.encode(await hash(env.ADMIN_TOKEN)),
      )
    )
      throw new Problem("Incorrect staff password.", 401);
    const id = crypto.randomUUID();
    await db.batch([
      sql("DELETE FROM sessions WHERE expires <= ?", Date.now()),
      sql("INSERT INTO sessions VALUES (?,?)", await hash(id), Date.now() + 28800000),
    ]);
    return json({ ok: true }, 200, cookie(id, 28800));
  }
  if (action === "logout") {
    if (session) await sql("DELETE FROM sessions WHERE digest=?", await hash(session)).run();
    return json({ ok: true }, 200, cookie("", 0));
  }
  const player = action === "read" || action === "followup";
  if (
    !player &&
    (!env.ADMIN_TOKEN ||
      !session ||
      !(await sql(
        "SELECT 1 FROM sessions WHERE digest=? AND expires>?",
        await hash(session),
        Date.now(),
      ).first()))
  )
    throw new Problem("Please sign in to continue.", 401);

  if (action === "telegram_test") {
    if (!telegramReady(env)) throw new Problem("Add both Telegram secrets to the Worker first.", 409);
    const sent = await sendTelegram(env, "Aquilonia · Telegram notifications are connected.");
    if (!sent)
      throw new Problem(
        "Delivery unconfirmed. Check the bot token and chat ID, and start the bot in Telegram.",
        502,
      );
    return json({ ok: true });
  }
  if (action === "queue") {
    const filter = ["pending", "resolved", "replied"].includes(data.filter) ? data.filter : "";
    const q = field(data.search || "", 100, "search", true);
    const offset = Number.isSafeInteger(data.offset) && data.offset > 0 ? data.offset : 0;
    const where = q
      ? " WHERE (instr(lower(player_name),lower(?)) OR instr(uid,?) OR instr(lower(message),lower(?)) OR instr(id,?))"
      : " WHERE 1";
    const args = q ? [q, q, q, q] : [];
    const [counts, rows, recent] = await db.batch([
      sql("SELECT status, count(*) AS n FROM tickets" + where + " GROUP BY status", ...args),
      sql(
        "SELECT id,player_name,uid,topic,status,message,updated_at FROM tickets" +
          where +
          (filter ? " AND status=?" : "") +
          " ORDER BY updated_at DESC,id DESC LIMIT 20 OFFSET ?",
        ...args,
        ...(filter ? [filter] : []),
        offset,
      ),
      sql("SELECT COUNT(*) AS n FROM tickets WHERE created_at >= date('now')"),
    ]);
    return json({
      counts: Object.fromEntries(counts.results.map((r) => [r.status, r.n])),
      rows: rows.results,
      today: recent.results[0].n,
      telegramConfigured: telegramReady(env),
    });
  }

  const ticket = player
    ? await sql(
        "SELECT id,player_name,topic,message,status,created_at FROM tickets WHERE code_hash=?",
        await hash(receipt(data.code)),
      ).first()
    : await sql(
        "SELECT id,player_name,topic,message,status,created_at,uid,contact_method,sender_type FROM tickets WHERE id=?",
        field(data.id, 64, "request"),
      ).first();
  if (!ticket) throw new Problem("Request not found. Check your inbox code.", 404);

  if (action === "read" || action === "detail") {
    const history = await sql(
      `SELECT author,author_name,body,created_at FROM replies
      WHERE ticket_id=? ORDER BY created_at,rowid`,
      ticket.id,
    ).all();
    return json({ ticket, replies: history.results });
  }
  if (action === "resolve" || action === "reopen") {
    await sql(
      "UPDATE tickets SET status=?,updated_at=? WHERE id=?",
      action === "resolve" ? "resolved" : "pending",
      now,
      ticket.id,
    ).run();
    return json({ ok: true });
  }
  if (action === "reply" || action === "followup") {
    const body = field(data.message, 1500, "message");
    const result = await db.batch([
      sql(
        `INSERT INTO replies(id,ticket_id,author,author_name,body,created_at)
        SELECT ?,id,?,?,?,? FROM tickets WHERE id=? AND status!='resolved'`,
        crypto.randomUUID(),
        player ? "player" : "support",
        player ? ticket.player_name : "Aquilonia",
        body,
        now,
        ticket.id,
      ),
      sql(
        "UPDATE tickets SET status=?,updated_at=? WHERE id=? AND status!='resolved'",
        player ? "pending" : "replied",
        now,
        ticket.id,
      ),
    ]);
    if (!result[0].meta.changes)
      throw new Problem("This request has been resolved. Refresh to see the latest reply.", 409);
    if (telegramReady(env)) {
      // Notification errors must never turn an already saved reply into a failed request.
      ctx.waitUntil(
        (async () => {
          const info = player ? await sql("SELECT uid FROM tickets WHERE id=?", ticket.id).first() : {};
          await notify(
            env,
            { ...ticket, ...info },
            body,
            player ? "Player follow-up" : "Staff reply sent",
          );
        })().catch(() => console.warn("Could not prepare Telegram notification")),
      );
    }
    return json({ ok: true });
  }
  throw new Problem("Unknown action.");
}

export default {
  async fetch(request, env, ctx) {
    if (new URL(request.url).pathname !== "/api") return env.ASSETS.fetch(request);
    try {
      return await run(request, env, ctx);
    } catch (error) {
      if (error instanceof Problem) return json({ error: error.message }, error.status);
      console.error("Support operation failed", error.name);
      return json({ error: "Could not complete the request. Please try again." }, 503);
    }
  },
};
