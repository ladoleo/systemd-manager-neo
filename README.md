# 😈 Systemd Manager Neo

Systemd Manager Neo is a lightweight GNOME Shell extension for power users, developers, and sysadmins who need instant control over systemd services, timers, and sockets. It brings native `systemd` management to your top panel and pairs it with a full Libadwaita dashboard — with zero background CPU drain.

## ✨ Key Features

- 🎛️ **Full Unit Details Dashboard:** Clicking any favorite or available unit in Preferences opens a sliding dashboard showing live Active/Sub states, Uptime, RAM usage, and unit file path.
- ⚡ **Complete Runtime & Boot Controls:** Start, stop, and restart units, or configure boot behavior (Enable/Disable) directly from the UI.
- 🛡️ **Pure Native D-Bus & Polkit:** Communicates directly with `org.freedesktop.systemd1` over D-Bus using interactive Polkit authorization — no `pkexec` hacks and no background polling.
- 👤 **Full System & User Scope Support:** Seamlessly manages both system-wide and `systemd --user` units (including stopped, manually started, and symlinked units) with persisted bus scopes.
- 🔌 **Timers & Sockets Support:** View next run times for `.timer` units, toggle schedules independently, and monitor `.socket` units.
- 📜 **One-Click Logs & Paths:** Instantly launch `journalctl -f` in your terminal emulator (automatically adding `--user` for user units) or copy the unit file path with one click.
- 📁 **Typed Service Groups:** Group units by Services, Timers, Sockets, or Mixed profiles with batch **Start All / Stop All** controls and red visual alerts whenever a unit enters a `FAILED` state.
- 🔍 **Advanced Filtering:** Quickly search and filter hundreds of units by Type (Services/Timers/Sockets), Bus (System/User), and State (Enabled/Disabled).

## 💡 How to Use the Dashboard & Groups

Systemd Manager Neo is designed to keep your workflow blazing fast:

1. **Find & Pin**: Open Settings, navigate to the **Services** tab, and use the filters to find your desired units. Click the `+` button to pin them to your *Favorite Services*.
2. **Deep Management**: Click on any unit row in the lists to slide into the **Unit Details Dashboard** where you can copy its path, read logs, or change boot behavior.
3. **Organize into Groups**: Switch to the **Groups** tab, name your group, select its type, and assign your pinned favorites to it. 
> *Pro Tip: Grouped units are automatically nested in the top panel menu to keep your GNOME bar perfectly tidy!*

## 🌍 Supported Languages

The extension speaks 6 languages natively right out of the box:
🇬🇧 **English** | 🇺🇦 **Ukrainian** | 🇵🇱 **Polish** | 🇪🇸 **Spanish** | 🇸🇰 **Slovak** | 🇩🇪 **German**

## 🚀 Installation

### 1. From GNOME Extensions
The recommended way is to install it via the [Official GNOME Extensions Website](https://extensions.gnome.org).

### 2. Manual Installation
For those who prefer building from source:

1. **Clone the repository**:
```bash
git clone https://github.com/ladoleo/systemd-manager-neo.git
cd systemd-manager-neo
```

2. **Compile schemas & Locales**:
```bash
glib-compile-schemas schemas/
# Compile translations
for lang in de es pl sk uk; do
    mkdir -p locale/${lang}/LC_MESSAGES
    msgfmt po/${lang}.po -o locale/${lang}/LC_MESSAGES/systemd-manager-neo.mo
done
```

3. **Deploy**:
```bash
mkdir -p ~/.local/share/gnome-shell/extensions/
cp -r . ~/.local/share/gnome-shell/extensions/systemd-manager-neo@ladoleo.local
```

4. **Restart Shell**: Press `Alt+F2`, type `r` and hit `Enter` (X11) or Log out and Log in (Wayland).

## 🛠 Specifications

* **Shell Support**: Optimized for GNOME Shell versions 48, 49, 50, and 51.
* **Licensing**: Distributed under the **GNU GPLv3** license.

## 🤝 Contributing

Feel free to:

* Report bugs via [Issues](https://github.com/ladoleo/systemd-manager-neo/issues).
* Propose new features or improvements.
* Submit Pull Requests with localizations or code optimizations.

---

*Developed with ☕️ and passion for GNOME.*