import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  CustomerAuthError,
  fetchCustomerSession,
  type CustomerSession,
} from './customerAuthApi';

interface CustomerSessionContextValue {
  session: CustomerSession | null | undefined;
  sessionError: string;
  mergeGuestItems: boolean;
  setAuthenticatedSession: (session: CustomerSession) => void;
  updateSession: (session: CustomerSession) => void;
  clearSession: () => void;
  finishSavedItemsMerge: () => void;
}

const CustomerSessionContext = createContext<CustomerSessionContextValue | null>(null);

export function CustomerSessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<CustomerSession | null>();
  const [sessionError, setSessionError] = useState('');
  const [mergeGuestItems, setMergeGuestItems] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetchCustomerSession(controller.signal)
      .then((activeSession) => setSession(activeSession))
      .catch((cause: unknown) => {
        if (cause instanceof Error && cause.name === 'AbortError') return;
        if (!(cause instanceof CustomerAuthError && cause.status === 401)) {
          setSessionError(
            cause instanceof Error ? cause.message : 'Unable to verify your account.',
          );
        }
        setSession(null);
      });

    return () => controller.abort();
  }, []);

  const value: CustomerSessionContextValue = {
    session,
    sessionError,
    mergeGuestItems,
    setAuthenticatedSession: (activeSession) => {
      setSession(activeSession);
      setSessionError('');
      setMergeGuestItems(true);
    },
    updateSession: (activeSession) => setSession(activeSession),
    clearSession: () => {
      setSession(null);
      setMergeGuestItems(false);
    },
    finishSavedItemsMerge: () => setMergeGuestItems(false),
  };

  return <CustomerSessionContext.Provider value={value}>{children}</CustomerSessionContext.Provider>;
}

export function useCustomerSession() {
  const context = useContext(CustomerSessionContext);
  if (!context) {
    throw new Error('useCustomerSession must be used within CustomerSessionProvider.');
  }
  return context;
}
