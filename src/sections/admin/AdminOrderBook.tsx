import { useState, useEffect, useRef, useMemo } from 'react';
import { Download, FileText, Trophy, Printer, MapPin, Eye, Settings2, ArrowUp, ArrowDown, Save, X, GripVertical } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { competitionStore, eventStore, orderStore, registrationStore, teamProfileStore } from '@/lib/store';
import type { OrderConfig } from '@/lib/store';
import { toast } from 'sonner';
import type { Competition, OrderEntry, TeamProfile } from '@/types';
import * as XLSX from 'xlsx';
import html2canvas from 'html2canvas';
import jsPDF from 'jspdf';

const DEFAULT_VENUES = 8;

export default function AdminOrderBook({ competitionId }: { competitionId: string }) {
  const [comp, setComp] = useState<Competition | null>(null);
  const [entries, setEntries] = useState<OrderEntry[]>([]);
  const [generated, setGenerated] = useState(false);
  const [generationMeta, setGenerationMeta] = useState<{ version: number; entryCount: number; stale: boolean } | null>(null);
  const [confirmedCount, setConfirmedCount] = useState(0);
  const [venueCount, setVenueCount] = useState(DEFAULT_VENUES);

  // 队伍资料映射（clubId → TeamName）
  const [teamMap, setTeamMap] = useState<Record<string, string>>({});

  const [exportingPdf, setExportingPdf] = useState(false);
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState<string | null>(null);
  const [showPdfPreview, setShowPdfPreview] = useState(false);
  const [showExcelPreview, setShowExcelPreview] = useState(false);
  const printRef = useRef<HTMLDivElement>(null);

  // ===== 可人工调节：配置 + 调整面板 =====
  const [showConfig, setShowConfig] = useState(false);
  const [showAdjust, setShowAdjust] = useState(false);
  const [config, setConfig] = useState<OrderConfig | null>(null);
  const [savingConfig, setSavingConfig] = useState(false);
  const [savingAdjust, setSavingAdjust] = useState(false);
  const [draftAdjust, setDraftAdjust] = useState<OrderEntry[]>([]);
  const [projectList, setProjectList] = useState<{ id: string; name: string; category: string }[]>([]);

  // 第一排序维度决定页面第一层分组标题：规则1(age)显示年龄组，规则2(event)显示比赛项目名
  const firstDimension = config?.sortDimensions?.[0] || 'age';
  const isEventFirst = firstDimension === 'event';

  const DIM_LABELS: Record<string, string> = {
    event: '项目顺序', age: '年龄段(小→大)', age_desc: '年龄段(大→小)', gender: '性别(男→女→混合)', group: '组别顺序', time: '报名时间',
  };
  const GENDER_LABELS: Record<string, string> = { male: '男子', female: '女子', mixed: '混合' };

  useEffect(() => {
    competitionStore.getById(competitionId).then(c => setComp(c));
    loadExisting(competitionId);
    if (competitionId) {
      teamProfileStore.getByCompetition(competitionId).then(teams => {
        const map: Record<string, string> = {};
        teams.forEach(t => { map[t.clubId] = t.teamName; });
        setTeamMap(map);
      });
      orderStore.getConfig(competitionId).then(cfg => {
        setConfig(cfg);
        setVenueCount(cfg.venueCount);
      }).catch(() => {});
      eventStore.getByCompetition(competitionId).then(evts => {
        setProjectList(evts.map(e => ({ id: e.id, name: e.name, category: e.category })));
      }).catch(() => {});
    }
  }, [competitionId]);

  const loadExisting = (cid: string) => {
    orderStore.getByCompetition(cid).then(existing => {
      if (existing.length) { setEntries(existing); setGenerated(true); }
      else { setEntries([]); setGenerated(false); }
    });
    registrationStore.getByCompetition(cid).then(regs => {
      setConfirmedCount(regs.filter(r => r.status === 'confirmed').length);
    });
  };

  const handleGenerate = async () => {
    if (!competitionId) return;
    try {
      // 生成前把当前编排配置持久化，保证「配置」与「结果」一致
      if (config) {
        await orderStore.saveConfig(competitionId, {
          venueCount, sortDimensions: config.sortDimensions,
          genderOrder: config.genderOrder, eventOrder: config.eventOrder,
          eventVenues: config.eventVenues || {},
        });
      }
      const result = await orderStore.generate(competitionId, venueCount);
      setGenerationMeta({ version: result.version, entryCount: result.entryCount, stale: result.stale });
      const currentEntries = await orderStore.getByCompetition(competitionId);
      setEntries(currentEntries);
      setGenerated(currentEntries.length > 0);
      toast.success(`出场顺序表已发布（第${result.version}版，${venueCount}个场地，共${result.entryCount}条记录）`);
      loadExisting(competitionId);
    } catch (error: any) {
      toast.error(`生成失败：${error?.message || '请稍后重试'}`);
    }
  };

  // 数组元素上移/下移通用工具
  const moveItem = <T,>(arr: T[], index: number, dir: -1 | 1): T[] => {
    const next = [...arr];
    const target = index + dir;
    if (target < 0 || target >= next.length) return arr;
    [next[index], next[target]] = [next[target], next[index]];
    return next;
  };

  const openAdjust = () => {
    setDraftAdjust(entries.map(e => ({ ...e, sessionNumber: e.sessionNumber, venueNumber: e.venueNumber })));
    setShowAdjust(true);
  };

  const handleSaveAdjust = async () => {
    if (!competitionId) return;
    try {
      setSavingAdjust(true);
      await orderStore.adjust(competitionId, draftAdjust.map(e => ({
        id: e.id, sessionNumber: e.sessionNumber, venueNumber: e.venueNumber,
      })));
      const currentEntries = await orderStore.getByCompetition(competitionId);
      setEntries(currentEntries);
      setShowAdjust(false);
      toast.success(`已保存 ${draftAdjust.length} 条出场调整，导出文件已同步`);
    } catch (error: any) {
      toast.error(`保存调整失败：${error?.message || '请稍后重试'}`);
    } finally {
      setSavingAdjust(false);
    }
  };

  const handleExportExcel = () => {
    if (!entries.length || !comp) return;
    const rows: any[][] = [];
    const merges: XLSX.Range[] = [];

    // 表头固定 6 列：项目始终保留，避免导出后无法识别每行属于哪个比赛项目
    const headers = ['项目', '年龄分组', '性别分组', '场次', '单位', '运动员'];
    rows.push(headers);

    const EVENT_COL = 0;
    const AGE_COL = 1;
    const GENDER_COL = 2;
    const LEFT_END_COL = 4;

    tableData.forEach(group => {
      const groupStartRow = rows.length;
      const blockStartRows: number[] = [];
      let blockIdx = -1;
      let blockCursor = 0;

      group.subGroups.forEach((sg, sgIdx) => {
        const currentInner = isEventFirst ? sg.ageGroup : sg.eventName;
        const previousInner = sgIdx > 0
          ? (isEventFirst ? group.subGroups[sgIdx - 1].ageGroup : group.subGroups[sgIdx - 1].eventName)
          : null;
        if (sgIdx === 0 || currentInner !== previousInner) {
          blockIdx += 1;
          blockCursor = 0;
          blockStartRows[blockIdx] = rows.length;
        }
        const block = group.blocks[blockIdx];
        const sgStartRow = rows.length;

        sg.entries.forEach((e, idx) => {
          // 项目列：项目优先时按整个项目块合并；年龄优先时按项目子块合并
          const eventCell = isEventFirst
            ? (sgIdx === 0 && idx === 0 ? group.title : '')
            : (blockCursor === 0 ? sg.eventName : '');
          // 年龄分组列：项目优先时按年龄段子块合并；年龄优先时按整个年龄组合并
          const ageCell = isEventFirst
            ? (blockCursor === 0 ? sg.ageGroup : '')
            : (sgIdx === 0 && idx === 0 ? group.title : '');

          rows.push([
            eventCell,
            ageCell,
            idx === 0 ? sg.gender : '',
            e.sessionLabel,
            getUnitName(e),
            e.athletes.join('、'),
          ]);
          blockCursor += 1;
        });

        if (sg.entries.length > 1) {
          merges.push({
            s: { r: sgStartRow, c: GENDER_COL },
            e: { r: sgStartRow + sg.entries.length - 1, c: GENDER_COL },
          });
        }
      });

      // 子块列合并（项目优先→年龄段块；年龄优先→项目块）
      const blockCol = isEventFirst ? AGE_COL : EVENT_COL;
      group.blocks.forEach((b, i) => {
        if (b.rows > 1) {
          merges.push({
            s: { r: blockStartRows[i], c: blockCol },
            e: { r: blockStartRows[i] + b.rows - 1, c: blockCol },
          });
        }
      });
      // 整组列合并（项目优先→项目列；年龄优先→年龄分组列）
      const wholeCol = isEventFirst ? EVENT_COL : AGE_COL;
      if (group.totalRows > 1) {
        merges.push({
          s: { r: groupStartRow, c: wholeCol },
          e: { r: groupStartRow + group.totalRows - 1, c: wholeCol },
        });
      }
    });

    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!merges'] = merges;
    ws['!cols'] = [
      { wch: 26 }, { wch: 12 }, { wch: 14 }, { wch: 10 }, { wch: 22 }, { wch: 28 },
    ];

    // 边框 + 居中样式（与现有导出保持一致）
    for (let r = 0; r < rows.length; r++) {
      for (let c = 0; c < headers.length; c++) {
        const cellRef = XLSX.utils.encode_cell({ r, c });
        if (!ws[cellRef]) ws[cellRef] = { t: 's', v: '' };
        const isHeader = r === 0;
        ws[cellRef].s = {
          border: {
            top:    { style: 'thin', color: { rgb: '000000' } },
            bottom: { style: 'thin', color: { rgb: '000000' } },
            left:   { style: 'thin', color: { rgb: '000000' } },
            right:  { style: 'thin', color: { rgb: '000000' } },
          },
          alignment: {
            horizontal: c < LEFT_END_COL ? 'center' : 'left',
            vertical: 'center',
            wrapText: true,
          },
          ...(isHeader ? {
            font: { bold: true, sz: 11, color: { rgb: '374151' } },
            fill: { fgColor: { rgb: 'F1F5F9' } },
          } : {}),
        };
      }
    }

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '出场顺序表');
    XLSX.writeFile(wb, `${comp?.name}_出场顺序表.xlsx`);
  };

  const handleExportPdf = async (previewOnly = false) => {
    if (!printRef.current || !comp) return;
    if (!previewOnly) setExportingPdf(true);
    try {
      const canvas = await html2canvas(printRef.current, {
        scale: 2,
        backgroundColor: '#ffffff',
        logging: false,
      });
      const imgData = canvas.toDataURL('image/png');
      const pdf = new jsPDF('p', 'mm', 'a4');
      const pageWidth = pdf.internal.pageSize.getWidth();
      const pageHeight = pdf.internal.pageSize.getHeight();
      const imgWidth = pageWidth - 20;
      const imgHeight = (canvas.height * imgWidth) / canvas.width;

      let heightLeft = imgHeight;
      let position = 10;

      pdf.addImage(imgData, 'PNG', 10, position, imgWidth, imgHeight);
      heightLeft -= (pageHeight - 20);

      while (heightLeft > 0) {
        position = -(pageHeight - 20 - position);
        pdf.addPage();
        pdf.addImage(imgData, 'PNG', 10, position, imgWidth, imgHeight);
        heightLeft -= (pageHeight - 20);
      }

      if (previewOnly) {
        // 生成 blob URL 用于预览
        const blob = pdf.output('blob');
        const url = URL.createObjectURL(blob);
        setPdfPreviewUrl(url);
        setShowPdfPreview(true);
      } else {
        pdf.save(`${comp.name}_出场顺序表.pdf`);
        toast.success('PDF 导出成功');
      }
    } catch {
      toast.error('PDF 导出失败，请重试');
    } finally {
      if (!previewOnly) setExportingPdf(false);
    }
  };

  const extractGender = (groupName: string): string => {
    if (groupName.includes('男子')) return '男子组';
    if (groupName.includes('女子')) return '女子组';
    if (groupName.includes('混合')) return '混合组';
    return groupName;
  };

  const extractAgeGroup = (groupName: string): string => {
    const withoutGender = groupName.replace(/(男子|女子|混合)组?/g, '');
    return withoutGender.endsWith('组') ? withoutGender : withoutGender + '组';
  };

  const genderOrder = (g: string) => g === '男子组' ? 1 : g === '女子组' ? 2 : 3;

  /** 获取单位显示名称（优先队伍名，回退俱乐部名） */
  const getUnitName = (e: OrderEntry) => teamMap[e.clubId] || e.clubName;

  // ====== 表数据与统计（缓存 entries 派生，entries 未变时复用同一引用） ======
  // 第一层分组跟随编排第一维度：规则1(age)→年龄组；规则2(event)→比赛项目名。
  // 聚合时始终按后端 start_order 的 push 顺序，避免 U6/U9 同名项目被错误合并。
  type SubGroup = { eventName: string; gender: string; ageGroup: string; entries: OrderEntry[] };
  type TableGroup = {
    title: string;
    subGroups: SubGroup[];
    totalRows: number;
    blocks: { key: string; rows: number }[];
  };
  const tableData = useMemo<TableGroup[]>(() => {
    const map = new Map<string, SubGroup[]>();
    entries.forEach(e => {
      const ageGroup = extractAgeGroup(e.groupName);
      const gender = extractGender(e.groupName);
      const title = isEventFirst ? e.eventName : ageGroup;
      const list = map.get(title) || [];
      let group = list.find(g =>
        g.eventName === e.eventName && g.gender === gender && g.ageGroup === ageGroup,
      );
      if (!group) {
        group = { eventName: e.eventName, gender, ageGroup, entries: [] };
        list.push(group);
      }
      group.entries.push(e);
      map.set(title, list);
    });
    return Array.from(map.entries()).map(([title, subGroups]) => {
      const blocks: { key: string; rows: number }[] = [];
      subGroups.forEach(sg => {
        const key = isEventFirst ? sg.ageGroup : sg.eventName;
        const last = blocks[blocks.length - 1];
        if (last && last.key === key) last.rows += sg.entries.length;
        else blocks.push({ key, rows: sg.entries.length });
      });
      return {
        title,
        subGroups,
        totalRows: subGroups.reduce((sum, sg) => sum + sg.entries.length, 0),
        blocks,
      };
    });
  }, [entries, isEventFirst]);

  // 表头固定 6 列，「项目」列始终保留
  const tableHeaders = ['项目', '年龄分组', '性别分组', '场次', '单位', '运动员'];
  const headerWidths = ['w-[18%]', 'w-[10%]', 'w-[8%]', 'w-[10%]', 'w-[22%]', ''];

  /** 生成某一分组的表格行；主预览与 Excel 预览复用，确保两处列结构一致 */
  const renderGroupRows = (group: TableGroup) => {
    const rows: React.ReactNode[] = [];
    let blockIdx = -1;
    let blockCursor = 0;

    group.subGroups.forEach((sg, sgIdx) => {
      const currentInner = isEventFirst ? sg.ageGroup : sg.eventName;
      const previousInner = sgIdx > 0
        ? (isEventFirst ? group.subGroups[sgIdx - 1].ageGroup : group.subGroups[sgIdx - 1].eventName)
        : null;
      if (sgIdx === 0 || currentInner !== previousInner) {
        blockIdx += 1;
        blockCursor = 0;
      }
      const block = group.blocks[blockIdx];
      const sgRowCount = sg.entries.length;

      sg.entries.forEach((e, idx) => {
        const cells: React.ReactNode[] = [];
        // 项目优先：项目列整组合并（group.title），年龄分组列按年龄子块合并
        // 年龄优先：项目列按项目子块合并，年龄分组列整组合并（group.title）
        if (isEventFirst) {
          if (sgIdx === 0 && idx === 0) {
            cells.push(
              <td key="event" className="px-3 py-2 text-foreground text-sm text-center align-middle font-medium"
                rowSpan={group.totalRows} style={{ border: '1px solid #000000', verticalAlign: 'middle' }}>
                {group.title}
              </td>,
            );
          }
          if (blockCursor === 0) {
            cells.push(
              <td key="age" className="px-3 py-2 text-foreground text-sm text-center align-middle font-medium"
                rowSpan={block.rows} style={{ border: '1px solid #000000', verticalAlign: 'middle' }}>
                {sg.ageGroup}
              </td>,
            );
          }
        } else {
          if (blockCursor === 0) {
            cells.push(
              <td key="event" className="px-3 py-2 text-foreground text-sm text-center align-middle font-medium"
                rowSpan={block.rows} style={{ border: '1px solid #000000', verticalAlign: 'middle' }}>
                {sg.eventName}
              </td>,
            );
          }
          if (sgIdx === 0 && idx === 0) {
            cells.push(
              <td key="age" className="px-3 py-2 text-foreground text-sm text-center align-middle"
                rowSpan={group.totalRows} style={{ border: '1px solid #000000', verticalAlign: 'top' }}>
                {group.title}
              </td>,
            );
          }
        }
        if (idx === 0) {
          cells.push(
            <td key="gender" className="px-3 py-2 text-foreground text-sm text-center align-middle"
              rowSpan={sgRowCount} style={{ border: '1px solid #000000', verticalAlign: 'top' }}>
              {sg.gender}
            </td>,
          );
        }
        cells.push(
          <td key="session" className="px-3 py-2 text-center" style={{ border: '1px solid #000000' }}>
            <span className="inline-flex items-center justify-center bg-primary/5 text-primary border border-primary/25 font-mono text-xs px-2 leading-none h-[22px] rounded">
              {e.sessionLabel}
            </span>
          </td>,
          <td key="unit" className="px-3 py-2 text-foreground text-sm" style={{ border: '1px solid #000000' }}>{getUnitName(e)}</td>,
          <td key="athletes" className="px-3 py-2 text-foreground text-sm" style={{ border: '1px solid #000000' }}>{e.athletes.join('、')}</td>,
        );
        rows.push(
          <tr key={e.id} className="hover:bg-muted" style={{ borderCollapse: 'collapse' }}>
            {cells}
          </tr>,
        );
        blockCursor += 1;
      });
    });
    return rows;
  };

  const totalSessions = useMemo(
    () => entries.length > 0 ? Math.max(...entries.map(e => e.sessionNumber)) : 0,
    [entries]
  );

  const eventCount = useMemo(
    () => {
      const map: Record<string, number> = {};
      entries.forEach(e => { map[e.eventName] = (map[e.eventName] || 0) + 1; });
      return Object.keys(map).length;
    },
    [entries]
  );

  return (
    <div className="p-4 sm:p-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-6 gap-3">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-foreground">出场顺序表</h2>
          <p className="text-muted-foreground text-xs sm:text-sm mt-0.5">
            场地分配算法：{config ? config.sortDimensions.map(d => DIM_LABELS[d] || d).join(' → ') : '项目 → 年龄分组 → 性别分组 → 场次-场地编号'}
            <span className="text-primary"> · 可在「编排设置」中调节</span>
          </p>
        </div>
        <div className="flex gap-2 flex-wrap">
          {generated && (
            <>
              <Button variant="outline" onClick={handleExportExcel} className="gap-1.5 text-muted-foreground">
                <Download className="w-4 h-4" />Excel
              </Button>
              <Button variant="outline" onClick={() => setShowExcelPreview(true)} className="gap-1.5 text-muted-foreground">
                <Eye className="w-4 h-4" />Excel预览
              </Button>
              <Button variant="outline" onClick={() => handleExportPdf(true)} className="gap-1.5 text-muted-foreground">
                <Eye className="w-4 h-4" />PDF预览
              </Button>
              <Button variant="outline" onClick={() => handleExportPdf(false)} disabled={exportingPdf} className="gap-1.5 text-muted-foreground">
                <Printer className="w-4 h-4" />{exportingPdf ? '导出中...' : 'PDF导出'}
              </Button>
            </>
          )}
          {generated && (
            <Button variant="outline" onClick={openAdjust} className="gap-1.5 text-muted-foreground border-amber-300 text-amber-700 hover:bg-amber-50">
              <GripVertical className="w-4 h-4" />人工调整
            </Button>
          )}
          <Button variant="outline" onClick={() => setShowConfig(true)} className="gap-1.5 text-muted-foreground">
            <Settings2 className="w-4 h-4" />编排设置
          </Button>
          <Button onClick={handleGenerate} className="bg-primary hover:bg-primary text-primary-foreground gap-1.5">
            <FileText className="w-4 h-4" />{generated ? '重新生成' : '生成出场顺序表'}
          </Button>
        </div>
      </div>

      {/* 场地数配置 & 统计 */}
      <div className="mb-5 flex flex-wrap items-end gap-4">
        <div className="flex items-center gap-2">
          <Label className="text-sm text-muted-foreground whitespace-nowrap">
            <MapPin className="w-3.5 h-3.5 inline mr-1 text-muted-foreground" />
            比赛场地数：
          </Label>
          <Input
            type="number"
            min={1}
            max={20}
            value={venueCount}
            onChange={e => setVenueCount(Math.max(1, Math.min(20, +e.target.value || 1)))}
            className="w-20 h-8 text-sm"
          />
        </div>
        {competitionId && (
          <span className="text-sm text-muted-foreground">
            已确认报名：<strong className="text-foreground">{confirmedCount}</strong> 条
          </span>
        )}
        {generated && (
          <>
            <span className="text-sm text-muted-foreground">|</span>
            <span className="text-sm text-muted-foreground">
              共 <strong className="text-foreground">{totalSessions}</strong> 个场次
              · <strong className="text-foreground">{eventCount}</strong> 个项目
              · <strong className="text-foreground">{entries.length}</strong> 条记录
            </span>
          </>
        )}
      </div>

      {!generated ? (
        <div className="text-center py-24 text-muted-foreground bg-card rounded-xl border border-dashed border-border">
          <FileText className="w-14 h-14 mx-auto mb-4 opacity-25" />
          <p className="text-base">点击「生成出场顺序表」自动编排</p>
          <p className="text-sm mt-2 text-muted-foreground">
            编排规则：{config ? config.sortDimensions.map(d => DIM_LABELS[d] || d).join(' → ') : '项目顺序 → 年龄分组 → 性别分组'} → {venueCount}场地分配
          </p>
        </div>
      ) : (
        <>
          {/* 在线预览 */}
          <div ref={printRef} className="bg-card rounded-xl shadow-sm overflow-hidden" id="orderbook-preview">
            <div className="px-5 py-4 border-b border-border">
              <h3 className="text-lg font-bold text-foreground text-center">
                {comp?.name} — 出场顺序表
              </h3>
              <p className="text-sm text-muted-foreground text-center mt-1">
                {venueCount} 个比赛场地 · 共 {totalSessions} 场次
              </p>
            </div>
            <div className="space-y-0">
              {tableData.map(group => (
                <div key={group.title} className="border-b border-border last:border-0">
                  {/* 分组标题跟随第一排序维度：规则1显示年龄组，规则2显示比赛项目名 */}
                  <div className="px-5 py-2.5 bg-primary text-primary-foreground flex items-center gap-2">
                    <Trophy className="w-4 h-4 text-primary" />
                    <span className="font-semibold text-sm">{group.title}</span>
                    <Badge className="bg-card/20 text-white border-0 text-xs ml-auto">
                      {group.totalRows} 条
                    </Badge>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm border-collapse" style={{ borderCollapse: 'collapse' }}>
                      <thead className="bg-muted" style={{ borderCollapse: 'collapse' }}>
                        <tr>
                          {tableHeaders.map((label, idx) => (
                            <th key={label}
                              className={`text-center px-3 py-2 text-muted-foreground font-medium text-xs ${headerWidths[idx]}`}
                              style={{ border: '1px solid #000000' }}>
                              {label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>{renderGroupRows(group)}</tbody>
                    </table>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {/* ====== PDF 预览弹窗 ====== */}
      <Dialog open={showPdfPreview} onOpenChange={setShowPdfPreview}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-4xl max-h-[90vh] flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Printer className="w-5 h-5 text-primary" />
              PDF 预览 — {comp?.name} 出场顺序表
            </DialogTitle>
          </DialogHeader>
          <div className="flex-1 min-h-0">
            {pdfPreviewUrl ? (
              <iframe src={pdfPreviewUrl} className="w-full h-[75vh] border border-border rounded-lg" />
            ) : (
              <div className="text-center py-20 text-muted-foreground">正在生成预览...</div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* ====== Excel 预览弹窗 ====== */}
      <Dialog open={showExcelPreview} onOpenChange={setShowExcelPreview}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-5xl max-h-[90vh] flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Download className="w-5 h-5 text-green-600" />
              Excel 预览 — {comp?.name} 出场顺序表
            </DialogTitle>
          </DialogHeader>
          <div className="flex-1 overflow-auto min-h-0">
            <table className="w-full text-sm border-collapse" style={{ borderCollapse: 'collapse' }}>
              <thead className="bg-muted sticky top-0 z-10">
                <tr>
                  {tableHeaders.map(label => (
                    <th key={label} className="text-center px-3 py-2.5 text-foreground font-semibold text-xs"
                      style={{ border: '1px solid #000000' }}>
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tableData.flatMap(group => renderGroupRows(group))}
              </tbody>
            </table>
          </div>
        </DialogContent>
      </Dialog>

      {/* ====== 编排设置弹窗（排序规则 / 性别顺序 / 项目顺序 / 场地数） ====== */}
      <Dialog open={showConfig} onOpenChange={setShowConfig}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-2xl max-h-[88vh] flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Settings2 className="w-5 h-5 text-primary" />
              编排设置 — 调节场地分配算法
            </DialogTitle>
          </DialogHeader>
          <div className="flex-1 overflow-auto min-h-0 space-y-5 px-1">
            {/* 快捷预设规则 */}
            <div className="rounded-xl border border-primary/25 bg-primary/5 p-3 space-y-2">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-primary">快捷预设规则</span>
                <span className="text-xs text-muted-foreground">点选后仍可微调下方顺序，记得保存</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button type="button" onClick={() => {
                  setConfig(c => c ? { ...c, sortDimensions: ['age', 'event', 'gender'], genderOrder: ['male', 'female', 'mixed'] } : c);
                  toast.success('已应用规则1：年龄组（U6→U9→…）→ 项目顺序 → 性别（男→女→混合）');
                }} className="text-left rounded-lg border border-primary/40 bg-card px-3 py-2 hover:bg-primary/10 transition-colors">
                  <div className="text-xs font-semibold text-primary">规则1 · 年龄优先</div>
                  <div className="text-xs text-muted-foreground mt-0.5">年龄组（U6→U9→…）→ 组内所有项目 → 性别（男→女→混合）</div>
                  <div className="text-[11px] text-muted-foreground mt-0.5">先排完 U6 的所有项目，再排 U9，依此类推</div>
                </button>
                <button type="button" onClick={() => {
                  setConfig(c => c ? { ...c, sortDimensions: ['event', 'age', 'gender'], genderOrder: ['male', 'female', 'mixed'] } : c);
                  toast.success('已应用规则2：项目顺序 → 年龄组（U6→U18）→ 性别（男→女→混合）');
                }} className="text-left rounded-lg border border-primary/40 bg-card px-3 py-2 hover:bg-primary/10 transition-colors">
                  <div className="text-xs font-semibold text-primary">规则2 · 项目优先</div>
                  <div className="text-xs text-muted-foreground mt-0.5">项目顺序 → 年龄组（小到大 U6→U18）→ 性别（男→女→混合）</div>
                  <div className="text-[11px] text-muted-foreground mt-0.5">先按项目排，同一项目内年龄从小到大</div>
                </button>
              </div>
            </div>

            {/* 场地数 */}
            <div className="flex items-center gap-3">
              <Label className="text-sm text-muted-foreground whitespace-nowrap">比赛场地数：</Label>
              <Input type="number" min={1} max={100} value={venueCount}
                onChange={e => setVenueCount(Math.max(1, Math.min(100, +e.target.value || 1)))}
                className="w-20 h-8 text-sm" />
              <span className="text-xs text-muted-foreground">计数赛按此数量轮询分配场地</span>
            </div>

            {/* 排序维度顺序 */}
            <div>
              <h4 className="text-sm font-semibold text-foreground mb-2">① 排序维度优先级（从上到下依次生效）</h4>
              <div className="space-y-1.5">
                {(config?.sortDimensions || []).map((d, i) => (
                  <div key={d} className="flex items-center gap-2 bg-muted border border-border rounded-lg px-3 py-2">
                    <span className="text-xs font-mono text-muted-foreground w-5">{i + 1}</span>
                    <GripVertical className="w-4 h-4 text-muted-foreground" />
                    <span className="text-sm text-foreground flex-1">{DIM_LABELS[d] || d}</span>
                    <button type="button" onClick={() => setConfig(c => c ? { ...c, sortDimensions: moveItem(c.sortDimensions, i, -1) } : c)}
                      disabled={i === 0} className="p-1 rounded hover:bg-muted disabled:opacity-30"><ArrowUp className="w-4 h-4 text-muted-foreground" /></button>
                    <button type="button" onClick={() => setConfig(c => c ? { ...c, sortDimensions: moveItem(c.sortDimensions, i, 1) } : c)}
                      disabled={i === (config?.sortDimensions.length || 0) - 1} className="p-1 rounded hover:bg-muted disabled:opacity-30"><ArrowDown className="w-4 h-4 text-muted-foreground" /></button>
                  </div>
                ))}
              </div>
            </div>

            {/* 性别顺序 */}
            <div>
              <h4 className="text-sm font-semibold text-foreground mb-2">② 性别出场顺序</h4>
              <div className="space-y-1.5">
                {(config?.genderOrder || []).map((g, i) => (
                  <div key={g} className="flex items-center gap-2 bg-muted border border-border rounded-lg px-3 py-2">
                    <span className="text-xs font-mono text-muted-foreground w-5">{i + 1}</span>
                    <GripVertical className="w-4 h-4 text-muted-foreground" />
                    <span className="text-sm text-foreground flex-1">{GENDER_LABELS[g] || g}</span>
                    <button type="button" onClick={() => setConfig(c => c ? { ...c, genderOrder: moveItem(c.genderOrder, i, -1) } : c)}
                      disabled={i === 0} className="p-1 rounded hover:bg-muted disabled:opacity-30"><ArrowUp className="w-4 h-4 text-muted-foreground" /></button>
                    <button type="button" onClick={() => setConfig(c => c ? { ...c, genderOrder: moveItem(c.genderOrder, i, 1) } : c)}
                      disabled={i === (config?.genderOrder.length || 0) - 1} className="p-1 rounded hover:bg-muted disabled:opacity-30"><ArrowDown className="w-4 h-4 text-muted-foreground" /></button>
                  </div>
                ))}
              </div>
            </div>

            {/* 项目顺序 */}
            <div>
              <h4 className="text-sm font-semibold text-foreground mb-2">③ 项目出场顺序</h4>
              <p className="text-xs text-muted-foreground mb-2">「项目顺序」在上方维度优先级中的位置决定其生效层级，排第几位就在第几层生效。</p>
              <div className="space-y-1.5 max-h-56 overflow-auto">
                {(config?.eventOrder || []).map((eid, i) => (
                  <div key={eid} className="flex items-center gap-2 bg-muted border border-border rounded-lg px-3 py-2">
                    <span className="text-xs font-mono text-muted-foreground w-5">{i + 1}</span>
                    <GripVertical className="w-4 h-4 text-muted-foreground" />
                    <span className="text-sm text-foreground flex-1 truncate">{projectList.find(p => p.id === eid)?.name || eid}</span>
                    <button type="button" onClick={() => setConfig(c => c ? { ...c, eventOrder: moveItem(c.eventOrder, i, -1) } : c)}
                      disabled={i === 0} className="p-1 rounded hover:bg-muted disabled:opacity-30"><ArrowUp className="w-4 h-4 text-muted-foreground" /></button>
                    <button type="button" onClick={() => setConfig(c => c ? { ...c, eventOrder: moveItem(c.eventOrder, i, 1) } : c)}
                      disabled={i === (config?.eventOrder.length || 0) - 1} className="p-1 rounded hover:bg-muted disabled:opacity-30"><ArrowDown className="w-4 h-4 text-muted-foreground" /></button>
                  </div>
                ))}
                {!config?.eventOrder.length && <p className="text-xs text-muted-foreground py-2">当前使用系统默认项目顺序（生成出场顺序表后自动载入）</p>}
              </div>
            </div>

            {/* ④ 每个项目使用的场地数 */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-2">
                <h4 className="text-sm font-semibold text-foreground">④ 各项目场地数</h4>
                <button type="button"
                  onClick={() => setConfig(c => c ? { ...c, eventVenues: {} } : c)}
                  className="text-xs text-primary hover:text-primary hover:underline">
                  全部恢复默认
                </button>
              </div>
              <p className="text-xs text-muted-foreground mb-2">
                每个项目都可自由指定并行场地数（1-100）。计数赛默认用上方全局「比赛场地数」；
                花样赛 / 规定赛 / 民族跳绳操默认 1 场地（一场次一人/一组）。改动后点「保存配置」并「重新生成」生效。
              </p>
              <div className="space-y-1.5 max-h-64 overflow-auto">
                {projectList.map(p => {
                  const isCount = p.category === '计数赛';
                  const override = config?.eventVenues?.[p.id];
                  const defaultValue = isCount ? venueCount : 1;
                  return (
                    <div key={p.id} className="flex items-center gap-2 bg-muted border border-border rounded-lg px-3 py-2">
                      <span className="text-sm text-foreground flex-1 truncate" title={p.name}>{p.name}</span>
                      {!isCount && <Badge className="bg-purple-50 text-purple-600 border-purple-200 text-[10px]">{p.category || '非计数赛'}</Badge>}
                      <Input type="number" min={1} max={100}
                        value={override ?? defaultValue}
                        onChange={e => {
                          const n = Math.max(1, Math.min(100, +e.target.value || 1));
                          setConfig(c => c ? { ...c, eventVenues: { ...(c.eventVenues || {}), [p.id]: n } } : c);
                        }}
                        className="w-16 h-8 text-sm" />
                    </div>
                  );
                })}
                {!projectList.length && <p className="text-xs text-muted-foreground py-2">当前赛事暂无项目</p>}
              </div>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t">
            <Button variant="outline" onClick={() => setShowConfig(false)}>取消</Button>
            <Button onClick={async () => {
              if (!competitionId || !config) return;
              try {
                setSavingConfig(true);
                await orderStore.saveConfig(competitionId, {
                  venueCount, sortDimensions: config.sortDimensions,
                  genderOrder: config.genderOrder, eventOrder: config.eventOrder,
                  eventVenues: config.eventVenues || {},
                });
                setShowConfig(false);
                toast.success('编排配置已保存，点击「重新生成」应用新规则');
              } catch (error: any) {
                toast.error(`保存失败：${error?.message || '请稍后重试'}`);
              } finally { setSavingConfig(false); }
            }} disabled={savingConfig} className="bg-primary text-primary-foreground gap-1.5">
              <Save className="w-4 h-4" />{savingConfig ? '保存中...' : '保存配置'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* ====== 人工调整弹窗（逐条上移下移 / 改场次场地） ====== */}
      <Dialog open={showAdjust} onOpenChange={setShowAdjust}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-4xl max-h-[90vh] flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <GripVertical className="w-5 h-5 text-amber-600" />
              人工调整出场顺序 — {draftAdjust.length} 条
            </DialogTitle>
            <p className="text-xs text-muted-foreground">上移/下移改变出场先后；直接修改场次、场地可重新分配。保存后 Excel/PDF 导出同步更新。</p>
          </DialogHeader>
          <div className="flex-1 overflow-auto min-h-0 border border-border rounded-lg">
            <table className="w-full text-sm">
              <thead className="bg-muted sticky top-0 z-10 text-xs text-muted-foreground">
                <tr>
                  <th className="px-2 py-2 w-10">#</th>
                  <th className="px-2 py-2 text-left">项目</th>
                  <th className="px-2 py-2 text-left">单位</th>
                  <th className="px-2 py-2 w-16">场次</th>
                  <th className="px-2 py-2 w-16">场地</th>
                  <th className="px-2 py-2 w-20">调整</th>
                </tr>
              </thead>
              <tbody>
                {draftAdjust.map((e, i) => (
                  <tr key={e.id} className="border-t border-border hover:bg-muted/60">
                    <td className="px-2 py-1.5 text-center text-muted-foreground font-mono">{i + 1}</td>
                    <td className="px-2 py-1.5 text-foreground truncate max-w-[220px]" title={e.eventName}>{e.eventName}</td>
                    <td className="px-2 py-1.5 text-foreground truncate max-w-[200px]">{getUnitName(e)}</td>
                    <td className="px-2 py-1.5">
                      <Input type="number" min={1} max={10000} value={e.sessionNumber}
                        onChange={ev => setDraftAdjust(list => list.map((x, j) => j === i ? { ...x, sessionNumber: Math.max(1, +ev.target.value || 1) } : x))}
                        className="w-14 h-7 text-xs px-1" />
                    </td>
                    <td className="px-2 py-1.5">
                      <Input type="number" min={1} max={100} value={e.venueNumber}
                        onChange={ev => setDraftAdjust(list => list.map((x, j) => j === i ? { ...x, venueNumber: Math.max(1, Math.min(100, +ev.target.value || 1)) } : x))}
                        className="w-14 h-7 text-xs px-1" />
                    </td>
                    <td className="px-2 py-1.5">
                      <div className="flex gap-0.5">
                        <button type="button" onClick={() => setDraftAdjust(list => moveItem(list, i, -1))} disabled={i === 0}
                          className="p-1 rounded hover:bg-muted disabled:opacity-30"><ArrowUp className="w-4 h-4 text-muted-foreground" /></button>
                        <button type="button" onClick={() => setDraftAdjust(list => moveItem(list, i, 1))} disabled={i === draftAdjust.length - 1}
                          className="p-1 rounded hover:bg-muted disabled:opacity-30"><ArrowDown className="w-4 h-4 text-muted-foreground" /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t">
            <Button variant="outline" onClick={() => setShowAdjust(false)}><X className="w-4 h-4 mr-1" />取消</Button>
            <Button onClick={handleSaveAdjust} disabled={savingAdjust} className="bg-amber-600 hover:bg-amber-700 text-white gap-1.5">
              <Save className="w-4 h-4" />{savingAdjust ? '保存中...' : '保存为正式版本'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
