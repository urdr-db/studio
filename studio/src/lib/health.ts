// What an administrator should act on, from the server's metrics: a disk
// that is almost full, a database that takes no changes. Home shows these
// only when there are any; the metrics view marks the same ones. A value a
// server before protocol 1.20 does not send is unknown and warns of
// nothing.
import type { DiskSpace, ServerMetrics } from "@urdr/client";

/** The share of a disk below which its free space is a warning; the
 * example alarm in the guide's Monitoring page uses the same. */
export const LOW_DISK = 0.1;

export const isLow = (d: DiskSpace) => d.sizeBytes > 0 && d.freeBytes / d.sizeBytes < LOW_DISK;

/** A database's name from its folder's, in which capitals and special
 * characters are escaped as `%XX`. */
export function databaseName(folder: string): string {
  try {
    return decodeURIComponent(folder);
  } catch {
    return folder;
  }
}

/** One disk and the folders on it. */
export interface Disk extends DiskSpace {
  folders: string[];
}

/** The server's disks, with folders that give the same numbers as one:
 * they are on one disk. The numbers are read one after the other, so the
 * free space may differ a little. */
export function disks(m: ServerMetrics): Disk[] {
  const out: Disk[] = [];
  for (const d of m.disks) {
    const same = out.find((o) => o.sizeBytes === d.sizeBytes && Math.abs(o.freeBytes - d.freeBytes) <= d.sizeBytes / 1000);
    if (same) same.folders.push(d.folder);
    else out.push({ ...d, folders: [d.folder] });
  }
  return out;
}

export type HealthWarning = { kind: "disk"; disk: Disk } | { kind: "readonly"; databases: string[] };

export function healthWarnings(m: ServerMetrics): HealthWarning[] {
  const stuck = m.databases.filter((d) => d.writable === false).map((d) => databaseName(d.database));
  return [
    ...(stuck.length ? [{ kind: "readonly" as const, databases: stuck }] : []),
    ...disks(m)
      .filter(isLow)
      .map((disk) => ({ kind: "disk" as const, disk })),
  ];
}
