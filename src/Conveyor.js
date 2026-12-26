import {ActionBuilder, ActionHooks, ActionRunner, ACTIVITY} from "@gesslar/actioneer"
import {DirectoryObject, FileObject, Notify, Sass} from "@gesslar/toolkit"

import {ConfigurationParameters} from "./ConfigurationParameters.js"

/**
 * @import {CLIOutput} from "./CLIOutput.js"
 * @import {Contract} from "@gesslar/negotiator"
 */

const {IF} = ACTIVITY

export default class Conveyor {
  #parser
  #formatter
  /** An instance of CLIOutput @type {CLIOutput} */
  #cli

  /**
   * Where results are written: a directory collects one file per source, a
   * file is the destination itself.
   *
   * @type {DirectoryObject|FileObject}
   */
  #output

  /** When true, results are handed back for standard output, not written. */
  #stdout

  /** @type {Contract} */
  #contract

  #hooks

  /** How long one hook may run, in milliseconds. */
  #hookTimeout

  #basePath

  /**
   * Builds a conveyor for one parser and formatter pair. Only the two
   * actions and their contract are needed; everything else has a default.
   *
   * @param {object} args - The conveyor's parts.
   * @param {DirectoryObject} [args.basePath] - The project base path.
   * @param {Function} args.parser - The parser action class.
   * @param {Function} args.formatter - The formatter action class.
   * @param {{Parse?: Function, Format?: Function}} [args.hooks] - The hook
   *   classes, by the kind of action they attach to.
   * @param {number} [args.hookTimeout] - How long one hook may run, in
   *   milliseconds. The `hookTimeout` option's default when left out.
   * @param {Contract} args.contract - The contract the two actions agreed.
   * @param {DirectoryObject|FileObject} [args.output] - Where results are
   *   written; nothing is written without it.
   * @param {boolean} [args.stdout] - Hand results back for standard output
   *   in place of writing them.
   * @param {object} [args.cli] - The CLI output instance.
   */
  constructor({
    basePath,
    parser,
    formatter,
    hooks,
    hookTimeout,
    contract,
    output,
    stdout,
    cli
  }) {
    this.#basePath = basePath
    this.#parser = parser
    this.#formatter = formatter
    this.#hooks = hooks
    this.#hookTimeout =
      hookTimeout ?? ConfigurationParameters.hookTimeout.default
    this.#contract = contract
    this.#output = output
    this.#stdout = Boolean(stdout)
    this.#cli = cli
  }

  /**
   * Emits a pipeline stage transition for a file.
   *
   * @param {FileObject} file - The file the stage pertains to.
   * @param {string} stage - The stage name (read|parse|validate|format|write).
   * @param {string} state - The new state (active|done|warning|error).
   */
  #emitStage = (file, stage, state) =>
    Notify.emit("update-data", {file, message: {kind: "stage", stage, state}})

  /**
   * Defines the per-file processing pipeline.
   *
   * @param {ActionBuilder} builder - The Actioneer builder instance.
   */
  setup(builder) {
    builder
      .do("read", this.#readFile)
      .do("parse", this.#parseFile)
      .do("validate", this.#validateContracts)
      .do("format", this.#formatFile)
      .do("write", IF, this.#shouldWrite, this.#writeOutput)
  }

  /**
   * Processes files through the parser→formatter pipeline with concurrency.
   *
   * Bound for standard output, nothing is written here: each succeeded entry
   * carries its `content` instead, in the order the files were given.
   *
   * @param {Array<FileObject>} files - List of files to process.
   * @param {number} [maxConcurrent] - Maximum number of files to process at a time.
   * @returns {Promise<object>} - Resolves with {succeeded, errored, warned}.
   */
  async convey(files, maxConcurrent = 10) {
    const builder = new ActionBuilder(this)
    const runner = new ActionRunner(builder)
      .addSetup(async() => {
        const folder = this.#output instanceof FileObject
          ? this.#output.parent
          : this.#output

        if(folder && !await folder.exists)
          await folder.assureExists({recursive: true})
      })

    const contexts = files.map(file => ({
      file,
      output: this.#destination(file),
    }))

    Notify.emit("conveyor-start", contexts)

    const settled = await runner.pipe(contexts, maxConcurrent)

    return this.#categorize(settled, files)
  }

  /**
   * Works out where a file's result goes.
   *
   * @param {FileObject} file - The source file.
   * @returns {FileObject|null} The destination; null when the result is
   *   bound for standard output.
   */
  #destination(file) {
    if(this.#stdout)
      return null

    if(this.#output instanceof FileObject)
      return this.#output

    const extension = this.#formatter.meta.extension ?? "txt"

    return new FileObject(`${file.module}.${extension}`, this.#output)
  }

  /**
   * Builds the hooks for one action over one file, bounded by the configured
   * timeout. Handing Actioneer a bare hooks object would leave it to apply
   * its own default instead.
   *
   * @param {"Parse"|"Format"} kind - Which hooks class to use.
   * @returns {ActionHooks|null} The hooks; null when none were given.
   */
  #hooksFor(kind) {
    const Hooks = this.#hooks?.[kind]

    if(!Hooks)
      return null

    return new ActionHooks({
      actionKind: kind,
      hooks: new Hooks(),
      hookTimeout: this.#hookTimeout,
      debug: () => {},
    })
  }

  // -- Pipeline activities --------------------------------------------------

  #readFile = async ctx => {
    try {
      this.#emitStage(ctx.file, "read", "active")

      const content = await ctx.file.read()

      Notify.emit("update-data", {file: ctx.file, message: {kind: "input-size", value: Buffer.byteLength(content)}})
      this.#emitStage(ctx.file, "read", "done")

      return {...ctx, content}
    } catch(error) {
      this.#emitStage(ctx.file, "read", "error")

      return {...ctx, status: "error", error: Sass.new(`Reading file ${ctx.file}`, error)}
    }
  }

  #parseFile = async ctx => {
    if(ctx.error)
      return ctx

    try {
      this.#emitStage(ctx.file, "parse", "active")

      const {content} = ctx
      const builder = new ActionBuilder(new this.#parser())
      const hooks = this.#hooksFor("Parse")

      if(hooks)
        builder.withHooks(hooks)

      const runner = new ActionRunner(builder)
      const result = await runner.run(content)

      this.#emitStage(ctx.file, "parse", "done")

      return Object.assign(ctx, {...result})
    } catch(error) {
      this.#emitStage(ctx.file, "parse", "error")

      return {...ctx, status: "error", error: Sass.new(`Parsing file ${ctx.file}`, error)}
    }
  }

  #validateContracts = ctx => {
    if(ctx.error)
      return ctx

    try {
      this.#emitStage(ctx.file, "validate", "active")

      this.#contract.validate(ctx)

      this.#emitStage(ctx.file, "validate", "done")
    } catch(err) {
      if(err) {
        this.#emitStage(ctx.file, "validate", "error")

        throw Sass.new(`Parser validation for ${ctx.file.path}`, err)
      }
    }

    return ctx
  }

  #formatFile = async ctx => {
    if(ctx.error)
      return ctx

    this.#emitStage(ctx.file, "format", "active")

    const {functions} = ctx
    const builder = new ActionBuilder(new this.#formatter())
    const hooks = this.#hooksFor("Format")

    if(hooks)
      builder.withHooks(hooks)

    const runner = new ActionRunner(builder)
    const formatResult = await runner.run(functions)

    this.#emitStage(ctx.file, "format", "done")

    return Object.assign(ctx, {formatResult})
  }

  #shouldWrite = ctx => {
    if(ctx.error)
      return ctx

    const result = (this.#stdout || this.#output != null) && ctx?.formatResult

    if(result)
      return result

    Object.assign(ctx, {status: "warning", warning: `No output content for ${ctx.file.path}`})

    Notify.emit("update-data", {file: ctx.file, message: {kind: "output-size", value: 0}})
    this.#emitStage(ctx.file, "write", "warning")

    return false
  }

  #writeOutput = async ctx => {
    if(ctx.error)
      return ctx

    try {
      this.#emitStage(ctx.file, "write", "active")

      const {formatResult: content, output} = ctx

      // Standard output is written once every file has settled, so that
      // it is either the whole result or nothing.
      if(!this.#stdout)
        await output.write(content)

      Notify.emit("update-data", {file: ctx.file, message: {kind: "output-size", value: Buffer.byteLength(content)}})
      this.#emitStage(ctx.file, "write", "done")

      return {...ctx, status: "success", output}
    } catch(error) {
      this.#emitStage(ctx.file, "write", "error")

      return {...ctx, status: "error", error: Sass.new(`Writing file ${ctx.file}`, error)}
    }
  }

  // -- Result categorization ------------------------------------------------

  #categorize(settled, files) {
    const succeeded = []
    const warned = []
    const errored = []

    for(let i = 0; i < settled.length; i++) {
      const entry = settled[i]
      const file = files[i]

      if(entry.status === "rejected") {
        errored.push({input: file, error: entry.reason})
        continue
      }

      const val = entry.value

      switch(val?.status) {
        case "success":
          succeeded.push(this.#stdout
            ? {input: file, output: val.output, content: val.formatResult}
            : {input: file, output: val.output})
          break
        case "warning":
          warned.push({input: file, warning: val.warning})
          break
        case "error":
          errored.push({input: file, error: val.error})
          break
        default:
          errored.push({input: file, error: new Error(`Unknown status: ${val?.status}`)})
      }
    }

    return {succeeded, errored, warned}
  }
}
