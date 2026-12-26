import {DirectoryObject, FileObject, Notify, Term} from "@gesslar/toolkit"
import assert from "node:assert/strict"
import {join} from "node:path"
import process from "node:process"
import {describe, test} from "node:test"

import CLIOutput from "../src/CLIOutput.js"
import StandardInput from "../src/StandardInput.js"
import {ROOT} from "./helpers.js"

const base = new DirectoryObject(ROOT)
const IN = join("src", "one.c")
const OUT = join("docs", "one.md")

/**
 * Picks the glyph set a CLIOutput built during this test will use.
 *
 * @param {import("node:test").TestContext} t - The test context.
 * @param {"unicode"|"ascii"} set - The glyph set to force.
 */
function glyphs(t, set) {
  const saved = {}
  const apply = vars => {
    for(const [key, value] of Object.entries(vars)) {
      saved[key] = process.env[key]

      if(value === undefined)
        delete process.env[key]
      else
        process.env[key] = value
    }
  }

  if(process.platform === "win32")
    apply({WT_SESSION: set === "unicode" ? "1" : undefined, TERM_PROGRAM: undefined})
  else
    apply({TERM: set === "unicode" ? "xterm-256color" : "linux"})

  t.after(() => {
    for(const [key, value] of Object.entries(saved)) {
      if(value === undefined)
        delete process.env[key]
      else
        process.env[key] = value
    }
  })
}

/**
 * Builds a CLIOutput whose terminal writes are captured, with one tracked
 * file. Listeners it registers are removed when the test ends.
 *
 * @param {import("node:test").TestContext} t - The test context.
 * @param {object} [o] - Options.
 * @param {boolean} [o.terse] - Terse mode.
 * @param {boolean} [o.interactive] - Whether the terminal is interactive.
 * @param {boolean} [o.color] - Whether the terminal has colour.
 * @param {"unicode"|"ascii"} [o.set] - The glyph set.
 * @param {boolean} [o.stdout] - Whether standard output carries the result.
 * @returns {object} The output, its files, and helpers to drive it.
 */
function harness(t, {terse=false, interactive=false, color=false, set="unicode", stdout=false} = {}) {
  const writes = []
  const disposers = []
  const on = Notify.on.bind(Notify)

  t.mock.method(Notify, "on", (...args) => {
    const dispose = on(...args)

    disposers.push(dispose)

    return dispose
  })
  t.after(() => disposers.forEach(dispose => dispose()))

  t.mock.method(Term, "write", text => void writes.push(text))
  t.mock.getter(Term, "isInteractive", () => interactive)
  t.mock.getter(Term, "hasColor", () => color)
  glyphs(t, set)

  const cli = new CLIOutput({config: {basePath: base, terse, stdout}})
  const file = new FileObject(IN, base)
  const output = new FileObject(OUT, base)

  Notify.emit("conveyor-start", [{file, output}])

  const update = (message, target = file) => Notify.emit("update-data", {file: target, message})
  const stage = (name, state, target) => update({kind: "stage", stage: name, state}, target)
  const size = (kind, value, target) => update({kind: `${kind}-size`, value}, target)
  const render = () => {
    writes.length = 0
    cli.render(false)

    return writes.join("").split("\n")
  }

  return {cli, file, output, writes, update, stage, size, render}
}

describe("CLIOutput frame", () => {
  test("draws an input line, one line per stage, and an output line", t => {
    const {render} = harness(t)

    assert.deepEqual(render(), [
      `╭▸□ Input ${IN}`,
      "│  □ read",
      "│  □ parse",
      "│  □ validate",
      "│  □ format",
      "│  □ write",
      `╰▸□ Output ${OUT}`,
      "",
    ])
  })

  test("shows paths relative to the base path", t => {
    const {render} = harness(t)
    const text = render().join("\n")

    assert.ok(!text.includes(ROOT))
  })

  test("terse mode drops the stage lines", t => {
    const {render} = harness(t, {terse: true})

    assert.deepEqual(render(), [`╭▸□ Input ${IN}`, `╰▸□ Output ${OUT}`, ""])
  })

  test("draws one block per file, in the order announced", t => {
    const {render} = harness(t, {terse: true})
    const second = new FileObject(join("src", "two.c"), base)

    Notify.emit("conveyor-start", [{file: second, output: new FileObject(join("docs", "two.md"), base)}])

    assert.deepEqual(render(), [
      `╭▸□ Input ${IN}`,
      `╰▸□ Output ${OUT}`,
      `╭▸□ Input ${join("src", "two.c")}`,
      `╰▸□ Output ${join("docs", "two.md")}`,
      "",
    ])
  })

  test("draws nothing but a newline before any work is announced", t => {
    const {cli, writes} = harness(t)
    const empty = new CLIOutput({config: {basePath: base}})

    assert.ok(cli)
    writes.length = 0
    empty.render(false)

    assert.deepEqual(writes, ["\n"])
  })
})

describe("CLIOutput progress", () => {
  test("stage states map to markers", t => {
    const {render, stage} = harness(t)

    stage("read", "done")
    stage("parse", "active")
    stage("validate", "warning")
    stage("format", "error")

    assert.deepEqual(render().slice(1, 6), [
      "│  ■ read",
      "│  ▸ parse",
      "│  ■ validate",
      "│  ■ format",
      "│  □ write",
    ])
  })

  test("an unknown stage state is drawn as pending", t => {
    const {render, stage} = harness(t)

    stage("read", "bewildered")

    assert.equal(render()[1], "│  □ read")
  })

  test("the input size appears once the file has been read", t => {
    const {render, size} = harness(t)

    size("input", 512)

    assert.equal(render()[0], `╭▸■ Input ${IN} (512 bytes)`)
  })

  test("large sizes are grouped for the locale", t => {
    const {render, size} = harness(t)

    size("input", 1234567)

    assert.ok(render()[0].endsWith(` (${(1234567).toLocaleString()} bytes)`))
  })

  test("the frame closes once the output size is known", t => {
    const {render, size} = harness(t)

    size("input", 512)
    size("output", 256)

    const lines = render()

    assert.equal(lines[0], `╭─■ Input ${IN} (512 bytes)`)
    assert.equal(lines.at(-2), `╰─■ Output ${OUT} (256 bytes)`)
  })

  test("a zero output size closes the frame without a byte count", t => {
    const {render, size} = harness(t)

    size("output", 0)

    const lines = render()

    assert.equal(lines[0], `╭─□ Input ${IN}`)
    assert.equal(lines.at(-2), `╰─■ Output ${OUT}`)
  })

  test("a null size closes the frame as an error", t => {
    const {render, size} = harness(t)

    size("output", null)

    assert.equal(render().at(-2), `╰─■ Output ${OUT}`)
  })

  test("updates for files that were never announced are ignored", t => {
    const {render, stage, size} = harness(t)
    const stranger = new FileObject(join("src", "stranger.c"), base)
    const before = render()

    stage("read", "done", stranger)
    size("input", 99, stranger)

    assert.deepEqual(render(), before)
  })

  test("unknown update kinds are ignored", t => {
    const {render, update} = harness(t)
    const before = render()

    update({kind: "mystery", value: 1})

    assert.deepEqual(render(), before)
  })
})

describe("CLIOutput glyphs and colour", () => {
  test("falls back to ASCII when the terminal cannot draw boxes", t => {
    const {render, stage, size} = harness(t, {set: "ascii"})

    assert.deepEqual(render(), [
      `,>. Input ${IN}`,
      "|  . read",
      "|  . parse",
      "|  . validate",
      "|  . format",
      "|  . write",
      `\`>. Output ${OUT}`,
      "",
    ])

    stage("read", "done")
    stage("parse", "active")
    stage("validate", "warning")
    stage("format", "error")
    size("input", 512)
    size("output", 0)

    assert.deepEqual(render(), [
      `,-# Input ${IN} (512 bytes)`,
      "|  # read",
      "|  > parse",
      "|  ! validate",
      "|  x format",
      "|  . write",
      `\`-! Output ${OUT}`,
      "",
    ])
  })

  test("ASCII error and success markers differ in shape, not just colour", t => {
    const {render, size} = harness(t, {set: "ascii", terse: true})

    size("input", 1)
    size("output", null)

    assert.deepEqual(render().slice(0, 2), [`,-# Input ${IN} (1 bytes)`, `\`-x Output ${OUT}`])
  })

  test("emits no escape sequences without colour", t => {
    const {render, stage} = harness(t)

    stage("read", "done")

    assert.ok(!render().join("\n").includes("\x1b"))
  })

  test("emits escape sequences with colour, around the same text", async t => {
    const {stripVTControlCharacters} = await import("node:util")
    const {render, stage} = harness(t, {color: true})

    stage("read", "done")

    const coloured = render().join("\n")

    assert.ok(coloured.includes("\x1b["))
    assert.deepEqual(stripVTControlCharacters(coloured).split("\n").slice(0, 2), [
      `╭▸□ Input ${IN}`,
      "│  ■ read",
    ])
  })
})

describe("CLIOutput rendering", () => {
  test("redraws on every update when the terminal is interactive", t => {
    const {writes, stage} = harness(t, {interactive: true})

    writes.length = 0
    stage("read", "active")

    // A clear-screen, then the frame.
    assert.equal(writes.length, 2)
    assert.equal(writes[0], "\x1b[2J\x1b[H")
    assert.ok(writes[1].includes("▸ read"))

    stage("read", "done")

    assert.equal(writes.length, 4)
    assert.ok(writes[3].includes("■ read"))
  })

  test("stays quiet on updates when the terminal is not interactive", t => {
    const {writes, stage, size} = harness(t)

    stage("read", "done")
    size("input", 10)

    assert.deepEqual(writes, [])
  })

  test("render(false) does not clear the screen", t => {
    const {cli, writes} = harness(t, {interactive: true})

    writes.length = 0
    cli.render(false)

    assert.equal(writes.length, 1)
    assert.ok(!writes[0].includes("\x1b[2J"))
  })

  test("render() clears only when interactive", t => {
    const {cli, writes} = harness(t)

    cli.render()

    assert.equal(writes.length, 1)
    assert.ok(!writes[0].includes("\x1b[2J"))
  })
})

describe("CLIOutput standard streams", () => {
  test("standard input is shown by name, wherever the base path is", t => {
    const {render} = harness(t, {terse: true})
    const output = new FileObject(join("docs", "piped.md"), base)

    Notify.emit("conveyor-start", [{file: new StandardInput(), output}])

    assert.deepEqual(render().slice(2), [
      "╭▸□ Input <stdin>",
      `╰▸□ Output ${join("docs", "piped.md")}`,
      "",
    ])
  })

  test("draws nothing when standard output carries the result", t => {
    const {render, stage, size, writes} = harness(t, {stdout: true, interactive: true})

    stage("read", "active")
    size("input", 10)
    stage("write", "done")
    size("output", 20)

    assert.deepEqual(writes, [])
    assert.deepEqual(render(), [""])
  })
})
