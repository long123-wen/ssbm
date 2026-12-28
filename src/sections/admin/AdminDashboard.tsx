import { useState, useEffect, useMemo } from 'react';
import { LayoutDashboard, Layers, Users, FileText, Shield, LogOut, Menu, RefreshCw, UsersRound, BookOpen, SlidersHorizontal, ClipboardCheck, FileCheck2, MessageCircle, UserRound, ChevronDown, ClipboardList, Settings, PanelLeftClose, PanelLeftOpen, Images, Search, Bell, QrCode, ChevronRight, ArrowUpRight, CheckCircle2, Clock, Copy, Download, Sparkles, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import ThemeToggle from '@/components/ThemeToggle';
import { adminAuth, registrationStore } from '@/lib/store';
import { toast } from 'sonner';
import QRCode from 'qrcode';
import AdminOverview from './AdminOverview';
import AdminEvents from './AdminEvents';
import AdminRegistrations from './AdminRegistrations';
import AdminOrderBook from './AdminOrderBook';
import AdminAccounts from './AdminAccounts';
import AdminPersonnel from './AdminPersonnel';
import AdminLimits from './AdminLimits';
import AdminScorecards from './AdminScorecards';
import AdminAgreements from './AdminAgreements';
import AdminWechatGroup from './AdminWechatGroup';
import AdminIndividualChannel from './AdminIndividualChannel';
import AdminCompetitionBanners from './AdminCompetitionBanners';
import type { Competition } from '@/types';
import { buildRegistrationUrl } from '@/lib/registrationLink';
import BrandLogo from '@/components/BrandLogo';

type AdminPage = 'overview' | 'events' | 'registrations' | 'orderbook' | 'scorecards' | 'accounts' | 'personnel' | 'limits' | 'agreements' | 'wechat' | 'individual' | 'banners';
type NavGroupId = 'registration' | 'roster' | 'output' | 'system';

interface NavItem {
  id: AdminPage;
  label: string;
  icon: LucideIcon;
}

interface NavGroup {
  id: NavGroupId;
  label: string;
  icon: LucideIcon;
  items: NavItem[];
}

interface Props {
  activeComp: Competition;
  onChangeComp: () => void;
  onLogout: () => void;
}

const SIDEBAR_COLLAPSED_KEY = 'rj-admin-sidebar-collapsed';

function readSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

const overviewNav: NavItem = { id: 'overview', label: '数据总览', icon: LayoutDashboard };

const navGroups: NavGroup[] = [
  {
    id: 'registration',
    label: '报名管理',
    icon: ClipboardList,
    items: [
      { id: 'events', label: '项目 & 分组', icon: Layers },
      { id: 'registrations', label: '在线报名清单', icon: Users },
      { id: 'agreements', label: '责任书签署', icon: FileCheck2 },
      { id: 'individual', label: '个人报名通道', icon: UserRound },
    ],
  },
  {
    id: 'roster',
    label: '队伍与限报',
    icon: UsersRound,
    items: [
      { id: 'personnel', label: '注册账号及队伍管理', icon: UsersRound },
      { id: 'limits', label: '限报配置', icon: SlidersHorizontal },
    ],
  },
  {
    id: 'output',
    label: '赛务表单',
    icon: FileText,
    items: [
      { id: 'orderbook', label: '出场顺序', icon: FileText },
      { id: 'scorecards', label: '计分表数据', icon: ClipboardCheck },
    ],
  },
  {
    id: 'system',
    label: '系统设置',
    icon: Settings,
    items: [
      { id: 'banners', label: '首页轮播图', icon: Images },
      { id: 'wechat', label: '微信群公告', icon: MessageCircle },
      { id: 'accounts', label: '管理员账号', icon: Shield },
    ],
  },
];

const allNavItems: NavItem[] = [overviewNav, ...navGroups.flatMap(group => group.items)];

interface RailStats { total: number; pending: number; confirmed: number; rejected: number }

export default function AdminDashboard({ activeComp, onChangeComp, onLogout }: Props) {
  const [page, setPage] = useState<AdminPage>('overview');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(readSidebarCollapsed);
  const [eventFilter, setEventFilter] = useState<string>('');
  const [openGroups, setOpenGroups] = useState<Record<NavGroupId, boolean>>({
    registration: true,
    roster: false,
    output: false,
    system: false,
  });

  // 右侧栏交互状态
  const [railSearch, setRailSearch] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [railStats, setRailStats] = useState<RailStats>({ total: 0, pending: 0, confirmed: 0, rejected: 0 });

  const currentAdmin = adminAuth.getCurrentUser();
  const currentName = currentAdmin?.displayName || '系统管理员';
  const registrationLink = buildRegistrationUrl(activeComp.id);

  // 轻量读取当前赛事报名统计，驱动右侧进度环与通知角标
  useEffect(() => {
    let alive = true;
    registrationStore.getByCompetition(activeComp.id)
      .then(regs => {
        if (!alive) return;
        setRailStats({
          total: regs.length,
          pending: regs.filter(r => r.status === 'pending').length,
          confirmed: regs.filter(r => r.status === 'confirmed').length,
          rejected: regs.filter(r => r.status === 'rejected').length,
        });
      })
      .catch(() => { /* 统计为辅助信息，失败不影响主流程 */ });
    return () => { alive = false; };
  }, [activeComp.id, page]);

  const reviewPct = railStats.total > 0
    ? Math.round(((railStats.confirmed + railStats.rejected) / railStats.total) * 100)
    : 0;

  const searchResults = useMemo(() => {
    const q = railSearch.trim().toLowerCase();
    if (!q) return [];
    return allNavItems.filter(item => item.label.toLowerCase().includes(q));
  }, [railSearch]);

  const currentNav = allNavItems.find(n => n.id === page);

  const toggleCollapsed = () => {
    setCollapsed(prev => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0');
      } catch {
        // 无痕模式下忽略存储失败
      }
      return next;
    });
  };

  const navigateTo = (target: AdminPage) => {
    setPage(target);
    const group = navGroups.find(g => g.items.some(item => item.id === target));
    if (group) setOpenGroups(prev => ({ ...prev, [group.id]: true }));
  };

  const handleNavClick = (target: AdminPage) => {
    navigateTo(target);
    setSidebarOpen(false);
    setEventFilter('');
    setSearchFocused(false);
    setNotifOpen(false);
  };

  const handleGroupClick = (groupId: NavGroupId) => {
    if (collapsed) {
      setCollapsed(false);
      setOpenGroups(prev => ({ ...prev, [groupId]: true }));
      return;
    }
    setOpenGroups(prev => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const openQrDialog = async () => {
    setQrOpen(true);
    try {
      const url = await QRCode.toDataURL(registrationLink, { width: 360, margin: 2, color: { dark: '#1A2340', light: '#FFFFFF' } });
      setQrDataUrl(url);
    } catch {
      toast.error('二维码生成失败，请稍后重试');
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(registrationLink);
      toast.success('报名链接已复制');
    } catch {
      toast.error('复制失败，请手动选择链接');
    }
  };

  const quickActions: { icon: LucideIcon; label: string; sub: string; target: AdminPage; tint: string }[] = [
    { icon: Layers, label: '项目 & 分组', sub: '设置竞赛项目与组别', target: 'events', tint: 'bg-violetbg text-violetfg' },
    { icon: Users, label: '在线报名清单', sub: `共 ${railStats.total} 条报名记录`, target: 'registrations', tint: 'bg-infobg text-infofg' },
    { icon: FileText, label: '出场顺序', sub: '编排与导出顺序表', target: 'orderbook', tint: 'bg-warningbg text-warningfg' },
    { icon: ClipboardCheck, label: '计分表数据', sub: '按项目导出计分表', target: 'scorecards', tint: 'bg-successbg text-successfg' },
  ];

  const ringRadius = 26;
  const ringCircumference = 2 * Math.PI * ringRadius;

  return (
    <div className="admin-shell flex h-screen bg-muted/50 overflow-hidden">
      {/* Sidebar */}
      <aside className={`
        fixed inset-y-0 left-0 z-50 w-64 bg-sidebar text-sidebar-foreground flex flex-col transition-[width,transform] duration-300
        lg:static lg:translate-x-0 ${collapsed ? 'lg:w-[68px]' : ''}
        ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}
      `}>
        {/* Logo */}
        <div className={`px-5 pt-6 pb-4 border-b border-sidebar-border/60 ${collapsed ? 'lg:px-2.5' : ''}`}>
          <div className={collapsed ? 'lg:hidden' : ''}>
            <div className="flex items-center gap-3">
              <BrandLogo size={40} radius={12} className="shrink-0 shadow-glow" />
              <div className="min-w-0">
                <div className="font-bold text-sm leading-tight truncate">{activeComp.name}</div>
                <div className="text-[11px] text-muted-foreground mt-0.5 truncate">管理后台</div>
              </div>
            </div>
            <button
              onClick={onChangeComp}
              className="mt-4 w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-full text-xs text-muted-foreground hover:text-sidebar-foreground hover:bg-sidebar-accent transition-all duration-200 border border-sidebar-border/80 bg-card/60"
            >
              <RefreshCw className="w-3 h-3" />切换赛事
            </button>
          </div>
          {collapsed && (
            <div className="hidden lg:flex flex-col items-center gap-3">
              <BrandLogo size={36} radius={10} className="shrink-0" />
              <button
                onClick={onChangeComp}
                title="切换赛事"
                aria-label="切换赛事"
                className="w-9 h-9 flex items-center justify-center rounded-full text-muted-foreground hover:text-sidebar-foreground hover:bg-sidebar-accent transition-all duration-200 border border-sidebar-border/80 bg-card/60"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        {/* Nav */}
        <nav className={`flex-1 p-3 space-y-1 overflow-y-auto overflow-x-hidden ${collapsed ? 'lg:px-2' : ''}`}>
          {(() => {
            const Icon = overviewNav.icon;
            const active = page === overviewNav.id;
            return (
              <button
                onClick={() => handleNavClick(overviewNav.id)}
                title={collapsed ? overviewNav.label : undefined}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-full text-sm font-medium transition-all duration-200 ${collapsed ? 'lg:justify-center lg:px-0' : ''} ${
                  active
                    ? 'admin-nav-active'
                    : 'text-muted-foreground hover:text-sidebar-foreground hover:bg-sidebar-accent/70'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-sidebar-primary' : 'opacity-65'}`} />
                <span className={collapsed ? 'lg:hidden' : ''}>{overviewNav.label}</span>
                {active && <div className={`ml-auto w-1.5 h-1.5 rounded-full bg-sidebar-primary ${collapsed ? 'lg:hidden' : ''}`} />}
              </button>
            );
          })()}

          <div className="pt-2 space-y-1">
            {navGroups.map(group => {
              const GroupIcon = group.icon;
              const isOpen = openGroups[group.id];
              const hasActive = group.items.some(item => item.id === page);
              return (
                <div key={group.id}>
                  <button
                    onClick={() => handleGroupClick(group.id)}
                    aria-expanded={isOpen}
                    title={collapsed ? group.label : undefined}
                    className={`admin-nav-group w-full flex items-center gap-3 px-3 py-2 rounded-full text-[13px] font-medium transition-all duration-200 ${collapsed ? 'lg:justify-center lg:px-0' : ''} ${
                      hasActive
                        ? collapsed ? 'admin-nav-active' : 'text-sidebar-foreground bg-sidebar-accent/80 shadow-xs'
                        : 'text-muted-foreground hover:text-sidebar-foreground hover:bg-sidebar-accent/70'
                    }`}
                  >
                    <GroupIcon className={`w-4 h-4 shrink-0 ${hasActive ? 'text-sidebar-primary' : 'opacity-65'}`} />
                    <span className={collapsed ? 'lg:hidden' : ''}>{group.label}</span>
                    <ChevronDown className={`ml-auto w-3.5 h-3.5 shrink-0 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''} ${collapsed ? 'lg:hidden' : ''}`} />
                  </button>
                  {isOpen && (
                    <div className={`ml-4 pl-3 mt-1 mb-1 border-l border-sidebar-border/80 space-y-0.5 ${collapsed ? 'lg:hidden' : ''}`}>
                      {group.items.map(item => {
                        const ItemIcon = item.icon;
                        const active = page === item.id;
                        return (
                          <button
                            key={item.id}
                            onClick={() => handleNavClick(item.id)}
                            className={`admin-nav-subbutton w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13px] transition-all duration-200 ${
                              active
                                ? 'admin-nav-active font-semibold'
                                : 'text-muted-foreground hover:text-sidebar-foreground hover:bg-sidebar-accent/70'
                            }`}
                          >
                            <ItemIcon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-sidebar-primary' : 'opacity-65'}`} />
                            <span className="truncate">{item.label}</span>
                            {active && <div className="ml-auto w-1.5 h-1.5 rounded-full bg-sidebar-primary shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </nav>

        {/* 使用说明 */}
        <div className={`px-3 pb-2 ${collapsed ? 'lg:px-2' : ''}`}>
          <a
            href="/用户使用说明.html"
            target="_blank"
            rel="noopener noreferrer"
            title={collapsed ? '使用说明' : undefined}
            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-full text-sm text-muted-foreground hover:text-sidebar-foreground hover:bg-sidebar-accent/70 transition-all duration-200 ${collapsed ? 'lg:justify-center lg:px-0' : ''}`}
          >
            <BookOpen className="w-4 h-4 shrink-0 opacity-65" />
            <span className={collapsed ? 'lg:hidden' : ''}>使用说明</span>
          </a>
        </div>

        {/* Logout */}
        <div className={`p-3 border-t border-sidebar-border/60 ${collapsed ? 'lg:px-2' : ''}`}>
          <div className={`admin-sidebar-user px-3 py-2.5 mb-1.5 ${collapsed ? 'lg:px-0' : ''}`}>
            <div className={`flex items-center gap-2.5 ${collapsed ? 'lg:justify-center' : ''}`}>
              <div className="w-8 h-8 rounded-full bg-gradient-to-br from-[#7B7BF9] to-[#5555EA] flex items-center justify-center text-xs font-bold text-white shrink-0 shadow-sm">
                {currentName[0]}
              </div>
              <div className={`min-w-0 ${collapsed ? 'lg:hidden' : ''}`}>
                <div className="text-sm font-semibold truncate">{currentName}</div>
                <div className="text-[11px] text-muted-foreground">Premium admin</div>
              </div>
            </div>
          </div>
          <button
            onClick={onLogout}
            title={collapsed ? '退出登录' : undefined}
            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-full text-sm text-muted-foreground hover:text-red-600 dark:hover:text-red-400 hover:bg-red-500/10 transition-all duration-200 ${collapsed ? 'lg:justify-center lg:px-0' : ''}`}
          >
            <LogOut className="w-4 h-4" />
            <span className={collapsed ? 'lg:hidden' : ''}>退出登录</span>
          </button>
        </div>
      </aside>

      {/* Overlay */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 bg-black/35 backdrop-blur-sm lg:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top bar — 通透玻璃感 */}
        <header className="admin-topbar h-16 bg-card/70 backdrop-blur-xl border-b border-border/50 flex items-center px-4 lg:px-7 gap-3 shrink-0">
          <button onClick={() => setSidebarOpen(true)} className="lg:hidden p-2 rounded-full hover:bg-muted transition-colors duration-200" aria-label="打开导航菜单">
            <Menu className="w-5 h-5 text-muted-foreground" />
          </button>
          <button
            onClick={toggleCollapsed}
            title={collapsed ? '展开导航栏' : '收起导航栏'}
            aria-label={collapsed ? '展开导航栏' : '收起导航栏'}
            className="hidden lg:flex p-2 rounded-lg hover:bg-muted transition-colors duration-200 text-muted-foreground"
          >
            {collapsed ? <PanelLeftOpen className="w-5 h-5" /> : <PanelLeftClose className="w-5 h-5" />}
          </button>
          <div className="flex items-center gap-2.5">
            {currentNav && (
              <div className="w-8 h-8 rounded-xl bg-violetbg flex items-center justify-center">
                <currentNav.icon className="w-4 h-4 text-violetfg" />
              </div>
            )}
            <div>
              <h1 className="font-bold text-foreground text-base leading-tight whitespace-nowrap">{currentNav?.label}</h1>
              <div className="admin-topbar-subtitle text-[11px] text-muted-foreground leading-tight mt-0.5 whitespace-nowrap">星跃跳绳赛事报名系统 · 管理后台</div>
            </div>
          </div>
          <ThemeToggle />
          <Badge variant="outline" className="ml-auto text-[10px] sm:text-[11px] border-violetbg bg-violetbg/70 text-violetfg font-semibold px-2 sm:px-3 py-1 max-w-[130px] sm:max-w-none truncate whitespace-nowrap">
            {activeComp.name}
          </Badge>
        </header>

        {/* 内容区 + 右侧工具栏 */}
        <div className="flex flex-1 min-h-0">
          <main className="flex-1 overflow-auto">
            <div className="p-5 lg:p-7">
              {page === 'overview' && (
                <AdminOverview
                  competitionId={activeComp.id}
                  onNavigate={(p, evName) => {
                    if (evName) setEventFilter(evName);
                    navigateTo(p as AdminPage);
                    setSidebarOpen(false);
                  }}
                />
              )}
              {page === 'events' && <AdminEvents competitionId={activeComp.id} />}
              {page === 'registrations' && <AdminRegistrations competitionId={activeComp.id} eventFilter={eventFilter} />}
              {page === 'personnel' && <AdminPersonnel competitionId={activeComp.id} />}
              {page === 'limits' && <AdminLimits competitionId={activeComp.id} />}
              {page === 'agreements' && <AdminAgreements competitionId={activeComp.id} />}
              {page === 'wechat' && <AdminWechatGroup />}
              {page === 'individual' && <AdminIndividualChannel />}
              {page === 'orderbook' && <AdminOrderBook competitionId={activeComp.id} />}
              {page === 'scorecards' && <AdminScorecards competitionId={activeComp.id} />}
              {page === 'accounts' && <AdminAccounts />}
              {page === 'banners' && <AdminCompetitionBanners comp={activeComp} />}
            </div>
          </main>

          {/* 右侧工具栏：搜索 / 通知 / 二维码 / 审核进度 / 快捷入口 */}
          <aside className="admin-rail shrink-0 flex flex-col gap-4 p-5 overflow-y-auto" aria-label="快捷工具栏">
            {/* 搜索 + 通知 */}
            <div className="relative flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <input
                  value={railSearch}
                  onChange={e => setRailSearch(e.target.value)}
                  onFocus={() => setSearchFocused(true)}
                  onBlur={() => setTimeout(() => setSearchFocused(false), 160)}
                  placeholder="搜索管理功能..."
                  aria-label="搜索管理功能"
                  className="w-full h-10 pl-9 pr-3 rounded-full bg-card/90 border border-border/70 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/25"
                />
                {searchFocused && searchResults.length > 0 && (
                  <div className="absolute z-30 left-0 right-0 top-12 rounded-2xl bg-popover border border-border shadow-lg p-1.5 max-h-72 overflow-y-auto">
                    {searchResults.map(item => {
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.id}
                          onMouseDown={e => e.preventDefault()}
                          onClick={() => { handleNavClick(item.id); setRailSearch(''); }}
                          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs hover:bg-secondary text-left"
                        >
                          <Icon className="w-3.5 h-3.5 text-primary" />
                          <span>{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              <div className="relative">
                <button
                  onClick={() => setNotifOpen(v => !v)}
                  aria-label="消息提醒"
                  className="w-10 h-10 rounded-full bg-card/90 border border-border/70 flex items-center justify-center hover:bg-secondary transition-colors relative"
                >
                  <Bell className="w-4 h-4 text-foreground" />
                  {railStats.pending > 0 && <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-destructive" />}
                </button>
                {notifOpen && (
                  <div className="absolute z-30 right-0 top-12 w-64 rounded-2xl bg-popover border border-border shadow-lg p-3 space-y-1">
                    <div className="text-xs font-semibold text-muted-foreground px-1 pb-1">待办提醒</div>
                    <button onClick={() => handleNavClick('registrations')} className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs hover:bg-secondary text-left">
                      <Clock className="w-3.5 h-3.5 text-warningfg shrink-0" />
                      <span>待审核报名 <b>{railStats.pending}</b> 条</span>
                    </button>
                    <button onClick={() => handleNavClick('agreements')} className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs hover:bg-secondary text-left">
                      <FileCheck2 className="w-3.5 h-3.5 text-violetfg shrink-0" />
                      <span>查看责任书签署情况</span>
                    </button>
                    <button onClick={() => handleNavClick('overview')} className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs hover:bg-secondary text-left">
                      <Sparkles className="w-3.5 h-3.5 text-primary shrink-0" />
                      <span>查看赛事总览与截止状态</span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* 紫罗兰渐变推广卡：赛事专属报名二维码 */}
            <div className="admin-rail-promo p-5 text-white">
              <div className="relative z-10 text-base font-bold leading-snug">赛事专属报名二维码</div>
              <div className="relative z-10 text-[11px] text-white/80 mt-1.5 leading-relaxed">一键生成俱乐部直达链接，方便各参赛单位扫码报名</div>
              <button
                onClick={() => { void openQrDialog(); }}
                className="relative z-10 mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#1A2340] text-white text-xs font-semibold hover:bg-[#111830] transition-colors"
              >
                <QrCode className="w-3.5 h-3.5" />生成二维码
              </button>
            </div>

            {/* 审核进度环卡 */}
            <button onClick={() => handleNavClick('registrations')} className="admin-rail-card p-4 flex items-center gap-3 text-left w-full hover:shadow-card transition-shadow">
              <div className="flex-1 min-w-0">
                <div className="text-sm font-bold text-foreground">报名审核进度</div>
                <div className="text-[11px] text-muted-foreground mt-1">已确认 {railStats.confirmed} / 共 {railStats.total} 条</div>
                <div className="text-[11px] text-violetfg font-medium mt-1.5">点击查看清单 →</div>
              </div>
              <div className="relative w-16 h-16 shrink-0">
                <svg viewBox="0 0 64 64" className="w-16 h-16 -rotate-90">
                  <circle cx="32" cy="32" r={ringRadius} fill="none" stroke="hsl(var(--secondary))" strokeWidth="7" />
                  <circle cx="32" cy="32" r={ringRadius} fill="none" stroke="#5B5BF7" strokeWidth="7" strokeLinecap="round"
                    strokeDasharray={ringCircumference}
                    strokeDashoffset={ringCircumference * (1 - reviewPct / 100)} />
                </svg>
                <div className="absolute inset-0 flex items-center justify-center text-xs font-bold text-foreground">{reviewPct}%</div>
              </div>
            </button>

            {/* 快捷入口列表 */}
            <div>
              <div className="flex items-center justify-between px-1 mb-2">
                <span className="text-sm font-bold text-foreground">快捷入口</span>
                <span className="text-[11px] text-muted-foreground">全部功能</span>
              </div>
              <div className="admin-rail-card divide-y divide-border/60 overflow-hidden">
                {quickActions.map(action => {
                  const Icon = action.icon;
                  return (
                    <button key={action.target} onClick={() => handleNavClick(action.target)} className="admin-rail-action">
                      <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${action.tint}`}>
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-xs font-semibold text-foreground truncate">{action.label}</div>
                        <div className="text-[10px] text-muted-foreground truncate">{action.sub}</div>
                      </div>
                      <ChevronRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-auto text-[10px] text-muted-foreground text-center px-2 leading-relaxed">
              星跃跳绳赛事报名系统<br />数据实时同步 · 安全存储
            </div>
          </aside>
        </div>
      </div>

      {/* 赛事报名二维码弹窗 */}
      <Dialog open={qrOpen} onOpenChange={setQrOpen}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <QrCode className="w-5 h-5 text-primary" />赛事专属报名二维码
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 pt-1">
            <div className="text-xs text-muted-foreground text-center">{activeComp.name}</div>
            <div className="flex justify-center">
              {qrDataUrl ? (
                <img src={qrDataUrl} alt="赛事报名二维码" className="w-56 h-56 rounded-2xl border border-border p-2 bg-white shadow-xs" />
              ) : (
                <div className="w-56 h-56 rounded-2xl bg-secondary animate-pulse" />
              )}
            </div>
            <div className="text-[11px] text-muted-foreground break-all bg-secondary/60 rounded-xl p-2.5">{registrationLink}</div>
            <div className="flex gap-2">
              <Button variant="outline" className="flex-1" onClick={() => { void copyLink(); }}>
                <Copy className="w-4 h-4" />复制链接
              </Button>
              {qrDataUrl && (
                <Button className="flex-1" asChild>
                  <a href={qrDataUrl} download={`报名二维码-${activeComp.name}.png`}>
                    <Download className="w-4 h-4" />下载 PNG
                  </a>
                </Button>
              )}
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-successfg justify-center">
              <CheckCircle2 className="w-3.5 h-3.5" />俱乐部扫码直达本赛事报名页
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
