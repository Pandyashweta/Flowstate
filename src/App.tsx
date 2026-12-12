import React, { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { AuthView } from './components/auth/AuthView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { InstallPromptModal } from './components/InstallPromptModal';
import { AdminPortalPage } from './components/portal/AdminPortalPage';
import { TeamPortalPage } from './components/portal/TeamPortalPage';
import { PublicWebsite } from './components/public/PublicWebsite';
import { WaitlistPage } from './components/public/WaitlistPage';
import { apiGetJson, getStoredSessionToken, setStoredSessionToken } from './lib/api';

type AppRoute = '/' | '/signin' | '/register' | '/waitlist' | '/admin' | '/team';

function normalizeRoute(pathname: string): AppRoute {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/signin' || clean === '/login') return '/signin';
  if (clean === '/register') return '/register';
  if (clean === '/waitlist') return '/waitlist';
  if (clean === '/admin') return '/admin';
  if (clean === '/team') return '/team';
  return '/';
}

function FlowstateApp() {
  const [route, setRoute] = useState<AppRoute>(() =>
    typeof window === 'undefined' ? '/' : normalizeRoute(window.location.pathname)
  );
  const [checkingSession, setCheckingSession] = useState<boolean>(() =>
    typeof window !== 'undefined' &&
    normalizeRoute(window.location.pathname) === '/' &&
    Boolean(getStoredSessionToken())
  );
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('flowstate_theme') === 'dark';
  });
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [installModalOpen, setInstallModalOpen] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
    localStorage.setItem('flowstate_theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  useEffect(() => {
    const onPopState = () => {
      setRoute(normalizeRoute(window.location.pathname));
    };
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };
    window.addEventListener('popstate', onPopState);
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
    };
  }, []);

  const navigate = useCallback((next: AppRoute) => {
    setRoute(next);
    if (typeof window !== 'undefined') {
      if (window.location.pathname !== next) {
        window.history.pushState({}, '', next);
      }
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, []);

  // If landing on '/' with an existing session token, route straight to /admin or /team
  useEffect(() => {
    if (route !== '/' || !getStoredSessionToken()) {
      setCheckingSession(false);
      return;
    }
    let active = true;
    apiGetJson<{ redirectTo: '/admin' | '/team' }>('/api/role-portal/session')
      .then((res) => {
        if (active && res.redirectTo) {
          navigate(res.redirectTo);
        }
      })
      .catch(() => {
        setStoredSessionToken(null);
      })
      .finally(() => {
        if (active) setCheckingSession(false);
      });
    return () => {
      active = false;
    };
  }, [route, navigate]);

  const toggleDarkMode = useCallback(() => setDarkMode((d) => !d), []);

  if (checkingSession) {
    return (
      <div className="min-h-screen bg-[#FAF9F6] dark:bg-[#0B0B0D] flex flex-col items-center justify-center p-6 text-[#525252] dark:text-[#D4D4D4]">
        <Loader2 className="w-7 h-7 text-[#2563EB] animate-spin mb-3" />
        <span className="font-display font-medium text-sm">Loading workspace...</span>
      </div>
    );
  }

  if (route === '/signin' || route === '/register') {
    return (
      <AuthView
        initialMode={route === '/register' ? 'register' : 'login'}
        onSuccess={(redirectTo) => navigate(redirectTo)}
        onNavigatePublic={() => navigate('/')}
      />
    );
  }

  if (route === '/admin') {
    return (
      <AdminPortalPage
        onNavigate={(path) => navigate(path)}
        darkMode={darkMode}
        onToggleDarkMode={toggleDarkMode}
      />
    );
  }

  if (route === '/team') {
    return (
      <TeamPortalPage
        onNavigate={(path) => navigate(path)}
        darkMode={darkMode}
        onToggleDarkMode={toggleDarkMode}
      />
    );
  }

  if (route === '/waitlist') {
    return (
      <WaitlistPage
        onBackToHome={() => navigate('/')}
        onSignIn={() => navigate('/signin')}
        onRegister={() => navigate('/register')}
      />
    );
  }

  return (
    <>
      <PublicWebsite
        onSignIn={() => navigate('/signin')}
        onRegister={() => navigate('/register')}
        onOpenWaitlist={() => navigate('/waitlist')}
        onInstallPwa={() => setInstallModalOpen(true)}
        canInstall={Boolean(deferredPrompt)}
      />
      <InstallPromptModal
        isOpen={installModalOpen}
        onClose={() => setInstallModalOpen(false)}
        deferredPrompt={deferredPrompt}
      />
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <FlowstateApp />
    </ErrorBoundary>
  );
}
