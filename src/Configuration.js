import {Collection, Data, DirectoryObject, FileObject, FileSystem as FS, Promised, Sass, Tantrum} from "@gesslar/toolkit"
import JSON5 from "json5"
import process from "node:process"

import {
  ConfigurationParameters,
  ConfigurationPriorityKeys,
} from "./ConfigurationParameters.js"
import Environment from "./Environment.js"

export default class Configuration {
  async validate({options, source}) {
    const finalOptions = {}

    // Every entry point may omit the base path; it falls back to the
    // directory BeDoc was started in.
    options.basePath ??= new DirectoryObject()

    const {basePath: base} = options

    this.#mapEntryOptions({options, source})

    // While the entry points do wrap the entire process in a try/catch, we
    // should also do this here, so we can trap everything and instead
    // of throwing, return friendly messages back!

    // If the configuration parameters are invalid, we can't proceed. No error
    // collection is needed here, because the ConfigurationParameters object
    // is a static object and should be correct. OUT WITH THE TRASH!!! (I mean
    // the error collection, not the ConfigurationParameters object)
    // (Edit: No, I mean the ConfigurationParameters object. It's trash. Fix it
    // if you get this error.)
    const configValidationErrors = this.#validateConfigurationParameters()

    if(configValidationErrors.length > 0) {
      throw Tantrum.new(
        `ConfigurationParameters validation errors`,
        configValidationErrors.map(e => new Sass(e))
      )
    }

    const allOptions = await this.#findAllOptions(options)
    const warnings = this.#resolveExclusiveOptions(allOptions, source)

    Object.assign(finalOptions, await this.#mergeOptions(allOptions))

    this.#fixOptionValues(finalOptions)

    // Priority keys are those which must be processed first. They are
    // specified in order of priority.
    // Find them and add them to an array; the rest will be in pushed to the
    // end of the priority array.
    const orderedSections = []

    ConfigurationPriorityKeys.forEach(key => {
      if(!ConfigurationParameters[key])
        throw Sass.new(`Invalid priority key: ${key}`)

      if(finalOptions[key])
        orderedSections.push({key, value: finalOptions[key]})
    })

    const remainingSections = Object.keys(ConfigurationParameters).filter(
      key => !ConfigurationPriorityKeys.includes(key),
    )

    orderedSections.push(
      ...remainingSections.map(key => {
        return {key, value: finalOptions[key]}
      }),
    )

    // Check exclusive options
    for(const [key, param] of Object.entries(ConfigurationParameters)) {
      if(
        param.exclusiveOf &&
        finalOptions[key] &&
        finalOptions[param.exclusiveOf]
      )
        throw new SyntaxError(
          `Options \`${key}\` and \`${param.exclusiveOf}\` are mutually exclusive`,
        )
    }

    // A required option is also answered by its exclusive partner: the pair
    // is two ways of answering one question.
    const answered = key =>
      Boolean(finalOptions[ConfigurationParameters[key].exclusiveOf])

    // Check for mandatory values
    for(const [key, {required}] of Object.entries(ConfigurationParameters)) {
      const present = orderedSections.find(s => s.key === key)

      if(required && !present && !answered(key))
        throw new SyntaxError(`Missing mandatory key \`${key}\``)
    }

    for(const section of orderedSections) {
      const {key} = section

      // Skipping config, we've already handled it
      if(key === "config")
        continue

      let {value} = section
      const nothing = Data.isNothing(value)
      const param = ConfigurationParameters[key]
      const {required, path} = param

      if(nothing) {
        if(required === true && !answered(key))
          throw new SyntaxError(`Option \`${key}\` is required`)
        else
          continue
      }

      // `input` and `exclude` are glob patterns (or arrays of them).
      if(key === "input" || key === "exclude") {
        if(!Data.isType(value, "Array") && !Data.isType(value, "String")) {
          throw new TypeError(
            `Option \`${key}\` must be a string or an array of strings`,
          )
        }

        // A string may carry several comma-separated patterns, which is how
        // the command line and the environment express a list. An array is
        // taken as given, one pattern per element.
        value = Data.isType(value, "Array")
          ? value
          : this.#splitPatterns(value)
      }

      // `exclude` is a priority key, so it is settled before `input` and is
      // applied while the input patterns are resolved.
      if(key === "exclude") {
        finalOptions[key] = value

        continue
      }

      // Additional path validation if needed
      if(path && !nothing) {
        const {mustExist} = path
        const {type: pathType, option: varied} =
          this.#pathType(path, finalOptions)

        // Each input pattern is resolved against the base directory via
        // DirectoryObject's glob, leaving out anything `exclude` matches.
        if(key === "input") {
          const exclude = finalOptions.exclude ?? []

          const settled = await Promised.settle(
            value.map(async pat => {
              const {files} = await base.glob(pat, {exclude})

              return files
            })
          )

          value = Promised.values(settled).flat()

          finalOptions[key] = value

          continue
        } else {
          // A softer source may still name the directory that a run over
          // many files writes into.
          if(
            varied &&
            pathType === FS.fdType.FILE &&
            await new DirectoryObject(value).exists.catch(() => false)
          ) {
            throw new SyntaxError(
              `Option \`${key}\` names a file when \`${varied}\` is set, ` +
              `but \`${value}\` is a directory`,
            )
          }

          if(mustExist === true) {
            finalOptions[key] = pathType === FS.fdType.FILE
              ? new FileObject(value)
              : new DirectoryObject(value)
          }
        }
      }
    }

    return {
      status: "success",
      validated: true,
      basePath: base,
      ...(options.project ? {project: options.project} : {}),
      ...(warnings.length > 0 ? {warnings} : {}),
      ...finalOptions,
    }
  }

  /**
   * Work out whether a path option names a file or a directory. An option
   * may declare, under `with`, another option that changes the answer when
   * it is set.
   *
   * @param {object} path - The option's path declaration.
   * @param {object} options - The options settled so far.
   * @returns {{type: string, option?: string}} The path type, and the option
   *   that changed it, if one did.
   */
  #pathType(path, options) {
    for(const [option, variant] of Object.entries(path.with ?? {})) {
      if(options[option])
        return {type: variant.type, option}
    }

    return {type: path.type}
  }

  /**
   * Split a comma-separated list of glob patterns. Commas inside braces
   * (`src/{a,b}.js`) or a character class (`src/[a,b].js`) belong to the
   * pattern and are left alone. Surrounding whitespace and empty entries
   * are dropped.
   *
   * @param {string} list - The comma-separated patterns.
   * @returns {string[]} The individual patterns.
   */
  #splitPatterns(list) {
    const patterns = []
    let current = ""
    let depth = 0
    let inClass = false

    for(const [index, char] of [...list].entries()) {
      if(inClass) {
        // A character class runs to its closing bracket, whatever it holds.
        if(char === "]")
          inClass = false
      } else if(char === "[" && list.indexOf("]", index + 1) !== -1) {
        // An opening bracket with no partner is an ordinary character.
        inClass = true
      } else if(char === "{") {
        depth++
      } else if(char === "}" && depth > 0) {
        depth--
      }

      if(char === "," && depth === 0 && !inClass) {
        patterns.push(current)
        current = ""
      } else {
        current += char
      }
    }

    patterns.push(current)

    return patterns.map(pattern => pattern.trim()).filter(Boolean)
  }

  #mapEntryOptions({options = {}, source}) {
    // CLI already has done all the work via commander
    if(source === Environment.CLI)
      return options

    // `basePath` and `project` are consumed downstream as raw values (matching
    // the shape the CLI provides); everything else is wrapped as {value, source}.
    for(const [key, value] of Object.entries(options)) {
      if(key === "basePath" || key === "project")
        continue

      options[key] = {value, source}
    }

    // Add defaults which are missing
    for(const [key, param] of Object.entries(ConfigurationParameters)) {
      if(options[key] === undefined && param.default !== undefined)
        options[key] = {value: param.default, source: "default"}
    }

    return options
  }

  /**
   * Validate the ConfigurationParameters object. This is a sanity check to
   * ensure that the ConfigurationParameters object is valid.
   *
   * @returns {string[]} Errors
   */
  #validateConfigurationParameters() {
    const errors = []

    for(const [key, param] of Object.entries(ConfigurationParameters)) {
      // Type
      if(!param.type) {
        errors.push(`Option \`${key}\` has no type`)
        continue
      }

      // Paths
      if(param.subtype?.path) {
        const pathType = param.subtype.path?.type

        // Check if pathType is defined
        if(!pathType)
          errors.push(`Option \`${key}\` has no path type`)

        // Check if pathType is a valid key in FdTypes
        if(!FS.fdTypes.includes(pathType))
          errors.push(`Option \`${key}\` has invalid path type: ${pathType}`)
      }
    }

    return errors
  }

  /**
   * Find all options from all sources, ordered from the softest to the most
   * specific: the project's package.json, the config file, the environment,
   * and finally the entry options (command line flags or library options).
   * Later sources override earlier ones.
   *
   * The same order decides which config file is loaded and which profile is
   * selected when more than one source names one.
   *
   * @param {object} entryOptions - The command line options.
   * @returns {Promise<object[]>} All options from all sources.
   */
  async #findAllOptions(entryOptions) {
    const {basePath} = entryOptions
    const allOptions = []
    const environmentVariables = this.#getEnvironmentVariables()

    // The project's `bedoc` section arrives pre-read from the CLI; otherwise
    // it is read from the base path's package.json, if there is one.
    if(!entryOptions.project) {
      const packageJsonFile = basePath.getFile("package.json")

      if(await packageJsonFile.exists) {
        const {bedoc} = await packageJsonFile.loadData() ?? {}

        if(bedoc)
          entryOptions.project = bedoc
      }
    }

    const packageJson = entryOptions.project

    if(packageJson) {
      // `actions` is not an option: it is the list of action files this
      // package exposes, and is left for Discovery to read from `project`.
      const {actions: _, ...projectOptions} = packageJson

      allOptions.push({source: "packageJson", options: projectOptions})
    }

    // Then the config file, if the options specified a config file
    // Entry options arrive wrapped as {value, source}; the environment and
    // package.json give bare values. The most specific source wins.
    const configPath =
      entryOptions.config?.value ||
      environmentVariables.config ||
      packageJson?.config

    if(configPath) {
      const configFile = new FileObject(configPath)
      const configObject = await configFile.loadData()

      // A profile may be named by any source, in the same order.
      const subConfigName =
        entryOptions.sub?.value ||
        environmentVariables.sub ||
        packageJson?.sub

      const finalConfig = subConfigName
        ? this.#resolveSubconfigs(configObject, subConfigName)
        : configObject

      // The profile list has done its job; only the chosen name, recorded by
      // whichever source supplied it, belongs in the options.
      delete finalConfig.sub

      allOptions.push({source: "config", options: finalConfig})
    }

    allOptions.push({source: "environment", options: environmentVariables})
    allOptions.push({source: "entry", options: entryOptions})

    return allOptions
  }

  #resolveSubconfigs(configObject, subConfigName) {
    const subConfig = configObject.sub?.find(sub => sub.name === subConfigName)

    if(!subConfig)
      throw Sass.new(`No such subconfiguration \`${subConfigName}\``)

    // We don't need this anymore
    delete subConfig.name

    for(const [key,val] of Object.entries(subConfig))
      configObject[key] = val

    return configObject
  }

  /**
   * Get environment variables
   *
   * @returns {object} Environment variables
   */
  #getEnvironmentVariables() {
    const environmentVariables = {}
    const params = Object.keys(ConfigurationParameters).map(param => {
      return {
        param,
        env: `bedoc_${param}`.toUpperCase(),
      }
    })

    for(const param of params) {
      if(process.env[param.env])
        environmentVariables[param.param] = process.env[param.env]
    }

    return environmentVariables
  }

  /**
   * Settle exclusive pairs (`language`/`parser`, `format`/`formatter`,
   * `input`/`stdin`, `output`/`stdout`) across sources. The two options of a pair are two ways of answering one
   * question, so a more specific source that gives either one replaces
   * whatever a softer source gave for the pair. A single source giving both
   * is left alone, to be reported as an error.
   *
   * This operation removes the overridden options in place.
   *
   * @param {object[]} allOptions - All options, softest source first.
   * @param {string} source - The environment BeDoc is running in.
   * @returns {string[]} A warning for each option that was overridden.
   */
  #resolveExclusiveOptions(allOptions, source) {
    const labels = {
      packageJson: "package.json",
      config: "the config file",
      environment: "the environment",
      entry: source === Environment.CLI ? "the command line" : "the options given",
    }
    const warnings = []
    const given = (layer, key) => {
      const option = layer.options?.[key]

      if(layer.source !== "entry")
        return Boolean(this.#coerce(key, option))

      return option?.source !== "default" &&
        Boolean(this.#coerce(key, option?.value))
    }
    // Whether a source says anything at all for an option, even to turn it
    // off.
    const stated = (layer, key) => {
      const option = layer.options?.[key]

      return layer.source === "entry"
        ? option !== undefined && option.source !== "default"
        : option !== undefined
    }

    for(const [key, param] of Object.entries(ConfigurationParameters)) {
      const partner = param.exclusiveOf

      // Each pair is declared from both sides; settle it once.
      if(!partner || key > partner)
        continue

      // One source giving both is a mistake in that source. Report it
      // before anything is overridden, so a more specific source cannot
      // hide it.
      for(const layer of allOptions) {
        if(given(layer, key) && given(layer, partner)) {
          throw new SyntaxError(
            `Options \`${key}\` and \`${partner}\` are mutually exclusive`,
          )
        }
      }

      // A source may turn an option off (`stdin: false`). That settles the
      // option for every softer source, so what they said for it is dropped
      // here, before it can displace its partner on their behalf.
      for(const option of [key, partner]) {
        allOptions.forEach((layer, index) => {
          if(!stated(layer, option) || given(layer, option))
            return

          allOptions
            .slice(0, index)
            .forEach(lower => delete lower.options?.[option])
        })
      }

      allOptions.forEach((layer, index) => {
        const mine = [key, partner].filter(option => given(layer, option))

        if(mine.length !== 1)
          return

        const [winner] = mine
        const loser = winner === key ? partner : key
        const softer = allOptions
          .slice(0, index)
          .filter(lower => given(lower, loser))

        if(softer.length === 0)
          return

        softer.forEach(lower => delete lower.options[loser])

        if(ConfigurationParameters[winner].quietOverride)
          return

        warnings.push(
          `\`${winner}\` from ${labels[layer.source]} overrides ` +
          `\`${loser}\` from ${labels[softer.at(-1).source]}`,
        )
      })
    }

    return warnings
  }

  /**
   * Merge all options into one object
   *
   * @param {object[]} allOptions - All options from all sources.
   * @returns {Promise<object>} The merged options.
   */
  async #mergeOptions(allOptions) {
    const entryIndex = allOptions.findIndex(
      option => option.source && option.source === "entry",
    )
    const entryOptions = allOptions[entryIndex].options
    const nonEntryOptions = allOptions.filter(
      option => option.source && option.source !== "entry",
    )
    const optionsOnly = nonEntryOptions.map(option => option.options)
    const mergedOptions = optionsOnly.reduce((acc, options) => {
      for(const [key, value] of Object.entries(options))
        acc[key] = value

      return acc
    }, {})

    const mappedOptions = await Collection.mapObject(mergedOptions,
      (option, value) => {
        const {value: entryValue, source: entrySource} =
          entryOptions[option] ?? {
            value: undefined,
            source: undefined,
          }

        const entryDefaulted = entrySource === "default"

        if(entryValue && value !== entryValue)
          return entryDefaulted ? value : entryValue

        return value
      })

    // Last, but not least, add any defaulted options that are not in the
    // mapped options
    for(const [key, value] of Object.entries(entryOptions ?? {})) {
      if(!mappedOptions[key]) {
        if(value.source)
          mappedOptions[key] = value.value
      } else {
        if(value.source !== "default")
          mappedOptions[key] = value.value
      }
    }

    return mappedOptions
  }

  /**
   * Fix option values. This operation is performed in place.
   *
   * @param {object} options - The options to fix.
   */
  #fixOptionValues(options) {
    for(const [key, param] of Object.entries(ConfigurationParameters)) {
      const value = options[key]

      if(typeof value !== "string")
        continue

      const read = this.#coerce(key, value)

      if(read === undefined) {
        throw new TypeError(
          `Option \`${key}\` must be of type ${param.type}, got \`${value}\``,
        )
      }

      options[key] = read
    }
  }

  /**
   * Read a value as its option's declared type. Only strings need reading:
   * the command line, the environment and hand-written config all deliver
   * numbers and booleans as text.
   *
   * @param {string} key - The option name.
   * @param {unknown} value - The value as a source gave it.
   * @returns {unknown} The value, parsed when it was text for another type;
   *   undefined when the text cannot be read as that type.
   */
  #coerce(key, value) {
    const {type} = ConfigurationParameters[key]

    if(typeof value !== "string" || type.matches(value))
      return value

    try {
      const parsed = JSON5.parse(value)

      return type.matches(parsed) ? parsed : undefined
    } catch {
      return undefined
    }
  }
}
