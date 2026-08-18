import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {DdevService} from '../services/DdevService.js';
import type {
    DdevAction,
    DdevProject,
    DdevProjectDetails,
    ProjectDetailsView,
    ProjectInfoLabels,
    ProjectLifecycleView,
} from '../types/DdevTypes.js';
import {AsyncUtils} from '../utils/AsyncUtils.js';
import {ErrorUtils} from '../utils/ErrorUtils.js';
import {ProjectSubmenuPresentation} from './ProjectSubmenuPresentation.js';

export class DdevIndicator extends PanelMenu.Button {
    private _requestId = 0;
    private _menuGeneration = 0;
    private _destroyed = false;
    private _projects: DdevProject[] | null = null;
    private _projectDetails = new Map<string, DdevProjectDetails>();
    private _detailRequests = new Map<string, Promise<DdevProjectDetails>>();
    private _detailVersions = new Map<string, number>();
    private _detailsRequestedForOpen = new Set<string>();
    private _lifecycleActions = new Set<string>();
    private _settings!: Gio.Settings;
    private _settingsChangedId = 0;
    private _openPreferences: (() => void) | null = null;
    private _submenuPresentation: ProjectSubmenuPresentation | undefined;

    private get _popupMenu(): PopupMenu.PopupMenu {
        return this.menu as PopupMenu.PopupMenu;
    }

    override _init(): void {
        super._init(0.0, 'DDEV projects');

        const extension = Extension.lookupByURL(import.meta.url);
        const iconFile = extension?.dir
            .get_child('icons')
            .get_child('ddev-mark.svg');

        this.add_child(new St.Icon({
            gicon: iconFile !== undefined
                ? Gio.FileIcon.new(iconFile)
                : Gio.icon_new_for_string('network-server-symbolic'),
            style_class: 'system-status-icon',
        }));

        this._showMessage('Open the menu to load DDEV projects');
    }

    initialize(settings: Gio.Settings, openPreferences: () => void): void {
        this._settings = settings;
        this._openPreferences = openPreferences;
        this._submenuPresentation = new ProjectSubmenuPresentation(this._popupMenu);
        this._submenuPresentation.initialize();
        this._settingsChangedId = this._settings.connect(
            'changed',
            (_settings, key) => this._onSettingChanged(key),
        );

        this._popupMenu.connect('open-state-changed', (_menu, isOpen) => {
            if (isOpen) {
                this._detailsRequestedForOpen.clear();
                if (this._projects !== null) {
                    this._preloadProjectDetails(this._projects);
                    this._showProjects(this._projects);
                }

                void this.refresh();
            }
        });
        void this.refresh();
    }

    async refresh(): Promise<void> {
        const requestId = ++this._requestId;
        if (this._projects === null)
            this._showMessage('Loading DDEV projects…');

        try {
            const projects = await DdevService.list(this._ddevExecutable());
            if (this._destroyed || requestId !== this._requestId)
                return;

            this._projects = projects;
            if (this._popupMenu.isOpen)
                this._preloadProjectDetails(projects);
            this._showProjects(projects);
        } catch (error) {
            if (this._destroyed || requestId !== this._requestId)
                return;

            if (this._projects === null) {
                this._showError(`Unable to list projects: ${ErrorUtils.message(error)}`);
            } else {
                this._showProjects(this._projects);
                console.warn(`Unable to refresh DDEV projects: ${ErrorUtils.message(error)}`);
            }
        }
    }

    override destroy(): void {
        this._destroyed = true;
        this._requestId++;
        if (this._settingsChangedId !== 0) {
            this._settings.disconnect(this._settingsChangedId);
            this._settingsChangedId = 0;
        }
        this._openPreferences = null;
        this._submenuPresentation?.destroy();
        this._submenuPresentation = undefined;
        super.destroy();
    }

    private _ddevExecutable(): string | null {
        const configuredExecutable = this._settings.get_string('ddev-binary').trim();
        return configuredExecutable !== ''
            ? configuredExecutable
            : GLib.find_program_in_path('ddev');
    }

    private _onSettingChanged(key: string): void {
        if (key === 'ddev-binary') {
            this._requestId++;
            this._projects = null;
            this._projectDetails.clear();
            this._detailRequests.clear();
            this._detailsRequestedForOpen.clear();
            this._showMessage('Loading DDEV projects…');
            void this.refresh();
            return;
        }

        if (key.startsWith('show-') && this._projects !== null)
            this._showProjects(this._projects);
    }

    private _showAction(key: string): boolean {
        return this._settings.get_boolean(key);
    }

    private _resetMenu(): void {
        this._menuGeneration++;
        this._submenuPresentation?.reset();
        this._popupMenu.removeAll();

        const header = new PopupMenu.PopupMenuItem('DDEV projects', {
            reactive: false,
            can_focus: false,
        });
        header.label.add_style_class_name('ddev-menu-header');
        header.label.x_expand = true;

        const preferencesButton = new St.Button({
            accessible_name: 'Preferences',
            can_focus: true,
            reactive: true,
            style_class: 'ddev-menu-preferences-button',
            track_hover: true,
            child: new St.Icon({
                icon_name: 'emblem-system-symbolic',
                style_class: 'popup-menu-icon',
            }),
        });
        preferencesButton.connect('clicked', () => {
            this._popupMenu.close();
            this._openPreferences?.();
        });
        header.add_child(preferencesButton);

        this._popupMenu.addMenuItem(header);
        this._popupMenu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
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
            const emptyItem = new PopupMenu.PopupMenuItem('No DDEV projects found', {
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

    private _createProjectItem(project: DdevProject): PopupMenu.PopupSubMenuMenuItem {
        const item = new PopupMenu.PopupSubMenuMenuItem(project.name, true);

        if (item.icon !== undefined)
            item.icon.add_style_class_name('ddev-project-state');
        item.label.add_style_class_name('ddev-project-name');

        const statusLabel = new St.Label({
            text: project.statusDescription,
            y_align: Clutter.ActorAlign.CENTER,
        });
        statusLabel.add_style_class_name('ddev-project-status');
        item.insert_child_at_index(statusLabel, item.get_n_children() - 1);

        const detailsView: ProjectDetailsView = {
            infoLabels: this._addProjectInfo(item.menu, project),
            xdebugItem: this._createXdebugItem(project),
            xhguiItem: this._createXhguiItem(project),
        };
        const cachedDetails = this._projectDetails.get(this._projectKey(project));
        if (cachedDetails !== undefined)
            this._setProjectDetailsView(project, detailsView, cachedDetails);

        const stateItem = new PopupMenu.PopupImageMenuItem(
            'Start',
            'media-playback-start-symbolic',
        );
        const restartItem = new PopupMenu.PopupImageMenuItem(
            'Restart',
            'view-refresh-symbolic',
        );
        const lifecycleView: ProjectLifecycleView = {
            detailsView,
            projectItem: item,
            restartItem,
            stateItem,
            statusLabel,
        };
        this._setProjectLifecycleView(project, lifecycleView);

        stateItem.connect('activate', () => {
            GObject.signal_stop_emission_by_name(stateItem, 'activate');
            const action: DdevAction = project.status === 'running' ? 'stop' : 'start';
            void this._runProjectAction(project, action, lifecycleView);
        });
        restartItem.connect('activate', () => {
            GObject.signal_stop_emission_by_name(restartItem, 'activate');
            void this._runProjectAction(project, 'restart', lifecycleView);
        });

        const menuGeneration = this._menuGeneration;
        let detailsRequested = false;
        item.menu.connect('open-state-changed', (_menu, isOpen) => {
            this._submenuPresentation?.handleOpenState(item, isOpen);

            if (isOpen && !detailsRequested) {
                detailsRequested = true;
                void this._loadProjectDetails(project, detailsView, menuGeneration);
            }
        });

        const actionItems: PopupMenu.PopupBaseMenuItem[] = [];
        if (this._showAction('show-start-stop'))
            actionItems.push(stateItem);
        if (this._showAction('show-restart'))
            actionItems.push(restartItem);
        if (this._showAction('show-xdebug'))
            actionItems.push(detailsView.xdebugItem);
        this._addMenuSection(item.menu, actionItems);

        const linkItems: PopupMenu.PopupBaseMenuItem[] = [];
        if (this._showAction('show-open-site')) {
            linkItems.push(this._createLinkItem(
                'Open site',
                'web-browser-symbolic',
                project.primaryUrl,
            ));
        }
        if (this._showAction('show-open-mailpit')) {
            linkItems.push(this._createLinkItem(
                'Open Mailpit',
                'mail-unread-symbolic',
                project.mailpitUrl,
            ));
        }
        if (this._showAction('show-open-xhgui'))
            linkItems.push(detailsView.xhguiItem);
        this._addMenuSection(item.menu, linkItems);

        const rootItems: PopupMenu.PopupBaseMenuItem[] = [];
        if (this._showAction('show-open-terminal')) {
            rootItems.push(this._createProjectRootItem(
                'Open in Terminal',
                'utilities-terminal-symbolic',
                project,
                () => this._openTerminal(project),
            ));
        }
        if (this._showAction('show-open-files')) {
            rootItems.push(this._createProjectRootItem(
                'Open in Files',
                'folder-open-symbolic',
                project,
                () => this._openProjectFolder(project),
            ));
        }
        this._addMenuSection(item.menu, rootItems);

        return item;
    }

    private _addMenuSection(
        menu: PopupMenu.PopupSubMenu,
        items: PopupMenu.PopupBaseMenuItem[],
    ): void {
        if (items.length === 0)
            return;

        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        for (const item of items)
            menu.addMenuItem(item);
    }

    private _addProjectInfo(
        menu: PopupMenu.PopupSubMenu,
        project: DdevProject,
    ): ProjectInfoLabels {
        const details = this._projectDetails.get(this._projectKey(project));
        const primaryUrl = this._createInfoItem(
            'URL',
            details?.primaryUrl ?? project.primaryUrl ?? '—',
        );
        const phpVersion = this._createInfoItem(
            'PHP',
            details?.phpVersion ?? 'Loading…',
        );
        const database = this._createInfoItem(
            'Database',
            details?.database ?? 'Loading…',
        );
        const webserverType = this._createInfoItem(
            'Webserver',
            details?.webserverType ?? 'Loading…',
        );
        const nodejsVersion = this._createInfoItem(
            'Node.js',
            details?.nodejsVersion ?? project.nodejsVersion ?? 'Loading…',
        );

        for (const {item} of [
            primaryUrl,
            phpVersion,
            database,
            webserverType,
            nodejsVersion,
        ]) {
            menu.addMenuItem(item);
        }

        return {
            database: database.valueLabel,
            nodejsVersion: nodejsVersion.valueLabel,
            phpVersion: phpVersion.valueLabel,
            primaryUrl: primaryUrl.valueLabel,
            webserverType: webserverType.valueLabel,
        };
    }

    private _createInfoItem(
        label: string,
        value: string,
    ): {item: PopupMenu.PopupBaseMenuItem; valueLabel: St.Label} {
        const item = new PopupMenu.PopupBaseMenuItem({
            reactive: false,
            can_focus: false,
        });
        const keyLabel = new St.Label({
            text: label,
            y_align: Clutter.ActorAlign.CENTER,
        });
        keyLabel.add_style_class_name('ddev-project-info-key');
        item.add_child(keyLabel);

        const valueLabel = new St.Label({
            text: value,
            x_expand: true,
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.CENTER,
        });
        valueLabel.add_style_class_name('ddev-project-info-value');
        item.add_child(valueLabel);

        return {item, valueLabel};
    }

    private _projectKey(project: DdevProject): string {
        return project.appRoot !== '' ? project.appRoot : project.name;
    }

    private _requestProjectDetails(project: DdevProject): Promise<DdevProjectDetails> {
        const key = this._projectKey(project);
        const existingRequest = this._detailRequests.get(key);
        if (existingRequest !== undefined)
            return existingRequest;

        const detailVersion = this._detailVersions.get(key) ?? 0;
        const executable = this._ddevExecutable();
        const xdebugStatus = project.status === 'running'
            ? DdevService.xdebugStatus(executable, project).catch(() => null)
            : Promise.resolve(null);
        const request = Promise.all([
            DdevService.describe(executable, project),
            xdebugStatus,
        ]).then(([details, liveXdebugStatus]) => {
            if (liveXdebugStatus !== null) {
                details = {
                    ...details,
                    xdebugEnabled: liveXdebugStatus,
                };
            }
            if ((this._detailVersions.get(key) ?? 0) === detailVersion)
                this._projectDetails.set(key, details);
            return details;
        });
        this._detailRequests.set(key, request);
        request.then(
            () => {
                if (this._detailRequests.get(key) === request)
                    this._detailRequests.delete(key);
            },
            () => {
                if (this._detailRequests.get(key) === request)
                    this._detailRequests.delete(key);
            },
        );
        return request;
    }

    private _preloadProjectDetails(projects: DdevProject[]): void {
        for (const project of projects) {
            const key = this._projectKey(project);
            if (this._detailsRequestedForOpen.has(key) || this._lifecycleActions.has(key))
                continue;

            this._detailsRequestedForOpen.add(key);
            const detailVersion = this._detailVersions.get(key) ?? 0;
            void this._requestProjectDetails(project).catch(error => {
                if (!this._lifecycleActions.has(key)
                    && detailVersion === (this._detailVersions.get(key) ?? 0)) {
                    console.warn(`Unable to preload details for ${project.name}: ${ErrorUtils.message(error)}`);
                }
            });
        }
    }

    private async _loadProjectDetails(
        project: DdevProject,
        view: ProjectDetailsView,
        menuGeneration: number,
    ): Promise<void> {
        if (this._destroyed || menuGeneration !== this._menuGeneration)
            return;

        const key = this._projectKey(project);
        const detailVersion = this._detailVersions.get(key) ?? 0;
        const cachedDetails = this._projectDetails.get(key);
        if (cachedDetails !== undefined) {
            this._setProjectDetailsView(project, view, cachedDetails);

            if (!this._detailRequests.has(key))
                return;
        }

        try {
            const details = await this._requestProjectDetails(project);
            if (this._destroyed
                || menuGeneration !== this._menuGeneration
                || this._lifecycleActions.has(key)
                || detailVersion !== (this._detailVersions.get(key) ?? 0))
                return;

            this._setProjectDetailsView(project, view, details);
        } catch (error) {
            if (this._destroyed
                || menuGeneration !== this._menuGeneration
                || this._lifecycleActions.has(key)
                || detailVersion !== (this._detailVersions.get(key) ?? 0))
                return;

            for (const label of [
                view.infoLabels.phpVersion,
                view.infoLabels.database,
                view.infoLabels.webserverType,
                view.infoLabels.nodejsVersion,
            ]) {
                if (label.text === 'Loading…')
                    label.text = 'Unavailable';
            }
            console.warn(`Unable to describe ${project.name}: ${ErrorUtils.message(error)}`);
        }
    }

    private _setProjectDetailsView(
        project: DdevProject,
        view: ProjectDetailsView,
        details: DdevProjectDetails,
    ): void {
        this._setProjectInfoLabels(project, view.infoLabels, details);
        this._setXdebugItem(project, view.xdebugItem, details.xdebugEnabled);
        view.xhguiItem.visible = details.xhguiRunning && details.xhguiUrl !== null;
        view.xhguiItem.setSensitive(view.xhguiItem.visible);
    }

    private _setProjectInfoLabels(
        project: DdevProject,
        labels: ProjectInfoLabels,
        details: DdevProjectDetails,
    ): void {
        labels.primaryUrl.text = details.primaryUrl
            ?? project.primaryUrl
            ?? '—';
        labels.phpVersion.text = details.phpVersion ?? '—';
        labels.database.text = details.database ?? '—';
        labels.webserverType.text = details.webserverType ?? '—';
        labels.nodejsVersion.text = details.nodejsVersion
            ?? project.nodejsVersion
            ?? '—';
    }

    private _setProjectLifecycleView(
        project: DdevProject,
        view: ProjectLifecycleView,
    ): void {
        const isRunning = project.status === 'running';
        const iconName = isRunning
            ? 'media-playback-stop-symbolic'
            : 'media-playback-start-symbolic';
        const canRunAction = project.appRoot !== ''
            && !this._lifecycleActions.has(this._projectKey(project));

        view.statusLabel.text = project.statusDescription;
        if (view.projectItem.icon !== undefined) {
            view.projectItem.icon.icon_name = isRunning
                ? 'media-playback-start-symbolic'
                : 'media-playback-stop-symbolic';
            view.projectItem.icon.remove_style_class_name('ddev-project-state-running');
            view.projectItem.icon.remove_style_class_name('ddev-project-state-stopped');
            view.projectItem.icon.add_style_class_name(isRunning
                ? 'ddev-project-state-running'
                : 'ddev-project-state-stopped');
        }

        view.stateItem.label.text = isRunning ? 'Stop' : 'Start';
        view.stateItem.setIcon(iconName);
        view.stateItem.setSensitive(canRunAction);
        view.restartItem.label.text = 'Restart';
        view.restartItem.setSensitive(canRunAction && isRunning);
    }

    private _setProjectLifecycleBusy(
        view: ProjectLifecycleView,
        action: DdevAction,
    ): void {
        const progress = action === 'start'
            ? 'Starting'
            : action === 'stop'
                ? 'Stopping'
                : 'Restarting';

        view.statusLabel.text = `${progress.toLowerCase()}…`;
        view.stateItem.setSensitive(false);
        view.restartItem.setSensitive(false);
        view.detailsView.xdebugItem.setSensitive(false);
        view.detailsView.xhguiItem.setSensitive(false);

        if (action === 'restart')
            view.restartItem.label.text = `${progress}…`;
        else
            view.stateItem.label.text = `${progress}…`;
    }

    private _createXdebugItem(project: DdevProject): PopupMenu.PopupImageMenuItem {
        const item = new PopupMenu.PopupImageMenuItem(
            'Loading Xdebug…',
            'applications-development-symbolic',
        );
        item.setSensitive(false);
        item.connect('activate', () => {
            GObject.signal_stop_emission_by_name(item, 'activate');
            void this._toggleXdebug(project, item);
        });
        return item;
    }

    private _createXhguiItem(project: DdevProject): PopupMenu.PopupImageMenuItem {
        const item = new PopupMenu.PopupImageMenuItem(
            'Open XHGui',
            'utilities-system-monitor-symbolic',
        );
        item.visible = false;
        item.setSensitive(false);
        item.connect('activate', () => {
            const details = this._projectDetails.get(this._projectKey(project));
            if (details?.xhguiRunning && details.xhguiUrl !== null)
                this._openUri('Open XHGui', details.xhguiUrl);
        });
        return item;
    }

    private _setXdebugItem(
        project: DdevProject,
        item: PopupMenu.PopupImageMenuItem,
        enabled: boolean | null,
    ): void {
        item.label.text = enabled === null
            ? 'Loading Xdebug…'
            : enabled
                ? 'Disable Xdebug'
                : 'Enable Xdebug';
        item.setSensitive(enabled !== null && project.status === 'running');
    }

    private _createLinkItem(
        label: string,
        iconName: string,
        url: string | null,
    ): PopupMenu.PopupImageMenuItem {
        const item = new PopupMenu.PopupImageMenuItem(label, iconName);
        item.setSensitive(url !== null);
        item.connect('activate', () => {
            if (url !== null)
                this._openUri(label, url);
        });
        return item;
    }

    private _createProjectRootItem(
        label: string,
        iconName: string,
        project: DdevProject,
        callback: () => void,
    ): PopupMenu.PopupImageMenuItem {
        const item = new PopupMenu.PopupImageMenuItem(label, iconName);
        item.setSensitive(
            project.appRoot !== ''
            && GLib.file_test(project.appRoot, GLib.FileTest.IS_DIR),
        );
        item.connect('activate', callback);
        return item;
    }

    private async _toggleXdebug(
        project: DdevProject,
        item: PopupMenu.PopupImageMenuItem,
    ): Promise<void> {
        const menuGeneration = this._menuGeneration;
        const key = this._projectKey(project);

        await AsyncUtils.nextIdle();
        const existingRequest = this._detailRequests.get(key);
        if (existingRequest !== undefined) {
            try {
                await existingRequest;
            } catch {
                // The current status check below will report unavailable state.
            }
        }

        const currentDetails = this._projectDetails.get(key);
        if (currentDetails?.xdebugEnabled === null || currentDetails === undefined) {
            const message = `Unable to determine the Xdebug status for ${project.name}`;
            Main.notifyError('DDEV menu', message);
            return;
        }

        const enable = !currentDetails.xdebugEnabled;
        if (!this._destroyed && menuGeneration === this._menuGeneration) {
            item.label.text = enable ? 'Enabling Xdebug…' : 'Disabling Xdebug…';
            item.setSensitive(false);
        }

        try {
            await DdevService.setXdebug(this._ddevExecutable(), project, enable);
            const optimisticDetails = {
                ...currentDetails,
                xdebugEnabled: enable,
            };
            this._projectDetails.set(key, optimisticDetails);

            if (!this._destroyed && menuGeneration === this._menuGeneration)
                this._setXdebugItem(project, item, enable);

            const refreshedDetails = await this._requestProjectDetails(project);
            if (!this._destroyed && menuGeneration === this._menuGeneration) {
                this._setXdebugItem(
                    project,
                    item,
                    refreshedDetails.xdebugEnabled,
                );
            }
        } catch (error) {
            if (this._destroyed)
                return;

            if (menuGeneration === this._menuGeneration) {
                this._setXdebugItem(
                    project,
                    item,
                    currentDetails.xdebugEnabled,
                );
            }
            const message = `Unable to toggle Xdebug for ${project.name}: ${ErrorUtils.message(error)}`;
            Main.notifyError('DDEV menu', message);
        }
    }

    private async _runProjectAction(
        project: DdevProject,
        action: DdevAction,
        view: ProjectLifecycleView,
    ): Promise<void> {
        const menuGeneration = this._menuGeneration;
        const key = this._projectKey(project);

        if (this._lifecycleActions.has(key))
            return;

        this._lifecycleActions.add(key);
        this._requestId++;
        this._detailVersions.set(key, (this._detailVersions.get(key) ?? 0) + 1);
        this._detailRequests.delete(key);

        await AsyncUtils.nextIdle();
        if (this._destroyed) {
            this._lifecycleActions.delete(key);
            return;
        }

        if (menuGeneration === this._menuGeneration)
            this._setProjectLifecycleBusy(view, action);

        try {
            await DdevService.runAction(this._ddevExecutable(), project, action);
        } catch (error) {
            this._lifecycleActions.delete(key);
            if (this._destroyed)
                return;

            if (menuGeneration === this._menuGeneration) {
                this._setProjectLifecycleView(project, view);
                const details = this._projectDetails.get(key);
                if (details !== undefined)
                    this._setProjectDetailsView(project, view.detailsView, details);
            }
            const message = `Unable to ${action} ${project.name}: ${ErrorUtils.message(error)}`;
            Main.notifyError('DDEV menu', message);
            return;
        }

        project.status = action === 'stop' ? 'stopped' : 'running';
        project.statusDescription = project.status;
        if (!this._destroyed && menuGeneration === this._menuGeneration) {
            this._setProjectLifecycleView(project, view);
            this._setXdebugItem(project, view.detailsView.xdebugItem, null);
            view.detailsView.xhguiItem.visible = false;
            view.detailsView.xhguiItem.setSensitive(false);
        }

        try {
            const projects = await DdevService.list(this._ddevExecutable());
            this._projects = projects;
            const refreshedProject = projects.find(candidate =>
                this._projectKey(candidate) === key);
            if (refreshedProject !== undefined)
                Object.assign(project, refreshedProject);
        } catch (error) {
            console.warn(`Unable to refresh ${project.name} after ${action}: ${ErrorUtils.message(error)}`);
        }

        this._projectDetails.delete(key);
        let details: DdevProjectDetails | null = null;
        try {
            details = await this._requestProjectDetails(project);
        } catch (error) {
            console.warn(`Unable to refresh details for ${project.name}: ${ErrorUtils.message(error)}`);
        } finally {
            this._lifecycleActions.delete(key);
        }

        if (this._destroyed || menuGeneration !== this._menuGeneration)
            return;

        this._setProjectLifecycleView(project, view);
        if (details !== null) {
            this._setProjectDetailsView(project, view.detailsView, details);
        } else {
            this._setXdebugItem(project, view.detailsView.xdebugItem, null);
            view.detailsView.xhguiItem.visible = false;
            view.detailsView.xhguiItem.setSensitive(false);
        }
    }

    private _openTerminal(project: DdevProject): void {
        try {
            const candidates: Array<[string, ...string[]]> = [
                ['xdg-terminal-exec'],
                ['kgx', '--working-directory', project.appRoot],
                ['ptyxis', '--working-directory', project.appRoot],
                ['gnome-terminal', `--working-directory=${project.appRoot}`],
                ['x-terminal-emulator'],
            ];
            let argv: string[] | null = null;

            for (const [name, ...args] of candidates) {
                const executable = GLib.find_program_in_path(name);
                if (executable !== null) {
                    argv = [executable, ...args];
                    break;
                }
            }

            if (argv === null)
                throw new Error('No supported terminal application was found');

            const launcher = new Gio.SubprocessLauncher({
                flags: Gio.SubprocessFlags.NONE,
            });
            launcher.set_cwd(project.appRoot);
            launcher.spawnv(argv);
        } catch (error) {
            const message = `Unable to open ${project.name} in a terminal: ${ErrorUtils.message(error)}`;
            this._showError(message);
            Main.notifyError('DDEV menu', message);
        }
    }

    private _openProjectFolder(project: DdevProject): void {
        const uri = Gio.File.new_for_path(project.appRoot).get_uri();
        this._openUri('Open project folder', uri);
    }

    private _openUri(label: string, uri: string): void {
        try {
            Gio.AppInfo.launch_default_for_uri(uri, null);
        } catch (error) {
            const message = `${label} failed: ${ErrorUtils.message(error)}`;
            this._showError(message);
            Main.notifyError('DDEV menu', message);
        }
    }
}

export const RegisteredDdevIndicator = GObject.registerClass(DdevIndicator);
