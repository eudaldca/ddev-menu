import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {formatMessage} from './FormatMessage.js';

export class DdevExecutable {
    private constructor() {}

    static find(settings: Gio.Settings): string | null {
        const configuredExecutable = settings.get_string('ddev-binary').trim();
        return GLib.find_program_in_path(configuredExecutable || 'ddev');
    }

    static missingMessage(settings: Gio.Settings): string {
        const configuredExecutable = settings.get_string('ddev-binary').trim();
        if (configuredExecutable !== '') {
            return formatMessage(
                _('The configured DDEV executable “{executable}” was not found or is not executable. Locate the DDEV binary in this extension’s preferences, or install DDEV.'),
                {executable: configuredExecutable},
            );
        }

        return _('The DDEV executable was not found. Locate the DDEV binary in this extension’s preferences, or install DDEV.');
    }
}
