// The styles, pictures and media an HTML output names by a relative
// address, put into the page, for the preview: its frame has no address of
// the project's or the database's to read them from (decision
// `preview-page`). An address is read as in a browser that has the page
// next to the stylesheet's source. Web addresses stay as they are.

/** Reads a file by its address; undefined when there is none. */
export type BytesReader = (uri: string) => Promise<Uint8Array | undefined>;

/** The most put into one page; what is left over is not shown. */
const MAX_BYTES = 32 << 20;

const TYPES: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", svg: "image/svg+xml", bmp: "image/bmp", ico: "image/x-icon",
  woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf",
  mp3: "audio/mpeg", ogg: "audio/ogg", wav: "audio/wav", m4a: "audio/mp4", mp4: "video/mp4", webm: "video/webm",
};

/** The address a relative `ref` names, next to `base`; undefined for one
 * that is complete, or only a fragment. */
function relative(ref: string, base: string): string | undefined {
  const at = ref.trim();
  if (!at || /^(?:[a-z][\w+.-]*:|\/\/|#)/i.test(at)) return undefined;
  try {
    const u = new URL(at, base);
    u.search = "";
    u.hash = "";
    return u.href;
  } catch {
    return undefined;
  }
}

async function dataUrl(bytes: Uint8Array, type: string): Promise<string> {
  return new Promise((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(r.result as string);
    r.onerror = () => fail(r.error ?? new Error("not read"));
    r.readAsDataURL(new Blob([bytes as BlobPart], { type }));
  });
}

/** `html` with the files it names by a relative address, read by `read`
 * next to `base`, in the page itself. One that can't be read stays as
 * written, and shows as missing. Script files only with `scripts`. */
export async function withFiles(html: string, base: string, read: BytesReader, scripts = false): Promise<string> {
  const page = new DOMParser().parseFromString(html, "text/html");
  let left = MAX_BYTES;
  let changed = false;
  const got = new Map<string, Promise<Uint8Array | undefined>>();
  const bytes = async (uri: string) => {
    let p = got.get(uri);
    if (!p) got.set(uri, (p = read(uri).catch(() => undefined)));
    const b = await p;
    if (!b || b.length > left) return undefined;
    left -= b.length;
    return b;
  };
  const embedded = async (ref: string, from: string): Promise<string | undefined> => {
    const uri = relative(ref, from);
    const type = uri && TYPES[uri.slice(uri.lastIndexOf(".") + 1).toLowerCase()];
    const b = type ? await bytes(uri) : undefined;
    return b && dataUrl(b, type!);
  };
  const css = async (text: string, from: string): Promise<string> => {
    let out = "";
    let at = 0;
    for (const m of text.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^"')\s]+))\s*\)/g)) {
      const data = await embedded(m[1] ?? m[2] ?? m[3]!, from);
      if (!data) continue;
      out += `${text.slice(at, m.index)}url("${data}")`;
      at = m.index + m[0].length;
    }
    return out + text.slice(at);
  };

  for (const link of page.querySelectorAll<HTMLLinkElement>("link[rel~='stylesheet' i][href]")) {
    const uri = relative(link.getAttribute("href")!, base);
    const b = uri && (await bytes(uri));
    if (!b) continue;
    const style = page.createElement("style");
    if (link.media) style.media = link.media;
    style.textContent = await css(new TextDecoder().decode(b), uri);
    link.replaceWith(style);
    changed = true;
  }
  for (const style of page.querySelectorAll("style")) {
    const text = style.textContent ?? "";
    const next = await css(text, base);
    if (next === text) continue;
    style.textContent = next;
    changed = true;
  }
  for (const e of page.querySelectorAll("[src], [poster]")) {
    if (!/^(?:img|source|audio|video|input)$/i.test(e.localName)) continue;
    for (const name of ["src", "poster"]) {
      const ref = e.getAttribute(name);
      const data = ref && (await embedded(ref, base));
      if (!data) continue;
      e.setAttribute(name, data);
      // Its other sizes would be asked for instead, and not be found.
      e.removeAttribute("srcset");
      changed = true;
    }
  }
  if (scripts) {
    for (const s of page.querySelectorAll("script[src]")) {
      const uri = relative(s.getAttribute("src")!, base);
      const b = uri && (await bytes(uri));
      if (!b) continue;
      s.removeAttribute("src");
      s.textContent = new TextDecoder().decode(b).replace(/<\/script/gi, "<\\/script");
      changed = true;
    }
  }
  if (!changed) return html;
  return `${page.doctype ? "<!DOCTYPE html>\n" : ""}${page.documentElement.outerHTML}`;
}
