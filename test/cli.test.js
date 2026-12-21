import assert from "node:assert/strict"
import {spawnSync} from "node:child_process"
import {copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync} from "node:fs"
import {tmpdir} from "node:os"
import {join} from "node:path"
import process from "node:process"
import {test} from "node:test"

function runCLI(t, {ci=false, tty=false, files=["arrays", "base64"], args=[]} = {}) {
  const dir = mkdtempSync(join(tmpdir(), "bedoc-"))
  t.after(() => rmSync(dir, {recursive: true, force: true}))

  for(const file of files)
    copyFileSync(`examples/source/lpc/${file}.c`, join(dir, `${file}.c`))

  const env = {...process.env, NO_COLOR: "1"}
  delete env.FORCE_COLOR
  delete env.CI
  if(ci)
    env.CI = "true"

  // Keep stdout captured while exercising Toolkit's real interactivity check.
  const preload = tty ? ["--import", "data:text/javascript,process.stdout.isTTY=true"] : []
  const result = spawnSync(process.execPath, [
    ...preload, "src/cli.js", "--config", "examples/config-explicit.json5",
    "--input", join(dir, "*.c"), "--output", dir, ...args,
  ], {env, encoding: "utf8", timeout: 15000})

  assert.ifError(result.error)
  return {...result, dir, log: result.stdout + result.stderr}
}

for(const options of [{ci: true, tty: true}, {ci: false, tty: false}]) {
  test(`${options.ci ? "CI" : "redirected stdout"} prints one complete summary`, t => {
    const {status, stdout, dir, log} = runCLI(t, options)
    assert.equal(status, 0, log)
    assert.ok(!stdout.includes("\x1b[?1049"))
    for(const name of ["arrays", "base64"]) {
      for(const file of [`${name}.c`, `${name}.md`]) {
        const lines = stdout.split("\n").filter(line => line.includes(file))
        assert.equal(lines.length, 1, log)
        assert.match(lines[0], /\(.+ bytes\)/)
      }

      assert.ok(readFileSync(join(dir, `${name}.md`), "utf8").length > 0)
    }
  })
}

test("interactive terminals redraw progress", t => {
  const {status, stdout, log} = runCLI(t, {tty: true})
  assert.equal(status, 0, log)
  assert.ok(stdout.match(/arrays\.c/g)?.length > 1, log)
})

test("warnings alone succeed", t => {
  const {status, log} = runCLI(t, {files: ["empty"]})
  assert.equal(status, 0, log)
  assert.match(log, /No output content for .*empty\.c/)
})

test("a formatter error fails the build even when another file succeeds", t => {
  const {status, log, dir} = runCLI(t, {args: ["--formatter", "test/fixtures/failing-formatter.js"]})
  assert.equal(status, 1, log)
  assert.match(log, /Error processing files/)
  assert.match(log, /Deliberate formatter failure/)
  assert.deepEqual(readdirSync(dir).filter(file => file.endsWith(".md")), ["arrays.md"])
})
