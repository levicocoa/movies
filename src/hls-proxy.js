import { childUrl } from "./providers.js";

const NON_HTTP_SCHEME = /^(?:data|skd|urn|blob):/i;

/** Rewrite every HLS child reference so segments, variants and keys keep proxy headers. */
export function rewriteHlsPlaylist(playlist, playlistUrl, headers) {
  const parentToken = new URL(playlistUrl).searchParams.get("token");
  const wrap = (reference) => {
    const trimmed = reference.trim();
    if (!trimmed || NON_HTTP_SCHEME.test(trimmed)) return reference;

    let resolved;
    try {
      resolved = childUrl(trimmed, playlistUrl, parentToken);
    } catch {
      return reference;
    }

    const query = new URLSearchParams({ url: resolved });
    if (headers) query.set("headers", headers);
    return `/api/proxy?${query.toString()}`;
  };

  return String(playlist)
    .split(/(\r?\n)/)
    .map((part) => {
      if (part === "\n" || part === "\r\n") return part;
      const trimmed = part.trim();
      if (!trimmed) return part;

      if (trimmed.startsWith("#")) {
        return part.replace(/\bURI=("([^"]*)"|'([^']*)')/gi, (match, quoted, doubleQuoted, singleQuoted) => {
          const quote = quoted[0];
          const reference = doubleQuoted ?? singleQuoted ?? "";
          return `URI=${quote}${wrap(reference)}${quote}`;
        });
      }

      const leading = part.match(/^\s*/)?.[0] || "";
      const trailing = part.match(/\s*$/)?.[0] || "";
      const reference = part.slice(leading.length, part.length - trailing.length || undefined);
      return `${leading}${wrap(reference)}${trailing}`;
    })
    .join("");
}
