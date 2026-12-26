export default class Conveyor {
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
    constructor({ basePath, parser, formatter, hooks, hookTimeout, contract, output, stdout, cli }: {
        basePath?: DirectoryObject;
        parser: Function;
        formatter: Function;
        hooks?: {
            Parse?: Function;
            Format?: Function;
        };
        hookTimeout?: number;
        contract: Contract;
        output?: DirectoryObject | FileObject;
        stdout?: boolean;
        cli?: object;
    });
    /**
     * Defines the per-file processing pipeline.
     *
     * @param {ActionBuilder} builder - The Actioneer builder instance.
     */
    setup(builder: ActionBuilder): void;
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
    convey(files: Array<FileObject>, maxConcurrent?: number): Promise<object>;
    #private;
}
import { ActionBuilder } from "@gesslar/actioneer";
import { FileObject } from "@gesslar/toolkit";
import { DirectoryObject } from "@gesslar/toolkit";
import type { Contract } from "@gesslar/negotiator";
//# sourceMappingURL=Conveyor.d.ts.map