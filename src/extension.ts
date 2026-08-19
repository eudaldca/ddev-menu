import Gio from 'gi://Gio';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {
    Extension,
    gettext as _,
} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';

import {
    DdevIndicator,
    RegisteredDdevIndicator,
} from './indicator/DdevIndicator.js';
import {DdevExecutable} from './utils/DdevExecutable.js';

export default class DdevMenuExtension extends Extension {
    private _indicator: DdevIndicator | undefined;
    private _settings: Gio.Settings | undefined;
    private _startupErrorSource: MessageTray.Source | undefined;

    enable(): void {
        this._settings = this.getSettings();
        if (DdevExecutable.find(this._settings) === null) {
            const message = DdevExecutable.missingMessage(this._settings);
            this._notifyStartupError(message);
            this._settings = undefined;
            // GNOME Shell records thrown enable errors for the Extensions app.
            throw new Error(message);
        }

        this._indicator = new RegisteredDdevIndicator();
        this._indicator.initialize(
            this._settings,
            () => this.openPreferences(),
        );
        Main.panel.addToStatusArea(this.uuid, this._indicator);
    }

    disable(): void {
        this._startupErrorSource?.destroy(
            MessageTray.NotificationDestroyedReason.SOURCE_CLOSED,
        );
        this._startupErrorSource = undefined;
        this._indicator?.destroy();
        this._indicator = undefined;
        this._settings = undefined;
    }

    private _notifyStartupError(message: string): void {
        this._startupErrorSource = new MessageTray.Source({
            title: _('DDEV menu'),
            iconName: 'dialog-error-symbolic',
        });
        Main.messageTray.add(this._startupErrorSource);

        const notification = new MessageTray.Notification({
            source: this._startupErrorSource,
            title: _('DDEV menu could not start'),
            body: message,
            urgency: MessageTray.Urgency.CRITICAL,
        });
        notification.addAction(_('Open Extensions'), () => {
            const extensionsApp = Shell.AppSystem.get_default()
                .lookup_app('org.gnome.Extensions.desktop');
            if (extensionsApp !== null)
                extensionsApp.activate();
            else
                Main.notifyError(
                    _('Unable to open Extensions'),
                    _('The Extensions app is not installed.'),
                );
        });
        this._startupErrorSource.addNotification(notification);
    }
}
