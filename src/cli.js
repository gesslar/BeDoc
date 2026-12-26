#!/usr/bin/env node

import {Schemer} from "@gesslar/negotiator"
import {Data, DirectoryObject, FileObject, Glog, Sass, Tantrum, Term} from "@gesslar/toolkit"
import {program} from "commander"
import process from "node:process"
import url from "node:url"

import BeDoc from "./BeDoc.js"
import {ConfigurationParameters} from "./ConfigurationParameters.js"
import Environment from "./Environment.js"
import Schema from "./Schema.js"
import CLIOutput from "./CLIOutput.js"

// Main entry point
void (async() => {
  // Whether the terminal is showing the alternate screen, which must be left
  // again however the run ends, and only then.
  let onAltScreen = false

  try {
    const glog = new Glog()
      .withName("BeDoc")
      .withStackTrace()
      .noDisplayName()

    // Get package info
    const thisPath = new DirectoryObject(url.fileURLToPath(new url.URL("..", import.meta.url)))
    const pkgJsonFile = new FileObject("package.json", thisPath)
    const pkgJson = await pkgJsonFile.loadData()

    // Setup program
    program
      .name(pkgJson.name)
      .description(pkgJson.description)

    // Build CLI
    for(const [name, parameter] of Object.entries(ConfigurationParameters)) {
      let arg = parameter.short
        ? `-${parameter.short}, --${name}`
        : `--${name}`

      const param = parameter.param ? parameter.param : name

      if(param)
        arg += parameter.required ? ` <${param}>` : ` [${param}]`

      const description = `${parameter.description} (${parameter.type})`
      const defaultValue = parameter.default

      program.option(arg, description, defaultValue)

      // Commander quietly keeps the last value of a repeated option; say so
      // instead, since the earlier values would otherwise vanish.
      let given = false

      program.on(`option:${name}`, () => {
        if(given) {
          const hint = name === "input" || name === "exclude"
            ? "; separate several patterns with commas"
            : ""

          program.error(`error: option '--${name}' may only be given once${hint}`)
        }

        given = true
      })
    }

    // Add version option last
    program.version(
      pkgJson.version,
      "-v, --version",
      "Output the version number",
    )
    program.helpOption("-h, --help", "Output usage information")
    program.parse()

    // Get options
    const options = program.opts()

    const sources = program._optionValueSources
    const optionsWithSources = {}

    for(const [key, value] of Object.entries(options)) {
      const element = {
        value,
        source: sources[key],
      }

      optionsWithSources[key] = element
    }

    // Resolve and validate configuration up front, before constructing
    // anything that depends on it. Everything downstream — CLIOutput, BeDoc,
    // the logger — consumes this single validated config object.
    const prjPath = new DirectoryObject()
    const prjPkJsonFile = new FileObject("package.json", prjPath)
    // A package.json is optional; BeDoc only reads its `bedoc` section.
    const prjPkjJson = await prjPkJsonFile.exists
      ? await prjPkJsonFile.loadData()
      : null
    const pkjBedoc = prjPkjJson?.bedoc ?? {}

    const config = await BeDoc.resolveConfig({
      options: {
        ...optionsWithSources,
        basePath: prjPath,
        project: pkjBedoc,
      },
      source: Environment.CLI,
    })

    const cliOutput = new CLIOutput({config})

    const validateBeDocSchema = await loadSchemaValidator(thisPath)

    const bedoc = await BeDoc
      .new({
        config,
        glog,
        validateBeDocSchema,
        cliOutput,
      })

    if(!(bedoc instanceof BeDoc)) {
      if(Data.isPlainObject(bedoc)) {
        // With `stdout` a caller is waiting on a result, so having none to
        // give is a failure, reported away from the result stream.
        if(config.stdout) {
          Term.error(bedoc.message)
          process.exit(1)
        }

        Term.info(bedoc.message)
        process.exit(0)
      }
    }

    // Standard output is the result's alone under `stdout`.
    if(Term.isInteractive && !config.stdout) {
      Term.altScreen()
      onAltScreen = true
    }

    const result = await bedoc.processFiles()

    if(onAltScreen) {
      Term.mainScreen()
      onAltScreen = false
    }

    cliOutput.render(false)

    const errored = result.errored
    const warned = result.warned

    if(warned?.length > 0)
      warned.forEach(w => glog.warn(w.warning))

    if(errored?.length > 0) {
      const errors = errored.map(e => e.error)
      Tantrum.new("Error processing files", errors).report(true)
      process.exitCode = 1
    }
  } catch(error) {
    if(onAltScreen)
      Term.mainScreen()

    Sass.new("Starting BeDoc", error).report(true)

    process.exit(1)
  }

  /**
   * Load the BeDoc action schema and return a validator function.
   *
   * @returns {Promise<Function>} AJV validator function
   */
  async function loadSchemaValidator(pkgPath) {
    const schemaFile = new FileObject(Schema.local, pkgPath)
    if(!(await schemaFile.exists))
      throw Sass.new(`Missing schema at ${schemaFile.path}`)

    return await Schemer.fromFile(schemaFile)
  }
})()
