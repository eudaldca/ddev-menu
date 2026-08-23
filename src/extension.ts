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
import {
    DEFAULT_APPRECIATION_MESSAGE,
    SponsorshipService,
} from './services/SponsorshipService.js';
import {DdevExecutable} from './utils/DdevExecutable.js';

export default class DdevMenuExtension extends Extension {
    private _indicator: DdevIndicator | undefined;
    private _settings: Gio.Settings | undefined;
    private _settingsChangedId = 0;
    private _sponsorshipCancellable: Gio.Cancellable | undefined;
    private _startupErrorSource: MessageTray.Source | undefined;

    enable(): void {
        this._settings = this.getSettings();
        const executable = DdevExecutable.find(this._settings);
        if (executable === null) {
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
        this._settingsChangedId = this._settings.connect(
            'changed',
            (_settings, key) => {
                if (key === 'ddev-binary' || key === 'show-sponsorship')
                    this._syncSponsorship();
            },
        );
        this._syncSponsorship();
    }

    disable(): void {
        if (this._settingsChangedId !== 0) {
            this._settings?.disconnect(this._settingsChangedId);
            this._settingsChangedId = 0;
        }
        this._sponsorshipCancellable?.cancel();
        this._sponsorshipCancellable = undefined;
        this._startupErrorSource?.destroy(
            MessageTray.NotificationDestroyedReason.SOURCE_CLOSED,
        );
        this._startupErrorSource = undefined;
        this._indicator?.destroy();
        this._indicator = undefined;
        this._settings = undefined;
    }

    private _syncSponsorship(): void {
        const settings = this._settings;
        const indicator = this._indicator;
        if (settings === undefined || indicator === undefined)
            return;

        this._sponsorshipCancellable?.cancel();
        this._sponsorshipCancellable = undefined;

        const visible = settings.get_boolean('show-sponsorship');
        indicator.setSponsorshipVisible(visible);
        if (!visible)
            return;

        indicator.setAppreciationMessage(DEFAULT_APPRECIATION_MESSAGE);
        const executable = DdevExecutable.find(settings);
        if (executable === null)
            return;

        const cancellable = new Gio.Cancellable();
        this._sponsorshipCancellable = cancellable;
        const service = new SponsorshipService();
        void service.getMessage(executable, cancellable).then(message => {
            if (this._indicator !== indicator
                || this._sponsorshipCancellable !== cancellable)
                return;

            this._sponsorshipCancellable = undefined;
            indicator.setAppreciationMessage(message);
        });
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
