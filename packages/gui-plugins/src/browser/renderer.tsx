import { LinkHandler, type Plugin } from "@opencode/plugin/gui"
import { artifactLink } from "./artifact-link"
import type definition from "./index"

const setup: Plugin.Setup<typeof definition> = (ctx) => {
  // Only artifact view links need rewriting. Ordinary provider links and Shift clicks fall through.
  ctx.add(LinkHandler, {
    priority: 6,
    match: (link) =>
      link.origin === undefined &&
      !link.alternate &&
      !!link.session &&
      !!artifactLink(link.href, link.session.server.url),
    open(link) {
      const target = link.session && artifactLink(link.href, link.session.server.url)

      if (target?.kind === "external") return ctx.system.openExternal(target.url)
      ctx.toast.show({ variant: "error", title: ctx.t("artifact.unavailable") })
    },
  })
}

export default setup
