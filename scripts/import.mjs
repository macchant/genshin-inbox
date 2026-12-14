// Offline converter for an exported messages table. No network or cloud keys needed.
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { pathToFileURL } from "node:url";

const quote = (text) => {
  if (typeof text !== "string" || text.includes("\0")) throw new Error("Invalid text in export.");
  return "'" + text.replaceAll("'", "''") + "'";
};
export function convert(rows) {
  if (!Array.isArray(rows) || rows.length === 0) throw new Error("Expected a non-empty JSON array.");
  const receipts = [],
    statements = [],
    ids = new Set();
  for (const row of rows) {
    if (
      !row.id ||
      ids.has(row.id) ||
      !row.uid ||
      !row.player_name ||
      !row.message ||
      !["pending", "replied", "resolved"].includes(row.status)
    )
      throw new Error("Invalid or duplicate message at row " + (ids.size + 1));
    ids.add(row.id);
    const code = randomUUID().replaceAll("-", "");
    const digest = createHash("sha256").update(code).digest("hex");
    const created = new Date(row.created_at).toISOString();
    const updated = row.replied_at ? new Date(row.replied_at).toISOString() : created;
    receipts.push({ id: row.id, uid: row.uid, code });
    const values = [
      row.id,
      digest,
      row.player_name,
      row.uid,
      "General question",
      row.message,
      row.contact_method ?? "",
      row.sender_type ?? "web",
      row.status,
      created,
      updated,
    ];
    statements.push(
      "INSERT INTO tickets (id,code_hash,player_name,uid,topic,message,contact_method,sender_type,status,created_at,updated_at) VALUES (" +
        values.map(quote).join(",") +
        ") ON CONFLICT(id) DO NOTHING;",
    );
    if (row.reply) {
      const reply = [
        "legacy-" + row.id,
        row.id,
        "support",
        row.replied_by || "Aquilonia",
        row.reply,
        updated,
      ];
      statements.push(
        "INSERT INTO replies (id,ticket_id,author,author_name,body,created_at) VALUES (" +
          reply.map(quote).join(",") +
          ") ON CONFLICT(id) DO NOTHING;",
      );
    }
  }
  return { receipts, statements };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw new Error("Usage: node scripts/import.mjs private/messages.json");
  const rows = JSON.parse(readFileSync(process.argv[2], "utf8").replace(/^\uFEFF/, ""));
  const { receipts, statements } = convert(rows);
  mkdirSync("private", { recursive: true });
  const options = { flag: "wx", mode: 0o600 };
  writeFileSync("private/receipts.json", JSON.stringify(receipts, null, 2), options);
  writeFileSync("private/import.sql", statements.join("\n") + "\n", options);
  console.log(
    "Prepared " +
      receipts.length +
      " requests. Keep private/receipts.json for the matching inbox codes.",
  );
}
