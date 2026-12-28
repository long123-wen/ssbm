import { useState } from 'react';
import { Eye, EyeOff, LockKeyhole, ShieldCheck } from 'lucide-react';
import BrandLogo from '@/components/BrandLogo';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import './admin-login.css';

interface Props {
  onLogin: (user: string, pass: string) => Promise<boolean>;
}

export default function AdminLogin({ onLogin }: Props) {
  const [user, setUser] = useState('');
  const [pass, setPass] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    const ok = await onLogin(user, pass);
    if (!ok) setError('用户名或密码错误，请重试');
    setLoading(false);
  };

  return (
    <div className="admin-login-page min-h-screen flex items-center justify-center p-4">
      <div className="w-full max-w-[440px] admin-login-card">
        <div className="text-center pb-2">
          <BrandLogo size={60} radius={18} className="mx-auto mb-4" />
          <h1 className="text-2xl font-extrabold text-foreground tracking-tight">管理员登录</h1>
          <p className="text-xs text-muted-foreground mt-1.5">
            星跃跳绳赛事报名系统 · 仅限授权人员访问
          </p>
        </div>
        <form onSubmit={handleSubmit} className="space-y-4 mt-6">
          <div>
            <Label className="text-xs font-semibold text-foreground">管理员账号</Label>
            <div className="relative mt-1.5">
              <ShieldCheck className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={user}
                onChange={e => setUser(e.target.value)}
                placeholder="请输入管理员账号"
                className="pl-10 h-11 bg-secondary/60 border-border/80 focus-visible:ring-primary/25"
                required
              />
            </div>
          </div>
          <div>
            <Label className="text-xs font-semibold text-foreground">登录密码</Label>
            <div className="relative mt-1.5">
              <LockKeyhole className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                type={showPass ? 'text' : 'password'}
                value={pass}
                onChange={e => setPass(e.target.value)}
                placeholder="请输入登录密码"
                className="pl-10 pr-10 h-11 bg-secondary/60 border-border/80 focus-visible:ring-primary/25"
                required
              />
              <button type="button" onClick={() => setShowPass(!showPass)} aria-label={showPass ? '隐藏密码' : '显示密码'}
                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-primary">
                {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
          {error && (
            <div className="bg-dangerbg border border-dangerbg text-dangerfg rounded-xl px-3.5 py-2.5 text-xs font-medium">
              {error}
            </div>
          )}
          <Button type="submit" disabled={loading} className="w-full h-11 text-sm mt-2 rounded-xl">
            {loading ? '登录中...' : '立即登录'}
          </Button>
        </form>
        <div className="text-[11px] text-muted-foreground text-center mt-6">
          星跃跳绳赛事报名系统 · 管理后台
        </div>
      </div>
    </div>
  );
}
