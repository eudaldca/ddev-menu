import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import type {DdevIndicator} from '../indicator/DdevIndicator.js';
import {MotdNotificationPresentation}
    from '../indicator/MotdNotificationPresentation.js';
import {DdevCommandRunner} from '../services/DdevCommandRunner.js';
import {MotdService} from '../services/MotdService.js';

type MotdMode = 'banner' | 'notification' | 'temporary-notification' | 'off';

export class MotdController {
    private _cancellable: Gio.Cancellable | undefined;
    private _intervalHours = 20;
    private _message = '';
    private _service: MotdService | undefined;
    private _dismissAfterMenuClose = false;
    private _notificationRequested = false;
    private readonly _notificationPresentation =
        new MotdNotificationPresentation();
    private _presented = false;
    private _timerId = 0;
    private _visible = false;

    constructor(
        private readonly _settings: Gio.Settings,
        private readonly _indicator: DdevIndicator,
        private readonly _runner: DdevCommandRunner,
        private readonly _getConfigDirectory: () => string | undefined,
    ) {}

    destroy(): void {
        this._cancellable?.cancel();
        this._cancellable = undefined;
        this._service = undefined;
        this._clearTimer();
        this._notificationPresentation.destroy();
        this._indicator.setMotdMessage('');
    }

    sync(notificationRequested = false): void {
        this._cancellable?.cancel();
        this._cancellable = undefined;
        this._clearTimer();
        this._message = '';
        this._service = undefined;
        this._dismissAfterMenuClose = false;
        this._notificationRequested = notificationRequested;
        this._presented = false;
        this._visible = false;
        this._indicator.setMotdMessage('');

        const mode = this._mode();
        const configDirectory = this._getConfigDirectory();
        if (mode === 'off' || configDirectory === undefined)
            return;

        const cancellable = new Gio.Cancellable();
        this._cancellable = cancellable;
        const service = new MotdService(configDirectory, this._runner);
        void service.getMessage(cancellable).then(message => {
            if (cancellable.is_cancelled())
                return;

            this._cancellable = undefined;
            this._service = service;
            this._intervalHours = service.intervalHours;
            if (this._intervalHours < 0 || message === '')
                return;

            const now = this._currentTimestamp();
            const lastShown = this._settings.get_int64('motd-last-shown');
            const intervalSeconds = this._intervalHours * 3600;
            const elapsedSeconds = now - lastShown;
            if (lastShown > 0 && elapsedSeconds <= intervalSeconds) {
                this._notificationRequested = false;
                this._scheduleSync(intervalSeconds - elapsedSeconds);
                return;
            }

            if (mode === 'banner') {
                this._visible = true;
                this._indicator.setMotdMessage(message);
                if (this._indicator.isMenuOpen())
                    this._markPresented();
            } else if (this._isNotificationMode(mode)) {
                this._message = message;
                if (this._notificationRequested)
                    this._sendNotification(mode);
            }
        });
    }

    handleProjectAction(): void {
        const mode = this._mode();
        if (this._isNotificationMode(mode)) {
            if (this._message !== '') {
                this._sendNotification(mode);
            } else if (this._cancellable !== undefined) {
                this._notificationRequested = true;
            } else {
                this.sync(true);
            }
            return;
        }

        if (!this._visible)
            return;

        this._dismissAfterMenuClose = true;
    }

    handleMenuClosed(): void {
        if (!this._dismissAfterMenuClose)
            return;

        this._dismissAfterMenuClose = false;
        if (!this._visible || this._mode() !== 'banner')
            return;

        this._visible = false;
        this._indicator.setMotdMessage('');
        const elapsedSeconds = this._currentTimestamp()
            - this._settings.get_int64('motd-last-shown');
        this._scheduleSync(this._intervalHours * 3600 - elapsedSeconds);
    }

    tryShow(): void {
        if (this._mode() !== 'banner')
            return;

        if (this._visible) {
            this._markPresented();
        } else if (this._cancellable === undefined && this._timerId === 0) {
            this.sync();
        }
    }

    private _sendNotification(mode: MotdMode): void {
        if (this._message === '')
            return;

        this._notificationPresentation.show(
            this._message,
            mode === 'temporary-notification',
        );
        this._service?.recordMessageShown();
        this._settings.set_int64('motd-last-shown', this._currentTimestamp());
        this._message = '';
        this._notificationRequested = false;
        this._scheduleSync(this._intervalHours * 3600);
    }

    private _markPresented(): void {
        if (!this._visible || this._presented || this._mode() !== 'banner')
            return;

        this._settings.set_int64('motd-last-shown', this._currentTimestamp());
        this._service?.recordMessageShown();
        this._presented = true;
    }

    private _scheduleSync(remainingSeconds: number): void {
        this._clearTimer();
        const delaySeconds = Math.max(1, Math.ceil(remainingSeconds) + 1);
        this._timerId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT,
            delaySeconds,
            () => {
                this._timerId = 0;
                this.sync();
                return GLib.SOURCE_REMOVE;
            },
        );
    }

    private _clearTimer(): void {
        if (this._timerId === 0)
            return;

        GLib.Source.remove(this._timerId);
        this._timerId = 0;
    }

    private _mode(): MotdMode {
        const mode = this._settings.get_string('motd-mode');
        if (mode === 'off' || mode === 'banner'
            || mode === 'notification' || mode === 'temporary-notification')
            return mode;

        return 'banner';
    }

    private _isNotificationMode(mode: MotdMode): boolean {
        return mode === 'notification' || mode === 'temporary-notification';
    }

    private _currentTimestamp(): number {
        return Math.floor(GLib.get_real_time() / 1_000_000);
    }
}
