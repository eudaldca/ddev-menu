import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';

export class MotdNotificationPresentation {
    private _source: MessageTray.Source | null = null;

    show(message: string, isTransient: boolean): void {
        const source = this._source ?? this._createSource();
        const notification = new MessageTray.Notification({
            source,
            title: _('Tip of the day'),
            body: message,
            isTransient,
        });
        source.addNotification(notification);
    }

    destroy(): void {
        this._source?.destroy(
            MessageTray.NotificationDestroyedReason.SOURCE_CLOSED,
        );
        this._source = null;
    }

    private _createSource(): MessageTray.Source {
        const source = new MessageTray.Source({
            title: _('DDEV menu'),
            iconName: 'network-server-symbolic',
        });
        source.connect('destroy', () => {
            if (this._source === source)
                this._source = null;
        });
        Main.messageTray.add(source);
        this._source = source;
        return source;
    }
}
