import process from "node:process"
import {text} from "node:stream/consumers"

/**
 * The single source document read from standard input. It stands where a
 * FileObject would in the pipeline, answering the same questions about itself.
 */
export default class StandardInput {
  #stream

  /**
   * Wraps the stream the document arrives on.
   *
   * @param {import("node:stream").Readable} [stream] - The stream to read; the process's standard input by default.
   */
  constructor(stream = process.stdin) {
    this.#stream = stream
  }

  get name() {
    return "stdin"
  }

  get module() {
    return "stdin"
  }

  get path() {
    return "<stdin>"
  }

  /**
   * Reads the stream to its end.
   *
   * @returns {Promise<string>} Everything the stream delivered.
   */
  async read() {
    return await text(this.#stream)
  }

  toString() {
    return this.path
  }
}
