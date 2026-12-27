import { useEffect, useState } from 'react';
import { Eye, EyeOff, Search, UserRound } from 'lucide-react';
import BrandLogo from '@/components/BrandLogo';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { getIndividualChannelEnabled } from '@/lib/individualRegistration';

interface Props {
  onLogin: (user: string, pass: string) => Promise<boolean>;
  onToRegister: () => void;
  onToIndividual: () => void;
  onToIndividualQuery: () => void;
}

export default function ClubLogin({ onLogin, onToRegister, onToIndividual, onToIndividualQuery }: Props) {
  const [user, setUser] = useState('');
  const [pass, setPass] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // 未确认开启前不渲染个人入口，避免关闭状态下刷新登录页时闪现入口
  const [individualEnabled, setIndividualEnabled] = useState(false);

  useEffect(() => {
    getIndividualChannelEnabled().then(setIndividualEnabled).catch(() => setIndividualEnabled(false));
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    const ok = await onLogin(user, pass);
    if (!ok) setError('账号或密码错误，请重试');
    setLoading(false);
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-background via-primary/5 to-background flex items-center justify-center p-4">
      <div className="w-full max-w-md animate-fade-in">

        <Card className="shadow-elevated border-border/50">
          <CardHeader className="text-center pb-2">
            <BrandLogo size={56} radius={16} className="mx-auto mb-4 shadow-glow" />
            <CardTitle className="text-2xl">参赛单位登录</CardTitle>
            <CardDescription>
              星跃跳绳赛事报名系统 · 参赛单位通用
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-4">
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <Label>登录账号</Label>
                <Input className="mt-1.5" placeholder="请输入用户名" value={user} onChange={e => setUser(e.target.value)} required />
              </div>
              <div>
                <Label>登录密码</Label>
                <div className="relative mt-1.5">
                  <Input type={showPass ? 'text' : 'password'} placeholder="请输入密码" value={pass}
                    onChange={e => setPass(e.target.value)} className="pr-10" required />
                  <button type="button" onClick={() => setShowPass(!showPass)} aria-label={showPass ? '隐藏密码' : '显示密码'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors">
                    {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              {error && (
                <div className="bg-destructive/10 border border-destructive/20 rounded-lg px-3 py-2 text-destructive text-sm">{error}</div>
              )}
              <Button type="submit" disabled={loading} size="lg" className="w-full h-11 text-base mt-2">
                {loading ? '登录中...' : '登录'}
              </Button>
            </form>
            <div className="mt-4 text-center">
              <span className="text-sm text-muted-foreground">还没有账号？</span>
              <button onClick={onToRegister} className="text-sm text-primary hover:text-primary/80 font-medium ml-1 transition-colors">
                立即注册
              </button>
            </div>
            {individualEnabled && (
              <div className="mt-5 pt-4 border-t border-border/70 space-y-2">
                <button onClick={onToIndividual}
                  className="w-full h-11 rounded-lg border border-primary/30 bg-primary/5 hover:bg-primary/10 text-primary text-sm font-medium flex items-center justify-center gap-2 transition-colors">
                  <UserRound className="w-4 h-4" />
                  个人报名通道（无需单位账号）
                </button>
                <button onClick={onToIndividualQuery}
                  className="w-full h-10 rounded-lg border border-border bg-card hover:bg-muted/60 text-muted-foreground hover:text-foreground text-sm flex items-center justify-center gap-2 transition-colors">
                  <Search className="w-4 h-4" />
                  查询个人报名结果
                </button>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
