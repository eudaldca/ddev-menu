import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export abstract class MessageService {
    protected abstract readonly cacheFileName: string;
    protected abstract readonly fallbackMessage: string;
    protected abstract readonly remoteDataType: string;

    constructor(protected readonly configDirectory: string) {}

    protected abstract extractMessage(
        data: Record<string, unknown>,
        cancellable: Gio.Cancellable,
    ): Promise<string> | string;

    protected cachePath(): string {
        return GLib.build_filenamev([
            this.configDirectory,
            this.cacheFileName,
        ]);
    }

    async getMessage(
        executable: string,
        cancellable: Gio.Cancellable,
    ): Promise<string> {
        try {
            const cachePath = this.cachePath();
            return await this._loadMessage(
                executable,
                ['utility', 'gob-decode', cachePath],
                cancellable,
            );
        } catch {
            if (cancellable.is_cancelled())
                return this.fallbackMessage;
        }

        try {
            return await this._loadMessage(
                executable,
                ['utility', 'remote-data', `--type=${this.remoteDataType}`],
                cancellable,
            );
        } catch {
            return this.fallbackMessage;
        }
    }

    private async _loadMessage(
        executable: string,
        args: string[],
        cancellable: Gio.Cancellable,
    ): Promise<string> {
        const stdout = await this.runCommand(executable, args, cancellable);
        const json = stdout.trim();
        if (json === '')
            throw new Error('DDEV returned no message data');

        const data: unknown = JSON.parse(json);
        if (typeof data !== 'object' || data === null || Array.isArray(data))
            throw new Error('DDEV returned invalid message data');

        const message = await this.extractMessage(
            data as Record<string, unknown>,
            cancellable,
        );
        if (message.trim() === '')
            throw new Error('DDEV message data contains an empty message');

        return message.trim();
    }

    protected runCommand(
        executable: string,
        args: string[],
        cancellable: Gio.Cancellable,
    ): Promise<string> {
        let process: Gio.Subprocess;
        try {
            process = Gio.Subprocess.new(
                [executable, ...args],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
            );
        } catch (error) {
            return Promise.reject(error);
        }

        return new Promise((resolve, reject) => {
            const cancellationId = cancellable.connect(() => process.force_exit());
            process.communicate_utf8_async(null, cancellable, (_source, result) => {
                cancellable.disconnect(cancellationId);
                try {
                    const [, stdout, stderr] = process.communicate_utf8_finish(result);
                    if (!process.get_successful()) {
                        const message = stderr?.trim() || stdout?.trim()
                            || `ddev exited with status ${process.get_exit_status()}`;
                        reject(new Error(message));
                        return;
                    }

                    resolve(stdout ?? '');
                } catch (error) {
                    reject(error);
                }
            });
        });
    }
}
