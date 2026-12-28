import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { App, Button, Form, Input } from "antd";
import type { ColumnsType } from "antd/es/table";
import { Ban, Eye, RefreshCw, Search, TicketCheck } from "lucide-react";

import { PaginationBar } from "@/pages/admin/components/admin-ui";
import { formatCredits } from "@/constant/credits";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { listAdminTopupProducts } from "@/services/api/payments";
import { ApiError } from "@/services/api/request";
import { listAdminUserGroups } from "@/services/api/user-groups";
import {
    createAdminRedeemBatch,
    disableAdminRedeemBatch,
    getAdminCreditPolicy,
    listAdminRedeemBatches,
    redeemCapabilityLabel,
    type AdminRedeemCode,
    type RedeemAllowedCapability,
    type RedeemBatch,
    type RedeemBatchKind,
} from "@/services/api/admin-finance";
import { AdminDataTable, AdminRowActions, AdminStatusBadge, AdminTableEmpty, type AdminStatusTone } from "./admin-ui";
import { Select } from "@/components/ui/base/select";
import { AdminFieldTag, AdminRecordCell, AdminRecordTime } from "../ui/record";
import { BatchStatusDistribution, CreateRedeemBatchDrawer, GeneratedCodesModal, RedeemBatchCodesDrawer } from "./redemption-codes-modals";

export type RedeemFormValues = {
    kind?: RedeemBatchKind;
    membershipProductId?: string;
    membershipProductName?: string;
    membershipMonths?: number | null;
    membershipGroup?: string;
    creditExpiry?: string;
    amount?: number | null;
    count?: number | null;
    note?: string;
    onePerUser?: boolean;
    allowedCapability?: RedeemAllowedCapability;
    expiresAt?: string;
};
export type PendingRedeemBatch = {
    kind: RedeemBatchKind;
    membershipProductId?: string;
    membershipProductName?: string;
    membershipMonths?: number;
    membershipGroup?: string;
    membershipGroupName?: string;
    amountMicrocredits: number;
    count: number;
    totalMicrocredits: number;
    note?: string;
    onePerUser: boolean;
    creditExpiry?: string;
    allowedCapability: RedeemAllowedCapability;
    expiresAt?: string;
};
type BatchValidity = "all" | "active" | "expired";
type BatchKindFilter = "all" | RedeemBatchKind;
export type DetailStatus = "all" | "available" | "redeemed" | "expired" | "disabled";

export const MICRO_CREDITS_PER_CREDIT = 1_000_000;
export const MAX_MONTHLY_CREDITS_MICROCREDITS = 1_000_000_000 * MICRO_CREDITS_PER_CREDIT;
export const DEFAULT_CREATE_VALUES: RedeemFormValues = { kind: "credits", amount: 10, count: 10, membershipMonths: 1, onePerUser: false, allowedCapability: "", creditExpiry: "" };
export const GENERATED_PREVIEW_LIMIT = 200;
export const DETAIL_STATUS_LABELS: Record<DetailStatus, string> = {
    all: "全部状态",
    available: "可用",
    redeemed: "已核销",
    expired: "已过期",
    disabled: "已禁用",
};

export function isMembershipRedeemBatch(batch?: Pick<RedeemBatch, "kind"> | null) {
    return batch?.kind === "membership";
}

export default function RedemptionCodesPanel({ createOpen, onCreateOpenChange, onCreateBlockedChange }: { createOpen: boolean; onCreateOpenChange: (open: boolean) => void; onCreateBlockedChange: (blocked: boolean) => void }) {
    const { message } = App.useApp();
    const [batches, setBatches] = useState<RedeemBatch[]>([]);
    const [generatedCodes, setGeneratedCodes] = useState<string[]>([]);
    const [generatedBatchId, setGeneratedBatchId] = useState("");
    const [selectedBatch, setSelectedBatch] = useState<RedeemBatch | null>(null);
    const [pendingCreate, setPendingCreate] = useState<PendingRedeemBatch | null>(null);
    const [loading, setLoading] = useState(true);
    const [listError, setListError] = useState("");
    const [uncertainCreateNotice, setUncertainCreateNotice] = useState("");
    const [creating, setCreating] = useState(false);
    const [disablingBatchIds, setDisablingBatchIds] = useState<Set<string>>(() => new Set());
    const [keyword, setKeyword] = useState("");
    const debouncedKeyword = useDebouncedValue(keyword);
    const [kindFilter, setKindFilter] = useState<BatchKindFilter>("all");
    const [validity, setValidity] = useState<BatchValidity>("all");
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(20);
    const [total, setTotal] = useState(0);
    const [form] = Form.useForm<RedeemFormValues>();
    const listRequestRef = useRef(0);
    const createInFlightRef = useRef(false);
    const batchMutationsRef = useRef(new Set<string>());
    const watchedKind = (Form.useWatch("kind", form) as RedeemBatchKind | undefined) || "credits";
    const watchedAmount = Form.useWatch("amount", form);
    const watchedCount = Form.useWatch("count", form);
    const watchedMonths = Form.useWatch("membershipMonths", form);

    const productsQuery = useQuery({ queryKey: ["admin-redeem-membership-products"], queryFn: listAdminTopupProducts, enabled: createOpen });
    const groupsQuery = useQuery({ queryKey: ["admin-redeem-user-groups"], queryFn: listAdminUserGroups, enabled: createOpen });
    const policyQuery = useQuery({ queryKey: ["admin-redeem-credit-policy"], queryFn: getAdminCreditPolicy, enabled: createOpen });
    const membershipProducts = useMemo(() => (productsQuery.data?.products ?? []).filter((item) => item.kind === "membership" && (item.membershipMonths ?? 0) > 0), [productsQuery.data?.products]);
    const userGroups = groupsQuery.data?.groups ?? [];
    const groupNamesByCode = useMemo(() => Object.fromEntries(userGroups.map((group) => [group.code, group.name])), [userGroups]);

    const draftTotal = useMemo(() => {
        const amount = Number(watchedAmount);
        const count = Number(watchedCount);
        if (!Number.isFinite(amount) || !Number.isInteger(count) || count <= 0) return null;
        if (watchedKind === "membership") {
            const months = Number(watchedMonths);
            if (amount < 0 || !Number.isInteger(months) || months < 1 || months > 120) return null;
            const monthlyMicrocredits = Math.round(amount * MICRO_CREDITS_PER_CREDIT);
            const totalMicrocredits = monthlyMicrocredits * months * count;
            return Number.isSafeInteger(monthlyMicrocredits) && Number.isSafeInteger(totalMicrocredits) ? totalMicrocredits : null;
        }
        if (amount <= 0) return null;
        const amountMicrocredits = Math.round(amount * MICRO_CREDITS_PER_CREDIT);
        const totalMicrocredits = amountMicrocredits * count;
        return Number.isSafeInteger(amountMicrocredits) && Number.isSafeInteger(totalMicrocredits) ? totalMicrocredits : null;
    }, [watchedKind, watchedAmount, watchedCount, watchedMonths]);

    const reload = async (targetPage = page, targetPageSize = pageSize, queryOverride?: { keyword?: string; kind?: BatchKindFilter; validity?: BatchValidity }) => {
        const requestId = ++listRequestRef.current;
        const queryKeyword = (queryOverride?.keyword ?? debouncedKeyword).trim();
        const queryKind = queryOverride?.kind ?? kindFilter;
        const queryValidity = queryOverride?.validity ?? validity;
        setLoading(true);
        setListError("");
        setBatches([]);
        setTotal(0);
        try {
            const result = await listAdminRedeemBatches({
                keyword: queryKeyword || undefined,
                kind: queryKind === "all" ? undefined : queryKind,
                validity: queryValidity === "all" ? undefined : queryValidity,
                page: targetPage,
                pageSize: targetPageSize,
            });
            if (requestId !== listRequestRef.current) return false;
            const lastPage = Math.max(1, Math.ceil(result.total / targetPageSize));
            if (targetPage > lastPage) {
                setPage(lastPage);
                return true;
            }
            setBatches(result.batches);
            setTotal(result.total);
            return true;
        } catch (error) {
            if (requestId === listRequestRef.current) {
                const detail = error instanceof Error ? error.message : "读取兑换码批次失败";
                setListError(detail);
                message.error(detail);
            }
            return false;
        } finally {
            if (requestId === listRequestRef.current) setLoading(false);
        }
    };

    useEffect(() => {
        if (createOpen) form.setFieldsValue(DEFAULT_CREATE_VALUES);
    }, [createOpen, form]);

    useEffect(() => {
        void reload(page, pageSize);
    }, [debouncedKeyword, kindFilter, validity, page, pageSize]);

    const closeCreateDrawer = () => {
        if (creating || pendingCreate) return;
        form.resetFields();
        onCreateOpenChange(false);
    };

    const previewCreate = (values: RedeemFormValues) => {
        const kind: RedeemBatchKind = values.kind === "membership" ? "membership" : "credits";
        const count = Number(values.count);
        if (!Number.isInteger(count) || count < 1 || count > 5000) {
            message.error("生成数量需为 1–5000 的整数");
            return;
        }
        let expiresAt: string | undefined;
        if (values.expiresAt) {
            const timestamp = new Date(values.expiresAt);
            if (Number.isNaN(timestamp.getTime()) || timestamp.getTime() <= Date.now()) {
                form.setFields([{ name: "expiresAt", errors: ["过期时间必须晚于当前时间"] }]);
                return;
            }
            expiresAt = timestamp.toISOString();
        }
        if (kind === "membership") {
            const productName = values.membershipProductName?.trim() || "";
            const months = Number(values.membershipMonths);
            const groupCode = values.membershipGroup?.trim() || "";
            const monthlyAmount = Number(values.amount ?? 0);
            const amountMicrocredits = Math.round(monthlyAmount * MICRO_CREDITS_PER_CREDIT);
            const totalMicrocredits = amountMicrocredits * months * count;
            if (!productName || productName.length > 120) {
                message.error("请填写 1–120 字的会员套餐名称");
                return;
            }
            if (!Number.isInteger(months) || months < 1 || months > 120) {
                message.error("订阅月数需为 1–120 个月");
                return;
            }
            if (!groupCode) {
                message.error("请选择生效用户组");
                return;
            }
            if (!Number.isFinite(monthlyAmount) || monthlyAmount < 0 || !Number.isSafeInteger(amountMicrocredits) || amountMicrocredits < 0 || amountMicrocredits > MAX_MONTHLY_CREDITS_MICROCREDITS || !Number.isSafeInteger(totalMicrocredits)) {
                message.error("每月发放积分或生成数量超出可安全处理的范围");
                return;
            }
            setPendingCreate({
                kind: "membership",
                membershipProductId: values.membershipProductId || undefined,
                membershipProductName: productName,
                membershipMonths: months,
                membershipGroup: groupCode,
                membershipGroupName: groupNamesByCode[groupCode] || groupCode,
                amountMicrocredits,
                count,
                totalMicrocredits,
                note: values.note?.trim() || undefined,
                onePerUser: Boolean(values.onePerUser),
                creditExpiry: values.creditExpiry || undefined,
                allowedCapability: "",
                expiresAt,
            });
            return;
        }
        const amount = Number(values.amount);
        const amountMicrocredits = Math.round(amount * MICRO_CREDITS_PER_CREDIT);
        const totalMicrocredits = amountMicrocredits * count;
        if (!Number.isFinite(amount) || amount <= 0 || !Number.isSafeInteger(amountMicrocredits) || amountMicrocredits <= 0 || !Number.isSafeInteger(totalMicrocredits)) {
            message.error("积分面额或生成数量超出可安全处理的范围");
            return;
        }
        setPendingCreate({
            kind: "credits",
            amountMicrocredits,
            count,
            totalMicrocredits,
            note: values.note?.trim() || undefined,
            onePerUser: Boolean(values.onePerUser),
            creditExpiry: values.creditExpiry,
            allowedCapability: values.allowedCapability || "",
            expiresAt,
        });
    };

    const createBatch = async () => {
        if (!pendingCreate || createInFlightRef.current) return;
        createInFlightRef.current = true;
        setCreating(true);
        try {
            const payload =
                pendingCreate.kind === "membership"
                    ? {
                          kind: "membership" as const,
                          membershipProductId: pendingCreate.membershipProductId,
                          membershipProductName: pendingCreate.membershipProductName,
                          membershipMonths: pendingCreate.membershipMonths,
                          membershipGroup: pendingCreate.membershipGroup,
                          amountMicrocredits: pendingCreate.amountMicrocredits,
                          count: pendingCreate.count,
                          note: pendingCreate.note,
                          onePerUser: pendingCreate.onePerUser,
                          creditExpiry: pendingCreate.creditExpiry,
                          expiresAt: pendingCreate.expiresAt,
                      }
                    : {
                          kind: "credits" as const,
                          amountMicrocredits: pendingCreate.amountMicrocredits,
                          count: pendingCreate.count,
                          note: pendingCreate.note,
                          onePerUser: pendingCreate.onePerUser,
                          creditExpiry: pendingCreate.creditExpiry,
                          allowedCapability: pendingCreate.allowedCapability,
                          expiresAt: pendingCreate.expiresAt,
                      };
            const result = await createAdminRedeemBatch(payload);
            setPendingCreate(null);
            form.resetFields();
            onCreateOpenChange(false);
            setGeneratedCodes(result.codes);
            setGeneratedBatchId(result.batch.id);
            setPage(1);
            await reload(1, pageSize);
            message.success(`已生成 ${result.codes.length} 个${pendingCreate.kind === "membership" ? "会员订阅" : ""}兑换码`);
        } catch (error) {
            const detail = error instanceof Error ? error.message : "生成兑换码失败";
            if (isMutationResultUncertain(error)) {
                setPendingCreate(null);
                form.resetFields();
                onCreateOpenChange(false);
                onCreateBlockedChange(true);
                setPage(1);
                setKeyword("");
                setKindFilter("all");
                setValidity("all");
                const refreshed = await reload(1, pageSize, { keyword: "", kind: "all", validity: "all" });
                setUncertainCreateNotice(`上一次生成请求的结果暂时无法确认：${detail}。${refreshed ? "已切换到未筛选的完整列表，请核对最新批次。" : "完整列表刷新失败，请在网络恢复后再次刷新。"} 核对完成前，生成入口已暂停。`);
                message.warning({ content: "生成结果待核对，系统没有自动重试。请检查完整批次列表后再继续。", duration: 7 });
            } else {
                setPendingCreate(null);
                message.error(detail);
            }
        } finally {
            createInFlightRef.current = false;
            setCreating(false);
        }
    };

    const disableBatch = async (batch: RedeemBatch) => {
        if (batchMutationsRef.current.has(batch.id)) return;
        batchMutationsRef.current.add(batch.id);
        setDisablingBatchIds((current) => new Set(current).add(batch.id));
        try {
            const result = await disableAdminRedeemBatch(batch.id);
            message.success(`已禁用 ${result.disabledCount} 个兑换码`);
        } catch (error) {
            const detail = error instanceof Error ? error.message : "禁用批次失败";
            if (isMutationResultUncertain(error)) message.warning({ content: `禁用结果暂时无法确认：${detail}。已刷新批次状态，请核对后再操作。`, duration: 6 });
            else message.error(detail);
        } finally {
            batchMutationsRef.current.delete(batch.id);
            setDisablingBatchIds((current) => {
                const next = new Set(current);
                next.delete(batch.id);
                return next;
            });
            await reload(page, pageSize);
        }
    };

    const columns: ColumnsType<RedeemBatch> = [
        { title: "创建时间", dataIndex: "createdAt", width: 120, render: (value: string) => <AdminRecordTime value={value} /> },
        {
            title: "批次",
            width: 220,
            render: (_, batch) => {
                const membership = isMembershipRedeemBatch(batch);
                return (
                    <AdminRecordCell
                        primary={
                            <div className="flex flex-wrap items-center gap-1.5">
                                <button type="button" className="admin-table-primary-link" onClick={() => setSelectedBatch(batch)}>
                                    {batch.note || (membership ? batch.membershipProductName || "会员订阅批次" : "未备注批次")}
                                </button>
                                {membership ? <AdminStatusBadge label="会员订阅" tone="success" /> : null}
                                {!membership && batch.allowedCapability ? <AdminStatusBadge label={redeemCapabilityLabel(batch.allowedCapability)} tone={batch.allowedCapability === "image" ? "warning" : "info"} /> : null}
                                {batch.onePerUser ? <AdminStatusBadge label="限兑 1 次" tone="info" /> : null}
                            </div>
                        }
                        secondary={batch.id}
                    />
                );
            },
        },
        {
            title: "单码权益",
            width: 210,
            render: (_, batch) =>
                isMembershipRedeemBatch(batch) ? (
                    <AdminRecordCell
                        primary={`${batch.membershipProductName || "会员订阅"} · ${batch.membershipMonths || 0} 个月`}
                        secondary={[batch.membershipGroupName || batch.membershipGroup, batch.amountMicrocredits > 0 ? `每月 ${formatCredits(batch.amountMicrocredits)} 积分` : "仅分组权益"].filter(Boolean).join(" · ")}
                    />
                ) : (
                    <span className="font-medium tabular-nums">{formatCredits(batch.amountMicrocredits)} 积分</span>
                ),
        },
        { title: "总数", dataIndex: "count", width: 72, align: "right", render: (value) => <span className="tabular-nums">{value}</span> },
        { title: "状态分布", width: 300, align: "center", render: (_, batch) => <BatchStatusDistribution batch={batch} /> },
        { title: "兑换截止", dataIndex: "expiresAt", width: 125, render: (value?: string) => (value ? <AdminRecordTime value={value} /> : <AdminFieldTag>永久有效</AdminFieldTag>) },
        {
            title: "操作",
            width: 220,
            align: "center",
            render: (_, batch) => (
                <div className="flex justify-center">
                    <AdminRowActions
                        primary={{ label: "查看明细", icon: <Eye className="size-3.5" />, onClick: () => setSelectedBatch(batch) }}
                        actions={[
                            {
                                key: "disable",
                                label: "禁用批次",
                                icon: <Ban className="size-3.5" />,
                                danger: true,
                                disabled: (batch.availableCount ?? 0) <= 0 || disablingBatchIds.has(batch.id),
                                confirm: {
                                    title: "禁用该批次的可用兑换码？",
                                    description: `${batch.note || (isMembershipRedeemBatch(batch) ? batch.membershipProductName : "") || `批次 ${batch.id.slice(0, 8)}`}：${formatBatchDisableImpact(batch)}；已核销和已过期记录不变，操作不可撤销。`,
                                    okText: "确认禁用",
                                },
                                onClick: () => disableBatch(batch),
                            },
                        ]}
                    />
                </div>
            ),
        },
    ];
    const hasFilters = Boolean(keyword.trim() || kindFilter !== "all" || validity !== "all");

    return (
        <div className="admin-redemption-codes flex min-h-0 flex-1 flex-col">
            {uncertainCreateNotice ? (
                <div className="admin-redemption-uncertain-notice" role="alert">
                    <div>
                        <strong>生成结果待核对</strong>
                        <p>{uncertainCreateNotice}</p>
                    </div>
                    <Button
                        loading={loading}
                        onClick={() => {
                            void (async () => {
                                setKeyword("");
                                setKindFilter("all");
                                setValidity("all");
                                setPage(1);
                                const refreshed = await reload(1, pageSize, { keyword: "", kind: "all", validity: "all" });
                                if (!refreshed) return;
                                setUncertainCreateNotice("");
                                onCreateBlockedChange(false);
                                message.success("完整批次列表已刷新，请确认没有重复批次后再生成");
                            })();
                        }}
                    >
                        刷新完整列表
                    </Button>
                </div>
            ) : null}
            <section className="flex min-h-0 flex-1" aria-label="兑换码批次列表">
                <AdminDataTable
                    toolbar={
                        <Input
                            allowClear
                            aria-label="搜索兑换码批次"
                            className="app-list-search"
                            prefix={<Search className="size-4 text-foreground/40" />}
                            value={keyword}
                            placeholder="搜索批次备注、会员套餐、积分或数量"
                            onChange={(event) => {
                                setKeyword(event.target.value);
                                setPage(1);
                            }}
                        />
                    }
                    toolbarActive={hasFilters}
                    toolbarFilters={
                        <>
                            <Select<BatchKindFilter>
                                aria-label="按兑换码类型筛选"
                                className="w-36"
                                value={kindFilter}
                                onChange={(value) => {
                                    setKindFilter(value);
                                    setPage(1);
                                }}
                                options={[
                                    { label: "全部类型", value: "all" },
                                    { label: "积分兑换码", value: "credits" },
                                    { label: "会员卡订阅", value: "membership" },
                                ]}
                            />
                            <Select<BatchValidity>
                                aria-label="按批次到期状态筛选"
                                className="w-44"
                                value={validity}
                                onChange={(value) => {
                                    setValidity(value);
                                    setPage(1);
                                }}
                                options={[
                                    { label: "全部到期状态", value: "all" },
                                    { label: "批次未到期", value: "active" },
                                    { label: "批次已到期", value: "expired" },
                                ]}
                            />
                        </>
                    }
                    onReset={() => {
                        setKeyword("");
                        setKindFilter("all");
                        setValidity("all");
                        setPage(1);
                    }}
                    trailing={
                        <Button
                            type="text"
                            size="small"
                            icon={<RefreshCw className="size-3.5" />}
                            loading={loading}
                            onClick={() => {
                                void reload();
                            }}
                        >
                            刷新
                        </Button>
                    }
                    table={{ className: "app-data-table", rowKey: "id", size: "small", loading, pagination: false, columns, dataSource: batches, tableLayout: "fixed", scroll: { x: 1260 } }}
                    empty={
                        <AdminTableEmpty
                            filtered={hasFilters}
                            title={listError ? "批次读取失败" : !hasFilters ? "暂无兑换码批次" : undefined}
                            description={listError || (!hasFilters ? "生成后的批次会在这里集中展示和追踪。" : undefined)}
                            action={
                                !listError && !hasFilters && !uncertainCreateNotice ? (
                                    <Button type="primary" icon={<TicketCheck className="size-4" />} onClick={() => onCreateOpenChange(true)}>
                                        生成首个批次
                                    </Button>
                                ) : undefined
                            }
                        />
                    }
                    footer={
                        <PaginationBar
                            alwaysShow
                            current={page}
                            pageSize={pageSize}
                            total={total}
                            onChange={(nextPage, nextPageSize) => {
                                setPage(nextPageSize !== pageSize ? 1 : nextPage);
                                setPageSize(nextPageSize);
                            }}
                        />
                    }
                />
            </section>

            <CreateRedeemBatchDrawer
                open={createOpen}
                creating={creating}
                pending={pendingCreate}
                form={form}
                watchedKind={watchedKind}
                watchedAmount={watchedAmount}
                watchedCount={watchedCount}
                watchedMonths={watchedMonths}
                draftTotal={draftTotal}
                membershipProducts={membershipProducts}
                userGroups={userGroups}
                groupNamesByCode={groupNamesByCode}
                defaultExpiryBySource={policyQuery.data?.policy.expiry}
                groupsError={groupsQuery.error instanceof Error ? groupsQuery.error.message : undefined}
                onClose={closeCreateDrawer}
                onPreview={previewCreate}
                onPendingChange={setPendingCreate}
                onConfirm={() => void createBatch()}
            />

            <GeneratedCodesModal
                codes={generatedCodes}
                batchId={generatedBatchId}
                onClose={() => {
                    setGeneratedCodes([]);
                    setGeneratedBatchId("");
                }}
            />
            <RedeemBatchCodesDrawer key={selectedBatch?.id || "closed"} batch={selectedBatch} onClose={() => setSelectedBatch(null)} onBatchChanged={() => reload(page, pageSize)} />
        </div>
    );
}

export function renderCodeStatus(status: AdminRedeemCode["status"]) {
    const config: Record<AdminRedeemCode["status"], { label: string; tone: AdminStatusTone }> = {
        unused: { label: "可用", tone: "success" },
        redeemed: { label: "已核销", tone: "info" },
        disabled: { label: "已禁用", tone: "neutral" },
        expired: { label: "已过期", tone: "warning" },
    };
    const configForStatus = config[status] || { label: "未知状态", tone: "neutral" as const };
    return <AdminStatusBadge label={configForStatus.label} tone={configForStatus.tone} />;
}

export function isMutationResultUncertain(error: unknown) {
    if (!(error instanceof ApiError)) return true;
    return error.status === undefined || error.retryable || error.status >= 500;
}

function formatBatchDisableImpact(batch: RedeemBatch) {
    const availableCount = batch.availableCount ?? 0;
    if (isMembershipRedeemBatch(batch)) {
        const plan = [batch.membershipProductName || "会员订阅", `${batch.membershipMonths || 0} 个月`, batch.membershipGroupName || batch.membershipGroup].filter(Boolean).join(" · ");
        return `将禁用当前 ${availableCount} 个可用会员订阅兑换码（${plan}）`;
    }
    const affectedMicrocredits = batch.amountMicrocredits * availableCount;
    const total = Number.isSafeInteger(affectedMicrocredits) ? `，面值合计 ${formatCredits(affectedMicrocredits)} 积分` : "";
    return `将禁用当前 ${availableCount} 个可用兑换码（单码 ${formatCredits(batch.amountMicrocredits)} 积分${total}）`;
}

export function formatTime(value?: string | null) {
    return value ? new Date(value).toLocaleString("zh-CN", { hour12: false }) : "--";
}
