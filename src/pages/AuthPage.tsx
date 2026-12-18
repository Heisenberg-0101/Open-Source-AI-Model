import { useState } from 'react';
import { ArrowLeft, Github, Lock } from 'lucide-react';
import { NavLink, useRouter } from '../lib/router';
import { usePlatform } from '../lib/store';

export function AuthPage() {
  const { navigate } = useRouter();
  const { signIn } = usePlatform();

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('aria@openforge.dev');
  const [password, setPassword] = useState('••••••••••••');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!email.includes('@')) {
      setError('Enter a valid work or developer email address.');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (mode === 'register' && !name.trim()) {
      setError('Full name is required to register an account.');
      return;
    }

    setSubmitting(true);
    setTimeout(() => {
      signIn(email, mode === 'register' ? name : undefined);
      setSubmitting(false);
      navigate('/dashboard');
    }, 320);
  };

  const handleOAuthDemo = (provider: string) => {
    setSubmitting(true);
    setTimeout(() => {
      signIn(`dev.${provider.toLowerCase()}@openforge.dev`, `${provider} Developer`);
      setSubmitting(false);
      navigate('/dashboard');
    }, 280);
  };

  return (
    <div className="min-h-screen bg-midnight-canvas text-[#a4dce6] dark:text-[#8fe3ee] flex flex-col justify-center p-6">
      <div className="w-full max-w-md mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <NavLink
            to="/"
            className="inline-flex items-center gap-1.5 text-xs text-[#518994] dark:text-[#6698a0] hover:text-[#a4dce6] dark:hover:text-slate-100"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to OpenForge</span>
          </NavLink>
          <span className="font-display text-sm font-bold text-[#a4dce6] dark:text-[#8fe3ee]">
            OpenForge
          </span>
        </div>

        <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-6 sm:p-8 space-y-6">
          <div className="space-y-1.5">
            <h1 className="font-display text-xl font-semibold text-[#a4dce6] dark:text-[#a5f3fc]">
              {mode === 'login' ? 'Sign in to OpenForge' : 'Create developer account'}
            </h1>
            <p className="text-xs text-[#518994] dark:text-[#6698a0]">
              Client-side preview session · Production backend uses RS256 JWT + OAuth2 PKCE.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-1 p-1 bg-[#12232d] dark:bg-[#0d1c22] rounded-md">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`py-1.5 text-xs font-medium rounded transition-colors ${
                mode === 'login'
                  ? 'bg-[#0f1d26] dark:bg-[#070c10] text-[#a4dce6] dark:text-[#8fe3ee] shadow-xs'
                  : 'text-[#63a0ab] dark:text-[#6698a0]'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className={`py-1.5 text-xs font-medium rounded transition-colors ${
                mode === 'register'
                  ? 'bg-[#0f1d26] dark:bg-[#070c10] text-[#a4dce6] dark:text-[#8fe3ee] shadow-xs'
                  : 'text-[#63a0ab] dark:text-[#6698a0]'
              }`}
            >
              Register
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-[#78b8c3] dark:text-[#8cc0c7]">
                  Full Name
                </span>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Aria Chen"
                  className="w-full px-3 py-2 text-sm border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee] focus:outline-none focus:ring-2 focus:ring-blue-600/30"
                />
              </label>
            )}

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-[#78b8c3] dark:text-[#8cc0c7]">
                Email Address
              </span>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee] focus:outline-none focus:ring-2 focus:ring-blue-600/30"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-[#78b8c3] dark:text-[#8cc0c7]">
                Password
              </span>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee] focus:outline-none focus:ring-2 focus:ring-blue-600/30"
              />
            </label>

            {error && (
              <div className="p-2.5 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 rounded-md">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md hover:bg-slate-800 dark:hover:bg-[#162b36] transition-colors disabled:opacity-50"
            >
              {submitting
                ? 'Authenticating...'
                : mode === 'login'
                ? 'Sign In to Workspace'
                : 'Create Account'}
            </button>
          </form>

          <div className="relative py-1">
            <div className="border-t border-[#1f3b47] dark:border-[#233c44]" />
            <span className="px-2 text-xs text-[#477983] bg-[#0f1d26] dark:bg-[#070c10] absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
              or OAuth2 PKCE (preview)
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleOAuthDemo('GitHub')}
              className="inline-flex items-center justify-center gap-2 py-2 text-xs font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded-md text-[#78b8c3] dark:text-[#8cc0c7] hover:bg-[#0b161d] dark:hover:bg-[#0d1c22]"
            >
              <Github className="w-3.5 h-3.5" />
              <span>GitHub</span>
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleOAuthDemo('OIDC')}
              className="inline-flex items-center justify-center gap-2 py-2 text-xs font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded-md text-[#78b8c3] dark:text-[#8cc0c7] hover:bg-[#0b161d] dark:hover:bg-[#0d1c22]"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Enterprise SSO</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
