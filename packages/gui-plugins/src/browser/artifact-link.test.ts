import { expect, test } from "bun:test"
import { artifactLink } from "./artifact-link"

const base = "https://example.test:444/mounted"

const view = "/api/experimental/artifacts/art_aBc123/view"

test("relative and same-origin artifact views open using the server's base path", () => {
  for (const root of [view, `${base}${view}`]) {
    expect(artifactLink(root, `${base}/`)).toEqual({ kind: "external", url: `${base}${view}/` })
    expect(artifactLink(`${root}/`, base)).toEqual({ kind: "external", url: `${base}${view}/` })
    expect(artifactLink(`${root}/assets/50%25.svg`, base)).toEqual({
      kind: "external",
      url: `${base}${view}/assets/50%25.svg`,
    })
  }

  expect(artifactLink(`https://EXAMPLE.test:443${view}`, "https://example.test")).toEqual({
    kind: "external",
    url: `https://example.test${view}/`,
  })
})

test("other origins and routes fall through rather than being rewritten", () => {
  for (const other of [
    "https://provider.test/report",
    `https://provider.test:444/mounted${view}`,
    `https://example.test${view}`,
    `${base}.other${view}`,
    `//example.test:444/mounted${view}`,
    `https://user@example.test:444/mounted${view}`,
    `https://example.test:444\\mounted${view}`,
    `${view}er/`,
    view.replace("/view", "/update"),
    view.replace("art_aBc123", "art_"),
  ])
    expect(artifactLink(other, base)).toBeUndefined()
})

test("validation rejects traversal and nonportable names before URL normalization", () => {
  for (const root of [view, `${base}${view}`]) {
    for (const suffix of [
      "?location=other",
      "#fragment",
      "/../x",
      "/%2e%2e/x",
      "/a%2fb",
      "/a%5cb",
      "//host",
      "/a\\b",
      "/bad%00name",
      "/malformed%",
      "/C:/foo",
      "/12%3A00.png",
      "/src/aux.html",
      "/icons/%43ON.svg",
      "/trailing.",
      "/trailing%20",
    ])
      expect(artifactLink(root + suffix, base)).toBeUndefined()
  }
})

test("a valid artifact reference cannot use an invalid or credential-bearing server URL", () => {
  for (const server of [
    "not a URL",
    "file:///tmp/server",
    "https://name:pass@example.test",
    `${base}?token=secret`,
    `${base}?`,
    `${base}#fragment`,
    `${base}#`,
  ])
    expect(artifactLink(view, server)).toEqual({ kind: "unavailable" })
})
