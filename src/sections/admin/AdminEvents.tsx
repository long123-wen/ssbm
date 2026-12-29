import { useState, useEffect, useCallback, useMemo, type DragEvent } from 'react';
import { Plus, Edit2, Trash2, ChevronDown, ChevronRight, ArrowUp, ArrowDown, GripVertical, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Separator } from '@/components/ui/separator';
import { Checkbox } from '@/components/ui/checkbox';
import { toast } from 'sonner';
import { eventStore, groupStore } from '@/lib/store';
import {
  PRESET_COMBINED_GROUPS,
  PRESET_EVENTS,
  getEventCategoryTree,
  detectNamingSystem,
  namingSystemLabel,
  type CombinedGroupPreset,
  type PresetEvent,
} from '@/lib/presets';
import { coverageByPreset, findNamingSystemConflicts, planGroupAssignment } from '@/lib/projectGroupConfig';
import type { Event, EventGroup } from '@/types';

type ConfigStep = 'events' | 'groups';
type NamingSystemChoice = 'zh' | 'u' | 'student' | 'student_citizen';
type GroupCategoryKey = 'male' | 'female' | 'mixed' | 'standalone' | 'no_gender' | 'no_age' | 'none';

export default function AdminEvents({ competitionId }: { competitionId: string }) {
  const [events, setEvents] = useState<Event[]>([]);
  const [expandedEvent, setExpandedEvent] = useState<string | null>(null);
  const [groupMap, setGroupMap] = useState<Record<string, EventGroup[]>>({});
  const [movingEvent, setMovingEvent] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);

  // ====== 项目-分组配置统一界面 ======
  const [configOpen, setConfigOpen] = useState(false);
  const [configStep, setConfigStep] = useState<ConfigStep>('events');
  // 第一步：预设项目勾选
  const [selEventPresets, setSelEventPresets] = useState<Record<string, boolean>>({});
  // 第二步：已配置项目多选 + 统一分组预设勾选
  const [selConfigEventIds, setSelConfigEventIds] = useState<string[]>([]);
  const [eventKeyword, setEventKeyword] = useState('');
  const [selGroupPresets, setSelGroupPresets] = useState<Record<string, boolean>>({});
  // 命名体系选择（'zh' 中文 / 'u' U系列 / 'student' 学生组）；赛事已有分组时会被自动锁定
  const [manualNamingSystem, setManualNamingSystem] = useState<NamingSystemChoice>('zh');

  // 展开的类别（项目 / 分组）
  const [expandedEventCats, setExpandedEventCats] = useState<Record<string, boolean>>({});
  const [expandedGroupCats, setExpandedGroupCats] = useState<Record<string, boolean>>({ male: true, female: true, mixed: true, standalone: true, no_gender: true, none: true });

  // 单条编辑表单
  const [evEdit, setEvEdit] = useState<Event | null>(null);
  const [evEditForm, setEvEditForm] = useState({ name: '', code: '', category: '', maxAthletes: 1, minAthletes: 0, orderIndex: 0, description: '' });
  const [grpEdit, setGrpEdit] = useState<EventGroup | null>(null);
  const [grpEditForm, setGrpEditForm] = useState({ name: '', orderIndex: 0 });

  // 保存状态与删除确认
  const [savingEvents, setSavingEvents] = useState(false);
  const [savingGroups, setSavingGroups] = useState(false);
  const [deleteEventId, setDeleteEventId] = useState<string | null>(null);
  const [deleteGroupId, setDeleteGroupId] = useState<string | null>(null);

  const loadCompetitionData = useCallback(() => {
    if (!competitionId) return Promise.resolve();
    return eventStore.getByCompetition(competitionId).then(evs => {
      const sorted = [...evs].sort((a, b) => a.orderIndex - b.orderIndex);
      setEvents(sorted);
      const gm: Record<string, EventGroup[]> = {};
      const groupPromises = sorted.map(e =>
        groupStore.getByEvent(e.id).then(grps => {
          gm[e.id] = [...grps].sort((a, b) => a.orderIndex - b.orderIndex);
        })
      );
      return Promise.all(groupPromises).then(() => setGroupMap(gm));
    });
  }, [competitionId]);

  useEffect(() => {
    loadCompetitionData();
  }, [loadCompetitionData, configOpen]);

  useEffect(() => {
    setSelConfigEventIds([]);
    setSelEventPresets({});
    setSelGroupPresets({});
    setExpandedEvent(null);
  }, [competitionId]);

  const loadGroups = useCallback(() => {
    const gm: Record<string, EventGroup[]> = {};
    const groupPromises = events.map(e =>
      groupStore.getByEvent(e.id).then(grps => {
        gm[e.id] = [...grps].sort((a, b) => a.orderIndex - b.orderIndex);
      })
    );
    return Promise.all(groupPromises).then(() => setGroupMap(gm));
  }, [events]);

  // ====== 统一配置入口 ======
  const openConfigDialog = (step: ConfigStep, preselectEventIds?: string[]) => {
    setConfigStep(step);
    if (preselectEventIds) setSelConfigEventIds(preselectEventIds);
    setSelEventPresets({});
    setSelGroupPresets({});
    setEventKeyword('');
    setConfigOpen(true);
  };

  // ====== 事件操作 ======
  const openEvEditDialog = (ev: Event) => {
    setEvEdit(ev);
    setEvEditForm({
      name: ev.name,
      code: ev.code,
      category: ev.category,
      maxAthletes: ev.maxAthletes,
      minAthletes: ev.minAthletes || 0,
      orderIndex: ev.orderIndex,
      description: ev.description || '',
    });
  };

  const saveEventEdit = async () => {
    if (!evEditForm.name || !evEdit) return;
    try {
      await eventStore.update(evEdit.id, evEditForm);
      setEvEdit(null);
      await loadCompetitionData();
      toast.success('项目已更新');
    } catch (err: any) {
      toast.error('保存失败：' + (err?.message || '未知错误'));
    }
  };

  // 手动调整项目出场顺序：把 from 位置的项目移到 to 位置（按钮/拖拽共用），order_index 重排为连续值
  const reorderEvent = async (from: number, to: number) => {
    if (from === to || from < 0 || to < 0 || from >= events.length || to >= events.length || movingEvent) return;
    const next = [...events];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    const normalized = next.map((ev, i) => ({ ...ev, orderIndex: i }));
    setMovingEvent(true);
    try {
      await Promise.all(normalized.map((ev) => eventStore.update(ev.id, { orderIndex: ev.orderIndex })));
      setEvents(normalized);
      toast.success('项目顺序已调整，请到「出场顺序」页重新生成以生效');
    } catch (err: any) {
      toast.error('排序失败：' + (err?.message || '未知错误'));
    } finally {
      setMovingEvent(false);
    }
  };
  const moveEvent = (index: number, direction: -1 | 1) => reorderEvent(index, index + direction);

  // 批量添加预设项目（第一步），完成后直接进入第二步分组配置
  const savePresetEvents = async () => {
    const selectedIds = Object.entries(selEventPresets)
      .filter(([, v]) => v)
      .map(([k]) => k);
    if (selectedIds.length === 0 || !competitionId) return;

    const selectedEvents = PRESET_EVENTS.filter(ev =>
      selectedIds.includes(ev.id) && !alreadyAddedEventCodes.has(ev.code)
    );
    if (selectedEvents.length === 0) {
      toast('所选项目均已添加，无需重复添加');
      return;
    }

    setSavingEvents(true);
    try {
      let orderIndex = events.length;
      for (const pe of selectedEvents) {
        await eventStore.create({
          competitionId: competitionId,
          name: pe.name,
          code: pe.code,
          category: pe.category,
          description: pe.description || pe.note || '',
          maxAthletes: pe.maxAthletes,
          minAthletes: pe.minAthletes || 0,
          isIndividual: pe.isIndividual,
          orderIndex: orderIndex++,
        });
      }
      setSelEventPresets({});
      await loadCompetitionData();
      setConfigStep('groups');
      toast.success(`成功添加 ${selectedEvents.length} 个项目，请继续为项目配置分组`);
    } catch (err: any) {
      toast.error('添加失败：' + (err?.message || '未知错误'));
    } finally {
      setSavingEvents(false);
    }
  };

  const deleteEvent = (id: string) => setDeleteEventId(id);
  const confirmDeleteEvent = async () => {
    if (!deleteEventId) return;
    try {
      const grps = await groupStore.getByEvent(deleteEventId);
      for (const g of grps) await groupStore.delete(g.id);
      await eventStore.delete(deleteEventId);
      setSelConfigEventIds(prev => prev.filter(id => id !== deleteEventId));
      await loadCompetitionData();
      toast.success('项目已删除');
    } catch (err: any) {
      toast.error('删除失败：' + (err?.message || '未知错误'));
    }
    setDeleteEventId(null);
  };

  // ====== 分组操作 ======
  const openGrpEditDialog = (grp: EventGroup) => {
    setGrpEdit(grp);
    setGrpEditForm({ name: grp.name, orderIndex: grp.orderIndex });
  };

  const saveGroupEdit = async () => {
    if (!grpEditForm.name || !grpEdit) return;
    try {
      await groupStore.update(grpEdit.id, {
        name: grpEditForm.name,
        orderIndex: grpEditForm.orderIndex,
      });
      setGrpEdit(null);
      await loadGroups();
      toast.success('分组已更新');
    } catch (err: any) {
      toast.error('保存失败：' + (err?.message || '未知错误'));
    }
  };

  /** 统一为所有勾选的项目批量配置选中的预设分组（逐项目去重） */
  const applyGroupsToSelectedEvents = async () => {
    const selectedIds = Object.entries(selGroupPresets)
      .filter(([, v]) => v)
      .map(([k]) => k);
    if (selConfigEventIds.length === 0 || selectedIds.length === 0) return;

    const selected = visibleCombinedGroups.filter(g => selectedIds.includes(g.id));
    const conflicting = findNamingSystemConflicts(selected, activeNamingSystem);
    if (conflicting.length > 0) {
      toast.error(`命名体系冲突：不能同时添加「${conflicting[0].name}」等另一套体系的分组`);
      return;
    }

    const existingNamesByEvent: Record<string, string[]> = {};
    for (const evId of selConfigEventIds) {
      existingNamesByEvent[evId] = (groupMap[evId] || []).map(g => g.name);
    }
    const plan = planGroupAssignment(selConfigEventIds, selected, existingNamesByEvent);
    if (plan.tasks.length === 0) {
      toast('所选项目均已配置这些分组，无需重复添加');
      return;
    }

    setSavingGroups(true);
    try {
      for (const task of plan.tasks) {
        await groupStore.create({
          eventId: task.eventId,
          name: task.preset.name,
          type: task.preset.type,
          gender: task.preset.gender,
          ageMin: task.preset.ageMin,
          ageMax: task.preset.ageMax,
          currentCount: 0,
          orderIndex: task.orderIndex,
        });
      }
      const firstEventId = selConfigEventIds[0];
      setConfigOpen(false);
      setExpandedEvent(firstEventId || null);
      await loadCompetitionData();
      toast.success(
        `已为 ${plan.eventCount} 个项目统一配置分组：新增 ${plan.tasks.length} 组` +
        (plan.skippedCount > 0 ? `，跳过已存在 ${plan.skippedCount} 组` : '')
      );
    } catch (err: any) {
      await loadGroups();
      toast.error('添加失败：' + (err?.message || '未知错误'));
    } finally {
      setSavingGroups(false);
    }
  };

  const deleteGroup = (id: string) => setDeleteGroupId(id);
  const confirmDeleteGroup = async () => {
    if (!deleteGroupId) return;
    try {
      await groupStore.delete(deleteGroupId);
      await loadGroups();
      toast.success('分组已删除');
    } catch (err: any) {
      toast.error('删除失败：' + (err?.message || '未知错误'));
    }
    setDeleteGroupId(null);
  };

  // ====== 勾选辅助函数 ======
  const toggleEventPreset = (id: string) => {
    setSelEventPresets(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const selectAllInCategory = (evts: PresetEvent[]) => {
    setSelEventPresets(prev => {
      const next = { ...prev };
      const available = evts.filter(ev => !alreadyAddedEventCodes.has(ev.code));
      const allSelected = available.every(ev => prev[ev.id]);
      for (const ev of available) next[ev.id] = !allSelected;
      return next;
    });
  };

  const toggleConfigEvent = (id: string) => {
    setSelConfigEventIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };

  const selectAllConfigEvents = () => {
    setSelConfigEventIds(filteredConfigEvents.map(ev => ev.id));
  };

  const toggleGroupPreset = (id: string) => {
    setSelGroupPresets(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const selectAllGroupsInCategory = (category: GroupCategoryKey) => {
    setSelGroupPresets(prev => {
      const next = { ...prev };
      const groups = groupCategories.find(c => c.key === category)?.groups || [];
      const available = groups.filter(g => !isGroupFullyAdded(g.id));
      const allSelected = available.every(g => prev[g.id]);
      for (const g of available) next[g.id] = !allSelected;
      return next;
    });
  };

  // ====== 派生数据 ======
  const selectedEventCount = Object.values(selEventPresets).filter(Boolean).length;

  // 命名体系互斥：同一场比赛只能用一套（中文 / U 系列 / 学生组 / 学生市民组）
  const allGroupNamesInComp = useMemo(
    () => Object.values(groupMap).flat().map(g => g.name),
    [groupMap],
  );
  const lockedNamingSystem = useMemo(
    () => detectNamingSystem(allGroupNamesInComp),
    [allGroupNamesInComp],
  );
  const activeNamingSystem = lockedNamingSystem || manualNamingSystem;
  const visibleCombinedGroups = useMemo(
    () => PRESET_COMBINED_GROUPS.filter(
      g => g.namingSystem === 'common' || g.namingSystem === activeNamingSystem,
    ),
    [activeNamingSystem],
  );

  const alreadyAddedEventCodes = useMemo(() => new Set(events.map(e => e.code)), [events]);
  const availableEvents = PRESET_EVENTS.filter(ev => !alreadyAddedEventCodes.has(ev.code));
  const alreadyAddedEventCount = PRESET_EVENTS.length - availableEvents.length;

  const existingNamesByEvent = useMemo(() => {
    const map: Record<string, string[]> = {};
    for (const [eventId, groups] of Object.entries(groupMap)) {
      map[eventId] = groups.map(g => g.name);
    }
    return map;
  }, [groupMap]);

  // 每个预设分组在已选项目中的覆盖数
  const groupCoverage = useMemo(
    () => coverageByPreset(selConfigEventIds, visibleCombinedGroups, existingNamesByEvent),
    [selConfigEventIds, visibleCombinedGroups, existingNamesByEvent],
  );
  const isGroupFullyAdded = (groupId: string) =>
    selConfigEventIds.length > 0 && groupCoverage[groupId] === selConfigEventIds.length;
  const effectiveSelectedGroupCount = Object.entries(selGroupPresets)
    .filter(([id, checked]) => checked && !isGroupFullyAdded(id)).length;

  const filteredConfigEvents = events.filter(ev => {
    const kw = eventKeyword.trim().toLowerCase();
    if (!kw) return true;
    return (ev.name || '').toLowerCase().includes(kw)
      || (ev.code || '').toLowerCase().includes(kw)
      || (ev.category || '').toLowerCase().includes(kw);
  });

  const groupCategories = [
    { key: 'male' as const, label: '男子组', groups: visibleCombinedGroups.filter(g => g.gender === 'male' && g.displayCategory !== 'no_age') },
    { key: 'female' as const, label: '女子组', groups: visibleCombinedGroups.filter(g => g.gender === 'female' && g.displayCategory !== 'no_age') },
    { key: 'mixed' as const, label: '混合组', groups: visibleCombinedGroups.filter(g => g.gender === 'mixed' && g.displayCategory !== 'no_age'), subtitle: '男女混合' },
    { key: 'no_age' as const, label: '不限年龄组', groups: visibleCombinedGroups.filter(g => g.displayCategory === 'no_age'), subtitle: '只按性别，不限年龄' },
    { key: 'standalone' as const, label: '亲子组', groups: visibleCombinedGroups.filter(g => g.isStandalone && g.id !== 'comb_none' && g.displayCategory !== 'no_gender' && g.displayCategory !== 'no_age'), subtitle: '不区分性别' },
    { key: 'no_gender' as const, label: '不限性别组', groups: visibleCombinedGroups.filter(g => g.displayCategory === 'no_gender'), subtitle: '长绳项目分组' },
    { key: 'none' as const, label: '不分组别', groups: visibleCombinedGroups.filter(g => g.id === 'comb_none'), subtitle: '不区分年龄和性别' },
  ].filter(cat => cat.groups.length > 0);

  return (
    <div className="p-6">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h2 className="text-xl font-bold text-foreground">项目 & 分组管理</h2>
          <p className="text-muted-foreground text-sm mt-0.5">先配置项目，再多选已配置项目统一配置分组</p>
        </div>
      </div>

      {competitionId && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <span className="text-sm font-semibold text-foreground">竞赛项目</span>
              <span className="text-xs text-muted-foreground ml-2">{events.length} 项</span>
              <p className="text-xs text-muted-foreground mt-0.5">拖拽卡片或用 ↑ ↓ 调整项目顺序（即出场顺序）；改后请到「出场顺序」页重新生成</p>
            </div>
            <Button size="sm" onClick={() => openConfigDialog('events')} className="bg-primary hover:bg-primary text-primary-foreground gap-1.5">
              <Plus className="w-3.5 h-3.5" />项目-分组配置
            </Button>
          </div>

          {events.length === 0 ? (
            <div className="text-center py-12 text-muted-foreground bg-card rounded-xl border border-dashed border-border">
              暂无项目，点击「项目-分组配置」开始配置
            </div>
          ) : (
            events.map((ev, idx) => (
              <EventListCard
                key={ev.id}
                event={ev}
                groups={groupMap[ev.id] || []}
                expanded={expandedEvent === ev.id}
                index={idx}
                total={events.length}
                onMove={moveEvent}
                moving={movingEvent}
                dragging={dragIndex === idx}
                isDropTarget={overIndex === idx && dragIndex !== idx}
                onDragStart={() => setDragIndex(idx)}
                onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (overIndex !== idx) setOverIndex(idx); }}
                onDragLeave={() => { if (overIndex === idx) setOverIndex(null); }}
                onDrop={() => { if (dragIndex !== null && dragIndex !== idx) reorderEvent(dragIndex, idx); setDragIndex(null); setOverIndex(null); }}
                onDragEnd={() => { setDragIndex(null); setOverIndex(null); }}
                onToggleExpand={() => setExpandedEvent(prev => prev === ev.id ? null : ev.id)}
                onAddGroups={() => openConfigDialog('groups', [ev.id])}
                onEditEvent={() => openEvEditDialog(ev)}
                onDeleteEvent={() => deleteEvent(ev.id)}
                onEditGroup={openGrpEditDialog}
                onDeleteGroup={deleteGroup}
              />
            ))
          )}
        </div>
      )}

      {/* ====================== 项目-分组配置统一界面 ====================== */}
      <ProjectGroupConfigDialog
        open={configOpen}
        onOpenChange={setConfigOpen}
        step={configStep}
        onStepChange={setConfigStep}
        events={events}
        groupMap={groupMap}
        selEventPresets={selEventPresets}
        onToggleEventPreset={toggleEventPreset}
        onSelectAllEventPresets={selectAllInCategory}
        expandedEventCats={expandedEventCats}
        onToggleEventCat={(catKey) => setExpandedEventCats(prev => ({ ...prev, [catKey]: prev[catKey] === false ? true : false }))}
        selectedEventPresetCount={selectedEventCount}
        alreadyAddedEventCount={alreadyAddedEventCount}
        alreadyAddedEventCodes={alreadyAddedEventCodes}
        savingEvents={savingEvents}
        onSavePresetEvents={savePresetEvents}
        selConfigEventIds={selConfigEventIds}
        onToggleConfigEvent={toggleConfigEvent}
        onSelectAllConfigEvents={selectAllConfigEvents}
        onClearConfigEvents={() => setSelConfigEventIds([])}
        eventKeyword={eventKeyword}
        onEventKeywordChange={setEventKeyword}
        filteredConfigEvents={filteredConfigEvents}
        groupCategories={groupCategories}
        selGroupPresets={selGroupPresets}
        onToggleGroupPreset={toggleGroupPreset}
        onSelectAllGroupsInCategory={selectAllGroupsInCategory}
        expandedGroupCats={expandedGroupCats}
        onToggleGroupCat={(catKey) => setExpandedGroupCats(prev => ({ ...prev, [catKey]: prev[catKey] === false ? true : false }))}
        groupCoverage={groupCoverage}
        isGroupFullyAdded={isGroupFullyAdded}
        effectiveSelectedGroupCount={effectiveSelectedGroupCount}
        activeNamingSystem={activeNamingSystem}
        lockedNamingSystem={lockedNamingSystem}
        onChangeNamingSystem={(sys) => { setManualNamingSystem(sys); setSelGroupPresets({}); }}
        savingGroups={savingGroups}
        onApplyGroups={applyGroupsToSelectedEvents}
      />

      {/* 单条项目编辑 */}
      <EventEditDialog
        editTarget={evEdit}
        editForm={evEditForm}
        onEditFormChange={setEvEditForm}
        onSave={saveEventEdit}
        onCancel={() => setEvEdit(null)}
      />

      {/* 单条分组编辑 */}
      <GroupEditDialog
        editTarget={grpEdit}
        editForm={grpEditForm}
        onEditFormChange={setGrpEditForm}
        onSave={saveGroupEdit}
        onCancel={() => setGrpEdit(null)}
      />

      <DeleteEventDialog
        open={!!deleteEventId}
        onOpenChange={() => setDeleteEventId(null)}
        onConfirm={confirmDeleteEvent}
      />

      <DeleteGroupDialog
        open={!!deleteGroupId}
        onOpenChange={() => setDeleteGroupId(null)}
        onConfirm={confirmDeleteGroup}
      />
    </div>
  );
}

// ============================================================================
// 子组件（按职责拆分；同文件内联以保留 AdminPersonnel 风格的内聚性）
// ============================================================================

interface EventListCardProps {
  event: Event;
  groups: EventGroup[];
  expanded: boolean;
  index: number;
  total: number;
  onMove: (index: number, direction: -1 | 1) => void;
  moving: boolean;
  dragging: boolean;
  isDropTarget: boolean;
  onDragStart: () => void;
  onDragOver: (e: DragEvent) => void;
  onDragLeave: () => void;
  onDrop: () => void;
  onDragEnd: () => void;
  onToggleExpand: () => void;
  onAddGroups: () => void;
  onEditEvent: () => void;
  onDeleteEvent: () => void;
  onEditGroup: (group: EventGroup) => void;
  onDeleteGroup: (groupId: string) => void;
}

function EventListCard({
  event, groups, expanded, index, total, onMove, moving,
  dragging, isDropTarget, onDragStart, onDragOver, onDragLeave, onDrop, onDragEnd,
  onToggleExpand, onAddGroups, onEditEvent, onDeleteEvent,
  onEditGroup, onDeleteGroup,
}: EventListCardProps) {
  return (
    <Card
      draggable={!moving}
      onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(index)); onDragStart(); }}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={(e) => { e.preventDefault(); onDrop(); }}
      onDragEnd={onDragEnd}
      className={`bg-card border-0 shadow-sm transition-opacity ${dragging ? 'opacity-40' : ''} ${isDropTarget ? 'ring-2 ring-primary' : ''}`}
    >
      <CardHeader className="py-0">
        <div className="flex items-center gap-3 py-3.5">
          <div className="flex items-center gap-1 shrink-0">
            <span title="拖拽调整顺序"><GripVertical className="w-4 h-4 text-muted-foreground cursor-grab active:cursor-grabbing" /></span>
            <div className="w-8 h-8 rounded-lg bg-primary/5 flex items-center justify-center text-primary font-bold text-sm">
              {event.orderIndex + 1}
            </div>
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-semibold text-foreground">{event.name}</span>
              <Badge variant="outline" className="text-xs text-muted-foreground">{event.code}</Badge>
              <Badge className="text-xs bg-primary/5 text-primary border-0">{event.category}</Badge>
              {event.description && <span className="text-xs text-muted-foreground">({event.description})</span>}
            </div>
            <div className="text-xs text-muted-foreground mt-0.5">
              {groups.length} 个分组
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="flex flex-col gap-0.5">
              <button
                type="button"
                onClick={() => onMove(index, -1)}
                disabled={index === 0 || moving}
                title="上移（提前出场）"
                className="w-7 h-6 flex items-center justify-center rounded border border-border text-muted-foreground hover:bg-primary/5 hover:text-primary hover:border-primary/40 disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-muted-foreground"
              >
                <ArrowUp className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onMove(index, 1)}
                disabled={index === total - 1 || moving}
                title="下移（延后出场）"
                className="w-7 h-6 flex items-center justify-center rounded border border-border text-muted-foreground hover:bg-primary/5 hover:text-primary hover:border-primary/40 disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-muted-foreground"
              >
                <ArrowDown className="w-3.5 h-3.5" />
              </button>
            </div>
            <Button size="sm" variant="ghost" onClick={onAddGroups} className="text-xs gap-1 text-primary hover:text-primary hover:bg-primary/5">
              <Plus className="w-3.5 h-3.5" />配置分组
            </Button>
            <Button size="sm" variant="ghost" onClick={onEditEvent} className="text-muted-foreground hover:text-foreground">
              <Edit2 className="w-3.5 h-3.5" />
            </Button>
            <Button size="sm" variant="ghost" onClick={onDeleteEvent} className="text-red-400 hover:text-dangerfg hover:bg-dangerbg">
              <Trash2 className="w-3.5 h-3.5" />
            </Button>
            <Button size="sm" variant="ghost" onClick={onToggleExpand}>
              {expanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            </Button>
          </div>
        </div>
      </CardHeader>

      {expanded && (
        <CardContent className="pt-0 pb-3 px-4">
          <Separator className="mb-3" />
          {groups.length === 0 ? (
            <div className="text-center py-4 text-muted-foreground text-sm">
              暂无分组，点击「配置分组」快速添加
            </div>
          ) : (
            <GroupGridCard groups={groups} onEditGroup={onEditGroup} onDeleteGroup={onDeleteGroup} />
          )}
        </CardContent>
      )}
    </Card>
  );
}

function GroupGridCard({ groups, onEditGroup, onDeleteGroup }: {
  groups: EventGroup[];
  onEditGroup: (group: EventGroup) => void;
  onDeleteGroup: (groupId: string) => void;
}) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
      {groups.map(g => (
        <div key={g.id} className="flex items-center gap-2 bg-muted rounded-lg px-3 py-2.5">
          <div className={`w-2 h-2 rounded-full shrink-0 ${g.gender === 'male' ? 'bg-primary' : g.gender === 'female' ? 'bg-pink-400' : g.type === 'age' ? 'bg-amber-400' : 'bg-purple-400'}`} />
          <div className="flex-1 min-w-0">
            <div className="text-sm font-medium text-foreground truncate">{g.name}</div>
          </div>
          <div className="flex gap-1">
            <button onClick={() => onEditGroup(g)} className="p-1 text-muted-foreground hover:text-muted-foreground">
              <Edit2 className="w-3 h-3" />
            </button>
            <button onClick={() => onDeleteGroup(g.id)} className="p-1 text-muted-foreground hover:text-red-500">
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

// ============================================================================
// 项目-分组配置统一对话框（两步：① 项目配置 → ② 分组配置）
// ============================================================================
interface ProjectGroupConfigDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  step: ConfigStep;
  onStepChange: (step: ConfigStep) => void;
  events: Event[];
  groupMap: Record<string, EventGroup[]>;
  // 第一步
  selEventPresets: Record<string, boolean>;
  onToggleEventPreset: (id: string) => void;
  onSelectAllEventPresets: (evts: PresetEvent[]) => void;
  expandedEventCats: Record<string, boolean>;
  onToggleEventCat: (catKey: string) => void;
  selectedEventPresetCount: number;
  alreadyAddedEventCount: number;
  alreadyAddedEventCodes: Set<string>;
  savingEvents: boolean;
  onSavePresetEvents: () => void;
  // 第二步
  selConfigEventIds: string[];
  onToggleConfigEvent: (id: string) => void;
  onSelectAllConfigEvents: () => void;
  onClearConfigEvents: () => void;
  eventKeyword: string;
  onEventKeywordChange: (kw: string) => void;
  filteredConfigEvents: Event[];
  groupCategories: Array<{ key: GroupCategoryKey; label: string; subtitle?: string; groups: CombinedGroupPreset[] }>;
  selGroupPresets: Record<string, boolean>;
  onToggleGroupPreset: (id: string) => void;
  onSelectAllGroupsInCategory: (category: GroupCategoryKey) => void;
  expandedGroupCats: Record<string, boolean>;
  onToggleGroupCat: (catKey: string) => void;
  groupCoverage: Record<string, number>;
  isGroupFullyAdded: (groupId: string) => boolean;
  effectiveSelectedGroupCount: number;
  activeNamingSystem: 'zh' | 'u' | 'student' | 'student_citizen' | null;
  lockedNamingSystem: 'zh' | 'u' | 'student' | 'student_citizen' | null;
  onChangeNamingSystem: (sys: NamingSystemChoice) => void;
  savingGroups: boolean;
  onApplyGroups: () => void;
}

function ProjectGroupConfigDialog({
  open, onOpenChange, step, onStepChange,
  events, groupMap,
  selEventPresets, onToggleEventPreset, onSelectAllEventPresets,
  expandedEventCats, onToggleEventCat,
  selectedEventPresetCount, alreadyAddedEventCount, alreadyAddedEventCodes,
  savingEvents, onSavePresetEvents,
  selConfigEventIds, onToggleConfigEvent, onSelectAllConfigEvents, onClearConfigEvents,
  eventKeyword, onEventKeywordChange, filteredConfigEvents,
  groupCategories, selGroupPresets, onToggleGroupPreset, onSelectAllGroupsInCategory,
  expandedGroupCats, onToggleGroupCat, groupCoverage, isGroupFullyAdded,
  effectiveSelectedGroupCount, activeNamingSystem, lockedNamingSystem,
  onChangeNamingSystem, savingGroups, onApplyGroups,
}: ProjectGroupConfigDialogProps) {
  const eventTree = getEventCategoryTree();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-5xl sm:max-w-5xl max-h-[90vh] flex flex-col overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle>项目-分组配置</DialogTitle>
          <p className="text-sm text-muted-foreground mt-1">先在「项目配置」添加竞赛项目，再到「分组配置」多选已配置项目统一分配分组</p>
          <div className="flex items-center gap-2 mt-3">
            {([
              { key: 'events' as const, num: '1', label: '项目配置', hint: `${events.length} 项已配置` },
              { key: 'groups' as const, num: '2', label: '分组配置', hint: selConfigEventIds.length ? `已选 ${selConfigEventIds.length} 项` : '多选项目统一配置' },
            ]).map((tab, i) => {
              const active = step === tab.key;
              return (
                <div key={tab.key} className="flex items-center gap-2">
                  {i > 0 && <ChevronRight className="w-4 h-4 text-muted-foreground" />}
                  <button
                    type="button"
                    onClick={() => onStepChange(tab.key)}
                    className={`flex items-center gap-2 px-3 py-1.5 rounded-full border text-xs transition-colors ${
                      active ? 'bg-primary text-primary-foreground border-primary' : 'bg-card text-muted-foreground border-border hover:border-primary'
                    }`}
                  >
                    <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold ${active ? 'bg-primary-foreground/20' : 'bg-muted'}`}>{tab.num}</span>
                    <span className="font-semibold">{tab.label}</span>
                    <span className={active ? 'opacity-80' : 'text-muted-foreground'}>{tab.hint}</span>
                  </button>
                </div>
              );
            })}
          </div>
        </DialogHeader>

        {step === 'events' ? (
          <>
            <div className="shrink-0 text-xs text-muted-foreground mt-2">
              已选中 <span className="font-semibold text-primary">{selectedEventPresetCount}</span> 项
              {alreadyAddedEventCount > 0 && <span className="ml-1">（已添加 {alreadyAddedEventCount} 项）</span>}
              ，添加后点「下一步：分组配置」继续
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto pr-2 mt-2">
              <div className="space-y-3 py-1">
                {Object.entries(eventTree).map(([category, subCats]) => {
                  const catEvents = Object.values(subCats).flat();
                  const catAvailable = catEvents.filter(ev => !alreadyAddedEventCodes.has(ev.code));
                  const catSelected = catAvailable.filter(ev => selEventPresets[ev.id]).length;
                  const catAdded = catEvents.length - catAvailable.length;
                  const catKey = `cat_${category}`;
                  const isExpanded = expandedEventCats[catKey] !== false;

                  return (
                    <div key={category} className="border border-border rounded-xl overflow-hidden">
                      <button
                        type="button"
                        className="w-full flex items-center gap-2 px-4 py-3 bg-muted hover:bg-muted transition-colors text-left"
                        onClick={() => onToggleEventCat(catKey)}
                      >
                        {isExpanded ? <ChevronDown className="w-4 h-4 text-muted-foreground" /> : <ChevronRight className="w-4 h-4 text-muted-foreground" />}
                        <span className="font-semibold text-foreground">{category}</span>
                        <Badge className="text-xs bg-primary/5 text-primary border-0 ml-auto">{catSelected}/{catAvailable.length}</Badge>
                        {catAdded > 0 && <Badge className="text-xs bg-muted text-muted-foreground border-0">已添加 {catAdded}</Badge>}
                      </button>

                      {isExpanded && (
                        <div className="px-4 py-3 space-y-3">
                          {Object.entries(subCats).map(([subName, evts]) => {
                            const subAvailable = evts.filter(ev => !alreadyAddedEventCodes.has(ev.code));
                            const subAdded = evts.length - subAvailable.length;
                            return (
                              <div key={subName}>
                                <div className="flex items-center justify-between mb-2">
                                  <span className="text-sm font-medium text-muted-foreground">{subName}</span>
                                  <div className="flex items-center gap-1.5">
                                    {subAvailable.length > 0 && (
                                      <button
                                        type="button"
                                        className="text-xs text-primary hover:text-primary"
                                        onClick={() => onSelectAllEventPresets(subAvailable)}
                                      >
                                        {subAvailable.every(ev => selEventPresets[ev.id]) ? '取消全选' : '全选'}
                                      </button>
                                    )}
                                    {subAdded > 0 && <span className="text-xs text-muted-foreground">已添加 {subAdded}</span>}
                                  </div>
                                </div>
                                <div className="grid grid-cols-2 gap-1.5">
                                  {evts.map(ev => {
                                    const isAdded = alreadyAddedEventCodes.has(ev.code);
                                    return (
                                      <label
                                        key={ev.id}
                                        className={`flex items-start gap-2 px-2.5 py-2 rounded-lg transition-colors
                                          ${isAdded ? 'bg-muted border border-border cursor-not-allowed opacity-60' :
                                            selEventPresets[ev.id] ? 'bg-primary/5 border border-primary/25 cursor-pointer' : 'hover:bg-muted border border-transparent cursor-pointer'}`}
                                      >
                                        <Checkbox
                                          checked={isAdded ? true : (selEventPresets[ev.id] || false)}
                                          disabled={isAdded}
                                          onCheckedChange={isAdded ? undefined : () => onToggleEventPreset(ev.id)}
                                          className="mt-0.5 shrink-0"
                                        />
                                        <div className="min-w-0">
                                          <div className="flex items-center gap-1.5">
                                            <span className="text-sm text-foreground truncate">{ev.name}</span>
                                            {isAdded && <Badge className="text-[10px] bg-successbg text-successfg border-successbg shrink-0">已添加</Badge>}
                                          </div>
                                          <div className="flex items-center gap-1.5 mt-0.5">
                                            <code className="text-[10px] bg-muted px-1 rounded text-muted-foreground">{ev.code}</code>
                                            <span className="text-[10px] text-muted-foreground">{ev.minAthletes ? `${ev.minAthletes}-${ev.maxAthletes}人` : `${ev.maxAthletes}人`}</span>
                                            {ev.note && <span className="text-[10px] text-amber-500">{ev.note}</span>}
                                            {ev.description && <span className="text-[10px] text-muted-foreground">({ev.description})</span>}
                                          </div>
                                        </div>
                                      </label>
                                    );
                                  })}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
            <DialogFooter className="shrink-0 mt-2">
              <Button variant="outline" onClick={() => onOpenChange(false)}>关闭</Button>
              {selectedEventPresetCount > 0 && (
                <Button onClick={onSavePresetEvents} disabled={savingEvents} className="bg-primary hover:bg-primary text-primary-foreground">
                  {savingEvents ? '添加中...' : `添加选中项目（${selectedEventPresetCount}）并继续`}
                </Button>
              )}
              <Button variant="secondary" onClick={() => onStepChange('groups')} disabled={events.length === 0}>
                下一步：分组配置（{events.length} 项已配置） →
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4 mt-3 overflow-hidden">
              {/* 左栏：已配置项目多选 */}
              <div className="lg:col-span-4 flex flex-col min-h-0 border border-border rounded-xl overflow-hidden">
                <div className="px-3 py-2.5 bg-muted border-b border-border shrink-0">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-foreground">已配置项目（可多选）</span>
                    <span className="text-xs text-primary font-semibold">已选 {selConfigEventIds.length}/{events.length}</span>
                  </div>
                  <div className="flex items-center gap-2 mt-2">
                    <div className="relative flex-1">
                      <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <Input className="h-8 pl-8 text-xs" placeholder="搜索项目名 / 编码" value={eventKeyword} onChange={e => onEventKeywordChange(e.target.value)} />
                    </div>
                    <button type="button" className="text-xs text-primary hover:text-primary whitespace-nowrap" onClick={onSelectAllConfigEvents}>全选</button>
                    <button type="button" className="text-xs text-muted-foreground hover:text-foreground whitespace-nowrap" onClick={onClearConfigEvents}>清空</button>
                  </div>
                </div>
                <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1.5">
                  {events.length === 0 ? (
                    <div className="text-center py-8 text-xs text-muted-foreground">暂无已配置项目，请先到「项目配置」添加</div>
                  ) : filteredConfigEvents.length === 0 ? (
                    <div className="text-center py-8 text-xs text-muted-foreground">没有匹配的项目</div>
                  ) : filteredConfigEvents.map(ev => {
                    const checked = selConfigEventIds.includes(ev.id);
                    return (
                      <label
                        key={ev.id}
                        className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border cursor-pointer transition-colors ${
                          checked ? 'bg-primary/5 border-primary/30' : 'bg-card border-transparent hover:bg-muted'
                        }`}
                      >
                        <Checkbox checked={checked} onCheckedChange={() => onToggleConfigEvent(ev.id)} className="shrink-0" />
                        <div className="flex-1 min-w-0">
                          <div className="text-xs font-medium text-foreground truncate">{ev.name}</div>
                          <div className="text-[10px] text-muted-foreground flex items-center gap-1.5 mt-0.5">
                            <code className="bg-muted px-1 rounded">{ev.code}</code>
                            <span>{(groupMap[ev.id] || []).length} 个分组</span>
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* 右栏：统一分组预设 */}
              <div className="lg:col-span-8 flex flex-col min-h-0">
                {/* 命名体系切换（同一场比赛只能用一套） */}
                <div className="shrink-0 rounded-lg border border-border bg-muted px-3 py-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs text-muted-foreground">命名体系</span>
                    {([['zh', '中文命名'], ['u', 'U 系列命名'], ['student', '学生组'], ['student_citizen', '学生市民组命名']] as const).map(([sys, label]) => {
                      const disabled = lockedNamingSystem !== null && lockedNamingSystem !== sys;
                      const active = activeNamingSystem === sys;
                      return (
                        <button
                          key={sys}
                          type="button"
                          disabled={disabled}
                          onClick={() => onChangeNamingSystem(sys)}
                          className={`text-xs px-2.5 py-1 rounded-full border transition-colors ${
                            active ? 'bg-primary text-primary-foreground border-primary' : 'bg-card text-muted-foreground border-border hover:border-primary'
                          } ${disabled ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'}`}
                          title={disabled ? '本场比赛已使用另一套命名体系，不能混用' : undefined}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-1.5">
                    {lockedNamingSystem
                      ? `本场赛事已使用「${namingSystemLabel(lockedNamingSystem)}」，不能混用另一套。如需切换，请先删除现有年龄分组。`
                      : '同一场比赛只能使用一套命名体系，选定后不可混用。'}
                  </p>
                </div>

                <p className="text-xs text-muted-foreground mt-2 mb-1 shrink-0">
                  {selConfigEventIds.length === 0
                    ? '请先在左侧勾选至少一个已配置项目，再选择要统一分配的分组'
                    : `将把选中的 ${effectiveSelectedGroupCount} 组统一分配到 ${selConfigEventIds.length} 个项目（已存在的分组自动跳过）`}
                </p>

                <div className="flex-1 min-h-0 overflow-y-auto pr-2">
                  <div className="space-y-2.5 py-1">
                    {groupCategories.map(cat => {
                      const avail = cat.groups.filter(g => !isGroupFullyAdded(g.id));
                      const sel = cat.groups.filter(g => selGroupPresets[g.id] && !isGroupFullyAdded(g.id)).length;
                      const isExpanded = expandedGroupCats[cat.key] !== false;

                      return (
                        <div key={cat.key} className="border border-border rounded-xl overflow-hidden">
                          <button
                            type="button"
                            className="w-full flex items-center gap-2 px-4 py-2.5 bg-muted hover:bg-muted transition-colors text-left"
                            onClick={() => onToggleGroupCat(cat.key)}
                          >
                            {isExpanded ? <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0" /> : <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />}
                            <div className={`w-2 h-2 rounded-full shrink-0 ${
                              cat.key === 'male' ? 'bg-primary' :
                              cat.key === 'female' ? 'bg-pink-400' :
                              cat.key === 'mixed' ? 'bg-amber-400' :
                              cat.key === 'no_gender' ? 'bg-sky-400' :
                              cat.key === 'none' ? 'bg-muted' :
                              'bg-purple-400'
                            }`} />
                            <span className="font-semibold text-foreground">{cat.label}</span>
                            {cat.subtitle && <span className="text-xs text-muted-foreground ml-0.5">{cat.subtitle}</span>}
                            <Badge className="text-xs bg-primary/5 text-primary border-0 ml-auto">{sel}/{avail.length}</Badge>
                          </button>

                          <div className="flex justify-end px-4 py-1 border-b border-border">
                            {avail.length > 0 && selConfigEventIds.length > 0 ? (
                              <button type="button" className="text-xs text-primary hover:text-primary" onClick={() => onSelectAllGroupsInCategory(cat.key)}>
                                {avail.every(g => selGroupPresets[g.id]) ? '取消全选' : '全选'}
                              </button>
                            ) : (
                              <span className="text-xs text-muted-foreground">
                                {selConfigEventIds.length === 0 ? '请先选择项目' : '所选项目均已添加'}
                              </span>
                            )}
                          </div>

                          {isExpanded && (
                            <div className="px-3 py-2">
                              <div className="grid grid-cols-2 gap-1.5">
                                {cat.groups.map(g => {
                                  const full = isGroupFullyAdded(g.id);
                                  const covered = groupCoverage[g.id] || 0;
                                  return (
                                    <label
                                      key={g.id}
                                      className={`flex items-center gap-2 px-2.5 py-2 rounded-lg transition-colors
                                        ${full ? 'bg-muted border border-border cursor-not-allowed opacity-60' :
                                          selGroupPresets[g.id] ? 'bg-primary/5 border border-primary/25 cursor-pointer' : 'hover:bg-muted border border-transparent cursor-pointer'}`}
                                    >
                                      <Checkbox
                                        checked={full ? true : (selGroupPresets[g.id] || false)}
                                        disabled={full || selConfigEventIds.length === 0}
                                        onCheckedChange={full ? undefined : () => onToggleGroupPreset(g.id)}
                                        className="shrink-0"
                                      />
                                      <div className="flex-1 min-w-0 flex items-center gap-1.5">
                                        <span className="text-sm text-foreground truncate">{g.name}</span>
                                        {full && <Badge className="text-[10px] bg-successbg text-successfg border-successbg shrink-0">已全部添加</Badge>}
                                        {!full && covered > 0 && <Badge className="text-[10px] bg-muted text-muted-foreground border-0 shrink-0">已有 {covered}/{selConfigEventIds.length}</Badge>}
                                      </div>
                                      <span className="text-xs text-muted-foreground shrink-0">{g.description}</span>
                                    </label>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
            <DialogFooter className="shrink-0 mt-2">
              <Button variant="outline" onClick={() => onStepChange('events')}>← 上一步：项目配置</Button>
              <Button
                onClick={onApplyGroups}
                disabled={selConfigEventIds.length === 0 || effectiveSelectedGroupCount === 0 || savingGroups}
                className="bg-primary hover:bg-primary text-primary-foreground"
              >
                {savingGroups ? '配置中...' : `统一配置分组（${effectiveSelectedGroupCount} 组 × ${selConfigEventIds.length} 项目）`}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ===== EventEditDialog：单条项目编辑 =====
function EventEditDialog({ editTarget, editForm, onEditFormChange, onSave, onCancel }: {
  editTarget: Event | null;
  editForm: { name: string; code: string; category: string; maxAthletes: number; minAthletes: number; orderIndex: number; description: string };
  onEditFormChange: (updater: (prev: any) => any) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  return (
    <Dialog open={!!editTarget} onOpenChange={(o) => { if (!o) onCancel(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>编辑项目</DialogTitle></DialogHeader>
        <div className="space-y-3 py-2">
          <div><Label>项目名称 *</Label><Input className="mt-1" value={editForm.name} onChange={e => onEditFormChange(p => ({ ...p, name: e.target.value }))} /></div>
          <div className="grid grid-cols-2 gap-3">
            <div><Label>项目编码</Label><Input className="mt-1" value={editForm.code} onChange={e => onEditFormChange(p => ({ ...p, code: e.target.value }))} /></div>
            <div><Label>项目类别</Label><Input className="mt-1" value={editForm.category} onChange={e => onEditFormChange(p => ({ ...p, category: e.target.value }))} /></div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>最少参赛人数</Label>
              <Input className="mt-1" type="number" min={0} value={editForm.minAthletes} onChange={e => onEditFormChange(p => ({ ...p, minAthletes: Math.max(0, +e.target.value || 0) }))} />
              <p className="text-[11px] text-muted-foreground mt-1">0 = 不限制（如集体套路要求 6-12 人则填 6）</p>
            </div>
            <div>
              <Label>最多参赛人数</Label>
              <Input className="mt-1" type="number" min={1} value={editForm.maxAthletes} onChange={e => onEditFormChange(p => ({ ...p, maxAthletes: Math.max(1, +e.target.value || 1) }))} />
              <p className="text-[11px] text-muted-foreground mt-1">每队最多可报人数</p>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>取消</Button>
          <Button onClick={onSave} className="bg-primary hover:bg-primary text-primary-foreground">保存修改</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ===== GroupEditDialog：单条分组编辑 =====
function GroupEditDialog({ editTarget, editForm, onEditFormChange, onSave, onCancel }: {
  editTarget: EventGroup | null;
  editForm: { name: string; orderIndex: number };
  onEditFormChange: (updater: (prev: any) => any) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  return (
    <Dialog open={!!editTarget} onOpenChange={(o) => { if (!o) onCancel(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>编辑分组</DialogTitle></DialogHeader>
        <div className="space-y-3 py-2">
          <div><Label>分组名称 *</Label><Input className="mt-1" value={editForm.name} onChange={e => onEditFormChange(p => ({ ...p, name: e.target.value }))} /></div>
          <div><Label>出场顺序</Label><Input className="mt-1" type="number" min={0} value={editForm.orderIndex} onChange={e => onEditFormChange(p => ({ ...p, orderIndex: +e.target.value }))} /></div>
          <p className="text-xs text-muted-foreground">限报规则在「限报配置」页单独设置</p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>取消</Button>
          <Button onClick={onSave} className="bg-primary hover:bg-primary text-primary-foreground">保存修改</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ===== DeleteEventDialog：删除项目确认 =====
function DeleteEventDialog({ open, onOpenChange, onConfirm }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>确认删除项目？</AlertDialogTitle>
          <AlertDialogDescription>项目删除后，其下所有分组也将被删除，此操作不可撤回。</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>取消</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm} className="bg-red-600 hover:bg-red-700">确认删除</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// ===== DeleteGroupDialog：删除分组确认 =====
function DeleteGroupDialog({ open, onOpenChange, onConfirm }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>确认删除分组？</AlertDialogTitle>
          <AlertDialogDescription>删除后已报名该分组的记录不会被自动删除，但将无法继续报名此分组。此操作不可撤回。</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>取消</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm} className="bg-red-600 hover:bg-red-700">确认删除</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
