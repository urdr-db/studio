// Checking a database's indexes against its documents (decision
// `index-check`, protocol 1.21): the server reads the whole database and
// answers with what does not match. It changes nothing, and other work goes
// on meanwhile, so the dialog only starts it, stops it and shows the result.
import { useEffect, useRef, useState } from "react";
import type { Client } from "@urdr/client";
import { Dialog } from "../components/Dialog";

type Report = Awaited<ReturnType<Client["checkIndexes"]>>;
type IndexProblem = Report["problems"][number];

/** The first minor version of protocol 1 with `CheckIndexes`. */
const CHECK_MINOR = 21;

/** Whether the server can check indexes; one before protocol 1.21 cannot. */
export function canCheckIndexes(client: Client): boolean {
  const v = client.welcome?.version;
  return !!v && (v.major > 1 || (v.major === 1 && v.minor >= CHECK_MINOR));
}

const KINDS: Record<NonNullable<IndexProblem["kind"]>, string> = {
  document: "Document",
  paths: "Path index",
  values: "Value index",
  range: "Range index",
  fulltext: "Full-text index",
};

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const count = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export function IndexCheck({ client, database, onClose }: { client: Client; database: string; onClose(): void }) {
  const [phase, setPhase] = useState<"ready" | "checking" | "stopped" | "done" | "failed">("ready");
  const [report, setReport] = useState<Report>();
  const [error, setError] = useState<string>();
  const stop = useRef<AbortController | undefined>(undefined);
  // Closing the dialog ends the check on the server too.
  useEffect(() => () => stop.current?.abort(), []);

  const start = async () => {
    const abort = new AbortController();
    stop.current = abort;
    setReport(undefined);
    setError(undefined);
    setPhase("checking");
    try {
      setReport(await client.checkIndexes(database, { signal: abort.signal }));
      setPhase("done");
    } catch (e) {
      if (abort.signal.aborted) return setPhase("stopped");
      setError(message(e));
      setPhase("failed");
    }
  };

  const checking = phase === "checking";
  return (
    <Dialog title="Check indexes" lead={<span className="mono">{database}</span>} onClose={onClose} wide>
      <div className="dialog-form">
        <div className="dialog-text">
          Compares every index with the documents and lists what does not match. The whole database is read, nothing is changed, and other work goes on
          meanwhile.
        </div>
        {checking && (
          <div className="notice" role="status">
            Checking…
          </div>
        )}
        {phase === "stopped" && (
          <div className="notice" role="status">
            Stopped before it was done.
          </div>
        )}
        {error && (
          <div className="notice error" role="alert">
            {error}
          </div>
        )}
        {report && <Found report={report} />}
        <div className="buttons">
          <button type="button" className="btn form" onClick={onClose}>
            Close
          </button>
          {checking ? (
            <button type="button" className="btn form" onClick={() => stop.current?.abort()}>
              Stop
            </button>
          ) : (
            <button type="button" className="btn form primary" onClick={() => void start()}>
              {phase === "ready" ? "Check" : "Check again"}
            </button>
          )}
        </div>
      </div>
    </Dialog>
  );
}

function Found({ report: r }: { report: Report }) {
  const read = `${count(r.documents, "document", "documents")} and ${count(r.entries, "index entry", "index entries")} in ${(r.elapsedMicros / 1e6).toFixed(1)} s`;
  return (
    <>
      {r.problemCount === 0 ? (
        <div className="notice ok" role="status">
          No problems. Checked {read}.
        </div>
      ) : (
        <div className="notice error" role="alert">
          {count(r.problemCount, "problem", "problems")}. Checked {read}. This is a bug in Urðr or a sign of a failing disk: please report it, then build the
          index again.
        </div>
      )}
      {r.problems.length > 0 && (
        <div className="table-wrap index-problems">
          <table className="table" aria-label="Index problems">
            <thead>
              <tr>
                <th>Index</th>
                <th>Document</th>
                <th>Stored</th>
                <th>Expected</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {r.problems.map((p, i) => (
                <tr key={i}>
                  <td>
                    {p.kind ? KINDS[p.kind] : "Index"} {p.index && <span className="mono">{p.index}</span>}
                  </td>
                  <td className="mono">{[p.collection, p.document].filter(Boolean).join("/")}</td>
                  <td>{p.stored.toLocaleString()}</td>
                  <td>{p.expected.toLocaleString()}</td>
                  <td>{p.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {r.problemCount > r.problems.length && <div className="dialog-text">The first {r.problems.length.toLocaleString()} are listed.</div>}
      {r.waitingCount > 0 && (
        <div className="dialog-text">
          Not checked, because {r.waitingCount === 1 ? "its index still waits" : "their indexes still wait"} to be built:{" "}
          <span className="mono">{r.waiting.slice(0, 20).join(", ")}</span>
          {r.waitingCount > 20 && ` and ${(r.waitingCount - Math.min(20, r.waiting.length)).toLocaleString()} more`}.
        </div>
      )}
    </>
  );
}
