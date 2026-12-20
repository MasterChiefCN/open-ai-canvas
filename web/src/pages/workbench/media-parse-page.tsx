import { useQuery } from "@tanstack/react-query";
import { App, Button, Input, Spin } from "antd";
import { CheckCircle2, ChevronDown, ClipboardPaste, Link2, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { WorkspacePage } from "@/components/layout/workspace-page";
import { useWalletBalance } from "@/hooks/use-wallet-balance";
import { openWorkspaceWallet } from "@/lib/workspace-wallet";
import { identifyPlatform, matchPlatform, parseCredits, platformGuide, platformIcon } from "@/lib/media-parse";
import { ApiError } from "@/services/api/request";
import { mediaParseQuery, submitMediaParse, type PublicPlatform, type ParsedWork, type ParserConfig } from "@/services/api/media-parse";
import { useUserStore } from "@/stores/use-user-store";
import { MediaParseResult } from "./media-parse-result";
import "./media-parse.css";

function Platforms({ platforms }: { platforms: PublicPlatform[] }) {
    const [all, setAll] = useState(false);
    const [q, setQ] = useState("");
    const [id, setId] = useState("");
    const popular = platforms.filter((p) => p.state === "enabled" && p.featured).slice(0, 8);
    const first = popular.length ? popular : platforms.slice(0, 8);
    const list = all ? platforms.filter((p) => matchPlatform(p, q)) : first;
    const current = list.find((p) => p.id === id);
    const guide = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (id) guide.current?.scrollIntoView({ block: "nearest" });
    }, [id]);
    return (
        <section className="mp-platforms" aria-label="支持平台">
            <div className="mp-line">
                <h2>支持平台</h2>
                {platforms.length > first.length && (
                    <button
                        className="mp-link"
                        type="button"
                        aria-expanded={all}
                        onClick={() => {
                            setAll(!all);
                            setQ("");
                            setId("");
                        }}
                    >
                        {all ? "收起" : `查看全部 ${platforms.length} 个平台`}
                        <ChevronDown size={15} className={all ? "rotate-180" : ""} />
                    </button>
                )}
            </div>
            {all && (
                <Input
                    allowClear
                    aria-label="搜索平台"
                    placeholder="搜索平台，如抖音、B站、即梦"
                    prefix={<Search size={15} />}
                    value={q}
                    onChange={(e) => {
                        setQ(e.target.value);
                        setId("");
                    }}
                />
            )}
            <div className="mp-brands">
                {list.map((p) => (
                    <button key={p.id} type="button" aria-expanded={id === p.id} className="mp-brand" data-maintenance={p.state === "maintenance"} onClick={() => setId(id === p.id ? "" : p.id)}>
                        <img src={platformIcon(p.id)} alt="" loading={all ? "lazy" : "eager"} width={38} height={38} />
                        <span>{p.name}</span>
                        {p.state === "maintenance" && <small>维护中</small>}
                    </button>
                ))}
            </div>
            {current ? (
                <div ref={guide} className="mp-info" aria-live="polite">
                    <div className="mp-line">
                        <strong>
                            {current.name} · {current.state === "maintenance" ? "正在维护" : "怎么复制链接？"}
                        </strong>
                        <button type="button" aria-label="关闭平台说明" onClick={() => setId("")}>
                            <X size={16} />
                        </button>
                    </div>
                    {current.state === "maintenance" ? (
                        <p>该平台暂时无法解析，请稍后再试。</p>
                    ) : (
                        <>
                            <p>{platformGuide(current)}</p>
                            <p className="mp-help">
                                可提取{current.kinds.join("、")}，以作品实际内容为准。{current.watermark ? "部分素材保留原平台水印。" : ""}
                            </p>
                        </>
                    )}
                </div>
            ) : (
                <p className="mp-help text-center">{!list.length ? "没有找到这个平台，请尝试其他名称。" : "点击图标，查看支持的内容和复制链接的方法"}</p>
            )}
        </section>
    );
}

function ParseForm({ config, refresh, userID }: { config: ParserConfig; refresh: () => void; userID: string }) {
    const { message } = App.useApp();
    const [text, setText] = useState("");
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState("");
    const [work, setWork] = useState<ParsedWork>();
    const active = useRef<AbortController | null>(null);
    const box = useRef<HTMLTextAreaElement>(null);
    const price = config.priceMicrocredits;
    const { account } = useWalletBalance(userID, price > 0);
    const insufficient = account != null && account.availableMicrocredits < price;
    const detected = identifyPlatform(text, config.platforms);
    const platform = detected.platform;
    const invalid = platform?.state === "maintenance" ? platform.name + "正在维护，请稍后再试" : detected.problem;
    useEffect(
        () => () => {
            active.current?.abort();
        },
        [],
    );
    function change(next: string) {
        setText(next);
        setProblem("");
        setWork(undefined);
    }
    async function paste() {
        try {
            const content = await navigator.clipboard.readText();
            if (!content.trim()) throw new Error();
            if (content.length > 2048) {
                message.warning("分享内容过长，请单独粘贴链接");
                return;
            }
            if (!active.current) change(content);
        } catch {
            box.current?.focus();
            message.info("请在输入框内长按粘贴，或按 Ctrl / ⌘ + V。");
        }
    }
    async function submit() {
        if (active.current) return;
        if (insufficient) {
            openWorkspaceWallet({ tab: "topup", category: "credits" });
            return;
        }
        if (invalid || !platform) {
            box.current?.focus();
            setProblem(invalid || "请先粘贴作品链接");
            return;
        }
        const controller = new AbortController();
        active.current = controller;
        setProblem("");
        setBusy(true);
        setWork(undefined);
        try {
            const result = await submitMediaParse(text.trim(), price, controller.signal);
            if (!controller.signal.aborted) setWork(result);
        } catch (e) {
            if (!controller.signal.aborted) {
                setProblem(e instanceof Error ? e.message : "解析失败，请稍后重试");
                if (e instanceof ApiError && [409, 403].includes(e.status ?? 0)) refresh();
            }
        } finally {
            active.current = null;
            if (!controller.signal.aborted) setBusy(false);
            window.dispatchEvent(new CustomEvent("wallet:updated"));
        }
    }
    return (
        <>
            <section className="mp-box">
                <div className="mp-line">
                    <div className="mp-identity">
                        <span className="mp-mark">
                            <Link2 size={21} />
                        </span>
                        <h1>素材解析</h1>
                    </div>
                    {price > 0 && (
                        <span className="mp-help">
                            通用积分 <strong>{account ? parseCredits(account.availableMicrocredits) : "—"}</strong>
                        </span>
                    )}
                </div>
                <p className="mp-intro">点「分享」→「复制链接」，粘贴到这里。</p>
                <div className="mp-editor">
                    <textarea aria-label="作品分享链接或完整分享文案" ref={box} rows={3} maxLength={2048} value={text} readOnly={busy} spellCheck={false} placeholder="粘贴链接或整段分享文案" onChange={(e) => change(e.target.value)} />
                    <div className="mp-line">
                        <span aria-live="polite" className={invalid && text.trim() ? "mp-warning" : "mp-help"}>
                            {!text.trim()
                                ? "视频、图片、音频、文案"
                                : invalid ||
                                  (platform && (
                                      <span className="mp-identified">
                                          <img width={18} height={18} src={platformIcon(platform.id)} alt="" />
                                          已识别 · {platform.name}
                                      </span>
                                  ))}
                        </span>
                        {text ? (
                            <button
                                className="mp-link"
                                type="button"
                                disabled={busy}
                                onClick={() => {
                                    change("");
                                    box.current?.focus();
                                }}
                            >
                                清空
                            </button>
                        ) : (
                            <button className="mp-link" type="button" onClick={() => void paste()}>
                                <ClipboardPaste size={15} />
                                粘贴
                            </button>
                        )}
                    </div>
                </div>
                <div className="mp-line mp-submit">
                    <span className="mp-help">{price > 0 ? "每次解析成功后扣费，失败不扣费" : "当前免费使用"}</span>
                    <button type="button" className="mp-primary" aria-busy={busy} disabled={busy || Boolean(text.trim() && invalid)} onClick={() => void submit()}>
                        {busy ? (
                            <>
                                <Spin size="small" /> 正在解析…
                            </>
                        ) : insufficient ? (
                            "积分不足，去充值"
                        ) : price > 0 ? (
                            "立即解析 · " + parseCredits(price) + " 积分"
                        ) : (
                            "免费解析"
                        )}
                    </button>
                </div>
                {problem && (
                    <p className="mp-warning mt-2" role="alert">
                        {problem}
                    </p>
                )}
                {work && (
                    <div className="mp-done" role="status">
                        <CheckCircle2 size={16} />
                        解析成功，{work.chargedMicrocredits ? "已扣除 " + parseCredits(work.chargedMicrocredits) + " 积分" : "本次未扣积分"}
                    </div>
                )}
                {!work && <Platforms platforms={config.platforms} />}
            </section>
            {work && <MediaParseResult work={work} />}
            <p className="mp-help text-center">请仅解析自己发布或已获授权的公开内容。文件直接下载到设备，不占用资产空间。</p>
        </>
    );
}
export default function MediaParsePage() {
    const query = useQuery(mediaParseQuery);
    const userID = useUserStore((s) => s.user?.id);
    return (
        <WorkspacePage className="mp-page">
            <div className="mp-wrap">
                {query.isLoading ? (
                    <Spin />
                ) : query.isError && !query.data ? (
                    <div className="mp-box" role="alert">
                        {query.error.message} <Button onClick={() => void query.refetch()}>重新加载</Button>
                    </div>
                ) : query.data?.enabled && userID ? (
                    <ParseForm key={userID} config={query.data} refresh={() => void query.refetch()} userID={userID} />
                ) : (
                    <div className="mp-box text-center">
                        <h1>素材解析暂未开放</h1>
                        <p className="mp-intro">请稍后再来。</p>
                    </div>
                )}
            </div>
        </WorkspacePage>
    );
}
