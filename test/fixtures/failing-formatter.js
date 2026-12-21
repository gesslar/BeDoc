import Markdown from "../../examples/node_modules_test/bedoc-markdown-formatter/bedoc-markdown-formatter.js"

export default class FailingFormatter {
  static meta = {
    ...Markdown.meta,
    terms: "ref://../../examples/node_modules_test/bedoc-markdown-formatter/bedoc-markdown-formatter.yaml",
  }

  setup = builder => builder.do("Format", functions => {
    if(functions.some(fn => fn.name === "base64_encode"))
      throw new Error("Deliberate formatter failure")

    return "Formatted successfully"
  })
}
