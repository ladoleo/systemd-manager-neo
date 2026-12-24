/*
 * Systemd Manager Neo
 * Copyright (C) 2026 Lado Leo
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const DEBUG = false;
let _cachedUnitBuses = null;

function debugLog(...args) {
    if (DEBUG)
        console.error('[Systemd Manager Neo]', ...args);
}

function getSysConn() { return Gio.bus_get_sync(Gio.BusType.SYSTEM, null); }
function getUsrConn() { return Gio.bus_get_sync(Gio.BusType.SESSION, null); }

function getConnForBus(busType) {
    if (busType === 'system')
        return getSysConn();
    if (busType === 'user')
        return getUsrConn();
    return null;
}

// Works reliably in both GNOME Shell (extension.js) and GTK4 prefs process (prefs.js)
function dbusCall(conn, objectPath, iface, method, params = null, flags = Gio.DBusCallFlags.NONE) {
    return new Promise((resolve, reject) => {
        conn.call(
            'org.freedesktop.systemd1',
            objectPath,
            iface,
            method,
            params,
            null,
            flags,
            -1,
            null,
            (connection, res) => {
                try {
                    resolve(connection.call_finish(res));
                } catch (e) {
                    reject(e);
                }
            }
        );
    });
}

export function encodeUnitKey(name, busType) {
    if (busType === 'system' || busType === 'user')
        return `${busType}|${name}`;
    return name;
}

export function parseUnitKey(entry) {
    if (typeof entry !== 'string')
        return { name: '', busType: null };

    if (entry.startsWith('system|'))
        return { name: entry.slice(7), busType: 'system' };
    if (entry.startsWith('user|'))
        return { name: entry.slice(5), busType: 'user' };

    return { name: entry, busType: null };
}

// Helper formatting functions for UI display
function formatUptime(ms) {
    const totalSec = Math.floor(ms / 1000);
    const d = Math.floor(totalSec / 86400);
    const h = Math.floor((totalSec % 86400) / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const parts = [];
    if (d > 0) parts.push(`${d}d`);
    if (h > 0) parts.push(`${h}h`);
    if (m > 0) parts.push(`${m}m`);
    if (parts.length === 0) return '<1m';
    return parts.join(' ');
}

function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

function isSupportedUnit(name) {
    return name && (name.endsWith('.service') || name.endsWith('.timer') || name.endsWith('.socket'));
}

export function invalidateUnitBusesCache() {
    _cachedUnitBuses = null;
}

async function listUnitsForBus(busType) {
    const units = [];
    try {
        const conn = getConnForBus(busType);
        const res = await dbusCall(
            conn,
            '/org/freedesktop/systemd1',
            'org.freedesktop.systemd1.Manager',
            'ListUnits'
        );
        const list = res.recursiveUnpack()[0];
        list.forEach(unit => {
            const name = unit[0];
            if (isSupportedUnit(name)) {
                units.push({
                    name,
                    description: unit[1],
                    loadState: unit[2],
                    activeState: unit[3],
                    subState: unit[4],
                    objectPath: unit[6],
                    busType,
                });
            }
        });
    } catch (e) {
        debugLog(`${busType} ListUnits Error:`, e);
    }
    return units;
}

async function listUnitFilesForBus(busType) {
    const files = [];
    try {
        const conn = getConnForBus(busType);
        const res = await dbusCall(
            conn,
            '/org/freedesktop/systemd1',
            'org.freedesktop.systemd1.Manager',
            'ListUnitFiles'
        );
        const list = res.recursiveUnpack()[0];
        list.forEach(f => {
            const name = f[0].split('/').pop();
            if (isSupportedUnit(name))
                files.push({ name, bus: busType, state: f[1] });
        });
    } catch (e) {
        debugLog(`${busType} ListUnitFiles Error:`, e);
    }
    return files;
}

export async function getLoadedServices() {
    const [sysUnits, usrUnits] = await Promise.all([
        listUnitsForBus('system'),
        listUnitsForBus('user'),
    ]);
    return [...sysUnits, ...usrUnits];
}

// Resolve and cache bus types ('system' and/or 'user') for all unit files on disk
export async function getUnitBuses(forceRefresh = false) {
    if (_cachedUnitBuses && !forceRefresh)
        return _cachedUnitBuses;

    const busMap = new Map();
    const [sysFiles, usrFiles] = await Promise.all([
        listUnitFilesForBus('system'),
        listUnitFilesForBus('user'),
    ]);

    for (const item of [...sysFiles, ...usrFiles]) {
        if (!busMap.has(item.name))
            busMap.set(item.name, new Set());
        busMap.get(item.name).add(item.bus);
    }

    _cachedUnitBuses = busMap;
    return busMap;
}

// Combined discovery of both installed unit files and currently loaded/runtime units
export async function getAllUnits() {
    const [sysFiles, usrFiles, loadedUnits] = await Promise.all([
        listUnitFilesForBus('system'),
        listUnitFilesForBus('user'),
        getLoadedServices(),
    ]);

    const unitMap = new Map();

    for (const item of [...sysFiles, ...usrFiles]) {
        const key = encodeUnitKey(item.name, item.bus);
        if (!unitMap.has(key))
            unitMap.set(key, item);
    }

    for (const unit of loadedUnits) {
        const key = encodeUnitKey(unit.name, unit.busType);
        if (!unitMap.has(key)) {
            unitMap.set(key, {
                name: unit.name,
                bus: unit.busType,
                state: 'runtime',
            });
        }
    }

    return Array.from(unitMap.values());
}

// Robust DBus property extractor (bypasses recursiveUnpack bugs)
async function getDBusPropertySafe(conn, objectPath, iface, propName) {
    try {
        const res = await dbusCall(
            conn,
            objectPath,
            'org.freedesktop.DBus.Properties',
            'Get',
            new GLib.Variant('(ss)', [iface, propName])
        );
        const v = res.get_child_value(0).get_variant();
        const typeStr = v.get_type_string();

        if (typeStr === 's' || typeStr === 'o') return v.get_string()[0];
        if (typeStr === 't' || typeStr === 'u') return Number(v.get_uint64 ? v.get_uint64() : v.get_uint32());

        if (v.deepUnpack) return v.deepUnpack();
        if (v.recursiveUnpack) return v.recursiveUnpack();
        return v.unpack();
    } catch (e) {
        return null;
    }
}

export async function getServiceStats(objectPath, busType, includePath = true) {
    const conn = getConnForBus(busType);
    if (!conn)
        return { uptime: 'N/A', ram: 'N/A', fragmentPath: 'N/A' };

    let uptimeStr = 'N/A';
    let ramStr = 'N/A';
    let fragmentPath = 'N/A';

    const [ts, mem, path] = await Promise.all([
        getDBusPropertySafe(conn, objectPath, 'org.freedesktop.systemd1.Unit', 'ActiveEnterTimestamp'),
        getDBusPropertySafe(conn, objectPath, 'org.freedesktop.systemd1.Service', 'MemoryCurrent'),
        includePath
            ? getDBusPropertySafe(conn, objectPath, 'org.freedesktop.systemd1.Unit', 'FragmentPath')
            : Promise.resolve(null),
    ]);

    if (ts && ts > 0) uptimeStr = formatUptime(Date.now() - (ts / 1000));
    if (mem && mem > 0 && mem < Number.MAX_SAFE_INTEGER) ramStr = formatBytes(mem);
    if (path) fragmentPath = path;

    return { uptime: uptimeStr, ram: ramStr, fragmentPath };
}

async function executeAction(unitName, action, busType) {
    const conn = getConnForBus(busType);
    if (!conn || !unitName)
        return false;

    const args = new GLib.Variant('(ss)', [unitName, 'replace']);

    try {
        await dbusCall(
            conn,
            '/org/freedesktop/systemd1',
            'org.freedesktop.systemd1.Manager',
            action,
            args,
            Gio.DBusCallFlags.ALLOW_INTERACTIVE_AUTHORIZATION
        );
        return true;
    } catch (e) {
        debugLog(`DBus ${action} failed for ${unitName} (${busType}):`, e);
        return false;
    }
}

export async function getTimerNextRun(objectPath, busType) {
    const conn = getConnForBus(busType);
    if (!conn)
        return 'N/A';

    const usec = await getDBusPropertySafe(conn, objectPath, 'org.freedesktop.systemd1.Timer', 'NextElapseUSecRealtime');
    if (usec && usec > 0)
        return new Date(usec / 1000).toLocaleString();
    return 'N/A';
}

export async function startService(unitName, busType) { return await executeAction(unitName, 'StartUnit', busType); }
export async function stopService(unitName, busType) { return await executeAction(unitName, 'StopUnit', busType); }
export async function restartService(unitName, busType) { return await executeAction(unitName, 'RestartUnit', busType); }

export async function enableService(unitName, busType) {
    const conn = getConnForBus(busType);
    if (!conn || !unitName)
        return false;

    const args = new GLib.Variant('(asbb)', [[unitName], false, true]);
    try {
        await dbusCall(
            conn,
            '/org/freedesktop/systemd1',
            'org.freedesktop.systemd1.Manager',
            'EnableUnitFiles',
            args,
            Gio.DBusCallFlags.ALLOW_INTERACTIVE_AUTHORIZATION
        );
        await dbusCall(
            conn,
            '/org/freedesktop/systemd1',
            'org.freedesktop.systemd1.Manager',
            'Reload',
            null,
            Gio.DBusCallFlags.ALLOW_INTERACTIVE_AUTHORIZATION
        );
        return true;
    } catch (e) {
        debugLog(`DBus EnableUnitFiles failed for ${unitName} (${busType}):`, e);
        return false;
    }
}

export async function disableService(unitName, busType) {
    const conn = getConnForBus(busType);
    if (!conn || !unitName)
        return false;

    const args = new GLib.Variant('(asb)', [[unitName], false]);
    try {
        await dbusCall(
            conn,
            '/org/freedesktop/systemd1',
            'org.freedesktop.systemd1.Manager',
            'DisableUnitFiles',
            args,
            Gio.DBusCallFlags.ALLOW_INTERACTIVE_AUTHORIZATION
        );
        await dbusCall(
            conn,
            '/org/freedesktop/systemd1',
            'org.freedesktop.systemd1.Manager',
            'Reload',
            null,
            Gio.DBusCallFlags.ALLOW_INTERACTIVE_AUTHORIZATION
        );
        return true;
    } catch (e) {
        debugLog(`DBus DisableUnitFiles failed for ${unitName} (${busType}):`, e);
        return false;
    }
}

export async function getUnitDetails(unitName, busType) {
    let activeState = 'N/A';
    let subState = 'N/A';
    let fragmentPath = 'N/A';
    let uptime = 'N/A';
    let ram = 'N/A';

    const conn = getConnForBus(busType);
    if (!conn || !unitName)
        return { activeState, subState, fragmentPath, uptime, ram };

    let objectPath = null;

    try {
        try {
            const pathRes = await dbusCall(
                conn,
                '/org/freedesktop/systemd1',
                'org.freedesktop.systemd1.Manager',
                'GetUnit',
                new GLib.Variant('(s)', [unitName])
            );
            objectPath = pathRes.get_child_value(0).get_string()[0];
        } catch (e) {
            const loadRes = await dbusCall(
                conn,
                '/org/freedesktop/systemd1',
                'org.freedesktop.systemd1.Manager',
                'LoadUnit',
                new GLib.Variant('(s)', [unitName])
            );
            objectPath = loadRes.get_child_value(0).get_string()[0];
        }

        if (objectPath) {
            const [aState, sState, stats] = await Promise.all([
                getDBusPropertySafe(conn, objectPath, 'org.freedesktop.systemd1.Unit', 'ActiveState'),
                getDBusPropertySafe(conn, objectPath, 'org.freedesktop.systemd1.Unit', 'SubState'),
                getServiceStats(objectPath, busType, true),
            ]);

            if (aState) activeState = aState;
            if (sState) subState = sState;
            if (stats.fragmentPath !== 'N/A') fragmentPath = stats.fragmentPath;
            if (stats.uptime !== 'N/A') uptime = stats.uptime;
            if (stats.ram !== 'N/A') ram = stats.ram;
        }
    } catch (e) {
        debugLog(`Details Error for ${unitName}:`, e);
    }

    return { activeState, subState, fragmentPath, uptime, ram };
}

// Launch the user's terminal emulator to follow unit logs via journalctl
export function openUnitLogs(unitName, busType) {
    if (!unitName || (busType !== 'system' && busType !== 'user'))
        return false;

    const terminals = [
        { bin: 'ptyxis', arg: '--' },
        { bin: 'kgx', arg: '-e' },
        { bin: 'gnome-terminal', arg: '--' },
        { bin: 'terminator', arg: '-x' },
        { bin: 'kitty', arg: '--' },
        { bin: 'alacritty', arg: '-e' },
        { bin: 'konsole', arg: '-e' },
        { bin: 'xterm', arg: '-e' },
    ];

    const journalArgs = busType === 'user'
        ? ['journalctl', '--user', '-u', unitName, '-f']
        : ['journalctl', '-u', unitName, '-f'];

    for (const t of terminals) {
        if (GLib.find_program_in_path(t.bin)) {
            try {
                Gio.Subprocess.new([t.bin, t.arg, ...journalArgs], Gio.SubprocessFlags.NONE);
                return true;
            } catch (e) {
                debugLog(`Failed to launch ${t.bin}:`, e);
            }
        }
    }

    return false;
}