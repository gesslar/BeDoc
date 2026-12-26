import {DirectoryObject, FileObject} from "@gesslar/toolkit"
import assert from "node:assert/strict"
import {mkdirSync} from "node:fs"
import {join} from "node:path"
import process from "node:process"
import {describe, test} from "node:test"

import Configuration from "../src/Configuration.js"
import Environment from "../src/Environment.js"
import {tempDir, writeFiles} from "./helpers.js"

// Keep the developer's own environment out of the tests.
for(const key of Object.keys(process.env)) {
  if(/^BEDOC_/i.test(key))
    delete process.env[key]
}

/**
 * A temp project with a few source files and a config file.
 *
 * @param {import("node:test").TestContext} t - The test context.
 * @param {Record<string, string|object>} [extra] - More files to write.
 * @returns {{dir: string, base: DirectoryObject}} The project.
 */
function setup(t, extra = {}) {
  const dir = tempDir(t)

  writeFiles(dir, {
    "a.c": "a",
    "b.c": "b",
    "nested/c.c": "c",
    "notes.md": "n",
    "config.json5": `{
      // JSON5, comments and all
      language: "lpc",
      format: "markdown",
      maxConcurrent: 3,
      sub: [
        {name: "wiki", format: "wikitext", maxConcurrent: 4},
        {name: "lua", language: "lua"},
      ],
    }`,
    ...extra,
  })

  return {dir, base: new DirectoryObject(dir)}
}

/**
 * Sets BEDOC_* environment variables for the duration of a test.
 *
 * @param {import("node:test").TestContext} t - The test context.
 * @param {Record<string, string>} vars - Option name → value.
 */
function setEnv(t, vars) {
  for(const [key, value] of Object.entries(vars)) {
    const name = `BEDOC_${key.toUpperCase()}`

    process.env[name] = value
    t.after(() => delete process.env[name])
  }
}

const validate = (base, options, source = Environment.NPM) =>
  new Configuration().validate({options: {basePath: base, ...options}, source})

const names = files => files.map(file => file.name).sort()

describe("Configuration result", () => {
  test("reports success, carries the base path and fills in defaults", async t => {
    const {base} = setup(t)
    const config = await validate(base, {input: "*.c"})

    assert.equal(config.status, "success")
    assert.equal(config.validated, true)
    assert.equal(config.basePath, base)
    assert.equal(config.maxConcurrent, 10)
    assert.equal(config.hookTimeout, 5000)
    assert.equal(config.debug, false)
    assert.equal(config.debugLevel, 0)
    assert.equal(config.terse, false)
  })

  test("leaves unset optional options out", async t => {
    const {base} = setup(t)
    const config = await validate(base, {input: "*.c"})

    for(const key of ["language", "format", "parser", "formatter", "hooks", "output", "mock", "config", "sub"])
      assert.ok(!(key in config), key)
  })

  test("passes plain values through", async t => {
    const {base} = setup(t)
    const config = await validate(base, {
      input: "*.c", language: "lpc", format: "markdown", maxConcurrent: 2, terse: true,
    })

    assert.equal(config.language, "lpc")
    assert.equal(config.format, "markdown")
    assert.equal(config.maxConcurrent, 2)
    assert.equal(config.terse, true)
  })

  test("falls back to the working directory when no base path is given", async t => {
    const {dir} = setup(t)
    const cwd = process.cwd()

    process.chdir(dir)
    t.after(() => process.chdir(cwd))

    const config = await new Configuration().validate({options: {input: "*.c"}, source: Environment.NPM})

    assert.equal(config.basePath.path, dir)
    assert.deepEqual(names(config.input), ["a.c", "b.c"])
  })
})

describe("Configuration input", () => {
  test("resolves a glob against the base path into FileObjects", async t => {
    const {base, dir} = setup(t)
    const {input} = await validate(base, {input: "*.c"})

    assert.deepEqual(names(input), ["a.c", "b.c"])
    assert.ok(input.every(file => file instanceof FileObject))
    assert.ok(input.every(file => file.path.startsWith(dir)))
  })

  test("accepts an array of patterns", async t => {
    const {base} = setup(t)
    const {input} = await validate(base, {input: ["a.c", "nested/*.c", "*.md"]})

    assert.deepEqual(names(input), ["a.c", "c.c", "notes.md"])
  })

  test("supports recursive globs", async t => {
    const {base} = setup(t)
    const {input} = await validate(base, {input: "**/*.c"})

    assert.deepEqual(names(input), ["a.c", "b.c", "c.c"])
  })

  test("a pattern that matches nothing yields an empty list", async t => {
    const {base} = setup(t)
    const {input} = await validate(base, {input: ["a.c", "missing.c", "nope/*.c"]})

    assert.deepEqual(names(input), ["a.c"])
  })

  test("is mandatory", async t => {
    const {base} = setup(t)

    await assert.rejects(validate(base, {language: "lpc"}), {
      name: "SyntaxError",
      message: "Missing mandatory key `input`",
    })
  })

  test("must be a string or an array", async t => {
    const {base} = setup(t)

    await assert.rejects(validate(base, {input: 5}), {
      name: "TypeError",
      message: "Option `input` must be a string or an array of strings",
    })
  })

  test("exclude removes matching files from the input", async t => {
    const {base} = setup(t)
    const {input} = await validate(base, {input: "*.c", exclude: "b.c"})

    assert.deepEqual(names(input), ["a.c"])
  })
})

describe("Configuration comma-separated patterns", () => {
  test("a string input may list several patterns", async t => {
    const {base} = setup(t)
    const {input} = await validate(base, {input: "a.c,nested/*.c,*.md"})

    assert.deepEqual(names(input), ["a.c", "c.c", "notes.md"])
  })

  test("commas inside a character class are part of the pattern", async t => {
    const {base} = setup(t)
    const {input} = await validate(base, {input: "[a,b].c"})

    assert.deepEqual(names(input), ["a.c", "b.c"])
  })

  test("a character class can sit beside other patterns", async t => {
    const {base} = setup(t)
    const {input} = await validate(base, {input: "[a,b].c,*.md"})

    assert.deepEqual(names(input), ["a.c", "b.c", "notes.md"])
  })

  test("a character class is honoured in exclude too", async t => {
    const {base} = setup(t)
    const config = await validate(base, {input: "*.c", exclude: "[a,x].c"})

    assert.deepEqual(names(config.input), ["b.c"])
  })

  test("an opening bracket with no partner does not swallow the separators", async t => {
    const {base} = setup(t)
    const {input} = await validate(base, {input: "[nothing,a.c,b.c"})

    assert.deepEqual(names(input), ["a.c", "b.c"])
  })

  test("a string exclude may list several patterns", async t => {
    const {base} = setup(t)
    const config = await validate(base, {input: "**/*.c", exclude: "a.c,**/c.c"})

    assert.deepEqual(names(config.input), ["b.c"])
    assert.deepEqual(config.exclude, ["a.c", "**/c.c"])
  })

  test("commas inside braces stay part of the pattern", async t => {
    const {base} = setup(t)
    const config = await validate(base, {input: "{a,b}.c,*.md", exclude: "{b,zzz}.c"})

    assert.deepEqual(names(config.input), ["a.c", "notes.md"])
    assert.deepEqual(config.exclude, ["{b,zzz}.c"])
  })

  test("nested braces are respected", async t => {
    const {base} = setup(t)
    const {input} = await validate(base, {input: "{a,{b,zzz}}.c,*.md"})

    assert.deepEqual(names(input), ["a.c", "b.c", "notes.md"])
  })

  test("whitespace around patterns and empty entries are ignored", async t => {
    const {base} = setup(t)
    const config = await validate(base, {input: " a.c , b.c ,, ", exclude: "b.c,"})

    assert.deepEqual(names(config.input), ["a.c"])
    assert.deepEqual(config.exclude, ["b.c"])
  })

  test("array elements are taken as given, not split", async t => {
    const {base} = setup(t, {"odd,name.c": "x"})
    const listed = await validate(base, {input: ["odd,name.c"]})
    const split = await validate(base, {input: "odd,name.c"})

    assert.deepEqual(names(listed.input), ["odd,name.c"])
    assert.deepEqual(split.input, [])
  })

  test("BEDOC_INPUT and BEDOC_EXCLUDE may list several patterns", async t => {
    const {base} = setup(t)

    setEnv(t, {input: "*.c,nested/*.c", exclude: "a.c,b.c"})

    assert.deepEqual(names((await validate(base, {})).input), ["c.c"])
  })
})

describe("Configuration exclude", () => {
  test("accepts an array of patterns", async t => {
    const {base} = setup(t)
    const {input} = await validate(base, {input: ["**/*.c", "*.md"], exclude: ["b.c", "*.md"]})

    assert.deepEqual(names(input), ["a.c", "c.c"])
  })

  test("accepts globs, applied to every input pattern", async t => {
    const {base} = setup(t)
    const {input} = await validate(base, {input: ["*.c", "nested/*.c"], exclude: "**/c.c"})

    assert.deepEqual(names(input), ["a.c", "b.c"])
  })

  test("is recorded as a list of patterns", async t => {
    const {base} = setup(t)

    assert.deepEqual((await validate(base, {input: "*.c", exclude: "b.c"})).exclude, ["b.c"])
  })

  test("excluding everything leaves no input", async t => {
    const {base} = setup(t)

    assert.deepEqual((await validate(base, {input: "*.c", exclude: "*.c"})).input, [])
  })

  test("a pattern that matches nothing changes nothing", async t => {
    const {base} = setup(t)
    const {input} = await validate(base, {input: "*.c", exclude: "zzz.c"})

    assert.deepEqual(names(input), ["a.c", "b.c"])
  })

  test("can come from the config file", async t => {
    const {base, dir} = setup(t, {"ex.json": {input: "*.c", exclude: ["a.c"]}})
    const {input} = await validate(base, {config: join(dir, "ex.json")})

    assert.deepEqual(names(input), ["b.c"])
  })

  test("must be a string or an array", async t => {
    const {base} = setup(t)

    await assert.rejects(validate(base, {input: "*.c", exclude: 5}), {
      name: "TypeError",
      message: "Option `exclude` must be a string or an array of strings",
    })
  })
})

describe("Configuration type conversion", () => {
  test("numeric strings become numbers", async t => {
    const {base} = setup(t)
    const config = await validate(base, {input: "*.c", maxConcurrent: "4", hookTimeout: "250", debugLevel: "2"})

    assert.equal(config.maxConcurrent, 4)
    assert.equal(config.hookTimeout, 250)
    assert.equal(config.debugLevel, 2)
  })

  test("boolean strings become booleans", async t => {
    const {base} = setup(t)
    const on = await validate(base, {input: "*.c", debug: "true", terse: "true"})
    const off = await validate(base, {input: "*.c", debug: "false", terse: "false"})

    assert.equal(on.debug, true)
    assert.equal(on.terse, true)
    assert.equal(off.debug, false)
    assert.equal(off.terse, false)
  })

  test("real numbers and booleans pass through untouched", async t => {
    const {base} = setup(t)
    const config = await validate(base, {input: "*.c", maxConcurrent: 6, terse: true})

    assert.equal(config.maxConcurrent, 6)
    assert.equal(config.terse, true)
  })

  test("string options that look like numbers stay strings", async t => {
    const {base} = setup(t)
    const config = await validate(base, {input: "*.c", language: "123", format: "true"})

    assert.equal(config.language, "123")
    assert.equal(config.format, "true")
  })

  test("strings from the config file are converted too", async t => {
    const {base, dir} = setup(t, {"strings.json": {maxConcurrent: "5", terse: "true"}})
    const config = await validate(base, {input: "*.c", config: join(dir, "strings.json")})

    assert.equal(config.maxConcurrent, 5)
    assert.equal(config.terse, true)
  })

  for(const [key, value] of [["maxConcurrent", "lots"], ["debugLevel", "true"], ["terse", "7"], ["debug", "yes"]]) {
    test(`${key}: "${value}" is rejected`, async t => {
      const {base} = setup(t)

      await assert.rejects(validate(base, {input: "*.c", [key]: value}), {
        name: "TypeError",
        message: new RegExp(`^Option \`${key}\` must be of type \\w+, got \`${value}\`$`),
      })
    })
  }
})

describe("Configuration exclusive options", () => {
  const pairs = [["language", "parser"], ["format", "formatter"]]

  for(const [a, b] of pairs) {
    test(`${a} and ${b} cannot be combined`, async t => {
      const {base} = setup(t)

      await assert.rejects(validate(base, {input: "*.c", [a]: "x", [b]: "y.js"}), {
        name: "SyntaxError",
        message: `Options \`${a}\` and \`${b}\` are mutually exclusive`,
      })
    })
  }

  for(const [a, b] of pairs) {
    test(`${a} and ${b} in one config file cannot be combined`, async t => {
      const {base, dir} = setup(t, {"both.json": {[a]: "x", [b]: "y.js"}})

      await assert.rejects(validate(base, {input: "*.c", config: join(dir, "both.json")}), {
        message: `Options \`${a}\` and \`${b}\` are mutually exclusive`,
      })
    })

    test(`${a} and ${b} in package.json cannot be combined`, async t => {
      const {base} = setup(t)

      await assert.rejects(validate(base, {input: "*.c", project: {[a]: "x", [b]: "y.js"}}), {
        message: `Options \`${a}\` and \`${b}\` are mutually exclusive`,
      })
    })
  }

  test("a parser may be combined with a format", async t => {
    const {base, dir} = setup(t)
    const config = await validate(base, {input: "*.c", parser: join(dir, "p.js"), format: "markdown"})

    assert.equal(config.format, "markdown")
    assert.ok(config.parser instanceof FileObject)
  })
})

describe("Configuration path options", () => {
  test("file options become FileObjects", async t => {
    const {base, dir} = setup(t)
    const config = await validate(base, {
      input: "*.c",
      parser: join(dir, "parser.js"),
      formatter: join(dir, "formatter.js"),
      hooks: join(dir, "hooks.js"),
    })

    for(const key of ["parser", "formatter", "hooks"]) {
      assert.ok(config[key] instanceof FileObject, key)
      assert.equal(config[key].path, join(dir, `${key}.js`))
    }
  })

  test("directory options become DirectoryObjects", async t => {
    const {base, dir} = setup(t)
    const config = await validate(base, {input: "*.c", output: join(dir, "out"), mock: join(dir, "mock")})

    for(const key of ["output", "mock"]) {
      assert.ok(config[key] instanceof DirectoryObject, key)
      assert.equal(config[key].path, join(dir, key === "output" ? "out" : "mock"))
    }
  })

  test("relative paths resolve against the working directory", async t => {
    const {base} = setup(t)
    const config = await validate(base, {input: "*.c", output: "some/out"})

    assert.equal(config.output.path, join(process.cwd(), "some/out"))
  })
})

describe("Configuration config file", () => {
  test("supplies options", async t => {
    const {base, dir} = setup(t)
    const config = await validate(base, {input: "*.c", config: join(dir, "config.json5")})

    assert.equal(config.language, "lpc")
    assert.equal(config.format, "markdown")
    assert.equal(config.maxConcurrent, 3)
    assert.equal(config.config, join(dir, "config.json5"))
  })

  test("drops the profile list when no profile is selected", async t => {
    const {base, dir} = setup(t)
    const config = await validate(base, {input: "*.c", config: join(dir, "config.json5")})

    assert.ok(!("sub" in config))
  })

  test("can supply the input", async t => {
    const {base, dir} = setup(t, {"with-input.json": {input: ["a.c"], language: "lpc"}})
    const config = await validate(base, {config: join(dir, "with-input.json")})

    assert.deepEqual(names(config.input), ["a.c"])
  })

  test("is overridden by explicitly passed options", async t => {
    const {base, dir} = setup(t)
    const config = await validate(base, {
      input: "*.c", config: join(dir, "config.json5"), format: "html", maxConcurrent: 7,
    })

    assert.equal(config.format, "html")
    assert.equal(config.maxConcurrent, 7)
    assert.equal(config.language, "lpc")
  })

  test("beats defaults", async t => {
    const {base, dir} = setup(t, {"terse.json": {terse: true, debugLevel: 2}})
    const config = await validate(base, {input: "*.c", config: join(dir, "terse.json")})

    assert.equal(config.terse, true)
    assert.equal(config.debugLevel, 2)
  })

  test("a missing file is an error", async t => {
    const {base, dir} = setup(t)

    await assert.rejects(
      validate(base, {input: "*.c", config: join(dir, "missing.json")}),
      /No such file/,
    )
  })

  test("an unparseable file is an error", async t => {
    const {base, dir} = setup(t, {"broken.json": "{ this is: not [valid"})

    await assert.rejects(validate(base, {input: "*.c", config: join(dir, "broken.json")}))
  })
})

describe("Configuration profiles", () => {
  test("a named profile is layered over the shared options", async t => {
    const {base, dir} = setup(t)
    const config = await validate(base, {input: "*.c", config: join(dir, "config.json5"), sub: "wiki"})

    assert.equal(config.format, "wikitext")
    assert.equal(config.maxConcurrent, 4)
    assert.equal(config.language, "lpc")
    assert.equal(config.sub, "wiki")
  })

  test("each profile only changes its own keys", async t => {
    const {base, dir} = setup(t)
    const config = await validate(base, {input: "*.c", config: join(dir, "config.json5"), sub: "lua"})

    assert.equal(config.language, "lua")
    assert.equal(config.format, "markdown")
    assert.equal(config.maxConcurrent, 3)
  })

  test("explicit options still win over a profile", async t => {
    const {base, dir} = setup(t)
    const config = await validate(base, {
      input: "*.c", config: join(dir, "config.json5"), sub: "wiki", format: "html",
    })

    assert.equal(config.format, "html")
  })

  test("an unknown profile is an error", async t => {
    const {base, dir} = setup(t)

    await assert.rejects(
      validate(base, {input: "*.c", config: join(dir, "config.json5"), sub: "nope"}),
      {message: "No such subconfiguration `nope`"},
    )
  })

  test("naming a profile when the config has none is an error", async t => {
    const {base, dir} = setup(t, {"flat.json": {language: "lpc"}})

    await assert.rejects(
      validate(base, {input: "*.c", config: join(dir, "flat.json"), sub: "wiki"}),
      {message: "No such subconfiguration `wiki`"},
    )
  })
})

describe("Configuration profile sources", () => {
  test("the package.json bedoc section can name the profile", async t => {
    const {base, dir} = setup(t)
    const config = await validate(base, {
      input: "*.c", project: {config: join(dir, "config.json5"), sub: "wiki"},
    })

    assert.equal(config.format, "wikitext")
    assert.equal(config.maxConcurrent, 4)
  })

  test("the chosen name is recorded, not the profile list", async t => {
    const {base, dir} = setup(t)
    const fromPackage = await validate(base, {
      input: "*.c", project: {config: join(dir, "config.json5"), sub: "wiki"},
    })

    setEnv(t, {sub: "lua"})

    const fromEnv = await validate(base, {input: "*.c", config: join(dir, "config.json5")})

    assert.equal(fromPackage.sub, "wiki")
    assert.equal(fromEnv.sub, "lua")
  })

  test("an explicit option beats the environment, which beats package.json", async t => {
    const {base, dir} = setup(t)
    const config = join(dir, "config.json5")
    const pkg = await validate(base, {input: "*.c", config, project: {sub: "wiki"}})

    setEnv(t, {sub: "lua"})

    const env = await validate(base, {input: "*.c", config, project: {sub: "wiki"}})
    const explicit = await validate(base, {input: "*.c", config, sub: "wiki", project: {sub: "lua"}})

    assert.equal(pkg.format, "wikitext")
    assert.equal(pkg.language, "lpc")
    assert.equal(env.language, "lua")
    assert.equal(env.format, "markdown")
    assert.equal(env.sub, "lua")
    assert.equal(explicit.format, "wikitext")
    assert.equal(explicit.language, "lpc")
    assert.equal(explicit.sub, "wiki")
  })

  test("a profile's values beat package.json", async t => {
    const {base, dir} = setup(t)
    const config = await validate(base, {
      input: "*.c",
      config: join(dir, "config.json5"),
      sub: "wiki",
      project: {format: "from-package", maxConcurrent: 2},
    })

    assert.equal(config.format, "wikitext")
    assert.equal(config.maxConcurrent, 4)
  })

  test("the environment beats a profile's values", async t => {
    const {base, dir} = setup(t)

    setEnv(t, {format: "from-env"})

    const config = await validate(base, {input: "*.c", config: join(dir, "config.json5"), sub: "wiki"})

    assert.equal(config.format, "from-env")
    assert.equal(config.maxConcurrent, 4)
  })

  test("an unknown profile from the environment is an error", async t => {
    const {base, dir} = setup(t)

    setEnv(t, {sub: "ghost"})

    await assert.rejects(
      validate(base, {input: "*.c", config: join(dir, "config.json5")}),
      {message: "No such subconfiguration `ghost`"},
    )
  })

  test("an unknown profile from package.json is an error", async t => {
    const {base, dir} = setup(t)

    await assert.rejects(
      validate(base, {input: "*.c", project: {config: join(dir, "config.json5"), sub: "ghost"}}),
      {message: "No such subconfiguration `ghost`"},
    )
  })

  test("a profile name without a config file changes nothing", async t => {
    const {base} = setup(t)

    setEnv(t, {sub: "wiki"})

    const config = await validate(base, {input: "*.c"})

    assert.ok(!("format" in config))
    assert.equal(config.sub, "wiki")
  })
})

describe("Configuration environment variables", () => {
  test("BEDOC_* variables supply options", async t => {
    const {base} = setup(t)

    setEnv(t, {language: "lpc", format: "markdown"})

    const config = await validate(base, {input: "*.c"})

    assert.equal(config.language, "lpc")
    assert.equal(config.format, "markdown")
  })

  test("can supply the input", async t => {
    const {base} = setup(t)

    setEnv(t, {input: "a.c"})

    assert.deepEqual(names((await validate(base, {})).input), ["a.c"])
  })

  test("are overridden by explicitly passed options", async t => {
    const {base} = setup(t)

    setEnv(t, {format: "from-env"})

    assert.equal((await validate(base, {input: "*.c", format: "explicit"})).format, "explicit")
  })

  test("override the config file", async t => {
    const {base, dir} = setup(t)

    setEnv(t, {format: "from-env"})

    const config = await validate(base, {input: "*.c", config: join(dir, "config.json5")})

    assert.equal(config.format, "from-env")
    assert.equal(config.language, "lpc")
  })

  test("override the package.json bedoc section", async t => {
    const {base} = setup(t, {"package.json": {bedoc: {format: "from-package", language: "lpc"}}})

    setEnv(t, {format: "from-env"})

    const config = await validate(base, {input: "*.c"})

    assert.equal(config.format, "from-env")
    assert.equal(config.language, "lpc")
  })

  test("BEDOC_CONFIG names the config file", async t => {
    const {base, dir} = setup(t)

    setEnv(t, {config: join(dir, "config.json5")})

    const config = await validate(base, {input: "*.c"})

    assert.equal(config.language, "lpc")
    assert.equal(config.maxConcurrent, 3)
  })

  test("unrelated variables are ignored", async t => {
    const {base} = setup(t)

    setEnv(t, {nonsense: "x"})

    assert.ok(!("nonsense" in await validate(base, {input: "*.c"})))
  })

  test("numeric and boolean strings are converted to their real types", async t => {
    const {base} = setup(t)

    setEnv(t, {maxConcurrent: "4", debug: "true", debugLevel: "2"})

    const config = await validate(base, {input: "*.c"})

    assert.equal(config.maxConcurrent, 4)
    assert.equal(config.debug, true)
    assert.equal(config.debugLevel, 2)
  })

  test("BEDOC_SUB selects a profile", async t => {
    const {base, dir} = setup(t)

    setEnv(t, {sub: "wiki"})

    const config = await validate(base, {input: "*.c", config: join(dir, "config.json5")})

    assert.equal(config.format, "wikitext")
  })
})

describe("Configuration package.json", () => {
  test("a bedoc section in the base path's package.json supplies options", async t => {
    const {base} = setup(t, {"package.json": {name: "x", bedoc: {language: "lpc", input: "a.c"}}})
    const config = await validate(base, {})

    assert.equal(config.language, "lpc")
    assert.deepEqual(names(config.input), ["a.c"])
  })

  test("a package.json without a bedoc section is ignored", async t => {
    const {base} = setup(t, {"package.json": {name: "x"}})
    const config = await validate(base, {input: "*.c"})

    assert.ok(!("language" in config))
  })

  test("is overridden by explicitly passed options", async t => {
    const {base} = setup(t, {"package.json": {bedoc: {language: "lpc", input: "a.c"}}})
    const config = await validate(base, {input: "b.c", language: "lua"})

    assert.equal(config.language, "lua")
    assert.deepEqual(names(config.input), ["b.c"])
  })

  test("is overridden by the config file", async t => {
    const {base, dir} = setup(t)
    const config = await validate(base, {
      input: "*.c", config: join(dir, "config.json5"), project: {format: "from-package", terse: true},
    })

    assert.equal(config.format, "markdown")
    assert.equal(config.terse, true)
  })

  test("a pre-read project section is used instead of reading the file", async t => {
    const {base} = setup(t, {"package.json": {bedoc: {language: "from-file"}}})
    const config = await validate(base, {input: "*.c", project: {language: "from-project", maxConcurrent: 2}})

    assert.equal(config.language, "from-project")
    assert.equal(config.maxConcurrent, 2)
  })

  test("the project section can name the config file", async t => {
    const {base, dir} = setup(t)
    const config = await validate(base, {input: "*.c", project: {config: join(dir, "config.json5")}})

    assert.equal(config.language, "lpc")
    assert.equal(config.maxConcurrent, 3)
  })
})

describe("Configuration exclusive options across sources", () => {
  const files = {"p.js": "", "f.js": "", "lang.json": {language: "from-file", format: "from-file"}}

  test("an explicit parser overrides a language from package.json", async t => {
    const {base, dir} = setup(t, files)
    const config = await validate(base, {input: "*.c", parser: join(dir, "p.js"), project: {language: "lpc"}})

    assert.equal(config.language, undefined)
    assert.ok(config.parser.path.endsWith("p.js"))
    assert.deepEqual(config.warnings, ["`parser` from the options given overrides `language` from package.json"])
  })

  test("an explicit language overrides a parser from the config file", async t => {
    const {base, dir} = setup(t, {...files, "parser.json": {parser: "p.js"}})
    const config = await validate(base, {input: "*.c", language: "lua", config: join(dir, "parser.json")})

    assert.equal(config.language, "lua")
    assert.equal(config.parser, undefined)
    assert.deepEqual(config.warnings, ["`language` from the options given overrides `parser` from the config file"])
  })

  test("an explicit formatter overrides a format from the environment", async t => {
    const {base, dir} = setup(t, files)

    setEnv(t, {format: "from-env"})

    const config = await validate(base, {input: "*.c", formatter: join(dir, "f.js")})

    assert.equal(config.format, undefined)
    assert.deepEqual(config.warnings, ["`formatter` from the options given overrides `format` from the environment"])
  })

  test("the environment overrides the config file", async t => {
    const {base, dir} = setup(t, files)

    setEnv(t, {parser: join(dir, "p.js")})

    const config = await validate(base, {input: "*.c", config: join(dir, "lang.json")})

    assert.equal(config.language, undefined)
    assert.equal(config.format, "from-file")
    assert.deepEqual(config.warnings, ["`parser` from the environment overrides `language` from the config file"])
  })

  test("the config file overrides package.json", async t => {
    const {base, dir} = setup(t, {...files, "parser.json": {parser: "p.js"}})
    const config = await validate(base, {
      input: "*.c", config: join(dir, "parser.json"), project: {language: "lpc"},
    })

    assert.equal(config.language, undefined)
    assert.deepEqual(config.warnings, ["`parser` from the config file overrides `language` from package.json"])
  })

  test("every softer source is overridden, and the nearest one is named", async t => {
    const {base, dir} = setup(t, files)

    setEnv(t, {language: "from-env"})

    const config = await validate(base, {
      input: "*.c", parser: join(dir, "p.js"), config: join(dir, "lang.json"), project: {language: "lpc"},
    })

    assert.equal(config.language, undefined)
    assert.deepEqual(config.warnings, ["`parser` from the options given overrides `language` from the environment"])
  })

  test("both pairs can be overridden at once", async t => {
    const {base, dir} = setup(t, files)
    const config = await validate(base, {
      input: "*.c", parser: join(dir, "p.js"), formatter: join(dir, "f.js"), config: join(dir, "lang.json"),
    })

    assert.equal(config.language, undefined)
    assert.equal(config.format, undefined)
    assert.equal(config.warnings.length, 2)
  })

  test("the command line is named as such", async t => {
    const {base, dir} = setup(t, files)
    const config = await new Configuration().validate({
      options: {
        basePath: base,
        input: {value: "*.c", source: "cli"},
        parser: {value: join(dir, "p.js"), source: "cli"},
        project: {language: "lpc"},
      },
      source: Environment.CLI,
    })

    assert.deepEqual(config.warnings, ["`parser` from the command line overrides `language` from package.json"])
  })

  test("the same option from two sources is ordinary precedence, with no warning", async t => {
    const {base, dir} = setup(t, files)
    const config = await validate(base, {input: "*.c", language: "lua", config: join(dir, "lang.json")})

    assert.equal(config.language, "lua")
    assert.ok(!("warnings" in config))
  })

  test("a more specific option does not hide a softer source that gives both", async t => {
    const {base, dir} = setup(t, files)

    await assert.rejects(
      validate(base, {input: "*.c", language: "lua", project: {language: "lpc", parser: join(dir, "p.js")}}),
      {name: "SyntaxError", message: "Options `language` and `parser` are mutually exclusive"},
    )
  })

  test("nor does the other half of the pair from a more specific source", async t => {
    const {base, dir} = setup(t, {...files, "both.json": {format: "csv", formatter: "f.js"}})

    await assert.rejects(
      validate(base, {input: "*.c", formatter: join(dir, "f.js"), config: join(dir, "both.json")}),
      {message: "Options `format` and `formatter` are mutually exclusive"},
    )
  })

  test("a softer source giving both is still an error", async t => {
    const {base, dir} = setup(t, files)

    await assert.rejects(
      validate(base, {input: "*.c", format: "csv", project: {language: "lpc", parser: join(dir, "p.js")}}),
      {message: "Options `language` and `parser` are mutually exclusive"},
    )
  })
})

describe("Configuration precedence", () => {
  // Softest to most specific: defaults, package.json, config file,
  // environment, explicit option. Each test adds one layer.
  const layers = t => {
    const {base, dir} = setup(t, {"layer.json": {maxConcurrent: 3}})

    return {base, config: join(dir, "layer.json")}
  }

  test("the default applies when nothing else speaks", async t => {
    const {base} = layers(t)

    assert.equal((await validate(base, {input: "*.c"})).maxConcurrent, 10)
  })

  test("package.json beats the default", async t => {
    const {base} = layers(t)

    assert.equal((await validate(base, {input: "*.c", project: {maxConcurrent: 2}})).maxConcurrent, 2)
  })

  test("the config file beats package.json", async t => {
    const {base, config} = layers(t)

    assert.equal((await validate(base, {input: "*.c", config, project: {maxConcurrent: 2}})).maxConcurrent, 3)
  })

  test("the environment beats the config file", async t => {
    const {base, config} = layers(t)

    setEnv(t, {maxConcurrent: "4"})

    assert.equal((await validate(base, {input: "*.c", config, project: {maxConcurrent: 2}})).maxConcurrent, 4)
  })

  test("an explicit option beats the environment", async t => {
    const {base, config} = layers(t)

    setEnv(t, {maxConcurrent: "4"})

    const result = await validate(base, {input: "*.c", config, project: {maxConcurrent: 2}, maxConcurrent: 5})

    assert.equal(result.maxConcurrent, 5)
  })
})

describe("Configuration config file selection", () => {
  const files = t => {
    const {base, dir} = setup(t, {
      "from-flag.json": {format: "flag"},
      "from-env.json": {format: "env"},
      "from-package.json": {format: "package"},
    })

    return {base, path: name => join(dir, `from-${name}.json`)}
  }

  test("package.json names the file when nothing else does", async t => {
    const {base, path} = files(t)
    const config = await validate(base, {input: "*.c", project: {config: path("package")}})

    assert.equal(config.format, "package")
    assert.equal(config.config, path("package"))
  })

  test("BEDOC_CONFIG beats package.json", async t => {
    const {base, path} = files(t)

    setEnv(t, {config: path("env")})

    const config = await validate(base, {input: "*.c", project: {config: path("package")}})

    assert.equal(config.format, "env")
    assert.equal(config.config, path("env"))
  })

  test("an explicit config beats both", async t => {
    const {base, path} = files(t)

    setEnv(t, {config: path("env")})

    const config = await validate(base, {
      input: "*.c", config: path("flag"), project: {config: path("package")},
    })

    assert.equal(config.format, "flag")
    assert.equal(config.config, path("flag"))
  })

  test("only the chosen file is read", async t => {
    const {base, path} = files(t)
    const config = await validate(base, {
      input: "*.c", config: path("flag"), project: {config: join("no", "such", "file.json")},
    })

    assert.equal(config.format, "flag")
  })
})

describe("Configuration project section", () => {
  const section = {language: "lpc", actions: ["parser.js"]}

  test("is passed through for discovery when given", async t => {
    const {base} = setup(t)
    const config = await validate(base, {input: "*.c", project: section})

    assert.deepEqual(config.project, section)
  })

  test("is passed through when read from the base path's package.json", async t => {
    const {base} = setup(t, {"package.json": {name: "x", bedoc: section}})
    const config = await validate(base, {input: "*.c"})

    assert.deepEqual(config.project, section)
  })

  test("its exposed actions are not treated as an option", async t => {
    const {base} = setup(t)
    const config = await validate(base, {input: "*.c", project: section})

    assert.ok(!("actions" in config))
    assert.equal(config.language, "lpc")
  })

  test("is absent when there is no bedoc section", async t => {
    const {base} = setup(t, {"package.json": {name: "x"}})

    assert.ok(!("project" in await validate(base, {input: "*.c"})))
  })

  test("a config file named in the package.json is loaded", async t => {
    const {base, dir} = setup(t)

    writeFiles(dir, {"package.json": {bedoc: {config: join(dir, "config.json5")}}})

    assert.equal((await validate(base, {input: "*.c"})).maxConcurrent, 3)
  })
})

describe("Configuration from the CLI", () => {
  // Commander hands the CLI every option as {value, source}; mimic that shape.
  const cli = (values, defaults = {maxConcurrent: 10, hookTimeout: 5000, debug: false, debugLevel: 0, terse: false}) => ({
    ...Object.fromEntries(Object.entries(defaults).map(([key, value]) => [key, {value, source: "default"}])),
    ...Object.fromEntries(Object.entries(values).map(([key, value]) => [key, {value, source: "cli"}])),
  })

  const validateCLI = (base, values, project = {}) =>
    new Configuration().validate({
      options: {...cli(values), basePath: base, project},
      source: Environment.CLI,
    })

  test("unwraps option values", async t => {
    const {base} = setup(t)
    const config = await validateCLI(base, {input: "*.c", language: "lpc", terse: true})

    assert.deepEqual(names(config.input), ["a.c", "b.c"])
    assert.equal(config.language, "lpc")
    assert.equal(config.terse, true)
    assert.equal(config.maxConcurrent, 10)
  })

  test("a config file value beats a commander default", async t => {
    const {base, dir} = setup(t)
    const config = await validateCLI(base, {input: "*.c", config: join(dir, "config.json5")})

    assert.equal(config.maxConcurrent, 3)
  })

  test("a flag beats the config file", async t => {
    const {base, dir} = setup(t)
    const config = await validateCLI(base, {input: "*.c", config: join(dir, "config.json5"), maxConcurrent: 8})

    assert.equal(config.maxConcurrent, 8)
  })

  test("a flag selects a profile", async t => {
    const {base, dir} = setup(t)
    const config = await validateCLI(base, {input: "*.c", config: join(dir, "config.json5"), sub: "wiki"})

    assert.equal(config.format, "wikitext")
  })

  test("the project's bedoc section supplies options", async t => {
    const {base} = setup(t)
    const config = await validateCLI(base, {input: "*.c"}, {format: "markdown"})

    assert.equal(config.format, "markdown")
  })

  test("numeric flags arrive as text and are recorded as numbers", async t => {
    const {base} = setup(t)
    const config = await validateCLI(base, {input: "*.c", maxConcurrent: "8", debugLevel: "3", hookTimeout: "100"})

    assert.equal(config.maxConcurrent, 8)
    assert.equal(config.debugLevel, 3)
    assert.equal(config.hookTimeout, 100)
  })

  test("--exclude is applied", async t => {
    const {base} = setup(t)
    const config = await validateCLI(base, {input: "*.c", exclude: "a.c"})

    assert.deepEqual(names(config.input), ["b.c"])
  })

  test("still requires input", async t => {
    const {base} = setup(t)

    await assert.rejects(validateCLI(base, {language: "lpc"}), /Missing mandatory key `input`/)
  })
})

describe("Configuration standard streams", () => {
  test("stdin stands in for the required input", async t => {
    const {base} = setup(t)
    const config = await validate(base, {stdin: true})

    assert.equal(config.stdin, true)
    assert.equal(config.input, undefined)
  })

  test("with neither stdin nor input, input is still missing", async t => {
    const {base} = setup(t)

    await assert.rejects(validate(base, {stdout: true}), /Missing mandatory key `input`/)
  })

  for(const [stream, option, value] of [["stdin", "input", "*.c"], ["stdout", "output", "out"]]) {
    test(`${stream} and ${option} cannot be combined`, async t => {
      const {base} = setup(t)

      await assert.rejects(validate(base, {input: "*.c", [option]: value, [stream]: true}), {
        name: "SyntaxError",
        message: `Options \`${option}\` and \`${stream}\` are mutually exclusive`,
      })
    })

    test(`${stream} and ${option} in package.json cannot be combined`, async t => {
      const {base} = setup(t)

      await assert.rejects(validate(base, {input: "*.c", project: {[option]: value, [stream]: true}}), {
        message: `Options \`${option}\` and \`${stream}\` are mutually exclusive`,
      })
    })
  }

  test("stdin replaces a softer input without a warning", async t => {
    const {base} = setup(t)
    const config = await validate(base, {stdin: true, project: {input: "*.c"}})

    assert.equal(config.stdin, true)
    assert.equal(config.input, undefined)
    assert.equal(config.warnings, undefined)
  })

  test("stdout replaces a softer output without a warning", async t => {
    const {base, dir} = setup(t, {"out.json": {output: "out"}})
    const config = await validate(base, {input: "*.c", stdout: true, config: join(dir, "out.json")})

    assert.equal(config.stdout, true)
    assert.equal(config.output, undefined)
    assert.equal(config.warnings, undefined)
  })

  test("an explicit input replaces a softer stdin, and says so", async t => {
    const {base} = setup(t)
    const config = await validate(base, {input: "*.c", project: {stdin: true}})

    assert.deepEqual(names(config.input), ["a.c", "b.c"])
    assert.ok(!config.stdin)
    assert.deepEqual(config.warnings, ["`input` from the options given overrides `stdin` from package.json"])
  })

  test("BEDOC_STDIN and BEDOC_STDOUT are read as booleans", async t => {
    const {base} = setup(t)

    setEnv(t, {stdin: "true", stdout: "true"})

    const config = await validate(base, {})

    assert.equal(config.stdin, true)
    assert.equal(config.stdout, true)
  })

  test("a stream switched off in the environment displaces nothing", async t => {
    const {base} = setup(t)

    setEnv(t, {stdin: "false", stdout: "false"})

    const config = await validate(base, {project: {input: "*.c", output: "out"}})

    assert.deepEqual(names(config.input), ["a.c", "b.c"])
    assert.ok(config.output instanceof DirectoryObject)
    assert.equal(config.stdin, false)
    assert.equal(config.stdout, false)
  })

  test("a stream switched off by a more specific source keeps the file setting", async t => {
    const {base} = setup(t)

    setEnv(t, {stdin: "true", stdout: "true"})

    const config = await validate(base, {
      stdin: false, stdout: false, project: {input: "*.c", output: "out"},
    })

    assert.deepEqual(names(config.input), ["a.c", "b.c"])
    assert.ok(config.output instanceof DirectoryObject)
    assert.equal(config.stdin, false)
    assert.equal(config.stdout, false)
    assert.equal(config.warnings, undefined)
  })

  test("a stream switched off in the environment voids a softer switch", async t => {
    const {base, dir} = setup(t, {"streams.json": {stdin: true, stdout: true}})

    setEnv(t, {stdin: "false", stdout: "false"})

    // The config file's switches are void, so they must not displace the
    // file settings in package.json, which is softer still.
    const config = await validate(base, {
      config: join(dir, "streams.json"), project: {input: "*.c", output: "out"},
    })

    assert.deepEqual(names(config.input), ["a.c", "b.c"])
    assert.ok(config.output instanceof DirectoryObject)
    assert.equal(config.stdin, false)
    assert.equal(config.stdout, false)
  })

  test("with stdin, output names the file itself", async t => {
    const {base, dir} = setup(t)
    const config = await validate(base, {stdin: true, output: join(dir, "made", "doc.md")})

    assert.ok(config.output instanceof FileObject)
    assert.equal(config.output.path, join(dir, "made", "doc.md"))
  })

  test("without stdin, output is still a directory", async t => {
    const {base, dir} = setup(t)
    const config = await validate(base, {input: "*.c", output: join(dir, "doc.md")})

    assert.ok(config.output instanceof DirectoryObject)
  })

  test("with stdin, an output that is a directory is refused", async t => {
    const {base, dir} = setup(t)

    mkdirSync(join(dir, "docs"))

    await assert.rejects(validate(base, {stdin: true, output: join(dir, "docs")}), {
      name: "SyntaxError",
      message: /^Option `output` names a file when `stdin` is set, but `.*docs` is a directory$/,
    })
  })

  test("the directory a softer source names is refused the same way", async t => {
    const {base, dir} = setup(t)

    mkdirSync(join(dir, "docs"))

    await assert.rejects(
      validate(base, {stdin: true, project: {input: "*.c", output: join(dir, "docs")}}),
      /names a file when `stdin` is set/,
    )
  })
})
