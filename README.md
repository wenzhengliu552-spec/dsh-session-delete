# dsh-session-delete

为 DeepSeek Harness 左侧会话列表增加**永久删除**功能。

![bundle](https://img.shields.io/badge/DeepSeek%20Harness-plugin-4f46e5)

## 功能

- **就地删除**：鼠标悬停会话行后，点击右侧垃圾桶即可选择「删除会话」。
- **二次确认**：确认弹窗会显示目标会话标题，明确提示消息记录将被永久移除、无法恢复。
- **运行保护**：正在执行任务的会话会提示先停止任务；删除进行中时也会阻止重复提交。
- **完整清理**：空闲的活动会话先经过 DSH 的生命周期清理，再删除持久化记录；冷会话直接删除其会话目录，随后清理置顶、归档状态。
- **即时同步**：删除成功后同步左侧列表，冷会话通过 DSH 的 `api-session/removed` 事件移除。
- **失败提示**：删除失败时保留确认界面并显示具体原因，不会把失败当作成功。

> 删除是永久操作，不走回收站。插件只删除你确认的那一个会话及其关联状态，其他会话不受影响。

## 兼容性

在 Windows 桌面版 DeepSeek Harness 上开发并完成过真实界面删除验证。插件依赖 DSH 的 bundle/client 扩展机制与 typert 远程调用；其他版本需要以其实际 API 为准。

## 目录结构

```text
dsh-session-delete/
├─ cordis.patch.yml       # DSH bundle 插入声明
├─ package.json
├─ lib/
│  ├─ index.js            # 宿主端：生命周期、路径校验、删除与事件
│  └─ client.js           # 客户端：列表操作、确认弹窗、状态同步
└─ test/
   ├─ session-delete.test.mjs
   └─ client-delete.test.cjs
```

## 本地验证

开发与测试环境使用 Node.js 24。项目没有第三方运行时依赖。

```bash
git clone https://github.com/wenzhengliu552-spec/dsh-session-delete.git
cd dsh-session-delete
npm test
```

将插件安装到 DeepSeek Harness 的桌面 profile 并启用后，无需单独启动服务；打开左侧会话列表，悬停目标会话并点击垃圾桶图标即可。

## 工作方式

1. 点击会话行右侧的垃圾桶，打开确认弹窗。
2. 点击「永久删除」，客户端调用宿主的 `sessionDelete/removeSession`。
3. 宿主检查会话确实存在，并拒绝删除正在运行的会话。
4. 对活动会话调用 DSH 的生命周期清理流程，等待任务排空并释放持久化句柄；对冷会话直接定位磁盘记录。
5. 校验会话目录位于持久化根目录之下，移除该会话目录，最后清理置顶/归档状态并通知客户端更新列表。

## 注意事项

- 请在删除前确认会话标题。会话一旦删除，其消息记录、派生数据与目录将从本机移除。
- 运行中的会话需先停止当前任务，或等待其结束后再删除。
- 当前只支持 DSH 的 JSONL 存储后端；遇到其他存储后端会明确报错，不会绕过存储层直接删文件。
- 升级 DSH 后若插件未加载，请先确认其扩展 API 与版本是否兼容。
