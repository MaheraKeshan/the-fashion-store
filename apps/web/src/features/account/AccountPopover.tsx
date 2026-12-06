import { useState, type FormEvent } from 'react';
import { ArrowRight, ClipboardList, UserRound, X } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import type { CustomerSession } from './customerAuthApi';

interface AccountPopoverProps {
  session: CustomerSession | null | undefined;
  sessionError: string;
  onClose: () => void;
}

export function AccountPopover({ session, sessionError, onClose }: AccountPopoverProps) {
  const [email, setEmail] = useState('');
  const navigate = useNavigate();

  const continueWithEmail = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    navigate('/account', { state: { email: email.trim() } });
    onClose();
  };

  return (
    <section
      className="account-popover"
      id="account-popover"
      role="dialog"
      aria-modal="false"
      aria-labelledby="account-popover-heading"
    >
      <header className="account-popover-header">
        <h2 id="account-popover-heading">
          {session === undefined
            ? 'Checking your account'
            : session
              ? 'Your account'
              : 'Sign in or create account'}
        </h2>
        <button
          className="account-popover-close"
          type="button"
          aria-label="Close account menu"
          onClick={onClose}
        >
          <X aria-hidden="true" />
        </button>
      </header>

      {session === undefined ? (
        <p className="account-popover-intro" role="status">
          Checking your account…
        </p>
      ) : session ? (
        <>
          <p className="account-popover-signed-in">
            Signed in as <strong>{session.user.email}</strong>
          </p>
          <nav className="account-popover-links" aria-label="Account">
            <Link to="/account#account-orders" onClick={onClose}>
              <ClipboardList aria-hidden="true" />
              ORDERS
            </Link>
            <Link to="/account#account-profile" onClick={onClose}>
              <UserRound aria-hidden="true" />
              PROFILE
            </Link>
          </nav>
        </>
      ) : (
        <>
          {sessionError && (
            <p className="account-popover-error" role="alert">
              {sessionError}
            </p>
          )}
          <p className="account-popover-intro">
            Sign in to view your account or create one to get started.
          </p>
          <Link className="account-popover-primary" to="/account" onClick={onClose}>
            SIGN IN OR CREATE ACCOUNT
            <ArrowRight aria-hidden="true" />
          </Link>
          <div className="account-popover-divider" aria-hidden="true">
            <span>OR</span>
          </div>
          <form className="account-popover-email" onSubmit={continueWithEmail}>
            <label className="sr-only" htmlFor="account-popover-email">
              Continue with email
            </label>
            <input
              id="account-popover-email"
              type="email"
              autoComplete="email"
              maxLength={254}
              placeholder="Email address"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
            <button type="submit" aria-label="Continue with email">
              <ArrowRight aria-hidden="true" />
            </button>
          </form>
          <nav className="account-popover-links" aria-label="Account">
            <Link to="/account#account-orders" onClick={onClose}>
              <ClipboardList aria-hidden="true" />
              ORDERS
            </Link>
            <Link to="/account#account-profile" onClick={onClose}>
              <UserRound aria-hidden="true" />
              PROFILE
            </Link>
          </nav>
        </>
      )}
    </section>
  );
}
