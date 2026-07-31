import Gio from 'gi://Gio';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {
    DdevIndicator,
    RegisteredDdevIndicator,
} from './indicator/DdevIndicator.js';

export default class DdevMenuExtension extends Extension {
    private _indicator: DdevIndicator | undefined;
    private _settings: Gio.Settings | undefined;

    enable(): void {
        this._settings = this.getSettings();
        this._indicator = new RegisteredDdevIndicator();
        this._indicator.initialize(
            this._settings,
            () => this.openPreferences(),
        );
        Main.panel.addToStatusArea(this.uuid, this._indicator);
    }

    disable(): void {
        this._indicator?.destroy();
        this._indicator = undefined;
        this._settings = undefined;
    }
}
