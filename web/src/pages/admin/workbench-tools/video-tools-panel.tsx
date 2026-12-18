import { App, Button, Checkbox, InputNumber, Select, Switch, Spin } from "antd";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { MEDIAKIT_VIDEO_TOOL_MAX_SECONDS } from "@/lib/model-capabilities";
import { importVideoModels, loadVideoAdmin, resolutions, saveVideoAdmin, videoTools, type AdminVideoTools, type ToolSetting, type VideoToolOperation } from "@/services/api/video-tools";

export function VideoToolsPanel() {
    const { message } = App.useApp();
    const [data, setData] = useState<AdminVideoTools>();
    const [busy, setBusy] = useState(false);
    const [channel, setChannel] = useState<string>();
    const [error, setError] = useState("");
    useEffect(() => {
        void loadVideoAdmin()
            .then(setData)
            .catch((e) => setError(e.message));
    }, []);
    if (error) return <p role="alert">{error}</p>;
    if (!data) return <Spin />;
    const { models, channels, settings } = data;
    const change = (op: VideoToolOperation, values: Partial<ToolSetting>) => {
        setData({ ...data, settings: { ...settings, [op]: { ...settings[op], ...values } } });
    };
    async function save() {
        setBusy(true);
        try {
            await saveVideoAdmin(settings);
            message.success("视频处理设置已保存");
        } catch (e) {
            message.error((e as Error).message);
        } finally {
            setBusy(false);
        }
    }
    async function add() {
        if (!channel) return;
        setBusy(true);
        try {
            const { added } = await importVideoModels(channel);
            const next = await loadVideoAdmin();
            const draft = structuredClone(settings);
            for (const m of next.models) {
                if (m.channelId !== channel) continue;
                const key = m.pro ? "pro" : "standard";
                if (!draft[m.operation][key].modelId) draft[m.operation][key] = { modelId: m.id, channelId: channel, enabled: false };
            }
            setData({ ...next, settings: draft });
            message.success(`新增 ` + added + " 个模型，已跳过同名模型。请核对售价并启用模型，再保存绑定。");
        } catch (e) {
            message.error((e as Error).message);
        } finally {
            setBusy(false);
        }
    }
    return (
        <div className="grid max-w-6xl gap-4 pb-6">
            <section className="grid gap-3 rounded-xl border border-border p-5">
                <h3 className="font-semibold">接入火山 MediaKit</h3>
                <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
                    <li>
                        在{" "}
                        <Link className="text-primary" to="/admin/plugins">
                            插件管理
                        </Link>{" "}
                        启用 MediaKit 1.1.0 或以上版本。去水印还需在火山侧开通 IMP 跨服务授权。
                    </li>
                    <li>
                        在{" "}
                        <Link className="text-primary" to="/admin/channels">
                            渠道与模型
                        </Link>{" "}
                        新建系统渠道，填写 <code className="break-all">https://mediakit.cn-beijing.volces.com</code> 和 API Key。选择渠道后导入四个停用的模型。
                    </li>
                    <li>在「渠道与模型」编辑模型的价格档，核对售价后启用。模板只填示例售价，使用批量调价前还需在各档录入实际成本价。</li>
                    <li>示例价按分钟计费，去字幕和去水印均为 12 积分/分钟。标准版 720P 至 4K 依次为 9、18、36、72 积分/分钟，专业版为 10 倍。帧率超过 30 和 60 fps 时分别为基础档的 2 倍和 4 倍。</li>
                    <li>确认功能开放中的视频工作台、积分计费和用户组渠道权限。在下方启用版本后保存。关闭积分计费将按平台设置免费运行。</li>
                </ol>
                <div className="flex flex-wrap gap-2">
                    <Select aria-label="导入目标系统渠道" className="w-72 max-w-full" placeholder="选择系统渠道" value={channel} onChange={setChannel} options={channels.map((c) => ({ value: c.id, label: c.name + (c.enabled ? "" : "（已停用）") }))} />
                    <Button disabled={!channel} loading={busy} onClick={() => void add()}>
                        导入四个模型及示例价
                    </Button>
                </div>
            </section>
            {videoTools.map(({ operation: op, title, description }) => {
                const t = settings[op],
                    enhance = op === "enhance";
                return (
                    <section key={op} className="grid gap-4 rounded-xl border border-border p-5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="font-semibold">
                                {title}
                                <span className="ml-3 text-sm font-normal text-muted-foreground">{description}</span>
                            </h3>
                            <label className="flex items-center gap-2 text-sm">
                                首页展示
                                <Switch checked={t.home} onChange={(home) => change(op, { home })} />
                            </label>
                        </div>
                        {(enhance ? (["standard", "pro"] as const) : (["standard"] as const)).map((key) => {
                            const b = t[key],
                                list = models.filter((m) => m.operation === op && m.pro === (key === "pro"));
                            const label = enhance ? (key === "pro" ? "专业版" : "标准版") : "处理模型";
                            return (
                                <div key={key} className="flex flex-wrap items-center gap-3">
                                    <span className="w-20 text-sm">{label}</span>
                                    <Select
                                        className="min-w-48 flex-1"
                                        aria-label={title + label}
                                        placeholder="绑定对应协议的渠道模型"
                                        allowClear
                                        value={b.modelId}
                                        options={list.map((m) => ({ value: m.id, label: m.name + " · " + m.modelKey + (m.enabled ? "" : "（未就绪）") }))}
                                        onChange={(id) => {
                                            const m = list.find((item) => item.id === id);
                                            change(op, { [key]: { modelId: id, channelId: m?.channelId, enabled: false } });
                                        }}
                                    />
                                    <Switch
                                        aria-label={"启用" + title + label}
                                        checkedChildren="启用"
                                        unCheckedChildren="停用"
                                        disabled={!b.enabled && !list.find((m) => m.id === b.modelId)?.enabled}
                                        checked={b.enabled}
                                        onChange={(enabled) => change(op, { [key]: { ...b, enabled } })}
                                    />
                                </div>
                            );
                        })}
                        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-sm">
                            <label>
                                最长秒数　
                                <InputNumber min={1} max={MEDIAKIT_VIDEO_TOOL_MAX_SECONDS} precision={0} value={t.maxSeconds} onChange={(v) => change(op, { maxSeconds: v || 1 })} />
                            </label>
                            {op === "watermark_remove" && (
                                <label>
                                    最多选框　
                                    <InputNumber min={1} max={20} precision={0} value={t.maxRegions} onChange={(v) => change(op, { maxRegions: v || 1 })} />
                                </label>
                            )}
                            {enhance && (
                                <>
                                    <label>
                                        默认版本　
                                        <Select
                                            value={t.defaultVersion}
                                            onChange={(defaultVersion) => change(op, { defaultVersion })}
                                            options={[
                                                { value: "standard", label: "标准版" },
                                                { value: "pro", label: "专业版" },
                                            ]}
                                        />
                                    </label>
                                    <label>
                                        默认分辨率　
                                        <Select
                                            className="w-36"
                                            value={t.defaultResolution}
                                            onChange={(defaultResolution) => change(op, { defaultResolution })}
                                            options={["auto", ...resolutions].map((v) => ({ value: v, label: v === "auto" ? "自动升一档" : v.toUpperCase() }))}
                                        />
                                    </label>
                                    <div>
                                        允许补帧　
                                        <Checkbox.Group<number>
                                            options={[
                                                { value: 30, label: "30 fps" },
                                                { value: 60, label: "60 fps" },
                                            ]}
                                            value={t.fps || []}
                                            onChange={(fps) => change(op, { fps })}
                                        />
                                    </div>
                                </>
                            )}
                        </div>
                    </section>
                );
            })}
            <div>
                <Button type="primary" loading={busy} onClick={() => void save()}>
                    保存视频处理设置
                </Button>
            </div>
        </div>
    );
}
