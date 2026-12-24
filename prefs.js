/*
 * Systemd Manager Neo
 * Copyright (C) 2026 Lado Leo
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import GLib from 'gi://GLib';
import Gdk from 'gi://Gdk';
import { ExtensionPreferences, gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import * as Systemd from './systemd.js';

export default class SystemdManagerNeoPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        this._window = window;
        this._settings = this.getSettings();
        this._allServices = [];
        this._favRows = [];
        this._availRows = [];
        this._groupRows = [];
        this._sourceIds = new Set();

        // --- Window Size Configuration ---
        window.set_default_size(950, 700);
        window.set_size_request(450, 400);
        window.set_modal(true);

        // --- TAB 1: SERVICES ---
        const pageServices = new Adw.PreferencesPage({
            title: _('Services'),
            icon_name: 'emblem-system-symbolic',
        });
        window.add(pageServices);

        this._addIdle(GLib.PRIORITY_DEFAULT, () => {
            if (!this._window)
                return;
            const scrolled = pageServices.get_ancestor(Gtk.ScrolledWindow);
            if (scrolled) {
                this._adjustment = scrolled.get_vadjustment();
            } else {
                this._adjustment = window.vadjustment || (typeof window.get_vadjustment === 'function' ? window.get_vadjustment() : null);
            }
        });

        this._favGroup = new Adw.PreferencesGroup({
            title: _('Favorite Services'),
            description: _('Manage and reorder your pinned services.'),
        });
        pageServices.add(this._favGroup);

        const searchGroup = new Adw.PreferencesGroup({
            title: _('Available Services'),
            description: _('Search and add services to your favorites.'),
        });
        pageServices.add(searchGroup);

        this._searchEntry = new Gtk.SearchEntry({
            placeholder_text: _('Search...'),
            margin_bottom: 12,
        });
        this._searchEntry.connect('search-changed', () => this._updateAvailableList('reset'));
        searchGroup.add(this._searchEntry);

        this._filterBus = 'all';
        this._filterState = 'all';
        this._filterType = 'all';
        this._currentLimit = 50;

        const filterBox = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 12, margin_bottom: 12, halign: Gtk.Align.CENTER });
        searchGroup.add(filterBox);

        // Type Filter (All / Services / Timers / Sockets)
        const typeGroup = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL });
        typeGroup.add_css_class('linked');
        const btnTypeAll = new Gtk.ToggleButton({ label: _('All') });
        const btnTypeSvc = new Gtk.ToggleButton({ label: _('Services') });
        const btnTypeTmr = new Gtk.ToggleButton({ label: _('Timers') });
        const btnTypeSck = new Gtk.ToggleButton({ label: _('Sockets') });

        btnTypeSvc.set_group(btnTypeAll);
        btnTypeTmr.set_group(btnTypeAll);
        btnTypeSck.set_group(btnTypeAll);
        btnTypeAll.set_active(true);

        typeGroup.append(btnTypeAll);
        typeGroup.append(btnTypeSvc);
        typeGroup.append(btnTypeTmr);
        typeGroup.append(btnTypeSck);
        filterBox.append(typeGroup);

        // Bus Filter
        const busGroup = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL });
        busGroup.add_css_class('linked');
        const btnBusAll = new Gtk.ToggleButton({ label: _('All') });
        const btnBusSys = new Gtk.ToggleButton({ label: _('System') });
        const btnBusUsr = new Gtk.ToggleButton({ label: _('User') });
        btnBusSys.set_group(btnBusAll);
        btnBusUsr.set_group(btnBusAll);
        btnBusAll.set_active(true);
        busGroup.append(btnBusAll);
        busGroup.append(btnBusSys);
        busGroup.append(btnBusUsr);
        filterBox.append(busGroup);

        // State Filter
        const stateGroup = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL });
        stateGroup.add_css_class('linked');
        const btnStateAll = new Gtk.ToggleButton({ label: _('All') });
        const btnStateEn = new Gtk.ToggleButton({ label: _('Enabled') });
        const btnStateDis = new Gtk.ToggleButton({ label: _('Disabled') });
        btnStateEn.set_group(btnStateAll);
        btnStateDis.set_group(btnStateAll);
        btnStateAll.set_active(true);
        stateGroup.append(btnStateAll);
        stateGroup.append(btnStateEn);
        stateGroup.append(btnStateDis);
        filterBox.append(stateGroup);

        const updateFilters = () => {
            if (btnTypeAll.get_active()) this._filterType = 'all';
            else if (btnTypeSvc.get_active()) this._filterType = 'service';
            else if (btnTypeTmr.get_active()) this._filterType = 'timer';
            else if (btnTypeSck.get_active()) this._filterType = 'socket';

            if (btnBusAll.get_active()) this._filterBus = 'all';
            else if (btnBusSys.get_active()) this._filterBus = 'system';
            else if (btnBusUsr.get_active()) this._filterBus = 'user';

            if (btnStateAll.get_active()) this._filterState = 'all';
            else if (btnStateEn.get_active()) this._filterState = 'enabled';
            else if (btnStateDis.get_active()) this._filterState = 'disabled';

            this._updateAvailableList('reset');
        };

        [btnTypeAll, btnTypeSvc, btnTypeTmr, btnTypeSck, btnBusAll, btnBusSys, btnBusUsr, btnStateAll, btnStateEn, btnStateDis]
            .forEach(btn => btn.connect('toggled', updateFilters));

        this._availGroup = new Adw.PreferencesGroup();
        pageServices.add(this._availGroup);

        // --- TAB 2: GROUPS (PROFILES) ---
        const pageGroups = new Adw.PreferencesPage({
            title: _('Groups'),
            icon_name: 'org.gnome.Settings-applications-symbolic',
        });
        window.add(pageGroups);

        const createGroupPref = new Adw.PreferencesGroup({
            title: _('Service Groups'),
            description: _('Create groups to manage multiple services at once.'),
        });
        pageGroups.add(createGroupPref);

        const addGroupBox = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 12, margin_bottom: 24 });
        const addGroupEntry = new Gtk.Entry({ placeholder_text: _('New group name...'), hexpand: true });

        const groupTypesMap = ['service', 'timer', 'socket', 'mixed'];
        const addGroupType = Gtk.DropDown.new_from_strings([_('Services'), _('Timers'), _('Sockets'), _('Mixed')]);
        addGroupType.valign = Gtk.Align.CENTER;

        const addGroupBtn = new Gtk.Button({ label: _('Add Group'), valign: Gtk.Align.CENTER });
        addGroupBtn.add_css_class('suggested-action');

        addGroupBox.append(addGroupEntry);
        addGroupBox.append(addGroupType);
        addGroupBox.append(addGroupBtn);
        createGroupPref.add(addGroupBox);

        this._groupsList = new Adw.PreferencesGroup();
        pageGroups.add(this._groupsList);

        addGroupBtn.connect('clicked', () => {
            const name = addGroupEntry.get_text().trim();
            if (name) {
                const groups = this._getGroups();
                if (!groups[name]) {
                    const selectedIdx = addGroupType.get_selected();
                    const groupType = groupTypesMap[selectedIdx] || 'service';
                    groups[name] = { type: groupType, services: [] };
                    this._saveGroups(groups);
                    addGroupEntry.set_text('');
                    this._refreshGroupsUI();
                }
            }
        });

        // --- INITIALIZATION ---
        this._refreshUI();
        this._loadServices();

        window.connect('close-request', () => {
            if (this._sourceIds) {
                for (const id of this._sourceIds)
                    GLib.Source.remove(id);
                this._sourceIds.clear();
                this._sourceIds = null;
            }
            this._settings = null;
            this._allServices = null;
            this._favRows = null;
            this._availRows = null;
            this._groupRows = null;
            this._favGroup = null;
            this._availGroup = null;
            this._groupsList = null;
            this._searchEntry = null;
            this._adjustment = null;
            this._window = null;
        });
    }

    _addIdle(priority, callback) {
        if (!this._sourceIds)
            return;
        const id = GLib.idle_add(priority, () => {
            this._sourceIds?.delete(id);
            callback();
            return GLib.SOURCE_REMOVE;
        });
        this._sourceIds.add(id);
    }

    _addTimeout(priority, interval, callback) {
        if (!this._sourceIds)
            return;
        const id = GLib.timeout_add(priority, interval, () => {
            this._sourceIds?.delete(id);
            callback();
            return GLib.SOURCE_REMOVE;
        });
        this._sourceIds.add(id);
    }

    _resolveLegacyBus(unitName) {
        if (!this._allServices)
            return null;
        const matches = this._allServices.filter(s => s.name === unitName);
        if (matches.length === 1)
            return matches[0].bus;
        if (matches.length > 1)
            return matches.some(m => m.bus === 'user') ? 'user' : 'system';
        return null;
    }

    _resolveEntryBus(entry) {
        const parsed = Systemd.parseUnitKey(entry);
        return parsed.busType || this._resolveLegacyBus(parsed.name);
    }

    _isUnitFavorited(favs, name, bus) {
        const encoded = Systemd.encodeUnitKey(name, bus);
        return favs.some(favEntry => {
            if (favEntry === encoded)
                return true;
            const parsed = Systemd.parseUnitKey(favEntry);
            if (parsed.busType === null && parsed.name === name)
                return this._resolveLegacyBus(name) === bus;
            return false;
        });
    }

    // --- UNIT DASHBOARD ---
    async _showServiceDetails(unitName, busType) {
        if (!this._window)
            return;

        const subpage = new Adw.NavigationPage({ title: unitName, tag: `${busType}|${unitName}` });

        const toolbarView = new Adw.ToolbarView();
        const headerBar = new Adw.HeaderBar();
        toolbarView.add_top_bar(headerBar);

        const prefPage = new Adw.PreferencesPage();
        toolbarView.set_content(prefPage);
        subpage.set_child(toolbarView);

        const rowActiveState = new Adw.ActionRow({ title: _('Active State'), subtitle: '...' });
        const rowSubState = new Adw.ActionRow({ title: _('Sub State'), subtitle: '...' });
        const rowUptime = new Adw.ActionRow({ title: _('Uptime'), subtitle: '...' });
        const rowRam = new Adw.ActionRow({ title: _('RAM Usage'), subtitle: '...' });
        const rowPath = new Adw.ActionRow({ title: _('Path'), subtitle: '...' });

        // 1. Status Information
        const statusGroup = new Adw.PreferencesGroup({ title: _('Status Information') });
        prefPage.add(statusGroup);
        statusGroup.add(rowActiveState);
        statusGroup.add(rowSubState);
        statusGroup.add(rowUptime);
        statusGroup.add(rowRam);

        const refreshData = async () => {
            const details = await Systemd.getUnitDetails(unitName, busType);
            if (!this._window)
                return;
            rowActiveState.set_subtitle(details.activeState);
            rowSubState.set_subtitle(details.subState);
            rowUptime.set_subtitle(details.uptime);
            rowRam.set_subtitle(details.ram);
            rowPath.set_subtitle(details.fragmentPath);
        };

        // 2. Runtime Controls (Start/Stop/Restart)
        const controlGroup = new Adw.PreferencesGroup({ title: _('Runtime Controls') });
        prefPage.add(controlGroup);

        const ctrlBox = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 14, margin_top: 10, margin_bottom: 10, halign: Gtk.Align.CENTER });

        const btnStart = new Gtk.Button({ label: _('Start'), width_request: 100 });
        btnStart.add_css_class('suggested-action');
        btnStart.connect('clicked', async () => {
            const success = await Systemd.startService(unitName, busType);
            if (!this._window)
                return;
            this._window.add_toast(new Adw.Toast({ title: success ? _('Started: %s').replace('%s', unitName) : _('Error: Access denied or cancelled') }));
            this._addTimeout(GLib.PRIORITY_DEFAULT, 1200, () => refreshData());
        });

        const btnStop = new Gtk.Button({ label: _('Stop'), width_request: 100 });
        btnStop.add_css_class('destructive-action');
        btnStop.connect('clicked', async () => {
            const success = await Systemd.stopService(unitName, busType);
            if (!this._window)
                return;
            this._window.add_toast(new Adw.Toast({ title: success ? _('Stopped: %s').replace('%s', unitName) : _('Error: Access denied or cancelled') }));
            this._addTimeout(GLib.PRIORITY_DEFAULT, 1200, () => refreshData());
        });

        const btnRestart = new Gtk.Button({ label: _('Restart'), width_request: 100 });
        btnRestart.connect('clicked', async () => {
            const success = await Systemd.restartService(unitName, busType);
            if (!this._window)
                return;
            this._window.add_toast(new Adw.Toast({ title: success ? _('Restarted: %s').replace('%s', unitName) : _('Error: Access denied or cancelled') }));
            this._addTimeout(GLib.PRIORITY_DEFAULT, 1200, () => refreshData());
        });

        ctrlBox.append(btnStart);
        ctrlBox.append(btnStop);
        ctrlBox.append(btnRestart);

        const ctrlRow = new Adw.ActionRow();
        ctrlRow.set_child(ctrlBox);
        controlGroup.add(ctrlRow);

        // 3. Startup Controls (Enable/Disable)
        const startupGroup = new Adw.PreferencesGroup({ title: _('Startup (Boot) Configuration') });
        prefPage.add(startupGroup);

        const startupBox = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 14, margin_top: 10, margin_bottom: 10, halign: Gtk.Align.CENTER });

        const btnEnable = new Gtk.Button({ label: _('Enable (Auto-start)'), width_request: 180 });
        btnEnable.connect('clicked', async () => {
            const success = await Systemd.enableService(unitName, busType);
            if (!this._window)
                return;
            this._window.add_toast(new Adw.Toast({ title: success ? _('Enabled') : _('Error: Access denied or cancelled') }));
            this._addTimeout(GLib.PRIORITY_DEFAULT, 1200, () => refreshData());
        });

        const btnDisable = new Gtk.Button({ label: _('Disable'), width_request: 180 });
        btnDisable.connect('clicked', async () => {
            const success = await Systemd.disableService(unitName, busType);
            if (!this._window)
                return;
            this._window.add_toast(new Adw.Toast({ title: success ? _('Disabled') : _('Error: Access denied or cancelled') }));
            this._addTimeout(GLib.PRIORITY_DEFAULT, 1200, () => refreshData());
        });

        startupBox.append(btnEnable);
        startupBox.append(btnDisable);

        const startupRow = new Adw.ActionRow();
        startupRow.set_child(startupBox);
        startupGroup.add(startupRow);

        // 4. File Information & Logs
        const infoGroup = new Adw.PreferencesGroup({ title: _('Unit File & Logs') });
        prefPage.add(infoGroup);

        const btnLog = new Gtk.Button({ icon_name: 'utilities-terminal-symbolic', valign: Gtk.Align.CENTER });
        btnLog.add_css_class('flat');
        btnLog.connect('clicked', () => {
            if (!Systemd.openUnitLogs(unitName, busType) && this._window)
                this._window.add_toast(new Adw.Toast({ title: _('Terminal emulator not found!') }));
        });

        const btnCopy = new Gtk.Button({ icon_name: 'edit-copy-symbolic', valign: Gtk.Align.CENTER });
        btnCopy.add_css_class('flat');
        btnCopy.connect('clicked', () => {
            try {
                const pathText = rowPath.get_subtitle();

                if (pathText && pathText !== 'N/A' && pathText !== '...') {
                    const clipboard = btnCopy.get_clipboard();
                    const bytes = new GLib.Bytes(pathText);
                    const provider = Gdk.ContentProvider.new_for_bytes('text/plain', bytes);
                    clipboard.set_content(provider);

                    this._window?.add_toast(new Adw.Toast({ title: _('Path copied to clipboard!') }));
                } else {
                    this._window?.add_toast(new Adw.Toast({ title: _('Nothing to copy') }));
                }
            } catch (e) {
                console.error('[Systemd Manager Neo] Error copying to clipboard:', e);
                this._window?.add_toast(new Adw.Toast({ title: `Error: ${e.message}` }));
            }
        });

        const pathBox = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 6 });
        pathBox.append(btnLog);
        pathBox.append(btnCopy);
        rowPath.add_suffix(pathBox);
        infoGroup.add(rowPath);

        await refreshData();
        if (this._window)
            this._window.push_subpage(subpage);
    }

    _getGroups() {
        try {
            const jsonStr = this._settings.get_string('service-groups');
            const raw = jsonStr ? JSON.parse(jsonStr) : {};
            const groups = {};
            for (const [k, v] of Object.entries(raw)) {
                if (Array.isArray(v))
                    groups[k] = { type: 'service', services: v };
                else
                    groups[k] = v;
            }
            return groups;
        } catch (e) {
            console.error('[Systemd Manager Neo] Error parsing groups JSON:', e);
            return {};
        }
    }

    _saveGroups(groups) {
        this._settings.set_string('service-groups', JSON.stringify(groups));
    }

    _refreshGroupsUI() {
        if (!this._groupsList || !this._settings)
            return;

        this._groupRows.forEach(row => this._groupsList.remove(row));
        this._groupRows = [];

        const groups = this._getGroups();
        const favs = this._settings.get_strv('favorite-services') || [];

        for (const [groupName, groupData] of Object.entries(groups)) {
            const groupType = groupData.type;
            const groupServices = groupData.services;

            const expander = new Adw.ExpanderRow({
                title: groupName,
                subtitle: _('%d attached').replace('%d', groupServices.length),
            });

            if (groupType === 'timer')
                expander.set_icon_name('weather-hourly-symbolic');
            else if (groupType === 'socket')
                expander.set_icon_name('network-wired-symbolic');
            else if (groupType === 'mixed')
                expander.set_icon_name('emblem-system-symbolic');

            const matchingFavs = favs.filter(favEntry => {
                const { name } = Systemd.parseUnitKey(favEntry);
                if (groupType === 'timer') return name.endsWith('.timer');
                if (groupType === 'socket') return name.endsWith('.socket');
                if (groupType === 'mixed') return true;
                return name.endsWith('.service');
            });

            if (matchingFavs.length === 0) {
                const emptyRow = new Adw.ActionRow({ title: _('No compatible favorites available.') });
                expander.add_row(emptyRow);
            } else {
                matchingFavs.forEach(favEntry => {
                    const { name, busType } = Systemd.parseUnitKey(favEntry);
                    const resolvedBus = busType || this._resolveLegacyBus(name);
                    const row = new Adw.ActionRow({
                        title: name,
                        subtitle: resolvedBus ? (resolvedBus === 'system' ? _('System') : _('User')) : _('Not found'),
                    });
                    const sw = new Gtk.Switch({ valign: Gtk.Align.CENTER });

                    const isAttached = groupServices.includes(favEntry) ||
                        (busType !== null && groupServices.includes(name));
                    sw.set_active(isAttached);

                    sw.connect('notify::active', () => {
                        const g = this._getGroups();
                        const list = g[groupName].services;
                        if (sw.get_active()) {
                            g[groupName].services = list.filter(s => s !== name && s !== favEntry);
                            g[groupName].services.push(favEntry);
                        } else {
                            g[groupName].services = list.filter(s => s !== favEntry && (busType === null || s !== name));
                        }
                        this._saveGroups(g);
                        expander.set_subtitle(_('%d attached').replace('%d', g[groupName].services.length));
                    });

                    row.add_suffix(sw);
                    expander.add_row(row);
                });
            }

            const deleteRow = new Adw.ActionRow({ title: _('Remove this group') });
            const btnDelete = new Gtk.Button({ label: _('Delete'), valign: Gtk.Align.CENTER });
            btnDelete.add_css_class('destructive-action');
            btnDelete.connect('clicked', () => {
                const g = this._getGroups();
                delete g[groupName];
                this._saveGroups(g);
                this._refreshGroupsUI();
            });
            deleteRow.add_suffix(btnDelete);
            expander.add_row(deleteRow);

            this._groupsList.add(expander);
            this._groupRows.push(expander);
        }
    }

    async _loadServices() {
        const units = await Systemd.getAllUnits();
        if (!this._window)
            return;
        this._allServices = units;
        this._refreshUI();
    }

    _refreshUI() {
        if (!this._favGroup || !this._settings)
            return;

        this._favRows.forEach(row => this._favGroup.remove(row));
        this._favRows = [];
        const favs = this._settings.get_strv('favorite-services') || [];
        if (favs.length === 0) {
            const emptyRow = new Adw.ActionRow({ title: _('No favorites added yet.') });
            this._favGroup.add(emptyRow);
            this._favRows.push(emptyRow);
        } else {
            favs.forEach((favEntry, index) => {
                const { name } = Systemd.parseUnitKey(favEntry);
                const resolvedBus = this._resolveEntryBus(favEntry);
                const subtitle = resolvedBus
                    ? (resolvedBus === 'system' ? _('System') : _('User'))
                    : (this._allServices.length > 0 ? _('Not found') : _('Loading...'));

                const row = new Adw.ActionRow({
                    title: name,
                    subtitle,
                    activatable: true,
                });
                row.connect('activated', () => {
                    const bus = this._resolveEntryBus(favEntry);
                    if (bus)
                        this._showServiceDetails(name, bus);
                    else
                        this._window?.add_toast(new Adw.Toast({ title: _('Unit not found') }));
                });

                const box = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 6, valign: Gtk.Align.CENTER });
                const btnUp = new Gtk.Button({ icon_name: 'go-up-symbolic' });
                btnUp.set_sensitive(index > 0);
                btnUp.connect('clicked', () => this._moveFav(index, -1));
                const btnDown = new Gtk.Button({ icon_name: 'go-down-symbolic' });
                btnDown.set_sensitive(index < favs.length - 1);
                btnDown.connect('clicked', () => this._moveFav(index, 1));
                const btnRemove = new Gtk.Button({ icon_name: 'user-trash-symbolic' });
                btnRemove.add_css_class('destructive-action');
                btnRemove.connect('clicked', () => this._toggleFav(favEntry, false));
                box.append(btnUp);
                box.append(btnDown);
                box.append(btnRemove);
                row.add_suffix(box);
                this._favGroup.add(row);
                this._favRows.push(row);
            });
        }
        this._updateAvailableList('refresh');
        this._refreshGroupsUI();
    }

    _updateAvailableList(mode = 'reset') {
        if (!this._availGroup || !this._settings || !this._searchEntry)
            return;

        const currentScrollPos = this._adjustment ? this._adjustment.get_value() : 0;

        if (mode === 'reset') this._currentLimit = 50;

        const favs = this._settings.get_strv('favorite-services') || [];
        const searchText = this._searchEntry.get_text().toLowerCase();

        const filtered = this._allServices.filter(item => {
            if (this._isUnitFavorited(favs, item.name, item.bus)) return false;
            if (!item.name.toLowerCase().includes(searchText)) return false;

            if (this._filterType === 'service' && !item.name.endsWith('.service')) return false;
            if (this._filterType === 'timer' && !item.name.endsWith('.timer')) return false;
            if (this._filterType === 'socket' && !item.name.endsWith('.socket')) return false;

            if (this._filterBus !== 'all' && item.bus !== this._filterBus) return false;
            if (this._filterState !== 'all' && item.state !== this._filterState) return false;
            return true;
        }).sort((a, b) => a.name.localeCompare(b.name));

        if (mode === 'all')
            this._currentLimit = filtered.length;

        if (mode === 'reset' || mode === 'refresh' || mode === 'all') {
            this._availRows.forEach(row => this._availGroup.remove(row));
            this._availRows = [];
        } else if (mode === 'append' && this._availRows.length > 0) {
            const moreRowToCleanup = this._availRows.pop();
            this._availGroup.remove(moreRowToCleanup);
        }

        const startIndex = (mode === 'append') ? this._currentLimit - 50 : 0;
        const shown = filtered.slice(startIndex, this._currentLimit);

        shown.forEach(item => {
            const row = new Adw.ActionRow({
                title: item.name,
                subtitle: `${item.bus === 'system' ? _('System') : _('User')} • ${item.state}`,
                activatable: true,
            });
            row.connect('activated', () => this._showServiceDetails(item.name, item.bus));

            const btnAdd = new Gtk.Button({ icon_name: 'list-add-symbolic', valign: Gtk.Align.CENTER });
            btnAdd.connect('clicked', () => this._toggleFav(Systemd.encodeUnitKey(item.name, item.bus), true));
            row.add_suffix(btnAdd);
            this._availGroup.add(row);
            this._availRows.push(row);
        });

        if (filtered.length > this._currentLimit) {
            const remaining = filtered.length - this._currentLimit;

            const moreRow = new Adw.ActionRow({
                title: _('...and %d more').replace('%d', remaining),
                subtitle: _('You can load more or show the full list at once.'),
            });

            const btnBox = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 6, valign: Gtk.Align.CENTER });

            const btnLoadMore = new Gtk.Button({ label: _('Load More') });
            btnLoadMore.connect('clicked', () => {
                this._currentLimit += 50;
                this._updateAvailableList('append');
            });

            const btnLoadAll = new Gtk.Button({ label: _('Load All') });
            btnLoadAll.add_css_class('suggested-action');
            btnLoadAll.connect('clicked', () => {
                this._updateAvailableList('all');
            });

            btnBox.append(btnLoadMore);
            btnBox.append(btnLoadAll);

            moreRow.add_suffix(btnBox);
            this._availGroup.add(moreRow);
            this._availRows.push(moreRow);
        }

        if (mode !== 'reset' && mode !== 'all' && this._adjustment) {
            this._addIdle(GLib.PRIORITY_LOW, () => {
                if (this._adjustment)
                    this._adjustment.set_value(currentScrollPos);
            });
        }
    }

    _moveFav(index, direction) {
        const favs = this._settings.get_strv('favorite-services') || [];
        const newIndex = index + direction;
        if (newIndex >= 0 && newIndex < favs.length) {
            [favs[index], favs[newIndex]] = [favs[newIndex], favs[index]];
            this._settings.set_strv('favorite-services', favs);
            this._refreshUI();
        }
    }

    _toggleFav(entry, isAdding) {
        let favs = this._settings.get_strv('favorite-services') || [];
        if (isAdding) {
            if (!favs.includes(entry))
                favs.push(entry);
        } else {
            favs = favs.filter(s => s !== entry);
        }
        this._settings.set_strv('favorite-services', favs);
        this._refreshUI();
    }
}