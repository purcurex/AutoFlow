# 移动端真实业务界面 Implementation Plan

> **For agentic workers:** 使用 superpowers:executing-plans 在当前会话逐项实现。设计已由用户确认，直接实施。

**Goal:** 将已确认原型落地为手机浏览器可登录的真实业务界面。

**Architecture:** 新增 `/m` 入口和移动布局；现有业务路由增加移动别名，保留组件、API、后端权限及状态规则。首页、分析目录、工作台目录、客户目录和个人中心独立设计；明细及业务表单复用现有实现并适配触屏。

**Tech Stack:** Vue 3、TypeScript、Vue Router、现有本地查询 API、Vitest。

**Spec:** `docs/designs/mobile-v1/HyperZone移动端交互原型.html`；唯一项目需求说明书。

## Global Constraints
- 底部顺序：首页、分析、工作台、客户、我的。
- 商务蓝浅色为设计基准；复用语义主题变量。
- 真实本地库数据，不增加 FOP 自动查询，不使用 Mock 补空。
- 保留账号、部门、公司、图表权限和操作校验；历史桌面入口保持可用。

## Review Focus
- 未登录深链接须登录后回原清单；过期会话保留手机入口。
- 内部命名路由跳转和返回不能意外离开手机布局。
- 空值、无权限、接口失败不能显示为业务零值或示例。
- 多行表头、嵌套表格和长文本在小屏不丢字段或操作。
- 账号／范围切换不能保留上一范围数据，切换页面不创建额外源端轮询。

### Task 1: 手机路由与布局
**Files:** `frontend/src/mobile/navigation.ts`, `MobileLayout.vue`, `mobile.css`, `router/index.ts`, `components/layout/AppLayout.vue`, `api/index.ts`。
**Interfaces:** `mobilePath`, `mobileTab`, `isMobilePath`；沿用原路由名及权限守卫。
- [x] 导航顺序、内部路由转换、登录回跳测试先失败。
- [x] 实现移动别名、底部栏、返回、过期会话跳转。
- [x] 运行移动导航测试。

### Task 2: 真实首页、分析和业务目录
**Files:** `frontend/src/mobile/MobileHome.vue`, `MobileAnalysis.vue`, `MobileDirectory.vue`, `MobileMe.vue`。
**Interfaces:** 复用工作台计数、本地副本版本、图表权限、用户资料 API；业务页面复用现有组件。
- [x] 验证角色过滤与空／失败计数显示。
- [x] 实现首页、按权限加载单张分析图、五工作台及客户目录、个人设置。
- [x] 验证无 Mock 路径与图表懒加载。

### Task 3: 触屏清单与表单
**Files:** `frontend/src/mobile/table-cards.ts`, `mobile.css`, 测试。
**Interfaces:** 移动布局安装／卸载表格标签增强，保留原 Vue 事件和 DOM；不复制业务数据。
- [x] 列标题映射、排序按钮、空表、嵌套表测试先失败。
- [x] 实现卡片布局、可展开筛选、分页、表单及弹窗适配。
- [x] 使用真实登录核验手机与宽屏页面，修正溢出。

### Task 4: 验证与契约同步
**Files:** 原型导航、原型交付包、统一需求源文件。
- [x] 前端构建、移动测试、主题相关测试。
- [x] 本地真实接口及手机浏览器交互核验，保存截图。
- [x] 更新原型导航和需求说明；运行说明书构建、验证脚本。
- [x] 交付手机访问地址及当前接通范围。

## 完成记录

移动代码及原型导航已同步。12组91项检查、前端构建、主题资产和统一需求构建验证通过。实际本地环境核验20个清单、3个采购单视角、6类图表、局域网登录、经理范围切换及重载恢复。独立代码审阅提出的资料恢复、权限重载和触屏长文本3项问题均已修复。

证据保存于 `.runtime/mobile-implementation-20261204/`。实体手机、系统级下载和外部应用唤起未测试；未提交真实业务写入。原FOP及业务字段缺口继续保留。
