// Which files are the registers of people, places and organisations, and
// how a name points to an entry in them.
import { useState } from "react";
import type { Suggestion } from "./Combobox";
import { Combobox } from "./Combobox";
import { FormDialog } from "./Dialog";
import { Select } from "./Select";
import type { RegisterSettings } from "../lib/registers";

export function RegistersDialog({
  settings,
  keptIn,
  example,
  suggest,
  check,
  onSave,
  onClose,
}: {
  settings: RegisterSettings;
  /** Where the settings are kept, as the lead line says it. */
  keptIn: string;
  /** A pointer to an entry `ada` of `register`, written the way picked. */
  example(s: RegisterSettings, register: string): string;
  suggest(typed: string): Promise<Suggestion[]>;
  /** Reads a register; throws what is wrong with it. */
  check(register: string): Promise<number>;
  onSave(s: RegisterSettings): Promise<void>;
  onClose(): void;
}) {
  const [places, setPlaces] = useState(() => [...settings.registers, ...(settings.registers.length ? [] : [""])]);
  const [link, setLink] = useState(settings.link);
  const [prefix, setPrefix] = useState(settings.prefix ?? "");
  const registers = [...new Set(places.map((p) => p.trim()).filter(Boolean))];
  const next: RegisterSettings = { registers, link, ...(link === "prefix" ? { prefix: prefix.trim() } : {}) };
  return (
    <FormDialog
      title="Registers of names"
      lead={`TEI files that list people, places and organisations, each with an xml:id. ${keptIn}`}
      action="Save"
      valid={(registers.length > 0 || settings.registers.length > 0) && (link !== "prefix" || !!prefix.trim())}
      onClose={onClose}
      onSubmit={async () => {
        for (const r of registers) {
          const n = await check(r).catch((e: unknown) => {
            throw new Error(`${r} can't be used: ${e instanceof Error ? e.message : String(e)}`);
          });
          if (!n) throw new Error(`${r} lists no person, place or organisation with an xml:id and a name.`);
        }
        await onSave(next);
      }}
    >
      {places.map((p, i) => (
        <div className="field" key={i}>
          <span>{i ? `Register ${i + 1}` : "Register"}</span>
          <Combobox label={i ? `Register ${i + 1}` : "Register"} className="input mono" value={p} placeholder="/database/registers/people.xml" suggest={suggest} onChange={(v) => setPlaces(places.map((x, n) => (n === i ? v : x)))} />
        </div>
      ))}
      <button type="button" className="btn ghost add-register" disabled={!places.at(-1)?.trim()} onClick={() => setPlaces([...places, ""])}>
        Add another
      </button>
      <div className="field">
        <span>A name points to its entry by</span>
        <Select
          label="A name points to its entry by"
          value={link}
          options={[
            { value: "address", label: "The register's address and the id" },
            { value: "id", label: "The id alone" },
            { value: "prefix", label: "A prefix and the id" },
          ]}
          onChange={setLink}
        />
      </div>
      {link === "prefix" && (
        <label className="field">
          <span>Prefix</span>
          <input className="input mono" value={prefix} placeholder="psn:" spellCheck={false} autoCapitalize="off" onChange={(e) => setPrefix(e.target.value)} />
        </label>
      )}
      <div className="dialog-note">
        Written as <span className="mono">ref="{example(next, registers[0] ?? "/database/registers/people.xml")}"</span>
      </div>
    </FormDialog>
  );
}
