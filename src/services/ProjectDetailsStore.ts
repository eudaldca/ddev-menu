import Gio from 'gi://Gio';

import {DdevService} from './DdevService.js';
import type {DdevProject, DdevProjectDetails} from '../types/DdevTypes.js';

type PreloadOptions = {
    onError: (project: DdevProject, error: unknown) => void;
    skip: (project: DdevProject) => boolean;
};

export class ProjectDetailsStore {
    private static readonly MAX_CONCURRENT_OPERATIONS = 4;
    private static readonly PRELOAD_WORKERS = 2;

    private _activeOperationCount = 0;
    private _details = new Map<string, DdevProjectDetails>();
    private _loadedThisSession = new Set<string>();
    private _operationWaiters: Array<() => void> = [];
    private _preloadGeneration = 0;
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
        this._preloadGeneration++;
        this._loadedThisSession.clear();
        this._requestedThisSession.clear();
    }

    clear(): void {
        this._preloadGeneration++;
        for (const key of this._requests.keys())
            this._versions.set(key, (this._versions.get(key) ?? 0) + 1);

        this._details.clear();
        this._loadedThisSession.clear();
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

    async preload(
        projects: DdevProject[],
        options: PreloadOptions,
    ): Promise<void> {
        const candidates = projects.filter(project => {
            const key = ProjectDetailsStore.key(project);
            if (this._requestedThisSession.has(key) || options.skip(project))
                return false;

            this._requestedThisSession.add(key);
            return true;
        });
        const preloadGeneration = this._preloadGeneration;
        let nextCandidate = 0;
        const preloadNext = async (): Promise<void> => {
            while (preloadGeneration === this._preloadGeneration
                && !this._cancellable.is_cancelled()
                && nextCandidate < candidates.length) {
                const project = candidates[nextCandidate++];
                const key = ProjectDetailsStore.key(project);
                if (this._loadedThisSession.has(key) || options.skip(project))
                    continue;

                const version = this.getVersion(project);
                try {
                    await this.request(project);
                } catch (error) {
                    if (preloadGeneration === this._preloadGeneration
                        && !options.skip(project)
                        && this.isVersionCurrent(project, version))
                        options.onError(project, error);
                }
            }
        };
        const workerCount = Math.min(
            ProjectDetailsStore.PRELOAD_WORKERS,
            candidates.length,
        );

        await Promise.all(Array.from(
            {length: workerCount},
            () => preloadNext(),
        ));
    }

    request(project: DdevProject): Promise<DdevProjectDetails> {
        const key = ProjectDetailsStore.key(project);
        const existingRequest = this._requests.get(key);
        if (existingRequest !== undefined)
            return existingRequest;

        const version = this.getVersion(project);
        const xdebugStatus = project.status === 'running'
            ? this._runOperation(async () => {
                this._throwIfRequestIsStale(project, version);
                return DdevService.xdebugStatus(
                    this._getExecutable(),
                    project,
                    this._cancellable,
                );
            }).catch(() => null)
            : Promise.resolve(null);
        const request = Promise.all([
            this._runOperation(async () => {
                this._throwIfRequestIsStale(project, version);
                return DdevService.describe(
                    this._getExecutable(),
                    project,
                    this._cancellable,
                );
            }),
            xdebugStatus,
        ]).then(([details, liveXdebugStatus]) => {
            if (liveXdebugStatus !== null) {
                details = {
                    ...details,
                    xdebugEnabled: liveXdebugStatus,
                };
            }
            if ((this._versions.get(key) ?? 0) === version) {
                this._details.set(key, details);
                this._loadedThisSession.add(key);
            }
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

    private _acquireOperationSlot(): Promise<void> {
        if (this._activeOperationCount
            < ProjectDetailsStore.MAX_CONCURRENT_OPERATIONS) {
            this._activeOperationCount++;
            return Promise.resolve();
        }

        return new Promise(resolve => {
            this._operationWaiters.push(() => {
                this._activeOperationCount++;
                resolve();
            });
        });
    }

    private _releaseOperationSlot(): void {
        this._activeOperationCount--;
        this._operationWaiters.shift()?.();
    }

    private async _runOperation<T>(operation: () => Promise<T>): Promise<T> {
        await this._acquireOperationSlot();
        try {
            return await operation();
        } finally {
            this._releaseOperationSlot();
        }
    }

    private _throwIfRequestIsStale(
        project: DdevProject,
        version: number,
    ): void {
        if (this._cancellable.is_cancelled()
            || !this.isVersionCurrent(project, version))
            throw new Error('Project details request is no longer current');
    }
}
