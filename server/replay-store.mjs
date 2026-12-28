import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

export function createReplayStore(filePath = process.env.ORBITGUARD_REPLAY_STORE || path.join(ROOT, ".orbitguard-replay-store.json")) {
  const storePath = path.resolve(filePath);
  let records = Object.create(null);

  function load() {
    try {
      if (fs.existsSync(storePath)) {
        const raw = fs.readFileSync(storePath, "utf8");
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          records = Object.assign(Object.create(null), parsed);
        }
      }
    } catch {
      records = Object.create(null);
    }
  }

  function persist() {
    const tmpPath = `${storePath}.${process.pid}.tmp`;
    fs.mkdirSync(path.dirname(storePath), { recursive: true });
    fs.writeFileSync(tmpPath, JSON.stringify(records, null, 2) + "\n", "utf8");
    fs.renameSync(tmpPath, storePath);
  }

  load();

  return {
    path: storePath,
    has(txHash) {
      return Object.prototype.hasOwnProperty.call(records, String(txHash).toLowerCase());
    },
    get(txHash) {
      const key = String(txHash).toLowerCase();
      return Object.prototype.hasOwnProperty.call(records, key) ? records[key] : null;
    },
    redeem(txHash, meta = {}) {
      const key = String(txHash).toLowerCase();
      if (Object.prototype.hasOwnProperty.call(records, key)) {
        return { ok: false, existing: records[key] };
      }
      const entry = {
        txHash: key,
        redeemedAtUtc: new Date().toISOString(),
        ...meta,
      };
      records[key] = entry;
      persist();
      return { ok: true, entry };
    },
    list() {
      return Object.values(records).sort((a, b) =>
        String(b.redeemedAtUtc).localeCompare(String(a.redeemedAtUtc))
      );
    },
    clear() {
      records = Object.create(null);
      if (fs.existsSync(storePath)) fs.unlinkSync(storePath);
    },
  };
}
