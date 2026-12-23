import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {
    gettext as _,
} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {DesktopLauncher} from '../services/DesktopLauncher.js';
import {DdevService} from '../services/DdevService.js';
import {ProjectDetailsStore} from '../services/ProjectDetailsStore.js';
import {
    DEFAULT_APPRECIATION_MESSAGE,
    DDEV_SPONSOR_URL,
} from '../services/SponsorshipService.js';
import type {DdevProject} from '../types/DdevTypes.js';
import {DdevExecutable} from '../utils/DdevExecutable.js';
import {ErrorUtils} from '../utils/ErrorUtils.js';
import {formatMessage} from '../utils/FormatMessage.js';
import {
    DdevMenuHeaderPresentation,
    type DdevMenuHeaderAction,
} from './DdevMenuHeaderPresentation.js';
import {MotdPresentation} from './MotdPresentation.js';
import {ProjectActionController} from './ProjectActionController.js';
import {
    ProjectMenuItem,
    type ProjectMenuVisibility,
} from './ProjectMenuItem.js';
import {ProjectSubmenuPresentation} from './ProjectSubmenuPresentation.js';

export class DdevIndicator extends PanelMenu.Button {
    private readonly _cancellable = new Gio.Cancellable();
    private _requestId = 0;
    private _menuGeneration = 0;
    private _destroyed = false;
    private _projects: DdevProject[] | null = null;
    private _detailsStore: ProjectDetailsStore | undefined;
    private _ddev!: DdevService;
    private _projectActions: ProjectActionController | undefined;
    private _settings!: Gio.Settings;
    private _settingsChangedId = 0;
    private _openPreferences: (() => void) | null = null;
    private _onProjectAction: (() => void) | null = null;
    private _onMotdMenuClosed: (() => void) | null = null;
    private _onMotdRefreshRequested: (() => void) | null = null;
    private _headerPresentation: DdevMenuHeaderPresentation | undefined;
    private _motdPresentation: MotdPresentation | undefined;
    private _submenuPresentation: ProjectSubmenuPresentation | undefined;
    private _globalActionRunning = false;
    private _icon: St.Icon | undefined;
    private _extensionPath = '';
    private _menuOpenStateChangedId = 0;
    private readonly _projectItems: ProjectMenuItem[] = [];

    private get _popupMenu(): PopupMenu.PopupMenu {
        return this.menu as PopupMenu.PopupMenu;
    }

    override _init(): void {
        super._init(0.0, _('DDEV projects'));
    }

    initialize(
        extensionPath: string,
        settings: Gio.Settings,
        ddev: DdevService,
        openPreferences: () => void,
        onProjectAction: () => void,
        onMotdRefreshRequested: () => void,
        onMotdMenuClosed: () => void,
    ): void {
        this._extensionPath = extensionPath;
        this._settings = settings;
        this._ddev = ddev;
        this._showMessage(_('Open the menu to load DDEV projects'));
        this._icon = new St.Icon({
            gicon: this._iconForFile('ddev-mark.svg'),
            style_class: 'system-status-icon',
        });
        this.add_child(this._icon);
        this._syncIcon();
        this._openPreferences = openPreferences;
        this._onProjectAction = onProjectAction;
        this._onMotdRefreshRequested = onMotdRefreshRequested;
        this._onMotdMenuClosed = onMotdMenuClosed;
        this._headerPresentation = new DdevMenuHeaderPresentation({
            onGlobalAction: action => void this._runGlobalAction(action),
            onOpenPreferences: () => {
                this._popupMenu.close();
                this._openPreferences?.();
            },
            onOpenSponsor: () => {
                this._popupMenu.close();
                this._openUri(_('Open DDEV sponsor page'), DDEV_SPONSOR_URL);
            },
        }, DEFAULT_APPRECIATION_MESSAGE, {
            poweroff: this._showAction('show-poweroff'),
            sponsorship: this._showAction('show-sponsorship'),
            stopAll: this._showAction('show-stop-all'),
        });
        this._motdPresentation = new MotdPresentation();
        this._detailsStore = new ProjectDetailsStore(
            this._ddev,
            this._cancellable,
        );
        this._projectActions = new ProjectActionController(this._ddev, this._detailsStore, {
            getActionDebounceMs: () => this._settings.get_uint('project-action-debounce-ms'),
            getMenuGeneration: () => this._menuGeneration,
            invalidateProjectListRequest: () => this._requestId++,
            onProjectsRefreshed: projects => {
                this._projects = projects;
            },
        });
        this._submenuPresentation = new ProjectSubmenuPresentation(this._popupMenu);
        this._submenuPresentation.initialize();
        this._settingsChangedId = this._settings.connect(
            'changed',
            (_settings, key) => this._onSettingChanged(key),
        );

        this._menuOpenStateChangedId = this._popupMenu.connect('open-state-changed', (_menu, isOpen) => {
            if (isOpen) {
                this._onMotdRefreshRequested?.();
                this._detailsStore?.beginMenuSession();
                if (this._projects !== null) {
                    void this._preloadProjectDetails(this._projects);
                    this._showProjects(this._projects);
                }

                this._queueRefresh();
            } else {
                this._onMotdMenuClosed?.();
            }
        });
        this._queueRefresh();
    }

    setAppreciationMessage(message: string): void {
        this._headerPresentation?.setAppreciationMessage(message);
    }

    setSponsorshipVisible(visible: boolean): void {
        this._headerPresentation?.setSponsorshipVisible(visible);
    }

    setMotdMessage(message: string): void {
        this._motdPresentation?.setMessage(message);
    }

    isMenuOpen(): boolean {
        return this._popupMenu.isOpen;
    }

    async refresh(): Promise<void> {
        if (this._globalActionRunning)
            return;

        const requestId = ++this._requestId;
        const executable = this._ddevExecutable();
        if (executable === null) {
            this._projects = null;
            this._detailsStore?.clear();
            this._showError(DdevExecutable.missingMessage(this._settings));
            return;
        }

        if (this._projects === null)
            this._showMessage(_('Loading DDEV projects…'));

        let projects: DdevProject[];
        try {
            projects = await this._ddev.list(this._cancellable);
        } catch (error) {
            if (this._destroyed || requestId !== this._requestId)
                return;

            if (this._projects === null) {
                this._showError(formatMessage(
                    _('Unable to list projects: {error}'),
                    {error: ErrorUtils.message(error)},
                ));
            } else {
                console.warn(formatMessage(
                    _('Unable to refresh DDEV projects: {error}'),
                    {error: ErrorUtils.message(error)},
                ));
            }
            return;
        }

        if (this._destroyed || requestId !== this._requestId)
            return;

        if (this._projects !== null && this._projectsEqual(this._projects, projects))
            return;

        this._projects = projects;
        if (this._popupMenu.isOpen)
            void this._preloadProjectDetails(projects);
        this._showProjects(projects);
    }

    override destroy(): void {
        this._destroyed = true;
        this._cancellable.cancel();
        this._requestId++;
        if (this._settingsChangedId !== 0) {
            this._settings.disconnect(this._settingsChangedId);
            this._settingsChangedId = 0;
        }
        if (this._menuOpenStateChangedId !== 0) {
            this._popupMenu.disconnect(this._menuOpenStateChangedId);
            this._menuOpenStateChangedId = 0;
        }
        this._destroyProjectItems();
        this._extensionPath = '';
        this._openPreferences = null;
        this._onProjectAction = null;
        this._onMotdMenuClosed = null;
        this._onMotdRefreshRequested = null;
        this._projectActions?.destroy();
        this._projectActions = undefined;
        this._detailsStore?.clear();
        this._detailsStore = undefined;
        this._headerPresentation = undefined;
        this._motdPresentation = undefined;
        this._submenuPresentation?.destroy();
        this._submenuPresentation = undefined;
        this._icon = undefined;
        super.destroy();
    }

    private _ddevExecutable(): string | null {
        return DdevExecutable.find(this._settings);
    }

    private _onSettingChanged(key: string): void {
        if (key === 'menu-icon-style') {
            this._syncIcon();
            return;
        }

        if (key === 'show-stop-all') {
            this._headerPresentation?.setStopAllVisible(this._showAction(key));
            return;
        }

        if (key === 'show-poweroff') {
            this._headerPresentation?.setPoweroffVisible(this._showAction(key));
            return;
        }

        if (key === 'show-sponsorship') {
            this.setSponsorshipVisible(this._showAction(key));
            return;
        }

        if (key === 'ddev-binary') {
            this._requestId++;
            this._projects = null;
            this._detailsStore?.clear();
            this._showMessage(_('Loading DDEV projects…'));
            this._queueRefresh();
            return;
        }

        if (key.startsWith('show-') && this._projects !== null)
            this._showProjects(this._projects);
    }

    private _syncIcon(): void {
        const icon = this._icon;
        if (icon === undefined)
            return;

        const isMonochrome = this._settings.get_string('menu-icon-style') === 'monochrome';
        icon.gicon = this._iconForFile(isMonochrome ? 'ddev-symbolic.svg' : 'ddev-mark.svg');
    }

    private _iconForFile(filename: string): Gio.Icon {
        return Gio.FileIcon.new(
            Gio.File.new_for_path(this._extensionPath)
                .get_child('icons')
                .get_child(filename),
        );
    }

    private _showAction(key: string): boolean {
        return this._settings.get_boolean(key);
    }

    private _resetMenu(): void {
        this._menuGeneration++;
        this._submenuPresentation?.reset();
        this._destroyProjectItems();
        this._popupMenu.removeAll();

        const header = this._headerPresentation?.create(!this._globalActionRunning);
        if (header !== undefined)
            this._popupMenu.addMenuItem(header);
        const motd = this._motdPresentation?.create();
        if (motd !== undefined)
            this._popupMenu.addMenuItem(motd);
        this._popupMenu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
    }

    private async _runGlobalAction(action: DdevMenuHeaderAction): Promise<void> {
        if (this._globalActionRunning)
            return;

        const previousStates = this._projects?.map(project => ({
            project,
            status: project.status,
            statusDescription: project.statusDescription,
        })) ?? [];
        this._globalActionRunning = true;
        this._requestId++;
        if (this._projects === null) {
            this._showMessage(_('Running DDEV command…'));
        } else {
            for (const project of this._projects) {
                if (project.status !== 'running')
                    continue;

                project.status = 'stopping';
                project.statusDescription = 'stopping';
            }
            this._showProjects(this._projects);
        }

        try {
            if (action === 'stop')
                await this._ddev.stopAll(this._cancellable);
            else
                await this._ddev.powerOff(this._cancellable);
        } catch (error) {
            if (this._destroyed)
                return;

            this._globalActionRunning = false;
            for (const previousState of previousStates) {
                previousState.project.status = previousState.status;
                previousState.project.statusDescription = previousState.statusDescription;
            }
            const label = action === 'stop' ? _('stop all projects') : _('power off DDEV');
            const message = formatMessage(
                _('Unable to {action}: {error}'),
                {action: label, error: ErrorUtils.message(error)},
            );
            this._showError(message);
            Main.notifyError(_('DDEV menu'), message);
            return;
        }

        if (this._destroyed)
            return;

        this._globalActionRunning = false;
        this._projects = null;
        this._detailsStore?.clear();
        this._queueRefresh();
    }

    private _queueRefresh(): void {
        void this.refresh().catch(error => {
            if (!this._destroyed)
                console.error('Unable to render DDEV projects', error);
        });
    }

    private _showMessage(message: string): void {
        this._resetMenu();

        const item = new PopupMenu.PopupMenuItem(message, {
            reactive: false,
            can_focus: false,
        });
        item.label.add_style_class_name('ddev-menu-message');
        this._popupMenu.addMenuItem(item);
    }

    private _showError(message: string): void {
        this._resetMenu();

        const item = new PopupMenu.PopupMenuItem(message, {
            reactive: false,
            can_focus: false,
        });
        item.label.add_style_class_name('ddev-menu-error');
        this._popupMenu.addMenuItem(item);
    }

    private _showProjects(projects: DdevProject[]): void {
        this._resetMenu();

        if (projects.length === 0) {
            const emptyItem = new PopupMenu.PopupMenuItem(_('No DDEV projects found'), {
                reactive: false,
                can_focus: false,
            });
            emptyItem.label.add_style_class_name('ddev-menu-message');
            this._popupMenu.addMenuItem(emptyItem);
        } else {
            for (const project of projects)
                this._popupMenu.addMenuItem(this._createProjectItem(project));
        }

    }

    private _projectsEqual(left: DdevProject[], right: DdevProject[]): boolean {
        return left.length === right.length && left.every((project, index) => {
            const candidate = right[index];
            return project.appRoot === candidate.appRoot
                && project.mailpitUrl === candidate.mailpitUrl
                && project.name === candidate.name
                && project.nodejsVersion === candidate.nodejsVersion
                && project.primaryUrl === candidate.primaryUrl
                && project.status === candidate.status
                && project.statusDescription === candidate.statusDescription;
        });
    }

    private _createProjectItem(project: DdevProject): PopupMenu.PopupSubMenuMenuItem {
        const visibility: ProjectMenuVisibility = {
            openFiles: this._showAction('show-open-files'),
            openMailpit: this._showAction('show-open-mailpit'),
            openSite: this._showAction('show-open-site'),
            openTerminal: this._showAction('show-open-terminal'),
            openXhgui: this._showAction('show-open-xhgui'),
            restart: this._showAction('show-restart'),
            startStop: this._showAction('show-start-stop'),
            xdebug: this._showAction('show-xdebug'),
        };
        const cachedDetails = this._detailsStore?.get(project);
        const lifecycleAction = this._projectActions?.getLifecycleAction(project) ?? null;
        const menuGeneration = this._menuGeneration;
        let detailsRequested = false;
        const view = new ProjectMenuItem(
            project,
            cachedDetails ?? null,
            visibility,
            {
                onAction: () => this._onProjectAction?.(),
                onLifecycleAction: (action, projectView) => {
                    void this._projectActions?.runLifecycleAction(
                        project,
                        action,
                        projectView,
                    );
                },
                onOpenFiles: () => this._openProjectFolder(project),
                onOpenStateChanged: (isOpen, projectView) => {
                    this._submenuPresentation?.handleOpenState(projectView.actor, isOpen);
                    if (isOpen && !detailsRequested) {
                        detailsRequested = true;
                        void this._loadProjectDetails(project, projectView, menuGeneration);
                    }
                },
                onOpenTerminal: () => this._openTerminal(project),
                onOpenUri: (label, uri) => this._openUri(label, uri),
                onOpenXhgui: () => {
                    const details = this._detailsStore?.get(project);
                    if (details?.xhguiRunning && details.xhguiUrl !== null)
                        this._openUri(_('Open XHGui'), details.xhguiUrl);
                },
                onToggleXdebug: projectView => {
                    void this._projectActions?.toggleXdebug(project, projectView);
                },
            },
            this._globalActionRunning || lifecycleAction !== null,
            lifecycleAction,
        );
        this._projectItems.push(view);

        return view.actor;
    }

    private _destroyProjectItems(): void {
        for (const item of this._projectItems)
            item.destroy();
        this._projectItems.length = 0;
    }

    private async _preloadProjectDetails(projects: DdevProject[]): Promise<void> {
        await this._detailsStore?.preload(projects, {
            onError: (project, error) => {
                console.warn(formatMessage(
                    _('Unable to preload details for {project}: {error}'),
                    {project: project.name, error: ErrorUtils.message(error)},
                ));
            },
            skip: project => this._projectActions?.isLifecycleActionRunning(project) ?? false,
        });
    }

    private async _loadProjectDetails(
        project: DdevProject,
        view: ProjectMenuItem,
        menuGeneration: number,
    ): Promise<void> {
        if (this._destroyed || menuGeneration !== this._menuGeneration)
            return;

        const detailsStore = this._detailsStore;
        if (detailsStore === undefined)
            return;

        const detailVersion = detailsStore.getVersion(project);
        const cachedDetails = detailsStore.get(project);
        if (cachedDetails !== undefined) {
            view.setDetails(project, cachedDetails);

            if (!detailsStore.hasPendingRequest(project))
                return;
        }

        try {
            const details = await detailsStore.request(project);
            if (this._destroyed
                || menuGeneration !== this._menuGeneration
                || this._projectActions?.isLifecycleActionRunning(project)
                || !detailsStore.isVersionCurrent(project, detailVersion))
                return;

            view.setDetails(project, details);
        } catch (error) {
            if (this._destroyed
                || menuGeneration !== this._menuGeneration
                || this._projectActions?.isLifecycleActionRunning(project)
                || !detailsStore.isVersionCurrent(project, detailVersion))
                return;

            view.setDetailsUnavailable();
            console.warn(formatMessage(
                _('Unable to describe {project}: {error}'),
                {project: project.name, error: ErrorUtils.message(error)},
            ));
        }
    }

    private _openTerminal(project: DdevProject): void {
        try {
            DesktopLauncher.openTerminal(project.appRoot);
        } catch (error) {
            const message = formatMessage(
                _('Unable to open {project} in a terminal: {error}'),
                {project: project.name, error: ErrorUtils.message(error)},
            );
            this._showError(message);
            Main.notifyError(_('DDEV menu'), message);
        }
    }

    private _openProjectFolder(project: DdevProject): void {
        try {
            DesktopLauncher.openFolder(project.appRoot);
        } catch (error) {
            this._showLaunchError(_('Open project folder'), error);
        }
    }

    private _openUri(label: string, uri: string): void {
        try {
            DesktopLauncher.openUri(uri);
        } catch (error) {
            this._showLaunchError(label, error);
        }
    }

    private _showLaunchError(label: string, error: unknown): void {
        const message = formatMessage(
            _('{action} failed: {error}'),
            {action: label, error: ErrorUtils.message(error)},
        );
        this._showError(message);
        Main.notifyError(_('DDEV menu'), message);
    }
}

export const RegisteredDdevIndicator = GObject.registerClass(DdevIndicator);
