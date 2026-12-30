// The start screen (decision `studio-start`): the marbled ink fills the
// window, and what there is to do sits on one panel over it. Served by a
// server, the panel is the login. In the offline and desktop apps it lists
// the projects, which open without a login, and turns to the login when
// that is asked for. Asked for from inside the app, it is the login alone,
// with a way back.
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { Icon } from "../components/Icon";
import { Switch } from "../components/Access";
import { DESKTOP } from "../lib/app";
import { Marble } from "../components/Marble";
import { Wordmark } from "../components/Wordmark";
import { CheckingWords } from "../components/Checking";
import { Menu, useContextMenu, type MenuEntry } from "../components/Menu";
import { ProjectMark, useProjects } from "../components/Projects";
import { foldersSupported, pickFolder } from "../lib/folderStore";
import { openFolderProject, type Project } from "../lib/projects";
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
import { describeError, keepSession, openSession, probeServer, type Session } from "../lib/session";
import { ago } from "../lib/storage";

type Notice = { kind: "error" | "ok"; text: string; cert?: string } | undefined;

/** Where the offline app opens without a login: a project, the Projects
 * page, the New project dialog, a new query or a new stylesheet, or Home. */
export type OfflineStart = { project: string } | "projects" | "new-project" | "query" | "stylesheet" | undefined;

/** Projects listed on the panel, the latest changed first. */
const RECENT_PROJECTS = 5;

export interface ConnectProps {
  onConnected(s: Session): void;
  /** The offline app only (ST-13 part 4, ST-D22): opens Studio without a
   * login. The start screen then lists the projects, before the login. */
  onOffline?(to?: OfflineStart): void;
  /** The offline app only: back to the editor the login was opened from. */
  onBack?(): void;
  /** Studio is still checking a kept login: the words say so and the form
   * waits off to the side, sliding in when the check ends. */
  checking?: boolean;
  /** The address names a place on a server, so the login is open. */
  asked?: boolean;
}

const keyOf = (s: Pick<SavedServer, "user" | "address" | "ssh">) => `${s.user}@${s.address}${s.ssh ? ` via ${s.ssh}` : ""}`;

/** Where a saved server is, for tooltips and lists. */
const whereOf = (s: SavedServer) => `${s.user} · ${s.address}${s.ssh ? ` through SSH ${s.ssh}` : ""}`;

export function Connect({ onConnected, onOffline, onBack, checking = false, asked = false }: ConnectProps) {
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

  const { projects } = useProjects();
  const [opened, setOpened] = useState(asked);
  // An editor first: the panel lists the projects until the login is
  // asked for.
  const folded = !!onOffline && !opened;
  // The app lists its saved servers in detail; a login page has tabs.
  const listed = !!onOffline && !folded;

  // The list says of each saved server whether it answers.
  const [answers, setAnswers] = useState(new Map<string, boolean>());
  useEffect(() => {
    if (!listed) return;
    let live = true;
    for (const s of servers) {
      // A server behind SSH is not asked: each question would be an SSH
      // login, and could show a host-key dialog before the user asked.
      if (answers.has(keyOf(s)) || s.ssh) continue;
      void probeServer(s.address).then((ok) => {
        if (live) setAnswers((a) => new Map(a).set(keyOf(s), ok));
      });
    }
    return () => {
      live = false;
    };
    // Each server is asked once; `answers` only says which were.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [servers, listed]);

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
        {onOffline && (
          <button type="button" className="btn link" onClick={() => setOpened(false)}>
            Your projects
          </button>
        )}
      </div>
      {servers.length > 0 && listed && (
        <ServerList servers={servers} answers={answers} current={current} onPick={pick} onNew={fresh} onMenu={serverMenu} />
      )}
      {servers.length > 0 && !listed && <ServerTabs servers={servers} current={current} onPick={pick} onNew={fresh} onMenu={serverMenu} />}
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
      {/* The ink fills the window behind the words and the panel, so it
          stays put as the panel slides in. */}
      <div className="connect-ink">
        <Marble />
      </div>
      <section className="hero" aria-label="Urðr">
        {checking && <CheckingWords />}
        <Wordmark />
        <span className="tagline">Pour in XML. Draw up answers.</span>
      </section>
      <main inert={checking || undefined} aria-hidden={checking || undefined}>
        <div className="start">
          {onOffline && folded ? <OfflineProjects projects={projects} servers={servers.length} onOpen={onOffline} onConnect={() => setOpened(true)} /> : form}
        </div>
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

/** The saved servers in detail, in the offline and desktop apps: who,
 * where, when last used and whether each answers. */
function ServerList({
  servers,
  answers,
  current,
  onPick,
  onNew,
  onMenu,
}: {
  servers: SavedServer[];
  answers: Map<string, boolean>;
  current: string;
  onPick(s: SavedServer): void;
  onNew(): void;
  onMenu(e: MouseEvent, s: SavedServer): void;
}) {
  return (
    <div className="server-list" role="group" aria-label="Your servers">
      {servers.map((s) => {
        const answer = answers.get(keyOf(s));
        const state = s.ssh ? "through SSH" : answer === undefined ? "asking…" : answer ? "answering" : "not answering";
        return (
          <button
            key={keyOf(s)}
            type="button"
            className="server-card"
            aria-pressed={keyOf(s) === current}
            onClick={() => onPick(s)}
            onContextMenu={(e) => onMenu(e, s)}
          >
            <span className="badge" style={{ background: s.color }}>
              <Icon name="server" size={15} />
            </span>
            <span className="who">
              <span>{s.name}</span>
              <span>
                <span className="mono">{s.address}</span> · {s.user}
                {s.ssh && (
                  <>
                    {" · through "}
                    <span className="mono">{s.ssh}</span>
                  </>
                )}
                {s.lastUsed ? ` · used ${ago(s.lastUsed)}` : ""}
              </span>
            </span>
            <span className={answer || s.ssh ? "answer yes" : "answer"}>{state}</span>
          </button>
        );
      })}
      <button type="button" className="server-tab" onClick={onNew}>
        <Icon name="plus" size={13} />
        New server
      </button>
    </div>
  );
}

/** Projects listed on the offline app's start screen: they open without
 * a login, and running waits until one. */
function OfflineProjects({
  projects,
  servers,
  onOpen,
  onConnect,
}: {
  projects?: Project[];
  /** How many servers are saved. */
  servers: number;
  onOpen(to?: OfflineStart): void;
  onConnect(): void;
}) {
  const recent = [...(projects ?? [])].sort((a, b) => b.updated - a.updated).slice(0, RECENT_PROJECTS);
  const openFolder = async () => {
    try {
      const p = await openFolderProject(await pickFolder());
      onOpen({ project: p.id });
    } catch {
      // The picker was closed, or the folder could not be read: the
      // Projects page says why when opened from there.
    }
  };
  return (
    <section className="offline-projects" aria-label="Your projects">
      <div className="start-head">
        <h1>Your projects</h1>
        {(projects?.length ?? 0) > recent.length && (
          <button type="button" className="btn link" onClick={() => onOpen("projects")}>
            All {projects!.length}
          </button>
        )}
      </div>
      {recent.length > 0 && (
        <div className="start-projects">
          {recent.map((p) => (
            <button key={p.id} type="button" className="start-project" aria-label={`Open ${p.name}`} onClick={() => onOpen({ project: p.id })}>
              <ProjectMark project={p} size={20} />
              <span className="who">
                <span>{p.name}</span>
                <span>
                  Changed {ago(p.updated)}
                  {p.folder ? `, in the folder ${p.folder.name}` : ""}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
      {projects && recent.length === 0 && <p className="no-projects">Make a project, or open a folder of your files, to start.</p>}
      <div className="start-actions">
        <button type="button" className="btn form primary" onClick={() => onOpen("new-project")}>
          <Icon name="plus" size={18} />
          New project
        </button>
        {foldersSupported() && (
          <button type="button" className="btn form" onClick={() => void openFolder()}>
            <Icon name="folder" size={18} />
            Open a folder
          </button>
        )}
      </div>
      <div className="start-foot">
        <button type="button" className="btn link" onClick={onConnect}>
          <Icon name="server" size={16} />
          Connect to a server
          {servers > 0 && <span className="faint">{servers} saved</span>}
        </button>
        <button type="button" className="btn link" onClick={() => onOpen()}>
          Start without a project
        </button>
      </div>
    </section>
  );
}
