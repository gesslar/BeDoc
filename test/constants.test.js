import {DirectoryObject, FileObject} from "@gesslar/toolkit"
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {join} from "node:path"
import {describe, test} from "node:test"

import Action from "../src/Action.js"
import {ConfigurationParameters, ConfigurationPriorityKeys} from "../src/ConfigurationParameters.js"
import Environment from "../src/Environment.js"
import Schema from "../src/Schema.js"
import {loadValidator, ROOT} from "./helpers.js"

describe("Action", () => {
  test("names the two action types", () => {
    assert.deepEqual([...Action.actionTypes], ["parser", "formatter"])
  })

  test("has meta requirements for every action type", () => {
    for(const type of Action.actionTypes) {
      const requirements = Action.actionMetaRequirements[type]

      assert.ok(Array.isArray(requirements), type)
      assert.deepEqual(requirements[0], {kind: type})
    }

    assert.equal(Action.actionMetaRequirements.parser[1], "input")
    assert.equal(Action.actionMetaRequirements.formatter[1], "format")
  })

  test("is deeply frozen", () => {
    assert.ok(Object.isFrozen(Action))
    assert.ok(Object.isFrozen(Action.actionTypes))
    assert.ok(Object.isFrozen(Action.actionMetaRequirements.parser))
    assert.throws(() => Action.actionTypes.push("linter"), TypeError)
  })
})

describe("Environment", () => {
  test("lists the supported environments", () => {
    assert.deepEqual({...Environment}, {
      NPM: "npm",
      ACTION: "action",
      CLI: "cli",
    })
  })

  test("is frozen", () => {
    assert.ok(Object.isFrozen(Environment))
    assert.throws(() => {
      Environment.CLI = "nope"
    }, TypeError)
  })
})

describe("Schema", () => {
  test("points at a schema file that ships with the package", async() => {
    const file = new FileObject(Schema.local, new DirectoryObject(ROOT))

    assert.ok(await file.exists, file.path)
    assert.equal(JSON.parse(readFileSync(join(ROOT, Schema.local), "utf8")).title, "BeDoc Action Schema")
  })

  test("the bundled schema identifies itself by the published URL", () => {
    const schema = JSON.parse(readFileSync(join(ROOT, Schema.local), "utf8"))

    assert.equal(schema.$id, Schema.url)
  })

  test("has a remote schema URL", () => {
    assert.match(Schema.url, /^https:\/\/schema\.gesslar\.dev\//)
  })

  test("is frozen", () => {
    assert.ok(Object.isFrozen(Schema))
  })
})

describe("the action schema", () => {
  const object = {type: "object"}

  test("accepts terms with exactly one of provides/accepts", async() => {
    const validate = await loadValidator()

    assert.equal(validate({provides: object}), true)
    assert.equal(validate({accepts: object}), true)
  })

  test("rejects terms with both, neither, or a non-object root", async() => {
    const validate = await loadValidator()

    assert.equal(validate({provides: object, accepts: object}), false)
    assert.equal(validate({}), false)
    assert.equal(validate({provides: {type: "array"}}), false)
    assert.equal(validate({accepts: {}}), false)
  })
})

describe("ConfigurationParameters", () => {
  const entries = Object.entries(ConfigurationParameters)

  test("declares every documented option", () => {
    assert.deepEqual(Object.keys(ConfigurationParameters).sort(), [
      "config", "debug", "debugLevel", "exclude", "format", "formatter",
      "hookTimeout", "hooks", "input", "language", "maxConcurrent", "mock",
      "output", "parser", "stdin", "stdout", "sub", "terse",
    ])
  })

  test("every option has a type, a description and a one-letter short flag", () => {
    for(const [key, param] of entries) {
      assert.ok(param.type, `${key} type`)
      assert.equal(typeof param.description, "string", `${key} description`)
      assert.match(param.short, /^[a-zA-Z]$/, `${key} short`)
    }
  })

  test("short flags are unique and leave -v and -h for commander", () => {
    const shorts = entries.map(([, param]) => param.short)

    assert.equal(new Set(shorts).size, shorts.length)
    assert.ok(!shorts.includes("v"))
    assert.ok(!shorts.includes("h"))
  })

  test("only input is required", () => {
    const required = entries.filter(([, param]) => param.required).map(([key]) => key)

    assert.deepEqual(required, ["input"])
  })

  test("exclusive options point at each other", () => {
    const pairs = entries.filter(([, param]) => param.exclusiveOf)

    assert.deepEqual(pairs.map(([key]) => key).sort(), [
      "format", "formatter", "input", "language", "output", "parser", "stdin", "stdout",
    ])

    for(const [key, param] of pairs)
      assert.equal(ConfigurationParameters[param.exclusiveOf].exclusiveOf, key)
  })

  test("path options declare a file or directory that must exist", () => {
    const paths = Object.fromEntries(
      entries.filter(([, param]) => param.path).map(([key, param]) => [key, param.path.type]),
    )

    assert.deepEqual(paths, {
      input: "file",
      hooks: "file",
      output: "directory",
      parser: "file",
      formatter: "file",
      mock: "directory",
      config: "file",
    })

    for(const [, param] of entries.filter(([, param]) => param.path))
      assert.equal(param.path.mustExist, true)
  })

  test("defaults", () => {
    const defaults = Object.fromEntries(
      entries.filter(([, param]) => param.default !== undefined).map(([key, param]) => [key, param.default]),
    )

    assert.deepEqual(defaults, {
      maxConcurrent: 10,
      hookTimeout: 5000,
      debug: false,
      debugLevel: 0,
      terse: false,
      stdin: false,
      stdout: false,
    })
  })

  test("output names a file when stdin is set", () => {
    assert.deepEqual(ConfigurationParameters.output.path.with, {stdin: {type: "file"}})
  })

  test("only the stream switches override quietly", () => {
    const quiet = entries.filter(([, param]) => param.quietOverride).map(([key]) => key)

    assert.deepEqual(quiet, ["stdin", "stdout"])
  })

  test("priority keys are real options", () => {
    assert.deepEqual([...ConfigurationPriorityKeys], ["exclude", "input"])

    for(const key of ConfigurationPriorityKeys)
      assert.ok(ConfigurationParameters[key], key)
  })

  test("is frozen", () => {
    assert.ok(Object.isFrozen(ConfigurationParameters))
    assert.ok(Object.isFrozen(ConfigurationParameters.input))
    assert.ok(Object.isFrozen(ConfigurationPriorityKeys))
  })
})
