import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {DdevService} from '../services/DdevService.js';
import {ProjectDetailsStore} from '../services/ProjectDetailsStore.js';
import type {
    DdevAction,
    DdevProject,
    DdevProjectDetails,
} from '../types/DdevTypes.js';
import {ErrorUtils} from '../utils/ErrorUtils.js';
import {formatMessage} from '../utils/FormatMessage.js';
import {ProjectMenuItem} from './ProjectMenuItem.js';

type ProjectActionControllerCallbacks = {
    getActionDebounceMs: () => number;
    getMenuGeneration: () => number;
    invalidateProjectListRequest: () => void;
    onProjectsRefreshed: (projects: DdevProject[]) => void;
};

type PendingActionBatch = {
    projects: DdevProject[];
    promise: Promise<void>;
    resolve: () => void;
    reject: (error: unknown) => void;
    timerId: number;
};

export class ProjectActionController {
    private readonly _cancellable = new Gio.Cancellable();
    private _destroyed = false;
    private _idleWaiters = new Map<number, (proceed: boolean) => void>();
    private _lifecycleActions = new Map<string, DdevAction>();
    private _xdebugToggles = new Set<string>();
    private readonly _pendingBatches = new Map<DdevAction, PendingActionBatch>();

    constructor(
        private readonly _ddev: DdevService,
        private readonly _detailsStore: ProjectDetailsStore,
        private readonly _callbacks: ProjectActionControllerCallbacks,
    ) {}

    destroy(): void {
        this._destroyed = true;
        this._cancellable.cancel();
        for (const batch of this._pendingBatches.values()) {
            GLib.Source.remove(batch.timerId);
            batch.reject(new Error('Project action cancelled'));
        }
        this._pendingBatches.clear();
        for (const [sourceId, resolve] of this._idleWaiters) {
            GLib.Source.remove(sourceId);
            resolve(false);
        }
        this._idleWaiters.clear();
        this._lifecycleActions.clear();
        this._xdebugToggles.clear();
    }

    isLifecycleActionRunning(project: DdevProject): boolean {
        return this._lifecycleActions.has(ProjectDetailsStore.key(project));
    }

    getLifecycleAction(project: DdevProject): DdevAction | null {
        return this._lifecycleActions.get(ProjectDetailsStore.key(project)) ?? null;
    }

    async runLifecycleAction(
        project: DdevProject,
        action: DdevAction,
        view: ProjectMenuItem,
    ): Promise<void> {
        const menuGeneration = this._callbacks.getMenuGeneration();
        const key = ProjectDetailsStore.key(project);

        if (this._lifecycleActions.has(key))
            return;

        this._lifecycleActions.set(key, action);
        this._callbacks.invalidateProjectListRequest();
        this._detailsStore.invalidateRequests(project);
        if (this._isCurrentMenu(menuGeneration))
            view.setXdebugPending();

        if (!await this._nextIdle()) {
            this._lifecycleActions.delete(key);
            return;
        }

        if (this._isCurrentMenu(menuGeneration))
            view.setLifecycleBusy(project, action);

        try {
            await this._queueAction(project, action);
        } catch (error) {
            this._lifecycleActions.delete(key);
            if (this._destroyed)
                return;

            if (this._isCurrentMenu(menuGeneration)) {
                view.setLifecycle(project, false);
                const details = this._detailsStore.get(project);
                if (details !== undefined)
                    view.setDetails(project, details);
            }
            const template = action === 'start'
                ? _('Unable to start {project}: {error}')
                : action === 'stop'
                    ? _('Unable to stop {project}: {error}')
                    : _('Unable to restart {project}: {error}');
            const message = formatMessage(template, {
                project: project.name,
                error: ErrorUtils.lastLineMessage(error),
            });
            Main.notifyError(_('DDEV menu'), message);
            return;
        }

        if (this._destroyed) {
            this._lifecycleActions.delete(key);
            return;
        }

        project.status = action === 'stop' ? 'stopped' : 'running';
        project.statusDescription = project.status;
        if (this._isCurrentMenu(menuGeneration)) {
            view.setLifecycle(project, true);
            view.clearRuntimeDetails(project);
        }

        await this._refreshProject(project, action, key);
        if (this._destroyed) {
            this._lifecycleActions.delete(key);
            return;
        }

        this._detailsStore.deleteByKey(key);
        this._detailsStore.delete(project);
        let details: DdevProjectDetails | null = null;
        try {
            details = await this._detailsStore.request(project);
        } catch (error) {
            console.warn(formatMessage(
                _('Unable to refresh details for {project}: {error}'),
                {project: project.name, error: ErrorUtils.message(error)},
            ));
        } finally {
            this._lifecycleActions.delete(key);
        }

        if (!this._isCurrentMenu(menuGeneration))
            return;

        view.setLifecycle(project, false);
        if (details !== null)
            view.setDetails(project, details);
        else
            view.clearRuntimeDetails(project);
    }

    async toggleXdebug(project: DdevProject, view: ProjectMenuItem): Promise<void> {
        const menuGeneration = this._callbacks.getMenuGeneration();
        const key = ProjectDetailsStore.key(project);
        if (this._xdebugToggles.has(key))
            return;

        this._xdebugToggles.add(key);
        if (this._isCurrentMenu(menuGeneration))
            view.setXdebugPending();

        try {
            if (!await this._nextIdle())
                return;

            if (this._detailsStore.hasPendingRequest(project)) {
                try {
                    await this._detailsStore.request(project);
                } catch {
                    // The current status check below will report unavailable state.
                }
            }
            if (this._destroyed)
                return;

            const currentDetails = this._detailsStore.get(project);
            if (currentDetails?.xdebugEnabled === null
                || currentDetails === undefined) {
                if (this._isCurrentMenu(menuGeneration))
                    view.setXdebug(project, null);
                const message = formatMessage(
                    _('Unable to determine the Xdebug status for {project}'),
                    {project: project.name},
                );
                Main.notifyError(_('DDEV menu'), message);
                return;
            }

            const enable = !currentDetails.xdebugEnabled;
            if (this._isCurrentMenu(menuGeneration))
                view.setXdebugPending();

            try {
                await this._ddev.setXdebug(project, enable, this._cancellable);
            } catch (error) {
                if (this._destroyed)
                    return;

                if (this._isCurrentMenu(menuGeneration))
                    view.setXdebug(project, currentDetails.xdebugEnabled);
                const message = formatMessage(
                    _('Unable to toggle Xdebug for {project}: {error}'),
                    {project: project.name, error: ErrorUtils.message(error)},
                );
                Main.notifyError(_('DDEV menu'), message);
                return;
            }

            if (this._destroyed)
                return;

            const optimisticDetails = {
                ...currentDetails,
                xdebugEnabled: enable,
            };
            this._detailsStore.set(project, optimisticDetails);
            if (this._isCurrentMenu(menuGeneration)) {
                view.setXdebug(project, enable);
                view.setXdebugPending();
            }

            try {
                const refreshedDetails = await this._detailsStore.request(project);
                if (this._isCurrentMenu(menuGeneration))
                    view.setXdebug(project, refreshedDetails.xdebugEnabled);
            } catch (error) {
                if (this._destroyed)
                    return;

                if (this._isCurrentMenu(menuGeneration))
                    view.setXdebug(project, enable);
                console.warn(formatMessage(
                    _('Xdebug was changed for {project}, but its status could not be refreshed: {error}'),
                    {project: project.name, error: ErrorUtils.message(error)},
                ));
            }
        } finally {
            this._xdebugToggles.delete(key);
        }
    }

    private _queueAction(project: DdevProject, action: DdevAction): Promise<void> {
        const delay = this._callbacks.getActionDebounceMs();
        let batch = this._pendingBatches.get(action);
        if (batch === undefined) {
            let resolve!: () => void;
            let reject!: (error: unknown) => void;
            const promise = new Promise<void>((onResolve, onReject) => {
                resolve = onResolve;
                reject = onReject;
            });
            batch = {projects: [], promise, resolve, reject, timerId: 0};
            this._pendingBatches.set(action, batch);
        }

        batch.projects.push(project);
        if (batch.timerId !== 0)
            GLib.Source.remove(batch.timerId);

        const pending = batch;
        batch.timerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            pending.timerId = 0;
            this._pendingBatches.delete(action);
            void this._ddev.runActions(pending.projects, action, this._cancellable)
                .then(pending.resolve, pending.reject);
            return GLib.SOURCE_REMOVE;
        });
        return batch.promise;
    }

    private _isCurrentMenu(menuGeneration: number): boolean {
        return !this._destroyed
            && menuGeneration === this._callbacks.getMenuGeneration();
    }

    private _nextIdle(): Promise<boolean> {
        return new Promise(resolve => {
            const sourceId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                this._idleWaiters.delete(sourceId);
                resolve(true);
                return GLib.SOURCE_REMOVE;
            });
            this._idleWaiters.set(sourceId, resolve);
        });
    }

    private async _refreshProject(
        project: DdevProject,
        action: DdevAction,
        key: string,
    ): Promise<void> {
        try {
            const projects = await this._ddev.list(this._cancellable);
            if (this._destroyed)
                return;

            this._callbacks.onProjectsRefreshed(projects);
            const refreshedProject = projects.find(candidate =>
                ProjectDetailsStore.key(candidate) === key);
            if (refreshedProject !== undefined)
                Object.assign(project, refreshedProject);
        } catch (error) {
            console.warn(formatMessage(
                _('Unable to refresh {project} after {action}: {error}'),
                {
                    project: project.name,
                    action,
                    error: ErrorUtils.message(error),
                },
            ));
        }
    }
}
