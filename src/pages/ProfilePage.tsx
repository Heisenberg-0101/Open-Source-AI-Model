import { useState } from 'react';
import { Check, User } from 'lucide-react';
import { AppShell } from '../components/layout/AppShell';
import { ModelCard } from '../components/ui/ModelCard';
import { EmptyState } from '../components/ui/States';
import { useRouter } from '../lib/router';
import { usePlatform } from '../lib/store';

export function ProfilePage() {
  const { navigate } = useRouter();
  const { user, updateProfile, models, starredIds, toggleStar } = usePlatform();

  const [name, setName] = useState(user?.name ?? '');
  const [role, setRole] = useState(user?.role ?? '');
  const [bio, setBio] = useState(user?.bio ?? '');
  const [saved, setSaved] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);

  if (!user) {
    return (
      <AppShell breadcrumb="Profile">
        <EmptyState
          title="Not signed in"
          description="Sign in to manage your developer profile, starred repositories, and organization memberships."
          actionLabel="Go to Sign In"
          onAction={() => navigate('/auth')}
        />
      </AppShell>
    );
  }

  const starredModels = models.filter((m) => starredIds.includes(m.id));

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    updateProfile({ name, role, bio });
    setSaved(true);
    setTimeout(() => setSaved(false), 1800);
  };

  return (
    <AppShell
      breadcrumb="User Profile"
      primaryAction={{ label: 'API Keys', onClick: () => navigate('/settings/api-keys') }}
    >
      <div className="space-y-8">
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Profile Identity Card */}
          <div className="xl:col-span-4 border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-6 space-y-5">
            <div className="flex items-center gap-4">
              <div className="w-16 h-16 rounded-[2px] overflow-hidden border border-[#1f3b47] dark:border-[#233c44] bg-slate-800 shrink-0 flex items-center justify-center">
                {!avatarFailed ? (
                  <img
                    src={user.avatarUrl}
                    alt={`${user.name} profile portrait`}
                    referrerPolicy="no-referrer"
                    onError={() => setAvatarFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <User className="w-7 h-7 text-[#477983]" />
                )}
              </div>
              <div className="min-w-0">
                <h1 className="font-display text-lg font-semibold text-[#a4dce6] dark:text-[#a5f3fc] truncate">
                  {user.name}
                </h1>
                <div className="text-xs font-mono text-[#518994] dark:text-[#6698a0] truncate">
                  @{user.handle} · {user.organization}
                </div>
                <div className="text-xs text-[#63a0ab] dark:text-[#8cc0c7] mt-0.5">
                  {user.role}
                </div>
              </div>
            </div>

            <form onSubmit={handleSave} className="space-y-3 pt-4 border-t border-[#1f3b47] dark:border-[#233c44]">
              <label className="block space-y-1">
                <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Display Name</span>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Title / Role</span>
                <input
                  type="text"
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Bio</span>
                <textarea
                  rows={3}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
                />
              </label>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md"
              >
                {saved && <Check className="w-3.5 h-3.5 text-emerald-500" />}
                <span>{saved ? 'Profile Saved' : 'Save Changes'}</span>
              </button>
            </form>
          </div>

          {/* Starred Repositories */}
          <div className="xl:col-span-8 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                Starred Repositories ({starredModels.length})
              </h2>
              <button
                type="button"
                onClick={() => navigate('/models')}
                className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
              >
                Browse Hub
              </button>
            </div>

            {starredModels.length === 0 ? (
              <EmptyState
                title="No starred models yet"
                description="Star repositories in the Model Hub to pin them here for quick access."
                actionLabel="Explore Models"
                onAction={() => navigate('/models')}
              />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {starredModels.map((m) => (
                  <ModelCard
                    key={m.id}
                    model={m}
                    starred={true}
                    onToggleStar={toggleStar}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </AppShell>
  );
}
