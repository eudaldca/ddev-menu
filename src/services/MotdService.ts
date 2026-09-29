import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {MessageService} from './MessageService.js';

export class MotdService extends MessageService {
    private static readonly DEFAULT_INTERVAL_HOURS = 20;

    protected readonly cacheFileName = '.remote-config';
    protected readonly fallbackMessage = '';
    protected readonly remoteDataType = 'remote-config';
    private _globalTickerIntervalPromise: Promise<number | null> | undefined;
    private _intervalHours = MotdService.DEFAULT_INTERVAL_HOURS;
    private _selectedMessageNumber: number | undefined;

    get intervalHours(): number {
        return this._intervalHours;
    }

    recordMessageShown(): void {
        if (this._selectedMessageNumber === undefined)
            return;

        void this._updateLastTickerMessage(this._selectedMessageNumber);
    }

    protected async extractMessage(
        data: Record<string, unknown>,
        cancellable: Gio.Cancellable,
    ): Promise<string> {
        const messagesNode = this._objectValue(data.messages);
        const ticker = this._objectValue(messagesNode?.ticker);
        const interval = ticker?.interval;
        const globalInterval = await this._globalTickerInterval(cancellable);
        this._intervalHours = globalInterval !== null && globalInterval !== 0
            ? globalInterval
            : typeof interval === 'number' && Number.isFinite(interval) && interval !== 0
                ? interval
                : MotdService.DEFAULT_INTERVAL_HOURS;
        const rawMessages = ticker?.messages;
        if (!Array.isArray(rawMessages))
            throw new Error('DDEV remote config has no ticker messages');

        const messages = rawMessages.map((value, index) => {
            const message = this._objectValue(value)?.message;
            return typeof message === 'string' && message.trim() !== ''
                ? {message, number: index + 1}
                : null;
        });
        const validMessages = messages.filter(
            (message): message is {message: string; number: number} => message !== null,
        );
        if (validMessages.length === 0)
            throw new Error('DDEV remote config has no valid ticker messages');

        const lastMessage = await this._lastTickerMessage(cancellable);
        const selectedMessage = lastMessage === null
            ? validMessages[Math.floor(Math.random() * validMessages.length)]
            : validMessages.find(message => message.number > lastMessage)
                ?? validMessages[0];
        this._selectedMessageNumber = selectedMessage.number;
        return selectedMessage.message;
    }

    private _lastTickerMessage(
        cancellable: Gio.Cancellable,
    ): Promise<number | null> {
        const statePath = GLib.build_filenamev([
            this.configDirectory,
            '.state.yaml',
        ]);
        const file = Gio.File.new_for_path(statePath);

        return new Promise((resolve, reject) => {
            file.load_contents_async(cancellable, (_source, result) => {
                try {
                    const [success, contents] = file.load_contents_finish(result);
                    if (!success) {
                        resolve(null);
                        return;
                    }

                    const state = new TextDecoder().decode(contents);
                    const match = /^[ \t]*last_ticker_message:[ \t]*(\d+)[ \t]*$/m
                        .exec(state);
                    resolve(match === null ? null : Number.parseInt(match[1], 10));
                } catch (error) {
                    if (cancellable.is_cancelled())
                        reject(error);
                    else
                        resolve(null);
                }
            });
        });
    }

    private _updateLastTickerMessage(messageNumber: number): Promise<void> {
        const statePath = GLib.build_filenamev([
            this.configDirectory,
            '.state.yaml',
        ]);
        const file = Gio.File.new_for_path(statePath);

        return new Promise(resolve => {
            const writeState = (state: string): void => {
                const contents = new TextEncoder().encode(
                    this._withLastTickerMessage(state, messageNumber),
                );
                file.replace_contents_async(
                    contents,
                    null,
                    false,
                    Gio.FileCreateFlags.NONE,
                    null,
                    (_source, result) => {
                        try {
                            file.replace_contents_finish(result);
                        } catch {
                            // A failure to persist the ticker position must not disrupt the Shell.
                        }
                        resolve();
                    },
                );
            };

            file.load_contents_async(null, (_source, result) => {
                let state = '';
                try {
                    const [success, contents] = file.load_contents_finish(result);
                    if (success)
                        state = new TextDecoder().decode(contents);
                } catch {
                    // DDEV creates this file lazily, so it may not exist yet.
                }

                writeState(state);
            });
        });
    }

    private _withLastTickerMessage(state: string, messageNumber: number): string {
        const line = /^([ \t]*last_ticker_message:[ \t]*)\d+[ \t]*$/m;
        if (line.test(state))
            return state.replace(line, `$1${messageNumber}`);

        const remoteConfig = /^(remote_config:[ \t]*(?:\r?\n|$))/m;
        if (remoteConfig.test(state))
            return state.replace(remoteConfig, `$1    last_ticker_message: ${messageNumber}\n`);

        const separator = state === '' || state.endsWith('\n') ? '' : '\n';
        return `${state}${separator}remote_config:\n    last_ticker_message: ${messageNumber}\n`;
    }

    private _globalTickerInterval(
        cancellable: Gio.Cancellable,
    ): Promise<number | null> {
        this._globalTickerIntervalPromise ??= this._loadGlobalTickerInterval(cancellable);
        return this._globalTickerIntervalPromise;
    }

    private _loadGlobalTickerInterval(
        cancellable: Gio.Cancellable,
    ): Promise<number | null> {
        const configPath = GLib.build_filenamev([
            this.configDirectory,
            'global_config.yaml',
        ]);
        const file = Gio.File.new_for_path(configPath);

        return new Promise(resolve => {
            file.load_contents_async(cancellable, (_source, result) => {
                try {
                    const [success, contents] = file.load_contents_finish(result);
                    if (!success) {
                        resolve(null);
                        return;
                    }

                    const config = new TextDecoder().decode(contents);
                    const match = /^ticker_interval:[ \t]*(-?\d+)(?:[ \t]+#.*)?[ \t]*$/m
                        .exec(config);
                    resolve(match === null ? null : Number.parseInt(match[1], 10));
                } catch {
                    resolve(null);
                }
            });
        });
    }

    private _objectValue(value: unknown): Record<string, unknown> | null {
        return typeof value === 'object'
            && value !== null
            && !Array.isArray(value)
            ? value as Record<string, unknown>
            : null;
    }
}
