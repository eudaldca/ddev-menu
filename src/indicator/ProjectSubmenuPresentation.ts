import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

const DIM_BRIGHTNESS = -0.5;
const DIM_ANIMATION_TIME = 400;
const SUBMENU_ANIMATION_TIME = 250;

type PopupBackgroundColors = {
    background: string;
    dimmedBackground: string;
};

type WidgetInteractionState = {
    canFocus: boolean;
    reactive: boolean;
};

export class ProjectSubmenuPresentation {
    private _capturedEventId = 0;
    private _collapsedPopupWidth: number | null = null;
    private _destroyed = false;
    private _dimEffects = new WeakMap<Clutter.Actor, Clutter.BrightnessContrastEffect>();
    private _expandedProjectItem: PopupMenu.PopupSubMenuMenuItem | null = null;
    private _outsideWidgetStates = new Map<St.Widget, WidgetInteractionState>();
    private _temporaryStyles = new Map<St.Widget, string | null>();
    private _themeChangedId = 0;
    private _themeContext: St.ThemeContext | null = null;
    private _widthAnimationGeneration = 0;
    private _widthIdleSourceId = 0;

    constructor(private readonly _popupMenu: PopupMenu.PopupMenu) {}

    initialize(): void {
        if (this._capturedEventId !== 0)
            return;

        this._capturedEventId = this._popupMenu.actor.connect(
            'captured-event',
            (_actor, event) => this._onPopupCapturedEvent(event),
        );
        this._themeContext = St.ThemeContext.get_for_stage(global.stage);
        this._themeChangedId = this._themeContext.connect('changed', () => {
            if (this._expandedProjectItem === null)
                return;

            this._restoreTemporaryStyles();
            this._styleExpandedProject(this._expandedProjectItem);
        });
    }

    handleOpenState(
        projectItem: PopupMenu.PopupSubMenuMenuItem,
        isOpen: boolean,
    ): void {
        this._animatePopupWidth(isOpen);
        this._setExpandedProjectItem(isOpen ? projectItem : null);
    }

    reset(): void {
        this._resetPopupWidthAnimation();
        this._clearOutsideProjectState();
        this._expandedProjectItem = null;
    }

    destroy(): void {
        this._destroyed = true;
        this.reset();

        if (this._capturedEventId !== 0) {
            this._popupMenu.actor.disconnect(this._capturedEventId);
            this._capturedEventId = 0;
        }
        if (this._themeContext !== null && this._themeChangedId !== 0) {
            this._themeContext.disconnect(this._themeChangedId);
            this._themeChangedId = 0;
        }
        this._themeContext = null;
    }

    private _setExpandedProjectItem(
        expandedItem: PopupMenu.PopupSubMenuMenuItem | null,
    ): void {
        if (expandedItem === null && this._expandedProjectItem !== null
            && this._expandedProjectItem.menu.isOpen)
            return;

        this._clearOutsideProjectState();
        this._expandedProjectItem = expandedItem;

        if (expandedItem !== null)
            this._styleExpandedProject(expandedItem);

        for (const menuItemActor of this._popupMenu.box.get_children()) {
            if (!(menuItemActor instanceof PopupMenu.PopupBaseMenuItem))
                continue;

            const outsideProject = expandedItem !== null && menuItemActor !== expandedItem;
            this._setActorDimmed(menuItemActor, outsideProject);

            if (outsideProject)
                this._disableWidgetTree(menuItemActor);
        }
    }

    private _styleExpandedProject(expandedItem: PopupMenu.PopupSubMenuMenuItem): void {
        const colors = this._getPopupBackgroundColors();
        const itemBackgroundColor = expandedItem
            .get_theme_node()
            .get_background_color()
            .to_string();
        const itemCssColor = this._hexColorToCssRgba(itemBackgroundColor);
        const scaleFactor = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const itemThemeNode = expandedItem.get_theme_node();
        const menuThemeNode = expandedItem.menu.actor.get_theme_node();
        const topLeftRadius = itemThemeNode.get_border_radius(St.Corner.TOPLEFT)
            * 1.5 / scaleFactor;
        const topRightRadius = itemThemeNode.get_border_radius(St.Corner.TOPRIGHT)
            * 1.5 / scaleFactor;
        const bottomRightRadius = menuThemeNode.get_border_radius(St.Corner.BOTTOMRIGHT)
            * 1.5 / scaleFactor;
        const bottomLeftRadius = menuThemeNode.get_border_radius(St.Corner.BOTTOMLEFT)
            * 1.5 / scaleFactor;

        this._setTemporaryStyle(
            this._popupMenu.box,
            `background-color: ${colors.dimmedBackground}; `
                + `transition-duration: ${DIM_ANIMATION_TIME}ms;`,
        );
        this._setTemporaryStyle(
            expandedItem,
            `background-color: ${itemBackgroundColor.endsWith('00')
                ? colors.background
                : (itemCssColor ?? colors.background)}; `
                + `border-radius: ${topLeftRadius}px ${topRightRadius}px 0 0;`,
        );
        this._setTemporaryStyle(
            expandedItem.menu.actor,
            `background-color: ${colors.background}; `
                + `border-color: ${colors.background}; `
                + `border-radius: 0 0 ${bottomRightRadius}px ${bottomLeftRadius}px;`,
        );

        const lastMenuItem = expandedItem.menu.box.get_last_child();
        if (lastMenuItem instanceof St.Widget) {
            this._setTemporaryStyle(
                lastMenuItem,
                `border-radius: 0 0 ${bottomRightRadius}px ${bottomLeftRadius}px;`,
            );
        }
    }

    private _setTemporaryStyle(widget: St.Widget, style: string): void {
        if (!this._temporaryStyles.has(widget))
            this._temporaryStyles.set(widget, widget.get_style());

        widget.set_style(style);
    }

    private _setActorDimmed(actor: Clutter.Actor, dim: boolean): void {
        let effect = this._dimEffects.get(actor);

        actor.remove_transition('@effects.ddev-menu-dim.brightness');
        if (!dim) {
            if (effect !== undefined)
                effect.enabled = false;
            return;
        }

        if (effect === undefined) {
            effect = new Clutter.BrightnessContrastEffect({enabled: false});
            actor.add_effect_with_name('ddev-menu-dim', effect);
            this._dimEffects.set(actor, effect);
        }

        effect.set_brightness(DIM_BRIGHTNESS);
        const dimmedBrightness = effect.brightness.copy();
        effect.set_brightness(0);
        effect.enabled = true;
        actor.ease_property('@effects.ddev-menu-dim.brightness', dimmedBrightness, {
            duration: DIM_ANIMATION_TIME,
            mode: Clutter.AnimationMode.LINEAR,
        });
    }

    private _disableWidgetTree(actor: Clutter.Actor): void {
        if (actor instanceof St.Widget) {
            this._outsideWidgetStates.set(actor, {
                canFocus: actor.can_focus,
                reactive: actor.reactive,
            });
            actor.can_focus = false;
            actor.reactive = false;
        }

        for (const child of actor.get_children())
            this._disableWidgetTree(child);
    }

    private _clearOutsideProjectState(): void {
        this._restoreTemporaryStyles();

        for (const [widget, state] of this._outsideWidgetStates) {
            widget.can_focus = state.canFocus;
            widget.reactive = state.reactive;
        }
        this._outsideWidgetStates.clear();
    }

    private _restoreTemporaryStyles(): void {
        for (const [widget, style] of this._temporaryStyles)
            widget.set_style(style);
        this._temporaryStyles.clear();
    }

    private _animatePopupWidth(isOpen: boolean): void {
        const box = this._popupMenu.box;
        const animationGeneration = ++this._widthAnimationGeneration;
        this._removeWidthIdleSource();
        box.remove_transition('width');

        if (isOpen) {
            const collapsedWidth = this._collapsedPopupWidth ?? box.width;
            this._collapsedPopupWidth = collapsedWidth;
            this._widthIdleSourceId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                this._widthIdleSourceId = 0;
                if (this._destroyed || animationGeneration !== this._widthAnimationGeneration)
                    return GLib.SOURCE_REMOVE;

                const [, expandedWidth] = box.get_preferred_width(-1);
                if (expandedWidth <= collapsedWidth) {
                    box.set_width(-1);
                    this._collapsedPopupWidth = null;
                    return GLib.SOURCE_REMOVE;
                }

                box.set_width(collapsedWidth);
                box.ease({
                    width: expandedWidth,
                    duration: SUBMENU_ANIMATION_TIME,
                    mode: Clutter.AnimationMode.EASE_OUT_EXPO,
                    onComplete: () => {
                        if (animationGeneration === this._widthAnimationGeneration)
                            box.set_width(-1);
                    },
                });
                return GLib.SOURCE_REMOVE;
            });
            return;
        }

        const collapsedWidth = this._collapsedPopupWidth;
        if (collapsedWidth === null) {
            box.set_width(-1);
            return;
        }

        if (box.width <= collapsedWidth) {
            box.set_width(-1);
            this._collapsedPopupWidth = null;
            return;
        }

        box.ease({
            width: collapsedWidth,
            duration: SUBMENU_ANIMATION_TIME,
            mode: Clutter.AnimationMode.EASE_OUT_EXPO,
            onComplete: () => {
                if (animationGeneration === this._widthAnimationGeneration) {
                    box.set_width(-1);
                    this._collapsedPopupWidth = null;
                }
            },
        });
    }

    private _resetPopupWidthAnimation(): void {
        this._widthAnimationGeneration++;
        this._removeWidthIdleSource();
        this._popupMenu.box.remove_transition('width');
        this._popupMenu.box.set_width(-1);
        this._collapsedPopupWidth = null;
    }

    private _removeWidthIdleSource(): void {
        if (this._widthIdleSourceId === 0)
            return;

        GLib.Source.remove(this._widthIdleSourceId);
        this._widthIdleSourceId = 0;
    }

    private _getPopupBackgroundColors(): PopupBackgroundColors {
        const themeColor = this._popupMenu.box
            .get_theme_node()
            .get_background_color()
            .to_string();

        const colorMatch = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i
            .exec(themeColor);
        if (colorMatch === null) {
            return {
                background: '#fafafa',
                dimmedBackground: '#555555',
            };
        }

        const channels = colorMatch.slice(1, 4).map(channel => Number.parseInt(channel, 16));
        const alpha = Number.parseInt(colorMatch[4], 16) / 255;
        const dimmedChannels = channels
            .map(channel => Math.round(channel * (1 + DIM_BRIGHTNESS)));
        return {
            background: `rgba(${channels.join(', ')}, ${alpha})`,
            dimmedBackground: `rgba(${dimmedChannels.join(', ')}, ${alpha})`,
        };
    }

    private _hexColorToCssRgba(color: string): string | null {
        const colorMatch = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i
            .exec(color);
        if (colorMatch === null)
            return null;

        const channels = colorMatch.slice(1, 4).map(channel => Number.parseInt(channel, 16));
        const alpha = Number.parseInt(colorMatch[4], 16) / 255;
        return `rgba(${channels.join(', ')}, ${alpha})`;
    }

    private _onPopupCapturedEvent(event: Clutter.Event): boolean {
        const expandedItem = this._expandedProjectItem;
        const eventType = event.type();
        if (expandedItem === null
            || (eventType !== Clutter.EventType.BUTTON_PRESS
                && eventType !== Clutter.EventType.TOUCH_BEGIN))
            return Clutter.EVENT_PROPAGATE;

        const [eventX, eventY] = event.get_coords();
        const pickedActor = global.stage.get_actor_at_pos(
            Clutter.PickMode.ALL,
            eventX,
            eventY,
        ) as Clutter.Actor | null;
        if (pickedActor !== null
            && (expandedItem.contains(pickedActor)
                || expandedItem.menu.actor.contains(pickedActor)))
            return Clutter.EVENT_PROPAGATE;

        expandedItem.setSubmenuShown(false);
        return Clutter.EVENT_STOP;
    }
}
