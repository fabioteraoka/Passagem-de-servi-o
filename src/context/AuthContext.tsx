import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import { doc, getDoc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../firebase';
import { BOOTSTRAPPED_ADMIN_EMAIL } from '../data/catalogDefaults';
import { UserProfile } from '../types/handover';

interface AuthContextValue {
  firebaseUser: User | null;
  profile: UserProfile | null;
  authReady: boolean;
  signingIn: boolean;
  authError: string | null;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function formatAuthError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';

  if (code === 'auth/cancelled-popup-request') {
    return 'A solicitação de login foi cancelada por cliques repetidos ou por outro pop-up aberto. Feche janelas do Google pendentes e clique uma única vez em Entrar com Google.';
  }
  if (code === 'auth/popup-closed-by-user') {
    return 'A janela de login do Google foi fechada antes da conclusão do acesso.';
  }
  if (code === 'auth/popup-blocked') {
    return 'O navegador bloqueou o pop-up de login do Google. Libere pop-ups para este site e tente novamente.';
  }
  if (code === 'auth/unauthorized-domain') {
    const host = typeof window !== 'undefined' ? window.location.hostname : '';
    return `Domínio (${host}) não autorizado no Firebase Authentication. Adicione-o em Authentication > Settings > Authorized domains.`;
  }
  if (code === 'auth/network-request-failed') {
    return 'Falha de conexão ao autenticar com o Google. Verifique sua internet e tente novamente.';
  }

  return err instanceof Error ? err.message : 'Não foi possível concluir o login com Google.';
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const signInInFlightRef = useRef(false);

  const syncUserProfile = useCallback(async (user: User) => {
    const userPath = `users/${user.uid}`;
    const privatePath = `users/${user.uid}/private/info`;
    try {
      const userRef = doc(db, 'users', user.uid);
      const snap = await getDoc(userRef);

      if (!snap.exists()) {
        const isBootstrapAdmin =
          user.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL && user.emailVerified;
        const newProfile: UserProfile = {
          uid: user.uid,
          displayName: (user.displayName || user.email?.split('@')[0] || 'Técnico').slice(0, 100),
          role: isBootstrapAdmin ? 'admin' : 'mecanico',
          codImp: '',
          base: 'GRU',
          active: isBootstrapAdmin,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        await setDoc(userRef, newProfile);

        if (user.email) {
          await setDoc(doc(db, 'users', user.uid, 'private', 'info'), {
            uid: user.uid,
            email: user.email.slice(0, 200),
            updatedAt: serverTimestamp(),
          });
        }
        setProfile({ ...newProfile, email: user.email || '' });
      } else {
        const data = snap.data() as UserProfile;
        // Also ensure private info email is synced
        let emailVal = user.email || '';
        try {
          const privSnap = await getDoc(doc(db, 'users', user.uid, 'private', 'info'));
          if (privSnap.exists()) {
            emailVal = (privSnap.data() as { email?: string }).email || emailVal;
          } else if (user.email) {
            await setDoc(doc(db, 'users', user.uid, 'private', 'info'), {
              uid: user.uid,
              email: user.email.slice(0, 200),
              updatedAt: serverTimestamp(),
            });
          }
        } catch {
          // Non-fatal if private read fails
        }
        setProfile({ ...data, email: emailVal });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `${userPath} / ${privatePath}`);
    }
  }, []);

  useEffect(() => {
    let unsubscribeProfile: (() => void) | null = null;

    const unsubscribeAuth = onAuthStateChanged(auth, async (user) => {
      if (unsubscribeProfile) {
        unsubscribeProfile();
        unsubscribeProfile = null;
      }

      setFirebaseUser(user);
      setAuthError(null);
      if (user) {
        try {
          await syncUserProfile(user);
          unsubscribeProfile = onSnapshot(
            doc(db, 'users', user.uid),
            (snap) => {
              if (!snap.exists()) return;
              const liveData = snap.data() as UserProfile;
              setProfile((prev) => ({
                ...liveData,
                email: prev?.email || user.email || '',
              }));
            },
            () => {
              // Keep existing synced profile if snapshot listener fails transiently
            }
          );
        } catch (err) {
          setAuthError(err instanceof Error ? err.message : 'Erro ao carregar perfil.');
        }
      } else {
        setProfile(null);
      }
      setAuthReady(true);
    });

    return () => {
      if (unsubscribeProfile) {
        unsubscribeProfile();
      }
      unsubscribeAuth();
    };
  }, [syncUserProfile]);

  const signInWithGoogle = useCallback(async () => {
    if (signInInFlightRef.current) return;
    signInInFlightRef.current = true;
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(formatAuthError(err));
    } finally {
      signInInFlightRef.current = false;
      setSigningIn(false);
    }
  }, []);

  const signOutUser = useCallback(async () => {
    await signOut(auth);
    setProfile(null);
  }, []);

  const refreshProfile = useCallback(async () => {
    if (firebaseUser) {
      await syncUserProfile(firebaseUser);
    }
  }, [firebaseUser, syncUserProfile]);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        profile,
        authReady,
        signingIn,
        authError,
        signInWithGoogle,
        signOutUser,
        refreshProfile,
        clearAuthError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth deve ser usado dentro de AuthProvider');
  }
  return ctx;
}
