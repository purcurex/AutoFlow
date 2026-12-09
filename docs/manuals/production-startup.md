# HyperZone 生产启动与端口

适用于现有 Linux 生产服务器。记录日期为 2026-12-09。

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

## 排查端口占用或启动失败

```bash
ss -ltnp 'sport = :3001'
systemctl show hyperzone.service -p MainPID -p WorkingDirectory -p ExecStart
journalctl -u hyperzone.service -n 80 --no-pager
```

监听 PID 与 `MainPID` 一致时，通过 `systemctl` 管理该进程。PID 不一致时，先核对监听进程的归属和运行目录，再决定如何处理端口占用。
