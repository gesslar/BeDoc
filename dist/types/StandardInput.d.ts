/**
 * The single source document read from standard input. It stands where a
 * FileObject would in the pipeline, answering the same questions about itself.
 */
export default class StandardInput {
    /**
     * Wraps the stream the document arrives on.
     *
     * @param {import("node:stream").Readable} [stream] - The stream to read; the process's standard input by default.
     */
    constructor(stream?: any);
    get name(): string;
    get module(): string;
    get path(): string;
    /**
     * Reads the stream to its end.
     *
     * @returns {Promise<string>} Everything the stream delivered.
     */
    read(): Promise<string>;
    toString(): string;
    #private;
}
//# sourceMappingURL=StandardInput.d.ts.map