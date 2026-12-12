import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
} from 'lucide-react';
import { apiGetPublic, apiPostPublic, setStoredSessionToken } from '../../lib/api';

interface AuthViewProps {
  onSuccess: (redirectTo: '/admin' | '/team') => void;
  onNavigatePublic?: () => void;
  initialMode?: 'login' | 'register';
}

const DEMO_LINES = [
  { label: 'Admin: admin@demo.com / Admin@12345', email: 'admin@demo.com', pass: 'Admin@12345' },
  { label: 'Team:  team@demo.com  / Team@12345', email: 'team@demo.com', pass: 'Team@12345' },
] as const;

export const AuthView: React.FC<AuthViewProps> = ({
  onSuccess,
  onNavigatePublic,
  initialMode = 'login',
}) => {
  const [mode, setMode] = useState<'login' | 'register' | 'forgot_password'>(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [showDemo, setShowDemo] = useState(false);

  useEffect(() => {
    setMode(initialMode);
    setError(null);
    setInfoMessage(null);
  }, [initialMode]);

  useEffect(() => {
    let active = true;
    apiGetPublic<{ showDemoCredentials: boolean }>('/api/role-auth/config')
      .then((res) => {
        if (active) setShowDemo(Boolean(res.showDemoCredentials));
      })
      .catch(() => {
        if (active) setShowDemo(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const fillDemo = (demoEmail: string, demoPass: string) => {
    setEmail(demoEmail);
    setPassword(demoPass);
    setError(null);
    setInfoMessage(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);

    if (!email.trim() || !email.includes('@')) {
      setError('Please enter a valid email address.');
      return;
    }

    if (mode === 'forgot_password') {
      setLoading(true);
      try {
        if (resetToken.trim() && newPassword.length >= 6) {
          await apiPostPublic('/api/auth/reset-password', {
            email: email.trim(),
            token: resetToken.trim(),
            newPassword,
          });
          setInfoMessage('Password updated. You can now sign in.');
          setResetToken('');
          setNewPassword('');
          setMode('login');
        } else {
          const res = await apiPostPublic<{ message: string; resetTokenPreview?: string }>(
            '/api/auth/forgot-password',
            { email: email.trim() }
          );
          setInfoMessage(
            res.resetTokenPreview
              ? `Reset code: ${res.resetTokenPreview}. Enter it below with your new password.`
              : res.message
          );
          if (res.resetTokenPreview) setResetToken(res.resetTokenPreview);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not reset password.');
      } finally {
        setLoading(false);
      }
      return;
    }

    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    setLoading(true);
    try {
      if (mode === 'register') {
        const res = await apiPostPublic<{
          token: string;
          redirectTo?: '/admin' | '/team';
        }>('/api/auth/register', {
          email: email.trim(),
          password,
          displayName: name.trim() || email.split('@')[0],
        });
        setStoredSessionToken(res.token);
        onSuccess('/team');
      } else {
        const res = await apiPostPublic<{
          token: string;
          redirectTo: '/admin' | '/team';
        }>('/api/role-auth/login', {
          email: email.trim(),
          password,
        });
        setStoredSessionToken(res.token);
        onSuccess(res.redirectTo);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF9F6] dark:bg-[#0B0B0D] text-[#171717] dark:text-[#F5F5F5] flex flex-col justify-center items-center px-4 py-10 transition-colors">
      <div className="w-full max-w-[400px] space-y-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <img
              src="/icons/favicon_io/apple-touch-icon.png"
              alt="FLOWSTATE"
              className="w-8 h-8 rounded-lg object-cover"
            />
            <span className="font-display font-bold text-lg tracking-tight text-[#171717] dark:text-white">
              FLOWSTATE
            </span>
          </div>
          {onNavigatePublic && (
            <button
              type="button"
              onClick={onNavigatePublic}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#737373] hover:text-[#171717] dark:hover:text-white transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Home</span>
            </button>
          )}
        </div>

        <div className="bg-white dark:bg-[#141416] rounded-2xl p-6 sm:p-7 shadow-[0_1px_3px_rgba(0,0,0,0.04),0_12px_32px_rgba(0,0,0,0.04)] border border-[#EAE8E3] dark:border-[#242428] space-y-5">
          {mode !== 'forgot_password' ? (
            <div className="flex items-center gap-1 p-1 rounded-xl bg-[#F4F2ED] dark:bg-[#1C1C20]">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                  setInfoMessage(null);
                }}
                className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                  mode === 'login'
                    ? 'bg-white dark:bg-[#26262B] text-[#171717] dark:text-white shadow-xs'
                    : 'text-[#666666] dark:text-[#A3A3A3] hover:text-[#171717] dark:hover:text-white'
                }`}
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError(null);
                  setInfoMessage(null);
                }}
                className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                  mode === 'register'
                    ? 'bg-white dark:bg-[#26262B] text-[#171717] dark:text-white shadow-xs'
                    : 'text-[#666666] dark:text-[#A3A3A3] hover:text-[#171717] dark:hover:text-white'
                }`}
              >
                Create account
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setMode('login')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#737373] hover:text-[#171717] dark:hover:text-white cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to sign in</span>
            </button>
          )}

          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-[#171717] dark:text-white">
              {mode === 'register'
                ? 'Create your account'
                : mode === 'forgot_password'
                ? 'Reset password'
                : 'Sign in'}
            </h1>
            <p className="text-sm text-[#666666] dark:text-[#A3A3A3] mt-1">
              {mode === 'register'
                ? 'New accounts start in the Team workspace.'
                : mode === 'forgot_password'
                ? 'Enter your email to get a reset code.'
                : 'Enter your work email and password.'}
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {infoMessage && (
            <div
              role="status"
              className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-start gap-2"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{infoMessage}</span>
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            {mode === 'register' && (
              <div className="space-y-1.5">
                <label htmlFor="auth-name" className="block text-xs font-medium text-[#404040] dark:text-[#D4D4D4]">
                  Full name
                </label>
                <input
                  id="auth-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Sam Rivera"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32] text-sm text-[#171717] dark:text-white placeholder:text-[#999999] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40 focus:border-[#2563EB]"
                />
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor="auth-email" className="block text-xs font-medium text-[#404040] dark:text-[#D4D4D4]">
                Email
              </label>
              <input
                id="auth-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@company.com"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32] text-sm text-[#171717] dark:text-white placeholder:text-[#999999] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40 focus:border-[#2563EB]"
              />
            </div>

            {mode === 'forgot_password' ? (
              <>
                <div className="space-y-1.5">
                  <label htmlFor="auth-reset-token" className="block text-xs font-medium text-[#404040] dark:text-[#D4D4D4]">
                    Reset code
                  </label>
                  <input
                    id="auth-reset-token"
                    type="text"
                    value={resetToken}
                    onChange={(e) => setResetToken(e.target.value)}
                    placeholder="Auto-filled after request"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32] text-sm text-[#171717] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
                  />
                </div>
                {resetToken && (
                  <div className="space-y-1.5">
                    <label htmlFor="auth-new-pass" className="block text-xs font-medium text-[#404040] dark:text-[#D4D4D4]">
                      New password
                    </label>
                    <input
                      id="auth-new-pass"
                      type="password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="At least 6 characters"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32] text-sm text-[#171717] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
                    />
                  </div>
                )}
              </>
            ) : (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="auth-password" className="block text-xs font-medium text-[#404040] dark:text-[#D4D4D4]">
                    Password
                  </label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => setMode('forgot_password')}
                      className="text-xs text-[#2563EB] hover:underline cursor-pointer"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C20] border border-[#E5E2DC] dark:border-[#2C2C32] text-sm text-[#171717] dark:text-white placeholder:text-[#999999] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40 focus:border-[#2563EB]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#737373] hover:text-[#171717] dark:hover:text-white p-1 rounded cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/50"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>
                {loading
                  ? 'Please wait...'
                  : mode === 'register'
                  ? 'Create account'
                  : mode === 'forgot_password'
                  ? resetToken
                    ? 'Save new password'
                    : 'Send reset code'
                  : 'Sign in'}
              </span>
            </button>
          </form>

          {showDemo && mode !== 'forgot_password' && (
            <div
              data-testid="demo-accounts-block"
              className="pt-3 border-t border-[#EFECE6] dark:border-[#242428] space-y-1"
            >
              {DEMO_LINES.map((item) => (
                <button
                  key={item.email}
                  type="button"
                  onClick={() => fillDemo(item.email, item.pass)}
                  className="block w-full text-left font-mono text-[11px] text-[#737373] dark:text-[#8E8E93] hover:text-[#171717] dark:hover:text-white py-1 px-1.5 rounded hover:bg-[#F4F2ED] dark:hover:bg-[#1C1C20] transition-colors cursor-pointer whitespace-pre"
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
