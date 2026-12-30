// A query's results as a table: a click on a column's name sorts by it,
// again the other way, and a third time gives back the results' own order.
import { memo, type MouseEvent } from "react";
import type { Row, Sorting, Table } from "../lib/resultTable";

/** Longer cells are cut on screen, not when copied or saved. */
const CELL_CHARS = 300;

/** More columns than anyone reads, as for long arrays, are left to the copy
 * and the CSV file. */
const COLUMNS = 60;

const cut = (s: string) => (s.length > CELL_CHARS ? `${s.slice(0, CELL_CHARS)}…` : s);

export const ResultTable = memo(function ResultTable({
  table,
  rows,
  sorting,
  onSort,
  onMenu,
}: {
  table: Table;
  /** The rows to show, in order. */
  rows: Row[];
  sorting?: Sorting;
  onSort(s: Sorting | undefined): void;
  onMenu(e: MouseEvent, row: Row, column?: string): void;
}) {
  const next = (column: string) => onSort(sorting?.column !== column ? { column, descending: false } : sorting.descending ? undefined : { column, descending: true });
  const columns = table.columns.slice(0, COLUMNS);
  return (
    <div className="table-wrap result-table sorts">
      {columns.length < table.columns.length && (
        <p className="result-table-note">
          Showing {columns.length} of {table.columns.length} columns. Copying and saving as CSV take them all.
        </p>
      )}
      <table className="table" aria-label="Results as a table">
        <thead>
          <tr>
            <th className="num" aria-label="Number" />
            {columns.map((c) => {
              const by = sorting?.column === c.name ? sorting : undefined;
              return (
                <th key={c.name} className={c.numeric ? "num" : undefined} aria-sort={by ? (by.descending ? "descending" : "ascending") : "none"}>
                  <button type="button" onClick={() => next(c.name)}>
                    {c.name}
                    <span aria-hidden="true">{by ? (by.descending ? " ↓" : " ↑") : ""}</span>
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.n} onContextMenu={(e) => onMenu(e, r, columns[(e.target as Element).closest("td")!.cellIndex - 1]?.name)}>
              <td className="num n">{r.n}</td>
              {columns.map((c) => {
                const v = r.cells.get(c.name) ?? "";
                return (
                  <td key={c.name} className={c.numeric ? "num" : undefined} title={v.length > 40 ? cut(v) : undefined}>
                    {cut(v)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
});
