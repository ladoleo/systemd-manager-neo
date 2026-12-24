/*
 * Systemd Manager Neo
 * Copyright (C) 2026 Lado Leo
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

import { Extension, gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import * as Systemd from './systemd.js';

const Indicator = GObject.registerClass(
class Indicator extends PanelMenu.Button {
    _init(extension) {
        super._init(0.0, _('Systemd Manager Neo'));
        this._extension = extension;
        this._settings = extension.getSettings();
        this._buildId = 0;

        this.add_child(new St.Icon({
            icon_name: 'face-devilish-symbolic',
            style_class: 'system-status-icon',
        }));

        this._servicesSection = new PopupMenu.PopupMenuSection();
        this.menu.addMenuItem(this._servicesSection);
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const prefsItem = new PopupMenu.PopupImageMenuItem(_('Settings'), 'preferences-system-symbolic');
        prefsItem.connect('activate', () => this._extension?.openPreferences());
        this.menu.addMenuItem(prefsItem);

        this._settingsChangedId = this._settings.connect('changed', (settings, key) => {
            if (key === 'favorite-services' || key === 'service-groups')
                Systemd.invalidateUnitBusesCache();
        });

        this._onOpenId = this.menu.connect('open-state-changed', (m, open) => {
            if (open)
                this._buildMenu();
        });
    }

    async _buildMenu() {
        const currentBuildId = ++this._buildId;

        try {
            if (!this._settings || !this._servicesSection)
                return;

            this._servicesSection.removeAll();
            const loadingItem = new PopupMenu.PopupMenuItem(_('Loading...'));
            loadingItem.sensitive = false;
            this._servicesSection.addMenuItem(loadingItem);

            const [loadedServices, initialUnitBuses] = await Promise.all([
                Systemd.getLoadedServices(),
                Systemd.getUnitBuses(),
            ]);
            if (currentBuildId !== this._buildId || !this._settings || !this._servicesSection)
                return;

            let unitBuses = initialUnitBuses;
            let didRefreshBuses = false;

            const favorites = this._settings.get_strv('favorite-services') || [];

            let groups = {};
            try {
                const jsonStr = this._settings.get_string('service-groups');
                const raw = jsonStr ? JSON.parse(jsonStr) : {};
                // Handle dynamic migration for older service group formats
                for (const [k, v] of Object.entries(raw)) {
                    if (Array.isArray(v))
                        groups[k] = { type: 'service', services: v };
                    else
                        groups[k] = v;
                }
            } catch (e) {
                console.error('[Systemd Manager Neo] Error parsing groups:', e);
            }

            const groupedEntries = new Set();
            Object.values(groups).forEach(groupData => {
                if (Array.isArray(groupData?.services))
                    groupData.services.forEach(s => groupedEntries.add(s));
            });

            const isEntryGrouped = (favEntry) => {
                if (groupedEntries.has(favEntry))
                    return true;
                const parsed = Systemd.parseUnitKey(favEntry);
                if (parsed.busType && groupedEntries.has(parsed.name))
                    return true;
                return false;
            };

            const standaloneFavorites = favorites.filter(s => !isEntryGrouped(s));

            if (favorites.length === 0 && Object.keys(groups).length === 0) {
                this._servicesSection.removeAll();
                const item = new PopupMenu.PopupMenuItem(_('List is empty. Open Settings.'));
                item.sensitive = false;
                this._servicesSection.addMenuItem(item);
                return;
            }

            const resolveBusForLegacy = async (unitName) => {
                const matchingLoaded = loadedServices.filter(s => s.name === unitName);
                if (matchingLoaded.length === 1)
                    return matchingLoaded[0].busType;
                if (matchingLoaded.length > 1)
                    return 'user';

                let buses = unitBuses.get(unitName);
                if ((!buses || buses.size === 0) && !didRefreshBuses) {
                    didRefreshBuses = true;
                    unitBuses = await Systemd.getUnitBuses(true);
                    buses = unitBuses.get(unitName);
                }

                if (buses && buses.size > 0)
                    return buses.has('user') ? 'user' : 'system';

                return null;
            };

            const fetchServiceData = async (favEntry) => {
                const parsed = Systemd.parseUnitKey(favEntry);
                const unitName = parsed.name;
                const isSocket = unitName.endsWith('.socket');
                const busType = parsed.busType || await resolveBusForLegacy(unitName);

                const loadedSvc = busType
                    ? loadedServices.find(s => s.name === unitName && s.busType === busType)
                    : null;

                let timerName = null;
                let loadedTimer = null;
                let hasTimer = false;
                let timerIsActive = false;
                let timerText = null;

                if (!isSocket && busType) {
                    if (unitName.endsWith('.service'))
                        timerName = unitName.replace(/\.service$/, '.timer');
                    else if (unitName.endsWith('.timer'))
                        timerName = unitName;

                    if (timerName) {
                        loadedTimer = loadedServices.find(s => s.name === timerName && s.busType === busType);
                        const timerOnDisk = unitBuses.get(timerName)?.has(busType) ?? false;
                        hasTimer = !!loadedTimer || timerOnDisk;
                    }
                }

                const isActive = loadedSvc
                    ? (loadedSvc.activeState === 'active' || loadedSvc.activeState === 'listening')
                    : false;
                let isFailed = loadedSvc ? (loadedSvc.activeState === 'failed') : false;
                let labelText = unitName.replace(/\.service$/, '').replace(/\.socket$/, '');

                if (!busType)
                    labelText = `${labelText} [${_('Not found')}]`;

                if (hasTimer) {
                    timerIsActive = loadedTimer ? (loadedTimer.activeState === 'active') : false;
                    if (loadedTimer?.activeState === 'failed')
                        isFailed = true;

                    if (timerIsActive && loadedTimer?.objectPath) {
                        const nextRun = await Systemd.getTimerNextRun(loadedTimer.objectPath, busType);
                        if (nextRun !== 'N/A')
                            timerText = `${_('Next run:')} ${nextRun}`;
                        else
                            timerText = _('Timer is active');
                    } else {
                        timerText = _('Timer stopped');
                    }
                }

                if (isFailed)
                    labelText = `${labelText} [${_('FAILED')}]`;

                if (isActive && loadedSvc && loadedSvc.objectPath && !isSocket) {
                    const stats = await Systemd.getServiceStats(loadedSvc.objectPath, busType, false);
                    const statParts = [];

                    if (loadedSvc.subState)
                        statParts.push(loadedSvc.subState);
                    if (stats.uptime !== 'N/A')
                        statParts.push(`UP: ${stats.uptime}`);
                    if (stats.ram !== 'N/A')
                        statParts.push(`RAM: ${stats.ram}`);

                    if (statParts.length > 0)
                        labelText += `   [${statParts.join(' | ')}]`;
                } else if (isSocket && isActive) {
                    labelText += `   [${_('Listening')}]`;
                }

                return {
                    unitName,
                    timerName,
                    labelText,
                    isActive,
                    isFailed,
                    hasTimer,
                    timerIsActive,
                    timerText,
                    isSocket,
                    busType,
                };
            };

            const buildServiceMenuItem = (data) => {
                const item = new PopupMenu.PopupBaseMenuItem({ activate: false });
                const hasValidBus = data.busType === 'system' || data.busType === 'user';

                // 1. TEXT BLOCK (Left side)
                const labelBox = new St.BoxLayout({
                    orientation: Clutter.Orientation.VERTICAL,
                    x_expand: true,
                });
                labelBox.set_style('margin-left: 8px;');

                const mainLabel = new St.Label({ text: data.labelText });
                if (!hasValidBus)
                    mainLabel.opacity = 140;
                labelBox.add_child(mainLabel);

                if (data.hasTimer && data.timerText) {
                    const subLabel = new St.Label({
                        text: data.timerText,
                        style: `font-size: 85%; ${data.timerIsActive ? 'opacity: 0.7;' : 'color: #ed333b;'}`,
                    });
                    subLabel.opacity = data.timerIsActive ? 255 : 150;
                    labelBox.add_child(subLabel);
                }
                item.add_child(labelBox);

                // 2. CONTROL BUTTONS (Right side)
                const btnBox = new St.BoxLayout({
                    orientation: Clutter.Orientation.HORIZONTAL,
                    style: 'margin-right: 14px; margin-left: 8px;',
                });

                if (data.isSocket) {
                    const socketIcon = new St.Icon({
                        icon_name: 'network-wired-symbolic',
                        icon_size: 16,
                        style: 'margin-right: 8px; opacity: 0.7;',
                    });
                    btnBox.add_child(socketIcon);
                }

                if (data.hasTimer) {
                    const timerIcon = new St.Icon({
                        icon_name: 'weather-hourly-symbolic',
                        icon_size: 16,
                    });

                    const timerBtn = new St.Button({
                        child: timerIcon,
                        style_class: 'button',
                        style: 'border-radius: 6px; margin-right: 8px;',
                    });

                    timerBtn.opacity = data.timerIsActive ? 255 : 100;
                    timerBtn.reactive = hasValidBus;

                    timerBtn.connect('clicked', async () => {
                        this.menu.close();
                        let success = false;
                        if (data.timerIsActive) {
                            Main.notify(_('Systemd Manager Neo'), _('Stopping timer: %s').replace('%s', data.timerName));
                            success = await Systemd.stopService(data.timerName, data.busType);
                        } else {
                            Main.notify(_('Systemd Manager Neo'), _('Starting timer: %s').replace('%s', data.timerName));
                            success = await Systemd.startService(data.timerName, data.busType);
                        }
                        if (success)
                            Main.notify(_('Systemd Manager Neo'), (data.timerIsActive ? _('Timer stopped: %s') : _('Timer started: %s')).replace('%s', data.timerName));
                        else
                            Main.notify(_('Systemd Manager Neo'), _('Error: Access denied or cancelled'));
                    });
                    btnBox.add_child(timerBtn);
                }

                if (data.isFailed) {
                    const errorIcon = new St.Icon({
                        icon_name: 'dialog-error-symbolic',
                        icon_size: 16,
                        style: 'color: #ed333b; margin-right: 8px;',
                    });
                    btnBox.add_child(errorIcon);
                }

                const logBtn = new St.Button({
                    child: new St.Icon({ icon_name: 'utilities-terminal-symbolic', icon_size: 16 }),
                    style_class: 'button',
                    style: 'margin-right: 8px; border-radius: 6px;',
                });
                logBtn.reactive = hasValidBus;
                if (!hasValidBus)
                    logBtn.opacity = 100;
                logBtn.connect('clicked', () => {
                    this.menu.close();
                    if (!Systemd.openUnitLogs(data.unitName, data.busType))
                        Main.notify(_('Systemd Manager Neo'), _('Terminal emulator not found!'));
                });
                btnBox.add_child(logBtn);

                const actionIconName = (data.hasTimer || data.isSocket) ? 'media-playback-start-symbolic' : 'view-refresh-symbolic';
                const actionBtn = new St.Button({
                    child: new St.Icon({ icon_name: actionIconName, icon_size: 16 }),
                    style_class: 'button',
                    style: 'border-radius: 6px;',
                });
                actionBtn.reactive = hasValidBus;
                if (!hasValidBus)
                    actionBtn.opacity = 100;
                actionBtn.connect('clicked', async () => {
                    this.menu.close();
                    if (data.hasTimer || data.isSocket) {
                        Main.notify(_('Systemd Manager Neo'), _('Starting: %s').replace('%s', data.unitName));
                        const success = await Systemd.startService(data.unitName, data.busType);
                        if (success)
                            Main.notify(_('Systemd Manager Neo'), _('Started: %s').replace('%s', data.unitName));
                        else
                            Main.notify(_('Systemd Manager Neo'), _('Error starting: %s').replace('%s', data.unitName));
                    } else {
                        Main.notify(_('Systemd Manager Neo'), _('Restarting: %s').replace('%s', data.unitName));
                        const success = await Systemd.restartService(data.unitName, data.busType);
                        if (success)
                            Main.notify(_('Systemd Manager Neo'), _('Restarted: %s').replace('%s', data.unitName));
                        else
                            Main.notify(_('Systemd Manager Neo'), _('Error restarting: %s').replace('%s', data.unitName));
                    }
                });
                btnBox.add_child(actionBtn);

                item.add_child(btnBox);

                if (!data.hasTimer) {
                    const stateSwitch = new PopupMenu.Switch(data.isActive);
                    let isReverting = false;

                    stateSwitch.reactive = hasValidBus;
                    if (!hasValidBus)
                        stateSwitch.opacity = 100;

                    item.add_child(stateSwitch);
                    if (hasValidBus) {
                        item.connect('activate', () => {
                            stateSwitch.toggle();
                        });
                        stateSwitch.connect('notify::state', async () => {
                            if (isReverting)
                                return;

                            const state = stateSwitch.state;
                            const success = state
                                ? await Systemd.startService(data.unitName, data.busType)
                                : await Systemd.stopService(data.unitName, data.busType);

                            if (success) {
                                Main.notify(_('Systemd Manager Neo'), (state ? _('Started: %s') : _('Stopped: %s')).replace('%s', data.unitName));
                            } else {
                                isReverting = true;
                                stateSwitch.setToggleState(!state);
                                isReverting = false;
                                Main.notify(_('Systemd Manager Neo'), _('Error: Access denied or cancelled'));
                            }
                        });
                    }
                }

                return item;
            };

            const validGroups = Object.entries(groups).filter(([, g]) => Array.isArray(g?.services) && g.services.length > 0);
            const [resolvedGroups, standaloneItemsData] = await Promise.all([
                Promise.all(validGroups.map(async ([groupName, groupData]) => ({
                    groupName,
                    groupData,
                    itemsData: await Promise.all(groupData.services.map(fetchServiceData)),
                }))),
                Promise.all(standaloneFavorites.map(fetchServiceData)),
            ]);

            if (currentBuildId !== this._buildId || !this._servicesSection)
                return;

            this._servicesSection.removeAll();

            let hasGroupsRendered = false;
            for (const { groupName, groupData, itemsData: groupItemsData } of resolvedGroups) {
                const groupType = groupData.type;
                const groupServices = groupData.services;

                hasGroupsRendered = true;
                const subMenu = new PopupMenu.PopupSubMenuMenuItem(groupName);

                if (groupType === 'timer') {
                    const groupTimerIcon = new St.Icon({
                        icon_name: 'weather-hourly-symbolic',
                        icon_size: 16,
                        style: 'margin-left: 6px; opacity: 0.7;',
                    });
                    subMenu.insert_child_at_index(groupTimerIcon, 2);
                }

                const hasFailedService = groupItemsData.some(data => data.isFailed);
                if (hasFailedService) {
                    subMenu.label.set_style('color: #ed333b;');
                    const groupErrorIcon = new St.Icon({
                        icon_name: 'dialog-error-symbolic',
                        icon_size: 16,
                        style: 'color: #ed333b; margin-left: 6px;',
                    });
                    subMenu.insert_child_at_index(groupErrorIcon, groupType === 'timer' ? 3 : 2);
                }

                if (groupType !== 'timer') {
                    const startAllItem = new PopupMenu.PopupImageMenuItem(_('Start All'), 'media-playback-start-symbolic');
                    startAllItem.connect('activate', async () => {
                        this.menu.close();
                        Main.notify(_('Systemd Manager Neo'), _('Starting group: %s').replace('%s', groupName));
                        let successCount = 0;
                        for (const data of groupItemsData) {
                            if (data.busType && await Systemd.startService(data.unitName, data.busType))
                                successCount++;
                        }
                        Main.notify(_('Systemd Manager Neo'), _('Group started: %s (%d/%d)').replace('%s', groupName).replace('%d', successCount).replace('%d', groupServices.length));
                    });
                    subMenu.menu.addMenuItem(startAllItem);

                    const stopAllItem = new PopupMenu.PopupImageMenuItem(_('Stop All'), 'media-playback-stop-symbolic');
                    stopAllItem.connect('activate', async () => {
                        this.menu.close();
                        Main.notify(_('Systemd Manager Neo'), _('Stopping group: %s').replace('%s', groupName));
                        let successCount = 0;
                        for (const data of groupItemsData) {
                            if (data.busType && await Systemd.stopService(data.unitName, data.busType))
                                successCount++;
                        }
                        Main.notify(_('Systemd Manager Neo'), _('Group stopped: %s (%d/%d)').replace('%s', groupName).replace('%d', successCount).replace('%d', groupServices.length));
                    });
                    subMenu.menu.addMenuItem(stopAllItem);

                    subMenu.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
                }

                groupItemsData.forEach(data => {
                    const uiItem = buildServiceMenuItem(data);
                    subMenu.menu.addMenuItem(uiItem);
                });

                this._servicesSection.addMenuItem(subMenu);
            }

            if (standaloneItemsData.length > 0) {
                if (hasGroupsRendered)
                    this._servicesSection.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

                standaloneItemsData.forEach(data => {
                    const uiItem = buildServiceMenuItem(data);
                    this._servicesSection.addMenuItem(uiItem);
                });
            }
        } catch (e) {
            console.error('[Systemd Manager Neo] Error building menu:', e);
        }
    }

    destroy() {
        this._buildId++;
        if (this._settingsChangedId && this._settings) {
            this._settings.disconnect(this._settingsChangedId);
            this._settingsChangedId = null;
        }
        if (this._onOpenId) {
            this.menu.disconnect(this._onOpenId);
            this._onOpenId = null;
        }
        Systemd.invalidateUnitBusesCache();
        this._settings = null;
        this._extension = null;
        super.destroy();
    }
});

export default class SystemdManagerNeoExtension extends Extension {
    enable() {
        this._indicator = new Indicator(this);
        Main.panel.addToStatusArea(this.uuid, this._indicator);
    }

    disable() {
        if (this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }
    }
}