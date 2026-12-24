import assert from "node:assert/strict"
import {readdirSync, readFileSync, writeFileSync} from "node:fs"
import {basename, extname, join} from "node:path"
import {describe, test} from "node:test"

import {bedoc, EXAMPLES, tempDir} from "./helpers.js"

// The example configs are documentation: each one is meant to be run from the
// repo root exactly as its header comment says. These tests run them that
// way, redirecting only the output directory. (config-hooks.json5 is left out
// because its hooks call a public API.)

const stems = dir => readdirSync(dir).map(file => basename(file, extname(file))).sort()
const lpc = stems(EXAMPLES.lpc)
const documented = lpc.filter(name => !["empty", "not_empty_but_no_functions"].includes(name))

/**
 * Runs an example config with its output redirected to a temp directory.
 *
 * @param {import("node:test").TestContext} t - The test context.
 * @param {string} config - Config file name under examples/.
 * @param {Array<string>} [args] - Extra CLI arguments.
 * @returns {object} The CLI result plus the output directory.
 */
function example(t, config, args = []) {
  const out = tempDir(t)
  const result = bedoc(["--config", join("examples", config), "--output", out, ...args])

  return {...result, out}
}

describe("example configs", () => {
  test("config-discovery.json5 finds the mock LPC parser and Markdown formatter", t => {
    const {status, log, out} = example(t, "config-discovery.json5")

    assert.equal(status, 0, log)
    assert.deepEqual(stems(out), documented)
    assert.ok(readdirSync(out).every(file => file.endsWith(".md")))
  })

  test("config-explicit.json5 uses the named parser and formatter", t => {
    const {status, log, out} = example(t, "config-explicit.json5")

    assert.equal(status, 0, log)
    assert.deepEqual(stems(out), documented)
  })

  test("sources without documented functions produce warnings, not files", t => {
    const {log} = example(t, "config-explicit.json5")

    assert.match(log, /No output content for .*empty\.c/)
    assert.match(log, /No output content for .*not_empty_but_no_functions\.c/)
  })

  test("config-profiles.json5 without a profile renders every LPC source", t => {
    const {status, log, out} = example(t, "config-profiles.json5")

    assert.equal(status, 0, log)
    assert.deepEqual(stems(out), documented)
  })

  test("config-profiles.json5 --sub markdown narrows the input", t => {
    const {status, log, out} = example(t, "config-profiles.json5", ["--sub", "markdown"])

    assert.equal(status, 0, log)
    assert.deepEqual(readdirSync(out).sort(), ["arrays.md", "base64.md"])
  })

  test("config-profiles.json5 --sub wikitext switches the formatter", t => {
    const {status, log, out} = example(t, "config-profiles.json5", ["--sub", "wikitext"])

    assert.equal(status, 0, log)
    assert.deepEqual(stems(out), documented)
    assert.ok(readdirSync(out).every(file => !file.endsWith(".md")))
  })

  test("config-profiles.json5 --sub lua switches the parser and sources", t => {
    const {status, log, out} = example(t, "config-profiles.json5", ["--sub", "lua"])

    assert.equal(status, 0, log)
    assert.deepEqual(readdirSync(out).sort(), ["colour.md", "conditions.md", "dependency_queue.md"])
  })
})

describe("example engines", () => {
  const run = (t, args) => {
    const out = tempDir(t)
    const result = bedoc([...args, "--output", out])

    return {...result, out}
  }

  test("LPC → Markdown documents each function with its signature", t => {
    const {status, log, out} = run(t, [
      "--input", join(EXAMPLES.lpc, "base64.c"),
      "--parser", EXAMPLES.lpcParser, "--formatter", EXAMPLES.markdownFormatter,
    ])

    assert.equal(status, 0, log)

    const text = readFileSync(join(out, "base64.md"), "utf8")

    assert.match(text, /base64_encode/)
    assert.match(text, /base64_decode/)
  })

  test("LPC → Wikitext produces a different rendering of the same functions", t => {
    const {status, log, out} = run(t, [
      "--input", join(EXAMPLES.lpc, "base64.c"),
      "--parser", EXAMPLES.lpcParser, "--formatter", EXAMPLES.wikitextFormatter,
    ])

    assert.equal(status, 0, log)

    const [file] = readdirSync(out)
    const text = readFileSync(join(out, file), "utf8")

    assert.match(text, /base64_encode/)
    assert.match(text, /base64_decode/)
  })

  test("Lua → Markdown", t => {
    const {status, log, out} = run(t, [
      "--input", join(EXAMPLES.lua, "*.lua"),
      "--parser", EXAMPLES.luaParser, "--formatter", EXAMPLES.markdownFormatter,
    ])

    assert.equal(status, 0, log)
    assert.ok(readdirSync(out).length > 0)
    assert.ok(readdirSync(out).every(file => readFileSync(join(out, file), "utf8").length > 0))
  })

  test("Lua → Wikitext", t => {
    const {status, log, out} = run(t, [
      "--input", join(EXAMPLES.lua, "colour.lua"),
      "--parser", EXAMPLES.luaParser, "--formatter", EXAMPLES.wikitextFormatter,
    ])

    assert.equal(status, 0, log)
    assert.equal(readdirSync(out).length, 1)
  })

  // Windows editors and checkouts leave CRLF line endings in source files.
  // Each parser must document such a file exactly as it does the LF original.
  const crlfCases = {
    "the LPC parser": [EXAMPLES.lpc, "arrays.c", ["--parser", EXAMPLES.lpcParser]],
    "the mock folder's LPC parser": [EXAMPLES.lpc, "arrays.c", ["--language", "lpc", "--mock", EXAMPLES.mock]],
    "the Lua parser": [EXAMPLES.lua, "colour.lua", ["--parser", EXAMPLES.luaParser]],
  }

  for(const [name, [dir, file, parser]] of Object.entries(crlfCases)) {
    test(`${name} reads CRLF source the same as LF`, t => {
      const original = readFileSync(join(dir, file), "utf8")
      const windows = tempDir(t)

      assert.ok(!original.includes("\r"), "the sample is expected to be stored with LF")
      writeFileSync(join(windows, file), original.replaceAll("\n", "\r\n"))

      const formatter = parser.includes("--mock")
        ? ["--format", "markdown"]
        : ["--formatter", EXAMPLES.markdownFormatter]
      const lf = run(t, ["--input", join(dir, file), ...parser, ...formatter])
      const crlf = run(t, ["--input", join(windows, file), ...parser, ...formatter])
      const output = `${basename(file, extname(file))}.md`

      assert.equal(lf.status, 0, lf.log)
      assert.equal(crlf.status, 0, crlf.log)
      assert.ok(readFileSync(join(lf.out, output), "utf8").length > 0)
      assert.equal(
        readFileSync(join(crlf.out, output), "utf8"),
        readFileSync(join(lf.out, output), "utf8"),
      )
    })
  }

  test("the mock folder's engines behave like the packaged ones", t => {
    const mock = run(t, [
      "--input", join(EXAMPLES.lpc, "arrays.c"),
      "--language", "lpc", "--format", "markdown", "--mock", EXAMPLES.mock,
    ])
    const packaged = run(t, [
      "--input", join(EXAMPLES.lpc, "arrays.c"),
      "--parser", EXAMPLES.lpcParser, "--formatter", EXAMPLES.markdownFormatter,
    ])

    assert.equal(mock.status, 0, mock.log)
    assert.equal(
      readFileSync(join(mock.out, "arrays.md"), "utf8"),
      readFileSync(join(packaged.out, "arrays.md"), "utf8"),
    )
  })
})
