export class ErrorUtils {
    private constructor() {}

    static message(error: unknown): string {
        return error instanceof Error ? error.message : String(error);
    }
}
