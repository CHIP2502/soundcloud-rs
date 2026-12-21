import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  KeyRound,
  Loader2,
  LogIn,
  LogOut,
  ShieldCheck,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import { formatCompactCount, highResArt, scApi } from '../api';
import type { ScUser } from '../types';

interface LoginModalProps {
  open: boolean;
  authUser: ScUser | null;
  onClose: () => void;
  onLoggedIn: (user: ScUser) => void;
  onLoggedOut: () => void;
}

export const LoginModal: React.FC<LoginModalProps> = ({
  open,
  authUser,
  onClose,
  onLoggedIn,
  onLoggedOut,
}) => {
  const [tokenInput, setTokenInput] = useState('');
  const [showTokenTab, setShowTokenTab] = useState(false);
  const [waitingWebview, setWaitingWebview] = useState(false);
  const [verifyingToken, setVerifyingToken] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleWebViewLogin = async () => {
    setError(null);
    setWaitingWebview(true);
    try {
      await scApi.authOpenWebview();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setWaitingWebview(false);
    }
  };

  const handleManualTokenSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tokenInput.trim()) return;
    setVerifyingToken(true);
    setError(null);
    try {
      const user = await scApi.authLoginToken(tokenInput.trim());
      setTokenInput('');
      setWaitingWebview(false);
      onLoggedIn(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setVerifyingToken(false);
    }
  };

  return (
    <div
      data-force-dark="true"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-view-enter w-full max-w-md rounded-3xl bg-[#11141d]/95 border border-white/12 shadow-[0_24px_80px_rgba(0,0,0,0.85)] overflow-hidden"
      >
        {/* Top Accent Banner */}
        <div className="relative px-6 pt-6 pb-5 bg-gradient-to-br from-orange-500/20 via-amber-500/5 to-transparent border-b border-white/[0.08]">
          <button
            onClick={onClose}
            className="absolute right-4 top-4 p-1.5 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 transition"
          >
            <X className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-orange-500 to-amber-600 flex items-center justify-center shadow-lg shadow-orange-500/30">
              <LogIn className="w-5 h-5 text-white" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">
                {authUser ? 'Tài khoản SoundCloud đã kết nối' : 'Đăng nhập SoundCloud'}
              </h2>
              <p className="text-xs text-zinc-400">
                Đồng bộ Stream Feed, Likes, Playlists & gửi Timed Comments
              </p>
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5">
          {authUser ? (
            <div className="space-y-4">
              <div className="flex items-center gap-4 p-4 rounded-2xl bg-white/[0.04] border border-white/10">
                <img
                  src={
                    authUser.avatar_url?.replace('-large.', '-t500x500.') ||
                    highResArt(null)
                  }
                  alt=""
                  className="w-16 h-16 rounded-full object-cover border-2 border-orange-500/70 shadow-md"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-base font-bold text-white truncate">
                      {authUser.username}
                    </span>
                    {authUser.verified && (
                      <UserCheck className="w-4 h-4 text-orange-400 shrink-0" />
                    )}
                  </div>
                  <div className="text-xs text-zinc-400 mt-0.5">
                    {formatCompactCount(authUser.followers_count)} followers •{' '}
                    {authUser.track_count} tracks
                  </div>
                  <div className="inline-flex items-center gap-1 mt-2 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-medium text-emerald-300">
                    <ShieldCheck className="w-3 h-3" />
                    Đã mã hóa trong Windows Credential Vault
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5">
                <button
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl bg-white/[0.06] hover:bg-white/10 text-xs font-medium text-zinc-200 transition"
                >
                  Đóng
                </button>
                <button
                  onClick={async () => {
                    await scApi.authLogout();
                    onLoggedOut();
                  }}
                  className="px-4 py-2 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-xs font-semibold text-red-300 flex items-center gap-1.5 transition"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Đăng xuất tài khoản
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Method 1: Native SoundCloud Sign-In WebView Popup */}
              <div className="space-y-3">
                <button
                  type="button"
                  onClick={() => void handleWebViewLogin()}
                  className="w-full py-3 px-4 rounded-2xl bg-gradient-to-r from-orange-500 via-orange-500 to-amber-500 hover:from-orange-400 hover:to-amber-400 text-white text-xs font-bold shadow-lg shadow-orange-500/25 flex items-center justify-center gap-2 transition active:scale-[0.99]"
                >
                  {waitingWebview ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Đang chờ bạn đăng nhập trên cửa sổ SoundCloud...
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4" />
                      Mở cửa sổ Đăng nhập SoundCloud chính thức
                    </>
                  )}
                </button>

                <p className="text-[11px] text-zinc-400 leading-relaxed text-center">
                  Ứng dụng sẽ mở trang đăng nhập chính thức của SoundCloud, tự động bắt phiên đăng nhập và đóng cửa sổ ngay khi hoàn tất.
                </p>
              </div>

              {/* Divider */}
              <div className="flex items-center gap-3">
                <div className="h-px flex-1 bg-white/10" />
                <button
                  type="button"
                  onClick={() => setShowTokenTab((v) => !v)}
                  className="text-[11px] text-zinc-400 hover:text-orange-300 flex items-center gap-1 transition"
                >
                  <KeyRound className="w-3 h-3" />
                  {showTokenTab
                    ? 'Ẩn đăng nhập bằng OAuth Token'
                    : 'Hoặc dán nhanh cookie oauth_token (nếu dùng Google/Apple)'}
                </button>
                <div className="h-px flex-1 bg-white/10" />
              </div>

              {/* Method 2: Quick OAuth Token Paste */}
              {showTokenTab && (
                <form onSubmit={handleManualTokenSubmit} className="space-y-2.5 animate-view-enter">
                  <input
                    type="password"
                    value={tokenInput}
                    onChange={(e) => setTokenInput(e.target.value)}
                    placeholder="Dán giá trị cookie oauth_token (vd: 2-298412-...)..."
                    className="w-full rounded-xl bg-zinc-950/90 border border-white/12 px-3.5 py-2.5 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-orange-500 transition"
                  />
                  <button
                    type="submit"
                    disabled={!tokenInput.trim() || verifyingToken}
                    className="w-full py-2.5 rounded-xl bg-white/10 hover:bg-white/15 disabled:opacity-40 text-xs font-semibold text-white flex items-center justify-center gap-1.5 transition"
                  >
                    {verifyingToken ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5 text-orange-400" />
                    )}
                    Xác thực & Lưu vào Windows Vault
                  </button>
                </form>
              )}

              {error && (
                <div className="rounded-xl bg-red-500/10 border border-red-500/30 px-3.5 py-2.5 text-xs text-red-300">
                  {error}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
