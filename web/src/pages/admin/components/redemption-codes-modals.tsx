// 兑换码批次的创建抽屉、生成结果与批次明细弹窗。

import { ExpiryInput } from "./credit-expiry-input";
import { expiryLabel } from "@/lib/credit-expiry";
import { App, Button, Form, Input, InputNumber, Popconfirm, Segmented, Space, Switch } from "antd";
import { AdminDrawer, AdminModal } from "@/pages/admin/ui/overlays";
import { AdminFieldTag, AdminRecordCell, AdminRecordFacts, AdminRecordTime } from "../ui/record";
import { Ban, Copy, KeyRound, TicketCheck } from "lucide-react";
import { formatCredits } from "@/constant/credits";
import type { TopupProduct } from "@/services/api/payments";
import type { UserGroup } from "@/services/api/user-groups";
import { disableAdminRedeemCode, listAdminRedeemBatchCodes, redeemCapabilityLabel, type AdminRedeemCode, type RedeemAllowedCapability, type RedeemBatch, type RedeemBatchKind } from "@/services/api/admin-finance";
import { AdminDataTable, AdminExportButton, AdminStatusBadge, AdminTableEmpty } from "./admin-ui";
import { useEffect, useRef, useState } from "react";
import { type ColumnsType } from "antd/es/table";
import { Select } from "@/components/ui/base/select";
import { PaginationBar } from "@/pages/admin/components/admin-ui";
import {
    DEFAULT_CREATE_VALUES,
    DETAIL_STATUS_LABELS,
    type DetailStatus,
    GENERATED_PREVIEW_LIMIT,
    MAX_MONTHLY_CREDITS_MICROCREDITS,
    MICRO_CREDITS_PER_CREDIT,
    type PendingRedeemBatch,
    type RedeemFormValues,
    formatTime,
    isMembershipRedeemBatch,
    isMutationResultUncertain,
    renderCodeStatus,
} from "./redemption-codes-panel";

export function CreateRedeemBatchDrawer({
    open,
    creating,
    pending,
    form,
    watchedKind,
    watchedAmount,
    watchedCount,
    watchedMonths,
    draftTotal,
    membershipProducts,
    userGroups,
    groupNamesByCode,
    defaultExpiryBySource,
    groupsError,
    onClose,
    onPreview,
    onPendingChange,
    onConfirm,
}: {
    open: boolean;
    creating: boolean;
    pending: PendingRedeemBatch | null;
    form: ReturnType<typeof Form.useForm<RedeemFormValues>>[0];
    watchedKind: RedeemBatchKind;
    watchedAmount?: number | null;
    watchedCount?: number | null;
    watchedMonths?: number | null;
    draftTotal: number | null;
    membershipProducts: TopupProduct[];
    userGroups: UserGroup[];
    groupNamesByCode: Record<string, string>;
    defaultExpiryBySource?: Record<string, string>;
    groupsError?: string;
    onClose: () => void;
    onPreview: (values: RedeemFormValues) => void;
    onPendingChange: (values: PendingRedeemBatch | null) => void;
    onConfirm: () => void;
}) {
    const isMembership = watchedKind === "membership";
    const watchedOnePerUser = Form.useWatch("onePerUser", form);
    const watchedAllowedCapability = Form.useWatch("allowedCapability", form) as RedeemAllowedCapability | undefined;
    const watchedExpiresAt = Form.useWatch("expiresAt", form) as string | undefined;
    const watchedProductName = Form.useWatch("membershipProductName", form) as string | undefined;
    const watchedGroup = Form.useWatch("membershipGroup", form) as string | undefined;
    const watchedProductId = Form.useWatch("membershipProductId", form) as string | undefined;
    const groupOptions = userGroups.map((group) => ({ label: group.name, value: group.code }));
    const productOptions = membershipProducts.map((product) => {
        const groupLabel = product.membershipGroupName || groupNamesByCode[product.membershipGroup || ""] || product.membershipGroup || "";
        const monthlyLabel = product.creditsMicrocredits > 0 ? `每月 ${formatCredits(product.creditsMicrocredits)} 积分` : "无月度积分";
        const suffix = product.enabled ? "" : "（已停用）";
        return {
            value: product.id,
            label: `${product.name} · ${product.membershipMonths} 个月 · ${groupLabel} · ${monthlyLabel}${suffix}`,
        };
    });

    const applyMembershipProduct = (productId?: string) => {
        if (!productId) {
            form.setFieldValue("membershipProductId", undefined);
            return;
        }
        const product = membershipProducts.find((item) => item.id === productId);
        if (!product) return;
        form.setFieldsValue({
            membershipProductId: product.id,
            membershipProductName: product.name,
            membershipMonths: product.membershipMonths || 1,
            membershipGroup: product.membershipGroup || undefined,
            amount: product.creditsMicrocredits / MICRO_CREDITS_PER_CREDIT,
            creditExpiry: product.creditExpiry || "",
        });
    };

    const handleKindChange = (nextKind: RedeemBatchKind) => {
        if (nextKind === "membership") {
            form.setFieldsValue({
                kind: "membership",
                creditExpiry: "",
                allowedCapability: "",
                membershipMonths: form.getFieldValue("membershipMonths") || 1,
            });
            return;
        }
        const currentAmount = Number(form.getFieldValue("amount"));
        form.setFieldsValue({
            kind: "credits",
            creditExpiry: "",
            membershipProductId: undefined,
            amount: Number.isFinite(currentAmount) && currentAmount > 0 ? currentAmount : 10,
        });
    };

    const handleValuesChange = (changed: Partial<RedeemFormValues>) => {
        if (!isMembership || !watchedProductId) return;
        if ("membershipProductId" in changed) return;
        if ("membershipProductName" in changed || "membershipMonths" in changed || "membershipGroup" in changed || "amount" in changed || "creditExpiry" in changed) {
            const product = membershipProducts.find((item) => item.id === watchedProductId);
            if (!product) {
                form.setFieldValue("membershipProductId", undefined);
                return;
            }
            const current = form.getFieldsValue(["membershipProductName", "membershipMonths", "membershipGroup", "amount", "creditExpiry"]);
            const matches =
                (current.membershipProductName || "").trim() === product.name &&
                Number(current.membershipMonths) === product.membershipMonths &&
                (current.membershipGroup || "") === (product.membershipGroup || "") &&
                Math.round(Number(current.amount ?? 0) * MICRO_CREDITS_PER_CREDIT) === product.creditsMicrocredits &&
                (current.creditExpiry || "") === (product.creditExpiry || "");
            if (!matches) form.setFieldValue("membershipProductId", undefined);
        }
    };

    const defaultRedeemRule = defaultExpiryBySource?.redeem;
    const defaultMembershipRule = defaultExpiryBySource?.membership;

    return (
        <>
            <AdminDrawer
                title="生成兑换码批次"
                open={open && !pending}
                size="min(600px, 100vw)"
                onClose={onClose}
                rootClassName="admin-redemption-drawer"
                destroyOnHidden
                mask={{ closable: !creating && !pending }}
                keyboard={!creating && !pending}
                closable={!creating && !pending}
                footer={
                    <div className="flex justify-end gap-2">
                        <Button disabled={creating || Boolean(pending)} onClick={onClose}>
                            取消
                        </Button>
                        <Button type="primary" loading={creating} disabled={Boolean(pending)} icon={<TicketCheck className="size-4" />} onClick={() => form.submit()}>
                            核对并继续
                        </Button>
                    </div>
                }
            >
                <div className="admin-redemption-drawer-intro">
                    <span className="admin-redemption-drawer-intro-icon" aria-hidden="true">
                        <KeyRound className="size-4" />
                    </span>
                    <div>
                        <strong>批量生成敏感凭证</strong>
                        <p>确认后会一次性写入完整批次。接口没有自动重试，遇到网络异常时请先回到列表核对。</p>
                    </div>
                </div>
                <Form form={form} layout="vertical" requiredMark={false} initialValues={DEFAULT_CREATE_VALUES} onValuesChange={handleValuesChange} onFinish={onPreview}>
                    <section className="admin-redemption-drawer-section">
                        <div className="admin-redemption-drawer-section-heading">
                            <h3>批次参数</h3>
                            <p>{isMembership ? "核销后立即开通会员订阅，续费或换档将顺延至现有会员时段结束后生效；单批最多生成 5,000 个兑换码。" : "积分最多保留 6 位小数；单批最多生成 5,000 个兑换码。"}</p>
                        </div>
                        <Form.Item name="kind" label="兑换码类型">
                            <Segmented
                                block
                                options={[
                                    { label: "积分兑换码", value: "credits" },
                                    { label: "会员卡订阅", value: "membership" },
                                ]}
                                onChange={(value) => handleKindChange(value as RedeemBatchKind)}
                            />
                        </Form.Item>
                        {isMembership ? (
                            <>
                                <Form.Item
                                    name="membershipProductId"
                                    label="从已有会员商品导入（可选）"
                                    extra={membershipProducts.length ? "选择后自动带入商品参数，并在生成时固化为批次快照；也可直接修改下方字段自定义发放。" : "当前商品管理中暂无会员订阅商品，可直接在下方自定义配置。"}
                                >
                                    <Select allowClear placeholder="选择标准版、进阶版等已有会员卡一键填充" options={productOptions} onChange={(value) => applyMembershipProduct(value ? String(value) : undefined)} />
                                </Form.Item>
                                <Form.Item
                                    name="membershipProductName"
                                    label="会员套餐名称"
                                    extra="将展示在用户的会员排期、积分有效期与充值记录中。"
                                    rules={[
                                        { required: true, whitespace: true, message: "请填写会员套餐名称" },
                                        { max: 120, message: "会员套餐名称不能超过 120 个字符" },
                                    ]}
                                >
                                    <Input maxLength={120} placeholder="例如：标准版 / 进阶版 / VIP 月卡" />
                                </Form.Item>
                                <div className="admin-redemption-form-grid">
                                    <Form.Item
                                        name="membershipMonths"
                                        label="订阅月数"
                                        extra="月付 1、季付 3、年付 12，也可自定义。"
                                        rules={[
                                            { required: true, message: "请填写订阅月数" },
                                            {
                                                validator: (_, value) => (Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= 120 ? Promise.resolve() : Promise.reject(new Error("请输入 1–120 的整数月数"))),
                                            },
                                        ]}
                                    >
                                        <InputNumber className="w-full" min={1} max={120} precision={0} placeholder="例如 1" />
                                    </Form.Item>
                                    <Form.Item name="membershipGroup" label="生效用户组" rules={[{ required: true, message: "请选择生效用户组" }]}>
                                        <Select placeholder="选择会员生效用户组" options={groupOptions} />
                                    </Form.Item>
                                </div>
                                {groupsError ? (
                                    <p className="mb-3 text-xs text-red-500" role="alert">
                                        {groupsError}
                                    </p>
                                ) : null}
                                <div className="admin-redemption-form-grid">
                                    <Form.Item
                                        name="amount"
                                        label="每月发放积分"
                                        extra="按月自动发放；填 0 表示仅开通用户组权益。"
                                        rules={[
                                            { required: true, message: "请填写每月发放积分" },
                                            {
                                                validator: (_, value) => {
                                                    const numberValue = Number(value);
                                                    const microcredits = Math.round(numberValue * MICRO_CREDITS_PER_CREDIT);
                                                    return Number.isFinite(numberValue) && numberValue >= 0 && Number.isSafeInteger(microcredits) && microcredits >= 0 && microcredits <= MAX_MONTHLY_CREDITS_MICROCREDITS
                                                        ? Promise.resolve()
                                                        : Promise.reject(new Error("请输入 0 至 10 亿之间的积分"));
                                                },
                                            },
                                        ]}
                                    >
                                        <InputNumber className="w-full" min={0} max={1_000_000_000} precision={6} placeholder="例如 300" />
                                    </Form.Item>
                                    <Form.Item
                                        name="count"
                                        label="生成数量"
                                        rules={[
                                            { required: true, message: "请填写生成数量" },
                                            {
                                                validator: (_, value) => (Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= 5000 ? Promise.resolve() : Promise.reject(new Error("请输入 1–5000 的整数"))),
                                            },
                                        ]}
                                    >
                                        <InputNumber className="w-full" min={1} max={5000} precision={0} placeholder="例如 10" />
                                    </Form.Item>
                                </div>
                                <Form.Item name="creditExpiry" label="每月额度有效期" extra="仅作用于每月发放的会员积分；生成批次时会锁定当时的有效规则。">
                                    <ExpiryInput source="membership" inherit defaultRule={defaultMembershipRule} />
                                </Form.Item>
                            </>
                        ) : (
                            <>
                                <div className="admin-redemption-form-grid">
                                    <Form.Item
                                        name="amount"
                                        label="每个兑换码的积分"
                                        rules={[
                                            { required: true, message: "请填写积分面额" },
                                            {
                                                validator: (_, value) => {
                                                    const numberValue = Number(value);
                                                    const microcredits = Math.round(numberValue * MICRO_CREDITS_PER_CREDIT);
                                                    return Number.isFinite(numberValue) && numberValue > 0 && Number.isSafeInteger(microcredits) && microcredits > 0 ? Promise.resolve() : Promise.reject(new Error("请输入可安全处理且大于 0 的积分"));
                                                },
                                            },
                                        ]}
                                    >
                                        <InputNumber className="w-full" min={0.000001} precision={6} placeholder="例如 10" />
                                    </Form.Item>
                                    <Form.Item
                                        name="count"
                                        label="生成数量"
                                        rules={[
                                            { required: true, message: "请填写生成数量" },
                                            {
                                                validator: (_, value) => (Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= 5000 ? Promise.resolve() : Promise.reject(new Error("请输入 1–5000 的整数"))),
                                            },
                                        ]}
                                    >
                                        <InputNumber className="w-full" min={1} max={5000} precision={0} placeholder="例如 100" />
                                    </Form.Item>
                                </div>
                            </>
                        )}
                        <Form.Item
                            name="expiresAt"
                            label="过期时间"
                            extra={isMembership ? "留空表示永久有效；限制兑换码本身的核销截止时间，与会员订阅时长分开计算。" : "留空表示永久有效；最终以服务器时间为准。"}
                            rules={[
                                {
                                    validator: (_, value) => {
                                        if (!value) return Promise.resolve();
                                        const timestamp = new Date(value).getTime();
                                        return Number.isFinite(timestamp) && timestamp > Date.now() ? Promise.resolve() : Promise.reject(new Error("过期时间必须晚于当前时间"));
                                    },
                                },
                            ]}
                        >
                            <Input type="datetime-local" aria-label="批次过期时间" />
                        </Form.Item>
                        {!isMembership ? (
                            <>
                                <Form.Item name="creditExpiry" label="兑换所得积分有效期" extra="按兑换到账时间开始计算。指定积分截止时间时，兑换截止不得晚于它。固定时刻使用北京时间。">
                                    <ExpiryInput source="redeem" inherit defaultRule={defaultRedeemRule} />
                                </Form.Item>
                                <Form.Item name="allowedCapability" label="可用能力范围" extra="可选。限制本次卡密积分仅能用于图片或视频（充值渠道通用积分无限制，Agent 对话也不受限制）。">
                                    <Segmented
                                        block
                                        options={[
                                            { label: "无限制", value: "" },
                                            { label: "仅限图片", value: "image" },
                                            { label: "仅限视频", value: "video" },
                                        ]}
                                    />
                                </Form.Item>
                            </>
                        ) : null}
                        <div className="mb-5 flex items-center justify-between gap-4 rounded-lg border border-[var(--admin-card-border)] px-3.5 py-2.5">
                            <div className="min-w-0">
                                <div className="text-[13px] font-medium text-[var(--admin-text-primary)]">限制单账号兑换次数</div>
                                <div className="mt-0.5 text-xs text-[var(--admin-text-muted)]">{watchedOnePerUser ? "已开启：同一账号在本批次内最多兑换 1 次" : "未限制：同一账号可兑换本批次多个兑换码"}</div>
                            </div>
                            <Form.Item name="onePerUser" valuePropName="checked" noStyle>
                                <Switch aria-label="限制单账号兑换次数" />
                            </Form.Item>
                        </div>
                        <Form.Item name="note" label="批次备注" extra="用于列表检索和后续追溯，不会展示给兑换用户。">
                            <Input.TextArea rows={3} maxLength={500} showCount placeholder={isMembership ? "例如：2026 年合作渠道进阶版月卡" : "例如：2026 年秋季活动发放"} />
                        </Form.Item>
                        <dl className="admin-redemption-live-summary" aria-label="待生成批次摘要">
                            {isMembership ? (
                                <>
                                    <div>
                                        <dt>会员方案</dt>
                                        <dd>{watchedProductName?.trim() ? `${watchedProductName.trim()} · ${Number(watchedMonths) > 0 ? `${Number(watchedMonths)} 个月` : "--"}` : "--"}</dd>
                                    </div>
                                    <div>
                                        <dt>生效用户组</dt>
                                        <dd>{watchedGroup ? groupNamesByCode[watchedGroup] || watchedGroup : "--"}</dd>
                                    </div>
                                    <div className="is-emphasis">
                                        <dt>批次总积分</dt>
                                        <dd>{draftTotal !== null ? formatCredits(draftTotal) : "--"}</dd>
                                    </div>
                                    <div>
                                        <dt>每月积分</dt>
                                        <dd>
                                            {Number.isFinite(Number(watchedAmount)) && Number(watchedAmount) >= 0 ? (Number(watchedAmount) > 0 ? `${formatCredits(Math.round(Number(watchedAmount) * MICRO_CREDITS_PER_CREDIT))} / 月` : "无月度积分") : "--"}
                                        </dd>
                                    </div>
                                    <div>
                                        <dt>生成数量</dt>
                                        <dd>{Number.isInteger(Number(watchedCount)) && Number(watchedCount) > 0 ? `${Number(watchedCount)} 个` : "--"}</dd>
                                    </div>
                                    <div>
                                        <dt>账号限兑</dt>
                                        <dd>{watchedOnePerUser ? "单账号限兑 1 次" : "不限次数"}</dd>
                                    </div>
                                </>
                            ) : (
                                <>
                                    <div>
                                        <dt>单码积分</dt>
                                        <dd>{Number(watchedAmount) > 0 ? formatCredits(Math.round(Number(watchedAmount) * MICRO_CREDITS_PER_CREDIT)) : "--"}</dd>
                                    </div>
                                    <div>
                                        <dt>生成数量</dt>
                                        <dd>{Number.isInteger(Number(watchedCount)) && Number(watchedCount) > 0 ? `${Number(watchedCount)} 个` : "--"}</dd>
                                    </div>
                                    <div className="is-emphasis">
                                        <dt>批次总面值</dt>
                                        <dd>{draftTotal !== null ? formatCredits(draftTotal) : "--"}</dd>
                                    </div>
                                    <div>
                                        <dt>可用范围</dt>
                                        <dd>{redeemCapabilityLabel(watchedAllowedCapability)}</dd>
                                    </div>
                                    <div>
                                        <dt>账号限兑</dt>
                                        <dd>{watchedOnePerUser ? "单账号限兑 1 次" : "不限次数"}</dd>
                                    </div>
                                    <div>
                                        <dt>兑换期限</dt>
                                        <dd>{watchedExpiresAt ? watchedExpiresAt.replace("T", " ") : "永久有效"}</dd>
                                    </div>
                                </>
                            )}
                        </dl>
                    </section>
                </Form>
            </AdminDrawer>

            <AdminModal
                title="确认生成兑换码批次"
                open={Boolean(pending)}
                okText="确认生成"
                cancelText="返回修改"
                onCancel={() => {
                    if (!creating) onPendingChange(null);
                }}
                onOk={onConfirm}
                confirmLoading={creating}
                mask={{ closable: !creating }}
                closable={!creating}
                keyboard={!creating}
                destroyOnHidden
            >
                {pending ? (
                    <div className="admin-operation-confirmation">
                        <p className="admin-operation-confirmation-copy">
                            {pending.kind === "membership" ? "请核对本批次的会员方案、用户组权益和有效期。确认后会立即生成，不能撤销整批记录。" : "请核对本批次的总发放额度和有效期。确认后会立即生成，不能撤销整批记录。"}
                        </p>
                        <dl className="admin-operation-confirmation-grid">
                            {pending.kind === "membership" ? (
                                <>
                                    <div>
                                        <dt>兑换码类型</dt>
                                        <dd>会员卡订阅</dd>
                                    </div>
                                    <div>
                                        <dt>会员套餐</dt>
                                        <dd>
                                            {pending.membershipProductName} · {pending.membershipMonths} 个月
                                        </dd>
                                    </div>
                                    <div>
                                        <dt>生效用户组</dt>
                                        <dd>{pending.membershipGroupName || pending.membershipGroup}</dd>
                                    </div>
                                    <div>
                                        <dt>每月发放积分</dt>
                                        <dd>{pending.amountMicrocredits > 0 ? `${formatCredits(pending.amountMicrocredits)} 积分/月` : "无月度积分"}</dd>
                                    </div>
                                    <div>
                                        <dt>生成数量</dt>
                                        <dd>{pending.count} 个</dd>
                                    </div>
                                    <div>
                                        <dt>批次总积分</dt>
                                        <dd className="is-positive">{formatCredits(pending.totalMicrocredits)}</dd>
                                    </div>
                                    <div>
                                        <dt>每月额度有效期</dt>
                                        <dd>{expiryLabel(pending.creditExpiry) || (defaultMembershipRule ? `跟随默认 · ${expiryLabel(defaultMembershipRule)}` : "生成时采用会员默认值")}</dd>
                                    </div>
                                    <div>
                                        <dt>兑换截止时间</dt>
                                        <dd>{pending.expiresAt ? formatTime(pending.expiresAt) : "永久有效"}</dd>
                                    </div>
                                    <div>
                                        <dt>账号限兑</dt>
                                        <dd>{pending.onePerUser ? "单账号限兑 1 次" : "不限次数"}</dd>
                                    </div>
                                    <div className="is-wide">
                                        <dt>批次备注</dt>
                                        <dd>{pending.note || "未填写"}</dd>
                                    </div>
                                </>
                            ) : (
                                <>
                                    <div>
                                        <dt>单码积分</dt>
                                        <dd>{formatCredits(pending.amountMicrocredits)}</dd>
                                    </div>
                                    <div>
                                        <dt>生成数量</dt>
                                        <dd>{pending.count} 个</dd>
                                    </div>
                                    <div>
                                        <dt>批次总面值</dt>
                                        <dd className="is-positive">{formatCredits(pending.totalMicrocredits)}</dd>
                                    </div>
                                    <div>
                                        <dt>积分有效期</dt>
                                        <dd>{expiryLabel(pending.creditExpiry) || (defaultRedeemRule ? `跟随默认 · ${expiryLabel(defaultRedeemRule)}` : "生成时采用兑换码默认值")}</dd>
                                    </div>
                                    <div>
                                        <dt>兑换截止时间</dt>
                                        <dd>{pending.expiresAt ? formatTime(pending.expiresAt) : "永久有效"}</dd>
                                    </div>
                                    <div>
                                        <dt>可用范围</dt>
                                        <dd>{redeemCapabilityLabel(pending.allowedCapability)}</dd>
                                    </div>
                                    <div>
                                        <dt>账号限兑</dt>
                                        <dd>{pending.onePerUser ? "单账号限兑 1 次" : "不限次数"}</dd>
                                    </div>
                                    <div className="is-wide">
                                        <dt>批次备注</dt>
                                        <dd>{pending.note || "未填写"}</dd>
                                    </div>
                                </>
                            )}
                        </dl>
                    </div>
                ) : null}
            </AdminModal>
        </>
    );
}

export function BatchStatusDistribution({ batch }: { batch: RedeemBatch }) {
    return (
        <div className="admin-redemption-status-distribution" aria-label={`可用 ${batch.availableCount ?? 0}，已核销 ${batch.redeemedCount ?? 0}，已过期 ${batch.expiredCount ?? 0}，已禁用 ${batch.disabledCount ?? 0}`}>
            <AdminStatusBadge label={`可用 ${batch.availableCount ?? 0}`} tone="success" />
            <AdminStatusBadge label={`核销 ${batch.redeemedCount ?? 0}`} tone="info" />
            <AdminStatusBadge label={`过期 ${batch.expiredCount ?? 0}`} tone="warning" />
            <AdminStatusBadge label={`禁用 ${batch.disabledCount ?? 0}`} tone="neutral" />
        </div>
    );
}

export function GeneratedCodesModal({ codes, batchId, onClose }: { codes: string[]; batchId: string; onClose: () => void }) {
    const { message } = App.useApp();
    const content = codes.join("\n");
    const previewContent = codes.slice(0, GENERATED_PREVIEW_LIMIT).join("\n");
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(content);
            message.success("全部兑换码已复制");
        } catch {
            message.error("复制失败，请使用下载 TXT 保存兑换码");
        }
    };
    return (
        <AdminModal
            title={`已生成 ${codes.length} 个兑换码`}
            open={codes.length > 0}
            onCancel={onClose}
            destroyOnHidden
            footer={
                <Space>
                    <Button onClick={onClose}>完成</Button>
                    <Button icon={<Copy className="size-4" />} onClick={() => void copy()}>
                        复制全部
                    </Button>
                    <AdminExportButton
                        type="primary"
                        exportFile={() => new Blob([content + "\n"], { type: "text/plain;charset=utf-8" })}
                        fileName={() => `兑换码-${batchId.slice(0, 8) || "新批次"}-${new Date().toISOString().slice(0, 10)}.txt`}
                        label="下载 TXT"
                    />
                </Space>
            }
            width={760}
        >
            <div className="admin-redemption-sensitive-notice" role="status">
                兑换码已加密保存，可在批次明细中再次查看；它们仍属于敏感信息，不会写入浏览器存储，建议立即下载一份用于发放。
            </div>
            {codes.length > GENERATED_PREVIEW_LIMIT ? (
                <p className="admin-generated-codes-preview-note">
                    为保持页面流畅，这里仅预览前 {GENERATED_PREVIEW_LIMIT} 个；复制和下载仍包含全部 {codes.length} 个兑换码。
                </p>
            ) : null}
            <Input.TextArea aria-label="新生成的兑换码预览" value={previewContent} readOnly autoSize={{ minRows: 10, maxRows: 18 }} className="font-mono text-xs" />
        </AdminModal>
    );
}

export function RedeemBatchCodesDrawer({ batch, onClose, onBatchChanged }: { batch: RedeemBatch | null; onClose: () => void; onBatchChanged: () => void | Promise<unknown> }) {
    const { message } = App.useApp();
    const [batchSummary, setBatchSummary] = useState<RedeemBatch | null>(batch);
    const [codes, setCodes] = useState<AdminRedeemCode[]>([]);
    const [loading, setLoading] = useState(false);
    const [detailError, setDetailError] = useState("");
    const [plaintextAvailable, setPlaintextAvailable] = useState(true);
    const [status, setStatus] = useState<DetailStatus>("all");
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(50);
    const [total, setTotal] = useState(0);
    const [disablingCodeIds, setDisablingCodeIds] = useState<Set<string>>(() => new Set());
    const requestRef = useRef(0);
    const codeMutationsRef = useRef(new Set<string>());

    const loadDetails = async (targetPage = page, targetPageSize = pageSize, targetStatus = status) => {
        if (!batch) return false;
        const requestId = ++requestRef.current;
        setLoading(true);
        setDetailError("");
        setCodes([]);
        setTotal(0);
        try {
            const result = await listAdminRedeemBatchCodes(batch.id, { status: targetStatus === "all" ? undefined : targetStatus, page: targetPage, pageSize: targetPageSize });
            if (requestId !== requestRef.current) return false;
            const lastPage = Math.max(1, Math.ceil(result.total / targetPageSize));
            if (targetPage > lastPage) {
                setPage(lastPage);
                return true;
            }
            setCodes(result.codes);
            setTotal(result.total);
            setPlaintextAvailable(result.plaintextAvailable);
            setBatchSummary(result.batch);
            return true;
        } catch (error) {
            if (requestId === requestRef.current) {
                const detail = error instanceof Error ? error.message : "读取兑换码明细失败";
                setDetailError(detail);
                message.error(detail);
            }
            return false;
        } finally {
            if (requestId === requestRef.current) setLoading(false);
        }
    };

    useEffect(() => {
        void loadDetails(page, pageSize, status);
    }, [batch, page, pageSize, status]);

    const copyCode = async (code?: string) => {
        if (!code) return;
        try {
            await navigator.clipboard.writeText(code);
            message.success("兑换码已复制");
        } catch {
            message.error("复制失败，请检查浏览器剪贴板权限");
        }
    };
    const copyPage = async () => {
        const content = codes
            .map((item) => item.code)
            .filter((code): code is string => Boolean(code))
            .join("\n");
        if (!content) return;
        try {
            await navigator.clipboard.writeText(content);
            message.success("本页兑换码已复制");
        } catch {
            message.error("复制失败，请检查浏览器剪贴板权限");
        }
    };
    const disableCode = async (item: AdminRedeemCode) => {
        if (!batch || codeMutationsRef.current.has(item.id)) return;
        codeMutationsRef.current.add(item.id);
        setDisablingCodeIds((current) => new Set(current).add(item.id));
        try {
            await disableAdminRedeemCode(batch.id, item.id);
            message.success("兑换码已禁用");
        } catch (error) {
            const detail = error instanceof Error ? error.message : "禁用兑换码失败";
            if (isMutationResultUncertain(error)) message.warning({ content: `禁用结果暂时无法确认：${detail}。已刷新明细，请核对后再操作。`, duration: 6 });
            else message.error(detail);
        } finally {
            await Promise.all([loadDetails(page, pageSize, status), Promise.resolve(onBatchChanged())]);
            codeMutationsRef.current.delete(item.id);
            setDisablingCodeIds((current) => {
                const next = new Set(current);
                next.delete(item.id);
                return next;
            });
        }
    };
    const detailsMutating = disablingCodeIds.size > 0;
    const isMembershipBatch = isMembershipRedeemBatch(batchSummary);
    const columns: ColumnsType<AdminRedeemCode> = [
        {
            title: "兑换码",
            width: 310,
            render: (_, item) => (
                <div className="flex items-center gap-2">
                    <code className="min-w-0 flex-1 truncate text-xs">{item.code || `明文不可恢复 ····${item.codeSuffix}`}</code>
                    <Button type="text" size="small" aria-label="复制兑换码" icon={<Copy className="size-3.5" />} disabled={!item.code || loading || detailsMutating} onClick={() => void copyCode(item.code)} />
                </div>
            ),
        },
        {
            title: "核销用户",
            width: 150,
            render: (_, item) =>
                item.redeemedBy ? (
                    <AdminRecordCell primary={item.redeemedDisplayName || item.redeemedUsername || item.redeemedBy} secondary={item.redeemedUsername ? `@${item.redeemedUsername}` : item.redeemedDisplayName ? item.redeemedBy : undefined} />
                ) : (
                    <span className="text-foreground/35">--</span>
                ),
        },
        { title: "核销时间", dataIndex: "redeemedAt", width: 125, render: (value?: string) => (value ? <AdminRecordTime value={value} /> : "—") },
        ...(isMembershipBatch
            ? [
                  {
                      title: "会员生效时段",
                      key: "membershipPeriod",
                      width: 240,
                      render: (_: unknown, item: AdminRedeemCode) =>
                          item.membershipStartsAt && item.membershipEndsAt ? (
                              <span className="text-xs tabular-nums">
                                  {formatTime(item.membershipStartsAt)} – {formatTime(item.membershipEndsAt)}
                              </span>
                          ) : (
                              <span className="text-foreground/35">--</span>
                          ),
                  },
              ]
            : []),
        { title: "核销 IP", dataIndex: "redeemedIp", width: 150, align: "center", render: (value) => value || <span className="text-foreground/35">--</span> },
        { title: "状态", dataIndex: "status", width: 100, render: renderCodeStatus },
        {
            title: "操作",
            width: 90,
            align: "center",
            render: (_, item) =>
                item.status === "unused" ? (
                    <Popconfirm
                        title={`禁用尾号 ${item.codeSuffix} 的兑换码？`}
                        description={
                            isMembershipBatch
                                ? `该兑换码对应「${batchSummary?.membershipProductName || "会员订阅"}」（${batchSummary?.membershipMonths || 0} 个月），禁用后无法恢复。`
                                : `该兑换码面值 ${formatCredits(item.amountMicrocredits)} 积分，禁用后无法恢复。`
                        }
                        okText="确认禁用"
                        cancelText="取消"
                        okButtonProps={{ danger: true }}
                        onConfirm={() => disableCode(item)}
                    >
                        <Button type="text" size="small" danger disabled={detailsMutating && !disablingCodeIds.has(item.id)} loading={disablingCodeIds.has(item.id)} icon={<Ban className="size-3.5" />} aria-label="禁用兑换码" />
                    </Popconfirm>
                ) : (
                    <span className="text-xs text-foreground/35">--</span>
                ),
        },
    ];

    return (
        <AdminDrawer
            detail
            title={batchSummary ? `兑换码明细 · ${batchSummary.note || (isMembershipBatch ? batchSummary.membershipProductName : "") || formatTime(batchSummary.createdAt)}` : "兑换码明细"}
            open={Boolean(batch)}
            onClose={() => {
                if (!detailsMutating) onClose();
            }}
            destroyOnHidden
            mask={{ closable: !detailsMutating }}
            keyboard={!detailsMutating}
            closable={detailsMutating ? false : { placement: "end" }}
            footer={
                <div className="flex justify-end gap-2">
                    <Button icon={<Copy className="size-4" />} disabled={loading || detailsMutating || !codes.some((item) => item.code)} onClick={() => void copyPage()}>
                        复制本页
                    </Button>
                    <Button type="primary" disabled={detailsMutating} onClick={onClose}>
                        关闭
                    </Button>
                </div>
            }
        >
            {!plaintextAvailable ? <div className="admin-redemption-sensitive-notice is-warning">该批次创建于加密回看功能上线前，系统当时只保存了哈希，无法恢复完整明文；核销状态和审计信息仍可查看。</div> : null}
            {batchSummary && (
                <div className="admin-record-layout">
                    <div className="space-y-5">
                        <AdminRecordFacts
                            title="批次概要"
                            entries={
                                isMembershipBatch
                                    ? [
                                          ["批次编号", batchSummary.id],
                                          ["兑换码类型", "会员卡订阅"],
                                          ["会员套餐", `${batchSummary.membershipProductName || "会员订阅"} · ${batchSummary.membershipMonths || 0} 个月`],
                                          ["生效用户组", batchSummary.membershipGroupName || batchSummary.membershipGroup || "--"],
                                          ["每月发放积分", batchSummary.amountMicrocredits > 0 ? `${formatCredits(batchSummary.amountMicrocredits)} 积分/月` : "无月度积分"],
                                          ["每月额度有效期", expiryLabel(batchSummary.creditExpiry) || "旧批次"],
                                          ["兑换码总数", batchSummary.count],
                                          ["兑换截止", batchSummary.expiresAt ? formatTime(batchSummary.expiresAt) : <AdminFieldTag>永久有效</AdminFieldTag>],
                                          ["兑换限制", batchSummary.onePerUser ? "单账号限兑 1 次" : "不限账号兑换次数"],
                                          ["批次备注", batchSummary.note || "未备注"],
                                          ["创建时间", formatTime(batchSummary.createdAt)],
                                      ]
                                    : [
                                          ["批次编号", batchSummary.id],
                                          ["兑换码类型", "积分兑换码"],
                                          ["批次备注", batchSummary.note || "未备注"],
                                          ["创建时间", formatTime(batchSummary.createdAt)],
                                          ["积分有效期", expiryLabel(batchSummary.creditExpiry) || "旧批次"],
                                          ["兑换截止", batchSummary.expiresAt ? formatTime(batchSummary.expiresAt) : <AdminFieldTag>永久有效</AdminFieldTag>],
                                          ["单码积分", formatCredits(batchSummary.amountMicrocredits)],
                                          ["兑换码总数", batchSummary.count],
                                          ["可用能力", redeemCapabilityLabel(batchSummary.allowedCapability)],
                                          ["兑换限制", batchSummary.onePerUser ? "单账号限兑 1 次" : "不限账号兑换次数"],
                                      ]
                            }
                        />
                        <section className="admin-record-section">
                            <h2>状态分布</h2>
                            <BatchStatusDistribution batch={batchSummary} />
                        </section>
                    </div>
                    <section className="admin-record-section">
                        <h2>兑换码记录</h2>
                        <div className={`admin-modal-data-table-shell${detailsMutating ? " is-mutating" : ""}`}>
                            <AdminDataTable
                                toolbar={
                                    <Select<DetailStatus>
                                        aria-label="按兑换码状态筛选"
                                        className="w-32"
                                        disabled={detailsMutating}
                                        value={status}
                                        onChange={(value) => {
                                            setStatus(value);
                                            setPage(1);
                                        }}
                                        options={(Object.entries(DETAIL_STATUS_LABELS) as Array<[DetailStatus, string]>).map(([value, label]) => ({ value, label }))}
                                    />
                                }
                                toolbarActive={status !== "all"}
                                onReset={() => {
                                    if (detailsMutating) return;
                                    setStatus("all");
                                    setPage(1);
                                }}
                                table={{ className: "app-data-table", rowKey: "id", size: "small", loading, columns, dataSource: codes, pagination: false, scroll: { x: isMembershipBatch ? 1180 : 960 } }}
                                empty={<AdminTableEmpty filtered={status !== "all"} title={detailError ? "明细读取失败" : status === "all" ? "暂无兑换码" : undefined} description={detailError || undefined} />}
                                footer={
                                    <PaginationBar
                                        alwaysShow
                                        current={page}
                                        pageSize={pageSize}
                                        total={total}
                                        onChange={(nextPage, nextSize) => {
                                            setPage(nextSize !== pageSize ? 1 : nextPage);
                                            setPageSize(nextSize);
                                        }}
                                    />
                                }
                            />
                        </div>
                    </section>
                </div>
            )}
        </AdminDrawer>
    );
}
