import GLib from 'gi://GLib';

export class AsyncUtils {
    private constructor() {}

    static nextIdle(): Promise<void> {
        return new Promise(resolve => {
            GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                resolve();
                return GLib.SOURCE_REMOVE;
            });
        });
    }
}
