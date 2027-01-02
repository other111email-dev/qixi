# Glossary: English → 简体中文 (Qixi Q0560)

The words the dictionaries in `zh-CN/` use. **No person who reads Chinese has checked them yet.** Change one here first, then in every dictionary.

Source: **K** = KiCad 9's official Chinese documentation (docs.kicad.org/9.0/zh, read 2026-12-31). **G** = general use in mainland China as the agent knows it, not looked up. **?** = uncertain, please check. FreeCAD's Chinese wiki could not be read (it refuses automated readers), so every CAD term is G or ?.

## Stays as it is
Qixi, Zhinü, Niulang (织女 and 牛郎 where the English has them), KiCad, Altium, names of AIs and services, part numbers, units, file names and extensions, net names, reference designators, BOM, ERC, DRC, FMEA, SPICE, STEP, Gerber, key names (Ctrl, Shift, Esc), and whatever a person wrote.

## Zhinü's own words
| English | 中文 | Why |
|---|---|---|
| knowledge base | 知识库 | G |
| cell | 单元 | ? As in chip design (标准单元). Never 单元格, a table's cell. |
| part (placed, an instance of a cell) | 器件 | G. 元件 is as common; 零件 is kept for mechanical parts in Niulang. |
| pin | 引脚 | K |
| view | 视图 | G |
| page | 页面 | K |
| workspace | 工作区 | G |
| project | 项目 | G. KiCad says 工程. |
| library | 库 | K |
| part number (MPN) | 型号 | G |
| add-on | 附加功能 | ? |
| whiteboard | 白板 | G |
| walkthrough | 讲解 | ? |
| room, thread | 聊天室, 话题 | G |
| agent | 智能体 | G |
| key strip | 按键提示条 | ? |
| fine grained (rules); Any | 细分规则; 任意 | ? |
| AI with a key | 使用密钥的 AI | ? The key is the one its service gives. |
| left out (a cell of a library) | 未包含 | ? |
| proposal; keep, drop | 提议; 保留, 放弃 | G |
| Draw, ink | 手绘 | G. Never 绘图, which is also a plot or a drawing. |
| Plot (the window) | 波形图 | ? The verb is 绘制. |
| out of date | 已过时 | G. 过期 is for invites and codes that expire. |
| knowledge wiki | 知识维基 | ? |
| library stack | 库列表 | ? |
| sourcing | 采购 | G |
| cell unit, serial-numbered unit | 单机 | ? One built board or assembly, against 单元, a design. |
| traveler | 流转单 | G |
| rework | 返工 | G |
| fault library | 故障库 | G |
| trash | 回收站 | G |

## Schematic and layout
| English | 中文 | Why |
|---|---|---|
| schematic / layout | 原理图 / 版图 | G; ? for 版图, which chip designers use too. PCB 布局 is placement alone. |
| net, net class, netlist | 网络, 网络类, 网表 | K |
| ratsnest, airwire | 飞线 | K |
| pad / via | 焊盘 / 过孔 | K |
| stitching via | 缝合过孔 | K has 缝合孔; 过孔 kept so that it reads as a via. |
| track / routing | 走线 / 布线 | K uses 布线 for both and 导线 once; 走线 tells the thing from the doing. |
| pour, zone | 覆铜 | K has 敷铜, 铺铜 and 覆铜; Altium users write 覆铜. |
| teardrop | 泪滴 | G (KiCad leaves it in English) |
| footprint / symbol | 封装 / 符号 | K |
| the maker's pads | 制造商的焊盘 | G |
| reference designator, value, field | 位号, 值, 字段 | K |
| sheet, sub-sheet | 图纸, 子图纸 | K has 页面 and 图纸; 页面 is Zhinü's page. |
| label, global label | 标签, 全局标签 | K |
| wire, bus, junction | 导线, 总线, 结点 | K |
| no-connect | 不连接 | ? K leaves it in English |
| annotate | 编号 | ? K has 批注, which reads as a comment |
| clearance | 间距 | K has 间隙; 间距 is what board makers write. ? |
| courtyard | 占位区 | ? K leaves it in English |
| silkscreen, solder mask, solder paste | 丝印, 阻焊, 锡膏 | K |
| stackup, copper layer | 层叠, 铜层 | K |
| differential pair, length tuning | 差分对, 等长调整 | K has 差分对, 长度调整 |
| keepout | 禁布区 | G |
| bill of materials | 物料清单, BOM | K |
| grid, snap | 网格, 捕捉 | K |
| package (of a part) | 封装形式 | ? Against 封装, the footprint. |
| technology (file) | 工艺 | G |
| waive | 豁免 | ? |
| fab package | 制造文件包 | ? |

## Simulation and lab
| English | 中文 | Why |
|---|---|---|
| simulate, simulation | 仿真 | K |
| run (a run) | 运行 | G |
| probe | 探针 | G |
| trace (in a plot) | 曲线 | G |
| plot | 波形图 | ? 绘图 is KiCad's word for printing |
| sweep | 扫描 | G |
| testbench | 测试平台 | G |
| netlist deck | 仿真网表 | ? |
| scope, supply, bench | 示波器, 电源, 实验台 | G |
| bring-up | 上电调试 | G |
| stand-in (model) | 替代模型 | ? |
| corner | 工艺角 | G |
| spec (of an output) | 指标 | G |
| capture, reading | 采集, 读数 | G |

## Mechanical
| English | 中文 | Why |
|---|---|---|
| body, solid, mesh | 实体, 实体, 网格 | G |
| assembly, mate, joint | 装配, 配合, 关节 | G |
| sketch | 草图 | G (hand drawing on a sheet: 手绘) |
| pad / pocket | 凸台 / 凹坑 | FreeCAD tutorials in Chinese use both (older ones 口袋) |
| fillet, chamfer, draft, shell | 圆角, 倒角, 拔模, 抽壳 | G |
| loft, sweep | 放样, 扫掠 | G |
| pattern, mirror | 阵列, 镜像 | G |
| constraint, dimension | 约束, 尺寸 | G |
| feature, rebuild | 特征, 重建 | G |
| clash | 干涉 | G |
| tolerance, fit | 公差, 配合 | G |
| sheet metal, flat pattern | 钣金, 展开图 | G |
| drawing (of a part) | 工程图 | G |
| part (mechanical) | 零件 | G |
| section, detail, broken-out view | 剖视, 局部放大, 局部剖 | G |
| flange, hem, jog | 法兰, 卷边, 折弯阶差 | G; ? for jog |
| snap fit | 卡扣 | G |
| exploded view | 爆炸视图 | G |
| revolve, groove | 旋转成形, 旋转切除 | ? |
| see through | 透明 | G. Not 透视, which is perspective. |

## Manner
- 你, not 您: the English is plain and close.
- No full stop where the English has none. Chinese punctuation in sentences（，。：“”）; a space between Chinese and Latin letters or figures.
- A button is a verb of two to four characters where it can be.
