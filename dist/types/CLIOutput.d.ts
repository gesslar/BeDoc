/**
 * Handles CLI output for the BeDoc pipeline, rendering progress and status
 * for each file as it moves through the read → parse → validate → format →
 * write stages.
 *
 * Listens to a {@link Notify} instance and tracks per-file state in an
 * internal map so that output can be updated in-place as each stage completes.
 *
 * Each file is drawn as a framed block: an Input line (top border), one line
 * per pipeline stage, and an Output line (bottom border). Colour is emitted
 * only when {@link Term.hasColor} is true (honouring NO_COLOR/FORCE_COLOR), and
 * the glyph set degrades to ASCII when Unicode is unsupported.
 */
export default class CLIOutput {
    constructor({ config }: {
        config: any;
    });
    render(cls?: boolean): void;
    #private;
}
//# sourceMappingURL=CLIOutput.d.ts.map