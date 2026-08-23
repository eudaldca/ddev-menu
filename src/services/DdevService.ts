import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import type {
    DdevAction,
    DdevProject,
    DdevProjectDetails,
    JsonObject,
} from '../types/DdevTypes.js';
import {formatMessage} from '../utils/FormatMessage.js';

export class DdevService {
    private constructor() {}

    static globalConfigDirectory(
        executable: string | null,
        cancellable: Gio.Cancellable,
    ): Promise<string> {
        if (executable === null) {
            return Promise.reject(new Error(
                _('ddev was not found in the GNOME Shell PATH'),
            ));
        }

        let process: Gio.Subprocess;
        try {
            process = Gio.Subprocess.new(
                [executable, 'version'],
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
                        reject(this.commandError(
                            stdout,
                            stderr,
                            process.get_exit_status(),
                        ));
                        return;
                    }

                    const match = /^[ \t]*global-ddev-dir[ \t]+(.+?)[ \t]*$/m
                        .exec(stdout ?? '');
                    const configDirectory = match?.[1].trim();
                    if (configDirectory === undefined
                        || configDirectory === ''
                        || !GLib.path_is_absolute(configDirectory)) {
                        reject(new Error(
                            'DDEV version did not return a valid global-ddev-dir',
                        ));
                        return;
                    }

                    resolve(configDirectory);
                } catch (error) {
                    reject(error);
                }
            });
        });
    }

    static list(executable: string | null): Promise<DdevProject[]> {
        if (executable === null) {
            return Promise.reject(new Error(_('ddev was not found in the GNOME Shell PATH')));
        }

        let process: Gio.Subprocess;
        try {
            process = Gio.Subprocess.new(
                [executable, 'list', '--json-output'],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
            );
        } catch (error) {
            return Promise.reject(error);
        }

        return new Promise((resolve, reject) => {
            process.communicate_utf8_async(null, null, (_source, result) => {
                try {
                    const [, stdout, stderr] = process.communicate_utf8_finish(result);

                    if (!process.get_successful()) {
                        reject(this.commandError(
                            stdout,
                            stderr,
                            process.get_exit_status(),
                        ));
                        return;
                    }

                    resolve(this.parseProjects(stdout ?? ''));
                } catch (error) {
                    reject(error);
                }
            });
        });
    }

    static stopAll(executable: string | null): Promise<void> {
        return this.runGlobalCommand(executable, ['stop', '--all']);
    }

    static powerOff(executable: string | null): Promise<void> {
        return this.runGlobalCommand(executable, ['poweroff']);
    }

    static describe(
        executable: string | null,
        project: DdevProject,
    ): Promise<DdevProjectDetails> {
        if (executable === null) {
            return Promise.reject(new Error(_('ddev was not found in the GNOME Shell PATH')));
        }

        if (project.appRoot === '') {
            return Promise.reject(new Error(
                formatMessage(
                    _('DDEV did not provide a project directory for {project}'),
                    {project: project.name},
                ),
            ));
        }

        let process: Gio.Subprocess;
        try {
            const launcher = new Gio.SubprocessLauncher({
                flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
            });
            launcher.set_cwd(project.appRoot);
            process = launcher.spawnv([executable, 'describe', '--json-output']);
        } catch (error) {
            return Promise.reject(error);
        }

        return new Promise((resolve, reject) => {
            process.communicate_utf8_async(null, null, (_source, result) => {
                try {
                    const [, stdout, stderr] = process.communicate_utf8_finish(result);

                    if (!process.get_successful()) {
                        reject(this.commandError(
                            stdout,
                            stderr,
                            process.get_exit_status(),
                        ));
                        return;
                    }

                    resolve(this.parseProjectDetails(stdout ?? ''));
                } catch (error) {
                    reject(error);
                }
            });
        });
    }

    static async runAction(
        executable: string | null,
        project: DdevProject,
        action: DdevAction,
    ): Promise<void> {
        await this.runProjectCommand(executable, project, [action]);
    }

    static async setXdebug(
        executable: string | null,
        project: DdevProject,
        enable: boolean,
    ): Promise<void> {
        await this.runProjectCommand(executable, project, [
            'xdebug',
            enable ? 'on' : 'off',
        ]);
    }

    static async xdebugStatus(
        executable: string | null,
        project: DdevProject,
    ): Promise<boolean> {
        const output = await this.runProjectCommand(
            executable,
            project,
            ['xdebug', 'status'],
        );
        const status = output.trim().toLowerCase();
        if (status.includes('disabled'))
            return false;
        if (status.includes('enabled'))
            return true;

        throw new Error(formatMessage(
            _('DDEV returned an unknown Xdebug status: {status}'),
            {status: output.trim()},
        ));
    }

    private static runProjectCommand(
        executable: string | null,
        project: DdevProject,
        args: string[],
    ): Promise<string> {
        if (executable === null) {
            return Promise.reject(new Error(_('ddev was not found in the GNOME Shell PATH')));
        }

        if (project.appRoot === '') {
            return Promise.reject(new Error(
                formatMessage(
                    _('DDEV did not provide a project directory for {project}'),
                    {project: project.name},
                ),
            ));
        }

        let process: Gio.Subprocess;
        try {
            const launcher = new Gio.SubprocessLauncher({
                flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
            });
            launcher.set_cwd(project.appRoot);
            process = launcher.spawnv([executable, ...args, '--json-output']);
        } catch (error) {
            return Promise.reject(error);
        }

        return new Promise((resolve, reject) => {
            process.communicate_utf8_async(null, null, (_source, result) => {
                try {
                    const [, stdout, stderr] = process.communicate_utf8_finish(result);

                    if (!process.get_successful()) {
                        reject(this.commandError(
                            stdout,
                            stderr,
                            process.get_exit_status(),
                        ));
                        return;
                    }

                    resolve(stdout ?? '');
                } catch (error) {
                    reject(error);
                }
            });
        });
    }

    private static runGlobalCommand(
        executable: string | null,
        args: string[],
    ): Promise<void> {
        if (executable === null) {
            return Promise.reject(new Error(_('ddev was not found in the GNOME Shell PATH')));
        }

        let process: Gio.Subprocess;
        try {
            process = Gio.Subprocess.new(
                [executable, ...args, '--json-output'],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
            );
        } catch (error) {
            return Promise.reject(error);
        }

        return new Promise((resolve, reject) => {
            process.communicate_utf8_async(null, null, (_source, result) => {
                try {
                    const [, stdout, stderr] = process.communicate_utf8_finish(result);

                    if (!process.get_successful()) {
                        reject(this.commandError(
                            stdout,
                            stderr,
                            process.get_exit_status(),
                        ));
                        return;
                    }

                    resolve();
                } catch (error) {
                    reject(error);
                }
            });
        });
    }

    private static parseProjects(stdout: string): DdevProject[] {
        const response: unknown = JSON.parse(stdout);

        if (!this.isJsonObject(response))
            throw new Error(_('DDEV returned an invalid response'));

        if (!Array.isArray(response.raw)) {
            const message = typeof response.msg === 'string'
                ? response.msg
                : _('DDEV did not return a project list');
            throw new Error(message);
        }

        return response.raw
            .filter(project => this.isJsonObject(project))
            .filter(project => typeof project.name === 'string')
            .map(project => {
                const status = typeof project.status === 'string'
                    ? project.status
                    : 'unknown';

                return {
                    appRoot: typeof project.approot === 'string'
                        ? project.approot
                        : '',
                    mailpitUrl: this.httpUrl(project.mailpit_https_url)
                        ?? this.httpUrl(project.mailpit_url),
                    name: project.name as string,
                    nodejsVersion: this.stringValue(project.nodejs_version),
                    primaryUrl: this.httpUrl(project.primary_url)
                        ?? this.httpUrl(project.httpsurl)
                        ?? this.httpUrl(project.httpurl),
                    status,
                    statusDescription: typeof project.status_desc === 'string'
                        ? project.status_desc
                        : status,
                };
            })
            .sort((left, right) => left.name.localeCompare(right.name));
    }

    private static parseProjectDetails(stdout: string): DdevProjectDetails {
        const response: unknown = JSON.parse(stdout);

        if (!this.isJsonObject(response) || !this.isJsonObject(response.raw)) {
            const message = this.isJsonObject(response)
                && typeof response.msg === 'string'
                ? response.msg
                : _('DDEV did not return project details');
            throw new Error(message);
        }

        const databaseType = this.stringValue(response.raw.database_type);
        const databaseVersion = this.stringValue(response.raw.database_version);
        const database = databaseType === null
            ? null
            : databaseVersion === null
                ? databaseType
                : `${databaseType}:${databaseVersion}`;
        const services = this.isJsonObject(response.raw.services)
            ? response.raw.services
            : null;
        const xhguiService = services !== null
            && this.isJsonObject(services.xhgui)
            ? services.xhgui
            : null;

        return {
            database,
            nodejsVersion: this.stringValue(response.raw.nodejs_version),
            phpVersion: this.stringValue(response.raw.php_version),
            primaryUrl: this.httpUrl(response.raw.primary_url)
                ?? this.httpUrl(response.raw.httpsurl)
                ?? this.httpUrl(response.raw.httpurl),
            webserverType: this.stringValue(response.raw.webserver_type),
            xdebugEnabled: typeof response.raw.xdebug_enabled === 'boolean'
                ? response.raw.xdebug_enabled
                : null,
            xhguiRunning: xhguiService?.status === 'running',
            xhguiUrl: this.httpUrl(response.raw.xhgui_https_url)
                ?? this.httpUrl(response.raw.xhgui_url),
        };
    }

    private static commandError(
        stdout: string | null,
        stderr: string | null,
        exitStatus: number,
    ): Error {
        const stderrMessage = stderr?.trim();
        if (stderrMessage)
            return new Error(stderrMessage);

        try {
            const response: unknown = JSON.parse(stdout ?? '');
            if (this.isJsonObject(response) && typeof response.msg === 'string')
                return new Error(response.msg);
        } catch {
            // Fall back to the process exit status when stdout is not DDEV JSON.
        }

        return new Error(formatMessage(
            _('ddev exited with status {status}'),
            {status: exitStatus},
        ));
    }

    private static isJsonObject(value: unknown): value is JsonObject {
        return typeof value === 'object'
            && value !== null
            && !Array.isArray(value);
    }

    private static httpUrl(value: unknown): string | null {
        return typeof value === 'string' && /^https?:\/\//.test(value)
            ? value
            : null;
    }

    private static stringValue(value: unknown): string | null {
        return typeof value === 'string' && value !== '' ? value : null;
    }
}
