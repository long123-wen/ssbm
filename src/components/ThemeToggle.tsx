import { useState, useEffect } from 'react';
import { Sun, Moon } from 'lucide-react';

function readInitialDark(): boolean {
  if (typeof window === 'undefined') return false;
  const saved = localStorage.getItem('rj-theme');
  if (saved === 'dark') return true;
  if (saved === 'light') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export default function ThemeToggle() {
  const [dark, setDark] = useState(readInitialDark);

  useEffect(() => {
    const cls = document.documentElement.classList;
    if (dark) cls.add('dark');
    else cls.remove('dark');
  }, [dark]);

  // 未显式选择主题时跟随系统偏好
  useEffect(() => {
    if (localStorage.getItem('rj-theme')) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (e: MediaQueryListEvent) => setDark(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  const toggle = () => {
    const next = !dark;
    setDark(next);
    localStorage.setItem('rj-theme', next ? 'dark' : 'light');
  };

  return (
    <button
      onClick={toggle}
      className="w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:bg-muted dark:text-muted-foreground dark:hover:bg-primary transition-colors"
      title={dark ? '切换亮色模式' : '切换暗色模式'}
    >
      {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
    </button>
  );
}
