import {Schemer} from "@gesslar/negotiator"
import {DirectoryObject, FileObject} from "@gesslar/toolkit"
import assert from "node:assert/strict"
import {spawnSync} from "node:child_process"
import {mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync} from "node:fs"
import {tmpdir} from "node:os"
import {dirname, join, resolve} from "node:path"
import process from "node:process"
import {fileURLToPath} from "node:url"

/** Absolute path to the repository root. */
export const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)))

/** Absolute path to the CLI entry point. */
export const CLI = join(ROOT, "src", "cli.js")

/** The example engines, used where a test wants the real thing. */
export const EXAMPLES = {
  lpcParser: join(ROOT, "examples/node_modules_test/bedoc-lpc-parser/bedoc-lpc-parser.js"),
  luaParser: join(ROOT, "examples/node_modules_test/bedoc-lua-parser/bedoc-lua-parser.js"),
  markdownFormatter: join(ROOT, "examples/node_modules_test/bedoc-markdown-formatter/bedoc-markdown-formatter.js"),
  wikitextFormatter: join(ROOT, "examples/node_modules_test/bedoc-wikitext-formatter/bedoc-wikitext-formatter.js"),
  mock: join(ROOT, "examples/mock"),
  lpc: join(ROOT, "examples/source/lpc"),
  lua: join(ROOT, "examples/source/lua"),
  hooks: join(ROOT, "examples/hooks"),
}

/**
 * Where `npm root -g` points, relative to npm's prefix. Windows keeps global
 * packages directly under the prefix; everything else nests them in lib/.
 */
export const GLOBAL_MODULES = process.platform === "win32"
  ? "node_modules"
  : "lib/node_modules"

/**
 * Creates a temp directory that is removed when the test finishes.
 *
 * @param {import("node:test").TestContext} t - The test context.
 * @returns {string} Absolute, symlink-resolved path of the directory.
 */
export function tempDir(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "bedoc-")))

  t.after(() => {
    // Windows will not remove the directory a process is standing in.
    if(process.cwd().startsWith(dir))
      process.chdir(ROOT)

    rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 100})
  })

  return dir
}

/**
 * Writes files into a directory, creating parent folders as needed.
 *
 * @param {string} dir - The directory to write into.
 * @param {Record<string, string|object>} files - Relative path → content.
 *   Objects are serialised as JSON.
 * @returns {Record<string, string>} Relative path → absolute path.
 */
export function writeFiles(dir, files) {
  const written = {}

  for(const [name, content] of Object.entries(files)) {
    const path = join(dir, name)

    mkdirSync(dirname(path), {recursive: true})
    writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content, null, 2))
    written[name] = path
  }

  return written
}

/**
 * A stand-in for Glog that records every call instead of printing.
 *
 * @returns {object} The recorder; `calls` holds `[method, ...args]` tuples.
 */
export function makeGlog() {
  const calls = []
  const glog = {
    calls,
    of: method => calls.filter(([name]) => name === method).map(([, ...args]) => args),
  }

  for(const method of ["debug", "info", "warn", "error", "success"])
    glog[method] = (...args) => void calls.push([method, ...args])

  glog.withLogLevel = level => {
    calls.push(["withLogLevel", level])

    return glog
  }

  return glog
}

/**
 * Builds an `assert.rejects`/`assert.throws` validator that looks for a
 * pattern in an error's message, in its Sass trace, or in any error along its
 * cause chain. Wrapping an error with `Sass.new(context, error)` keeps the
 * original message and records the context in the trace.
 *
 * @param {RegExp} pattern - The pattern to find.
 * @returns {(error: Error) => true} The validator.
 */
export function traced(pattern) {
  return error => {
    const text = []

    for(let e = error, depth = 0; e && depth < 20; e = e.cause, depth++)
      text.push(e.message, ...(e.trace ?? []))

    assert.match(text.join("\n"), pattern)

    return true
  }
}

let validator

/**
 * Loads the BeDoc action schema validator, the same way the CLI does.
 *
 * @returns {Promise<Function>} The AJV validator function.
 */
export async function loadValidator() {
  validator ??= await Schemer.fromFile(
    new FileObject("dist/schema/bedoc.action.json", new DirectoryObject(ROOT)),
  )

  return validator
}

// -- Generated actions -------------------------------------------------------
//
// These are tiny, dependency-free parser/formatter modules written to a temp
// directory per test. They can live anywhere on disk (no imports to resolve),
// and every test gets fresh module paths, so nothing is shared via the import
// cache.

/** Terms a "lines" parser provides: one function per non-blank line. */
export const PROVIDES = {
  provides: {
    type: "object",
    required: ["functions"],
    properties: {
      functions: {
        type: "array",
        items: {
          type: "object",
          required: ["name"],
          properties: {name: {type: "string"}},
        },
      },
    },
  },
}

/** Terms a formatter accepts, satisfied by {@link PROVIDES}. */
export const ACCEPTS = {accepts: PROVIDES.provides}

/** Terms no {@link PROVIDES} parser can satisfy. */
export const ACCEPTS_UNSATISFIABLE = {
  accepts: {
    type: "object",
    required: ["classes"],
    properties: {classes: {type: "array"}},
  },
}

/**
 * Source for a parser module. Each non-blank line becomes a function; a line
 * reading `BAD` produces an entry that violates the contract, and a line
 * reading `THROW` makes the parser throw.
 *
 * @param {object} [o] - Options.
 * @param {string} [o.input] - The language the parser claims.
 * @param {object|string} [o.terms] - The contract terms.
 * @param {object} [o.meta] - Replaces the whole meta object when given.
 * @returns {string} Module source.
 */
export function parserSource({input="lines", terms=PROVIDES, meta} = {}) {
  meta ??= {kind: "parser", input, terms}

  return `export default class LinesParser {
  static meta = ${JSON.stringify(meta)}

  setup = builder => builder.do("Split lines", content => {
    if(content.includes("THROW"))
      throw new Error("Deliberate parser failure")

    return {
      functions: content.split("\\n").filter(Boolean)
        .map(name => name === "BAD" ? {nameless: true} : {name}),
    }
  })
}
`
}

/**
 * Source for a formatter module. Joins function names with commas. A function
 * named `EMPTY` produces no output, and one named `FAIL` throws.
 *
 * @param {object} [o] - Options.
 * @param {string} [o.format] - The format the formatter claims.
 * @param {string} [o.extension] - Output extension; omitted when null.
 * @param {object|string} [o.terms] - The contract terms.
 * @param {object} [o.meta] - Replaces the whole meta object when given.
 * @returns {string} Module source.
 */
export function formatterSource({format="csv", extension="csv", terms=ACCEPTS, meta} = {}) {
  meta ??= {kind: "formatter", format, ...(extension ? {extension} : {}), terms}

  return `export default class CsvFormatter {
  static meta = ${JSON.stringify(meta)}

  setup = builder => builder.do("Join names", functions => {
    if(functions.some(fn => fn.name === "FAIL"))
      throw new Error("Deliberate formatter failure")

    if(functions.some(fn => fn.name === "EMPTY"))
      return ""

    return functions.map(fn => fn.name).join(",")
  })
}
`
}

/** Hooks that visibly alter both the parse and the format stage. */
export const HOOKS_SOURCE = `export class Parse {
  after$splitLines = (ctx, result) => {
    result.functions.push({name: "from-parse-hook"})
  }
}

export class Format {
  before$joinNames = functions => {
    functions.push({name: "from-format-hook"})
  }
}
`

/** A Parse hook that takes a quarter of a second, to run against a timeout. */
export const SLOW_HOOKS_SOURCE = `export class Parse {
  after$splitLines = async(ctx, result) => {
    await new Promise(resolve => setTimeout(resolve, 250))

    result.functions.push({name: "from-slow-hook"})
  }
}
`

/**
 * Writes a parser, a formatter and some sources into a fresh temp project.
 *
 * @param {import("node:test").TestContext} t - The test context.
 * @param {Record<string, string|object>} [extra] - More files to write.
 * @returns {{dir: string, base: DirectoryObject, out: string, files: Record<string, string>}}
 *   The project.
 */
export function project(t, extra = {}) {
  const dir = tempDir(t)
  const files = writeFiles(dir, {
    "package.json": {name: "consumer", type: "module"},
    "actions/bedoc-lines-parser.js": parserSource(),
    "actions/bedoc-csv-formatter.js": formatterSource(),
    "src/one.txt": "alpha\nbeta\n",
    "src/two.txt": "gamma\n",
    ...extra,
  })

  return {dir, base: new DirectoryObject(dir), out: join(dir, "out"), files}
}

/**
 * Runs the BeDoc CLI in a child process.
 *
 * @param {Array<string>} args - CLI arguments.
 * @param {object} [o] - Options.
 * @param {string} [o.cwd] - Working directory; the repo root by default.
 * @param {Record<string, string>} [o.env] - Extra environment variables.
 * @param {boolean} [o.tty] - Pretend stdout is a TTY.
 * @param {string} [o.input] - Text to feed to standard input.
 * @returns {object} The spawn result, plus `log` (stdout + stderr).
 */
export function bedoc(args, {cwd=ROOT, env={}, tty=false, input} = {}) {
  const childEnv = {...process.env, NO_COLOR: "1", ...env}

  delete childEnv.FORCE_COLOR
  if(!("CI" in env))
    delete childEnv.CI

  for(const key of Object.keys(childEnv)) {
    if(/^BEDOC_/i.test(key) && !(key in env))
      delete childEnv[key]
  }

  const preload = tty ? ["--import", "data:text/javascript,process.stdout.isTTY=true"] : []
  const result = spawnSync(process.execPath, [...preload, CLI, ...args], {
    cwd, env: childEnv, encoding: "utf8", timeout: 30000, input,
  })

  assert.ifError(result.error)

  return {...result, log: result.stdout + result.stderr}
}
