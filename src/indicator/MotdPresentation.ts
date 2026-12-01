import Pango from 'gi://Pango';

import {URLHighlighter} from 'resource:///org/gnome/shell/ui/messageList.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

export class MotdPresentation {
    private _item: PopupMenu.PopupBaseMenuItem | null = null;
    private _label: URLHighlighter | null = null;
    private _message = '';

    create(): PopupMenu.PopupBaseMenuItem {
        const item = new PopupMenu.PopupBaseMenuItem({
            can_focus: false,
            reactive: false,
        });
        item.add_style_class_name('ddev-menu-motd');
        // Use Shell's link handling, including click gestures on newer versions.
        const label = new URLHighlighter(this._message, true, false);
        label.clutter_text.set_ellipsize(Pango.EllipsizeMode.NONE);
        item.add_child(label);
        item.visible = this._message !== '';
        item.connect('destroy', () => {
            if (this._item === item) {
                this._item = null;
                this._label = null;
            }
        });

        this._item = item;
        this._label = label;
        return item;
    }

    setMessage(message: string): void {
        this._message = message.trim();
        if (this._label !== null)
            this._label.setMarkup(this._message, false);
        if (this._item !== null)
            this._item.visible = this._message !== '';
    }
}
