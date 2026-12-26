import {Data} from "@gesslar/toolkit"

const ConfigurationParameters = Data.deepFreezeObject({
  input: {
    short: "i",
    param: "file",
    description: "Glob pattern (or array of patterns) to match files",
    type: Data.newTypeSpec("string|string[]"),
    required: true,
    exclusiveOf: "stdin",
    path: {
      type: "file",
      mustExist: true,
    },
  },
  exclude: {
    short: "x",
    param: "file",
    description: "Glob pattern (or array of patterns) to exclude files",
    type: Data.newTypeSpec("string|string[]"),
    required: false,
  },
  language: {
    short: "l",
    param: "lang",
    description: "Language parser to use",
    type: Data.newTypeSpec("string"),
    required: false,
    exclusiveOf: "parser",
  },
  format: {
    short: "f",
    description: "Output format",
    type: Data.newTypeSpec("string"),
    required: false,
    exclusiveOf: "formatter",
  },
  maxConcurrent: {
    short: "C",
    param: "num",
    description: "Maximum number of concurrent tasks",
    type: Data.newTypeSpec("number"),
    required: false,
    default: 10,
  },
  hooks: {
    short: "k",
    param: "file",
    description: "Custom hooks JS file",
    type: Data.newTypeSpec("string"),
    required: false,
    path: {
      type: "file",
      mustExist: true,
    },
  },
  output: {
    short: "o",
    param: "dir",
    description: "Output directory, or the output file with --stdin",
    type: Data.newTypeSpec("string"),
    required: false,
    exclusiveOf: "stdout",
    path: {
      type: "directory",
      mustExist: true,
      // Standard input is one document, so there `output` names its file.
      with: {
        stdin: {type: "file"},
      },
    },
  },
  parser: {
    short: "p",
    param: "file",
    description: "Custom parser JS file",
    type: Data.newTypeSpec("string"),
    required: false,
    exclusiveOf: "language",
    path: {
      type: "file",
      mustExist: true,
    },
  },
  formatter: {
    short: "P",
    param: "file",
    description: "Custom formatter JS file",
    type: Data.newTypeSpec("string"),
    required: false,
    exclusiveOf: "format",
    path: {
      type: "file",
      mustExist: true,
    },
  },
  hookTimeout: {
    short: "T",
    param: "ms",
    description: "Timeout in milliseconds for hook execution",
    type: Data.newTypeSpec("number"),
    required: false,
    default: 5000,
  },
  mock: {
    short: "m",
    param: "dir",
    description: "Path to mock parsers and formatters",
    type: Data.newTypeSpec("string"),
    required: false,
    path: {
      type: "directory",
      mustExist: true,
    },
  },
  config: {
    short: "c",
    param: "file",
    description: "Use JSON config file",
    type: Data.newTypeSpec("string"),
    required: false,
    path: {
      type: "file",
      mustExist: true,
    },
  },
  sub: {
    short: "s",
    param: "name",
    description: "Specify a subconfiguration",
    type: Data.newTypeSpec("string"),
    required: false,
    dependent: "config",
  },
  debug: {
    short: "d",
    description: "Enable debug mode",
    type: Data.newTypeSpec("boolean"),
    required: false,
    default: false,
  },
  debugLevel: {
    short: "D",
    param: "level",
    description: "Debug level",
    type: Data.newTypeSpec("number"),
    required: false,
    default: 0,
  },
  terse: {
    short: "t",
    description: "Terse output (hide per-stage progress lines)",
    type: Data.newTypeSpec("boolean"),
    required: false,
    default: false,
  },
  stdin: {
    short: "I",
    description: "Read one source document from standard input",
    type: Data.newTypeSpec("boolean"),
    required: false,
    default: false,
    exclusiveOf: "input",
    // Switching a single run over to the streams is what these are for, so
    // replacing a softer source's `input` or `output` is not worth a warning.
    quietOverride: true,
  },
  stdout: {
    short: "O",
    description: "Write the result to standard output, and nothing else",
    type: Data.newTypeSpec("boolean"),
    required: false,
    default: false,
    exclusiveOf: "output",
    quietOverride: true,
  },
})

const ConfigurationPriorityKeys = Data.deepFreezeObject(["exclude", "input"])

export {
  ConfigurationParameters,
  ConfigurationPriorityKeys
}
