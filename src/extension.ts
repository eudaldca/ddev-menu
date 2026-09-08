import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {
    Extension,
    gettext as _,
} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';

import {MotdController} from './controllers/MotdController.js';
import {SponsorshipController} from './controllers/SponsorshipController.js';
import {
    DdevIndicator,
    RegisteredDdevIndicator,
} from './indicator/DdevIndicator.js';
import {DdevCommandRunner} from './services/DdevCommandRunner.js';
import {DdevService} from './services/DdevService.js';
import {DdevExecutable} from './utils/DdevExecutable.js';

export default class DdevMenuExtension extends Extension {
    private _contextCancellable: Gio.Cancellable | undefined;
    private _contextFailureLogged = false;
    private _contextRetryTimerId = 0;
    private _ddev: DdevService | undefined;
    private _ddevConfigDirectory: string | undefined;
    private _indicator: DdevIndicator | undefined;
    private _motd: MotdController | undefined;
    private _runner: DdevCommandRunner | undefined;
    private _settings: Gio.Settings | null = null;
    private _settingsChangedId = 0;
    private _sponsorship: SponsorshipController | undefined;
    private _startupErrorMessage: string | undefined;
    private _startupErrorSource: MessageTray.Source | undefined;
    private _startupErrorSourceDestroyId = 0;

    enable(): void {
        const settings = this.getSettings();
        const runner = new DdevCommandRunner(() => DdevExecutable.find(settings));
        const ddev = new DdevService(runner);
        const indicator = new RegisteredDdevIndicator();

        this._settings = settings;
        this._runner = runner;
        this._ddev = ddev;
        this._indicator = indicator;
        indicator.initialize(
            this.path,
            settings,
            ddev,
            () => this.openPreferences(),
            () => this._motd?.handleProjectAction(),
            () => this._motd?.tryShow(),
            () => this._motd?.handleMenuClosed(),
        );
        Main.panel.addToStatusArea(this.uuid, indicator);

        const getConfigDirectory = (): string | undefined =>
            this._ddevConfigDirectory;
        this._motd = new MotdController(
            settings,
            indicator,
            runner,
            getConfigDirectory,
        );
        this._sponsorship = new SponsorshipController(
            settings,
            indicator,
            runner,
            getConfigDirectory,
        );
        this._settingsChangedId = settings.connect(
            'changed',
            (_settings, key) => this._onSettingChanged(key),
        );
        this._loadDdevContext();
    }

    disable(): void {
        if (this._settingsChangedId !== 0) {
            this._settings?.disconnect(this._settingsChangedId);
            this._settingsChangedId = 0;
        }

        this._contextCancellable?.cancel();
        this._contextCancellable = undefined;
        this._clearContextRetryTimer();
        this._contextFailureLogged = false;
        this._ddevConfigDirectory = undefined;
        this._motd?.destroy();
        this._motd = undefined;
        this._sponsorship?.destroy();
        this._sponsorship = undefined;
        this._clearStartupError();
        this._indicator?.destroy();
        this._indicator = undefined;
        this._runner?.destroy();
        this._runner = undefined;
        this._ddev = undefined;
        this._settings = null;
    }

    private _onSettingChanged(key: string): void {
        if (key === 'ddev-binary') {
            this._contextFailureLogged = false;
            this._clearStartupError();
            this._loadDdevContext();
        } else if (key === 'show-sponsorship') {
            this._sponsorship?.sync();
        } else if (key === 'motd-mode') {
            this._motd?.sync();
        }
    }

    private _loadDdevContext(): void {
        const settings = this._settings;
        const ddev = this._ddev;
        if (settings === null || ddev === undefined)
            return;

        this._contextCancellable?.cancel();
        this._contextCancellable = undefined;
        this._clearContextRetryTimer();
        this._ddevConfigDirectory = undefined;
        this._sponsorship?.sync();
        this._motd?.sync();

        if (DdevExecutable.find(settings) === null) {
            this._notifyStartupError(DdevExecutable.missingMessage(settings));
            this._scheduleContextRetry();
            return;
        }

        this._clearStartupError();
        const cancellable = new Gio.Cancellable();
        this._contextCancellable = cancellable;
        void ddev.globalConfigDirectory(cancellable)
            .then(configDirectory => {
                if (cancellable.is_cancelled())
                    return;

                this._contextCancellable = undefined;
                this._contextFailureLogged = false;
                this._ddevConfigDirectory = configDirectory;
                this._sponsorship?.sync();
                this._motd?.sync();
            })
            .catch(error => {
                if (cancellable.is_cancelled())
                    return;

                this._contextCancellable = undefined;
                if (!this._contextFailureLogged) {
                    console.warn('Unable to determine the DDEV config directory', error);
                    this._contextFailureLogged = true;
                }
                this._scheduleContextRetry();
            });
    }

    private _scheduleContextRetry(): void {
        this._clearContextRetryTimer();
        this._contextRetryTimerId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT,
            60,
            () => {
                this._contextRetryTimerId = 0;
                this._loadDdevContext();
                return GLib.SOURCE_REMOVE;
            },
        );
    }

    private _clearContextRetryTimer(): void {
        if (this._contextRetryTimerId === 0)
            return;

        GLib.Source.remove(this._contextRetryTimerId);
        this._contextRetryTimerId = 0;
    }

    private _notifyStartupError(message: string): void {
        if (this._startupErrorMessage === message)
            return;

        this._clearStartupError();
        this._startupErrorMessage = message;
        const source = new MessageTray.Source({
            title: _('DDEV menu'),
            iconName: 'dialog-error-symbolic',
        });
        this._startupErrorSourceDestroyId = source.connect('destroy', () => {
            if (this._startupErrorSource === source)
                this._startupErrorSource = undefined;
            this._startupErrorSourceDestroyId = 0;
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
        this._startupErrorMessage = undefined;
        if (source === undefined)
            return;

        this._startupErrorSource = undefined;
        if (this._startupErrorSourceDestroyId !== 0) {
            source.disconnect(this._startupErrorSourceDestroyId);
            this._startupErrorSourceDestroyId = 0;
        }
        source.destroy(MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);
    }
}
