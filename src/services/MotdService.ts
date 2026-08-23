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

    get intervalHours(): number {
        return this._intervalHours;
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

        const messages = rawMessages.map(value => {
            const message = this._objectValue(value)?.message;
            return typeof message === 'string' && message.trim() !== ''
                ? message
                : null;
        });
        const validMessages = messages.filter(
            (message): message is string => message !== null,
        );
        if (validMessages.length === 0)
            throw new Error('DDEV remote config has no valid ticker messages');

        const lastMessage = await this._lastTickerMessage(cancellable);
        const selectedMessage = lastMessage !== null
            && lastMessage > 0
            && lastMessage <= messages.length
            ? messages[lastMessage - 1]
            : null;
        return selectedMessage
            ?? validMessages[Math.floor(Math.random() * validMessages.length)];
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
