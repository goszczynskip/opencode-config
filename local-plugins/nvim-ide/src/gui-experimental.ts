import {
  createKeyed,
  createLatest,
  MenuItem,
  Plugin,
  type MountedSession,
  type SessionRef,
} from "@opencode/plugin/gui"
import { createSignal, onCleanup } from "solid-js"

const nvim = "/opt/homebrew/bin/nvim"

type TerminalApi = MountedSession["server"]["client"]["experimental"]["persistentPty"]
type Terminal = Awaited<ReturnType<TerminalApi["list"]>>[number]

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

function startIde(session: MountedSession) {
  return session.server.client.experimental.persistentPty.create({
    sessionID: session.id,
    cwd: session.directory,
    command: nvim,
    args: ["-c", "colorscheme opencode-dark", "."],
    title: "IDE",
    env: {},
  })
}

export default Plugin.define({
  os: ["macos"],
  setup(ctx) {
    const [revision, setRevision] = createSignal(0)
    const [opening, setOpening] = createSignal(false)
    const refresh = () => setRevision((value) => value + 1)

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

    const ide = createLatest(query, async (key, signal) => {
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

        const terminal = await startIde(session)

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
      const state = ide.latest
      if (!canOpenIde(session) || opening() || !state || state.key !== query() || state.opened) {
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
