// Home warns administrators when a disk is almost full or a database takes
// no changes, and only then; the metrics view marks the same.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { ServerMetrics } from "@urdr/client";
import { databaseName, disks, healthWarnings } from "../src/lib/health";
import { PASSWORD, startServer } from "./server";

const GB = 1e9;
const metrics = (m: Partial<ServerMetrics>): ServerMetrics => ({
  read: new Date(),
  serverVersion: "0.5.4",
  uptimeMs: 1,
  connections: [],
  bucketBoundsMs: [],
  requests: [],
  httpStatuses: [],
  http: { count: 0, totalMs: 0, buckets: [] },
  databases: [],
  disks: [],
  ...m,
});
const disk = (folder: string, free: number, size: number) => ({ folder, freeBytes: free * GB, sizeBytes: size * GB });

test("warns below a tenth of the disk, once for folders on one disk", () => {
  expect(healthWarnings(metrics({ disks: [disk("databases", 10, 100)] }))).toEqual([]);
  const one = metrics({ disks: [disk("databases", 9, 100), disk("backups", 9, 100)] });
  expect(healthWarnings(one)).toEqual([{ kind: "disk", disk: { ...disk("databases", 9, 100), folders: ["databases", "backups"] } }]);
  const two = metrics({ disks: [disk("databases", 50, 100), disk("backups", 1, 200)] });
  expect(disks(two)).toHaveLength(2);
  expect(healthWarnings(two)).toEqual([{ kind: "disk", disk: { ...disk("backups", 1, 200), folders: ["backups"] } }]);
});

test("names the databases that take no changes, and none when it is unknown", () => {
  const databases = [
    { database: "%44ict", bytes: 1, writable: false },
    { database: "letters", bytes: 1, writable: true },
    // As a server before protocol 1.20 answers.
    { database: "old", bytes: 1 },
  ];
  expect(healthWarnings(metrics({ databases }))).toEqual([{ kind: "readonly", databases: ["Dict"] }]);
  expect(databaseName("100%")).toBe("100%");
});

test("Home warns of a database that cannot be opened and leads to the metrics", async ({ page }) => {
  const server = await startServer((dataDir) => {
    const broken = join(dataDir, "databases", "broken");
    mkdirSync(broken, { recursive: true });
    writeFileSync(join(broken, "data.urdr"), "not a database");
  });
  try {
    await page.goto(`https://localhost:${server.port}/studio/`);
    await page.getByLabel("User").fill("admin");
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Connect", exact: true }).click();
    const warning = page.getByRole("alert", { name: "Server health" });
    await expect(warning).toContainText("broken takes no changes.");
    await warning.getByRole("button", { name: "Open metrics" }).click();
    await expect(page.getByRole("radio", { name: "Metrics" })).toBeChecked();
    await expect(page.getByRole("table", { name: "Databases on disk" })).toContainText("broken takes no changes");
  } finally {
    server.stop();
    rmSync(server.dataDir, { recursive: true, force: true });
    rmSync(server.folderRoot, { recursive: true, force: true });
  }
});
