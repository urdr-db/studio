// The start screen (decision `studio-start`): the art on the left half,
// always, and the login on the right half. The offline and desktop apps
// open as an editor instead and show this when asked to connect, with a way
// back.
import { useLayoutEffect, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { Icon } from "../components/Icon";
import { Switch } from "../components/Access";
import { DESKTOP } from "../lib/app";
import { Marble } from "../components/Marble";
import { CheckingWords } from "../components/Checking";
import { Menu, useContextMenu, type MenuEntry } from "../components/Menu";
import {
  defaultAddress,
  forgetServer,
  freeColour,
  loadServers,
  rememberServer,
  serverPage,
  SERVER_COLOURS,
  type SavedServer,
} from "../lib/servers";
import { describeError, keepSession, openSession, type Session } from "../lib/session";

type Notice = { kind: "error" | "ok"; text: string; cert?: string } | undefined;

export interface ConnectProps {
  onConnected(s: Session): void;
  /** The offline and desktop apps only: back to the editor. */
  onBack?(): void;
  /** Studio is still checking a kept login: the words say so and the form
   * waits off to the side, sliding in when the check ends. */
  checking?: boolean;
}

const keyOf = (s: Pick<SavedServer, "user" | "address" | "ssh">) => `${s.user}@${s.address}${s.ssh ? ` via ${s.ssh}` : ""}`;

/** Where a saved server is, for tooltips and lists. */
const whereOf = (s: SavedServer) => `${s.user} · ${s.address}${s.ssh ? ` through SSH ${s.ssh}` : ""}`;

export function Connect({ onConnected, onBack, checking = false }: ConnectProps) {
  const [servers, setServers] = useState<SavedServer[]>(loadServers);
  const first = servers[0];
  const [address, setAddress] = useState(first?.address ?? defaultAddress());
  const [user, setUser] = useState(first?.user ?? "admin");
  const [name, setName] = useState(first?.name ?? "");
  const [password, setPassword] = useState("");
  const [color, setColor] = useState(first?.color ?? freeColour(servers));
  // The desktop app only: the SSH host to connect through.
  const [viaSsh, setViaSsh] = useState(DESKTOP && !!first?.ssh);
  const [ssh, setSsh] = useState(first?.ssh ?? "");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const menu = useContextMenu();

  const pick = (s: SavedServer) => {
    setAddress(s.address);
    setUser(s.user);
    setName(s.name);
    setColor(s.color);
    setViaSsh(DESKTOP && !!s.ssh);
    setSsh(s.ssh ?? "");
    setPassword("");
    setNotice(undefined);
  };

  const fresh = () => {
    setAddress("");
    setUser("admin");
    setName("");
    setColor(freeColour(servers));
    setViaSsh(false);
    setSsh("");
    setPassword("");
    setNotice(undefined);
  };

  const route = viaSsh ? ssh.trim() || undefined : undefined;

  const toggleSsh = (on: boolean) => {
    setViaSsh(on);
    // Urdr is usually published on the SSH host's own loopback address.
    if (on && !address.trim()) setAddress("localhost:7878");
  };

  const forget = (s: SavedServer) => {
    const left = forgetServer(s);
    setServers(left);
    if (keyOf(s) === keyOf({ user, address, ssh: route })) fresh();
  };

  const attempt = async (test: boolean) => {
    setBusy(true);
    setNotice(undefined);
    const label = name.trim() || address.trim();
    try {
      const s = await openSession(label, address, user, { password }, color, route);
      if (test) {
        const version = s.client.welcome?.serverVersion;
        s.client.close();
        setNotice({ kind: "ok", text: `Connected to urdr${version ? " " + version : ""} as ${user}.` });
      } else {
        setServers(rememberServer({ name: label, address: address.trim(), user, color, ...(route ? { ssh: route } : {}) }));
        // A token for this tab, so that a reload stays logged in.
        void keepSession(s);
        onConnected(s);
      }
    } catch (e) {
      const text = describeError(e);
      // A browser refuses a certificate it does not trust without saying so;
      // the WebSocket just fails to open.
      const cert = /cannot open WebSocket/.test(text) ? serverPage(address) : undefined;
      setNotice({ kind: "error", text, cert });
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void attempt(false);
  };

  const serverMenu = (e: MouseEvent, s: SavedServer) => menu.open(e, s.name, [{ label: `Forget ${s.name}`, onSelect: () => forget(s) }]);
  const current = keyOf({ user, address, ssh: route });

  const form = (
    <form onSubmit={submit} aria-label="Connect to a server">
      <div className="start-head">
        <h2>Connect to a server</h2>
        {onBack && (
          <button type="button" className="btn link" onClick={onBack}>
            Back to the editor
          </button>
        )}
      </div>
      {servers.length > 0 && <ServerTabs servers={servers} current={current} onPick={pick} onNew={fresh} onMenu={serverMenu} />}
      <div className="pair">
        <label className="field">
          <span>{viaSsh ? "Address on the SSH host" : "Address"}</span>
          <input className="input mono" value={address} placeholder={viaSsh ? "localhost:7878" : "host or host:port"} onChange={(e) => setAddress(e.target.value)} required spellCheck={false} autoCapitalize="off" />
        </label>
        <label className="field">
          <span>
            Server label <span className="hint">· optional</span>
          </span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Local dev" />
        </label>
      </div>
      <div className="pair">
        <label className="field">
          <span>User</span>
          <input className="input" value={user} onChange={(e) => setUser(e.target.value)} required autoComplete="username" autoCapitalize="off" />
        </label>
        <label className="field">
          <span>Password</span>
          <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" />
        </label>
      </div>
      {DESKTOP && (
        <div className="ssh-route">
          <div className="ssh-switch">
            <Switch label="Connect through SSH" checked={viaSsh} onChange={toggleSsh} />
            <span aria-hidden="true" onClick={() => toggleSsh(!viaSsh)}>
              Connect through SSH
            </span>
          </div>
          {viaSsh && (
            <label className="field">
              <span>SSH host</span>
              <input
                className="input mono"
                value={ssh}
                placeholder="you@server, or a Host from ~/.ssh/config"
                onChange={(e) => setSsh(e.target.value)}
                required
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
              />
              <span className="hint">Logs in with your own ssh setup and keys from ssh-agent, so Urðr can stay closed to the internet. No password is asked for or kept.</span>
            </label>
          )}
        </div>
      )}
      {notice && (
        <div className={`notice ${notice.kind}`} role={notice.kind === "error" ? "alert" : "status"}>
          {notice.text}
          {notice.cert && (
            <>
              {" "}
              If the server uses a self-signed certificate, open{" "}
              <a href={notice.cert} target="_blank" rel="noreferrer">
                {notice.cert}
              </a>{" "}
              once and accept it, then try again.
            </>
          )}
        </div>
      )}
      <div className="colour-actions">
        <div className="field">
          <span id="server-colour">Colour</span>
          <div className="swatches" role="radiogroup" aria-labelledby="server-colour">
            {SERVER_COLOURS.map((c) => (
              <button
                key={c.value}
                type="button"
                role="radio"
                aria-checked={color === c.value}
                aria-label={c.name}
                title={c.name}
                className="pick"
                style={{ background: c.value }}
                onClick={() => setColor(c.value)}
              >
                {color === c.value && <Icon name="check" size={16} />}
              </button>
            ))}
          </div>
        </div>
        <div className="actions">
          <button type="button" className="btn form" disabled={busy} onClick={() => void attempt(true)}>
            Test
          </button>
          <button type="submit" className="btn form primary" disabled={busy}>
            {busy ? "Connecting…" : "Connect"}
          </button>
        </div>
      </div>
    </form>
  );

  return (
    <div className={checking ? "connect checking" : "connect"}>
      {menu.menu}
      {/* The ink fills the window behind the words and the form, so it
          stays put as the form slides in. */}
      <div className="connect-ink">
        <Marble />
      </div>
      <section className="hero" aria-label="Urðr">
        <div className="brand">Urðr Studio</div>
        {checking ? (
          <CheckingWords />
        ) : (
          <div className="words">
            <span className="wordmark">Urðr</span>
            <span className="tagline">Pour in XML. Draw up answers.</span>
          </div>
        )}
      </section>
      <main inert={checking || undefined} aria-hidden={checking || undefined}>
        <div className="start">{form}</div>
      </main>
    </div>
  );
}


/** The saved servers as one line of tabs: as many as fit, the rest in a
 * menu, and New server at the end. A right-click forgets one. */
function ServerTabs({
  servers,
  current,
  onPick,
  onNew,
  onMenu,
}: {
  servers: SavedServer[];
  current: string;
  onPick(s: SavedServer): void;
  onNew(): void;
  onMenu(e: MouseEvent, s: SavedServer): void;
}) {
  const row = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(servers.length);
  const [more, setMore] = useState<{ x: number; y: number }>();
  useLayoutEffect(() => {
    const box = row.current;
    const ruler = measure.current;
    if (!box || !ruler) return;
    const count = () => {
      const tabs = Array.from(ruler.children) as HTMLElement[];
      // The last two are "N more" and New server.
      const widths = tabs.slice(0, servers.length).map((t) => t.offsetWidth);
      const moreWidth = tabs[servers.length]!.offsetWidth;
      const newWidth = tabs[servers.length + 1]!.offsetWidth;
      const gap = 4;
      let room = box.clientWidth - newWidth - gap * 2;
      const all = widths.reduce((a, w) => a + w + gap, 0);
      if (all <= room) return setFit(servers.length);
      room -= moreWidth + gap;
      let n = 0;
      for (const w of widths) {
        if (room < w) break;
        room -= w + gap;
        n++;
      }
      setFit(n);
    };
    count();
    const watch = new ResizeObserver(count);
    watch.observe(box);
    return () => watch.disconnect();
  }, [servers]);
  // The picked server stays in sight: it takes the last visible place.
  const at = servers.findIndex((s) => keyOf(s) === current);
  const shown = at >= fit && fit > 0 ? [...servers.slice(0, fit - 1), servers[at]!] : servers.slice(0, fit);
  const rest = servers.filter((s) => !shown.includes(s));
  const tab = (s: SavedServer) => (
    <button
      key={keyOf(s)}
      type="button"
      className="server-tab"
      aria-pressed={keyOf(s) === current}
      title={whereOf(s)}
      onClick={() => onPick(s)}
      onContextMenu={(e) => onMenu(e, s)}
    >
      <span className="dot" style={{ background: s.color }} />
      {s.name}
    </button>
  );
  const items: MenuEntry[] = rest.map((s) => ({ label: s.name, hint: whereOf(s), onSelect: () => onPick(s) }));
  return (
    <div className="server-tabs" role="group" aria-label="Saved servers" ref={row}>
      <div className="ruler" aria-hidden="true" ref={measure}>
        {servers.map((s) => (
          <span key={keyOf(s)} className="server-tab">
            <span className="dot" />
            {s.name}
          </span>
        ))}
        <span className="server-tab">
          {servers.length} more
          <Icon name="chevd" size={12} />
        </span>
        <span className="server-tab">
          <Icon name="plus" size={13} />
          New server
        </span>
      </div>
      {shown.map(tab)}
      {rest.length > 0 && (
        <button
          type="button"
          className="server-tab"
          aria-haspopup="menu"
          aria-expanded={!!more}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMore({ x: r.left, y: r.bottom + 4 });
          }}
        >
          {rest.length} more
          <Icon name="chevd" size={12} />
        </button>
      )}
      <span className="grow" />
      <button type="button" className="server-tab" onClick={onNew}>
        <Icon name="plus" size={13} />
        New server
      </button>
      {more && <Menu label="More servers" items={items} x={more.x} y={more.y} onClose={() => setMore(undefined)} />}
    </div>
  );
}
