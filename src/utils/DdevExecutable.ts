import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export class DdevExecutable {
    private constructor() {}

    static find(settings: Gio.Settings): string | null {
        const configuredExecutable = settings.get_string('ddev-binary').trim();
        return GLib.find_program_in_path(configuredExecutable || 'ddev');
    }

    static missingMessage(settings: Gio.Settings): string {
        const configuredExecutable = settings.get_string('ddev-binary').trim();
        if (configuredExecutable !== '') {
            return `The configured DDEV executable “${configuredExecutable}” `
                + 'was not found or is not executable. Locate the DDEV binary '
                + 'in this extension’s preferences, or install DDEV.';
        }

        return 'The DDEV executable was not found. Locate the DDEV binary '
            + 'in this extension’s preferences, or install DDEV.';
    }
}
