import Pango from 'gi://Pango';
import St from 'gi://St';

import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

export class MotdPresentation {
    private _item: PopupMenu.PopupBaseMenuItem | null = null;
    private _label: St.Label | null = null;
    private _message = '';

    create(): PopupMenu.PopupBaseMenuItem {
        const item = new PopupMenu.PopupBaseMenuItem({
            can_focus: false,
            reactive: false,
        });
        item.add_style_class_name('ddev-menu-motd');
        const label = new St.Label({
            text: this._message,
            x_expand: true,
        });
        label.clutter_text.set_ellipsize(Pango.EllipsizeMode.NONE);
        label.clutter_text.set_line_wrap(true);
        label.clutter_text.set_line_wrap_mode(Pango.WrapMode.WORD_CHAR);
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
            this._label.text = this._message;
        if (this._item !== null)
            this._item.visible = this._message !== '';
    }
}
