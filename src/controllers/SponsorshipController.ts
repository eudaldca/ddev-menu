import Gio from 'gi://Gio';

import type {DdevIndicator} from '../indicator/DdevIndicator.js';
import {DdevCommandRunner} from '../services/DdevCommandRunner.js';
import {
    DEFAULT_APPRECIATION_MESSAGE,
    SponsorshipService,
} from '../services/SponsorshipService.js';

export class SponsorshipController {
    private _cancellable: Gio.Cancellable | undefined;

    constructor(
        private readonly _settings: Gio.Settings,
        private readonly _indicator: DdevIndicator,
        private readonly _runner: DdevCommandRunner,
        private readonly _getConfigDirectory: () => string | undefined,
    ) {}

    destroy(): void {
        this._cancellable?.cancel();
        this._cancellable = undefined;
    }

    sync(): void {
        this._cancellable?.cancel();
        this._cancellable = undefined;

        const visible = this._settings.get_boolean('show-sponsorship');
        this._indicator.setSponsorshipVisible(visible);
        if (!visible)
            return;

        this._indicator.setAppreciationMessage(DEFAULT_APPRECIATION_MESSAGE);
        const configDirectory = this._getConfigDirectory();
        if (configDirectory === undefined)
            return;

        const cancellable = new Gio.Cancellable();
        this._cancellable = cancellable;
        const service = new SponsorshipService(configDirectory, this._runner);
        void service.getMessage(cancellable).then(message => {
            if (cancellable.is_cancelled())
                return;

            this._cancellable = undefined;
            this._indicator.setAppreciationMessage(message);
        });
    }
}
