import React, { useMemo, useState } from 'react';
import {
  Check,
  Columns2,
  Eye,
  EyeOff,
  HardDrive,
  Info,
  Layers,
  LayoutGrid,
  Lock,
  Minimize,
  Monitor,
  Moon,
  Palette,
  Power,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Sun,
  Tablet,
} from 'lucide-react';
import { APP_REGISTRY, F1_WALLPAPER_URL } from '../../data/apps';
import { formatBytes } from '../../data/initialFiles';
import { generateSalt, hashPassword, verifyPassword } from '../../lib/security';
import {
  AppId,
  PasswordConfig,
  SystemSettings,
  VirtualFileItem,
  WallpaperPreset,
  WindowInstance,
} from '../../types/os';
import { AppGlyph } from '../os/AppGlyph';

type SettingsSection =
  | 'appearance'
  | 'security'
  | 'workspace'
  | 'startup'
  | 'storage'
  | 'about';

interface SettingsAppProps {
  isDark: boolean;
  onToggleTheme: (dark: boolean) => void;
  brightness: number;
  onChangeBrightness: (val: number) => void;
  settings: SystemSettings;
  onUpdateSettings: (patch: Partial<SystemSettings>) => void;
  passwordConfig: PasswordConfig;
  onUpdatePasswordConfig: (next: PasswordConfig) => void;
  onLockScreen: () => void;
  onResetAllSettings: () => void;
  onRestartBoot: () => void;
  onTileSplit: () => void;
  onTileGrid: () => void;
  onCascade: () => void;
  onMinimizeAll: () => void;
  onResetDockOrder: () => void;
  onAlignHomeIcons: () => void;
  onResetHomeIcons: () => void;
  onOpenApp: (appId: AppId) => void;
  files: VirtualFileItem[];
  onResetFiles: () => void;
  windows: WindowInstance[];
  workspaceRect: { width: number; height: number };
}

const WALLPAPER_OPTIONS: Array<{
  id: WallpaperPreset;
  label: string;
  description: string;
}> = [
  { id: 'f1-racing', label: 'F1 Racing Live', description: 'Live F1 track motion' },
];

const CATEGORIES: Array<{ id: SettingsSection; label: string; icon: React.ReactNode }> = [
  { id: 'appearance', label: 'Appearance', icon: <Palette size={14} /> },
  { id: 'security', label: 'Password & Lock', icon: <Lock size={14} /> },
  { id: 'workspace', label: 'Workspace', icon: <LayoutGrid size={14} /> },
  { id: 'startup', label: 'Startup & Boot', icon: <Power size={14} /> },
  { id: 'storage', label: 'Storage & Reset', icon: <HardDrive size={14} /> },
  { id: 'about', label: 'About', icon: <Info size={14} /> },
];

export function SettingsApp({
  isDark,
  onToggleTheme,
  brightness,
  onChangeBrightness,
  settings,
  onUpdateSettings,
  passwordConfig,
  onUpdatePasswordConfig,
  onLockScreen,
  onResetAllSettings,
  onRestartBoot,
  onTileSplit,
  onTileGrid,
  onCascade,
  onMinimizeAll,
  onResetDockOrder,
  onAlignHomeIcons,
  onResetHomeIcons,
  onOpenApp,
  files,
  onResetFiles,
  windows,
  workspaceRect,
}: SettingsAppProps) {
  const [section, setSection] = useState<SettingsSection>('appearance');
  const [confirmFilesReset, setConfirmFilesReset] = useState(false);
  const [confirmPrefsReset, setConfirmPrefsReset] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // Password Setup / Change / Remove states
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [passwordHint, setPasswordHint] = useState(passwordConfig.hint || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [removePasswordConfirm, setRemovePasswordConfirm] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [securityError, setSecurityError] = useState<string | null>(null);
  const [securityBusy, setSecurityBusy] = useState(false);

  const flashNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(null), 2400);
  };

  const totalStorageBytes = useMemo(
    () => files.reduce((acc, f) => acc + f.sizeBytes, 0),
    [files]
  );
  const trashedCount = useMemo(() => files.filter((f) => f.trashed).length, [files]);

  const deviceProfile = useMemo(() => {
    if (workspaceRect.width < 640) {
      return { label: 'Mobile Compact', icon: <Smartphone size={13} className="text-amber-500" /> };
    }
    if (workspaceRect.width < 1024) {
      return { label: 'Tablet Adaptive', icon: <Tablet size={13} className="text-amber-500" /> };
    }
    return { label: 'Desktop Wide', icon: <Monitor size={13} className="text-amber-500" /> };
  }, [workspaceRect.width]);

  const handleEnablePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSecurityError(null);
    if (newPassword.length < 4) {
      setSecurityError('Password must be at least 4 characters long.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setSecurityError('Passwords do not match.');
      return;
    }
    setSecurityBusy(true);
    try {
      const salt = generateSalt();
      const hash = await hashPassword(newPassword, salt);
      onUpdatePasswordConfig({
        enabled: true,
        hash,
        salt,
        hint: passwordHint.trim(),
        requireOnBoot: true,
      });
      setNewPassword('');
      setConfirmNewPassword('');
      flashNotice('Password lock enabled');
    } finally {
      setSecurityBusy(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSecurityError(null);
    if (!currentPassword) {
      setSecurityError('Enter your current password.');
      return;
    }
    if (newPassword.length < 4) {
      setSecurityError('New password must be at least 4 characters.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setSecurityError('New passwords do not match.');
      return;
    }
    setSecurityBusy(true);
    try {
      const valid = await verifyPassword(currentPassword, passwordConfig.salt, passwordConfig.hash);
      if (!valid) {
        setSecurityError('Current password is incorrect.');
        return;
      }
      const nextSalt = generateSalt();
      const nextHash = await hashPassword(newPassword, nextSalt);
      onUpdatePasswordConfig({
        ...passwordConfig,
        hash: nextHash,
        salt: nextSalt,
        hint: passwordHint.trim(),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      flashNotice('Password updated');
    } finally {
      setSecurityBusy(false);
    }
  };

  const handleRemovePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSecurityError(null);
    if (!removePasswordConfirm) {
      setSecurityError('Enter current password to remove lock.');
      return;
    }
    setSecurityBusy(true);
    try {
      const valid = await verifyPassword(
        removePasswordConfirm,
        passwordConfig.salt,
        passwordConfig.hash
      );
      if (!valid) {
        setSecurityError('Current password is incorrect.');
        return;
      }
      onUpdatePasswordConfig({
        enabled: false,
        hash: '',
        salt: '',
        hint: '',
        requireOnBoot: false,
      });
      setRemovePasswordConfirm('');
      setPasswordHint('');
      flashNotice('Password lock removed');
    } finally {
      setSecurityBusy(false);
    }
  };

  return (
    <div className="h-full flex flex-col @md:flex-row bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 overflow-hidden">
      {/* Category Rail: Horizontal scrollable strip on narrow windows, vertical rail on wide windows */}
      <aside className="w-full @md:w-44 border-b @md:border-b-0 @md:border-r border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-2 @md:p-2.5 flex flex-row @md:flex-col justify-between gap-2 shrink-0 overflow-x-auto">
        <div className="flex flex-row @md:flex-col gap-1 min-w-max @md:min-w-0">
          <div className="hidden @md:block px-2 py-1 text-[11px] font-semibold text-zinc-500 dark:text-zinc-400">
            System Settings
          </div>
          {CATEGORIES.map((cat) => {
            const active = section === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => {
                  setSection(cat.id);
                  setSecurityError(null);
                }}
                className={`px-2.5 py-1.5 @md:py-2 flex items-center gap-2 text-xs font-medium rounded-[2px] border transition-colors cursor-pointer whitespace-nowrap @md:w-full ${
                  active
                    ? 'border-amber-500 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100'
                    : 'border-transparent text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200/70 dark:hover:bg-zinc-900'
                }`}
              >
                {cat.icon}
                <span className="truncate">{cat.label}</span>
              </button>
            );
          })}
        </div>

        <div className="hidden @md:block p-2 border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 rounded-[2px] text-[11px] space-y-1">
          <div className="font-semibold flex items-center gap-1.5">
            {deviceProfile.icon}
            <span>{deviceProfile.label}</span>
          </div>
          <div className="font-mono tabular-nums text-zinc-500">
            {Math.round(workspaceRect.width)} × {Math.round(workspaceRect.height)} px
          </div>
        </div>
      </aside>

      {/* Main Settings Stage */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        <div className="h-11 px-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3 shrink-0">
          <h2 className="text-xs font-bold tracking-tight">
            {CATEGORIES.find((c) => c.id === section)?.label}
          </h2>
          {notice && (
            <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400 flex items-center gap-1 whitespace-nowrap">
              <Check size={12} />
              {notice}
            </span>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-3.5 @sm:p-5 min-h-0">
          <div className="max-w-3xl space-y-5">
          {section === 'appearance' && (
            <>
              {/* Theme Switcher */}
              <div className="space-y-2">
                <div className="text-xs font-semibold">Color Theme</div>
                <div className="grid grid-cols-1 @sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => onToggleTheme(true)}
                    className={`p-3 border rounded-[2px] flex items-center justify-between text-left transition-colors cursor-pointer ${
                      isDark
                        ? 'border-amber-500 bg-amber-500/10'
                        : 'border-zinc-200 dark:border-zinc-800 hover:border-zinc-400'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 bg-zinc-950 text-amber-400 border border-zinc-700 rounded-[2px] flex items-center justify-center shrink-0">
                        <Moon size={15} />
                      </div>
                      <div>
                        <div className="text-xs font-semibold">Dark Mode</div>
                        <div className="text-[11px] text-zinc-500">Low-glare studio slate</div>
                      </div>
                    </div>
                    {isDark && <Check size={14} className="text-amber-500 shrink-0" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleTheme(false)}
                    className={`p-3 border rounded-[2px] flex items-center justify-between text-left transition-colors cursor-pointer ${
                      !isDark
                        ? 'border-amber-500 bg-amber-500/10'
                        : 'border-zinc-200 dark:border-zinc-800 hover:border-zinc-400'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 bg-zinc-100 text-zinc-900 border border-zinc-300 rounded-[2px] flex items-center justify-center shrink-0">
                        <Sun size={15} />
                      </div>
                      <div>
                        <div className="text-xs font-semibold">Light Mode</div>
                        <div className="text-[11px] text-zinc-500">Daylight crisp neutral</div>
                      </div>
                    </div>
                    {!isDark && <Check size={14} className="text-amber-500 shrink-0" />}
                  </button>
                </div>
              </div>

              {/* Display Brightness */}
              <div className="p-3.5 border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 rounded-[2px] space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold">Display Brightness</span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono tabular-nums text-zinc-500">{brightness}%</span>
                    {brightness !== 100 && (
                      <button
                        type="button"
                        onClick={() => onChangeBrightness(100)}
                        className="px-2 py-0.5 text-[11px] border border-zinc-300 dark:border-zinc-700 rounded-[2px] hover:border-amber-500"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                </div>
                <input
                  type="range"
                  min={55}
                  max={100}
                  value={brightness}
                  onChange={(e) => onChangeBrightness(Number(e.target.value))}
                  className="w-full accent-amber-500 cursor-pointer"
                />
              </div>

              {/* Wallpaper Selection */}
              <div className="space-y-2">
                <div className="text-xs font-semibold">Desktop Wallpaper</div>
                <div className="grid grid-cols-2 @sm:grid-cols-4 gap-2.5">
                  {WALLPAPER_OPTIONS.map((wp) => {
                    const active = settings.wallpaper === wp.id;
                    return (
                      <button
                        key={wp.id}
                        type="button"
                        onClick={() => {
                          onUpdateSettings({ wallpaper: wp.id });
                          flashNotice(`Wallpaper set to ${wp.label}`);
                        }}
                        className={`p-2 border rounded-[2px] text-left transition-colors cursor-pointer ${
                          active
                            ? 'border-amber-500 bg-amber-500/10'
                            : 'border-zinc-200 dark:border-zinc-800 hover:border-zinc-400'
                        }`}
                      >
                        <div className="h-14 w-full mb-2 border border-zinc-300 dark:border-zinc-700 overflow-hidden rounded-[1px]">
                          <img
                            src={F1_WALLPAPER_URL}
                            alt={wp.label}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="text-xs font-semibold truncate">{wp.label}</div>
                        <div className="text-[10px] text-zinc-500 truncate">{wp.description}</div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {section === 'security' && (
            <div className="space-y-4">
              {/* Protection Status Banner */}
              <div className="p-3.5 border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 rounded-[2px] flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div
                    className={`w-9 h-9 rounded-[2px] border flex items-center justify-center shrink-0 ${
                      passwordConfig.enabled
                        ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-500'
                        : 'bg-zinc-200/70 dark:bg-zinc-900 border-zinc-300 dark:border-zinc-700 text-zinc-500'
                    }`}
                  >
                    <ShieldCheck size={16} />
                  </div>
                  <div>
                    <div className="text-xs font-bold">
                      {passwordConfig.enabled ? 'Device Protection Active' : 'No Lock Method Set'}
                    </div>
                    <div className="text-[11px] text-zinc-500">
                      {passwordConfig.enabled
                        ? 'Salted SHA-256 lock protects bootup and workspace access.'
                        : 'Set up a device passcode to lock Saffonixos on startup and demand.'}
                    </div>
                  </div>
                </div>

                {passwordConfig.enabled && (
                  <button
                    type="button"
                    onClick={onLockScreen}
                    className="h-8 px-3 bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold rounded-[2px] flex items-center gap-1.5 cursor-pointer shrink-0"
                  >
                    <Lock size={12} />
                    Lock Screen Now
                  </button>
                )}
              </div>

              {securityError && (
                <div className="p-2.5 border border-red-500/40 bg-red-500/10 text-red-500 text-xs rounded-[2px]">
                  {securityError}
                </div>
              )}

              {!passwordConfig.enabled ? (
                <form
                  onSubmit={(e) => void handleEnablePassword(e)}
                  className="p-4 border border-zinc-200 dark:border-zinc-800 rounded-[2px] space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-semibold">Create Workspace Password</div>
                    <button
                      type="button"
                      onClick={() => setShowPasswords((v) => !v)}
                      className="text-[11px] text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200 flex items-center gap-1 cursor-pointer"
                    >
                      {showPasswords ? <EyeOff size={12} /> : <Eye size={12} />}
                      {showPasswords ? 'Hide' : 'Show'}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 @sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[11px] text-zinc-500 block">
                        Password (min 4 characters)
                      </label>
                      <input
                        type={showPasswords ? 'text' : 'password'}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        autoComplete="new-password"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        placeholder="Enter passcode..."
                        className="w-full h-9 px-2.5 text-xs font-mono border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 rounded-[2px] focus:outline-none focus:border-amber-500"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] text-zinc-500 block">Confirm Password</label>
                      <input
                        type={showPasswords ? 'text' : 'password'}
                        value={confirmNewPassword}
                        onChange={(e) => setConfirmNewPassword(e.target.value)}
                        autoComplete="new-password"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        placeholder="Re-enter passcode..."
                        className="w-full h-9 px-2.5 text-xs font-mono border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 rounded-[2px] focus:outline-none focus:border-amber-500"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] text-zinc-500 block">
                      Optional Password Hint
                    </label>
                    <input
                      type="text"
                      value={passwordHint}
                      onChange={(e) => setPasswordHint(e.target.value)}
                      placeholder="e.g. Favorite studio year"
                      className="w-full h-9 px-2.5 text-xs border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 rounded-[2px] focus:outline-none focus:border-amber-500"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={securityBusy}
                    className="h-9 px-4 bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-zinc-950 text-xs font-semibold rounded-[2px] cursor-pointer"
                  >
                    {securityBusy ? 'Securing...' : 'Enable Password Lock'}
                  </button>
                </form>
              ) : (
                <>
                  {/* Require on Boot toggle */}
                  <div className="p-3.5 border border-zinc-200 dark:border-zinc-800 rounded-[2px] flex flex-wrap @sm:flex-nowrap items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold">Require Password on Boot</div>
                      <div className="text-[11px] text-zinc-500">
                        Automatically ask for passcode after the Saffonixos boot sequence finishes.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onUpdatePasswordConfig({
                          ...passwordConfig,
                          requireOnBoot: !passwordConfig.requireOnBoot,
                        });
                        flashNotice(
                          !passwordConfig.requireOnBoot
                            ? 'Boot lock enabled'
                            : 'Boot lock disabled'
                        );
                      }}
                      className={`gpu-120 h-8 px-3 text-xs font-semibold rounded-[2px] border whitespace-nowrap shrink-0 cursor-pointer ${
                        passwordConfig.requireOnBoot
                          ? 'bg-amber-500 border-amber-500 text-zinc-950'
                          : 'border-zinc-300 dark:border-zinc-700 text-zinc-500'
                      }`}
                    >
                      {passwordConfig.requireOnBoot ? 'Required' : 'Manual Lock Only'}
                    </button>
                  </div>

                  {/* Change Password */}
                  <form
                    onSubmit={(e) => void handleChangePassword(e)}
                    className="p-4 border border-zinc-200 dark:border-zinc-800 rounded-[2px] space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <div className="text-xs font-semibold">Change Password</div>
                      <button
                        type="button"
                        onClick={() => setShowPasswords((v) => !v)}
                        className="text-[11px] text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200 flex items-center gap-1 cursor-pointer"
                      >
                        {showPasswords ? <EyeOff size={12} /> : <Eye size={12} />}
                        {showPasswords ? 'Hide' : 'Show'}
                      </button>
                    </div>

                    <div className="grid grid-cols-1 @sm:grid-cols-3 gap-2.5">
                      <input
                        type={showPasswords ? 'text' : 'password'}
                        value={currentPassword}
                        onChange={(e) => setCurrentPassword(e.target.value)}
                        autoComplete="current-password"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        placeholder="Current password"
                        className="h-8 px-2.5 text-xs font-mono border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 rounded-[2px]"
                      />
                      <input
                        type={showPasswords ? 'text' : 'password'}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        autoComplete="new-password"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        placeholder="New password"
                        className="h-8 px-2.5 text-xs font-mono border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 rounded-[2px]"
                      />
                      <input
                        type={showPasswords ? 'text' : 'password'}
                        value={confirmNewPassword}
                        onChange={(e) => setConfirmNewPassword(e.target.value)}
                        autoComplete="new-password"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        placeholder="Confirm new"
                        className="h-8 px-2.5 text-xs font-mono border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 rounded-[2px]"
                      />
                    </div>

                    <div className="flex flex-col @sm:flex-row gap-2">
                      <input
                        type="text"
                        value={passwordHint}
                        onChange={(e) => setPasswordHint(e.target.value)}
                        placeholder="Password hint (optional)"
                        className="flex-1 h-8 px-2.5 text-xs border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 rounded-[2px]"
                      />
                      <button
                        type="submit"
                        disabled={securityBusy}
                        className="h-8 px-3.5 bg-zinc-900 dark:bg-zinc-800 hover:bg-amber-500 hover:text-zinc-950 text-white text-xs font-semibold rounded-[2px] transition-colors cursor-pointer"
                      >
                        Update Password
                      </button>
                    </div>
                  </form>

                  {/* Remove Password */}
                  <form
                    onSubmit={(e) => void handleRemovePassword(e)}
                    className="p-4 border border-red-500/30 bg-red-500/5 rounded-[2px] space-y-2.5"
                  >
                    <div className="text-xs font-semibold text-red-500">Remove Password Lock</div>
                    <div className="flex flex-col @sm:flex-row gap-2">
                      <input
                        type={showPasswords ? 'text' : 'password'}
                        value={removePasswordConfirm}
                        onChange={(e) => setRemovePasswordConfirm(e.target.value)}
                        autoComplete="current-password"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        placeholder="Verify current password to disable lock"
                        className="flex-1 h-8 px-2.5 text-xs font-mono border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 rounded-[2px]"
                      />
                      <button
                        type="submit"
                        disabled={securityBusy}
                        className="h-8 px-3.5 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-[2px] cursor-pointer"
                      >
                        Remove Lock
                      </button>
                    </div>
                  </form>
                </>
              )}
            </div>
          )}

          {section === 'workspace' && (
            <>
              <div className="space-y-2">
                <div className="text-xs font-semibold">Adaptive Window Tiling</div>
                <div className="grid grid-cols-2 @sm:grid-cols-4 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      onTileSplit();
                      flashNotice('Applied 50/50 split');
                    }}
                    className="p-3 border border-zinc-200 dark:border-zinc-800 hover:border-amber-500 bg-zinc-50 dark:bg-zinc-950 rounded-[2px] flex flex-col items-start gap-2 cursor-pointer"
                  >
                    <Columns2 size={15} className="text-amber-500" />
                    <span className="text-xs font-semibold">Split 50/50</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onTileGrid();
                      flashNotice('Tiled all windows');
                    }}
                    className="p-3 border border-zinc-200 dark:border-zinc-800 hover:border-amber-500 bg-zinc-50 dark:bg-zinc-950 rounded-[2px] flex flex-col items-start gap-2 cursor-pointer"
                  >
                    <LayoutGrid size={15} className="text-amber-500" />
                    <span className="text-xs font-semibold">Tile Grid</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onCascade();
                      flashNotice('Cascaded windows');
                    }}
                    className="p-3 border border-zinc-200 dark:border-zinc-800 hover:border-amber-500 bg-zinc-50 dark:bg-zinc-950 rounded-[2px] flex flex-col items-start gap-2 cursor-pointer"
                  >
                    <Layers size={15} className="text-amber-500" />
                    <span className="text-xs font-semibold">Cascade</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onMinimizeAll();
                      flashNotice('Minimized all windows');
                    }}
                    className="p-3 border border-zinc-200 dark:border-zinc-800 hover:border-amber-500 bg-zinc-50 dark:bg-zinc-950 rounded-[2px] flex flex-col items-start gap-2 cursor-pointer"
                  >
                    <Minimize size={15} className="text-amber-500" />
                    <span className="text-xs font-semibold">Minimize All</span>
                  </button>
                </div>
              </div>

              <div className="border border-zinc-200 dark:border-zinc-800 rounded-[2px] divide-y divide-zinc-200 dark:divide-zinc-800">
                <div className="p-3.5 flex flex-wrap @sm:flex-nowrap items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold">Snap Homescreen Icons to Grid</div>
                    <div className="text-[11px] text-zinc-500">
                      Align dragged homescreen icons to a 24px grid or place freely anywhere.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateSettings({ snapIconsToGrid: !settings.snapIconsToGrid })
                    }
                    className={`gpu-120 h-8 px-3 text-xs font-semibold rounded-[2px] border whitespace-nowrap shrink-0 cursor-pointer ${
                      settings.snapIconsToGrid
                        ? 'bg-amber-500 border-amber-500 text-zinc-950'
                        : 'border-zinc-300 dark:border-zinc-700 text-zinc-500'
                    }`}
                  >
                    {settings.snapIconsToGrid ? 'Grid Snap' : 'Free Placement'}
                  </button>
                </div>

                <div className="p-3.5 flex flex-wrap @sm:flex-nowrap items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold">Homescreen App Icons</div>
                    <div className="text-[11px] text-zinc-500">
                      Arrange icons neatly into columns or restore default homescreen shortcuts.
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        onAlignHomeIcons();
                        flashNotice('Icons aligned cleanly');
                      }}
                      className="gpu-120 h-8 px-2.5 text-xs font-medium border border-zinc-300 dark:border-zinc-700 hover:border-amber-500 rounded-[2px] whitespace-nowrap cursor-pointer"
                    >
                      Align Grid
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onResetHomeIcons();
                        flashNotice('Homescreen icons reset');
                      }}
                      className="gpu-120 h-8 px-2.5 text-xs font-medium border border-zinc-300 dark:border-zinc-700 hover:border-amber-500 rounded-[2px] whitespace-nowrap cursor-pointer"
                    >
                      Reset
                    </button>
                  </div>
                </div>

                <div className="p-3.5 flex flex-wrap @sm:flex-nowrap items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold">Carbonate AI Agent</div>
                    <div className="text-[11px] text-zinc-500">
                      Display the interactive agentic AI widget on the homescreen canvas.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateSettings({ showAgentWidget: !settings.showAgentWidget })
                    }
                    className={`gpu-120 h-8 px-3 text-xs font-semibold rounded-[2px] border whitespace-nowrap shrink-0 cursor-pointer ${
                      settings.showAgentWidget
                        ? 'bg-amber-500 border-amber-500 text-zinc-950'
                        : 'border-zinc-300 dark:border-zinc-700 text-zinc-500'
                    }`}
                  >
                    {settings.showAgentWidget ? 'Visible' : 'Hidden'}
                  </button>
                </div>

                <div className="p-3.5 flex flex-wrap @sm:flex-nowrap items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold">Dock Order</div>
                    <div className="text-[11px] text-zinc-500">
                      Restore the default left-to-right order of applications in the dock.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onResetDockOrder();
                      flashNotice('Dock order restored');
                    }}
                    className="gpu-120 h-8 px-3 text-xs font-medium border border-zinc-300 dark:border-zinc-700 hover:border-amber-500 rounded-[2px] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Reset Dock
                  </button>
                </div>
              </div>
            </>
          )}

          {section === 'startup' && (
            <>
              <div className="grid grid-cols-1 @sm:grid-cols-3 gap-3">
                <div className="p-3 border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 rounded-[2px]">
                  <div className="text-[11px] text-zinc-500">Device Profile</div>
                  <div className="text-xs font-semibold mt-1 flex items-center gap-1.5">
                    {deviceProfile.icon}
                    {deviceProfile.label}
                  </div>
                </div>
                <div className="p-3 border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 rounded-[2px]">
                  <div className="text-[11px] text-zinc-500">Canvas Dimensions</div>
                  <div className="text-xs font-mono tabular-nums font-semibold mt-1">
                    {Math.round(workspaceRect.width)} × {Math.round(workspaceRect.height)}
                  </div>
                </div>
                <div className="p-3 border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 rounded-[2px]">
                  <div className="text-[11px] text-zinc-500">Active Windows</div>
                  <div className="text-xs font-mono tabular-nums font-semibold mt-1">
                    {windows.filter((w) => !w.minimized).length} visible · {windows.length} total
                  </div>
                </div>
              </div>

              <div className="border border-zinc-200 dark:border-zinc-800 rounded-[2px] divide-y divide-zinc-200 dark:divide-zinc-800">
                <div className="p-3.5 flex flex-wrap @sm:flex-nowrap items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold">Show Bootup Page on Launch</div>
                    <div className="text-[11px] text-zinc-500">
                      Display the Saffonixos startup sequence whenever the app loads.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateSettings({ showBootOnLaunch: !settings.showBootOnLaunch })
                    }
                    className={`gpu-120 h-8 px-3 text-xs font-semibold rounded-[2px] border whitespace-nowrap shrink-0 cursor-pointer ${
                      settings.showBootOnLaunch
                        ? 'bg-amber-500 border-amber-500 text-zinc-950'
                        : 'border-zinc-300 dark:border-zinc-700 text-zinc-500'
                    }`}
                  >
                    {settings.showBootOnLaunch ? 'Enabled' : 'Disabled'}
                  </button>
                </div>

                <div className="p-3.5 flex flex-wrap @sm:flex-nowrap items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold">Pause at Welcome Gate After Boot</div>
                    <div className="text-[11px] text-zinc-500">
                      Wait for you to click &ldquo;Enter Workspace&rdquo; after the boot bar reaches 100%.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateSettings({ pauseAfterBoot: !settings.pauseAfterBoot })
                    }
                    className={`gpu-120 h-8 px-3 text-xs font-semibold rounded-[2px] border whitespace-nowrap shrink-0 cursor-pointer ${
                      settings.pauseAfterBoot
                        ? 'bg-amber-500 border-amber-500 text-zinc-950'
                        : 'border-zinc-300 dark:border-zinc-700 text-zinc-500'
                    }`}
                  >
                    {settings.pauseAfterBoot ? 'Enabled' : 'Auto-Enter'}
                  </button>
                </div>

                <div className="p-3.5 flex flex-wrap @sm:flex-nowrap items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold">Restart Saffonixos</div>
                    <div className="text-[11px] text-zinc-500">
                      Run the bootup screen right now without losing your local files or windows.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onRestartBoot}
                    className="gpu-120 h-8 px-3.5 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-zinc-950 rounded-[2px] flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Power size={12} />
                    Restart Now
                  </button>
                </div>
              </div>
            </>
          )}

          {section === 'storage' && (
            <>
              <div className="p-4 border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 rounded-[2px] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold">Local Files Storage</span>
                  <span className="font-mono tabular-nums text-zinc-500">
                    {formatBytes(totalStorageBytes)} / 512 MB · {files.length} items ({trashedCount} in Trash)
                  </span>
                </div>
                <div className="h-2 w-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden rounded-[1px]">
                  <div
                    className="h-full bg-emerald-500 rounded-[1px]"
                    style={{
                      width: `${
                        totalStorageBytes === 0
                          ? 0
                          : Math.min(100, Math.max(2, (totalStorageBytes / (512 * 1024 * 1024)) * 100))
                      }%`,
                    }}
                  />
                </div>
              </div>

              <div className="border border-zinc-200 dark:border-zinc-800 rounded-[2px] divide-y divide-zinc-200 dark:divide-zinc-800">
                <div className="p-3.5 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-xs font-semibold">Clear Virtual Drive</div>
                    <div className="text-[11px] text-zinc-500">
                      Remove all locally stored files and folders from Saffonixos Drive.
                    </div>
                  </div>
                  {!confirmFilesReset ? (
                    <button
                      type="button"
                      disabled={files.length === 0}
                      onClick={() => setConfirmFilesReset(true)}
                      className="h-7 px-3 text-xs font-medium border border-red-500/40 text-red-500 hover:bg-red-500/10 disabled:opacity-40 rounded-[2px] whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {files.length === 0 ? 'Drive Empty' : 'Clear Files'}
                    </button>
                  ) : (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          onResetFiles();
                          setConfirmFilesReset(false);
                          flashNotice('Local drive cleared');
                        }}
                        className="h-7 px-2.5 text-xs font-semibold bg-red-600 text-white rounded-[2px] cursor-pointer"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmFilesReset(false)}
                        className="h-7 px-2.5 text-xs border border-zinc-300 dark:border-zinc-700 rounded-[2px] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>

                <div className="p-3.5 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-xs font-semibold">Reset System Preferences</div>
                    <div className="text-[11px] text-zinc-500">
                      Restore default theme, brightness, wallpaper, and startup options.
                    </div>
                  </div>
                  {!confirmPrefsReset ? (
                    <button
                      type="button"
                      onClick={() => setConfirmPrefsReset(true)}
                      className="h-7 px-3 text-xs font-medium border border-zinc-300 dark:border-zinc-700 hover:border-amber-500 rounded-[2px] flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <RotateCcw size={11} />
                      Reset All
                    </button>
                  ) : (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          onResetAllSettings();
                          setConfirmPrefsReset(false);
                          flashNotice('Preferences restored');
                        }}
                        className="h-7 px-2.5 text-xs font-semibold bg-amber-500 text-zinc-950 rounded-[2px] cursor-pointer"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmPrefsReset(false)}
                        className="h-7 px-2.5 text-xs border border-zinc-300 dark:border-zinc-700 rounded-[2px] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </>
          )}

          {section === 'about' && (
            <div className="space-y-4">
              <div className="p-4 border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 rounded-[2px] flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 bg-amber-500 flex items-center justify-center rounded-[2px] shrink-0">
                    <div className="w-3.5 h-3.5 border-2 border-zinc-950" />
                  </div>
                  <div>
                    <div className="text-sm font-bold tracking-tight">Saffonixos</div>
                    <div className="text-xs text-zinc-500">
                      Adaptive Multi-Window OS for Phone, Tablet & Desktop
                    </div>
                  </div>
                </div>
                <span className="text-xs font-mono text-zinc-500 whitespace-nowrap">
                  {Object.keys(APP_REGISTRY).length} Installed Apps
                </span>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-semibold">Installed Applications</div>
                <div className="grid grid-cols-1 @sm:grid-cols-2 @lg:grid-cols-3 gap-2.5">
                  {(Object.keys(APP_REGISTRY) as AppId[]).map((appId) => {
                    const def = APP_REGISTRY[appId];
                    return (
                      <div
                        key={appId}
                        className="p-3 border border-zinc-200 dark:border-zinc-800 rounded-[2px] flex flex-col justify-between gap-2.5"
                      >
                        <div className="flex items-center gap-2">
                          <AppGlyph appId={appId} size="sm" />
                          <span className="text-xs font-semibold truncate">{def.name}</span>
                        </div>
                        <p className="text-[11px] text-zinc-500 line-clamp-2">
                          {def.description}
                        </p>
                        {appId !== 'settings' && (
                          <button
                            type="button"
                            onClick={() => onOpenApp(appId)}
                            className="gpu-120 h-8 px-2.5 text-xs font-medium border border-zinc-300 dark:border-zinc-700 hover:border-amber-500 rounded-[2px] text-center cursor-pointer whitespace-nowrap"
                          >
                            Launch
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
          </div>
        </div>
      </div>
    </div>
  );
}
