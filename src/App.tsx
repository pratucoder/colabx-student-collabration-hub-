import React, { useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { LandingPage } from './components/LandingPage.tsx';
import { AuthPortal } from './components/AuthPortal.tsx';
import { VerificationGate } from './components/VerificationGate.tsx';
import { AppShell } from './components/AppShell.tsx';

const CampusConnectRoot: React.FC = () => {
  const { user, loading, needsRegistration } = useAuth();
  const [authView, setAuthView] = useState<'register' | 'login' | null>(null);
  const [isDark, setIsDark] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [isDark]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm font-medium text-slate-600 dark:bg-slate-950 dark:text-slate-300">
        Loading CampusConnect...
      </div>
    );
  }

  if (!user) {
    if (authView) {
      return <AuthPortal initialMode={authView} onBack={() => setAuthView(null)} />;
    }
    return (
      <LandingPage
        onOpenAuth={(mode) => setAuthView(mode)}
        isDark={isDark}
        onToggleTheme={() => setIsDark((d) => !d)}
      />
    );
  }

  if (user.role !== 'admin' && (needsRegistration || user.verificationStatus !== 'approved')) {
    return <VerificationGate />;
  }

  return <AppShell isDark={isDark} onToggleTheme={() => setIsDark((d) => !d)} />;
};

export default function App() {
  return (
    <AuthProvider>
      <CampusConnectRoot />
    </AuthProvider>
  );
}
