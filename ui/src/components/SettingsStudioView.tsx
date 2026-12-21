import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Award,
  Copy,
  FolderOpen,
  HardDrive,
  Info,
  Keyboard,
  LayoutGrid,
  LogIn,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  User,
} from 'lucide-react';
import { scApi } from '../api';
import type {
  AppSettings,
  ScUser,
  SystemDiagnostics,
  ThemePresetId,
} from '../types';

export type SettingsSubTab =
  | 'audio'
  | 'appearance'
  | 'performance'
  | 'storage'
  | 'account'
  | 'about';

interface SettingsStudioViewProps {
  settings: AppSettings;
  authUser: ScUser | null;
  activeTheme: ThemePresetId;
  eqGains: number[];
  eqEnabled: boolean;
  eqAutoHeadroom: boolean;
  speed: number;
  initialSubTab?: SettingsSubTab;
  onUpdateSettings: (next: AppSettings) => Promise<void>;
  onApplyTheme: (theme: ThemePresetId) => Promise<void>;
  onOpenLogin: () => void;
  onOpenWhatsNew: () => void;
  onOpenWrapped: () => void;
  onOpenShortcuts: () => void;
  onNotify: (msg: string) => void;
}

const BAND_FREQS = ['31', '62', '125', '250', '500', '1K', '2K', '4K', '8K', '16K'];

const BUILTIN_EQ_PRESETS: Array<{ name: string; gains: number[] }> = [
  { name: 'Flat', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { name: 'Bass Boost', gains: [6.5, 5.5, 4.0, 1.5, 0, -0.5, 0, 1.0, 1.5, 2.0] },
  { name: 'Club', gains: [4.5, 5.5, 3.5, 1.0, -1.0, -0.5, 1.5, 3.0, 4.0, 3.5] },
  { name: 'Vocal', gains: [-1.5, -1.0, 0, 2.0, 4.2, 4.5, 3.0, 1.5, 0.5, 0] },
  { name: 'Electronic', gains: [5.0, 4.0, 1.0, 0, -2.0, 0, 2.0, 4.0, 5.0, 3.0] },
  { name: 'Late Night', gains: [3.5, 2.5, 1.0, 0, -1.5, -2.0, -2.5, -3.0, -3.5, -4.0] },
];

export const NINE_THEME_CARDS: Array<{
  id: ThemePresetId;
  label: string;
  badge: 'GLSL' | 'OLED' | '2D';
  bg: string;
  rail: string;
  card: string;
  accent: string;
  light?: boolean;
}> = [
  {
    id: 'obsidian',
    label: 'Liquid Glass Dark',
    badge: 'GLSL',
    bg: '#0c111c',
    rail: '#1c273d',
    card: '#161f30',
    accent: '#ea580c',
  },
  {
    id: 'pearl_light',
    label: 'Apple Pearl Light',
    badge: 'GLSL',
    bg: '#eef0f6',
    rail: '#ffffff',
    card: '#ffffff',
    accent: '#f43f5e',
    light: true,
  },
  {
    id: 'apple_velvet',
    label: 'Apple Music Velvet',
    badge: 'GLSL',
    bg: '#16111b',
    rail: '#2b1e34',
    card: '#211829',
    accent: '#e11d48',
  },
  {
    id: 'deezer_dark',
    label: 'Deezer Dark',
    badge: '2D',
    bg: '#120f1a',
    rail: '#221a33',
    card: '#1a1528',
    accent: '#9333ea',
  },
  {
    id: 'oled_black',
    label: 'OLED Pitch Black',
    badge: 'OLED',
    bg: '#000000',
    rail: '#0d0d11',
    card: '#0b0b0f',
    accent: '#f97316',
  },
  {
    id: 'midnight_navy',
    label: 'Midnight Navy',
    badge: 'GLSL',
    bg: '#081426',
    rail: '#122645',
    card: '#0f203a',
    accent: '#0ea5e9',
  },
  {
    id: 'nord_arctic',
    label: 'Nord Arctic',
    badge: '2D',
    bg: '#1b212c',
    rail: '#2c3546',
    card: '#252d3c',
    accent: '#7dd3fc',
  },
  {
    id: 'rose_pine',
    label: 'Rosé Pine',
    badge: 'GLSL',
    bg: '#171522',
    rail: '#2a253d',
    card: '#211d30',
    accent: '#ec4899',
  },
  {
    id: 'flat_minimal',
    label: 'Flat Minimal',
    badge: '2D',
    bg: '#14161a',
    rail: '#23262d',
    card: '#1c1f25',
    accent: '#ea580c',
  },
];

const SwitchPill: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
}> = ({ checked, onChange }) => (
  <button
    type="button"
    onClick={() => onChange(!checked)}
    className={`relative w-11 h-6 rounded-full transition-colors duration-200 shrink-0 cursor-pointer ${
      checked ? 'bg-orange-500' : 'bg-zinc-500/35'
    }`}
  >
    <span
      className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform duration-200 ${
        checked ? 'translate-x-5' : 'translate-x-0'
      }`}
    />
  </button>
);

const VerticalEqFader: React.FC<{
  value: number;
  freqLabel: string;
  disabled?: boolean;
  onChange: (val: number) => void;
}> = ({ value, freqLabel, disabled, onChange }) => {
  const trackRef = React.useRef<HTMLDivElement>(null);

  const commitPointerY = (clientY: number) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = 1 - Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    const rawDb = -12 + ratio * 24;
    const snapped = Math.round(rawDb * 2) / 2;
    onChange(Math.max(-12, Math.min(12, snapped)));
  };

  const ratio = Math.max(0, Math.min(1, (value + 12) / 24));
  const midPercent = 50;
  const thumbBottomPercent = ratio * 100;
  const fillBottom = Math.min(midPercent, thumbBottomPercent);
  const fillHeight = Math.abs(thumbBottomPercent - midPercent);

  return (
    <div
      onWheel={(e) => {
        e.preventDefault();
        const step = e.deltaY < 0 ? 0.5 : -0.5;
        onChange(Math.max(-12, Math.min(12, Math.round((value + step) * 2) / 2)));
      }}
      className={`flex flex-col items-center gap-2 select-none ${
        disabled ? 'opacity-45' : ''
      }`}
    >
      <span className="text-[11px] font-mono font-bold text-zinc-200">
        {value > 0 ? `+${value.toFixed(1)}` : value.toFixed(1)}
      </span>
      <div
        ref={trackRef}
        onDoubleClick={() => onChange(0)}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          commitPointerY(e.clientY);
        }}
        onPointerMove={(e) => {
          if (e.buttons === 1) commitPointerY(e.clientY);
        }}
        title={`${freqLabel} Hz: ${value > 0 ? '+' : ''}${value.toFixed(1)} dB (Nháy đúp để reset 0 dB)`}
        className="relative w-7 h-30 flex items-center justify-center cursor-ns-resize touch-none group"
      >
        {/* Center track groove */}
        <div className="relative w-1.5 h-full rounded-full bg-zinc-500/25 overflow-hidden">
          {/* 0 dB center notch */}
          <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-[1.5px] bg-white/35" />
          {/* Active dB fill from 0dB center */}
          <div
            className="absolute inset-x-0 rounded-full bg-gradient-to-t from-orange-600 to-amber-400"
            style={{
              bottom: `${fillBottom}%`,
              height: `${fillHeight}%`,
            }}
          />
        </div>
        {/* Studio fader thumb */}
        <div
          style={{ bottom: `calc(${thumbBottomPercent}% - 8px)` }}
          className="pointer-events-none absolute w-4 h-4 rounded-full bg-white border-2 border-orange-500 shadow-[0_2px_10px_rgba(249,115,22,0.5)] group-hover:scale-115 transition-transform"
        />
      </div>
      <span className="text-[11px] font-mono text-zinc-400">{freqLabel}</span>
    </div>
  );
};

export const SettingsStudioView: React.FC<SettingsStudioViewProps> = ({
  settings,
  authUser,
  activeTheme,
  eqGains,
  eqEnabled,
  eqAutoHeadroom,
  speed,
  initialSubTab = 'audio',
  onUpdateSettings,
  onApplyTheme,
  onOpenLogin,
  onOpenWhatsNew,
  onOpenWrapped,
  onOpenShortcuts,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<SettingsSubTab>(initialSubTab);
  const [diag, setDiag] = useState<SystemDiagnostics | null>(null);
  const [newPresetName, setNewPresetName] = useState('');
  const [savingPresetOpen, setSavingPresetOpen] = useState(false);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  const refreshDiag = () => {
    void scApi.getSystemDiagnostics().then(setDiag).catch(() => {});
  };

  useEffect(() => {
    refreshDiag();
  }, [subTab]);

  // Smooth SVG spline path for the 10-band RBJ Equalizer frequency response curve (`preview-equalizer.png`)
  const eqCurveSvg = useMemo(() => {
    const w = 680;
    const h = 156;
    const padX = 28;
    const midY = h / 2;
    const maxAmp = h / 2 - 18;
    const pts = eqGains.map((g, i) => {
      const x = padX + (i / 9) * (w - padX * 2);
      const clamped = Math.max(-12, Math.min(12, eqEnabled ? g : 0));
      const y = midY - (clamped / 12) * maxAmp;
      return { x, y };
    });

    let d = `M ${pts[0].x} ${pts[0].y}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      const cx = (p0.x + p1.x) / 2;
      d += ` C ${cx} ${p0.y}, ${cx} ${p1.y}, ${p1.x} ${p1.y}`;
    }
    const areaD = `${d} L ${pts[pts.length - 1].x} ${h - 8} L ${pts[0].x} ${h - 8} Z`;
    return { w, h, midY, pts, d, areaD };
  }, [eqGains, eqEnabled]);

  const patchSetting = <K extends keyof AppSettings>(key: K, val: AppSettings[K]) => {
    void onUpdateSettings({ ...settings, [key]: val });
  };

  const navItems: Array<{
    id: SettingsSubTab;
    label: string;
    icon: React.FC<{ className?: string }>;
    colorBg: string;
  }> = [
    { id: 'audio', label: 'Audio & Equalizer', icon: Sliders, colorBg: 'bg-orange-500' },
    { id: 'appearance', label: 'Appearance', icon: LayoutGrid, colorBg: 'bg-blue-500' },
    { id: 'performance', label: 'Performance', icon: Activity, colorBg: 'bg-emerald-500' },
    { id: 'storage', label: 'Storage & Cache', icon: HardDrive, colorBg: 'bg-indigo-500' },
    { id: 'account', label: 'Account & General', icon: User, colorBg: 'bg-sky-500' },
    { id: 'about', label: 'About & Wrapped', icon: Info, colorBg: 'bg-zinc-500' },
  ];

  return (
    <div className="animate-view-enter flex flex-col lg:flex-row gap-6 items-start">
      {/* Left Floating Settings Sub-Sidebar Card */}
      <div className="w-full lg:w-64 shrink-0 rounded-[26px] bg-white/[0.03] border border-white/[0.09] p-4 space-y-4 shadow-xl">
        <div className="text-xs font-semibold text-zinc-400 px-2">Settings</div>

        {/* User Profile Pill inside Settings Sub-Sidebar */}
        <div
          onClick={onOpenLogin}
          className="flex items-center gap-3 p-2.5 rounded-2xl bg-white/[0.035] hover:bg-white/[0.07] border border-white/[0.07] cursor-pointer transition"
        >
          {authUser?.avatar_url ? (
            <img
              src={authUser.avatar_url.replace('-large.', '-t500x500.')}
              alt=""
              className="w-9 h-9 rounded-full object-cover shrink-0"
            />
          ) : (
            <div className="w-9 h-9 rounded-full bg-orange-600 text-white text-sm font-extrabold flex items-center justify-center shrink-0">
              {authUser ? authUser.username.slice(0, 1).toUpperCase() : 'S'}
            </div>
          )}
          <div className="min-w-0">
            <div className="text-xs font-extrabold text-white truncate">
              {authUser ? authUser.username : 'Guest Mode'}
            </div>
            <div className="text-[11px] font-semibold text-emerald-400 truncate">
              {authUser ? 'SoundCloud Synced' : 'Bấm để Đăng nhập'}
            </div>
          </div>
        </div>

        {/* 6 Color-Coded Sub-Tabs */}
        <div className="space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = subTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setSubTab(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl text-xs font-bold transition ${
                  active
                    ? 'bg-orange-500/15 border border-orange-500/40 text-white shadow'
                    : 'text-zinc-400 hover:text-white hover:bg-white/[0.04] border border-transparent'
                }`}
              >
                <span
                  className={`w-6 h-6 rounded-lg ${item.colorBg} text-white flex items-center justify-center shrink-0 shadow`}
                >
                  <Icon className="w-3.5 h-3.5" />
                </span>
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Right Settings Studio Content Area */}
      <div className="flex-1 min-w-0 w-full space-y-5">
        {/* TAB 1: AUDIO & 10-BAND RBJ GRAPHIC EQUALIZER (`preview-equalizer.png`) */}
        {subTab === 'audio' && (
          <div className="space-y-5">
            <div>
              <h2 className="text-2xl font-extrabold text-white tracking-tight">Equalizer</h2>
              <p className="text-xs text-zinc-400 mt-1">
                10-Band RBJ Graphic Equalizer · Zero-restart biquad filter bank with Auto-Headroom anti-clip protection and custom presets.
              </p>
            </div>

            <div className="rounded-[26px] bg-white/[0.03] border border-white/[0.09] p-6 space-y-5 shadow-xl">
              {/* Top Switches + Reset Flat */}
              <div className="flex items-center justify-between flex-wrap gap-4">
                <div className="flex items-center gap-6 flex-wrap">
                  <div className="flex items-center gap-2.5">
                    <span className="text-xs font-bold text-white">Enable Equalizer</span>
                    <SwitchPill
                      checked={eqEnabled}
                      onChange={(next) => {
                        void scApi.setEqConfig(next, undefined);
                      }}
                    />
                  </div>
                  <div className="flex items-center gap-2.5">
                    <span className="text-xs font-bold text-white">
                      Auto-Headroom (Anti-Clip)
                    </span>
                    <SwitchPill
                      checked={eqAutoHeadroom}
                      onChange={(next) => {
                        void scApi.setEqConfig(undefined, next);
                      }}
                    />
                  </div>
                </div>

                <button
                  onClick={() => void scApi.setEq([0, 0, 0, 0, 0, 0, 0, 0, 0, 0])}
                  className="px-4 py-1.5 rounded-full bg-white/[0.06] hover:bg-white/12 border border-white/10 text-xs font-bold text-zinc-200 transition"
                >
                  Reset Flat
                </button>
              </div>

              {/* Preset Chips + Save Custom Preset */}
              <div className="flex items-center gap-2 flex-wrap">
                {BUILTIN_EQ_PRESETS.map((p) => {
                  const active = p.gains.every(
                    (v, i) => Math.abs((eqGains[i] ?? 0) - v) < 0.35
                  );
                  return (
                    <button
                      key={p.name}
                      onClick={() => {
                        void scApi.setEqConfig(true, undefined);
                        void scApi.setEq(p.gains);
                      }}
                      className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition ${
                        active && eqEnabled
                          ? 'bg-orange-500 text-white shadow-md shadow-orange-500/30'
                          : 'bg-white/[0.05] hover:bg-white/10 border border-white/10 text-zinc-300'
                      }`}
                    >
                      {p.name}
                    </button>
                  );
                })}

                {(settings.custom_eq_presets ?? []).map((cp) => (
                  <div
                    key={cp.name}
                    className="inline-flex items-center rounded-full bg-orange-500/15 border border-orange-500/35 overflow-hidden"
                  >
                    <button
                      onClick={() => void scApi.setEq(cp.gains)}
                      className="px-3 py-1.5 text-xs font-bold text-orange-200 hover:bg-orange-500/25"
                    >
                      {cp.name}
                    </button>
                    <button
                      onClick={() => {
                        const filtered = (settings.custom_eq_presets ?? []).filter(
                          (x) => x.name !== cp.name
                        );
                        patchSetting('custom_eq_presets', filtered);
                      }}
                      className="px-2 py-1.5 text-xs text-orange-300 hover:text-red-300"
                    >
                      ×
                    </button>
                  </div>
                ))}

                <button
                  onClick={() => setSavingPresetOpen((v) => !v)}
                  className="px-3.5 py-1.5 rounded-full bg-white/[0.05] hover:bg-white/10 border border-white/10 text-xs font-bold text-zinc-200 flex items-center gap-1 transition"
                >
                  <Plus className="w-3.5 h-3.5" /> Save Preset
                </button>
              </div>

              {savingPresetOpen && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const clean = newPresetName.trim();
                    if (!clean) return;
                    const nextList = [
                      ...(settings.custom_eq_presets ?? []).filter((x) => x.name !== clean),
                      { name: clean, gains: [...eqGains] },
                    ];
                    patchSetting('custom_eq_presets', nextList);
                    setNewPresetName('');
                    setSavingPresetOpen(false);
                    onNotify(`Đã lưu preset EQ "${clean}"!`);
                  }}
                  className="flex items-center gap-2 max-w-sm"
                >
                  <input
                    type="text"
                    value={newPresetName}
                    onChange={(e) => setNewPresetName(e.target.value)}
                    placeholder="Tên preset EQ của bạn..."
                    className="flex-1 rounded-xl bg-black/45 border border-white/12 px-3 py-1.5 text-xs text-white focus:outline-none focus:border-orange-500"
                  />
                  <button
                    type="submit"
                    className="px-3.5 py-1.5 rounded-xl bg-orange-500 text-xs font-bold text-white"
                  >
                    Lưu
                  </button>
                </form>
              )}

              {/* Live SVG Frequency Response Spline Curve (`preview-equalizer.png`) */}
              <div className="rounded-2xl bg-black/35 border border-white/[0.07] p-3 overflow-hidden">
                <svg
                  viewBox={`0 0 ${eqCurveSvg.w} ${eqCurveSvg.h}`}
                  className="w-full h-38 block"
                >
                  <defs>
                    <linearGradient id="eqAreaGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#ff6a1a" stopOpacity="0.42" />
                      <stop offset="100%" stopColor="#ff6a1a" stopOpacity="0.0" />
                    </linearGradient>
                  </defs>
                  {/* Grid lines +12, 0dB, -12 */}
                  {[18, eqCurveSvg.midY, eqCurveSvg.h - 18].map((gy, idx) => (
                    <g key={idx}>
                      <line
                        x1={24}
                        y1={gy}
                        x2={eqCurveSvg.w - 16}
                        y2={gy}
                        stroke="rgba(255,255,255,0.07)"
                        strokeDasharray={idx === 1 ? undefined : '4 4'}
                      />
                      <text
                        x={4}
                        y={gy + 3}
                        fill="rgba(255,255,255,0.38)"
                        fontSize="10"
                        fontFamily="monospace"
                      >
                        {idx === 0 ? '+12' : idx === 1 ? '0dB' : '-12'}
                      </text>
                    </g>
                  ))}

                  <path d={eqCurveSvg.areaD} fill="url(#eqAreaGrad)" />
                  <path
                    d={eqCurveSvg.d}
                    fill="none"
                    stroke="#ff6a1a"
                    strokeWidth="2.8"
                    strokeLinecap="round"
                  />
                  {eqCurveSvg.pts.map((pt, idx) => (
                    <circle
                      key={idx}
                      cx={pt.x}
                      cy={pt.y}
                      r="4.5"
                      fill="#ffffff"
                      stroke="#ff6a1a"
                      strokeWidth="2.5"
                    />
                  ))}
                </svg>
              </div>

              {/* 10 Custom Studio Pointer-Captured Vertical Band Faders */}
              <div className="grid grid-cols-10 gap-2 pt-2">
                {BAND_FREQS.map((freq, idx) => (
                  <VerticalEqFader
                    key={freq}
                    freqLabel={freq}
                    value={eqGains[idx] ?? 0}
                    disabled={!eqEnabled}
                    onChange={(nextDb) => {
                      const next = [...eqGains];
                      next[idx] = nextDb;
                      void scApi.setEq(next);
                    }}
                  />
                ))}
              </div>

              {/* Playback Speed & Non-DRM 256kbps HQ Stream */}
              <div className="pt-4 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-bold text-zinc-200 mr-2">
                    Playback Speed:
                  </span>
                  {[0.75, 0.9, 1.0, 1.15, 1.25, 1.5].map((s) => (
                    <button
                      key={s}
                      onClick={() => void scApi.setSpeed(s)}
                      className={`px-3 py-1 rounded-full text-xs font-mono font-bold transition ${
                        Math.abs(speed - s) < 0.02
                          ? 'bg-orange-500 text-white'
                          : 'bg-white/[0.05] text-zinc-300 hover:bg-white/10'
                      }`}
                    >
                      {s}x
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-3">
                  <span className="text-xs font-semibold text-zinc-200">
                    Ưu tiên luồng HQ AAC (256kbps)
                  </span>
                  <SwitchPill
                    checked={settings.prefer_hq_stream}
                    onChange={(v) => patchSetting('prefer_hq_stream', v)}
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: APPEARANCE — ALL 9 THEME MINI-PREVIEWS */}
        {subTab === 'appearance' && (
          <div className="space-y-5">
            <div>
              <h2 className="text-2xl font-extrabold text-white tracking-tight">Appearance</h2>
              <p className="text-xs text-zinc-400 mt-1">
                Choose Liquid Glass, Apple Pearl Light, OLED Pitch Black, or ultra-light 2D styling
              </p>
            </div>

            <div className="rounded-[26px] bg-white/[0.03] border border-white/[0.09] p-6 space-y-6 shadow-xl">
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
                {NINE_THEME_CARDS.map((th) => {
                  const selected = activeTheme === th.id;
                  return (
                    <button
                      key={th.id}
                      type="button"
                      onClick={() => void onApplyTheme(th.id)}
                      className="group text-center space-y-2 focus:outline-none"
                    >
                      {/* Miniature Desktop Window Preview Card */}
                      <div
                        style={{ backgroundColor: th.bg }}
                        className={`relative h-25 rounded-2xl p-2.5 flex gap-2.5 border-2 transition-all duration-200 overflow-hidden shadow-lg ${
                          selected
                            ? 'border-orange-500 scale-[1.02] shadow-orange-500/20'
                            : 'border-white/12 group-hover:border-white/30'
                        }`}
                      >
                        {/* Mini Left Rail */}
                        <div
                          style={{ backgroundColor: th.rail }}
                          className="w-7 h-full rounded-xl shrink-0 opacity-90"
                        />
                        {/* Mini Canvas */}
                        <div className="flex-1 flex flex-col justify-between py-0.5">
                          <div className="flex items-center justify-between">
                            <span
                              style={{ backgroundColor: th.accent }}
                              className="w-4 h-2 rounded-full"
                            />
                            <span
                              className={`px-1.5 py-0.2 rounded text-[9px] font-mono font-extrabold ${
                                th.light
                                  ? 'bg-black/10 text-zinc-800'
                                  : 'bg-white/10 text-zinc-200'
                              }`}
                            >
                              {th.badge}
                            </span>
                          </div>
                          <div className="flex gap-2 h-8">
                            <div
                              style={{ backgroundColor: th.accent }}
                              className="flex-1 rounded-lg opacity-90"
                            />
                            <div
                              style={{ backgroundColor: th.card }}
                              className="flex-1 rounded-lg border border-white/10"
                            />
                          </div>
                          <div
                            style={{ backgroundColor: th.card }}
                            className="h-3 w-4/5 mx-auto rounded-full border border-white/15"
                          />
                        </div>
                      </div>
                      <div
                        className={`text-xs font-bold ${
                          selected ? 'text-white' : 'text-zinc-400 group-hover:text-zinc-200'
                        }`}
                      >
                        {th.label}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="pt-4 border-t border-white/[0.08] space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-extrabold text-white">
                      Liquid Glass Optical Refraction
                    </div>
                    <div className="text-xs text-zinc-400">
                      Hiệu ứng kính mờ nhiều lớp, viền khúc xạ Fresnel & cực quang nền động theo ảnh bìa.
                    </div>
                  </div>
                  <SwitchPill
                    checked={settings.liquid_glass_enabled ?? true}
                    onChange={(v) => patchSetting('liquid_glass_enabled', v)}
                  />
                </div>

                <div className="flex items-center justify-between gap-4 pt-3 border-t border-white/[0.06]">
                  <div>
                    <div className="text-sm font-extrabold text-white">
                      iPhone Dynamic Island Overlay (Fixed Top-Center)
                    </div>
                    <div className="text-xs text-zinc-400">
                      Tự ghim viên nang Dynamic Island trên đỉnh màn hình khi phát nhạc; bấm vào thân viên nang để bung lại App.
                    </div>
                  </div>
                  <SwitchPill
                    checked={settings.dynamic_island_enabled}
                    onChange={(v) => patchSetting('dynamic_island_enabled', v)}
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: PERFORMANCE & RAM (`preview-performance.png`) */}
        {subTab === 'performance' && (
          <div className="space-y-5">
            <div>
              <h2 className="text-2xl font-extrabold text-white tracking-tight">
                Performance & RAM
              </h2>
              <p className="text-xs text-zinc-400 mt-1">
                Independent feature switches — disabling any module frees its CPU, IPC, or backdrop buffers immediately.
              </p>
            </div>

            {/* Live Process Memory Banner */}
            <div className="rounded-2xl bg-emerald-500/[0.11] border border-emerald-500/35 p-4 flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="text-sm font-extrabold text-white">
                  {settings.ultra_lite_mode ? 'Ultra-Lite Mode Active' : 'Full Features Active'} ·{' '}
                  {diag ? `${diag.process_ram_mb.toFixed(1)} MB Rust Process` : '< 50 MB Open'}
                </div>
                <div className="text-xs text-emerald-200/80 mt-0.5">
                  Khi bấm nút X thu xuống System Tray, tiến trình WebView được hủy hoàn toàn để tiết kiệm tối đa bộ nhớ hệ thống.
                </div>
              </div>
              <button
                onClick={() => {
                  const nextLite = !settings.ultra_lite_mode;
                  void onUpdateSettings({
                    ...settings,
                    ultra_lite_mode: nextLite,
                    liquid_glass_enabled: !nextLite,
                    discord_rpc_enabled: !nextLite ? true : settings.discord_rpc_enabled,
                  });
                  onNotify(
                    nextLite
                      ? 'Đã bật Chế độ Siêu Nhẹ (Ultra-Lite Mode)!'
                      : 'Đã khôi phục đầy đủ hiệu ứng Liquid Glass!'
                  );
                }}
                className="px-5 py-2 rounded-full bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-extrabold shadow-lg transition"
              >
                {settings.ultra_lite_mode ? 'Disable Ultra-Lite' : 'Ultra-Lite Mode'}
              </button>
            </div>

            {/* Feature Switches Card */}
            <div className="rounded-[26px] bg-white/[0.03] border border-white/[0.09] divide-y divide-white/[0.07] overflow-hidden shadow-xl">
              {[
                {
                  title: 'Liquid Glass & Living Light Aurora (32×32)',
                  desc: 'Hiệu ứng khúc xạ kính mờ trên thanh nổi & ánh sáng động theo bìa đĩa',
                  badge: '<= 2.6 MiB GPU',
                  checked: settings.liquid_glass_enabled ?? true,
                  onToggle: (v: boolean) => patchSetting('liquid_glass_enabled', v),
                },
                {
                  title: 'iPhone Dynamic Island Top-Center Capsule',
                  desc: 'Cửa sổ Win32 GDI RoundRect 120fps luôn nổi trên đỉnh màn hình',
                  badge: 'Win32 GDI',
                  checked: settings.dynamic_island_enabled,
                  onToggle: (v: boolean) => patchSetting('dynamic_island_enabled', v),
                },
                {
                  title: 'Discord Rich Presence (Local Named Pipe IPC)',
                  desc: 'Đồng bộ tên bài, ảnh bìa 500×500 & thanh đếm thời gian lên hồ sơ Discord',
                  badge: '0 B Idle',
                  checked: settings.discord_rpc_enabled,
                  onToggle: (v: boolean) => patchSetting('discord_rpc_enabled', v),
                },
                {
                  title: 'Auto-Play Related Station Radio',
                  desc: 'Tự động nạp đài Radio bài tương tự khi phát hết danh sách hiện tại',
                  badge: 'On-Demand',
                  checked: settings.autoplay_related,
                  onToggle: (v: boolean) => patchSetting('autoplay_related', v),
                },
                {
                  title: 'Close to System Tray & Release WebView RAM',
                  desc: 'Đóng cửa sổ chính sẽ chạy ngầm ở khay hệ thống với 0% CPU khi nghỉ',
                  badge: 'RAM Saver',
                  checked: settings.close_to_tray,
                  onToggle: (v: boolean) => patchSetting('close_to_tray', v),
                },
                {
                  title: 'Playback Progress & Exact Mid-Track Resume (YouTube-Style)',
                  desc: 'Tự nhớ vị trí đang nghe dở cho DJ Set/Podcast dài & hiện vạch tiến độ cam dưới từng bài',
                  badge: '<= 4.8 KB',
                  checked: settings.resume_playback_progress ?? true,
                  onToggle: (v: boolean) => patchSetting('resume_playback_progress', v),
                },
                {
                  title: 'Non-DRM High-Quality Stream (256kbps / HQ AAC & PREVIEW 30S)',
                  desc: 'Ưu tiên luồng âm thanh bitrate cao nhất; bài khóa DRM tự phát Preview 30s hoặc bỏ qua mượt',
                  badge: 'HQ Audio',
                  checked: settings.prefer_hq_stream,
                  onToggle: (v: boolean) => patchSetting('prefer_hq_stream', v),
                },
              ].map((row) => (
                <div
                  key={row.title}
                  className="p-4 flex items-center justify-between gap-4 hover:bg-white/[0.02] transition"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-extrabold text-white">{row.title}</div>
                    <div className="text-xs text-zinc-400 mt-0.5">{row.desc}</div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="px-2.5 py-1 rounded-full bg-sky-500/15 border border-sky-500/30 text-[10px] font-mono font-bold text-sky-300">
                      {row.badge}
                    </span>
                    <SwitchPill checked={row.checked} onChange={row.onToggle} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 4: STORAGE & CACHE */}
        {subTab === 'storage' && (
          <div className="space-y-5">
            <div>
              <h2 className="text-2xl font-extrabold text-white tracking-tight">
                Storage & Cache
              </h2>
              <p className="text-xs text-zinc-400 mt-1">
                Quản lý bộ nhớ đệm phát nhạc tức thì (Audio Stream Disk Cache) và thư mục tải file M4A/MP3 Offline.
              </p>
            </div>

            <div className="rounded-[26px] bg-white/[0.03] border border-white/[0.09] p-6 space-y-5 shadow-xl">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-4 rounded-2xl bg-white/[0.035] border border-white/[0.08] space-y-1">
                  <div className="text-xs text-zinc-400">Bộ đệm Stream trên ổ cứng</div>
                  <div className="text-xl font-extrabold text-white">
                    {diag ? `${diag.audio_cache_mb.toFixed(1)} MB` : '...'}
                  </div>
                  <div className="text-[11px] font-mono text-orange-300">
                    {diag ? `${diag.audio_cache_files} bài đã cache` : ''}
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-white/[0.035] border border-white/[0.08] space-y-1">
                  <div className="text-xs text-zinc-400">Kho nhạc tải Offline (M4A/MP3)</div>
                  <div className="text-xl font-extrabold text-white">
                    {diag ? `${diag.downloads_total_mb.toFixed(1)} MB` : '...'}
                  </div>
                  <div className="text-[11px] font-mono text-emerald-300">
                    {diag ? `${diag.downloads_count} file hoàn chỉnh có ảnh bìa` : ''}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2.5 flex-wrap">
                <button
                  onClick={async () => {
                    const res = await scApi.clearAudioCache();
                    refreshDiag();
                    onNotify(`Đã dọn sạch ${res.removed_files} tệp cache âm thanh!`);
                  }}
                  className="px-4 py-2 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/35 text-xs font-bold text-red-200 flex items-center gap-1.5 transition"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Clear Audio Cache
                </button>
                <button
                  onClick={() => void scApi.openDownloadsFolder()}
                  className="px-4 py-2 rounded-xl bg-white/[0.06] hover:bg-white/12 border border-white/10 text-xs font-bold text-white flex items-center gap-1.5 transition"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-orange-400" /> Mở thư mục Tải nhạc
                </button>
                <button
                  onClick={() => void scApi.openConfigFolder()}
                  className="px-4 py-2 rounded-xl bg-white/[0.06] hover:bg-white/12 border border-white/10 text-xs font-bold text-white flex items-center gap-1.5 transition"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-sky-400" /> Mở thư mục Config
                </button>
                <button
                  onClick={refreshDiag}
                  className="p-2 rounded-xl bg-white/[0.06] hover:bg-white/12 text-zinc-300"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="pt-4 border-t border-white/[0.08] space-y-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-zinc-300">
                    Thư mục lưu nhạc tải về máy
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={settings.download_dir}
                      onChange={(e) => patchSetting('download_dir', e.target.value)}
                      className="flex-1 rounded-xl bg-black/40 border border-white/10 px-3.5 py-2 text-xs text-white"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        const picked = await scApi.pickDownloadFolder();
                        if (picked) patchSetting('download_dir', picked);
                      }}
                      className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white transition"
                    >
                      Chọn...
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-zinc-300">
                    Mẫu đặt tên file tải về ({'{artist}'}, {'{title}'}, {'{id}'})
                  </label>
                  <input
                    type="text"
                    value={settings.filename_template}
                    onChange={(e) => patchSetting('filename_template', e.target.value)}
                    className="w-full rounded-xl bg-black/40 border border-white/10 px-3.5 py-2 text-xs font-mono text-orange-300"
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 5: ACCOUNT & GENERAL */}
        {subTab === 'account' && (
          <div className="space-y-5">
            <div>
              <h2 className="text-2xl font-extrabold text-white tracking-tight">
                Account & General
              </h2>
              <p className="text-xs text-zinc-400 mt-1">
                Kết nối trực tiếp tới SoundCloud (OAuth được bảo vệ trong Windows Credential Vault) & thống kê Wrapped cá nhân.
              </p>
            </div>

            <div className="rounded-[26px] bg-white/[0.03] border border-white/[0.09] p-6 space-y-5 shadow-xl">
              <div className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-2xl bg-white/[0.035] border border-white/10">
                <div className="flex items-center gap-3.5">
                  {authUser?.avatar_url ? (
                    <img
                      src={authUser.avatar_url.replace('-large.', '-t500x500.')}
                      alt=""
                      className="w-14 h-14 rounded-full object-cover border-2 border-orange-500/70"
                    />
                  ) : (
                    <div className="w-14 h-14 rounded-full bg-orange-500/20 border border-orange-500/40 flex items-center justify-center text-lg font-black text-orange-300">
                      SC
                    </div>
                  )}
                  <div>
                    <div className="text-base font-extrabold text-white">
                      {authUser ? authUser.username : 'Chưa đăng nhập tài khoản'}
                    </div>
                    <div className="text-xs text-zinc-400">
                      {authUser
                        ? `@${authUser.permalink} · ${authUser.followers_count} followers · Đã bảo mật qua Windows Vault`
                        : 'Đăng nhập để đồng bộ Liked Tracks, Following Feed & chỉnh sửa Playlists SoundCloud'}
                    </div>
                  </div>
                </div>

                <button
                  onClick={onOpenLogin}
                  className="btn-shimmer px-5 py-2.5 rounded-full bg-orange-500 hover:bg-orange-400 text-xs font-extrabold text-white flex items-center gap-2 shadow-lg transition"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  {authUser ? 'Quản lý / Đổi tài khoản' : 'Đăng nhập SoundCloud'}
                </button>
              </div>

              {/* SoundCloud Wrapped Card Launcher */}
              <div className="p-5 rounded-2xl bg-gradient-to-r from-orange-500/18 via-rose-500/12 to-purple-500/15 border border-orange-500/35 flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="text-sm font-extrabold text-white flex items-center gap-2">
                    <Award className="w-4 h-4 text-orange-400" />
                    SoundCloud RS Wrapped — Thẻ Thống Kê Nghe Nhạc (1080×1350 PNG)
                  </div>
                  <p className="text-xs text-zinc-300">
                    Xem tổng lượt phát, số phút nghe, Top bài hát & nghệ sĩ yêu thích và xuất ảnh PNG sắc nét 100% cục bộ.
                  </p>
                </div>
                <button
                  onClick={onOpenWrapped}
                  className="px-5 py-2 rounded-full bg-white text-zinc-950 hover:bg-zinc-100 text-xs font-extrabold shadow-lg transition"
                >
                  Mở Thẻ Wrapped →
                </button>
              </div>
            </div>
          </div>
        )}

        {/* TAB 6: ABOUT, SHA-256 INTEGRITY, SHORTCUTS & WHAT'S NEW */}
        {subTab === 'about' && (
          <div className="space-y-5">
            <div>
              <h2 className="text-2xl font-extrabold text-white tracking-tight">
                About, Integrity & Release Notes
              </h2>
              <p className="text-xs text-zinc-400 mt-1">
                SoundCloud RS Desktop v{diag?.app_version || '0.9.0-rc.3'} · Symphonia + CPAL + WebGL2 32×32 Living Light + Windows Taskbar Controls + Dynamic Island
              </p>
            </div>

            <div className="rounded-[26px] bg-white/[0.03] border border-white/[0.09] p-6 space-y-5 shadow-xl">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  onClick={onOpenWhatsNew}
                  className="btn-shimmer px-5 py-2.5 rounded-full bg-orange-500 hover:bg-orange-400 text-xs font-extrabold text-white flex items-center gap-2 shadow-lg transition"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  What's New & Compare Old vs New
                </button>

                <button
                  onClick={onOpenWrapped}
                  className="px-4 py-2.5 rounded-full bg-white/[0.07] hover:bg-white/12 border border-white/12 text-xs font-bold text-white flex items-center gap-2 transition"
                >
                  <Award className="w-3.5 h-3.5 text-orange-400" />
                  SoundCloud Wrapped PNG
                </button>

                <button
                  onClick={onOpenShortcuts}
                  className="px-4 py-2.5 rounded-full bg-white/[0.07] hover:bg-white/12 border border-white/12 text-xs font-bold text-white flex items-center gap-2 transition"
                >
                  <Keyboard className="w-3.5 h-3.5 text-sky-400" />
                  Bảng phím tắt (?)
                </button>
              </div>

              <div className="pt-4 border-t border-white/[0.08] flex items-center justify-between gap-4">
                <div>
                  <div className="text-xs font-extrabold text-white">
                    Tự động mở hộp thoại "Có gì mới" một lần sau khi cập nhật phiên bản
                  </div>
                  <div className="text-[11px] text-zinc-400 mt-0.5">
                    Tắt tùy chọn này nếu bạn chỉ muốn mở lịch sử bản cập nhật thủ công.
                  </div>
                </div>
                <SwitchPill
                  checked={settings.show_whats_new_on_update ?? true}
                  onChange={(next) => {
                    void scApi
                      .setWhatsNewPrefs({ show_on_update: next })
                      .then((saved) => void onUpdateSettings(saved));
                  }}
                />
              </div>

              {/* Binary SHA-256 Self-Verification Card (`--verify-sha256` parity) */}
              {diag && (
                <div className="p-4 rounded-2xl bg-emerald-500/[0.07] border border-emerald-500/30 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="text-xs font-extrabold text-white flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-emerald-400" />
                      Xác thực Toàn vẹn Nhị phân (FIPS 180-4 SHA-256 · Zero Telemetry)
                    </div>
                    {diag.binary_sha256 && diag.binary_sha256 !== 'unavailable' && (
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(diag.binary_sha256!);
                          onNotify('Đã sao chép mã băm SHA-256 của file thực thi!');
                        }}
                        className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/18 text-[11px] font-bold text-white inline-flex items-center gap-1 transition"
                      >
                        <Copy className="w-3 h-3" /> Copy SHA-256
                      </button>
                    )}
                  </div>

                  <div className="text-[11px] font-mono text-emerald-300 break-all bg-black/35 px-3 py-2 rounded-xl border border-white/10">
                    SHA-256: {diag.binary_sha256 || 'calculating...'}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] font-mono text-zinc-400 pt-1">
                    <div>Version: v{diag.app_version || '0.9.0-rc.3'}</div>
                    <div>
                      Executable Size:{' '}
                      {diag.binary_size_mb ? `${diag.binary_size_mb.toFixed(2)} MiB` : '...'} · RAM:{' '}
                      {diag.process_ram_mb.toFixed(1)} MB
                    </div>
                    <div className="sm:col-span-2 truncate">Config: {diag.config_dir_path}</div>
                    <div className="sm:col-span-2 truncate">CLI Verify: soundcloud-rs.exe --verify-sha256</div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
