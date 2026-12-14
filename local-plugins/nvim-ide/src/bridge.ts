import fs from "node:fs"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { Ipc } from "@opencode/plugin/gui"
import type { MainContext } from "@opencode/plugin/gui/main"
import { Schema } from "effect"

// Neovim, started as the IDE, finds the socket through this variable.
export const SOCKET_ENV = "OPENCODE_NVIM_IDE_SOCKET"

const MAX_MESSAGE_BYTES = 1024 * 1024

const QuoteReference = Schema.Struct({
  type: Schema.Literal("quote"),
  file: Schema.String,
  startLine: Schema.Int,
  endLine: Schema.Int,
  text: Schema.String,
})

const FileReference = Schema.Struct({
  type: Schema.Literal("file"),
  file: Schema.String,
})

export const Reference = Schema.Union([QuoteReference, FileReference])
export type Reference = typeof Reference.Type
export type QuoteReference = typeof QuoteReference.Type

export function bridge(pluginID: string) {
  return Ipc.define({
    id: `${pluginID}.bridge`,
    methods: { socket: { output: Schema.String } },
    events: { reference: Reference },
  })
}

function readLines(connection: net.Socket, onLine: (line: string) => void) {
  let buffer = ""
  connection.setEncoding("utf8")
  connection.on("data", (chunk: string) => {
    buffer += chunk
    if (buffer.length > MAX_MESSAGE_BYTES) {
      connection.destroy()
      return
    }
    const lines = buffer.split("\n")
    buffer = lines.pop() ?? ""
    lines.filter((line) => line.trim()).forEach(onLine)
  })
  connection.on("error", () => connection.destroy())
}

// Runs in the Electron main process: Neovim writes one JSON reference per line to a local socket, and the focused
// window attaches it to its composer.
export function serveBridge(ctx: MainContext) {
  const socket = path.join(os.tmpdir(), `opencode-${ctx.id}.sock`)
  const decode = Schema.decodeUnknownSync(Reference)
  const provider = ctx.provide(bridge(ctx.id), { socket: () => socket })

  const publish = (line: string) => {
    try {
      const reference = decode(JSON.parse(line))
      const window = ctx.windows.focused() ?? ctx.windows.list()[0]
      if (window) provider.emit("reference", reference, window.id)
    } catch (error) {
      ctx.log.write("warn", "invalid Neovim reference", { error: String(error) })
    }
  }

  const server = net.createServer((connection) => readLines(connection, publish))
  server.on("error", (error) => {
    ctx.log.write("error", "Neovim bridge failed", { socket, error: error.message })
  })

  // A socket left by a previous run would make listen fail.
  fs.rmSync(socket, { force: true })
  server.listen(socket, () => fs.chmodSync(socket, 0o600))

  ctx.onCleanup(() => new Promise<void>((resolve) => server.close(() => resolve())))
}
