import React from 'react';
import { AuthView } from '../auth/AuthView';

interface RoleSignInPageProps {
  onSuccess: (redirectTo: '/admin' | '/team') => void;
  onNavigatePublic?: () => void;
  initialMode?: 'login' | 'register';
}

export const RoleSignInPage: React.FC<RoleSignInPageProps> = ({
  onSuccess,
  onNavigatePublic,
  initialMode = 'login',
}) => {
  return (
    <AuthView
      initialMode={initialMode}
      onSuccess={onSuccess}
      onNavigatePublic={onNavigatePublic}
    />
  );
};
