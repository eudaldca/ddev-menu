import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

const TOOLTIP_DELAY_MS = 500;

export type DdevMenuHeaderAction = 'stop' | 'poweroff';

export type DdevMenuHeaderVisibility = {
    poweroff: boolean;
    sponsorship: boolean;
    stopAll: boolean;
};

type DdevMenuHeaderCallbacks = {
    onGlobalAction: (action: DdevMenuHeaderAction) => void;
    onOpenPreferences: () => void;
    onOpenSponsor: () => void;
};

export class DdevMenuHeaderPresentation {
    private _poweroffButton: St.Button | null = null;
    private _sponsorButton: St.Button | null = null;
    private _stopAllButton: St.Button | null = null;

    constructor(
        private readonly _callbacks: DdevMenuHeaderCallbacks,
        private _appreciationMessage: string,
        private _visibility: DdevMenuHeaderVisibility,
    ) {}

    setAppreciationMessage(message: string): void {
        this._appreciationMessage = message;
    }

    setSponsorshipVisible(visible: boolean): void {
        this._visibility.sponsorship = visible;
        if (this._sponsorButton !== null)
            this._sponsorButton.visible = visible;
    }

    setStopAllVisible(visible: boolean): void {
        this._visibility.stopAll = visible;
        if (this._stopAllButton !== null)
            this._stopAllButton.visible = visible;
    }

    setPoweroffVisible(visible: boolean): void {
        this._visibility.poweroff = visible;
        if (this._poweroffButton !== null)
            this._poweroffButton.visible = visible;
    }

    create(globalActionsEnabled: boolean): PopupMenu.PopupMenuItem {
        const header = new PopupMenu.PopupMenuItem(_('DDEV projects'), {
            reactive: false,
            can_focus: false,
        });
        header.label.add_style_class_name('ddev-menu-header');
        header.label.x_expand = true;
        header.label.x_align = Clutter.ActorAlign.CENTER;

        const leftActions = new St.BoxLayout({
            y_align: Clutter.ActorAlign.CENTER,
        });
        const stopAllButton = this._createButton(
            'media-playback-stop-symbolic',
            _('Stop all projects'),
            _('Stop all DDEV projects'),
            () => this._callbacks.onGlobalAction('stop'),
            globalActionsEnabled,
        );
        stopAllButton.visible = this._visibility.stopAll;
        stopAllButton.connect('destroy', () => {
            if (this._stopAllButton === stopAllButton)
                this._stopAllButton = null;
        });
        this._stopAllButton = stopAllButton;
        leftActions.add_child(stopAllButton);

        const poweroffButton = this._createButton(
            'system-shutdown-symbolic',
            _('Power off DDEV'),
            _('Power off DDEV and stop all containers'),
            () => this._callbacks.onGlobalAction('poweroff'),
            globalActionsEnabled,
        );
        poweroffButton.visible = this._visibility.poweroff;
        poweroffButton.connect('destroy', () => {
            if (this._poweroffButton === poweroffButton)
                this._poweroffButton = null;
        });
        this._poweroffButton = poweroffButton;
        leftActions.add_child(poweroffButton);

        const rightActionButtons = new St.BoxLayout({
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const sponsorButton = this._createButton(
            'emblem-favorite-symbolic',
            _('Sponsor DDEV'),
            () => this._appreciationMessage,
            () => this._callbacks.onOpenSponsor(),
        );
        sponsorButton.visible = this._visibility.sponsorship;
        sponsorButton.connect('destroy', () => {
            if (this._sponsorButton === sponsorButton)
                this._sponsorButton = null;
        });
        this._sponsorButton = sponsorButton;
        rightActionButtons.add_child(sponsorButton);
        rightActionButtons.add_child(this._createButton(
            'emblem-system-symbolic',
            _('Preferences'),
            _('Open DDEV menu settings'),
            () => this._callbacks.onOpenPreferences(),
        ));
        header.insert_child_at_index(leftActions, 0);
        header.add_child(rightActionButtons);

        return header;
    }

    private _createButton(
        iconName: string,
        accessibleName: string,
        tooltipText: string | (() => string),
        onClicked: () => void,
        reactive = true,
    ): St.Button {
        const button = new St.Button({
            accessible_name: accessibleName,
            can_focus: reactive,
            reactive,
            style_class: 'ddev-menu-header-button',
            track_hover: true,
            child: new St.Icon({
                icon_name: iconName,
                style_class: 'popup-menu-icon',
            }),
        });
        if (!reactive)
            button.add_style_pseudo_class('insensitive');

        const tooltip = new St.Label({
            style_class: 'dash-label ddev-menu-tooltip',
            text: typeof tooltipText === 'string' ? tooltipText : tooltipText(),
            visible: false,
        });
        tooltip.clutter_text.set_ellipsize(Pango.EllipsizeMode.NONE);
        tooltip.clutter_text.set_line_wrap(true);
        tooltip.clutter_text.set_line_wrap_mode(Pango.WrapMode.WORD_CHAR);
        Main.layoutManager.addTopChrome(tooltip);

        let tooltipTimeoutId = 0;
        const cancelTooltipTimeout = (): void => {
            if (tooltipTimeoutId === 0)
                return;

            GLib.Source.remove(tooltipTimeoutId);
            tooltipTimeoutId = 0;
        };

        button.connect('notify::hover', () => {
            cancelTooltipTimeout();
            if (!button.hover || !button.reactive) {
                tooltip.hide();
                return;
            }

            tooltipTimeoutId = GLib.timeout_add(
                GLib.PRIORITY_DEFAULT,
                TOOLTIP_DELAY_MS,
                () => {
                    tooltipTimeoutId = 0;
                    if (!button.hover || !button.reactive)
                        return GLib.SOURCE_REMOVE;

                    tooltip.text = typeof tooltipText === 'string'
                        ? tooltipText
                        : tooltipText();
                    const [buttonX, buttonY] = button.get_transformed_position();
                    const [buttonWidth, buttonHeight] = button.get_transformed_size();
                    const [, tooltipWidth] = tooltip.get_preferred_width(-1);
                    const [, tooltipHeight] = tooltip.get_preferred_height(tooltipWidth);
                    const monitor = Main.layoutManager.findMonitorForActor(button);
                    let tooltipX = buttonX + (buttonWidth - tooltipWidth) / 2;
                    let tooltipY = buttonY + buttonHeight + 6;

                    if (monitor !== undefined) {
                        tooltipX = Math.max(
                            monitor.x + 6,
                            Math.min(tooltipX, monitor.x + monitor.width - tooltipWidth - 6),
                        );
                        tooltipY = Math.max(
                            monitor.y + 6,
                            Math.min(tooltipY, monitor.y + monitor.height - tooltipHeight - 6),
                        );
                    }

                    tooltip.set_position(Math.round(tooltipX), Math.round(tooltipY));
                    tooltip.show();
                    return GLib.SOURCE_REMOVE;
                },
            );
        });
        button.connect('clicked', () => {
            cancelTooltipTimeout();
            tooltip.hide();
            onClicked();
        });
        button.connect('destroy', () => {
            cancelTooltipTimeout();
            tooltip.destroy();
        });

        return button;
    }
}
