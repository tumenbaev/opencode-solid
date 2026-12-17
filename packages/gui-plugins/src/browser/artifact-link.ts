const route = "/api/experimental/artifacts/"

type ArtifactLink = { kind: "external"; url: string } | { kind: "unavailable" }

/** Artifacts use portable segments even when the client itself does not run on Windows. */
function windowsPreviewSegment(part: string) {
  return !/[:\\]|[. ]$|^(?:con(?:in\$|out\$)?|nul|prn|aux|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)
}

function artifactPath(encoded: string) {
  if (/%(?:2f|5c)/i.test(encoded)) return

  try {
    const segments = decodeURIComponent(encoded).split("/")

    if (
      !segments.every(
        (part) => part && part !== "." && part !== ".." && !/[\u0000-\u001f]/u.test(part) && windowsPreviewSegment(part),
      )
    )
      return

    return segments.map(encodeURIComponent).join("/")
  } catch {
    return undefined
  }
}

/** Rewrites only this server's artifact view to a URL the browser can open without app credentials. */
export function artifactLink(href: string, server: string): ArtifactLink | undefined {
  if (!href.startsWith(route) && !/^https?:\/\//i.test(href)) return

  const base = URL.canParse(server) ? new URL(server) : undefined
  const mount = base?.pathname.replace(/\/+$/, "") ?? ""
  const prefix = `${mount}${route}`
  const authority = /^(https?:\/\/[^/?#\\\s@]+)(\/.*)$/iu.exec(href)
  // Compare origins as URLs, but compare paths as written: a URL parser would erase dot segments.
  const rest = href.startsWith(route)
    ? href.slice(route.length)
    : base &&
        authority &&
        !base.username &&
        !base.password &&
        URL.canParse(authority[1]) &&
        new URL(authority[1]).origin === base.origin &&
        authority[2].startsWith(prefix)
      ? authority[2].slice(prefix.length)
      : undefined

  if (!rest || /[?#\s\u0000-\u001f]/u.test(rest)) return
  const match = /^(art_[a-zA-Z0-9]+)\/view(?:\/(.*))?$/u.exec(rest)

  if (!match) return
  const path = match[2] ? artifactPath(match[2]) : ""

  if (path === undefined) return
  if (!base || !/^https?:$/.test(base.protocol) || base.username || base.password || /[?#]/.test(base.href))
    return { kind: "unavailable" }

  return { kind: "external", url: `${base.origin}${prefix}${match[1]}/view/${path}` }
}
