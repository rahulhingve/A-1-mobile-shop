import React, { useState } from 'react';
import { Lock, Moon, ShieldCheck, Smartphone, Store, Sun } from 'lucide-react';
import { apiFetch, setAuthToken, type SessionUser, type ShopSettingsDTO } from '../lib/api';
import { useTheme } from '../lib/theme';
import { ActionButton, useToast } from '../components/UiPrimitives';

const PRESET_COLORS = [
  { name: 'Cobalt Blue', hex: '#1D4ED8' },
  { name: 'Royal Gold', hex: '#B45309' },
  { name: 'Emerald', hex: '#047857' },
  { name: 'Crimson', hex: '#BE123C' },
  { name: 'Obsidian', hex: '#0F172A' },
  { name: 'Indigo', hex: '#4338CA' },
];

interface Props {
  initialized: boolean;
  onAuthenticated: (user: SessionUser, settings?: ShopSettingsDTO | null) => void;
}

const INPUT_CLASS =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-blue-400';

export const SetupAndLogin: React.FC<Props> = ({ initialized, onAuthenticated }) => {
  const { resolvedTheme, toggleQuickTheme } = useTheme();
  const toast = useToast();

  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [shopName, setShopName] = useState('');
  const [tagline, setTagline] = useState('');
  const [address, setAddress] = useState('');
  const [gstin, setGstin] = useState('');
  const [upiId, setUpiId] = useState('');
  const [startingInvoiceSeq, setStartingInvoiceSeq] = useState('1');
  const [primaryColor, setPrimaryColor] = useState('#1D4ED8');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: SessionUser; settings?: ShopSettingsDTO | null }>(
        '/api/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({ phone: phone.trim(), password }),
        },
      );
      setAuthToken(res.token);
      toast.success(`Welcome back, ${res.user.name}!`);
      onAuthenticated(res.user, res.settings ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  }

  async function handleBootstrap(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: SessionUser; settings?: ShopSettingsDTO | null }>(
        '/api/setup/bootstrap',
        {
          method: 'POST',
          body: JSON.stringify({
            ownerName,
            ownerPhone: phone.trim(),
            password,
            shopName,
            tagline,
            address,
            shopPhone: phone.trim(),
            gstin,
            stateCode: gstin.length >= 2 ? gstin.slice(0, 2) : '09',
            upiId,
            primaryColor,
            startingInvoiceSeq: Math.max(1, Number(startingInvoiceSeq) || 1),
          }),
        },
      );
      setAuthToken(res.token);
      toast.success(`${shopName} initialized and ready!`);
      onAuthenticated(res.user, res.settings ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Setup failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="pt-safe pb-safe relative flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10 dark:bg-[#090D16]">
      <button
        type="button"
        onClick={toggleQuickTheme}
        aria-label="Toggle dark mode"
        className="fixed right-4 top-4 flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 shadow-sm transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-amber-300 dark:hover:bg-slate-800"
      >
        {resolvedTheme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
      </button>

      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#111827] sm:p-7">
        <div className="mb-6 flex items-center gap-3">
          <div
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-white shadow-sm"
            style={{ backgroundColor: primaryColor }}
          >
            {initialized ? <Smartphone className="h-5 w-5" /> : <Store className="h-5 w-5" />}
          </div>
          <div>
            <h1 className="text-lg font-bold tracking-tight text-slate-950 dark:text-white">
              {initialized ? 'Sign in to Shop POS' : 'First-Run Shop Setup'}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {initialized
                ? 'Enter your registered 10-digit mobile number and password.'
                : 'Configure your shop profile and Owner login. Zero shop data is hardcoded.'}
            </p>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-500/30 dark:bg-rose-950/60 dark:text-rose-300"
          >
            {error}
          </div>
        )}

        {initialized ? (
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label htmlFor="login-phone" className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Mobile Number (10 digits)
              </label>
              <input
                id="login-phone"
                type="tel"
                required
                autoComplete="username"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="Enter 10-digit mobile number"
                className={`${INPUT_CLASS} font-mono-num`}
              />
            </div>
            <div>
              <label htmlFor="login-password" className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Password
              </label>
              <input
                id="login-password"
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                className={INPUT_CLASS}
              />
            </div>
            <ActionButton
              type="submit"
              loading={loading}
              loadingText="Signing in..."
              icon={<Lock className="h-4 w-4" />}
              className="w-full py-2.5 text-sm"
            >
              Sign In
            </ActionButton>
          </form>
        ) : (
          <form onSubmit={handleBootstrap} className="space-y-3.5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Shop Name *</label>
                <input
                  required
                  value={shopName}
                  onChange={(e) => setShopName(e.target.value)}
                  placeholder="e.g., Modern Mobile World"
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Proprietor / Owner Name *
                </label>
                <input
                  required
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  placeholder="Owner full name"
                  className={INPUT_CLASS}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Owner Mobile (Login ID) *
                </label>
                <input
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="10-digit mobile number"
                  className={`${INPUT_CLASS} font-mono-num`}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Owner Password (min 8 chars) *
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Strong password"
                  className={INPUT_CLASS}
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Shop Address *</label>
              <input
                required
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Shop address, city, state, pincode"
                className={INPUT_CLASS}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Tagline (Optional)</label>
                <input
                  value={tagline}
                  onChange={(e) => setTagline(e.target.value)}
                  placeholder="Shop slogan"
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">GSTIN (Optional)</label>
                <input
                  value={gstin}
                  onChange={(e) => setGstin(e.target.value.toUpperCase())}
                  placeholder="15-char GSTIN"
                  className={`${INPUT_CLASS} font-mono-num`}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Start Bill No.</label>
                <input
                  type="number"
                  min={1}
                  value={startingInvoiceSeq}
                  onChange={(e) => setStartingInvoiceSeq(e.target.value)}
                  className={`${INPUT_CLASS} font-mono-num`}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Shop UPI ID (Optional)</label>
                <input
                  value={upiId}
                  onChange={(e) => setUpiId(e.target.value)}
                  placeholder="yourshop@upi"
                  className={`${INPUT_CLASS} font-mono-num`}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Brand Primary Color</label>
                <div className="flex items-center gap-2 pt-1">
                  {PRESET_COLORS.map((c) => (
                    <button
                      key={c.hex}
                      type="button"
                      title={c.name}
                      onClick={() => setPrimaryColor(c.hex)}
                      className={`h-7 w-7 rounded-full border-2 transition ${
                        primaryColor === c.hex ? 'scale-110 border-slate-950 dark:border-white' : 'border-transparent'
                      }`}
                      style={{ backgroundColor: c.hex }}
                    />
                  ))}
                  <input
                    type="color"
                    value={primaryColor}
                    onChange={(e) => setPrimaryColor(e.target.value)}
                    className="h-7 w-8 cursor-pointer rounded border border-slate-300 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>
            </div>

            <ActionButton
              type="submit"
              loading={loading}
              loadingText="Initializing Shop..."
              icon={<ShieldCheck className="h-4 w-4" />}
              style={{ backgroundColor: primaryColor }}
              className="mt-2 w-full py-2.5 text-sm"
            >
              Complete Setup &amp; Open POS
            </ActionButton>
          </form>
        )}
      </div>
    </div>
  );
};
