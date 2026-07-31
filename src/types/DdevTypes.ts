import type St from 'gi://St';

import type * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

export type DdevProject = {
    appRoot: string;
    mailpitUrl: string | null;
    name: string;
    nodejsVersion: string | null;
    primaryUrl: string | null;
    status: string;
    statusDescription: string;
};

export type DdevAction = 'start' | 'stop' | 'restart';

export type DdevProjectDetails = {
    database: string | null;
    nodejsVersion: string | null;
    phpVersion: string | null;
    primaryUrl: string | null;
    webserverType: string | null;
    xdebugEnabled: boolean | null;
    xhguiRunning: boolean;
    xhguiUrl: string | null;
};

export type ProjectInfoLabels = {
    database: St.Label;
    nodejsVersion: St.Label;
    phpVersion: St.Label;
    primaryUrl: St.Label;
    webserverType: St.Label;
};

export type ProjectDetailsView = {
    infoLabels: ProjectInfoLabels;
    xdebugItem: PopupMenu.PopupImageMenuItem;
    xhguiItem: PopupMenu.PopupImageMenuItem;
};

export type ProjectLifecycleView = {
    detailsView: ProjectDetailsView;
    projectItem: PopupMenu.PopupSubMenuMenuItem;
    restartItem: PopupMenu.PopupImageMenuItem;
    stateItem: PopupMenu.PopupImageMenuItem;
    statusLabel: St.Label;
};

export type JsonObject = Record<string, unknown>;
