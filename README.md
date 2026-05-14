# Lolibrary 辅助检索

这是一个私用的 Lolibrary 查询入口，不做镜像、不建数据库、不长期保存条目数据。每次搜索由后端临时请求 Lolibrary 的公开搜索页，解析当前页结果后返回给前端展示。

筛选菜单会从 Lolibrary 公开搜索页读取，包含分类、品牌、特征、颜色、标签和年份范围。筛选参数会随本次搜索一起转发给 Lolibrary，不会被写入数据库。

重复搜索会在进程内存里短暂缓存 5 分钟，默认最多保留 80 组查询；缓存不会写入硬盘，重启服务后自动清空。

## 启动

```bash
npm start
```

打开 `http://localhost:4173`。

## 部署到 GitHub + Vercel

这个项目已经包含 Vercel 可识别的 `api/` 后端函数和 `public/` 静态页面。

1. 在 GitHub 创建一个新仓库。
2. 把本项目文件推送到仓库根目录。
3. 打开 Vercel，选择 `Add New Project`，导入这个 GitHub 仓库。
4. Framework Preset 选择 `Other` 或保持自动识别。
5. Build Command 留空。
6. Output Directory 留空。
7. 在 Vercel 的 Environment Variables 里添加：

```text
ACCESS_TOKEN=换成你的口令
```

部署完成后，访问：

```text
https://你的项目名.vercel.app/?token=你的口令
```

如果不设置 `ACCESS_TOKEN`，任何拿到网址的人都可以查询，不建议公开使用。

## 私有访问

如果要放到朋友能访问的服务器上，建议设置口令：

```bash
ACCESS_TOKEN=换成你的口令 npm start
```

前端默认没有口令输入框。公开部署时可以在反向代理层加密码，或者再加一个很小的口令输入。

## 边界

- 不保存搜索结果到本地数据库。
- 不批量抓全站。
- 每条结果都链接回 Lolibrary 原条目。
- 遵守 Lolibrary `robots.txt` 中 `search=yes`、`ai-train=no` 的信号。
