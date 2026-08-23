import Gio from 'gi://Gio';

import {DdevService} from './DdevService.js';
import type {DdevProject, DdevProjectDetails} from '../types/DdevTypes.js';

type PreloadOptions = {
    onError: (project: DdevProject, error: unknown) => void;
    skip: (project: DdevProject) => boolean;
};

export class ProjectDetailsStore {
    private _details = new Map<string, DdevProjectDetails>();
    private _requests = new Map<string, Promise<DdevProjectDetails>>();
    private _requestedThisSession = new Set<string>();
    private _versions = new Map<string, number>();

    constructor(
        private readonly _getExecutable: () => string | null,
        private readonly _cancellable: Gio.Cancellable,
    ) {}

    static key(project: DdevProject): string {
        return project.appRoot !== '' ? project.appRoot : project.name;
    }

    beginMenuSession(): void {
        this._requestedThisSession.clear();
    }

    clear(): void {
        for (const key of this._requests.keys())
            this._versions.set(key, (this._versions.get(key) ?? 0) + 1);

        this._details.clear();
        this._requests.clear();
        this._requestedThisSession.clear();
    }

    delete(project: DdevProject): void {
        this._details.delete(ProjectDetailsStore.key(project));
    }

    deleteByKey(key: string): void {
        this._details.delete(key);
    }

    get(project: DdevProject): DdevProjectDetails | undefined {
        return this._details.get(ProjectDetailsStore.key(project));
    }

    getVersion(project: DdevProject): number {
        return this._versions.get(ProjectDetailsStore.key(project)) ?? 0;
    }

    hasPendingRequest(project: DdevProject): boolean {
        return this._requests.has(ProjectDetailsStore.key(project));
    }

    invalidateRequests(project: DdevProject): void {
        const key = ProjectDetailsStore.key(project);
        this._versions.set(key, (this._versions.get(key) ?? 0) + 1);
        this._requests.delete(key);
    }

    isVersionCurrent(project: DdevProject, version: number): boolean {
        return this.getVersion(project) === version;
    }

    preload(projects: DdevProject[], options: PreloadOptions): void {
        for (const project of projects) {
            const key = ProjectDetailsStore.key(project);
            if (this._requestedThisSession.has(key) || options.skip(project))
                continue;

            this._requestedThisSession.add(key);
            const version = this.getVersion(project);
            void this.request(project).catch(error => {
                if (!options.skip(project) && this.isVersionCurrent(project, version))
                    options.onError(project, error);
            });
        }
    }

    request(project: DdevProject): Promise<DdevProjectDetails> {
        const key = ProjectDetailsStore.key(project);
        const existingRequest = this._requests.get(key);
        if (existingRequest !== undefined)
            return existingRequest;

        const version = this.getVersion(project);
        const executable = this._getExecutable();
        const xdebugStatus = project.status === 'running'
            ? DdevService.xdebugStatus(executable, project, this._cancellable)
                .catch(() => null)
            : Promise.resolve(null);
        const request = Promise.all([
            DdevService.describe(executable, project, this._cancellable),
            xdebugStatus,
        ]).then(([details, liveXdebugStatus]) => {
            if (liveXdebugStatus !== null) {
                details = {
                    ...details,
                    xdebugEnabled: liveXdebugStatus,
                };
            }
            if ((this._versions.get(key) ?? 0) === version)
                this._details.set(key, details);
            return details;
        });
        this._requests.set(key, request);
        request.then(
            () => this._deleteRequest(key, request),
            () => this._deleteRequest(key, request),
        );
        return request;
    }

    set(project: DdevProject, details: DdevProjectDetails): void {
        this._details.set(ProjectDetailsStore.key(project), details);
    }

    private _deleteRequest(
        key: string,
        request: Promise<DdevProjectDetails>,
    ): void {
        if (this._requests.get(key) === request)
            this._requests.delete(key);
    }
}
