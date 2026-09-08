export class ErrorUtils {
    private constructor() {}

    static message(error: unknown): string {
        return error instanceof Error ? error.message : String(error);
    }

    static lastLineMessage(error: unknown): string {
        const message = this.message(error);
        const lastLine = message
            .split(/\r?\n/)
            .map(line => line.trim())
            .filter(line => line !== '')
            .at(-1) ?? message;

        try {
            const response: unknown = JSON.parse(lastLine);
            if (typeof response === 'object'
                && response !== null
                && !Array.isArray(response)
                && typeof (response as Record<string, unknown>).msg === 'string') {
                return (response as Record<string, string>).msg;
            }
        } catch {
            // The final output line is not JSON; show it as-is.
        }

        return lastLine;
    }
}
