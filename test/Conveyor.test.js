import {Contract} from "@gesslar/negotiator"
import {DirectoryObject, FileObject, Notify} from "@gesslar/toolkit"
import assert from "node:assert/strict"
import {existsSync, mkdirSync, readdirSync, readFileSync} from "node:fs"
import {join} from "node:path"
import {Readable} from "node:stream"
import {describe, test} from "node:test"

import Conveyor from "../src/Conveyor.js"
import StandardInput from "../src/StandardInput.js"
import {ACCEPTS, PROVIDES, tempDir, traced, writeFiles} from "./helpers.js"

class Parser {
  static meta = {kind: "parser", input: "lines", terms: PROVIDES}

  setup = builder => builder.do("Split lines", content => {
    if(content.includes("THROW"))
      throw new Error("Deliberate parser failure")

    return {
      functions: content.split("\n").filter(Boolean)
        .map(name => name === "BAD" ? {nameless: true} : {name}),
    }
  })
}

class Formatter {
  static meta = {kind: "formatter", format: "csv", extension: "csv", terms: ACCEPTS}

  setup = builder => builder.do("Join names", functions => {
    if(functions.some(fn => fn.name === "FAIL"))
      throw new Error("Deliberate formatter failure")

    if(functions.some(fn => fn.name === "EMPTY"))
      return ""

    return functions.map(fn => fn.name).join(",")
  })
}

class PlainFormatter extends Formatter {
  static meta = {kind: "formatter", format: "plain", terms: ACCEPTS}
}

/**
 * Builds a conveyor over a temp directory of source files.
 *
 * @param {import("node:test").TestContext} t - The test context.
 * @param {Record<string, string>} sources - File name → content.
 * @param {object} [o] - Conveyor overrides; `output: null` disables writing.
 * @returns {Promise<object>} The conveyor, its files and its output path.
 */
async function conveyor(t, sources, o = {}) {
  const dir = tempDir(t)

  writeFiles(dir, sources)

  const base = new DirectoryObject(dir)
  const out = join(dir, "out")
  const files = Object.keys(sources).map(name => new FileObject(name, base))
  const instance = new Conveyor({
    basePath: base,
    parser: Parser,
    formatter: Formatter,
    contract: await Contract.negotiate(PROVIDES, ACCEPTS),
    output: new DirectoryObject(out),
    ...o,
  })

  return {conveyor: instance, files, dir, out, base}
}

/**
 * Records pipeline notifications for the duration of a test.
 *
 * @param {import("node:test").TestContext} t - The test context.
 * @returns {{starts: Array, updates: Array<string>}} The recorded events;
 *   updates are rendered as `file:kind:detail`.
 */
function listen(t) {
  const starts = []
  const updates = []

  t.after(Notify.on("conveyor-start", contexts => starts.push(contexts)))
  t.after(Notify.on("update-data", ({file, message}) => {
    updates.push(message.kind === "stage"
      ? `${file.name}:${message.stage}:${message.state}`
      : `${file.name}:${message.kind}:${message.value}`)
  }))

  return {starts, updates}
}

describe("Conveyor success", () => {
  test("writes one output per input, named after the source module", async t => {
    const {conveyor: c, files, out} = await conveyor(t, {"one.txt": "alpha\nbeta\n", "two.txt": "gamma"})
    const result = await c.convey(files)

    assert.deepEqual(readdirSync(out).sort(), ["one.csv", "two.csv"])
    assert.equal(readFileSync(join(out, "one.csv"), "utf8"), "alpha,beta")
    assert.equal(readFileSync(join(out, "two.csv"), "utf8"), "gamma")
    assert.deepEqual(result.warned, [])
    assert.deepEqual(result.errored, [])
  })

  test("reports each success with its input and output file", async t => {
    const {conveyor: c, files, out} = await conveyor(t, {"one.txt": "alpha"})
    const {succeeded} = await c.convey(files)

    assert.equal(succeeded.length, 1)
    assert.equal(succeeded[0].input, files[0])
    assert.ok(succeeded[0].output instanceof FileObject)
    assert.equal(succeeded[0].output.path, join(out, "one.csv"))
  })

  test("uses .txt when the formatter declares no extension", async t => {
    const {conveyor: c, files, out} = await conveyor(t, {"one.src": "alpha"}, {formatter: PlainFormatter})

    await c.convey(files)

    assert.deepEqual(readdirSync(out), ["one.txt"])
  })

  test("creates a missing output directory, however deep", async t => {
    const {conveyor: c, files, dir} = await conveyor(t, {"one.txt": "alpha"})
    const deep = join(dir, "a", "b", "c")
    const again = new Conveyor({
      parser: Parser,
      formatter: Formatter,
      contract: await Contract.negotiate(PROVIDES, ACCEPTS),
      output: new DirectoryObject(deep),
    })

    assert.ok(c)
    await again.convey(files)

    assert.deepEqual(readdirSync(deep), ["one.csv"])
  })

  test("writes into an output directory that already exists", async t => {
    const {conveyor: c, files, out} = await conveyor(t, {"one.txt": "alpha"})

    mkdirSync(out)
    await c.convey(files)

    assert.deepEqual(readdirSync(out), ["one.csv"])
  })

  test("returns results in input order regardless of concurrency", async t => {
    const sources = Object.fromEntries(
      Array.from({length: 12}, (_, i) => [`f${String(i).padStart(2, "0")}.txt`, `name${i}`]),
    )

    for(const maxConcurrent of [1, 3, 50]) {
      const {conveyor: c, files} = await conveyor(t, sources)
      const {succeeded} = await c.convey(files, maxConcurrent)

      assert.deepEqual(succeeded.map(s => s.input.name), Object.keys(sources), `maxConcurrent ${maxConcurrent}`)
    }
  })

  test("an empty file list does nothing", async t => {
    const {conveyor: c} = await conveyor(t, {})

    assert.deepEqual(await c.convey([]), {succeeded: [], errored: [], warned: []})
  })
})

describe("Conveyor warnings", () => {
  test("a formatter that produces nothing yields a warning and no file", async t => {
    const {conveyor: c, files, out} = await conveyor(t, {"one.txt": "EMPTY"})
    const result = await c.convey(files)

    assert.deepEqual(result.succeeded, [])
    assert.deepEqual(result.errored, [])
    assert.equal(result.warned.length, 1)
    assert.equal(result.warned[0].input, files[0])
    assert.equal(result.warned[0].warning, `No output content for ${files[0].path}`)
    assert.ok(!existsSync(join(out, "one.csv")))
  })

  test("with no output directory, every file is a warning and nothing is written", async t => {
    const {conveyor: c, files, dir} = await conveyor(t, {"one.txt": "alpha"}, {output: undefined})
    const result = await c.convey(files)

    assert.deepEqual(result.succeeded, [])
    assert.equal(result.warned[0].warning, `No output content for ${files[0].path}`)
    assert.deepEqual(readdirSync(dir), ["one.txt"])
  })
})

describe("Conveyor errors", () => {
  test("an unreadable file is reported", async t => {
    const {conveyor: c, base} = await conveyor(t, {})
    const ghost = new FileObject("ghost.txt", base)
    const {errored, succeeded} = await c.convey([ghost])

    assert.deepEqual(succeeded, [])
    assert.equal(errored.length, 1)
    assert.equal(errored[0].input, ghost)
    assert.match(errored[0].error.message, /No such file/)
  })

  test("a parser failure is reported with the file it happened in", async t => {
    const {conveyor: c, files} = await conveyor(t, {"one.txt": "THROW"})
    const {errored} = await c.convey(files)

    assert.equal(errored.length, 1)
    traced(/Deliberate parser failure/)(errored[0].error)
    traced(/Parsing file/)(errored[0].error)
  })

  test("parser output that breaks the contract is reported", async t => {
    const {conveyor: c, files, out} = await conveyor(t, {"one.txt": "alpha\nBAD"})
    const {errored} = await c.convey(files)

    assert.equal(errored.length, 1)
    traced(/Contract validation failed/)(errored[0].error)
    traced(/Parser validation for .*one\.txt/)(errored[0].error)
    assert.ok(!existsSync(join(out, "one.csv")))
  })

  test("a formatter failure is reported", async t => {
    const {conveyor: c, files, out} = await conveyor(t, {"one.txt": "FAIL"})
    const {errored} = await c.convey(files)

    assert.equal(errored.length, 1)
    assert.equal(errored[0].input, files[0])
    traced(/Deliberate formatter failure/)(errored[0].error)
    assert.ok(!existsSync(join(out, "one.csv")))
  })

  test("a failed write is reported", async t => {
    const {conveyor: c, files, out} = await conveyor(t, {"one.txt": "alpha"})

    // A directory squatting on the output file's name makes the write fail.
    mkdirSync(join(out, "one.csv"), {recursive: true})

    const {errored, succeeded} = await c.convey(files)

    assert.deepEqual(succeeded, [])
    assert.equal(errored.length, 1)
    traced(/Writing file/)(errored[0].error)
  })

  test("one bad file does not stop the others", async t => {
    const {conveyor: c, files, out} = await conveyor(t, {
      "good.txt": "alpha",
      "throws.txt": "THROW",
      "invalid.txt": "BAD",
      "fails.txt": "FAIL",
      "empty.txt": "EMPTY",
      "fine.txt": "omega",
    })
    const result = await c.convey(files, 2)

    assert.deepEqual(result.succeeded.map(s => s.input.name), ["good.txt", "fine.txt"])
    assert.deepEqual(result.warned.map(w => w.input.name), ["empty.txt"])
    assert.deepEqual(result.errored.map(e => e.input.name), ["throws.txt", "invalid.txt", "fails.txt"])
    assert.deepEqual(readdirSync(out).sort(), ["fine.csv", "good.csv"])
  })
})

describe("Conveyor hooks", () => {
  class ParseHooks {
    after$splitLines = (ctx, result) => {
      result.functions.push({name: "from-parse-hook"})
    }
  }

  class FormatHooks {
    before$joinNames = functions => {
      functions.push({name: "from-format-hook"})
    }
  }

  const run = async(t, hooks) => {
    const {conveyor: c, files, out} = await conveyor(t, {"one.txt": "alpha"}, {hooks})

    await c.convey(files)

    return readFileSync(join(out, "one.csv"), "utf8")
  }

  test("Parse hooks alter what the parser produced", async t => {
    assert.equal(await run(t, {Parse: ParseHooks}), "alpha,from-parse-hook")
  })

  test("Format hooks alter what the formatter receives", async t => {
    assert.equal(await run(t, {Format: FormatHooks}), "alpha,from-format-hook")
  })

  test("both kinds run together", async t => {
    assert.equal(
      await run(t, {Parse: ParseHooks, Format: FormatHooks}),
      "alpha,from-parse-hook,from-format-hook",
    )
  })

  test("an empty hooks object changes nothing", async t => {
    assert.equal(await run(t, {}), "alpha")
  })

  test("each file gets a fresh hooks instance", async t => {
    let instances = 0

    class Counting {
      constructor() {
        instances++
      }
    }

    const {conveyor: c, files} = await conveyor(t, {"one.txt": "a", "two.txt": "b"}, {hooks: {Parse: Counting}})

    await c.convey(files)

    assert.equal(instances, 2)
  })

  test("hook-produced data is still held to the contract", async t => {
    class Breaking {
      after$splitLines = (ctx, result) => {
        result.functions.push({nameless: true})
      }
    }

    const {conveyor: c, files} = await conveyor(t, {"one.txt": "alpha"}, {hooks: {Parse: Breaking}})
    const {errored} = await c.convey(files)

    assert.equal(errored.length, 1)
    traced(/Contract validation failed/)(errored[0].error)
  })
})

describe("Conveyor hook timeout", () => {
  /**
   * Builds a Parse hooks class whose hook takes a given time.
   *
   * @param {number} ms - How long the hook runs.
   * @returns {Function} The hooks class.
   */
  const slow = ms => class {
    after$splitLines = async(ctx, result) => {
      await new Promise(resolve => setTimeout(resolve, ms))

      result.functions.push({name: "from-slow-hook"})
    }
  }

  const run = async(t, ms, o = {}) => {
    const {conveyor: c, files, out} = await conveyor(t, {"one.txt": "alpha"}, {hooks: {Parse: slow(ms)}, ...o})
    const result = await c.convey(files)

    return {...result, out}
  }

  test("a hook that outlasts hookTimeout fails its file", async t => {
    const {succeeded, errored} = await run(t, 250, {hookTimeout: 50})

    assert.equal(succeeded.length, 0)
    assert.equal(errored.length, 1)
    traced(/exceeded timeout of 50ms/)(errored[0].error)
  })

  test("a hook that finishes inside hookTimeout succeeds", async t => {
    const {succeeded, errored, out} = await run(t, 50, {hookTimeout: 2000})

    assert.equal(errored.length, 0)
    assert.equal(succeeded.length, 1)
    assert.equal(readFileSync(join(out, "one.csv"), "utf8"), "alpha,from-slow-hook")
  })

  test("with no hookTimeout given, the configured default applies", async t => {
    // Longer than Actioneer's own one-second default, well inside BeDoc's.
    const {succeeded, errored} = await run(t, 1150)

    assert.equal(errored.length, 0, errored[0]?.error?.message)
    assert.equal(succeeded.length, 1)
  })

  test("the timeout bounds each hook, not the hooks of a file together", async t => {
    // Each hook fits the timeout; the two together do not.
    class Two {
      after$splitLines = () => new Promise(resolve => setTimeout(resolve, 300))
    }

    class Also {
      before$joinNames = () => new Promise(resolve => setTimeout(resolve, 300))
    }

    const {conveyor: c, files} = await conveyor(
      t, {"one.txt": "alpha"}, {hooks: {Parse: Two, Format: Also}, hookTimeout: 500},
    )
    const {succeeded, errored} = await c.convey(files)

    assert.equal(errored.length, 0, errored[0]?.error?.message)
    assert.equal(succeeded.length, 1)
  })
})

describe("Conveyor notifications", () => {
  test("announces the work set before starting", async t => {
    const {starts} = listen(t)
    const {conveyor: c, files, out} = await conveyor(t, {"one.txt": "alpha", "two.txt": "beta"})

    await c.convey(files)

    assert.equal(starts.length, 1)
    assert.deepEqual(starts[0].map(ctx => ctx.file), files)
    assert.deepEqual(starts[0].map(ctx => ctx.output.path), [join(out, "one.csv"), join(out, "two.csv")])
  })

  test("a successful file walks every stage in order and reports both sizes", async t => {
    const {updates} = listen(t)
    const {conveyor: c, files} = await conveyor(t, {"one.txt": "alpha\nbeta"})

    await c.convey(files)

    assert.deepEqual(updates, [
      "one.txt:read:active",
      "one.txt:input-size:10",
      "one.txt:read:done",
      "one.txt:parse:active",
      "one.txt:parse:done",
      "one.txt:validate:active",
      "one.txt:validate:done",
      "one.txt:format:active",
      "one.txt:format:done",
      "one.txt:write:active",
      "one.txt:output-size:10",
      "one.txt:write:done",
    ])
  })

  test("sizes are byte counts, not character counts", async t => {
    const {updates} = listen(t)
    const {conveyor: c, files} = await conveyor(t, {"one.txt": "héllo"})

    await c.convey(files)

    assert.ok(updates.includes("one.txt:input-size:6"))
    assert.ok(updates.includes("one.txt:output-size:6"))
  })

  test("a file with no output ends in a write warning and a zero size", async t => {
    const {updates} = listen(t)
    const {conveyor: c, files} = await conveyor(t, {"one.txt": "EMPTY"})

    await c.convey(files)

    assert.deepEqual(updates.slice(-2), ["one.txt:output-size:0", "one.txt:write:warning"])
  })

  const failures = {
    read: [null, "read"],
    parse: ["THROW", "parse"],
    validate: ["BAD", "validate"],
  }

  for(const [name, [content, stage]] of Object.entries(failures)) {
    test(`a ${name} failure marks that stage as errored and goes no further`, async t => {
      const {updates} = listen(t)
      const {conveyor: c, files, base} = await conveyor(t, content === null ? {} : {"one.txt": content})

      await c.convey(content === null ? [new FileObject("one.txt", base)] : files)

      assert.equal(updates.at(-1), `one.txt:${stage}:error`)
      assert.ok(!updates.some(update => update.includes("output-size")))
    })
  }

  test("a write failure marks the write stage as errored", async t => {
    const {updates} = listen(t)
    const {conveyor: c, files, out} = await conveyor(t, {"one.txt": "alpha"})

    mkdirSync(join(out, "one.csv"), {recursive: true})
    await c.convey(files)

    assert.equal(updates.at(-1), "one.txt:write:error")
  })
})

describe("Conveyor standard streams", () => {
  test("standard input is read to its end, like a file", async() => {
    const source = new StandardInput(Readable.from(["alpha\n", "beta\n"]))

    assert.equal(await source.read(), "alpha\nbeta\n")
    assert.equal(source.path, "<stdin>")
    assert.equal(`${source}`, "<stdin>")
  })

  test("a file as output is the destination itself, and its folder is made", async t => {
    const dir = tempDir(t)
    const output = new FileObject(join(dir, "made", "doc.out"))
    const {conveyor: c} = await conveyor(t, {}, {output})
    const source = new StandardInput(Readable.from(["alpha\nbeta\n"]))
    const {succeeded, errored} = await c.convey([source])

    assert.deepEqual(errored, [])
    assert.equal(succeeded[0].input, source)
    assert.equal(succeeded[0].output, output)
    assert.equal(readFileSync(output.path, "utf8"), "alpha,beta")
    assert.deepEqual(readdirSync(join(dir, "made")), ["doc.out"])
  })

  test("a failure reading standard input names it", async t => {
    const {conveyor: c} = await conveyor(t, {})
    const broken = new Readable({read() {
      this.destroy(new Error("Deliberate stream failure"))
    }})
    const {errored} = await c.convey([new StandardInput(broken)])

    assert.equal(errored.length, 1)
    traced(/Deliberate stream failure/)(errored[0].error)
    traced(/Reading file <stdin>/)(errored[0].error)
  })

  test("bound for standard output, results are handed back and nothing is written", async t => {
    const sources = {"one.txt": "alpha\nbeta", "two.txt": "gamma", "three.txt": "delta"}
    const {conveyor: c, files, dir} = await conveyor(t, sources, {output: undefined, stdout: true})
    const {succeeded, warned, errored} = await c.convey(files)

    assert.deepEqual(warned, [])
    assert.deepEqual(errored, [])
    assert.deepEqual(succeeded.map(done => done.content), ["alpha,beta", "gamma", "delta"])
    assert.deepEqual(succeeded.map(done => done.output), [null, null, null])
    assert.deepEqual(readdirSync(dir).sort(), Object.keys(sources).sort())
  })

  test("results come back in the order given, whatever the concurrency", async t => {
    const sources = Object.fromEntries(
      Array.from({length: 12}, (_, i) => [`f${String(i).padStart(2, "0")}.txt`, `n${i}`]),
    )

    for(const maxConcurrent of [1, 3, 50]) {
      const {conveyor: c, files} = await conveyor(t, sources, {output: undefined, stdout: true})
      const {succeeded} = await c.convey(files, maxConcurrent)

      assert.deepEqual(
        succeeded.map(done => done.content),
        Object.values(sources),
        `maxConcurrent ${maxConcurrent}`,
      )
    }
  })

  test("a result written to a file carries no content", async t => {
    const {conveyor: c, files} = await conveyor(t, {"one.txt": "alpha"})
    const {succeeded} = await c.convey(files)

    assert.ok(!("content" in succeeded[0]))
  })

  test("bound for standard output, a formatter that produces nothing is still a warning", async t => {
    const {conveyor: c, files} = await conveyor(t, {"one.txt": "EMPTY"}, {output: undefined, stdout: true})
    const {succeeded, warned} = await c.convey(files)

    assert.deepEqual(succeeded, [])
    assert.equal(warned[0].warning, `No output content for ${files[0].path}`)
  })

  test("bound for standard output, a failure is reported beside the results that worked", async t => {
    const {conveyor: c, files} = await conveyor(
      t, {"one.txt": "alpha", "two.txt": "THROW"}, {output: undefined, stdout: true},
    )
    const {succeeded, errored} = await c.convey(files)

    assert.deepEqual(succeeded.map(done => done.content), ["alpha"])
    assert.equal(errored.length, 1)
  })

  test("bound for standard output, the announced work has no destinations", async t => {
    const {starts} = listen(t)
    const {conveyor: c, files} = await conveyor(t, {"one.txt": "alpha"}, {output: undefined, stdout: true})

    await c.convey(files)

    assert.deepEqual(starts[0].map(ctx => ctx.output), [null])
  })
})
