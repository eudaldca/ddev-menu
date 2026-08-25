import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Config from 'resource:///org/gnome/shell/misc/config.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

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
    onAction: () => void;
    onLifecycleAction: (action: DdevAction, view: ProjectMenuItem) => void;
    onOpenFiles: () => void;
    onOpenStateChanged: (isOpen: boolean, view: ProjectMenuItem) => void;
    onOpenTerminal: () => void;
    onOpenUri: (label: string, uri: string) => void;
    onOpenXhgui: () => void;
    onToggleXdebug: (view: ProjectMenuItem) => void;
};

type ProjectActionColor = 'destructive' | 'positive';

const PROJECT_STATE_CLASSES = [
    'ddev-project-state-running',
    'ddev-project-state-paused',
    'ddev-project-state-stopped',
] as const;

const SHELL_MAJOR_VERSION = Number.parseInt(Config.PACKAGE_VERSION, 10);

const PROJECT_STATE_PRESENTATION: Record<
    string,
    { iconName: string; styleClass: typeof PROJECT_STATE_CLASSES[number] }
> = {
    paused: {
        iconName: 'media-playback-pause-symbolic',
        styleClass: 'ddev-project-state-paused',
    },
    running: {
        iconName: 'media-playback-start-symbolic',
        styleClass: 'ddev-project-state-running',
    },
    stopped: {
        iconName: 'media-playback-stop-symbolic',
        styleClass: 'ddev-project-state-stopped',
    },
};

class ProjectActionButton {
    private _actor: St.Bin | null;
    private _button: St.Button | null;
    private _clickedId = 0;
    private _color: ProjectActionColor | null = null;
    private _icon: St.Icon | null;
    private _label: St.Label | null;

    constructor(label: string, iconName: string, callback: () => void) {
        this._actor = new St.Bin({
            accessible_role: Atk.Role.REDUNDANT_OBJECT,
            reactive: true,
            track_hover: true,
            x_expand: true,
        });
        this._button = new St.Button({
            accessible_name: label,
            can_focus: true,
            style_class: 'ddev-project-action-button',
            x_expand: true,
        });
        const layoutDirection = SHELL_MAJOR_VERSION >= 48
            ? {orientation: Clutter.Orientation.VERTICAL}
            : {vertical: true};
        const content = new St.BoxLayout({
            ...layoutDirection,
            style_class: 'ddev-project-action-button-content',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._icon = new St.Icon({
            icon_name: iconName,
            style_class: 'ddev-project-action-icon',
            x_align: Clutter.ActorAlign.CENTER,
        });
        this._label = new St.Label({
            style_class: 'ddev-project-action-label',
            text: label,
            x_align: Clutter.ActorAlign.CENTER,
        });
        content.add_child(this._icon);
        content.add_child(this._label);
        this._button.set_child(content);
        this._clickedId = this._button.connect('clicked', callback);
        this._actor.set_child(this._button);
    }

    get actor(): St.Bin {
        if (this._actor === null)
            throw new Error('Project action button has been destroyed');

        return this._actor;
    }

    get label(): St.Label {
        if (this._label === null)
            throw new Error('Project action button has been destroyed');

        return this._label;
    }

    get visible(): boolean {
        return this.actor.visible;
    }

    set visible(visible: boolean) {
        this.actor.visible = visible;
    }

    setIcon(iconName: string): void {
        if (this._icon !== null)
            this._icon.icon_name = iconName;
    }

    setColor(color: ProjectActionColor | null): void {
        const widgets = [this._button, this._icon, this._label].filter(
            widget => widget !== null,
        );
        if (this._color !== null) {
            for (const widget of widgets)
                widget.remove_style_class_name(`ddev-project-action-${this._color}`);
        }

        this._color = color;
        if (color !== null) {
            for (const widget of widgets)
                widget.add_style_class_name(`ddev-project-action-${color}`);
        }
    }

    setLabel(label: string): void {
        if (this._label !== null)
            this._label.text = label;
        if (this._button !== null)
            this._button.accessible_name = label;
    }

    setSensitive(sensitive: boolean): void {
        const button = this._button;
        const actor = this._actor;
        if (button === null || actor === null)
            return;

        if (!sensitive && button.has_key_focus())
            button.get_stage()?.set_key_focus(null);

        button.reactive = sensitive;
        button.can_focus = sensitive;
        button.opacity = sensitive ? 255 : 128;
        if (sensitive) {
            button.remove_style_pseudo_class('insensitive');
            button.set_hover(actor.hover);
        } else {
            button.set_hover(false);
            button.add_style_pseudo_class('insensitive');
        }
    }

    destroy(): void {
        if (this._button !== null && this._clickedId !== 0) {
            this._button.disconnect(this._clickedId);
            this._clickedId = 0;
        }

        this._label?.destroy();
        this._icon?.destroy();
        this._button?.destroy();
        this._actor?.destroy();
        this._actor = null;
        this._button = null;
        this._icon = null;
        this._label = null;
    }
}

export class ProjectMenuItem {
    private _actor: PopupMenu.PopupSubMenuMenuItem | null;

    private readonly _actionButtons: ProjectActionButton[] = [];
    private readonly _actionRows: PopupMenu.PopupBaseMenuItem[] = [];
    private readonly _visibilitySignalIds: Array<[St.Bin, number]> = [];
    private readonly _infoLabels: ProjectInfoLabels;
    private readonly _restartItem: ProjectActionButton;
    private readonly _stateItem: ProjectActionButton;
    private readonly _statusLabel: St.Label;
    private readonly _xdebugItem: ProjectActionButton;
    private readonly _xhguiItem: ProjectActionButton;
    private _openStateChangedId = 0;

    constructor(
        project: DdevProject,
        details: DdevProjectDetails | null,
        visibility: ProjectMenuVisibility,
        callbacks: ProjectMenuItemCallbacks,
        lifecycleBusy: boolean,
        lifecycleAction: DdevAction | null,
    ) {
        this._actor = new PopupMenu.PopupSubMenuMenuItem(project.name, true);
        const onAction = (callback: () => void): (() => void) => () => {
            callbacks.onAction();
            callback();
        };

        if (this.actor.icon !== undefined)
            this.actor.icon.add_style_class_name('ddev-project-state');
        this.actor.label.add_style_class_name('ddev-project-name');

        this._statusLabel = new St.Label({
            text: this._statusDescription(project),
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._statusLabel.add_style_class_name('ddev-project-status');
        this.actor.insert_child_at_index(
            this._statusLabel,
            this.actor.get_n_children() - 1,
        );

        this._infoLabels = this._addProjectInfo(project, details);
        this._xdebugItem = this._createImageItem(
            _('Enable Xdebug'),
            'applications-development-symbolic',
            onAction(() => callbacks.onToggleXdebug(this)),
            false,
        );
        this._xdebugItem.setSensitive(false);
        this._xhguiItem = this._createImageItem(
            _('Open XHGui'),
            'utilities-system-monitor-symbolic',
            onAction(callbacks.onOpenXhgui),
        );
        this._xhguiItem.visible = false;
        this._xhguiItem.setSensitive(false);

        this._stateItem = this._createImageItem(
            _('Start'),
            'media-playback-start-symbolic',
            onAction(() => callbacks.onLifecycleAction(
                project.status === 'running' ? 'stop' : 'start',
                this,
            )),
            false,
        );
        this._restartItem = this._createImageItem(
            _('Restart'),
            'view-refresh-symbolic',
            onAction(() => callbacks.onLifecycleAction('restart', this)),
            false,
        );
        this.setLifecycle(project, lifecycleBusy, lifecycleAction);

        this._openStateChangedId = this.actor.menu.connect('open-state-changed', (_menu, isOpen) => {
            callbacks.onOpenStateChanged(isOpen, this);
        });

        const actionItems: ProjectActionButton[] = [];
        if (visibility.startStop)
            actionItems.push(this._stateItem);
        if (visibility.restart)
            actionItems.push(this._restartItem);
        if (visibility.xdebug)
            actionItems.push(this._xdebugItem);
        this._addActionRow(actionItems);

        const linkItems: ProjectActionButton[] = [];
        if (visibility.openSite) {
            linkItems.push(this._createLinkItem(
                _('Open site'),
                'web-browser-symbolic',
                project.primaryUrl,
                (label, uri) => {
                    callbacks.onAction();
                    callbacks.onOpenUri(label, uri);
                },
            ));
        }
        if (visibility.openMailpit) {
            linkItems.push(this._createLinkItem(
                _('Open Mailpit'),
                'mail-unread-symbolic',
                project.mailpitUrl,
                (label, uri) => {
                    callbacks.onAction();
                    callbacks.onOpenUri(label, uri);
                },
            ));
        }
        if (visibility.openXhgui)
            linkItems.push(this._xhguiItem);
        this._addActionRow(linkItems);

        const rootItems: ProjectActionButton[] = [];
        if (visibility.openTerminal) {
            rootItems.push(this._createProjectRootItem(
                _('Open in Terminal'),
                'utilities-terminal-symbolic',
                project,
                onAction(callbacks.onOpenTerminal),
            ));
        }
        if (visibility.openFiles) {
            rootItems.push(this._createProjectRootItem(
                _('Open in Files'),
                'folder-open-symbolic',
                project,
                onAction(callbacks.onOpenFiles),
            ));
        }
        this._addActionRow(rootItems);

        if (details !== null)
            this.setDetails(project, details);
    }

    get actor(): PopupMenu.PopupSubMenuMenuItem {
        if (this._actor === null)
            throw new Error('Project menu item has been destroyed');

        return this._actor;
    }

    destroy(): void {
        const actor = this._actor;
        if (actor === null)
            return;

        if (this._openStateChangedId !== 0) {
            actor.menu.disconnect(this._openStateChangedId);
            this._openStateChangedId = 0;
        }
        for (const [signalActor, signalId] of this._visibilitySignalIds)
            signalActor.disconnect(signalId);
        this._visibilitySignalIds.length = 0;
        for (const button of this._actionButtons)
            button.destroy();
        this._actionButtons.length = 0;
        this._actionRows.length = 0;
        actor.destroy();
        this._actor = null;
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
            if (label.text === _('Loading…'))
                label.text = _('Unavailable');
        }
    }

    setLifecycle(
        project: DdevProject,
        busy: boolean,
        action: DdevAction | null = null,
    ): void {
        const isRunning = project.status === 'running';
        const actionIconName = isRunning
            ? 'media-playback-stop-symbolic'
            : 'media-playback-start-symbolic';
        const statePresentation = PROJECT_STATE_PRESENTATION[project.status]
            ?? PROJECT_STATE_PRESENTATION.stopped;
        const canRunAction = project.appRoot !== '' && !busy;

        this.actor.label.text = project.name;
        this._statusLabel.text = action === null
            ? this._statusDescription(project)
            : this._actionProgress(action);
        if (this.actor.icon !== undefined) {
            this.actor.icon.icon_name = statePresentation.iconName;
            for (const styleClass of PROJECT_STATE_CLASSES)
                this.actor.icon.remove_style_class_name(styleClass);
            this.actor.icon.add_style_class_name(statePresentation.styleClass);
        }

        this._stateItem.setLabel(isRunning ? _('Stop') : _('Start'));
        this._stateItem.setIcon(actionIconName);
        this._stateItem.setColor(isRunning ? 'destructive' : 'positive');
        this._stateItem.setSensitive(canRunAction);
        this._restartItem.setLabel(_('Restart'));
        this._restartItem.setSensitive(canRunAction && isRunning);
    }

    setLifecycleBusy(project: DdevProject, action: DdevAction): void {
        this.actor.label.text = project.name;
        this._statusLabel.text = this._actionProgress(action);
        this._stateItem.setSensitive(false);
        this._restartItem.setSensitive(false);
        this._xdebugItem.setSensitive(false);
        this._xhguiItem.setSensitive(false);
    }

    setXdebug(project: DdevProject, enabled: boolean | null): void {
        this._xdebugItem.setLabel(enabled
            ? _('Disable Xdebug')
            : _('Enable Xdebug')
        );
        this._xdebugItem.setColor(enabled === null
            ? null
            : enabled
                ? 'destructive'
                : 'positive');
        this._xdebugItem.setSensitive(enabled !== null && project.status === 'running');
    }

    setXdebugPending(): void {
        this._xdebugItem.setSensitive(false);
    }

    clearRuntimeDetails(project: DdevProject): void {
        this.setXdebug(project, null);
        this._xhguiItem.visible = false;
        this._xhguiItem.setSensitive(false);
    }

    private _addActionRow(
        items: ProjectActionButton[],
    ): void {
        if (items.length === 0)
            return;

        const rowItem = new PopupMenu.PopupBaseMenuItem({
            can_focus: false,
            reactive: false,
        });
        rowItem.add_style_class_name('ddev-project-action-row');
        const row = new St.BoxLayout({
            style_class: 'ddev-project-action-row-box',
            x_expand: true,
        });
        row.layout_manager.homogeneous = true;
        const syncVisibility = (): void => {
            rowItem.visible = items.some(item => item.visible);
            this._syncActionRows();
        };
        for (const item of items) {
            row.add_child(item.actor);
            const signalActor = item.actor;
            const signalId = signalActor.connect('notify::visible', syncVisibility);
            this._visibilitySignalIds.push([signalActor, signalId]);
        }
        rowItem.add_child(row);
        this.actor.menu.addMenuItem(rowItem);
        this._actionRows.push(rowItem);
        syncVisibility();
    }

    private _syncActionRows(): void {
        let lastVisibleRow: PopupMenu.PopupBaseMenuItem | null = null;
        for (const row of this._actionRows) {
            row.remove_style_class_name('ddev-project-action-row-last');
            if (row.visible)
                lastVisibleRow = row;
        }

        lastVisibleRow?.add_style_class_name('ddev-project-action-row-last');
    }

    private _statusDescription(project: DdevProject): string {
        switch (project.status) {
            case 'paused':
                return _('paused');
            case 'running':
                return _('running');
            case 'stopped':
                return _('stopped');
            case 'stopping':
                return _('stopping');
            case 'unknown':
                return _('unknown');
            default:
                return project.statusDescription;
        }
    }

    private _actionProgress(action: DdevAction): string {
        switch (action) {
            case 'start':
                return _('starting…');
            case 'stop':
                return _('stopping…');
            case 'restart':
                return _('restarting…');
        }
    }

    private _addProjectInfo(
        project: DdevProject,
        details: DdevProjectDetails | null,
    ): ProjectInfoLabels {
        const primaryUrl = this._createInfoItem(
            _('URL'),
            details?.primaryUrl ?? project.primaryUrl ?? '—',
        );
        primaryUrl.item.add_style_class_name('ddev-project-info-row-first');
        const phpVersion = this._createInfoItem(_('PHP'), details?.phpVersion ?? _('Loading…'));
        const database = this._createInfoItem(_('Database'), details?.database ?? _('Loading…'));
        const webserverType = this._createInfoItem(
            _('Webserver'),
            details?.webserverType ?? _('Loading…'),
        );
        const nodejsVersion = this._createInfoItem(
            _('Node.js'),
            details?.nodejsVersion ?? project.nodejsVersion ?? _('Loading…'),
        );
        nodejsVersion.item.add_style_class_name('ddev-project-info-row-last');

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
    ): { item: PopupMenu.PopupBaseMenuItem; valueLabel: St.Label } {
        const item = new PopupMenu.PopupBaseMenuItem({
            reactive: false,
            can_focus: false,
        });
        item.add_style_class_name('ddev-project-info-row');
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
        closeMenu = true,
    ): ProjectActionButton {
        const item = new ProjectActionButton(label, iconName, () => {
            callback();
            if (closeMenu)
                this.actor.menu.itemActivated();
        });
        this._actionButtons.push(item);
        return item;
    }

    private _createLinkItem(
        label: string,
        iconName: string,
        url: string | null,
        openUri: (label: string, uri: string) => void,
    ): ProjectActionButton {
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
    ): ProjectActionButton {
        const item = this._createImageItem(label, iconName, callback);
        item.setSensitive(
            project.appRoot !== ''
            && GLib.file_test(project.appRoot, GLib.FileTest.IS_DIR),
        );
        return item;
    }
}
