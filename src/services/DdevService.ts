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
import {DdevCommandRunner} from './DdevCommandRunner.js';

export class DdevService {
    constructor(private readonly _runner: DdevCommandRunner) {}

    globalConfigDirectory(cancellable?: Gio.Cancellable): Promise<string> {
        return this._runner.run(['version'], {cancellable}).then(stdout => {
            const match = /^[ \t]*global-ddev-dir[ \t]+(.+?)[ \t]*$/m.exec(stdout);
            const configDirectory = match?.[1].trim();
            if (configDirectory === undefined
                || configDirectory === ''
                || !GLib.path_is_absolute(configDirectory)) {
                throw new Error(
                    'DDEV version did not return a valid global-ddev-dir',
                );
            }

            return configDirectory;
        });
    }

    async list(cancellable?: Gio.Cancellable): Promise<DdevProject[]> {
        return this.parseProjects(await this._runner.run(
            ['list', '--json-output'],
            {cancellable},
        ));
    }

    async stopAll(cancellable?: Gio.Cancellable): Promise<void> {
        await this.runGlobalCommand(['stop', '--all'], cancellable);
    }

    async powerOff(cancellable?: Gio.Cancellable): Promise<void> {
        await this.runGlobalCommand(['poweroff'], cancellable);
    }

    async describe(
        project: DdevProject,
        cancellable?: Gio.Cancellable,
    ): Promise<DdevProjectDetails> {
        if (project.appRoot === '') {
            return Promise.reject(new Error(
                formatMessage(
                    _('DDEV did not provide a project directory for {project}'),
                    {project: project.name},
                ),
            ));
        }

        const stdout = await this._runner.run(
            ['describe', '--json-output'],
            {cancellable, cwd: project.appRoot},
        );
        return this.parseProjectDetails(stdout);
    }

    async runAction(
        project: DdevProject,
        action: DdevAction,
        cancellable?: Gio.Cancellable,
    ): Promise<void> {
        await this.runProjectCommand(project, [action], cancellable);
    }

    async runActions(
        projects: DdevProject[],
        action: DdevAction,
        cancellable?: Gio.Cancellable,
    ): Promise<void> {
        if (projects.length === 0)
            return;

        await this.runGlobalCommand([action, ...projects.map(project => project.name)], cancellable);
    }

    async setXdebug(
        project: DdevProject,
        enable: boolean,
        cancellable?: Gio.Cancellable,
    ): Promise<void> {
        await this.runProjectCommand(project, [
            'xdebug',
            enable ? 'on' : 'off',
        ], cancellable);
    }

    async xdebugStatus(
        project: DdevProject,
        cancellable?: Gio.Cancellable,
    ): Promise<boolean> {
        const output = await this.runProjectCommand(project, ['xdebug', 'status'], cancellable);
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

    private runProjectCommand(
        project: DdevProject,
        args: string[],
        cancellable?: Gio.Cancellable,
    ): Promise<string> {
        if (project.appRoot === '') {
            return Promise.reject(new Error(
                formatMessage(
                    _('DDEV did not provide a project directory for {project}'),
                    {project: project.name},
                ),
            ));
        }

        return this._runner.run([...args, '--json-output'], {
            cancellable,
            cwd: project.appRoot,
        });
    }

    private runGlobalCommand(
        args: string[],
        cancellable?: Gio.Cancellable,
    ): Promise<void> {
        return this._runner.run([...args, '--json-output'], {cancellable})
            .then(() => undefined);
    }

    private parseProjects(stdout: string): DdevProject[] {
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

    private parseProjectDetails(stdout: string): DdevProjectDetails {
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

    private isJsonObject(value: unknown): value is JsonObject {
        return typeof value === 'object'
            && value !== null
            && !Array.isArray(value);
    }

    private httpUrl(value: unknown): string | null {
        return typeof value === 'string' && /^https?:\/\//.test(value)
            ? value
            : null;
    }

    private stringValue(value: unknown): string | null {
        return typeof value === 'string' && value !== '' ? value : null;
    }
}
