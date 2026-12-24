/**
 * @import {DirectoryObject} from "@gesslar/toolkit"
 * @typedef {InstanceType<typeof import("@gesslar/toolkit").Glog>} GlogInstance
 */
export default class BeDoc {
    /** The validator for the bundled action schema, loaded on first use. */
    static #bundledValidator: any;
    /**
     * Resolve and validate configuration from all sources (CLI, environment,
     * package.json, config file). This runs independently of any BeDoc instance
     * so the resulting config object can be built first and shared with other
     * consumers (e.g. CLIOutput) before a BeDoc instance exists.
     *
     * @param {object} args
     * @param {object} args.options - The raw options (with sources) to resolve
     * @param {string} [args.source] - The environment BeDoc is running in; defaults to Environment.NPM
     * @returns {Promise<object>} The validated configuration object
     */
    static resolveConfig({ options, source }: {
        options: object;
        source?: string;
    }): Promise<object>;
    /**
     * Create a new instance of BeDoc.
     *
     * Configuration may be supplied pre-resolved (via {@link resolveConfig}) when
     * a caller needs the config object before the instance exists — e.g. the CLI
     * resolves it first to share with CLIOutput. Otherwise pass raw `options` and
     * `source` and BeDoc resolves them itself, so any environment can construct a
     * BeDoc in a single call.
     *
     * Only `options` (or `config`) is needed. The logger and the action schema
     * validator are created here when they are not supplied.
     *
     * @param {object} [args]
     * @param {object} [args.config] - Pre-validated configuration (see resolveConfig)
     * @param {object} [args.options] - Raw options to resolve, if config is absent
     * @param {string} [args.source] - The environment BeDoc is running in; defaults to Environment.NPM
     * @param {DirectoryObject} [args.basePath] - The project base path
     * @param {GlogInstance} [args.glog] - The logger; defaults to a Glog named "BeDoc"
     * @param {Function} [args.validateBeDocSchema] - The action schema validator; defaults to one built from the bundled schema
     * @param {object} [args.cliOutput] - The CLI output instance
     * @returns {Promise<BeDoc|{status: string, message: string}>} A new BeDoc, or a failure object when no parser/formatter pair matches
     */
    static "new"({ config, options, source, basePath, glog, validateBeDocSchema, cliOutput }?: {
        config?: object;
        options?: object;
        source?: string;
        basePath?: DirectoryObject;
        glog?: GlogInstance;
        validateBeDocSchema?: Function;
        cliOutput?: object;
    }): Promise<BeDoc | {
        status: string;
        message: string;
    }>;
    /**
     * Load the validator for the action schema that ships with BeDoc. The
     * schema is read once and shared by every instance that needs it.
     *
     * @returns {Promise<Function>} The action schema validator
     */
    static #loadBundledValidator(): Promise<Function>;
    constructor({ basePath, glog, cliOutput }: {
        basePath: any;
        glog: any;
        cliOutput: any;
    });
    processFiles(): Promise<{
        totalFiles: any;
        succeeded: any;
        warned: any;
        errored: any;
        duration: string;
    }>;
    #private;
}
export type GlogInstance = InstanceType<typeof import("@gesslar/toolkit").Glog>;
import type { DirectoryObject } from "@gesslar/toolkit";
//# sourceMappingURL=BeDoc.d.ts.map