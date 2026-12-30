// A stylesheet's HTML output, shown as a browser would show it (decision
// `preview-page`): in Studio's preview page (`public/preview.html`), whose
// own policy lets the output's web styles, images and fonts load while
// none of its scripts run unless the user allows them for that preview.
// The desktop app doesn't offer that: there the frame shares a web view
// with the app's own commands. The desktop app serves the page on a scheme of
// its own, `urdr-preview`, since its web view gives every page it serves
// itself the app's policy. Studio's own policy blocks those, and a frame
// of inline text would inherit it. The page is framed sandboxed, without
// Studio's origin, and gets the HTML by message once it says it is ready,
// and again whenever the output changes, keeping its scroll. Where the
// page cannot be framed (a server that sends it with Studio's policy), the
// output is shown inline as before, without what that policy blocks.
import { useEffect, useRef, useState } from "react";
import { hasScripts } from "@urdr/extension/preview-html.ts";
import { DESKTOP } from "../lib/app";

/** Where the preview page is. The desktop app's web view names a scheme of
 * its own `urdr-preview://localhost/` on macOS and Linux, and
 * `http://urdr-preview.localhost/` on Windows, where the app itself is on
 * `tauri.localhost`. */
const PAGE = DESKTOP
  ? location.hostname.endsWith(".localhost")
    ? `${location.protocol}//urdr-preview.localhost/preview.html`
    : "urdr-preview://localhost/preview.html"
  : `${import.meta.env.BASE_URL}preview.html`;

/** How long the page may take to say it is ready. */
const READY_WAIT = 3000;

/** Shows `output` as a page. `prepare` puts in what its frame can't read
 * itself (`lib/previewFiles.ts`); the page before stays until it has.
 * Its scripts run only while `scripts`, which the user turns on for this
 * preview alone (`onScripts`). */
export function HtmlPreview({
  output,
  title,
  prepare,
  scripts,
  onScripts,
}: {
  output: string;
  title: string;
  prepare: (html: string, scripts: boolean) => Promise<string>;
  scripts: boolean;
  onScripts: (on: boolean) => void;
}) {
  const [page, setPage] = useState<{ html: string; scripts: boolean; n: number }>();
  const [inline, setInline] = useState(false);
  useEffect(() => {
    let latest = true;
    prepare(output, scripts).then(
      (html) => latest && setPage((p) => ({ html, scripts, n: (p?.n ?? 0) + 1 })),
      () => latest && setPage((p) => ({ html: output, scripts, n: (p?.n ?? 0) + 1 })),
    );
    return () => {
      latest = false;
    };
    // Only another output is prepared again: `prepare` is new each time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [output, scripts]);

  const offered = !DESKTOP && !inline && hasScripts(output);
  // Turned off, the scripts stop at once, not when the page is ready.
  const running = scripts && offered && !!page?.scripts;
  return (
    <>
      {offered && (
        <div className="preview-scripts" role="note">
          <span>
            {scripts
              ? "Scripts run in this preview."
              : "This page has scripts, which are off. Allow them only if you trust the stylesheet and its source: they can send what the page shows to any website, but can't reach Studio or your login."}
          </span>
          <button type="button" className="btn ghost" onClick={() => onScripts(!scripts)}>
            {scripts ? "Turn scripts off" : "Allow scripts in this preview"}
          </button>
        </div>
      )}
      {/* Each has a key of its own, so the inline output gets a new frame
          rather than the one still loading, or refused, the preview page;
          a page whose scripts run starts afresh with each output. */}
      {inline ? (
        <iframe key="inline" className="output-preview" title={title} sandbox="" srcDoc={page?.html ?? output} />
      ) : (
        <PageFrame key={running ? `scripts ${page.n}` : "page"} html={page?.html} title={title} scripts={running} onRefused={() => setInline(true)} />
      )}
    </>
  );
}

/** The preview page in its frame, showing `html` once there is some. */
function PageFrame({ html, title, scripts, onRefused }: { html: string | undefined; title: string; scripts: boolean; onRefused: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const ready = useRef(false);
  const latest = useRef(html);
  latest.current = html;

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const w = frame.current?.contentWindow;
      if (!w || e.source !== w || !(e.data && (e.data as { previewReady?: boolean }).previewReady)) return;
      // The page says so once; a script of the output may, any number of
      // times.
      if (scripts && ready.current) return;
      ready.current = true;
      if (latest.current !== undefined) w.postMessage({ html: latest.current }, "*");
    };
    addEventListener("message", onMessage);
    const waiting = setTimeout(() => {
      if (!ready.current) onRefused();
    }, READY_WAIT);
    return () => {
      removeEventListener("message", onMessage);
      clearTimeout(waiting);
    };
    // For the life of the frame.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (ready.current && html !== undefined) frame.current?.contentWindow?.postMessage({ html }, "*");
  }, [html]);

  return <iframe ref={frame} className="output-preview" title={title} sandbox="allow-scripts" src={scripts ? `${PAGE}?scripts` : PAGE} />;
}
