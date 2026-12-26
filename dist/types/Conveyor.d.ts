export default class Conveyor {
    constructor({ basePath, parser, formatter, hooks, hookTimeout, contract, output, stdout, cli }: {
        basePath: any;
        parser: any;
        formatter: any;
        hooks: any;
        hookTimeout: any;
        contract: any;
        output: any;
        stdout: any;
        cli: any;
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
//# sourceMappingURL=Conveyor.d.ts.map