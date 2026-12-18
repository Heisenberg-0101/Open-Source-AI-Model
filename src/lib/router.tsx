import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';

const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');

function getAppPath(pathname: string): string {
  if (!basePath || basePath === '/') return pathname || '/';
  if (pathname === basePath || pathname === `${basePath}/`) return '/';
  return pathname.startsWith(`${basePath}/`) ? pathname.slice(basePath.length) : pathname || '/';
}

function getBrowserPath(pathname: string): string {
  if (!basePath || basePath === '/') return pathname;
  return `${basePath}${pathname === '/' ? '/' : pathname}`;
}

interface RouterContextValue {
  pathname: string;
  navigate: (to: string) => void;
}

const RouterContext = createContext<RouterContextValue>({
  pathname: '/',
  navigate: () => {},
});

export function RouterProvider({ children }: { children: ReactNode }) {
  const [pathname, setPathname] = useState<string>(() => {
    return getAppPath(window.location.pathname);
  });

  useEffect(() => {
    const onPopState = () => {
      setPathname(getAppPath(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((to: string) => {
    const browserPath = getBrowserPath(to);
    if (browserPath === window.location.pathname) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    window.history.pushState({}, '', browserPath);
    setPathname(to);
    window.scrollTo({ top: 0 });
  }, []);

  return (
    <RouterContext.Provider value={{ pathname, navigate }}>
      {children}
    </RouterContext.Provider>
  );
}

export function useRouter() {
  return useContext(RouterContext);
}

export function NavLink({
  to,
  className = '',
  children,
  onClick,
}: {
  to: string;
  className?: string;
  children: ReactNode;
  onClick?: () => void;
}) {
  const { navigate } = useRouter();
  return (
    <a
      href={getBrowserPath(to)}
      onClick={(e) => {
        e.preventDefault();
        onClick?.();
        navigate(to);
      }}
      className={className}
    >
      {children}
    </a>
  );
}
