import {
  createKeyed,
  createLatest,
  MenuItem,
  Plugin,
  type Context,
  type IpcClient,
  type MountedSession,
  type SessionRef,
  type SessionScreen,
} from "@opencode/plugin/gui"
import { createSignal, onCleanup } from "solid-js"
import { bridge, serveBridge, SOCKET_ENV, type QuoteReference, type Reference } from "./bridge.js"

const nvim = "/opt/homebrew/bin/nvim"

type TerminalApi = MountedSession["server"]["client"]["experimental"]["persistentPty"]
type Terminal = Awaited<ReturnType<TerminalApi["list"]>>[number]
type Bridge = IpcClient<ReturnType<typeof bridge>["spec"]>

function isIde(terminal: Terminal, directory: string) {
  return terminal.status === "running" && terminal.command === nvim && terminal.cwd === directory
}

function canOpenIde(session: MountedSession | undefined): session is MountedSession {
  return Boolean(session?.server.builtin && !session.pending && session.location)
}

function matchingSessions(session: MountedSession, tabs: readonly SessionRef[]) {
  return [session, ...tabs.filter((tab) => isOtherSessionInDirectory(tab, session))]
}

function isOtherSessionInDirectory(tab: SessionRef, session: MountedSession) {
  return (
    tab.key !== session.key &&
    tab.server.id === session.server.id &&
    tab.location?.directory === session.directory &&
    !tab.pending
  )
}

async function hasOpenIde(sessions: readonly SessionRef[], directory: string, signal: AbortSignal) {
  const lists = await Promise.all(
    sessions.map(({ id, server }) =>
      server.client.experimental.persistentPty.list({ sessionID: id }, { signal }),
    ),
  )

  return lists.some((list) => list.some((terminal) => isIde(terminal, directory)))
}

// Without the socket Neovim still starts; its references then go to the TUI bridge only.
async function ideEnv(ide: Bridge, signal: AbortSignal): Promise<Record<string, string>> {
  try {
    return { [SOCKET_ENV]: await ide.socket({ signal }) }
  } catch {
    return {}
  }
}

async function startIde(session: MountedSession, ide: Bridge, signal: AbortSignal) {
  return session.server.client.experimental.persistentPty.create({
    sessionID: session.id,
    cwd: session.directory,
    command: nvim,
    args: ["-c", "colorscheme opencode-dark", "."],
    title: "IDE",
    env: await ideEnv(ide, signal),
  })
}

function workspacePath(directory: string, file: string) {
  const root = directory.endsWith("/") ? directory : `${directory}/`
  return file.startsWith(root) ? file.slice(root.length) : undefined
}

function attachQuote(
  ctx: Context,
  screen: SessionScreen,
  directory: string,
  quote: QuoteReference,
) {
  if (!screen.composer.quotable()) {
    ctx.toast.show({ variant: "error", title: "This session cannot take a quote now" })
    return
  }

  const file = workspacePath(directory, quote.file) ?? quote.file
  const single = quote.startLine === quote.endLine
  const range = single ? `${quote.startLine}` : `${quote.startLine}-${quote.endLine}`
  const commentID = crypto.randomUUID()

  screen.composer.attach({
    type: "quote",
    commentID,
    text: quote.text,
    source: {
      label: `${file.split("/").pop()}:${range}`,
      icon: "code",
      subject: `${single ? "line" : "lines"} ${range} of ${file}`,
    },
  })
  screen.composer.focus(commentID)
}

function attachFile(ctx: Context, screen: SessionScreen, directory: string, file: string) {
  const path = workspacePath(directory, file)
  if (!path) {
    ctx.toast.show({
      variant: "error",
      title: "File is outside the session's directory",
      description: file,
    })
    return
  }

  screen.composer.attach({ type: "file", path })
}

function attachReference(ctx: Context, reference: Reference) {
  const screen = ctx.screen.current()
  const session = ctx.sessions.current()
  if (!screen || !session) {
    ctx.toast.show({ variant: "error", title: "Open a session to send references from Neovim" })
    return
  }

  if (reference.type === "file") attachFile(ctx, screen, session.directory, reference.file)
  else attachQuote(ctx, screen, session.directory, reference)
}

export default Plugin.define({
  os: ["macos"],
  main: serveBridge,
  setup(ctx) {
    const [revision, setRevision] = createSignal(0)
    const [opening, setOpening] = createSignal(false)
    const refresh = () => setRevision((value) => value + 1)
    const ide = ctx.main(bridge(ctx.id))

    ide.on("reference", (reference) => attachReference(ctx, reference))

    createKeyed(
      () => ctx.sessions.current()?.server,
      ({ data }) => {
        const subscriptions = [
          data.on("persistent-pty.added", refresh),
          data.on("persistent-pty.updated", refresh),
          data.on("persistent-pty.removed", refresh),
          data.on("server.connected", refresh),
        ]
        onCleanup(() => subscriptions.forEach((unsubscribe) => unsubscribe()))
      },
    )

    const query = () => {
      const session = ctx.sessions.current()
      if (!canOpenIde(session)) return

      const keys = matchingSessions(session, ctx.sessions.list()).map((item) => item.key)
      return JSON.stringify([session.directory, keys, revision()])
    }

    const state = createLatest(query, async (key, signal) => {
      const session = ctx.sessions.current()
      if (!canOpenIde(session)) return

      const sessions = matchingSessions(session, ctx.sessions.list())
      const opened = await hasOpenIde(sessions, session.directory, signal)

      return { key, opened }
    })

    async function openIde(session: MountedSession) {
      if (opening()) return
      setOpening(true)

      try {
        const sessions = matchingSessions(session, ctx.sessions.list())
        if (await hasOpenIde(sessions, session.directory, ctx.signal)) return

        const terminal = await startIde(session, ide, ctx.signal)

        // OpenCode Desktop's built-in Terminal owns the PTY tab.
        ctx.layout.open(`terminal:${terminal.id}`, session, { tab: "select" })
      } catch (error) {
        ctx.toast.show({
          variant: "error",
          title: "Could not open Neovim",
          description: error instanceof Error ? error.message : String(error),
        })
      } finally {
        refresh()
        setOpening(false)
      }
    }

    ctx.add(MenuItem, (): MenuItem | undefined => {
      const session = ctx.sessions.current()
      const latest = state.latest
      if (!canOpenIde(session) || opening() || !latest || latest.key !== query() || latest.opened) {
        return
      }

      return {
        menu: "session.panel",
        id: "open",
        title: "IDE",
        description: "Neovim",
        icon: "terminal",
        order: 21,
        run: () => openIde(session),
      }
    })
  },
})
