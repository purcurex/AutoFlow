# HyperZone 生产启动与端口

　　适用于现有 Linux 生产服务器。端口与服务记录来自 2026-12-09，增量升级流程更新于 2026-12-18。

| 项目 | 当前值 |
| --- | --- |
| systemd 服务 | `hyperzone.service` |
| 运行用户 | `hyperzone` |
| Node.js | `/opt/autoflow-node22/bin/node` |
| 应用监听端口 | `3001` |
| 发布目录 | `/opt/hyperzone/releases/` |
| 已验证版本 | `HyperZone-Production-20261209-9947168-wecom-r1` |
| 健康检查 | `http://127.0.0.1:3001/api/health` |

## 启动与重启

　　在生产服务器上以 root 执行。服务已停止时使用 `start`，更新生产配置后使用 `restart`。

```bash
systemctl start hyperzone.service
# 修改 backend/.env 后执行
# systemctl restart hyperzone.service

systemctl status hyperzone.service --no-pager
curl -fsS --retry 10 --retry-connrefused --retry-delay 1 \
  http://127.0.0.1:3001/api/health
```

　　应用从当前发布目录的 `backend/.env` 读取生产配置，端口设置为 `PORT=3001`。启用同步失败告警时，将企业微信群机器人的 Webhook 填入 `WORKBENCH_SYNC_WECOM_WEBHOOK`。实际凭据保存在服务器配置中。

## 切换发布版本

　　日常发布沿用生产库。按[生产增量更新手册](HyperZone生产部署指导手册.html)完成新包依赖、配置与只读检查。执行 `node scripts/deployment/migrate-compiled.mjs plan` 后，无待执行项可直接切换。存在待执行项时，先核对恢复点及维护窗口，按手册执行 `upgrade` 并复查。若检查报错，先停止切换。下方目录为历史示例，操作时以实际发布目录为准。


　　解压新包后，在新包根目录执行 `npm ci --omit=dev`。沿用生产 `backend/.env` 和持久化上传目录，并确认服务用户能读取配置及程序文件。

　　现有生产服务通过 systemd 覆盖文件指定发布目录。用 `sudoedit /etc/systemd/system/hyperzone.service.d/99-release-directory.conf` 将 `WorkingDirectory` 改为新包的 `backend` 绝对路径。2026-12-09 发布使用以下配置：

```ini
[Service]
WorkingDirectory=/opt/hyperzone/releases/HyperZone-Production-20261209-9947168-wecom-r1/backend
```

```bash
systemctl daemon-reload
systemctl show hyperzone.service -p WorkingDirectory -p ExecStart
systemctl restart hyperzone.service

curl -fsS --retry 10 --retry-connrefused --retry-delay 1 \
  http://127.0.0.1:3001/api/health
pid=$(systemctl show hyperzone.service -p MainPID --value)
readlink -f "/proc/$pid/cwd"
```

　　2026-12-09 切换后，健康检查返回 `status: ok` 和 `database: up`，进程运行目录确认为 `9947168-wecom-r1` 对应的 `backend`。健康检查覆盖应用与数据库连接，群告警送达需单独验证。

## 启动后的增量验收

　　按[生产增量更新手册](HyperZone生产部署指导手册.html)第 05、06 节分别核查自动同步和单据关联。同时更新前端、后端和同步脚本，重启服务。确认生产已订阅 `POST /kapi/v2/hzkj/hzkj_leadmana/openapi/links/query`。履约、备货每批最多 20 个单号，主数据发布后分轮补齐历史关联，无需移库或清空队列。确认调度时间推进后，对照关系冷却、缺失任务、采集区和已发布区，抽查履约单与备货单。单看首页更新时间或 pending 为零无法判断关联是否齐全。

　　DFF3 默认使用 `WORKBENCH_RELATION_LEVEL=ENTRY`，可设为 `BILL` 仅查单据。沿用已有表结构。核对 `entryPublished`、`billPublished` 与 `quantityPartial`，分别抽查履约分录数量和备货采购链的来源。数量部分确认时保留已核实的单据关系。

　　关系补采默认上限为每轮 800 张。旧配置显式设置 500 时，将 `WORKBENCH_RELATION_REFRESH_LIMIT` 调至 800 或移除此覆盖项。优先处理缺快照单据，已验证且无变化的单据持续复用。检查 `relations.missingPublished`、`relations.pendingMissing` 和 `relations.readPublication`，分别确认首次补齐数、剩余缺快照数及发布结果。

## 排查端口占用或启动失败

```bash
ss -ltnp 'sport = :3001'
systemctl show hyperzone.service -p MainPID -p WorkingDirectory -p ExecStart
journalctl -u hyperzone.service -n 80 --no-pager
```

　　监听 PID 与 `MainPID` 一致时，通过 `systemctl` 管理该进程。PID 不一致时，先核对监听进程的归属和运行目录，再决定如何处理端口占用。
