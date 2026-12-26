import assert from "node:assert/strict"
import {existsSync, readdirSync, readFileSync, rmSync} from "node:fs"
import {join} from "node:path"
import {describe, test} from "node:test"

import {
  bedoc, EXAMPLES, formatterSource, HOOKS_SOURCE, parserSource, project, ROOT,
  SLOW_HOOKS_SOURCE, tempDir, writeFiles,
} from "./helpers.js"

const pkgJson = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"))

/** Arguments that select the generated parser/formatter by discovery. */
const discover = prj => ["--language", "lines", "--format", "csv", "--mock", join(prj.dir, "actions")]

/** Arguments that name the example LPC → Markdown engines explicitly. */
const lpcToMarkdown = ["--parser", EXAMPLES.lpcParser, "--formatter", EXAMPLES.markdownFormatter]

const read = (dir, name) => readFileSync(join(dir, name), "utf8")

describe("bedoc --version / --help", () => {
  for(const flag of ["--version", "-v"]) {
    test(`${flag} prints the package version`, () => {
      const {status, stdout} = bedoc([flag])

      assert.equal(status, 0)
      assert.equal(stdout.trim(), pkgJson.version)
    })
  }

  for(const flag of ["--help", "-h"]) {
    test(`${flag} prints usage for every option`, () => {
      const {status, stdout} = bedoc([flag])

      assert.equal(status, 0)
      assert.match(stdout, new RegExp(`Usage: ${pkgJson.name.replace("/", "\\/")}`))
      assert.ok(stdout.includes(pkgJson.description))

      for(const option of [
        "-i, --input", "-x, --exclude", "-l, --language", "-f, --format",
        "-C, --maxConcurrent", "-k, --hooks", "-o, --output", "-p, --parser",
        "-P, --formatter", "-T, --hookTimeout", "-m, --mock", "-c, --config",
        "-s, --sub", "-d, --debug", "-D, --debugLevel", "-t, --terse",
        "-I, --stdin", "-O, --stdout", "-v, --version", "-h, --help",
      ])
        assert.ok(stdout.includes(option), option)
    })
  }

  test("an unknown option is rejected", () => {
    const {status, stderr} = bedoc(["--no-such-option"])

    assert.notEqual(status, 0)
    assert.match(stderr, /unknown option/)
  })
})

describe("bedoc mock directory", () => {
  const mock = prj => ["--mock", join(prj.dir, "actions")]
  const io = prj => ["--input", "src/one.txt", "--output", prj.out]

  test("language and format choose among the actions in the mock directory", t => {
    const prj = project(t, {
      "actions/bedoc-lua-parser.js": parserSource({input: "lua"}),
      "actions/bedoc-tsv-formatter.js": formatterSource({format: "tsv", extension: "tsv"}),
    })
    const {status, log} = bedoc([...io(prj), "--language", "lines", "--format", "tsv", ...mock(prj)], {cwd: prj.dir})

    assert.equal(status, 0, log)
    assert.deepEqual(readdirSync(prj.out), ["one.tsv"])
  })

  test("a mock directory alone chooses nothing", t => {
    const prj = project(t)
    const {status, stdout} = bedoc([...io(prj), ...mock(prj)], {cwd: prj.dir})

    assert.equal(status, 0)
    assert.match(stdout, /No matching actions specified or discovered\./)
    assert.ok(!existsSync(prj.out))
  })

  test("a language the mock directory lacks matches nothing", t => {
    const prj = project(t)
    const {status, stdout} = bedoc([...io(prj), "--language", "cobol", "--format", "csv", ...mock(prj)], {cwd: prj.dir})

    assert.equal(status, 0)
    assert.match(stdout, /No matching actions specified or discovered\./)
  })

  test("a named formatter is used alongside the mock directory's parser", t => {
    const prj = project(t, {"loose/formatter.js": formatterSource({format: "alt", extension: "alt"})})
    const {status, log} = bedoc([
      ...io(prj), "--language", "lines", "--formatter", "loose/formatter.js", ...mock(prj),
    ], {cwd: prj.dir})

    assert.equal(status, 0, log)
    assert.deepEqual(readdirSync(prj.out), ["one.alt"])
  })

  test("a named parser that does not exist is an error, as it is without a mock directory", t => {
    const prj = project(t)
    const {status, log} = bedoc([...io(prj), "--parser", "nope.js", "--format", "csv", ...mock(prj)], {cwd: prj.dir})

    assert.equal(status, 1)
    assert.match(log, /Loading actions and contracts/)
    assert.ok(!existsSync(prj.out))
  })

  test("language and parser stay mutually exclusive", t => {
    const prj = project(t)
    const {status, log} = bedoc([
      ...io(prj), "--language", "lines", "--parser", "actions/bedoc-lines-parser.js", ...mock(prj),
    ], {cwd: prj.dir})

    assert.equal(status, 1)
    assert.match(log, /Options `language` and `parser` are mutually exclusive/)
  })

  test("a mock directory that does not exist is an error naming it", t => {
    const prj = project(t)
    const {status, log} = bedoc([...io(prj), "--language", "lines", "--format", "csv", "--mock", "no-such-dir"], {cwd: prj.dir})

    assert.equal(status, 1)
    assert.match(log, /Mock directory `.*no-such-dir` does not exist/)
  })

  test("an empty mock directory matches nothing", t => {
    const prj = project(t, {"empty/.keep": ""})
    const {status, stdout} = bedoc([...io(prj), "--language", "lines", "--format", "csv", "--mock", "empty"], {cwd: prj.dir})

    assert.equal(status, 0)
    assert.match(stdout, /No matching actions specified or discovered\./)
  })
})

describe("bedoc repeated options", () => {
  const cases = {
    "--input twice": [["--input", "a.txt", "--input", "b.txt"], "input"],
    "-i twice": [["-i", "a.txt", "-i", "b.txt"], "input"],
    "long and short forms mixed": [["--exclude", "a.txt", "-x", "b.txt", "-i", "c.txt"], "exclude"],
    "the --name=value form": [["--input=a.txt", "--input=b.txt"], "input"],
    "a boolean flag": [["-i", "a.txt", "--terse", "--terse"], "terse"],
    "a numeric option": [["-i", "a.txt", "--maxConcurrent", "1", "-C", "2"], "maxConcurrent"],
  }

  for(const [name, [args, option]] of Object.entries(cases)) {
    test(`${name} is rejected`, () => {
      const {status, stderr} = bedoc(args)

      assert.equal(status, 1)
      assert.ok(stderr.includes(`error: option '--${option}' may only be given once`), stderr)
    })
  }

  test("input and exclude point at the comma-separated form", () => {
    for(const flag of ["--input", "--exclude"]) {
      const {stderr} = bedoc([flag, "a.txt", flag, "b.txt"])

      assert.match(stderr, /separate several patterns with commas/)
    }
  })

  test("other options carry no such hint", () => {
    const {stderr} = bedoc(["--terse", "--terse"])

    assert.doesNotMatch(stderr, /commas/)
  })

  test("nothing is processed when an option is repeated", t => {
    const prj = project(t)
    const {status} = bedoc([
      "--input", "src/one.txt", "--input", "src/two.txt", "--output", prj.out, ...discover(prj),
    ], {cwd: prj.dir})

    assert.equal(status, 1)
    assert.ok(!existsSync(prj.out))
  })

  test("each option given once is fine, whatever the order", t => {
    const prj = project(t)
    const {status, log} = bedoc([
      "--terse", "--output", prj.out, ...discover(prj), "--exclude", "src/two.txt", "--input", "src/*.txt",
    ], {cwd: prj.dir})

    assert.equal(status, 0, log)
    assert.deepEqual(readdirSync(prj.out), ["one.csv"])
  })
})

describe("bedoc input and output", () => {
  test("processes the files matched by --input into --output", t => {
    const prj = project(t)
    const {status, log} = bedoc(["--input", "src/*.txt", "--output", prj.out, ...discover(prj)], {cwd: prj.dir})

    assert.equal(status, 0, log)
    assert.deepEqual(readdirSync(prj.out).sort(), ["one.csv", "two.csv"])
    assert.equal(read(prj.out, "one.csv"), "alpha,beta")
  })

  test("short flags work", t => {
    const prj = project(t)
    const {status, log} = bedoc([
      "-i", "src/one.txt", "-o", prj.out, "-l", "lines", "-f", "csv", "-m", join(prj.dir, "actions"),
    ], {cwd: prj.dir})

    assert.equal(status, 0, log)
    assert.deepEqual(readdirSync(prj.out), ["one.csv"])
  })

  test("resolves input relative to the working directory", t => {
    const prj = project(t, {"deep/er/three.txt": "delta"})
    const {status, log} = bedoc(["--input", "deep/**/*.txt", "--output", prj.out, ...discover(prj)], {cwd: prj.dir})

    assert.equal(status, 0, log)
    assert.deepEqual(readdirSync(prj.out), ["three.csv"])
  })

  test("--exclude leaves matching files out", t => {
    const prj = project(t)
    const {status, log} = bedoc([
      "--input", "src/*.txt", "--exclude", "src/two.txt", "--output", prj.out, ...discover(prj),
    ], {cwd: prj.dir})

    assert.equal(status, 0, log)
    assert.deepEqual(readdirSync(prj.out), ["one.csv"])
  })

  test("--input and --exclude take comma-separated patterns", t => {
    const prj = project(t, {"src/three.txt": "delta", "more/four.txt": "epsilon"})
    const {status, log} = bedoc([
      "--input", "src/*.txt,more/*.txt", "--exclude", "src/two.txt,src/three.txt",
      "--output", prj.out, ...discover(prj),
    ], {cwd: prj.dir})

    assert.equal(status, 0, log)
    assert.deepEqual(readdirSync(prj.out).sort(), ["four.csv", "one.csv"])
  })

  test("a brace pattern is one pattern, commas and all", t => {
    const prj = project(t)
    const {status, log} = bedoc([
      "--input", "src/{one,two}.txt", "--output", prj.out, ...discover(prj),
    ], {cwd: prj.dir})

    assert.equal(status, 0, log)
    assert.deepEqual(readdirSync(prj.out).sort(), ["one.csv", "two.csv"])
  })

  test("BEDOC_INPUT and BEDOC_EXCLUDE take comma-separated patterns", t => {
    const prj = project(t, {"more/four.txt": "epsilon"})
    const {status, log} = bedoc(["--output", prj.out, ...discover(prj)], {
      cwd: prj.dir,
      env: {BEDOC_INPUT: "src/*.txt,more/*.txt", BEDOC_EXCLUDE: "src/one.txt"},
    })

    assert.equal(status, 0, log)
    assert.deepEqual(readdirSync(prj.out).sort(), ["four.csv", "two.csv"])
  })

  test("a non-numeric --maxConcurrent is rejected", t => {
    const prj = project(t)
    const {status, log} = bedoc([
      "--input", "src/*.txt", "--maxConcurrent", "lots", ...discover(prj),
    ], {cwd: prj.dir})

    assert.equal(status, 1)
    assert.match(log, /Option `maxConcurrent` must be of type Number, got `lots`/)
  })

  test("BEDOC_MAXCONCURRENT and BEDOC_TERSE are read as a number and a boolean", t => {
    const prj = project(t)
    const {status, stdout, log} = bedoc(["--input", "src/one.txt", "--output", prj.out, ...discover(prj)], {
      cwd: prj.dir,
      env: {BEDOC_MAXCONCURRENT: "1", BEDOC_TERSE: "true"},
    })

    assert.equal(status, 0, log)
    assert.doesNotMatch(stdout, / read$/m)
  })

  test("input is required", t => {
    const prj = project(t)
    const {status, log} = bedoc(discover(prj), {cwd: prj.dir})

    assert.equal(status, 1)
    assert.match(log, /Missing mandatory key `input`/)
  })

  test("input that matches nothing is an error", t => {
    const prj = project(t)
    const {status, log} = bedoc(["--input", "nope/*.txt", ...discover(prj)], {cwd: prj.dir})

    assert.equal(status, 1)
    assert.match(log, /No input files specified/)
  })

  test("runs in a directory that has no package.json", t => {
    const prj = project(t)

    rmSync(join(prj.dir, "package.json"))

    const {status, log} = bedoc(["--input", "src/one.txt", "--output", prj.out, ...discover(prj)], {cwd: prj.dir})

    assert.equal(status, 0, log)
    assert.deepEqual(readdirSync(prj.out), ["one.csv"])
  })

  test("without --output the run succeeds with a warning and writes nothing", t => {
    const prj = project(t)
    const {status, log} = bedoc(["--input", "src/one.txt", ...discover(prj)], {cwd: prj.dir})

    assert.equal(status, 0, log)
    assert.match(log, /No output content for .*one\.txt/)
    assert.ok(!existsSync(prj.out))
    assert.ok(!existsSync(join(prj.dir, "one.csv")))
  })
})

describe("bedoc action selection", () => {
  test("explicit --parser and --formatter", t => {
    const out = tempDir(t)
    const {status, log} = bedoc([
      "--input", join(EXAMPLES.lpc, "arrays.c"), "--output", out, ...lpcToMarkdown,
    ])

    assert.equal(status, 0, log)
    assert.match(read(out, "arrays.md"), /^#/m)
  })

  test("--language and --parser are mutually exclusive", () => {
    const {status, log} = bedoc([
      "--input", join(EXAMPLES.lpc, "arrays.c"), "--language", "lpc", ...lpcToMarkdown,
    ])

    assert.equal(status, 1)
    assert.match(log, /Options `language` and `parser` are mutually exclusive/)
  })

  test("--parser overrides a language set in package.json, and says so", t => {
    const prj = project(t, {
      "package.json": {name: "consumer", type: "module", bedoc: {language: "cobol", format: "csv"}},
      "node_modules/bedoc-csv/package.json": {name: "bedoc-csv", type: "module", bedoc: {actions: ["formatter.js"]}},
      "node_modules/bedoc-csv/formatter.js": formatterSource(),
      "global/.keep": "",
    })
    const {status, log} = bedoc([
      "--input", "src/one.txt", "--output", prj.out, "--parser", "actions/bedoc-lines-parser.js",
    ], {cwd: prj.dir, env: {npm_config_prefix: join(prj.dir, "global")}})

    assert.equal(status, 0, log)
    assert.match(log, /`parser` from the command line overrides `language` from package\.json/)
    assert.deepEqual(readdirSync(prj.out), ["one.csv"])
  })

  test("--format and --formatter are mutually exclusive", () => {
    const {status, log} = bedoc([
      "--input", join(EXAMPLES.lpc, "arrays.c"), "--format", "markdown", ...lpcToMarkdown,
    ])

    assert.equal(status, 1)
    assert.match(log, /Options `format` and `formatter` are mutually exclusive/)
  })

  test("a formatter passed as --parser is rejected", () => {
    const {status, log} = bedoc([
      "--input", join(EXAMPLES.lpc, "arrays.c"),
      "--parser", EXAMPLES.markdownFormatter, "--formatter", EXAMPLES.markdownFormatter,
    ])

    assert.equal(status, 1)
    assert.match(log, /Could not find specific action/)
  })

  test("an unknown language reports that nothing matched and exits cleanly", t => {
    const dir = tempDir(t)

    writeFiles(dir, {
      "package.json": {name: "bedoc-lines", type: "module", bedoc: {actions: ["parser.js", "formatter.js"]}},
      "parser.js": parserSource(),
      "formatter.js": formatterSource(),
      "sample/one.txt": "alpha",
      "global/.keep": "",
    })

    const {status, stdout, log} = bedoc([
      "--input", "sample/one.txt", "--output", "out", "--language", "cobol", "--format", "csv",
    ], {cwd: dir, env: {npm_config_prefix: join(dir, "global")}})

    assert.equal(status, 0, log)
    assert.match(stdout, /No matching actions specified or discovered\./)
    assert.ok(!existsSync(join(dir, "out")))
  })

  test("two parsers for one language is an error", t => {
    const prj = project(t, {"actions/bedoc-twin-parser.js": parserSource()})
    const {status, log} = bedoc(["--input", "src/*.txt", ...discover(prj)], {cwd: prj.dir})

    assert.equal(status, 1)
    assert.match(log, /Multiple matching 'parser' actions found/)
  })

  test("uses the formatter's extension, or .txt when it has none", t => {
    const prj = project(t, {"actions/bedoc-csv-formatter.js": formatterSource({extension: null})})
    const {status, log} = bedoc(["--input", "src/one.txt", "--output", prj.out, ...discover(prj)], {cwd: prj.dir})

    assert.equal(status, 0, log)
    assert.deepEqual(readdirSync(prj.out), ["one.txt"])
  })
})

describe("bedoc configuration sources", () => {
  test("--config supplies options", t => {
    const prj = project(t, {
      "bedoc.json5": `{language: "lines", format: "csv", mock: "actions", input: ["src/*.txt"], output: "out"}`,
    })
    const {status, log} = bedoc(["--config", "bedoc.json5"], {cwd: prj.dir})

    assert.equal(status, 0, log)
    assert.deepEqual(readdirSync(prj.out).sort(), ["one.csv", "two.csv"])
  })

  test("flags override the config file", t => {
    const prj = project(t, {
      "bedoc.json5": `{language: "lines", format: "csv", mock: "actions", input: ["src/*.txt"], output: "out"}`,
    })
    const {status, log} = bedoc(["--config", "bedoc.json5", "--input", "src/two.txt", "--output", "elsewhere"], {cwd: prj.dir})

    assert.equal(status, 0, log)
    assert.deepEqual(readdirSync(join(prj.dir, "elsewhere")), ["two.csv"])
    assert.ok(!existsSync(prj.out))
  })

  test("--sub selects a profile from the config file", t => {
    const prj = project(t, {
      "bedoc.json5": `{
        language: "lines", format: "csv", mock: "actions", input: ["src/*.txt"], output: "out",
        sub: [{name: "tabs", output: "tabs", input: ["src/one.txt"]}],
      }`,
    })
    const {status, log} = bedoc(["--config", "bedoc.json5", "--sub", "tabs"], {cwd: prj.dir})

    assert.equal(status, 0, log)
    assert.deepEqual(readdirSync(join(prj.dir, "tabs")), ["one.csv"])
    assert.ok(!existsSync(prj.out))
  })

  test("--config beats a config file named in package.json", t => {
    const prj = project(t, {
      "pinned.json5": `{language: "lines", format: "csv", mock: "actions", input: ["src/one.txt"], output: "pinned"}`,
      "once.json5": `{language: "lines", format: "csv", mock: "actions", input: ["src/two.txt"], output: "once"}`,
      "package.json": {name: "consumer", type: "module", bedoc: {config: "pinned.json5"}},
    })
    const pinned = bedoc([], {cwd: prj.dir})
    const once = bedoc(["--config", "once.json5"], {cwd: prj.dir})

    assert.equal(pinned.status, 0, pinned.log)
    assert.equal(once.status, 0, once.log)
    assert.deepEqual(readdirSync(join(prj.dir, "pinned")), ["one.csv"])
    assert.deepEqual(readdirSync(join(prj.dir, "once")), ["two.csv"])
  })

  test("environment variables override the config file", t => {
    const prj = project(t, {
      "bedoc.json5": `{language: "lines", format: "csv", mock: "actions", input: ["src/one.txt"], output: "from-file"}`,
    })
    const {status, log} = bedoc(["--config", "bedoc.json5"], {cwd: prj.dir, env: {BEDOC_OUTPUT: "from-env"}})

    assert.equal(status, 0, log)
    assert.deepEqual(readdirSync(join(prj.dir, "from-env")), ["one.csv"])
    assert.ok(!existsSync(join(prj.dir, "from-file")))
  })

  test("BEDOC_SUB selects a profile", t => {
    const prj = project(t, {
      "bedoc.json5": `{
        language: "lines", format: "csv", mock: "actions", input: ["src/one.txt"], output: "out",
        sub: [{name: "tabs", output: "tabs"}],
      }`,
    })
    const {status, log} = bedoc(["--config", "bedoc.json5"], {cwd: prj.dir, env: {BEDOC_SUB: "tabs"}})

    assert.equal(status, 0, log)
    assert.deepEqual(readdirSync(join(prj.dir, "tabs")), ["one.csv"])
    assert.ok(!existsSync(prj.out))
  })

  test("the package.json bedoc section can pin a config file and profile", t => {
    const prj = project(t, {
      "bedoc.json5": `{
        language: "lines", format: "csv", mock: "actions", input: ["src/one.txt"], output: "out",
        sub: [{name: "tabs", output: "tabs"}],
      }`,
      "package.json": {name: "consumer", type: "module", bedoc: {config: "bedoc.json5", sub: "tabs"}},
    })
    const {status, log} = bedoc([], {cwd: prj.dir})

    assert.equal(status, 0, log)
    assert.deepEqual(readdirSync(join(prj.dir, "tabs")), ["one.csv"])
    assert.ok(!existsSync(prj.out))
  })

  test("an unknown --sub is an error", t => {
    const prj = project(t, {"bedoc.json5": `{language: "lines", input: ["src/*.txt"]}`})
    const {status, log} = bedoc(["--config", "bedoc.json5", "--sub", "ghost"], {cwd: prj.dir})

    assert.equal(status, 1)
    assert.match(log, /No such subconfiguration `ghost`/)
  })

  test("a missing --config file is an error", t => {
    const prj = project(t)
    const {status, log} = bedoc(["--config", "ghost.json5", "--input", "src/*.txt"], {cwd: prj.dir})

    assert.equal(status, 1)
    assert.match(log, /No such file/)
  })

  test("the bedoc section of the project's package.json supplies options", t => {
    const prj = project(t, {
      "package.json": {
        name: "consumer",
        bedoc: {language: "lines", format: "csv", mock: "actions", input: ["src/*.txt"], output: "out"},
      },
    })
    const {status, log} = bedoc([], {cwd: prj.dir})

    assert.equal(status, 0, log)
    assert.deepEqual(readdirSync(prj.out).sort(), ["one.csv", "two.csv"])
  })

  test("BEDOC_* environment variables supply options", t => {
    const prj = project(t)
    const {status, log} = bedoc(["--input", "src/one.txt", "--output", prj.out], {
      cwd: prj.dir,
      env: {BEDOC_LANGUAGE: "lines", BEDOC_FORMAT: "csv", BEDOC_MOCK: join(prj.dir, "actions")},
    })

    assert.equal(status, 0, log)
    assert.deepEqual(readdirSync(prj.out), ["one.csv"])
  })

  test("flags override environment variables", t => {
    const prj = project(t)
    const {status, stdout, log} = bedoc(["--input", "src/one.txt", "--output", prj.out, ...discover(prj)], {
      cwd: prj.dir,
      env: {BEDOC_LANGUAGE: "cobol"},
    })

    assert.equal(status, 0, log)
    assert.ok(!stdout.includes("No matching actions"))
    assert.deepEqual(readdirSync(prj.out), ["one.csv"])
  })
})

describe("bedoc discovery in node_modules", () => {
  /**
   * A project whose parser and formatter are installed packages. npm's global
   * prefix is pointed at an empty folder so nothing on this machine leaks in.
   *
   * @param {import("node:test").TestContext} t - The test context.
   * @param {Record<string, string|object>} [extra] - More files to write.
   * @returns {{dir: string, env: object}} The project.
   */
  function installed(t, extra = {}) {
    const dir = tempDir(t)

    writeFiles(dir, {
      "package.json": {name: "consumer", type: "module"},
      "src/one.txt": "alpha\nbeta",
      "node_modules/bedoc-lines-parser/package.json": {name: "bedoc-lines-parser", type: "module", bedoc: {actions: ["parser.js"]}},
      "node_modules/bedoc-lines-parser/parser.js": parserSource(),
      "node_modules/@scope/csv/package.json": {name: "@scope/csv", type: "module", bedoc: {actions: ["formatter.js"]}},
      "node_modules/@scope/csv/formatter.js": formatterSource(),
      "global/.keep": "",
      ...extra,
    })

    return {dir, env: {npm_config_prefix: join(dir, "global")}}
  }

  test("finds installed parser and formatter packages by language and format", t => {
    const {dir, env} = installed(t)
    const {status, log} = bedoc([
      "--input", "src/one.txt", "--output", "out", "--language", "lines", "--format", "csv",
    ], {cwd: dir, env})

    assert.equal(status, 0, log)
    assert.equal(read(join(dir, "out"), "one.csv"), "alpha,beta")
  })

  test("loads actions listed in the project's own bedoc section", t => {
    const {dir, env} = installed(t, {
      "package.json": {name: "consumer", type: "module", bedoc: {actions: ["local/tsv.js"]}},
      "local/tsv.js": formatterSource({format: "tsv", extension: "tsv"}),
    })
    const {status, log} = bedoc([
      "--input", "src/one.txt", "--output", "out", "--language", "lines", "--format", "tsv",
    ], {cwd: dir, env})

    assert.equal(status, 0, log)
    assert.deepEqual(readdirSync(join(dir, "out")), ["one.tsv"])
  })
})

describe("bedoc inside an action package", () => {
  // Someone developing a parser or formatter sits in the package's folder;
  // the actions its package.json exposes are discovered without installing.
  function actionPackage(t, files) {
    const dir = tempDir(t)

    writeFiles(dir, {"sample/one.txt": "alpha\nbeta", "global/.keep": "", ...files})

    return {dir, env: {npm_config_prefix: join(dir, "global")}}
  }

  test("a package exposing a parser and a formatter runs against itself", t => {
    const {dir, env} = actionPackage(t, {
      "package.json": {name: "bedoc-lines", type: "module", bedoc: {actions: ["parser.js", "formatter.js"]}},
      "parser.js": parserSource(),
      "formatter.js": formatterSource(),
    })
    const {status, log} = bedoc([
      "--input", "sample/one.txt", "--output", "out", "--language", "lines", "--format", "csv",
    ], {cwd: dir, env})

    assert.equal(status, 0, log)
    assert.equal(read(join(dir, "out"), "one.csv"), "alpha,beta")
  })

  test("a parser package pairs its own parser with an installed formatter", t => {
    const {dir, env} = actionPackage(t, {
      "package.json": {name: "bedoc-lines-parser", type: "module", bedoc: {actions: ["parser.js"]}},
      "parser.js": parserSource(),
      "node_modules/bedoc-csv/package.json": {name: "bedoc-csv", type: "module", bedoc: {actions: ["formatter.js"]}},
      "node_modules/bedoc-csv/formatter.js": formatterSource(),
    })
    const {status, log} = bedoc([
      "--input", "sample/one.txt", "--output", "out", "--language", "lines", "--format", "csv",
    ], {cwd: dir, env})

    assert.equal(status, 0, log)
    assert.deepEqual(readdirSync(join(dir, "out")), ["one.csv"])
  })

  test("options in the same bedoc section still apply", t => {
    const {dir, env} = actionPackage(t, {
      "package.json": {
        name: "bedoc-lines",
        type: "module",
        bedoc: {
          actions: ["parser.js", "formatter.js"],
          language: "lines", format: "csv", input: ["sample/*.txt"], output: "out",
        },
      },
      "parser.js": parserSource(),
      "formatter.js": formatterSource(),
    })
    const {status, log} = bedoc([], {cwd: dir, env})

    assert.equal(status, 0, log)
    assert.deepEqual(readdirSync(join(dir, "out")), ["one.csv"])
  })

  test("a listed action file that does not exist is skipped with a warning", t => {
    const {dir, env} = actionPackage(t, {
      "package.json": {name: "bedoc-lines", type: "module", bedoc: {actions: ["parser.js", "formatter.js", "typo.js"]}},
      "parser.js": parserSource(),
      "formatter.js": formatterSource(),
    })
    const {status, log} = bedoc([
      "--input", "sample/one.txt", "--output", "out", "--language", "lines", "--format", "csv",
    ], {cwd: dir, env})

    assert.equal(status, 0, log)
    assert.match(log, /Skipping action `typo\.js`: it is listed in `bedoc\.actions`/)
    assert.deepEqual(readdirSync(join(dir, "out")), ["one.csv"])
  })

  test("when the missing file was the one needed, the warning explains the miss", t => {
    const {dir, env} = actionPackage(t, {
      "package.json": {name: "bedoc-lines", type: "module", bedoc: {actions: ["parsr.js", "formatter.js"]}},
      "parser.js": parserSource(),
      "formatter.js": formatterSource(),
    })
    const {status, log} = bedoc([
      "--input", "sample/one.txt", "--language", "lines", "--format", "csv",
    ], {cwd: dir, env})

    assert.equal(status, 0)
    assert.match(log, /Skipping action `parsr\.js`/)
    assert.match(log, /No matching actions specified or discovered\./)
  })

  test("a broken installed package does not stop an unrelated run", t => {
    const {dir, env} = actionPackage(t, {
      "package.json": {name: "bedoc-lines", type: "module", bedoc: {actions: ["parser.js", "formatter.js"]}},
      "parser.js": parserSource(),
      "formatter.js": formatterSource(),
      "node_modules/bedoc-broken/package.json": {name: "bedoc-broken", type: "module", bedoc: {actions: ["gone.js"]}},
    })
    const {status, log} = bedoc([
      "--input", "sample/one.txt", "--output", "out", "--language", "lines", "--format", "csv",
    ], {cwd: dir, env})

    assert.equal(status, 0, log)
    assert.match(log, /Skipping action `gone\.js`/)
    assert.ok(log.includes("bedoc-broken"))
    assert.deepEqual(readdirSync(join(dir, "out")), ["one.csv"])
  })

  test("exposed actions are not used when a mock directory is given", t => {
    const {dir, env} = actionPackage(t, {
      "package.json": {name: "bedoc-lines", type: "module", bedoc: {actions: ["parser.js", "formatter.js"]}},
      "parser.js": parserSource(),
      "formatter.js": formatterSource(),
      "mock/.keep": "",
    })
    const {status, stdout} = bedoc([
      "--input", "sample/one.txt", "--language", "lines", "--format", "csv", "--mock", "mock",
    ], {cwd: dir, env})

    assert.equal(status, 0)
    assert.match(stdout, /No matching actions specified or discovered\./)
  })
})

describe("bedoc hooks", () => {
  test("--hooks applies Parse and Format hooks", t => {
    const prj = project(t, {"hooks.js": HOOKS_SOURCE})
    const {status, log} = bedoc([
      "--input", "src/two.txt", "--output", prj.out, "--hooks", "hooks.js", ...discover(prj),
    ], {cwd: prj.dir})

    assert.equal(status, 0, log)
    assert.equal(read(prj.out, "two.csv"), "gamma,from-parse-hook,from-format-hook")
  })

  test("the example wikitext hooks rewrite code fences", t => {
    const out = tempDir(t)
    const args = ["--input", join(EXAMPLES.lpc, "arrays.c"), "--output", out, ...lpcToMarkdown]

    assert.equal(bedoc(args).status, 0)

    const plain = read(out, "arrays.md")
    const {status, log} = bedoc([...args, "--hooks", join(EXAMPLES.hooks, "lpc-wikitext-hooks.js")])

    assert.equal(status, 0, log)

    const hooked = read(out, "arrays.md")

    assert.ok(plain.includes("```c"))
    assert.ok(!plain.includes("<syntaxhighlight"))
    assert.ok(hooked.includes("<syntaxhighlight lang=\"c\">"))
    assert.ok(!hooked.includes("```c"))
  })

  test("the example formatters report why a function failed", t => {
    const dir = tempDir(t)

    writeFiles(dir, {
      "hooks.js": "export class Format {\n" +
        "  before$formatFunction = () => {\n" +
        "    throw new Error(\"Deliberate hook failure\")\n" +
        "  }\n}\n",
    })

    const formatters = [
      EXAMPLES.markdownFormatter,
      EXAMPLES.wikitextFormatter,
      join(EXAMPLES.mock, "bedoc-markdown-formatter.js"),
    ]

    for(const formatter of formatters) {
      const {status, stderr} = bedoc([
        "--input", join(EXAMPLES.lpc, "base64.c"), "--output", join(dir, "out"),
        "--parser", EXAMPLES.lpcParser, "--formatter", formatter,
        "--hooks", join(dir, "hooks.js"),
      ])

      assert.equal(status, 1, formatter)
      assert.match(stderr, /Deliberate hook failure/, formatter)
      assert.match(stderr, /Formatting functions/, formatter)
    }
  })

  test("--hookTimeout bounds how long a hook may run", t => {
    const prj = project(t, {"hooks.js": SLOW_HOOKS_SOURCE})
    const args = ["--input", "src/two.txt", "--output", prj.out, "--hooks", "hooks.js", ...discover(prj)]

    const cut = bedoc([...args, "--hookTimeout", "50"], {cwd: prj.dir})

    assert.equal(cut.status, 1, cut.log)
    assert.match(cut.stderr, /exceeded timeout of 50ms/)
    assert.equal(existsSync(join(prj.out, "two.csv")), false)

    const allowed = bedoc([...args, "--hookTimeout", "5000"], {cwd: prj.dir})

    assert.equal(allowed.status, 0, allowed.log)
    assert.equal(read(prj.out, "two.csv"), "gamma,from-slow-hook")
  })

  test("hookTimeout is read from every source", t => {
    const prj = project(t, {
      "hooks.js": SLOW_HOOKS_SOURCE,
      "package.json": {name: "prj", bedoc: {hookTimeout: 50}},
    })
    const args = ["--input", "src/two.txt", "--output", prj.out, "--hooks", "hooks.js", ...discover(prj)]

    const fromProject = bedoc(args, {cwd: prj.dir})

    assert.equal(fromProject.status, 1, fromProject.log)
    assert.match(fromProject.stderr, /exceeded timeout of 50ms/)

    const fromEnvironment = bedoc(args, {cwd: prj.dir, env: {BEDOC_HOOKTIMEOUT: "5000"}})

    assert.equal(fromEnvironment.status, 0, fromEnvironment.log)
  })

  test("a missing hooks file warns and carries on", t => {
    const prj = project(t)
    const {status, log} = bedoc([
      "--input", "src/two.txt", "--output", prj.out, "--hooks", "ghost.js", ...discover(prj),
    ], {cwd: prj.dir})

    assert.equal(status, 0, log)
    assert.match(log, /File not found: .*ghost\.js/)
    assert.equal(read(prj.out, "two.csv"), "gamma")
  })

  test("a hooks file with no hook classes warns and carries on", t => {
    const prj = project(t, {"hooks.js": "export const nothing = true"})
    const {status, log} = bedoc([
      "--input", "src/two.txt", "--output", prj.out, "--hooks", "hooks.js", ...discover(prj),
    ], {cwd: prj.dir})

    assert.equal(status, 0, log)
    assert.match(log, /No hooks found in .*hooks\.js/)
    assert.equal(read(prj.out, "two.csv"), "gamma")
  })
})

describe("bedoc output and exit status", () => {
  test("--terse hides the per-stage lines", t => {
    const prj = project(t)
    const args = ["--input", "src/one.txt", "--output", prj.out, ...discover(prj)]
    const full = bedoc(args, {cwd: prj.dir})
    const terse = bedoc([...args, "--terse"], {cwd: prj.dir})

    assert.equal(terse.status, 0, terse.log)

    for(const stage of ["read", "parse", "validate", "format", "write"]) {
      assert.match(full.stdout, new RegExp(` ${stage}$`, "m"))
      assert.doesNotMatch(terse.stdout, new RegExp(` ${stage}$`, "m"))
    }

    assert.match(terse.stdout, /Input .*one\.txt/)
    assert.match(terse.stdout, /Output .*one\.csv/)
  })

  test("--debug with --debugLevel prints discovery detail", t => {
    const prj = project(t)
    const args = ["--input", "src/one.txt", "--output", prj.out, ...discover(prj)]
    const quiet = bedoc(args, {cwd: prj.dir})
    const loud = bedoc([...args, "--debug", "--debugLevel", "2"], {cwd: prj.dir})

    assert.equal(loud.status, 0, loud.log)
    assert.match(loud.log, /Discovering actions/)
    assert.doesNotMatch(quiet.log, /Discovering actions/)
  })

  test("--debugLevel alone stays quiet", t => {
    const prj = project(t)
    const {status, log} = bedoc([
      "--input", "src/one.txt", "--output", prj.out, "--debugLevel", "4", ...discover(prj),
    ], {cwd: prj.dir})

    assert.equal(status, 0, log)
    assert.doesNotMatch(log, /Discovering actions/)
  })

  test("a parser failure in one file fails the run but not the other files", t => {
    const prj = project(t, {"src/bad.txt": "THROW"})
    const {status, log} = bedoc(["--input", "src/*.txt", "--output", prj.out, ...discover(prj)], {cwd: prj.dir})

    assert.equal(status, 1, log)
    assert.match(log, /Error processing files/)
    assert.match(log, /Deliberate parser failure/)
    assert.deepEqual(readdirSync(prj.out).sort(), ["one.csv", "two.csv"])
  })

  test("parser output that breaks the contract fails the run", t => {
    const prj = project(t, {"src/bad.txt": "BAD"})
    const {status, log} = bedoc(["--input", "src/bad.txt", "--output", prj.out, ...discover(prj)], {cwd: prj.dir})

    assert.equal(status, 1, log)
    assert.match(log, /Contract validation failed/)
  })

  test("every failing file is reported", t => {
    const prj = project(t, {"src/bad1.txt": "THROW", "src/bad2.txt": "FAIL"})
    const {status, log} = bedoc(["--input", "src/bad*.txt", "--output", prj.out, ...discover(prj)], {cwd: prj.dir})

    assert.equal(status, 1, log)
    assert.match(log, /Deliberate parser failure/)
    assert.match(log, /Deliberate formatter failure/)
  })

  test("warnings and successes together still exit 0", t => {
    const prj = project(t, {"src/empty.txt": "EMPTY"})
    const {status, log} = bedoc(["--input", "src/*.txt", "--output", prj.out, ...discover(prj)], {cwd: prj.dir})

    assert.equal(status, 0, log)
    assert.match(log, /No output content for .*empty\.txt/)
    assert.deepEqual(readdirSync(prj.out).sort(), ["one.csv", "two.csv"])
  })

  test("a startup failure leaves the alternate screen on an interactive terminal", t => {
    const prj = project(t)
    const {status, stdout} = bedoc(["--input", "nope/*.txt", ...discover(prj)], {cwd: prj.dir, tty: true})

    assert.equal(status, 1)
    assert.ok(stdout.includes("\x1b[?1049l"))
  })

  test("a failure before the alternate screen is entered does not leave it", t => {
    const prj = project(t)
    const {status, stdout} = bedoc(
      ["--input", "src/one.txt", "--language", "lines", "--format", "csv", "--mock", "nowhere"],
      {cwd: prj.dir, tty: true},
    )

    assert.equal(status, 1)
    assert.ok(!stdout.includes("\x1b[?1049"))
  })

  test("an interactive run enters and leaves the alternate screen", t => {
    const prj = project(t)
    const {status, stdout, log} = bedoc(
      ["--input", "src/one.txt", "--output", prj.out, ...discover(prj)],
      {cwd: prj.dir, tty: true},
    )

    assert.equal(status, 0, log)
    assert.ok(stdout.indexOf("\x1b[?1049h") > -1)
    assert.ok(stdout.indexOf("\x1b[?1049l") > stdout.indexOf("\x1b[?1049h"))
  })
})

describe("bedoc standard streams", () => {
  /** A project whose own configuration describes the run over all its files. */
  const configured = t => project(t, {
    "package.json": {
      name: "consumer",
      type: "module",
      bedoc: {input: "src/*.txt", output: "out", language: "lines", format: "csv", mock: "actions"},
    },
  })

  test("--stdin with --stdout is a filter: the result and nothing else", t => {
    const prj = project(t)
    const {status, stdout, stderr} = bedoc(
      ["--stdin", "--stdout", ...discover(prj)], {cwd: prj.dir, input: "alpha\nbeta\n"},
    )

    assert.equal(status, 0, stderr)
    assert.equal(stdout, "alpha,beta")
    assert.equal(stderr, "")
    assert.ok(!existsSync(prj.out))
  })

  test("short flags work", t => {
    const prj = project(t)
    const {status, stdout, stderr} = bedoc(
      ["-I", "-O", "-l", "lines", "-f", "csv", "-m", join(prj.dir, "actions")], {cwd: prj.dir, input: "alpha\n"},
    )

    assert.equal(status, 0, stderr)
    assert.equal(stdout, "alpha")
  })

  test("--stdin with --output writes the named file and reports progress", t => {
    const prj = project(t)
    const target = join(prj.dir, "made", "piped.csv")
    const {status, stdout, log} = bedoc(
      ["--stdin", "--output", target, ...discover(prj)], {cwd: prj.dir, input: "alpha\nbeta\n"},
    )

    assert.equal(status, 0, log)
    assert.equal(readFileSync(target, "utf8"), "alpha,beta")
    assert.deepEqual(readdirSync(join(prj.dir, "made")), ["piped.csv"])
    assert.match(stdout, /Input <stdin>/)
    assert.match(stdout, /Output .*piped\.csv/)
  })

  test("--stdin with an --output that is a directory is an error", t => {
    const prj = project(t)
    const {status, log} = bedoc(
      ["--stdin", "--output", join(prj.dir, "src"), ...discover(prj)], {cwd: prj.dir, input: "alpha\n"},
    )

    assert.equal(status, 1, log)
    assert.match(log, /Option `output` names a file when `stdin` is set/)
    assert.deepEqual(readdirSync(join(prj.dir, "src")).sort(), ["one.txt", "two.txt"])
  })

  test("--stdout glues every result together, in the order given, adding nothing", t => {
    const prj = project(t)
    const forward = bedoc(["--input", "src/one.txt,src/two.txt", "--stdout", ...discover(prj)], {cwd: prj.dir})
    const backward = bedoc(["--input", "src/two.txt,src/one.txt", "--stdout", ...discover(prj)], {cwd: prj.dir})

    assert.equal(forward.status, 0, forward.log)
    assert.equal(forward.stdout, "alpha,betagamma")
    assert.equal(forward.stderr, "")
    assert.equal(backward.stdout, "gammaalpha,beta")
    assert.ok(!existsSync(prj.out))
  })

  test("--stdout gives the same text the files would hold", t => {
    const prj = project(t)
    const args = ["--input", "src/one.txt,src/two.txt", ...discover(prj)]
    const {stdout} = bedoc([...args, "--stdout"], {cwd: prj.dir})

    bedoc([...args, "--output", prj.out], {cwd: prj.dir})

    assert.equal(stdout, read(prj.out, "one.csv") + read(prj.out, "two.csv"))
  })

  test("one failing file withholds the whole result and fails the run", t => {
    const prj = project(t, {"src/bad.txt": "THROW"})
    const {status, stdout, stderr} = bedoc(["--input", "src/*.txt", "--stdout", ...discover(prj)], {cwd: prj.dir})

    assert.equal(status, 1, stderr)
    assert.equal(stdout, "")
    assert.match(stderr, /Error processing files/)
    assert.match(stderr, /Deliberate parser failure/)
  })

  test("a failure reading from --stdin fails the run", t => {
    const prj = project(t)
    const {status, stdout, stderr} = bedoc(
      ["--stdin", "--stdout", ...discover(prj)], {cwd: prj.dir, input: "alpha\nTHROW\n"},
    )

    assert.equal(status, 1, stderr)
    assert.equal(stdout, "")
    assert.match(stderr, /Deliberate parser failure/)
  })

  test("a contract violation fails the run with standard output left empty", t => {
    const prj = project(t)
    const {status, stdout, stderr} = bedoc(
      ["--stdin", "--stdout", ...discover(prj)], {cwd: prj.dir, input: "alpha\nBAD\n"},
    )

    assert.equal(status, 1, stderr)
    assert.equal(stdout, "")
    assert.match(stderr, /Contract validation failed/)
  })

  test("a result with no content exits 0, with the warning kept off standard output", t => {
    const prj = project(t)
    const {status, stdout, stderr} = bedoc(
      ["--stdin", "--stdout", ...discover(prj)], {cwd: prj.dir, input: "EMPTY\n"},
    )

    assert.equal(status, 0, stderr)
    assert.equal(stdout, "")
    assert.match(stderr, /No output content for <stdin>/)
  })

  test("no matching action under --stdout fails, and says so on standard error", t => {
    const prj = project(t)
    const {status, stdout, stderr} = bedoc(
      ["--stdin", "--stdout", "--language", "cobol", "--format", "csv", "--mock", join(prj.dir, "actions")],
      {cwd: prj.dir, input: "alpha\n"},
    )

    assert.equal(status, 1)
    assert.equal(stdout, "")
    assert.match(stderr, /No matching actions specified or discovered/)
  })

  test("--debug adds nothing to standard output under --stdout", t => {
    const prj = project(t)
    const {status, stdout, stderr} = bedoc(
      ["--stdin", "--stdout", "--debug", "--debugLevel", "4", ...discover(prj)],
      {cwd: prj.dir, input: "alpha\n"},
    )

    assert.equal(status, 0, stderr)
    assert.equal(stdout, "alpha")
  })

  test("an interactive terminal gets the result alone under --stdout", t => {
    const prj = project(t)
    const {status, stdout, stderr} = bedoc(
      ["--stdin", "--stdout", ...discover(prj)], {cwd: prj.dir, input: "alpha\n", tty: true},
    )

    assert.equal(status, 0, stderr)
    assert.equal(stdout, "alpha")
  })

  test("a failure before any file is read leaves an interactive standard output empty", t => {
    const prj = project(t)
    const {status, stdout, stderr} = bedoc(
      ["--stdin", "--stdout", "--language", "lines", "--format", "csv", "--mock", "nowhere"],
      {cwd: prj.dir, input: "alpha\n", tty: true},
    )

    assert.equal(status, 1, stderr)
    assert.equal(stdout, "")
    assert.match(stderr, /Mock directory .* does not exist/)
  })

  test("a stream switched off on the command line keeps the project's files", t => {
    const prj = project(t, {
      "package.json": {name: "prj", bedoc: {input: ["src/*.txt"], output: "out"}},
    })
    const {status, stdout, stderr} = bedoc(
      ["--stdin", "false", "--stdout", "false", ...discover(prj)],
      {cwd: prj.dir, env: {BEDOC_STDIN: "true", BEDOC_STDOUT: "true"}},
    )

    assert.equal(status, 0, stderr)
    assert.match(stdout, /Output out[\\/]one\.csv/)
    assert.equal(read(prj.out, "one.csv"), "alpha,beta")
    assert.equal(read(prj.out, "two.csv"), "gamma")
  })

  const clashes = {
    stdin: ["input", ["--input", "src/one.txt", "--stdin"]],
    stdout: ["output", ["--input", "src/one.txt", "--output", "out", "--stdout"]],
  }

  for(const [stream, [option, args]] of Object.entries(clashes)) {
    test(`--${stream} and --${option} are mutually exclusive`, t => {
      const prj = project(t)
      const {status, stdout, stderr} = bedoc([...args, ...discover(prj)], {cwd: prj.dir, input: "alpha\n"})

      assert.equal(status, 1, stderr)
      assert.equal(stdout, "")
      assert.match(stderr, new RegExp(`Options \`${option}\` and \`${stream}\` are mutually exclusive`))
      assert.ok(!existsSync(prj.out))
    })
  }

  test("the streams take over from a project's own input and output, quietly", t => {
    const prj = configured(t)
    const {status, stdout, stderr} = bedoc(["--stdin", "--stdout"], {cwd: prj.dir, input: "delta\n"})

    assert.equal(status, 0, stderr)
    assert.equal(stdout, "delta")
    assert.equal(stderr, "")
    assert.ok(!existsSync(prj.out))
  })

  test("the project's own run is unchanged beside them", t => {
    const prj = configured(t)
    const {status, log} = bedoc([], {cwd: prj.dir})

    assert.equal(status, 0, log)
    assert.deepEqual(readdirSync(prj.out).sort(), ["one.csv", "two.csv"])
  })

  test("--stdin alone, in a project whose output folder exists, is an error", t => {
    const prj = configured(t)

    bedoc([], {cwd: prj.dir})

    const {status, log} = bedoc(["--stdin"], {cwd: prj.dir, input: "delta\n"})

    assert.equal(status, 1, log)
    assert.match(log, /Option `output` names a file when `stdin` is set/)
    assert.deepEqual(readdirSync(prj.out).sort(), ["one.csv", "two.csv"])
  })

  test("BEDOC_STDIN and BEDOC_STDOUT switch the streams on", t => {
    const prj = project(t)
    const {status, stdout, stderr} = bedoc(
      discover(prj), {cwd: prj.dir, input: "alpha\n", env: {BEDOC_STDIN: "true", BEDOC_STDOUT: "true"}},
    )

    assert.equal(status, 0, stderr)
    assert.equal(stdout, "alpha")
  })
})
