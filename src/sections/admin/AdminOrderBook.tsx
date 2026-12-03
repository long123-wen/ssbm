import { useState, useEffect, useRef, useMemo } from 'react';
import { Download, FileText, Trophy, Printer, MapPin, Eye, Settings2, ArrowUp, ArrowDown, Save, X, GripVertical } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { competitionStore, orderStore, registrationStore, teamProfileStore } from '@/lib/store';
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
  const [projectList, setProjectList] = useState<{ id: string; name: string }[]>([]);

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
      registrationStore.getByCompetition(competitionId).then(regs => {
        const map = new Map<string, string>();
        regs.forEach(r => { if (r.eventId && r.eventName) map.set(r.eventId, r.eventName); });
        setProjectList([...map].map(([id, name]) => ({ id, name })));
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

    // 表头（第0行）
    rows.push(['项目', '年龄分组', '性别分组', '场次', '单位', '运动员']);

    // 按年龄组分组（外层），保留后端 年龄→项目→性别 顺序
    for (const [ageGroup, subGroups] of Object.entries(tableData)) {
      const ageTotalRows = subGroups.reduce((sum, g) => sum + g.entries.length, 0);
      const ageStartRow = rows.length;
      let firstRowOfAge = true;
      let eventBlock: { name: string; startRow: number; rows: number } | null = null;
      const eventBlocks: { name: string; startRow: number; rows: number }[] = [];

      subGroups.forEach(sg => {
        const sgRowCount = sg.entries.length;
        const sgStartRow = rows.length; // 该组别第一行

        // 项目块：遇到新项目则结算上一块、开启新块
        if (!eventBlock || eventBlock.name !== sg.eventName) {
          if (eventBlock) eventBlocks.push(eventBlock);
          eventBlock = { name: sg.eventName, startRow: rows.length, rows: 0 };
        }

        sg.entries.forEach((e, idx) => {
          rows.push([
            eventBlock!.startRow === rows.length ? sg.eventName : '', // 项目列仅块首行
            firstRowOfAge ? ageGroup : '',                             // 年龄列仅年龄组首行
            idx === 0 ? sg.gender : '',                                // 性别列仅组别首行
            e.sessionLabel,
            getUnitName(e),
            e.athletes.join('、'),
          ]);
          if (firstRowOfAge) firstRowOfAge = false;
          eventBlock!.rows += 1;
        });

        // 性别分组列合并
        if (sgRowCount > 1) {
          merges.push({ s: { r: sgStartRow, c: 2 }, e: { r: sgStartRow + sgRowCount - 1, c: 2 } });
        }
      });
      if (eventBlock) eventBlocks.push(eventBlock);

      // 年龄分组列合并（整组）
      if (ageTotalRows > 1) {
        merges.push({ s: { r: ageStartRow, c: 1 }, e: { r: ageStartRow + ageTotalRows - 1, c: 1 } });
      }
      // 项目列按项目块合并
      eventBlocks.forEach(b => {
        if (b.rows > 1) merges.push({ s: { r: b.startRow, c: 0 }, e: { r: b.startRow + b.rows - 1, c: 0 } });
      });
    }

    const ws = XLSX.utils.aoa_to_sheet(rows);

    // 应用合并单元格
    ws['!merges'] = merges;

    // 列宽
    ws['!cols'] = [
      { wch: 26 }, { wch: 12 }, { wch: 14 }, { wch: 10 }, { wch: 22 }, { wch: 28 },
    ];

    // 给所有单元格加边框和居中样式
    for (let r = 0; r < rows.length; r++) {
      for (let c = 0; c < 6; c++) {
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
            horizontal: (c === 0 || c === 1 || c === 2 || c === 3) ? 'center' : 'left',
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
  // 按「年龄组」作为第一层分组，忠实保留后端 start_order 顺序：
  // 后端编排为 年龄→项目→性别，前端若按项目建 map 会把 U6/U9 的同名项目聚到一起，破坏顺序。
  type SubGroup = { eventName: string; gender: string; ageGroup: string; entries: OrderEntry[] };
  const tableData = useMemo(() => {
    const map: Record<string, SubGroup[]> = {};
    entries.forEach(e => {
      const ageGroup = extractAgeGroup(e.groupName);
      if (!map[ageGroup]) map[ageGroup] = [];
      const gender = extractGender(e.groupName);
      // 同一年龄组内按「项目 + 性别」聚合（后端已按项目顺序排列，push 保序）
      let group = map[ageGroup].find(g => g.eventName === e.eventName && g.gender === gender);
      if (!group) {
        group = { eventName: e.eventName, gender, ageGroup, entries: [] };
        map[ageGroup].push(group);
      }
      group.entries.push(e);
    });
    return map;
  }, [entries]);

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
          <h2 className="text-lg sm:text-xl font-bold text-slate-800">出场顺序表</h2>
          <p className="text-slate-400 text-xs sm:text-sm mt-0.5">
            场地分配算法：{config ? config.sortDimensions.map(d => DIM_LABELS[d] || d).join(' → ') : '项目 → 年龄分组 → 性别分组 → 场次-场地编号'}
            <span className="text-blue-500"> · 可在「编排设置」中调节</span>
          </p>
        </div>
        <div className="flex gap-2 flex-wrap">
          {generated && (
            <>
              <Button variant="outline" onClick={handleExportExcel} className="gap-1.5 text-slate-600">
                <Download className="w-4 h-4" />Excel
              </Button>
              <Button variant="outline" onClick={() => setShowExcelPreview(true)} className="gap-1.5 text-slate-600">
                <Eye className="w-4 h-4" />Excel预览
              </Button>
              <Button variant="outline" onClick={() => handleExportPdf(true)} className="gap-1.5 text-slate-600">
                <Eye className="w-4 h-4" />PDF预览
              </Button>
              <Button variant="outline" onClick={() => handleExportPdf(false)} disabled={exportingPdf} className="gap-1.5 text-slate-600">
                <Printer className="w-4 h-4" />{exportingPdf ? '导出中...' : 'PDF导出'}
              </Button>
            </>
          )}
          {generated && (
            <Button variant="outline" onClick={openAdjust} className="gap-1.5 text-slate-600 border-amber-300 text-amber-700 hover:bg-amber-50">
              <GripVertical className="w-4 h-4" />人工调整
            </Button>
          )}
          <Button variant="outline" onClick={() => setShowConfig(true)} className="gap-1.5 text-slate-600">
            <Settings2 className="w-4 h-4" />编排设置
          </Button>
          <Button onClick={handleGenerate} className="bg-blue-600 hover:bg-blue-700 text-white gap-1.5">
            <FileText className="w-4 h-4" />{generated ? '重新生成' : '生成出场顺序表'}
          </Button>
        </div>
      </div>

      {/* 场地数配置 & 统计 */}
      <div className="mb-5 flex flex-wrap items-end gap-4">
        <div className="flex items-center gap-2">
          <Label className="text-sm text-slate-600 whitespace-nowrap">
            <MapPin className="w-3.5 h-3.5 inline mr-1 text-slate-400" />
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
          <span className="text-sm text-slate-500">
            已确认报名：<strong className="text-slate-700">{confirmedCount}</strong> 条
          </span>
        )}
        {generated && (
          <>
            <span className="text-sm text-slate-400">|</span>
            <span className="text-sm text-slate-500">
              共 <strong className="text-slate-700">{totalSessions}</strong> 个场次
              · <strong className="text-slate-700">{eventCount}</strong> 个项目
              · <strong className="text-slate-700">{entries.length}</strong> 条记录
            </span>
          </>
        )}
      </div>

      {!generated ? (
        <div className="text-center py-24 text-slate-400 bg-white rounded-xl border border-dashed border-slate-200">
          <FileText className="w-14 h-14 mx-auto mb-4 opacity-25" />
          <p className="text-base">点击「生成出场顺序表」自动编排</p>
          <p className="text-sm mt-2 text-slate-400">
            编排规则：项目顺序 → 年龄分组 → 性别分组 → 报名时间 → {venueCount}场地分配
          </p>
        </div>
      ) : (
        <>
          {/* 在线预览 */}
          <div ref={printRef} className="bg-white rounded-xl shadow-sm overflow-hidden" id="orderbook-preview">
            <div className="px-5 py-4 border-b border-slate-200">
              <h3 className="text-lg font-bold text-slate-800 text-center">
                {comp?.name} — 出场顺序表
              </h3>
              <p className="text-sm text-slate-500 text-center mt-1">
                {venueCount} 个比赛场地 · 共 {totalSessions} 场次
              </p>
            </div>
            <div className="space-y-0">
              {Object.entries(tableData).map(([ageGroup, subGroups]) => {
                // 直接将后端 start_order 顺序按「年龄组 → 项目」展示，不再按项目名聚合
                const ageTotalRows = subGroups.reduce((s, g) => s + g.entries.length, 0);
                // 同一年龄组内按连续项目分块，供项目列 rowSpan 使用
                const eventBlocks: { name: string; rows: number }[] = [];
                subGroups.forEach(sg => {
                  const last = eventBlocks[eventBlocks.length - 1];
                  if (last && last.name === sg.eventName) last.rows += sg.entries.length;
                  else eventBlocks.push({ name: sg.eventName, rows: sg.entries.length });
                });
                const isAgeFirst = true; // 每个年龄组表格内年龄列仅首行显示，整组合并

                return (
                  <div key={ageGroup} className="border-b border-slate-200 last:border-0">
                    {/* 年龄组标题 */}
                    <div className="px-5 py-2.5 bg-blue-600 text-white flex items-center gap-2">
                      <Trophy className="w-4 h-4 text-blue-200" />
                      <span className="font-semibold text-sm">{ageGroup}</span>
                      <Badge className="bg-white/20 text-white border-0 text-xs ml-auto">
                        {ageTotalRows} 条
                      </Badge>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm border-collapse" style={{ borderCollapse: 'collapse' }}>
                        <thead className="bg-slate-50" style={{ borderCollapse: 'collapse' }}>
                          <tr>
                            <th className="text-center px-3 py-2 text-slate-600 font-medium text-xs w-[18%]" style={{ border: '1px solid #000000' }}>项目</th>
                            <th className="text-center px-3 py-2 text-slate-600 font-medium text-xs w-[10%]" style={{ border: '1px solid #000000' }}>年龄分组</th>
                            <th className="text-center px-3 py-2 text-slate-600 font-medium text-xs w-[8%]" style={{ border: '1px solid #000000' }}>性别分组</th>
                            <th className="text-center px-3 py-2 text-slate-600 font-medium text-xs w-[10%]" style={{ border: '1px solid #000000' }}>场次</th>
                            <th className="text-center px-3 py-2 text-slate-600 font-medium text-xs w-[22%]" style={{ border: '1px solid #000000' }}>单位</th>
                            <th className="text-center px-3 py-2 text-slate-600 font-medium text-xs" style={{ border: '1px solid #000000' }}>运动员</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(() => {
                            const rows: React.ReactNode[] = [];
                            let eventBlockIdx = -1;
                            let eventRowCursor = 0;
                            subGroups.forEach((sg, sgIdx) => {
                              // 项目块推进
                              if (sgIdx === 0 || sg.eventName !== subGroups[sgIdx - 1].eventName) {
                                eventBlockIdx += 1;
                                eventRowCursor = 0;
                              }
                              const block = eventBlocks[eventBlockIdx];
                              const sgRowCount = sg.entries.length;
                              sg.entries.forEach((e, idx) => {
                                rows.push(
                                  <tr key={e.id} className="hover:bg-slate-50" style={{ borderCollapse: 'collapse' }}>
                                    {/* 项目列：仅项目块首行显示 */}
                                    {eventRowCursor === 0 && (
                                      <td className="px-3 py-2 text-slate-700 text-sm text-center align-middle font-medium"
                                        rowSpan={block.rows} style={{ border: '1px solid #000000', verticalAlign: 'middle' }}>
                                        {sg.eventName}
                                      </td>
                                    )}
                                    {/* 年龄分组列：整组仅首行 */}
                                    {isAgeFirst && sgIdx === 0 && idx === 0 && (
                                      <td className="px-3 py-2 text-slate-700 text-sm text-center align-middle"
                                        rowSpan={ageTotalRows} style={{ border: '1px solid #000000', verticalAlign: 'top' }}>
                                        {ageGroup}
                                      </td>
                                    )}
                                    {/* 性别分组列：仅该组别首行 */}
                                    {idx === 0 && (
                                      <td className="px-3 py-2 text-slate-700 text-sm text-center align-middle"
                                        rowSpan={sgRowCount} style={{ border: '1px solid #000000', verticalAlign: 'top' }}>
                                        {sg.gender}
                                      </td>
                                    )}
                                    <td className="px-3 py-2 text-center" style={{ border: '1px solid #000000' }}>
                                      <span className="inline-flex items-center justify-center bg-blue-50 text-blue-700 border border-blue-200 font-mono text-xs px-2 leading-none h-[22px] rounded">
                                        {e.sessionLabel}
                                      </span>
                                    </td>
                                    <td className="px-3 py-2 text-slate-800 text-sm" style={{ border: '1px solid #000000' }}>{getUnitName(e)}</td>
                                    <td className="px-3 py-2 text-slate-700 text-sm" style={{ border: '1px solid #000000' }}>{e.athletes.join('、')}</td>
                                  </tr>
                                );
                                eventRowCursor += 1;
                              });
                            });
                            return rows;
                          })()}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}

      {/* ====== PDF 预览弹窗 ====== */}
      <Dialog open={showPdfPreview} onOpenChange={setShowPdfPreview}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-4xl max-h-[90vh] flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Printer className="w-5 h-5 text-blue-600" />
              PDF 预览 — {comp?.name} 出场顺序表
            </DialogTitle>
          </DialogHeader>
          <div className="flex-1 min-h-0">
            {pdfPreviewUrl ? (
              <iframe src={pdfPreviewUrl} className="w-full h-[75vh] border border-slate-200 rounded-lg" />
            ) : (
              <div className="text-center py-20 text-slate-400">正在生成预览...</div>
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
              <thead className="bg-slate-50 sticky top-0 z-10">
                <tr>
                  <th className="text-center px-3 py-2.5 text-slate-700 font-semibold text-xs" style={{ border: '1px solid #000000' }}>项目</th>
                  <th className="text-center px-3 py-2.5 text-slate-700 font-semibold text-xs" style={{ border: '1px solid #000000' }}>年龄分组</th>
                  <th className="text-center px-3 py-2.5 text-slate-700 font-semibold text-xs" style={{ border: '1px solid #000000' }}>性别分组</th>
                  <th className="text-center px-3 py-2.5 text-slate-700 font-semibold text-xs" style={{ border: '1px solid #000000' }}>场次</th>
                  <th className="text-center px-3 py-2.5 text-slate-700 font-semibold text-xs" style={{ border: '1px solid #000000' }}>单位</th>
                  <th className="text-center px-3 py-2.5 text-slate-700 font-semibold text-xs" style={{ border: '1px solid #000000' }}>运动员</th>
                </tr>
              </thead>
              <tbody>
                {(() => {
                  // 按年龄组 → 项目顺序展示，与后端 start_order 一致
                  const rows: React.ReactNode[] = [];
                  for (const [ageGroup, subGroups] of Object.entries(tableData)) {
                    const ageTotalRows = subGroups.reduce((s, g) => s + g.entries.length, 0);
                    const eventBlocks: { name: string; rows: number }[] = [];
                    subGroups.forEach(sg => {
                      const last = eventBlocks[eventBlocks.length - 1];
                      if (last && last.name === sg.eventName) last.rows += sg.entries.length;
                      else eventBlocks.push({ name: sg.eventName, rows: sg.entries.length });
                    });
                    let blockIdx = -1; let blockCursor = 0; let ageFirst = true;
                    subGroups.forEach((sg, sgIdx) => {
                      if (sgIdx === 0 || sg.eventName !== subGroups[sgIdx - 1].eventName) { blockIdx += 1; blockCursor = 0; }
                      const block = eventBlocks[blockIdx];
                      const sgRowCount = sg.entries.length;
                      sg.entries.forEach((e, idx) => {
                        rows.push(
                          <tr key={e.id} className="hover:bg-slate-50/50">
                            {blockCursor === 0 && (
                              <td className="px-3 py-2 text-slate-700 text-sm text-center align-middle font-medium bg-slate-50"
                                rowSpan={block.rows} style={{ border: '1px solid #000000', verticalAlign: 'middle' }}>
                                {sg.eventName}
                              </td>
                            )}
                            {ageFirst && sgIdx === 0 && idx === 0 && (
                              <td className="px-3 py-2 text-slate-700 text-sm text-center align-middle"
                                rowSpan={ageTotalRows} style={{ border: '1px solid #000000', verticalAlign: 'top' }}>
                                {ageGroup}
                              </td>
                            )}
                            {idx === 0 && (
                              <td className="px-3 py-2 text-slate-700 text-sm text-center align-middle"
                                rowSpan={sgRowCount} style={{ border: '1px solid #000000', verticalAlign: 'top' }}>
                                {sg.gender}
                              </td>
                            )}
                            <td className="px-3 py-2 text-center" style={{ border: '1px solid #000000' }}>
                              <span className="inline-flex items-center justify-center bg-blue-50 text-blue-700 border border-blue-200 font-mono text-xs px-2 leading-none h-[22px] rounded">
                                {e.sessionLabel}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-slate-800 text-sm" style={{ border: '1px solid #000000' }}>{getUnitName(e)}</td>
                            <td className="px-3 py-2 text-slate-700 text-sm" style={{ border: '1px solid #000000' }}>{e.athletes.join('、')}</td>
                          </tr>
                        );
                        if (ageFirst) ageFirst = false;
                        blockCursor += 1;
                      });
                    });
                  }
                  return rows;
                })()}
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
              <Settings2 className="w-5 h-5 text-blue-600" />
              编排设置 — 调节场地分配算法
            </DialogTitle>
          </DialogHeader>
          <div className="flex-1 overflow-auto min-h-0 space-y-5 px-1">
            {/* 快捷预设规则 */}
            <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-3 space-y-2">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-blue-700">快捷预设规则</span>
                <span className="text-xs text-slate-400">点选后仍可微调下方顺序，记得保存</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button type="button" onClick={() => {
                  setConfig(c => c ? { ...c, sortDimensions: ['age', 'event', 'gender'], genderOrder: ['male', 'female', 'mixed'] } : c);
                  toast.success('已应用规则1：年龄组（U6→U9→…）→ 项目顺序 → 性别（男→女→混合）');
                }} className="text-left rounded-lg border border-blue-300 bg-white px-3 py-2 hover:bg-blue-100 transition-colors">
                  <div className="text-xs font-semibold text-blue-700">规则1 · 年龄优先</div>
                  <div className="text-xs text-slate-600 mt-0.5">年龄组（U6→U9→…）→ 组内所有项目 → 性别（男→女→混合）</div>
                  <div className="text-[11px] text-slate-400 mt-0.5">先排完 U6 的所有项目，再排 U9，依此类推</div>
                </button>
                <button type="button" onClick={() => {
                  setConfig(c => c ? { ...c, sortDimensions: ['event', 'age_desc', 'gender'], genderOrder: ['male', 'female', 'mixed'] } : c);
                  toast.success('已应用规则2：项目顺序 → 年龄组（U18→U6）→ 性别（男→女→混合）');
                }} className="text-left rounded-lg border border-blue-300 bg-white px-3 py-2 hover:bg-blue-100 transition-colors">
                  <div className="text-xs font-semibold text-blue-700">规则2 · 项目优先</div>
                  <div className="text-xs text-slate-600 mt-0.5">项目顺序 → 年龄组（大到小 U18→U6）→ 性别（男→女→混合）</div>
                  <div className="text-[11px] text-slate-400 mt-0.5">先按项目排，同一项目内年龄从大到小</div>
                </button>
              </div>
            </div>

            {/* 场地数 */}
            <div className="flex items-center gap-3">
              <Label className="text-sm text-slate-600 whitespace-nowrap">比赛场地数：</Label>
              <Input type="number" min={1} max={100} value={venueCount}
                onChange={e => setVenueCount(Math.max(1, Math.min(100, +e.target.value || 1)))}
                className="w-20 h-8 text-sm" />
              <span className="text-xs text-slate-400">计数赛按此数量轮询分配场地</span>
            </div>

            {/* 排序维度顺序 */}
            <div>
              <h4 className="text-sm font-semibold text-slate-700 mb-2">① 排序维度优先级（从上到下依次生效）</h4>
              <div className="space-y-1.5">
                {(config?.sortDimensions || []).map((d, i) => (
                  <div key={d} className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                    <span className="text-xs font-mono text-slate-400 w-5">{i + 1}</span>
                    <GripVertical className="w-4 h-4 text-slate-300" />
                    <span className="text-sm text-slate-700 flex-1">{DIM_LABELS[d] || d}</span>
                    <button type="button" onClick={() => setConfig(c => c ? { ...c, sortDimensions: moveItem(c.sortDimensions, i, -1) } : c)}
                      disabled={i === 0} className="p-1 rounded hover:bg-slate-200 disabled:opacity-30"><ArrowUp className="w-4 h-4 text-slate-500" /></button>
                    <button type="button" onClick={() => setConfig(c => c ? { ...c, sortDimensions: moveItem(c.sortDimensions, i, 1) } : c)}
                      disabled={i === (config?.sortDimensions.length || 0) - 1} className="p-1 rounded hover:bg-slate-200 disabled:opacity-30"><ArrowDown className="w-4 h-4 text-slate-500" /></button>
                  </div>
                ))}
              </div>
            </div>

            {/* 性别顺序 */}
            <div>
              <h4 className="text-sm font-semibold text-slate-700 mb-2">② 性别出场顺序</h4>
              <div className="space-y-1.5">
                {(config?.genderOrder || []).map((g, i) => (
                  <div key={g} className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                    <span className="text-xs font-mono text-slate-400 w-5">{i + 1}</span>
                    <GripVertical className="w-4 h-4 text-slate-300" />
                    <span className="text-sm text-slate-700 flex-1">{GENDER_LABELS[g] || g}</span>
                    <button type="button" onClick={() => setConfig(c => c ? { ...c, genderOrder: moveItem(c.genderOrder, i, -1) } : c)}
                      disabled={i === 0} className="p-1 rounded hover:bg-slate-200 disabled:opacity-30"><ArrowUp className="w-4 h-4 text-slate-500" /></button>
                    <button type="button" onClick={() => setConfig(c => c ? { ...c, genderOrder: moveItem(c.genderOrder, i, 1) } : c)}
                      disabled={i === (config?.genderOrder.length || 0) - 1} className="p-1 rounded hover:bg-slate-200 disabled:opacity-30"><ArrowDown className="w-4 h-4 text-slate-500" /></button>
                  </div>
                ))}
              </div>
            </div>

            {/* 项目顺序 */}
            <div>
              <h4 className="text-sm font-semibold text-slate-700 mb-2">③ 项目出场顺序</h4>
              <p className="text-xs text-slate-400 mb-2">「项目顺序」在上方维度优先级中的位置决定其生效层级，排第几位就在第几层生效。</p>
              <div className="space-y-1.5 max-h-56 overflow-auto">
                {(config?.eventOrder || []).map((eid, i) => (
                  <div key={eid} className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                    <span className="text-xs font-mono text-slate-400 w-5">{i + 1}</span>
                    <GripVertical className="w-4 h-4 text-slate-300" />
                    <span className="text-sm text-slate-700 flex-1 truncate">{projectList.find(p => p.id === eid)?.name || eid}</span>
                    <button type="button" onClick={() => setConfig(c => c ? { ...c, eventOrder: moveItem(c.eventOrder, i, -1) } : c)}
                      disabled={i === 0} className="p-1 rounded hover:bg-slate-200 disabled:opacity-30"><ArrowUp className="w-4 h-4 text-slate-500" /></button>
                    <button type="button" onClick={() => setConfig(c => c ? { ...c, eventOrder: moveItem(c.eventOrder, i, 1) } : c)}
                      disabled={i === (config?.eventOrder.length || 0) - 1} className="p-1 rounded hover:bg-slate-200 disabled:opacity-30"><ArrowDown className="w-4 h-4 text-slate-500" /></button>
                  </div>
                ))}
                {!config?.eventOrder.length && <p className="text-xs text-slate-400 py-2">当前使用系统默认项目顺序（生成出场顺序表后自动载入）</p>}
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
                });
                setShowConfig(false);
                toast.success('编排配置已保存，点击「重新生成」应用新规则');
              } catch (error: any) {
                toast.error(`保存失败：${error?.message || '请稍后重试'}`);
              } finally { setSavingConfig(false); }
            }} disabled={savingConfig} className="bg-blue-600 text-white gap-1.5">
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
            <p className="text-xs text-slate-400">上移/下移改变出场先后；直接修改场次、场地可重新分配。保存后 Excel/PDF 导出同步更新。</p>
          </DialogHeader>
          <div className="flex-1 overflow-auto min-h-0 border border-slate-200 rounded-lg">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 sticky top-0 z-10 text-xs text-slate-600">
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
                  <tr key={e.id} className="border-t border-slate-100 hover:bg-slate-50/60">
                    <td className="px-2 py-1.5 text-center text-slate-400 font-mono">{i + 1}</td>
                    <td className="px-2 py-1.5 text-slate-700 truncate max-w-[220px]" title={e.eventName}>{e.eventName}</td>
                    <td className="px-2 py-1.5 text-slate-700 truncate max-w-[200px]">{getUnitName(e)}</td>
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
                          className="p-1 rounded hover:bg-slate-200 disabled:opacity-30"><ArrowUp className="w-4 h-4 text-slate-500" /></button>
                        <button type="button" onClick={() => setDraftAdjust(list => moveItem(list, i, 1))} disabled={i === draftAdjust.length - 1}
                          className="p-1 rounded hover:bg-slate-200 disabled:opacity-30"><ArrowDown className="w-4 h-4 text-slate-500" /></button>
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
