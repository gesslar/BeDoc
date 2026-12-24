import {DirectoryObject, FileObject} from "@gesslar/toolkit"
import assert from "node:assert/strict"
import {join} from "node:path"
import process from "node:process"
import {describe, test} from "node:test"

import Discovery from "../src/Discovery.js"
import {
  ACCEPTS, EXAMPLES, formatterSource, GLOBAL_MODULES, loadValidator, makeGlog, parserSource,
  PROVIDES, tempDir, traced, writeFiles,
} from "./helpers.js"

const fileNames = actions => actions.map(action => action.file.name).sort()

/**
 * Runs discovery against a mock directory.
 *
 * @param {string} mock - The mock directory.
 * @param {object} [specific] - Specific parser/formatter FileObjects.
 * @returns {Promise<{found: object, glog: object, discovery: Discovery}>} The result.
 */
async function discoverMock(mock, specific = {}) {
  const glog = makeGlog()
  const discovery = new Discovery({options: {mock}, glog})
  const found = await discovery.discoverActions(specific, await loadValidator())

  return {found, glog, discovery}
}

describe("Discovery in a mock directory", () => {
  test("finds the example parser and formatter", async() => {
    const {found} = await discoverMock(EXAMPLES.mock)

    assert.deepEqual(Object.keys(found), ["parser", "formatter"])
    assert.deepEqual(fileNames(found.parser), ["bedoc-lpc-parser.js"])
    assert.deepEqual(fileNames(found.formatter), ["bedoc-markdown-formatter.js"])
  })

  test("accepts the mock path as a DirectoryObject", async() => {
    const {found} = await discoverMock(new DirectoryObject(EXAMPLES.mock))

    assert.equal(found.parser.length, 1)
    assert.equal(found.formatter.length, 1)
  })

  test("each discovered action carries its file, module and parsed terms", async() => {
    const {found} = await discoverMock(EXAMPLES.mock)
    const [parser] = found.parser
    const [formatter] = found.formatter

    assert.ok(parser.file instanceof FileObject)
    assert.equal(parser.action.default.meta.kind, "parser")
    assert.equal(parser.action.default.meta.input, "lpc")
    assert.equal(parser.terms.provides.type, "object")
    assert.equal(formatter.action.default.meta.format, "markdown")
    assert.equal(formatter.terms.accepts.type, "object")
  })

  test("only picks up bedoc-*-parser.js and bedoc-*-formatter.js", async t => {
    const dir = tempDir(t)

    writeFiles(dir, {
      "bedoc-lines-parser.js": parserSource(),
      "bedoc-csv-formatter.js": formatterSource(),
      "lines-parser.js": parserSource({input: "ignored"}),
      "bedoc-helper.js": "export default class Helper {}",
      "bedoc-lines-parser.txt": "not a module",
    })

    const {found} = await discoverMock(dir)

    assert.deepEqual(fileNames(found.parser), ["bedoc-lines-parser.js"])
    assert.deepEqual(fileNames(found.formatter), ["bedoc-csv-formatter.js"])
  })

  test("a mock directory that does not exist is an error", async t => {
    const missing = join(tempDir(t), "no-such-dir")

    await assert.rejects(discoverMock(missing), error => {
      assert.match(error.message, /^Mock directory `.*no-such-dir` does not exist$/)

      return true
    })
  })

  test("an empty directory yields no actions", async t => {
    const {found} = await discoverMock(tempDir(t))

    assert.deepEqual(found, {parser: [], formatter: []})
  })

  test("finds several actions of the same kind", async t => {
    const dir = tempDir(t)

    writeFiles(dir, {
      "bedoc-a-parser.js": parserSource({input: "a"}),
      "bedoc-b-parser.js": parserSource({input: "b"}),
      "bedoc-csv-formatter.js": formatterSource(),
    })

    const {found} = await discoverMock(dir)

    assert.deepEqual(fileNames(found.parser), ["bedoc-a-parser.js", "bedoc-b-parser.js"])
  })

  test("accepts terms given inline, as a JSON string, or by file reference", async t => {
    const dir = tempDir(t)

    writeFiles(dir, {
      "bedoc-inline-parser.js": parserSource({input: "inline"}),
      "bedoc-string-parser.js": parserSource({input: "string", terms: JSON.stringify(PROVIDES)}),
      "bedoc-ref-parser.js": parserSource({input: "ref", terms: "ref://./terms.json"}),
      "terms.json": PROVIDES,
    })

    const {found} = await discoverMock(dir)

    assert.equal(found.parser.length, 3)

    for(const parser of found.parser)
      assert.deepEqual(parser.terms, PROVIDES, parser.file.name)
  })
})

describe("Discovery filtering", () => {
  test("skips modules without a default export carrying meta", async t => {
    const dir = tempDir(t)

    writeFiles(dir, {
      "bedoc-nometa-parser.js": "export default class NoMeta {}",
      "bedoc-nodefault-parser.js": "export const meta = {kind: 'parser'}",
      "bedoc-lines-parser.js": parserSource(),
    })

    const {found} = await discoverMock(dir)

    assert.deepEqual(fileNames(found.parser), ["bedoc-lines-parser.js"])
  })

  test("skips a parser that does not name its input", async t => {
    const dir = tempDir(t)

    writeFiles(dir, {
      "bedoc-anon-parser.js": parserSource({meta: {kind: "parser", terms: PROVIDES}}),
    })

    assert.deepEqual((await discoverMock(dir)).found.parser, [])
  })

  test("skips a formatter that does not name its format", async t => {
    const dir = tempDir(t)

    writeFiles(dir, {
      "bedoc-anon-formatter.js": formatterSource({meta: {kind: "formatter", terms: ACCEPTS}}),
    })

    assert.deepEqual((await discoverMock(dir)).found.formatter, [])
  })

  test("skips modules of an unknown kind", async t => {
    const dir = tempDir(t)

    writeFiles(dir, {
      "bedoc-odd-parser.js": parserSource({meta: {kind: "linter", input: "x", terms: PROVIDES}}),
      "bedoc-lines-parser.js": parserSource(),
    })

    const {found} = await discoverMock(dir)

    assert.deepEqual(fileNames(found.parser), ["bedoc-lines-parser.js"])
    assert.deepEqual(Object.keys(found), ["parser", "formatter"])
  })

  test("sorts by declared kind, not by file name", async t => {
    const dir = tempDir(t)

    writeFiles(dir, {"bedoc-misnamed-parser.js": formatterSource()})

    const {found} = await discoverMock(dir)

    assert.deepEqual(found.parser, [])
    assert.deepEqual(fileNames(found.formatter), ["bedoc-misnamed-parser.js"])
  })
})

describe("Discovery failures", () => {
  test("a module that fails to import aborts discovery", async t => {
    const dir = tempDir(t)

    writeFiles(dir, {"bedoc-broken-parser.js": "export default class {{{"})

    await assert.rejects(discoverMock(dir), /Loading actions and contracts/)
  })

  test("a missing terms file aborts discovery", async t => {
    const dir = tempDir(t)

    writeFiles(dir, {"bedoc-ref-parser.js": parserSource({terms: "ref://./missing.yaml"})})

    await assert.rejects(discoverMock(dir), /Loading actions and contracts/)
  })

  test("terms that violate the action schema are rejected and logged", async t => {
    const dir = tempDir(t)
    const glog = makeGlog()

    writeFiles(dir, {
      "bedoc-bad-parser.js": parserSource({terms: {provides: {type: "array"}}}),
    })

    const discovery = new Discovery({options: {mock: dir}, glog})

    await assert.rejects(
      discovery.discoverActions({}, await loadValidator()),
      traced(/Validating schema for .*bedoc-bad-parser\.js/),
    )
    assert.equal(glog.of("error").length, 1)
  })

  test("terms with both provides and accepts are rejected", async t => {
    const dir = tempDir(t)

    writeFiles(dir, {
      "bedoc-both-parser.js": parserSource({terms: {...PROVIDES, ...ACCEPTS}}),
    })

    await assert.rejects(discoverMock(dir), traced(/Validating schema for/))
  })
})

describe("Discovery of specific actions", () => {
  /**
   * A directory holding actions outside any discovery path.
   *
   * @param {import("node:test").TestContext} t - The test context.
   * @returns {{parser: FileObject, formatter: FileObject, empty: string}} The files.
   */
  function loose(t) {
    const dir = tempDir(t)
    const files = writeFiles(dir, {
      "my-parser.js": parserSource(),
      "my-formatter.js": formatterSource(),
      "empty/.keep": "",
    })

    return {
      parser: new FileObject(files["my-parser.js"]),
      formatter: new FileObject(files["my-formatter.js"]),
      empty: join(dir, "empty"),
    }
  }

  test("loads a named parser and formatter from anywhere", async t => {
    const {parser, formatter, empty} = loose(t)
    const {found} = await discoverMock(empty, {parser, formatter})

    assert.deepEqual(fileNames(found.parser), ["my-parser.js"])
    assert.deepEqual(fileNames(found.formatter), ["my-formatter.js"])
  })

  test("tags the named files with the role they were named for", async t => {
    const {parser, formatter, empty} = loose(t)

    await discoverMock(empty, {parser, formatter})

    assert.deepEqual(parser.specificType, ["parser"])
    assert.deepEqual(formatter.specificType, ["formatter"])
  })

  test("a named parser replaces discovered parsers but not discovered formatters", async t => {
    const {parser} = loose(t)
    const {found} = await discoverMock(EXAMPLES.mock, {parser})

    assert.deepEqual(fileNames(found.parser), ["my-parser.js"])
    assert.deepEqual(fileNames(found.formatter), ["bedoc-markdown-formatter.js"])
  })

  test("a named file of the wrong kind is an error", async t => {
    const {formatter, empty} = loose(t)

    await assert.rejects(
      discoverMock(empty, {parser: formatter}),
      /Could not find specific action: .*my-formatter\.js/,
    )
  })

  test("a named file that does not exist is an error", async t => {
    const {empty} = loose(t)

    await assert.rejects(
      discoverMock(empty, {parser: new FileObject(join(empty, "ghost.js"))}),
      /Loading actions and contracts/,
    )
  })
})

describe("Discovery.satisfyCriteria", () => {
  /**
   * Discovers three parsers and two formatters to choose between.
   *
   * @param {import("node:test").TestContext} t - The test context.
   * @param {object} [specific] - Specific parser/formatter FileObjects.
   * @returns {Promise<{found: object, discovery: Discovery}>} The result.
   */
  async function many(t, specific = {}) {
    const dir = tempDir(t)

    writeFiles(dir, {
      "bedoc-lpc-parser.js": parserSource({input: "lpc"}),
      "bedoc-lpc2-parser.js": parserSource({input: "lpc"}),
      "bedoc-lua-parser.js": parserSource({input: "lua"}),
      "bedoc-csv-formatter.js": formatterSource({format: "csv"}),
      "bedoc-md-formatter.js": formatterSource({format: "markdown"}),
    })

    return discoverMock(dir, specific)
  }

  test("matches parsers by language and formatters by format", async t => {
    const {found, discovery} = await many(t)
    const satisfied = discovery.satisfyCriteria(found, {language: "lua", format: "markdown"})

    assert.deepEqual(fileNames(satisfied.parser), ["bedoc-lua-parser.js"])
    assert.deepEqual(fileNames(satisfied.formatter), ["bedoc-md-formatter.js"])
  })

  test("returns every action that matches", async t => {
    const {found, discovery} = await many(t)
    const satisfied = discovery.satisfyCriteria(found, {language: "lpc", format: "csv"})

    assert.deepEqual(fileNames(satisfied.parser), ["bedoc-lpc-parser.js", "bedoc-lpc2-parser.js"])
  })

  test("returns nothing for an unknown language or format", async t => {
    const {found, discovery} = await many(t)

    assert.deepEqual(
      discovery.satisfyCriteria(found, {language: "cobol", format: "pdf"}),
      {parser: [], formatter: []},
    )
  })

  test("returns nothing when no criteria are given", async t => {
    const {found, discovery} = await many(t)

    assert.deepEqual(discovery.satisfyCriteria(found, {}), {parser: [], formatter: []})
  })

  test("a named action is chosen regardless of language", async t => {
    const dir = tempDir(t)
    const {["own.js"]: path} = writeFiles(dir, {"own.js": parserSource({input: "anything"})})
    const parser = new FileObject(path)
    const {found, discovery} = await many(t, {parser})
    const satisfied = discovery.satisfyCriteria(found, {parser, format: "csv"})

    assert.deepEqual(fileNames(satisfied.parser), ["own.js"])
    assert.deepEqual(fileNames(satisfied.formatter), ["bedoc-csv-formatter.js"])
  })

  test("falls back to the language when the named action was not loaded", async t => {
    const {found, discovery} = await many(t)
    const satisfied = discovery.satisfyCriteria(found, {parser: {path: "/not/loaded.js"}, language: "lua"})

    assert.deepEqual(fileNames(satisfied.parser), ["bedoc-lua-parser.js"])
  })
})

describe("Discovery in node_modules", () => {
  /**
   * Builds a project with local and global node_modules, and points npm and
   * the working directory at it for the duration of the test.
   *
   * @param {import("node:test").TestContext} t - The test context.
   * @param {Record<string, string|object>} files - Files to write.
   * @returns {string} The project directory.
   */
  function npmProject(t, files) {
    const dir = tempDir(t)
    const cwd = process.cwd()
    const prefix = process.env.npm_config_prefix

    writeFiles(dir, {"project/package.json": {name: "project", type: "module"}, "project/node_modules/.keep": "", ...files})

    process.chdir(join(dir, "project"))
    process.env.npm_config_prefix = join(dir, "global")

    t.after(() => {
      process.chdir(cwd)

      if(prefix === undefined)
        delete process.env.npm_config_prefix
      else
        process.env.npm_config_prefix = prefix
    })

    return dir
  }

  const pkg = (name, actions) => ({name, type: "module", bedoc: {actions}})

  async function discover(options = {}) {
    const glog = makeGlog()
    const discovery = new Discovery({options, glog})

    return discovery.discoverActions({}, await loadValidator())
  }

  test("finds actions declared by locally installed packages", async t => {
    npmProject(t, {
      "project/node_modules/bedoc-lines/package.json": pkg("bedoc-lines", ["parser.js", "formatter.js"]),
      "project/node_modules/bedoc-lines/parser.js": parserSource(),
      "project/node_modules/bedoc-lines/formatter.js": formatterSource(),
    })

    const found = await discover()

    assert.deepEqual(fileNames(found.parser), ["parser.js"])
    assert.deepEqual(fileNames(found.formatter), ["formatter.js"])
  })

  test("finds actions in scoped packages", async t => {
    npmProject(t, {
      "project/node_modules/@scope/lines/package.json": pkg("@scope/lines", ["parser.js"]),
      "project/node_modules/@scope/lines/parser.js": parserSource(),
    })

    assert.deepEqual(fileNames((await discover()).parser), ["parser.js"])
  })

  test("finds actions in globally installed packages", async t => {
    npmProject(t, {
      [`global/${GLOBAL_MODULES}/bedoc-csv/package.json`]: pkg("bedoc-csv", ["formatter.js"]),
      [`global/${GLOBAL_MODULES}/bedoc-csv/formatter.js`]: formatterSource(),
    })

    assert.deepEqual(fileNames((await discover()).formatter), ["formatter.js"])
  })

  test("ignores packages that declare no actions", async t => {
    npmProject(t, {
      "project/node_modules/plain/package.json": {name: "plain"},
      "project/node_modules/plain/bedoc-lines-parser.js": parserSource(),
      "project/node_modules/odd/package.json": {name: "odd", bedoc: {actions: "parser.js"}},
      "project/node_modules/odd/parser.js": parserSource(),
      "project/node_modules/empty/package.json": {name: "empty", bedoc: {}},
      "project/node_modules/no-manifest/parser.js": parserSource(),
      "project/node_modules/.hidden/package.json": pkg("hidden", ["parser.js"]),
      "project/node_modules/.hidden/parser.js": parserSource(),
    })

    assert.deepEqual(await discover(), {parser: [], formatter: []})
  })

  test("an installed package's missing action file is skipped with a warning", async t => {
    npmProject(t, {
      "project/node_modules/bedoc-lines/package.json": pkg("bedoc-lines", ["parser.js", "ghost.js"]),
      "project/node_modules/bedoc-lines/parser.js": parserSource(),
    })

    const glog = makeGlog()
    const found = await new Discovery({options: {}, glog}).discoverActions({}, await loadValidator())
    const warnings = glog.of("warn").flat()

    assert.deepEqual(fileNames(found.parser), ["parser.js"])
    assert.equal(warnings.length, 1)
    assert.match(warnings[0], /^Skipping action `ghost\.js`: it is listed in `bedoc\.actions` of /)
    assert.ok(warnings[0].includes(join("bedoc-lines", "package.json")))
    assert.ok(warnings[0].includes(join("bedoc-lines", "ghost.js")))
  })

  test("a globally installed package's missing action file is skipped with a warning", async t => {
    npmProject(t, {
      [`global/${GLOBAL_MODULES}/bedoc-csv/package.json`]: pkg("bedoc-csv", ["ghost.js"]),
    })

    const glog = makeGlog()
    const found = await new Discovery({options: {}, glog}).discoverActions({}, await loadValidator())

    assert.deepEqual(found, {parser: [], formatter: []})
    assert.equal(glog.of("warn").length, 1)
  })

  test("the project's own missing action file is skipped with a warning", async t => {
    const dir = npmProject(t, {"project/actions/own-parser.js": parserSource()})
    const glog = makeGlog()
    const discovery = new Discovery({
      options: {
        basePath: new DirectoryObject(join(dir, "project")),
        project: {actions: ["actions/own-parser.js", "actions/ghost.js"]},
      },
      glog,
    })
    const found = await discovery.discoverActions({}, await loadValidator())
    const warnings = glog.of("warn").flat()

    assert.deepEqual(fileNames(found.parser), ["own-parser.js"])
    assert.equal(warnings.length, 1)
    assert.match(warnings[0], /^Skipping action `actions\/ghost\.js`/)
    assert.ok(warnings[0].includes(join("project", "package.json")))
  })

  test("packages whose action files all exist produce no warnings", async t => {
    npmProject(t, {
      "project/node_modules/bedoc-lines/package.json": pkg("bedoc-lines", ["parser.js"]),
      "project/node_modules/bedoc-lines/parser.js": parserSource(),
    })

    const glog = makeGlog()

    await new Discovery({options: {}, glog}).discoverActions({}, await loadValidator())

    assert.deepEqual(glog.of("warn"), [])
  })

  test("loads actions listed in the project's own bedoc section", async t => {
    const dir = npmProject(t, {
      "project/actions/own-parser.js": parserSource(),
    })

    const found = await discover({
      basePath: new DirectoryObject(join(dir, "project")),
      project: {actions: ["actions/own-parser.js"]},
    })

    assert.deepEqual(fileNames(found.parser), ["own-parser.js"])
  })

  test("a project section without actions adds nothing", async t => {
    const dir = npmProject(t, {})

    const found = await discover({
      basePath: new DirectoryObject(join(dir, "project")),
      project: {},
    })

    assert.deepEqual(found, {parser: [], formatter: []})
  })

  test("carries on when npm cannot report its roots", async t => {
    const dir = npmProject(t, {
      "project/node_modules/bedoc-lines/package.json": pkg("bedoc-lines", ["parser.js"]),
      "project/node_modules/bedoc-lines/parser.js": parserSource(),
      "nowhere/.keep": "",
    })
    const pathKey = Object.keys(process.env).find(key => key.toUpperCase() === "PATH") ?? "PATH"
    const path = process.env[pathKey]

    // With npm off the PATH both `npm root` calls fail.
    process.env[pathKey] = join(dir, "nowhere")
    t.after(() => {
      process.env[pathKey] = path
    })

    const glog = makeGlog()
    const discovery = new Discovery({options: {}, glog})
    const found = await discovery.discoverActions({}, await loadValidator())

    assert.deepEqual(found, {parser: [], formatter: []})
    assert.equal(glog.of("debug").filter(([message]) => message === "`%o` failed; skipping").length, 2)
  })

  test("the mock directory takes the place of node_modules", async t => {
    npmProject(t, {
      "project/node_modules/bedoc-lines/package.json": pkg("bedoc-lines", ["parser.js"]),
      "project/node_modules/bedoc-lines/parser.js": parserSource(),
    })

    const found = await discover({mock: EXAMPLES.mock})

    assert.deepEqual(fileNames(found.parser), ["bedoc-lpc-parser.js"])
  })
})
