[![CodeQL Advanced](https://github.com/gesslar/BeDoc/actions/workflows/codeql.yml/badge.svg)](https://github.com/gesslar/BeDoc/actions/workflows/codeql.yml)
[![Dependabot Updates](https://github.com/gesslar/BeDoc/actions/workflows/dependabot/dependabot-updates/badge.svg)](https://github.com/gesslar/BeDoc/actions/workflows/dependabot/dependabot-updates)
[![Auto PR and Merge - dev 🤗](https://github.com/gesslar/BeDoc/actions/workflows/autopr-dev.yml/badge.svg?branch=dev)](https://github.com/gesslar/BeDoc/actions/workflows/autopr-dev.yml)
[![CodeFactor](https://www.codefactor.io/repository/github/gesslar/bedoc/badge)](https://www.codefactor.io/repository/github/gesslar/bedoc)

# BeDoc

**BeDoc** is a powerful, pluggable documentation generator designed to handle
any programming language and output format. With its extensible framework, you
can easily create custom parsers and formatters to generate structured
documentation for your projects.

---

## Key Features

- **Pluggable Design**: BeDoc works seamlessly with custom parsers and formatters
  to fit your unique needs. BeDoc also supports async operations, allowing for
  efficient handling of large projects.
- **Customizable Input**: Accommodate any text input, whether it’s a well-known
  language like LPC or Lua, or an underserved format needing attention.
- **Async Hooks**: Take advantage of BeDoc's powerful ability to use async
  hooks to modify content in-flight, providing dynamic customization during the
  documentation generation process.
- **Versatile Output**: Generate documentation in formats like Markdown,
  Wikitext, and more.
- **Configurable**: Supports JSON-based configuration for seamless
  customization.
- **Integrated Workflow**: Use the CLI for smooth integration into your
  development environment.

---

## Installation

Install BeDoc globally using NPM:

```bash
npm i -g @gesslar/bedoc
```

Or add it to your project as a dev dependency:

```bash
npm i -D @gesslar/bedoc
```

---

## Quick Start

### From the command line

Name the language of your sources and the format you want, and BeDoc finds an
installed parser and formatter to match:

```bash
bedoc --language lpc --format markdown --input "src/**/*.c" --output docs
```

Or point it straight at a parser and a formatter:

```bash
bedoc --parser ./my-parser.js --formatter ./my-formatter.js \
  --input "src/**/*.c" --output docs
```

The two styles mix: name one file and let BeDoc find the other
(`--parser ./my-parser.js --format markdown`).

BeDoc also works as a filter. `--stdin` reads one source document from
standard input, and `--stdout` writes the result to standard output and
nothing else:

```bash
bedoc --language lpc --format markdown --stdin --stdout < src/thing.c > thing.md
```

Each stands in for its file counterpart, so they are used instead of `--input`
and `--output`, and either works without the other:

- `--stdin --output docs/thing.md` writes that one file. With `--stdin`,
  `--output` names a file, since standard input has no name to build one from.
- `--input "src/**/*.c" --stdout` writes every result, in input order, one
  directly after another.

When a run fails under `--stdout`, BeDoc exits with status 1, reports on
standard error, and leaves standard output empty.

The same options can live in a config file (`bedoc --config bedoc.json5`), in
a `bedoc` section of your `package.json`, or in `BEDOC_*` environment
variables. Run `bedoc --help` for the full list.

### From your own code

```javascript
import BeDoc from "@gesslar/bedoc"

const bedoc = await BeDoc.new({
  options: {
    language: "lpc",
    format: "markdown",
    input: "src/**/*.c",
    output: "docs",
  },
})

// When no parser/formatter pair matches, `new` returns a
// {status: "fail", message} object instead of a BeDoc.
if(!(bedoc instanceof BeDoc))
  throw new Error(bedoc.message)

const result = await bedoc.processFiles()

for(const {output} of result.succeeded)
  console.log("Wrote", output.path)

for(const {warning} of result.warned)
  console.warn(warning)

for(const {input, error} of result.errored)
  console.error(input.path, error.message)
```

`stdin` and `stdout` are options here too. With `stdout: true`,
`processFiles()` writes the results to `process.stdout` itself once every file
has succeeded; each `succeeded` entry then has no `output` and carries its text
as `content`.

`options` is all `BeDoc.new` needs. It also accepts:

| Argument | Default | Purpose |
| --- | --- | --- |
| `glog` | a [Glog](https://github.com/gesslar/toolkit) named `BeDoc` | Where BeDoc logs. Pass your own to control naming, colours or level. |
| `validateBeDocSchema` | built from the schema bundled with BeDoc | Validates each action's terms. |
| `source` | `Environment.NPM` | Which entry point is calling. |

For detailed usage instructions and examples, visit the website:
👉 **[BeDoc Documentation](https://bedoc.gesslar.io/)**

---

## Contributing

Contributions are welcome! Feel free to open an issue or submit a pull request.

---

## License

`@gesslar/bedoc` is released into the public domain under the [Unlicense](LICENSE.txt).

This package includes or depends on third-party components under their own
licenses:

| Dependency | License |
| --- | --- |
| [@gesslar/actioneer](https://github.com/gesslar/actioneer) | 0BSD |
| [@gesslar/colours](https://github.com/gesslar/colours) | 0BSD |
| [@gesslar/negotiator](https://github.com/gesslar/Negotiator) | 0BSD |
| [@gesslar/toolkit](https://github.com/gesslar/toolkit) | 0BSD |
| [commander](https://github.com/tj/commander.js) | MIT |

---

**Get started with BeDoc today and simplify your documentation workflow!**

_Do not taunt Happy Fun Ball._
