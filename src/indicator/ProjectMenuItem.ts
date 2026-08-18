import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import type {
    DdevAction,
    DdevProject,
    DdevProjectDetails,
} from '../types/DdevTypes.js';

export type ProjectMenuVisibility = {
    openFiles: boolean;
    openMailpit: boolean;
    openSite: boolean;
    openTerminal: boolean;
    openXhgui: boolean;
    restart: boolean;
    startStop: boolean;
    xdebug: boolean;
};

type ProjectInfoLabels = {
    database: St.Label;
    nodejsVersion: St.Label;
    phpVersion: St.Label;
    primaryUrl: St.Label;
    webserverType: St.Label;
};

type ProjectMenuItemCallbacks = {
    onLifecycleAction: (action: DdevAction, view: ProjectMenuItem) => void;
    onOpenFiles: () => void;
    onOpenStateChanged: (isOpen: boolean, view: ProjectMenuItem) => void;
    onOpenTerminal: () => void;
    onOpenUri: (label: string, uri: string) => void;
    onOpenXhgui: () => void;
    onToggleXdebug: (view: ProjectMenuItem) => void;
};

export class ProjectMenuItem {
    readonly actor: PopupMenu.PopupSubMenuMenuItem;

    private readonly _infoLabels: ProjectInfoLabels;
    private readonly _restartItem: PopupMenu.PopupImageMenuItem;
    private readonly _stateItem: PopupMenu.PopupImageMenuItem;
    private readonly _statusLabel: St.Label;
    private readonly _xdebugItem: PopupMenu.PopupImageMenuItem;
    private readonly _xhguiItem: PopupMenu.PopupImageMenuItem;

    constructor(
        project: DdevProject,
        details: DdevProjectDetails | null,
        visibility: ProjectMenuVisibility,
        callbacks: ProjectMenuItemCallbacks,
        lifecycleBusy: boolean,
    ) {
        this.actor = new PopupMenu.PopupSubMenuMenuItem(project.name, true);

        if (this.actor.icon !== undefined)
            this.actor.icon.add_style_class_name('ddev-project-state');
        this.actor.label.add_style_class_name('ddev-project-name');

        this._statusLabel = new St.Label({
            text: project.statusDescription,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._statusLabel.add_style_class_name('ddev-project-status');
        this.actor.insert_child_at_index(
            this._statusLabel,
            this.actor.get_n_children() - 1,
        );

        this._infoLabels = this._addProjectInfo(project, details);
        this._xdebugItem = this._createImageItem(
            'Loading Xdebug…',
            'applications-development-symbolic',
            () => {
                GObject.signal_stop_emission_by_name(this._xdebugItem, 'activate');
                callbacks.onToggleXdebug(this);
            },
        );
        this._xdebugItem.setSensitive(false);
        this._xhguiItem = this._createImageItem(
            'Open XHGui',
            'utilities-system-monitor-symbolic',
            callbacks.onOpenXhgui,
        );
        this._xhguiItem.visible = false;
        this._xhguiItem.setSensitive(false);

        this._stateItem = this._createImageItem(
            'Start',
            'media-playback-start-symbolic',
            () => {
                GObject.signal_stop_emission_by_name(this._stateItem, 'activate');
                callbacks.onLifecycleAction(
                    project.status === 'running' ? 'stop' : 'start',
                    this,
                );
            },
        );
        this._restartItem = this._createImageItem(
            'Restart',
            'view-refresh-symbolic',
            () => {
                GObject.signal_stop_emission_by_name(this._restartItem, 'activate');
                callbacks.onLifecycleAction('restart', this);
            },
        );
        this.setLifecycle(project, lifecycleBusy);

        this.actor.menu.connect('open-state-changed', (_menu, isOpen) => {
            callbacks.onOpenStateChanged(isOpen, this);
        });

        const actionItems: PopupMenu.PopupBaseMenuItem[] = [];
        if (visibility.startStop)
            actionItems.push(this._stateItem);
        if (visibility.restart)
            actionItems.push(this._restartItem);
        if (visibility.xdebug)
            actionItems.push(this._xdebugItem);
        this._addMenuSection(actionItems);

        const linkItems: PopupMenu.PopupBaseMenuItem[] = [];
        if (visibility.openSite) {
            linkItems.push(this._createLinkItem(
                'Open site',
                'web-browser-symbolic',
                project.primaryUrl,
                callbacks.onOpenUri,
            ));
        }
        if (visibility.openMailpit) {
            linkItems.push(this._createLinkItem(
                'Open Mailpit',
                'mail-unread-symbolic',
                project.mailpitUrl,
                callbacks.onOpenUri,
            ));
        }
        if (visibility.openXhgui)
            linkItems.push(this._xhguiItem);
        this._addMenuSection(linkItems);

        const rootItems: PopupMenu.PopupBaseMenuItem[] = [];
        if (visibility.openTerminal) {
            rootItems.push(this._createProjectRootItem(
                'Open in Terminal',
                'utilities-terminal-symbolic',
                project,
                callbacks.onOpenTerminal,
            ));
        }
        if (visibility.openFiles) {
            rootItems.push(this._createProjectRootItem(
                'Open in Files',
                'folder-open-symbolic',
                project,
                callbacks.onOpenFiles,
            ));
        }
        this._addMenuSection(rootItems);

        if (details !== null)
            this.setDetails(project, details);
    }

    setDetails(project: DdevProject, details: DdevProjectDetails): void {
        this._infoLabels.primaryUrl.text = details.primaryUrl
            ?? project.primaryUrl
            ?? '—';
        this._infoLabels.phpVersion.text = details.phpVersion ?? '—';
        this._infoLabels.database.text = details.database ?? '—';
        this._infoLabels.webserverType.text = details.webserverType ?? '—';
        this._infoLabels.nodejsVersion.text = details.nodejsVersion
            ?? project.nodejsVersion
            ?? '—';
        this.setXdebug(project, details.xdebugEnabled);
        this._xhguiItem.visible = details.xhguiRunning && details.xhguiUrl !== null;
        this._xhguiItem.setSensitive(this._xhguiItem.visible);
    }

    setDetailsUnavailable(): void {
        for (const label of [
            this._infoLabels.phpVersion,
            this._infoLabels.database,
            this._infoLabels.webserverType,
            this._infoLabels.nodejsVersion,
        ]) {
            if (label.text === 'Loading…')
                label.text = 'Unavailable';
        }
    }

    setLifecycle(project: DdevProject, busy: boolean): void {
        const isRunning = project.status === 'running';
        const iconName = isRunning
            ? 'media-playback-stop-symbolic'
            : 'media-playback-start-symbolic';
        const canRunAction = project.appRoot !== '' && !busy;

        this._statusLabel.text = project.statusDescription;
        if (this.actor.icon !== undefined) {
            this.actor.icon.icon_name = isRunning
                ? 'media-playback-start-symbolic'
                : 'media-playback-stop-symbolic';
            this.actor.icon.remove_style_class_name('ddev-project-state-running');
            this.actor.icon.remove_style_class_name('ddev-project-state-stopped');
            this.actor.icon.add_style_class_name(isRunning
                ? 'ddev-project-state-running'
                : 'ddev-project-state-stopped');
        }

        this._stateItem.label.text = isRunning ? 'Stop' : 'Start';
        this._stateItem.setIcon(iconName);
        this._stateItem.setSensitive(canRunAction);
        this._restartItem.label.text = 'Restart';
        this._restartItem.setSensitive(canRunAction && isRunning);
    }

    setLifecycleBusy(action: DdevAction): void {
        const progress = action === 'start'
            ? 'Starting'
            : action === 'stop'
                ? 'Stopping'
                : 'Restarting';

        this._statusLabel.text = `${progress.toLowerCase()}…`;
        this._stateItem.setSensitive(false);
        this._restartItem.setSensitive(false);
        this._xdebugItem.setSensitive(false);
        this._xhguiItem.setSensitive(false);

        if (action === 'restart')
            this._restartItem.label.text = `${progress}…`;
        else
            this._stateItem.label.text = `${progress}…`;
    }

    setXdebug(project: DdevProject, enabled: boolean | null): void {
        this._xdebugItem.label.text = enabled === null
            ? 'Loading Xdebug…'
            : enabled
                ? 'Disable Xdebug'
                : 'Enable Xdebug';
        this._xdebugItem.setSensitive(enabled !== null && project.status === 'running');
    }

    setXdebugPending(enable: boolean): void {
        this._xdebugItem.label.text = enable ? 'Enabling Xdebug…' : 'Disabling Xdebug…';
        this._xdebugItem.setSensitive(false);
    }

    clearRuntimeDetails(project: DdevProject): void {
        this.setXdebug(project, null);
        this._xhguiItem.visible = false;
        this._xhguiItem.setSensitive(false);
    }

    private _addMenuSection(items: PopupMenu.PopupBaseMenuItem[]): void {
        if (items.length === 0)
            return;

        this.actor.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        for (const item of items)
            this.actor.menu.addMenuItem(item);
    }

    private _addProjectInfo(
        project: DdevProject,
        details: DdevProjectDetails | null,
    ): ProjectInfoLabels {
        const primaryUrl = this._createInfoItem(
            'URL',
            details?.primaryUrl ?? project.primaryUrl ?? '—',
        );
        const phpVersion = this._createInfoItem('PHP', details?.phpVersion ?? 'Loading…');
        const database = this._createInfoItem('Database', details?.database ?? 'Loading…');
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
            this.actor.menu.addMenuItem(item);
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

    private _createImageItem(
        label: string,
        iconName: string,
        callback: () => void,
    ): PopupMenu.PopupImageMenuItem {
        const item = new PopupMenu.PopupImageMenuItem(label, iconName);
        item.connect('activate', callback);
        return item;
    }

    private _createLinkItem(
        label: string,
        iconName: string,
        url: string | null,
        openUri: (label: string, uri: string) => void,
    ): PopupMenu.PopupImageMenuItem {
        const item = this._createImageItem(label, iconName, () => {
            if (url !== null)
                openUri(label, url);
        });
        item.setSensitive(url !== null);
        return item;
    }

    private _createProjectRootItem(
        label: string,
        iconName: string,
        project: DdevProject,
        callback: () => void,
    ): PopupMenu.PopupImageMenuItem {
        const item = this._createImageItem(label, iconName, callback);
        item.setSensitive(
            project.appRoot !== ''
            && GLib.file_test(project.appRoot, GLib.FileTest.IS_DIR),
        );
        return item;
    }
}
