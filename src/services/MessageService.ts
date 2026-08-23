import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {DdevCommandRunner} from './DdevCommandRunner.js';

export abstract class MessageService {
    protected abstract readonly cacheFileName: string;
    protected abstract readonly fallbackMessage: string;
    protected abstract readonly remoteDataType: string;

    constructor(
        protected readonly configDirectory: string,
        private readonly _runner: DdevCommandRunner,
    ) {}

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
        cancellable: Gio.Cancellable,
    ): Promise<string> {
        try {
            const cachePath = this.cachePath();
            return await this._loadMessage(
                ['utility', 'gob-decode', cachePath],
                cancellable,
            );
        } catch {
            if (cancellable.is_cancelled())
                return this.fallbackMessage;
        }

        try {
            return await this._loadMessage(
                [
                    'utility',
                    'remote-data',
                    `--type=${this.remoteDataType}`,
                    '--update-storage=false',
                ],
                cancellable,
            );
        } catch {
            return this.fallbackMessage;
        }
    }

    private async _loadMessage(
        args: string[],
        cancellable: Gio.Cancellable,
    ): Promise<string> {
        const stdout = await this.runCommand(args, cancellable);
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
        args: string[],
        cancellable: Gio.Cancellable,
    ): Promise<string> {
        return this._runner.run(args, {cancellable});
    }
}
