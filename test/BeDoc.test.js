import {FileObject, Tantrum} from "@gesslar/toolkit"
import assert from "node:assert/strict"
import {existsSync, readdirSync, readFileSync} from "node:fs"
import {join} from "node:path"
import process from "node:process"
import {describe, test} from "node:test"

import BeDoc from "../src/BeDoc.js"
import Environment from "../src/Environment.js"
import {
  ACCEPTS_UNSATISFIABLE, EXAMPLES, formatterSource, HOOKS_SOURCE, loadValidator,
  makeGlog, parserSource, project, tempDir, traced,
} from "./helpers.js"

// Keep the developer's own environment out of the tests.
for(const key of Object.keys(process.env)) {
  if(/^BEDOC_/i.test(key))
    delete process.env[key]
}

/**
 * Builds a BeDoc over a generated project, the way a library consumer would.
 *
 * @param {import("node:test").TestContext} t - The test context.
 * @param {object} [o] - Options.
 * @param {object} [o.options] - Overrides for the BeDoc options.
 * @param {Record<string, string|object>} [o.files] - Extra project files.
 * @returns {Promise<object>} The BeDoc (or failure object), glog and project.
 */
async function build(t, {options = {}, files = {}} = {}) {
  const prj = project(t, files)
  const glog = makeGlog()
  const bedoc = await BeDoc.new({
    options: {
      basePath: prj.base,
      input: "src/*.txt",
      language: "lines",
      format: "csv",
      mock: join(prj.dir, "actions"),
      output: prj.out,
      ...options,
    },
    source: Environment.NPM,
    glog,
    validateBeDocSchema: await loadValidator(),
  })

  return {bedoc, glog, ...prj}
}

const read = (dir, name) => readFileSync(join(dir, name), "utf8")

describe("BeDoc.resolveConfig", () => {
  test("returns validated configuration", async t => {
    const {base} = project(t)
    const config = await BeDoc.resolveConfig({
      options: {basePath: base, input: "src/*.txt", language: "lines"},
      source: Environment.NPM,
    })

    assert.equal(config.status, "success")
    assert.equal(config.validated, true)
    assert.equal(config.language, "lines")
    assert.equal(config.input.length, 2)
  })

  test("rejects invalid configuration", async t => {
    const {base} = project(t)

    await assert.rejects(
      BeDoc.resolveConfig({options: {basePath: base}, source: Environment.NPM}),
      /Missing mandatory key `input`/,
    )
  })
})

describe("BeDoc.new", () => {
  test("builds an instance from raw options", async t => {
    const {bedoc} = await build(t)

    assert.ok(bedoc instanceof BeDoc)
  })

  test("builds an instance from pre-resolved configuration", async t => {
    const prj = project(t)
    const config = await BeDoc.resolveConfig({
      options: {
        basePath: prj.base, input: "src/*.txt", language: "lines", format: "csv",
        mock: join(prj.dir, "actions"), output: prj.out,
      },
      source: Environment.NPM,
    })
    const bedoc = await BeDoc.new({config, glog: makeGlog(), validateBeDocSchema: await loadValidator()})

    assert.ok(bedoc instanceof BeDoc)
    assert.equal((await bedoc.processFiles()).succeeded.length, 2)
  })

  test("works with the example engines", async t => {
    const prj = project(t)
    const bedoc = await BeDoc.new({
      options: {
        basePath: prj.base,
        input: join(EXAMPLES.lpc, "arrays.c"),
        parser: EXAMPLES.lpcParser,
        formatter: EXAMPLES.markdownFormatter,
        output: prj.out,
      },
      source: Environment.NPM,
      glog: makeGlog(),
      validateBeDocSchema: await loadValidator(),
    })
    const result = await bedoc.processFiles()

    assert.equal(result.succeeded.length, 1)
    assert.ok(read(prj.out, "arrays.md").length > 0)
  })

  test("propagates configuration errors", async t => {
    await assert.rejects(build(t, {options: {parser: "x.js"}}), /mutually exclusive/)
  })

  test("refuses configuration that reports an error", async() => {
    await assert.rejects(
      BeDoc.new({
        config: {status: "error", errors: [new Error("bad option")]},
        glog: makeGlog(),
        validateBeDocSchema: await loadValidator(),
      }),
      error => {
        assert.ok(error instanceof Tantrum)
        assert.match(error.message, /BeDoc configuration failed/)

        return true
      },
    )
  })
})

describe("BeDoc logging level", () => {
  const levels = async(t, options) => (await build(t, {options})).glog.of("withLogLevel").flat()

  test("is silent by default", async t => {
    assert.deepEqual(await levels(t, {}), [0])
  })

  test("follows debugLevel when debug is on", async t => {
    assert.deepEqual(await levels(t, {debug: true, debugLevel: 3}), [3])
  })

  test("ignores debugLevel when debug is off", async t => {
    assert.deepEqual(await levels(t, {debug: false, debugLevel: 3}), [0])
  })

  test("stays silent when debug is on at level 0", async t => {
    assert.deepEqual(await levels(t, {debug: true, debugLevel: 0}), [0])
  })
})

describe("BeDoc action selection", () => {
  const failure = {status: "fail", message: "No matching actions specified or discovered."}

  test("selects by language and format", async t => {
    const {bedoc, out} = await build(t)

    await bedoc.processFiles()

    assert.equal(read(out, "one.csv"), "alpha,beta")
  })

  test("selects explicitly named action files", async t => {
    const prj = project(t)
    const named = await BeDoc.new({
      options: {
        basePath: prj.base, input: "src/*.txt", output: prj.out,
        parser: prj.files["actions/bedoc-lines-parser.js"],
        formatter: prj.files["actions/bedoc-csv-formatter.js"],
      },
      source: Environment.NPM,
      glog: makeGlog(),
      validateBeDocSchema: await loadValidator(),
    })

    await named.processFiles()

    assert.equal(read(prj.out, "two.csv"), "gamma")
  })

  test("a named parser can be paired with a discovered format", async t => {
    const prj = project(t, {"elsewhere/own-parser.js": parserSource({input: "whatever"})})
    const bedoc = await BeDoc.new({
      options: {
        basePath: prj.base, input: "src/*.txt", output: prj.out,
        parser: prj.files["elsewhere/own-parser.js"],
        format: "csv",
        mock: join(prj.dir, "actions"),
      },
      source: Environment.NPM,
      glog: makeGlog(),
      validateBeDocSchema: await loadValidator(),
    })

    assert.ok(bedoc instanceof BeDoc)
    assert.equal((await bedoc.processFiles()).succeeded.length, 2)
  })

  test("options alone are enough: the logger, validator and source have defaults", async t => {
    const prj = project(t)
    const bedoc = await BeDoc.new({
      options: {
        basePath: prj.base, input: "src/*.txt", language: "lines", format: "csv",
        mock: join(prj.dir, "actions"), output: prj.out,
      },
    })

    assert.ok(bedoc instanceof BeDoc)

    const result = await bedoc.processFiles()

    assert.equal(result.succeeded.length, 2)
    assert.deepEqual(readdirSync(prj.out).sort(), ["one.csv", "two.csv"])
  })

  test("the default validator still rejects actions with invalid terms", async t => {
    const prj = project(t, {
      "actions/bedoc-csv-formatter.js": formatterSource({terms: {nonsense: true}}),
    })
    const glog = makeGlog()

    await assert.rejects(
      BeDoc.new({
        options: {
          basePath: prj.base, input: "src/*.txt", language: "lines", format: "csv",
          mock: join(prj.dir, "actions"),
        },
        glog,
      }),
      traced(/Validating schema for/),
    )
  })

  test("a logger that is passed in is the one used", async t => {
    const prj = project(t)
    const glog = makeGlog()

    await BeDoc.new({
      options: {
        basePath: prj.base, input: "src/*.txt", language: "lines", format: "csv",
        mock: join(prj.dir, "actions"), debug: true, debugLevel: 2,
      },
      glog,
    })

    assert.ok(glog.of("debug").length > 0)
  })

  test("resolveConfig needs no source", async t => {
    const prj = project(t)
    const config = await BeDoc.resolveConfig({options: {basePath: prj.base, input: "src/*.txt"}})

    assert.equal(config.status, "success")
    assert.equal(config.input.length, 2)
  })

  test("returns a failure object when no parser matches the language", async t => {
    assert.deepEqual((await build(t, {options: {language: "cobol"}})).bedoc, failure)
  })

  test("returns a failure object when no formatter matches the format", async t => {
    assert.deepEqual((await build(t, {options: {format: "pdf"}})).bedoc, failure)
  })

  test("returns a failure object when neither criterion is given", async t => {
    assert.deepEqual(
      (await build(t, {options: {language: undefined, format: undefined}})).bedoc,
      failure,
    )
  })

  test("returns a failure object when the mock directory holds no actions", async t => {
    const empty = tempDir(t)

    assert.deepEqual((await build(t, {options: {mock: empty}})).bedoc, failure)
  })

  test("a mock directory that does not exist is an error", async t => {
    const missing = join(tempDir(t), "no-such-dir")

    await assert.rejects(build(t, {options: {mock: missing}}), traced(/Mock directory `.*no-such-dir` does not exist/))
  })

  test("two parsers for the same language are ambiguous", async t => {
    await assert.rejects(
      build(t, {files: {"actions/bedoc-other-parser.js": parserSource()}}),
      /Multiple matching 'parser' actions found/,
    )
  })

  test("two formatters for the same format are ambiguous", async t => {
    await assert.rejects(
      build(t, {files: {"actions/bedoc-other-formatter.js": formatterSource()}}),
      /Multiple matching '(parser|formatter)' actions found/,
    )
  })

  test("a parser that cannot satisfy the formatter's terms is rejected", async t => {
    const attempt = build(t, {
      files: {"actions/bedoc-csv-formatter.js": formatterSource({terms: ACCEPTS_UNSATISFIABLE})},
    })

    await assert.rejects(attempt, /No matching 'parser' action found/)
  })

  test("logs why a contract could not be negotiated", async t => {
    const prj = project(t, {
      "actions/bedoc-csv-formatter.js": formatterSource({terms: ACCEPTS_UNSATISFIABLE}),
    })
    const glog = makeGlog()

    await assert.rejects(BeDoc.new({
      options: {
        basePath: prj.base, input: "src/*.txt", language: "lines", format: "csv",
        mock: join(prj.dir, "actions"),
      },
      source: Environment.NPM,
      glog,
      validateBeDocSchema: await loadValidator(),
    }))

    const [[error]] = glog.of("error")

    assert.match(error.message, /Contract negotiation failed: Provider missing required capability: classes/)
  })

  test("an action with invalid terms aborts construction", async t => {
    await assert.rejects(
      build(t, {files: {"actions/bedoc-lines-parser.js": parserSource({terms: {provides: {type: "array"}}})}}),
      traced(/Validating schema for/),
    )
  })
})

describe("BeDoc hooks", () => {
  const withHooks = (t, source, options = {}) => {
    const prj = project(t, {"hooks.js": source})

    return {prj, hooks: prj.files["hooks.js"], options}
  }

  const run = async(t, source) => {
    const {prj, hooks} = withHooks(t, source)
    const glog = makeGlog()
    const bedoc = await BeDoc.new({
      options: {
        basePath: prj.base, input: "src/two.txt", language: "lines", format: "csv",
        mock: join(prj.dir, "actions"), output: prj.out, hooks,
      },
      source: Environment.NPM,
      glog,
      validateBeDocSchema: await loadValidator(),
    })

    await bedoc.processFiles()

    return {output: read(prj.out, "two.csv"), warnings: glog.of("warn").flat(), hooks}
  }

  test("Parse and Format hook classes are applied", async t => {
    const {output, warnings} = await run(t, HOOKS_SOURCE)

    assert.equal(output, "gamma,from-parse-hook,from-format-hook")
    assert.deepEqual(warnings, [])
  })

  test("a file exporting only Parse is applied", async t => {
    const {output} = await run(t, HOOKS_SOURCE.split("export class Format")[0])

    assert.equal(output, "gamma,from-parse-hook")
  })

  test("a file exporting only Format is applied", async t => {
    const {output} = await run(t, `export class Format${HOOKS_SOURCE.split("export class Format")[1]}`)

    assert.equal(output, "gamma,from-format-hook")
  })

  test("a file exporting neither warns and changes nothing", async t => {
    const {output, warnings, hooks} = await run(t, "export const Unrelated = 1")

    assert.equal(output, "gamma")
    assert.deepEqual(warnings, [`No hooks found in ${new FileObject(hooks).path}`])
  })

  test("Parse/Format exports that are not classes are ignored", async t => {
    const {output, warnings} = await run(t, "export const Parse = {}\nexport const Format = 'nope'")

    assert.equal(output, "gamma")
    assert.equal(warnings.length, 1)
    assert.match(warnings[0], /^No hooks found in /)
  })

  test("a missing hooks file warns and changes nothing", async t => {
    const prj = project(t)
    const glog = makeGlog()
    const missing = join(prj.dir, "no-such-hooks.js")
    const bedoc = await BeDoc.new({
      options: {
        basePath: prj.base, input: "src/two.txt", language: "lines", format: "csv",
        mock: join(prj.dir, "actions"), output: prj.out, hooks: missing,
      },
      source: Environment.NPM,
      glog,
      validateBeDocSchema: await loadValidator(),
    })

    await bedoc.processFiles()

    assert.equal(read(prj.out, "two.csv"), "gamma")
    assert.deepEqual(glog.of("warn").flat(), [`File not found: ${new FileObject(missing).path}`])
  })

  test("a hooks file that fails to import aborts construction", async t => {
    const {prj, hooks} = withHooks(t, "export class Parse {{{")

    await assert.rejects(BeDoc.new({
      options: {
        basePath: prj.base, input: "src/two.txt", language: "lines", format: "csv",
        mock: join(prj.dir, "actions"), hooks,
      },
      source: Environment.NPM,
      glog: makeGlog(),
      validateBeDocSchema: await loadValidator(),
    }))
  })
})

describe("BeDoc.processFiles", () => {
  test("summarises the run", async t => {
    const {bedoc} = await build(t)
    const result = await bedoc.processFiles()

    assert.deepEqual(Object.keys(result), ["totalFiles", "succeeded", "warned", "errored", "duration"])
    assert.equal(result.totalFiles, 2)
    assert.deepEqual(result.succeeded.map(s => s.input.name).sort(), ["one.txt", "two.txt"])
    assert.deepEqual(result.warned, [])
    assert.deepEqual(result.errored, [])
    assert.match(result.duration, /^\d+\.\d{2}$/)
  })

  test("writes into the configured output directory, creating it", async t => {
    const {bedoc, out} = await build(t)

    assert.ok(!existsSync(out))
    await bedoc.processFiles()

    assert.deepEqual(readdirSync(out).sort(), ["one.csv", "two.csv"])
  })

  test("sorts files into succeeded, warned and errored", async t => {
    const {bedoc} = await build(t, {
      files: {
        "src/empty.txt": "EMPTY",
        "src/invalid.txt": "BAD",
        "src/throws.txt": "THROW",
      },
    })
    const result = await bedoc.processFiles()

    assert.equal(result.totalFiles, 5)
    assert.deepEqual(result.succeeded.map(s => s.input.name).sort(), ["one.txt", "two.txt"])
    assert.deepEqual(result.warned.map(w => w.input.name), ["empty.txt"])
    assert.deepEqual(result.errored.map(e => e.input.name).sort(), ["invalid.txt", "throws.txt"])
  })

  test("without an output directory every file is a warning", async t => {
    const {bedoc, dir} = await build(t, {options: {output: undefined}})
    const result = await bedoc.processFiles()

    assert.equal(result.succeeded.length, 0)
    assert.equal(result.warned.length, 2)
    assert.ok(!existsSync(join(dir, "out")))
  })

  test("honours maxConcurrent", async t => {
    const {bedoc} = await build(t, {options: {maxConcurrent: 1}})

    assert.equal((await bedoc.processFiles()).succeeded.length, 2)
  })

  test("refuses to run when the input matched no files", async t => {
    const {bedoc} = await build(t, {options: {input: "src/*.nothing"}})

    await assert.rejects(bedoc.processFiles(), /No input files specified/)
  })

  test("can be run more than once", async t => {
    const {bedoc} = await build(t)

    await bedoc.processFiles()

    assert.equal((await bedoc.processFiles()).succeeded.length, 2)
  })
})
