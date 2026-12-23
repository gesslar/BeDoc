/**
 * @typedef {InstanceType<typeof import("@gesslar/toolkit").Glog>} Glog
 */
export default class Discovery {
    /**
     * Constructor for Discovery.
     *
     * @param {object} arg - Constructor argument
     * @param {object} arg.options - BeDoc options
     * @param {Glog} arg.glog - Glog instance
     */
    constructor({ options, glog }: {
        options: object;
        glog: Glog;
    });
    /**
     * Discover actions from local or global node_modules
     *
     * @param {object} [specific] Configuration options for action discovery
     * @param {FileObject} [specific.formatter] Print-related configuration options
     * @param {FileObject} [specific.parser] Parse-related configuration options
     * @param {Function} validateBeDocSchema - The validator function for BeDoc's action schema
     * @returns {Promise<object>} A map of discovered modules
     */
    discoverActions(specific?: {
        formatter?: FileObject;
        parser?: FileObject;
    }, validateBeDocSchema: Function): Promise<object>;
    satisfyCriteria(actions: any, validatedConfig: any): {
        parser: any[];
        formatter: any[];
    };
    #private;
}
export type Glog = InstanceType<typeof import("@gesslar/toolkit").Glog>;
import { FileObject } from "@gesslar/toolkit";
//# sourceMappingURL=Discovery.d.ts.map