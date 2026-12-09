import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
import { apiGetPublic, apiPostPublic, setStoredSessionToken } from '../../lib/api';

interface RoleSignInPageProps {
  onSuccess: (redirectTo: '/admin' | '/team') => void;
}

export const RoleSignInPage: React.FC<RoleSignInPageProps> = ({ onSuccess }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showDemo, setShowDemo] = useState(false);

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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !password) {
      setError('Wrong email or password');
      return;
    }

    setLoading(true);
    try {
      const res = await apiPostPublic<{
        token: string;
        redirectTo: '/admin' | '/team';
      }>('/api/role-auth/login', {
        email: email.trim(),
        password,
      });
      setStoredSessionToken(res.token);
      onSuccess(res.redirectTo);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Wrong email or password');
    } finally {
      setLoading(false);
    }
  };

  const fillDemo = (demoEmail: string, demoPassword: string) => {
    setEmail(demoEmail);
    setPassword(demoPassword);
    setError(null);
  };

  return (
    <div className="min-h-screen bg-[#0A0A0A] text-[#F5F5F5] flex items-center justify-center p-4 sm:p-6">
      <main className="w-full max-w-md rounded-[15px] bg-[#121212] border border-[#262626] p-7 sm:p-8 shadow-2xl space-y-6">
        <div className="flex items-center gap-3">
          <img
            src="/icons/favicon_io/apple-touch-icon.png"
            alt="FLOWSTATE"
            className="w-9 h-9 rounded-lg object-cover border border-[#262626]"
          />
          <span className="font-display font-bold text-lg tracking-tight text-white">
            FLOWSTATE
          </span>
        </div>

        <div className="space-y-1">
          <h1 className="font-display text-2xl font-bold tracking-tight text-white">
            Sign in
          </h1>
          <p className="text-xs text-[#A3A3A3]">
            Enter your workspace credentials to continue.
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="p-3 rounded-xl bg-red-950/50 border border-red-900 text-xs text-red-200 font-medium"
          >
            {error}
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="portal-email" className="block text-xs font-medium text-[#D4D4D4]">
              Email
            </label>
            <input
              id="portal-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@company.com"
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#161616] border border-[#262626] text-sm text-white placeholder:text-[#737373] focus:outline-none focus:ring-2 focus:ring-white/70"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="portal-password" className="block text-xs font-medium text-[#D4D4D4]">
              Password
            </label>
            <div className="relative">
              <input
                id="portal-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-[#161616] border border-[#262626] text-sm text-white placeholder:text-[#737373] focus:outline-none focus:ring-2 focus:ring-white/70"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[#A3A3A3] hover:text-white p-1 rounded cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 px-4 rounded-xl bg-white hover:bg-[#E5E5E5] text-[#0A0A0A] font-semibold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>{loading ? 'Signing in...' : 'Sign in'}</span>
          </button>
        </form>

        {showDemo && (
          <div
            data-testid="demo-accounts-block"
            className="pt-4 border-t border-[#262626] space-y-2 text-xs text-[#A3A3A3]"
          >
            <div className="font-medium text-[#D4D4D4]">Try a demo account</div>
            <div className="space-y-1 font-mono text-[11px]">
              <button
                type="button"
                onClick={() => fillDemo('admin@demo.com', 'Admin@12345')}
                className="block w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[#1A1A1A] hover:text-white transition-colors cursor-pointer"
              >
                Admin: admin@demo.com / Admin@12345
              </button>
              <button
                type="button"
                onClick={() => fillDemo('team@demo.com', 'Team@12345')}
                className="block w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[#1A1A1A] hover:text-white transition-colors cursor-pointer"
              >
                Team:  team@demo.com  / Team@12345
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
};
