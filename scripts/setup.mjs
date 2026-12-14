import { randomBytes } from "node:crypto";
import { writeFileSync, existsSync } from "node:fs";
if (!existsSync(".dev.vars")) {
  writeFileSync(".dev.vars", "ADMIN_TOKEN=" + randomBytes(24).toString("base64url") + "\n", {
    flag: "wx",
    mode: 0o600,
  });
}
console.log("Your local staff password is in .dev.vars. Keep this file private.");
