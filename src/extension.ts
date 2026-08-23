import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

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
import {MotdNotificationPresentation}
    from './indicator/MotdNotificationPresentation.js';
import {DdevService} from './services/DdevService.js';
import {MotdService} from './services/MotdService.js';
import {
    DEFAULT_APPRECIATION_MESSAGE,
    SponsorshipService,
} from './services/SponsorshipService.js';
import {DdevExecutable} from './utils/DdevExecutable.js';

type MotdMode = 'banner' | 'notification' | 'temporary-notification' | 'off';

export default class DdevMenuExtension extends Extension {
    private _ddevConfigDirectory: string | undefined;
    private _ddevConfigDirectoryCancellable: Gio.Cancellable | undefined;
    private _ddevContextRetryTimerId = 0;
    private _indicator: DdevIndicator | undefined;
    private _motdCancellable: Gio.Cancellable | undefined;
    private _motdIntervalHours = 20;
    private _motdMessage = '';
    private _motdNotificationPresentation: MotdNotificationPresentation | undefined;
    private _motdNotificationRequested = false;
    private _motdPresented = false;
    private _motdTimerId = 0;
    private _motdVisible = false;
    private _settings: Gio.Settings | undefined;
    private _settingsChangedId = 0;
    private _sponsorshipCancellable: Gio.Cancellable | undefined;
    private _startupErrorSource: MessageTray.Source | undefined;

    enable(): void {
        this._settings = this.getSettings();
        this._indicator = new RegisteredDdevIndicator();
        this._motdNotificationPresentation = new MotdNotificationPresentation();
        this._indicator.initialize(
            this._settings,
            () => this.openPreferences(),
            () => this._handleProjectAction(),
            () => this._tryShowMotd(),
        );
        Main.panel.addToStatusArea(this.uuid, this._indicator);
        this._settingsChangedId = this._settings.connect(
            'changed',
            (_settings, key) => {
                if (key === 'ddev-binary') {
                    this._loadDdevContext();
                } else if (key === 'show-sponsorship') {
                    this._syncSponsorship();
                } else if (key === 'motd-mode') {
                    this._syncMotd();
                }
            },
        );
        this._loadDdevContext();
    }

    disable(): void {
        if (this._settingsChangedId !== 0) {
            this._settings?.disconnect(this._settingsChangedId);
            this._settingsChangedId = 0;
        }
        this._ddevConfigDirectoryCancellable?.cancel();
        this._ddevConfigDirectoryCancellable = undefined;
        this._clearDdevContextRetryTimer();
        this._ddevConfigDirectory = undefined;
        this._sponsorshipCancellable?.cancel();
        this._sponsorshipCancellable = undefined;
        this._motdCancellable?.cancel();
        this._motdCancellable = undefined;
        this._clearMotdTimer();
        this._motdMessage = '';
        this._motdNotificationRequested = false;
        this._motdPresented = false;
        this._motdVisible = false;
        this._motdNotificationPresentation?.destroy();
        this._motdNotificationPresentation = undefined;
        this._clearStartupError();
        this._indicator?.destroy();
        this._indicator = undefined;
        this._settings = undefined;
    }

    private _loadDdevContext(): void {
        const settings = this._settings;
        const indicator = this._indicator;
        if (settings === undefined || indicator === undefined)
            return;

        this._ddevConfigDirectoryCancellable?.cancel();
        this._ddevConfigDirectoryCancellable = undefined;
        this._clearDdevContextRetryTimer();
        this._ddevConfigDirectory = undefined;
        this._syncSponsorship();
        this._syncMotd();

        const executable = DdevExecutable.find(settings);
        if (executable === null) {
            this._notifyStartupError(DdevExecutable.missingMessage(settings));
            return;
        }

        this._clearStartupError();

        const cancellable = new Gio.Cancellable();
        this._ddevConfigDirectoryCancellable = cancellable;
        void DdevService.globalConfigDirectory(executable, cancellable)
            .then(configDirectory => {
                if (this._indicator !== indicator
                    || this._ddevConfigDirectoryCancellable !== cancellable)
                    return;

                this._ddevConfigDirectoryCancellable = undefined;
                this._ddevConfigDirectory = configDirectory;
                this._syncSponsorship();
                this._syncMotd();
            })
            .catch(error => {
                if (this._ddevConfigDirectoryCancellable !== cancellable)
                    return;

                this._ddevConfigDirectoryCancellable = undefined;
                console.warn('Unable to determine the DDEV config directory', error);
                this._scheduleDdevContextRetry();
            });
    }

    private _syncMotd(notificationRequested = false): void {
        const settings = this._settings;
        const indicator = this._indicator;
        if (settings === undefined || indicator === undefined)
            return;

        this._motdCancellable?.cancel();
        this._motdCancellable = undefined;
        this._clearMotdTimer();
        this._motdMessage = '';
        this._motdNotificationRequested = notificationRequested;
        this._motdPresented = false;
        this._motdVisible = false;
        indicator.setMotdMessage('');
        const mode = this._getMotdMode(settings);
        if (mode === 'off')
            return;

        const executable = DdevExecutable.find(settings);
        const configDirectory = this._ddevConfigDirectory;
        if (executable === null || configDirectory === undefined)
            return;

        const cancellable = new Gio.Cancellable();
        this._motdCancellable = cancellable;
        const service = new MotdService(configDirectory);
        void service.getMessage(executable, cancellable).then(message => {
            if (this._indicator !== indicator
                || this._motdCancellable !== cancellable)
                return;

            this._motdCancellable = undefined;
            this._motdIntervalHours = service.intervalHours;
            if (this._motdIntervalHours < 0 || message === '')
                return;

            const now = this._currentTimestamp();
            const lastShown = settings.get_int64('motd-last-shown');
            const intervalSeconds = this._motdIntervalHours * 3600;
            const elapsedSeconds = now - lastShown;
            if (lastShown > 0 && elapsedSeconds <= intervalSeconds) {
                this._motdNotificationRequested = false;
                this._scheduleMotdSync(intervalSeconds - elapsedSeconds);
                return;
            }

            if (mode === 'banner') {
                this._motdVisible = true;
                indicator.setMotdMessage(message);
                if (indicator.isMenuOpen())
                    this._markMotdPresented();
            } else if (this._isNotificationMode(mode)) {
                this._motdMessage = message;
                if (this._motdNotificationRequested)
                    this._sendMotdNotification(mode);
            }
        });
    }

    private _handleProjectAction(): void {
        const settings = this._settings;
        if (settings === undefined)
            return;

        const mode = this._getMotdMode(settings);
        if (this._isNotificationMode(mode)) {
            if (this._motdMessage !== '') {
                this._sendMotdNotification(mode);
            } else if (this._motdCancellable !== undefined) {
                this._motdNotificationRequested = true;
            } else {
                this._syncMotd(true);
            }
            return;
        }

        if (!this._motdVisible)
            return;

        this._motdVisible = false;
        this._indicator?.setMotdMessage('');
        if (mode !== 'banner')
            return;

        const elapsedSeconds = this._currentTimestamp()
            - settings.get_int64('motd-last-shown');
        this._scheduleMotdSync(
            this._motdIntervalHours * 60 * 60 - elapsedSeconds,
        );
    }

    private _tryShowMotd(): void {
        const settings = this._settings;
        if (settings === undefined || this._getMotdMode(settings) !== 'banner')
            return;

        if (this._motdVisible) {
            this._markMotdPresented();
            return;
        }

        if (this._motdCancellable !== undefined || this._motdTimerId !== 0)
            return;

        this._syncMotd();
    }

    private _sendMotdNotification(mode: MotdMode): void {
        const settings = this._settings;
        if (settings === undefined || this._motdMessage === '')
            return;

        this._motdNotificationPresentation?.show(
            this._motdMessage,
            mode === 'temporary-notification',
        );
        settings.set_int64('motd-last-shown', this._currentTimestamp());
        this._motdMessage = '';
        this._motdNotificationRequested = false;
        this._scheduleMotdSync(this._motdIntervalHours * 3600);
    }

    private _isNotificationMode(mode: MotdMode): boolean {
        return mode === 'notification' || mode === 'temporary-notification';
    }

    private _getMotdMode(settings: Gio.Settings): MotdMode {
        const mode = settings.get_string('motd-mode');
        if (mode === 'off' || mode === 'banner'
            || mode === 'notification' || mode === 'temporary-notification')
            return mode;

        return 'banner';
    }

    private _markMotdPresented(): void {
        if (!this._motdVisible || this._motdPresented)
            return;

        const settings = this._settings;
        if (settings === undefined || this._getMotdMode(settings) !== 'banner')
            return;

        settings.set_int64('motd-last-shown', this._currentTimestamp());
        this._motdPresented = true;
    }

    private _scheduleDdevContextRetry(): void {
        this._clearDdevContextRetryTimer();
        this._ddevContextRetryTimerId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT,
            60,
            () => {
                this._ddevContextRetryTimerId = 0;
                this._loadDdevContext();
                return GLib.SOURCE_REMOVE;
            },
        );
    }

    private _clearDdevContextRetryTimer(): void {
        if (this._ddevContextRetryTimerId === 0)
            return;

        GLib.Source.remove(this._ddevContextRetryTimerId);
        this._ddevContextRetryTimerId = 0;
    }

    private _scheduleMotdSync(remainingSeconds: number): void {
        this._clearMotdTimer();
        // The banner is shown only once elapsed time is strictly greater than
        // the configured interval, hence the additional second.
        const delaySeconds = Math.max(1, Math.ceil(remainingSeconds) + 1);
        this._motdTimerId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT,
            delaySeconds,
            () => {
                this._motdTimerId = 0;
                this._syncMotd();
                return GLib.SOURCE_REMOVE;
            },
        );
    }

    private _clearMotdTimer(): void {
        if (this._motdTimerId === 0)
            return;

        GLib.Source.remove(this._motdTimerId);
        this._motdTimerId = 0;
    }

    private _currentTimestamp(): number {
        return Math.floor(GLib.get_real_time() / 1_000_000);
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
        const configDirectory = this._ddevConfigDirectory;
        if (executable === null || configDirectory === undefined)
            return;

        const cancellable = new Gio.Cancellable();
        this._sponsorshipCancellable = cancellable;
        const service = new SponsorshipService(configDirectory);
        void service.getMessage(executable, cancellable).then(message => {
            if (this._indicator !== indicator
                || this._sponsorshipCancellable !== cancellable)
                return;

            this._sponsorshipCancellable = undefined;
            indicator.setAppreciationMessage(message);
        });
    }

    private _notifyStartupError(message: string): void {
        this._clearStartupError();
        const source = new MessageTray.Source({
            title: _('DDEV menu'),
            iconName: 'dialog-error-symbolic',
        });
        source.connect('destroy', () => {
            if (this._startupErrorSource === source)
                this._startupErrorSource = undefined;
        });
        Main.messageTray.add(source);
        this._startupErrorSource = source;

        const notification = new MessageTray.Notification({
            source,
            title: _('DDEV menu needs setup'),
            body: message,
            urgency: MessageTray.Urgency.CRITICAL,
        });
        notification.addAction(_('Open Preferences'), () => this.openPreferences());
        source.addNotification(notification);
    }

    private _clearStartupError(): void {
        const source = this._startupErrorSource;
        if (source === undefined)
            return;

        this._startupErrorSource = undefined;
        source.destroy(MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);
    }
}
