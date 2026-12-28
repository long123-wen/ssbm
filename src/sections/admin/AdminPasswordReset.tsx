import { useState } from 'react';
import { KeyRound, Eye, EyeOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { adminAuth, adminUserStore } from '@/lib/store';

type Props = { onComplete: () => void; onLogout: () => void };

export default function AdminPasswordReset({ onComplete, onLogout }: Props) {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    if (password.length < 12) {
      setError('新密码至少需要 12 位');
      return;
    }
    if (password !== confirmPassword) {
      setError('两次输入的密码不一致');
      return;
    }
    setSaving(true);
    try {
      const user = await adminUserStore.resetPassword(password, confirmPassword);
      adminAuth._currentUser = user;
      localStorage.setItem('rj_admin_token', 'authenticated');
      localStorage.setItem('rj_admin_user', JSON.stringify(user));
      onComplete();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '密码修改失败，请重试');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="admin-entry-page min-h-screen flex items-center justify-center p-4">
      <div className="w-full max-w-[440px] admin-entry-card">
        <div className="text-center">
          <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-[#7B7BF9] to-[#5555EA] flex items-center justify-center mx-auto mb-3 shadow-lg shadow-primary/20">
            <KeyRound className="w-7 h-7 text-white" />
          </div>
          <h1 className="text-xl font-extrabold text-foreground tracking-tight">首次登录请修改密码</h1>
          <p className="text-xs text-muted-foreground mt-1.5">为了保障管理后台安全，必须设置新密码后才能继续</p>
        </div>
        <form onSubmit={submit} className="space-y-4 mt-6">
          <div>
            <Label className="text-xs font-semibold text-foreground">新密码</Label>
            <div className="relative mt-1.5">
              <Input type={showPassword ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} placeholder="至少 12 位" className="h-11 pr-10 bg-secondary/60 border-border/80" required minLength={12} />
              <button type="button" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? '隐藏密码' : '显示密码'} className="absolute right-3.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-primary">{showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}</button>
            </div>
          </div>
          <div>
            <Label className="text-xs font-semibold text-foreground">确认新密码</Label>
            <div className="relative mt-1.5">
              <Input type={showConfirm ? 'text' : 'password'} value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} placeholder="再次输入新密码" className="h-11 pr-10 bg-secondary/60 border-border/80" required minLength={12} />
              <button type="button" onClick={() => setShowConfirm(value => !value)} aria-label={showConfirm ? '隐藏密码' : '显示密码'} className="absolute right-3.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-primary">{showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}</button>
            </div>
          </div>
          {error && <div className="bg-dangerbg border border-dangerbg text-dangerfg rounded-xl px-3.5 py-2.5 text-xs font-medium">{error}</div>}
          <Button type="submit" disabled={saving} className="w-full h-11 rounded-xl">{saving ? '保存中...' : '保存新密码'}</Button>
          <Button type="button" variant="ghost" onClick={onLogout} className="w-full text-muted-foreground hover:text-foreground">退出登录</Button>
        </form>
      </div>
    </div>
  );
}
