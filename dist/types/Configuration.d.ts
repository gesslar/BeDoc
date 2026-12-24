export default class Configuration {
    validate({ options, source }: {
        options: any;
        source: any;
    }): Promise<{
        warnings?: string[];
        project?: any;
        status: string;
        validated: boolean;
        basePath: any;
    }>;
    #private;
}
//# sourceMappingURL=Configuration.d.ts.map