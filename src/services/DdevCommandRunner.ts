import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {formatMessage} from '../utils/FormatMessage.js';

type DdevCommandOptions = {
    cancellable?: Gio.Cancellable;
    cwd?: string;
};

type ActiveCommand = {
    lifecycleCancellationId: number;
    operationCancellable: Gio.Cancellable | undefined;
    operationCancellationId: number;
    process: Gio.Subprocess;
    timedOut: boolean;
    timeoutId: number;
};

export class DdevCommandRunner {
    private static readonly COMMAND_TIMEOUT_SECONDS = 5 * 60;
    private readonly _activeCommands = new Set<ActiveCommand>();
    private readonly _cancellable = new Gio.Cancellable();

    constructor(private readonly _getExecutable: () => string | null) {}

    destroy(): void {
        this._cancellable.cancel();
        for (const command of this._activeCommands)
            this._releaseCommand(command);
    }

    run(args: string[], options: DdevCommandOptions = {}): Promise<string> {
        const executable = this._getExecutable();
        if (executable === null) {
            return Promise.reject(new Error(
                _('ddev was not found in the GNOME Shell PATH'),
            ));
        }

        if (this._cancellable.is_cancelled()
            || options.cancellable?.is_cancelled()) {
            return Promise.reject(new Error(_('DDEV command was cancelled')));
        }

        let process: Gio.Subprocess;
        try {
            const launcher = new Gio.SubprocessLauncher({
                flags: Gio.SubprocessFlags.STDOUT_PIPE
                    | Gio.SubprocessFlags.STDERR_PIPE,
            });
            if (options.cwd !== undefined)
                launcher.set_cwd(options.cwd);
            process = launcher.spawnv([executable, ...args]);
        } catch (error) {
            return Promise.reject(error);
        }

        return new Promise((resolve, reject) => {
            const command: ActiveCommand = {
                lifecycleCancellationId: 0,
                operationCancellable: options.cancellable,
                operationCancellationId: 0,
                process,
                timedOut: false,
                timeoutId: 0,
            };
            this._activeCommands.add(command);
            command.lifecycleCancellationId = this._cancellable.connect(
                () => process.force_exit(),
            );
            command.operationCancellationId = options.cancellable?.connect(
                () => process.force_exit(),
            ) ?? 0;
            command.timeoutId = GLib.timeout_add_seconds(
                GLib.PRIORITY_DEFAULT,
                DdevCommandRunner.COMMAND_TIMEOUT_SECONDS,
                () => {
                    command.timeoutId = 0;
                    command.timedOut = true;
                    process.force_exit();
                    return GLib.SOURCE_REMOVE;
                },
            );

            process.communicate_utf8_async(
                null,
                this._cancellable,
                (_source, result) => {
                    this._releaseCommand(command);

                    try {
                        const [, stdout, stderr] =
                            process.communicate_utf8_finish(result);
                        if (command.timedOut) {
                            reject(new Error(_('DDEV command timed out')));
                        } else if (this._cancellable.is_cancelled()
                            || options.cancellable?.is_cancelled()) {
                            reject(new Error(_('DDEV command was cancelled')));
                        } else if (!process.get_successful()) {
                            reject(this._commandError(
                                stdout,
                                stderr,
                                process.get_exit_status(),
                            ));
                        } else {
                            resolve(stdout ?? '');
                        }
                    } catch (error) {
                        reject(command.timedOut
                            ? new Error(_('DDEV command timed out'))
                            : error);
                    }
                },
            );
        });
    }

    private _releaseCommand(command: ActiveCommand): void {
        this._activeCommands.delete(command);
        if (command.lifecycleCancellationId !== 0) {
            this._cancellable.disconnect(command.lifecycleCancellationId);
            command.lifecycleCancellationId = 0;
        }
        if (command.operationCancellationId !== 0) {
            command.operationCancellable?.disconnect(command.operationCancellationId);
            command.operationCancellationId = 0;
        }
        if (command.timeoutId !== 0) {
            GLib.Source.remove(command.timeoutId);
            command.timeoutId = 0;
        }
    }

    private _commandError(
        stdout: string | null,
        stderr: string | null,
        exitStatus: number,
    ): Error {
        const stderrMessage = stderr?.trim();
        if (stderrMessage)
            return new Error(stderrMessage);

        try {
            const response: unknown = JSON.parse(stdout ?? '');
            if (typeof response === 'object'
                && response !== null
                && !Array.isArray(response)
                && typeof (response as Record<string, unknown>).msg === 'string') {
                return new Error((response as Record<string, string>).msg);
            }
        } catch {
            // Fall back to the process exit status when stdout is not DDEV JSON.
        }

        return new Error(formatMessage(
            _('ddev exited with status {status}'),
            {status: exitStatus},
        ));
    }
}
