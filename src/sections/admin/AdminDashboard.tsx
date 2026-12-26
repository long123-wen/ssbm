import { useState } from 'react';
import { LayoutDashboard, Layers, Users, FileText, Shield, LogOut, Menu, RefreshCw, UsersRound, BookOpen, SlidersHorizontal, ClipboardCheck, FileCheck2, MessageCircle, UserRound, ChevronDown, ClipboardList, Settings, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import ThemeToggle from '@/components/ThemeToggle';
import { adminAuth } from '@/lib/store';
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
import type { Competition } from '@/types';
import BrandLogo from '@/components/BrandLogo';

type AdminPage = 'overview' | 'events' | 'registrations' | 'orderbook' | 'scorecards' | 'accounts' | 'personnel' | 'limits' | 'agreements' | 'wechat' | 'individual';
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
      { id: 'wechat', label: '微信群公告', icon: MessageCircle },
      { id: 'accounts', label: '管理员账号', icon: Shield },
    ],
  },
];

const allNavItems: NavItem[] = [overviewNav, ...navGroups.flatMap(group => group.items)];

export default function AdminDashboard({ activeComp, onChangeComp, onLogout }: Props) {
  const [page, setPage] = useState<AdminPage>('overview');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [eventFilter, setEventFilter] = useState<string>('');
  const [openGroups, setOpenGroups] = useState<Record<NavGroupId, boolean>>({
    registration: true,
    roster: false,
    output: false,
    system: false,
  });

  const currentAdmin = adminAuth.getCurrentUser();
  const currentName = currentAdmin?.displayName || '系统管理员';

  const currentNav = allNavItems.find(n => n.id === page);

  const navigateTo = (target: AdminPage) => {
    setPage(target);
    const group = navGroups.find(g => g.items.some(item => item.id === target));
    if (group) setOpenGroups(prev => ({ ...prev, [group.id]: true }));
  };

  const handleNavClick = (target: AdminPage) => {
    navigateTo(target);
    setSidebarOpen(false);
    setEventFilter('');
  };

  return (
    <div className="flex h-screen bg-muted/50 overflow-hidden">
      {/* Sidebar — Premium Dark Panel */}
      <aside className={`
        fixed inset-y-0 left-0 z-50 w-64 bg-sidebar text-sidebar-foreground flex flex-col transition-transform duration-300
        lg:static lg:translate-x-0
        ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}
      `}>
        {/* Logo */}
        <div className="px-5 pt-5 pb-4 border-b border-sidebar-border/50">
          <div className="flex items-center gap-3">
            <BrandLogo size={40} radius={12} className="shrink-0 shadow-glow" />
            <div className="min-w-0">
              <div className="font-bold text-sm leading-tight truncate">{activeComp.name}</div>
              <div className="text-[11px] text-sidebar-foreground/50 mt-0.5 truncate">管理后台</div>
            </div>
          </div>
          <button
            onClick={onChangeComp}
            className="mt-4 w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-sidebar-foreground/50 hover:text-sidebar-foreground hover:bg-sidebar-accent/50 transition-all duration-200 border border-sidebar-border/40"
          >
            <RefreshCw className="w-3 h-3" />切换赛事
          </button>
        </div>

        {/* Nav */}
        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {(() => {
            const Icon = overviewNav.icon;
            const active = page === overviewNav.id;
            return (
              <button
                onClick={() => handleNavClick(overviewNav.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all duration-200 ${
                  active
                    ? 'bg-sidebar-primary/15 text-sidebar-primary shadow-sm'
                    : 'text-sidebar-foreground/55 hover:text-sidebar-foreground hover:bg-sidebar-accent/40'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-sidebar-primary' : 'opacity-60'}`} />
                {overviewNav.label}
                {active && <div className="ml-auto w-1.5 h-1.5 rounded-full bg-sidebar-primary" />}
              </button>
            );
          })()}

          <div className="pt-1 space-y-1">
            {navGroups.map(group => {
              const GroupIcon = group.icon;
              const isOpen = openGroups[group.id];
              const hasActive = group.items.some(item => item.id === page);
              return (
                <div key={group.id}>
                  <button
                    onClick={() => setOpenGroups(prev => ({ ...prev, [group.id]: !prev[group.id] }))}
                    aria-expanded={isOpen}
                    className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-[13px] font-medium transition-all duration-200 ${
                      hasActive
                        ? 'text-sidebar-foreground bg-sidebar-accent/30'
                        : 'text-sidebar-foreground/55 hover:text-sidebar-foreground hover:bg-sidebar-accent/40'
                    }`}
                  >
                    <GroupIcon className={`w-4 h-4 shrink-0 ${hasActive ? 'text-sidebar-primary' : 'opacity-60'}`} />
                    <span>{group.label}</span>
                    <ChevronDown className={`ml-auto w-3.5 h-3.5 shrink-0 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`} />
                  </button>
                  {isOpen && (
                    <div className="ml-4 pl-3 mt-0.5 mb-1 border-l border-sidebar-border/50 space-y-0.5">
                      {group.items.map(item => {
                        const ItemIcon = item.icon;
                        const active = page === item.id;
                        return (
                          <button
                            key={item.id}
                            onClick={() => handleNavClick(item.id)}
                            className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] transition-all duration-200 ${
                              active
                                ? 'bg-sidebar-primary/15 text-sidebar-primary font-medium'
                                : 'text-sidebar-foreground/55 hover:text-sidebar-foreground hover:bg-sidebar-accent/40'
                            }`}
                          >
                            <ItemIcon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-sidebar-primary' : 'opacity-60'}`} />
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
        <div className="px-3 pb-2">
          <a
            href="/用户使用说明.html"
            target="_blank"
            rel="noopener noreferrer"
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm text-sidebar-foreground/50 hover:text-sidebar-foreground hover:bg-sidebar-accent/40 transition-all duration-200"
          >
            <BookOpen className="w-4 h-4 shrink-0 opacity-60" />
            使用说明
          </a>
        </div>

        {/* Logout */}
        <div className="p-3 border-t border-sidebar-border/50">
          <div className="px-3 py-2.5 mb-1.5 rounded-lg bg-sidebar-accent/30">
            <div className="flex items-center gap-2.5">
              <div className="w-7 h-7 rounded-lg bg-sidebar-accent flex items-center justify-center text-xs font-bold text-sidebar-foreground/80 shrink-0">
                {currentName[0]}
              </div>
              <div className="min-w-0">
                <div className="text-sm font-medium truncate">{currentName}</div>
                <div className="text-[11px] text-sidebar-foreground/40">管理员</div>
              </div>
            </div>
          </div>
          <button
            onClick={onLogout}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm text-sidebar-foreground/50 hover:text-red-400 hover:bg-red-500/10 transition-all duration-200"
          >
            <LogOut className="w-4 h-4" />
            退出登录
          </button>
        </div>
      </aside>

      {/* Overlay */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 bg-black/50 backdrop-blur-sm lg:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top bar — Glass Morphism */}
        <header className="h-14 bg-card/70 backdrop-blur-xl border-b border-border/50 flex items-center px-4 lg:px-6 gap-3 shrink-0">
          <button onClick={() => setSidebarOpen(true)} className="lg:hidden p-2 rounded-lg hover:bg-muted transition-colors duration-200">
            <Menu className="w-5 h-5 text-muted-foreground" />
          </button>
          <div className="flex items-center gap-2.5">
            {currentNav && (
              <div className="w-7 h-7 rounded-lg bg-primary/10 flex items-center justify-center">
                <currentNav.icon className="w-3.5 h-3.5 text-primary" />
              </div>
            )}
            <h1 className="font-semibold text-foreground text-sm">{currentNav?.label}</h1>
          </div>
          <ThemeToggle />
          <Badge variant="outline" className="ml-auto text-[11px] border-primary/20 bg-primary/5 text-primary font-medium">
            {activeComp.name}
          </Badge>
        </header>

        {/* Page Content */}
        <main className="flex-1 overflow-auto">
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
        </main>
      </div>
    </div>
  );
}
