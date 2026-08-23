import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export class SubprocessUtils {
    private constructor() {}

    static communicateUtf8(
        process: Gio.Subprocess,
        cancellable: Gio.Cancellable,
        timeoutSeconds: number,
        timeoutMessage: string,
    ): Promise<[string | null, string | null]> {
        return new Promise((resolve, reject) => {
            let timedOut = false;
            const cancellationId = cancellable.connect(() => process.force_exit());
            let timeoutId = GLib.timeout_add_seconds(
                GLib.PRIORITY_DEFAULT,
                timeoutSeconds,
                () => {
                    timeoutId = 0;
                    timedOut = true;
                    process.force_exit();
                    return GLib.SOURCE_REMOVE;
                },
            );

            process.communicate_utf8_async(null, cancellable, (_source, result) => {
                if (cancellationId !== 0)
                    cancellable.disconnect(cancellationId);
                if (timeoutId !== 0) {
                    GLib.Source.remove(timeoutId);
                    timeoutId = 0;
                }

                try {
                    const [, stdout, stderr] = process.communicate_utf8_finish(result);
                    if (timedOut) {
                        reject(new Error(timeoutMessage));
                        return;
                    }

                    resolve([stdout, stderr]);
                } catch (error) {
                    reject(timedOut ? new Error(timeoutMessage) : error);
                }
            });
        });
    }
}
